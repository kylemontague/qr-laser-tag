import { randomBytes } from "node:crypto";
import type { GameSession } from "../engine";

/**
 * The booth: a rotation of short games with a queue, run from the scoreboard.
 *
 * Each game is a slot that moves through:
 *   open     sign-ups are assigned to it
 *   calling  `callMinutes` before its start: players are buzzed and the game
 *            is created, so they can join, pair a scanner and put a bib on
 *   closed   `checkInCloseMinutes` before its start: anyone called who has not
 *            checked in loses their place, and single riders fill the gaps
 *   playing  the game is running
 *   done     the game ended (or nobody came); later slots are re-planned from
 *            when it actually ended
 *
 * All timings are settings, changeable at the venue. Times are re-planned
 * every tick, so a game that runs long pushes the following ones back.
 */

export interface BoothConfig {
  /** Taking sign-ups. Closing stops new sign-ups; booked games carry on. */
  open: boolean;
  gameMinutes: number;
  /** Gap between one game ending and the next starting: kit handover, briefing. */
  changeoverMinutes: number;
  /** How long before a game its players are called to get ready. */
  callMinutes: number;
  /** Check-in closes this long before the start. */
  checkInCloseMinutes: number;
  /** Players per team; with two teams, 3 means 3v3. */
  maxTeamSize: number;
  /** Start games automatically at their time; otherwise the referee starts them. */
  autoStart: boolean;
  /** How many games ahead people can be booked into. */
  maxGamesAhead: number;
  /**
   * Let people play by aiming a phone camera in the browser. Off for real
   * booth games, which need the app and a scanner so phones can stay locked
   * in pockets; on for a judges' or spectators' "try it" demo.
   */
  allowCameraPlayers: boolean;
}

export const DEFAULT_BOOTH: BoothConfig = {
  open: true,
  gameMinutes: 4,
  changeoverMinutes: 4,
  callMinutes: 6,
  checkInCloseMinutes: 2,
  maxTeamSize: 3,
  autoStart: true,
  maxGamesAhead: 8,
  allowCameraPlayers: false,
};

export type SlotStatus = "open" | "calling" | "closed" | "playing" | "done";
export type EntryStatus = "waiting" | "called" | "checked_in" | "playing" | "released" | "done" | "left";

export interface Slot {
  id: string;
  n: number;
  plannedStart: number;
  code: string | null;
  status: SlotStatus;
  startedAt: number | null;
  endedAt: number | null;
}

export interface Entry {
  id: string;
  /** Secret the person's phone holds to see and act on their place. */
  token: string;
  name: string;
  /** Their profile in the event, so the game they play goes into their history. */
  profileToken: string;
  singleRider: boolean;
  slotId: string | null;
  status: EntryStatus;
  signedUpAt: number;
  /** For single riders moved into a gap: they may check in until the start. */
  filledGap: boolean;
  /** Expo push token of the app holding this place, to reach a locked phone. */
  pushToken: string | null;
}

export interface BoothDeps {
  now: () => number;
  /** Create the game for a slot (with the booth's rules) and return its code. */
  createGame: (cfg: BoothConfig) => GameSession;
  getGame: (code: string) => GameSession | null;
  /** Make (or find) the event profile for a queue sign-up. */
  profileFor: (name: string, existingToken: string | null) => string;
  /** Called whenever anything visible changed. */
  changed: () => void;
  /** Tell one person something important, even if their phone is locked (push notification). */
  notify?: (e: Entry, title: string, body: string) => void;
}

const MIN = 60_000;
const MAX_SLOTS = 40;
const MAX_ACTIVE = 600;

export class Booth {
  slots: Slot[] = [];
  entries: Entry[] = [];
  private nextN = 1;

  constructor(public config: BoothConfig, private d: BoothDeps) {}

  capacity() {
    return 2 * this.config.maxTeamSize;
  }

  // ------------------------------------------------------------------ settings

  configure(patch: Partial<BoothConfig>) {
    this.config = { ...this.config, ...patch };
    // Smaller teams: people beyond a game's new capacity move to later games, latest sign-ups first
    for (const s of this.upcoming()) {
      const booked = this.booked(s).sort((a, b) => a.signedUpAt - b.signedUpAt);
      for (const e of booked.slice(this.capacity())) {
        e.slotId = null;
        e.status = "waiting";
      }
    }
    this.assignWaiting();
    this.replan();
    this.d.changed();
  }

  // ------------------------------------------------------------------ people

  signUp(name: string, singleRider: boolean, profileToken: string | null): Entry | { error: string } {
    if (!this.config.open) return { error: "The queue is closed for now." };
    // A ceiling on people waiting, so the queue can't be flooded
    const active = this.entries.filter((e) => ["waiting", "called", "checked_in"].includes(e.status)).length;
    if (active >= MAX_ACTIVE) return { error: "The queue is full right now. Try again in a few minutes." };
    const clean = name.trim().slice(0, 40);
    if (!clean) return { error: "Enter your name." };
    let profileTokenFor: string;
    try {
      profileTokenFor = this.d.profileFor(clean, profileToken);
    } catch {
      return { error: "Sign-ups are paused. Ask at the booth." };
    }
    const e: Entry = {
      id: randomBytes(4).toString("hex"),
      token: randomBytes(18).toString("base64url"),
      name: clean,
      profileToken: profileTokenFor,
      singleRider,
      slotId: null,
      status: "waiting",
      signedUpAt: this.d.now(),
      filledGap: false,
      pushToken: null,
    };
    this.entries.push(e);
    if (this.entries.length > 2000) this.entries = this.entries.filter((x) => !["done", "left", "released"].includes(x.status) || x.signedUpAt > this.d.now() - 3 * 3600_000);
    this.assign(e);
    this.d.changed();
    return e;
  }

  byToken(token: string) {
    return this.entries.find((e) => e.token === token) ?? null;
  }

  checkIn(token: string): { ok: true; code: string } | { ok: false; error: string } {
    const e = this.byToken(token);
    const s = e?.slotId ? this.slot(e.slotId) : null;
    if (!e || !s) return { ok: false, error: "You're not booked into a game." };
    if (e.status === "checked_in") return { ok: true, code: s.code! };
    if (e.status !== "called" || !s.code) return { ok: false, error: "It isn't time to check in yet." };
    const late = this.d.now() >= this.checkInClosesAt(s);
    if (late && !e.filledGap) return { ok: false, error: "Check-in has closed for this game." };
    e.status = "checked_in";
    this.d.changed();
    return { ok: true, code: s.code };
  }

  setSingleRider(token: string, on: boolean) {
    const e = this.byToken(token);
    if (!e) return false;
    e.singleRider = on;
    this.d.changed();
    return true;
  }

  leave(token: string) {
    const e = this.byToken(token);
    if (!e || ["done", "left", "playing"].includes(e.status)) return false;
    e.status = "left";
    e.slotId = null;
    this.assignWaiting();
    this.d.changed();
    return true;
  }

  /** Back in the queue after missing a call, leaving, or finishing a game. */
  rejoin(token: string) {
    const e = this.byToken(token);
    if (!e || !["released", "left", "done"].includes(e.status)) return false;
    if (!this.config.open) return false;
    e.status = "waiting";
    e.slotId = null;
    e.filledGap = false;
    e.signedUpAt = this.d.now();
    this.assign(e);
    this.d.changed();
    return true;
  }

  remove(entryId: string) {
    const i = this.entries.findIndex((e) => e.id === entryId);
    if (i < 0) return false;
    this.entries.splice(i, 1);
    this.assignWaiting();
    this.d.changed();
    return true;
  }

  // ------------------------------------------------------------------ referee

  /** Start a slot's game now (calling it first if needed). */
  startNow(slotId: string) {
    const s = this.slot(slotId);
    if (!s || s.status === "playing" || s.status === "done") return false;
    s.plannedStart = this.d.now();
    if (s.status === "open") this.call(s);
    if (s.status === "calling") this.close(s);
    this.start(s);
    this.d.changed();
    return true;
  }

  // ------------------------------------------------------------------ time

  tick() {
    const now = this.d.now();
    let changed = false;
    this.replan();
    for (const s of this.slots) {
      // A referee may start or end a booth game from its own game page
      const g0 = s.code && (s.status === "calling" || s.status === "closed") ? this.d.getGame(s.code) : null;
      if (g0?.status === "running") {
        for (const e of this.booked(s)) e.status = e.status === "checked_in" ? "playing" : "released";
        s.status = "playing";
        s.startedAt = g0.startedAt ?? now;
        changed = true;
      } else if (g0?.status === "ended") {
        for (const e of this.booked(s)) e.status = "released";
        s.status = "done";
        s.endedAt = now;
        changed = true;
      }
      if (s.status === "open" && now >= s.plannedStart - this.config.callMinutes * MIN) {
        this.call(s);
        changed = true;
      }
      if (s.status === "calling" && now >= this.checkInClosesAt(s)) {
        this.close(s);
        changed = true;
      }
      if (s.status === "closed" && this.config.autoStart && now >= s.plannedStart) {
        this.start(s);
        changed = true;
      }
      if (s.status === "playing") {
        const g = s.code ? this.d.getGame(s.code) : null;
        if (!g || g.status === "ended") {
          s.status = "done";
          s.endedAt = now;
          for (const e of this.booked(s)) e.status = "done";
          changed = true;
        }
      }
    }
    if (changed) {
      this.replan();
      this.d.changed();
    }
  }

  // ------------------------------------------------------------------ views

  /** What one person's phone shows. */
  entryView(e: Entry) {
    const s = e.slotId ? this.slot(e.slotId) : null;
    const ahead = s ? this.upcoming().filter((x) => x.n < s.n).length : 0;
    const playing = this.slots.find((x) => x.status === "playing");
    return {
      name: e.name,
      status: e.status,
      singleRider: e.singleRider,
      profileToken: e.profileToken,
      game: s
        ? {
            n: s.n,
            status: s.status,
            plannedStart: s.plannedStart,
            callAt: s.plannedStart - this.config.callMinutes * MIN,
            checkInClosesAt: this.checkInClosesAt(s),
            code: e.status === "called" || e.status === "checked_in" || e.status === "playing" ? s.code : null,
            gamesAhead: ahead + (playing ? 1 : 0),
          }
        : null,
    };
  }

  /** What the scoreboard shows. */
  publicView() {
    const now = this.d.now();
    const playing = this.slots.find((s) => s.status === "playing") ?? null;
    const next = this.upcoming()[0] ?? null;
    const names = (s: Slot, st: EntryStatus[]) => this.booked(s).filter((e) => st.includes(e.status)).map((e) => e.name);
    return {
      open: this.config.open,
      now,
      config: { ...this.config },
      capacity: this.capacity(),
      current: playing ? { n: playing.n, code: playing.code } : null,
      next: next
        ? {
            n: next.n,
            code: next.status === "open" ? null : next.code,
            status: next.status,
            plannedStart: next.plannedStart,
            checkInClosesAt: this.checkInClosesAt(next),
            called: names(next, ["called"]),
            checkedIn: names(next, ["checked_in"]),
            spaces: Math.max(0, this.capacity() - this.booked(next).length),
          }
        : null,
      waiting: this.entries.filter((e) => e.status === "waiting" || e.status === "called" || e.status === "checked_in").length,
      // The earliest game a new sign-up would get
      nextFreeStart: this.upcoming().find((s) => s.status === "open" && this.booked(s).length < this.capacity())?.plannedStart ?? null,
    };
  }

  /** The referee's view: every slot with its people. */
  adminView() {
    return {
      config: this.config,
      capacity: this.capacity(),
      slots: this.slots
        .filter((s) => s.status !== "done" || (s.endedAt ?? 0) > this.d.now() - 30 * MIN)
        .map((s) => ({
          ...s,
          checkInClosesAt: this.checkInClosesAt(s),
          people: this.booked(s, true).map((e) => ({ id: e.id, name: e.name, status: e.status, singleRider: e.singleRider })),
        })),
      unassigned: this.entries.filter((e) => e.status === "waiting" && !e.slotId).map((e) => ({ id: e.id, name: e.name })),
    };
  }

  // ------------------------------------------------------------------ internals

  private slot(id: string) {
    return this.slots.find((s) => s.id === id) ?? null;
  }

  private upcoming() {
    return this.slots.filter((s) => s.status === "open" || s.status === "calling" || s.status === "closed");
  }

  /** People holding a place in a slot (optionally also those who were released or finished). */
  private booked(s: Slot, all = false) {
    return this.entries.filter(
      (e) => e.slotId === s.id && (all ? e.status !== "left" : ["waiting", "called", "checked_in", "playing"].includes(e.status)),
    );
  }

  private checkInClosesAt(s: Slot) {
    return s.plannedStart - this.config.checkInCloseMinutes * MIN;
  }

  /** Put someone in the earliest game with a space that is still taking people. */
  private assign(e: Entry) {
    const now = this.d.now();
    const taking = (s: Slot) => (s.status === "open" || (s.status === "calling" && now < this.checkInClosesAt(s))) && this.booked(s).length < this.capacity();
    let s = this.upcoming().find(taking);
    while (!s && this.upcoming().length < this.config.maxGamesAhead && this.slots.length < MAX_SLOTS) {
      this.addSlot();
      s = this.upcoming().find(taking);
    }
    if (!s) return; // stays waiting until a game frees up
    e.slotId = s.id;
    e.status = s.status === "calling" ? "called" : "waiting";
  }

  private assignWaiting() {
    for (const e of this.entries.filter((x) => x.status === "waiting" && !x.slotId).sort((a, b) => a.signedUpAt - b.signedUpAt)) this.assign(e);
  }

  /**
   * A new game follows the last booked one, or the game being played, or the
   * last that actually ended; and never sooner than there is time to call people.
   */
  private addSlot() {
    const gameMs = this.config.gameMinutes * MIN, changeMs = this.config.changeoverMinutes * MIN;
    const lastBooked = this.upcoming().at(-1);
    const playing = this.slots.find((s) => s.status === "playing");
    const lastDone = [...this.slots].reverse().find((s) => s.status === "done");
    let after = 0;
    if (lastBooked) after = lastBooked.plannedStart + gameMs + changeMs;
    else if (playing) after = ((playing.code ? this.d.getGame(playing.code)?.endsAt : null) ?? (playing.startedAt ?? 0) + gameMs) + changeMs;
    else if (lastDone?.endedAt) after = lastDone.endedAt + changeMs;
    const start = Math.max(after, this.d.now() + this.config.callMinutes * MIN);
    this.slots.push({ id: randomBytes(4).toString("hex"), n: this.nextN++, plannedStart: start, code: null, status: "open", startedAt: null, endedAt: null });
  }

  private call(s: Slot) {
    const game = this.d.createGame(this.config);
    s.code = game.code;
    s.status = "calling";
    for (const e of this.booked(s)) {
      if (e.status !== "waiting") continue;
      e.status = "called";
      this.tell(e, "It's your turn", `Game ${s.n} starts at ${this.hm(s.plannedStart)}. Check in by ${this.hm(this.checkInClosesAt(s))}.`);
    }
  }

  private tell(e: Entry, title: string, body: string) {
    try {
      this.d.notify?.(e, title, body);
    } catch {
      /* notifications are best effort */
    }
  }

  private hm(ms: number) {
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: this.timeZone }).format(new Date(ms));
  }

  /** The venue's time zone, for times in notifications. */
  timeZone = "UTC";

  setPushToken(token: string, pushToken: string | null) {
    const e = this.byToken(token);
    if (e) e.pushToken = pushToken;
  }

  private close(s: Slot) {
    s.status = "closed";
    for (const e of this.booked(s)) {
      if (e.status === "called" && !e.filledGap) {
        e.status = "released";
        this.tell(e, "You missed check-in", "Your place went to someone else. Open the queue to rejoin.");
      }
    }
    // Fill the spaces with single riders from later games, earliest sign-up first
    let spaces = this.capacity() - this.booked(s).length;
    const later = this.upcoming().filter((x) => x.n > s.n).map((x) => x.id);
    const riders = this.entries
      .filter((e) => e.singleRider && e.status === "waiting" && (e.slotId === null || later.includes(e.slotId)))
      .sort((a, b) => a.signedUpAt - b.signedUpAt);
    for (const e of riders) {
      if (spaces <= 0) break;
      e.slotId = s.id;
      e.status = "called";
      e.filledGap = true;
      spaces--;
      this.tell(e, "A place came up early", `Game ${s.n} starts at ${this.hm(s.plannedStart)}. Check in now to take it.`);
    }
    this.assignWaiting();
  }

  private start(s: Slot) {
    const now = this.d.now();
    const game = s.code ? this.d.getGame(s.code) : null;
    for (const e of this.booked(s)) e.status = e.status === "checked_in" ? "playing" : "released";
    if (!game || game.playerIds().length === 0) {
      s.status = "done"; // nobody came: skip it
      s.endedAt = now;
      game?.end();
      return;
    }
    game.updateRules({ durationMs: this.config.gameMinutes * MIN });
    game.start();
    s.status = "playing";
    s.startedAt = now;
  }

  /**
   * Re-plan start times: after a running game (from when it will end) or the
   * last finished one, each game follows the previous by its length plus the
   * changeover. Games never move earlier than the time people were given.
   */
  private replan() {
    const playing = this.slots.find((s) => s.status === "playing");
    const lastDone = [...this.slots].reverse().find((s) => s.status === "done");
    let anchor: number | null = null;
    if (playing) anchor = (playing.code ? this.d.getGame(playing.code)?.endsAt : null) ?? (playing.startedAt ?? this.d.now()) + this.config.gameMinutes * MIN;
    else if (lastDone?.endedAt) anchor = lastDone.endedAt;
    for (const s of this.upcoming()) {
      if (anchor !== null) s.plannedStart = Math.max(s.plannedStart, anchor + this.config.changeoverMinutes * MIN);
      anchor = s.plannedStart + this.config.gameMinutes * MIN;
    }
  }
}

import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { LIBRARY, LIBRARY_BY_ID, LibraryLine } from "./library";
import { Programme, normaliseProgramme } from "./programme";
import { reviewedStatus } from "./review";
import type { GameRecord } from "./feed";
import type { BoothConfig } from "./booth";
import { cleanTheme, type ThemeSettings } from "./themes";

/**
 * A conference event (for example "CHI 2027") groups games, an imported
 * programme, the organisers' message approvals and players' profiles.
 *
 * Stored as JSON files in DATA_DIR: <id>.json for the small, often-changed
 * parts, <id>.programme.json for the large imported programme.
 */

export type LineStatus = "pending" | "approved" | "rejected";

export interface CustomLine {
  text: string;
  status: LineStatus;
}

export interface Profile {
  id: string;
  /** Secret held by the player's device to reattach the profile in later games. */
  token: string;
  /** Linked author in the programme, if any. */
  personId: number | null;
  displayName: string;
  topic: string | null;
  /** Checked in person at the booth; required before custom lines can be approved. */
  verified: boolean;
  custom: { calling: CustomLine | null; last: CustomLine | null };
  /** Entries in archived programmes the player confirmed as theirs. */
  archive: ArchiveLink[];
  /** Self-declared: this is their first time at the conference. */
  firstTime: boolean;
  /** A contribution in the current programme they recommend (for attendees without papers). */
  championId: number | null;
  /** Permanent code that restores this profile on another device (made on first request). */
  recoveryCode?: string;
  createdAt: number;
}

export interface ArchiveLink {
  programmeId: string;
  personId: number;
}

/** A past programme kept for looking players up (e.g. CHI 2023 to 2026, CUI 2026). */
export interface ArchiveEntry {
  id: string;
  name: string;
  venue: string;
  year: number | null;
  source: EventSource;
  counts: Programme["counts"];
}

export interface EventSource {
  kind: "file" | "url";
  url: string | null;
  importedAt: number;
  /** For feeds that publish version.json (the CHI Digital Experience feeds). */
  revision: number | null;
}

interface EventRecord {
  id: string;
  name: string;
  createdAt: number;
  source: EventSource | null;
  /** Line id -> decision; lines absent here are pending. */
  lines: Record<string, { status: LineStatus; text?: string }>;
  profiles: Record<string, Profile>;
  archive: ArchiveEntry[];
  /** Booth settings, kept so a restart remembers what was tuned at the venue. */
  booth?: BoothConfig;
  /** The event's look: colours, typeface, logo. */
  theme?: ThemeSettings;
}

/** What history lists need about a finished game; the full record stays on disk. */
export interface GameSummary {
  code: string;
  endedAt: number;
  teamScores: Record<string, number>;
  players: Array<{ profileId: string | null; team: string; score: number }>;
}

const summarise = (r: GameRecord): GameSummary => ({
  code: r.code,
  endedAt: r.endedAt,
  teamScores: r.teamScores,
  players: r.players.map((p) => ({ profileId: p.profileId, team: p.team, score: p.score })),
});

export interface ConferenceEvent extends EventRecord {
  programme: Programme | null;
  /**
   * Finished games, as small summaries for history lists. Full records (with
   * every hit) live one file per game and are read when a game is opened.
   */
  games: GameSummary[];
  /** Archive programme id -> programme. */
  archived: Map<string, Programme>;
}

const MAX_CUSTOM = 90;
/** A ceiling on player profiles per event, so automatic profiles can't fill the disk. */
const MAX_PROFILES = 25_000;

export class EventStore {
  private events = new Map<string, ConferenceEvent>();
  private byToken = new Map<string, { eventId: string; profileId: string }>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  /**
   * @param options.reviewedDefaults lines without an event decision follow the
   *   organisers' reviewed sign-off (default); false leaves them pending (tests).
   */
  private reviewedDefaults: boolean;

  constructor(private dir: string | null, options: { reviewedDefaults?: boolean } = {}) {
    this.reviewedDefaults = options.reviewedDefaults ?? true;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) {
      if (!/^EV[0-9A-F]{4}\.json$/.test(f)) continue; // event records only, not programmes or archives
      try {
        const rec = JSON.parse(readFileSync(join(dir, f), "utf8")) as EventRecord;
        rec.archive ??= [];
        const pf = join(dir, `${rec.id}.programme.json`);
        const programme = existsSync(pf) ? (JSON.parse(readFileSync(pf, "utf8")) as Programme) : null;
        const games = this.loadGames(rec.id);
        const archived = new Map<string, Programme>();
        for (const a of rec.archive) {
          const af = join(dir, `${rec.id}.archive.${a.id}.json`);
          if (existsSync(af)) archived.set(a.id, JSON.parse(readFileSync(af, "utf8")) as Programme);
        }
        rec.archive = rec.archive.filter((a) => archived.has(a.id));
        this.events.set(rec.id, { ...rec, programme, archived, games });
        for (const p of Object.values(rec.profiles)) {
          p.archive ??= [];
          p.firstTime ??= false;
          p.championId ??= null;
          this.byToken.set(p.token, { eventId: rec.id, profileId: p.id });
        }
      } catch (err) {
        console.warn(`Skipping unreadable event file ${f}:`, err);
      }
    }
  }

  list() {
    return [...this.events.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  get(id: string) {
    return this.events.get(id.toUpperCase()) ?? null;
  }

  create(name: string): ConferenceEvent {
    let id: string;
    do id = `EV${randomBytes(2).toString("hex").toUpperCase()}`;
    while (this.events.has(id));
    const ev: ConferenceEvent = {
      id,
      name: name.trim().slice(0, 80) || "Untitled event",
      createdAt: Date.now(),
      source: null,
      lines: {},
      profiles: {},
      archive: [],
      programme: null,
      archived: new Map(),
      games: [],
    };
    this.events.set(id, ev);
    this.save(ev);
    return ev;
  }

  delete(id: string) {
    const ev = this.get(id);
    if (!ev) return false;
    for (const p of Object.values(ev.profiles)) this.byToken.delete(p.token);
    this.events.delete(ev.id);
    if (this.dir) {
      rmSync(join(this.dir, `${ev.id}.json`), { force: true });
      rmSync(join(this.dir, `${ev.id}.programme.json`), { force: true });
      for (const a of ev.archive) rmSync(join(this.dir, `${ev.id}.archive.${a.id}.json`), { force: true });
      rmSync(join(this.dir, `${ev.id}.logo`), { force: true });
      rmSync(join(this.dir, `${ev.id}.logo.json`), { force: true });
      rmSync(join(this.dir, `${ev.id}.games.json`), { force: true });
      rmSync(join(this.dir, `${ev.id}.games`), { recursive: true, force: true });
    }
    return true;
  }

  /** The profile's recovery code, made the first time it's asked for. */
  recoveryCode(ev: ConferenceEvent, p: Profile, make: () => string): string {
    if (!p.recoveryCode) {
      let code: string;
      do code = make();
      while (this.byRecovery(code));
      p.recoveryCode = code;
      this.save(ev);
    }
    return p.recoveryCode;
  }

  byRecovery(code: string) {
    for (const ev of this.events.values()) for (const p of Object.values(ev.profiles)) if (p.recoveryCode === code) return { ev, profile: p };
    return null;
  }

  theme(ev: ConferenceEvent): ThemeSettings {
    return cleanTheme(ev.theme);
  }

  setTheme(ev: ConferenceEvent, t: ThemeSettings) {
    ev.theme = { ...t, logo: t.logo && !!this.logo(ev) };
    this.save(ev);
  }

  /** The organisers' logo (PNG, JPEG or WebP), kept beside the event. */
  private logos = new Map<string, { type: string; data: Buffer }>();

  logo(ev: ConferenceEvent): { type: string; data: Buffer } | null {
    const cached = this.logos.get(ev.id);
    if (cached || !this.dir) return cached ?? null;
    try {
      const meta = JSON.parse(readFileSync(join(this.dir, `${ev.id}.logo.json`), "utf8")) as { type: string };
      const data = readFileSync(join(this.dir, `${ev.id}.logo`));
      const logo = { type: meta.type, data };
      this.logos.set(ev.id, logo);
      return logo;
    } catch {
      return null;
    }
  }

  setLogo(ev: ConferenceEvent, logo: { type: string; data: Buffer } | null) {
    if (logo) {
      this.logos.set(ev.id, logo);
      if (this.dir) {
        writeFileSync(join(this.dir, `${ev.id}.logo`), logo.data);
        atomicWrite(join(this.dir, `${ev.id}.logo.json`), JSON.stringify({ type: logo.type }));
      }
    } else {
      this.logos.delete(ev.id);
      if (this.dir) {
        rmSync(join(this.dir, `${ev.id}.logo`), { force: true });
        rmSync(join(this.dir, `${ev.id}.logo.json`), { force: true });
      }
    }
    ev.theme = { ...this.theme(ev), logo: !!logo };
    this.save(ev);
  }

  saveBoothConfig(ev: ConferenceEvent, cfg: BoothConfig) {
    ev.booth = cfg;
    this.save(ev);
  }

  /** The profile for a token if it belongs to this event, else a new one with just a name. */
  profileForEvent(ev: ConferenceEvent, tokens: string[], displayName: string): Profile {
    for (const t of tokens) {
      const found = this.profileByToken(t);
      if (found && found.ev.id === ev.id) return found.profile;
    }
    return this.upsertProfile(ev, null, { personId: null, displayName: displayName || "Player", topic: null });
  }

  // ---- finished games

  /** Records kept in memory when there is no data folder (tests), and a small cache otherwise. */
  private records = new Map<string, GameRecord>();
  private recentRecords: string[] = [];

  private gamesDir(eventId: string) {
    return join(this.dir!, `${eventId}.games`);
  }

  /** Summaries of an event's games, moving an older single-file history into one file per game. */
  private loadGames(eventId: string): GameSummary[] {
    if (!this.dir) return [];
    const dir = this.gamesDir(eventId);
    const legacy = join(this.dir, `${eventId}.games.json`);
    if (existsSync(legacy)) {
      mkdirSync(dir, { recursive: true });
      for (const r of JSON.parse(readFileSync(legacy, "utf8")) as GameRecord[]) atomicWrite(join(dir, `${r.code}.json`), JSON.stringify(r));
      rmSync(legacy, { force: true });
    }
    if (!existsSync(dir)) return [];
    const out: GameSummary[] = [];
    for (const f of readdirSync(dir)) {
      if (!/^[0-9A-Z]+\.json$/.test(f)) continue;
      try {
        out.push(summarise(JSON.parse(readFileSync(join(dir, f), "utf8")) as GameRecord));
      } catch {
        /* skip a damaged record */
      }
    }
    return out;
  }

  addGameRecord(ev: ConferenceEvent, record: GameRecord) {
    ev.games = [...ev.games.filter((g) => g.code !== record.code), summarise(record)];
    if (this.dir) {
      mkdirSync(this.gamesDir(ev.id), { recursive: true });
      atomicWrite(join(this.gamesDir(ev.id), `${record.code}.json`), JSON.stringify(record));
    }
    this.remember(ev.id, record);
  }

  /** A game's full record: from memory if recent, otherwise from its file. */
  gameRecord(ev: ConferenceEvent, code: string): GameRecord | null {
    const c = code.toUpperCase();
    if (!/^[0-9A-Z]{1,12}$/.test(c) || !ev.games.some((g) => g.code === c)) return null;
    const cached = this.records.get(`${ev.id}:${c}`);
    if (cached || !this.dir) return cached ?? null;
    try {
      const r = JSON.parse(readFileSync(join(this.gamesDir(ev.id), `${c}.json`), "utf8")) as GameRecord;
      this.remember(ev.id, r);
      return r;
    } catch {
      return null;
    }
  }

  private remember(eventId: string, r: GameRecord) {
    const key = `${eventId}:${r.code}`;
    this.records.set(key, r);
    if (!this.dir) return; // tests: keep everything
    this.recentRecords = [...this.recentRecords.filter((k) => k !== key), key];
    while (this.recentRecords.length > 30) this.records.delete(this.recentRecords.shift()!);
  }

  /** Games a profile played, newest first. */
  gamesOf(ev: ConferenceEvent, profileId: string) {
    return ev.games.filter((g) => g.players.some((p) => p.profileId === profileId)).sort((a, b) => b.endedAt - a.endedAt);
  }

  /** Take a removed profile out of its games' records. */
  private forgetGames(ev: ConferenceEvent, profileId: string) {
    for (const g of ev.games) {
      if (!g.players.some((p) => p.profileId === profileId)) continue;
      for (const p of g.players) if (p.profileId === profileId) p.profileId = null;
      const r = this.gameRecord(ev, g.code);
      if (!r) continue;
      for (const p of r.players) if (p.profileId === profileId) p.profileId = null;
      if (this.dir) atomicWrite(join(this.gamesDir(ev.id), `${r.code}.json`), JSON.stringify(r));
    }
  }

  // ---- archive of past programmes

  /** Add a past programme for look-ups. Re-importing the same venue and year replaces it. Throws ProgrammeError. */
  addArchive(ev: ConferenceEvent, raw: unknown, source: Omit<EventSource, "importedAt">): ArchiveEntry {
    const prog = normaliseProgramme(raw);
    const { venue, year, name } = prog.conference;
    const existing = ev.archive.find((a) => a.venue === venue && a.year === year);
    const entry: ArchiveEntry = {
      id: existing?.id ?? `A${randomBytes(3).toString("hex").toUpperCase()}`,
      name,
      venue,
      year,
      source: { ...source, importedAt: Date.now() },
      counts: prog.counts,
    };
    ev.archive = [...ev.archive.filter((a) => a.id !== entry.id), entry].sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.venue.localeCompare(b.venue));
    ev.archived.set(entry.id, prog);
    if (this.dir) atomicWrite(join(this.dir, `${ev.id}.archive.${entry.id}.json`), JSON.stringify(prog));
    this.save(ev);
    return entry;
  }

  removeArchive(ev: ConferenceEvent, archiveId: string) {
    if (!ev.archive.some((a) => a.id === archiveId)) return false;
    ev.archive = ev.archive.filter((a) => a.id !== archiveId);
    ev.archived.delete(archiveId);
    for (const p of Object.values(ev.profiles)) p.archive = p.archive.filter((l) => l.programmeId !== archiveId);
    if (this.dir) rmSync(join(this.dir, `${ev.id}.archive.${archiveId}.json`), { force: true });
    this.save(ev);
    return true;
  }

  /** Throws ProgrammeError if the data isn't a usable export. */
  importProgramme(ev: ConferenceEvent, raw: unknown, source: Omit<EventSource, "importedAt">) {
    ev.programme = normaliseProgramme(raw);
    ev.source = { ...source, importedAt: Date.now() };
    // Profiles stay linked by person id, which is stable within an edition.
    this.save(ev, true);
    return ev.programme;
  }

  // ---- message library

  /** The library as this event sees it: each line with its decision and any edited text. */
  library(ev: ConferenceEvent): Array<LibraryLine & { status: LineStatus; original: string }> {
    return LIBRARY.map((l) => {
      const d = ev.lines[l.id];
      const fallback: LineStatus = this.reviewedDefaults ? reviewedStatus(l.id) : "pending";
      return { ...l, original: l.text, text: d?.text ?? l.text, status: d?.status ?? fallback };
    });
  }

  approved(ev: ConferenceEvent, kind?: LibraryLine["kind"]) {
    return this.library(ev).filter((l) => l.status === "approved" && (!kind || l.kind === kind));
  }

  setLine(ev: ConferenceEvent, lineId: string, status: LineStatus, text?: string) {
    const base = LIBRARY_BY_ID.get(lineId);
    if (!base) return false;
    const clean = text?.trim();
    ev.lines[lineId] = { status, ...(clean && clean !== base.text ? { text: clean.slice(0, 160) } : {}) };
    this.save(ev);
    return true;
  }

  /** Forget this event's decisions for a kind (or all), returning to the reviewed defaults. */
  resetLines(ev: ConferenceEvent, kind?: LibraryLine["kind"]) {
    for (const l of LIBRARY) if (!kind || l.kind === kind) delete ev.lines[l.id];
    this.save(ev);
  }

  setAll(ev: ConferenceEvent, status: LineStatus, kind?: LibraryLine["kind"]) {
    for (const l of LIBRARY) if (!kind || l.kind === kind) ev.lines[l.id] = { ...ev.lines[l.id], status };
    this.save(ev);
  }

  // ---- profiles

  profileByToken(token: string) {
    const ref = this.byToken.get(token);
    if (!ref) return null;
    const ev = this.events.get(ref.eventId);
    const profile = ev?.profiles[ref.profileId];
    return ev && profile ? { ev, profile } : null;
  }

  /** Create or update the profile behind `token` (a new profile when the token is unknown). */
  upsertProfile(
    ev: ConferenceEvent,
    token: string | null,
    input: {
      personId: number | null;
      displayName: string;
      topic: string | null;
      customCalling?: string | null;
      customLast?: string | null;
      archive?: ArchiveLink[];
      firstTime?: boolean;
      championId?: number | null;
    },
  ): Profile {
    const existing = token ? this.profileByToken(token) : null;
    if (!(existing && existing.ev.id === ev.id) && Object.keys(ev.profiles).length >= MAX_PROFILES) {
      throw new Error("This event has reached its limit of player profiles.");
    }
    const p: Profile =
      existing && existing.ev.id === ev.id
        ? existing.profile
        : {
            id: randomBytes(6).toString("hex"),
            token: randomBytes(24).toString("base64url"),
            personId: null,
            displayName: "",
            topic: null,
            verified: false,
            custom: { calling: null, last: null },
            archive: [],
            firstTime: false,
            championId: null,
            createdAt: Date.now(),
          };
    const person = input.personId !== null ? ev.programme?.people[input.personId] : undefined;
    if (input.personId !== null && !person) throw new Error("That author isn't in this event's programme.");
    if (person && p.personId !== person.id) p.verified = false; // a new identity needs a new check
    p.personId = person?.id ?? null;
    p.displayName = (person?.name ?? input.displayName).trim().slice(0, 40);
    p.topic = input.topic?.trim().slice(0, 40) || null;
    const setCustom = (slot: "calling" | "last", text: string | null | undefined) => {
      if (text === undefined) return;
      const clean = text?.trim().slice(0, MAX_CUSTOM) ?? "";
      if (!clean) p.custom[slot] = null;
      else if (p.custom[slot]?.text !== clean) p.custom[slot] = { text: clean, status: "pending" };
    };
    setCustom("calling", input.customCalling);
    setCustom("last", input.customLast);
    if (input.archive) {
      for (const l of input.archive) {
        if (!ev.archived.get(l.programmeId)?.people[l.personId]) throw new Error("One of those past entries isn't in this event's archive.");
      }
      // One entry per archived programme, at most 20 in all
      const seen = new Set<string>();
      p.archive = input.archive.filter((l) => !seen.has(l.programmeId) && seen.add(l.programmeId)).slice(0, 20);
    }
    if (!person && p.archive.length) {
      // Not an author this year: use their name from the newest confirmed past entry
      const newest = [...p.archive].sort((a, b) => (ev.archive.find((x) => x.id === b.programmeId)?.year ?? 0) - (ev.archive.find((x) => x.id === a.programmeId)?.year ?? 0))[0]!;
      p.displayName = ev.archived.get(newest.programmeId)!.people[newest.personId]!.name.slice(0, 40);
    }
    if (input.firstTime !== undefined) p.firstTime = input.firstTime;
    if (input.championId !== undefined) {
      if (input.championId !== null && !ev.programme?.contents[input.championId]) throw new Error("That paper isn't in this event's programme.");
      p.championId = input.championId;
    }
    ev.profiles[p.id] = p;
    this.byToken.set(p.token, { eventId: ev.id, profileId: p.id });
    this.save(ev);
    return p;
  }

  reviewProfile(ev: ConferenceEvent, profileId: string, change: { verified?: boolean; calling?: LineStatus; last?: LineStatus }) {
    const p = ev.profiles[profileId];
    if (!p) return null;
    if (change.verified !== undefined) p.verified = change.verified;
    if (change.calling && p.custom.calling) p.custom.calling.status = change.calling;
    if (change.last && p.custom.last) p.custom.last.status = change.last;
    this.save(ev);
    return p;
  }

  deleteProfile(ev: ConferenceEvent, profileId: string) {
    const p = ev.profiles[profileId];
    if (!p) return false;
    this.byToken.delete(p.token);
    delete ev.profiles[profileId];
    this.forgetGames(ev, profileId);
    this.save(ev);
    return true;
  }

  /** Custom lines reach the screen only when approved and the profile is verified. */
  customLine(p: Profile, slot: "calling" | "last"): string | null {
    const c = p.custom[slot];
    return p.verified && c?.status === "approved" ? c.text : null;
  }

  // ---- persistence (debounced; the programme only when it changes)

  private save(ev: ConferenceEvent, withProgramme = false) {
    if (!this.dir) return;
    const dir = this.dir;
    if (withProgramme) atomicWrite(join(dir, `${ev.id}.programme.json`), JSON.stringify(ev.programme));
    // Gather changes and write at most once a second; a pending write isn't
    // pushed back, so a steady stream of changes can't postpone it forever
    if (this.timers.has(ev.id)) return;
    this.timers.set(
      ev.id,
      setTimeout(() => {
        this.timers.delete(ev.id);
        if (!this.events.has(ev.id)) return;
        const { programme: _p, archived: _a, games: _g, ...rec } = ev;
        atomicWrite(join(dir, `${ev.id}.json`), JSON.stringify(rec));
      }, 1000),
    );
  }

  /** Write any pending changes now (tests, shutdown). */
  flush() {
    for (const [id, t] of this.timers) {
      clearTimeout(t);
      const ev = this.events.get(id);
      if (ev && this.dir) {
        const { programme: _p, archived: _a, games: _g, ...rec } = ev;
        atomicWrite(join(this.dir, `${ev.id}.json`), JSON.stringify(rec));
      }
    }
    this.timers.clear();
  }
}

function atomicWrite(path: string, data: string) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

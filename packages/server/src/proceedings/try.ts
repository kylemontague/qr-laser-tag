import { vestCode, type GameRules } from "@qrlt/protocol";
import type { GameSession } from "../engine";
import type { ConferenceEvent, EventStore } from "./events";
import { makeDemoProgramme } from "./demo-programme";

/**
 * "Try it" (/try): an always-open practice game for judges and visitors with
 * only a laptop and a phone. The laptop shows the scoreboard and two practice
 * players' bibs; the visitor's phone joins through /try/join and aims its
 * camera at the bibs on the screen. The practice players tag them back now
 * and then.
 *
 * A game starts when the first visitor joins and runs for a few minutes.
 * When it ends, the closing ceremony plays, and a new game waits for the
 * next visitor. Practice players have clearly fictional names and champion
 * papers from the programme, so the cards promote real work without
 * speaking for anyone.
 */

const DEMO_NAME = "Try QR Laser Tag (demo)";
export const isDemoEvent = (ev: { name: string }) => ev.name === DEMO_NAME;
const DEMO_SOURCE = "generated:demo";
const GAME_MS = 4 * 60_000;

const BOTS = [
  { name: "Reviewer Two", vest: "91" },
  { name: "Session Chair", vest: "92" },
] as const;

const TRY_RULES: Partial<GameRules> = {
  durationMs: GAME_MS,
  maxTeamSize: 5,
  autoAssignVests: true,
  teamAssignment: "balance",
  allowCameraControllers: true,
  allowSimulatorControllers: true,
  respawnMs: 6000,
  damage: { front: 34, back: 50 },
  maxAmmo: 20,
};

export interface TryDeps {
  events: EventStore;
  sessions: Map<string, GameSession>;
  createSession: (rules: Partial<GameRules>, eventId: string | null) => GameSession;
  /** Attach a profile to a player in a game (for the practice players' champion papers). */
  link: (code: string, playerId: string, profileToken: string) => void;
  now: () => number;
  rnd?: () => number;
}

interface Bot {
  playerId: string;
  name: string;
  vest: string;
  nextShotAt: number;
  n: number;
}

export class TryArena {
  code: string | null = null;
  private bots: Bot[] = [];
  private eventId: string | null = null;
  private rnd: () => number;

  constructor(private d: TryDeps) {
    this.rnd = d.rnd ?? Math.random;
  }

  /** The demo event, with a fictional programme dated around today. */
  event(): ConferenceEvent {
    let ev = this.eventId ? this.d.events.get(this.eventId) : null;
    ev ??= this.d.events.list().find((e) => e.name === DEMO_NAME) ?? this.d.events.create(DEMO_NAME);
    this.eventId = ev.id;
    // Refresh the generated programme when its dates have passed; leave a programme the referee imported alone
    const stale = !ev.programme || (ev.source?.url === DEMO_SOURCE && (ev.programme.conference.end ?? 0) < this.d.now());
    if (stale && (!ev.source || ev.source.url === DEMO_SOURCE)) {
      const start = new Date(this.d.now() + 86_400_000).toISOString().slice(0, 10); // talks from tomorrow
      this.d.events.importProgramme(ev, makeDemoProgramme(start), { kind: "file", url: DEMO_SOURCE, revision: null });
    }
    return ev;
  }

  /** The game a visitor should join now: the running one, or a new one waiting for them. */
  current(): GameSession {
    const g = this.code ? this.d.sessions.get(this.code) : null;
    if (g && g.status !== "ended") return g;
    return this.newGame();
  }

  view(origin: string) {
    const g = this.current();
    return {
      eventId: this.eventId,
      code: g.code,
      status: g.status,
      joinUrl: `${origin}/try/join`,
      bots: this.bots.map((b) => ({ name: b.name, team: g.playerState(b.playerId)?.team ?? null, vest: b.vest, bib: vestCode(b.vest, "front") })),
    };
  }

  /** Called every server tick. */
  tick() {
    const g = this.code ? this.d.sessions.get(this.code) : null;
    if (!g) return;
    const humans = g.playerIds().filter((id) => !this.bots.some((b) => b.playerId === id));
    // Start as soon as a visitor is in
    if (g.status === "lobby" && humans.length) {
      g.start();
      const now = this.d.now();
      for (const b of this.bots) b.nextShotAt = now + 8000 + this.rnd() * 8000;
      return;
    }
    if (g.status !== "running") return;
    const now = this.d.now();
    for (const b of this.bots) {
      if (now < b.nextShotAt) continue;
      b.nextShotAt = now + 12_000 + this.rnd() * 14_000;
      const me = g.playerState(b.playerId);
      if (!me?.alive) continue;
      const targets = humans.map((id) => g.playerState(id)).filter((p) => p && p.alive && p.connected && p.team !== me.team && p.vestId);
      const target = targets.at(Math.floor(this.rnd() * targets.length));
      if (!target) continue;
      const shotId = `bot-${g.code}-${b.vest}-${b.n++}`;
      g.handle(b.playerId, { v: 1, id: `${shotId}-f`, type: "fire", shotId } as never);
      // About two in three practice shots land; the rest are misses
      if (this.rnd() < 0.65) {
        g.handle(b.playerId, { v: 1, id: `${shotId}-t`, type: "target_detected", shotId, code: vestCode(target.vestId!, this.rnd() < 0.7 ? "front" : "back") } as never);
      }
    }
  }

  private newGame(): GameSession {
    const ev = this.event();
    const g = this.d.createSession(TRY_RULES, ev.id);
    this.code = g.code;
    this.bots = [];
    const programme = ev.programme;
    const papers = programme ? Object.values(programme.contents) : [];
    BOTS.forEach((spec, i) => {
      const r = g.join(spec.name);
      if (!r.ok) return;
      let m = 0;
      const send = (body: object) => g.handle(r.playerId, { v: 1, id: `${g.code}-${spec.vest}-setup-${m++}`, ...body } as never);
      send({ type: "controller_status", connected: true, capabilities: { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "simulator" } });
      send({ type: "register_vest", vestId: spec.vest });
      send({ type: "ready", ready: true });
      // Each practice player champions a paper from the programme (the same one each time)
      const existing = Object.values(ev.profiles).find((p) => p.displayName === spec.name && p.personId === null);
      const paper = papers[(i * 3) % Math.max(1, papers.length)];
      const profile = this.d.events.upsertProfile(ev, existing?.token ?? null, {
        personId: null,
        displayName: spec.name,
        topic: null,
        championId: paper?.id ?? null,
      });
      this.d.link(g.code, r.playerId, profile.token);
      this.bots.push({ playerId: r.playerId, name: spec.name, vest: spec.vest, nextShotAt: Infinity, n: 0 });
    });
    return g;
  }
}

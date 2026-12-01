import type { GameEvent, GameSession } from "../engine";
import type { ConferenceEvent, EventStore, Profile } from "./events";
import type { LibraryLine } from "./library";
import { PersonFacts, personFacts } from "./programme";
import { talkStatus, whenPhrase, TalkStatus } from "./when";

/**
 * Turns game events into what the audience sees on the scoreboard: a card
 * for every hit (the shooter's calling card, the hit player's last words and
 * their work), Worms-style commentary, and a closing ceremony.
 *
 * Only lines the organisers approved for the event are used, and custom
 * lines only when approved and the player has been verified at the booth.
 * Without an event, cards show names only.
 */

export interface PublicPlayer {
  name: string;
  team: string;
  institution: string | null;
}

export interface PublicWork {
  title: string;
  type: string;
  award: string | null;
  link: string;
  talk: { title: string; when: string; room: string | null; status: TalkStatus } | null;
}

export interface FeedCard {
  seq: number;
  at: number;
  kind: "hit" | "elimination" | "commentary";
  shooter?: PublicPlayer;
  target?: PublicPlayer;
  lines: Array<{ role: "calling" | "last" | "commentary"; text: string }>;
  work?: PublicWork | null;
}

export interface Ceremony {
  title: string;
  awards: Array<{ award: string; player: PublicPlayer; line: string | null; work: PublicWork | null }>;
  credits: Array<{ player: PublicPlayer; seconds: number; score: number; hits: number; eliminations: number; accuracy: number | null; works: PublicWork[]; lastWords: string | null; topic: string | null }>;
  closing: string;
}

const MAX_CARDS = 60;
const COMMENTARY_GAP_MS = 6000;
const TITLE_MAX = 64;

const clip = (s: string, n = TITLE_MAX) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const pick = <T,>(xs: T[], rnd: () => number): T | undefined => xs.at(Math.floor(rnd() * xs.length));

/** Fill {slots}; null when the line needs a slot this player doesn't have. */
export function fillLine(text: string, slots: Record<string, string | null | undefined>): string | null {
  let missing = false;
  const out = text.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = slots[k];
    if (v === null || v === undefined || v === "") missing = true;
    return v ?? "";
  });
  if (missing) return null;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export function workLink(title: string, doi: string | null) {
  return doi ?? `https://dl.acm.org/action/doSearch?AllField=${encodeURIComponent(title)}`;
}

interface Stats {
  hitsTaken: number;
  streak: number;
  dry: number;
  shots: number;
  hits: number;
  targets: Set<string>;
  lastHitBy: string | null;
  friendly: number;
  fired: Set<string>; // commentary triggers already used
}

export class GameFeed {
  private cards: FeedCard[] = [];
  private seq = 0;
  private stats = new Map<string, Stats>();
  private used = new Set<string>();
  private lastCommentaryAt = -Infinity;
  private firstHitDone = false;
  private lastHitShooter: string | null = null;
  private firstHitShooter: string | null = null;
  private startedAt: number | null = null;
  ceremony: Ceremony | null = null;

  constructor(
    private session: GameSession,
    private store: EventStore | null,
    private event: ConferenceEvent | null,
    private profileOf: (playerId: string) => Profile | null,
    private now: () => number = Date.now,
    private rnd: () => number = Math.random,
  ) {
    session.onEvent = (e) => this.onEvent(e);
  }

  since(seq: number) {
    return { seq: this.seq, cards: this.cards.filter((c) => c.seq > seq) };
  }

  /** Called on the server's tick for time-based commentary. */
  tick() {
    if (this.session.status !== "running" || this.startedAt === null) return;
    if (this.now() - this.startedAt < 3 * 60_000) return;
    for (const id of this.session.playerIds()) {
      const st = this.stat(id);
      const ps = this.session.playerState(id);
      if (ps?.connected && st.hitsTaken === 0) this.commentary("untouched_3min", id, {});
    }
  }

  // ---------------------------------------------------------------- events

  private onEvent(e: GameEvent) {
    switch (e.type) {
      case "started":
        this.startedAt = e.at;
        this.stats.clear();
        this.ceremony = null;
        this.firstHitDone = false;
        this.firstHitShooter = null;
        this.lastHitShooter = null;
        return;
      case "ended":
        if (this.lastHitShooter) this.commentary("last_hit", this.lastHitShooter, {}, true);
        this.ceremony = this.buildCeremony();
        return;
      case "shot": {
        const st = this.stat(e.shooterId);
        st.shots++;
        if (e.outcome === "hit" || e.outcome === "eliminated") {
          st.hits++;
          st.dry = 0;
        } else if (e.outcome === "miss" || e.outcome === "unknown_target" || e.outcome === "friendly") {
          st.dry++;
          if (st.dry === 8) this.commentary("dry_8", e.shooterId, { count: String(st.dry) });
        }
        if (e.outcome === "friendly") {
          st.friendly++;
          this.commentary("friendly", e.shooterId, {});
        }
        if (st.shots >= 10 && st.hits / st.shots > 0.3) {
          this.commentary("accuracy_30", e.shooterId, { accuracy: String(Math.round((100 * st.hits) / st.shots)) });
        }
        return;
      }
      case "pickup":
        this.commentary(e.effect === "ammo" ? "pickup_ammo" : "pickup_health", e.playerId, {});
        return;
      case "ammo_empty":
        this.commentary("ammo_empty", e.playerId, {});
        return;
      case "hit":
        this.onHit(e);
        return;
    }
  }

  private onHit(e: Extract<GameEvent, { type: "hit" }>) {
    const shooter = this.stat(e.shooterId);
    const target = this.stat(e.targetId);
    const revenge = shooter.lastHitBy === e.targetId;
    shooter.streak++;
    shooter.targets.add(e.targetId);
    target.hitsTaken++;
    target.streak = 0;
    target.lastHitBy = e.shooterId;
    this.lastHitShooter = e.shooterId;

    const lines: FeedCard["lines"] = [];
    const calling = this.callingCard(e.shooterId, e.targetId);
    if (calling) lines.push({ role: "calling", text: calling });
    if (e.eliminated) {
      const last = this.lastWords(e.targetId);
      if (last) lines.push({ role: "last", text: last });
    }
    this.push({
      kind: e.eliminated ? "elimination" : "hit",
      shooter: this.publicPlayer(e.shooterId),
      target: this.publicPlayer(e.targetId),
      lines,
      work: this.mainWork(e.targetId),
    });

    if (!this.firstHitDone) {
      this.firstHitDone = true;
      this.firstHitShooter = e.shooterId;
      this.commentary("first_hit", e.shooterId, {}, true);
    }
    if (revenge) this.commentary("revenge", e.shooterId, { target: this.name(e.targetId) });
    if (shooter.streak === 3) this.commentary("streak_3", e.shooterId, { count: "3" });
    if (shooter.targets.size === 5) this.commentary("distinct_5", e.shooterId, { count: "5" });
    if (target.hitsTaken === 3) this.commentary("hit_3_today", e.targetId, { count: "3" });
    if (target.hitsTaken === 5) this.commentary("hit_5", e.targetId, { count: "5" });
  }

  // ---------------------------------------------------------------- lines

  private approved(kind: LibraryLine["kind"]) {
    return this.event && this.store ? this.store.approved(this.event, kind) : [];
  }

  /** Slots describing a player, as the speaker of a line. */
  private slots(playerId: string): Record<string, string | null> {
    const facts = this.facts(playerId);
    const profile = this.profileOf(playerId);
    const tz = this.event?.programme?.conference.timeZone ?? "UTC";
    const talk = facts?.talk ?? null;
    return {
      topic: profile?.topic ?? facts?.topic ?? null,
      paper: facts?.works[0] ? clip(facts.works[0].title) : null,
      talk: talk ? clip(talk.title) : null,
      when: talk && talk.start > this.now() ? whenPhrase(talk.start, this.now(), tz) : null,
      room: talk?.room ?? null,
      institution: facts?.institution ?? null,
    };
  }

  private choose(candidates: Array<{ id: string; text: string }>, slots: Record<string, string | null | undefined>): string | null {
    const filled = candidates
      .map((c) => ({ id: c.id, text: fillLine(c.text, slots) }))
      .filter((c): c is { id: string; text: string } => !!c.text);
    const fresh = filled.filter((c) => !this.used.has(c.id));
    const chosen = pick(fresh.length ? fresh : filled, this.rnd);
    if (!chosen) return null;
    this.used.add(chosen.id);
    if (this.used.size > 40) this.used.delete(this.used.values().next().value as string);
    return chosen.text;
  }

  private callingCard(shooterId: string, targetId: string): string | null {
    const profile = this.profileOf(shooterId);
    const custom = profile && this.store ? this.store.customLine(profile, "calling") : null;
    if (custom && this.rnd() < 0.5) return custom;
    const target = this.facts(targetId);
    return this.choose(this.approved("calling"), {
      ...this.slots(shooterId),
      shooter: this.name(shooterId),
      target: this.name(targetId),
      targetInstitution: target?.institution ?? null,
    });
  }

  private lastWords(targetId: string): string | null {
    const profile = this.profileOf(targetId);
    const custom = profile && this.store ? this.store.customLine(profile, "last") : null;
    if (custom && this.rnd() < 0.5) return custom;
    const slots = { ...this.slots(targetId), target: this.name(targetId) };
    const talk = this.facts(targetId)?.talk;
    if (talk && this.rnd() < 0.6) {
      const status = talkStatus(talk.start, talk.end, this.now());
      const fits = this.approved("schedule").filter((l) => l.when === status || (status === "soon" && l.when === "upcoming"));
      const line = this.choose(fits, slots);
      if (line) return line;
    }
    return this.choose(this.approved("last"), slots);
  }

  private commentary(trigger: string, playerId: string, extra: Record<string, string>, force = false) {
    const st = this.stat(playerId);
    if (st.fired.has(trigger)) return;
    const now = this.now();
    if (!force && now - this.lastCommentaryAt < COMMENTARY_GAP_MS) return;
    const lines = this.approved("commentary").filter((l) => l.trigger === trigger);
    const text = this.choose(lines, { player: this.name(playerId), ...extra });
    if (!text) return;
    st.fired.add(trigger);
    this.lastCommentaryAt = now;
    this.push({ kind: "commentary", lines: [{ role: "commentary", text }], shooter: this.publicPlayer(playerId) });
  }

  // ---------------------------------------------------------------- facts

  private facts(playerId: string): PersonFacts | null {
    const pid = this.profileOf(playerId)?.personId;
    const prog = this.event?.programme;
    return pid != null && prog ? personFacts(prog, pid, this.now()) : null;
  }

  private name(playerId: string) {
    return this.session.playerState(playerId)?.displayName ?? "Someone";
  }

  private publicPlayer(playerId: string): PublicPlayer {
    const ps = this.session.playerState(playerId);
    return { name: ps?.displayName ?? "Someone", team: ps?.team ?? "solo", institution: this.facts(playerId)?.institution ?? null };
  }

  private publicWorks(facts: PersonFacts | null): PublicWork[] {
    if (!facts) return [];
    const tz = this.event?.programme?.conference.timeZone ?? "UTC";
    const now = this.now();
    return facts.works.map((w) => {
      const t = w.talks.find((x) => x.end > now) ?? w.talks.at(-1) ?? null;
      return {
        title: w.title,
        type: w.type,
        award: w.award,
        link: workLink(w.title, w.doi),
        talk: t ? { title: w.title, when: t.start > now ? whenPhrase(t.start, now, tz) : "", room: t.room, status: talkStatus(t.start, t.end, now) } : null,
      };
    });
  }

  /** The work to show for a player: the one with their next talk, else their first. */
  private mainWork(playerId: string): PublicWork | null {
    const facts = this.facts(playerId);
    const works = this.publicWorks(facts);
    const next = facts?.talk?.title;
    return works.find((w) => w.title === next) ?? works[0] ?? null;
  }

  private stat(id: string): Stats {
    let s = this.stats.get(id);
    if (!s) {
      s = { hitsTaken: 0, streak: 0, dry: 0, shots: 0, hits: 0, targets: new Set(), lastHitBy: null, friendly: 0, fired: new Set() };
      this.stats.set(id, s);
    }
    return s;
  }

  private push(card: Omit<FeedCard, "seq" | "at">) {
    this.cards.push({ ...card, seq: ++this.seq, at: this.now() });
    if (this.cards.length > MAX_CARDS) this.cards.shift();
  }

  // ---------------------------------------------------------------- ceremony

  private buildCeremony(): Ceremony {
    const ids = this.session.playerIds();
    const ps = ids.map((id) => ({ id, s: this.session.playerState(id)!, st: this.stat(id) }));
    const awardLines = this.approved("award");
    const awards: Ceremony["awards"] = [];
    const give = (award: string, winner: (typeof ps)[number] | undefined, count?: number) => {
      if (!winner) return;
      const line = awardLines.find((l) => l.award === award);
      awards.push({
        award,
        player: this.publicPlayer(winner.id),
        line: line ? fillLine(line.text, { player: winner.s.displayName, count: count !== undefined ? String(count) : null }) : null,
        work: this.mainWork(winner.id),
      });
    };
    const best = <T,>(xs: T[], key: (x: T) => number) => (xs.length ? xs.reduce((a, b) => (key(b) > key(a) ? b : a)) : undefined);
    const top = best(ps, (p) => p.s.score);
    if (top && top.s.score > 0) give("Best Paper Award", top);
    const cited = best(ps, (p) => p.st.hitsTaken);
    if (cited && cited.st.hitsTaken > 0) give("Most Cited", cited);
    const impact = best(ps, (p) => p.s.eliminations);
    if (impact && impact.s.eliminations > 0) give("Highest Impact", impact, impact.s.eliminations);
    const reviewer = best(ps.filter((p) => p.st.shots >= 10), (p) => p.st.hits / p.st.shots);
    if (reviewer) give("Best Reviewer", reviewer);
    const selfCite = best(ps, (p) => p.st.friendly);
    if (selfCite && selfCite.st.friendly > 0) give("Self-Citation Award", selfCite);
    if (this.firstHitShooter) give("Early Career Award", ps.find((p) => p.id === this.firstHitShooter));
    const tenure = ps.filter((p) => p.s.connected).sort((a, b) => a.st.hitsTaken - b.st.hitsTaken)[0];
    if (tenure && ps.length > 1) give("Tenure Track", tenure);
    const explore = best(ps, (p) => p.st.shots);
    if (explore && explore.st.shots > 0) give("Most Exploratory", explore, explore.st.shots);

    const topScore = Math.max(1, ...ps.map((p) => p.s.score));
    const credits = ps
      .sort((a, b) => a.s.score - b.s.score)
      .map((p) => {
        const profile = this.profileOf(p.id);
        const facts = this.facts(p.id);
        const lastLine = profile && this.store ? this.store.customLine(profile, "last") : null;
        return {
          player: this.publicPlayer(p.id),
          seconds: Math.round(5 + (15 * Math.max(0, p.s.score)) / topScore),
          score: p.s.score,
          hits: p.s.hits,
          eliminations: p.s.eliminations,
          accuracy: p.st.shots ? Math.round((100 * p.st.hits) / p.st.shots) : null,
          works: this.publicWorks(facts).slice(0, 3),
          lastWords: lastLine,
          topic: profile?.topic ?? facts?.topic ?? null,
        };
      });
    return {
      title: `The Proceedings of Game ${this.session.code}. Thank you for playing.`,
      awards,
      credits,
      closing: "All hits were peer reviewed. Please cite responsibly.",
    };
  }
}

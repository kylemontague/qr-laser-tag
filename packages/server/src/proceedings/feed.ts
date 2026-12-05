import type { GameEvent, GameSession } from "../engine";
import type { ConferenceEvent, EventStore, Profile } from "./events";
import type { LibraryLine } from "./library";
import { Identity, LinkedWork, publicIdentityOf, claimPolicyActive, ordinal, sharedWork } from "./identity";
import { canonicalEditionKey, type ProgrammeContent } from "./programme";
import { disclosureFingerprint } from "./history-projection";
import { canDisclose } from "./claims";
import { talkStatus, whenPhrase, TalkStatus } from "./when";

/**
 * Turns game events into what the audience sees on the scoreboard: a card
 * for every hit (the shooter's calling card, a line about how the two
 * players are connected, the hit player's last words and their work, and a
 * pointer to their other papers), Worms-style commentary, and a closing
 * ceremony.
 *
 * Only lines the organisers approved for the event are used, and custom
 * lines only when approved and the player has been verified at the booth.
 * Everything said about a player comes from programme entries they
 * confirmed as theirs. Without an event, cards show names only.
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
  /** For past papers: where and when, e.g. "CSCW 2025". */
  venue?: string | null;
  /** For attendees: the player recommending this paper. */
  recommendedBy?: string | null;
  verification?: "claimed" | "verified";
  provenance?: {
    kind: "authorship" | "recommendation";
    editionKey: string;
    contentId: number;
    personId?: number;
    claimRevision?: number;
  };
}

export type LineRole = "calling" | "relationship" | "last" | "discovery" | "commentary";

export interface FeedCard {
  seq: number;
  at: number;
  kind: "hit" | "elimination" | "commentary";
  shooter?: PublicPlayer;
  target?: PublicPlayer;
  lines: Array<{ role: LineRole; text: string }>;
  work?: PublicWork | null;
}

export interface Ceremony {
  title: string;
  awards: Array<{ award: string; player: PublicPlayer; line: string | null; work: PublicWork | null }>;
  credits: Array<{
    player: PublicPlayer;
    seconds: number;
    score: number;
    hits: number;
    eliminations: number;
    accuracy: number | null;
    works: PublicWork[];
    lastWords: string | null;
    topic: string | null;
  }>;
  closing: string;
}

/** One moment in a game's history: every hit and commentary line, with the score after it. */
export interface RecordEvent {
  at: number;
  kind: "hit" | "elimination" | "commentary";
  shooter: string | null;
  shooterTeam: string | null;
  target: string | null;
  targetTeam: string | null;
  points: number;
  lines: Array<{ role: LineRole; text: string }>;
  teamScores: Record<string, number>;
}

export interface RecordPlayer {
  playerId: string;
  /** Links the game to this person's history. */
  profileId: string | null;
  name: string;
  team: string;
  institution: string | null;
  score: number;
  hits: number;
  eliminations: number;
  deaths: number;
  shots: number;
  accuracy: number | null;
  works: PublicWork[];
  claimRevision?: number | null;
}

/** Everything about a finished game that players can look back on. */
export interface GameRecord {
  code: string;
  disclosure?: { version: 1; fingerprint: string };
  startedAt: number | null;
  endedAt: number;
  mode: string;
  teamScores: Record<string, number>;
  players: RecordPlayer[];
  timeline: RecordEvent[];
  awards: Array<{ award: string; name: string; line: string | null }>;
}

const MAX_CARDS = 60;
const MAX_TIMELINE = 500;
/** Keeps the closing ceremony short: about a minute of awards before the credits. */
const MAX_AWARDS = 7;
const COMMENTARY_GAP_MS = 6000;
const TITLE_MAX = 64;

const clip = (s: string, n = TITLE_MAX) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const pick = <T,>(xs: T[], rnd: () => number): T | undefined => xs.at(Math.floor(rnd() * xs.length));
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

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
  hitsMade: number;
  streak: number;
  dry: number;
  shots: number;
  hits: number;
  targets: Set<string>;
  institutions: Set<string>;
  lastHitBy: string | null;
  friendly: number;
  championShown: number;
  fired: Set<string>; // commentary triggers already used for this player
}

export class GameFeed {
  private cards: FeedCard[] = [];
  private seq = 0;
  private stats = new Map<string, Stats>();
  private used = new Set<string>();
  private pairsSaid = new Set<string>();
  private lastCommentaryAt = -Infinity;
  private firstHitDone = false;
  private lastHitShooter: string | null = null;
  private firstHitShooter: string | null = null;
  private startedAt: number | null = null;
  private timeline: RecordEvent[] = [];
  private teamScores: Record<string, number> = {};
  private ceremonyValue: Ceremony | null = null;
  private disclosureStamp: string | null = null;

  get ceremony(): Ceremony | null {
    this.refreshDisclosure();
    return this.ceremonyValue;
  }

  set ceremony(value: Ceremony | null) { this.ceremonyValue = value; }
  /** Receives the game's record when it ends (saved to the event). */
  onRecord: ((r: GameRecord) => void) | null = null;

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
    this.refreshDisclosure();
    return { seq: this.seq, cards: this.cards.filter((c) => c.seq > seq), generation: this.disclosureStamp ?? "legacy" };
  }

  private profileIds(): string[] {
    return this.session.playerIds().flatMap((id) => { const p = this.profileOf(id); return p ? [p.id] : []; });
  }

  private refreshDisclosure() {
    const next = disclosureFingerprint(this.event, this.profileIds());
    if (this.disclosureStamp === next) return;
    const hadStamp = this.disclosureStamp !== null;
    this.disclosureStamp = next;
    if (!hadStamp || next === "legacy") return;
    this.cards = [];
    this.seq++;
    this.timeline = this.timeline.map((event) => ({ ...event, lines: [] }));
    this.pairsSaid.clear();
    for (const stat of this.stats.values()) { stat.institutions.clear(); stat.championShown = 0; }
    if (this.ceremonyValue) this.ceremonyValue = this.buildCeremony();
  }

  /** Called on the server's tick for time-based commentary. */
  tick() {
    this.refreshDisclosure();
    if (this.session.status !== "running" || this.startedAt === null) return;
    if (this.now() - this.startedAt < 3 * 60_000) return;
    for (const id of this.session.playerIds()) {
      const ps = this.session.playerState(id);
      if (ps?.connected && this.stat(id).hitsTaken === 0) this.commentary("untouched_3min", id, {});
    }
  }

  // ---------------------------------------------------------------- events

  private onEvent(e: GameEvent) {
    this.refreshDisclosure();
    switch (e.type) {
      case "started":
        this.startedAt = e.at;
        this.stats.clear();
        this.pairsSaid.clear();
        this.ceremony = null;
        this.firstHitDone = false;
        this.firstHitShooter = null;
        this.lastHitShooter = null;
        this.timeline = [];
        this.teamScores = {};
        return;
      case "ended":
        if (this.lastHitShooter) this.commentary("last_hit", this.lastHitShooter, {}, true);
        this.ceremony = this.buildCeremony();
        try {
          this.onRecord?.(this.buildRecord(e.at));
        } catch (err) {
          console.warn("could not save the game record", err);
        }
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
    const sId = this.identity(e.shooterId);
    const tId = this.identity(e.targetId);
    shooter.streak++;
    shooter.hitsMade++;
    shooter.targets.add(e.targetId);
    if (tId?.institution) shooter.institutions.add(tId.institution);
    target.hitsTaken++;
    target.streak = 0;
    target.lastHitBy = e.shooterId;
    this.lastHitShooter = e.shooterId;

    const lines: FeedCard["lines"] = [];
    const calling = this.callingCard(e.shooterId, e.targetId);
    if (calling) lines.push({ role: "calling", text: calling });
    const relation = this.relationship(e.shooterId, e.targetId, sId, tId);
    if (relation) lines.push({ role: "relationship", text: relation });
    if (e.eliminated) {
      const last = this.lastWords(e.targetId);
      if (last) lines.push({ role: "last", text: last });
    }
    const work = this.mainWork(e.targetId);
    const discovery = this.discovery(e.targetId, tId, work?.title ?? null);
    if (discovery) lines.push({ role: "discovery", text: discovery });
    this.push({ kind: e.eliminated ? "elimination" : "hit", shooter: this.publicPlayer(e.shooterId), target: this.publicPlayer(e.targetId), lines, work });
    const rules = this.session.rules;
    const points = rules.pointsPerHit + (e.eliminated ? rules.pointsPerElimination : 0);
    const sTeam = this.session.playerState(e.shooterId)?.team ?? null;
    if (sTeam) this.teamScores[sTeam] = (this.teamScores[sTeam] ?? 0) + points;
    this.record({
      at: e.at,
      kind: e.eliminated ? "elimination" : "hit",
      shooter: this.name(e.shooterId),
      shooterTeam: sTeam,
      target: this.name(e.targetId),
      targetTeam: this.session.playerState(e.targetId)?.team ?? null,
      points,
      lines,
    });
    if (work?.recommendedBy) target.championShown++;

    // Personal moments first: they matter more than the generic lines below
    if (sId?.firstTime && shooter.hitsMade === 1) this.commentary("first_timer_first_hit", e.shooterId, {});
    if (tId?.firstTime && target.hitsTaken === 1) this.commentary("first_timer_hit", e.targetId, {});
    if (tId && tId.chiYears >= 4) this.commentary("chi_regular_hit", e.targetId, { ordinal: ordinal(tId.chiYears) });
    if (sId && sId.venueCount >= 3) this.commentary("generalist_hit", e.shooterId, { venueCount: String(sId.venueCount) });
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

  /** Lines this player may use: unrestricted ones, plus champion or attendee lines when they apply. */
  private eligible(kind: "calling" | "last", id: Identity | null) {
    return this.approved(kind).filter(
      (l) => !l.requires || (l.requires === "champion" && !!id?.champion) || (l.requires === "attendee" && !!id?.attendeeOnly),
    );
  }

  /** Slots describing a player, as the speaker of a line. */
  private slots(playerId: string, id = this.identity(playerId)): Record<string, string | null> {
    const tz = this.event?.programme?.conference.timeZone ?? "UTC";
    const talk = id?.current?.talk ?? null;
    const ch = id?.champion ? this.nextTalk(id.champion) : null;
    return {
      topic: id?.topic ?? null,
      paper: id?.works[0] ? clip(id.works[0].title) : null,
      talk: talk ? clip(talk.title) : null,
      when: talk && talk.start > this.now() ? whenPhrase(talk.start, this.now(), tz) : null,
      room: talk?.room ?? null,
      institution: id?.institution ?? null,
      championPaper: id?.champion ? clip(id.champion.title) : null,
      championWhen: ch && ch.start > this.now() ? whenPhrase(ch.start, this.now(), tz) : null,
      championRoom: ch?.room ?? null,
    };
  }

  private choose(candidates: Array<{ id: string; text: string }>, slots: Record<string, string | null | undefined>): { id: string; text: string } | null {
    const filled = candidates
      .map((c) => ({ id: c.id, text: fillLine(c.text, slots) }))
      .filter((c): c is { id: string; text: string } => !!c.text);
    const fresh = filled.filter((c) => !this.used.has(c.id));
    const chosen = pick(fresh.length ? fresh : filled, this.rnd);
    if (!chosen) return null;
    this.used.add(chosen.id);
    if (this.used.size > 40) this.used.delete(this.used.values().next().value as string);
    return chosen;
  }

  private callingCard(shooterId: string, targetId: string): string | null {
    const profile = this.profileOf(shooterId);
    const custom = this.customLine(profile, "calling");
    if (custom && this.rnd() < 0.5) return custom;
    const id = this.identity(shooterId);
    const slots = { ...this.slots(shooterId, id), shooter: this.name(shooterId), target: this.name(targetId), targetInstitution: this.identity(targetId)?.institution ?? null };
    const lines = this.eligible("calling", id);
    // Champions without papers of their own mostly promote the paper they champion
    if (id?.champion && (id.attendeeOnly || this.rnd() < 0.4)) {
      const promo = this.choose(lines.filter((l) => l.requires === "champion"), slots);
      if (promo) {
        this.stat(shooterId).championShown++;
        return promo.text;
      }
    }
    return this.choose(lines.filter((l) => !l.requires), slots)?.text ?? null;
  }

  private lastWords(targetId: string): string | null {
    const profile = this.profileOf(targetId);
    const custom = this.customLine(profile, "last");
    if (custom && this.rnd() < 0.5) return custom;
    const id = this.identity(targetId);
    const slots = { ...this.slots(targetId, id), target: this.name(targetId) };
    const talk = id?.current?.talk;
    if (talk && this.rnd() < 0.6) {
      const status = talkStatus(talk.start, talk.end, this.now());
      const fits = this.approved("schedule").filter((l) => l.when === status || (status === "soon" && l.when === "upcoming"));
      const line = this.choose(fits, slots);
      if (line) return line.text;
    }
    const lines = this.eligible("last", id);
    if (id && (id.champion || id.attendeeOnly) && this.rnd() < 0.7) {
      const special = this.choose(lines.filter((l) => l.requires), slots);
      if (special) {
        if (special.id.startsWith("ch-")) this.stat(targetId).championShown++;
        return special.text;
      }
    }
    return this.choose(lines.filter((l) => !l.requires), slots)?.text ?? null;
  }

  /** How the two players are connected, strongest connection first; each said once per pair per game. */
  private relationship(shooterId: string, targetId: string, a: Identity | null, b: Identity | null): string | null {
    if (!a || !b) return null;
    const shared = sharedWork(a, b);
    const options: Array<[string, Record<string, string | null>]> = [];
    if (shared) options.push(["coauthor", { sharedPaper: clip(shared.title) }]);
    if (same(a.institution, b.institution)) options.push(["institution", { institution: a.institution }]);
    if (same(a.topic, b.topic)) options.push(["topic", { topic: a.topic }]);
    if (a.homeVenue && b.homeVenue && !same(a.homeVenue, b.homeVenue)) options.push(["venue", { shooterVenue: a.homeVenue, targetVenue: b.homeVenue }]);
    for (const [trigger, extra] of options) {
      const pair = [shooterId, targetId].sort().join(":") + `:${trigger}`;
      if (this.pairsSaid.has(pair)) continue;
      const line = this.choose(this.approved("relationship").filter((l) => l.trigger === trigger), {
        shooter: this.name(shooterId),
        target: this.name(targetId),
        ...extra,
      });
      if (line) {
        this.pairsSaid.add(pair);
        return line.text;
      }
    }
    return null;
  }

  /** A pointer to one of the hit player's papers from another venue or year. */
  private discovery(targetId: string, id: Identity | null, shownTitle: string | null): string | null {
    const others = (id?.archived ?? []).filter((w) => w.title !== shownTitle);
    if (!others.length || this.rnd() >= 0.7) return null;
    const w = pick(others, this.rnd)!;
    return (
      this.choose(this.approved("discovery"), {
        target: this.name(targetId),
        venue: w.venue,
        year: w.year ? String(w.year) : null,
        otherPaper: clip(w.title),
      })?.text ?? null
    );
  }

  private commentary(trigger: string, playerId: string, extra: Record<string, string>, force = false) {
    const st = this.stat(playerId);
    if (st.fired.has(trigger)) return;
    const now = this.now();
    if (!force && now - this.lastCommentaryAt < COMMENTARY_GAP_MS) return;
    const lines = this.approved("commentary").filter((l) => l.trigger === trigger);
    const line = this.choose(lines, { player: this.name(playerId), ...extra });
    if (!line) return;
    st.fired.add(trigger);
    this.lastCommentaryAt = now;
    this.push({ kind: "commentary", lines: [{ role: "commentary", text: line.text }], shooter: this.publicPlayer(playerId) });
    this.record({ at: now, kind: "commentary", shooter: this.name(playerId), shooterTeam: null, target: null, targetTeam: null, points: 0, lines: [{ role: "commentary", text: line.text }] });
  }

  private record(e: Omit<RecordEvent, "teamScores">) {
    if (this.timeline.length >= MAX_TIMELINE) return;
    this.timeline.push({ ...e, teamScores: { ...this.teamScores } });
  }

  private buildRecord(endedAt: number): GameRecord {
    const snap = this.session.snapshot();
    return {
      code: this.session.code,
      ...(claimPolicyActive(this.event) ? { disclosure: { version: 1 as const, fingerprint: disclosureFingerprint(this.event, this.profileIds()) } } : {}),
      startedAt: this.session.startedAt,
      endedAt,
      mode: snap.mode,
      teamScores: snap.teams,
      players: this.session.playerIds().map((id) => {
        const ps = this.session.playerState(id)!;
        const st = this.stat(id);
        return {
          playerId: id,
          profileId: this.profileOf(id)?.id ?? null,
          ...(claimPolicyActive(this.event) ? { claimRevision: this.profileOf(id)?.claim?.revision ?? null } : {}),
          name: ps.displayName,
          team: ps.team,
          institution: this.identity(id)?.institution ?? null,
          score: ps.score,
          hits: ps.hits,
          eliminations: ps.eliminations,
          deaths: ps.deaths,
          shots: st.shots,
          accuracy: st.shots ? Math.round((100 * st.hits) / st.shots) : null,
          works: this.publicWorks(id).slice(0, 3),
        };
      }),
      timeline: this.timeline,
      awards: (this.ceremony?.awards ?? []).map((a) => ({ award: a.award, name: a.player.name, line: a.line })),
    };
  }

  // ---------------------------------------------------------------- facts

  private identity(playerId: string): Identity | null {
    return publicIdentityOf(this.event, this.profileOf(playerId), this.now());
  }

  private customLine(profile: Profile | null, slot: "calling" | "last"): string | null {
    if (!profile || !this.store) return null;
    const hasClaim = !!profile.claim?.entries.length || !!profile.claim?.needsSelection || profile.personId !== null || !!profile.archive.length;
    if (claimPolicyActive(this.event) && hasClaim && !canDisclose(profile.claim)) return null;
    return this.store.customLine(profile, slot);
  }

  private nextTalk(c: ProgrammeContent) {
    return c.talks.find((t) => t.end > this.now()) ?? c.talks.at(-1) ?? null;
  }

  private name(playerId: string) {
    return this.session.playerState(playerId)?.displayName ?? "Someone";
  }

  private publicPlayer(playerId: string): PublicPlayer {
    const ps = this.session.playerState(playerId);
    return { name: ps?.displayName ?? "Someone", team: ps?.team ?? "solo", institution: this.identity(playerId)?.institution ?? null };
  }

  private currentWork(c: ProgrammeContent, extra: Partial<PublicWork> = {}): PublicWork {
    const tz = this.event?.programme?.conference.timeZone ?? "UTC";
    const now = this.now();
    const t = this.nextTalk(c);
    return {
      title: c.title,
      type: c.type,
      award: c.award,
      link: workLink(c.title, c.doi),
      talk: t ? { title: c.title, when: t.start > now ? whenPhrase(t.start, now, tz) : "", room: t.room, status: talkStatus(t.start, t.end, now) } : null,
      ...extra,
    };
  }

  private pastWork(w: LinkedWork): PublicWork {
    return { title: w.title, type: w.type, award: w.award, link: workLink(w.title, w.doi), talk: null, venue: [w.venue, w.year].filter(Boolean).join(" ") };
  }

  /** All works to show for a player: this conference's (with talks), then past ones, else the paper they champion. */
  private publicWorks(playerId: string, id = this.identity(playerId)): PublicWork[] {
    if (!id) return [];
    const profile = this.profileOf(playerId);
    const status = profile?.claim?.state === "verified" ? "verified" : "claimed";
    const provenance = (w: LinkedWork): PublicWork["provenance"] => claimPolicyActive(this.event) && w.editionKey && w.contentId !== undefined ?
      { kind: "authorship", editionKey: w.editionKey, contentId: w.contentId, personId: w.personId, claimRevision: profile?.claim?.revision } : undefined;
    const current = (id.current?.works ?? []).map((c) => {
      const work = id.works.find((w) => w.current && w.contentId === c.id);
      return this.currentWork(c, claimPolicyActive(this.event) ? { provenance: work ? provenance(work) : undefined, verification: status } : {});
    });
    const past = id.archived.map((w) => ({ ...this.pastWork(w), ...(claimPolicyActive(this.event) ? { provenance: provenance(w), verification: status as "claimed" | "verified" } : {}) }));
    if (current.length || past.length) return [...current, ...past];
    const editionKey = this.event?.programme ? canonicalEditionKey(this.event.programme.conference) : null;
    return id.champion ? [this.currentWork(id.champion, { recommendedBy: this.name(playerId), ...(claimPolicyActive(this.event) && editionKey ?
      { provenance: { kind: "recommendation", editionKey, contentId: id.champion.id } as const } : {}) })] : [];
  }

  /** The work for a hit card: the one with their next talk, else their first. */
  private mainWork(playerId: string): PublicWork | null {
    const id = this.identity(playerId);
    const works = this.publicWorks(playerId, id);
    const next = id?.current?.talk?.title;
    return works.find((w) => w.title === next) ?? works[0] ?? null;
  }

  private stat(id: string): Stats {
    let s = this.stats.get(id);
    if (!s) {
      s = { hitsTaken: 0, hitsMade: 0, streak: 0, dry: 0, shots: 0, hits: 0, targets: new Set(), institutions: new Set(), lastHitBy: null, friendly: 0, championShown: 0, fired: new Set() };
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
    const awards: Ceremony["awards"] = [];
    // An award appears only if one of its lines is approved; alternatives for the same criterion take turns.
    const give = (criterion: string, winner: (typeof ps)[number] | undefined, slots: Record<string, string | null> = {}) => {
      if (!winner || awards.length >= MAX_AWARDS) return;
      const line = pick(this.approved("award").filter((l) => l.criterion === criterion), this.rnd);
      if (!line) return;
      awards.push({
        award: line.award ?? "Award",
        player: this.publicPlayer(winner.id),
        line: fillLine(line.text, { player: winner.s.displayName, ...slots }),
        work: this.mainWork(winner.id),
      });
    };
    const best = <T,>(xs: T[], key: (x: T) => number) => (xs.length ? xs.reduce((a, b) => (key(b) > key(a) ? b : a)) : undefined);
    const pct = (p: (typeof ps)[number]) => String(Math.round((100 * p.st.hits) / Math.max(1, p.st.shots)));

    // In order of priority, since at most MAX_AWARDS are shown
    const top = best(ps, (p) => p.s.score);
    if (top && top.s.score > 0) give("best_score", top);
    const impact = best(ps, (p) => p.s.eliminations);
    if (impact && impact.s.eliminations > 0) give("most_eliminations", impact, { count: String(impact.s.eliminations) });
    const newcomer = best(ps.filter((p) => this.identity(p.id)?.firstTime && p.s.score > 0), (p) => p.s.score);
    if (newcomer) give("newcomer", newcomer);
    const sharp = best(ps.filter((p) => p.st.shots >= 10), (p) => p.st.hits / p.st.shots);
    if (sharp) give("accuracy", sharp, { accuracy: pct(sharp) });
    const connector = best(ps, (p) => p.st.institutions.size);
    if (connector && connector.st.institutions.size >= 2) give("institutions", connector, { count: String(connector.st.institutions.size) });
    const reader = best(ps, (p) => p.st.championShown);
    const readerPaper = reader ? this.identity(reader.id)?.champion : null;
    if (reader && reader.st.championShown > 0 && readerPaper) give("champion", reader, { championPaper: clip(readerPaper.title) });
    const resubmitter = best(ps.filter((p) => p.s.hits > 0 && p.s.deaths >= 2), (p) => p.s.deaths);
    if (resubmitter) give("resubmission", resubmitter, { count: String(resubmitter.s.deaths) });
    const cited = best(ps, (p) => p.st.hitsTaken);
    if (cited && cited.st.hitsTaken > 0) give("most_hit", cited);
    if (this.firstHitShooter) give("first_hit", ps.find((p) => p.id === this.firstHitShooter));
    const tenure = ps.filter((p) => p.s.connected).sort((a, b) => a.st.hitsTaken - b.st.hitsTaken)[0];
    if (tenure && ps.length > 1) give("fewest_hit", tenure);
    const explore = best(ps, (p) => p.st.shots);
    if (explore && explore.st.shots > 0) give("most_shots", explore, { count: String(explore.st.shots) });
    const teamFire = best(ps, (p) => p.st.friendly);
    if (teamFire && teamFire.st.friendly > 0) give("friendly", teamFire);

    const topScore = Math.max(1, ...ps.map((p) => p.s.score));
    const credits = ps
      .sort((a, b) => a.s.score - b.s.score)
      .map((p) => {
        const profile = this.profileOf(p.id);
        const id = this.identity(p.id);
        return {
          player: this.publicPlayer(p.id),
          seconds: Math.round(5 + (15 * Math.max(0, p.s.score)) / topScore),
          score: p.s.score,
          hits: p.s.hits,
          eliminations: p.s.eliminations,
          accuracy: p.st.shots ? Math.round((100 * p.st.hits) / p.st.shots) : null,
          works: this.publicWorks(p.id, id).slice(0, 3),
          lastWords: this.customLine(profile, "last"),
          topic: id?.topic ?? null,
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

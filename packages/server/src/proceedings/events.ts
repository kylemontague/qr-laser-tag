import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, existsSync, cpSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { LIBRARY, LIBRARY_BY_ID, LibraryLine } from "./library";
import { ProgrammeError, Programme, normaliseProgramme, normaliseProgrammeWithReport, canonicalEditionKey, type ProgrammeImportReport } from "./programme";
import { RefreshSettings, RefreshState, type RefreshSettings as RefreshSettingsType, type RefreshState as RefreshStateType } from "./refresh";
import type { ClaimDraft, PaperSelection, ProfilePreferences } from "@qrlt/protocol";
import { emptyClaim, editClaim, decideClaim, reconcileClaim, ClaimError, type StoredClaim, type PersonCheck } from "./claims";
import { AuthorStore } from "./authors";
import { ProgrammeRepository } from "./programme-repository";
import { reviewedStatus } from "./review";
import type { GameRecord } from "./feed";
import type { BoothConfig } from "./booth";
import { cleanTheme, type ThemeSettings } from "./themes";
import { prepareCandidateIndex, type CandidateSource } from "./search";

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
  claim?: StoredClaim;
  authorIdentityId?: string;
  personCheck?: PersonCheck;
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
  hash?: string | null;
  etag?: string | null;
  generatedAt?: string | null;
  sourceSnapshotRef?: string;
  report?: ProgrammeImportReport;
}

interface EventRecord {
  id: string;
  name: string;
  createdAt: number;
  source: EventSource | null;
  schemaVersion?: 2;
  programmeVersion?: { current: string; previous: string | null; generation: number };
  previousSource?: EventSource | null;
  testData?: boolean;
  showClaimsBeforeVerification?: boolean;
  claimPolicyVersion?: 1;
  disclosureGeneration?: number;
  refreshSettings?: RefreshSettingsType;
  refreshState?: RefreshStateType;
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
  authorEligible?: (profile: Profile) => boolean;
  resolveEntry?: (entry: PaperSelection) => Programme | null;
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
  readonly programmes: ProgrammeRepository;
  readonly authors: AuthorStore;

  /**
   * @param options.reviewedDefaults lines without an event decision follow the
   *   organisers' reviewed sign-off (default); false leaves them pending (tests).
   */
  private reviewedDefaults: boolean;

  constructor(private dir: string | null, options: { reviewedDefaults?: boolean } = {}) {
    this.reviewedDefaults = options.reviewedDefaults ?? true;
    this.programmes = new ProgrammeRepository(dir);
    this.authors = new AuthorStore(dir);
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) {
      if (!/^EV[0-9A-F]{4}\.json$/.test(f)) continue; // event records only, not programmes or archives
      try {
        const rec = JSON.parse(readFileSync(join(dir, f), "utf8")) as EventRecord;
        const needsClaimPolicyMigration = rec.claimPolicyVersion !== 1;
        rec.claimPolicyVersion = 1;
        rec.archive ??= [];
        const pf = join(dir, `${rec.id}.programme.json`);
        const programme = rec.programmeVersion
          ? this.programmes.get(rec.programmeVersion.current)?.programme ?? null
          : existsSync(pf) ? (JSON.parse(readFileSync(pf, "utf8")) as Programme) : null;
        if (rec.programmeVersion && !programme) throw new Error("Programme snapshot is unavailable");
        const games = this.loadGames(rec.id);
        const archived = new Map<string, Programme>();
        for (const a of rec.archive) {
          const af = join(dir, `${rec.id}.archive.${a.id}.json`);
          const stored = a.source.sourceSnapshotRef ? this.programmes.get(a.source.sourceSnapshotRef)?.programme : null;
          if (stored) archived.set(a.id, stored);
          else if (!a.source.sourceSnapshotRef && existsSync(af)) archived.set(a.id, JSON.parse(readFileSync(af, "utf8")) as Programme);
        }
        rec.archive = rec.archive.filter((a) => archived.has(a.id));
        const event: ConferenceEvent = { ...rec, programme, archived, games };
        this.attachAuthorPolicy(event);
        this.events.set(rec.id, event);
        if (!rec.schemaVersion) this.migrateProgrammeFiles(event);
        this.pinProgrammes(event);
        for (const p of Object.values(rec.profiles)) {
          p.archive ??= [];
          p.firstTime ??= false;
          p.championId ??= null;
          if (!p.claim) {
            const entries: PaperSelection[] = [];
            const currentProgramme = event.programme;
            const currentRef = event.programmeVersion?.current ?? event.source?.sourceSnapshotRef;
            if (currentProgramme && currentRef && p.personId !== null && currentProgramme.people[p.personId]) {
              entries.push({ editionKey: currentProgramme.editionKey ?? canonicalEditionKey(currentProgramme.conference)!, personId: p.personId, sourceSnapshotRef: currentRef, contentIds: [...currentProgramme.people[p.personId]!.contentIds] });
            }
            for (const old of p.archive) {
              const archive = event.archive.find((a) => a.id === old.programmeId);
              const programme = event.archived.get(old.programmeId);
              if (!archive?.source.sourceSnapshotRef || !programme?.people[old.personId]) continue;
              entries.push({ editionKey: canonicalEditionKey(programme.conference)!, personId: old.personId, sourceSnapshotRef: archive.source.sourceSnapshotRef, contentIds: [...programme.people[old.personId]!.contentIds] });
            }
            p.claim = { ...emptyClaim(entries.length > 0), entries, state: entries.length ? "claimed" : "none",
              revision: entries.length ? 1 : 0, audit: entries.length ? [{ at: Date.now(), action: "legacy_claim_pending_review", actor: "migration", revision: 1 }] : [] };
          }
          if (p.verified && !p.personCheck) p.personCheck = { at: null, by: "legacy", method: "legacy" };
          this.byToken.set(p.token, { eventId: rec.id, profileId: p.id });
        }
        if (needsClaimPolicyMigration) this.writeEvent(event);
        prepareCandidateIndex([
          ...(event.programme && event.programmeVersion?.current ? [{ programme: event.programme, sourceSnapshotRef: event.programmeVersion.current, current: true }] : []),
          ...event.archive.flatMap((a) => { const programme = event.archived.get(a.id); return programme && a.source.sourceSnapshotRef ? [{ programme, sourceSnapshotRef: a.source.sourceSnapshotRef, current: false, archiveId: a.id }] : []; }),
        ]);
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
      claimPolicyVersion: 1,
      disclosureGeneration: 0,
      programme: null,
      archived: new Map(),
      games: [],
    };
    this.attachAuthorPolicy(ev);
    this.events.set(id, ev);
    this.save(ev);
    return ev;
  }

  delete(id: string) {
    const ev = this.get(id);
    if (!ev) return false;
    for (const p of Object.values(ev.profiles)) this.byToken.delete(p.token);
    this.events.delete(ev.id);
    this.programmes.unpin(`event:${ev.id}`);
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

  /** Keep an archive ID stable during an explicit replacement. */
  addArchive(ev: ConferenceEvent, raw: unknown, source: Omit<EventSource, "importedAt">, options: { replace?: boolean } = {}): ArchiveEntry {
    const { programme: prog, report } = normaliseProgrammeWithReport(raw);
    const editionKey = canonicalEditionKey(prog.conference);
    if (!editionKey) throw new ProgrammeError("The programme needs a conference name and year.");
    const existing = ev.archive.find((a) => canonicalEditionKey(a) === editionKey);
    // Keep direct store calls compatible. Public imports must request replacement explicitly.
    if (existing && options.replace === false) return existing;
    const storedSource = { ...source, report, importedAt: Date.now() };
    const snapshot = this.programmes.stage({ programme: prog, editionKey, rawHash: source.hash ?? null, source: storedSource, report });
    const entry: ArchiveEntry = {
      id: existing?.id ?? `A${randomBytes(3).toString("hex").toUpperCase()}`,
      name: `${prog.conference.venue} ${prog.conference.year}`,
      venue: prog.conference.venue, year: prog.conference.year,
      source: { ...storedSource, sourceSnapshotRef: snapshot.sourceSnapshotRef }, counts: prog.counts,
    };
    const next = { ...ev, archive: [...ev.archive.filter((a) => a.id !== entry.id), entry].sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.venue.localeCompare(b.venue)), archived: new Map(ev.archived) };
    next.archived.set(entry.id, prog);
    prepareCandidateIndex([
      ...(next.programme && next.programmeVersion?.current ? [{ programme: next.programme, sourceSnapshotRef: next.programmeVersion.current, current: true }] : []),
      ...next.archive.flatMap((a) => { const programme = next.archived.get(a.id); return programme && a.source.sourceSnapshotRef ? [{ programme, sourceSnapshotRef: a.source.sourceSnapshotRef, current: false, archiveId: a.id }] : []; }),
    ]);
    next.disclosureGeneration = (ev.disclosureGeneration ?? 0) + 1;
    this.writeEvent(next);
    Object.assign(ev, next);
    this.pinProgrammes(ev);
    return entry;
  }

  removeArchive(ev: ConferenceEvent, archiveId: string) {
    if (!ev.archive.some((a) => a.id === archiveId)) return false;
    ev.archive = ev.archive.filter((a) => a.id !== archiveId);
    ev.archived.delete(archiveId);
    for (const p of Object.values(ev.profiles)) p.archive = p.archive.filter((l) => l.programmeId !== archiveId);
    if (this.dir) rmSync(join(this.dir, `${ev.id}.archive.${archiveId}.json`), { force: true });
    ev.disclosureGeneration = (ev.disclosureGeneration ?? 0) + 1;
    this.writeEvent(ev);
    this.pinProgrammes(ev);
    return true;
  }

  /** Validate and stage before replacing the current programme. */
  importProgramme(ev: ConferenceEvent, raw: unknown, source: Omit<EventSource, "importedAt">) {
    const { programme, report } = normaliseProgrammeWithReport(raw);
    const editionKey = canonicalEditionKey(programme.conference);
    if (!editionKey) throw new ProgrammeError("The programme needs a conference name and year.");
    const metadata = { ...source, report, importedAt: Date.now() };
    const snapshot = this.programmes.stage({ programme, editionKey, rawHash: source.hash ?? null, source: metadata, report });
    const next: ConferenceEvent = {
      ...ev, programme, profiles: this.reconcileProfiles(ev, programme), schemaVersion: 2,
      source: { ...metadata, sourceSnapshotRef: snapshot.sourceSnapshotRef },
      previousSource: ev.source,
      programmeVersion: { current: snapshot.sourceSnapshotRef, previous: ev.programmeVersion?.current ?? ev.source?.sourceSnapshotRef ?? null, generation: (ev.programmeVersion?.generation ?? 0) + 1 },
      disclosureGeneration: (ev.disclosureGeneration ?? 0) + 1,
    };
    prepareCandidateIndex([
      { programme, sourceSnapshotRef: snapshot.sourceSnapshotRef, current: true },
      ...next.archive.flatMap((a) => { const old = next.archived.get(a.id); return old && a.source.sourceSnapshotRef ? [{ programme: old, sourceSnapshotRef: a.source.sourceSnapshotRef, current: false, archiveId: a.id }] : []; }),
    ]);
    this.writeEvent(next);
    Object.assign(ev, next);
    this.pinProgrammes(ev);
    return programme;
  }

  rollbackProgramme(ev: ConferenceEvent) {
    const previous = ev.programmeVersion?.previous;
    const snapshot = previous ? this.programmes.get(previous) : null;
    if (!snapshot || !ev.programmeVersion) throw new ProgrammeError("No previous programme is available.");
    const next: ConferenceEvent = { ...ev, programme: snapshot.programme, profiles: this.reconcileProfiles(ev, snapshot.programme),
      source: ev.previousSource ?? { kind: "file", url: null, revision: snapshot.source.revision, importedAt: Date.now(), hash: snapshot.rawHash, sourceSnapshotRef: snapshot.sourceSnapshotRef },
      previousSource: ev.source,
      disclosureGeneration: (ev.disclosureGeneration ?? 0) + 1,
      programmeVersion: { current: previous!, previous: ev.programmeVersion.current, generation: ev.programmeVersion.generation + 1 } };
    this.writeEvent(next); Object.assign(ev, next); this.pinProgrammes(ev); return snapshot.programme;
  }

  setRefreshSettings(ev: ConferenceEvent, input: unknown) { ev.refreshSettings = RefreshSettings.parse(input); this.writeEvent(ev); }
  setRefreshState(ev: ConferenceEvent, input: unknown) { ev.refreshState = RefreshState.parse(input); this.writeEvent(ev); }

  setShowClaimsBeforeVerification(ev: ConferenceEvent, value: boolean) {
    if (typeof value !== "boolean") throw new ProgrammeError("Choose whether pending author claims may be shown.");
    const next = { ...ev, showClaimsBeforeVerification: value, disclosureGeneration: (ev.disclosureGeneration ?? 0) + 1 };
    this.writeEvent(next); Object.assign(ev, next);
  }

  private pinProgrammes(ev: ConferenceEvent) {
    this.programmes.pin(`event:${ev.id}`, [ev.programmeVersion?.current, ev.programmeVersion?.previous, ...ev.archive.map((a) => a.source.sourceSnapshotRef), ...Object.values(ev.profiles).flatMap((p) => p.claim?.entries.map((e) => e.sourceSnapshotRef) ?? [])].filter((s): s is string => !!s));
  }

  /** Preserve the original files before a local schema migration. */
  private migrateProgrammeFiles(ev: ConferenceEvent) {
    if (!this.dir) return;
    const backup = join(this.dir, "backups", "programme-v2", ev.id);
    if (!existsSync(join(backup, "complete"))) {
      mkdirSync(backup, { recursive: true });
      for (const f of readdirSync(this.dir)) {
        if (f === `${ev.id}.json` || f.startsWith(`${ev.id}.programme.`) || f.startsWith(`${ev.id}.archive.`) || f.startsWith(`${ev.id}.games`)) {
          const target = join(backup, f);
          if (!existsSync(target)) cpSync(join(this.dir, f), target, { recursive: true });
        }
      }
      atomicWrite(join(backup, "complete"), "Original files retained before programme schema migration.\n");
    }
    if (ev.programme && canonicalEditionKey(ev.programme.conference)) {
      const snapshot = this.programmes.migrateLegacy(ev.programme, ev.source ?? undefined);
      ev.source = { kind: ev.source?.kind ?? "file", url: ev.source?.url ?? null, revision: ev.source?.revision ?? null, importedAt: ev.source?.importedAt ?? ev.createdAt, hash: null, sourceSnapshotRef: snapshot.sourceSnapshotRef };
      ev.programmeVersion = { current: snapshot.sourceSnapshotRef, previous: null, generation: 1 };
    }
    for (const entry of ev.archive) {
      const programme = ev.archived.get(entry.id);
      if (!programme || !canonicalEditionKey(programme.conference)) continue;
      const snapshot = this.programmes.migrateLegacy(programme, entry.source);
      entry.source = { ...entry.source, hash: null, sourceSnapshotRef: snapshot.sourceSnapshotRef };
    }
    ev.schemaVersion = 2;
    this.writeEvent(ev);
  }

  private writeEvent(ev: ConferenceEvent) {
    if (!this.dir) return;
    const pending = this.timers.get(ev.id);
    if (pending) { clearTimeout(pending); this.timers.delete(ev.id); }
    const { programme: _p, archived: _a, games: _g, ...record } = ev;
    atomicWrite(join(this.dir, `${ev.id}.json`), JSON.stringify(record));
  }

  saveMetadata(ev: ConferenceEvent) { this.writeEvent(ev); }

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
    let p: Profile =
      existing && existing.ev.id === ev.id
        ? { ...existing.profile, custom: { ...existing.profile.custom }, archive: [...existing.profile.archive] }
        : {
            id: randomBytes(6).toString("hex"),
            token: randomBytes(24).toString("base64url"),
            personId: null,
            displayName: "",
            topic: null,
            verified: false,
            claim: emptyClaim(),
            custom: { calling: null, last: null },
            archive: [],
            firstTime: false,
            championId: null,
            createdAt: Date.now(),
          };
    p.claim ??= emptyClaim(p.personId !== null || p.archive.length > 0);
    const oldLinks = JSON.stringify([p.personId, p.archive]);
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
    if (JSON.stringify([p.personId, p.archive]) !== oldLinks) {
      p.claim = { ...emptyClaim(p.personId !== null || p.archive.length > 0), revision: p.claim.revision + 1 };
    }
    if (existing && existing.ev.id === ev.id) { Object.assign(existing.profile, p); p = existing.profile; }
    ev.profiles[p.id] = p;
    this.byToken.set(p.token, { eventId: ev.id, profileId: p.id });
    this.save(ev);
    return p;
  }

  reviewProfile(ev: ConferenceEvent, profileId: string, change: { verified?: boolean; calling?: LineStatus; last?: LineStatus }) {
    const p = ev.profiles[profileId];
    if (!p) return null;
    if (change.verified !== undefined) {
      p.verified = change.verified;
      p.personCheck = change.verified ? { at: Date.now(), by: "referee", method: "booth" } : undefined;
    }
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
    const badgeChecked = !!(p.personCheck || p.verified);
    const paperClaimAllows = !p.claim?.entries.length || p.claim.state === "verified";
    return badgeChecked && paperClaimAllows && c?.status === "approved" ? c.text : null;
  }

  private attachAuthorPolicy(ev: ConferenceEvent) {
    Object.defineProperty(ev, "resolveEntry", { enumerable: false, value: (entry: PaperSelection) => {
      const snapshot = this.programmes.get(entry.sourceSnapshotRef);
      return snapshot?.editionKey === entry.editionKey ? snapshot.programme : null;
    } });
    Object.defineProperty(ev, "authorEligible", { enumerable: false, value: (p: Profile) => {
      if (!p.authorIdentityId) return true;
      const identity = this.authors.get(p.authorIdentityId);
      return !!identity && (p.claim?.entries ?? []).every((entry) => identity.entries.some((e) => e.editionKey === entry.editionKey && e.personId === entry.personId));
    } });
  }

  withdrawAuthorEntry(identityId: string, expectedVersion: number, editionKey: string, personId: number) {
    const identity = this.authors.get(identityId);
    if (!identity) throw new Error("The identity is unavailable");
    const updated = this.authors.update(identityId, expectedVersion, identity.entries.filter((entry) => entry.editionKey !== editionKey || entry.personId !== personId));
    // The author-policy callback hides revoked data even if a later event write fails.
    for (const ev of this.list()) {
      const profiles = { ...ev.profiles }; let changed = false;
      for (const p of Object.values(profiles)) {
        if (p.authorIdentityId !== identityId || !p.claim?.entries.some((entry) => entry.editionKey === editionKey && entry.personId === personId)) continue;
        const entries = p.claim.entries.filter((entry) => entry.editionKey !== editionKey || entry.personId !== personId);
        profiles[p.id] = { ...p, verified: false, claim: { ...p.claim, entries, revision: p.claim.revision + 1, state: entries.length ? "claimed" : "none", verifiedAt: null, verifiedBy: null, verifyMethod: null } };
        changed = true;
      }
      if (changed) { const next = { ...ev, profiles, disclosureGeneration: (ev.disclosureGeneration ?? 0) + 1 }; this.writeEvent(next); Object.assign(ev, next); this.pinProgrammes(ev); }
    }
    this.pinAuthors(); return updated;
  }

  associateAuthor(ev: ConferenceEvent, p: Profile, identityId: string) {
    if (!this.authors.get(identityId)) throw new Error("Author identity is unavailable");
    const previousClaim = p.claim ?? emptyClaim();
    const changedIdentity = !!p.authorIdentityId && p.authorIdentityId !== identityId;
    const claim = changedIdentity && previousClaim.entries.length
      ? { ...previousClaim, authorIdentityId: identityId, revision: previousClaim.revision + 1, state: "claimed" as const, verifiedAt: null, verifiedBy: null, verifyMethod: null, rejectionReason: null,
          audit: [...previousClaim.audit, { at: Date.now(), action: "identity_changed", actor: "player", revision: previousClaim.revision + 1 }].slice(-100) }
      : { ...previousClaim, authorIdentityId: identityId };
    const next = { ...p, authorIdentityId: identityId, claim, ...(changedIdentity ? { verified: false } : {}) };
    this.writeEvent({ ...ev, profiles: { ...ev.profiles, [p.id]: next } });
    Object.assign(p, next);
  }

  authorConflicts(ev: ConferenceEvent, p: Profile) {
    if (!p.claim?.entries.length) return [];
    if (!p.authorIdentityId) this.associateAuthor(ev, p, this.authors.migrate(`${ev.id}/${p.id}`, p.claim.entries).id);
    const conflicts = [];
    for (const otherEvent of this.list()) for (const other of Object.values(otherEvent.profiles)) {
      if (other === p || other.claim?.state !== "verified" || other.claim.conflict || other.claim.unresolved.length) continue;
      if (!other.authorIdentityId) this.associateAuthor(otherEvent, other, this.authors.migrate(`${otherEvent.id}/${other.id}`, other.claim.entries).id);
      if (other.authorIdentityId === p.authorIdentityId) continue;
      for (const entry of p.claim.entries) if (other.claim.entries.some((e) => e.editionKey === entry.editionKey && e.personId === entry.personId)) {
        conflicts.push(this.authors.conflict(other.authorIdentityId!, p.authorIdentityId!, entry));
      }
    }
    if (conflicts.length && !p.claim.conflict) {
      const revision = p.claim.revision + 1;
      const next = { ...p, verified: false, claim: { ...p.claim, revision, conflict: true, state: "claimed" as const, verifiedAt: null, verifiedBy: null, verifyMethod: null,
        audit: [...p.claim.audit, { at: Date.now(), action: "author_conflict", actor: "server", revision }].slice(-100) } };
      this.writeEvent({ ...ev, profiles: { ...ev.profiles, [p.id]: next }, disclosureGeneration: (ev.disclosureGeneration ?? 0) + 1 });
      Object.assign(p, next); ev.disclosureGeneration = (ev.disclosureGeneration ?? 0) + 1;
    }
    return conflicts;
  }

  resolveAuthorConflict(id: string, winner: string) {
    const original = this.authors.listConflicts().find((c) => c.id === id);
    if (!original || ![original.incumbent, original.contender].includes(winner)) throw new ClaimError("bad_conflict", "This conflict changed or the winner is invalid.", 409);
    const loser = winner === original.incumbent ? original.contender : original.incumbent;
    const conflict = this.authors.resolveAndWithdraw(id, winner, "referee");
    const pending = this.authors.listConflicts();
    for (const ev of this.list()) {
      const profiles = { ...ev.profiles }; let changed = false;
      for (const p of Object.values(profiles)) {
        if (![winner, loser].includes(p.authorIdentityId ?? "") || !p.claim) continue;
        const entries = p.authorIdentityId === loser ? p.claim.entries.filter((e) => `${e.editionKey}/${e.personId}` !== conflict.entry) : p.claim.entries;
        const stillConflicted = pending.some((c) => c.contender === p.authorIdentityId && entries.some((e) => `${e.editionKey}/${e.personId}` === c.entry));
        const preserveVerified = p.authorIdentityId === winner && p.claim.state === "verified" && entries === p.claim.entries && !stillConflicted;
        profiles[p.id] = { ...p, verified: preserveVerified, claim: { ...p.claim, entries, conflict: stillConflicted,
          revision: entries !== p.claim.entries ? p.claim.revision + 1 : p.claim.revision,
          state: preserveVerified ? "verified" : entries.length ? "claimed" : "none", verifiedAt: preserveVerified ? p.claim.verifiedAt : null, verifiedBy: preserveVerified ? p.claim.verifiedBy : null, verifyMethod: preserveVerified ? p.claim.verifyMethod : null } };
        changed = true;
      }
      if (changed) { const next = { ...ev, profiles, disclosureGeneration: (ev.disclosureGeneration ?? 0) + 1 }; this.writeEvent(next); Object.assign(ev, next); }
    }
    return conflict;
  }

  pinAuthors() { this.programmes.pin("authors", this.authors.pins()); }

  claimProgramme(ev: ConferenceEvent, entry: PaperSelection): Programme | null {
    if (ev.programme && canonicalEditionKey(ev.programme.conference) === entry.editionKey) return ev.programme;
    for (const programme of ev.archived.values()) if (canonicalEditionKey(programme.conference) === entry.editionKey) return programme;
    return ev.resolveEntry?.(entry) ?? null;
  }

  updateClaim(ev: ConferenceEvent, p: Profile, draft: ClaimDraft, preferences?: ProfilePreferences) {
    p = ev.profiles[p.id] ?? p;
    const claim = editClaim(p.claim ?? emptyClaim(), draft, (entry) => {
      const snapshot = this.programmes.get(entry.sourceSnapshotRef);
      const programme = this.claimProgramme(ev, entry);
      if (!snapshot || snapshot.editionKey !== entry.editionKey) return null;
      if (entry.contentIds.some((id) => !snapshot.programme.people[entry.personId]?.contentIds.includes(id))) return snapshot.programme;
      return programme;
    });
    const next: Profile = { ...p, claim, personId: null, archive: [], verified: claim.state === "verified" || (!claim.entries.length && !!p.personCheck) };
    for (const entry of claim.entries) {
      if (ev.programme && canonicalEditionKey(ev.programme.conference) === entry.editionKey) next.personId = entry.personId;
      else {
        const archive = ev.archive.find((a) => canonicalEditionKey(a) === entry.editionKey);
        if (archive) next.archive.push({ programmeId: archive.id, personId: entry.personId });
      }
    }
    if (preferences) {
      if (preferences.championId !== null && !ev.programme?.contents[preferences.championId]) throw new ProgrammeError("That paper is unavailable.");
      next.topic = preferences.topic; next.firstTime = preferences.firstTime; next.championId = preferences.championId;
      next.custom = { ...p.custom };
      for (const slot of ["calling", "last"] as const) {
        const value = (slot === "calling" ? preferences.customCalling : preferences.customLast).trim();
        next.custom[slot] = !value ? null : p.custom[slot]?.text === value ? p.custom[slot] : { text: value, status: "pending" };
      }
    }
    const profiles = { ...ev.profiles, [p.id]: next };
    const generation = (ev.disclosureGeneration ?? 0) + 1;
    this.writeEvent({ ...ev, profiles, disclosureGeneration: generation });
    ev.disclosureGeneration = generation;
    Object.assign(p, next);
    ev.profiles[p.id] = p;
    this.pinProgrammes(ev);
    return p.claim!;
  }

  decideClaim(ev: ConferenceEvent, p: Profile, revision: number, decision: "confirm" | "reject", actor: string, reason = "") {
    if (decision === "confirm" && ev.authorEligible && !ev.authorEligible(p)) throw new ClaimError("author_links_unresolved", "Restore or update the saved author links before verification.", 409);
    const claim = decideClaim(p.claim ?? emptyClaim(), revision, decision, actor, reason);
    const next = { ...p, claim, verified: decision === "confirm", personCheck: decision === "confirm" ? { at: Date.now(), by: actor, method: "booth" as const } : p.personCheck };
    const generation = (ev.disclosureGeneration ?? 0) + 1;
    this.writeEvent({ ...ev, profiles: { ...ev.profiles, [p.id]: next }, disclosureGeneration: generation });
    ev.disclosureGeneration = generation;
    Object.assign(p, next);
    return claim;
  }

  reconcileProfiles(ev: ConferenceEvent, programme: Programme) {
    const context = { ...ev, programme };
    return Object.fromEntries(Object.entries(ev.profiles).map(([id, p]) => [id, { ...p, claim: reconcileClaim(p.claim ?? emptyClaim(), (entry) => this.claimProgramme(context, entry)) }]));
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

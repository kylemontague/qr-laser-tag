import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { LIBRARY, LIBRARY_BY_ID, LibraryLine } from "./library";
import { Programme, normaliseProgramme } from "./programme";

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
  createdAt: number;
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
}

export interface ConferenceEvent extends EventRecord {
  programme: Programme | null;
}

const MAX_CUSTOM = 90;

export class EventStore {
  private events = new Map<string, ConferenceEvent>();
  private byToken = new Map<string, { eventId: string; profileId: string }>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private dir: string | null) {
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".json") || f.endsWith(".programme.json")) continue;
      try {
        const rec = JSON.parse(readFileSync(join(dir, f), "utf8")) as EventRecord;
        const pf = join(dir, `${rec.id}.programme.json`);
        const programme = existsSync(pf) ? (JSON.parse(readFileSync(pf, "utf8")) as Programme) : null;
        this.events.set(rec.id, { ...rec, programme });
        for (const p of Object.values(rec.profiles)) this.byToken.set(p.token, { eventId: rec.id, profileId: p.id });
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
    const ev: ConferenceEvent = { id, name: name.trim().slice(0, 80) || "Untitled event", createdAt: Date.now(), source: null, lines: {}, profiles: {}, programme: null };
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
    }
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
      return { ...l, original: l.text, text: d?.text ?? l.text, status: d?.status ?? "pending" };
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
    input: { personId: number | null; displayName: string; topic: string | null; customCalling?: string | null; customLast?: string | null },
  ): Profile {
    const existing = token ? this.profileByToken(token) : null;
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
    clearTimeout(this.timers.get(ev.id));
    this.timers.set(
      ev.id,
      setTimeout(() => {
        if (!this.events.has(ev.id)) return;
        const { programme: _p, ...rec } = ev;
        atomicWrite(join(dir, `${ev.id}.json`), JSON.stringify(rec));
      }, 200),
    );
  }

  /** Write any pending changes now (tests, shutdown). */
  flush() {
    for (const [id, t] of this.timers) {
      clearTimeout(t);
      const ev = this.events.get(id);
      if (ev && this.dir) {
        const { programme: _p, ...rec } = ev;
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

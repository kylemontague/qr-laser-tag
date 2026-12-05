import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalEditionKey, type Programme } from "./programme";

export interface ProgrammeSnapshotSource {
  kind: "file" | "url" | "legacy";
  url: string | null;
  revision: number | null;
  generatedAt?: string | null;
  etag?: string | null;
  importedAt?: number;
}

export interface ProgrammeSnapshot {
  schemaVersion: 1;
  sourceSnapshotRef: string;
  editionKey: string;
  programme: Programme;
  rawHash: string | null;
  source: ProgrammeSnapshotSource;
  report: unknown;
  legacy: boolean;
}

export interface StageProgrammeInput {
  programme: Programme;
  editionKey?: string;
  rawBytes?: Uint8Array | string;
  /** The caller may supply the hash when it already checked the raw bytes. */
  rawHash?: string | null;
  source?: ProgrammeSnapshotSource;
  report?: unknown;
}

type SnapshotBody = Omit<ProgrammeSnapshot, "sourceSnapshotRef">;
const REF = /^PS-[a-f0-9]{64}$/;
const EDITION = /^(?:[a-z0-9][a-z0-9-]{0,79}:\d{4}|legacy:[a-f0-9]{64})$/;
const MAX_RAW_BYTES = 60 * 1024 * 1024;
const MAX_SNAPSHOT_BYTES = 128 * 1024 * 1024;
const MAX_PINS_BYTES = 8 * 1024 * 1024;
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

/** Give equivalent JSON objects the same content address. */
function canonicalJson(value: unknown): string {
  const visit = (v: unknown, seen: Set<object>): unknown => {
    if (v === null || typeof v === "string" || typeof v === "boolean") return v;
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (!v || typeof v !== "object" || seen.has(v)) throw new Error("Snapshot contains a non-JSON value");
    seen.add(v);
    let result: unknown;
    if (Array.isArray(v)) result = v.map((item) => visit(item, seen));
    else {
      const out: Record<string, unknown> = Object.create(null);
      for (const key of Object.keys(v).sort()) {
        const item = (v as Record<string, unknown>)[key];
        // Optional properties follow the JSON object encoding rules.
        if (item !== undefined) out[key] = visit(item, seen);
      }
      result = out;
    }
    seen.delete(v);
    return result;
  };
  return JSON.stringify(visit(value, new Set()));
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validateProgramme(value: unknown): asserts value is Programme {
  if (!object(value) || !object(value.conference) || !object(value.people) || !object(value.contents) || !object(value.counts)) {
    throw new Error("Snapshot has no valid programme");
  }
  const c = value.conference;
  if (typeof c.name !== "string" || typeof c.venue !== "string" || typeof c.timeZone !== "string" ||
      !(c.year === null || (Number.isInteger(c.year) && Number(c.year) >= 1000 && Number(c.year) <= 9999))) {
    throw new Error("Snapshot has invalid conference metadata");
  }
  for (const count of Object.values(value.counts)) {
    if (!Number.isSafeInteger(count) || Number(count) < 0) throw new Error("Snapshot has invalid programme counts");
  }
  for (const name of ["people", "contents", "institutions", "talks"]) {
    if (!(name in value.counts)) throw new Error("Snapshot has incomplete programme counts");
  }
  for (const [key, person] of Object.entries(value.people)) {
    if (!object(person) || !Number.isSafeInteger(person.id) || String(person.id) !== key ||
        typeof person.name !== "string" || typeof person.key !== "string" ||
        !(person.institution === null || typeof person.institution === "string") ||
        !Array.isArray(person.contentIds) || person.contentIds.some((id) => !Number.isSafeInteger(id))) {
      throw new Error("Snapshot has an invalid person");
    }
  }
  for (const [key, content] of Object.entries(value.contents)) {
    if (!object(content) || !Number.isSafeInteger(content.id) || String(content.id) !== key ||
        typeof content.title !== "string" || typeof content.type !== "string" ||
        !Array.isArray(content.authorIds) || content.authorIds.some((id) => !Number.isSafeInteger(id)) ||
        !Array.isArray(content.talks)) throw new Error("Snapshot has invalid content");
  }
}

function validateSource(source: unknown): asserts source is ProgrammeSnapshotSource {
  if (!object(source) || !["file", "url", "legacy"].includes(String(source.kind)) ||
      !(source.url === null || (typeof source.url === "string" && source.url.length <= 4096)) ||
      !(source.revision === null || (Number.isSafeInteger(source.revision) && Number(source.revision) >= 0)) ||
      !(source.generatedAt === undefined || source.generatedAt === null || typeof source.generatedAt === "string") ||
      !(source.etag === undefined || source.etag === null || typeof source.etag === "string") ||
      !(source.importedAt === undefined || (typeof source.importedAt === "number" && Number.isFinite(source.importedAt) && source.importedAt >= 0))) {
    throw new Error("Snapshot has invalid source metadata");
  }
}

function checkRef(ref: string) {
  if (!REF.test(ref)) throw new Error("Invalid programme snapshot reference");
}

function checkEdition(key: string) {
  if (!EDITION.test(key)) throw new Error("Invalid programme edition key");
}

/** Snapshots stay immutable. The event store owns publication decisions. */
export class ProgrammeRepository {
  private directory: string | null;
  private cache = new Map<string, ProgrammeSnapshot>();
  private pins = new Map<string, Set<string>>();

  constructor(dataDir: string | null) {
    this.directory = dataDir === null ? null : join(dataDir, "programmes");
    if (this.directory) {
      mkdirSync(this.directory, { recursive: true });
      this.loadPins();
    }
  }

  stage(input: StageProgrammeInput): ProgrammeSnapshot {
    return this.store(input, false);
  }

  /** Legacy normalised JSON has no raw-file hash. Do not infer one. */
  migrateLegacy(programme: Programme, source?: ProgrammeSnapshotSource): ProgrammeSnapshot {
    return this.store({ programme, source, rawHash: null }, true);
  }

  private store(input: StageProgrammeInput, legacy: boolean): ProgrammeSnapshot {
    validateProgramme(input.programme);
    let rawHash = input.rawHash ?? null;
    if (rawHash !== null && !/^[a-f0-9]{64}$/.test(rawHash)) throw new Error("Invalid programme raw hash");
    if (input.rawBytes !== undefined) {
      const bytes = typeof input.rawBytes === "string" ? Buffer.from(input.rawBytes, "utf8") : input.rawBytes;
      if (bytes.byteLength > MAX_RAW_BYTES) throw new Error("Programme exceeds the 60 MiB limit");
      const actual = sha256(bytes);
      if (rawHash !== null && rawHash !== actual) throw new Error("Programme raw hash does not match the received bytes");
      rawHash = actual;
    }
    const editionKey = input.editionKey ?? canonicalEditionKey(input.programme.conference) ??
      (legacy ? `legacy:${sha256(canonicalJson(input.programme.conference))}` : null);
    if (!editionKey) throw new Error("The programme needs an unambiguous edition key");
    checkEdition(editionKey);
    const source = input.source ?? { kind: legacy ? "legacy" : "file", url: null, revision: null };
    validateSource(source);
    if (source.url && /^https?:/i.test(source.url)) {
      let url: URL;
      try { url = new URL(source.url); }
      catch { throw new Error("Invalid programme source URL"); }
      if (url.username || url.password) throw new Error("Programme source URL must not contain credentials");
    }
    const body: SnapshotBody = {
      schemaVersion: 1,
      editionKey,
      programme: input.programme,
      rawHash: legacy ? null : rawHash,
      source,
      report: input.report ?? null,
      legacy,
    };
    // Copy before freezing. A snapshot must not freeze a caller's live state.
    const encodedBody = canonicalJson(body);
    const sourceSnapshotRef = `PS-${sha256(encodedBody)}`;
    const existing = this.get(sourceSnapshotRef);
    if (existing) return existing;
    const snapshot = JSON.parse(encodedBody) as ProgrammeSnapshot;
    snapshot.sourceSnapshotRef = sourceSnapshotRef;
    const encoded = JSON.stringify(snapshot);
    if (Buffer.byteLength(encoded) > MAX_SNAPSHOT_BYTES) throw new Error("Programme snapshot is too large");
    if (this.directory) this.atomicWrite(join(this.directory, `${sourceSnapshotRef}.json`), encoded);
    const result = freeze(snapshot);
    this.cache.set(sourceSnapshotRef, result);
    return result;
  }

  get(ref: string): ProgrammeSnapshot | null {
    checkRef(ref);
    const cached = this.cache.get(ref);
    if (cached) return cached;
    if (!this.directory) return null;
    const file = join(this.directory, `${ref}.json`);
    if (!existsSync(file)) return null;
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_SNAPSHOT_BYTES) throw new Error("Invalid programme snapshot file");
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!object(value) || value.schemaVersion !== 1 || value.sourceSnapshotRef !== ref ||
        typeof value.editionKey !== "string" || typeof value.legacy !== "boolean" ||
        !(value.rawHash === null || (typeof value.rawHash === "string" && /^[a-f0-9]{64}$/.test(value.rawHash)))) {
      throw new Error("Invalid programme snapshot");
    }
    checkEdition(value.editionKey);
    validateProgramme(value.programme);
    validateSource(value.source);
    if (value.legacy && value.rawHash !== null) throw new Error("Legacy snapshot cannot have a raw-file hash");
    const { sourceSnapshotRef: _ref, ...body } = value;
    if (`PS-${sha256(canonicalJson(body))}` !== ref) throw new Error("Programme snapshot integrity check failed");
    const result = freeze(value as unknown as ProgrammeSnapshot);
    this.cache.set(ref, result);
    return result;
  }

  list(editionKey?: string): ProgrammeSnapshot[] {
    if (editionKey !== undefined) checkEdition(editionKey);
    const refs = this.references();
    return refs.map((ref) => this.get(ref)!).filter((snapshot) => !editionKey || snapshot.editionKey === editionKey);
  }

  /** An owner must update its pins when its authoritative references change. */
  pin(owner: string, refs: Iterable<string>) {
    this.checkOwner(owner);
    const next = new Set(refs);
    for (const ref of next) {
      if (!this.get(ref)) throw new Error("Cannot pin a missing programme snapshot");
    }
    const previous = this.pins.get(owner);
    this.pins.set(owner, next);
    try { this.savePins(); }
    catch (error) {
      if (previous) this.pins.set(owner, previous);
      else this.pins.delete(owner);
      throw error;
    }
  }

  unpin(owner: string) {
    this.checkOwner(owner);
    const previous = this.pins.get(owner);
    this.pins.delete(owner);
    try { this.savePins(); }
    catch (error) {
      if (previous) this.pins.set(owner, previous);
      throw error;
    }
  }

  /** The caller must include all manifest references. Pins add author retention. */
  cleanup(referenced: Iterable<string>, limit = 20): { removed: string[]; remaining: number } {
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > 1000) throw new Error("Invalid snapshot cleanup limit");
    const keep = new Set(referenced);
    for (const ref of keep) {
      checkRef(ref);
      if (!this.get(ref)) throw new Error("Cannot clean snapshots with a missing manifest reference");
    }
    for (const refs of this.pins.values()) for (const ref of refs) keep.add(ref);
    const eligible = this.references().filter((ref) => !keep.has(ref));
    const removed: string[] = [];
    for (const ref of eligible.slice(0, limit)) {
      if (this.directory) rmSync(join(this.directory, `${ref}.json`));
      this.cache.delete(ref);
      removed.push(ref);
    }
    return { removed, remaining: eligible.length - removed.length };
  }

  private references(): string[] {
    const refs = new Set(this.cache.keys());
    if (this.directory) {
      for (const name of readdirSync(this.directory)) if (/^PS-[a-f0-9]{64}\.json$/.test(name)) refs.add(name.slice(0, -5));
    }
    return [...refs].sort();
  }

  private checkOwner(owner: string) {
    if (!/^[A-Za-z0-9:_-]{1,128}$/.test(owner)) throw new Error("Invalid snapshot pin owner");
  }

  private loadPins() {
    const file = join(this.directory!, "pins.json");
    if (!existsSync(file)) return;
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_PINS_BYTES) throw new Error("Invalid snapshot pin file");
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!object(value) || value.schemaVersion !== 1 || !object(value.owners)) throw new Error("Invalid snapshot pins");
    for (const [owner, refs] of Object.entries(value.owners)) {
      this.checkOwner(owner);
      if (!Array.isArray(refs) || refs.some((ref) => typeof ref !== "string" || !REF.test(ref))) throw new Error("Invalid pinned snapshot reference");
      this.pins.set(owner, new Set(refs));
    }
  }

  private savePins() {
    if (!this.directory) return;
    const owners = Object.fromEntries([...this.pins].map(([owner, refs]) => [owner, [...refs].sort()]));
    const text = JSON.stringify({ schemaVersion: 1, owners });
    if (Buffer.byteLength(text) > MAX_PINS_BYTES) throw new Error("Snapshot pin file is too large");
    this.atomicWrite(join(this.directory, "pins.json"), text);
  }

  private atomicWrite(file: string, text: string) {
    const temp = `${file}.${randomBytes(8).toString("hex")}.tmp`;
    let fd: number | undefined;
    try {
      fd = openSync(temp, "wx", 0o600);
      writeFileSync(fd, text);
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      renameSync(temp, file);
      // Persist the directory entry before an event manifest can reference it.
      const directory = openSync(this.directory!, "r");
      try { fsyncSync(directory); }
      finally { closeSync(directory); }
    } finally {
      if (fd !== undefined) closeSync(fd);
      rmSync(temp, { force: true });
    }
  }
}

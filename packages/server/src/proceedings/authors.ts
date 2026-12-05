import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { PaperSelection } from "@qrlt/protocol";
import { ClaimError } from "./claims";

export interface AuthorLink extends PaperSelection { linkedAt: number; method: "player" | "staff" | "importedId" | "orcid" }
export interface AuthorIdentity {
  id: string; version: number; entries: AuthorLink[]; createdAt: number;
  consent: { agreed: boolean; textVersion: string; at: number; withdrawnAt: number | null };
}
interface StoredAuthor extends AuthorIdentity { credentialHash: string | null }
export interface AuthorConflict {
  id: string; entry: string; incumbent: string; contender: string; at: number;
  resolvedAt: number | null; winner: string | null; resolvedBy?: string;
}
export interface AuthorExportRow {
  identityId: string; editionKey: string; importedId: string | null; personId: number;
  method: AuthorLink["method"]; linkedAt: number; verified: boolean;
}

type Migration = { profileKey: string; identityId: string };
type StoreState = { records: Map<string, StoredAuthor>; conflicts: AuthorConflict[]; migrations: Map<string, string> };
const key = (entry: PaperSelection) => `${entry.editionKey}/${entry.personId}`;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const MAX_IDENTITIES = 25_000, MAX_CONFLICTS = 1000, MAX_TRANSFERS = 10_000;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const TTL = 10 * 60_000;
const Id = z.string().regex(/^AU-[A-F0-9]{24}$/);
const Time = z.number().int().nonnegative();
const Method = z.enum(["player", "staff", "importedId", "orcid"]);
const Link = PaperSelection.extend({ linkedAt: Time, method: Method }).strict();
const IdentityRecord = z.object({
  id: Id, version: z.number().int().nonnegative(), entries: z.array(Link).max(40), createdAt: Time,
  consent: z.object({ agreed: z.boolean(), textVersion: z.string().max(40), at: Time, withdrawnAt: Time.nullable() }).strict(),
  credentialHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
}).strict();
const ConflictRecord = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/), entry: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}:\d{4}\/\d+$/),
  incumbent: Id, contender: Id, at: Time, resolvedAt: Time.nullable(), winner: Id.nullable(), resolvedBy: z.string().max(80).optional(),
}).strict();
const DiskRecord = z.object({
  schemaVersion: z.literal(1), identities: z.array(IdentityRecord).max(MAX_IDENTITIES),
  conflicts: z.array(ConflictRecord).max(MAX_CONFLICTS * 2),
  migrations: z.array(z.object({ profileKey: z.string().min(1).max(256), identityId: Id }).strict()).max(MAX_IDENTITIES).optional(),
}).strict();

function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Author credentials grant ownership. Public identity IDs grant no authority. */
export class AuthorStore {
  private records = new Map<string, StoredAuthor>();
  private conflicts: AuthorConflict[] = [];
  private migrations = new Map<string, string>();
  private byCredential = new Map<string, string>();
  private transfers = new Map<string, { identityId: string; expiresAt: number }>();

  constructor(private dir: string | null, private now: () => number = Date.now) {
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const file = join(dir, "authors.json");
    if (!fs.existsSync(file)) return;
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) throw new Error("Author store file is invalid");
    const parsed = DiskRecord.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
    if (!parsed.success) throw new Error("Author store schema is invalid");
    for (const record of parsed.data.identities) {
      if (this.records.has(record.id)) throw new Error("Author store has duplicate identities");
      this.validateEntries(record.entries);
      if (record.consent.agreed && (!record.consent.textVersion.trim() || record.consent.withdrawnAt !== null)) throw new Error("Author store consent is invalid");
      this.records.set(record.id, freeze(record));
    }
    const conflictIds = new Set<string>();
    for (const conflict of parsed.data.conflicts) {
      if (conflictIds.has(conflict.id) || !this.records.has(conflict.incumbent) || !this.records.has(conflict.contender) ||
          conflict.incumbent === conflict.contender || (conflict.resolvedAt === null) !== (conflict.winner === null) ||
          conflict.winner !== null && ![conflict.incumbent, conflict.contender].includes(conflict.winner)) {
        throw new Error("Author store conflict is invalid");
      }
      conflictIds.add(conflict.id);
      this.conflicts.push(freeze(conflict));
    }
    if (this.conflicts.filter((c) => c.resolvedAt === null).length > MAX_CONFLICTS) throw new Error("Author store has too many pending conflicts");
    for (const migration of parsed.data.migrations ?? []) {
      this.checkProfileKey(migration.profileKey);
      if (this.migrations.has(migration.profileKey) || !this.records.has(migration.identityId)) throw new Error("Author store migration is invalid");
      this.migrations.set(migration.profileKey, migration.identityId);
    }
    this.reindex();
  }

  private view(record: StoredAuthor): AuthorIdentity {
    const { credentialHash: _credentialHash, ...view } = record;
    return freeze(structuredClone(view));
  }

  get(id: string): AuthorIdentity | null {
    const record = this.records.get(id);
    return record ? this.view(record) : null;
  }

  authenticate(token: string): AuthorIdentity {
    if (typeof token !== "string" || !token.length || token.length > 1000) throw this.unauthorised();
    const incoming = digest(token);
    const id = this.byCredential.get(incoming);
    const record = id ? this.records.get(id) : null;
    const matches = timingSafeEqual(Buffer.from(incoming, "hex"), Buffer.from(record?.credentialHash ?? "0".repeat(64), "hex"));
    if (!record || !matches) throw this.unauthorised();
    return this.view(record);
  }

  create(): { identity: AuthorIdentity; credential: string } {
    const credential = this.credential();
    const record = this.newRecord(digest(credential));
    const records = new Map(this.records).set(record.id, record);
    this.commit({ records });
    return { identity: this.view(record), credential };
  }

  /** Legacy profiles remain separate. The profile proof belongs in the route. */
  migrate(profileKey: string, entries: PaperSelection[]): AuthorIdentity {
    this.checkProfileKey(profileKey);
    const selections = this.validateEntries(entries);
    const existing = this.migrations.get(profileKey);
    if (existing) return this.get(existing)!;
    const record = this.newRecord(null);
    record.entries = selections.map((entry) => ({ ...entry, linkedAt: this.now(), method: "player" }));
    const records = new Map(this.records).set(record.id, record);
    const migrations = new Map(this.migrations).set(profileKey, record.id);
    this.commit({ records, migrations });
    return this.view(record);
  }

  /** A route must prove the original profile before it calls this method. */
  bootstrapCredential(profileKey: string): { identity: AuthorIdentity; credential: string } {
    this.checkProfileKey(profileKey);
    const id = this.migrations.get(profileKey);
    const record = id ? this.records.get(id) : null;
    if (!record) throw new ClaimError("unknown_author", "The migrated author identity is unavailable.", 404);
    if (record.credentialHash !== null) throw new ClaimError("author_already_owned", "This identity already has an ownership credential.", 409);
    return this.replaceCredential(record);
  }

  update(id: string, expectedVersion: number, entries: PaperSelection[], method: AuthorLink["method"] = "player"): AuthorIdentity {
    const existing = this.requireVersion(id, expectedVersion);
    const selections = this.validateEntries(entries);
    if (!Method.safeParse(method).success) throw new ClaimError("bad_link_method", "Invalid author link method.");
    const next: StoredAuthor = { ...existing, version: existing.version + 1, entries: selections.map((entry) => {
      const old = existing.entries.find((e) => key(e) === key(entry));
      return { ...entry, linkedAt: old?.linkedAt ?? this.now(), method: old?.method ?? method };
    }) };
    this.commit({ records: new Map(this.records).set(id, next) });
    return this.view(next);
  }

  consent(id: string, expectedVersion: number, agreed: boolean, textVersion: string): AuthorIdentity {
    const existing = this.requireVersion(id, expectedVersion);
    if (typeof agreed !== "boolean" || typeof textVersion !== "string" || textVersion.length > 40) throw new ClaimError("bad_consent", "Invalid research consent.");
    const text = textVersion.trim();
    if (agreed && !text) throw new ClaimError("consent_text_required", "Read the current research information first.");
    const next = { ...existing, version: existing.version + 1, consent: { agreed, textVersion: text, at: this.now(), withdrawnAt: agreed ? null : this.now() } };
    this.commit({ records: new Map(this.records).set(id, next) });
    return this.view(next);
  }

  conflict(incumbent: string, contender: string, entry: PaperSelection): Readonly<AuthorConflict> {
    this.require(incumbent); this.require(contender);
    if (incumbent === contender) throw new ClaimError("bad_conflict", "A conflict needs two identities.");
    this.validateEntries([entry]);
    const entryKey = key(entry);
    const found = this.conflicts.find((c) => c.resolvedAt === null && c.entry === entryKey && c.incumbent === incumbent && c.contender === contender);
    if (found) return freeze({ ...found });
    if (this.conflicts.filter((c) => c.resolvedAt === null).length >= MAX_CONFLICTS) throw new ClaimError("conflict_capacity", "Ask a referee to review pending conflicts.", 429);
    let id: string;
    do id = randomBytes(12).toString("hex"); while (this.conflicts.some((c) => c.id === id));
    const next: AuthorConflict = { id, entry: entryKey, incumbent, contender, at: this.now(), resolvedAt: null, winner: null };
    const pending = this.conflicts.filter((c) => c.resolvedAt === null);
    const resolved = this.conflicts.filter((c) => c.resolvedAt !== null).slice(-MAX_CONFLICTS);
    this.commit({ conflicts: [...resolved, ...pending, next] });
    return freeze({ ...next });
  }

  listConflicts(): Readonly<AuthorConflict>[] {
    return this.conflicts.filter((c) => c.resolvedAt === null).map((c) => freeze({ ...c }));
  }

  resolve(id: string, winner: string, actor = "referee"): Readonly<AuthorConflict> {
    const existing = this.conflicts.find((c) => c.id === id && c.resolvedAt === null);
    if (!existing || ![existing.incumbent, existing.contender].includes(winner)) throw new ClaimError("bad_conflict", "This conflict changed or the winner is invalid.", 409);
    if (!/^[A-Za-z0-9:_-]{1,80}$/.test(actor)) throw new ClaimError("bad_actor", "Invalid conflict reviewer.");
    const next = { ...existing, resolvedAt: this.now(), winner, resolvedBy: actor };
    this.commit({ conflicts: this.conflicts.map((c) => c.id === id ? next : c) });
    return freeze({ ...next });
  }

  /** Resolve and revoke the losing paper link in one durable store commit. */
  resolveAndWithdraw(id: string, winner: string, actor = "referee"): Readonly<AuthorConflict> {
    const existing = this.conflicts.find((c) => c.id === id && c.resolvedAt === null);
    if (!existing || ![existing.incumbent, existing.contender].includes(winner)) throw new ClaimError("bad_conflict", "This conflict changed or the winner is invalid.", 409);
    if (!/^[A-Za-z0-9:_-]{1,80}$/.test(actor)) throw new ClaimError("bad_actor", "Invalid conflict reviewer.");
    const loser = winner === existing.incumbent ? existing.contender : existing.incumbent;
    const record = this.records.get(loser);
    if (!record) throw new ClaimError("author_links_unresolved", "The competing author identity is unavailable.", 409);
    const nextConflict = { ...existing, resolvedAt: this.now(), winner, resolvedBy: actor };
    const entries = record.entries.filter((entry) => key(entry) !== existing.entry);
    const records = entries.length === record.entries.length ? this.records : new Map(this.records).set(loser, { ...record, version: record.version + 1, entries });
    this.commit({ records, conflicts: this.conflicts.map((conflict) => conflict.id === id ? nextConflict : conflict) });
    return freeze({ ...nextConflict });
  }

  list(): AuthorIdentity[] { return [...this.records.values()].map((record) => this.view(record)); }

  pins(): string[] { return [...new Set([...this.records.values()].flatMap((record) => record.entries.map((entry) => entry.sourceSnapshotRef)))].sort(); }

  issueTransfer(id: string): { code: string; expiresAt: number } {
    this.require(id);
    this.sweepTransfers();
    const prior = [...this.transfers].filter(([, transfer]) => transfer.identityId === id);
    if (!prior.length && this.transfers.size >= MAX_TRANSFERS) throw new ClaimError("transfer_capacity", "Try again later.", 429);
    let code: string;
    do code = randomBytes(24).toString("base64url"); while (this.transfers.has(digest(code)));
    const expiresAt = this.now() + TTL;
    for (const [key] of prior) this.transfers.delete(key);
    this.transfers.set(digest(code), { identityId: id, expiresAt });
    return { code, expiresAt };
  }

  redeemTransfer(code: string): { identity: AuthorIdentity; credential: string } {
    this.sweepTransfers();
    const transfer = typeof code === "string" && code.length <= 1000 ? this.transfers.get(digest(code)) : null;
    if (!transfer) throw new ClaimError("bad_transfer", "This transfer expired or was used.", 404);
    // Rotation persists first. A failed write must not consume the transfer.
    return this.rotate(transfer.identityId);
  }

  transferIdentity(code: string): string {
    const transfer = typeof code === "string" && code.length <= 1000 ? this.transfers.get(digest(code)) : null;
    if (!transfer || transfer.expiresAt <= this.now()) throw new ClaimError("bad_transfer", "This transfer expired or was used.", 404);
    return transfer.identityId;
  }

  rotate(id: string): { identity: AuthorIdentity; credential: string } { return this.replaceCredential(this.require(id)); }

  exportLinks(resolve: (identityId: string, entry: AuthorLink) => boolean | { verified: boolean; importedId?: string | null }): AuthorExportRow[] {
    const result: Array<{ row: AuthorExportRow; version: number }> = [];
    for (const record of this.records.values()) {
      if (!record.consent.agreed) continue;
      for (const entry of record.entries) {
        const proof = resolve(record.id, freeze(structuredClone(entry)));
        const verified = typeof proof === "boolean" ? proof : proof?.verified;
        const importedId = typeof proof === "object" ? proof.importedId ?? null : null;
        if (typeof verified !== "boolean" || !(importedId === null || typeof importedId === "string" && importedId.length <= 512)) {
          throw new ClaimError("bad_export_metadata", "The author export metadata is invalid.");
        }
        // The fixed allowlist excludes credentials, names and free text.
        result.push({ version: record.version, row: {
          identityId: record.id, editionKey: entry.editionKey, importedId: importedId === null ? null : this.safeCell(importedId), personId: entry.personId,
          method: entry.method, linkedAt: entry.linkedAt, verified,
        } });
      }
    }
    return result.filter(({ row, version }) => {
      const current = this.records.get(row.identityId);
      return current?.version === version && current.consent.agreed;
    }).map(({ row }) => freeze(row));
  }

  private replaceCredential(record: StoredAuthor): { identity: AuthorIdentity; credential: string } {
    const credential = this.credential();
    const next = { ...record, credentialHash: digest(credential), version: record.version + 1 };
    this.commit({ records: new Map(this.records).set(record.id, next) });
    for (const [key, transfer] of this.transfers) if (transfer.identityId === record.id) this.transfers.delete(key);
    return { identity: this.view(next), credential };
  }

  private newRecord(credentialHash: string | null): StoredAuthor {
    if (this.records.size >= MAX_IDENTITIES) throw new ClaimError("author_capacity", "The identity store is full.", 503);
    let id: string;
    do id = `AU-${randomBytes(12).toString("hex").toUpperCase()}`; while (this.records.has(id));
    return { id, credentialHash, version: 0, entries: [], createdAt: this.now(), consent: { agreed: false, textVersion: "", at: this.now(), withdrawnAt: null } };
  }

  private validateEntries(entries: PaperSelection[]): PaperSelection[] {
    if (!Array.isArray(entries) || entries.length > 40) throw new ClaimError("bad_author_entries", "Select at most 40 author entries.");
    const seen = new Set<string>();
    return entries.map((input) => {
      const parsed = PaperSelection.safeParse(input);
      if (!parsed.success) throw new ClaimError("bad_author_entry", "An author entry is invalid.");
      const entry = parsed.data;
      const entryKey = key(entry);
      if (seen.has(entryKey) || new Set(entry.contentIds).size !== entry.contentIds.length) throw new ClaimError("duplicate_author_entry", "Select each author entry and paper once.");
      seen.add(entryKey);
      return { ...entry, contentIds: [...entry.contentIds].sort((a, b) => a - b) };
    }).sort((a, b) => key(a).localeCompare(key(b)));
  }

  private require(id: string): StoredAuthor {
    const record = this.records.get(id);
    if (!record) throw new ClaimError("unknown_author", "The author identity is unavailable.", 404);
    return record;
  }

  private requireVersion(id: string, version: number): StoredAuthor {
    const record = this.require(id);
    if (!Number.isSafeInteger(version) || record.version !== version) throw new ClaimError("stale_author", "The author links changed. Reload them.", 409);
    return record;
  }

  private checkProfileKey(value: string) {
    if (typeof value !== "string" || !value.length || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) throw new ClaimError("bad_profile", "Invalid migration profile.");
  }

  private credential(): string {
    let value: string;
    do value = randomBytes(32).toString("base64url"); while (this.byCredential.has(digest(value)));
    return value;
  }

  private unauthorised() { return new ClaimError("author_unauthorised", "An author ownership credential is required.", 401); }
  private safeCell(value: string) { return /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value; }
  private sweepTransfers() { for (const [key, value] of this.transfers) if (value.expiresAt <= this.now()) this.transfers.delete(key); }

  private reindex() {
    const next = new Map<string, string>();
    for (const record of this.records.values()) {
      if (record.credentialHash === null) continue;
      if (next.has(record.credentialHash)) throw new Error("Author store has duplicate credentials");
      next.set(record.credentialHash, record.id);
    }
    this.byCredential = next;
  }

  private commit(change: Partial<StoreState>) {
    const next = { records: change.records ?? this.records, conflicts: change.conflicts ?? this.conflicts, migrations: change.migrations ?? this.migrations };
    const text = JSON.stringify({ schemaVersion: 1, identities: [...next.records.values()], conflicts: next.conflicts,
      migrations: [...next.migrations].map(([profileKey, identityId]) => ({ profileKey, identityId })) });
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) throw new ClaimError("author_capacity", "The author store is full.", 503);
    this.persist(text);
    this.records = new Map([...next.records].map(([id, value]) => [id, freeze(value)]));
    this.conflicts = next.conflicts.map((value) => freeze(value));
    this.migrations = new Map(next.migrations);
    this.reindex();
  }

  private persist(text: string) {
    if (!this.dir) return;
    const file = join(this.dir, "authors.json");
    const temp = `${file}.${randomBytes(8).toString("hex")}.tmp`;
    let fd: number | undefined;
    try {
      fd = fs.openSync(temp, "wx", 0o600);
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
      fs.renameSync(temp, file);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
      fs.rmSync(temp, { force: true });
    }
  }
}

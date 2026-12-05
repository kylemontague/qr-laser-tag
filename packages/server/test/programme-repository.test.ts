import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normaliseProgramme } from "../src/proceedings/programme";
import { ProgrammeRepository } from "../src/proceedings/programme-repository";

const raw = readFileSync(new URL("./fixtures/demo-programme.json", import.meta.url), "utf8");
const programme = () => normaliseProgramme(JSON.parse(raw));
const source = { kind: "url" as const, url: "https://example.org/latest.json", revision: 3, generatedAt: "2026-12-04T09:00:00Z", etag: '"revision-3"' };
const temporary = () => mkdtempSync(join(tmpdir(), "qrlt-programmes-"));

test("snapshots preserve exact byte provenance and do not freeze live programme objects", () => {
  const repository = new ProgrammeRepository(null);
  const live = programme();
  const snapshot = repository.stage({ programme: live, rawBytes: raw, source, report: { warnings: [] } });
  assert.equal(snapshot.rawHash, createHash("sha256").update(raw).digest("hex"));
  assert.equal(snapshot.editionKey, "demo:2027");
  assert.equal(snapshot.legacy, false);
  assert.equal(Object.isFrozen(snapshot.programme.people), true);
  assert.equal(Object.isFrozen(live), false);
  live.conference.name = "Changed later";
  assert.notEqual(snapshot.programme.conference.name, live.conference.name);
  const again = repository.stage({ report: { warnings: [] }, source: { ...source }, rawBytes: raw, programme: programme() });
  assert.equal(again.sourceSnapshotRef, snapshot.sourceSnapshotRef);
  assert.equal(repository.list().length, 1);
});

test("snapshot provenance and reports survive a repository restart", () => {
  const dir = temporary();
  try {
    const first = new ProgrammeRepository(dir);
    const staged = first.stage({ programme: programme(), rawBytes: raw, source, report: { warnings: [{ code: "missing-doi", count: 2 }] } });
    const restarted = new ProgrammeRepository(dir);
    const loaded = restarted.get(staged.sourceSnapshotRef)!;
    assert.deepEqual(loaded, staged);
    assert.deepEqual(restarted.list("demo:2027"), [staged]);
    assert.deepEqual(restarted.list("chi:2026"), []);
    assert.equal(restarted.get(`PS-${"0".repeat(64)}`), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("legacy migration is idempotent and never invents a raw-file hash", () => {
  const dir = temporary();
  try {
    const legacyFile = join(dir, "EVABCD.programme.json");
    const legacy = programme();
    legacy.conference.year = null;
    writeFileSync(legacyFile, JSON.stringify(legacy));
    const original = readFileSync(legacyFile, "utf8");
    const before = new ProgrammeRepository(dir).migrateLegacy(legacy, { kind: "file", url: null, revision: null, importedAt: 123 });
    assert.equal(before.rawHash, null);
    assert.equal(before.legacy, true);
    assert.match(before.editionKey, /^legacy:[a-f0-9]{64}$/);
    const after = new ProgrammeRepository(dir).migrateLegacy(JSON.parse(original), { kind: "file", url: null, revision: null, importedAt: 123 });
    assert.equal(after.sourceSnapshotRef, before.sourceSnapshotRef);
    assert.equal(readFileSync(legacyFile, "utf8"), original);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("invalid references, inconsistent hashes and tampered snapshots fail closed", () => {
  const dir = temporary();
  try {
    const repository = new ProgrammeRepository(dir);
    assert.throws(() => repository.get("../../secrets"), /reference/);
    assert.throws(() => repository.stage({ programme: programme(), editionKey: "../../bad" }), /edition/);
    assert.throws(() => repository.stage({ programme: programme(), rawBytes: raw, rawHash: "0".repeat(64) }), /does not match/);
    assert.throws(() => repository.stage({ programme: programme(), rawHash: "sha256-not-valid" }), /raw hash/);
    assert.throws(() => repository.stage({ programme: programme(), source: { ...source, url: "https://user:secret@example.org/feed" } }), /credentials/);
    const staged = repository.stage({ programme: programme(), rawBytes: raw });
    const file = join(dir, "programmes", `${staged.sourceSnapshotRef}.json`);
    const modified = JSON.parse(readFileSync(file, "utf8"));
    modified.programme.conference.name = "Tampered";
    writeFileSync(file, JSON.stringify(modified));
    assert.throws(() => new ProgrammeRepository(dir).get(staged.sourceSnapshotRef), /integrity/);
    assert.throws(() => new ProgrammeRepository(dir).list(), /integrity/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("cleanup is bounded and retains current manifests and persisted author pins", () => {
  const dir = temporary();
  try {
    const repository = new ProgrammeRepository(dir);
    const refs = [1, 2, 3, 4].map((revision) => repository.stage({ programme: programme(), rawBytes: raw, source: { ...source, revision } }).sourceSnapshotRef);
    repository.pin("author:AU-123", [refs[0]!]);
    assert.throws(() => repository.pin("author:bad/path", [refs[0]!]), /owner/);
    assert.throws(() => repository.pin("author:missing", [`PS-${"0".repeat(64)}`]), /missing/);
    const restarted = new ProgrammeRepository(dir);
    const result = restarted.cleanup([refs[1]!], 1);
    assert.equal(result.removed.length, 1);
    assert.equal(result.remaining, 1);
    assert.ok(restarted.get(refs[0]!));
    assert.ok(restarted.get(refs[1]!));
    restarted.unpin("author:AU-123");
    const cleaned = new ProgrammeRepository(dir).cleanup([refs[1]!]);
    assert.equal(cleaned.removed.length, 2);
    assert.equal(cleaned.remaining, 0);
    assert.deepEqual(new ProgrammeRepository(dir).list().map((s) => s.sourceSnapshotRef), [refs[1]!]);
    assert.throws(() => restarted.cleanup([], -1), /limit/);
    assert.throws(() => restarted.cleanup([`PS-${"0".repeat(64)}`]), /missing manifest/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("orphaned temporary writes are not published and failed staging does not enter the cache", () => {
  const dir = temporary();
  try {
    const repository = new ProgrammeRepository(dir);
    const valid = repository.stage({ programme: programme(), rawBytes: raw, source });
    writeFileSync(join(dir, "programmes", "interrupted.json.abcd.tmp"), "partial data");
    const nextInput = { programme: programme(), rawBytes: raw, source: { ...source, revision: 4 } };
    const nextRef = new ProgrammeRepository(null).stage(nextInput).sourceSnapshotRef;
    const blocked = join(dir, "programmes", `${nextRef}.json`);
    mkdirSync(blocked);
    assert.throws(() => repository.stage(nextInput), /snapshot file/);
    rmSync(blocked, { recursive: true });
    assert.equal(repository.get(nextRef), null);
    assert.equal(repository.get(valid.sourceSnapshotRef)?.source.revision, 3);
    assert.deepEqual(new ProgrammeRepository(dir).list().map((s) => s.sourceSnapshotRef), [valid.sourceSnapshotRef]);
    assert.equal(existsSync(join(dir, "programmes", `${valid.sourceSnapshotRef}.json`)), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

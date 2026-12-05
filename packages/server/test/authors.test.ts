import { test, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AuthorStore } from "../src/proceedings/authors";
import { ClaimError } from "../src/proceedings/claims";

const entry = { editionKey: "chi:2025", personId: 12, sourceSnapshotRef: `PS-${"a".repeat(64)}`, contentIds: [30, 31] };
const temporary = () => fs.mkdtempSync(join(tmpdir(), "qrlt-authors-"));
const error = (code: string) => (value: unknown) => { assert.ok(value instanceof ClaimError); assert.equal(value.code, code); return true; };

test("author possession credentials preserve identity after restart and never enter views", () => {
  const dir = temporary();
  try {
    const store = new AuthorStore(dir);
    const created = store.create();
    assert.equal(store.authenticate(created.credential).id, created.identity.id);
    assert.throws(() => store.authenticate(created.identity.id), error("author_unauthorised"));
    const next = store.update(created.identity.id, 0, [entry]);
    assert.equal(next.version, 1);
    assert.ok(Object.isFrozen(next));
    assert.ok(Object.isFrozen(next.entries));
    assert.throws(() => next.entries.push({ ...entry, linkedAt: 1, method: "player" }));
    assert.deepEqual(store.pins(), [entry.sourceSnapshotRef]);
    const restarted = new AuthorStore(dir);
    assert.equal(restarted.authenticate(created.credential).id, created.identity.id);
    assert.deepEqual(restarted.get(created.identity.id), next);
    const disk = fs.readFileSync(join(dir, "authors.json"), "utf8");
    assert.equal(disk.includes(created.credential), false);
    assert.equal(JSON.stringify(next).includes("credentialHash"), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("legacy migration is idempotent, unowned and does not merge overlapping profiles", () => {
  const dir = temporary();
  try {
    const store = new AuthorStore(dir, () => 100);
    const first = store.migrate("EV0001:profile1", [entry]);
    const second = store.migrate("EV0002:profile2", [entry]);
    assert.notEqual(first.id, second.id);
    const restarted = new AuthorStore(dir, () => 200);
    assert.equal(restarted.migrate("EV0001:profile1", []).id, first.id);
    assert.equal(restarted.list().length, 2);
    const owned = restarted.bootstrapCredential("EV0001:profile1");
    assert.equal(owned.identity.id, first.id);
    assert.equal(restarted.authenticate(owned.credential).id, first.id);
    assert.throws(() => restarted.bootstrapCredential("EV0001:profile1"), error("author_already_owned"));
    assert.throws(() => restarted.authenticate("event-recovery-code"), error("author_unauthorised"));
    assert.equal(new AuthorStore(dir).authenticate(owned.credential).id, first.id);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("entry validation and expected versions preserve unchanged state on invalid updates", () => {
  const store = new AuthorStore(null, () => 100);
  const { identity } = store.create();
  const next = store.update(identity.id, 0, [entry], "importedId");
  assert.throws(() => store.update(identity.id, 0, []), error("stale_author"));
  assert.throws(() => store.update(identity.id, 1, [entry, entry]), error("duplicate_author_entry"));
  assert.throws(() => store.update(identity.id, 1, [{ ...entry, contentIds: [30, 30] }]), error("duplicate_author_entry"));
  assert.throws(() => store.update(identity.id, 1, [{ ...entry, sourceSnapshotRef: "../../secret" }]), error("bad_author_entry"));
  assert.throws(() => store.update(identity.id, 1, Array.from({ length: 41 }, () => entry)), error("bad_author_entries"));
  assert.deepEqual(store.get(identity.id), next);
  const updated = store.update(identity.id, 1, [{ ...entry, contentIds: [] }]);
  assert.equal(updated.entries[0]!.linkedAt, 100);
  assert.equal(updated.entries[0]!.method, "importedId");
  assert.deepEqual(updated.entries[0]!.contentIds, [], "a curated entry is distinct from an event's selected papers");
});

test("owner transfers rotate credentials once and expire at ten minutes", () => {
  let t = 0;
  const store = new AuthorStore(null, () => t);
  const original = store.create();
  const oldTransfer = store.issueTransfer(original.identity.id);
  const current = store.issueTransfer(original.identity.id);
  assert.throws(() => store.redeemTransfer(oldTransfer.code), error("bad_transfer"));
  const transferred = store.redeemTransfer(current.code);
  assert.equal(transferred.identity.id, original.identity.id);
  assert.throws(() => store.authenticate(original.credential), error("author_unauthorised"));
  assert.equal(store.authenticate(transferred.credential).id, original.identity.id);
  assert.throws(() => store.redeemTransfer(current.code), error("bad_transfer"));
  const expiring = store.issueTransfer(original.identity.id);
  t = expiring.expiresAt;
  assert.throws(() => store.redeemTransfer(expiring.code), error("bad_transfer"));
  const revoked = store.issueTransfer(original.identity.id);
  store.rotate(original.identity.id);
  assert.throws(() => store.redeemTransfer(revoked.code), error("bad_transfer"));
});

test("failed persistent changes keep credentials, consent, transfers and conflicts unchanged", () => {
  const dir = temporary();
  try {
    const store = new AuthorStore(dir);
    const a = store.create(), b = store.create();
    store.update(a.identity.id, 0, [entry]);
    store.consent(a.identity.id, 1, true, "research-v1");
    const conflict = store.conflict(a.identity.id, b.identity.id, entry);
    const transfer = store.issueTransfer(a.identity.id);
    const before = store.get(a.identity.id)!;
    const disk = fs.readFileSync(join(dir, "authors.json"), "utf8");
    const fail = mock.method(fs, "renameSync", () => { throw new Error("disk failure"); });
    try {
      assert.throws(() => store.consent(a.identity.id, before.version, false, "research-v1"), /disk failure/);
      assert.throws(() => store.rotate(a.identity.id), /disk failure/);
      assert.throws(() => store.redeemTransfer(transfer.code), /disk failure/);
      assert.throws(() => store.resolve(conflict.id, b.identity.id), /disk failure/);
      assert.throws(() => store.migrate("EVFAIL:profile", []), /disk failure/);
      assert.equal(store.authenticate(a.credential).id, a.identity.id);
      assert.deepEqual(store.get(a.identity.id), before);
      assert.deepEqual(store.listConflicts(), [conflict]);
      assert.equal(fs.readFileSync(join(dir, "authors.json"), "utf8"), disk);
    } finally { fail.mock.restore(); }
    const rotated = store.redeemTransfer(transfer.code);
    assert.equal(new AuthorStore(dir).authenticate(rotated.credential).id, a.identity.id);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("research export uses current explicit consent and a fixed safe column allowlist", () => {
  const store = new AuthorStore(null);
  const a = store.create(), b = store.create();
  store.update(a.identity.id, 0, [entry]); store.update(b.identity.id, 0, [entry]);
  assert.deepEqual(store.exportLinks(() => true), []);
  const agreed = store.consent(a.identity.id, 1, true, "research-v1");
  const rows = store.exportLinks(() => ({ verified: false, importedId: "=FORMULA()" }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.verified, false);
  assert.equal(rows[0]!.importedId, "'=FORMULA()");
  assert.deepEqual(Object.keys(rows[0]!).sort(), ["editionKey", "identityId", "importedId", "linkedAt", "method", "personId", "verified"]);
  assert.equal(JSON.stringify(rows).includes(a.credential), false);
  store.consent(a.identity.id, agreed.version, false, "research-v1");
  assert.deepEqual(store.exportLinks(() => true), []);
  const renewed = store.consent(a.identity.id, store.get(a.identity.id)!.version, true, "research-v2");
  assert.deepEqual(store.exportLinks(() => { store.consent(a.identity.id, renewed.version, false, "research-v2"); return true; }), []);
});

test("conflict decisions retain the incumbent and remain resolved at timestamp zero", () => {
  const store = new AuthorStore(null, () => 0);
  const a = store.create().identity, b = store.create().identity;
  const conflict = store.conflict(a.id, b.id, entry);
  assert.equal(store.conflict(a.id, b.id, entry).id, conflict.id);
  assert.equal(store.listConflicts().length, 1);
  assert.throws(() => store.resolve(conflict.id, "unknown"), error("bad_conflict"));
  const resolved = store.resolve(conflict.id, a.id, "staff-1");
  assert.equal(resolved.resolvedAt, 0);
  assert.deepEqual(store.listConflicts(), []);
  assert.throws(() => store.resolve(conflict.id, b.id), error("bad_conflict"));
});

test("corrupt persisted identity data fails closed", () => {
  const dir = temporary();
  try {
    const store = new AuthorStore(dir);
    store.create();
    const file = join(dir, "authors.json");
    const valid = JSON.parse(fs.readFileSync(file, "utf8"));
    const badConsent = structuredClone(valid); badConsent.identities[0].consent.agreed = "yes";
    fs.writeFileSync(file, JSON.stringify(badConsent));
    assert.throws(() => new AuthorStore(dir), /schema/);
    const duplicate = structuredClone(valid); duplicate.identities.push(duplicate.identities[0]);
    fs.writeFileSync(file, JSON.stringify(duplicate));
    assert.throws(() => new AuthorStore(dir), /duplicate identities/);
    const badMigration = structuredClone(valid); badMigration.migrations = [{ profileKey: "EV1234:p1", identityId: `AU-${"0".repeat(24)}` }];
    fs.writeFileSync(file, JSON.stringify(badMigration));
    assert.throws(() => new AuthorStore(dir), /migration/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

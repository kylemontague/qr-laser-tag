import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventStore } from "../src/proceedings/events";
import { editClaim, emptyClaim, decideClaim } from "../src/proceedings/claims";

const raw = JSON.parse(readFileSync(new URL("./fixtures/demo-programme.json", import.meta.url), "utf8"));
function setup(dir: string | null = null) {
  const store = new EventStore(dir);
  const ev = store.create("Claim test");
  store.importProgramme(ev, raw, { kind: "file", url: null, revision: null });
  const p = store.upsertProfile(ev, null, { personId: null, displayName: "Player", topic: null });
  const person = Object.values(ev.programme!.people)[0]!;
  const entry = { editionKey: ev.programme!.editionKey!, sourceSnapshotRef: ev.source!.sourceSnapshotRef!, personId: person.id, contentIds: person.contentIds.slice(0, 1) };
  return { store, ev, p, entry };
}

test("only explicitly selected author papers become a claim", () => {
  const { store, ev, p, entry } = setup();
  const claim = store.updateClaim(ev, p, { expectedRevision: 0, entries: [entry] });
  assert.equal(claim.state, "claimed");
  assert.deepEqual(claim.entries[0]!.contentIds, entry.contentIds);
  assert.equal(claim.verifiedAt, null);
  assert.throws(() => store.updateClaim(ev, p, { expectedRevision: 0, entries: [] }), /changed/);
  assert.equal(p.claim!.state, "claimed");
  const other = Object.values(ev.programme!.contents).find((c) => !c.authorIds.includes(entry.personId));
  assert.ok(other);
  assert.throws(() => store.updateClaim(ev, p, { expectedRevision: 1, entries: [{ ...entry, contentIds: [other.id] }] }), /written/);
  assert.equal(p.claim!.revision, 1);
});

test("verification binds an exact claim revision and a paper edit clears it", () => {
  const { store, ev, p, entry } = setup();
  store.updateClaim(ev, p, { expectedRevision: 0, entries: [entry] });
  store.decideClaim(ev, p, 1, "confirm", "staff-alice");
  assert.equal(p.claim!.verifiedBy, "staff-alice");
  assert.equal(p.claim!.state, "verified");
  store.updateClaim(ev, p, { expectedRevision: 1, entries: [] });
  assert.equal(p.claim!.state, "none");
  assert.equal(p.claim!.verifiedAt, null);
  assert.throws(() => store.decideClaim(ev, p, 1, "confirm", "staff-alice"), /changed/);
});

test("empty selections never imply authorship and rejection needs a reason", () => {
  const draft = editClaim(emptyClaim(), { expectedRevision: 0, entries: [] }, () => null);
  assert.equal(draft.state, "none");
  assert.throws(() => decideClaim(draft, 0, "confirm", "staff"), /select papers/);
  const { store, ev, p, entry } = setup();
  store.updateClaim(ev, p, { expectedRevision: 0, entries: [entry] });
  assert.throws(() => store.decideClaim(ev, p, 1, "reject", "staff"), /reason/);
});

test("claim and programme manifests survive restart with stable snapshot provenance", () => {
  const dir = mkdtempSync(join(tmpdir(), "qrlt-claims-"));
  try {
    const { store, ev, p, entry } = setup(dir);
    store.updateClaim(ev, p, { expectedRevision: 0, entries: [entry] });
    store.decideClaim(ev, p, 1, "confirm", "staff");
    store.flush();
    const again = new EventStore(dir);
    const found = again.profileByToken(p.token)!;
    assert.equal(found.profile.claim!.state, "verified");
    assert.equal(found.ev.source!.sourceSnapshotRef, entry.sourceSnapshotRef);
    assert.deepEqual(found.profile.claim!.entries[0]!.contentIds, entry.contentIds);
    again.flush();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

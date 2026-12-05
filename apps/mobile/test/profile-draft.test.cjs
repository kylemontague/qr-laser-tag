const { test } = require('node:test');
const assert = require('node:assert/strict');
const { addDraftEntry, claimToSave, draftFromProfile, profileEntryKey, removeDraftEntry, toggleDraftPaper } = require('../src/screens/profileDraft.ts');
const entry = { editionKey: 'chi:2026', personId: 1, sourceSnapshotRef: `PS-${'a'.repeat(64)}`, papers: [{ id: 10 }, { id: 11 }] };

test('choosing an author candidate does not tick any papers or create a saved claim', () => {
  const draft = addDraftEntry({ expectedRevision: 4, entries: [] }, entry);
  assert.deepEqual(draft.entries[0].contentIds, []);
  assert.deepEqual(claimToSave(draft), { expectedRevision: 4, entries: [] });
});

test('explicit paper choices remain scoped to their edition and preserve the draft revision', () => {
  let draft = addDraftEntry({ expectedRevision: 4, entries: [] }, entry);
  const other = { ...entry, editionKey: 'cui:2026' };
  draft = addDraftEntry(draft, other);
  draft = toggleDraftPaper(draft, profileEntryKey(entry), 10);
  assert.equal(draft.expectedRevision, 4);
  assert.deepEqual(draft.entries[0].contentIds, [10]);
  assert.deepEqual(draft.entries[1].contentIds, []);
  assert.equal(claimToSave(draft).entries.length, 1);
  draft = toggleDraftPaper(draft, profileEntryKey(entry), 10);
  assert.equal(claimToSave(draft).entries.length, 0);
});

test('loading a saved profile copies selections without mutating the server state', () => {
  const profile = { claim: { revision: 9, entries: [{ ...entry, contentIds: [10] }] } };
  const draft = draftFromProfile(profile);
  draft.entries[0].contentIds.push(11);
  assert.deepEqual(profile.claim.entries[0].contentIds, [10]);
  assert.equal(draft.expectedRevision, 9);
  assert.equal(removeDraftEntry(draft, profileEntryKey(entry)).entries.length, 0);
});

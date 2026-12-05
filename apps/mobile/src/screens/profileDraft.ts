import type { CandidateEntry, ClaimDraft, PaperSelection, ProfileSummary } from "@qrlt/protocol";

export const profileEntryKey = (entry: Pick<PaperSelection, "editionKey" | "personId">) => `${entry.editionKey}/${entry.personId}`;

/** A server response advances the draft revision only after an explicit load or save. */
export function draftFromProfile(profile: ProfileSummary | null): ClaimDraft {
  return { expectedRevision: profile?.claim?.revision ?? 0, entries: (profile?.claim?.entries ?? []).map((entry) => ({ ...entry, contentIds: [...entry.contentIds] })) };
}

/** Choosing a candidate opens its papers. It must not select a paper. */
export function addDraftEntry(draft: ClaimDraft, entry: CandidateEntry): ClaimDraft {
  if (draft.entries.some((value) => profileEntryKey(value) === profileEntryKey(entry))) return draft;
  if (draft.entries.length >= 40) throw new Error("Keep at most 40 author entries in one claim.");
  return { ...draft, entries: [...draft.entries, { editionKey: entry.editionKey, personId: entry.personId, sourceSnapshotRef: entry.sourceSnapshotRef, contentIds: [] }] };
}
export function removeDraftEntry(draft: ClaimDraft, key: string): ClaimDraft {
  return { ...draft, entries: draft.entries.filter((entry) => profileEntryKey(entry) !== key) };
}
export function toggleDraftPaper(draft: ClaimDraft, key: string, id: number): ClaimDraft {
  return { ...draft, entries: draft.entries.map((entry) => {
    if (profileEntryKey(entry) !== key) return entry;
    const selected = entry.contentIds.includes(id);
    if (!selected && entry.contentIds.length >= 200) throw new Error("Keep at most 200 papers in one author entry.");
    return { ...entry, contentIds: selected ? entry.contentIds.filter((value) => value !== id) : [...entry.contentIds, id].sort((a, b) => a - b) };
  }) };
}

/** Empty preview entries do not create authorship claims. */
export function claimToSave(draft: ClaimDraft): ClaimDraft {
  return { expectedRevision: draft.expectedRevision, entries: draft.entries.filter((entry) => entry.contentIds.length > 0).map((entry) => ({ ...entry, contentIds: [...entry.contentIds] })) };
}

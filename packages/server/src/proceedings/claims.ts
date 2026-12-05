import type { ClaimDraft, ClaimView, PaperSelection } from "@qrlt/protocol";
import type { Programme } from "./programme";

export interface StoredClaim extends ClaimView {
  verifiedBy: string | null;
  authorIdentityId?: string;
  audit: Array<{ at: number; action: string; actor: string; revision: number }>;
}
export interface PersonCheck { at: number | null; by: string; method: "booth" | "legacy" }
export class ClaimError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}
export type ClaimResolver = (entry: PaperSelection) => Programme | null;

export function emptyClaim(needsSelection = false): StoredClaim {
  return { revision: 0, state: "none", entries: [], unresolved: [], conflict: false, needsSelection, verifiedAt: null, verifyMethod: null, verifiedBy: null, rejectionReason: null, audit: [] };
}

export function claimView(claim: StoredClaim): ClaimView {
  const { verifiedBy: _actor, audit: _audit, authorIdentityId: _owner, ...view } = claim;
  return view;
}

function canonical(entries: PaperSelection[]) {
  return entries.map((entry) => ({ ...entry, contentIds: [...new Set(entry.contentIds)].sort((a, b) => a - b) }))
    .filter((entry) => entry.contentIds.length)
    .sort((a, b) => a.editionKey.localeCompare(b.editionKey) || a.personId - b.personId);
}

/** Validate the full draft before replacing any claim state. */
export function editClaim(current: StoredClaim, draft: ClaimDraft, resolve: ClaimResolver, now = Date.now()): StoredClaim {
  if (draft.expectedRevision !== current.revision) throw new ClaimError("stale_claim", "The claim changed. Reload it before saving.", 409);
  const entries = canonical(draft.entries);
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = `${entry.editionKey}:${entry.personId}`;
    if (seen.has(key)) throw new ClaimError("duplicate_entry", "Select each author entry once.");
    seen.add(key);
    const programme = resolve(entry);
    const person = programme?.people[entry.personId];
    if (!programme || !person || programme.editionKey && programme.editionKey !== entry.editionKey) {
      throw new ClaimError("unknown_entry", "One author entry is unavailable.");
    }
    if (entry.contentIds.some((id) => !person.contentIds.includes(id) || !programme.contents[id]?.authorIds.includes(person.id))) {
      throw new ClaimError("not_author", "Select papers written by the selected author.");
    }
  }
  if (!current.needsSelection && JSON.stringify(entries) === JSON.stringify(current.entries)) return current;
  const next = emptyClaim();
  next.revision = current.revision + 1;
  next.entries = entries;
  next.state = entries.length ? "claimed" : "none";
  next.authorIdentityId = current.authorIdentityId;
  next.audit = [...current.audit, { at: now, action: "edited", actor: "player", revision: next.revision }].slice(-100);
  return next;
}

export function decideClaim(current: StoredClaim, expectedRevision: number, decision: "confirm" | "reject", actor: string, reason = "", now = Date.now()): StoredClaim {
  if (current.revision !== expectedRevision) throw new ClaimError("stale_claim", "The player changed this claim. Ask for a new code.", 409);
  if (current.state === "none" || current.needsSelection) throw new ClaimError("empty_claim", "The player must select papers first.");
  if (current.conflict || current.unresolved.length) throw new ClaimError("unresolved_claim", "A referee must resolve this claim first.", 409);
  if (decision === "reject" && !reason.trim()) throw new ClaimError("reason_required", "Give a reason for rejecting the claim.");
  return {
    ...current, state: decision === "confirm" ? "verified" : "rejected",
    verifiedAt: decision === "confirm" ? now : null,
    verifyMethod: decision === "confirm" ? "booth" : null,
    verifiedBy: actor, rejectionReason: decision === "reject" ? reason.trim().slice(0, 200) : null,
    audit: [...current.audit, { at: now, action: decision, actor, revision: current.revision }].slice(-100),
  };
}

export function reconcileClaim(current: StoredClaim, resolve: ClaimResolver, now = Date.now()): StoredClaim {
  const unresolved = current.entries.flatMap((entry) => {
    const programme = resolve(entry);
    const person = programme?.people[entry.personId];
    return !person || entry.contentIds.some((id) => !person.contentIds.includes(id) || !programme!.contents[id])
      ? [`${entry.editionKey}:${entry.personId}`] : [];
  });
  if (JSON.stringify(unresolved) === JSON.stringify(current.unresolved)) return current;
  return { ...current, unresolved, state: current.entries.length ? "claimed" : "none", verifiedAt: null, verifiedBy: null, verifyMethod: null,
    audit: [...current.audit, { at: now, action: "programme_reconciled", actor: "server", revision: current.revision }].slice(-100) };
}

export function canDisclose(claim: StoredClaim | undefined, showPending = false): boolean {
  return !!claim && !claim.needsSelection && !claim.conflict && !claim.unresolved.length &&
    (claim.state === "verified" || showPending && claim.state === "claimed");
}

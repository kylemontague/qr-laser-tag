import { z } from "zod";

/** Identifiers belong to one conference edition. */
export const EditionKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}:\d{4}$/);
export const SnapshotRef = z.string().regex(/^PS-[a-f0-9]{64}$/);
export const EntryRef = z.object({
  editionKey: EditionKey,
  personId: z.number().int().nonnegative(),
  sourceSnapshotRef: SnapshotRef,
});
export type EntryRef = z.infer<typeof EntryRef>;
export const PaperSelection = EntryRef.extend({
  contentIds: z.array(z.number().int().nonnegative()).max(200),
});
export type PaperSelection = z.infer<typeof PaperSelection>;
export const ClaimState = z.enum(["none", "claimed", "verified", "rejected"]);
export type ClaimState = z.infer<typeof ClaimState>;
export const ClaimDraft = z.object({
  expectedRevision: z.number().int().nonnegative(),
  entries: z.array(PaperSelection).max(40),
}).strict();
export type ClaimDraft = z.infer<typeof ClaimDraft>;
export const ClaimView = z.object({
  revision: z.number().int().nonnegative(),
  state: ClaimState,
  entries: z.array(PaperSelection),
  unresolved: z.array(z.string()),
  conflict: z.boolean(),
  needsSelection: z.boolean(),
  verifiedAt: z.number().nullable(),
  verifyMethod: z.enum(["booth", "orcid"]).nullable(),
  rejectionReason: z.string().nullable(),
});
export type ClaimView = z.infer<typeof ClaimView>;

export const CandidatePaper = z.object({
  id: z.number().int(), title: z.string(), year: z.number().nullable(),
  venue: z.string(), coauthors: z.array(z.string()),
});
export const CandidateEntry = EntryRef.extend({
  name: z.string(), institution: z.string().nullable(), institutions: z.array(z.string()),
  venue: z.string(), year: z.number().nullable(), current: z.boolean(),
  licence: z.string().nullable().optional(),
  importedId: z.string().nullable(), orcid: z.string().nullable(), papers: z.array(CandidatePaper),
});
export const AuthorCandidate = z.object({
  id: z.string(), name: z.string(), entries: z.array(CandidateEntry),
  evidence: z.array(z.string()), suggested: z.boolean(),
});
export type AuthorCandidate = z.infer<typeof AuthorCandidate>;
export type CandidateEntry = z.infer<typeof CandidateEntry>;
export const CandidateSearchResult = z.object({
  candidates: z.array(AuthorCandidate),
  institutions: z.array(z.object({ name: z.string(), count: z.number().int().nonnegative() })),
  total: z.number().int().nonnegative(), nextCursor: z.string().nullable(),
});
export type CandidateSearchResult = z.infer<typeof CandidateSearchResult>;

export const VerificationChallenge = z.object({
  code: z.string(), qr: z.string(), expiresAt: z.number(), claimRevision: z.number().int(),
});
export type VerificationChallenge = z.infer<typeof VerificationChallenge>;
export const VerificationDecision = z.object({
  claimRevision: z.number().int().nonnegative(),
  decision: z.enum(["confirm", "reject"]), reason: z.string().trim().max(200).optional(),
}).strict();
export const ResearchConsentInput = z.object({
  expectedVersion: z.number().int().nonnegative(), agreed: z.boolean(), textVersion: z.string().max(40),
}).strict();

export const ProfilePreferences = z.object({
  topic: z.string().trim().max(40).nullable(),
  customCalling: z.string().max(90), customLast: z.string().max(90),
  firstTime: z.boolean(), championId: z.number().int().nullable(),
}).strict();
export type ProfilePreferences = z.infer<typeof ProfilePreferences>;

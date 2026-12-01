/**
 * The organisers' sign-off of the message library, from the review doc
 * "QR Laser Tag: scoreboard message library" (reviewed 1 December 2026).
 * New events start with these decisions; referees can still change lines
 * for an event in the console, and "Reset this tab" returns to these.
 * Lines not listed here (added later) start unapproved.
 */
export const REVIEWED_REJECTED = new Set([
  // Calling cards
  "cc-15", "cc-20", "cc-22", "cc-28", "cc-29", "cc-30", "cc-32",
  // Last words
  "lw-5", "lw-8", "lw-9", "lw-10", "lw-11", "lw-13", "lw-14", "lw-15", "lw-16", "lw-18", "lw-24", "lw-25", "lw-28",
  // Schedule-aware last words
  "sch-6", "sch-8", "sch-9", "sch-11", "sch-12",
  // Past proceedings and attendees
  "exp-4", "ch-3",
  // Awards: Best Reviewer, Self-Citation Award
  "aw-4", "aw-5",
]);

/** Every line id that was in the doc when it was reviewed: everything else in these ranges is approved. */
const REVIEWED_RANGES: Array<[string, number]> = [
  ["cc", 32], ["lw", 30], ["ci", 4], ["li", 4], ["sch", 12], ["gc", 14], ["aw", 10],
  ["rel", 8], ["exp", 4], ["xp", 2], ["ch", 5], ["at", 3],
];

/** Alternatives for the two rejected awards: all approved (second review, 1 December 2026). */
const REVIEWED_ALTERNATIVES = ["aw-4a", "aw-4b", "aw-4c", "aw-4d", "aw-5a", "aw-5b", "aw-5c", "aw-5d"];

export const REVIEWED_APPROVED = new Set([
  ...REVIEWED_RANGES.flatMap(([prefix, n]) => Array.from({ length: n }, (_, i) => `${prefix}-${i + 1}`)).filter((id) => !REVIEWED_REJECTED.has(id)),
  ...REVIEWED_ALTERNATIVES,
]);

export function reviewedStatus(lineId: string): "approved" | "rejected" | "pending" {
  if (REVIEWED_REJECTED.has(lineId)) return "rejected";
  if (REVIEWED_APPROVED.has(lineId)) return "approved";
  return "pending";
}

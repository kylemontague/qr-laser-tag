import type { ConferenceEvent, Profile } from "./events";
import { canDisclose } from "./claims";
import { PersonFacts, Programme, ProgrammeContent, personFacts, topicFromSession, canonicalEditionKey } from "./programme";

/**
 * Everything the scoreboard may say about a player, drawn only from the
 * programme entries they confirmed as theirs: this conference's programme
 * plus any archived ones (earlier CHIs, other SIGCHI venues).
 */

export interface LinkedWork {
  /** "current:<id>" or "<archiveId>:<id>", for spotting shared papers. */
  key: string;
  title: string;
  type: string;
  award: string | null;
  doi: string | null;
  venue: string;
  year: number | null;
  current: boolean;
  editionKey?: string;
  personId?: number;
  contentId?: number;
}

export interface Identity {
  institution: string | null;
  topic: string | null;
  /** This conference's facts (talk times etc.), if they are an author here. */
  current: PersonFacts | null;
  /** All linked works, this conference first, then newest archived first. */
  works: LinkedWork[];
  /** Works from archived programmes only. */
  archived: LinkedWork[];
  /** Venue where they have the most linked works, e.g. "CSCW". */
  homeVenue: string | null;
  venueCount: number;
  /** Distinct years with linked CHI works, this year included. */
  chiYears: number;
  firstTime: boolean;
  champion: ProgrammeContent | null;
  /** No linked works anywhere. */
  attendeeOnly: boolean;
}

const venueOf = (p: Programme) => p.conference.venue ?? p.conference.name.replace(/\s*'?\d{2,4}\s*$/, "");
const yearOf = (p: Programme) => p.conference.year ?? (p.conference.start ? new Date(p.conference.start).getUTCFullYear() : null);

function worksIn(p: Programme, personId: number, prefix: string, current: boolean): LinkedWork[] {
  const person = p.people[personId];
  if (!person) return [];
  return person.contentIds
    .map((id) => p.contents[id])
    .filter((c): c is ProgrammeContent => !!c)
    .map((c) => ({ key: `${prefix}:${c.id}`, title: c.title, type: c.type, award: c.award, doi: c.doi, venue: venueOf(p), year: yearOf(p), current }));
}

export function identityOf(ev: ConferenceEvent | null, profile: Profile | null, now: number): Identity | null {
  if (!ev || !profile) return null;
  const prog = ev.programme;
  const current = prog && profile.personId !== null ? personFacts(prog, profile.personId, now) : null;
  const currentWorks = prog && profile.personId !== null ? worksIn(prog, profile.personId, "current", true) : [];

  const archived: LinkedWork[] = [];
  let archiveInstitution: string | null = null;
  let archiveTopic: string | null = null;
  const links = [...profile.archive]
    .map((l) => ({ l, p: ev.archived.get(l.programmeId) }))
    .filter((x): x is { l: (typeof profile.archive)[number]; p: Programme } => !!x.p)
    .sort((a, b) => (yearOf(b.p) ?? 0) - (yearOf(a.p) ?? 0));
  for (const { l, p } of links) {
    archived.push(...worksIn(p, l.personId, l.programmeId, false));
    archiveInstitution ??= p.people[l.personId]?.institution ?? null;
    if (!archiveTopic) {
      const first = p.people[l.personId]?.contentIds.map((id) => p.contents[id]).find(Boolean);
      archiveTopic = topicFromSession(first?.talks[0]?.sessionName ?? null);
    }
  }

  const works = [...currentWorks, ...archived];
  const byVenue = new Map<string, number>();
  for (const w of works) byVenue.set(w.venue, (byVenue.get(w.venue) ?? 0) + 1);
  const homeVenue = [...byVenue.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  const chiYears = new Set(works.filter((w) => w.venue.toUpperCase() === "CHI" && w.year).map((w) => w.year)).size;
  const champion = profile.championId !== null && prog ? (prog.contents[profile.championId] ?? null) : null;

  return {
    institution: current?.institution ?? archiveInstitution,
    topic: profile.topic ?? current?.topic ?? archiveTopic,
    current,
    works,
    archived,
    homeVenue,
    venueCount: byVenue.size,
    chiYears,
    firstTime: profile.firstTime,
    champion,
    attendeeOnly: works.length === 0,
  };
}

export type PublicPolicyEvent = ConferenceEvent & { claimPolicyVersion?: 1; showClaimsBeforeVerification?: boolean; disclosureGeneration?: number };

export function claimPolicyActive(ev: ConferenceEvent | null): boolean {
  return (ev as PublicPolicyEvent | null)?.claimPolicyVersion === 1;
}

/** Public research facts must come only from the exact selected papers. */
export function publicIdentityOf(ev: ConferenceEvent | null, profile: Profile | null, now: number): Identity | null {
  if (!claimPolicyActive(ev)) return identityOf(ev, profile, now);
  if (!ev || !profile) return null;
  const champion = profile.championId !== null ? ev.programme?.contents[profile.championId] ?? null : null;
  const empty: Identity = { institution: null, topic: null, current: null, works: [], archived: [], homeVenue: null, venueCount: 0, chiYears: 0,
    firstTime: profile.firstTime, champion, attendeeOnly: true };
  const claim = profile.claim;
  if (ev.authorEligible && !ev.authorEligible(profile)) return empty;
  if (!canDisclose(claim, (ev as PublicPolicyEvent).showClaimsBeforeVerification) || !claim?.entries.length) return empty;
  const programmes = new Map<string, { programme: Programme; current: boolean }>();
  if (ev.programme) {
    const key = canonicalEditionKey(ev.programme.conference);
    if (key) programmes.set(key, { programme: ev.programme, current: true });
  }
  for (const programme of ev.archived.values()) {
    const key = canonicalEditionKey(programme.conference);
    if (key && !programmes.has(key)) programmes.set(key, { programme, current: false });
  }
  for (const entry of claim.entries) if (!programmes.has(entry.editionKey)) {
    const programme = ev.resolveEntry?.(entry);
    if (programme) programmes.set(entry.editionKey, { programme, current: false });
  }
  const selected = claim.entries.map((entry) => ({ entry, source: programmes.get(entry.editionKey) }));
  // A missing reference must not leave part of a disputed claim public.
  if (selected.some(({ entry, source }) => !source?.programme.people[entry.personId] || !entry.contentIds.length ||
      entry.contentIds.some((id) => !source.programme.people[entry.personId]!.contentIds.includes(id) ||
        !source.programme.contents[id]?.authorIds.includes(entry.personId)))) return empty;

  const currentEntries = selected.filter((s) => s.source!.current);
  let current: PersonFacts | null = null;
  if (currentEntries.length) {
    const programme = currentEntries[0]!.source!.programme;
    const first = programme.people[currentEntries[0]!.entry.personId]!;
    const contentIds = [...new Set(currentEntries.flatMap((s) => s.entry.contentIds))];
    current = personFacts({ ...programme, people: { ...programme.people, [first.id]: { ...first, contentIds } } }, first.id, now);
  }
  const works: LinkedWork[] = [];
  const seen = new Set<string>();
  let archivedInstitution: string | null = null;
  let archivedTopic: string | null = null;
  for (const { entry, source } of selected.sort((a, b) => Number(b.source!.current) - Number(a.source!.current) ||
      (yearOf(b.source!.programme) ?? 0) - (yearOf(a.source!.programme) ?? 0))) {
    const programme = source!.programme;
    if (!source!.current) archivedInstitution ??= programme.people[entry.personId]?.institution ?? null;
    for (const id of entry.contentIds) {
      const content = programme.contents[id]!;
      const key = `${entry.editionKey}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      works.push({ key, title: content.title, type: content.type, award: content.award, doi: content.doi, venue: venueOf(programme), year: yearOf(programme),
        current: source!.current, editionKey: entry.editionKey, personId: entry.personId, contentId: id });
      if (!source!.current) archivedTopic ??= topicFromSession(content.talks[0]?.sessionName ?? null);
    }
  }
  if (!works.length) return empty;
  const byVenue = new Map<string, number>();
  for (const work of works) byVenue.set(work.venue, (byVenue.get(work.venue) ?? 0) + 1);
  return { ...empty, institution: current?.institution ?? archivedInstitution, topic: profile.topic ?? current?.topic ?? archivedTopic, current, works,
    archived: works.filter((w) => !w.current), homeVenue: [...byVenue].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null,
    venueCount: byVenue.size, chiYears: new Set(works.filter((w) => w.venue.toUpperCase() === "CHI" && w.year).map((w) => w.year)).size, attendeeOnly: false };
}

/** A paper both players are linked to, if any. */
export function sharedWork(a: Identity | null, b: Identity | null): LinkedWork | null {
  if (!a || !b) return null;
  const keys = new Set(b.works.map((w) => w.key));
  return a.works.find((w) => keys.has(w.key)) ?? null;
}

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
}

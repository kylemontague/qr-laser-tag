/**
 * SIGCHI conference programme exports (schemeVersion 7), as published for
 * CUI 2026 and by the CHI Digital Experience Competition feeds.
 *
 * The raw file can be 12 MB at CHI scale. We keep only what the game uses:
 * people, their institutions, their contributions and when and where those
 * are presented. Abstracts are dropped.
 */

export interface ProgrammeTalk {
  sessionId: number;
  sessionName: string;
  room: string | null;
  start: number; // epoch ms
  end: number;
}

export interface ProgrammeContent {
  id: number;
  title: string;
  type: string; // "Paper", "Poster", ...
  doi: string | null; // URL
  award: string | null;
  authorIds: number[];
  talks: ProgrammeTalk[];
}

export interface ProgrammePerson {
  id: number;
  name: string;
  /** Lower-case, accent-free name for search. */
  key: string;
  institution: string | null;
  contentIds: number[];
  /** Identifiers are evidence within their source namespace. */
  importedId?: string | null;
  source?: string | null;
  affiliations?: string[];
  orcid?: string | null;
}

export interface ProgrammeTimeSlot {
  id: number;
  type: string;
  start: number | null;
  end: number | null;
}

export interface ProgrammeScheduleInterval {
  id: number;
  kind: "session" | "event";
  name: string;
  type: string;
  typeId: number | null;
  timeSlotId: number | null;
  room: string | null;
  start: number;
  end: number;
  importedId: string | null;
  source: string | null;
}

export interface Programme {
  /** Absent on legacy normalised programmes. */
  metadataVersion?: 2;
  editionKey?: string | null;
  licence?: string | null;
  timeSlots?: ProgrammeTimeSlot[];
  schedule?: ProgrammeScheduleInterval[];
  conference: {
    name: string;
    /** Venue without the year, e.g. "CHI", "CSCW". */
    venue: string;
    year: number | null;
    fullName: string;
    location: string | null;
    timeZone: string;
    start: number | null;
    end: number | null;
    url: string | null;
    importedId?: string | null;
    source?: string | null;
  };
  people: Record<number, ProgrammePerson>;
  contents: Record<number, ProgrammeContent>;
  counts: { people: number; contents: number; institutions: number; talks: number };
}

type Raw = Record<string, unknown>;
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Raw[]) : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
/** "Group || University" -> "University"; strips stray marks some exports carry. */
export const cleanInstitution = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  const parts = s.split("||").map((x) => x.trim()).filter(Boolean);
  return parts.at(-1) ?? null;
};
const cleanName = (s: string) => s.replace(/^\p{M}+/u, "").replace(/\s+/g, " ").trim();
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function searchKey(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export class ProgrammeError extends Error {}

export interface ProgrammeImportWarning {
  code: string;
  count: number;
  message: string;
  samples: string[];
}

export interface ProgrammeImportReport {
  metadataVersion: 2;
  conference: {
    name: string;
    venue: string;
    year: number | null;
    start: number | null;
    end: number | null;
    timeZone: string;
    providedTimeZone: string | null;
  };
  editionKey: string | null;
  expectedEdition: { venue: string; year: number } | null;
  editionMatches: boolean | null;
  counts: Programme["counts"] & { orcid: number };
  warnings: ProgrammeImportWarning[];
}

export interface ProgrammeNormaliseOptions {
  expectedEdition?: { venue: string; year: number };
  warningSampleLimit?: number;
  /** Supply this only after a feed's ORCID field is confirmed. */
  readOrcid?: (person: Readonly<Record<string, unknown>>) => unknown;
}

const identifier = (value: unknown): string | null =>
  str(value) ?? (typeof value === "number" && Number.isSafeInteger(value) ? String(value) : null);

/** A person ID is local to this edition. */
export function canonicalEditionKey(edition: { venue: string; year: number | null }): string | null {
  const venue = searchKey(edition.venue).replace(/\s+/g, "-");
  if (!venue || !Number.isInteger(edition.year) || edition.year! < 1000 || edition.year! > 9999) return null;
  return `${venue}:${edition.year}`;
}

/** Accept only the canonical ORCID form and its ISO 7064 check character. */
export function canonicalOrcid(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(value)) return null;
  const digits = value.replace(/-/g, "");
  let total = 0;
  for (const digit of digits.slice(0, 15)) total = (total + Number(digit)) * 2;
  const result = (12 - total % 11) % 11;
  return digits[15] === (result === 10 ? "X" : String(result)) ? value : null;
}

/** Throws ProgrammeError if the file is not a usable schemeVersion 7 export. */
export function normaliseProgramme(raw: unknown): Programme {
  return normaliseProgrammeWithReport(raw).programme;
}

export function normaliseProgrammeWithReport(
  raw: unknown,
  options: ProgrammeNormaliseOptions = {},
): { programme: Programme; report: ProgrammeImportReport } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ProgrammeError("The file is not a JSON object.");
  const d = raw as Raw;
  if (d.schemeVersion !== 7) {
    throw new ProgrammeError(`Expected a SIGCHI programme export with schemeVersion 7 (found ${String(d.schemeVersion)}).`);
  }
  const conf = (d.conference ?? {}) as Raw;
  const people = arr(d.people);
  const contents = arr(d.contents);
  if (!people.length || !contents.length) throw new ProgrammeError("The file has no people or no contributions.");

  const requestedLimit = options.warningSampleLimit ?? 5;
  const sampleLimit = Number.isFinite(requestedLimit) ? Math.max(0, Math.min(20, Math.floor(requestedLimit))) : 5;
  const warningMap = new Map<string, ProgrammeImportWarning>();
  const warn = (code: string, message: string, sample?: unknown) => {
    let warning = warningMap.get(code);
    if (!warning) {
      warning = { code, count: 0, message, samples: [] };
      warningMap.set(code, warning);
    }
    warning.count++;
    const id = identifier(sample);
    if (id !== null && warning.samples.length < sampleLimit) warning.samples.push(id.slice(0, 80));
  };

  const typeName = new Map(arr(d.contentTypes).map((t) => [num(t.id), str(t.name) ?? "Contribution"]));
  const roomName = new Map(arr(d.rooms).map((r) => [num(r.id), str(r.name)]));
  const timeSlots: ProgrammeTimeSlot[] = arr(d.timeSlots).flatMap((t) => {
    const id = num(t.id);
    return id === null ? [] : [{ id, type: str(t.type) ?? "UNKNOWN", start: num(t.startDate), end: num(t.endDate) }];
  });
  const slot = new Map(timeSlots.map((t) => [t.id, t]));
  const validInterval = (start: number | null | undefined, end: number | null | undefined): start is number =>
    start !== null && start !== undefined && end !== null && end !== undefined &&
    Number.isFinite(new Date(start).getTime()) && Number.isFinite(new Date(end).getTime()) && end > start;

  for (const timeSlot of timeSlots) {
    if (!validInterval(timeSlot.start, timeSlot.end)) warn("invalid_time_slot", "Time slots have no usable interval.", timeSlot.id);
  }
  const schedule: ProgrammeScheduleInterval[] = [];
  const sittings = new Map<number, ProgrammeTalk>();
  for (const session of arr(d.sessions)) {
    const id = num(session.id);
    const timeSlotId = num(session.timeSlotId);
    const t = timeSlotId === null ? undefined : slot.get(timeSlotId);
    if (id === null || !t || !validInterval(t.start, t.end)) {
      warn("session_without_time_slot", "Sessions have no usable time slot.", session.id);
      continue;
    }
    const talk = { sessionId: id, sessionName: str(session.name) ?? "Session", room: roomName.get(num(session.roomId)) ?? null, start: t.start!, end: t.end! };
    sittings.set(id, talk);
    schedule.push({
      id, kind: "session", name: talk.sessionName, type: typeName.get(num(session.typeId)) ?? "Unknown",
      typeId: num(session.typeId), timeSlotId: t.id, room: talk.room, start: talk.start, end: talk.end,
      importedId: identifier(session.importedId), source: str(session.source),
    });
  }
  const eventSittings = new Map<number, ProgrammeTalk>();
  for (const event of arr(d.events)) {
    const id = num(event.id), start = num(event.startDate), end = num(event.endDate);
    if (id === null || !validInterval(start, end)) {
      warn("event_without_interval", "Events have no usable time interval.", event.id);
      continue;
    }
    const talk = { sessionId: id, sessionName: str(event.name) ?? "Event", room: roomName.get(num(event.roomId)) ?? null, start: start!, end: end! };
    eventSittings.set(id, talk);
    schedule.push({
      id, kind: "event", name: talk.sessionName, type: typeName.get(num(event.typeId)) ?? "Unknown",
      typeId: num(event.typeId), timeSlotId: null, room: talk.room, start: talk.start, end: talk.end,
      importedId: identifier(event.importedId), source: str(event.source),
    });
  }

  const outPeople: Record<number, ProgrammePerson> = {};
  const institutionVotes = new Map<number, Map<string, number>>();
  const affiliations = new Map<number, Set<string>>();
  const addAffiliations = (pid: number, values: unknown, weight: number) => {
    const all = affiliations.get(pid) ?? new Set<string>();
    const votes = institutionVotes.get(pid) ?? new Map<string, number>();
    for (const affiliation of arr(values)) {
      const institution = cleanInstitution(affiliation.institution);
      if (!institution) continue;
      all.add(institution);
      votes.set(institution, (votes.get(institution) ?? 0) + weight);
    }
    affiliations.set(pid, all);
    institutionVotes.set(pid, votes);
  };
  for (const person of people) {
    const id = num(person.id);
    if (id === null) continue;
    const name = cleanName([str(person.firstName), str(person.middleInitial), str(person.lastName)].filter(Boolean).join(" ")) || `Person ${id}`;
    const rawOrcid = options.readOrcid?.(person);
    const orcid = canonicalOrcid(rawOrcid);
    if (rawOrcid !== null && rawOrcid !== undefined && rawOrcid !== "" && !orcid) {
      warn("invalid_orcid", "Authors have an invalid ORCID iD.", id);
    }
    outPeople[id] = {
      id, name, key: searchKey(name), institution: null, contentIds: [],
      importedId: identifier(person.importedId), source: str(person.source), affiliations: [], orcid,
    };
    addAffiliations(id, person.affiliations, 0.5);
  }

  const outContents: Record<number, ProgrammeContent> = {};
  let talkCount = 0;
  for (const content of contents) {
    const id = num(content.id);
    const title = str(content.title);
    if (id === null || !title || content.isBreak === true) continue;
    const authorIds: number[] = [];
    for (const author of arr(content.authors)) {
      const pid = num(author.personId);
      if (pid === null || !outPeople[pid] || authorIds.includes(pid)) continue;
      authorIds.push(pid);
      outPeople[pid]!.contentIds.push(id);
      addAffiliations(pid, author.affiliations, 1);
    }
    const talks = [
      ...(Array.isArray(content.sessionIds) ? content.sessionIds : []).map((id) => sittings.get(id as number)),
      ...(Array.isArray(content.eventIds) ? content.eventIds : []).map((id) => eventSittings.get(id as number)),
    ].filter((talk): talk is ProgrammeTalk => !!talk).sort((a, b) => a.start - b.start);
    talkCount += talks.length;
    const addons = (content.addons ?? {}) as Raw;
    const doi = str(((addons.doi ?? {}) as Raw).url);
    const validDoi = doi && /^https:\/\//.test(doi) ? doi : null;
    if (!validDoi) warn("contribution_without_doi", "Contributions have no HTTPS DOI link.", id);
    outContents[id] = { id, title, type: typeName.get(num(content.typeId)) ?? "Contribution", doi: validDoi, award: str(content.award), authorIds, talks };
  }

  const institutions = new Set<string>();
  for (const [id, person] of Object.entries(outPeople)) {
    if (!person.contentIds.length) {
      delete outPeople[Number(id)];
      continue;
    }
    person.affiliations = [...(affiliations.get(person.id) ?? [])];
    const votes = institutionVotes.get(person.id);
    person.institution = votes ? [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null : null;
    if (person.institution) institutions.add(person.institution);
    if (!person.affiliations.length) warn("author_without_affiliation", "Authors have no affiliation.", person.id);
  }

  const start = num(conf.startDate), end = num(conf.endDate);
  const derivedYear = start !== null ? new Date(start).getUTCFullYear() : NaN;
  const year = num(conf.year) ?? (Number.isFinite(derivedYear) ? derivedYear : null);
  const venue = str(conf.shortName) ?? (str(conf.name) ?? "Conference").replace(/\s*'?\d{2,4}\s*$/, "");
  const providedTimeZone = str(conf.timeZoneName);
  let timeZone = providedTimeZone ?? "UTC";
  try { new Intl.DateTimeFormat("en", { timeZone }).format(0); }
  catch {
    warn("invalid_time_zone", "The conference time zone is invalid.");
    timeZone = "UTC";
  }
  if (!providedTimeZone) warn("missing_time_zone", "The conference has no time zone. UTC is used.");
  if (!validInterval(start, end)) warn("invalid_conference_dates", "The conference dates are missing or invalid.");
  if (year !== null && [start, end].some((date) => date !== null && new Date(date).getUTCFullYear() !== year)) {
    warn("conference_dates_outside_year", "Conference dates differ from the edition year.");
  }
  const editionKey = canonicalEditionKey({ venue, year });
  if (!editionKey) warn("unknown_edition", "The conference namespace or year is missing or invalid.");
  const programme: Programme = {
    metadataVersion: 2, editionKey, licence: str(d.cc_licence), timeSlots,
    schedule: schedule.sort((a, b) => a.start - b.start || a.id - b.id),
    conference: {
      name: str(conf.name) ?? ([str(conf.shortName), num(conf.year)].filter(Boolean).join(" ") || "Conference"),
      venue, year, fullName: str(conf.fullName) ?? str(conf.name) ?? "Conference", location: str(conf.location),
      timeZone, start, end, url: str(conf.url), importedId: identifier(conf.importedId), source: str(conf.source),
    },
    people: outPeople, contents: outContents,
    counts: { people: Object.keys(outPeople).length, contents: Object.keys(outContents).length, institutions: institutions.size, talks: talkCount },
  };
  for (const [key, count] of Object.entries(programme.counts)) {
    if (!count) warn(`zero_${key}`, `The programme has no ${key}.`);
  }
  if (!programme.licence) warn("missing_licence", "The programme has no source licence notice.");
  const expectedEdition = options.expectedEdition ?? null;
  const editionMatches = expectedEdition ? editionKey === canonicalEditionKey(expectedEdition) : null;
  if (editionMatches === false) warn("edition_mismatch", "The programme does not match the selected edition.");
  return {
    programme,
    report: {
      metadataVersion: 2,
      conference: { name: programme.conference.name, venue, year, start, end, timeZone, providedTimeZone },
      editionKey, expectedEdition, editionMatches,
      counts: { ...programme.counts, orcid: Object.values(outPeople).filter((person) => person.orcid).length },
      warnings: [...warningMap.values()],
    },
  };
}

/** Up to `limit` authors whose names contain every word of the query. */
/** Each author's name split into words, made once per programme and reused by every search. */
const searchIndex = new WeakMap<Programme, Array<{ person: ProgrammePerson; parts: string[] }>>();

export function searchPeople(p: Programme, query: string, limit = 10): ProgrammePerson[] {
  const words = searchKey(query).split(" ").filter(Boolean);
  if (!words.length || words.join("").length < 2) return [];
  let index = searchIndex.get(p);
  if (!index) {
    index = Object.values(p.people).map((person) => ({ person, parts: person.key.split(" ") }));
    searchIndex.set(p, index);
  }
  const out: ProgrammePerson[] = [];
  for (const { person, parts } of index) {
    if (words.every((w) => parts.some((part) => part.startsWith(w)))) {
      out.push(person);
      if (out.length >= limit * 4) break;
    }
  }
  return out.sort((a, b) => b.contentIds.length - a.contentIds.length || a.name.localeCompare(b.name)).slice(0, limit);
}

export interface PersonFacts {
  name: string;
  institution: string | null;
  /** Their contributions, papers first. */
  works: ProgrammeContent[];
  /** The talk to promote: the next one still to finish, else the most recent. */
  talk: (ProgrammeTalk & { title: string }) | null;
  /** Default topic: the session their main work is presented in. */
  topic: string | null;
}

const TYPE_ORDER = ["Paper", "Journal", "Late-Breaking Work", "Case Study", "Interactivity", "Poster"];
const typeRank = (t: string) => {
  const i = TYPE_ORDER.findIndex((x) => t.toLowerCase().includes(x.toLowerCase()));
  return i === -1 ? TYPE_ORDER.length : i;
};

export function personFacts(p: Programme, personId: number, now: number): PersonFacts | null {
  const person = p.people[personId];
  if (!person) return null;
  const works = person.contentIds
    .map((id) => p.contents[id])
    .filter((c): c is ProgrammeContent => !!c)
    .sort((a, b) => typeRank(a.type) - typeRank(b.type) || (a.talks[0]?.start ?? 0) - (b.talks[0]?.start ?? 0));
  const talks = works.flatMap((w) => w.talks.map((t) => ({ ...t, title: w.title })));
  const upcoming = talks.filter((t) => t.end > now).sort((a, b) => a.start - b.start)[0];
  const recent = talks.filter((t) => t.end <= now).sort((a, b) => b.start - a.start)[0];
  return {
    name: person.name,
    institution: person.institution,
    works,
    talk: upcoming ?? recent ?? null,
    topic: topicFromSession(works[0]?.talks[0]?.sessionName ?? null),
  };
}

/** "Session 2: Trust and Agency" -> "Trust and Agency"; generic session names give no topic. */
export function topicFromSession(name: string | null): string | null {
  if (!name) return null;
  const t = name.replace(/^(virtual\s+)?(paper\s+)?session\s*\d*\s*[:\-\u2013]\s*/i, "").trim();
  if (!t || /^(posters?|doctoral consortium|workshops?|demos?|late.breaking.*|keynote.*)$/i.test(t)) return null;
  return t.length > 40 ? `${t.slice(0, 39).trimEnd()}…` : t;
}

/** Contributions whose title contains every word of the query (for championing a paper). */
export function searchContents(p: Programme, query: string, limit = 10): ProgrammeContent[] {
  const words = searchKey(query).split(" ").filter((w) => w.length > 1);
  if (!words.length) return [];
  const out: ProgrammeContent[] = [];
  for (const c of Object.values(p.contents)) {
    const key = searchKey(c.title);
    if (words.every((w) => key.includes(w))) {
      out.push(c);
      if (out.length >= limit) break;
    }
  }
  return out;
}

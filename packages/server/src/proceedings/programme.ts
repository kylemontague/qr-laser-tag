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
}

export interface Programme {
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
  };
  people: Record<number, ProgrammePerson>;
  contents: Record<number, ProgrammeContent>;
  counts: { people: number; contents: number; institutions: number; talks: number };
}

type Raw = Record<string, unknown>;
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Raw[]) : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
/** "Group || University" -> "University"; strips stray marks some exports carry. */
const cleanInstitution = (v: unknown): string | null => {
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

/** Throws ProgrammeError with a readable message if the file isn't a usable export. */
export function normaliseProgramme(raw: unknown): Programme {
  if (!raw || typeof raw !== "object") throw new ProgrammeError("The file is not a JSON object.");
  const d = raw as Raw;
  if (d.schemeVersion !== 7) {
    throw new ProgrammeError(`Expected a SIGCHI programme export with schemeVersion 7 (found ${String(d.schemeVersion)}).`);
  }
  const conf = (d.conference ?? {}) as Raw;
  const people = arr(d.people);
  const contents = arr(d.contents);
  if (!people.length || !contents.length) throw new ProgrammeError("The file has no people or no contributions.");

  const typeName = new Map(arr(d.contentTypes).map((t) => [num(t.id), str(t.name) ?? "Contribution"]));
  const roomName = new Map(arr(d.rooms).map((r) => [num(r.id), str(r.name)]));
  const slot = new Map(arr(d.timeSlots).map((t) => [num(t.id), { start: num(t.startDate), end: num(t.endDate) }]));

  // Sessions get their time from a time slot; standalone events carry their own.
  const sittings = new Map<number, ProgrammeTalk>();
  for (const s of arr(d.sessions)) {
    const id = num(s.id);
    const t = slot.get(num(s.timeSlotId));
    if (id === null || !t?.start || !t.end) continue;
    sittings.set(id, { sessionId: id, sessionName: str(s.name) ?? "Session", room: roomName.get(num(s.roomId)) ?? null, start: t.start, end: t.end });
  }
  const eventSittings = new Map<number, ProgrammeTalk>();
  for (const e of arr(d.events)) {
    const id = num(e.id), start = num(e.startDate), end = num(e.endDate);
    if (id === null || !start || !end) continue;
    eventSittings.set(id, { sessionId: id, sessionName: str(e.name) ?? "Event", room: roomName.get(num(e.roomId)) ?? null, start, end });
  }

  const outPeople: Record<number, ProgrammePerson> = {};
  const institutionVotes = new Map<number, Map<string, number>>();
  for (const p of people) {
    const id = num(p.id);
    if (id === null) continue;
    const name = cleanName([str(p.firstName), str(p.middleInitial), str(p.lastName)].filter(Boolean).join(" ")) || `Person ${id}`;
    outPeople[id] = { id, name, key: searchKey(name), institution: null, contentIds: [] };
    const own = arr(p.affiliations).map((a) => cleanInstitution(a.institution)).find(Boolean);
    if (own) institutionVotes.set(id, new Map([[own, 0.5]])); // weaker than per-paper affiliations
  }

  const outContents: Record<number, ProgrammeContent> = {};
  let talkCount = 0;
  for (const c of contents) {
    const id = num(c.id);
    const title = str(c.title);
    if (id === null || !title || c.isBreak === true) continue;
    const authorIds: number[] = [];
    for (const a of arr(c.authors)) {
      const pid = num(a.personId);
      if (pid === null || !outPeople[pid]) continue;
      authorIds.push(pid);
      outPeople[pid]!.contentIds.push(id);
      const inst = arr(a.affiliations).map((x) => cleanInstitution(x.institution)).find(Boolean);
      if (inst) {
        const votes = institutionVotes.get(pid) ?? new Map<string, number>();
        votes.set(inst, (votes.get(inst) ?? 0) + 1);
        institutionVotes.set(pid, votes);
      }
    }
    const talks = [
      ...(Array.isArray(c.sessionIds) ? c.sessionIds : []).map((s) => sittings.get(s as number)),
      ...(Array.isArray(c.eventIds) ? c.eventIds : []).map((e) => eventSittings.get(e as number)),
    ].filter((t): t is ProgrammeTalk => !!t).sort((a, b) => a.start - b.start);
    talkCount += talks.length;
    const addons = (c.addons ?? {}) as Raw;
    const doi = str(((addons.doi ?? {}) as Raw).url);
    outContents[id] = {
      id,
      title,
      type: typeName.get(num(c.typeId)) ?? "Contribution",
      doi: doi && /^https:\/\//.test(doi) ? doi : null,
      award: str(c.award),
      authorIds,
      talks,
    };
  }

  const institutions = new Set<string>();
  for (const [pid, votes] of institutionVotes) {
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    if (best && outPeople[pid]) {
      outPeople[pid]!.institution = best;
      institutions.add(best);
    }
  }
  // Keep only people who author something: the rest can't be linked to work.
  for (const [id, p] of Object.entries(outPeople)) if (!p.contentIds.length) delete outPeople[Number(id)];

  return {
    conference: {
      name: str(conf.name) ?? ([str(conf.shortName), num(conf.year)].filter(Boolean).join(" ") || "Conference"),
      venue: str(conf.shortName) ?? (str(conf.name) ?? "Conference").replace(/\s*'?\d{2,4}\s*$/, ""),
      year: num(conf.year) ?? (num(conf.startDate) ? new Date(num(conf.startDate)!).getUTCFullYear() : null),
      fullName: str(conf.fullName) ?? str(conf.name) ?? "Conference",
      location: str(conf.location),
      timeZone: str(conf.timeZoneName) ?? "UTC",
      start: num(conf.startDate),
      end: num(conf.endDate),
      url: str(conf.url),
    },
    people: outPeople,
    contents: outContents,
    counts: {
      people: Object.keys(outPeople).length,
      contents: Object.keys(outContents).length,
      institutions: institutions.size,
      talks: talkCount,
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

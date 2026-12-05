import { createHash } from "node:crypto";
import type { AuthorCandidate, CandidateEntry, CandidateSearchResult } from "@qrlt/protocol";
import { canonicalEditionKey, canonicalOrcid, cleanInstitution, searchKey, type Programme, type ProgrammePerson } from "./programme";

export interface CandidateSource {
  programme: Programme;
  sourceSnapshotRef: string;
  current: boolean;
  archiveId?: string;
}

export interface CandidateSearchOptions {
  institution?: string;
  cursor?: string | null;
  limit?: number;
  title?: boolean;
}

export class CandidateSearchError extends Error {
  readonly code = "bad_cursor";
}

interface Node {
  source: CandidateSource;
  editionKey: string;
  person: ProgrammePerson;
  key: string;
  words: string[];
  titles: string[][];
  institutions: Map<string, string>;
  orcid: string | null;
  importedKey: string | null;
}

interface Group {
  id: string;
  nodes: Node[];
  name: string;
  current: boolean;
  year: number;
  institutions: Map<string, string>;
  evidence: string[];
}

interface CandidateIndex {
  groups: Group[];
  names: Map<string, number[]>;
  titles: Map<string, number[]>;
}

const MAX_RESULTS = 20;
const MAX_PREVIEW_PAPERS = 12;
const MAX_ENTRIES = 40;
const indexes = new Map<string, CandidateIndex>();
const programmeIds = new WeakMap<Programme, number>();
let nextProgrammeId = 1;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const parts = (value: string) => searchKey(value).split(" ").filter(Boolean);
const prefix = (word: string) => word.slice(0, Math.min(2, word.length));
const matches = (words: string[], query: string[]) => query.every((word) => words.some((part) => part.startsWith(word)));

function sourceKey(source: CandidateSource): string {
  if (!programmeIds.has(source.programme)) programmeIds.set(source.programme, nextProgrammeId++);
  return `${programmeIds.get(source.programme)}:${source.sourceSnapshotRef}:${source.current ? 1 : 0}`;
}

function institutionMap(person: ProgrammePerson): Map<string, string> {
  const institutions = new Map<string, string>();
  for (const raw of [person.institution, ...(person.affiliations ?? [])]) {
    const name = cleanInstitution(raw);
    if (name) institutions.set(searchKey(name), name);
  }
  return institutions;
}

/** Imported IDs are strong evidence only in the recognised PCS namespace. */
function importedKey(source: CandidateSource, person: ProgrammePerson): string | null {
  const conference = source.programme.conference;
  if (searchKey(conference.venue) !== "chi" || ![2023, 2024, 2025].includes(conference.year ?? 0) ||
      person.source?.trim().toUpperCase() !== "PCS" || !person.importedId) return null;
  return `chi-pcs-2023-2025:${person.importedId}`;
}

function buildIndex(sources: CandidateSource[]): CandidateIndex {
  const byEntry = new Map<string, Node>();
  // Prefer the current snapshot when an edition occurs more than once.
  const ordered = [...sources].sort((a, b) => Number(b.current) - Number(a.current) || compare(a.sourceSnapshotRef, b.sourceSnapshotRef));
  for (const source of ordered) {
    const editionKey = source.programme.editionKey ?? canonicalEditionKey(source.programme.conference);
    if (!editionKey) continue;
    for (const person of Object.values(source.programme.people)) {
      const key = `${editionKey}:${person.id}`;
      if (byEntry.has(key)) continue;
      const titles = person.contentIds.flatMap((id) => {
        const content = source.programme.contents[id];
        return content && content.authorIds.includes(person.id) ? [parts(content.title)] : [];
      });
      byEntry.set(key, { source, editionKey, person, key, words: parts(person.name), titles,
        institutions: institutionMap(person), orcid: canonicalOrcid(person.orcid), importedKey: importedKey(source, person) });
    }
  }
  const nodes = [...byEntry.values()].sort((a, b) => compare(a.key, b.key));
  const parents = nodes.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parents[root] !== root) root = parents[root]!;
    while (parents[index] !== index) {
      const next = parents[index]!;
      parents[index] = root;
      index = next;
    }
    return root;
  };
  const union = (a: number, b: number) => { parents[find(b)] = find(a); };
  const orcids = new Map<string, number>();
  const imported = new Map<string, number[]>();
  nodes.forEach((node, index) => {
    if (node.orcid) {
      const prior = orcids.get(node.orcid);
      if (prior !== undefined) union(prior, index);
      else orcids.set(node.orcid, index);
    }
    if (node.importedKey) {
      const bucket = imported.get(node.importedKey) ?? [];
      bucket.push(index);
      imported.set(node.importedKey, bucket);
    }
  });
  const rootOrcids = new Map<number, Set<string>>();
  nodes.forEach((node, index) => {
    if (node.orcid) {
      const root = find(index), ids = rootOrcids.get(root) ?? new Set<string>();
      ids.add(node.orcid);
      rootOrcids.set(root, ids);
    }
  });
  for (const bucket of imported.values()) {
    const ids = new Set(bucket.flatMap((index) => [...(rootOrcids.get(find(index)) ?? [])]));
    // Missing ORCID must not bridge two different authenticated identifiers.
    if (ids.size > 1) continue;
    const first = bucket[0]!;
    for (const index of bucket.slice(1)) union(first, index);
    if (ids.size) rootOrcids.set(find(first), ids);
  }
  const grouped = new Map<number, Node[]>();
  nodes.forEach((node, index) => {
    const root = find(index), bucket = grouped.get(root) ?? [];
    bucket.push(node);
    grouped.set(root, bucket);
  });
  const groups: Group[] = [...grouped.values()].map((entries) => {
    entries.sort((a, b) => Number(b.source.current) - Number(a.source.current) ||
      (b.source.programme.conference.year ?? 0) - (a.source.programme.conference.year ?? 0) || compare(a.key, b.key));
    const institutions = new Map<string, string>();
    entries.forEach((node) => node.institutions.forEach((name, key) => { if (!institutions.has(key)) institutions.set(key, name); }));
    const evidence: string[] = [];
    const orcidCounts = new Map<string, number>(), importedCounts = new Map<string, number>();
    for (const node of entries) {
      if (node.orcid) orcidCounts.set(node.orcid, (orcidCounts.get(node.orcid) ?? 0) + 1);
      if (node.importedKey) importedCounts.set(node.importedKey, (importedCounts.get(node.importedKey) ?? 0) + 1);
    }
    if ([...orcidCounts.values()].some((count) => count > 1)) evidence.push("orcid");
    if ([...importedCounts.values()].some((count) => count > 1)) evidence.push("importedId:chi-pcs-2023-2025");
    return {
      id: `CA-${hash(entries.map((node) => node.key).sort().join("|")).slice(0, 24)}`,
      nodes: entries, name: entries[0]!.person.name, current: entries.some((node) => node.source.current),
      year: entries.reduce((year, node) => Math.max(year, node.source.programme.conference.year ?? 0), 0), institutions, evidence,
    };
  }).sort((a, b) => Number(b.current) - Number(a.current) || b.year - a.year || compare(searchKey(a.name), searchKey(b.name)) || compare(a.id, b.id));
  const names = new Map<string, number[]>(), titles = new Map<string, number[]>();
  const add = (map: Map<string, number[]>, words: string[], index: number) => {
    const prefixes = new Set(words.flatMap((word) => [word.slice(0, 1), prefix(word)]));
    for (const value of prefixes) {
      const bucket = map.get(value) ?? [];
      if (bucket[bucket.length - 1] !== index) bucket.push(index);
      map.set(value, bucket);
    }
  };
  groups.forEach((group, index) => {
    add(names, group.nodes.flatMap((node) => node.words), index);
    add(titles, group.nodes.flatMap((node) => node.titles.flat()), index);
  });
  return { groups, names, titles };
}

function candidateIndex(sources: CandidateSource[]): { index: CandidateIndex; key: string } {
  const key = sources.map(sourceKey).sort().join("|");
  const cached = indexes.get(key);
  if (cached) {
    indexes.delete(key);
    indexes.set(key, cached);
    return { index: cached, key };
  }
  const index = buildIndex(sources);
  indexes.set(key, index);
  while (indexes.size > 8) indexes.delete(indexes.keys().next().value!);
  return { index, key };
}

/** Build the exact index that candidate search will use before publishing its snapshot. */
export function prepareCandidateIndex(sources: CandidateSource[]): void {
  candidateIndex(sources);
}

/** This is public programme data. It never grants claim or identity ownership. */
export function candidateEntryFor(source: CandidateSource, personId: number, options: { paperLimit?: number } = {}): CandidateEntry | null {
  const person = source.programme.people[personId];
  const editionKey = source.programme.editionKey ?? canonicalEditionKey(source.programme.conference);
  if (!person || !editionKey) return null;
  const requestedLimit = options.paperLimit ?? MAX_PREVIEW_PAPERS;
  const limit = Number.isFinite(requestedLimit) ? Math.max(0, Math.min(200, Math.floor(requestedLimit))) : MAX_PREVIEW_PAPERS;
  const venue = source.programme.conference.venue;
  return {
    editionKey, personId, sourceSnapshotRef: source.sourceSnapshotRef,
    name: person.name, institution: person.institution, institutions: [...institutionMap(person).values()],
    venue, year: source.programme.conference.year, current: source.current, licence: source.programme.licence?.slice(0, 2000) ?? null,
    importedId: person.importedId ?? null, orcid: canonicalOrcid(person.orcid),
    papers: person.contentIds.flatMap((id) => {
      const content = source.programme.contents[id];
      if (!content || !content.authorIds.includes(personId)) return [];
      return [{ id, title: content.title.slice(0, 500), year: source.programme.conference.year, venue,
        coauthors: content.authorIds.filter((id) => id !== personId).slice(0, 8)
          .flatMap((id) => source.programme.people[id] ? [source.programme.people[id]!.name] : []) }];
    }).slice(0, limit),
  };
}

/** Facets cover all matched candidates before institution filtering or pagination. */
export function searchCandidates(sources: CandidateSource[], query: string, options: CandidateSearchOptions = {}): CandidateSearchResult {
  const words = parts(query.trim().slice(0, 100));
  if (words.join("").length < 2) return { candidates: [], institutions: [], total: 0, nextCursor: null };
  const { index, key } = candidateIndex(sources);
  const title = options.title === true;
  const lookup = title ? index.titles : index.names;
  const buckets = words.map((word) => lookup.get(prefix(word)) ?? []);
  const bucket = buckets.reduce((smallest, current) => current.length < smallest.length ? current : smallest);
  const matched = bucket.map((id) => index.groups[id]!).filter((group) =>
    group.nodes.some((node) => title ? node.titles.some((name) => matches(name, words)) : matches(node.words, words)));
  const facets = new Map<string, { name: string; count: number }>();
  for (const group of matched) for (const [key, name] of group.institutions) {
    const facet = facets.get(key) ?? { name, count: 0 };
    facet.count++;
    facets.set(key, facet);
  }
  const institution = searchKey(cleanInstitution(options.institution) ?? "");
  const filtered = institution ? matched.filter((group) => group.institutions.has(institution)) : matched;
  const signature = hash(`${key}|${words.join(" ")}|${institution}|${title}`).slice(0, 16);
  let offset = 0;
  if (options.cursor) {
    const cursor = /^([a-f0-9]{16}):(\d{1,8})$/.exec(options.cursor);
    if (!cursor || cursor[1] !== signature) throw new CandidateSearchError("Search results changed. Start the search again.");
    offset = Number(cursor[2]);
  }
  const requestedLimit = options.limit ?? 12;
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(MAX_RESULTS, Math.floor(requestedLimit))) : 12;
  const candidates: AuthorCandidate[] = filtered.slice(offset, offset + limit).map((group) => ({
    id: group.id, name: group.name,
    entries: group.nodes.slice(0, MAX_ENTRIES).flatMap((node) => {
      const entry = candidateEntryFor(node.source, node.person.id);
      return entry ? [entry] : [];
    }),
    evidence: [...group.evidence], suggested: false,
  }));
  return {
    candidates,
    institutions: [...facets.values()].sort((a, b) => b.count - a.count || compare(searchKey(a.name), searchKey(b.name))),
    total: filtered.length,
    nextCursor: offset + limit < filtered.length ? `${signature}:${offset + limit}` : null,
  };
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { CandidateSearchResult } from "@qrlt/protocol";
import { canonicalEditionKey, searchKey, type Programme, type ProgrammePerson } from "../src/proceedings/programme";
import { candidateEntryFor, CandidateSearchError, searchCandidates, type CandidateSource } from "../src/proceedings/search";

function source(venue: string, year: number, people: Array<Partial<ProgrammePerson> & { id: number; name: string }>, current = false): CandidateSource {
  const programme: Programme = {
    editionKey: canonicalEditionKey({ venue, year }),
    conference: { venue, year, name: `${venue} ${year}`, fullName: `${venue} ${year}`, timeZone: "UTC", start: null, end: null, location: null, url: null },
    people: {}, contents: {}, counts: { people: people.length, contents: people.length, institutions: 1, talks: 0 },
  };
  for (const person of people) {
    programme.people[person.id] = { institution: "Example University", contentIds: [person.id], key: searchKey(person.name), ...person };
    programme.contents[person.id] = { id: person.id, title: `Research by ${person.name}`, type: "Paper", doi: null, award: null, authorIds: [person.id], talks: [] };
  }
  return { programme, current, sourceSnapshotRef: `PS-${createHash("sha256").update(`${venue}:${year}:${current}`).digest("hex")}` };
}

test("candidate search groups only scoped strong identifiers and searches name variants", () => {
  const sources = [
    source("CHI", 2023, [{ id: 1, name: "María García", importedId: "same", source: "PCS" }]),
    source("CHI", 2024, [{ id: 10, name: "Maria Garcia", importedId: "same", source: "PCS" }]),
    source("CHI", 2026, [{ id: 10, name: "Maria Garcia", importedId: "same", source: "PCS" }]),
    source("DIS", 2024, [{ id: 1, name: "Maria Garcia", importedId: "same", source: "PCS" }]),
  ];
  const result = searchCandidates(sources, "garcia maria");
  assert.equal(result.total, 3);
  const grouped = result.candidates.find((candidate) => candidate.entries.length === 2)!;
  assert.deepEqual(grouped.entries.map((entry) => entry.year), [2024, 2023]);
  assert.deepEqual(grouped.evidence, ["importedId:chi-pcs-2023-2025"]);
  assert.equal(grouped.suggested, false);
  assert.ok(CandidateSearchResult.safeParse(result).success);
  assert.deepEqual(searchCandidates(sources, "a").candidates, []);
  assert.equal(searchCandidates(sources, "MARÍA GARCÍA").total, 3);
  assert.equal(searchCandidates([...sources].reverse(), "garcia maria").candidates.find((candidate) => candidate.entries.length === 2)!.id, grouped.id);
});

test("valid ORCID groups across venues but an imported ID cannot bridge conflicting ORCIDs", () => {
  const x = "0000-0002-1825-0097", y = "0000-0002-9079-593X";
  const conflicting = [
    source("CHI", 2023, [{ id: 1, name: "Alex Person", importedId: "same", source: "PCS", orcid: x }]),
    source("CHI", 2024, [{ id: 1, name: "Alex Person", importedId: "same", source: "PCS" }]),
    source("CHI", 2025, [{ id: 1, name: "Alex Person", importedId: "same", source: "PCS", orcid: y }]),
  ];
  assert.equal(searchCandidates(conflicting, "alex").total, 3);
  const acrossVenues = [conflicting[0]!, source("DIS", 2026, [{ id: 20, name: "Alex Other Name", orcid: x }])];
  const merged = searchCandidates(acrossVenues, "person");
  assert.equal(merged.total, 1);
  assert.equal(merged.candidates[0]!.entries.length, 2);
  assert.deepEqual(merged.candidates[0]!.evidence, ["orcid"]);
  const malformed = [source("CHI", 2026, [{ id: 1, name: "Alex Person", orcid: "bad" }]), source("DIS", 2026, [{ id: 1, name: "Alex Person", orcid: "bad" }])];
  assert.equal(searchCandidates(malformed, "alex").total, 2);
});

test("institution facets cover all matches before pagination and before the selected filter", () => {
  const data = source("CHI", 2027, Array.from({ length: 45 }, (_, index) => ({
    id: index, name: `Alex Researcher ${String(index).padStart(2, "0")}`, institution: index === 44 ? "Rare University" : "Common University",
    affiliations: index === 0 ? ["Group || Second University"] : [],
  })), true);
  const page = searchCandidates([data], "alex", { limit: 1 });
  assert.equal(page.total, 45);
  assert.equal(page.candidates.length, 1);
  assert.deepEqual(page.institutions.map((facet) => [facet.name, facet.count]), [["Common University", 44], ["Rare University", 1], ["Second University", 1]]);
  const rare = searchCandidates([data], "alex", { limit: 1, institution: "rare UNIVERSITY" });
  assert.equal(rare.total, 1);
  assert.equal(rare.candidates[0]!.entries[0]!.personId, 44);
  assert.deepEqual(rare.institutions, page.institutions);
  const next = searchCandidates([data], "alex", { limit: 1, cursor: page.nextCursor });
  assert.notEqual(next.candidates[0]!.id, page.candidates[0]!.id);
  assert.throws(() => searchCandidates([data], "researcher", { cursor: page.nextCursor }), CandidateSearchError);
});

test("ranking places current entries before recent archived entries and preserves non-Latin names", () => {
  const sources = [
    source("CHI", 2023, [{ id: 1, name: "Alex A" }], true),
    source("CHI", 2026, [{ id: 1, name: "Alex Z" }]),
    source("DIS", 2025, [{ id: 1, name: "Alex B" }]),
    source("CUI", 2026, [{ id: 5, name: "李明 王" }]),
  ];
  assert.deepEqual(searchCandidates(sources, "alex").candidates.map((candidate) => candidate.entries[0]!.year), [2023, 2026, 2025]);
  assert.equal(searchCandidates(sources, "王 李明").candidates[0]!.name, "李明 王");
});

test("paper-title lookup searches every source and paper previews do not become selections", () => {
  const data = source("CHI", 2027, [{ id: 1, name: "Unrelated Name" }, { id: 2, name: "Coauthor" }]);
  const person = data.programme.people[1]!;
  person.contentIds = [];
  for (let id = 100; id < 115; id++) {
    person.contentIds.push(id);
    data.programme.contents[id] = { id, title: `Slow Play ${id}`, type: "Paper", doi: null, award: null, authorIds: [1, 2], talks: [] };
  }
  assert.equal(searchCandidates([data], "slow play").total, 0);
  const result = searchCandidates([data], "play slow", { title: true });
  assert.equal(result.total, 1);
  const entry = result.candidates[0]!.entries[0]!;
  assert.equal(entry.papers.length, 12);
  assert.deepEqual(entry.papers[0]!.coauthors, ["Coauthor"]);
  assert.equal(candidateEntryFor(data, 1, { paperLimit: 200 })!.papers.length, 15);
  assert.equal(candidateEntryFor(data, 1, { paperLimit: 1 })!.papers.length, 1);
  assert.equal(candidateEntryFor(data, 999), null);
  assert.equal("selected" in entry.papers[0]!, false);
  assert.equal("selectedContentIds" in entry, false);
});

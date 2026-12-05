import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { performance } from "node:perf_hooks";
import { searchKey, type Programme } from "../src/proceedings/programme";
import { searchCandidates, type CandidateSource } from "../src/proceedings/search";

/** Generate five distinct programmes without downloading or storing author data. */
function syntheticSources(peoplePerEdition: number): CandidateSource[] {
  const firstNames = ["Alex", "María", "Kyle", "Sam", "李明", "Zoe", "Robin", "Nora"];
  const familyNames = ["Smith", "García", "Montague", "Zhang", "王", "Kim", "Jones", "Patel"];
  return [2023, 2024, 2025, 2026, 2027].map((year) => {
    const programme: Programme = {
      metadataVersion: 2, editionKey: `chi:${year}`, licence: "Synthetic benchmark data",
      conference: { name: `Synthetic CHI ${year}`, fullName: `Synthetic CHI ${year}`, venue: "CHI", year, timeZone: "UTC", start: null, end: null, location: null, url: null },
      people: {}, contents: {}, counts: { people: peoplePerEdition, contents: peoplePerEdition, institutions: 32, talks: 0 },
    };
    for (let id = 1; id <= peoplePerEdition; id++) {
      const name = `${firstNames[id % firstNames.length]} ${familyNames[Math.floor(id / firstNames.length) % familyNames.length]} Researcher ${id}`;
      const institution = `Synthetic University ${id % 32}`;
      programme.people[id] = { id, name, key: searchKey(name), institution, affiliations: [institution], contentIds: [id], importedId: String(id), source: "PCS", orcid: null };
      programme.contents[id] = { id, title: `${id % 3 === 0 ? "Slow Play" : "Collaborative Research"}: Synthetic Paper ${id}`, type: "Paper", doi: null, award: null, authorIds: [id], talks: [] };
    }
    return { programme, current: year === 2027, sourceSnapshotRef: `PS-${createHash("sha256").update(`synthetic-chi-${year}-${peoplePerEdition}`).digest("hex")}` };
  });
}

const peopleArg = process.argv.find((value) => value.startsWith("--people="));
const peoplePerEdition = Number(peopleArg?.split("=")[1] ?? 10_000);
if (!Number.isInteger(peoplePerEdition) || peoplePerEdition < 100 || peoplePerEdition > 50_000) {
  throw new Error("Use --people=100 through --people=50000.");
}
const sources = syntheticSources(peoplePerEdition);
const queries = ["alex", "garcia", "researcher", "li", "montague", "smith", "王 李明", "slow play", "zzzz"];
const isTitle = (query: string) => query === "slow play";
const percentile = (samples: number[], p: number) => [...samples].sort((a, b) => a - b)[Math.min(samples.length - 1, Math.floor(samples.length * p))]!;
const coldStart = performance.now();
searchCandidates(sources, "alex");
const indexMs = performance.now() - coldStart;
for (const query of queries) searchCandidates(sources, query, { title: isTitle(query) });
const direct: number[] = [];
for (let round = 0; round < 20; round++) for (const query of queries) {
  const start = performance.now();
  JSON.stringify(searchCandidates(sources, query, { title: isTitle(query) }));
  direct.push(performance.now() - start);
}

// Measure the same response through a local HTTP adapter.
const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const query = url.searchParams.get("q") ?? "";
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(searchCandidates(sources, query, { title: isTitle(query) })));
});
await new Promise<void>((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const http: number[] = [];
try {
  for (const query of queries) await (await fetch(`${base}/?q=${encodeURIComponent(query)}`)).text();
  for (let round = 0; round < 10; round++) for (const query of queries) {
    const start = performance.now();
    await (await fetch(`${base}/?q=${encodeURIComponent(query)}`)).text();
    http.push(performance.now() - start);
  }
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
console.log(JSON.stringify({
  runtime: process.version,
  editions: sources.length,
  distinctProgrammeObjects: new Set(sources.map((source) => source.programme)).size,
  authors: peoplePerEdition * sources.length,
  coldIndexAndFirstSearchMs: Number(indexMs.toFixed(2)),
  candidateFacetsRankingAndJsonP95Ms: Number(percentile(direct, 0.95).toFixed(2)),
  localHttpP95Ms: Number(percentile(http, 0.95).toFixed(2)),
  warmServerTargetMs: 50,
  warmServerTargetMet: percentile(direct, 0.95) < 50,
  note: "Synthetic benchmark endpoint. Application route acceptance is a separate integration check.",
}, null, 2));

// Author search cost at CHI scale: this year plus four past programmes (about 49,000 authors).
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { normaliseProgramme, searchPeople } from "../src/proceedings/programme";
const prog = normaliseProgramme(JSON.parse(readFileSync(process.argv[2] ?? "/tmp/chi2026.json", "utf8")));
const programmes = [prog, prog, prog, prog, prog]; // CHI-sized, five times over
const queries = ["mo", "mont", "montague", "kyle m", "smith", "zh", "li", "garcia", "xyz"];
for (const q of queries) searchPeople(prog, q); // warm up
const t0 = performance.now();
let n = 0;
for (let round = 0; round < 20; round++) for (const q of queries) for (const p of programmes) { searchPeople(p, q, 8); n++; }
const per = (performance.now() - t0) / (20 * queries.length);
console.log(`one search across 5 CHI-sized programmes: ${per.toFixed(1)} ms (${n} programme searches)`);

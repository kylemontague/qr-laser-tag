/**
 * Writes a small, entirely fictional conference programme in the SIGCHI
 * export format (schemeVersion 7), for demos, screenshots and tests.
 *
 *   npm run demo-programme -w @qrlt/server -- [out.json] [startDate]
 */
import { writeFileSync } from "node:fs";
import { makeDemoProgramme } from "../src/proceedings/demo-programme";

const out = process.argv[2] ?? "demo-programme.json";
const file = makeDemoProgramme(process.argv[3] ?? "2027-05-10") as { people: unknown[]; contents: unknown[] };
writeFileSync(out, JSON.stringify(file, null, 1));
console.log(`Wrote ${out}: ${file.people.length} people, ${file.contents.length} papers`);

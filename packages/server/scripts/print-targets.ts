/**
 * Generate a printable sheet of vest and arena target codes.
 *
 *   npm run targets -w @qrlt/server -- --vests 1-12 --arena AMMO1,MED1 --size 18 --out targets.html
 *
 * The same sheet is available from a running server at /targets?vests=1-12&arena=AMMO1&size=18
 */
import { writeFileSync } from "node:fs";
import { targetSheet } from "../src/targets";

const args = new Map<string, string>();
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) args.set(argv[i]!.replace(/^--/, ""), argv[i + 1] ?? "");

const [from, to] = (args.get("vests") ?? "1-8").split("-").map(Number);
const html = await targetSheet({
  from: from!,
  to: to ?? from!,
  arena: (args.get("arena") ?? "").split(",").filter(Boolean),
  sizeCm: Number(args.get("size") ?? 18),
});
const out = args.get("out") ?? "targets.html";
writeFileSync(out, html);
console.log(`Wrote ${out}`);

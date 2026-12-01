/**
 * Plays a short scripted match between three linked players, for rehearsing
 * the scoreboard and ceremony (use with the fictional demo programme).
 *
 *   ADMIN_TOKEN=... npm run demo-play -w @qrlt/server -- <GAME_CODE> [ws://host:8080/ws]
 *
 * PEOPLE=9001,9004,9002 picks the authors (defaults suit the demo programme).
 * ARCHIVE=<archive id> also links each player to the same person id in that
 * past programme (true for relabelled copies of the demo programme).
 * The script ends the game after the last exchange.
 */
import { vestCode } from "@qrlt/protocol";
import { TestClient } from "./client";

const code = process.argv[2] ?? "";
const url = process.argv[3] ?? "ws://localhost:8080/ws";
if (!code) throw new Error("usage: demo-play <GAME_CODE> [wsUrl]");
const http = url.replace(/^ws/, "http").replace(/\/ws$/, "");
const admin = { authorization: `Bearer ${process.env.ADMIN_TOKEN ?? ""}`, "content-type": "application/json" };
const people = (process.env.PEOPLE ?? "9001,9004,9002").split(",").map(Number);
const gap = Number(process.env.GAP_MS ?? 9000); // the scoreboard shows each card for 8 s
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const caps = { triggerPress: true, triggerRelease: false, scanFailed: false, commands: [], source: "scanner" as const };

async function player(vest: string, personId: number) {
  const c = new TestClient(url);
  await c.open();
  c.send({ type: "join", sessionCode: code, displayName: `Player ${vest}` });
  const w = await c.waitFor("welcome");
  const archive = process.env.ARCHIVE ? [{ programmeId: process.env.ARCHIVE, personId }] : undefined;
  c.send({ type: "profile_set", personId, topic: null, archive });
  await c.waitFor("profile");
  c.send({ type: "controller_status", connected: true, capabilities: caps });
  c.send({ type: "register_vest", vestId: vest });
  return { c, id: w.playerId, vest };
}

const post = (path: string, body: unknown) => fetch(`${http}${path}`, { method: "POST", headers: admin, body: JSON.stringify(body) });
const a = await player("01", people[0]!);
const b = await player("02", people[1]!);
const c = await player("03", people[2]!);
await post(`/api/sessions/${code}/rules`, { rules: { teamAssignment: "balance", damage: { front: 50, back: 50 }, respawnMs: 4000 } });
await post(`/api/sessions/${code}/team`, { playerId: a.id, team: "red" });
await post(`/api/sessions/${code}/team`, { playerId: b.id, team: "blue" });
await post(`/api/sessions/${code}/team`, { playerId: c.id, team: "blue" });
for (const p of [a, b, c]) p.c.send({ type: "ready", ready: true });
const beat = setInterval(() => [a, b, c].forEach((p) => p.c.send({ type: "heartbeat" })), 4000);
await wait(500);
await post(`/api/sessions/${code}/start`, {});
await wait(1500);

let n = 0;
const shoot = (from: typeof a, to: typeof a) => {
  const id = `demo-${n++}`;
  from.c.send({ type: "fire", shotId: id });
  from.c.send({ type: "target_detected", shotId: id, code: vestCode(to.vest, n % 2 ? "front" : "back") });
  console.log(`shot ${n}: ${from.vest} -> ${to.vest}`);
};
shoot(a, b); await wait(gap);
shoot(a, b); await wait(gap); // knocks B out
shoot(c, a); await wait(gap);
shoot(c, a); await wait(gap); // knocks A out
await post(`/api/sessions/${code}/end`, {});
console.log("ended");
await wait(1000);
clearInterval(beat);
[a, b, c].forEach((p) => p.c.close());

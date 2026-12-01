/**
 * Fills a game with sample players and a little action, for demos and
 * design reviews.  npm run seed -w @qrlt/server -- <CODE> [ws url] [--start]
 */
import { TestClient } from "./client";
import { vestCode } from "@qrlt/protocol";

const [code, url = "ws://localhost:8080/ws", flag] = process.argv.slice(2);
if (!code) throw new Error("usage: seed-demo <CODE> [wsUrl] [--start]");

type Src = "scanner" | "camera" | "simulator";
const PLAYERS: Array<[string, string, Src, boolean]> = [
  ["Alex", "01", "scanner", true],
  ["Priya", "08", "scanner", false],
  ["Jordan", "03", "camera", true],
  ["Mei", "09", "scanner", true],
  ["Tom", "10", "scanner", true],
  ["Kai", "", "scanner", true], // joined but hasn't scanned a vest yet
];
// PEOPLE=9001,9002,... links each seeded player to an author in the game's event programme.
const people = (process.env.PEOPLE ?? "").split(",").map(Number).filter(Boolean);
const clients: Array<{ c: TestClient; vest: string }> = [];
for (const [idx, [name, vest, source, trig]] of PLAYERS.entries()) {
  const c = new TestClient(url);
  await c.open();
  c.send({ type: "join", sessionCode: code, displayName: name });
  await c.waitFor("welcome");
  if (people[idx]) {
    c.send({ type: "profile_set", personId: people[idx]!, topic: null });
    await c.waitFor("profile");
  }
  c.send({ type: "controller_status", connected: true, capabilities: { triggerPress: trig, triggerRelease: false, scanFailed: false, commands: [], source } });
  if (vest) c.send({ type: "register_vest", vestId: vest });
  if (vest && name !== "Priya") c.send({ type: "ready", ready: true });
  clients.push({ c, vest });
}
setInterval(() => clients.forEach(({ c }) => c.send({ type: "heartbeat" })), 5000);

if (flag === "--start") {
  await fetch(url.replace(/^ws/, "http").replace(/\/ws$/, "") + `/api/sessions/${code}/start`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.ADMIN_TOKEN ?? "ref"}` },
  });
  await new Promise((r) => setTimeout(r, 300));
  // A few exchanges: shooter index -> target vest
  const shots: Array<[number, string]> = [[0, "08"], [0, "08"], [2, "09"], [3, "10"], [0, "09"], [3, "10"], [3, "10"], [3, "10"], [4, "08"]];
  let n = 0;
  for (const [i, vest] of shots) {
    const { c } = clients[i]!;
    const id = `demo${n++}`;
    c.send({ type: "fire", shotId: id });
    c.send({ type: "target_detected", shotId: id, code: vestCode(vest, n % 2 ? "front" : "back") });
    await new Promise((r) => setTimeout(r, 350));
  }
}
console.log("seeded");

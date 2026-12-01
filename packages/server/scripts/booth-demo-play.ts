/**
 * Plays a short booth game for demos and screenshots: two players join a
 * called game with the profile tokens their phones got from the queue, wait
 * for the start, exchange a few hits, then the game is ended.
 *
 *   ADMIN_TOKEN=... npx tsx scripts/booth-demo-play.ts <CODE> <ws url> <tokenA> <tokenB> [nameA] [nameB]
 */
import { vestCode } from "@qrlt/protocol";
import { TestClient } from "./client";

const [code, url, tokA, tokB, nameA = "Player A", nameB = "Player B"] = process.argv.slice(2) as [string, string, string, string, string?, string?];
const http = url.replace(/^ws/, "http").replace(/\/ws$/, "");
const caps = { triggerPress: true, triggerRelease: false, scanFailed: false, commands: [], source: "scanner" as const };
const gap = Number(process.env.GAP_MS ?? 9000);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const join = async (token: string, vest: string, name: string) => {
  const c = new TestClient(url);
  await c.open();
  c.send({ type: "join", sessionCode: code, displayName: name, profileTokens: [token] });
  await c.waitFor("welcome");
  c.send({ type: "controller_status", connected: true, capabilities: caps });
  c.send({ type: "register_vest", vestId: vest });
  c.send({ type: "ready", ready: true });
  return c;
};
const a = await join(tokA, "01", nameA);
const b = await join(tokB, "02", nameB);
console.log("ready");
const beat = setInterval(() => [a, b].forEach((c) => c.send({ type: "heartbeat" })), 4000);
await a.waitFor("game_event", () => true, 60_000);
await wait(1200);
let n = 0;
const shoot = (from: TestClient, vest: string) => {
  const id = `s${n++}`;
  from.send({ type: "fire", shotId: id });
  from.send({ type: "target_detected", shotId: id, code: vestCode(vest, n % 2 ? "front" : "back") });
};
shoot(a, "02"); await wait(gap);
shoot(b, "01"); await wait(gap);
shoot(a, "02"); await wait(gap);
shoot(a, "02"); await wait(2000);
await fetch(`${http}/api/sessions/${code}/end`, { method: "POST", headers: { authorization: `Bearer ${process.env.ADMIN_TOKEN}` } });
console.log("ended");
await wait(1000);
clearInterval(beat);
a.close();
b.close();

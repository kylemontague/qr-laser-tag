/**
 * Load benchmark: a 5v5 game for four minutes, everyone firing about once a
 * second, about half the shots hitting. Reports what each phone receives and
 * the server's CPU time. Run: npx tsx bench/game-load.ts
 */
import { performance } from "node:perf_hooks";
import { vestCode } from "@qrlt/protocol";
import { GameSession } from "../src/engine";

const PLAYERS = 10, SECONDS = 240, TICK = 100;
let t = 1_000_000;
const sent = new Map<string, { n: number; bytes: number; byType: Record<string, number> }>();
const game = new GameSession("BENCH1", { maxTeamSize: 5, durationMs: SECONDS * 1000 + 5000 }, () => t, (id, body) => {
  const s = JSON.stringify({ v: 1, id: "00000000-0000-0000-0000-000000000000", ...body }); // as the server's sink does
  const r = sent.get(id) ?? { n: 0, bytes: 0, byType: {} };
  r.n++;
  r.bytes += s.length;
  r.byType[body.type] = (r.byType[body.type] ?? 0) + 1;
  sent.set(id, r);
});
const ids: string[] = [];
let mid = 0;
const send = (id: string, b: object) => game.handle(id, { v: 1, id: `m${mid++}`, ...b } as never);
for (let i = 0; i < PLAYERS; i++) {
  const r = game.join(`Player ${i + 1} with a longish name`);
  if (!r.ok) throw new Error(r.message);
  ids.push(r.playerId);
  send(r.playerId, { type: "controller_status", connected: true, capabilities: { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "scanner" } });
  send(r.playerId, { type: "register_vest", vestId: String(i + 1).padStart(2, "0") });
  send(r.playerId, { type: "ready", ready: true });
}
game.start();
sent.clear();
let rnd = 1;
const rand = () => ((rnd = (rnd * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const cpu0 = performance.now();
let shots = 0;
for (let step = 0; step < (SECONDS * 1000) / TICK; step++) {
  t += TICK;
  game.tick();
  for (const [i, id] of ids.entries()) {
    if (rand() > TICK / 1000) continue; // about one shot a second each
    const shotId = `s${shots++}`;
    send(id, { type: "fire", shotId });
    if (rand() < 0.5) {
      const enemies = ids.filter((_, j) => game.playerState(ids[j]!)!.team !== game.playerState(id)!.team);
      const target = game.playerState(enemies[Math.floor(rand() * enemies.length)]!)!;
      send(id, { type: "target_detected", shotId, code: vestCode(target.vestId!, rand() < 0.7 ? "front" : "back") });
    } else send(id, { type: "shot_ended", shotId });
  }
}
const cpu = performance.now() - cpu0;
const all = [...sent.values()];
const perPhoneBytes = all.reduce((a, r) => a + r.bytes, 0) / all.length;
const perPhoneMsgs = all.reduce((a, r) => a + r.n, 0) / all.length;
const types: Record<string, number> = {};
for (const r of all) for (const [k, v] of Object.entries(r.byType)) types[k] = (types[k] ?? 0) + v / all.length;
console.log(JSON.stringify({
  shots,
  perPhone: { messagesPerSecond: +(perPhoneMsgs / SECONDS).toFixed(2), kbPerMinute: +((perPhoneBytes / 1024 / SECONDS) * 60).toFixed(1), totalKB: Math.round(perPhoneBytes / 1024) },
  messagesByType: Object.fromEntries(Object.entries(types).map(([k, v]) => [k, Math.round(v)])),
  stateMessageBytes: Math.round(JSON.stringify(game.snapshot()).length),
  serverCpuMsForWholeGame: Math.round(cpu),
}, null, 1));

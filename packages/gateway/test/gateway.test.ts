import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { ClientMessageBody, ServerMessage } from "@qrlt/protocol";
import { vestCode } from "@qrlt/protocol";
import { SimulatedController, Capabilities } from "@qrlt/controller";
import { ShotTracker, GameClient, cueFor } from "../src/index";
import { startServer } from "../../server/src/server";

function tracker(caps: Capabilities) {
  const sent: ClientMessageBody[] = [];
  const cues: string[] = [];
  let n = 0;
  const t = new ShotTracker({ send: (b) => sent.push(b), cue: (c) => cues.push(c), newId: () => `s${++n}` });
  t.setCapabilities(caps);
  return { t, sent, cues };
}
const full: Capabilities = { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "scanner" };

test("trigger, decode, release become fire, target_detected, shot_ended with one shot ID", () => {
  const { t, sent, cues } = tracker(full);
  t.handle({ type: "trigger_pressed", at: 0 });
  t.handle({ type: "target_detected", code: "QLT:V:02:F", at: 120 });
  t.handle({ type: "trigger_released", at: 200 });
  assert.deepEqual(sent.map((m) => m.type), ["fire", "target_detected", "shot_ended"]);
  assert.ok(sent.every((m) => "shotId" in m && m.shotId === "s1"));
  assert.deepEqual(cues, ["fire", "scan"]);
});

test("decode after release but within the window still counts", () => {
  const { t, sent } = tracker(full);
  t.handle({ type: "trigger_pressed", at: 0 });
  t.handle({ type: "trigger_released", at: 50 });
  t.handle({ type: "target_detected", code: "X", at: 100 });
  assert.deepEqual(sent.map((m) => m.type), ["fire", "shot_ended", "target_detected"]);
});

test("trigger-capable controller: stray decodes are not turned into shots", () => {
  const { t, sent } = tracker(full);
  t.handle({ type: "target_detected", code: "X", at: 0 });
  t.handle({ type: "trigger_pressed", at: 10 });
  t.handle({ type: "target_detected", code: "X", at: 5000 }); // outside window
  assert.deepEqual(sent.map((m) => m.type), ["fire"]);
});

test("a battery report does not discard an open shot; reading starts alone fire nothing", () => {
  const { t, sent } = tracker(full);
  t.handle({ type: "reading_start", at: 0 });
  assert.equal(sent.length, 0);
  t.handle({ type: "trigger_pressed", at: 0 });
  t.setCapabilities({ ...full }); // same capabilities, e.g. re-sent with a battery update
  t.handle({ type: "target_detected", code: "X", at: 100 });
  assert.deepEqual(sent.map((m) => m.type), ["fire", "target_detected"]);
});

test("a press-only scanner (no release) closes the shot after a decode", () => {
  const { t, sent } = tracker({ ...full, triggerRelease: false, scanFailed: false });
  t.setWindow(3000);
  t.handle({ type: "trigger_pressed", at: 0 });
  t.handle({ type: "target_detected", code: "X", at: 2500 }); // within a 3 s held-trigger window
  assert.deepEqual(sent.map((m) => m.type), ["fire", "target_detected", "shot_ended"]);
});

test("decode-only controller sends each decode as its own shot", () => {
  const { t, sent } = tracker({ ...full, triggerPress: false, triggerRelease: false, scanFailed: false });
  t.handle({ type: "trigger_pressed", at: 0 }); // ignored if ever emitted
  t.handle({ type: "target_detected", code: "A", at: 1 });
  t.handle({ type: "target_detected", code: "B", at: 2 });
  assert.deepEqual(sent.map((m) => (m as { shotId: string }).shotId), ["s1", "s2"]);
});

test("cue mapping", () => {
  const m = (x: object) => ({ v: 1, id: "i", ...x }) as ServerMessage;
  assert.equal(cueFor(m({ type: "shot_rejected", shotId: "s", reason: "no_ammo" })), "empty");
  assert.equal(cueFor(m({ type: "shot_result", shotId: "s", outcome: "eliminated" })), "elimination");
  assert.equal(cueFor(m({ type: "damage_received", fromPlayerId: "p", fromName: "A", zone: "front", damage: 1, health: 1, eliminated: false })), "damage");
});

test("full stack: simulated controller -> tracker -> GameClient -> server, with reconnect", async () => {
  const srv = startServer({ port: 0, adminToken: "t", tickMs: 20 });
  await new Promise((r) => srv.http.once("listening", r));
  const url = `ws://localhost:${(srv.http.address() as AddressInfo).port}/ws`;
  const session = srv.createSession({});
  try {
    const mk = async (name: string, vest: string) => {
      const client = new GameClient({ url, newId: randomUUID, heartbeatMs: 200, silenceMs: 2000 });
      const inbox: ServerMessage[] = [];
      client.onMessage((m) => inbox.push(m));
      const ctrl = new SimulatedController();
      const tr = new ShotTracker({ send: (b) => client.send(b), cue: () => {}, newId: randomUUID });
      tr.setCapabilities(ctrl.capabilities);
      ctrl.on((e) => tr.handle(e));
      client.onStatus((s) => {
        if (s !== "online") return tr.reset();
        client.send({ type: "controller_status", connected: true, capabilities: ctrl.capabilities });
        client.send({ type: "register_vest", vestId: vest });
        client.send({ type: "ready", ready: true });
      });
      await ctrl.connect();
      await client.join(session.code, name);
      return { client, ctrl, inbox };
    };
    const wait = async (pred: () => boolean) => {
      for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 20));
      assert.ok(pred());
    };
    const a = await mk("Alice", "01");
    const b = await mk("Bob", "02");
    await wait(() => session.playerState(b.client.playerId ?? "")?.ready === true);
    await wait(() => session.playerState(a.client.playerId ?? "")?.ready === true);
    session.start();

    a.ctrl.pressTrigger();
    a.ctrl.scan(vestCode("02", "front"));
    a.ctrl.releaseTrigger();
    await wait(() => b.inbox.some((m) => m.type === "damage_received"));

    // Drop Bob's socket; the client should reconnect and resume as the same player.
    const bobId = b.client.playerId!;
    (b.client as unknown as { ws: WebSocket }).ws.close();
    await wait(() => session.playerState(bobId)?.connected === false || b.client.status !== "online");
    await wait(() => b.client.status === "online" && session.playerState(bobId)?.controllerReady === true);
    assert.equal(b.client.playerId, bobId);
    assert.equal(session.playerState(bobId)?.health, 75);

    await a.client.leave();
    await b.client.leave();
  } finally {
    srv.close();
  }
});

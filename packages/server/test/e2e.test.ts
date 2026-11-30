import { test } from "node:test";
import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import { vestCode } from "@qrlt/protocol";
import { startServer } from "../src/server";
import { TestClient } from "../scripts/client";

test("two players over real WebSockets: join, shoot, damage, resume", async () => {
  const srv = startServer({ port: 0, adminToken: "secret", tickMs: 20 });
  await new Promise((r) => srv.http.once("listening", r));
  const port = (srv.http.address() as AddressInfo).port;
  const base = `http://localhost:${port}`;
  const wsUrl = `ws://localhost:${port}/ws`;
  const admin = { authorization: "Bearer secret", "content-type": "application/json" };

  try {
    assert.equal((await fetch(`${base}/api/sessions`, { method: "POST" })).status, 401);
    const created = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: admin, body: "{}" })).json();
    const code = created.code as string;

    const caps = { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "simulator" as const };
    const join = async (name: string, vest: string) => {
      const c = new TestClient(wsUrl);
      await c.open();
      c.send({ type: "join", sessionCode: code, displayName: name });
      const w = await c.waitFor("welcome");
      c.send({ type: "controller_status", connected: true, capabilities: caps });
      c.send({ type: "register_vest", vestId: vest });
      c.send({ type: "ready", ready: true });
      await c.waitFor("state", (m) => m.self.ready);
      return { c, w };
    };
    const a = await join("Alice", "01");
    const b = await join("Bob", "02");

    await fetch(`${base}/api/sessions/${code}/start`, { method: "POST", headers: admin, body: "{}" });
    await a.c.waitFor("game_event", (m) => m.event === "started");

    a.c.send({ type: "fire", shotId: "x1" });
    await a.c.waitFor("shot_accepted");
    a.c.send({ type: "target_detected", shotId: "x1", code: vestCode("02", "front") });
    assert.equal((await a.c.waitFor("shot_result")).outcome, "hit");
    assert.equal((await b.c.waitFor("damage_received")).health, 75);

    // Bob drops and resumes with his token
    b.c.close();
    const b2 = new TestClient(wsUrl);
    await b2.open();
    b2.send({ type: "join", sessionCode: code, displayName: "Bob", resumeToken: b.w.resumeToken });
    const w2 = await b2.waitFor("welcome");
    assert.equal(w2.resumed, true);
    assert.equal(w2.playerId, b.w.playerId);
    const st = await b2.waitFor("state");
    assert.equal(st.self.health, 75);

    const snap = await (await fetch(`${base}/api/sessions/${code}/snapshot`)).json();
    assert.equal(snap.status, "running");
    assert.equal(snap.scoreboard[0].displayName, "Alice");
    a.c.close();
    b2.close();
  } finally {
    srv.close();
  }
});

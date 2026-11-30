import { test } from "node:test";
import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import { appLinkFile, startServer } from "../src/server";
import { TestClient } from "../scripts/client";

test("admin API and pages", async () => {
  const srv = startServer({ port: 0, adminToken: "secret", tickMs: 20 });
  await new Promise((r) => srv.http.once("listening", r));
  const base = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
  const h = { authorization: "Bearer secret", "content-type": "application/json" };
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  try {
    for (const page of ["/admin", "/play", "/play/ABC123", "/display/ABC123", "/assets/style.css"]) {
      assert.equal((await fetch(base + page)).status, 200, page);
    }
    assert.equal((await fetch(base + "/assets/../src/server.ts")).status, 404);
    const sheet = await (await fetch(base + "/targets?vests=1-2&arena=AMMO1")).text();
    assert.equal((sheet.match(/<svg/g) ?? []).length, 5);

    assert.equal((await call("POST", "/api/sessions", { rules: { maxAmmo: 0 } })).status, 400);
    assert.equal((await call("POST", "/api/sessions", { rules: { nonsense: 1 } })).status, 400);
    const { body: created } = await call("POST", "/api/sessions", { rules: { maxAmmo: 6 } });
    const code = created.code;
    assert.equal((await call("GET", "/api/sessions")).body[0].code, code);

    // Join code: localhost is swapped for a network address phones can reach
    const info = await (await fetch(`${base}/join-info/${code}`)).json();
    assert.match(info.url, new RegExp(`^http://(?!localhost)[^/]+/join/${code}$`));
    const svg = await fetch(`${base}/join-info/${code}.svg`);
    assert.equal(svg.headers.get("content-type"), "image/svg+xml");
    assert.match(await svg.text(), /<svg/);
    assert.equal((await fetch(`${base}/join/${code}`)).status, 200);
    const proxied = await (await fetch(`${base}/join-info/${code}`, { headers: { "x-forwarded-proto": "https", "x-forwarded-host": "lasertag.example.org" } })).json();
    assert.equal(proxied.url, `https://lasertag.example.org/join/${code}`);

    const c = new TestClient(`${base.replace("http", "ws")}/ws`);
    await c.open();
    c.send({ type: "join", sessionCode: code, displayName: "Alice" });
    const w = await c.waitFor("welcome");

    const rules = await call("POST", `/api/sessions/${code}/rules`, { rules: { maxAmmo: 8, arenaTargets: { AMMO1: { effect: "ammo", amount: 8, cooldownMs: 30000 } } } });
    assert.equal(rules.body.rules.maxAmmo, 8);
    const detail = await call("GET", `/api/sessions/${code}`);
    assert.equal(detail.body.players[0].maxAmmo, 8);
    assert.equal(detail.body.rules.arenaTargets.AMMO1.amount, 8);

    assert.equal((await call("POST", `/api/sessions/${code}/remove`, { playerId: w.playerId })).body.ok, true);
    await new Promise<void>((r) => c.ws.once("close", () => r()));

    assert.equal((await call("DELETE", `/api/sessions/${code}`)).status, 200);
    assert.equal((await call("GET", `/api/sessions/${code}`)).status, 404);
  } finally {
    srv.close();
  }
});

test("app link files are published only when configured", async () => {
  assert.equal(appLinkFile("apple-app-site-association"), null);
  assert.equal(appLinkFile("assetlinks.json"), null);
  const aasa = appLinkFile("apple-app-site-association", { appleTeamId: "AB12CD34EF" }) as {
    applinks: { details: Array<{ appIDs: string[]; components: Array<Record<string, string>> }> };
  };
  assert.deepEqual(aasa.applinks.details[0]!.appIDs, ["AB12CD34EF.app.sigchi.lasqr"]);
  assert.equal(aasa.applinks.details[0]!.components[0]!["/"], "/join/*");

  const srv = startServer({ port: 0, adminToken: "x", appLinks: { androidCertSha256: ["AA:BB"] } });
  await new Promise((r) => srv.http.once("listening", r));
  const base = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
  try {
    const r = await fetch(`${base}/.well-known/assetlinks.json`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "application/json");
    const body = await r.json();
    assert.equal(body[0].target.package_name, "app.sigchi.lasqr");
    assert.equal((await fetch(`${base}/.well-known/apple-app-site-association`)).status, 404);
  } finally {
    srv.close();
  }
});

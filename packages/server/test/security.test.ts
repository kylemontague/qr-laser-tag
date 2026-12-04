import { test } from "node:test";
import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import WebSocket from "ws";
import { adminTokenFrom, fetchPublic, isPrivateAddress, RateLimiter } from "../src/security";
import { startServer } from "../src/server";
import { Booth, DEFAULT_BOOTH } from "../src/proceedings/booth";

test("referee tokens: empty gets a random one, placeholders are refused, short ones are flagged", () => {
  const gen = adminTokenFrom("");
  assert.ok(gen.generated && gen.token.length >= 24);
  assert.ok(adminTokenFrom("   ").generated);
  assert.throws(() => adminTokenFrom("change-me"), /placeholder/);
  assert.throws(() => adminTokenFrom("ChangeMe"), /placeholder/);
  assert.equal(adminTokenFrom("local").weak, true);
  assert.equal(adminTokenFrom("test-referee-token").weak, false);
});

test("private and local addresses are recognised", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.20", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "172.32.0.1", "151.101.1.1", "2606:4700::1111"]) assert.equal(isPrivateAddress(ip), false, ip);
});

test("programme fetches go to the public internet only", async () => {
  await assert.rejects(fetchPublic("http://example.org/feed.json"), /https/);
  await assert.rejects(fetchPublic("https://169.254.169.254/metadata"), /private or local/);
  await assert.rejects(fetchPublic("https://internal.example/feed.json", { lookup: async () => ["10.0.0.5"] }), /private or local/);
  await assert.rejects(fetchPublic("https://mixed.example/", { lookup: async () => ["93.184.216.34", "127.0.0.1"] }), /private or local/);
});

test("rate limiter allows a fixed number per window", () => {
  let t = 0;
  const r = new RateLimiter(3, 1000, () => t);
  assert.deepEqual([r.allow("a"), r.allow("a"), r.allow("a"), r.allow("a")], [true, true, true, false]);
  assert.equal(r.blocked("a"), true);
  assert.equal(r.allow("b"), true);
  t = 2000;
  assert.equal(r.allow("a"), true);
});

test("the queue has a ceiling", () => {
  const booth = new Booth({ ...DEFAULT_BOOTH }, {
    now: () => 1,
    createGame: () => { throw new Error("not needed"); },
    getGame: () => null,
    profileFor: (n) => n,
    changed: () => {},
  });
  let refused = 0;
  for (let i = 0; i < 700; i++) if ("error" in booth.signUp(`P${i}`, false, null)) refused++;
  assert.equal(refused, 100);
});

test("server: security headers, CSP, no cross-origin access, referee guessing limit, robust file serving", async () => {
  const srv = startServer({ port: 0, adminToken: "test-referee-token", tickMs: 50 });
  await new Promise((r) => srv.http.once("listening", r));
  const base = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
  try {
    const page = await fetch(`${base}/try`);
    const csp = page.headers.get("content-security-policy") ?? "";
    assert.match(csp, /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
    assert.match(csp, /frame-ancestors 'self'/);
    assert.match(csp, /object-src 'none'/);
    assert.equal(page.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");

    const api = await fetch(`${base}/api/events`, { headers: { authorization: "Bearer test-referee-token" } });
    assert.equal(api.status, 200);
    assert.equal(api.headers.get("access-control-allow-origin"), null);
    assert.equal(api.headers.get("cache-control"), "no-store");

    // Guessing the referee token: 20 wrong tries per address, then refused for a while
    const statuses: number[] = [];
    for (let i = 0; i < 22; i++) statuses.push((await fetch(`${base}/api/events`, { headers: { authorization: `Bearer wrong${i}` } })).status);
    assert.equal(statuses.filter((s) => s === 401).length, 20);
    assert.equal(statuses.at(-1), 429);

    // Asking for a directory is a 404, not a server error
    assert.equal((await fetch(`${base}/assets/.`)).status, 404);
    assert.equal((await fetch(`${base}/assets/..%2Fserver.ts`)).status, 404);
  } finally {
    srv.close();
  }
});

test("a WebSocket flooding messages is closed", async () => {
  const srv = startServer({ port: 0, adminToken: "test-referee-token", tickMs: 50 });
  await new Promise((r) => srv.http.once("listening", r));
  const port = (srv.http.address() as AddressInfo).port;
  try {
    const ws = new WebSocket(`ws://localhost:${port}/queue`);
    await new Promise((r) => ws.once("open", r));
    const closed = new Promise<number>((r) => ws.once("close", (code) => r(code)));
    for (let i = 0; i < 50; i++) ws.send(JSON.stringify({ type: "leave" }));
    assert.equal(await closed, 1008);
  } finally {
    srv.close();
  }
});

test("pages and scripts are cached by content: 304 when unchanged, long caching for hashed chunks", async () => {
  const srv = startServer({ port: 0, adminToken: "test-referee-token", tickMs: 50 });
  await new Promise((r) => srv.http.once("listening", r));
  const base = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
  try {
    const first = await fetch(`${base}/assets/play.js`);
    const etag = first.headers.get("etag");
    assert.ok(etag);
    assert.equal(first.headers.get("cache-control"), "no-cache");
    const again = await fetch(`${base}/assets/play.js`, { headers: { "if-none-match": etag! } });
    assert.equal(again.status, 304);
    const page = await fetch(`${base}/try`);
    assert.equal((await fetch(`${base}/try`, { headers: { "if-none-match": page.headers.get("etag")! } })).status, 304);
    const { readdirSync } = await import("node:fs");
    const chunk = readdirSync(new URL("../public/assets/", import.meta.url)).find((f) => /^chunk-.*\.js$/.test(f));
    if (chunk) assert.match((await fetch(`${base}/assets/${chunk}`)).headers.get("cache-control") ?? "", /immutable/);
  } finally {
    srv.close();
  }
});

test("the front page is the holding page, with its picture and the licence credit", async () => {
  const srv = startServer({ port: 0, adminToken: "test-referee-token", tickMs: 50 });
  await new Promise((r) => srv.http.once("listening", r));
  const base = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
    const html = await page.text();
    assert.match(html, /QR Laser Tag/);
    assert.match(html, /free software \(AGPL-3\.0\)/);
    assert.equal((await fetch(`${base}/assets/hero-1200.jpg`)).headers.get("content-type"), "image/jpeg");
  } finally {
    srv.close();
  }
});

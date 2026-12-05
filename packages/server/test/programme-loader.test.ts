import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ProgrammeLoader, ProgrammeLoadError, canonicalFeedUrl } from "../src/proceedings/programme-loader";
import type { fetchPublic } from "../src/security";

const LATEST = "https://feeds.example/data/chi2026/latest.json";
const REVISION = "https://feeds.example/data/chi2026/revisions/001.json";
const PROGRAMME = '{ "schemeVersion": 7, "title": "García 日本語" }\n';
const json = (value: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(value), init);
const version = (revision = 1, more: Record<string, unknown> = {}) => ({
  edition: "chi2026", revision, generated_at: "2026-12-04T10:00:00Z", latest_url: LATEST,
  revision_url: REVISION.replace("001", String(revision).padStart(3, "0")), ...more,
});
const hash = createHash("sha256").update(PROGRAMME).digest("hex");
function fake(handler: (url: string, init: Parameters<typeof fetchPublic>[1]) => Response | Promise<Response>): typeof fetchPublic {
  return async (url, init) => handler(url, init);
}

test("loader hashes exact received UTF-8 bytes and records feed metadata", async () => {
  const calls: string[] = [];
  const loader = new ProgrammeLoader({ now: () => 10_000, fetch: fake((url, init) => {
    calls.push(url);
    assert.ok(init?.signal);
    assert.ok(init?.maxBytes && init.maxBytes <= 60 * 1024 * 1024);
    return url.includes("version.json") ? json(version()) : new Response(PROGRAMME, { headers: { etag: '"one"' } });
  }) });
  const result = await loader.load(LATEST, { expectedEdition: "chi2026", expectVersion: true });
  assert.equal(result.status, "loaded");
  if (result.status !== "loaded") return;
  assert.deepEqual(result.raw, JSON.parse(PROGRAMME));
  assert.equal(new TextDecoder().decode(result.bytes), PROGRAMME);
  assert.equal(result.source.hash, hash);
  assert.equal(result.source.revision, 1);
  assert.equal(result.source.generatedAt, "2026-12-04T10:00:00Z");
  assert.equal(result.source.etag, '"one"');
  assert.equal(calls.length, 2);
  assert.match(calls[0]!, /version\.json\?t=10000$/);
});

test("same revision makes only a metadata request", async () => {
  const calls: string[] = [];
  const loader = new ProgrammeLoader({ fetch: fake((url) => { calls.push(url); return json(version()); }) });
  const result = await loader.load(LATEST, { known: { revision: 1, hash } });
  assert.equal(result.status, "unchanged");
  if (result.status === "unchanged") assert.equal(result.reason, "revision");
  assert.equal(calls.length, 1);
});

test("a newer revision with equal bytes updates the observed revision without publication", async () => {
  const loader = new ProgrammeLoader({ fetch: fake((url) => url.includes("version.json") ? json(version(2)) : new Response(PROGRAMME)) });
  const result = await loader.load(LATEST, { known: { revision: 1, hash, etag: '"old"' } });
  assert.equal(result.status, "unchanged");
  if (result.status !== "unchanged") return;
  assert.equal(result.reason, "hash");
  assert.equal(result.source.revision, 2);
  assert.equal(result.source.hash, hash);
  assert.equal(result.source.etag, null);
});

test("different event callers share metadata and immutable-body flights", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let meta = 0, bodies = 0;
  const loader = new ProgrammeLoader({ now: () => 1000, fetch: fake(async (url) => {
    if (url.includes("version.json")) { meta++; await gate; return json(version()); }
    bodies++; return new Response(PROGRAMME);
  }) });
  const a = loader.load(LATEST, { known: { revision: 1, hash, etag: '"old"' } });
  const b = loader.load(`${LATEST}?t=987`, { known: { etag: '"different"' } });
  const c = loader.load(`${LATEST}?_qrlt_ts=1`);
  release();
  const results = await Promise.all([a, b, c]);
  assert.equal(meta, 1);
  assert.equal(bodies, 1);
  assert.deepEqual(results.map((r) => r.status), ["unchanged", "loaded", "loaded"]);
});

test("metadata polling observes the shared 30-second boundary", async () => {
  let now = 0, meta = 0;
  const loader = new ProgrammeLoader({ now: () => now, fetch: fake((url) => {
    if (url.includes("version.json")) { meta++; return json(version()); }
    return new Response(PROGRAMME);
  }) });
  await loader.load(LATEST);
  now = 29_999;
  await loader.load(LATEST, { known: { revision: 1, hash } });
  assert.equal(meta, 1);
  now = 30_000;
  await loader.load(LATEST, { known: { revision: 1, hash } });
  assert.equal(meta, 2);
});

test("failed metadata polls use the same cooldown and do not fall back", async () => {
  let requests = 0;
  const loader = new ProgrammeLoader({ fetch: fake(() => { requests++; return json({ bad: true }); }) });
  await assert.rejects(loader.load(LATEST), /metadata/);
  await assert.rejects(loader.load(LATEST), /metadata/);
  assert.equal(requests, 1);
});

test("versionless latest feeds fall back only on genuine 404 or 410", async () => {
  for (const status of [404, 410]) {
    const calls: string[] = [];
    const loader = new ProgrammeLoader({ fetch: fake((url) => { calls.push(url); return url.includes("version.json") ? new Response(null, { status }) : new Response(PROGRAMME); }) });
    const result = await loader.load(LATEST);
    assert.equal(result.status, "loaded");
    assert.equal(calls.length, 2);
  }
  for (const status of [401, 429, 500]) {
    let requests = 0;
    const loader = new ProgrammeLoader({ fetch: fake(() => { requests++; return new Response(null, { status }); }) });
    await assert.rejects(loader.load(LATEST), /metadata answered/);
    assert.equal(requests, 1);
  }
});

test("known publisher feeds cannot silently become versionless", async () => {
  const loader = new ProgrammeLoader({ fetch: fake(() => new Response(null, { status: 404 })) });
  await assert.rejects(loader.load(LATEST, { expectVersion: true }), /did not provide version/);
});

test("a direct JSON source uses conditional requests and accepts 304", async () => {
  const loader = new ProgrammeLoader({ fetch: fake((url, init) => {
    assert.equal(url, "https://feeds.example/programme.json");
    assert.equal(new Headers(init?.headers).get("if-none-match"), '"known"');
    return new Response(null, { status: 304, headers: { etag: '"known"' } });
  }) });
  const result = await loader.load("https://feeds.example/programme.json", { known: { hash, etag: '"known"' } });
  assert.equal(result.status, "unchanged");
  if (result.status === "unchanged") {
    assert.equal(result.reason, "not-modified");
    assert.equal(result.source.hash, hash);
  }
});

test("private revision URLs, credential URLs, mismatched editions and regressed revisions fail closed", async () => {
  for (const patch of [
    { revision_url: "https://127.0.0.1/private" },
    { revision_url: "https://[::ffff:7f00:1]/private" },
    { revision_url: "https://staff:do-not-leak@feeds.example/private" },
    { revision_url: "http://feeds.example/private" },
    { latest_url: "https://127.0.0.1/private" },
    { edition: "chi2025" },
  ]) {
    let requests = 0;
    const loader = new ProgrammeLoader({ fetch: fake(() => { requests++; return json(version(1, patch)); }) });
    await assert.rejects(loader.load(LATEST, { expectedEdition: "chi2026" }), (error: unknown) => {
      assert.ok(error instanceof ProgrammeLoadError);
      assert.doesNotMatch(error.message, /do-not-leak/);
      return true;
    });
    assert.equal(requests, 1);
  }
  const loader = new ProgrammeLoader({ fetch: fake(() => json(version())) });
  await assert.rejects(loader.load(LATEST, { known: { revision: 2 } }), /backwards/);
});

test("body and metadata byte limits apply while reading chunked responses", async () => {
  const loader = new ProgrammeLoader({ maxProgrammeBytes: 8, fetch: fake(() => new Response(PROGRAMME)) });
  await assert.rejects(loader.load("https://feeds.example/programme.json"), /too large/);
  const meta = new ProgrammeLoader({ maxVersionBytes: 8, fetch: fake(() => json(version())) });
  await assert.rejects(meta.load(LATEST), /too large/);
});

test("invalid programme JSON is not retained as a successful import", async () => {
  const loader = new ProgrammeLoader({ fetch: fake(() => new Response("not JSON")) });
  await assert.rejects(loader.load("https://feeds.example/programme.json"), /valid UTF-8 JSON/);
});

test("bounded body cache evicts bytes without bypassing the metadata cooldown", async () => {
  let requests = 0;
  const loader = new ProgrammeLoader({ maxCacheBytes: 0, now: () => 100, fetch: fake((url) => {
    requests++; return url.includes("version.json") ? json(version()) : new Response(PROGRAMME);
  }) });
  await loader.load(LATEST);
  await loader.load(LATEST, { known: { revision: 1, hash } });
  assert.equal(requests, 2);
});

test("hung fetches time out and upstream error details are not disclosed", async () => {
  const loader = new ProgrammeLoader({ timeoutMs: 20, fetch: fake(() => new Promise<Response>(() => {})) });
  await assert.rejects(loader.load(LATEST), /timed out/);
  const failed = new ProgrammeLoader({ fetch: fake(() => { throw new Error("private-credential-request-details"); }) });
  await assert.rejects(failed.load(LATEST), (error: unknown) => {
    assert.ok(error instanceof ProgrammeLoadError);
    assert.doesNotMatch(error.message, /private-credential/);
    return true;
  });
});

test("caller cancellation does not abort another event's shared poll", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const loader = new ProgrammeLoader({ fetch: fake(async () => { await gate; return json(version()); }) });
  const controller = new AbortController();
  const a = loader.load(LATEST, { signal: controller.signal, known: { revision: 1, hash } });
  const b = loader.load(LATEST, { known: { revision: 1, hash } });
  controller.abort();
  await assert.rejects(a);
  release();
  assert.equal((await b).status, "unchanged");
});

test("canonical feed keys preserve real query parameters but omit poll nonces", () => {
  assert.equal(canonicalFeedUrl(`${LATEST}?b=2&t=9&a=1#old`), `${LATEST}?a=1&b=2`);
});

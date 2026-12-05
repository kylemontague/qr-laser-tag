import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { ProgrammeLoadOptions, ProgrammeLoadResult } from "../src/proceedings/programme-loader";
import { EventStore } from "../src/proceedings/events";
import { startServer } from "../src/server";

const RAW = JSON.parse(readFileSync(new URL("./fixtures/demo-programme.json", import.meta.url), "utf8"));
const FEED = "https://fixtures.example/current/latest.json";
const CHI = (year: number) => `https://chidigitalexperience.org/data/chi${year}/latest.json`;
function edition(venue: string, year: number) {
  const raw = structuredClone(RAW);
  raw.conference.shortName = venue; raw.conference.year = year; raw.conference.name = `${venue} ${year}`;
  return raw;
}
function result(url: string, raw: unknown, revision = 1): Extract<ProgrammeLoadResult, { status: "loaded" }> {
  const bytes = new TextEncoder().encode(JSON.stringify(raw));
  return { status: "loaded", raw, bytes, fromCache: false, source: {
    kind: "url", url, revision, generatedAt: "2027-05-10T07:00:00-04:00", edition: null,
    hash: createHash("sha256").update(bytes).digest("hex"), etag: `"revision-${revision}"`, revisionUrl: null, checkedAt: 0,
  } };
}
async function until(predicate: () => boolean, message: string) {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() >= deadline) assert.fail(message);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "qrlt-programme-workflow-"));
  let now = Date.parse("2027-05-10T11:30:00Z");
  const calls: Array<{ url: string; options: ProgrammeLoadOptions | undefined }> = [];
  const resources = new Map<string, { raw: unknown; revision: number }>();
  let active = 0, maximum = 0;
  const loader = { async load(url: string, options?: ProgrammeLoadOptions): Promise<ProgrammeLoadResult> {
    calls.push({ url, options }); active++; maximum = Math.max(maximum, active);
    try {
      await Promise.resolve();
      const fixture = resources.get(url);
      if (!fixture) throw new Error("The fixture feed is unavailable.");
      const loaded = result(url, fixture.raw, fixture.revision);
      if (options?.known?.revision === fixture.revision) return { status: "unchanged", reason: "revision", source: loaded.source, fromCache: false };
      return loaded;
    } finally { active--; }
  } };
  const options = { port: 0, adminToken: "workflow-referee", tickMs: 10, dataDir: dir, tryDemo: false, programmeLoader: loader, now: () => now };
  const srv = startServer(options);
  await new Promise((resolve) => srv.http.once("listening", resolve));
  const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  const ev = srv.events.create("Programme workflow test");
  const call = async (method: string, suffix: string, body?: unknown, raw?: string) => {
    const response = await fetch(`${base}/api/events/${ev.id}${suffix}`, {
      method, headers: { authorization: "Bearer workflow-referee", "content-type": "application/json" },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    return { status: response.status, body: await response.json() };
  };
  return { srv, ev, dir, call, resources, calls, get maximum() { return maximum; }, get now() { return now; }, setNow(value: number) { now = value; },
    close() { srv.close(); srv.events.flush(); rmSync(dir, { recursive: true, force: true }); } };
}

test("batch archive import is sequential and reports schema, duplicate, feed mismatch and partial failures", async () => {
  const h = await setup();
  try {
    const bad = "https://fixtures.example/bad.json", custom = "https://fixtures.example/cui.json", missing = "https://fixtures.example/missing.json";
    h.resources.set(CHI(2026), { raw: edition("CHI", 2026), revision: 1 });
    h.resources.set(bad, { raw: { ...edition("BAD", 2025), schemeVersion: 6 }, revision: 1 });
    h.resources.set(custom, { raw: edition("CUI", 2026), revision: 4 });
    h.resources.set(CHI(2025), { raw: edition("CHI", 2025), revision: 3 });
    h.resources.set(CHI(2024), { raw: edition("DEMO", 2027), revision: 1 });
    const batch = await h.call("POST", "/archive/batch", { urls: [CHI(2026), bad, CHI(2026), custom, missing, CHI(2025), CHI(2024)] });
    assert.equal(batch.status, 200);
    assert.deepEqual(batch.body.results.map((item: any) => item.status), ["imported", "skipped", "skipped", "imported", "failed", "imported", "skipped"]);
    assert.equal(h.maximum, 1, "Batch imports must not keep multiple programme downloads active.");
    assert.equal(h.calls.filter((call) => call.url === CHI(2026)).length, 1, "A known duplicate edition should not be downloaded again.");
    assert.equal(h.ev.archive.length, 3);
    for (const item of batch.body.results.filter((value: any) => value.status === "imported")) {
      assert.match(item.entry.source.hash, /^[a-f0-9]{64}$/);
      assert.ok(item.report.counts.people > 0);
      assert.ok(item.report.counts.contents > 0);
      assert.ok(Array.isArray(item.report.warnings));
    }
    assert.match(batch.body.results[1].reason, /schemeVersion 7/);
    assert.match(batch.body.results[6].reason, /selected feed edition/);
    const before = h.calls.length;
    assert.equal((await h.call("POST", "/archive/batch", { urls: Array.from({ length: 21 }, () => custom) })).status, 400);
    assert.equal(h.calls.length, before);
    const sandbox = await h.call("POST", "/archive/batch", { urls: ["https://chidigitalexperience.org/data/sandbox/latest.json?t=123"] });
    assert.equal(sandbox.body.results[0].status, "skipped");
    assert.equal(h.calls.length, before, "A live event must reject the known sandbox before a download.");
  } finally { h.close(); }
});

test("individual file imports hash original bytes and keep duplicate archive IDs stable", async () => {
  const h = await setup();
  try {
    const raw = `\n${JSON.stringify(edition("DIS", 2026), null, 2)}\n`;
    const imported = await h.call("POST", "/archive", undefined, raw);
    assert.equal(imported.status, 200);
    assert.equal(imported.body.status, "imported");
    assert.equal(imported.body.entry.source.hash, createHash("sha256").update(raw).digest("hex"));
    const repeated = await h.call("POST", "/archive", undefined, raw);
    assert.equal(repeated.body.status, "skipped");
    assert.equal(repeated.body.entry.id, imported.body.entry.id);
    assert.equal(h.ev.archive.length, 1);
    const report = new EventStore(h.dir).get(h.ev.id)!.archive[0]!.source.report;
    assert.ok(report && report.counts.people > 0);
  } finally { h.close(); }
});

test("archive replacement requires an explicit request and keeps the edition ID stable", async () => {
  const h = await setup();
  try {
    const initial = JSON.stringify(edition("DIS", 2026));
    const imported = await h.call("POST", "/archive", undefined, initial);
    const generation = h.ev.disclosureGeneration ?? 0;
    const replacement = structuredClone(edition("DIS", 2026));
    replacement.conference.name = "DIS 2026 revised";
    const skipped = await h.call("POST", "/archive", undefined, JSON.stringify(replacement));
    assert.equal(skipped.body.status, "skipped");
    const updated = await h.call("POST", "/archive?replace=true", undefined, JSON.stringify(replacement));
    assert.equal(updated.body.status, "imported");
    assert.equal(updated.body.entry.id, imported.body.entry.id);
    assert.equal(updated.body.entry.source.report.conference.name, "DIS 2026 revised");
    assert.equal(h.ev.disclosureGeneration, generation + 1);
  } finally { h.close(); }
});

test("pending-claim visibility is off by default and changing it advances disclosure generation", async () => {
  const h = await setup();
  try {
    assert.equal(h.ev.showClaimsBeforeVerification, undefined);
    const generation = h.ev.disclosureGeneration ?? 0;
    const result = await h.call("POST", "/disclosure", { showClaimsBeforeVerification: true });
    assert.equal(result.status, 200);
    assert.equal(result.body.showClaimsBeforeVerification, true);
    assert.equal(h.ev.disclosureGeneration, generation + 1);
    assert.equal((await h.call("POST", "/disclosure", { showClaimsBeforeVerification: "yes" })).status, 400);
  } finally { h.close(); }
});

test("refresh HTTP approval, game safety, persistence and rollback reconcile the selected claim", async () => {
  const h = await setup();
  try {
    h.resources.set(FEED, { raw: structuredClone(RAW), revision: 1 });
    assert.equal((await h.call("POST", "/programme/url", { url: FEED })).status, 200);
    const firstSnapshot = h.ev.source!.sourceSnapshotRef;
    assert.ok(firstSnapshot);
    const p = h.srv.events.upsertProfile(h.ev, null, { personId: null, displayName: "Owner", topic: null });
    h.srv.events.updateClaim(h.ev, p, { expectedRevision: 0, entries: [{ editionKey: "demo:2027", sourceSnapshotRef: firstSnapshot!, personId: 9001, contentIds: [900] }] });
    h.srv.events.decideClaim(h.ev, p, p.claim!.revision, "confirm", "fixture-staff");
    const settings = { enabled: true, mode: "manual", days: ["2027-05-10"], times: ["07:31"], quietIntervals: [{ start: h.now - 60 * 60_000, end: h.now + 4 * 60 * 60_000 }] };
    const preview = await h.call("POST", "/programme-refresh/preview", settings);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.plan.occurrences[0].dueAt, h.now + 60_000);
    assert.equal((await h.call("POST", "/programme-refresh/settings", settings)).status, 409);
    const approved = { ...settings, approvedPlanVersion: preview.body.plan.version, approvedSnapshotRef: preview.body.snapshotRef };
    assert.equal((await h.call("POST", "/programme-refresh/settings", approved)).status, 200);
    const persisted = new EventStore(h.dir).get(h.ev.id)!;
    assert.equal(persisted.refreshSettings?.approvedPlanVersion, preview.body.plan.version);
    assert.equal(persisted.refreshSettings?.approvedSnapshotRef, firstSnapshot);
    const game = h.srv.createSession({}, h.ev.id); game.start();
    const queued = await h.call("POST", "/programme-refresh/now", {});
    assert.equal(queued.status, 202);
    await until(() => h.ev.refreshState?.occurrences.some((entry) => entry.status === "deferred") === true, "A running game should defer the manual refresh.");
    assert.equal(h.calls.length, 1, "No refresh download may start while a game is active.");
    const next = structuredClone(RAW);
    next.contents[0].authors = next.contents[0].authors.filter((author: any) => author.personId !== 9001);
    h.resources.set(FEED, { raw: next, revision: 2 });
    game.end(); h.setNow(h.now + 2 * 60_000);
    await until(() => h.ev.source?.revision === 2, "The refresh should run after its retry and the game end.");
    await until(() => h.ev.refreshState?.logs.some((entry) => entry.result === "loaded" && entry.revision === 2) === true, "The refresh outcome must be logged.");
    assert.equal(h.ev.programmeVersion?.previous, firstSnapshot);
    assert.notEqual(h.ev.programmeVersion?.current, firstSnapshot);
    const changed = h.srv.events.profileByToken(p.token)!.profile;
    assert.equal(changed.claim?.state, "claimed");
    assert.ok(changed.claim!.unresolved.length > 0, "A lost authorship must not remain verified.");
    const second = h.ev.programmeVersion!.current;
    const blockingGame = h.srv.createSession({}, h.ev.id); blockingGame.start();
    assert.equal((await h.call("POST", "/programme-refresh/rollback", {})).status, 409);
    assert.equal(h.ev.programmeVersion!.current, second);
    blockingGame.end();
    assert.equal((await h.call("POST", "/programme-refresh/rollback", {})).status, 200);
    assert.equal(h.ev.source?.sourceSnapshotRef, firstSnapshot);
    assert.equal(h.ev.source?.revision, 1);
    const restored = h.srv.events.profileByToken(p.token)!.profile;
    assert.deepEqual(restored.claim?.unresolved, []);
    assert.equal(restored.claim?.state, "claimed", "Rollback must not silently recreate old verification.");
    const restarted = new EventStore(h.dir).get(h.ev.id)!;
    assert.equal(restarted.source?.sourceSnapshotRef, firstSnapshot);
    assert.equal(restarted.programmeVersion?.previous, second);
    assert.ok(restarted.refreshState?.logs.some((entry) => entry.result === "loaded" && entry.revision === 2));
  } finally { h.close(); }
});

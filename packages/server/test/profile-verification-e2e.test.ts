import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { vestCode, type ProfilePreferences } from "@qrlt/protocol";
import { startServer } from "../src/server";
import { ClaimError } from "../src/proceedings/claims";
import { TestClient } from "../scripts/client";

const DEMO = JSON.parse(readFileSync(new URL("./fixtures/demo-programme.json", import.meta.url), "utf8"));
const ADMIN = "integration-referee";
const STAFF = "integration-verifier";
const preferences: ProfilePreferences = { topic: null, customCalling: "", customLast: "", firstTime: false, championId: null };
const cleanCode = (code: string) => code.replace(/[\s-]/g, "");

async function setup() {
  const srv = startServer({ port: 0, adminToken: ADMIN, verifierTokens: { alice: STAFF }, tickMs: 20, dataDir: null, tryDemo: false });
  await new Promise((resolve) => srv.http.once("listening", resolve));
  const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  const ev = srv.events.create("Profile verification integration");
  srv.events.importProgramme(ev, structuredClone(DEMO), { kind: "file", url: null, revision: null });
  // Keep this suite strict while legacy tests move to explicit compatibility mode.
  ev.claimPolicyVersion = 1;
  const game = srv.createSession({ fireCooldownMs: 0, damage: { front: 1, back: 1 }, maxAmmo: 20 }, ev.id);
  const clients: TestClient[] = [];
  const call = async (method: string, path: string, body?: unknown, token?: string, verifier = false) => {
    const response = await fetch(base + path, {
      method, headers: { "content-type": "application/json", ...(token ? verifier ? { authorization: `Bearer ${token}` } : { "x-profile-token": token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const join = async (name: string, profileTokens?: string[]) => {
    const client = new TestClient(`${base.replace(/^http/, "ws")}/ws`);
    clients.push(client);
    await client.open();
    client.send({ type: "join", sessionCode: game.code, displayName: name, profileTokens });
    const welcome = await client.waitFor("welcome");
    const profile = await client.waitFor("profile");
    return { client, playerId: welcome.playerId, token: profile.token, profile: profile.profile };
  };
  const owner = await join("Owner");
  const endpoint = `/api/events/${ev.id}/profile`;
  const entry = (await call("GET", `/api/events/${ev.id}/people/entry?editionKey=demo%3A2027&personId=9001`)).body.entry;
  assert.ok(entry, "The full author entry must be available.");
  const select = (ids: number[], expectedRevision: number) => ({ expectedRevision, entries: [{
    editionKey: entry.editionKey, sourceSnapshotRef: entry.sourceSnapshotRef, personId: entry.personId, contentIds: ids,
  }] });
  const save = (ids: number[], expectedRevision: number, prefs = preferences, token = owner.token) => call("POST", endpoint, { claim: select(ids, expectedRevision), preferences: prefs }, token);
  const challenge = async () => {
    const response = await call("POST", `${endpoint}/verification`, {}, owner.token);
    assert.equal(response.status, 200);
    return { ...response.body, code: cleanCode(response.body.code) };
  };
  const decide = (code: string, revision: number, decision: "confirm" | "reject" = "confirm", reason?: string) =>
    call("POST", `/api/verify/${code}/decision`, { claimRevision: revision, decision, ...(reason ? { reason } : {}) }, STAFF, true);
  const stored = () => srv.events.profileByToken(owner.token)!.profile;
  return { srv, ev, game, call, join, owner, entry, endpoint, select, save, challenge, decide, stored,
    close() { for (const client of clients) client.close(); srv.close(); } };
}

test("profile verification HTTP flow isolates codes, validates revisions and records the staff principal", async () => {
  const h = await setup();
  try {
    const results = await h.call("GET", `/api/events/${h.ev.id}/people?format=candidates&q=alex`);
    assert.equal(results.status, 200);
    assert.ok(results.body.candidates.some((candidate: any) => candidate.entries.some((entry: any) => entry.personId === 9001)));
    assert.ok(h.entry.papers.some((paper: any) => paper.id === 901), "The detail endpoint must include the full paper list.");
    const saved = await h.save([900], h.owner.profile.claim?.revision ?? 0);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.profile.claim.state, "claimed");
    assert.deepEqual(saved.body.profile.claim.entries[0].contentIds, [900]);
    assert.equal(saved.headers.get("cache-control"), "no-store");
    const revision = saved.body.profile.claim.revision;
    const unchanged = structuredClone(h.stored());
    assert.equal((await h.save([902], revision, { ...preferences, topic: "must not leak into state" })).status, 400);
    assert.deepEqual(h.stored(), unchanged, "An invalid paper must not partly change preferences or the claim.");
    assert.equal((await h.save([901], revision - 1)).status, 409);
    assert.deepEqual(h.stored(), unchanged, "A stale draft must not mutate the profile.");

    const code = await h.challenge();
    assert.ok(code.expiresAt - Date.now() <= 10 * 60_000 && code.expiresAt - Date.now() > 590_000);
    for (let i = 0; i < 2; i++) {
      const preview = await h.call("GET", `/api/verify/${code.code}`, undefined, STAFF, true);
      assert.equal(preview.status, 200, "Preview must not consume the challenge.");
      assert.equal(preview.body.claimRevision, revision);
      assert.equal(preview.headers.get("cache-control"), "no-store");
      assert.doesNotMatch(JSON.stringify(preview.body), new RegExp(h.owner.token));
      assert.equal(preview.body.entries[0].papers.length, 1);
    }
    const impersonation = await h.call("POST", `/api/cards/${code.code}/redeem`, { purpose: "restore" });
    assert.equal(impersonation.status, 404);
    assert.equal(impersonation.body.profileToken, undefined);
    assert.equal((await h.call("GET", "/api/events", undefined, STAFF, true)).status, 401);
    assert.equal((await h.call("POST", "/api/sessions", { rules: {} }, STAFF, true)).status, 401);
    assert.equal((await h.decide(code.code, revision + 1)).status, 409);
    const decisions = await Promise.all([h.decide(code.code, revision), h.decide(code.code, revision)]);
    assert.deepEqual(decisions.map((decision) => decision.status).sort(), [200, 404]);
    assert.equal(h.stored().claim?.state, "verified");
    assert.equal(h.stored().claim?.verifiedBy, "alice");
    assert.equal((await h.call("GET", `/api/verify/${code.code}`, undefined, STAFF, true)).status, 404);

    const second = await h.save([900, 901], revision);
    assert.equal(second.body.profile.claim.state, "claimed");
    const oldCode = await h.challenge();
    const third = await h.save([901], second.body.profile.claim.revision);
    assert.equal(third.status, 200);
    assert.ok([404, 409].includes((await h.decide(oldCode.code, oldCode.claimRevision)).status));
    assert.equal(h.stored().claim?.state, "claimed");
    const rejectedCode = await h.challenge();
    assert.equal((await h.decide(rejectedCode.code, rejectedCode.claimRevision, "reject", "The badge does not match.")).status, 200);
    const privateProfile = await h.call("GET", h.endpoint, undefined, h.owner.token);
    assert.equal(privateProfile.body.profile.claim.state, "rejected");
    assert.equal(privateProfile.body.profile.claim.rejectionReason, "The badge does not match.");
  } finally { h.close(); }
});

test("the first verified author claim stays visible when a competing pending identity tries to confirm", async () => {
  const h = await setup();
  try {
    const second = await h.join("Contender");
    const secondToken = second.token;
    const firstSaved = await h.save([900], 0);
    const secondSaved = await h.call("POST", h.endpoint, { claim: h.select([900], 0), preferences }, secondToken);
    assert.equal(firstSaved.status, 200);
    assert.equal(secondSaved.status, 200);
    const firstRevision = firstSaved.body.profile.claim.revision;
    const firstCode = await h.challenge();
    assert.equal((await h.decide(firstCode.code, firstRevision)).status, 200);

    const secondCode = (await h.call("POST", `${h.endpoint}/verification`, {}, secondToken)).body;
    assert.equal((await h.decide(cleanCode(secondCode.code), secondSaved.body.profile.claim.revision)).status, 409);
    const first = h.stored();
    const contender = h.srv.events.profileByToken(secondToken)!.profile;
    assert.equal(first.claim?.state, "verified");
    assert.equal(contender.claim?.state, "claimed");
    assert.equal(contender.claim?.conflict, true);
    assert.equal(h.srv.events.authors.listConflicts().length, 1);
  } finally { h.close(); }
});

test("a failed profile association does not consume an author transfer code", async () => {
  const h = await setup();
  try {
    const target = await h.join("Target");
    const created = await h.call("POST", `${h.endpoint}/author`, {}, h.owner.token);
    assert.equal(created.status, 200);
    const authHeader = { "content-type": "application/json", "x-profile-token": h.owner.token, "x-author-token": created.body.credential };
    const base = `http://127.0.0.1:${(h.srv.http.address() as AddressInfo).port}`;
    const issuedResponse = await fetch(`${base}${h.endpoint}/author/transfer`, { method: "POST", headers: authHeader, body: "{}" });
    const issued = await issuedResponse.json();
    const store = h.srv.events as any;
    const associate = store.associateAuthor;
    store.associateAuthor = () => { throw new ClaimError("simulated_write_failure", "Simulated event write failure.", 500); };
    const failed = await h.call("POST", `${h.endpoint}/author/transfer-redeem`, { code: issued.code }, target.token);
    store.associateAuthor = associate;
    assert.ok(failed.status >= 500);
    assert.equal(h.srv.events.authors.authenticate(created.body.credential).id, created.body.identity.id);
    const retry = await h.call("POST", `${h.endpoint}/author/transfer-redeem`, { code: issued.code }, target.token);
    assert.equal(retry.status, 200);
    assert.notEqual(retry.body.credential, created.body.credential);
    assert.throws(() => h.srv.events.authors.authenticate(created.body.credential));
  } finally { h.close(); }
});

test("an owner credential cannot silently replace another profile's saved identity", async () => {
  const h = await setup();
  try {
    const target = await h.join("Target");
    const first = await h.call("POST", `${h.endpoint}/author`, {}, h.owner.token);
    const second = await h.call("POST", `${h.endpoint}/author`, {}, target.token);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    const response = await fetch(`http://127.0.0.1:${(h.srv.http.address() as AddressInfo).port}${h.endpoint}/author`, {
      method: "POST", headers: { "content-type": "application/json", "x-profile-token": target.token, "x-author-token": first.body.credential }, body: "{}",
    });
    assert.equal(response.status, 409);
    const detail = await h.call("GET", `${h.endpoint}/author`, undefined, target.token);
    assert.equal(detail.status, 401, "Owner details still require the target profile's own ownership credential.");
    const own = await fetch(`http://127.0.0.1:${(h.srv.http.address() as AddressInfo).port}${h.endpoint}/author`, { headers: { "x-profile-token": target.token, "x-author-token": second.body.credential } });
    assert.equal(own.status, 200);
  } finally { h.close(); }
});

test("loaner cards grant game access without permanent profile or author-edit authority", async () => {
  const h = await setup();
  try {
    const issued = await h.call("POST", `/api/events/${h.ev.id}/cards`, { kind: "card" }, h.owner.token);
    assert.equal(issued.status, 200);
    const redemption = await h.call("POST", `/api/cards/${cleanCode(issued.body.code)}/redeem`, { purpose: "loaner" });
    assert.equal(redemption.status, 200);
    const grant = redemption.body.profileToken;
    assert.match(grant, /^loan_/);
    assert.notEqual(grant, h.owner.token);
    assert.doesNotMatch(JSON.stringify(redemption.body), new RegExp(h.owner.token));
    const original = structuredClone(h.stored());
    for (const [method, path, body] of [
      ["GET", h.endpoint, undefined],
      ["POST", h.endpoint, { claim: h.select([900], 0), preferences }],
      ["POST", `${h.endpoint}/claim`, h.select([900], 0)],
      ["POST", `${h.endpoint}/verification`, {}],
      ["POST", `${h.endpoint}/author`, {}],
    ] as const) {
      const denied = await h.call(method, path, body, grant);
      assert.ok([401, 403, 404].includes(denied.status), `${method} ${path} must reject a loaner grant.`);
      assert.equal(denied.body.profileToken, undefined);
    }
    assert.deepEqual(h.stored(), original);
    const borrowed = await h.join("Booth device", [grant]);
    assert.equal(borrowed.token, grant);
    borrowed.client.send({ type: "profile_set", personId: null, topic: "loaner edit must fail" });
    const error = await borrowed.client.waitFor("error", (message) => message.code === "loaner_read_only");
    assert.equal(error.code, "loaner_read_only");
    assert.deepEqual(h.stored(), original);
    assert.equal((await h.call("POST", `/api/cards/${cleanCode(issued.body.code)}/redeem`, { purpose: "loaner" })).status, 404);
  } finally { h.close(); }
});

test("public live cards expose only verified paper choices and remove cached details after a claim changes", async () => {
  const h = await setup();
  try {
    const saved = await h.save([900], h.owner.profile.claim?.revision ?? 0);
    assert.equal(saved.status, 200);
    const attacker = await h.join("Attacker");
    const caps = { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "simulator" as const };
    for (const [player, vest] of [[h.owner, "01"], [attacker, "02"]] as const) {
      player.client.send({ type: "controller_status", connected: true, capabilities: caps });
      player.client.send({ type: "register_vest", vestId: vest });
      player.client.send({ type: "ready", ready: true });
      await player.client.waitFor("state", (message) => message.self.ready);
    }
    h.game.start();
    let shot = 0;
    const shoot = async () => {
      const id = `verification-hit-${shot++}`;
      attacker.client.send({ type: "fire", shotId: id });
      attacker.client.send({ type: "target_detected", shotId: id, code: vestCode("01", "front") });
      await attacker.client.waitFor("shot_result", (message) => message.shotId === id);
      return (await h.call("GET", `/api/sessions/${h.game.code}/feed?since=0`)).body;
    };
    const pending = await shoot();
    assert.equal(pending.cards.find((card: any) => card.kind === "hit")?.work, null);
    const code = await h.challenge();
    assert.equal((await h.decide(code.code, code.claimRevision)).status, 200);
    const verified = await shoot();
    const paperCards = verified.cards.filter((card: any) => card.kind === "hit" && card.work);
    assert.ok(paperCards.length > 0);
    assert.equal(paperCards.at(-1).work.title, h.ev.programme!.contents[900]!.title);
    assert.equal(paperCards.some((card: any) => card.work.title === h.ev.programme!.contents[901]!.title), false);
    const changed = await h.save([901], saved.body.profile.claim.revision);
    assert.equal(changed.body.profile.claim.state, "claimed");
    const redacted = await h.call("GET", `/api/sessions/${h.game.code}/feed?since=0`);
    assert.equal(redacted.body.cards.some((card: any) => card.work), false, "A cached verified card must not bypass the new claim state.");
    h.game.end();
    const ceremony = await h.call("GET", `/api/sessions/${h.game.code}/ceremony`);
    assert.equal(JSON.stringify(ceremony.body).includes(h.ev.programme!.contents[900]!.title), false);
    const history = await h.call("GET", `/api/events/${h.ev.id}/games/${h.game.code}`);
    assert.equal(history.status, 200);
    assert.equal(JSON.stringify(history.body).includes(h.ev.programme!.contents[900]!.title), false);
  } finally { h.close(); }
});

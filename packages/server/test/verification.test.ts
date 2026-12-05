import { test } from "node:test";
import assert from "node:assert/strict";
import { VerificationChallenges, VerificationError } from "../src/proceedings/verification";
import { VerifierAuth, VerifierAuthError } from "../src/proceedings/verifier-auth";
import { PlayerCards } from "../src/proceedings/cards";

const credentials = () => new VerifierAuth({ staff: { kyle: "test-kyle", alex: "test-alex" }, sharedToken: "test-shared" });
const principal = () => credentials().authenticate("Bearer test-kyle", "staff-ip");
const input = { eventId: "EV1234", profileId: "player-1", claimRevision: 2 };
const error = (status: number, code: string) => (value: unknown) => {
  assert.ok(value instanceof VerificationError || value instanceof VerifierAuthError);
  assert.equal(value.status, status);
  assert.equal(value.code, code);
  return true;
};

test("staff credentials return limited server-derived principals", () => {
  const auth = credentials();
  const kyle = auth.authenticate("Bearer test-kyle", "address");
  assert.equal(kyle.id, "kyle");
  assert.deepEqual(kyle.scopes, ["verify:preview", "verify:decide"]);
  assert.equal(Object.isFrozen(kyle), true);
  assert.equal(auth.authenticate("bearer test-alex", "address").id, "alex");
  assert.equal(auth.authenticate("Bearer test-shared", "address").id, "shared-verifier");
  assert.doesNotMatch(JSON.stringify(kyle), /test-kyle/);
  assert.throws(() => auth.authenticate("test-kyle", "address"), error(401, "unauthorised"));
  assert.throws(() => auth.authenticate("Bearer test-kyle trailing", "address"), error(401, "unauthorised"));
  assert.throws(() => new VerifierAuth({ staff: { a: "same", b: "same" } }), /different credential/);
  assert.throws(() => new VerifierAuth({ staff: { a: "" } }), /credential/);
});

test("twenty failed staff-token attempts block that address for the window", () => {
  let t = 0;
  const auth = new VerifierAuth({ staff: { kyle: "test-kyle" } }, () => t);
  for (let i = 0; i < 20; i++) assert.throws(() => auth.authenticate("Bearer wrong", "bad-address"), error(401, "unauthorised"));
  assert.throws(() => auth.authenticate("Bearer test-kyle", "bad-address"), error(429, "too_many_attempts"));
  assert.equal(auth.authenticate("Bearer test-kyle", "other-address").id, "kyle");
  t = 10 * 60_000 + 1;
  assert.equal(auth.authenticate("Bearer test-kyle", "bad-address").id, "kyle");
});

test("verification preview leaves a single-use code intact and returns no credentials", () => {
  const challenges = new VerificationChallenges(() => 100, { generateCode: () => "K7Q2MP" });
  const issued = challenges.issue(input);
  assert.equal(issued.expiresAt, 100 + 10 * 60_000);
  assert.deepEqual(challenges.preview("k7q-2mp", "staff"), issued);
  assert.deepEqual(challenges.preview(issued.code, "staff"), issued);
  const result = challenges.consume(issued.code, 2, principal(), (record) => ({ confirmed: record.profileId }));
  assert.deepEqual(result, { confirmed: "player-1" });
  assert.throws(() => challenges.preview(issued.code, "staff"), error(404, "bad_code"));
  assert.deepEqual(Object.keys(issued).sort(), ["claimRevision", "code", "eventId", "expiresAt", "profileId"]);
  assert.equal(new PlayerCards().take(issued.code), null, "player-card redemption has no access to verification codes");
});

test("expired challenges fail at exactly ten minutes", () => {
  let t = 0;
  const challenges = new VerificationChallenges(() => t);
  const issued = challenges.issue(input);
  t = issued.expiresAt - 1;
  assert.equal(challenges.preview(issued.code, "staff").profileId, input.profileId);
  t++;
  assert.throws(() => challenges.preview(issued.code, "staff"), error(404, "bad_code"));
});

test("stale, unauthorised and failed decisions do not consume a valid challenge", () => {
  const challenges = new VerificationChallenges();
  const issued = challenges.issue(input);
  let applied = 0;
  assert.throws(() => challenges.consume(issued.code, 1, principal(), () => applied++), error(409, "stale_claim"));
  assert.throws(() => challenges.consume(issued.code, 2, { id: "forged", scopes: ["verify:preview", "verify:decide"] }, () => applied++), error(401, "unauthorised"));
  assert.throws(() => challenges.consume(issued.code, 2, principal(), () => { throw new Error("disk write failed"); }), /disk write failed/);
  assert.equal(applied, 0);
  assert.equal(challenges.preview(issued.code, "staff").claimRevision, 2);
  challenges.consume(issued.code, 2, principal(), () => applied++);
  assert.equal(applied, 1);
});

test("only one decision can commit and reentrant attempts cannot replace its code", () => {
  const challenges = new VerificationChallenges();
  const issued = challenges.issue(input);
  const actor = principal();
  let commits = 0;
  challenges.consume(issued.code, 2, actor, () => {
    assert.throws(() => challenges.consume(issued.code, 2, actor, () => commits++), error(409, "decision_in_progress"));
    assert.throws(() => challenges.issue(input), error(409, "decision_in_progress"));
    commits++;
  });
  assert.equal(commits, 1);
  assert.throws(() => challenges.consume(issued.code, 2, actor, () => commits++), error(404, "bad_code"));
});

test("new issuance and changed claim revisions invalidate old profile challenges", () => {
  const challenges = new VerificationChallenges();
  const old = challenges.issue(input);
  const fresh = challenges.issue({ ...input, claimRevision: 3 });
  assert.throws(() => challenges.preview(old.code, "staff"), error(404, "bad_code"));
  assert.equal(challenges.invalidateProfile(input.eventId, input.profileId, 3), 0);
  assert.equal(challenges.preview(fresh.code, "staff").claimRevision, 3);
  assert.equal(challenges.invalidateProfile(input.eventId, input.profileId, 4), 1);
  assert.throws(() => challenges.preview(fresh.code, "staff"), error(404, "bad_code"));
});

test("issue and lookup quotas are bounded and independent", () => {
  let t = 0;
  const challenges = new VerificationChallenges(() => t, { maxChallenges: 2, issuePerProfile: 2 });
  const first = challenges.issue(input);
  const second = challenges.issue(input);
  assert.notEqual(first.code, second.code);
  assert.throws(() => challenges.issue(input), error(429, "too_many_codes"));
  challenges.issue({ ...input, profileId: "player-2" });
  assert.throws(() => challenges.issue({ ...input, profileId: "player-3" }), error(503, "verification_busy"));
  for (let i = 0; i < 30; i++) assert.equal(challenges.preview(second.code, "address").profileId, "player-1");
  assert.throws(() => challenges.preview(second.code, "address"), error(429, "too_many_attempts"));
  assert.equal(challenges.preview(second.code, "other-address").profileId, "player-1");
  t = 10 * 60_000 + 1;
  const next = challenges.issue({ ...input, profileId: "player-3" });
  assert.equal(challenges.preview(next.code, "address").profileId, "player-3");
});

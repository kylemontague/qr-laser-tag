import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ScannerPractice, type PracticeState } from "../src/index";

function harness(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const states: PracticeState[] = [];
  const practice = new ScannerPractice({ challenge: "QLT:P:this-phone", quietMs: 10, settleMs: 20, timeoutMs: 100, onChange: (s) => states.push(s) });
  const start = () => practice.handle({ type: "reading_start", at: 0 });
  const scan = (code = "QLT:P:this-phone") => practice.handle({ type: "target_detected", code, at: 0 });
  const phase = () => states.at(-1)!.phase;
  practice.start();
  t.mock.timers.tick(10);
  return { practice, start, scan, phase, states };
}

test("unique phone target plus one clean practice miss confirms pairing", (t) => {
  const h = harness(t);
  assert.equal(h.phase(), "target");
  h.start(); h.scan();
  assert.equal(h.phase(), "between");
  t.mock.timers.tick(10);
  assert.equal(h.phase(), "miss");
  h.start();
  assert.equal(h.phase(), "settle");
  t.mock.timers.tick(20);
  assert.equal(h.phase(), "passed");
});

test("another phone's target never confirms ownership", (t) => {
  const h = harness(t);
  h.start(); h.scan("QLT:P:another-phone");
  assert.equal(h.phase(), "target");
  t.mock.timers.tick(100);
  assert.equal(h.phase(), "failed");
});

test("decoding without reading-start reporting cannot enable missed shots", (t) => {
  const h = harness(t);
  h.scan(); t.mock.timers.tick(10); h.start(); t.mock.timers.tick(20);
  assert.equal(h.phase(), "failed");
});

test("missing trigger event on a miss fails instead of assuming the setting applied", (t) => {
  const h = harness(t);
  h.start(); h.scan(); t.mock.timers.tick(10); t.mock.timers.tick(100);
  assert.equal(h.phase(), "failed");
});

test("repeated starts and late decoded codes invalidate the practice miss", (t) => {
  const h = harness(t);
  h.start(); h.scan(); t.mock.timers.tick(10); h.start(); h.scan("unexpected");
  assert.equal(h.phase(), "failed");
  h.practice.start(); t.mock.timers.tick(10); h.start(); h.scan(); t.mock.timers.tick(10); h.start(); h.start();
  assert.equal(h.phase(), "failed");
});

test("disconnect and cancellation cannot later report success", (t) => {
  const h = harness(t);
  h.practice.handle({ type: "status", connected: false, ready: false, at: 0 });
  assert.equal(h.phase(), "failed");
  h.practice.start();
  const count = h.states.length;
  h.practice.cancel(); t.mock.timers.tick(1000);
  assert.equal(h.states.length, count);
});

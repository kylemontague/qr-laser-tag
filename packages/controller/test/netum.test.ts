import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NETUM, buildResearchCommand } from "arcade-controller-kit";
import {
  BleLink,
  ControllerEvent,
  GattScannerController,
  ReadingStartVerifier,
  VerifyState,
  netumNt1228blProfile,
} from "../src/index";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const hex = (h: string) => Uint8Array.from(h.split(" ").map((x) => parseInt(x, 16)));

function fakeNetum() {
  let onData: ((b: Uint8Array) => void) | null = null;
  const writes: string[] = [];
  const link: BleLink = {
    async connect() {},
    async disconnect() {},
    async discover() {
      return [
        { service: NETUM.service, uuid: NETUM.notify, notify: true, indicate: false, write: false, writeWithoutResponse: false },
        { service: NETUM.service, uuid: NETUM.write, notify: false, indicate: false, write: true, writeWithoutResponse: true },
      ];
    },
    async subscribe(_s, _c, cb) {
      onData = cb;
      return () => {};
    },
    async write(_s, _c, bytes) {
      writes.push([...bytes].map((b) => b.toString(16).padStart(2, "0")).join(" "));
      if (Buffer.from(bytes).equals(Buffer.from(buildResearchCommand("module").bytes))) onData?.(new TextEncoder().encode("NT212X\r"));
    },
    onDisconnected: () => () => {},
  };
  return { link, writes, rx: (bytes: Uint8Array) => onData!(bytes) };
}

async function connected() {
  const f = fakeNetum();
  const c = new GattScannerController(f.link, netumNt1228blProfile);
  const events: ControllerEvent[] = [];
  c.on((e) => events.push(e));
  await c.connect();
  return { ...f, c, events };
}

test("replaying the real trigger capture gives the documented counts per phase", async () => {
  const { rx, events } = await connected();
  const cap = fixture("netum-c212-trigger-events.json");
  const perPhase: Record<string, { starts: number; scans: string[] }> = {};
  for (const r of cap.records) {
    if (r.kind !== "RX") continue;
    const before = events.length;
    rx(Uint8Array.from(r.data.bytes));
    await new Promise((res) => setTimeout(res, 80)); // let any idle flush run
    const p = (perPhase[r.step] ??= { starts: 0, scans: [] });
    for (const e of events.slice(before)) {
      if (e.type === "reading_start") p.starts++;
      if (e.type === "target_detected") p.scans.push(e.code);
    }
  }
  // From the kit's TRIGGER_EVENT_FINDINGS.md table
  assert.equal(perPhase["off-success"]?.scans.length, 5);
  assert.equal(perPhase["off-success"]?.starts, 0);
  assert.equal(perPhase["on-taps"]?.starts, 5);
  assert.equal(perPhase["on-taps"]?.scans.length ?? 0, 0);
  assert.equal(perPhase["on-hold"]?.starts, 1);
  assert.equal(perPhase["on-success"]?.starts, 5);
  assert.equal(perPhase["on-success"]?.scans.length, 5);
  assert.ok(perPhase["on-success"]!.scans.every((s) => s === "TRIGTEST:SUCCESS"));
  // No trigger presses until verified
  assert.equal(events.filter((e) => e.type === "trigger_pressed").length, 0);
});

test("command replies and acknowledgements never become targets", async () => {
  const { rx, events } = await connected();
  const cap = fixture("netum-c212-command-settings.json");
  for (const t of cap.transactions) for (const r of t.rx ?? []) rx(hex(r.hex));
  await new Promise((res) => setTimeout(res, 80));
  assert.equal(events.filter((e) => e.type === "target_detected").length, 0);
  const battery = events.find((e) => e.type === "status" && e.battery !== undefined);
  assert.equal(battery && "battery" in battery ? battery.battery : null, 55);
});

test("commands match the bytes captured from the real scanner", async () => {
  const { c, writes } = await connected();
  const cap = fixture("netum-c212-command-settings.json");
  const tx = (name: string) => cap.transactions.find((t: { command: string }) => t.command === name).txHex.toLowerCase();
  assert.equal(await c.send({ name: "sound", enabled: false }), "unverified");
  assert.equal(writes.at(-1), tx("volumeMute"));
  await c.send({ name: "sound", enabled: true });
  assert.equal(writes.at(-1), tx("volumeHigh"));
});

test("after verification, each reading start is also a trigger press", async () => {
  const { rx, c, events, writes } = await connected();
  assert.equal(await c.enterManualMode(), true);
  assert.match(writes.at(-1)!, /^02 /); // framed %SCMD#00#
  const start = hex("05 f6 00 00 02 ff 03");

  const states: VerifyState[] = [];
  const v = new ReadingStartVerifier({ quietMs: 50, timeoutMs: 1000, settleMs: 50, onChange: (s) => states.push(s) });
  c.on((e) => v.handle(e));
  v.start();
  await new Promise((r) => setTimeout(r, 80));
  for (let i = 0; i < 5; i++) rx(start);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(states.at(-1)?.phase, "passed");

  c.setReadingStartIsTrigger(true);
  assert.equal(c.capabilities.triggerPress, true);
  // Split across two notifications, as BLE may deliver it
  rx(start.slice(0, 3));
  rx(start.slice(3));
  assert.equal(events.filter((e) => e.type === "trigger_pressed").length, 1);
  assert.equal(c.capabilities.triggerRelease, false); // never invented
});

test("verification fails on events while idle, decodes, or too few pulls", async () => {
  const run = async (script: (rx: (b: Uint8Array) => void) => Promise<void>) => {
    const { rx, c } = await connected();
    let last: VerifyState | null = null;
    const v = new ReadingStartVerifier({ quietMs: 50, timeoutMs: 200, settleMs: 30, onChange: (s) => (last = s) });
    c.on((e) => v.handle(e));
    v.start();
    await script(rx);
    await new Promise((r) => setTimeout(r, 300));
    return last as VerifyState | null;
  };
  const start = hex("05 f6 00 00 02 ff 03");
  assert.equal((await run(async (rx) => rx(start)))?.phase, "failed"); // event during quiet
  assert.equal(
    (await run(async (rx) => {
      await new Promise((r) => setTimeout(r, 70));
      rx(new TextEncoder().encode("QLT:V:01:F\r"));
    }))?.phase,
    "failed",
  );
  assert.equal(
    (await run(async (rx) => {
      await new Promise((r) => setTimeout(r, 70));
      rx(start);
      rx(start);
    }))?.phase,
    "failed",
  );
});

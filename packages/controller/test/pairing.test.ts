import { test } from "node:test";
import assert from "node:assert/strict";
import { NETUM, buildResearchCommand } from "arcade-controller-kit";
import { GattScannerController, netumNt1228blProfile, validateNetumConnection, type BleLink } from "../src/index";

function fake({ wrong = false, noReply = false, failPowerOff = false, failRestore = false, holdMute = Promise.resolve() } = {}) {
  let receive = (_: Uint8Array) => {};
  const writes: string[] = [];
  let disconnected = 0;
  const text = (b: Uint8Array) => Buffer.from(b).toString("hex");
  const link: BleLink = {
    async connect() {},
    async discover() { return wrong ? [] : [
      { service: NETUM.service, uuid: NETUM.notify, notify: true, indicate: false, write: false, writeWithoutResponse: false },
      { service: NETUM.service, uuid: NETUM.write, notify: false, indicate: false, write: true, writeWithoutResponse: true },
    ]; },
    async disconnect() { disconnected++; },
    async subscribe(_s, _c, cb) { receive = cb; return () => {}; },
    async write(_s, _c, bytes) {
      writes.push(text(bytes));
      if (text(bytes) === text(buildResearchCommand("module").bytes) && !noReply) {
        receive(new TextEncoder().encode("NT2")); receive(new TextEncoder().encode("12X\r"));
      }
      if (failPowerOff && text(bytes) === text(buildResearchCommand("powerOff").bytes)) throw new Error("lost connection");
      if (failRestore && text(bytes) === text(buildResearchCommand("volumeHigh").bytes)) throw new Error("volume write failed");
      if (text(bytes) === text(buildResearchCommand("volumeMute").bytes)) await holdMute;
    },
    onDisconnected: () => () => {},
  };
  return { link, writes, disconnected: () => disconnected, hex: (name: Parameters<typeof buildResearchCommand>[0], params?: Record<string, unknown>) => text(buildResearchCommand(name, params).bytes) };
}

test("Netum GATT signature and a split hardware-module reply are both required", async () => {
  const supported = fake(); await validateNetumConnection(supported.link);
  const wrong = fake({ wrong: true });
  await assert.rejects(validateNetumConnection(wrong.link), /Not a compatible/);
  assert.equal(wrong.writes.length, 0);
  const silent = fake({ noReply: true });
  await assert.rejects(validateNetumConnection(silent.link, 20), /did not identify/);
  assert.deepEqual(silent.writes, [silent.hex("module")]);
});

test("identification uses SDK loud volume, three beeps and a bounded scan, then restores held mode", async () => {
  const f = fake();
  const c = new GattScannerController(f.link, { ...netumNt1228blProfile, identifyCommands: netumNt1228blProfile.identifyCommands!.map((s) => ({ ...s, waitMs: 0 })) });
  await c.connect(); await c.identify();
  assert.deepEqual(f.writes.slice(1), [f.hex("volumeHigh"), f.hex("beep"), f.hex("beep"), f.hex("beep"), f.hex("sdkHost"), f.hex("triggerScan", { seconds: 3 }), f.hex("sdkHeld")]);
  assert.equal(c.capabilities.triggerPress, false);
  await c.disconnect();
});

test("cancelled identification restores settings before releasing the connection", async () => {
  const f = fake(); const signal = new AbortController();
  const c = new GattScannerController(f.link, { ...netumNt1228blProfile, identifyCommands: [{ bytes: buildResearchCommand("sdkHost").bytes, waitMs: 10000 }] });
  await c.connect(); const identifying = c.identify(signal.signal);
  await new Promise((r) => setImmediate(r)); signal.abort();
  const rejected = assert.rejects(identifying, /cancelled/);
  await c.release(false); await rejected;
  assert.equal(f.disconnected(), 1);
  assert.deepEqual(f.writes.slice(-2), [f.hex("sdkHeld"), f.hex("volumeHigh")]);
});

test("power-off errors never retain a controller connection", async () => {
  const f = fake({ failPowerOff: true }); const c = new GattScannerController(f.link, netumNt1228blProfile);
  await c.connect();
  assert.equal(await c.release(true), "failed");
  assert.deepEqual(f.writes.slice(-2), [f.hex("volumeHigh"), f.hex("powerOff")]);
  assert.equal(f.disconnected(), 1); assert.equal(c.isConnected(), false);
});

test("a paired controller stays muted despite remote beep or unmute requests", async () => {
  const f = fake(); const c = new GattScannerController(f.link, netumNt1228blProfile);
  await c.connect(); await c.prepareForPlay();
  assert.deepEqual(f.writes.slice(-3), [f.hex("sdkHeld"), f.hex("volumeMute"), f.hex("disableSleep")]);
  const before = f.writes.length;
  assert.equal(await c.send({ name: "beep", pattern: "hit" }), "unsupported");
  assert.equal(await c.send({ name: "sound", enabled: true }), "unsupported");
  assert.equal(f.writes.length, before);
  await c.release(false);
  assert.equal(f.writes.at(-1), f.hex("volumeHigh"));
  assert.equal(f.writes.includes(f.hex("powerOff")), false);
  assert.equal(f.disconnected(), 1);
});

test("release restores high volume before power-off, once only", async () => {
  const f = fake(); const c = new GattScannerController(f.link, netumNt1228blProfile);
  await c.connect(); await c.prepareForPlay();
  assert.equal(await c.release(true), "unverified");
  assert.deepEqual(f.writes.slice(-2), [f.hex("volumeHigh"), f.hex("powerOff")]);
  assert.equal(f.writes.filter((w) => w === f.hex("volumeHigh")).length, 1);
  assert.equal(f.disconnected(), 1);
});

test("failed volume restoration still attempts power-off and disconnects", async () => {
  const f = fake({ failRestore: true }); const c = new GattScannerController(f.link, netumNt1228blProfile);
  await c.connect(); await c.prepareForPlay();
  assert.equal(await c.release(true), "failed");
  assert.deepEqual(f.writes.slice(-2), [f.hex("volumeHigh"), f.hex("powerOff")]);
  assert.equal(f.disconnected(), 1);
});

test("ordinary disconnect restores the scanner volume and always closes the link", async () => {
  const f = fake({ failRestore: true }); const c = new GattScannerController(f.link, netumNt1228blProfile);
  await c.connect(); await c.prepareForPlay();
  await assert.rejects(c.disconnect(), /volume write failed/);
  assert.equal(f.disconnected(), 1); assert.equal(c.isConnected(), false);
});

test("release waits for an in-flight mute, then restores high volume last", async () => {
  let finishMute;
  const holdMute = new Promise<void>((resolve) => { finishMute = resolve; });
  const f = fake({ holdMute }); const c = new GattScannerController(f.link, netumNt1228blProfile);
  await c.connect();
  const preparing = c.prepareForPlay();
  await new Promise((r) => setImmediate(r));
  const releasing = c.release(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(f.writes.includes(f.hex("volumeHigh")), false);
  finishMute!();
  await preparing; await releasing;
  assert.deepEqual(f.writes.slice(-2), [f.hex("volumeHigh"), f.hex("powerOff")]);
  assert.equal(f.disconnected(), 1);
});

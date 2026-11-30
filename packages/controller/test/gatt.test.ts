import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BleLink,
  ControllerEvent,
  GattCharacteristicInfo,
  GattScannerController,
  nordicUartTextProfile,
  pickSerialChannel,
  ScannerProfile,
} from "../src/index";

/** A profile with no known UUIDs, so the channel must be discovered. */
const autoProfile: ScannerProfile = {
  ...nordicUartTextProfile,
  serviceUuid: undefined,
  notifyCharUuid: undefined,
  writeCharUuid: undefined,
};

const sig = (x: string) => `0000${x}-0000-1000-8000-00805f9b34fb`;
const ch = (service: string, uuid: string, p: Partial<GattCharacteristicInfo>): GattCharacteristicInfo => ({
  service, uuid, notify: false, indicate: false, write: false, writeWithoutResponse: false, ...p,
});

/** A scanner exposing HID, battery and an FFE0 serial service, like many low-cost modules. */
function fakeScanner() {
  let onData: ((b: Uint8Array) => void) | null = null;
  const subscribed: string[] = [];
  const link: BleLink = {
    async connect() {},
    async disconnect() {},
    async discover() {
      return [
        ch(sig("180f"), sig("2a19"), { notify: true }),
        ch(sig("1812"), sig("2a4d"), { notify: true }),
        ch(sig("ffe0"), sig("ffe1"), { notify: true, writeWithoutResponse: true }),
      ];
    },
    async subscribe(service, characteristic, cb) {
      subscribed.push(`${service}/${characteristic}`);
      onData = cb;
      return () => {};
    },
    async write() {},
    onDisconnected: () => () => {},
  };
  return { link, subscribed, notify: (s: string) => onData!(new TextEncoder().encode(s)) };
}

test("pickSerialChannel skips standard services and prefers known UART services", () => {
  const picked = pickSerialChannel([
    ch(sig("180f"), sig("2a19"), { notify: true }),
    ch("12345678-0000-0000-0000-000000000000", "aaaa", { notify: true }),
    ch(sig("ffe0"), sig("ffe1"), { notify: true }),
    ch(sig("ffe0"), sig("ffe2"), { write: true }),
  ]);
  assert.deepEqual(picked, { service: sig("ffe0"), notify: sig("ffe1"), write: sig("ffe2") });
  assert.equal(pickSerialChannel([ch(sig("1812"), sig("2a4d"), { notify: true })]), null);
});

test("a profile without UUIDs auto-discovers the channel and reassembles fragmented codes", async () => {
  const f = fakeScanner();
  const c = new GattScannerController(f.link, autoProfile);
  const events: ControllerEvent[] = [];
  c.on((e) => events.push(e));
  await c.connect();
  assert.deepEqual(f.subscribed, [`${sig("ffe0")}/${sig("ffe1")}`]);

  f.notify("QLT:V:0");
  f.notify("2:F\r\n");
  f.notify("QLT:T:AMMO1"); // no terminator: emitted after the idle gap
  await new Promise((r) => setTimeout(r, 100));
  const codes = events.filter((e) => e.type === "target_detected").map((e) => (e as { code: string }).code);
  assert.deepEqual(codes, ["QLT:V:02:F", "QLT:T:AMMO1"]);
  assert.equal(await c.send({ name: "beep", pattern: "hit" }), "unsupported");
  await c.disconnect();
});

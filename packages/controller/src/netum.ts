import {
  NETUM,
  buildResearchCommand,
  createNetumStreamRouter,
  parseNetumReply,
} from "arcade-controller-kit";
import type { ControllerEvent } from "./types";
import type { Decoder, ScannerProfile } from "./gatt";
import { validateNetumConnection } from "./netumIdentity";

/**
 * NETUM NT-1228BL over BLE, using Arcade Controller Kit's verified protocol:
 * FFF0 service, FFF1 notifications, FFF2 writes, CR-terminated ASCII scans,
 * the SSI reading-start packet (05 F6 00 00 02 FF 03), framed command replies,
 * and framed ASCII commands.
 *
 * This module only reuses the kit's transport-independent pieces, so the
 * same protocol code runs over Web Bluetooth (in the kit) and over
 * react-native-ble-plx (in the app).
 */

/** Reply prefixes the kit reserves; never treated as gameplay barcodes. */
const RESERVED = ["BAT_VOL=", "am01NT_", "jam01NT_", "Sleeptime=", "NT212"];

function createNetumDecoder(): Decoder {
  let out: ControllerEvent[] = [];
  let text = "";
  const td = new TextDecoder();

  const line = (raw: string, at: number) => {
    const value = raw.replace(/[\x00-\x1f\x7f]/g, "").trim();
    if (!value) return;
    const reply = parseNetumReply(value);
    if (reply?.kind === "battery" && typeof reply.value === "object" && "percent" in reply.value) {
      out.push({ type: "status", connected: true, ready: true, battery: reply.value.percent, at });
      return;
    }
    if (reply || RESERVED.some((p) => value.startsWith(p))) return;
    out.push({ type: "target_detected", code: value, at });
  };

  let now = 0;
  const router = createNetumStreamRouter({
    onScanStart: () => out.push({ type: "reading_start", at: now }),
    onFrame: () => {
      /* framed command replies: not gameplay input */
    },
    onData: ({ bytes }) => {
      text += td.decode(bytes, { stream: true });
      let i: number;
      while ((i = text.search(/[\r\n]/)) >= 0) {
        line(text.slice(0, i), now);
        text = text.slice(i + 1);
      }
      if (text.length > 1024) text = "";
    },
  });

  return {
    push(bytes, at) {
      now = at;
      out = [];
      router.push({ bytes, time: at, text: "", characteristic: NETUM.notify });
      return out;
    },
    flush(at) {
      // The tested configuration terminates scans with CR. Emit a stray
      // unterminated value only after an idle gap, as a safety net.
      out = [];
      const pending = text;
      text = "";
      if (pending) line(pending, at);
      return out;
    },
  };
}

const cmd = (name: Parameters<typeof buildResearchCommand>[0], params?: Record<string, unknown>) =>
  buildResearchCommand(name, params).bytes;

export const netumNt1228blProfile: ScannerProfile = {
  name: "Netum NT-1228BL",
  serviceUuid: NETUM.service,
  notifyCharUuid: NETUM.notify,
  writeCharUuid: NETUM.write,
  advertisedServices: [NETUM.service],
  nameHint: /netum|nt-?1228|barcode|scanner/i,
  // Starts as hits-only. setReadingStartIsTrigger(true) after verification.
  capabilities: {
    triggerPress: false,
    triggerRelease: false,
    scanFailed: false,
    commands: ["sound", "scanMode", "beep"],
    source: "scanner",
  },
  createDecoder: createNetumDecoder,
  encodeCommand(c) {
    switch (c.name) {
      case "sound":
        return cmd(c.enabled ? "volumeHigh" : "volumeMute");
      case "scanMode":
        return cmd(c.mode === "trigger" ? "sdkHeld" : "sdkContinuous");
      case "beep":
        // The kit treats only the default beep as a known cue.
        return cmd("beep");
      default:
        return null;
    }
  },
  // Writes are confirmed by the BLE stack, not by the scanner applying them.
  commandsAcknowledged: false,
  manualModeCommands: [cmd("sdkHeld")],
  validateConnection: validateNetumConnection,
  identifyCommands: [
    { bytes: cmd("volumeHigh") },
    { bytes: cmd("beep"), waitMs: 220 },
    { bytes: cmd("beep"), waitMs: 220 },
    { bytes: cmd("beep"), waitMs: 220 },
    { bytes: cmd("sdkHost") },
    { bytes: cmd("triggerScan", { seconds: 3 }), waitMs: 3200 },
  ],
  playCommands: [cmd("sdkHeld"), cmd("volumeMute"), cmd("disableSleep")],
  releaseCommands: [cmd("volumeHigh")],
  powerOffCommand: cmd("powerOff"),
};

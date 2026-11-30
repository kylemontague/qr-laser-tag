import { ControllerEvent } from "./types";
import { Decoder, ScannerProfile } from "./gatt";
import { netumNt1228blProfile } from "./netum";

export { netumNt1228blProfile };

/**
 * Accumulates bytes and splits on CR/LF, since notifications can fragment a
 * code. If no terminator arrives, flush() emits whatever is buffered after a
 * short idle gap, which covers scanners configured with no suffix.
 */
export function lineDecoder(onLine: (line: string, now: number) => ControllerEvent[]) {
  return (): Decoder => {
    let buffer = "";
    const td = new TextDecoder();
    return {
      push(bytes, now) {
        buffer += td.decode(bytes, { stream: true });
        const out: ControllerEvent[] = [];
        let idx: number;
        while ((idx = buffer.search(/[\r\n]/)) >= 0) {
          const line = clean(buffer.slice(0, idx));
          buffer = buffer.slice(idx + 1);
          if (line) out.push(...onLine(line, now));
        }
        if (buffer.length > 256) buffer = ""; // guard against garbage
        return out;
      },
      flush(now) {
        const line = clean(buffer);
        buffer = "";
        return line ? onLine(line, now) : [];
      },
    };
  };
}

/** Strip control characters (some scanners add STX/ETX or tabs). */
function clean(s: string) {
  return s.replace(/[\x00-\x1f\x7f]/g, "").trim();
}

/**
 * Generic "BLE serial" scanner using the Nordic UART Service. Decode-only.
 */
export const nordicUartTextProfile: ScannerProfile = {
  name: "BLE serial scanner (Nordic UART)",
  serviceUuid: "6E400001-B5A3-F393-E0A9-E50E24DCCA9E",
  notifyCharUuid: "6E400003-B5A3-F393-E0A9-E50E24DCCA9E",
  writeCharUuid: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E",
  advertisedServices: ["6E400001-B5A3-F393-E0A9-E50E24DCCA9E"],
  capabilities: {
    triggerPress: false,
    triggerRelease: false,
    scanFailed: false,
    commands: [],
    source: "scanner",
  },
  createDecoder: lineDecoder((line, at) => [{ type: "target_detected", code: line, at }]),
  commandsAcknowledged: false,
};

/**
 * Template for a scanner that reports trigger activity. Replace the UUIDs
 * and the message prefixes with the values from your scanner's documentation
 * (or from Arcade Controller Kit). Prefixes here are placeholders, not a
 * real manufacturer protocol.
 */
export const triggerAwareTemplateProfile: ScannerProfile = {
  name: "Trigger-aware scanner (template)",
  serviceUuid: "00000000-0000-0000-0000-000000000000",
  notifyCharUuid: "00000000-0000-0000-0000-000000000001",
  writeCharUuid: "00000000-0000-0000-0000-000000000002",
  advertisedServices: ["00000000-0000-0000-0000-000000000000"],
  capabilities: {
    triggerPress: true,
    triggerRelease: true,
    scanFailed: true,
    commands: ["sound", "beep"],
    source: "scanner",
  },
  createDecoder: lineDecoder((line, at) => {
    if (line === "#TRIG:DOWN") return [{ type: "trigger_pressed", at }];
    if (line === "#TRIG:UP") return [{ type: "trigger_released", at }];
    if (line === "#NOREAD") return [{ type: "scan_failed", at }];
    if (line.startsWith("#DATA:")) return [{ type: "target_detected", code: line.slice(6), at }];
    return [];
  }),
  encodeCommand(cmd) {
    const te = new TextEncoder();
    if (cmd.name === "sound") return te.encode(cmd.enabled ? "#SOUND:ON\r" : "#SOUND:OFF\r");
    if (cmd.name === "beep") return te.encode(`#BEEP:${cmd.pattern.toUpperCase()}\r`);
    return null;
  },
  commandsAcknowledged: false,
};

export const SCANNER_PROFILES: ScannerProfile[] = [
  netumNt1228blProfile,
  nordicUartTextProfile,
  triggerAwareTemplateProfile,
];

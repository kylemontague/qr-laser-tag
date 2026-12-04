import {
  Capabilities,
  CommandResult,
  Controller,
  ControllerCommand,
  ControllerEvent,
  Emitter,
  Listener,
} from "./types";

/**
 * Minimal BLE operations the adapter needs. The mobile app implements this
 * with react-native-ble-plx; tests can implement it with a fake. Keeping
 * the BLE library out of this package keeps it platform-independent.
 */
export interface GattCharacteristicInfo {
  service: string;
  uuid: string;
  notify: boolean;
  indicate: boolean;
  write: boolean;
  writeWithoutResponse: boolean;
}

export interface BleLink {
  connect(): Promise<void>;
  /** List all characteristics after connecting (for auto-discovery and the inspector). */
  discover(): Promise<GattCharacteristicInfo[]>;
  disconnect(): Promise<void>;
  /** Subscribe to notifications. Returns an unsubscribe function. */
  subscribe(service: string, characteristic: string, onData: (bytes: Uint8Array) => void): Promise<() => void>;
  write(service: string, characteristic: string, bytes: Uint8Array, withResponse: boolean): Promise<void>;
  onDisconnected(cb: () => void): () => void;
}

/**
 * Everything device-specific about a scanner lives in a profile.
 * Fill one in from the vendor's BLE documentation (or from Arcade
 * Controller Kit) for each supported scanner model.
 */
export interface ScannerProfile {
  name: string;
  /** Known service. Omit to auto-discover a vendor serial service after connecting. */
  serviceUuid?: string;
  /** Characteristic the scanner notifies events/decodes on. Omit to auto-discover. */
  notifyCharUuid?: string;
  /** Characteristic that accepts commands, if any. */
  writeCharUuid?: string;
  /** Services to filter the BLE scan by. Omit to list all named devices. */
  advertisedServices?: string[];
  /** Device names matching this are listed first. */
  nameHint?: RegExp;
  capabilities: Capabilities;
  /** Turn raw notification bytes into logical events. May be stateful (buffering). */
  createDecoder(): Decoder;
  /** Encode a command, or return null if unsupported. */
  encodeCommand?(cmd: ControllerCommand): Uint8Array | null;
  /** True only if a successful write with response means the device applied it. */
  commandsAcknowledged: boolean;
  /**
   * Commands to send to enter the mode where reading starts mean trigger
   * pulls (e.g. NETUM held mode). Sent only when the player asks for it.
   */
  manualModeCommands?: Uint8Array[];
  /** Verify model-specific channels/replies before sending settings or cues. */
  validateConnection?: (link: BleLink) => Promise<void>;
  identifyCommands?: Array<{ bytes: Uint8Array; waitMs?: number }>;
  powerOffCommand?: Uint8Array;
  playCommands?: Uint8Array[];
  releaseCommands?: Uint8Array[];
}

export interface Decoder {
  push(bytes: Uint8Array, now: number): ControllerEvent[];
  /** Called after a short idle gap, for scanners that send no terminator. */
  flush(now: number): ControllerEvent[];
}

/** Idle time after the last notification before an unterminated code is emitted. */
const FLUSH_AFTER_MS = 60;

const SIG_BASE = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/i;
/** Standard services that are never the scanner's data channel. */
const STANDARD = new Set(["1800", "1801", "180a", "180f", "1812"]);
/** Vendor serial services seen on low-cost BLE modules, in order of preference. */
const KNOWN_SERIAL = [
  "6e400001-b5a3-f393-e0a9-e50e24dcca9e", // Nordic UART
  "49535343-fe7d-4ae5-8fa9-9fafd205e455", // Microchip/ISSC transparent UART
  "0000ffe0-0000-1000-8000-00805f9b34fb", // HM-10 style
  "0000fff0-0000-1000-8000-00805f9b34fb",
  "0000ff00-0000-1000-8000-00805f9b34fb",
];

/**
 * Choose the characteristic a serial-style scanner sends decodes on:
 * a notifying characteristic in a non-standard service, preferring known
 * vendor UART services. Returns the write characteristic in the same service too.
 */
export function pickSerialChannel(chars: GattCharacteristicInfo[]) {
  const norm = (u: string) => u.toLowerCase();
  const isStandard = (svc: string) => {
    const m = SIG_BASE.exec(svc);
    return m ? STANDARD.has(m[1]!.toLowerCase()) : false;
  };
  const candidates = chars.filter((c) => (c.notify || c.indicate) && !isStandard(c.service));
  if (!candidates.length) return null;
  const rank = (c: GattCharacteristicInfo) => {
    const i = KNOWN_SERIAL.indexOf(norm(c.service));
    return i === -1 ? KNOWN_SERIAL.length : i;
  };
  const best = [...candidates].sort((a, b) => rank(a) - rank(b))[0]!;
  const write = chars.find((c) => norm(c.service) === norm(best.service) && (c.write || c.writeWithoutResponse));
  return { service: best.service, notify: best.uuid, write: write?.uuid };
}

export class GattScannerController implements Controller {
  readonly name: string;
  private caps: Capabilities;
  private emitter = new Emitter();
  private connected = false;
  private cleanups: Array<() => void> = [];

  constructor(private link: BleLink, private profile: ScannerProfile) {
    this.name = profile.name;
    this.caps = profile.capabilities;
  }

  get capabilities(): Capabilities {
    return this.caps;
  }

  /**
   * Called once the player has verified that reading starts are trigger
   * pulls on this connection. From then on each reading start is also
   * reported as a trigger press. Never set this without verification.
   */
  setReadingStartIsTrigger(verified: boolean) {
    this.caps = { ...this.caps, triggerPress: verified };
    this.emitter.emit({ type: "status", connected: this.connected, ready: this.connected, at: Date.now() });
  }

  get supportsManualMode(): boolean {
    return !!this.profile.manualModeCommands?.length;
  }

  /** Put the scanner into the mode where reading starts follow the trigger. */
  async enterManualMode(): Promise<boolean> {
    const cmds = this.profile.manualModeCommands;
    if (!cmds?.length || !this.service || !this.writeChar) return false;
    for (const bytes of cmds) await this.writeCommand(bytes, this.profile.commandsAcknowledged);
    return true;
  }

  private service: string | null = null;
  private writeChar: string | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private identification: Promise<void> | null = null;
  private releasePrepared = false;
  private playing = false;
  private releasing = false;
  private preparing: Promise<void> | null = null;
  private writes = Promise.resolve();

  private writeCommand(bytes: Uint8Array, withResponse = false): Promise<void> {
    const write = this.writes.catch(() => undefined).then(() => {
      if (!this.connected || !this.service || !this.writeChar) throw new Error("Controller is disconnected");
      return this.link.write(this.service, this.writeChar, bytes, withResponse);
    });
    this.writes = write;
    return write;
  }

  async connect() {
    this.releasePrepared = false;
    this.playing = false;
    this.releasing = false;
    await this.link.connect();
    await this.profile.validateConnection?.(this.link);
    let { serviceUuid, notifyCharUuid, writeCharUuid } = this.profile;
    if (!serviceUuid || !notifyCharUuid) {
      const picked = pickSerialChannel(await this.link.discover());
      if (!picked) {
        await this.link.disconnect();
        throw new Error("No serial data channel found. Is the scanner in BLE mode?");
      }
      serviceUuid = picked.service;
      notifyCharUuid = picked.notify;
      writeCharUuid = writeCharUuid ?? picked.write;
    }
    this.service = serviceUuid;
    this.writeChar = writeCharUuid ?? null;

    const decoder = this.profile.createDecoder();
    const emitAll = (events: ControllerEvent[]) =>
      events.forEach((e) => {
        this.emitter.emit(e);
        if (e.type === "reading_start" && this.caps.triggerPress) {
          this.emitter.emit({ type: "trigger_pressed", at: e.at });
        }
      });
    const unsub = await this.link.subscribe(serviceUuid, notifyCharUuid, (bytes) => {
      emitAll(decoder.push(bytes, Date.now()));
      if (this.flushTimer) clearTimeout(this.flushTimer);
      this.flushTimer = setTimeout(() => emitAll(decoder.flush(Date.now())), FLUSH_AFTER_MS);
    });
    this.cleanups.push(unsub);
    this.cleanups.push(() => {
      if (this.flushTimer) clearTimeout(this.flushTimer);
    });
    this.cleanups.push(
      this.link.onDisconnected(() => {
        this.connected = false;
        // Verification holds for one connection only, as the kit recommends.
        this.caps = this.profile.capabilities;
        this.emitter.emit({ type: "status", connected: false, ready: false, at: Date.now() });
      }),
    );
    this.connected = true;
    this.emitter.emit({ type: "status", connected: true, ready: true, at: Date.now() });
  }

  async disconnect() {
    this.releasing = true;
    await this.identification?.catch(() => undefined);
    await this.preparing?.catch(() => undefined);
    try { await this.prepareForRelease(); }
    finally {
      this.cleanups.forEach((c) => c());
      this.cleanups = [];
      await this.writes.catch(() => undefined);
      try { await this.link.disconnect(); }
      finally {
        this.connected = false;
        this.playing = false;
        this.caps = this.profile.capabilities;
      }
    }
  }

  isConnected() {
    return this.connected;
  }

  /** Local onboarding only: these commands cannot be requested by the server. */
  identify(signal?: AbortSignal): Promise<void> {
    if (this.releasing) return Promise.reject(new Error("Controller is being released"));
    if (this.identification) return this.identification;
    const operation = this.runIdentification(signal);
    this.identification = operation;
    return operation.finally(() => { if (this.identification === operation) this.identification = null; });
  }

  private async runIdentification(signal?: AbortSignal) {
    if (!this.service || !this.writeChar) throw new Error("Controller is disconnected");
    try {
      for (const step of this.profile.identifyCommands ?? []) {
        if (signal?.aborted || !this.connected) throw new Error("Controller identification cancelled");
        await this.writeCommand(step.bytes);
        if (signal?.aborted) throw new Error("Controller identification cancelled");
        if (step.waitMs) await new Promise<void>((resolve, reject) => {
          const cancel = () => { clearTimeout(timer); reject(new Error("Controller identification cancelled")); };
          const timer = setTimeout(() => { signal?.removeEventListener("abort", cancel); resolve(); }, step.waitMs);
          signal?.addEventListener("abort", cancel, { once: true });
        });
      }
    } finally {
      // A timed host scan must never leave the physical trigger in host mode.
      if (this.connected) {
        await this.enterManualMode();
      }
    }
  }

  prepareForPlay(): Promise<void> {
    if (this.releasing) return Promise.reject(new Error("Controller is being released"));
    if (this.preparing) return this.preparing;
    const operation = this.configureForPlay();
    this.preparing = operation;
    return operation.finally(() => { if (this.preparing === operation) this.preparing = null; });
  }

  private async configureForPlay() {
    if (!this.service || !this.writeChar || !this.connected) throw new Error("Controller is disconnected");
    this.playing = true;
    for (const bytes of this.profile.playCommands ?? []) await this.writeCommand(bytes);
  }

  private async prepareForRelease() {
    if (this.releasePrepared || !this.connected || !this.service || !this.writeChar) return;
    this.releasePrepared = true;
    this.playing = false;
    for (const bytes of this.profile.releaseCommands ?? []) await this.writeCommand(bytes);
  }

  /** Always release the GATT connection, even if power-off is not acknowledged. */
  async release(powerOff = false): Promise<CommandResult> {
    this.releasing = true;
    await this.identification?.catch(() => undefined);
    await this.preparing?.catch(() => undefined);
    let result: CommandResult = "unsupported";
    let restorationFailed = false;
    try { await this.prepareForRelease(); } catch { restorationFailed = true; }
    try {
      if (powerOff && this.profile.powerOffCommand && this.connected && this.service && this.writeChar) {
        await this.writeCommand(this.profile.powerOffCommand);
        result = "unverified";
      }
    } catch { result = "failed"; }
    finally { await this.disconnect(); }
    return restorationFailed ? "failed" : result;
  }

  async send(cmd: ControllerCommand): Promise<CommandResult> {
    if (this.releasing) return "unsupported";
    // Gameplay audio belongs to the phones. A remote cue/setting must not
    // accidentally unmute a paired scanner or issue a custom beep.
    if (this.playing && (cmd.name === "beep" || (cmd.name === "sound" && cmd.enabled))) return "unsupported";
    const { encodeCommand, commandsAcknowledged, capabilities } = this.profile;
    if (!capabilities.commands.includes(cmd.name) || !this.service || !this.writeChar || !encodeCommand)
      return "unsupported";
    const bytes = encodeCommand(cmd);
    if (!bytes) return "unsupported";
    try {
      await this.writeCommand(bytes, commandsAcknowledged);
      return commandsAcknowledged ? "confirmed" : "unverified";
    } catch {
      return "failed";
    }
  }

  on(l: Listener) {
    return this.emitter.on(l);
  }
}

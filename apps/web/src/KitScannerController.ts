import { createControllerKit, createDelimitedDecoder, type ControllerKit } from "arcade-controller-kit";
import { Capabilities, CommandResult, Controller, ControllerCommand, Emitter, Listener } from "@qrlt/controller";

/**
 * A NETUM scanner connected through Arcade Controller Kit's own Web
 * Bluetooth adapter (Chrome and Edge on Android and desktop). The kit
 * handles discovery, the stream router and commands; this class maps its
 * events onto the game's controller events.
 *
 *   kit "scanstart" -> reading_start (and trigger_pressed once verified)
 *   kit "scan"      -> target_detected
 *
 * Like the kit, it never claims a trigger release or failed read.
 */
export class KitScannerController implements Controller {
  readonly name = "Netum scanner (Bluetooth)";
  readonly supportsManualMode = true;
  private caps: Capabilities = {
    triggerPress: false,
    triggerRelease: false,
    scanFailed: false,
    commands: ["sound", "scanMode", "beep"],
    source: "scanner",
  };
  private emitter = new Emitter();
  private kit: ControllerKit;
  private offs: Array<() => void> = [];

  constructor() {
    this.kit = createControllerKit({
      required: ["scanner"],
      optional: [],
      delivery: "events",
      scannerDecoder: createDelimitedDecoder({ delimiter: "\r" }), // verified for the NT-1228BL
    });
  }

  static available() {
    return typeof navigator !== "undefined" && "bluetooth" in navigator && window.isSecureContext;
  }

  get capabilities() {
    return this.caps;
  }

  /** Must be called from a user gesture: the browser shows its device chooser. */
  async connect() {
    this.offs.push(
      this.kit.on("scan", ({ value }) => this.emitter.emit({ type: "target_detected", code: value, at: Date.now() })),
      this.kit.on("scanstart", () => {
        const at = Date.now();
        this.emitter.emit({ type: "reading_start", at });
        if (this.caps.triggerPress) this.emitter.emit({ type: "trigger_pressed", at });
      }),
      this.kit.on("status", (st) => {
        if (!st.scanner.connected) {
          this.caps = { ...this.caps, triggerPress: false }; // re-verify after reconnecting
          this.emitter.emit({ type: "status", connected: false, ready: false, at: Date.now() });
        }
      }),
    );
    await this.kit.connectScanner({ discovery: "fff0" });
    this.kit.resume();
    this.emitter.emit({ type: "status", connected: true, ready: true, at: Date.now() });
  }

  async disconnect() {
    this.offs.forEach((o) => o());
    this.offs = [];
    await this.kit.destroy();
    this.emitter.emit({ type: "status", connected: false, ready: false, at: Date.now() });
  }

  isConnected() {
    return this.kit.getState().scanner.connected;
  }

  async enterManualMode() {
    await this.kit.commands.setScanMode("held");
    return true;
  }

  setReadingStartIsTrigger(verified: boolean) {
    this.caps = { ...this.caps, triggerPress: verified };
    this.emitter.emit({ type: "status", connected: this.isConnected(), ready: this.isConnected(), at: Date.now() });
  }

  async send(cmd: ControllerCommand): Promise<CommandResult> {
    try {
      if (cmd.name === "sound") await this.kit.commands.setVolume(cmd.enabled ? "medium" : "mute");
      else if (cmd.name === "scanMode") await this.kit.commands.setScanMode(cmd.mode === "trigger" ? "held" : "continuous");
      else if (cmd.name === "beep") await this.kit.commands.beep();
      else return "unsupported";
      return "unverified"; // the kit reports effectConfirmed: false
    } catch {
      return "failed";
    }
  }

  on(l: Listener) {
    return this.emitter.on(l);
  }
}

import { Capabilities, CommandResult, Controller, ControllerCommand, Emitter, Listener } from "./types";

/**
 * On-screen controller for development and for players without a scanner.
 * It reports full capabilities so the whole protocol can be exercised
 * (including misses) before real hardware is available.
 */
export class SimulatedController implements Controller {
  readonly name = "Simulator";
  readonly capabilities: Capabilities = {
    triggerPress: true,
    triggerRelease: true,
    scanFailed: true,
    commands: ["sound", "scanMode", "beep"],
    source: "simulator",
  };
  private emitter = new Emitter();
  private connected = false;

  async connect() {
    this.connected = true;
    this.emitter.emit({ type: "status", connected: true, ready: true, at: Date.now() });
  }
  async disconnect() {
    this.connected = false;
    this.emitter.emit({ type: "status", connected: false, ready: false, at: Date.now() });
  }
  isConnected() {
    return this.connected;
  }
  async send(_cmd: ControllerCommand): Promise<CommandResult> {
    return "confirmed";
  }
  on(l: Listener) {
    return this.emitter.on(l);
  }

  // Driven by UI buttons
  pressTrigger() {
    this.emitter.emit({ type: "trigger_pressed", at: Date.now() });
  }
  releaseTrigger() {
    this.emitter.emit({ type: "trigger_released", at: Date.now() });
  }
  scan(code: string) {
    this.emitter.emit({ type: "target_detected", code, at: Date.now() });
  }
  scanFailed() {
    this.emitter.emit({ type: "scan_failed", at: Date.now() });
  }
}

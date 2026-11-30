/**
 * Controller abstraction (the role the spec gives to Arcade Controller Kit).
 *
 * Game code only ever sees these logical events and commands. Each piece of
 * hardware gets an adapter that translates its own messages into them.
 * If Arcade Controller Kit already exists, wrap it to satisfy `Controller`
 * and nothing else in the app needs to change.
 */

export type ControllerEvent =
  | { type: "trigger_pressed"; at: number }
  | { type: "trigger_released"; at: number }
  | { type: "target_detected"; code: string; at: number }
  | { type: "scan_failed"; at: number }
  /**
   * The scanner began a reading cycle (Arcade Controller Kit "scanstart").
   * Emitted with or without a decode. It becomes a trigger press only after
   * the scanner has been verified in manual held-trigger mode.
   */
  | { type: "reading_start"; at: number }
  | { type: "status"; connected: boolean; ready: boolean; battery?: number; at: number };

export interface Capabilities {
  triggerPress: boolean;
  triggerRelease: boolean;
  scanFailed: boolean;
  /** Commands this controller accepts. Unlisted commands are unsupported. */
  commands: ControllerCommandName[];
  source: "scanner" | "camera" | "simulator";
}

export type ControllerCommandName = "sound" | "scanMode" | "beep" | "illumination";

export type ControllerCommand =
  | { name: "sound"; enabled: boolean }
  | { name: "scanMode"; mode: "trigger" | "continuous" }
  | { name: "beep"; pattern: "hit" | "miss" | "empty" | "damage" }
  | { name: "illumination"; enabled: boolean };

/**
 * "confirmed": the device acknowledged the command.
 * "unverified": sent, but the device gives no acknowledgement. Never report
 *               this as confirmed.
 */
export type CommandResult = "confirmed" | "unverified" | "unsupported" | "failed";

export type Listener = (e: ControllerEvent) => void;

export interface Controller {
  readonly name: string;
  readonly capabilities: Capabilities;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  send(cmd: ControllerCommand): Promise<CommandResult>;
  /** Returns an unsubscribe function. */
  on(listener: Listener): () => void;
}

/** Small helper so adapters don't each reimplement listener bookkeeping. */
export class Emitter {
  private listeners = new Set<Listener>();
  on(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  emit(e: ControllerEvent): void {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch (err) {
        console.warn("controller listener failed", err);
      }
    }
  }
}

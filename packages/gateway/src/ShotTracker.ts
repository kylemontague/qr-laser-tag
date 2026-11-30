import type { ClientMessageBody } from "@qrlt/protocol";
import type { Capabilities, ControllerEvent } from "@qrlt/controller";

/**
 * Turns logical controller events into protocol messages.
 *
 * Rules (from the spec):
 * - A trigger press starts a shot with a fresh shot ID and sends "fire".
 * - A decode within the window is attached to that shot. The gateway does
 *   not wait for the server's acknowledgement; the server correlates by ID.
 * - Release does not cancel a decode already in flight.
 * - A trigger-capable controller's decode with no open shot is ignored:
 *   we never invent trigger events.
 * - A decode-only controller (no trigger events) sends the decode as its
 *   own shot, which the server records as "implicit".
 */

export type LocalCue = "fire" | "scan";

export interface ShotTrackerOptions {
  send: (body: ClientMessageBody) => void;
  /** Immediate, provisional feedback. The server confirms what actually happened. */
  cue: (c: LocalCue) => void;
  newId: () => string;
  /** Should match the server's shot window. */
  windowMs?: number;
}

interface OpenShot {
  shotId: string;
  pressedAt: number;
  targetSent: boolean;
  ended: boolean;
}

export class ShotTracker {
  private caps: Capabilities | null = null;
  private current: OpenShot | null = null;
  private windowMs: number;

  constructor(private opts: ShotTrackerOptions) {
    this.windowMs = opts.windowMs ?? 1500;
  }

  /** Only a real change of capabilities discards the open shot. */
  setCapabilities(caps: Capabilities | null) {
    if (JSON.stringify(caps) === JSON.stringify(this.caps)) return;
    this.caps = caps;
    this.current = null;
  }

  /** Keep in step with the server's shotWindowMs rule. */
  setWindow(ms: number) {
    this.windowMs = ms;
  }

  /** Call when the game connection drops: open shots must not be replayed later. */
  reset() {
    this.current = null;
  }

  handle(e: ControllerEvent) {
    if (!this.caps) return;
    switch (e.type) {
      case "trigger_pressed": {
        if (!this.caps.triggerPress) return;
        const shotId = this.opts.newId();
        this.current = { shotId, pressedAt: e.at, targetSent: false, ended: false };
        this.opts.cue("fire");
        this.opts.send({ type: "fire", shotId, clientTime: e.at });
        return;
      }
      case "target_detected": {
        if (!this.caps.triggerPress) {
          this.opts.cue("fire");
          this.opts.send({ type: "target_detected", shotId: this.opts.newId(), code: e.code, clientTime: e.at });
          return;
        }
        const s = this.current;
        if (!s || s.targetSent || e.at - s.pressedAt > this.windowMs) return;
        s.targetSent = true;
        this.opts.cue("scan");
        this.opts.send({ type: "target_detected", shotId: s.shotId, code: e.code, clientTime: e.at });
        if (!this.caps.triggerRelease) this.end(s, "scan_complete");
        return;
      }
      case "trigger_released":
        if (this.current) this.end(this.current, "released");
        return;
      case "scan_failed":
        if (this.current && !this.current.targetSent) this.end(this.current, "scan_failed");
        return;
      case "status":
        if (!e.connected) this.current = null;
        return;
      case "reading_start":
        // Only meaningful once verified, when the controller also emits trigger_pressed.
        return;
    }
  }

  private end(s: OpenShot, reason: "released" | "scan_failed" | "scan_complete") {
    if (s.ended) return;
    s.ended = true;
    this.opts.send({ type: "shot_ended", shotId: s.shotId, reason });
  }
}

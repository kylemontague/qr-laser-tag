import type { ControllerEvent } from "./types";

/**
 * Confirms that reading starts follow the player's trigger, following
 * Arcade Controller Kit's manual-attempts check: a quiet period with no
 * events at all, then a set number of trigger pulls at a blank surface
 * producing exactly that many reading starts and no decodes.
 */

export type VerifyPhase = "idle" | "quiet" | "pulls" | "settling" | "passed" | "failed";

export interface VerifyState {
  phase: VerifyPhase;
  pullsSeen: number;
  pullsNeeded: number;
  message: string;
}

export interface VerifyOptions {
  pulls?: number;
  quietMs?: number;
  timeoutMs?: number;
  settleMs?: number;
  onChange: (s: VerifyState) => void;
}

export class ReadingStartVerifier {
  private phase: VerifyPhase = "idle";
  private seen = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private readonly pulls: number;

  constructor(private opts: VerifyOptions) {
    this.pulls = opts.pulls ?? 5;
  }

  start() {
    this.clear();
    this.seen = 0;
    this.set("quiet", "Hold still and don't touch the trigger…");
    this.later(this.opts.quietMs ?? 3000, () => {
      if (this.phase !== "quiet") return;
      this.set("pulls", `Point at a blank wall and pull the trigger ${this.pulls} times.`);
      this.later(this.opts.timeoutMs ?? 20000, () => {
        if (this.phase === "pulls")
          this.fail(`Only ${this.seen} of ${this.pulls} pulls were reported. Was the setup code scanned?`);
      });
    });
  }

  handle(e: ControllerEvent) {
    if (this.phase === "quiet" && (e.type === "reading_start" || e.type === "target_detected")) {
      this.fail("The scanner sent events without a trigger pull. Check it is not in continuous or auto-sense mode.");
      return;
    }
    if (this.phase !== "pulls" && this.phase !== "settling") return;
    if (e.type === "target_detected") {
      this.fail("A code was read. Aim at a blank wall for this check.");
      return;
    }
    if (e.type !== "reading_start") return;
    this.seen++;
    if (this.seen > this.pulls) {
      this.fail(`More events than pulls (${this.seen}). The scanner may be in the wrong mode.`);
      return;
    }
    this.set("pulls", `${this.seen} of ${this.pulls} pulls`);
    if (this.seen === this.pulls) {
      this.set("settling", "Checking…");
      this.later(this.opts.settleMs ?? 800, () => {
        if (this.phase === "settling") this.set("passed", "Trigger pulls are reported. Misses will count.");
      });
    }
  }

  cancel() {
    this.clear();
    this.set("idle", "");
  }

  private fail(message: string) {
    this.clear();
    this.set("failed", message);
  }

  private set(phase: VerifyPhase, message: string) {
    this.phase = phase;
    this.opts.onChange({ phase, pullsSeen: this.seen, pullsNeeded: this.pulls, message });
  }

  private later(ms: number, fn: () => void) {
    this.timers.push(setTimeout(fn, ms));
  }

  private clear() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }
}

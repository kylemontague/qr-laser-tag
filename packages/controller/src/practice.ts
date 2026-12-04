import type { ControllerEvent } from "./types";

export type PracticePhase = "quiet" | "target" | "between" | "miss" | "settle" | "passed" | "failed";
export interface PracticeState { phase: PracticePhase; message: string }

/** Two intentional actions: the phone's unique target, then one blank-target pull. */
export class ScannerPractice {
  private phase: PracticePhase = "quiet";
  private starts = 0;
  private targetHadStart = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private quietTimer: ReturnType<typeof setTimeout> | undefined;
  private active = false;

  constructor(private opts: {
    challenge: string;
    onChange: (state: PracticeState) => void;
    quietMs?: number;
    settleMs?: number;
    timeoutMs?: number;
  }) {}

  start() {
    this.cancel();
    this.active = true;
    this.starts = 0;
    this.targetHadStart = false;
    this.quiet("quiet");
  }

  private set(phase: PracticePhase, message: string) {
    this.phase = phase;
    this.opts.onChange({ phase, message });
  }

  private later(ms: number, run: () => void) {
    const timer = setTimeout(() => { if (this.active) run(); }, ms);
    this.timers.push(timer);
    return timer;
  }

  private quiet(phase: "quiet" | "between") {
    this.set(phase, "Release the trigger for a moment…");
    this.restartQuiet();
    this.later(this.opts.timeoutMs ?? 15000, () => {
      if (this.phase === phase) this.fail();
    });
  }

  private restartQuiet() {
    clearTimeout(this.quietTimer);
    this.quietTimer = this.later(this.opts.quietMs ?? 1200, () => {
      const next = this.phase === "quiet" ? "target" : "miss";
      if (this.phase !== "quiet" && this.phase !== "between") return;
      this.starts = 0;
      this.set(next, next === "target" ? "Scan the target on this phone." : "Aim at the empty target and squeeze once.");
      this.later(this.opts.timeoutMs ?? 20000, () => { if (this.phase === next) this.fail(); });
    });
  }

  handle(event: ControllerEvent) {
    if (!this.active || this.phase === "passed" || this.phase === "failed") return;
    if (event.type === "status" && !event.connected) return this.fail("The controller disconnected. Find it again.");
    if (event.type !== "reading_start" && event.type !== "target_detected") return;
    if (this.phase === "quiet" || this.phase === "between") return this.restartQuiet();
    if (this.phase === "target") {
      if (event.type === "reading_start") {
        if (++this.starts > 1) this.fail();
      } else if (event.code === this.opts.challenge) {
        this.targetHadStart = this.starts === 1;
        this.quiet("between");
      } else {
        this.set("target", "Use the target on this phone to confirm your controller.");
        this.starts = 0;
      }
      return;
    }
    if (this.phase === "miss" || this.phase === "settle") {
      if (event.type === "target_detected") return this.fail("Try the empty target without reading another code.");
      if (++this.starts !== 1) return this.fail();
      this.set("settle", "Nice. Checking that practice shot…");
      this.later(this.opts.settleMs ?? 3200, () => {
        if (this.phase !== "settle") return;
        if (!this.targetHadStart) return this.fail();
        this.clear();
        this.set("passed", "You're ready to play.");
      });
    }
  }

  private fail(message = "Your controller needs a quick setup check. Ask a helper, then try again.") {
    this.clear();
    this.set("failed", message);
  }

  private clear() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    clearTimeout(this.quietTimer);
  }

  cancel() { this.active = false; this.clear(); }
}

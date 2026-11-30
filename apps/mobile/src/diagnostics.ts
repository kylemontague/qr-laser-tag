import { AppState, AppStateStatus, Platform } from "react-native";
import type { LinkStats } from "@qrlt/gateway";

/**
 * Records what actually happens while the phone is locked, so phase 3 can
 * be judged on data: does the app keep receiving server messages and
 * scanner events in the background, and how long are the silences?
 */

interface Entry {
  at: number;
  kind: "app_state" | "server" | "controller" | "note";
  detail: string;
  appState: AppStateStatus;
}

class Diagnostics {
  private appState: AppStateStatus = (AppState.currentState ?? "active") as AppStateStatus;
  private backgroundSince: number | null = null;
  private log: Entry[] = [];
  counts = { serverInBackground: 0, controllerInBackground: 0, serverTotal: 0, controllerTotal: 0, backgroundMs: 0 };

  constructor() {
    AppState.addEventListener("change", (next) => {
      const now = Date.now();
      if (next !== "active" && this.backgroundSince === null) this.backgroundSince = now;
      if (next === "active" && this.backgroundSince !== null) {
        this.counts.backgroundMs += now - this.backgroundSince;
        this.backgroundSince = null;
      }
      this.appState = next;
      this.add("app_state", next);
    });
  }

  private get inBackground() {
    return this.appState !== "active";
  }

  private add(kind: Entry["kind"], detail: string) {
    this.log.push({ at: Date.now(), kind, detail, appState: this.appState });
    if (this.log.length > 1000) this.log.shift();
  }

  server(type: string) {
    this.counts.serverTotal++;
    if (this.inBackground) {
      this.counts.serverInBackground++;
      // Only log notable messages to keep the log readable
      if (type !== "heartbeat" && type !== "state") this.add("server", type);
    }
  }

  controller(type: string) {
    this.counts.controllerTotal++;
    if (this.inBackground) this.counts.controllerInBackground++;
    this.add("controller", type);
  }

  note(text: string) {
    this.add("note", text);
  }

  summary(stats: LinkStats | null) {
    const rtts = [...(stats?.rtts ?? [])].sort((a, b) => a - b);
    const pct = (p: number) => (rtts.length ? rtts[Math.min(rtts.length - 1, Math.floor(p * rtts.length))]! : null);
    return {
      platform: `${Platform.OS} ${Platform.Version}`,
      backgroundSeconds: Math.round(
        (this.counts.backgroundMs + (this.backgroundSince ? Date.now() - this.backgroundSince : 0)) / 1000,
      ),
      ...this.counts,
      rttMedianMs: pct(0.5),
      rttP95Ms: pct(0.95),
      longestGapMs: Math.max(0, ...(stats?.gaps ?? []).map((g) => g[1])),
      gaps: stats?.gaps.length ?? 0,
      reconnects: stats?.reconnects ?? 0,
    };
  }

  export(stats: LinkStats | null) {
    return JSON.stringify({ summary: this.summary(stats), stats, log: this.log }, null, 2);
  }
}

export const diagnostics = new Diagnostics();

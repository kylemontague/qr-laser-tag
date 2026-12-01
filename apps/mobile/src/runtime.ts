import * as Crypto from "expo-crypto";
import {
  Controller,
  ControllerCommand,
  GattScannerController,
  ScannerProfile,
  SimulatedController,
} from "@qrlt/controller";
import { GameClient, LinkStatus, ShotTracker, cueFor } from "@qrlt/gateway";
import { parseTargetCode, type GameSnapshot, type PlayerState, type ProfileSummary, type ServerMessage } from "@qrlt/protocol";
import { BlePlxLink } from "./ble/BlePlxLink";
import { playCue, playLocal } from "./feedback";
import { secureStore } from "./storage";
import { availableMode, BackgroundMode, startBackground, stopBackground } from "./background";
import { diagnostics } from "./diagnostics";

/**
 * Wires controller -> ShotTracker -> GameClient, and server messages ->
 * feedback. The UI subscribes to `getState()` snapshots; nothing here
 * depends on a screen being visible, which matters for locked-screen play.
 */

export interface AppState {
  link: LinkStatus;
  linkDetail?: string;
  serverUrl: string;
  sessionCode: string;
  /** Remembered between games, so players are asked once. */
  displayName: string;
  /** Rules that shape the lobby, from the server's welcome. */
  rules: { teamAssignment: string; teams: string[]; mode: string } | null;
  /** True while the next scan should register the player's vest. */
  scanningVest: boolean;
  vestMessage: string | null;
  controller: { name: string; connected: boolean; decodeOnly: boolean } | null;
  self: PlayerState | null;
  game: GameSnapshot | null;
  banner: string | null;
  /** good: your hit; bad: you were hit or can't fire; info: anything else */
  bannerTone: "good" | "bad" | "info";
  lastError: string | null;
  /** Screen-off support: on by default on Android, an opt-in experiment on iOS. */
  backgroundMode: BackgroundMode;
  backgroundEnabled: boolean;
  backgroundActive: boolean;
  /** Arcade-kit scanners: misses count only after the trigger check passes. */
  triggerVerified: boolean;
  canVerifyTrigger: boolean;
  battery: number | null;
  /** Saved name and server have been loaded. */
  restored: boolean;
  /** Proceedings mode: the conference event this game belongs to, and the player's linked work. */
  event: { id: string; name: string; hasProgramme: boolean } | null;
  profile: ProfileSummary | null;
}

export interface FoundPaper {
  id: number;
  title: string;
  authors: string[];
  more: number;
  when: string;
  room: string | null;
}

export interface FoundAuthor {
  personId: number;
  /** null for this year's programme, else an archive id */
  programmeId: string | null;
  source: string;
  name: string;
  institution: string | null;
  works: string[];
  workCount: number;
}

type Listener = () => void;

const NAME_KEY = "qrlt.name";
/** Profile tokens by conference event, so games reach the same history. */
const PROFILES_KEY = "qrlt.profiles";
async function profileTokens(): Promise<Record<string, string>> {
  try {
    return JSON.parse((await secureStore.get(PROFILES_KEY)) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
async function saveProfileToken(eventId: string, token: string | null) {
  const all = await profileTokens();
  if (token) all[eventId] = token;
  else delete all[eventId];
  await secureStore.set(PROFILES_KEY, JSON.stringify(all));
}
const SERVER_KEY = "qrlt.server";

class Runtime {
  private state: AppState = {
    link: "idle",
    serverUrl: "wss://lasqr.sigchi.app/ws",
    sessionCode: "",
    displayName: "",
    rules: null,
    scanningVest: false,
    vestMessage: null,
    controller: null,
    self: null,
    game: null,
    banner: null,
    bannerTone: "info",
    lastError: null,
    backgroundMode: availableMode(),
    backgroundEnabled: availableMode() === "android-service",
    backgroundActive: false,
    triggerVerified: false,
    canVerifyTrigger: false,
    battery: null,
    restored: false,
    event: null,
    profile: null,
  };
  private listeners = new Set<Listener>();
  private client: GameClient | null = null;
  private controller: Controller | null = null;
  private unsubController: (() => void) | null = null;
  /** True while a setup step is running, so setup scans never become shots. */
  private setupActive = false;
  private tracker = new ShotTracker({
    send: (b) => {
      if (!this.client?.send(b)) this.patch({ banner: "Offline: shot not sent", bannerTone: "bad" });
    },
    cue: playLocal,
    newId: () => Crypto.randomUUID(),
  });

  // ---- store plumbing for useSyncExternalStore
  getState = () => this.state;
  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  private patch(p: Partial<AppState>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((l) => l());
  }

  // ---- remembered details
  /** Load the saved name and server. Call once at start-up. */
  async restore() {
    const [name, server] = await Promise.all([secureStore.get(NAME_KEY), secureStore.get(SERVER_KEY)]);
    this.patch({ displayName: name ?? "", ...(server ? { serverUrl: server } : {}), restored: true });
  }

  async setName(name: string) {
    const clean = name.trim().slice(0, 32);
    await secureStore.set(NAME_KEY, clean);
    this.patch({ displayName: clean });
    const pending = this.pendingJoin;
    this.pendingJoin = null;
    if (pending && this.state.link === "idle") await this.join(pending.serverUrl, pending.code);
  }

  /**
   * A join link opened the app (qrlasertag://join?url=...). Join straight
   * away if we know the player's name; otherwise after they enter it.
   */
  private pendingJoin: { serverUrl: string; code: string } | null = null;
  async openJoinLink(target: { serverUrl: string; code: string }) {
    if (this.state.link !== "idle" && this.state.link !== "failed" && this.state.sessionCode === target.code) return;
    if (this.state.displayName) await this.join(target.serverUrl, target.code);
    else this.pendingJoin = target;
  }

  // ---- game link
  async join(serverUrl: string, sessionCode: string) {
    this.client?.leave();
    const displayName = this.state.displayName;
    this.patch({ serverUrl, sessionCode, lastError: null, vestMessage: null, scanningVest: false, rules: null });
    void secureStore.set(SERVER_KEY, serverUrl);
    const client = new GameClient({ url: serverUrl, newId: () => Crypto.randomUUID(), store: secureStore });
    this.client = client;
    client.onStatus((s, detail) => {
      this.patch({ link: s, linkDetail: detail });
      diagnostics.note(`link ${s}`);
      if (s === "online") this.announce();
      else this.tracker.reset(); // never carry open shots across an outage
      if (s === "failed") void this.setBackground(false);
    });
    client.onMessage((m) => this.onServer(m));
    await client.join(sessionCode, displayName, Object.values(await profileTokens()));
    // Joining is a foreground action, so this is where Android allows the service to start.
    await this.setBackground(this.state.backgroundEnabled);
  }

  async leave() {
    await this.client?.leave();
    this.client = null;
    await this.setBackground(false);
    this.patch({ self: null, game: null, link: "idle" });
  }

  get linkStats() {
    return this.client?.stats ?? null;
  }

  /** Turn screen-off support on or off. Call from a user action (foreground). */
  async setBackground(enabled: boolean) {
    this.patch({ backgroundEnabled: enabled });
    if (enabled && this.client && this.state.backgroundMode !== "off") {
      const ok = await startBackground(this.state.backgroundMode, `Playing as ${this.state.displayName}`);
      this.patch({ backgroundActive: ok });
      diagnostics.note(`background ${this.state.backgroundMode} ${ok ? "started" : "failed"}`);
    } else if (this.state.backgroundActive || !enabled) {
      await stopBackground();
      this.patch({ backgroundActive: false });
    }
  }

  setReady(ready: boolean) {
    this.client?.send({ type: "ready", ready });
  }

  reload() {
    this.client?.send({ type: "action", action: "reload" });
  }

  /** (Re)send everything the server needs after joining or resuming. */
  private announce() {
    const c = this.controller;
    if (c) {
      this.client?.send({
        type: "controller_status",
        connected: c.isConnected(),
        capabilities: { ...c.capabilities, commands: [...c.capabilities.commands] },
      });
    }
    // After a reconnect the server still holds our vest; this keeps it if the server restarted.
    const vest = this.state.self?.vestId;
    if (vest) this.client?.send({ type: "register_vest", vestId: vest });
  }

  // ---- vest registration
  /** Until a vest is registered, or while changing it, scans register the vest. */
  private get registering() {
    const me = this.state.self;
    if (!me || this.state.link !== "online") return false;
    return !me.vestId || (this.state.scanningVest && this.state.game?.status === "lobby");
  }

  scanDifferentVest() {
    this.patch({ scanningVest: true, vestMessage: null });
  }

  /** From the scanner or the phone camera. Returns true if it was a vest code. */
  registerVestCode(code: string): boolean {
    const t = parseTargetCode(code);
    if (t.kind !== "vest") {
      this.patch({ vestMessage: "That isn't a vest code. Scan the code on your own vest." });
      return false;
    }
    this.client?.send({ type: "register_vest", vestId: t.vestId });
    this.patch({ scanningVest: false, vestMessage: null });
    return true;
  }

  // ---- proceedings mode
  /** The web address of the game server, from its WebSocket address. */
  private get httpOrigin() {
    return this.state.serverUrl.replace(/^ws(s?):\/\//, "http$1://").replace(/\/ws$/, "");
  }

  async searchAuthors(q: string): Promise<FoundAuthor[]> {
    const ev = this.state.event;
    if (!ev || q.trim().length < 2) return [];
    try {
      const r = await fetch(`${this.httpOrigin}/api/events/${encodeURIComponent(ev.id)}/people?q=${encodeURIComponent(q)}`);
      const data = (await r.json()) as { people?: FoundAuthor[] };
      return data.people ?? [];
    } catch {
      return [];
    }
  }

  async searchPapers(q: string): Promise<FoundPaper[]> {
    const ev = this.state.event;
    if (!ev || q.trim().length < 2) return [];
    try {
      const r = await fetch(`${this.httpOrigin}/api/events/${encodeURIComponent(ev.id)}/papers?q=${encodeURIComponent(q)}`);
      const data = (await r.json()) as { papers?: FoundPaper[] };
      return data.papers ?? [];
    } catch {
      return [];
    }
  }

  async saveProfile(input: {
    personId: number | null;
    topic: string | null;
    customCalling: string;
    customLast: string;
    archive: Array<{ programmeId: string; personId: number }>;
    firstTime: boolean;
    championId: number | null;
  }) {
    const ev = this.state.event;
    if (!ev) return;
    const token = (await profileTokens())[ev.id] ?? null;
    this.client?.send({ type: "profile_set", token, displayName: this.state.displayName, ...input });
  }

  /** Web pages for this event: "your games" (with this phone's profile) and the booth queue. */
  async eventPage(page: "history" | "queue"): Promise<string | null> {
    const ev = this.state.event;
    if (!ev) return null;
    if (page === "queue") return `${this.httpOrigin}/queue/${ev.id}`;
    const token = (await profileTokens())[ev.id];
    return `${this.httpOrigin}/me/${ev.id}${token ? `#t=${encodeURIComponent(token)}` : ""}`;
  }

  chooseTeam(team: string) {
    this.client?.send({ type: "choose_team", team });
  }

  private onServer(m: ServerMessage) {
    diagnostics.server(m.type);
    const cue = cueFor(m);
    if (cue) {
      playCue(cue);
      this.scannerBeep(cue);
    }
    switch (m.type) {
      case "welcome": {
        this.patch({ event: m.event ?? null, profile: null });

        const r = m.rules as { shotWindowMs?: number; teamAssignment?: string; teams?: string[]; mode?: string };
        if (typeof r.shotWindowMs === "number") this.tracker.setWindow(r.shotWindowMs);
        this.patch({ rules: { teamAssignment: r.teamAssignment ?? "balance", teams: r.teams ?? [], mode: r.mode ?? "team_deathmatch" } });
        break;
      }
      case "state":
        this.patch({ self: m.self, game: m.game });
        break;
      case "profile":
        this.patch({ profile: m.profile });
        if (this.state.event) void saveProfileToken(this.state.event.id, m.token);
        break;
      case "error":
        if (m.code === "profile" && this.state.event) void saveProfileToken(this.state.event.id, null);
        if (m.code.startsWith("vest_")) this.patch({ vestMessage: m.message, scanningVest: true });
        else this.patch({ lastError: m.message });
        break;
      case "damage_received":
        this.patch({ banner: m.eliminated ? `Eliminated by ${m.fromName}` : `Hit by ${m.fromName}, ${m.zone}`, bannerTone: "bad" });
        break;
      case "shot_result":
        if (m.outcome === "hit" || m.outcome === "eliminated" || m.outcome === "friendly")
          this.patch({
            banner: m.outcome === "friendly" ? "That's a team-mate" : m.outcome === "eliminated" ? "Elimination" : "Hit",
            bannerTone: m.outcome === "friendly" ? "info" : "good",
          });
        break;
      case "shot_rejected":
        this.patch({
          banner: m.reason === "no_ammo" ? "Empty, reload" : m.reason === "cooldown" ? null : `Can't fire: ${m.reason.replace("_", " ")}`,
          bannerTone: "bad",
        });
        break;
      case "controller_command":
        void this.applyCommand(m.commandId, m.command, m.params ?? {});
        break;
    }
  }

  // ---- controller
  useSimulator() {
    return this.attach(new SimulatedController());
  }

  useBleScanner(deviceId: string, profile: ScannerProfile) {
    return this.attach(new GattScannerController(new BlePlxLink(deviceId), profile));
  }

  get scanner(): GattScannerController | null {
    return this.controller instanceof GattScannerController ? this.controller : null;
  }

  /** Pause gameplay input during setup, and listen to raw controller events. */
  beginSetup(listener: (e: Parameters<Parameters<Controller["on"]>[0]>[0]) => void) {
    this.setupActive = true;
    this.tracker.reset();
    const off = this.controller?.on(listener) ?? (() => {});
    return () => {
      off();
      this.setupActive = false;
    };
  }

  get simulator(): SimulatedController | null {
    return this.controller instanceof SimulatedController ? this.controller : null;
  }

  private async attach(c: Controller): Promise<boolean> {
    this.unsubController?.();
    await this.controller?.disconnect().catch(() => undefined);
    this.controller = c;
    this.tracker.setCapabilities(c.capabilities);
    this.unsubController = c.on((e) => {
      diagnostics.controller(e.type);
      if (e.type === "status") {
        // Capabilities can change on this event (trigger verified, or reset on reconnect)
        this.tracker.setCapabilities(c.capabilities);
        const gatt = c instanceof GattScannerController ? c : null;
        this.patch({
          controller: { name: c.name, connected: e.connected, decodeOnly: !c.capabilities.triggerPress },
          triggerVerified: !!gatt && c.capabilities.triggerPress,
          canVerifyTrigger: !!gatt?.supportsManualMode,
          ...(e.battery !== undefined ? { battery: e.battery } : {}),
        });
        this.client?.send({
          type: "controller_status",
          connected: e.connected,
          capabilities: { ...c.capabilities, commands: [...c.capabilities.commands] },
          ...(e.battery !== undefined ? { battery: e.battery } : {}),
        });
      }
      if (this.setupActive) return;
      if (this.registering) {
        if (e.type === "target_detected") this.registerVestCode(e.code);
        return;
      }
      this.tracker.handle(e);
    });
    try {
      await c.connect();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.patch({ lastError: `Controller: ${msg}`, controller: null });
      return false;
    }
  }

  /** Only known, approved commands are applied; anything else is "unsupported". */
  private async applyCommand(commandId: string, command: string, params: Record<string, unknown>) {
    let cmd: ControllerCommand | null = null;
    if (command === "sound" && typeof params.enabled === "boolean") cmd = { name: "sound", enabled: params.enabled };
    if (command === "scanMode" && (params.mode === "trigger" || params.mode === "continuous"))
      cmd = { name: "scanMode", mode: params.mode };
    const status = cmd && this.controller ? await this.controller.send(cmd) : "unsupported";
    this.client?.send({ type: "command_result", commandId, status });
  }

  /**
   * Scanners with one beep sound (like the NETUM) beep only for confirmed
   * hits, so a scanner beep always means the server accepted the hit.
   */
  private scannerBeep(cue: string) {
    const c = this.controller;
    if (!c?.capabilities.commands.includes("beep")) return;
    if (cue === "hit" || cue === "elimination") void c.send({ name: "beep", pattern: "hit" });
  }
}

export const runtime = new Runtime();

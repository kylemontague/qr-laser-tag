import { Alert } from "react-native";
import { offerIcon } from "./appIcon";
import * as Crypto from "expo-crypto";
import {
  Controller,
  ControllerCommand,
  GattScannerController,
  ScannerProfile,
  SimulatedController,
} from "@qrlt/controller";
import { ProceedingsClient, GameClient, LinkStatus, ShotTracker, cueFor } from "@qrlt/gateway";
import { type EventTheme, parseServerMessage, parseTargetCode, type GameSnapshot, type PlayerState, type ProfileSummary, type ServerMessage } from "@qrlt/protocol";
import { BlePlxLink } from "./ble/BlePlxLink";
import { playCue, playLocal } from "./feedback";
import { secureStore } from "./storage";
import { availableMode, BackgroundMode, startBackground, stopBackground } from "./background";
import { diagnostics } from "./diagnostics";
import { File, Paths } from "expo-file-system";
import type { QueueEntryView, BoothPublicView } from "@qrlt/protocol";
import { QueueConnection } from "./queue";
import { cancelNotification, notifyAt, notifyNow, pushToken, setupNotifications } from "./notify";
import { AppLink, originFor, wsUrlFor } from "./links";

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
  controllerPaired: boolean;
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
  /** Which screen to show when not in a game. */
  view: "home" | "queue" | "history";
  /** The booth queue, while the player has it open or holds a place. */
  queue: QueueState | null;
  /**
   * Booth phone mode: this phone is lent to players. It plays one game as
   * whoever's player card was scanned, then forgets them.
   */
  loaner: boolean;
  /** The player borrowing this booth phone for one game. */
  guest: { eventId: string; profileToken: string; displayName: string } | null;
  /** The last conference event seen, for "Your games" from the home screen. */
  lastEvent: { origin: string; eventId: string; name: string } | null;
  history: HistoryState | null;
  /** A one-off message on the home screen (e.g. a code that didn't work). */
  notice: string | null;
  /** Proceedings mode: the conference event this game belongs to, and the player's linked work. */
  /** The conference event of the game joined, with its look (the app wears it while in the game). */
  event: { id: string; name: string; hasProgramme: boolean; theme?: EventTheme } | null;
  profile: ProfileSummary | null;
}

export interface QueueState {
  origin: string;
  eventId: string;
  eventName: string;
  /** The event's look, from the queue's updates. */
  theme?: EventTheme;
  entry: QueueEntryView | null;
  booth: BoothPublicView | null;
  /** Server clock minus ours, for countdowns. */
  offset: number;
  connected: boolean;
  error: string | null;
}

export interface HistoryPerson {
  profileId: string;
  name: string;
  institution: string | null;
  topic: string | null;
  works: Array<{ title: string; venue?: string; award: string | null; link: string }>;
  champion: { title: string; link: string } | null;
  teammate: number;
  opponent: number;
}

export interface HistoryState {
  origin: string;
  eventId: string;
  eventName: string;
  /** The event's look (kept in the cache, so it shows offline too). */
  theme?: EventTheme;
  you: string;
  games: Array<{ code: string; endedAt: number; team: string; score: number; result: string | null; teamScores: Record<string, number>; players: number }>;
  people: HistoryPerson[];
  /** Shown from the phone's cache while (or because) the network fails. */
  cached: boolean;
  loading: boolean;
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
const strictParse = (raw: string) => {
  const r = parseServerMessage(raw);
  return r.ok ? r.msg : null;
};
const PROFILES_KEY = "qrlt.profiles";
const LOANER_KEY = "qrlt.loaner";
const LAST_EVENT_KEY = "qrlt.lastEvent";
/** Queue places and profiles are kept per server, and only ever sent back to that server. */
const scoped = (origin: string, eventId: string) => `${origin}|${eventId}`;
const queueKey = (origin: string, eventId: string) => `qrlt.queue.${scoped(origin, eventId)}`;
const hm = (ms: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
async function profileTokens(): Promise<Record<string, string>> {
  try {
    return JSON.parse((await secureStore.get(PROFILES_KEY)) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
/**
 * The profile tokens this phone holds for one server. A link or QR code can
 * point the app at any server, so tokens from one server must never be sent
 * to another (they would let it read and change those profiles).
 */
async function tokensFor(origin: string): Promise<string[]> {
  const all = await profileTokens();
  return Object.entries(all).filter(([k]) => k.startsWith(`${origin}|`)).map(([, v]) => v);
}
async function tokenFor(origin: string, eventId: string): Promise<string | null> {
  return (await profileTokens())[scoped(origin, eventId)] ?? null;
}
async function saveProfileToken(origin: string, eventId: string, token: string | null) {
  const all = await profileTokens();
  const key = scoped(origin, eventId);
  if (token) all[key] = token;
  else delete all[key];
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
    controllerPaired: false,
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
    view: "home",
    queue: null,
    loaner: false,
    guest: null,
    lastEvent: null,
    history: null,
    notice: null,
  };
  private listeners = new Set<Listener>();
  private client: GameClient | null = null;
  private controller: Controller | null = null;
  private controllerEpoch = 0;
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
    const [name, server, loaner, last] = await Promise.all([
      secureStore.get(NAME_KEY),
      secureStore.get(SERVER_KEY),
      secureStore.get(LOANER_KEY),
      secureStore.get(LAST_EVENT_KEY),
    ]);
    let lastEvent: AppState["lastEvent"] = null;
    try {
      lastEvent = last ? (JSON.parse(last) as AppState["lastEvent"]) : null;
    } catch {
      /* ignore */
    }
    this.patch({ displayName: name ?? "", ...(server ? { serverUrl: server } : {}), loaner: loaner === "1", lastEvent, restored: true });
  }

  // ---- codes the app's camera (or a link) brings in

  async openLink(link: AppLink) {
    this.patch({ notice: null });
    if (link.kind === "join") return this.openJoinLink({ serverUrl: link.serverUrl, code: link.code });
    if (link.kind === "queue") return this.openQueue(link.origin, link.eventId);
    return this.redeemCode(link.origin, link.code);
  }

  setView(view: AppState["view"]) {
    this.patch({ view, notice: null });
  }

  private async rememberEvent(origin: string, eventId: string, name: string) {
    const lastEvent = { origin, eventId, name };
    this.patch({ lastEvent });
    await secureStore.set(LAST_EVENT_KEY, JSON.stringify(lastEvent));
  }

  // ---- booth queue

  private queueConn: QueueConnection | null = null;
  private hasPush = false;

  async openQueue(origin: string, eventId: string) {
    if (this.queueConn && this.state.queue?.eventId === eventId) return this.patch({ view: "queue" });
    this.queueConn?.close();
    this.patch({ view: "queue", queue: { origin, eventId, eventName: "", entry: null, booth: null, offset: 0, connected: false, error: null } });
    void setupNotifications();
    this.queueConn = new QueueConnection(
      origin,
      eventId,
      async () => {
        const push = await pushToken();
        this.hasPush = !!push;
        return { token: await secureStore.get(queueKey(origin, eventId)), profileTokens: await tokensFor(origin), pushToken: push };
      },
      (snap) => this.onQueue(snap),
      (message) => this.patchQueue({ error: message }),
      (connected) => this.patchQueue({ connected }),
    );
  }

  private patchQueue(p: Partial<QueueState>) {
    if (this.state.queue) this.patch({ queue: { ...this.state.queue, ...p } });
  }

  private onQueue(snap: { token: string | null; entry: QueueEntryView | null; booth: BoothPublicView; eventName: string; theme?: EventTheme }) {
    const q = this.state.queue;
    if (!q) return;
    const prev = q.entry?.status ?? null;
    const e = snap.entry;
    if (snap.token) void secureStore.set(queueKey(q.origin, q.eventId), snap.token);
    if (e) void saveProfileToken(q.origin, q.eventId, e.profileToken);
    void this.rememberEvent(q.origin, q.eventId, snap.eventName);
    this.patchQueue({ entry: e, booth: snap.booth, eventName: snap.eventName, theme: snap.theme, offset: snap.booth.now - Date.now(), error: null });

    // Buzz. With push working, the server buzzes locked phones itself; we
    // schedule our own reminder only when it can't.
    const id = `call-${q.eventId}`;
    const g = e?.game;
    if (e?.status === "waiting" && g && !this.hasPush) {
      void notifyAt(id, g.callAt - (snap.booth.now - Date.now()), "Get ready to play", `Game ${g.n} starts at ${hm(g.plannedStart)}. Open the app to check in.`);
    } else void cancelNotification(id);
    if (e && prev !== null && prev !== e.status) {
      if (e.status === "called") {
        playCue("game_start");
        if (!this.hasPush) void notifyNow("It's your turn", `Game ${g?.n} starts at ${g ? hm(g.plannedStart) : "soon"}. Check in by ${g ? hm(g.checkInClosesAt) : "now"}.`);
      }
      if (e.status === "released") {
        playCue("rejected");
        if (!this.hasPush) void notifyNow("You missed check-in", "Your place went to someone else. You can rejoin the queue.");
      }
    }
  }

  queueSignUp(singleRider: boolean) {
    const name = this.state.displayName || "Player";
    void pushToken().then((push) => this.queueConn?.send({ type: "signup", name, singleRider, pushToken: push }));
  }
  queueCheckIn() {
    this.queueConn?.send({ type: "checkin" });
  }
  queueLeave() {
    this.queueConn?.send({ type: "leave" });
  }
  queueRejoin() {
    this.queueConn?.send({ type: "rejoin" });
  }
  queueSingleRider(on: boolean) {
    this.queueConn?.send({ type: "single_rider", on });
  }
  closeQueue() {
    this.queueConn?.close();
    this.queueConn = null;
    this.patch({ queue: null, view: "home" });
  }

  /** Join the booth game the queue called us for. */
  async joinQueuedGame() {
    const q = this.state.queue;
    const code = q?.entry?.game?.code;
    if (!q || !code) return;
    if (q.entry?.status === "called") this.queueCheckIn();
    await this.join(wsUrlFor(q.origin), code);
  }

  // ---- player cards, recovery codes and booth phones

  /** Make a player card (for a booth phone) or show the recovery code, for an event this phone has a profile in. */
  async requestCode(origin: string, eventId: string, kind: "card" | "recovery"): Promise<{ code: string; qr: string; expiresAt: number | null } | null> {
    const token = await tokenFor(origin, eventId);
    if (!token) return null;
    try {
      const r = await fetch(`${origin}/api/events/${encodeURIComponent(eventId)}/cards`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-profile-token": token },
        body: JSON.stringify({ kind }),
      });
      if (!r.ok) return null;
      const c = (await r.json()) as { code: string; qr: string; expiresAt: number | null };
      return { ...c, qr: `${origin}${c.qr}` };
    } catch {
      return null;
    }
  }

  /**
   * A scanned player card or recovery code. On a booth phone it lends this
   * phone to that player for one game (joining it at once if the card carries
   * one); on a player's own phone a recovery code brings their games here.
   */
  async redeemCode(origin: string, code: string) {
    const purpose = this.state.loaner ? "loaner" : "restore";
    try {
      const r = await fetch(`${origin}/api/cards/${encodeURIComponent(code)}/redeem`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ purpose }),
      });
      const data = (await r.json()) as { eventId?: string; eventName?: string; profileToken?: string; displayName?: string; gameCode?: string | null; detail?: string };
      if (!r.ok || !data.profileToken || !data.eventId) return this.patch({ notice: data.detail ?? "That code didn't work." });
      if (this.state.loaner) {
        this.patch({ guest: { eventId: data.eventId, profileToken: data.profileToken, displayName: data.displayName ?? "Player" }, notice: null });
        if (data.gameCode) await this.join(wsUrlFor(origin), data.gameCode);
        else this.patch({ notice: `Ready for ${data.displayName}. Now scan the game's join code.` });
        return;
      }
      if (code.replace(/[\s-]/g, "").length === 6) {
        return this.patch({ notice: "That's a player card for a booth phone. Show it to the referee instead." });
      }
      // Ask before replacing a different profile already on this phone: a link
      // from someone else could otherwise swap your games for theirs
      const current = await tokenFor(origin, data.eventId);
      const adopt = async () => {
        await saveProfileToken(origin, data.eventId!, data.profileToken!);
        await this.rememberEvent(origin, data.eventId!, data.eventName ?? "");
        this.patch({ notice: `${data.displayName ?? "Your"}'s games from ${data.eventName ?? "the event"} are on this phone now.` });
        await this.openHistory(origin, data.eventId!);
      };
      if (current === data.profileToken) return this.openHistory(origin, data.eventId);
      if (!current) return adopt();
      Alert.alert(
        `Use ${data.displayName ?? "this player"}'s games?`,
        `This phone already has games from ${data.eventName ?? "this event"}. Restoring replaces them with ${data.displayName ?? "this player"}'s. Only do this if the recovery code is yours.`,
        [{ text: "Cancel", style: "cancel" }, { text: "Replace", style: "destructive", onPress: () => void adopt() }],
      );
    } catch {
      this.patch({ notice: "Couldn't reach the server to check that code." });
    }
  }

  async setLoaner(on: boolean) {
    await secureStore.set(LOANER_KEY, on ? "1" : null);
    this.patch({ loaner: on, guest: null, notice: null });
  }

  /** Booth phone: the borrowed game is over, so forget the player and wait for the next card. */
  async finishLoan() {
    await this.leave({ powerOff: true });
    this.patch({ guest: null, notice: null, view: "home" });
  }

  // ---- history, cached on the phone so it opens instantly and offline

  async openHistory(origin: string, eventId: string) {
    try { const legacy = new File(Paths.document, `history-${eventId}.json`); if (legacy.exists) legacy.delete(); } catch { /* A legacy research cache is never read by this policy. */ }
    const cacheKey = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${origin}|${eventId}|policy1`);
    const cacheFile = new File(Paths.document, `history-${cacheKey}.json`);
    let cached: HistoryState | null = null;
    try {
      if (cacheFile.exists) cached = { ...(JSON.parse(await cacheFile.text()) as HistoryState), cached: true, loading: true };
    } catch {
      /* no usable cache */
    }
    this.patch({ view: "history", history: cached ?? { origin, eventId, eventName: "", you: "", games: [], people: [], cached: false, loading: true } });
    const token = await tokenFor(origin, eventId);
    if (!token) return this.patch({ history: { ...this.state.history!, loading: false } });
    try {
      const r = await fetch(`${origin}/api/events/${encodeURIComponent(eventId)}/history`, { headers: { "x-profile-token": token } });
      if (!r.ok) throw new Error(String(r.status));
      const h = (await r.json()) as { event: { name: string; theme?: EventTheme }; you: { displayName: string }; games: HistoryState["games"]; people: HistoryPerson[] };
      const fresh: HistoryState = { origin, eventId, eventName: h.event.name, theme: h.event.theme, you: h.you.displayName, games: h.games, people: h.people, cached: false, loading: false };
      this.patch({ history: fresh });
      try {
        cacheFile.write(JSON.stringify({ ...fresh, people: [] }));
      } catch {
        /* storage full: carry on without the cache */
      }
    } catch {
      this.patch({ history: { ...this.state.history!, loading: false } });
    }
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
    // A booth phone plays as whoever's player card it scanned
    const guest = this.state.guest;
    const displayName = guest?.displayName ?? this.state.displayName;
    this.patch({ serverUrl, sessionCode, lastError: null, vestMessage: null, scanningVest: false, rules: null });
    void secureStore.set(SERVER_KEY, serverUrl);
    // The app checks every message against the full protocol schema
    const client = new GameClient({ url: serverUrl, newId: () => Crypto.randomUUID(), store: secureStore, parse: strictParse });
    this.client = client;
    client.onStatus((s, detail) => {
      this.patch({ link: s, linkDetail: detail });
      diagnostics.note(`link ${s}`);
      if (s === "online") this.announce();
      else this.tracker.reset(); // never carry open shots across an outage
      if (s === "failed") void this.setBackground(false);
    });
    client.onMessage((m) => this.onServer(m));
    await client.join(sessionCode, displayName, guest ? [guest.profileToken] : await tokensFor(originFor(serverUrl)));
    // Joining is a foreground action, so this is where Android allows the service to start.
    await this.setBackground(this.state.backgroundEnabled);
  }

  async leave({ keepController = false, powerOff = false }: { keepController?: boolean; powerOff?: boolean } = {}) {
    try { await this.client?.leave(); }
    finally {
      this.client = null;
      await this.setBackground(false);
      if (!keepController) await this.releaseController(powerOff);
      this.patch({ self: null, game: null, link: "idle" });
    }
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
    if (ready && !this.state.controllerPaired) return;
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
        connected: c.isConnected() && this.state.controllerPaired,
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

  async proceedingsClient(): Promise<ProceedingsClient | null> {
    const event = this.state.event;
    if (!event || this.state.guest) return null;
    const origin = originFor(this.state.serverUrl);
    const token = await tokenFor(origin, event.id);
    return token ? new ProceedingsClient(origin, event.id, token, secureStore) : null;
  }

  acceptProfile(profile: ProfileSummary) { this.patch({ profile }); }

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
    const token = await tokenFor(originFor(this.state.serverUrl), ev.id);
    this.client?.send({ type: "profile_set", token, displayName: this.state.displayName, ...input });
  }

  chooseTeam(team: string) {
    this.client?.send({ type: "choose_team", team });
  }

  private onServer(m: ServerMessage) {
    diagnostics.server(m.type);
    const cue = cueFor(m);
    if (cue) {
      playCue(cue);
    }
    switch (m.type) {
      case "welcome": {
        this.patch({ event: m.event ?? null, profile: null });
        // An event with its own icon edition: offer it once, between games, never on a booth phone
        if (m.event?.theme?.icon && !this.state.guest && !this.state.loaner && this.state.game?.status !== "running") {
          void offerIcon(m.event.theme.icon, m.event.name);
        }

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
        // A borrowed game's profile belongs to the guest, not to this booth phone
        if (this.state.event && !this.state.guest) {
          void saveProfileToken(originFor(this.state.serverUrl), this.state.event.id, m.token);
          void this.rememberEvent(originFor(this.state.serverUrl), this.state.event.id, this.state.event.name);
        }
        break;
      case "error":
        if (m.code === "profile" && this.state.event && !this.state.guest) void saveProfileToken(originFor(this.state.serverUrl), this.state.event.id, null);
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
    return this.attach(new SimulatedController(), true);
  }

  useBleScanner(deviceId: string, profile: ScannerProfile) {
    return this.attach(new GattScannerController(new BlePlxLink(deviceId), profile));
  }

  get scanner(): GattScannerController | null {
    return this.controller instanceof GattScannerController ? this.controller : null;
  }

  async confirmController() {
    const scanner = this.scanner;
    if (!scanner?.isConnected()) throw new Error("Controller disconnected. Find it again.");
    await scanner.prepareForPlay();
    if (this.scanner !== scanner || !scanner.isConnected()) throw new Error("Controller disconnected. Find it again.");
    scanner.setReadingStartIsTrigger(true);
    this.patch({ controllerPaired: true });
    this.announce();
  }

  async releaseController(powerOff = false) {
    this.controllerEpoch++;
    const controller = this.controller;
    this.controller = null;
    this.unsubController?.();
    this.unsubController = null;
    this.setupActive = false;
    this.tracker.reset();
    this.patch({ controller: null, controllerPaired: false, triggerVerified: false, canVerifyTrigger: false, battery: null });
    if (controller) this.client?.send({ type: "controller_status", connected: false, capabilities: { ...controller.capabilities, commands: [...controller.capabilities.commands] } });
    if (controller instanceof GattScannerController) {
      const result = await controller.release(powerOff).catch(() => "failed");
      if (powerOff) this.patch({ notice: result === "failed" ? "Controller released. Please switch it off before returning it." : "Controller released. Return it to the team when you're finished." });
    } else await controller?.disconnect().catch(() => undefined);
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

  private async attach(c: Controller, paired = false): Promise<boolean> {
    const epoch = ++this.controllerEpoch;
    this.unsubController?.();
    await this.controller?.disconnect().catch(() => undefined);
    if (epoch !== this.controllerEpoch) return false;
    this.controller = c;
    this.patch({ controllerPaired: paired, triggerVerified: false });
    this.tracker.setCapabilities(c.capabilities);
    this.unsubController = c.on((e) => {
      diagnostics.controller(e.type);
      if (e.type === "status") {
        // Capabilities can change on this event (trigger verified, or reset on reconnect)
        this.tracker.setCapabilities(c.capabilities);
        const gatt = c instanceof GattScannerController ? c : null;
        this.patch({
          controller: { name: c.name, connected: e.connected, decodeOnly: !c.capabilities.triggerPress },
          ...(!e.connected ? { controllerPaired: false } : {}),
          triggerVerified: !!gatt && c.capabilities.triggerPress,
          canVerifyTrigger: !!gatt?.supportsManualMode,
          ...(e.battery !== undefined ? { battery: e.battery } : {}),
        });
        this.client?.send({
          type: "controller_status",
          connected: e.connected && this.state.controllerPaired,
          capabilities: { ...c.capabilities, commands: [...c.capabilities.commands] },
          ...(e.battery !== undefined ? { battery: e.battery } : {}),
        });
      }
      if (this.setupActive || !this.state.controllerPaired) return;
      if (this.registering) {
        if (e.type === "target_detected") this.registerVestCode(e.code);
        return;
      }
      this.tracker.handle(e);
    });
    try {
      await c.connect();
      if (this.controller !== c || epoch !== this.controllerEpoch) { await c.disconnect(); return false; }
      return true;
    } catch (err) {
      await c.disconnect().catch(() => undefined);
      if (this.controller !== c) return false;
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

}

export const runtime = new Runtime();

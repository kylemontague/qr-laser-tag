import { PROTOCOL_VERSION, type ClientMessageBody, type ServerMessage } from "@qrlt/protocol";

/**
 * A light check that a message is one of ours: valid JSON, our protocol
 * version and a message type. The browser uses it to stay small; the app
 * passes the full schema check (`parseServerMessage`) instead.
 */
export function lightParse(raw: string): ServerMessage | null {
  try {
    const m = JSON.parse(raw) as { v?: unknown; type?: unknown };
    return m && typeof m === "object" && m.v === PROTOCOL_VERSION && typeof m.type === "string" ? (m as ServerMessage) : null;
  } catch {
    return null;
  }
}

/**
 * Phone <-> server link. Uses the standard WebSocket API, which exists in
 * React Native, browsers and Node 22, so the same class serves the mobile
 * app, the camera fallback web app and the tests.
 *
 * - Reconnects with backoff and resumes with the stored resume token.
 * - Never queues gameplay messages while offline: a shot fired during an
 *   outage must not arrive later as a new hit. send() returns false instead.
 */

export type LinkStatus = "idle" | "connecting" | "online" | "reconnecting" | "failed";

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string | null): Promise<void>;
}

export const memoryStore = (): KeyValueStore => {
  const m = new Map<string, string>();
  return {
    async get(k) {
      return m.get(k) ?? null;
    },
    async set(k, v) {
      if (v === null) m.delete(k);
      else m.set(k, v);
    },
  };
};

export interface GameClientOptions {
  url: string;
  newId: () => string;
  store?: KeyValueStore;
  heartbeatMs?: number;
  /** Treat the link as dead if nothing arrives for this long. */
  silenceMs?: number;
  /**
   * Checks each message from the server. Defaults to `lightParse`; pass a
   * full schema check, e.g. `(raw) => { const r = parseServerMessage(raw); return r.ok ? r.msg : null; }`.
   */
  parse?: (raw: string) => ServerMessage | null;
}

/** Link quality figures for phase 3 testing (e.g. how a locked screen affects delivery). */
export interface LinkStats {
  /** Round-trip times of recent heartbeats, newest last. */
  rtts: number[];
  /** Silences longer than twice the heartbeat interval: [startedAt, durationMs]. */
  gaps: Array<[number, number]>;
  messagesReceived: number;
  reconnects: number;
}

type MessageListener = (m: ServerMessage) => void;
type StatusListener = (s: LinkStatus, detail?: string) => void;

const TOKEN_KEY = "qrlt.resume";

export class GameClient {
  status: LinkStatus = "idle";
  playerId: string | null = null;

  private ws: WebSocket | null = null;
  private sessionCode = "";
  private displayName = "";
  private resumeToken: string | null = null;
  /** Profile tokens this device holds, sent on joining so games reach the player's history. */
  private profileTokens: string[] = [];
  private attempt = 0;
  private lastHeard = 0;
  private timers: ReturnType<typeof setInterval>[] = [];
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private wantOpen = false;
  private msgListeners = new Set<MessageListener>();
  private statusListeners = new Set<StatusListener>();
  private store: KeyValueStore;
  private heartbeatSentAt = 0;
  readonly stats: LinkStats = { rtts: [], gaps: [], messagesReceived: 0, reconnects: 0 };

  constructor(private opts: GameClientOptions) {
    this.store = opts.store ?? memoryStore();
  }

  onMessage(l: MessageListener) {
    this.msgListeners.add(l);
    return () => this.msgListeners.delete(l);
  }
  onStatus(l: StatusListener) {
    this.statusListeners.add(l);
    return () => this.statusListeners.delete(l);
  }

  /** Join a game, resuming automatically if we hold a token for this session. */
  async join(sessionCode: string, displayName: string, profileTokens: string[] = []) {
    this.profileTokens = profileTokens.slice(0, 10);
    this.sessionCode = sessionCode.trim().toUpperCase();
    this.displayName = displayName.trim();
    const saved = await this.store.get(TOKEN_KEY);
    if (saved) {
      const [code, token] = saved.split("|");
      this.resumeToken = code === this.sessionCode && token ? token : null;
    }
    this.wantOpen = true;
    this.attempt = 0;
    this.open();
  }

  async leave() {
    this.wantOpen = false;
    this.resumeToken = null;
    this.playerId = null;
    await this.store.set(TOKEN_KEY, null);
    this.teardown();
    this.setStatus("idle");
  }

  /** Returns false if the message could not be sent (offline). Nothing is queued. */
  send(body: ClientMessageBody): boolean {
    if (this.status !== "online" || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({ v: PROTOCOL_VERSION, id: this.opts.newId(), ...body }));
    return true;
  }

  private open() {
    this.teardown();
    this.setStatus(this.attempt === 0 ? "connecting" : "reconnecting");
    const ws = new WebSocket(this.opts.url);
    this.ws = ws;

    ws.onopen = () => {
      this.lastHeard = Date.now();
      const join: ClientMessageBody = {
        type: "join",
        sessionCode: this.sessionCode,
        displayName: this.displayName,
        ...(this.resumeToken ? { resumeToken: this.resumeToken } : {}),
        ...(this.profileTokens.length ? { profileTokens: this.profileTokens } : {}),
      };
      ws.send(JSON.stringify({ v: PROTOCOL_VERSION, id: this.opts.newId(), ...join }));
    };

    ws.onmessage = (ev) => {
      const now = Date.now();
      const hb = this.opts.heartbeatMs ?? 5000;
      if (this.status === "online" && now - this.lastHeard > hb * 2) {
        this.stats.gaps.push([this.lastHeard, now - this.lastHeard]);
        if (this.stats.gaps.length > 100) this.stats.gaps.shift();
      }
      this.lastHeard = now;
      this.stats.messagesReceived++;
      const m = (this.opts.parse ?? lightParse)(typeof ev.data === "string" ? ev.data : String(ev.data));
      if (!m) return;
      if (m.type === "heartbeat" && this.heartbeatSentAt) {
        this.stats.rtts.push(now - this.heartbeatSentAt);
        if (this.stats.rtts.length > 200) this.stats.rtts.shift();
        this.heartbeatSentAt = 0;
      }
      if (m.type === "welcome") {
        this.playerId = m.playerId;
        this.resumeToken = m.resumeToken;
        this.attempt = 0;
        void this.store.set(TOKEN_KEY, `${this.sessionCode}|${m.resumeToken}`);
        this.setStatus("online");
      }
      if (m.type === "error" && (m.code === "bad_resume" || m.code === "no_session" || m.code === "ended")) {
        this.wantOpen = false;
        void this.store.set(TOKEN_KEY, null);
        this.resumeToken = null;
        this.setStatus("failed", m.message);
        ws.close();
      }
      for (const l of this.msgListeners) l(m);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.wantOpen) this.scheduleRetry();
    };
    ws.onerror = () => {
      /* onclose follows */
    };

    const hb = this.opts.heartbeatMs ?? 5000;
    const silence = this.opts.silenceMs ?? 12000;
    this.timers.push(
      setInterval(() => {
        if (this.status === "online" && this.send({ type: "heartbeat" })) this.heartbeatSentAt = Date.now();
        if (Date.now() - this.lastHeard > silence) ws.close(); // half-open link: force reconnect
      }, hb),
    );
  }

  private scheduleRetry() {
    const delay = Math.min(8000, 500 * 2 ** this.attempt++);
    this.stats.reconnects++;
    this.setStatus("reconnecting");
    this.retryTimer = setTimeout(() => this.open(), delay);
  }

  private teardown() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      ws.close();
    }
  }

  private setStatus(s: LinkStatus, detail?: string) {
    this.status = s;
    for (const l of this.statusListeners) l(s, detail);
  }
}

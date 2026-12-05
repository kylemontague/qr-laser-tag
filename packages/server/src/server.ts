import { createServer as createHttp, IncomingMessage, ServerResponse } from "node:http";
import { createServer as createHttps } from "node:https";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import { networkInterfaces } from "node:os";
import QRCode from "qrcode";
import {
  GameRules,
  GameRulesPatch,
  PROTOCOL_VERSION,
  ServerMessageBody,
  buildJoinUrl,
  parseClientMessage,
} from "@qrlt/protocol";
import type { ProgrammeLoader } from "./proceedings/programme-loader";
import { GameSession } from "./engine";
import { RateLimiter, baseHeaders, clientAddress, contentSecurityPolicy } from "./security";
import { EventStore } from "./proceedings/events";
import { createProceedings, GameEntry } from "./proceedings/http";
import { targetSheet } from "./targets";

/**
 * Transport layer. The engine knows nothing about sockets; this file maps
 * connections to players and HTTP routes to admin actions.
 *
 * Run behind TLS in any real deployment (wss:// and https://), e.g. with
 * Caddy or a cloud load balancer in front.
 */

export interface ServerOptions {
  port: number;
  now?: () => number;
  programmeLoader?: Pick<ProgrammeLoader, "load">;
  verifierTokens?: Record<string, string>;
  sharedVerifierToken?: string;
  researchExportEnabled?: boolean;
  researchConsentText?: string;
  researchConsentTextVersion?: string;
  adminToken: string;
  tickMs?: number;
  /** PEM certificate and key. When set, serves https:// and wss:// directly. */
  tls?: { cert: string; key: string };
  /** Public web address players reach, e.g. https://lasqr.sigchi.app. Used in join codes. */
  publicUrl?: string;
  /** Lets https://<domain>/join/... links open the installed app directly. */
  appLinks?: AppLinkOptions;
  /** Where conference events are stored; null keeps them in memory only. */
  dataDir?: string | null;
  /** New events follow the organisers' reviewed message decisions (default true). */
  reviewedDefaults?: boolean;
  /** The /try practice arena for judges and visitors (default on). */
  tryDemo?: boolean;
  /**
   * Where this version's source code is published (the AGPL asks anyone
   * running a modified version for users over a network to offer its source).
   * Every page's credit links to /source, which redirects here.
   */
  sourceUrl?: string | null;
  /**
   * Trust X-Forwarded-For from a reverse proxy in front (Caddy in deploy/).
   * Only set this when the server can't be reached except through the proxy,
   * or the header could be forged to dodge rate limits.
   */
  trustProxy?: boolean;
}

export interface AppLinkOptions {
  /** Apple Developer Team ID, e.g. "AB12CD34EF". */
  appleTeamId?: string;
  iosBundleId?: string;
  androidPackage?: string;
  /** SHA-256 fingerprints of the Android app signing key(s), "AA:BB:...". */
  androidCertSha256?: string[];
}

/**
 * The files Apple and Google fetch to confirm this domain trusts the app.
 * Returns null (served as 404) until the identifiers are configured, so a
 * half-configured server never publishes a file that fails verification.
 */
export function appLinkFile(name: string, o: AppLinkOptions = {}): unknown | null {
  const ios = o.iosBundleId ?? "app.sigchi.lasqr";
  const android = o.androidPackage ?? "app.sigchi.lasqr";
  if (name === "apple-app-site-association") {
    if (!o.appleTeamId) return null;
    return {
      applinks: {
        details: [{ appIDs: [`${o.appleTeamId}.${ios}`], components: [
          { "/": "/join/*", comment: "Join a game" },
          { "/": "/queue/*", comment: "Join the booth queue" },
          { "/": "/card/*", comment: "A player card for a booth phone, or a recovery code" },
        ] }],
      },
    };
  }
  if (name === "assetlinks.json") {
    if (!o.androidCertSha256?.length) return null;
    return [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: { namespace: "android_app", package_name: android, sha256_cert_fingerprints: o.androidCertSha256 },
      },
    ];
  }
  return null;
}

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};
const PAGES: Record<string, string> = {
  admin: "admin.html",
  verify: "verify.html",
  play: "play.html",
  join: "play.html",
  display: "display.html",
  booth: "display.html",
  queue: "queue.html",
  card: "history.html",
  try: "try.html",
  me: "history.html",
  game: "history.html",
};

/**
 * The address to put in join codes. PUBLIC_URL wins. Otherwise the address
 * the request came in on, except that localhost (a laptop driving the TV) is
 * swapped for this machine's network address so phones can reach it.
 */
function publicOrigin(req: IncomingMessage, opts: ServerOptions): string {
  if (opts.publicUrl) return opts.publicUrl.replace(/\/+$/, "");
  const proto = String(req.headers["x-forwarded-proto"] ?? (opts.tls ? "https" : "http")).split(",")[0]!.trim();
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? `localhost:${opts.port}`);
  const m = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?$/i.exec(host);
  if (!m) return `${proto}://${host}`;
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((i) => i && i.family === "IPv4" && !i.internal)?.address;
  return `${proto}://${lan ?? m[1]}${m[2] ?? ""}`;
}

interface Conn {
  ws: WebSocket;
  session: GameSession | null;
  playerId: string | null;
  lastSeen: number;
  windowStart: number;
  windowCount: number;
}

const MAX_MSGS_PER_SECOND = 40;
const IDLE_TIMEOUT_MS = 15_000;

export function startServer(opts: ServerOptions) {
  const sessions = new Map<string, GameSession>();
  /** sessionCode:playerId -> live connection */
  const sockets = new Map<string, Conn>();

  const sinkFor =
    (code: string) =>
    (playerId: string, body: ServerMessageBody) => {
      const c = sockets.get(`${code}:${playerId}`);
      if (c && c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(JSON.stringify({ v: PROTOCOL_VERSION, id: randomUUID(), ...body }));
      }
    };

  // Proceedings mode: conference events, programme, message library, profiles, scoreboard feed
  const events = new EventStore(opts.dataDir ?? null, { reviewedDefaults: opts.reviewedDefaults ?? true });
  const games = new Map<string, GameEntry>();
  const links = new Map<string, string>();
  const proc = createProceedings({
    events,
    now: opts.now,
    programmeLoader: opts.programmeLoader,
    verifierTokens: opts.verifierTokens,
    sharedVerifierToken: opts.sharedVerifierToken,
    researchExportEnabled: opts.researchExportEnabled,
    researchConsentText: opts.researchConsentText,
    researchConsentTextVersion: opts.researchConsentTextVersion,
    sessions,
    games,
    links,
    send: (code, playerId, body) => sinkFor(code)(playerId, body),
    createSession: (rules, eventId) => createSession(rules, eventId),
    publicUrl: opts.publicUrl ?? null,
    tryDemo: opts.tryDemo ?? true,
    clientAddress: (req) => clientAddress(req, opts.trustProxy ?? false),
  });

  // At most 20 wrong referee tokens per address per 10 minutes
  const adminFailures = new RateLimiter(20, 10 * 60_000);

  function createSession(rules: Partial<GameRules> = {}, eventId: string | null = null): GameSession {
    let code: string;
    do code = randomBytes(3).toString("hex").toUpperCase();
    while (sessions.has(code));
    const s = new GameSession(code, rules, Date.now, sinkFor(code));
    sessions.set(code, s);
    proc.newFeed(s, eventId);
    return s;
  }

  // ---------------------------------------------------------------- HTTP
  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      await route(req, res);
    } catch (err) {
      console.error(err);
      // A failure after the response started can't be reported; just end it
      if (res.headersSent) res.destroy();
      else json(res, 500, { error: "internal" });
    }
  };
  const http = opts.tls ? createHttps({ cert: opts.tls.cert, key: opts.tls.key }, handler) : createHttp(handler);

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://local");
    const parts = url.pathname.split("/").filter(Boolean);
    // Every page is served from here, so no cross-origin access is granted
    baseHeaders(res);
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    if (await proc.publicRoute(req, parts, url, (st, b) => json(res, st, b), res)) return;
    if (req.method === "GET" && parts[0] === "source" && parts.length === 1) {
      if (opts.sourceUrl) {
        res.writeHead(302, { location: opts.sourceUrl });
        return void res.end();
      }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      return void res.end("QR Laser Tag is free software under the GNU AGPL 3.0. The person running this server should set SOURCE_URL to where its source code is published.\n");
    }

    // App link verification files (must be served directly, without redirects)
    if (req.method === "GET" && parts[0] === ".well-known" && parts[1] && parts.length === 2) {
      const file = appLinkFile(parts[1], opts.appLinks);
      return file ? json(res, 200, file) : json(res, 404, { error: "not_configured" });
    }

    // Public pages: /admin, /play[/CODE], /display/CODE, and their assets
    if (req.method === "GET" && parts.length <= 3 && parts[0] && PAGES[parts[0]]) {
      // Pages for a conference event wear its theme, put in as the page is served (no flash of the default look)
      const theme = proc.pageTheme(parts);
      const transform = theme
        ? (html: string) =>
            html
              .replace(/<html lang="en-GB">/, `<html lang="en-GB"${theme.mode !== "auto" ? ` data-theme="${theme.mode}"` : ""}${theme.motif ? " data-motif" : ""}${theme.logo ? ` data-logo="/theme/${theme.eventId}/logo"` : ""}>`)
              .replace("</head>", `<link rel="stylesheet" href="/theme/${theme.eventId}.css">\n</head>`)
        : undefined;
      return serveFile(res, PAGES[parts[0]]!, req.headers.host, req.headers["if-none-match"], transform);
    }
    if (req.method === "GET" && parts[0] === "assets" && parts[1]) return serveFile(res, join("assets", parts[1]), undefined, req.headers["if-none-match"]);
    // The front page: a holding page about the game (the referee console is at /admin)
    if (req.method === "GET" && url.pathname === "/") return serveFile(res, "index.html", req.headers.host, req.headers["if-none-match"]);
    // Join code for the scoreboard: JSON with the link, or the QR as SVG
    if (req.method === "GET" && parts[0] === "join-info" && parts[1]) {
      const s = sessions.get(parts[1].replace(/\.svg$/, "").toUpperCase());
      if (!s) return json(res, 404, { error: "not_found" });
      const url = buildJoinUrl(publicOrigin(req, opts), s.code);
      if (!parts[1].endsWith(".svg")) return json(res, 200, { url, code: s.code, status: s.status });
      const svg = await QRCode.toString(url, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
      res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-cache" });
      return void res.end(svg);
    }
    if (req.method === "GET" && parts[0] === "targets") {
      const range = /^(\d+)(?:-(\d+))?$/.exec(url.searchParams.get("vests") ?? "1-8");
      if (!range) return json(res, 400, { error: "invalid_target_range" });
      const from = Number(range[1]), to = Number(range[2] ?? range[1]);
      const sizeCm = Number(url.searchParams.get("size") ?? 18);
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from! < 1 || to! < from! ||
          from! > 9999 || to! > 9999 || !Number.isFinite(sizeCm)) {
        return json(res, 400, { error: "invalid_target_range" });
      }
      const html = await targetSheet({
        from: from!,
        to: Math.min((to ?? from!), from! + 99),
        arena: (url.searchParams.get("arena") ?? "").split(",").filter((t) => /^[A-Za-z0-9]{1,8}$/.test(t)),
        sizeCm,
        vestTeams: sessions.get((url.searchParams.get("session") ?? "").toUpperCase())?.rules.vestTeams,
      });
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return void res.end(html);
    }
    if (req.method === "GET" && parts[0] === "api" && parts[1] === "sessions" && parts[2] && parts[3] === "snapshot") {
      const s = sessions.get(parts[2].toUpperCase());
      return s ? json(res, 200, s.snapshot()) : json(res, 404, { error: "not_found" });
    }
    if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { ok: true });

    // Admin: everything else under /api requires the admin token
    if (parts[0] !== "api") return json(res, 404, { error: "not_found" });
    // Wrong tokens are limited per address, to stop guessing
    const who = clientAddress(req, opts.trustProxy ?? false);
    if (adminFailures.blocked(who)) return json(res, 429, { error: "too_many_attempts", detail: "Too many wrong referee tokens. Wait 10 minutes." });
    if (!isAdmin(req, opts.adminToken)) {
      adminFailures.allow(who);
      return json(res, 401, { error: "unauthorised" });
    }
    if (await proc.adminRoute(req, parts, (st, b) => json(res, st, b))) return;
    const body = req.method === "POST" ? await readJson(req) : {};

    if (req.method === "GET" && parts[1] === "sessions" && parts.length === 2) {
      return json(
        res,
        200,
        [...sessions.values()]
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((s) => ({ code: s.code, status: s.status, mode: s.rules.mode, players: s.playerIds().length, createdAt: s.createdAt, eventId: games.get(s.code)?.eventId ?? null })),
      );
    }
    if (req.method === "POST" && parts[1] === "sessions" && parts.length === 2) {
      const rules = GameRulesPatch.safeParse(body.rules ?? {});
      if (!rules.success) return json(res, 400, { error: "bad_rules", detail: rules.error.issues[0]?.message });
      const eventId = typeof body.eventId === "string" && body.eventId ? body.eventId : null;
      if (eventId && !events.get(eventId)) return json(res, 400, { error: "bad_event", detail: "No such event." });
      const s = createSession(rules.data as Partial<GameRules>, eventId ? events.get(eventId)!.id : null);
      return json(res, 201, { code: s.code, rules: s.rules, eventId: games.get(s.code)?.eventId ?? null });
    }
    const s = parts[2] ? sessions.get(parts[2].toUpperCase()) : undefined;
    if (!s) return json(res, 404, { error: "not_found" });

    if (req.method === "GET" && parts.length === 3) {
      return json(res, 200, {
        snapshot: s.snapshot(),
        players: s.playerIds().map((id) => ({ ...s.playerState(id), profile: proc.profileOf(s.code, id)?.id ?? null })),
        rules: s.rules,
        event: proc.eventInfo(s.code),
      });
    }
    if (req.method === "POST" && parts[3] === "start") return json(res, 200, s.start());
    if (req.method === "POST" && parts[3] === "end") {
      s.end();
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && parts[3] === "rules") {
      const rules = GameRulesPatch.safeParse(body.rules ?? {});
      if (!rules.success) return json(res, 400, { error: "bad_rules", detail: rules.error.issues[0]?.message });
      return s.updateRules(rules.data as Partial<GameRules>)
        ? json(res, 200, { rules: s.rules })
        : json(res, 409, { error: "already_started" });
    }
    if (req.method === "POST" && parts[3] === "remove") {
      const pid = String(body.playerId);
      const c = sockets.get(`${s.code}:${pid}`);
      const ok = s.removePlayer(pid);
      links.delete(`${s.code}:${pid}`);
      if (c) {
        sockets.delete(`${s.code}:${pid}`);
        c.ws.close(4001, "removed");
      }
      return json(res, ok ? 200 : 404, { ok });
    }
    if (req.method === "DELETE" && parts.length === 3) {
      s.end();
      for (const pid of s.playerIds()) sockets.get(`${s.code}:${pid}`)?.ws.close(4002, "deleted");
      sessions.delete(s.code);
      games.delete(s.code);
      for (const k of [...links.keys()]) if (k.startsWith(`${s.code}:`)) links.delete(k);
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && parts[3] === "team") {
      return json(res, 200, { ok: s.assignTeam(String(body.playerId), String(body.team)) });
    }
    if (req.method === "POST" && parts[3] === "command") {
      const id = s.sendCommand(String(body.playerId), String(body.command), body.params as Record<string, unknown>);
      return id ? json(res, 200, { commandId: id }) : json(res, 404, { error: "no_player" });
    }
    return json(res, 404, { error: "not_found" });
  }

  // ----------------------------------------------------------- WebSocket
  // Two WebSocket endpoints: /ws for the game, /queue for the booth queue
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const queueWss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  // Connection limits: per address (generous, since a conference's Wi-Fi may
  // put everyone behind one address) and overall
  const MAX_SOCKETS = 4000, MAX_PER_ADDRESS = 300;
  const perAddress = new Map<string, number>();
  let open = 0;
  http.on("upgrade", (req, socket, head) => {
    const path = new URL(req.url ?? "/", "http://local").pathname;
    const who = clientAddress(req, opts.trustProxy ?? false);
    if ((path !== "/ws" && path !== "/queue") || open >= MAX_SOCKETS || (perAddress.get(who) ?? 0) >= MAX_PER_ADDRESS) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      return socket.destroy();
    }
    const track = (ws: WebSocket) => {
      // Protocol errors (including oversized frames) must not become uncaught events.
      ws.on("error", () => ws.terminate());
      open++;
      perAddress.set(who, (perAddress.get(who) ?? 0) + 1);
      ws.once("close", () => {
        open--;
        const n = (perAddress.get(who) ?? 1) - 1;
        if (n > 0) perAddress.set(who, n);
        else perAddress.delete(who);
      });
      limitMessages(ws, path === "/ws" ? 40 : 5);
    };
    if (path === "/ws") wss.handleUpgrade(req, socket, head, (ws) => (track(ws), wss.emit("connection", ws, req)));
    else queueWss.handleUpgrade(req, socket, head, (ws) => (track(ws), proc.handleQueueSocket(ws)));
  });

  wss.on("connection", (ws) => {
    const now = Date.now();
    const conn: Conn = { ws, session: null, playerId: null, lastSeen: now, windowStart: now, windowCount: 0 };

    ws.on("message", (raw) => {
      const t = Date.now();
      conn.lastSeen = t;
      // Simple per-connection rate limit
      if (t - conn.windowStart > 1000) {
        conn.windowStart = t;
        conn.windowCount = 0;
      }
      if (++conn.windowCount > MAX_MSGS_PER_SECOND) return;

      const parsed = parseClientMessage(raw.toString());
      if (!parsed.ok) return sendRaw(ws, { type: "error", code: "bad_message", message: parsed.error });
      const msg = parsed.msg;

      if (msg.type === "join") {
        const s = sessions.get(msg.sessionCode.toUpperCase());
        if (!s) return sendRaw(ws, { type: "error", code: "no_session", message: "Game not found", ref: msg.id });
        const r = s.join(msg.displayName, msg.resumeToken);
        if (!r.ok) return sendRaw(ws, { type: "error", code: r.code, message: r.message, ref: msg.id });

        const key = `${s.code}:${r.playerId}`;
        const old = sockets.get(key);
        if (old && old.ws !== ws) old.ws.close(4000, "replaced"); // same player, new connection
        conn.session = s;
        conn.playerId = r.playerId;
        sockets.set(key, conn);
        sendRaw(ws, {
          type: "welcome",
          playerId: r.playerId,
          resumeToken: r.resumeToken,
          resumed: r.resumed,
          rules: s.rules as unknown as Record<string, unknown>,
          event: proc.eventInfo(s.code),
        });
        s.sendState(r.playerId); // fresh snapshot, especially after resume
        proc.attachOnJoin(s.code, r.playerId, msg.displayName, msg.profileTokens ?? []);
        return;
      }

      if (!conn.session || !conn.playerId) {
        return sendRaw(ws, { type: "error", code: "not_joined", message: "Join a game first", ref: msg.id });
      }
      if (proc.handleProfileMessage(conn.session.code, conn.playerId, msg)) return;
      conn.session.handle(conn.playerId, msg);
    });

    ws.on("close", () => {
      if (!conn.session || !conn.playerId) return;
      const key = `${conn.session.code}:${conn.playerId}`;
      if (sockets.get(key) === conn) {
        sockets.delete(key);
        conn.session.disconnect(conn.playerId);
      }
    });
  });

  // ---------------------------------------------------------------- Timers
  const ticker = setInterval(() => {
    for (const s of sessions.values()) s.tick();
    for (const g of games.values()) g.feed.tick();
    proc.tickBooths();
    proc.tickRefreshes();
  }, opts.tickMs ?? 100);

  const reaper = setInterval(() => {
    const cutoff = Date.now() - IDLE_TIMEOUT_MS;
    for (const c of sockets.values()) if (c.lastSeen < cutoff) c.ws.terminate();
  }, 5_000);

  http.listen(opts.port);

  return {
    http,
    sessions,
    createSession,
    events,
    close() {
      clearInterval(ticker);
      clearInterval(reaper);
      for (const c of wss.clients) c.terminate();
      for (const c of queueWss.clients) c.terminate();
      wss.close();
      queueWss.close();
      http.close();
    },
  };
}

/** Files kept in memory, re-read only when they change on disk. */
const fileCache = new Map<string, { mtimeMs: number; body: Buffer; etag: string }>();

function serveFile(res: ServerResponse, rel: string, host?: string, ifNoneMatch?: string, transform?: (html: string) => string) {
  const path = normalize(join(PUBLIC_DIR, rel));
  if (!path.startsWith(PUBLIC_DIR) || !existsSync(path)) return json(res, 404, { error: "not_found" });
  const st = statSync(path);
  if (!st.isFile()) return json(res, 404, { error: "not_found" });
  let f = fileCache.get(path);
  if (!f || f.mtimeMs !== st.mtimeMs) {
    const body = readFileSync(path);
    f = { mtimeMs: st.mtimeMs, body, etag: `"${createHash("sha1").update(body).digest("base64url").slice(0, 16)}"` };
    fileCache.set(path, f);
  }
  let body = f.body;
  let etag = f.etag;
  if (transform) {
    body = Buffer.from(transform(f.body.toString("utf8")));
    etag = `"${createHash("sha1").update(body).digest("base64url").slice(0, 16)}"`;
  }
  const headers: Record<string, string> = {
    "content-type": MIME[extname(path)] ?? "application/octet-stream",
    // Split-out scripts have a content hash in their name, so they never change;
    // everything else is checked each time, and answered with 304 when unchanged
    "cache-control": /\/chunk-[A-Z0-9]+\.js$/.test(path) ? "public, max-age=31536000, immutable" : "no-cache",
    etag,
  };
  if (extname(path) === ".html") headers["content-security-policy"] = contentSecurityPolicy(rel, f.body.toString("utf8"), host);
  if (ifNoneMatch && ifNoneMatch.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) {
    res.writeHead(304, headers);
    return void res.end();
  }
  res.writeHead(200, headers);
  res.end(body);
}

function sendRaw(ws: WebSocket, body: ServerMessageBody) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ v: PROTOCOL_VERSION, id: randomUUID(), ...body }));
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function isAdmin(req: IncomingMessage, token: string): boolean {
  const got = Buffer.from((req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 64_000) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return {};
  }
}

/**
 * Close a connection that sends more than `perSecond` messages a second on
 * average (bursts of twice that are allowed). Real clients stay far below.
 */
function limitMessages(ws: WebSocket, perSecond: number) {
  let tokens = perSecond * 2;
  let last = Date.now();
  ws.prependListener("message", () => {
    const now = Date.now();
    tokens = Math.min(perSecond * 2, tokens + ((now - last) / 1000) * perSecond);
    last = now;
    tokens -= 1;
    if (tokens < 0) ws.close(1008, "too many messages");
  });
}

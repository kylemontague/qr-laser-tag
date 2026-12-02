import { appJoinLink, buildJoinUrl } from "@qrlt/protocol/src/join";
import type { QueueServerMessage, QueueEntryView, BoothPublicView } from "@qrlt/protocol";

/**
 * The booth queue on a phone: sign up for a game, see when it starts, get
 * buzzed when called, check in, then join the game. Reached from the QR code
 * on the scoreboard (/queue/<event>). No app or account needed.
 */

const app = document.getElementById("app")!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const eventId = (location.pathname.split("/").filter(Boolean)[1] ?? "").toUpperCase();
const QUEUE_KEY = `qrlt.queue.${eventId}`;
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string | null) => {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {
      /* private browsing: works for this visit only */
    }
  },
};
/** Profile tokens by event, shared with the play page so games reach the same history. */
function saveProfileToken(token: string) {
  const all = JSON.parse(store.get("qrlt.profiles") ?? "{}") as Record<string, string>;
  all[eventId] = token;
  store.set("qrlt.profiles", JSON.stringify(all));
}

let ws: WebSocket | null = null;
let entry: QueueEntryView | null = null;
let booth: BoothPublicView | null = null;
let eventName = "";
let offset = 0; // server clock minus ours
let error = "";
let lastStatus: string | null = null;
let retry = 0;
let card: { code: string; qr: string; expiresAt: number } | null = null;

/** A player card for a booth phone: the referee scans it and the phone plays this game as you. */
async function showCard() {
  if (!entry) return;
  try {
    const r = await fetch(`/api/events/${encodeURIComponent(eventId)}/cards`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-profile-token": entry.profileToken },
      body: JSON.stringify({ kind: "card" }),
    });
    if (!r.ok) throw new Error();
    card = await r.json();
  } catch {
    error = "Couldn't make your player card. Try again.";
  }
  render();
}

// ------------------------------------------------------------------ buzz
let audio: AudioContext | null = null;
function chime() {
  try {
    audio ??= new AudioContext();
    let t = audio.currentTime;
    for (const f of [660, 880, 1320, 880, 1320]) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.2, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      o.connect(g).connect(audio.destination);
      o.start(t);
      o.stop(t + 0.18);
      t += 0.16;
    }
  } catch {
    /* sound unavailable */
  }
}

/** Sound, vibration and, if allowed, a notification: for when the phone is in a pocket. */
function buzz(title: string, body: string) {
  chime();
  navigator.vibrate?.([300, 120, 300, 120, 600]);
  try {
    if ("Notification" in window && Notification.permission === "granted") new Notification(title, { body, tag: "qrlt-queue" });
  } catch {
    /* some browsers only allow notifications from an installed app */
  }
}

function onStatusChange(prev: string | null, e: QueueEntryView | null) {
  if (!e || prev === e.status) return;
  if (e.status === "called" && prev !== null) {
    buzz("It's your turn!", `Game ${e.game?.n} starts at ${clock(e.game!.plannedStart)}. Check in by ${clock(e.game!.checkInClosesAt)}.`);
  }
  if (e.status === "released" && prev === "called") buzz("You missed check-in", "Your place went to someone else. You can rejoin the queue.");
}

// ------------------------------------------------------------------ connection
function connect() {
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/queue`);
  ws.onopen = () => {
    retry = 0;
    ws!.send(JSON.stringify({ type: "hello", eventId, token: store.get(QUEUE_KEY) }));
  };
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data)) as QueueServerMessage;
    if (m.type === "error") {
      error = m.message;
      render();
      return;
    }
    error = "";
    eventName = m.eventName;
    booth = m.booth;
    offset = m.booth.now - Date.now();
    if (m.token) store.set(QUEUE_KEY, m.token);
    if (m.entry) saveProfileToken(m.entry.profileToken);
    onStatusChange(lastStatus, m.entry);
    lastStatus = m.entry?.status ?? null;
    entry = m.entry;
    render();
  };
  ws.onclose = () => {
    setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
  };
}
const send = (m: object) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));

// ------------------------------------------------------------------ time words
const now = () => Date.now() + offset;
const clock = (ms: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
function until(ms: number) {
  const s = Math.max(0, Math.round((ms - now()) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return m < 10 ? `${m} min ${String(r).padStart(2, "0")} s` : `${m} min`;
}

// ------------------------------------------------------------------ views
function render() {
  const e = entry;
  const g = e?.game;
  const notify = "Notification" in window && Notification.permission === "default";
  let body = "";
  if (!booth) body = `<p class="soft">Connecting…</p>`;
  else if (!e || e.status === "left") {
    body = booth.open
      ? `<form id="signup" class="card">
          <h2>Join the queue</h2>
          <p>${booth.nextFreeStart ? `The next free game starts at about <strong>${clock(booth.nextFreeStart)}</strong>.` : "Games start every few minutes."} ${booth.capacity / 2} v ${booth.capacity / 2} games.</p>
          <label>Your name <input name="name" required maxlength="40" autocomplete="nickname" value="${esc(store.get("qrlt.name") ?? "")}"></label>
          <label class="check"><input type="checkbox" name="single"> Happy to fill a gap in any team: you may play sooner</label>
          <button class="primary">Sign up</button>
        </form>`
      : `<div class="card"><h2>The queue is closed for now</h2><p>Ask at the booth when the next games are.</p></div>`;
  } else if (e.status === "waiting" && g) {
    body = `<div class="card">
        <p class="kicker">You're in game ${g.n}</p>
        <p class="big">${clock(g.plannedStart)}</p>
        <p>Starts in about <strong data-until="${g.plannedStart}">${until(g.plannedStart)}</strong>${g.gamesAhead ? `, after ${g.gamesAhead} ${g.gamesAhead === 1 ? "game" : "games"}` : ""}.</p>
        <p class="soft">We'll buzz you at about ${clock(g.callAt)} to get ready. Check-in closes at ${clock(g.checkInClosesAt)}.</p>
      </div>
      <label class="check card"><input type="checkbox" id="single" ${e.singleRider ? "checked" : ""}> Happy to fill a gap in any team: if someone doesn't turn up for an earlier game, you can take their place</label>`;
  } else if (e.status === "waiting") {
    body = `<div class="card"><p class="kicker">You're in the queue</p><p>All upcoming games are full. You'll get a game as soon as one opens.</p></div>`;
  } else if (e.status === "called" && g) {
    body = `<div class="card alert">
        <p class="kicker">It's your turn</p>
        <p class="big">Game ${g.n}</p>
        <p>Starts at <strong>${clock(g.plannedStart)}</strong>. Check in before <strong>${clock(g.checkInClosesAt)}</strong>, <span data-until="${g.checkInClosesAt}">${until(g.checkInClosesAt)}</span> from now.</p>
        <button class="primary" id="checkin">I'm here: check in</button>
        <button id="card">Borrowing a booth phone? Show my player card</button>
      </div>
      ${cardView()}`;
  } else if ((e.status === "checked_in" || e.status === "playing") && g?.code) {
    const join = buildJoinUrl(location.origin, g.code);
    const camera = booth.config.allowCameraPlayers === true;
    body = `<div class="card">
        <p class="kicker">${e.status === "playing" ? "You're playing" : "You're checked in"}</p>
        <p class="big">Game ${g.n}</p>
        ${e.status === "checked_in" ? `<p>Starts at <strong>${clock(g.plannedStart)}</strong>, in <span data-until="${g.plannedStart}">${until(g.plannedStart)}</span>. At the booth, pick up a scanner and a bib.</p>` : ""}
        <p>Play with the QR Laser Tag app on your phone, or borrow a booth phone.</p>
        <div class="actions">
          <a class="button primary" href="${esc(appJoinLink(join))}">Open in the app</a>
          <button id="card">Use a booth phone</button>
          ${camera ? `<a class="button" href="/join/${esc(g.code)}">Try in this browser</a>` : ""}
        </div>
      </div>
      ${cardView()}`;
  } else if (e.status === "released") {
    body = `<div class="card"><p class="kicker">You missed check-in</p><p>Your place went to someone else. You can rejoin the queue for a later game.</p><button class="primary" id="rejoin">Rejoin the queue</button></div>`;
  } else if (e.status === "done") {
    body = `<div class="card"><p class="kicker">Thanks for playing</p>
        <p>See the game again, the scores and the people you played with.</p>
        <div class="actions"><a class="button primary" href="/me/${esc(eventId)}">Your games</a><button id="rejoin">Queue again</button></div></div>`;
  }

  const leaveable = e && ["waiting", "called", "checked_in"].includes(e.status);
  app.innerHTML = `
    <main class="queue">
      ${document.documentElement.dataset.logo ? `<img class="event-logo" src="${esc(document.documentElement.dataset.logo)}" alt="Event logo">` : ""}
      <p class="soft">${esc(eventName)}</p>
      <h1>QR Laser Tag</h1>
      ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
      <div aria-live="polite">${body}</div>
      ${notify && e && ["waiting", "called"].includes(e.status) ? `<button id="alerts">Buzz me with a notification too</button><p class="soft small">Keep this page open, or allow notifications, so we can tell you when it's your turn.</p>` : ""}
      ${booth?.current ? `<p class="soft small">Game ${booth.current.n} is being played now. <a href="/booth/${esc(eventId)}">Watch the scoreboard</a></p>` : ""}
      ${leaveable ? `<button class="link" id="leave">Leave the queue</button>` : ""}
    </main>`;

  const signup = document.getElementById("signup") as HTMLFormElement | null;
  if (signup) {
    signup.onsubmit = (ev) => {
      ev.preventDefault();
      audio ??= new AudioContext(); // unlock sound for the buzz while we have a tap
      const f = new FormData(signup);
      const name = String(f.get("name")).trim();
      store.set("qrlt.name", name);
      send({ type: "signup", name, singleRider: f.get("single") === "on" });
    };
  }
  const on = (id: string, fn: () => void) => {
    const el = document.getElementById(id);
    if (el) el.onclick = fn;
  };
  on("checkin", () => send({ type: "checkin" }));
  on("card", () => void showCard());
  on("rejoin", () => send({ type: "rejoin" }));
  on("leave", () => {
    if (confirm("Leave the queue? You'll lose your place.")) send({ type: "leave" });
  });
  on("alerts", () => {
    audio ??= new AudioContext();
    void Notification.requestPermission().then(render);
  });
  const single = document.getElementById("single") as HTMLInputElement | null;
  if (single) single.onchange = () => send({ type: "single_rider", on: single.checked });
}

function cardView() {
  if (!card) return "";
  return `<div class="card player-card">
      <p class="kicker">Your player card</p>
      <img src="${esc(card.qr)}" alt="Player card QR code" width="240" height="240">
      <p class="code">${esc(card.code)}</p>
      <p>Show this to the referee. A booth phone scans it and plays this game as you, so your papers and history come with you. It works once, for <span data-until="${card.expiresAt}">${until(card.expiresAt)}</span>.</p>
    </div>`;
}

// Countdowns tick without re-rendering the page
setInterval(() => {
  document.querySelectorAll<HTMLElement>("[data-until]").forEach((el) => (el.textContent = until(Number(el.dataset.until))));
}, 1000);

connect();
render();

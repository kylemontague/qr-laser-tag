/**
 * Play history. /me/<event> lists your games and the people you played with
 * (their papers one tap away). /game/<event>/<code> replays one game: teams,
 * stats, every hit in order with the running score, and the awards.
 *
 * Your games are found with the profile token this device holds for the
 * event (shared with the play and queue pages). The app passes its token in
 * the link's #t= fragment, which never reaches the server's logs.
 */

const app = document.getElementById("app")!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const parts = location.pathname.split("/").filter(Boolean);
const eventId = (parts[1] ?? "").toUpperCase();
const AWARD_NAMES: Record<string, string> = { BEST_PAPER: "Best Paper", HONORABLE_MENTION: "Honourable Mention" };

interface Work { title: string; venue?: string; award: string | null; link: string }
interface Person { profileId: string; name: string; institution: string | null; topic: string | null; works: Work[]; champion: { title: string; link: string } | null; teammate?: number; opponent?: number }

function profileToken(): string | null {
  const fromLink = new URLSearchParams(location.hash.slice(1)).get("t");
  try {
    const all = JSON.parse(localStorage.getItem("qrlt.profiles") ?? "{}") as Record<string, string>;
    if (fromLink) {
      all[eventId] = fromLink;
      localStorage.setItem("qrlt.profiles", JSON.stringify(all));
      history.replaceState(null, "", location.pathname); // keep the token out of the address bar
    }
    return all[eventId] ?? fromLink;
  } catch {
    return fromLink;
  }
}

const day = (ms: number) => new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
const mmss = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const team = (t: string | null) => (t && t !== "solo" ? `<span class="team team-${esc(t)}">${esc(cap(t))}</span>` : "");

function workList(works: Work[]) {
  return works.length
    ? `<ul class="works">${works.map((w) => `<li><a href="${esc(w.link)}" target="_blank" rel="noopener">${w.award ? `<span class="award">${esc(AWARD_NAMES[w.award] ?? w.award)}</span> ` : ""}${esc(w.title)}</a>${w.venue ? ` <span class="soft">${esc(w.venue)}</span>` : ""}</li>`).join("")}</ul>`
    : "";
}

function personCard(p: Person) {
  const met = [p.teammate ? `team-mate ${p.teammate === 1 ? "once" : `${p.teammate} times`}` : "", p.opponent ? `opponent ${p.opponent === 1 ? "once" : `${p.opponent} times`}` : ""].filter(Boolean).join(", ");
  return `<li class="person">
    <div class="who"><strong>${esc(p.name)}</strong>${p.institution ? ` <span class="soft">${esc(p.institution)}</span>` : ""}</div>
    ${met ? `<div class="soft small">Your ${esc(met)}</div>` : ""}
    ${p.topic ? `<div class="small">Works on ${esc(p.topic)}</div>` : ""}
    ${workList(p.works)}
    ${!p.works.length && p.champion ? `<div class="small">Recommends <a href="${esc(p.champion.link)}" target="_blank" rel="noopener">${esc(p.champion.title)}</a></div>` : ""}
  </li>`;
}

/** Store a restored profile for this event and show its games. */
function adopt(event: string, token: string, name?: string) {
  try {
    const all = JSON.parse(localStorage.getItem("qrlt.profiles") ?? "{}") as Record<string, string>;
    // Ask before replacing a different profile: a link from someone else could otherwise swap your games for theirs
    if (all[event] && all[event] !== token && !confirm(`This browser already has games from this event. Replace them with ${name ?? "this player"}'s? Only do this if the recovery code is yours.`)) return;
    all[event] = token;
    localStorage.setItem("qrlt.profiles", JSON.stringify(all));
  } catch {
    /* private browsing */
  }
  location.href = `/me/${encodeURIComponent(event)}${location.protocol === "https:" ? "" : ""}#t=${encodeURIComponent(token)}`;
}

async function redeem(code: string): Promise<{ eventId: string; profileToken: string; displayName?: string } | string> {
  const r = await fetch(`/api/cards/${encodeURIComponent(code)}/redeem`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ purpose: "restore" }) });
  const data = await r.json().catch(() => ({}));
  return r.ok ? data : (data.detail ?? "That code wasn't recognised.");
}

function restoreForm(note = "") {
  return `<form id="restore" class="card restore">
      <h2>Played on another phone?</h2>
      <p>Enter your recovery code to bring your games here.</p>
      <label>Recovery code <input name="code" required autocapitalize="characters" autocomplete="off" placeholder="K7QXM-2PA9B"></label>
      ${note ? `<p class="error">${esc(note)}</p>` : ""}
      <button class="primary">Restore my games</button>
    </form>`;
}

function wireRestore() {
  const f = document.getElementById("restore") as HTMLFormElement | null;
  if (!f) return;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const r = await redeem(String(new FormData(f).get("code")));
    if (typeof r === "string") {
      f.outerHTML = restoreForm(r);
      wireRestore();
    } else adopt(r.eventId, r.profileToken, r.displayName);
  };
}

/** A player card or recovery code link opened in a browser (/card/<code>). */
function showCardLink(code: string) {
  const plain = code.replace(/[\s-]/g, "");
  if (plain.length === 6) {
    app.innerHTML = page("Player card", `<div class="card"><p>This is a player card for a booth phone. Show it to the referee, who scans it with the QR Laser Tag app on a booth phone; that phone then plays the game as you.</p><p class="soft">It works once and lasts 10 minutes.</p></div>`);
    return;
  }
  app.innerHTML = page("Recovery code", `<div class="card"><p>This code restores someone's QR Laser Tag games. If it's yours, restore them in this browser, or scan it with the app.</p>
    <button class="primary" id="go">Restore my games here</button><p class="error" id="err" hidden></p></div>`);
  document.getElementById("go")!.onclick = async () => {
    const r = await redeem(code);
    if (typeof r === "string") {
      const el = document.getElementById("err")!;
      el.textContent = r;
      el.hidden = false;
    } else adopt(r.eventId, r.profileToken, r.displayName);
  };
}

/** Recovery code panel: the way to keep games when changing phone or browser. */
function keepPanel(token: string) {
  void token;
  return `<section class="card keep" id="keep">
      <h2>Keep your games</h2>
      <p>Your games are tied to this browser. Save your recovery code to see them on another phone or in the app.</p>
      <button id="showRecovery">Show my recovery code</button>
    </section>`;
}

function wireKeep(token: string) {
  const b = document.getElementById("showRecovery");
  if (!b) return;
  b.onclick = async () => {
    const r = await fetch(`/api/events/${encodeURIComponent(eventId)}/cards`, { method: "POST", headers: { "content-type": "application/json", "x-profile-token": token }, body: JSON.stringify({ kind: "recovery" }) });
    if (!r.ok) return;
    const c = await r.json() as { code: string; qr: string };
    document.getElementById("keep")!.innerHTML = `<h2>Your recovery code</h2>
      <img src="${esc(c.qr)}" alt="Recovery code QR" width="200" height="200">
      <p class="code">${esc(c.code)}</p>
      <p>Take a screenshot or write it down. Anyone with this code can see your games, so keep it to yourself. Enter it on another phone's "Your games" page, or scan it with the app.</p>`;
  };
}

async function showMine() {
  const token = profileToken();
  if (!token) {
    app.innerHTML = page("Your games", `<div class="card"><p>No games on this device yet. Play a game, then come back here on the same phone.</p></div>${restoreForm()}`);
    wireRestore();
    return;
  }
  const r = await fetch(`/api/events/${encodeURIComponent(eventId)}/history`, { headers: { "x-profile-token": token } });
  if (!r.ok) {
    app.innerHTML = page("Your games", `<div class="card"><p>No games found for this phone yet.</p></div>${restoreForm()}`);
    wireRestore();
    return;
  }
  const h = await r.json() as {
    event: { name: string };
    you: { displayName: string };
    games: Array<{ code: string; endedAt: number; team: string; score: number; result: string | null; teamScores: Record<string, number>; players: number }>;
    people: Person[];
  };
  const wins = h.games.filter((g) => g.result === "won").length;
  app.innerHTML = page(
    `${esc(h.you.displayName)}'s games`,
    `<p class="soft">${esc(h.event.name)}. ${h.games.length} ${h.games.length === 1 ? "game" : "games"}${h.games.length ? `, ${wins} won` : ""}.</p>
    <section>
      <h2>Games</h2>
      <ul class="games">${h.games.map((g) => `<li><a class="game" href="/game/${esc(eventId)}/${esc(g.code)}">
        <span class="when">${esc(day(g.endedAt))}</span>
        <span>${team(g.team)} ${g.result ? `<strong class="result ${esc(g.result)}">${esc(g.result === "won" ? "Won" : g.result === "lost" ? "Lost" : "Draw")}</strong>` : ""}</span>
        <span class="soft">${Object.entries(g.teamScores).map(([t, s]) => `${esc(cap(t))} ${s}`).join(" to ")}, you scored ${g.score}</span>
      </a></li>`).join("") || `<li class="soft">No games yet.</li>`}</ul>
    </section>
    <section>
      <h2>People you played</h2>
      <p class="soft">Everyone you played with or against who linked a profile, and their work.</p>
      <ul class="people">${h.people.map(personCard).join("") || `<li class="soft">Nobody with a profile yet.</li>`}</ul>
    </section>
    ${keepPanel(token)}`,
  );
  wireKeep(token);
}

async function showGame(code: string) {
  const r = await fetch(`/api/events/${encodeURIComponent(eventId)}/games/${encodeURIComponent(code)}`);
  if (!r.ok) {
    app.innerHTML = page("Game not found", `<p>That game isn't in the history.</p>`);
    return;
  }
  const { event, game, people } = await r.json() as {
    event: { name: string };
    game: {
      code: string; startedAt: number | null; endedAt: number; teamScores: Record<string, number>;
      players: Array<{ name: string; team: string; profileId: string | null; institution: string | null; score: number; hits: number; eliminations: number; deaths: number; accuracy: number | null }>;
      timeline: Array<{ at: number; kind: string; shooter: string | null; shooterTeam: string | null; target: string | null; targetTeam: string | null; points: number; lines: Array<{ role: string; text: string }>; teamScores: Record<string, number> }>;
      awards: Array<{ award: string; name: string; line: string | null }>;
    };
    people: Person[];
  };
  const start = game.startedAt ?? game.timeline[0]?.at ?? game.endedAt;
  const teams = [...new Set(game.players.map((p) => p.team))];
  const scoreLine = Object.entries(game.teamScores).sort((a, b) => b[1] - a[1]).map(([t, s]) => `${team(t)} <strong>${s}</strong>`).join("  ");
  app.innerHTML = page(
    `Game ${esc(game.code)}`,
    `<p class="soft">${esc(event.name)}, ${esc(day(game.endedAt))}. <a href="/me/${esc(eventId)}">Your games</a></p>
    <div class="card final">${scoreLine || "Free for all"}</div>
    <section>
      <h2>Players</h2>
      ${teams.map((t) => `<h3>${team(t) || "Players"}</h3><div class="scroll-x"><table>
        <thead><tr><th>Player</th><th>Points</th><th>Hits</th><th>Knockouts</th><th>Out</th><th>Accuracy</th></tr></thead>
        <tbody>${game.players.filter((p) => p.team === t).sort((a, b) => b.score - a.score).map((p) => `<tr><td>${esc(p.name)}${p.institution ? `<div class="soft small">${esc(p.institution)}</div>` : ""}</td><td>${p.score}</td><td>${p.hits}</td><td>${p.eliminations}</td><td>${p.deaths}</td><td>${p.accuracy === null ? "" : `${p.accuracy}%`}</td></tr>`).join("")}</tbody>
      </table></div>`).join("")}
    </section>
    ${game.awards.length ? `<section><h2>Awards</h2><ul class="awards">${game.awards.map((a) => `<li><span class="award">${esc(a.award)}</span> <strong>${esc(a.name)}</strong>${a.line ? `<div class="soft">${esc(a.line)}</div>` : ""}</li>`).join("")}</ul></section>` : ""}
    <section>
      <h2>How it went</h2>
      <ol class="timeline">${game.timeline.map((e) => `<li class="${esc(e.kind)}">
        <span class="t">${mmss(e.at - start)}</span>
        <div>${e.kind === "commentary"
          ? `<em>${esc(e.lines[0]?.text ?? "")}</em>`
          : `<strong>${esc(e.shooter)}</strong> ${e.kind === "elimination" ? "knocked out" : "tagged"} <strong>${esc(e.target)}</strong> <span class="soft">+${e.points}</span>
             ${e.lines.filter((l) => l.role !== "commentary").map((l) => `<div class="line ${esc(l.role)}">${esc(l.text)}</div>`).join("")}
             <div class="soft small">${Object.entries(e.teamScores).map(([t, s]) => `${esc(cap(t))} ${s}`).join(", ")}</div>`}
        </div></li>`).join("") || `<li class="soft">No hits in this game.</li>`}</ol>
    </section>
    ${people.length ? `<section><h2>Who played</h2><ul class="people">${people.map(personCard).join("")}</ul></section>` : ""}`,
  );
}

function page(title: string, body: string) {
  return `<main class="history"><h1>${title}</h1>${body}</main>`;
}

if (parts[0] === "game" && parts[2]) void showGame(parts[2].toUpperCase());
else if (parts[0] === "card" && parts[1]) showCardLink(decodeURIComponent(parts[1]));
else void showMine();

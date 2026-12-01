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

async function showMine() {
  const token = profileToken();
  if (!token) {
    app.innerHTML = page("Your games", `<div class="card"><p>No games on this device yet. Play a game, then come back here on the same phone.</p></div>`);
    return;
  }
  const r = await fetch(`/api/events/${encodeURIComponent(eventId)}/history`, { headers: { "x-profile-token": token } });
  if (!r.ok) {
    app.innerHTML = page("Your games", `<div class="card"><p>No games found for this phone yet.</p></div>`);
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
    </section>`,
  );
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
else void showMine();

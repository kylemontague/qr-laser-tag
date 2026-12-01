var c=document.getElementById("app"),t=e=>String(e??"").replace(/[&<>"']/g,n=>`&#${n.charCodeAt(0)};`),d=location.pathname.split("/").filter(Boolean),l=(d[1]??"").toUpperCase(),w={BEST_PAPER:"Best Paper",HONORABLE_MENTION:"Honourable Mention"};function k(){let e=new URLSearchParams(location.hash.slice(1)).get("t");try{let n=JSON.parse(localStorage.getItem("qrlt.profiles")??"{}");return e&&(n[l]=e,localStorage.setItem("qrlt.profiles",JSON.stringify(n)),history.replaceState(null,"",location.pathname)),n[l]??e}catch{return e}}var f=e=>new Intl.DateTimeFormat("en-GB",{weekday:"short",hour:"2-digit",minute:"2-digit"}).format(new Date(e)),b=e=>{let n=Math.max(0,Math.round(e/1e3));return`${Math.floor(n/60)}:${String(n%60).padStart(2,"0")}`},$=e=>e.charAt(0).toUpperCase()+e.slice(1),h=e=>e&&e!=="solo"?`<span class="team team-${t(e)}">${t($(e))}</span>`:"";function A(e){return e.length?`<ul class="works">${e.map(n=>`<li><a href="${t(n.link)}" target="_blank" rel="noopener">${n.award?`<span class="award">${t(w[n.award]??n.award)}</span> `:""}${t(n.title)}</a>${n.venue?` <span class="soft">${t(n.venue)}</span>`:""}</li>`).join("")}</ul>`:""}function y(e){let n=[e.teammate?`team-mate ${e.teammate===1?"once":`${e.teammate} times`}`:"",e.opponent?`opponent ${e.opponent===1?"once":`${e.opponent} times`}`:""].filter(Boolean).join(", ");return`<li class="person">
    <div class="who"><strong>${t(e.name)}</strong>${e.institution?` <span class="soft">${t(e.institution)}</span>`:""}</div>
    ${n?`<div class="soft small">Your ${t(n)}</div>`:""}
    ${e.topic?`<div class="small">Works on ${t(e.topic)}</div>`:""}
    ${A(e.works)}
    ${!e.works.length&&e.champion?`<div class="small">Recommends <a href="${t(e.champion.link)}" target="_blank" rel="noopener">${t(e.champion.title)}</a></div>`:""}
  </li>`}async function j(){let e=k();if(!e){c.innerHTML=m("Your games",'<div class="card"><p>No games on this device yet. Play a game, then come back here on the same phone.</p></div>');return}let n=await fetch(`/api/events/${encodeURIComponent(l)}/history`,{headers:{"x-profile-token":e}});if(!n.ok){c.innerHTML=m("Your games",'<div class="card"><p>No games found for this phone yet.</p></div>');return}let i=await n.json(),r=i.games.filter(o=>o.result==="won").length;c.innerHTML=m(`${t(i.you.displayName)}'s games`,`<p class="soft">${t(i.event.name)}. ${i.games.length} ${i.games.length===1?"game":"games"}${i.games.length?`, ${r} won`:""}.</p>
    <section>
      <h2>Games</h2>
      <ul class="games">${i.games.map(o=>`<li><a class="game" href="/game/${t(l)}/${t(o.code)}">
        <span class="when">${t(f(o.endedAt))}</span>
        <span>${h(o.team)} ${o.result?`<strong class="result ${t(o.result)}">${t(o.result==="won"?"Won":o.result==="lost"?"Lost":"Draw")}</strong>`:""}</span>
        <span class="soft">${Object.entries(o.teamScores).map(([p,u])=>`${t($(p))} ${u}`).join(" to ")}, you scored ${o.score}</span>
      </a></li>`).join("")||'<li class="soft">No games yet.</li>'}</ul>
    </section>
    <section>
      <h2>People you played</h2>
      <p class="soft">Everyone you played with or against who linked a profile, and their work.</p>
      <ul class="people">${i.people.map(y).join("")||'<li class="soft">Nobody with a profile yet.</li>'}</ul>
    </section>`)}async function S(e){let n=await fetch(`/api/events/${encodeURIComponent(l)}/games/${encodeURIComponent(e)}`);if(!n.ok){c.innerHTML=m("Game not found","<p>That game isn't in the history.</p>");return}let{event:i,game:r,people:o}=await n.json(),p=r.startedAt??r.timeline[0]?.at??r.endedAt,u=[...new Set(r.players.map(s=>s.team))],v=Object.entries(r.teamScores).sort((s,a)=>a[1]-s[1]).map(([s,a])=>`${h(s)} <strong>${a}</strong>`).join("  ");c.innerHTML=m(`Game ${t(r.code)}`,`<p class="soft">${t(i.name)}, ${t(f(r.endedAt))}. <a href="/me/${t(l)}">Your games</a></p>
    <div class="card final">${v||"Free for all"}</div>
    <section>
      <h2>Players</h2>
      ${u.map(s=>`<h3>${h(s)||"Players"}</h3><div class="scroll-x"><table>
        <thead><tr><th>Player</th><th>Points</th><th>Hits</th><th>Knockouts</th><th>Out</th><th>Accuracy</th></tr></thead>
        <tbody>${r.players.filter(a=>a.team===s).sort((a,g)=>g.score-a.score).map(a=>`<tr><td>${t(a.name)}${a.institution?`<div class="soft small">${t(a.institution)}</div>`:""}</td><td>${a.score}</td><td>${a.hits}</td><td>${a.eliminations}</td><td>${a.deaths}</td><td>${a.accuracy===null?"":`${a.accuracy}%`}</td></tr>`).join("")}</tbody>
      </table></div>`).join("")}
    </section>
    ${r.awards.length?`<section><h2>Awards</h2><ul class="awards">${r.awards.map(s=>`<li><span class="award">${t(s.award)}</span> <strong>${t(s.name)}</strong>${s.line?`<div class="soft">${t(s.line)}</div>`:""}</li>`).join("")}</ul></section>`:""}
    <section>
      <h2>How it went</h2>
      <ol class="timeline">${r.timeline.map(s=>`<li class="${t(s.kind)}">
        <span class="t">${b(s.at-p)}</span>
        <div>${s.kind==="commentary"?`<em>${t(s.lines[0]?.text??"")}</em>`:`<strong>${t(s.shooter)}</strong> ${s.kind==="elimination"?"knocked out":"tagged"} <strong>${t(s.target)}</strong> <span class="soft">+${s.points}</span>
             ${s.lines.filter(a=>a.role!=="commentary").map(a=>`<div class="line ${t(a.role)}">${t(a.text)}</div>`).join("")}
             <div class="soft small">${Object.entries(s.teamScores).map(([a,g])=>`${t($(a))} ${g}`).join(", ")}</div>`}
        </div></li>`).join("")||'<li class="soft">No hits in this game.</li>'}</ol>
    </section>
    ${o.length?`<section><h2>Who played</h2><ul class="people">${o.map(y).join("")}</ul></section>`:""}`)}function m(e,n){return`<main class="history"><h1>${e}</h1>${n}</main>`}d[0]==="game"&&d[2]?S(d[2].toUpperCase()):j();

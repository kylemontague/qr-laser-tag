var c=document.getElementById("app"),n=e=>String(e??"").replace(/[&<>"']/g,t=>`&#${t.charCodeAt(0)};`),l=location.pathname.split("/").filter(Boolean),d=(l[1]??"").toUpperCase(),S={BEST_PAPER:"Best Paper",HONORABLE_MENTION:"Honourable Mention"};function T(){let e=new URLSearchParams(location.hash.slice(1)).get("t");try{let t=JSON.parse(localStorage.getItem("qrlt.profiles")??"{}");return e&&(t[d]=e,localStorage.setItem("qrlt.profiles",JSON.stringify(t)),history.replaceState(null,"",location.pathname)),t[d]??e}catch{return e}}var w=e=>new Intl.DateTimeFormat("en-GB",{weekday:"short",hour:"2-digit",minute:"2-digit"}).format(new Date(e)),I=e=>{let t=Math.max(0,Math.round(e/1e3));return`${Math.floor(t/60)}:${String(t%60).padStart(2,"0")}`},f=e=>e.charAt(0).toUpperCase()+e.slice(1),u=e=>e&&e!=="solo"?`<span class="team team-${n(e)}">${n(f(e))}</span>`:"";function A(e){return e.length?`<ul class="works">${e.map(t=>`<li><a href="${n(t.link)}" target="_blank" rel="noopener">${t.award?`<span class="award">${n(S[t.award]??t.award)}</span> `:""}${n(t.title)}</a>${t.venue?` <span class="soft">${n(t.venue)}</span>`:""}</li>`).join("")}</ul>`:""}function v(e){let t=[e.teammate?`team-mate ${e.teammate===1?"once":`${e.teammate} times`}`:"",e.opponent?`opponent ${e.opponent===1?"once":`${e.opponent} times`}`:""].filter(Boolean).join(", ");return`<li class="person">
    <div class="who"><strong>${n(e.name)}</strong>${e.institution?` <span class="soft">${n(e.institution)}</span>`:""}</div>
    ${t?`<div class="soft small">Your ${n(t)}</div>`:""}
    ${e.topic?`<div class="small">Works on ${n(e.topic)}</div>`:""}
    ${A(e.works)}
    ${!e.works.length&&e.champion?`<div class="small">Recommends <a href="${n(e.champion.link)}" target="_blank" rel="noopener">${n(e.champion.title)}</a></div>`:""}
  </li>`}function b(e,t,s){try{let o=JSON.parse(localStorage.getItem("qrlt.profiles")??"{}");if(o[e]&&o[e]!==t&&!confirm(`This browser already has games from this event. Replace them with ${s??"this player"}'s? Only do this if the recovery code is yours.`))return;o[e]=t,localStorage.setItem("qrlt.profiles",JSON.stringify(o))}catch{}location.href=`/me/${encodeURIComponent(e)}${location.protocol==="https:",""}#t=${encodeURIComponent(t)}`}async function k(e){let t=await fetch(`/api/cards/${encodeURIComponent(e)}/redeem`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({purpose:"restore"})}),s=await t.json().catch(()=>({}));return t.ok?s:s.detail??"That code wasn't recognised."}function $(e=""){return`<form id="restore" class="card restore">
      <h2>Played on another phone?</h2>
      <p>Enter your recovery code to bring your games here.</p>
      <label>Recovery code <input name="code" required autocapitalize="characters" autocomplete="off" placeholder="K7QXM-2PA9B"></label>
      ${e?`<p class="error">${n(e)}</p>`:""}
      <button class="primary">Restore my games</button>
    </form>`}function y(){let e=document.getElementById("restore");e&&(e.onsubmit=async t=>{t.preventDefault();let s=await k(String(new FormData(e).get("code")));typeof s=="string"?(e.outerHTML=$(s),y()):b(s.eventId,s.profileToken,s.displayName)})}function j(e){if(e.replace(/[\s-]/g,"").length===6){c.innerHTML=m("Player card",'<div class="card"><p>This is a player card for a booth phone. Show it to the referee, who scans it with the QR Laser Tag app on a booth phone; that phone then plays the game as you.</p><p class="soft">It works once and lasts 10 minutes.</p></div>');return}c.innerHTML=m("Recovery code",`<div class="card"><p>This code restores someone's QR Laser Tag games. If it's yours, restore them in this browser, or scan it with the app.</p>
    <button class="primary" id="go">Restore my games here</button><p class="error" id="err" hidden></p></div>`),document.getElementById("go").onclick=async()=>{let s=await k(e);if(typeof s=="string"){let o=document.getElementById("err");o.textContent=s,o.hidden=!1}else b(s.eventId,s.profileToken,s.displayName)}}function P(e){return`<section class="card keep" id="keep">
      <h2>Keep your games</h2>
      <p>Your games are tied to this browser. Save your recovery code to see them on another phone or in the app.</p>
      <button id="showRecovery">Show my recovery code</button>
    </section>`}function N(e){let t=document.getElementById("showRecovery");t&&(t.onclick=async()=>{let s=await fetch(`/api/events/${encodeURIComponent(d)}/cards`,{method:"POST",headers:{"content-type":"application/json","x-profile-token":e},body:JSON.stringify({kind:"recovery"})});if(!s.ok)return;let o=await s.json();document.getElementById("keep").innerHTML=`<h2>Your recovery code</h2>
      <img src="${n(o.qr)}" alt="Recovery code QR" width="200" height="200">
      <p class="code">${n(o.code)}</p>
      <p>Take a screenshot or write it down. Anyone with this code can see your games, so keep it to yourself. Enter it on another phone's "Your games" page, or scan it with the app.</p>`})}async function L(){let e=T();if(!e){c.innerHTML=m("Your games",`<div class="card"><p>No games on this device yet. Play a game, then come back here on the same phone.</p></div>${$()}`),y();return}let t=await fetch(`/api/events/${encodeURIComponent(d)}/history`,{headers:{"x-profile-token":e}});if(!t.ok){c.innerHTML=m("Your games",`<div class="card"><p>No games found for this phone yet.</p></div>${$()}`),y();return}let s=await t.json(),o=s.games.filter(i=>i.result==="won").length;c.innerHTML=m(`${n(s.you.displayName)}'s games`,`<p class="soft">${n(s.event.name)}. ${s.games.length} ${s.games.length===1?"game":"games"}${s.games.length?`, ${o} won`:""}.</p>
    <section>
      <h2>Games</h2>
      <ul class="games">${s.games.map(i=>`<li><a class="game" href="/game/${n(d)}/${n(i.code)}">
        <span class="when">${n(w(i.endedAt))}</span>
        <span>${u(i.team)} ${i.result?`<strong class="result ${n(i.result)}">${n(i.result==="won"?"Won":i.result==="lost"?"Lost":"Draw")}</strong>`:""}</span>
        <span class="soft">${Object.entries(i.teamScores).map(([p,h])=>`${n(f(p))} ${h}`).join(" to ")}, you scored ${i.score}</span>
      </a></li>`).join("")||'<li class="soft">No games yet.</li>'}</ul>
    </section>
    <section>
      <h2>People you played</h2>
      <p class="soft">Everyone you played with or against who linked a profile, and their work.</p>
      <ul class="people">${s.people.map(v).join("")||'<li class="soft">Nobody with a profile yet.</li>'}</ul>
    </section>
    ${P(e)}`),N(e)}async function M(e){let t=await fetch(`/api/events/${encodeURIComponent(d)}/games/${encodeURIComponent(e)}`);if(!t.ok){c.innerHTML=m("Game not found","<p>That game isn't in the history.</p>");return}let{event:s,game:o,people:i}=await t.json(),p=o.startedAt??o.timeline[0]?.at??o.endedAt,h=[...new Set(o.players.map(r=>r.team))],R=Object.entries(o.teamScores).sort((r,a)=>a[1]-r[1]).map(([r,a])=>`${u(r)} <strong>${a}</strong>`).join("  ");c.innerHTML=m(`Game ${n(o.code)}`,`<p class="soft">${n(s.name)}, ${n(w(o.endedAt))}. <a href="/me/${n(d)}">Your games</a></p>
    <div class="card final">${R||"Free for all"}</div>
    <section>
      <h2>Players</h2>
      ${h.map(r=>`<h3>${u(r)||"Players"}</h3><div class="scroll-x"><table>
        <thead><tr><th>Player</th><th>Points</th><th>Hits</th><th>Knockouts</th><th>Out</th><th>Accuracy</th></tr></thead>
        <tbody>${o.players.filter(a=>a.team===r).sort((a,g)=>g.score-a.score).map(a=>`<tr><td>${n(a.name)}${a.institution?`<div class="soft small">${n(a.institution)}</div>`:""}</td><td>${a.score}</td><td>${a.hits}</td><td>${a.eliminations}</td><td>${a.deaths}</td><td>${a.accuracy===null?"":`${a.accuracy}%`}</td></tr>`).join("")}</tbody>
      </table></div>`).join("")}
    </section>
    ${o.awards.length?`<section><h2>Awards</h2><ul class="awards">${o.awards.map(r=>`<li><span class="award">${n(r.award)}</span> <strong>${n(r.name)}</strong>${r.line?`<div class="soft">${n(r.line)}</div>`:""}</li>`).join("")}</ul></section>`:""}
    <section>
      <h2>How it went</h2>
      <ol class="timeline">${o.timeline.map(r=>`<li class="${n(r.kind)}">
        <span class="t">${I(r.at-p)}</span>
        <div>${r.kind==="commentary"?`<em>${n(r.lines[0]?.text??"")}</em>`:`<strong>${n(r.shooter)}</strong> ${r.kind==="elimination"?"knocked out":"tagged"} <strong>${n(r.target)}</strong> <span class="soft">+${r.points}</span>
             ${r.lines.filter(a=>a.role!=="commentary").map(a=>`<div class="line ${n(a.role)}">${n(a.text)}</div>`).join("")}
             <div class="soft small">${Object.entries(r.teamScores).map(([a,g])=>`${n(f(a))} ${g}`).join(", ")}</div>`}
        </div></li>`).join("")||'<li class="soft">No hits in this game.</li>'}</ol>
    </section>
    ${i.length?`<section><h2>Who played</h2><ul class="people">${i.map(v).join("")}</ul></section>`:""}`)}function m(e,t){return`<main class="history"><h1>${e}</h1>${t}</main>`}l[0]==="game"&&l[2]?M(l[2].toUpperCase()):l[0]==="card"&&l[1]?j(decodeURIComponent(l[1])):L();

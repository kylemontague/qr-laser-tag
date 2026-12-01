function S(t,e){return`${t.replace(/\/+$/,"")}/join/${encodeURIComponent(e.toUpperCase())}`}function q(t){return`qrlasertag://join?url=${encodeURIComponent(t)}`}var j=document.getElementById("app"),r=t=>String(t??"").replace(/[&<>"']/g,e=>`&#${e.charCodeAt(0)};`),p=(location.pathname.split("/").filter(Boolean)[1]??"").toUpperCase(),C=`qrlt.queue.${p}`,d={get:t=>{try{return localStorage.getItem(t)}catch{return null}},set:(t,e)=>{try{e===null?localStorage.removeItem(t):localStorage.setItem(t,e)}catch{}}};function J(t){let e=JSON.parse(d.get("qrlt.profiles")??"{}");e[p]=t,d.set("qrlt.profiles",JSON.stringify(e))}var l=null,w=null,o=null,E="",U=0,b="",A=null,I=0,u=null;async function R(){if(w){try{let t=await fetch(`/api/events/${encodeURIComponent(p)}/cards`,{method:"POST",headers:{"content-type":"application/json","x-profile-token":w.profileToken},body:JSON.stringify({kind:"card"})});if(!t.ok)throw new Error;u=await t.json()}catch{b="Couldn't make your player card. Try again."}$()}}var s=null;function L(){try{s??(s=new AudioContext);let t=s.currentTime;for(let e of[660,880,1320,880,1320]){let a=s.createOscillator(),n=s.createGain();a.type="sine",a.frequency.value=e,n.gain.setValueAtTime(.2,t),n.gain.exponentialRampToValueAtTime(.001,t+.18),a.connect(n).connect(s.destination),a.start(t),a.stop(t+.18),t+=.16}}catch{}}function x(t,e){L(),navigator.vibrate?.([300,120,300,120,600]);try{"Notification"in window&&Notification.permission==="granted"&&new Notification(t,{body:e,tag:"qrlt-queue"})}catch{}}function O(t,e){!e||t===e.status||(e.status==="called"&&t!==null&&x("It's your turn!",`Game ${e.game?.n} starts at ${i(e.game.plannedStart)}. Check in by ${i(e.game.checkInClosesAt)}.`),e.status==="released"&&t==="called"&&x("You missed check-in","Your place went to someone else. You can rejoin the queue."))}function N(){l=new WebSocket(`${location.protocol==="https:"?"wss":"ws"}://${location.host}/queue`),l.onopen=()=>{I=0,l.send(JSON.stringify({type:"hello",eventId:p,token:d.get(C)}))},l.onmessage=t=>{let e=JSON.parse(String(t.data));if(e.type==="error"){b=e.message,$();return}b="",E=e.eventName,o=e.booth,U=e.booth.now-Date.now(),e.token&&d.set(C,e.token),e.entry&&J(e.entry.profileToken),O(A,e.entry),A=e.entry?.status??null,w=e.entry,$()},l.onclose=()=>{setTimeout(N,Math.min(8e3,500*2**I++))}}var f=t=>l?.readyState===WebSocket.OPEN&&l.send(JSON.stringify(t)),B=()=>Date.now()+U,i=t=>new Intl.DateTimeFormat("en-GB",{hour:"2-digit",minute:"2-digit"}).format(new Date(t));function y(t){let e=Math.max(0,Math.round((t-B())/1e3));if(e<60)return`${e} s`;let a=Math.floor(e/60),n=e%60;return a<10?`${a} min ${String(n).padStart(2,"0")} s`:`${a} min`}function $(){let t=w,e=t?.game,a="Notification"in window&&Notification.permission==="default",n="";if(!o)n='<p class="soft">Connecting\u2026</p>';else if(!t||t.status==="left")n=o.open?`<form id="signup" class="card">
          <h2>Join the queue</h2>
          <p>${o.nextFreeStart?`The next free game starts at about <strong>${i(o.nextFreeStart)}</strong>.`:"Games start every few minutes."} ${o.capacity/2} v ${o.capacity/2} games.</p>
          <label>Your name <input name="name" required maxlength="40" autocomplete="nickname" value="${r(d.get("qrlt.name")??"")}"></label>
          <label class="check"><input type="checkbox" name="single"> Happy to fill a gap in any team: you may play sooner</label>
          <button class="primary">Sign up</button>
        </form>`:'<div class="card"><h2>The queue is closed for now</h2><p>Ask at the booth when the next games are.</p></div>';else if(t.status==="waiting"&&e)n=`<div class="card">
        <p class="kicker">You're in game ${e.n}</p>
        <p class="big">${i(e.plannedStart)}</p>
        <p>Starts in about <strong data-until="${e.plannedStart}">${y(e.plannedStart)}</strong>${e.gamesAhead?`, after ${e.gamesAhead} ${e.gamesAhead===1?"game":"games"}`:""}.</p>
        <p class="soft">We'll buzz you at about ${i(e.callAt)} to get ready. Check-in closes at ${i(e.checkInClosesAt)}.</p>
      </div>
      <label class="check card"><input type="checkbox" id="single" ${t.singleRider?"checked":""}> Happy to fill a gap in any team: if someone doesn't turn up for an earlier game, you can take their place</label>`;else if(t.status==="waiting")n=`<div class="card"><p class="kicker">You're in the queue</p><p>All upcoming games are full. You'll get a game as soon as one opens.</p></div>`;else if(t.status==="called"&&e)n=`<div class="card alert">
        <p class="kicker">It's your turn</p>
        <p class="big">Game ${e.n}</p>
        <p>Starts at <strong>${i(e.plannedStart)}</strong>. Check in before <strong>${i(e.checkInClosesAt)}</strong>, <span data-until="${e.checkInClosesAt}">${y(e.checkInClosesAt)}</span> from now.</p>
        <button class="primary" id="checkin">I'm here: check in</button>
        <button id="card">Borrowing a booth phone? Show my player card</button>
      </div>
      ${T()}`;else if((t.status==="checked_in"||t.status==="playing")&&e?.code){let m=S(location.origin,e.code),c=o.config.allowCameraPlayers===!0;n=`<div class="card">
        <p class="kicker">${t.status==="playing"?"You're playing":"You're checked in"}</p>
        <p class="big">Game ${e.n}</p>
        ${t.status==="checked_in"?`<p>Starts at <strong>${i(e.plannedStart)}</strong>, in <span data-until="${e.plannedStart}">${y(e.plannedStart)}</span>. At the booth, pick up a scanner and a bib.</p>`:""}
        <p>Play with the QR Laser Tag app on your phone, or borrow a booth phone.</p>
        <div class="actions">
          <a class="button primary" href="${r(q(m))}">Open in the app</a>
          <button id="card">Use a booth phone</button>
          ${c?`<a class="button" href="/join/${r(e.code)}">Try in this browser</a>`:""}
        </div>
      </div>
      ${T()}`}else t.status==="released"?n='<div class="card"><p class="kicker">You missed check-in</p><p>Your place went to someone else. You can rejoin the queue for a later game.</p><button class="primary" id="rejoin">Rejoin the queue</button></div>':t.status==="done"&&(n=`<div class="card"><p class="kicker">Thanks for playing</p>
        <p>See the game again, the scores and the people you played with.</p>
        <div class="actions"><a class="button primary" href="/me/${r(p)}">Your games</a><button id="rejoin">Queue again</button></div></div>`);let Y=t&&["waiting","called","checked_in"].includes(t.status);j.innerHTML=`
    <main class="queue">
      <p class="soft">${r(E)}</p>
      <h1>QR Laser Tag</h1>
      ${b?`<p class="error" role="alert">${r(b)}</p>`:""}
      <div aria-live="polite">${n}</div>
      ${a&&t&&["waiting","called"].includes(t.status)?`<button id="alerts">Buzz me with a notification too</button><p class="soft small">Keep this page open, or allow notifications, so we can tell you when it's your turn.</p>`:""}
      ${o?.current?`<p class="soft small">Game ${o.current.n} is being played now. <a href="/booth/${r(p)}">Watch the scoreboard</a></p>`:""}
      ${Y?'<button class="link" id="leave">Leave the queue</button>':""}
    </main>`;let k=document.getElementById("signup");k&&(k.onsubmit=m=>{m.preventDefault(),s??(s=new AudioContext);let c=new FormData(k),h=String(c.get("name")).trim();d.set("qrlt.name",h),f({type:"signup",name:h,singleRider:c.get("single")==="on"})});let g=(m,c)=>{let h=document.getElementById(m);h&&(h.onclick=c)};g("checkin",()=>f({type:"checkin"})),g("card",()=>{R()}),g("rejoin",()=>f({type:"rejoin"})),g("leave",()=>{confirm("Leave the queue? You'll lose your place.")&&f({type:"leave"})}),g("alerts",()=>{s??(s=new AudioContext),Notification.requestPermission().then($)});let v=document.getElementById("single");v&&(v.onchange=()=>f({type:"single_rider",on:v.checked}))}function T(){return u?`<div class="card player-card">
      <p class="kicker">Your player card</p>
      <img src="${r(u.qr)}" alt="Player card QR code" width="240" height="240">
      <p class="code">${r(u.code)}</p>
      <p>Show this to the referee. A booth phone scans it and plays this game as you, so your papers and history come with you. It works once, for <span data-until="${u.expiresAt}">${y(u.expiresAt)}</span>.</p>
    </div>`:""}setInterval(()=>{document.querySelectorAll("[data-until]").forEach(t=>t.textContent=y(Number(t.dataset.until)))},1e3);N();$();

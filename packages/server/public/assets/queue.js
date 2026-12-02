import{a as S,b as q}from"./chunk-OHOLIZUZ.js";import"./chunk-EZ4WPP63.js";var B=document.getElementById("app"),s=t=>String(t??"").replace(/[&<>"']/g,e=>`&#${e.charCodeAt(0)};`),p=(location.pathname.split("/").filter(Boolean)[1]??"").toUpperCase(),A=`qrlt.queue.${p}`,d={get:t=>{try{return localStorage.getItem(t)}catch{return null}},set:(t,e)=>{try{e===null?localStorage.removeItem(t):localStorage.setItem(t,e)}catch{}}};function M(t){let e=JSON.parse(d.get("qrlt.profiles")??"{}");e[p]=t,d.set("qrlt.profiles",JSON.stringify(e))}var l=null,$=null,o=null,x="",N=0,b="",C=null,I=0,u=null;async function O(){if($){try{let t=await fetch(`/api/events/${encodeURIComponent(p)}/cards`,{method:"POST",headers:{"content-type":"application/json","x-profile-token":$.profileToken},body:JSON.stringify({kind:"card"})});if(!t.ok)throw new Error;u=await t.json()}catch{b="Couldn't make your player card. Try again."}k()}}var i=null;function Q(){try{i??(i=new AudioContext);let t=i.currentTime;for(let e of[660,880,1320,880,1320]){let a=i.createOscillator(),n=i.createGain();a.type="sine",a.frequency.value=e,n.gain.setValueAtTime(.2,t),n.gain.exponentialRampToValueAtTime(.001,t+.18),a.connect(n).connect(i.destination),a.start(t),a.stop(t+.18),t+=.16}}catch{}}function T(t,e){Q(),navigator.vibrate?.([300,120,300,120,600]);try{"Notification"in window&&Notification.permission==="granted"&&new Notification(t,{body:e,tag:"qrlt-queue"})}catch{}}function J(t,e){!e||t===e.status||(e.status==="called"&&t!==null&&T("It's your turn!",`Game ${e.game?.n} starts at ${r(e.game.plannedStart)}. Check in by ${r(e.game.checkInClosesAt)}.`),e.status==="released"&&t==="called"&&T("You missed check-in","Your place went to someone else. You can rejoin the queue."))}function Y(){l=new WebSocket(`${location.protocol==="https:"?"wss":"ws"}://${location.host}/queue`),l.onopen=()=>{I=0,l.send(JSON.stringify({type:"hello",eventId:p,token:d.get(A)}))},l.onmessage=t=>{let e=JSON.parse(String(t.data));if(e.type==="error"){b=e.message,k();return}b="",x=e.eventName,o=e.booth,N=e.booth.now-Date.now(),e.token&&d.set(A,e.token),e.entry&&M(e.entry.profileToken),J(C,e.entry),C=e.entry?.status??null,$=e.entry,k()},l.onclose=()=>{setTimeout(Y,Math.min(8e3,500*2**I++))}}var f=t=>l?.readyState===WebSocket.OPEN&&l.send(JSON.stringify(t)),L=()=>Date.now()+N,r=t=>new Intl.DateTimeFormat("en-GB",{hour:"2-digit",minute:"2-digit"}).format(new Date(t));function y(t){let e=Math.max(0,Math.round((t-L())/1e3));if(e<60)return`${e} s`;let a=Math.floor(e/60),n=e%60;return a<10?`${a} min ${String(n).padStart(2,"0")} s`:`${a} min`}function k(){let t=$,e=t?.game,a="Notification"in window&&Notification.permission==="default",n="";if(!o)n='<p class="soft">Connecting\u2026</p>';else if(!t||t.status==="left")n=o.open?`<form id="signup" class="card">
          <h2>Join the queue</h2>
          <p>${o.nextFreeStart?`The next free game starts at about <strong>${r(o.nextFreeStart)}</strong>.`:"Games start every few minutes."} ${o.capacity/2} v ${o.capacity/2} games.</p>
          <label>Your name <input name="name" required maxlength="40" autocomplete="nickname" value="${s(d.get("qrlt.name")??"")}"></label>
          <label class="check"><input type="checkbox" name="single"> Happy to fill a gap in any team: you may play sooner</label>
          <button class="primary">Sign up</button>
        </form>`:'<div class="card"><h2>The queue is closed for now</h2><p>Ask at the booth when the next games are.</p></div>';else if(t.status==="waiting"&&e)n=`<div class="card">
        <p class="kicker">You're in game ${e.n}</p>
        <p class="big">${r(e.plannedStart)}</p>
        <p>Starts in about <strong data-until="${e.plannedStart}">${y(e.plannedStart)}</strong>${e.gamesAhead?`, after ${e.gamesAhead} ${e.gamesAhead===1?"game":"games"}`:""}.</p>
        <p class="soft">We'll buzz you at about ${r(e.callAt)} to get ready. Check-in closes at ${r(e.checkInClosesAt)}.</p>
      </div>
      <label class="check card"><input type="checkbox" id="single" ${t.singleRider?"checked":""}> Happy to fill a gap in any team: if someone doesn't turn up for an earlier game, you can take their place</label>`;else if(t.status==="waiting")n=`<div class="card"><p class="kicker">You're in the queue</p><p>All upcoming games are full. You'll get a game as soon as one opens.</p></div>`;else if(t.status==="called"&&e)n=`<div class="card alert">
        <p class="kicker">It's your turn</p>
        <p class="big">Game ${e.n}</p>
        <p>Starts at <strong>${r(e.plannedStart)}</strong>. Check in before <strong>${r(e.checkInClosesAt)}</strong>, <span data-until="${e.checkInClosesAt}">${y(e.checkInClosesAt)}</span> from now.</p>
        <button class="primary" id="checkin">I'm here: check in</button>
        <button id="card">Borrowing a booth phone? Show my player card</button>
      </div>
      ${E()}`;else if((t.status==="checked_in"||t.status==="playing")&&e?.code){let m=S(location.origin,e.code),c=o.config.allowCameraPlayers===!0;n=`<div class="card">
        <p class="kicker">${t.status==="playing"?"You're playing":"You're checked in"}</p>
        <p class="big">Game ${e.n}</p>
        ${t.status==="checked_in"?`<p>Starts at <strong>${r(e.plannedStart)}</strong>, in <span data-until="${e.plannedStart}">${y(e.plannedStart)}</span>. At the booth, pick up a scanner and a bib.</p>`:""}
        <p>Play with the QR Laser Tag app on your phone, or borrow a booth phone.</p>
        <div class="actions">
          <a class="button primary" href="${s(q(m))}">Open in the app</a>
          <button id="card">Use a booth phone</button>
          ${c?`<a class="button" href="/join/${s(e.code)}">Try in this browser</a>`:""}
        </div>
      </div>
      ${E()}`}else t.status==="released"?n='<div class="card"><p class="kicker">You missed check-in</p><p>Your place went to someone else. You can rejoin the queue for a later game.</p><button class="primary" id="rejoin">Rejoin the queue</button></div>':t.status==="done"&&(n=`<div class="card"><p class="kicker">Thanks for playing</p>
        <p>See the game again, the scores and the people you played with.</p>
        <div class="actions"><a class="button primary" href="/me/${s(p)}">Your games</a><button id="rejoin">Queue again</button></div></div>`);let j=t&&["waiting","called","checked_in"].includes(t.status);B.innerHTML=`
    <main class="queue">
      ${document.documentElement.dataset.logo?`<img class="event-logo" src="${s(document.documentElement.dataset.logo)}" alt="Event logo">`:""}
      <p class="soft">${s(x)}</p>
      <h1>QR Laser Tag</h1>
      ${b?`<p class="error" role="alert">${s(b)}</p>`:""}
      <div aria-live="polite">${n}</div>
      ${a&&t&&["waiting","called"].includes(t.status)?`<button id="alerts">Buzz me with a notification too</button><p class="soft small">Keep this page open, or allow notifications, so we can tell you when it's your turn.</p>`:""}
      ${o?.current?`<p class="soft small">Game ${o.current.n} is being played now. <a href="/booth/${s(p)}">Watch the scoreboard</a></p>`:""}
      ${j?'<button class="link" id="leave">Leave the queue</button>':""}
    </main>`;let w=document.getElementById("signup");w&&(w.onsubmit=m=>{m.preventDefault(),i??(i=new AudioContext);let c=new FormData(w),h=String(c.get("name")).trim();d.set("qrlt.name",h),f({type:"signup",name:h,singleRider:c.get("single")==="on"})});let g=(m,c)=>{let h=document.getElementById(m);h&&(h.onclick=c)};g("checkin",()=>f({type:"checkin"})),g("card",()=>{O()}),g("rejoin",()=>f({type:"rejoin"})),g("leave",()=>{confirm("Leave the queue? You'll lose your place.")&&f({type:"leave"})}),g("alerts",()=>{i??(i=new AudioContext),Notification.requestPermission().then(k)});let v=document.getElementById("single");v&&(v.onchange=()=>f({type:"single_rider",on:v.checked}))}function E(){return u?`<div class="card player-card">
      <p class="kicker">Your player card</p>
      <img src="${s(u.qr)}" alt="Player card QR code" width="240" height="240">
      <p class="code">${s(u.code)}</p>
      <p>Show this to the referee. A booth phone scans it and plays this game as you, so your papers and history come with you. It works once, for <span data-until="${u.expiresAt}">${y(u.expiresAt)}</span>.</p>
    </div>`:""}setInterval(()=>{document.querySelectorAll("[data-until]").forEach(t=>t.textContent=y(Number(t.dataset.until)))},1e3);Y();k();

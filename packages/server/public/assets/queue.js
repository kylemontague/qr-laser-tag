function w(t,e){return`${t.replace(/\/+$/,"")}/join/${encodeURIComponent(e.toUpperCase())}`}function v(t){return`qrlasertag://join?url=${encodeURIComponent(t)}`}var U=document.getElementById("app"),r=t=>String(t??"").replace(/[&<>"']/g,e=>`&#${e.charCodeAt(0)};`),d=(location.pathname.split("/").filter(Boolean)[1]??"").toUpperCase(),S=`qrlt.queue.${d}`,c={get:t=>{try{return localStorage.getItem(t)}catch{return null}},set:(t,e)=>{try{e===null?localStorage.removeItem(t):localStorage.setItem(t,e)}catch{}}};function Y(t){let e=JSON.parse(c.get("qrlt.profiles")??"{}");e[d]=t,c.set("qrlt.profiles",JSON.stringify(e))}var l=null,A=null,s=null,x="",T=0,y="",q=null,C=0,o=null;function j(){try{o??(o=new AudioContext);let t=o.currentTime;for(let e of[660,880,1320,880,1320]){let a=o.createOscillator(),n=o.createGain();a.type="sine",a.frequency.value=e,n.gain.setValueAtTime(.2,t),n.gain.exponentialRampToValueAtTime(.001,t+.18),a.connect(n).connect(o.destination),a.start(t),a.stop(t+.18),t+=.16}}catch{}}function I(t,e){j(),navigator.vibrate?.([300,120,300,120,600]);try{"Notification"in window&&Notification.permission==="granted"&&new Notification(t,{body:e,tag:"qrlt-queue"})}catch{}}function J(t,e){!e||t===e.status||(e.status==="called"&&t!==null&&I("It's your turn!",`Game ${e.game?.n} starts at ${i(e.game.plannedStart)}. Check in by ${i(e.game.checkInClosesAt)}.`),e.status==="released"&&t==="called"&&I("You missed check-in","Your place went to someone else. You can rejoin the queue."))}function E(){l=new WebSocket(`${location.protocol==="https:"?"wss":"ws"}://${location.host}/queue`),l.onopen=()=>{C=0,l.send(JSON.stringify({type:"hello",eventId:d,token:c.get(S)}))},l.onmessage=t=>{let e=JSON.parse(String(t.data));if(e.type==="error"){y=e.message,b();return}y="",x=e.eventName,s=e.booth,T=e.booth.now-Date.now(),e.token&&c.set(S,e.token),e.entry&&Y(e.entry.profileToken),J(q,e.entry),q=e.entry?.status??null,A=e.entry,b()},l.onclose=()=>{setTimeout(E,Math.min(8e3,500*2**C++))}}var g=t=>l?.readyState===WebSocket.OPEN&&l.send(JSON.stringify(t)),L=()=>Date.now()+T,i=t=>new Intl.DateTimeFormat("en-GB",{hour:"2-digit",minute:"2-digit"}).format(new Date(t));function f(t){let e=Math.max(0,Math.round((t-L())/1e3));if(e<60)return`${e} s`;let a=Math.floor(e/60),n=e%60;return a<10?`${a} min ${String(n).padStart(2,"0")} s`:`${a} min`}function b(){let t=A,e=t?.game,a="Notification"in window&&Notification.permission==="default",n="";if(!s)n='<p class="soft">Connecting\u2026</p>';else if(!t||t.status==="left")n=s.open?`<form id="signup" class="card">
          <h2>Join the queue</h2>
          <p>${s.nextFreeStart?`The next free game starts at about <strong>${i(s.nextFreeStart)}</strong>.`:"Games start every few minutes."} ${s.capacity/2} v ${s.capacity/2} games.</p>
          <label>Your name <input name="name" required maxlength="40" autocomplete="nickname" value="${r(c.get("qrlt.name")??"")}"></label>
          <label class="check"><input type="checkbox" name="single"> Happy to fill a gap in any team: you may play sooner</label>
          <button class="primary">Sign up</button>
        </form>`:'<div class="card"><h2>The queue is closed for now</h2><p>Ask at the booth when the next games are.</p></div>';else if(t.status==="waiting"&&e)n=`<div class="card">
        <p class="kicker">You're in game ${e.n}</p>
        <p class="big">${i(e.plannedStart)}</p>
        <p>Starts in about <strong data-until="${e.plannedStart}">${f(e.plannedStart)}</strong>${e.gamesAhead?`, after ${e.gamesAhead} ${e.gamesAhead===1?"game":"games"}`:""}.</p>
        <p class="soft">We'll buzz you at about ${i(e.callAt)} to get ready. Check-in closes at ${i(e.checkInClosesAt)}.</p>
      </div>
      <label class="check card"><input type="checkbox" id="single" ${t.singleRider?"checked":""}> Happy to fill a gap in any team: if someone doesn't turn up for an earlier game, you can take their place</label>`;else if(t.status==="waiting")n=`<div class="card"><p class="kicker">You're in the queue</p><p>All upcoming games are full. You'll get a game as soon as one opens.</p></div>`;else if(t.status==="called"&&e)n=`<div class="card alert">
        <p class="kicker">It's your turn</p>
        <p class="big">Game ${e.n}</p>
        <p>Starts at <strong>${i(e.plannedStart)}</strong>. Check in before <strong>${i(e.checkInClosesAt)}</strong>, <span data-until="${e.checkInClosesAt}">${f(e.checkInClosesAt)}</span> from now.</p>
        <button class="primary" id="checkin">I'm here: check in</button>
      </div>`;else if((t.status==="checked_in"||t.status==="playing")&&e?.code){let u=w(location.origin,e.code);n=`<div class="card">
        <p class="kicker">${t.status==="playing"?"You're playing":"You're checked in"}</p>
        <p class="big">Game ${e.n}</p>
        ${t.status==="checked_in"?`<p>Starts at <strong>${i(e.plannedStart)}</strong>, in <span data-until="${e.plannedStart}">${f(e.plannedStart)}</span>. At the booth: pick up a scanner and a bib, then join the game.</p>`:""}
        <div class="actions">
          <a class="button primary" href="/join/${r(e.code)}">Join in this browser</a>
          <a class="button" href="${r(v(u))}">Open in the app</a>
        </div>
      </div>`}else t.status==="released"?n='<div class="card"><p class="kicker">You missed check-in</p><p>Your place went to someone else. You can rejoin the queue for a later game.</p><button class="primary" id="rejoin">Rejoin the queue</button></div>':t.status==="done"&&(n=`<div class="card"><p class="kicker">Thanks for playing</p>
        <p>See the game again, the scores and the people you played with.</p>
        <div class="actions"><a class="button primary" href="/me/${r(d)}">Your games</a><button id="rejoin">Queue again</button></div></div>`);let N=t&&["waiting","called","checked_in"].includes(t.status);U.innerHTML=`
    <main class="queue">
      <p class="soft">${r(x)}</p>
      <h1>QR Laser Tag</h1>
      ${y?`<p class="error" role="alert">${r(y)}</p>`:""}
      <div aria-live="polite">${n}</div>
      ${a&&t&&["waiting","called"].includes(t.status)?`<button id="alerts">Buzz me with a notification too</button><p class="soft small">Keep this page open, or allow notifications, so we can tell you when it's your turn.</p>`:""}
      ${s?.current?`<p class="soft small">Game ${s.current.n} is being played now. <a href="/booth/${r(d)}">Watch the scoreboard</a></p>`:""}
      ${N?'<button class="link" id="leave">Leave the queue</button>':""}
    </main>`;let $=document.getElementById("signup");$&&($.onsubmit=u=>{u.preventDefault(),o??(o=new AudioContext);let h=new FormData($),p=String(h.get("name")).trim();c.set("qrlt.name",p),g({type:"signup",name:p,singleRider:h.get("single")==="on"})});let m=(u,h)=>{let p=document.getElementById(u);p&&(p.onclick=h)};m("checkin",()=>g({type:"checkin"})),m("rejoin",()=>g({type:"rejoin"})),m("leave",()=>{confirm("Leave the queue? You'll lose your place.")&&g({type:"leave"})}),m("alerts",()=>{o??(o=new AudioContext),Notification.requestPermission().then(b)});let k=document.getElementById("single");k&&(k.onchange=()=>g({type:"single_rider",on:k.checked}))}setInterval(()=>{document.querySelectorAll("[data-until]").forEach(t=>t.textContent=f(Number(t.dataset.until)))},1e3);E();b();

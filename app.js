async function startMediaRec() {
  try {
    let isRound = (recMode === "round");
    let stream = await navigator.mediaDevices.getUserMedia({audio: true, video: isRound});
    if (isRound) {
      let lv = document.getElementById("liveRound");
      lv.srcObject = stream; lv.style.display = "block";
    }
    recChunks = []; recSec = 0; isRecording = true; liveTranscript = "";
    document.getElementById("recBanner").style.display = "block";
    let maxSec = isRound ? 300 : (peerLimits[curPeer] || 0);
    let SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SR) {
      speechRec = new SR(); speechRec.lang = "ru-RU"; speechRec.continuous = true;
      speechRec.onresult = (ev) => { liveTranscript = Array.from(ev.results).map(r => r[0].transcript).join(" "); };
      try { speechRec.start(); } catch(e) {}
    }
    mediaRec = new MediaRecorder(stream);
    mediaRec.ondataavailable = e => { if (e.data.size) recChunks.push(e.data); };
    mediaRec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      document.getElementById("liveRound").style.display = "none";
      document.getElementById("recBanner").style.display = "none";
      let blob = new Blob(recChunks, {type: isRound ? "video/webm" : "audio/webm"});
      let reader = new FileReader();
      reader.onload = () => {
        api("/send", {to: curPeer, text: isRound ? "🎥 Видеосообщение" : "🎤 Голосовое", kind: isRound ? "round" : "voice", file: reader.result, dur: recSec, transcript: liveTranscript || "(речь не распознана)"});
        sync();
      };
      reader.readAsDataURL(blob);
    };
    mediaRec.start();
    recInt = setInterval(() => {
      recSec++;
      let m = Math.floor(recSec / 60), s = String(recSec % 60).padStart(2, "0");
      document.getElementById("recTimer").innerText = `${m}:${s}` + (maxSec ? ` / ${maxSec}с` : "");
      if (maxSec > 0 && recSec >= maxSec) stopMediaRec();
    }, 1000);
  } catch (e) { alert("Разрешите доступ к микрофону/камере в браузере"); isRecording = false; }
}

function stopMediaRec() {
  isRecording = false;
  clearInterval(recInt);
  if (speechRec) { try { speechRec.stop(); } catch(e) {} }
  if (mediaRec && mediaRec.state !== "inactive") mediaRec.stop();
}

async function sendText() {
  let inp = document.getElementById("msgInp"), txt = inp.value.trim();
  inp.value = ""; updSendBtn();
  if (!txt || !curPeer) return;
  if (dcs[curPeer] && dcs[curPeer].readyState === "open") {
    dcs[curPeer].send(JSON.stringify({from: me.uid, nick: me.nick, text: txt, p2p: true}));
  }
  await api("/send", {to: curPeer, text: txt, kind: "text"});
  sync();
}

function sendFile(inp) {
  let f = inp.files[0]; if (!f || !curPeer) return;
  let r = new FileReader();
  r.onload = async () => {
    let kind = f.type.startsWith("image/") ? "img" : (f.type.startsWith("video/") ? "vid" : "file");
    await api("/send", {to: curPeer, text: f.name, kind, file: r.result, fname: f.name});
    sync();
  };
  r.readAsDataURL(f);
}

async function initP2P(peer) {
  if (pcs[peer]) return;
  let pc = new RTCPeerConnection({iceServers: [{urls: "stun:https://google.com"}]});
  pcs[peer] = pc;
  let dc = pc.createDataChannel("gg");
  dc.onmessage = e => { let m = JSON.parse(e.data); appendMsg(m.nick + " (P2P Wi-Fi)", m.text, false); };
  dcs[peer] = dc;
  pc.onicecandidate = e => { if (e.candidate) api("/signal", {to: peer, from: me.uid, cand: e.candidate}); };
  let off = await pc.createOffer();
  await pc.setLocalDescription(off);
  await api("/signal", {to: peer, from: me.uid, sdp: off});
}

async function handleSignal(s) {
  let pc = pcs[s.from] || new RTCPeerConnection({iceServers: [{urls: "stun:https://google.com"}]});
  pcs[s.from] = pc;
  pc.ondatachannel = e => { dcs[s.from] = e.channel; e.channel.onmessage = ev => { let m = JSON.parse(ev.data); appendMsg(m.nick + " (P2P Wi-Fi)", m.text, false); }; };
  pc.onicecandidate = e => { if (e.candidate) api("/signal", {to: s.from, from: me.uid, cand: e.candidate}); };
  if (s.sdp) {
    await pc.setRemoteDescription(new RTCSessionDescription(s.sdp));
    if (s.sdp.type === "offer") {
      let ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      await api("/signal", {to: s.from, from: me.uid, sdp: ans});
    }
  } else if (s.cand) { try { await pc.addIceCandidate(new RTCIceCandidate(s.cand)); } catch(e) {} }
}

function appendMsg(author, text, isMe) {
  let ch = document.getElementById("chat");
  ch.innerHTML += `<div class="msg ${isMe ? 'me' : ''}" style="${isMe ? 'background:' + (me.theme?.bubble || '#1F6FEB') : ''}"><b>${author}:</b> ${text}</div>`;
  ch.scrollTop = ch.scrollHeight;
}

async function doSearch() {
  let q = document.getElementById("qSearch").value.trim();
  let box = document.getElementById("searchRes");
  if (!q) { box.innerHTML = ""; return; }
  let r = await api("/search", {q});
  box.innerHTML = (r.results || []).map(u => `<div class="card"><div><b>${u.nick}</b><div style="font-size:11px;color:#58A6FF">${u.uid} • ${u.addr}</div></div><button style="width:auto;padding:6px 12px" onclick="sendReq('${u.uid}')">+ Добавить</button></div>`).join("");
}
async function sendReq(u) { let c = u || document.getElementById("qSearch").value.trim(); if (c) { let r = await api("/add", {c}); alert(r.msg); sync(); } }
async function ansReq(peer, ok) { await api("/req_ans", {peer, ok}); sync(); }
async function toggleBlock(u) { await api("/block", {peer: u || curPeer}); sync(); }
async function mkRoom() { let name = document.getElementById("rName").value.trim(); let r = await api("/create_room", {name}); if (r.ok) alert("Сервер создан! IP: " + r.room.ip); sync(); }
async function jnRoom() { let ip = document.getElementById("rJoin").value.trim(); let r = await api("/join_room", {ip}); if (r.err) alert(r.err); sync(); }

async function startCall() {
  document.getElementById("outName").innerText = curPeer;
  document.getElementById("outLbl").innerText = "Вызов...";
  document.getElementById("tgBtns").style.display = "none";
  document.getElementById("outCall").style.display = "flex";
  await api("/call", {to: curPeer});
}
function togOpt(k) { opts[k] = !opts[k]; document.getElementById(k === "spk" ? "bSpk" : "bMic").style.background = opts[k] ? "#1F6FEB" : "#30363D"; }
async function togCam() {
  opts.cam = !opts.cam;
  let v = document.getElementById("camVid"), av = document.getElementById("outAv");
  document.getElementById("bCam").style.background = opts.cam ? "#1F6FEB" : "#30363D";
  if (opts.cam) { camStream = await navigator.mediaDevices.getUserMedia({video: true, audio: true}); v.srcObject = camStream; v.style.display = "block"; av.style.display = "none"; }
  else { if (camStream) camStream.getTracks().forEach(t => t.stop()); v.style.display = "none"; av.style.display = "block"; }
}
async function endCall() {
  if (camStream) camStream.getTracks().forEach(t => t.stop());
  document.getElementById("outCall").style.display = "none";
  await api("/end_call", {to: curPeer});
}
async function ansCall(ok) {
  document.getElementById("inCall").style.display = "none";
  await api("/ans", {ok});
  if (ok) { document.getElementById("outName").innerText = document.getElementById("inNick").innerText; document.getElementById("outCall").style.display = "flex"; document.getElementById("outLbl").innerText = "🔊 Разговор идёт"; document.getElementById("tgBtns").style.display = "flex"; }
}

function startCrop(inp) {
  let f = inp.files[0]; if (!f) return;
  let r = new FileReader();
  r.onload = () => { cropImg = new Image(); cropImg.onload = () => { document.getElementById("cropModal").style.display = "flex"; drawCrop(); }; cropImg.src = r.result; };
  r.readAsDataURL(f);
}
function drawCrop() {
  let c = document.getElementById("cropCanvas"), ctx = c.getContext("2d"), z = parseFloat(document.getElementById("cropZoom").value);
  ctx.clearRect(0, 0, 220, 220);
  let w = cropImg.width * z * (220 / Math.max(cropImg.width, cropImg.height));
  let h = cropImg.height * z * (220 / Math.max(cropImg.width, cropImg.height));
  ctx.drawImage(cropImg, (220 - w) / 2, (220 - h) / 2, w, h);
}
function applyCrop() { newAv = document.getElementById("cropCanvas").toDataURL("image/jpeg", 0.85); document.getElementById("cropModal").style.display = "none"; }
function pickBanner(inp) { let f = inp.files[0]; if (!f) return; let r = new FileReader(); r.onload = () => { newBanner = r.result; }; r.readAsDataURL(f); }

function openSet() {
  document.getElementById("sAddr").innerText = me.addr; document.getElementById("sUid").innerText = me.uid;
  document.getElementById("sNick").value = me.nick || ""; document.getElementById("sVlim").value = me.voice_limit || 0;
  document.getElementById("sBub").value = me.theme?.bubble || "#1F6FEB"; document.getElementById("sBg").value = me.theme?.bg || "#0D1117";
  let sw = document.getElementById("swAccs"); sw.innerHTML = "";
  getAccs().forEach(a => { sw.innerHTML += `<button class="gray" style="margin:3px 0;padding:8px" onclick='autoLogin(${JSON.stringify(a)})'>Переключиться: ${a.nick} (${a.uid})</button>`; });
  document.getElementById("setModal").style.display = "flex";
}
async function saveSet() {
  await api("/profile", {
    nick: document.getElementById("sNick").value, pwd: document.getElementById("sPwd").value,
    decoy_pwd: document.getElementById("sDecoy").value, voice_limit: parseInt(document.getElementById("sVlim").value || 0),
    avatar: newAv, banner: newBanner, theme: {bubble: document.getElementById("sBub").value, bg: document.getElementById("sBg").value}
  });
  document.getElementById("setModal").style.display = "none";
  sync();
}

async function sync() {
  if (!me) return;
  let s = await api("/state");
  if (!s.uid) return;
  me = s; peerLimits = s.limits || {};
  document.getElementById("topSub").innerText = `IP: ${s.addr} • ${isDecoy ? 'Резерв' : 'В сети'}`;
  if (s.avatar) document.getElementById("topAv").src = s.avatar;
  if (s.call_state === "active" && document.getElementById("outCall").style.display === "flex") {
    document.getElementById("outLbl").innerText = "🔊 Разговор идёт";
    document.getElementById("tgBtns").style.display = "flex";
  }
  (s.signals || []).forEach(handleSignal);

  let vc = document.getElementById("vChats");
  vc.innerHTML = "";
  (s.contacts || []).forEach(c => {
    let on = (s.online || {})[c] ? "🟢" : "⚪";
    vc.innerHTML += `<div class="card" onclick="openDialog('${c}',false)"><div><b>${on} ${c}</b></div><div style="color:#58A6FF">Открыть →</div></div>`;
  });

  let rl = document.getElementById("roomList");
  rl.innerHTML = "";
  (s.rooms_data || []).forEach(r => {
    rl.innerHTML += `<div class="card" onclick="openDialog('${r.ip}',true)"><div><b>🌐 ${r.name}</b><div style="font-size:12px;color:#58A6FF">IP: ${r.ip}</div></div><div>Войти →</div></div>`;
  });

  document.getElementById("bReq").innerText = (s.requests || []).length ? `(${s.requests.length})` : "";
  let rql = document.getElementById("reqList");
  rql.innerHTML = "";
  (s.requests || []).forEach(r => {
    rql.innerHTML += `<div class="card"><div><b>${r.nick}</b> (${r.uid})</div><div style="display:flex;gap:6px"><button style="width:auto;padding:6px 12px" onclick="ansReq('${r.uid}',1)">✅</button><button class="red" style="width:auto;padding:6px 12px" onclick="ansReq('${r.uid}',0)">❌</button></div></div>`;
  });

  let vb = document.getElementById("vBlk");
  vb.innerHTML = "";
  (s.blocked || []).forEach(b => {
    vb.innerHTML += `<div class="card"><div>🚫 ${b}</div><button style="width:auto;padding:6px 12px" onclick="toggleBlock('${b}')">Разблокировать</button></div>`;
  });

  if (s.incoming) {
    document.getElementById("inCall").style.display = "flex";
    document.getElementById("inNick").innerText = s.incoming.nick;
  } else {
    document.getElementById("inCall").style.display = "none";
  }

  if (curPeer) {
    let ch = document.getElementById("chat");
    let bg = s.theme?.bg || "#0D1117";
    ch.style.background = bg.startsWith("http") ? `url(${bg}) center/cover` : bg;
    ch.innerHTML = "";
    (s.msgs || []).filter(m => curIsRoom ? m.to === curPeer : ((m.from === curPeer && m.to === me.uid) || (m.from === me.uid && m.to === curPeer))).forEach(m => {
      let isMe = m.from === me.uid;
      let body = m.text;
      if (m.kind === "img") body = `<img src="${m.file}" style="max-width:200px;border-radius:10px">`;
      if (m.kind === "vid") body = `<video src="${m.file}" controls style="max-width:210px;border-radius:10px"></video>`;
      if (m.kind === "round") body = `<video src="${m.file}" controls class="roundvid" style="width:160px;height:160px"></video><br><button class="tr-btn" onclick="alert('Расшифровка: ${m.transcript}')">📝 Текст</button>`;
      if (m.kind === "voice") body = `<audio src="${m.file}" controls style="max-width:210px"></audio><br><button class="tr-btn" onclick="alert('Расшифровка: ${m.transcript}')">📝 Текст</button>`;
      if (m.kind === "file") body = `<a href="${m.file}" download="${m.fname}" style="color:#fff">📄 Скачать: ${m.fname}</a>`;
      ch.innerHTML += `<div class="msg ${isMe ? 'me' : ''}" style="${isMe ? 'background:' + (s.theme?.bubble || '#1F6FEB') : ''}"><b>${isMe ? 'Вы' : m.nick}:</b><br>${body}</div>`;
    });
  }
}

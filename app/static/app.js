"use strict";

/* --------------------------------------------------------------------------
 * Birlikte İzle — istemci
 * Ev sahibi ekranını paylaşır, izleyici WebRTC üzerinden canlı izler.
 * Sunucu yalnızca sinyalleşme için kullanılır; görüntü/ses P2P akar.
 * ------------------------------------------------------------------------ */

const ICE_SERVERS = [
  {
    urls: [
      "stun:stun.l.google.com:19302",
      "stun:stun1.l.google.com:19302",
    ],
  },
  {
    // Ücretsiz Open Relay TURN sunucusu (kota sınırlı).
    // Daha güvenilir bir TURN için README'deki nota bakın.
    urls: [
      "turn:openrelay.metered.ca:80",
      "turn:openrelay.metered.ca:443",
      "turns:openrelay.metered.ca:443",
    ],
    username: "openrelayproject",
    credential: "openrelayproject",
  },
];

const els = {
  home: document.getElementById("home-screen"),
  room: document.getElementById("room-screen"),
  create: document.getElementById("btn-create"),
  joinForm: document.getElementById("join-form"),
  inputCode: document.getElementById("input-code"),
  code: document.getElementById("room-code"),
  copy: document.getElementById("btn-copy"),
  leave: document.getElementById("btn-home"),
  status: document.getElementById("room-status"),
  hostPanel: document.getElementById("host-panel"),
  guestPanel: document.getElementById("guest-panel"),
  share: document.getElementById("btn-share"),
  stop: document.getElementById("btn-stop"),
  preview: document.getElementById("host-preview"),
  hostPlaceholder: document.getElementById("host-placeholder"),
  shareHint: document.getElementById("share-hint"),
  stageWrap: document.getElementById("stage-wrap"),
  video: document.getElementById("guest-video"),
  overlay: document.getElementById("guest-overlay"),
  spinner: document.getElementById("guest-spinner"),
  overlayText: document.getElementById("guest-overlay-text"),
  playBtn: document.getElementById("btn-play"),
  fullscreen: document.getElementById("btn-fullscreen"),
  toast: document.getElementById("toast"),
};

const GUEST_STATES = {
  waiting: "Ev sahibinin yayını başlatması bekleniyor…",
  connecting: "Yayına bağlanılıyor…",
  blocked: "Yayın hazır! Sesli izlemek için tıkla.",
  "host-left": "Ev sahibi ayrıldı, oda kapandı. 💔",
  error: "Bir şeyler ters gitti.",
};

let ws = null;
let role = null; // "host" | "guest"
let roomCode = null;
let pc = null;
let localStream = null;
let sharing = false;
let guestPresent = false;
let pendingIce = [];
let pingTimer = null;
let toastTimer = null;

/* --------------------------------------------------------------------------
 * Yardımcılar
 * ------------------------------------------------------------------------ */

function socketUrl() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws`;
}

function send(message) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 4200);
}

function reportError(err) {
  console.error(err);
  showToast(err && err.message ? err.message : "Beklenmeyen bir hata oluştu.");
}

function startPing() {
  stopPing();
  pingTimer = setInterval(() => send({ type: "ping" }), 25000);
}

function stopPing() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

/* --------------------------------------------------------------------------
 * WebSocket bağlantısı
 * ------------------------------------------------------------------------ */

function connectSocket() {
  return new Promise((resolve, reject) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      resolve();
      return;
    }

    let socket;
    try {
      socket = new WebSocket(socketUrl());
    } catch (err) {
      reject(err);
      return;
    }
    ws = socket;

    socket.addEventListener(
      "open",
      () => {
        startPing();
        resolve();
      },
      { once: true }
    );

    socket.addEventListener(
      "error",
      () => {
        reject(new Error("Sunucuya bağlanılamadı."));
      },
      { once: true }
    );

    socket.addEventListener("message", onSocketMessage);
    socket.addEventListener("close", () => {
      stopPing();
      if (role !== null) {
        showToast("Sunucu bağlantısı koptu. Sayfayı yenilemeyi dene.");
      }
    });
  });
}

async function onSocketMessage(event) {
  let msg;
  try {
    msg = JSON.parse(event.data);
  } catch {
    return;
  }

  switch (msg.type) {
    case "created":
      role = "host";
      enterRoom(msg.room);
      break;
    case "joined":
      role = "guest";
      enterRoom(msg.room);
      break;
    case "guest_joined":
      guestPresent = true;
      updateRoomUi();
      if (sharing) {
        startOffer().catch(reportError);
      }
      break;
    case "offer":
      await handleOffer(msg).catch(reportError);
      break;
    case "answer":
      await handleAnswer(msg).catch(reportError);
      break;
    case "ice":
      await handleRemoteIce(msg.candidate);
      break;
    case "share_stopped":
      handleShareStopped();
      break;
    case "peer_left":
      handlePeerLeft();
      break;
    case "error":
      showToast(msg.message || "Bir hata oluştu.");
      break;
    default:
      break;
  }
}

/* --------------------------------------------------------------------------
 * Ekran geçişleri ve oda arayüzü
 * ------------------------------------------------------------------------ */

function enterRoom(code) {
  roomCode = code;
  els.code.textContent = code;
  els.home.hidden = true;
  els.room.hidden = false;
  els.hostPanel.hidden = role !== "host";
  els.guestPanel.hidden = role !== "guest";
  els.overlayText.textContent = GUEST_STATES.waiting;
  setGuestState("waiting");
  updateRoomUi();
  window.scrollTo({ top: 0 });
}

function updateRoomUi() {
  if (!role) return;

  if (role === "host") {
    els.share.hidden = sharing;
    els.stop.hidden = !sharing;
    els.hostPlaceholder.hidden = sharing;

    if (sharing && guestPresent) {
      els.status.textContent = "Yayın canlı — iyi seyirler! 🍿";
    } else if (sharing) {
      els.status.textContent = "Paylaşım hazır. Sevgilinin katılması bekleniyor…";
    } else if (guestPresent) {
      els.status.textContent = "Sevgilin odada! Şimdi ekranını paylaş. 💜";
    } else {
      els.status.textContent = "Oda hazır — linki paylaş, sevgilin bekleniyor…";
    }
  } else {
    els.status.textContent = "Odaya bağlandın 💜";
  }
}

function setGuestState(state, text) {
  const message = text || GUEST_STATES[state] || GUEST_STATES.error;

  if (state === "live") {
    els.overlay.hidden = true;
    return;
  }

  els.overlay.hidden = false;
  els.overlayText.textContent = message;
  els.spinner.hidden = state !== "waiting" && state !== "connecting";
  els.playBtn.hidden = state !== "blocked";
}

/* --------------------------------------------------------------------------
 * Oda işlemleri
 * ------------------------------------------------------------------------ */

async function createRoom() {
  await connectSocket();
  send({ type: "create" });
}

async function joinRoom(code) {
  await connectSocket();
  send({ type: "join", room: code });
}

function roomLink() {
  return `${location.origin}/?room=${roomCode}`;
}

async function copyRoomLink() {
  const link = roomLink();
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = link;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch {
      showToast("Link kopyalanamadı: " + link);
    }
    ta.remove();
  }

  els.copy.textContent = "Kopyalandı ✓";
  setTimeout(() => {
    els.copy.textContent = "Linki Kopyala";
  }, 1800);
}

function leaveRoom() {
  send({ type: "leave" });
  if (localStream) {
    localStream.getTracks().forEach((track) => track.stop());
    localStream = null;
  }
  closePeer();
  role = null;
  if (ws) {
    try {
      ws.close();
    } catch {
      /* yoksay */
    }
    ws = null;
  }
  location.replace("/");
}

/* --------------------------------------------------------------------------
 * WebRTC
 * ------------------------------------------------------------------------ */

function createPeerConnection() {
  const conn = new RTCPeerConnection({ iceServers: ICE_SERVERS });

  conn.onicecandidate = (event) => {
    if (event.candidate) {
      send({ type: "ice", candidate: event.candidate });
    }
  };

  return conn;
}

function closePeer() {
  if (pc) {
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.onconnectionstatechange = null;
    try {
      pc.close();
    } catch {
      /* yoksay */
    }
    pc = null;
  }
  pendingIce = [];
}

async function flushPendingIce() {
  if (!pc) return;
  const queued = pendingIce;
  pendingIce = [];
  for (const candidate of queued) {
    try {
      await pc.addIceCandidate(candidate);
    } catch {
      /* eski/bayat aday olabilir */
    }
  }
}

async function startOffer() {
  if (!localStream) return;

  closePeer();
  pc = createPeerConnection();

  pc.onconnectionstatechange = () => {
    if (pc && pc.connectionState === "failed") {
      showToast("Bağlantı kurulamadı. TURN gerekebilir (README'ye bak).");
    }
  };

  for (const track of localStream.getTracks()) {
    pc.addTrack(track, localStream);
  }

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  send({ type: "offer", sdp: pc.localDescription.sdp });
}

async function handleOffer(msg) {
  closePeer();
  setGuestState("connecting");

  pc = createPeerConnection();

  pc.ontrack = (event) => {
    const stream = event.streams[0];
    if (!stream) return;
    els.video.srcObject = stream;
    playGuestVideo();
  };

  pc.onconnectionstatechange = () => {
    if (!pc) return;
    if (pc.connectionState === "failed") {
      setGuestState(
        "error",
        "Bağlantı kurulamadı. Ev sahibinden paylaşımı yeniden başlatmasını iste."
      );
    } else if (pc.connectionState === "disconnected") {
      setGuestState("connecting", "Bağlantı zayıf, toparlanıyor…");
    }
  };

  await pc.setRemoteDescription({ type: "offer", sdp: msg.sdp });
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  send({ type: "answer", sdp: pc.localDescription.sdp });
  await flushPendingIce();
}

async function handleAnswer(msg) {
  if (!pc) return;
  await pc.setRemoteDescription({ type: "answer", sdp: msg.sdp });
  await flushPendingIce();
}

async function handleRemoteIce(candidate) {
  if (!candidate || !pc) return;
  if (pc.remoteDescription) {
    try {
      await pc.addIceCandidate(candidate);
    } catch {
      /* yoksay */
    }
  } else {
    pendingIce.push(candidate);
  }
}

async function playGuestVideo() {
  try {
    await els.video.play();
    setGuestState("live");
  } catch {
    setGuestState("blocked");
  }
}

/* --------------------------------------------------------------------------
 * Ekran paylaşımı (ev sahibi)
 * ------------------------------------------------------------------------ */

async function startSharing() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    showToast("Tarayıcın ekran paylaşımını desteklemiyor.");
    return;
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 60 } },
      audio: true,
    });
  } catch (err) {
    if (err.name === "NotAllowedError" || err.name === "AbortError") {
      return; // kullanıcı iptal etti
    }
    throw err;
  }

  localStream = stream;
  sharing = true;

  els.preview.srcObject = stream;
  els.preview.play().catch(() => {});

  if (stream.getAudioTracks().length === 0) {
    els.shareHint.textContent =
      "Ses kapalı görünüyor. Sekme paylaşırken “Sekme sesini de paylaş” kutusunu işaretle.";
  } else {
    els.shareHint.textContent = "Ses paylaşılıyor 🎧";
  }

  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack) {
    videoTrack.addEventListener("ended", stopSharing);
  }

  updateRoomUi();

  if (guestPresent) {
    await startOffer();
  }
}

function stopSharing() {
  if (!sharing) return;
  sharing = false;

  if (localStream) {
    localStream.getTracks().forEach((track) => track.stop());
    localStream = null;
  }

  els.preview.srcObject = null;
  closePeer();
  send({ type: "share_stopped" });
  els.shareHint.textContent =
    "Chrome'da sekme paylaşımı en iyi sonucu verir: sesi de aktarır.";
  updateRoomUi();
}

/* --------------------------------------------------------------------------
 * Karşı taraf olayları
 * ------------------------------------------------------------------------ */

function handleShareStopped() {
  closePeer();
  els.video.srcObject = null;
  setGuestState("waiting", "Yayın durduruldu. Ev sahibi yeniden başlatabilir…");
}

function handlePeerLeft() {
  guestPresent = false;
  closePeer();

  if (role === "host") {
    els.status.textContent =
      "Sevgilin odadan ayrıldı. Yeniden katılmasını bekliyorsun…";
    if (sharing) {
      els.shareHint.textContent =
        "Paylaşımın açık. Sevgilin yeniden katıldığında yayın otomatik başlayacak.";
    }
  } else {
    els.video.srcObject = null;
    setGuestState("host-left");
    els.status.textContent = "Oda kapandı.";
  }
}

/* --------------------------------------------------------------------------
 * Tam ekran
 * ------------------------------------------------------------------------ */

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen();
    return;
  }
  const target = els.stageWrap;
  if (target.requestFullscreen) {
    target.requestFullscreen().catch(() => {});
  }
}

/* --------------------------------------------------------------------------
 * Olay bağlantıları
 * ------------------------------------------------------------------------ */

els.create.addEventListener("click", () => {
  createRoom().catch(reportError);
});

els.joinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const code = els.inputCode.value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);

  if (code.length < 4) {
    showToast("Geçerli bir oda kodu gir.");
    return;
  }
  joinRoom(code).catch(reportError);
});

els.copy.addEventListener("click", copyRoomLink);
els.leave.addEventListener("click", leaveRoom);
els.share.addEventListener("click", () => startSharing().catch(reportError));
els.stop.addEventListener("click", stopSharing);
els.fullscreen.addEventListener("click", toggleFullscreen);
els.playBtn.addEventListener("click", playGuestVideo);

/* Davet linkiyle gelindiyse otomatik katıl */
(function autoJoin() {
  const params = new URLSearchParams(location.search);
  const code = (params.get("room") || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);

  if (!code) return;
  els.inputCode.value = code;
  joinRoom(code).catch(reportError);
})();

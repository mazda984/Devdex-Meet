import { joinRoom } from "https://cdn.jsdelivr.net/npm/trystero@0.27.0/+esm";

// Başka uygulamalarla karışmaması için kendine özgü bir ad ver.
const APP_ID = "devdex-meet.github-pages";
const JOIN_TIMEOUT_MS = 12000;
const MEDIA_TYPES = ["mic", "cam", "screen"];

const $ = (selector) => document.querySelector(selector);
const lobbyView = $("#lobby");
const roomView = $("#room-view");

let trysteroRoom = null;
let sendChat = null;
let mediaAction = null;
let activeRoom = null;
let joinTimer;
let toastTimer;
let panelTab = null;
let unread = 0;

const local = { mic: null, cam: null, screen: null };
const streams = { cam: new Map(), screen: new Map() }; // peerId ("self" = ben) -> MediaStream
const tileEls = new Map();    // peerId -> kişi karosu
const screenEls = new Map();  // peerId -> ekran karosu
const audioEls = new Map();   // peerId -> <audio>

/* ---------- yardımcılar ---------- */
function setConnection(label) {
  const status = $("#connection-state");
  if (status) status.textContent = label;
}
function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
}
function initials(name) {
  const bits = String(name || "?").trim().split(/\s+/).slice(0, 2);
  return bits.map((part) => part[0] || "").join("").toUpperCase() || "?";
}
function safeName(value) {
  return String(value || "Katılımcı").replace(/[<>\u0000-\u001f]/g, "").slice(0, 36) || "Katılımcı";
}
function codeFor() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((b) => chars[b % chars.length]).join("");
}
function getDisplayName() {
  const raw = $("#display-name").value.trim();
  $("#lobby-error").textContent = "";
  if (!raw) {
    $("#lobby-error").textContent = "Sohbette görünecek adını yaz.";
    $("#display-name").focus();
    return null;
  }
  window.meetUsername = safeName(raw).slice(0, 24);
  return window.meetUsername;
}

/* ---------- oda bağlantısı ---------- */
function connectRoom(code, roomName, creator) {
  trysteroRoom = joinRoom({ appId: APP_ID }, code);
  const helloAction = trysteroRoom.makeAction("hello");
  const chatAction = trysteroRoom.makeAction("chat");
  mediaAction = trysteroRoom.makeAction("media");
  sendChat = chatAction;
  activeRoom = { code, name: roomName, members: new Map(), started: creator, media: new Map() };
  if (creator) startRoom();

  helloAction.onMessage((data, ctx) => {
    if (!activeRoom || !data || typeof data !== "object") return;
    activeRoom.members.set(ctx.peerId, safeName(data.name));
    if (!activeRoom.started) {
      activeRoom.name = safeName(data.room);
      activeRoom.started = true;
      clearTimeout(joinTimer);
      startRoom();
      helloAction.send({ name: window.meetUsername, room: activeRoom.name });
    } else {
      renderPeople();
    }
  });
  chatAction.onMessage((data, ctx) => {
    if (!activeRoom?.started || !data || typeof data !== "object") return;
    const name = activeRoom.members.get(ctx.peerId) || "Katılımcı";
    appendMessage(name, String(data.text || "").slice(0, 500), false, Number(data.time) || Date.now());
  });
  mediaAction.onMessage((data, ctx) => {
    if (!activeRoom || !data || !MEDIA_TYPES.includes(data.type)) return;
    if (data.on) setRemoteMedia(ctx.peerId, data.type, true);
    else dropRemote(ctx.peerId, data.type);
  });
  trysteroRoom.onPeerStream((stream, ctx) => {
    const type = ctx.metadata?.type;
    if (!activeRoom || !MEDIA_TYPES.includes(type)) return;
    const peerId = ctx.peerId;
    if (type === "mic") playRemoteAudio(peerId, stream);
    else streams[type].set(peerId, stream);
    stream.addEventListener("removetrack", () => { if (!stream.getTracks().length) dropRemote(peerId, type, stream); });
    stream.addEventListener("inactive", () => dropRemote(peerId, type, stream));
    setRemoteMedia(peerId, type, true);
  });
  trysteroRoom.onPeerJoin(({ peerId }) => {
    if (activeRoom?.started) helloAction.send({ name: window.meetUsername, room: activeRoom.name }, { target: peerId });
    // Sonradan katılana açık olan akışlarımı gönder
    MEDIA_TYPES.forEach((type) => {
      if (local[type]) Promise.resolve(trysteroRoom.addStream(local[type], { target: peerId, metadata: { type } })).catch(() => {});
    });
    updateRoomState();
  });
  trysteroRoom.onPeerLeave(({ peerId }) => {
    if (!activeRoom) return;
    activeRoom.members.delete(peerId);
    activeRoom.media.delete(peerId);
    streams.cam.delete(peerId);
    streams.screen.delete(peerId);
    removeAudio(peerId);
    renderPeople();
  });
  trysteroRoom.onError?.((error) => console.warn("Trystero", error));
  updateRoomState();
}

function startRoom() {
  $("#room-title").textContent = activeRoom.name;
  $("#room-code-display").textContent = activeRoom.code;
  $("#chat-messages").replaceChildren();
  const empty = document.createElement("div");
  empty.className = "chat-empty";
  empty.innerHTML = '<div class="chat-empty-icon">✳</div><strong>Sohbet başladı</strong><span>İlk mesajı sen gönder.</span>';
  $("#chat-messages").append(empty);
  $("#room-error").textContent = "";
  $("#lobby-error").textContent = "";
  lobbyView.classList.add("hidden");
  roomView.classList.remove("hidden");
  setPanel(matchMedia("(min-width:900px)").matches ? "chat" : null);
  renderPeople();
}
function updateRoomState() {
  if (!activeRoom?.started) return;
  const count = activeRoom.members.size + 1;
  $("#participant-count").textContent = String(count);
  $("#people-count").textContent = String(count);
  $("#peer-status-text").textContent = count === 1 ? "Katılımcılar bekleniyor" : "Eşler arası bağlantı kuruldu";
}

/* ---------- kişiler ve karolar ---------- */
function renderPeople() {
  if (!activeRoom?.started) return;
  const list = $("#people-list");
  list.replaceChildren();
  const selfMedia = new Set(MEDIA_TYPES.filter((t) => local[t]));
  const all = [
    { name: window.meetUsername || "Katılımcı", self: true, media: selfMedia },
    ...[...activeRoom.members.entries()].map(([id, name]) => ({ name, media: activeRoom.media.get(id) || new Set() })),
  ];
  const icons = { mic: "🎙", cam: "📷", screen: "🖥" };
  all.forEach((person) => {
    const row = document.createElement("div");
    row.className = "person";
    const avatar = document.createElement("span");
    avatar.className = "person-avatar" + (person.self ? " self" : "");
    avatar.textContent = initials(person.name);
    const name = document.createElement("span");
    name.className = "person-name";
    name.textContent = person.name;
    row.append(avatar, name);
    if (person.media.size) {
      const media = document.createElement("span");
      media.className = "person-media";
      media.textContent = MEDIA_TYPES.filter((t) => person.media.has(t)).map((t) => icons[t]).join("");
      row.append(media);
    }
    if (person.self) {
      const tag = document.createElement("span");
      tag.className = "person-tag";
      tag.textContent = "SEN";
      row.append(tag);
    }
    list.append(row);
  });
  updateRoomState();
  syncTiles();
}

function buildPersonTile() {
  const el = document.createElement("div");
  el.className = "tile person";
  el.innerHTML = '<div class="avatar"></div><span class="tile-mic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4M4 4l16 16"/></svg></span><div class="tile-bar"><span class="tile-name"></span></div>';
  return el;
}
function buildScreenTile() {
  const el = document.createElement("div");
  el.className = "tile screen";
  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  const bar = document.createElement("div");
  bar.className = "tile-bar";
  const label = document.createElement("span");
  label.className = "tile-name";
  bar.append(label);
  el.append(video, bar);
  return el;
}
function setTileVideo(el, stream, mirror) {
  let video = el.querySelector("video");
  if (stream) {
    if (!video) {
      video = document.createElement("video");
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true; // kamera akışında ses yok; ses mikrofon akışından gelir
      el.prepend(video);
    }
    if (video.srcObject !== stream) {
      video.srcObject = stream;
      video.play?.().catch(() => {});
    }
    el.classList.add("has-video");
    el.classList.toggle("mirror", mirror);
  } else {
    video?.remove();
    el.classList.remove("has-video", "mirror");
  }
}
function syncTiles() {
  if (!activeRoom?.started) return;
  const tiles = $("#tiles");
  const spotlight = $("#spotlight");
  const people = [
    { id: "self", name: window.meetUsername || "Sen", self: true },
    ...[...activeRoom.members.entries()].map(([id, name]) => ({ id, name })),
  ];
  const want = new Set(people.map((p) => p.id));
  for (const [id, el] of tileEls) if (!want.has(id)) { el.remove(); tileEls.delete(id); }
  people.forEach((p) => {
    let el = tileEls.get(p.id);
    if (!el) { el = buildPersonTile(); tileEls.set(p.id, el); tiles.append(el); }
    el.querySelector(".tile-name").textContent = p.self ? p.name + " (Sen)" : p.name;
    el.querySelector(".avatar").textContent = initials(p.name);
    const micOn = p.self ? !!local.mic : !!activeRoom.media.get(p.id)?.has("mic");
    el.classList.toggle("mic-off", !micOn);
    setTileVideo(el, streams.cam.get(p.id), p.self);
  });

  const screens = [...streams.screen.entries()].filter(([id]) => want.has(id));
  const wantScreens = new Set(screens.map(([id]) => id));
  for (const [id, el] of screenEls) if (!wantScreens.has(id)) { el.remove(); screenEls.delete(id); }
  screens.forEach(([id, stream]) => {
    let el = screenEls.get(id);
    if (!el) { el = buildScreenTile(); screenEls.set(id, el); spotlight.append(el); }
    const name = id === "self" ? "Ekranın" : (activeRoom.members.get(id) || "Katılımcı") + " · ekran";
    el.querySelector(".tile-name").textContent = name;
    const video = el.querySelector("video");
    video.muted = id === "self";
    if (video.srcObject !== stream) {
      video.srcObject = stream;
      video.play?.().catch(() => {});
    }
  });
  const presenting = screenEls.size > 0;
  spotlight.classList.toggle("hidden", !presenting);
  $("#stage").classList.toggle("presenting", presenting);

  const n = people.length;
  const narrow = matchMedia("(max-width:760px)").matches;
  const cols = presenting ? 1 : narrow ? (n <= 2 ? 1 : 2) : n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4;
  tiles.style.setProperty("--cols", String(cols));
  tiles.style.setProperty("--rows", String(Math.ceil(n / cols)));
}
window.addEventListener("resize", syncTiles);

/* ---------- uzak medya ---------- */
function setRemoteMedia(peerId, type, on) {
  if (!activeRoom) return;
  const set = activeRoom.media.get(peerId) || new Set();
  if (on) set.add(type); else set.delete(type);
  activeRoom.media.set(peerId, set);
  renderPeople();
}
function dropRemote(peerId, type, onlyStream) {
  if (!activeRoom) return;
  if (type === "mic") {
    if (!onlyStream || audioEls.get(peerId)?.srcObject === onlyStream) removeAudio(peerId);
  } else if (!onlyStream || streams[type].get(peerId) === onlyStream) {
    streams[type].delete(peerId);
  }
  setRemoteMedia(peerId, type, false);
}
function playRemoteAudio(peerId, stream) {
  removeAudio(peerId);
  const audio = document.createElement("audio");
  audio.autoplay = true;
  audio.srcObject = stream;
  $("#audio-sink").append(audio);
  audio.play?.().catch(() => {});
  audioEls.set(peerId, audio);
}
function removeAudio(peerId) {
  const audio = audioEls.get(peerId);
  if (audio) { audio.srcObject = null; audio.remove(); audioEls.delete(peerId); }
}

/* ---------- benim medyam ---------- */
function setButton(type, on) {
  const btn = $({ mic: "#btn-mic", cam: "#btn-cam", screen: "#btn-screen" }[type]);
  btn.classList.toggle("on", on);
  btn.setAttribute("aria-pressed", String(on));
}
async function startMedia(type) {
  if (!trysteroRoom || local[type]) return;
  let stream;
  try {
    if (type === "mic") stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (type === "cam") stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } });
    if (type === "screen") stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  } catch (error) {
    if (error?.name === "NotAllowedError") showToast("İzin verilmedi");
    else if (error?.name === "NotFoundError") showToast(type === "mic" ? "Mikrofon bulunamadı" : "Kamera bulunamadı");
    else showToast("Başlatılamadı: " + (error?.name || "hata"));
    return;
  }
  if (!trysteroRoom) { stream.getTracks().forEach((t) => t.stop()); return; }
  local[type] = stream;
  if (type !== "mic") streams[type].set("self", stream);
  setButton(type, true);
  stream.getTracks().forEach((track) => track.addEventListener("ended", () => stopMedia(type)));
  try { await trysteroRoom.addStream(stream, { metadata: { type } }); }
  catch (error) { console.warn("addStream", error); }
  mediaAction?.send({ type, on: true });
  renderPeople();
}
function stopMedia(type, silent = false) {
  const stream = local[type];
  if (!stream) return;
  local[type] = null;
  streams[type]?.delete("self");
  setButton(type, false);
  if (!silent && trysteroRoom) {
    try { trysteroRoom.removeStream(stream); } catch {}
    mediaAction?.send({ type, on: false });
  }
  stream.getTracks().forEach((t) => t.stop());
  if (!silent) renderPeople();
}
function toggleMedia(type) { return local[type] ? stopMedia(type) : startMedia(type); }

/* ---------- yan panel ---------- */
function updateBadge() {
  const badge = $("#chat-badge");
  badge.textContent = unread > 9 ? "9+" : String(unread);
  badge.classList.toggle("hidden", unread === 0);
}
function setPanel(tab) {
  panelTab = tab;
  $("#side-panel").classList.toggle("closed", !tab);
  $("#chat-view").classList.toggle("hidden", tab !== "chat");
  $("#people-view").classList.toggle("hidden", tab !== "people");
  document.querySelectorAll(".side-tab").forEach((el) => el.classList.toggle("active", el.dataset.tab === tab));
  $("#btn-chat").classList.toggle("on", tab === "chat");
  $("#btn-people").classList.toggle("on", tab === "people");
  if (tab === "chat") {
    unread = 0;
    updateBadge();
    const box = $("#chat-messages");
    box.scrollTop = box.scrollHeight;
    if (matchMedia("(min-width:900px)").matches) $("#chat-input").focus();
  }
}

/* ---------- sohbet ---------- */
function appendMessage(name, text, own, time = Date.now()) {
  const container = $("#chat-messages");
  container.querySelector(".chat-empty")?.remove();
  const message = document.createElement("article");
  message.className = "message" + (own ? " self-message" : "");
  const avatar = document.createElement("span");
  avatar.className = "person-avatar" + (own ? " self" : "");
  avatar.textContent = initials(name);
  const content = document.createElement("div");
  content.className = "message-content";
  const meta = document.createElement("div");
  meta.className = "message-meta";
  const author = document.createElement("span");
  author.className = "message-author";
  author.textContent = name;
  const stamp = document.createElement("span");
  stamp.className = "message-time";
  stamp.textContent = new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit" }).format(time);
  const bubble = document.createElement("div");
  bubble.className = "message-bubble";
  bubble.textContent = text;
  meta.append(author, stamp);
  content.append(meta, bubble);
  message.append(avatar, content);
  container.append(message);
  container.scrollTop = container.scrollHeight;
  if (!own && panelTab !== "chat") { unread++; updateBadge(); }
}

/* ---------- çıkış ---------- */
function leaveView() {
  clearTimeout(joinTimer);
  MEDIA_TYPES.forEach((type) => stopMedia(type, true));
  try { trysteroRoom?.leave(); } catch {}
  trysteroRoom = null;
  sendChat = null;
  mediaAction = null;
  activeRoom = null;
  streams.cam.clear();
  streams.screen.clear();
  tileEls.forEach((el) => el.remove()); tileEls.clear();
  screenEls.forEach((el) => el.remove()); screenEls.clear();
  [...audioEls.keys()].forEach(removeAudio);
  $("#spotlight").classList.add("hidden");
  $("#stage").classList.remove("presenting");
  unread = 0;
  updateBadge();
  setPanel(null);
  roomView.classList.add("hidden");
  lobbyView.classList.remove("hidden");
  $("#chat-messages").replaceChildren();
  $("#room-error").textContent = "";
}

/* ---------- olaylar ---------- */
$("#create-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (activeRoom || !getDisplayName()) return;
  connectRoom(codeFor(), safeName($("#room-name").value.trim() || "Yeni oda"), true);
});
$("#join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (activeRoom || !getDisplayName()) return;
  const code = $("#room-code").value.trim();
  if (code.length !== 6) {
    $("#lobby-error").textContent = "Oda kodu 6 karakter olmalı.";
    return;
  }
  $("#lobby-error").textContent = "Odaya bağlanılıyor…";
  connectRoom(code, "Oda", false);
  joinTimer = setTimeout(() => {
    leaveView();
    $("#lobby-error").textContent = "Bu kodla açık bir oda bulunamadı. Oda sahibinin sayfası açık olmalı.";
  }, JOIN_TIMEOUT_MS);
});
$("#room-code").addEventListener("input", (event) => { event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6); });
$("#leave-button").addEventListener("click", leaveView);
$("#copy-code").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(activeRoom.code); showToast("Oda kodu kopyalandı"); }
  catch { showToast("Oda kodu: " + activeRoom.code); }
});
$("#chat-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!activeRoom?.started || !sendChat) return;
  const input = $("#chat-input");
  const text = input.value.trim().slice(0, 500);
  if (!text) return;
  sendChat.send({ text, time: Date.now() });
  appendMessage(window.meetUsername || "Sen", text, true);
  input.value = "";
  input.focus();
});
$("#btn-mic").addEventListener("click", () => toggleMedia("mic"));
$("#btn-cam").addEventListener("click", () => toggleMedia("cam"));
$("#btn-screen").addEventListener("click", () => toggleMedia("screen"));
$("#btn-chat").addEventListener("click", () => setPanel(panelTab === "chat" ? null : "chat"));
$("#btn-people").addEventListener("click", () => setPanel(panelTab === "people" ? null : "people"));
$("#side-close").addEventListener("click", () => setPanel(null));
document.querySelectorAll(".side-tab").forEach((el) => el.addEventListener("click", () => setPanel(el.dataset.tab)));
if (!navigator.mediaDevices?.getDisplayMedia) $("#btn-screen").classList.add("unsupported");
if (!navigator.mediaDevices?.getUserMedia) { $("#btn-mic").classList.add("unsupported"); $("#btn-cam").classList.add("unsupported"); }
setConnection("Hazır");

const $ = (selector) => document.querySelector(selector);
const lobbyView = $("#lobby");
const roomView = $("#room-view");
import { joinRoom } from "https://cdn.jsdelivr.net/npm/trystero@0.27.0/+esm";

const APP_ID = "devdex-meet.github-pages";
const JOIN_TIMEOUT_MS = 12000;
let trysteroRoom = null;
let sendChat = null;
let sendHello = null;
let joinTimer;
let activeRoom = null;
let toastTimer;
let mediaAction = null;
const MEDIA_TYPES = ["mic", "cam", "screen"];
const MEDIA_ICON = { mic: "🎙", cam: "📷", screen: "🖥" };
const local = { mic: null, cam: null, screen: null };

function setConnection(label, online = false) {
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
function connectRoom(code, roomName, creator) {
  trysteroRoom = joinRoom({ appId: APP_ID }, code);
  const sendHelloAction = trysteroRoom.makeAction("hello");
  const chatAction = trysteroRoom.makeAction("chat");
  sendHello = sendHelloAction;
  sendChat = chatAction;
  mediaAction = trysteroRoom.makeAction("media");
  activeRoom = { code, name: roomName, members: new Map(), started: creator, media: new Map() };
  if (creator) startRoom();

  sendHelloAction.onMessage((data, ctx) => {
    if (!activeRoom || !data || typeof data !== "object") return;
    activeRoom.members.set(ctx.peerId, safeName(data.name));
    if (!activeRoom.started) {
      activeRoom.name = safeName(data.room);
      activeRoom.started = true;
      clearTimeout(joinTimer);
      startRoom();
      sendHelloAction.send({ name: window.meetUsername, room: activeRoom.name });
    } else {
      renderPeople();
    }
  });
  chatAction.onMessage((data, ctx) => {
    if (!activeRoom?.started || !data || typeof data !== "object") return;
    const name = activeRoom.members.get(ctx.peerId) || "Katılımcı";
    appendMessage(ctx.peerId, name, String(data.text || "").slice(0, 500), false, Number(data.time) || Date.now());
  });
  mediaAction.onMessage((data, ctx) => {
    if (!activeRoom || !data || !MEDIA_TYPES.includes(data.type)) return;
    setRemoteMedia(ctx.peerId, data.type, !!data.on);
    if (!data.on) removeTile(ctx.peerId + ":" + data.type);
  });
  trysteroRoom.onPeerStream((stream, ctx) => {
    const type = ctx.metadata?.type;
    if (!activeRoom || !MEDIA_TYPES.includes(type)) return;
    setRemoteMedia(ctx.peerId, type, true);
    addRemoteStream(ctx.peerId, type, stream);
  });
  trysteroRoom.onPeerJoin(({ peerId }) => {
    if (activeRoom?.started) sendHelloAction.send({ name: window.meetUsername, room: activeRoom.name }, { target: peerId });
    // Sonradan katılana açık olan akışlarımı gönder
    MEDIA_TYPES.forEach((type) => {
      if (local[type]) trysteroRoom.addStream(local[type], { target: peerId, metadata: { type } }).catch(() => {});
    });
    updateRoomState();
  });
  trysteroRoom.onPeerLeave(({ peerId }) => {
    if (!activeRoom) return;
    activeRoom.members.delete(peerId);
    activeRoom.media.delete(peerId);
    MEDIA_TYPES.forEach((type) => removeTile(peerId + ":" + type));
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
  lobbyView.classList.add("hidden");
  roomView.classList.remove("hidden");
  renderPeople();
  $("#chat-input").focus();
}
function updateRoomState() {
  if (!activeRoom?.started) return;
  const count = activeRoom.members.size + 1;
  $("#participant-count").textContent = String(count);
  $("#people-count").textContent = String(count);
  $("#peer-status-text").textContent = count === 1 ? "Katılımcılar bekleniyor" : "Eşler arası bağlantı kuruldu";
}
function renderPeople() {
  if (!activeRoom?.started) return;
  const list = $("#people-list");
  list.replaceChildren();
  const selfMedia = new Set(MEDIA_TYPES.filter((t) => local[t]));
  const all = [{ name: window.meetUsername || "Katılımcı", self: true, media: selfMedia }, ...[...activeRoom.members.entries()].map(([id, name]) => ({ name, media: activeRoom.media.get(id) || new Set() }))];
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
      const icons = document.createElement("span");
      icons.className = "person-media";
      icons.textContent = MEDIA_TYPES.filter((t) => person.media.has(t)).map((t) => MEDIA_ICON[t]).join("");
      row.append(icons);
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
}
function setRemoteMedia(peerId, type, on) {
  if (!activeRoom) return;
  const set = activeRoom.media.get(peerId) || new Set();
  if (on) set.add(type); else set.delete(type);
  activeRoom.media.set(peerId, set);
  renderPeople();
}
function refreshStage() {
  const stage = $("#stage");
  const has = stage.children.length > 0;
  stage.classList.toggle("hidden", !has);
  roomView.classList.toggle("with-stage", has);
}
function removeTile(key) {
  const stage = $("#stage");
  stage.querySelectorAll("[data-key]").forEach((el) => { if (el.dataset.key === key) el.remove(); });
  $("#audio-sink").querySelectorAll("[data-key]").forEach((el) => { if (el.dataset.key === key) el.remove(); });
  refreshStage();
}
function addTile(key, type, stream, label, isLocal) {
  removeTile(key);
  if (type === "mic") {
    if (isLocal) return; // kendi sesini çalma
    const audio = document.createElement("audio");
    audio.dataset.key = key;
    audio.autoplay = true;
    audio.srcObject = stream;
    $("#audio-sink").append(audio);
    audio.play?.().catch(() => {});
    return;
  }
  const tile = document.createElement("div");
  tile.className = "tile " + type + (isLocal ? " local" : "");
  tile.dataset.key = key;
  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  video.muted = isLocal;
  video.srcObject = stream;
  const tag = document.createElement("span");
  tag.className = "tile-label";
  tag.textContent = label;
  tile.append(video, tag);
  tile.addEventListener("click", () => tile.classList.toggle("focus"));
  $("#stage").append(tile);
  video.play?.().catch(() => {});
  refreshStage();
}
function addRemoteStream(peerId, type, stream) {
  const name = activeRoom?.members.get(peerId) || "Katılımcı";
  const key = peerId + ":" + type;
  addTile(key, type, stream, type === "screen" ? name + " · ekran" : name, false);
  stream.addEventListener("removetrack", () => { if (!stream.getTracks().length) removeTile(key); });
  stream.addEventListener("inactive", () => removeTile(key));
}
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
  setButton(type, true);
  stream.getTracks().forEach((track) => track.addEventListener("ended", () => stopMedia(type)));
  try { await trysteroRoom.addStream(stream, { metadata: { type } }); }
  catch (error) { console.warn("addStream", error); }
  mediaAction?.send({ type, on: true });
  if (type !== "mic") addTile("self:" + type, type, stream, type === "screen" ? "Ekranın" : "Sen", true);
  renderPeople();
}
function stopMedia(type, silent = false) {
  const stream = local[type];
  if (!stream) return;
  local[type] = null;
  setButton(type, false);
  if (!silent && trysteroRoom) {
    try { trysteroRoom.removeStream(stream); } catch {}
    mediaAction?.send({ type, on: false });
  }
  stream.getTracks().forEach((t) => t.stop());
  removeTile("self:" + type);
  if (!silent) renderPeople();
}
function toggleMedia(type) { return local[type] ? stopMedia(type) : startMedia(type); }
function appendMessage(id, name, text, own, time = Date.now()) {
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
}
function leaveView() {
  clearTimeout(joinTimer);
  MEDIA_TYPES.forEach((type) => stopMedia(type, true));
  mediaAction = null;
  $("#stage").replaceChildren();
  $("#audio-sink").replaceChildren();
  refreshStage();
  try { trysteroRoom?.leave(); } catch {}
  trysteroRoom = null;
  sendChat = null;
  sendHello = null;
  activeRoom = null;
  roomView.classList.add("hidden");
  lobbyView.classList.remove("hidden");
  $("#chat-messages").replaceChildren();
  $("#room-error").textContent = "";
}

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
  appendMessage("self", window.meetUsername || "Sen", text, true);
  input.value = "";
  input.focus();
});
$("#btn-mic").addEventListener("click", () => toggleMedia("mic"));
$("#btn-cam").addEventListener("click", () => toggleMedia("cam"));
$("#btn-screen").addEventListener("click", () => toggleMedia("screen"));
if (!navigator.mediaDevices?.getDisplayMedia) $("#btn-screen").classList.add("unsupported");
if (!navigator.mediaDevices?.getUserMedia) { $("#btn-mic").classList.add("unsupported"); $("#btn-cam").classList.add("unsupported"); }
setConnection("Hazır", true);

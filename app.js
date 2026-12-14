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
  activeRoom = { code, name: roomName, members: new Map(), started: creator };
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
  trysteroRoom.onPeerJoin(({ peerId }) => {
    if (activeRoom?.started) sendHelloAction.send({ name: window.meetUsername, room: activeRoom.name }, { target: peerId });
    updateRoomState();
  });
  trysteroRoom.onPeerLeave(({ peerId }) => {
    if (!activeRoom) return;
    activeRoom.members.delete(peerId);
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
  const all = [{ name: window.meetUsername || "Katılımcı", self: true }, ...[...activeRoom.members.values()].map((name) => ({ name }))];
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
setConnection("Hazır", true);

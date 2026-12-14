const $ = (selector) => document.querySelector(selector);
const lobbyView = $("#lobby");
const roomView = $("#room-view");
const peers = new Map();
const pendingIce = new Map();
let socket;
let selfId = "";
let activeRoom = null;
let toastTimer;

function send(payload) {
  if (!socket) return false;
  try { socket.send(payload); return true; } catch { return false; }
}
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
function requestJoin(code) {
  const displayName = safeName($("#display-name").value.trim());
  $("#lobby-error").textContent = "";
  if (!$("#display-name").value.trim()) {
    $("#lobby-error").textContent = "Sohbette görünecek adını yaz.";
    $("#display-name").focus();
    return;
  }
  window.meetUsername = displayName;
  if (!send({ type: "join-room", code, displayName })) $("#lobby-error").textContent = "Bağlantı henüz hazır değil.";
}
function startRoom(data) {
  activeRoom = { code: data.code, name: safeName(data.name), members: new Map() };
  selfId = data.self;
  data.peers.forEach((person) => activeRoom.members.set(person.id, safeName(person.name)));
  $("#room-title").textContent = activeRoom.name;
  $("#room-code-display").textContent = data.code;
  $("#chat-messages").replaceChildren();
  const empty = document.createElement("div");
  empty.className = "chat-empty";
  empty.innerHTML = '<div class="chat-empty-icon">✳</div><strong>Sohbet başladı</strong><span>İlk mesajı sen gönder.</span>';
  $("#chat-messages").append(empty);
  $("#room-error").textContent = "";
  lobbyView.classList.add("hidden");
  roomView.classList.remove("hidden");
  renderPeople();
  data.peers.forEach((person) => createPeer(person, true));
  $("#chat-input").focus();
}
function updateRoomState() {
  if (!activeRoom) return;
  const count = activeRoom.members.size + 1;
  $("#participant-count").textContent = String(count);
  $("#people-count").textContent = String(count);
  const open = [...peers.values()].filter((p) => p.channel?.readyState === "open").length;
  const status = $("#peer-status-text");
  if (count === 1) status.textContent = "Katılımcılar bekleniyor";
  else if (open === count - 1) status.textContent = "Eşler arası bağlantı kuruldu";
  else status.textContent = "WebRTC bağlantısı kuruluyor";
}
function renderPeople() {
  if (!activeRoom) return;
  const list = $("#people-list");
  list.replaceChildren();
  const all = [{ id: selfId, name: window.meetUsername || "Katılımcı", self: true }, ...[...activeRoom.members.entries()].map(([id, name]) => ({ id, name }))];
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
function removePeer(id) {
  const entry = peers.get(id);
  if (entry) entry.pc.close();
  peers.delete(id);
  pendingIce.delete(id);
}
function createPeer(person, initiator) {
  if (!activeRoom || person.id === selfId || peers.has(person.id)) return;
  const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun.cloudflare.com:3478" }] });
  const entry = { pc, channel: null };
  peers.set(person.id, entry);
  pendingIce.set(person.id, []);
  const attachChannel = (channel) => {
    entry.channel = channel;
    channel.onopen = updateRoomState;
    channel.onclose = updateRoomState;
    channel.onmessage = (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.type === "chat") appendMessage(person.id, person.name, String(message.text || "").slice(0, 500), false, message.time || Date.now());
    };
    updateRoomState();
  };
  pc.onicecandidate = (event) => {
    if (event.candidate) send({ type: "signal", to: person.id, data: { candidate: event.candidate.toJSON() } });
  };
  pc.ondatachannel = (event) => attachChannel(event.channel);
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed" || pc.connectionState === "closed") updateRoomState();
  };
  if (initiator) {
    attachChannel(pc.createDataChannel("devdex-chat", { ordered: true }));
    pc.createOffer().then((offer) => pc.setLocalDescription(offer)).then(() => {
      if (activeRoom && peers.get(person.id) === entry) send({ type: "signal", to: person.id, data: { description: pc.localDescription.toJSON() } });
    }).catch(() => { if (activeRoom) $("#room-error").textContent = "Bir eş bağlantısı başlatılamadı."; });
  }
}
async function receiveSignal(from, data) {
  const person = activeRoom?.members.has(from) ? { id: from, name: activeRoom.members.get(from) } : null;
  if (!person) return;
  if (!peers.has(from)) createPeer(person, false);
  const entry = peers.get(from);
  if (!entry) return;
  try {
    if (data.description) {
      await entry.pc.setRemoteDescription(data.description);
      const candidates = pendingIce.get(from) || [];
      for (const candidate of candidates) await entry.pc.addIceCandidate(candidate);
      pendingIce.set(from, []);
      if (data.description.type === "offer") {
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        send({ type: "signal", to: from, data: { description: entry.pc.localDescription.toJSON() } });
      }
    } else if (data.candidate) {
      if (entry.pc.remoteDescription) await entry.pc.addIceCandidate(data.candidate);
      else pendingIce.get(from)?.push(data.candidate);
    }
  } catch (error) {
    console.warn("WebRTC signaling issue", error);
  }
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
  peers.forEach((entry) => entry.pc.close());
  peers.clear();
  pendingIce.clear();
  activeRoom = null;
  selfId = "";
  roomView.classList.add("hidden");
  lobbyView.classList.remove("hidden");
  $("#chat-messages").replaceChildren();
  $("#room-error").textContent = "";
}

$("#create-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const displayName = $("#display-name").value.trim();
  $("#lobby-error").textContent = "";
  if (!displayName) {
    $("#lobby-error").textContent = "Sohbette görünecek adını yaz.";
    $("#display-name").focus();
    return;
  }
  window.meetUsername = safeName(displayName);
  send({ type: "create-room", name: $("#room-name").value, displayName: window.meetUsername });
});
$("#join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  requestJoin($("#room-code").value);
});
$("#room-code").addEventListener("input", (event) => { event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6); });
$("#leave-button").addEventListener("click", () => { send({ type: "leave-room" }); leaveView(); });
$("#copy-code").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(activeRoom.code); showToast("Oda kodu kopyalandı"); }
  catch { showToast("Oda kodu: " + activeRoom.code); }
});
$("#chat-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!activeRoom) return;
  const input = $("#chat-input");
  const text = input.value.trim().slice(0, 500);
  if (!text) return;
  const name = window.meetUsername || "Sen";
  peers.forEach((entry) => { if (entry.channel?.readyState === "open") entry.channel.send(JSON.stringify({ type: "chat", name, text, time: Date.now() })); });
  appendMessage(selfId, name, text, true);
  input.value = "";
  input.focus();
});

async function connect() {
  try {
    if (!window.WebsimSocket) throw new Error("WebRTC oda bağlantısı kullanılamıyor.");
    socket = await WebsimSocket.joinRoom();
    socket.onmessage = (event) => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      if (data.type === "joined") startRoom(data);
      if (data.type === "member-joined" && activeRoom) {
        activeRoom.members.set(data.member.id, safeName(data.member.name));
        renderPeople();
      }
      if (data.type === "member-left" && activeRoom) {
        activeRoom.members.delete(data.id);
        removePeer(data.id);
        renderPeople();
      }
      if (data.type === "signal") receiveSignal(data.from, data.data);
      if (data.type === "left-room") leaveView();
      if (data.type === "error") {
        if (activeRoom) $("#room-error").textContent = data.message;
        else $("#lobby-error").textContent = data.message;
      }
    };
    socket.onreconnect = () => {
      setConnection("Yeniden bağlanıyor", false);
      if (activeRoom) {
        leaveView();
        showToast("Bağlantı yenilendi. Odalar geçicidir; yeni bir oda açabilirsin.");
      }
    };
    socket.onclose = (event) => {
      setConnection("Bağlantı kesildi", false);
      if (event?.reason) $("#lobby-error").textContent = event.reason;
    };
    setConnection("Bağlı", true);
  } catch (error) {
    setConnection("Bağlantı yok", false);
    $("#lobby-error").textContent = error?.message || "Sohbet sunucusuna bağlanılamadı.";
  }
}
connect();
window.websim?.screenshotReady?.();

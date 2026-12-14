// Devdex Meet keeps room state only in memory. No database is used.
const connections = new Map();
const memberships = new Map();
const displayNames = new Map();
const rooms = new Map();
const ROOM_CAP = 16;
const cleanName = (value, fallback = "Adsız kullanıcı") => String(value ?? "").replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, 36) || fallback;
const codeFor = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
};
const topicFor = (code) => "meet:" + code;
const publicRooms = () => [...rooms.values()].map((r) => ({ code: r.code, name: r.name, count: r.members.size })).sort((a, b) => a.name.localeCompare(b.name));
const updateLobby = (room) => room.publish("lobby", { type: "room-list", rooms: publicRooms() });
const say = (conn, payload) => conn.send(payload);

export const room = {
  async onConnect(conn, room) {
    connections.set(conn.id, conn);
    conn.subscribe("lobby");
    say(conn, { type: "room-list", rooms: publicRooms() });
  },
  async onMessage(conn, raw, room) {
    let msg;
    try { msg = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return; }
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "create-room") {
      if (memberships.has(conn.id)) return say(conn, { type: "error", message: "Önce bulunduğun odadan ayrıl." });
      if (rooms.size >= 60) return say(conn, { type: "error", message: "Şu an çok fazla açık oda var. Biraz sonra tekrar dene." });
      const displayName = room.censor(cleanName(msg.displayName, "")).slice(0, 24);
      if (!displayName) return say(conn, { type: "error", message: "Sohbette görünecek adını yaz." });
      let code = codeFor();
      while (rooms.has(code)) code = codeFor();
      const entry = { code, name: cleanName(msg.name, "Yeni oda"), members: new Set(), owner: conn.id };
      rooms.set(code, entry);
      joinRoom(conn, entry, room, displayName);
      updateLobby(room);
      return;
    }
    if (msg.type === "join-room") {
      if (memberships.has(conn.id)) return say(conn, { type: "error", message: "Önce bulunduğun odadan ayrıl." });
      const displayName = room.censor(cleanName(msg.displayName, "")).slice(0, 24);
      if (!displayName) return say(conn, { type: "error", message: "Sohbette görünecek adını yaz." });
      const code = String(msg.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
      const entry = rooms.get(code);
      if (!entry) return say(conn, { type: "error", message: "Bu kodla açık bir oda bulunamadı." });
      if (entry.members.size >= ROOM_CAP) return say(conn, { type: "error", message: "Bu oda dolu (en fazla 16 kişi)." });
      joinRoom(conn, entry, room, displayName);
      updateLobby(room);
      return;
    }
    if (msg.type === "leave-room") {
      leaveRoom(conn, room);
      return;
    }
    const code = memberships.get(conn.id);
    if (!code) return;
    const entry = rooms.get(code);
    if (!entry) return;
    if (msg.type === "signal") {
      const targetId = String(msg.to ?? "");
      if (!entry.members.has(targetId) || targetId === conn.id) return;
      const target = connections.get(targetId);
      if (!target) return;
      const data = msg.data;
      if (!data || typeof data !== "object") return;
      if (data.description && (data.description.type === "offer" || data.description.type === "answer")) {
        say(target, { type: "signal", from: conn.id, data: { description: { type: data.description.type, sdp: String(data.description.sdp ?? "").slice(0, 16000) } } });
      } else if (data.candidate) {
        const c = data.candidate;
        say(target, { type: "signal", from: conn.id, data: { candidate: { candidate: String(c.candidate ?? "").slice(0, 1200), sdpMid: c.sdpMid ?? null, sdpMLineIndex: c.sdpMLineIndex ?? null, usernameFragment: c.usernameFragment ?? null } } });
      }
    }
  },
  async onClose(conn, room) {
    leaveRoom(conn, room, true);
    connections.delete(conn.id);
    displayNames.delete(conn.id);
  },
};

function joinRoom(conn, entry, room, displayName) {
  const existing = [...entry.members].map((id) => {
    const name = displayNames.get(id);
    return name ? { id, name } : null;
  }).filter(Boolean);
  displayNames.set(conn.id, displayName);
  entry.members.add(conn.id);
  memberships.set(conn.id, entry.code);
  conn.unsubscribe("lobby");
  conn.subscribe(topicFor(entry.code));
  say(conn, { type: "joined", code: entry.code, name: entry.name, self: conn.id, peers: existing });
  room.publish(topicFor(entry.code), { type: "member-joined", member: { id: conn.id, name: displayName }, count: entry.members.size }, { except: [conn.id] });
}
function leaveRoom(conn, room, closing = false) {
  const code = memberships.get(conn.id);
  if (!code) return;
  const entry = rooms.get(code);
  memberships.delete(conn.id);
  displayNames.delete(conn.id);
  if (entry) {
    entry.members.delete(conn.id);
    if (entry.members.size) {
      room.publish(topicFor(code), { type: "member-left", id: conn.id, count: entry.members.size });
    } else {
      rooms.delete(code);
    }
  }
  conn.unsubscribe(topicFor(code));
  if (!closing) {
    conn.subscribe("lobby");
    say(conn, { type: "left-room" });
  }
  updateLobby(room);
}

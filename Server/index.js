import express from 'express';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import {
  MISSIONS, GAME_SECONDS, MAX_PLAYERS, WRONG_PENALTY_SECONDS,
  roomAt, inCommandCentre, AVATAR_COLORS, AVATAR_ACCESSORIES,
} from '../public/js/map-data.js';
import { TASKS, publicTasks } from './tasks.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 3000;
// Minimum players needed before the host can start. The event uses 3; run `npm run dev` (or MIN_PLAYERS=1) to try it alone.
const argMin = (process.argv.find((a) => a.startsWith('--min=')) || '').split('=')[1];
const MIN_PLAYERS = Math.max(1, Number(argMin || process.env.MIN_PLAYERS) || 3);
// Round length in seconds (GAME_SECONDS env var is only meant for quick testing).
const ROUND_SECONDS = Number(process.env.GAME_SECONDS) || GAME_SECONDS;
const TICK_MS = 66; // ~15 network updates per second

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(ROOT, 'public')));
app.use('/vendor', express.static(path.join(ROOT, 'node_modules/three/build')));
app.use('/vendor/addons', express.static(path.join(ROOT, 'node_modules/three/examples/jsm')));

app.get('/api/info', (_req, res) => {
  res.json({ lanIps: lanIps(), port: PORT, minPlayers: MIN_PLAYERS, maxPlayers: MAX_PLAYERS });
});

app.get('/api/qr', async (req, res) => {
  const url = String(req.query.url || '');
  if (!/^https?:\/\//.test(url) || url.length > 500) return res.status(400).json({ error: 'bad url' });
  try {
    const dataUrl = await QRCode.toDataURL(url, { margin: 1, width: 360, color: { dark: '#1b1f3b', light: '#ffffff' } });
    res.json({ dataUrl });
  } catch (e) {
    res.status(500).json({ error: 'qr failed' });
  }
});

app.get('/health', (_req, res) => res.send('ok'));

function lanIps() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  return out;
}

// ---------------------------------------------------------------- rooms
const rooms = new Map(); // code -> room

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function freshMissions() {
  const m = {};
  for (const mi of MISSIONS) m[mi.id] = { done: false, by: null, at: null };
  return m;
}

function cleanName(n) {
  return String(n || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Engineer';
}

function cleanAvatar(a) {
  const color = Math.min(AVATAR_COLORS.length - 1, Math.max(0, Number(a?.color) || 0));
  const acc = Math.min(AVATAR_ACCESSORIES.length - 1, Math.max(0, Number(a?.acc) || 0));
  return { color, acc };
}

function lobbyInfo(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, avatar: p.avatar })),
  };
}

function missionState(room) {
  return { missions: room.missions, endTime: room.endTime, serverNow: Date.now() };
}

function nextMission(room) {
  return MISSIONS.find((m) => !room.missions[m.id].done) || null;
}

function spawnPoints(n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push({ x: Math.cos(a) * 2.4, z: 15 + Math.sin(a) * 2.4 });
  }
  return pts;
}

function startGame(room) {
  room.phase = 'playing';
  room.missions = freshMissions();
  room.endTime = Date.now() + ROUND_SECONDS * 1000;
  room.result = null;
  const players = [...room.players.values()];
  const pts = spawnPoints(players.length);
  players.forEach((p, i) => {
    Object.assign(p, { x: pts[i].x, z: pts[i].z, ry: Math.PI, moving: false, status: 'Exploring' });
  });
  io.to(room.code).emit('game:started', {
    ...missionState(room),
    tasks: publicTasks(),
    players: players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, x: p.x, z: p.z, ry: p.ry })),
  });
}

function endGame(room, success, reason) {
  if (room.phase !== 'playing') return;
  room.phase = 'ended';
  room.result = { success, reason, timeLeft: Math.max(0, Math.round((room.endTime - Date.now()) / 1000)) };
  io.to(room.code).emit('game:over', { ...room.result, missions: room.missions });
  io.to(room.code).emit('lobby:update', lobbyInfo(room));
}

function removePlayer(socket) {
  const code = socket.data.room;
  if (!code) return;
  const room = rooms.get(code);
  socket.leave(code);
  socket.data.room = null;
  if (!room) return;
  const p = room.players.get(socket.id);
  room.players.delete(socket.id);
  if (room.players.size === 0) {
    rooms.delete(code);
    return;
  }
  if (room.hostId === socket.id) room.hostId = room.players.keys().next().value;
  io.to(code).emit('player:left', { id: socket.id, name: p?.name, hostId: room.hostId });
  io.to(code).emit('lobby:update', lobbyInfo(room));
}

// ---------------------------------------------------------------- sockets
io.on('connection', (socket) => {
  socket.on('room:create', (data, cb = () => {}) => {
    removePlayer(socket);
    const code = makeCode();
    const room = { code, hostId: socket.id, players: new Map(), phase: 'lobby', missions: freshMissions(), endTime: 0, result: null };
    rooms.set(code, room);
    joinRoom(socket, room, data);
    cb({ ok: true, code, you: socket.id, lobby: lobbyInfo(room) });
  });

  socket.on('room:join', (data, cb = () => {}) => {
    const code = String(data?.code || '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) return cb({ ok: false, error: 'Room not found. Check the code.' });
    if (room.phase !== 'lobby') return cb({ ok: false, error: 'This game has already started. Wait for the next round.' });
    if (room.players.size >= MAX_PLAYERS) return cb({ ok: false, error: 'This room is full (6 players).' });
    removePlayer(socket);
    joinRoom(socket, room, data);
    cb({ ok: true, code, you: socket.id, lobby: lobbyInfo(room) });
  });

  socket.on('room:leave', () => removePlayer(socket));

  socket.on('game:start', (_d, cb = () => {}) => {
    const room = rooms.get(socket.data.room);
    if (!room) return cb({ ok: false, error: 'No room' });
    if (room.hostId !== socket.id) return cb({ ok: false, error: 'Only the host can start the game.' });
    if (room.phase === 'playing') return cb({ ok: false, error: 'Already running.' });
    if (room.players.size < MIN_PLAYERS) return cb({ ok: false, error: `Need at least ${MIN_PLAYERS} players.` });
    startGame(room);
    cb({ ok: true });
  });

  socket.on('game:lobby', (_d, cb = () => {}) => {
    // Host sends everyone back to the waiting lobby for another round.
    const room = rooms.get(socket.data.room);
    if (!room || room.hostId !== socket.id) return cb({ ok: false });
    room.phase = 'lobby';
    room.missions = freshMissions();
    io.to(room.code).emit('lobby:reset', lobbyInfo(room));
    cb({ ok: true });
  });

  socket.on('player:move', (d) => {
    const room = rooms.get(socket.data.room);
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(socket.id);
    if (!p || !d) return;
    const x = Number(d.x), z = Number(d.z), ry = Number(d.ry);
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(ry)) return;
    p.x = Math.max(-31, Math.min(49, x));
    p.z = Math.max(-23, Math.min(25, z));
    p.ry = ry;
    p.moving = !!d.moving;
    if (typeof d.status === 'string') p.status = d.status.slice(0, 24);
  });

  socket.on('task:submit', (d, cb = () => {}) => {
    const room = rooms.get(socket.data.room);
    if (!room || room.phase !== 'playing') return cb({ ok: false, error: 'Game is not running.' });
    const id = Number(d?.mission);
    const task = TASKS[id];
    if (!task) return cb({ ok: false, error: 'Unknown mission' });
    if (room.missions[id].done) return cb({ ok: true, already: true });
    const next = nextMission(room);
    if (!next || next.id !== id) return cb({ ok: false, error: `Locked. Complete "${next?.title}" first.` });
    const p = room.players.get(socket.id);
    if (task.check(d.answer)) {
      room.missions[id] = { done: true, by: p?.name || 'Someone', at: Date.now() };
      io.to(room.code).emit('mission:update', { ...missionState(room), completed: id, by: p?.name });
      cb({ ok: true, correct: true });
    } else {
      room.endTime -= WRONG_PENALTY_SECONDS * 1000;
      io.to(room.code).emit('mission:penalty', { ...missionState(room), mission: id, by: p?.name, seconds: WRONG_PENALTY_SECONDS });
      cb({ ok: true, correct: false });
    }
  });

  socket.on('deploy', (_d, cb = () => {}) => {
    const room = rooms.get(socket.data.room);
    if (!room || room.phase !== 'playing') return cb({ ok: false, error: 'Game is not running.' });
    const pending = MISSIONS.filter((m) => m.id !== 6 && !room.missions[m.id].done);
    if (pending.length) return cb({ ok: false, error: `Finish "${pending[0].title}" first.` });
    const outside = [...room.players.values()].filter((p) => !inCommandCentre(p.x, p.z)).map((p) => p.name);
    if (outside.length) return cb({ ok: false, error: `Everyone must be in the Command Centre. Waiting for: ${outside.join(', ')}` });
    const p = room.players.get(socket.id);
    room.missions[6] = { done: true, by: p?.name || 'Team', at: Date.now() };
    io.to(room.code).emit('mission:update', { ...missionState(room), completed: 6, by: p?.name });
    endGame(room, true, 'deployed');
    cb({ ok: true });
  });

  socket.on('chat:emote', (d) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const emote = ['👍', '👋', '❓', '🎉', '🏃'].includes(d?.emote) ? d.emote : null;
    if (emote) io.to(room.code).emit('chat:emote', { id: socket.id, emote });
  });

  socket.on('disconnect', () => removePlayer(socket));
});

function joinRoom(socket, room, data) {
  const avatar = cleanAvatar(data?.avatar);
  // keep colours unique inside a room so players can tell each other apart
  const taken = new Set([...room.players.values()].map((p) => p.avatar.color));
  if (taken.has(avatar.color)) avatar.color = AVATAR_COLORS.findIndex((_, i) => !taken.has(i));
  const player = {
    id: socket.id,
    name: cleanName(data?.name),
    avatar,
    x: 0, z: 15, ry: Math.PI, moving: false, status: 'In lobby',
  };
  room.players.set(socket.id, player);
  socket.data.room = room.code;
  socket.join(room.code);
  io.to(room.code).emit('lobby:update', lobbyInfo(room));
}

// ---------------------------------------------------------------- game loop
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.phase !== 'playing') continue;
    if (now >= room.endTime) {
      endGame(room, false, 'timeout');
      continue;
    }
    const players = [];
    for (const p of room.players.values()) {
      const r = roomAt(p.x, p.z);
      players.push([p.id, +p.x.toFixed(2), +p.z.toFixed(2), +p.ry.toFixed(2), p.moving ? 1 : 0, p.status, r ? r.id : '']);
    }
    io.to(room.code).volatile.emit('state', players);
  }
}, TICK_MS);

server.listen(PORT, () => {
  console.log(`\n  BECOME AN FDE server running on port ${PORT}`);
  console.log(`  Local:   http://localhost:${PORT}`);
  for (const ip of lanIps()) console.log(`  Network: http://${ip}:${PORT}`);
  console.log(`  Minimum players to start: ${MIN_PLAYERS}\n`);
});

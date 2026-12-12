// Automated multiplayer logic test: spins up 4 socket clients against a running server.
// Usage: start the server (npm start), then: npm test   (or SERVER=http://host:port npm test)
import { io } from 'socket.io-client';

const URL = process.env.SERVER || 'http://localhost:3000';
let passed = 0, failed = 0;
const ok = (cond, msg) => { if (cond) { passed++; console.log('  ✔', msg); } else { failed++; console.log('  ✘', msg); } };
const connect = () => new Promise((res) => { const s = io(URL, { transports: ['websocket'], forceNew: true }); s.on('connect', () => res(s)); });
const call = (s, ev, data) => new Promise((res) => s.emit(ev, data, res));
const once = (s, ev) => new Promise((res) => s.once(ev, res));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const [a, b, c, d] = await Promise.all([connect(), connect(), connect(), connect()]);
console.log('Room + lobby');
const created = await call(a, 'room:create', { name: 'Aleena', avatar: { color: 0, acc: 1 } });
ok(created.ok && /^[A-Z0-9]{4}$/.test(created.code), 'host creates a room with a 4-char code');
const code = created.code;
const bad = await call(b, 'room:join', { code: 'ZZZZ', name: 'X' });
ok(!bad.ok, 'joining a wrong code is rejected');
const lobbySeen = once(a, 'lobby:update');
await call(b, 'room:join', { code, name: 'Joswin', avatar: { color: 1, acc: 0 } });
const lob = await lobbySeen;
ok(lob.players.length === 2, 'host sees the second player join in the lobby');
const early = await call(a, 'game:start', {});
ok(!early.ok, 'cannot start with fewer than the minimum players');
await call(c, 'room:join', { code, name: 'Priya', avatar: { color: 2, acc: 2 } });
const notHost = await call(b, 'game:start', {});
ok(!notHost.ok, 'only the host can start');

console.log('Game start');
const startedB = once(b, 'game:started');
const st = await call(a, 'game:start', {});
const gs = await startedB;
ok(st.ok && gs.players.length === 3, 'game starts for all 3 players');
ok(gs.tasks[1] && !JSON.stringify(gs.tasks).includes('check'), 'task content is sent without answers');
const late = await call(d, 'room:join', { code, name: 'Late' });
ok(!late.ok && /started/.test(late.error), 'late joiners are rejected after start');
ok(Math.abs(gs.endTime - gs.serverNow - 180000) < 2000, 'timer is 3 minutes');

console.log('Movement sync');
a.emit('player:move', { x: 5, z: 1, ry: 1, moving: true, status: 'Moving' });
await sleep(250);
const state = await once(c, 'state');
const aRow = state.find((r) => r[0] === a.id);
ok(aRow && aRow[1] === 5 && aRow[2] === 1 && aRow[4] === 1, "player C receives player A's new position");

console.log('Missions');
const locked = await call(b, 'task:submit', { mission: 3, answer: { wrong: 'lemon', fix: 'lemons' } });
ok(!locked.ok && /Locked/.test(locked.error), 'missions are locked until the previous one is done');
const pen = once(c, 'mission:penalty');
const wrong = await call(b, 'task:submit', { mission: 1, answer: ['sync'] });
const penEv = await pen;
ok(wrong.ok && !wrong.correct && penEv.endTime < gs.endTime - 4000, 'wrong answer costs 5 seconds for everyone');
const answers = { 1: ['dashboard', 'ai', 'sync'], 2: ['1-2', '3-4', '4-3'], 3: { wrong: 'lemon', fix: 'lemons' }, 4: ['database', 'api', 'ai', 'dashboard'], 5: 'logs' };
const solvers = [a, b, c, a, b];
for (let i = 1; i <= 5; i++) {
  const upd = once(c, 'mission:update');
  const r = await call(solvers[i - 1], 'task:submit', { mission: i, answer: answers[i] });
  const u = await upd;
  ok(r.correct && u.completed === i && u.missions[i].done, `mission ${i} solved and synced to other players`);
}

console.log('Final deployment');
for (const s of [a, b]) s.emit('player:move', { x: 40, z: 4, ry: 0, moving: false });
c.emit('player:move', { x: 0, z: 0, ry: 0, moving: false });
await sleep(150);
const notAll = await call(a, 'deploy', {});
ok(!notAll.ok && /Priya/.test(notAll.error), 'deploy blocked until everyone is in the Command Centre');
c.emit('player:move', { x: 41, z: 6, ry: 0, moving: false });
await sleep(150);
const over = once(b, 'game:over');
const dep = await call(a, 'deploy', {});
const res = await over;
ok(dep.ok && res.success === true, 'deploy succeeds and everyone sees MISSION SUCCESSFUL');

console.log('Play again');
const reset = once(c, 'lobby:reset');
await call(a, 'game:lobby', {});
const rl = await reset;
ok(rl.phase === 'lobby' && rl.players.length === 3, 'host can bring everyone back to the lobby');
const hostLeft = once(b, 'lobby:update');
a.disconnect();
const hl = await hostLeft;
ok(hl.hostId !== a.id && hl.players.length === 2, 'host role passes on when the host leaves');

for (const s of [b, c, d]) s.disconnect();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

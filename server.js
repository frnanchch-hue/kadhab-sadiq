const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const MAX = 8, MIN = 3, ROUNDS = 5;
const rooms = new Map();

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html')));
});
const wss = new WebSocketServer({ server });

const rnd = n => Math.floor(Math.random() * n);
const code = () => String(1000 + rnd(9000));
const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));

function pub(r) {
  return {
    type: 'room', code: r.code, phase: r.phase, round: r.round, rounds: ROUNDS,
    host: r.host, speaker: r.speaker, stars: r.phase === 'reveal' ? r.stars : null,
    lie: r.phase === 'reveal' ? r.lie : null, voted: Object.keys(r.votes),
    players: r.players.map(p => ({ id: p.id, name: p.name, avatar: p.avatar, score: p.score }))
  };
}
function sync(r) {
  for (const p of r.players) {
    send(p.ws, pub(r));
    if (r.phase === 'secret' && p.id === r.speaker) send(p.ws, { type: 'secret', stars: r.stars, lie: r.lie });
  }
}
function startTurn(r) {
  r.phase = 'secret';
  r.stars = 7 + rnd(14);
  r.lie = Math.random() < 0.5;
  r.votes = {};
  sync(r);
}
function reveal(r) {
  r.phase = 'reveal';
  for (const [id, v] of Object.entries(r.votes)) {
    const p = r.players.find(x => x.id === Number(id));
    if (p && v !== (r.lie ? 0 : 1)) p.score -= 1;
  }
  r.results = r.votes;
  sync(r);
}

wss.on('connection', ws => {
  let room = null, me = null;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.type === 'create' || m.type === 'join') {
      let r;
      if (m.type === 'create') {
        r = { code: code(), phase: 'lobby', players: [], host: null, round: 1, speaker: 0, votes: {}, nextId: 1 };
        rooms.set(r.code, r);
      } else {
        r = rooms.get(String(m.code));
        if (!r) return send(ws, { type: 'error', message: 'ما كاينش هاد الرمز' });
        if (r.phase !== 'lobby') return send(ws, { type: 'error', message: 'اللعبة بدات' });
        if (r.players.length >= MAX) return send(ws, { type: 'error', message: 'البيت مزدحم (8)' });
      }
      me = { id: r.nextId++, ws, name: String(m.name || 'لاعب').slice(0, 12), avatar: Number(m.avatar) || 0, score: 0 };
      r.players.push(me);
      if (!r.host) r.host = me.id;
      room = r;
      send(ws, { type: 'you', id: me.id });
      return sync(r);
    }
    if (!room || !me) return;
    const r = room;
    if (m.type === 'start' && me.id === r.host && r.phase === 'lobby' && r.players.length >= MIN) {
      r.round = 1; r.speaker = 0; r.players.forEach(p => (p.score = 0));
      return startTurn(r);
    }
    if (m.type === 'ready' && r.phase === 'secret' && r.players[r.speaker].id === me.id) {
      r.phase = 'vote'; return sync(r);
    }
    if (m.type === 'vote' && r.phase === 'vote' && r.players[r.speaker].id !== me.id && !(me.id in r.votes)) {
      r.votes[me.id] = m.v ? 1 : 0;
      sync(r);
      if (Object.keys(r.votes).length >= r.players.length - 1) reveal(r);
      return;
    }
    if (m.type === 'next' && me.id === r.host && r.phase === 'reveal') {
      r.speaker++;
      if (r.speaker >= r.players.length) { r.speaker = 0; r.round++; }
      if (r.round > ROUNDS) { r.phase = 'end'; return sync(r); }
      return startTurn(r);
    }
    if (m.type === 'again' && me.id === r.host && r.phase === 'end') {
      r.phase = 'lobby'; return sync(r);
    }
  });
  ws.on('close', () => {
    if (!room || !me) return;
    const r = room;
    const idx = r.players.findIndex(p => p.id === me.id);
    if (idx < 0) return;
    r.players.splice(idx, 1);
    if (!r.players.length) return rooms.delete(r.code);
    if (r.host === me.id) r.host = r.players[0].id;
    if (r.phase !== 'lobby' && r.players.length < MIN) r.phase = 'lobby';
    if (r.speaker >= r.players.length) r.speaker = 0;
    sync(r);
  });
});

server.listen(process.env.PORT || 3000, () => console.log('ready'));

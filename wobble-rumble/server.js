// Wobble Rumble multiplayer server for Render (or any Node host).
// It serves the game page and relays multiplayer rooms over WebSockets:
//  - every player's "presence" (position, votes, chat, ...) is passed to the others in the same room
//  - the "mod" topic (kick, teleport, rockets, jumpscare) is only relayed for someone who
//    unlocked it with the secret MOD_KEY you set in Render's Environment settings.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MOD_KEY = process.env.MOD_KEY || '';
const MAX_ROOM = 20;          // most players in one room
const MAX_MSG = 48 * 1024;    // biggest message a client may send (bytes)

const page = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(page);
  } else if (url === '/modlogin' && req.method === 'POST') {
    // checks a mod key typed into the game's Settings (a few tries a minute per player)
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const now = Date.now();
    let t = tries.get(ip);
    if (!t || now > t.reset) { t = { n: 0, reset: now + 60000 }; tries.set(ip, t); }
    if (++t.n > 6) { res.writeHead(429, { 'content-type': 'application/json' }); res.end('{"ok":false,"wait":true}'); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1000) req.destroy(); });
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: keyMatches(body) }));
    });
  } else if (url === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
  } else {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MSG });
const rooms = new Map();      // room name -> Set of sockets
const tries = new Map();      // ip -> mod login attempts this minute
setInterval(() => { const now = Date.now(); for (const [k, t] of tries) if (now > t.reset) tries.delete(k); }, 60000);
let counter = 0;

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function toRoom(room, obj, except) {
  const set = rooms.get(room);
  if (!set) return;
  const msg = JSON.stringify(obj);
  for (const c of set) if (c !== except && c.readyState === 1) c.send(msg);
}
function keyMatches(key) {
  if (!MOD_KEY || typeof key !== 'string') return false;
  const a = crypto.createHash('sha256').update(key).digest();
  const b = crypto.createHash('sha256').update(MOD_KEY).digest();
  return crypto.timingSafeEqual(a, b);
}

wss.on('connection', (ws) => {
  // ids sort in join order, so the game's "smallest id hosts" rule picks the earliest player
  ws.id = 'p' + String(++counter).padStart(9, '0');
  ws.room = null;
  ws.mod = false;
  ws.pres = null;
  ws.tokens = 80;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });

  ws.on('message', (raw) => {
    if (--ws.tokens < 0) return;                 // too many messages: drop until refilled
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;

    if (m.t === 'join') {
      if (ws.room || typeof m.room !== 'string' || !/^wr-[a-z0-9-]{1,12}$/.test(m.room)) return;
      let set = rooms.get(m.room);
      if (!set) { set = new Set(); rooms.set(m.room, set); }
      if (set.size >= MAX_ROOM) { send(ws, { t: 'full' }); ws.close(); return; }
      set.add(ws);
      ws.room = m.room;
      const peers = [...set].filter((c) => c !== ws).map((c) => ({ peer: c.id, d: c.pres }));
      send(ws, { t: 'hello', me: ws.id, peers });
      return;
    }
    if (!ws.room) return;

    if (m.t === 'p') {                            // presence update
      ws.pres = m.d;
      toRoom(ws.room, { t: 'pr', peer: ws.id, d: m.d }, ws);
    } else if (m.t === 'auth') {                  // unlock mod powers with the secret key
      ws.mod = keyMatches(m.key);
      send(ws, { t: 'ack', id: m.id, ok: ws.mod, code: ws.mod ? undefined : 'not_permitted' });
    } else if (m.t === 'e') {                     // an event on a topic (only "mod" is used)
      if (m.topic !== 'mod') return;
      if (!ws.mod) { send(ws, { t: 'ack', id: m.id, ok: false, code: 'not_permitted' }); return; }
      toRoom(ws.room, { t: 'ev', topic: m.topic, data: m.data, from: ws.id });
      send(ws, { t: 'ack', id: m.id, ok: true });
    }
  });

  ws.on('close', () => {
    const set = ws.room && rooms.get(ws.room);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) rooms.delete(ws.room);
    else toRoom(ws.room, { t: 'gone', peer: ws.id });
  });
});

// refill each player's message allowance (about 40 a second) and drop dead connections
setInterval(() => { for (const c of wss.clients) c.tokens = Math.min(80, c.tokens + 10); }, 250);
setInterval(() => {
  for (const c of wss.clients) {
    if (!c.alive) { c.terminate(); continue; }
    c.alive = false;
    try { c.ping(); } catch {}
  }
}, 30000);

server.listen(PORT, () => {
  console.log('Wobble Rumble is running on port ' + PORT + (MOD_KEY ? '' : ' (no MOD_KEY set: mod powers for others are off)'));
});

/*
 * Show Me Don't Tell Me — web multi-screen server
 *
 * A dice-and-card party game: a player rolls a 6-sided die (three faces,
 * each appearing on two sides) that decides the *mode* they must use to
 * convey their card's subject to their teammates. 60-second sand timer per
 * turn; collect as many cards as you can.
 *
 * Modes:
 *   SHOW         — no words, no sounds; act it out (props allowed)
 *   ONE_SYLLABLE — speak freely but only single-syllable words
 *   FREESTYLE    — any words EXCEPT the one on the card; no gestures
 *
 * Architecture
 * ------------
 * One Express HTTP server + Socket.IO. Game state lives in memory per
 * "room" (identified by a code + passphrase, same shape as the
 * wheeloffortune reference project). Any client joins with
 * { code, role, passphrase } and receives the full room state on every
 * change. Deck definitions persist to cards.json on disk.
 *
 * Roles:
 *   board      — main display (dice, mode banner, timer, scoreboard, QR)
 *   host       — control screen (judge, pick next clue-giver, load deck)
 *   player     — per-player device (name entry, roll, act/guess, got-it)
 *   designer   — deck editor
 *
 * Private state: the active clue-giver's card subject is a secret. The
 * board and non-active players never receive it. The subject travels over
 * a per-socket 'card:private' event, delivered only to the socket whose
 * slot === activeSlot (and to the host).
 */

const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const CARDS_FILE = path.join(__dirname, 'cards.json');
const PORT = parseInt(process.env.PORT || '3000', 10);
const DEFAULT_ROOM = 'LOBBY';
const DEFAULT_PASSPHRASE = process.env.SMDTM_DEFAULT_PASSPHRASE || 'show';

// ---------- card-deck persistence ----------
// Disk layout: { activeDeckId, decks: [{ id, name, cards: [{id,topic,subject}] }] }

function slugifyId(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'deck';
}

function loadData() {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(CARDS_FILE, 'utf8'));
  } catch {
    raw = null;
  }
  if (!raw || !Array.isArray(raw.decks) || raw.decks.length === 0) {
    return { activeDeckId: 'default', decks: [{ id: 'default', name: 'Default', cards: [] }] };
  }
  if (!raw.activeDeckId || !raw.decks.some((d) => d.id === raw.activeDeckId)) {
    raw.activeDeckId = raw.decks[0].id;
  }
  return raw;
}

function saveData(data) {
  fs.writeFileSync(CARDS_FILE, JSON.stringify(data, null, 2));
}

function activeDeck(data) {
  return data.decks.find((d) => d.id === data.activeDeckId) || data.decks[0];
}

function loadCards() {
  return activeDeck(loadData()).cards;
}

function saveCards(cards) {
  const data = loadData();
  const deck = activeDeck(data);
  deck.cards = cards;
  saveData(data);
}

// ---------- the die ----------
// 6 sides, each mode on exactly 2 sides so the probabilities are 2/6 each.
// The indices 0..5 line up with the visual "cube face" on the board.
const DIE_FACES = ['SHOW', 'SHOW', 'ONE_SYLLABLE', 'ONE_SYLLABLE', 'FREESTYLE', 'FREESTYLE'];

function rollDie() {
  const idx = Math.floor(Math.random() * DIE_FACES.length);
  return { idx, face: DIE_FACES[idx] };
}

function faceLabel(face) {
  if (face === 'SHOW') return 'Show Don’t Tell';
  if (face === 'ONE_SYLLABLE') return 'One Syllable';
  if (face === 'FREESTYLE') return 'Freestyle';
  return face;
}

// ---------- room state ----------
const rooms = new Map();

function makePlayers(n) {
  return Array.from({ length: n }, (_, i) => ({
    slot: i,
    name: '',
    teamId: i % 2 === 0 ? 'A' : 'B', // default: alternate A/B
    joined: false,
    ready: false,
  }));
}

// 16-color palette used by both teams' color picker. Picked to be visually
// distinct and to tint reasonably well against a dark background.
const TEAM_PALETTE = [
  '#ef4444', // red
  '#f97316', // orange
  '#f59e0b', // amber
  '#eab308', // yellow
  '#84cc16', // lime
  '#22c55e', // green
  '#10b981', // emerald
  '#14b8a6', // teal
  '#06b6d4', // cyan
  '#0ea5e9', // sky
  '#3b82f6', // blue
  '#6366f1', // indigo
  '#8b5cf6', // violet
  '#a855f7', // purple
  '#ec4899', // pink
  '#f43f5e', // rose
];

function makeTeams() {
  return [
    { id: 'A', name: 'Team A', score: 0, color: TEAM_PALETTE[0] },  // red
    { id: 'B', name: 'Team B', score: 0, color: TEAM_PALETTE[10] }, // blue
  ];
}

function newRoom(code) {
  const room = {
    code,
    passphrase: DEFAULT_PASSPHRASE,
    // lobby | playing | performing | turn-ended | over
    phase: 'lobby',
    numPlayers: 4,
    players: makePlayers(4),
    teams: makeTeams(),
    activeSlot: null,
    turnOrder: [], // round-robin order of slots used to pick next performer
    turnOrderIdx: -1,
    die: null, // { idx, face } once rolled this turn
    turnCards: [], // this turn's drawn cards (public shape: id/topic + outcome)
    turnScore: 0,
    privateCard: null, // { id, topic, subject } — never in public state
    drawPool: [], // card ids remaining in the current shuffled deck
    turnSeconds: 60,
    winTarget: 10,
    // House-rule skips — published rules have none, but a short "I don't know
    // this one" budget keeps the game moving. 0 = strict (skip button hidden /
    // rejected). Resets at startNewTurn.
    skipsPerTurn: 1,
    turnSkipsUsed: 0,
    winner: null, // { teamId, teamName, score } once game ends
    timer: null, // { expiresAt, seconds } — current turn timer
    timerId: null,
    message: null,
    autoResetTimer: null,
    autoResetTimerId: null,
    // Auto-reset is opt-in. When off (default) the winner screen stays
    // put and the host decides whether to Play Again / Reset / Delete.
    // When on, we schedule the 30 s countdown as before.
    autoResetEnabled: false,
    // Running count of skips used by each player across the whole game,
    // keyed by slot. Lets planners see who's been using the skip budget.
    skipsByPlayer: {},
    deckId: null,
    deckName: null,
    deck: loadCards(),
    // One-shot QR join tokens — same flow as picturethis. Board mints
    // on render; scanning phone redeems for the passphrase.
    joinTokens: new Map(),
  };
  rooms.set(code, room);
  return room;
}

const JOIN_TOKEN_TTL_MS = 10 * 60 * 1000;
function pruneJoinTokens(room) {
  const now = Date.now();
  for (const [t, entry] of room.joinTokens) {
    if (entry.expiresAt <= now) room.joinTokens.delete(t);
  }
}
function mintJoinToken(room) {
  pruneJoinTokens(room);
  const token = crypto.randomBytes(16).toString('base64url');
  room.joinTokens.set(token, { expiresAt: Date.now() + JOIN_TOKEN_TTL_MS });
  return { token, expiresAt: Date.now() + JOIN_TOKEN_TTL_MS, ttlMs: JOIN_TOKEN_TTL_MS };
}

function getRoom(code) {
  const c = (code || DEFAULT_ROOM).toUpperCase();
  return rooms.get(c) || newRoom(c);
}

// Public shape of the room — never contains privateCard.subject.
function publicState(room) {
  return {
    code: room.code,
    phase: room.phase,
    hasPassphrase: !!room.passphrase,
    numPlayers: room.numPlayers,
    players: room.players,
    teams: room.teams,
    activeSlot: room.activeSlot,
    die: room.die,
    dieFaceLabel: room.die ? faceLabel(room.die.face) : null,
    turnCards: room.turnCards.map((c) => ({
      id: c.id, topic: c.topic, outcome: c.outcome,
      // subject only included once the card is "resolved" (got/foul/skip);
      // during performance the subject must stay hidden from everyone but
      // the active player.
      subject: c.outcome ? c.subject : null,
    })),
    turnScore: room.turnScore,
    turnSeconds: room.turnSeconds,
    winTarget: room.winTarget,
    skipsPerTurn: room.skipsPerTurn,
    turnSkipsRemaining: Math.max(0, room.skipsPerTurn - room.turnSkipsUsed),
    winner: room.winner,
    timer: room.timer,
    message: room.message,
    autoResetTimer: room.autoResetTimer,
    autoResetEnabled: !!room.autoResetEnabled,
    skipsByPlayer: room.skipsByPlayer || {},
    deckInfo: {
      count: room.deck.length,
      remaining: room.drawPool.length,
      deckName: room.deckName,
    },
    // Enough of the deck for the designer dropdowns / host info — titles only
    availableDecks: loadData().decks.map((d) => ({
      id: d.id,
      name: d.name,
      count: d.cards.length,
      // Up to three subject previews per deck so Settings can show a taste
      // of tone without dumping the whole deck over the wire. Topics aren't
      // sensitive but subjects can spoil solos — sampling is fine for a
      // lobby-time glance, and the preview button is lobby-only.
      previews: d.cards.slice(0, 3).map((c) => ({ topic: c.topic, subject: c.subject })),
    })),
    activeDeckId: loadData().activeDeckId,
    config: {
      dieFaces: DIE_FACES,
      teamPalette: TEAM_PALETTE,
    },
  };
}

// ---------- express + sockets ----------
const app = express();
app.use(express.json());
app.use('/room-client', express.static(path.join(__dirname, 'node_modules/room-client-node/browser')));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/qr', async (req, res) => {
  const data = String(req.query.data || '');
  if (!data) return res.status(400).end('missing data');
  try {
    res.type('png');
    const buf = await QRCode.toBuffer(data, { width: 320, margin: 1, errorCorrectionLevel: 'M' });
    res.send(buf);
  } catch (e) {
    res.status(500).end(String(e));
  }
});

app.get('/healthz', (req, res) => res.json({ ok: true, rooms: [...rooms.keys()] }));

// One-shot QR join-token mint + redeem (same as picturethis).
app.post('/api/rooms/:code/joinToken', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: 'not_found' });
  const supplied = String((req.body && req.body.passphrase) || '');
  if (room.passphrase && room.passphrase !== supplied) {
    return res.status(403).json({ ok: false, error: 'passphrase_required' });
  }
  res.json({ ok: true, ...mintJoinToken(room) });
});
app.post('/api/rooms/:code/redeemJoinToken', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: 'not_found' });
  const token = String((req.body && req.body.token) || '');
  pruneJoinTokens(room);
  const entry = room.joinTokens.get(token);
  if (!entry) return res.status(404).json({ ok: false, error: 'bad_or_expired_token' });
  room.joinTokens.delete(token);
  res.json({ ok: true, passphrase: room.passphrase || '' });
});

app.get('/api/rooms', (req, res) => {
  const list = [...rooms.values()].map((r) => ({
    code: r.code,
    phase: r.phase,
    numPlayers: r.numPlayers,
    playersJoined: r.players.slice(0, r.numPlayers).filter((p) => p.joined).length,
    hasPassphrase: !!r.passphrase,
    teams: r.teams.map((t) => ({ id: t.id, score: t.score })),
  }));
  list.sort((a, b) => a.code.localeCompare(b.code));
  res.json({ rooms: list });
});

function sanitizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
}

// Create a new room explicitly. Mirror of wheeloffortune: no implicit create
// on join; a human on the home page supplies a passphrase.
app.post('/api/rooms', (req, res) => {
  const code = sanitizeCode(req.body && req.body.code);
  const passphrase = String((req.body && req.body.passphrase) || '').trim().slice(0, 64);
  if (!code) return res.status(400).json({ ok: false, error: 'code_required' });
  if (!passphrase) return res.status(400).json({ ok: false, error: 'passphrase_required' });
  if (rooms.has(code)) return res.status(409).json({ ok: false, error: 'already_exists' });
  const room = newRoom(code);
  room.passphrase = passphrase;
  res.json({ ok: true, code });
});

app.delete('/api/rooms/:code', (req, res) => {
  const code = sanitizeCode(req.params.code);
  const passphrase = String((req.body && req.body.passphrase) || req.headers['x-passphrase'] || '');
  if (!code) return res.status(400).json({ ok: false, error: 'code_required' });
  if (code === DEFAULT_ROOM) return res.status(400).json({ ok: false, error: 'cannot_delete_default_room' });
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: 'not_found' });
  if (room.passphrase !== passphrase) return res.status(403).json({ ok: false, error: 'passphrase_required' });
  clearTurnTimer(room);
  io.to(code).emit('room_deleted', { code });
  io.in(code).disconnectSockets(true);
  rooms.delete(code);
  res.json({ ok: true });
});

// ---------- deck CRUD (designer) ----------
app.get('/api/decks', (req, res) => {
  const data = loadData();
  res.json({ activeDeckId: data.activeDeckId, decks: data.decks });
});

app.post('/api/decks', (req, res) => {
  const name = String((req.body && req.body.name) || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ ok: false, error: 'name_required' });
  const data = loadData();
  let id = slugifyId(name);
  // disambiguate
  let n = 2;
  const baseId = id;
  while (data.decks.some((d) => d.id === id)) { id = baseId + '-' + n++; }
  data.decks.push({ id, name, cards: [] });
  saveData(data);
  res.json({ ok: true, id });
});

app.put('/api/decks/:id', (req, res) => {
  const data = loadData();
  const deck = data.decks.find((d) => d.id === req.params.id);
  if (!deck) return res.status(404).json({ ok: false, error: 'not_found' });
  if (req.body && req.body.name) deck.name = String(req.body.name).slice(0, 80);
  if (req.body && Array.isArray(req.body.cards)) {
    deck.cards = req.body.cards
      .map((c, i) => ({
        id: String(c.id || `${req.params.id}-${Date.now()}-${i}`),
        topic: String(c.topic || 'Things').slice(0, 40),
        subject: String(c.subject || '').trim().slice(0, 120),
      }))
      .filter((c) => c.subject);
  }
  saveData(data);
  res.json({ ok: true });
});

app.delete('/api/decks/:id', (req, res) => {
  const data = loadData();
  const idx = data.decks.findIndex((d) => d.id === req.params.id);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'not_found' });
  if (data.decks.length <= 1) return res.status(400).json({ ok: false, error: 'last_deck' });
  data.decks.splice(idx, 1);
  if (data.activeDeckId === req.params.id) data.activeDeckId = data.decks[0].id;
  saveData(data);
  res.json({ ok: true });
});

app.post('/api/decks/:id/activate', (req, res) => {
  const data = loadData();
  if (!data.decks.some((d) => d.id === req.params.id)) return res.status(404).json({ ok: false, error: 'not_found' });
  data.activeDeckId = req.params.id;
  saveData(data);
  res.json({ ok: true });
});

const server = http.createServer(app);
const io = new Server(server);

function broadcast(room) {
  io.to(room.code).emit('state', publicState(room));
  // Re-send the private card to whoever is currently the active slot.
  // Cheap, and keeps the active player's view in sync when they reconnect.
  // (Hostless: the active slot is the only recipient; the board must never
  // see it and other players must guess verbally.)
  if (room.privateCard && room.activeSlot != null) {
    for (const [, s] of io.sockets.sockets) {
      if (s.data && s.data.room === room.code && s.data.slot === room.activeSlot) {
        s.emit('card:private', room.privateCard);
      }
    }
  }
}

function setMsg(room, msg, ttlMs = 2500) {
  room.message = msg;
  broadcast(room);
  if (!msg) return;
  setTimeout(() => {
    if (room.message === msg) {
      room.message = null;
      broadcast(room);
    }
  }, ttlMs);
}

// ---------- timer helpers ----------
function clearTurnTimer(room) {
  if (room.timerId) { clearTimeout(room.timerId); room.timerId = null; }
  room.timer = null;
}

function startTurnTimer(room) {
  clearTurnTimer(room);
  const seconds = room.turnSeconds;
  const expiresAt = Date.now() + seconds * 1000;
  room.timer = { expiresAt, seconds };
  room.timerId = setTimeout(() => {
    if (!room.timer || room.timer.expiresAt !== expiresAt) return;
    room.timer = null;
    room.timerId = null;
    endTurn(room, 'timeout');
  }, seconds * 1000);
}

const AUTO_RESET_MS = 30000;
function clearAutoReset(room) {
  if (room.autoResetTimerId) { clearTimeout(room.autoResetTimerId); room.autoResetTimerId = null; }
  room.autoResetTimer = null;
}
function scheduleAutoReset(room, ms = AUTO_RESET_MS) {
  clearAutoReset(room);
  const expiresAt = Date.now() + ms;
  room.autoResetTimer = { expiresAt };
  room.autoResetTimerId = setTimeout(() => {
    room.autoResetTimerId = null;
    room.autoResetTimer = null;
    if (room.phase === 'over') {
      resetGame(room);
      broadcast(room);
    }
  }, ms);
}

// ---------- game helpers ----------
function shufflePool(room) {
  const ids = room.deck.map((c) => c.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  room.drawPool = ids;
}

function cardById(room, id) {
  return room.deck.find((c) => c.id === id) || null;
}

function drawNextCard(room) {
  if (!room.drawPool.length) shufflePool(room);
  if (!room.drawPool.length) return null;
  const id = room.drawPool.shift();
  const card = cardById(room, id);
  if (!card) return drawNextCard(room);
  return card;
}

function joinedActivePlayers(room) {
  return room.players.slice(0, room.numPlayers).filter((p) => p.joined && p.ready);
}

function rebuildTurnOrder(room) {
  // Alternate teams, wrapping through each team's joined/ready roster so two
  // teams of unequal size still cycle fairly. Players who never joined are
  // skipped. If only one team has players, we just cycle that team.
  const byTeam = {};
  for (const t of room.teams) byTeam[t.id] = [];
  for (const p of joinedActivePlayers(room)) {
    if (byTeam[p.teamId]) byTeam[p.teamId].push(p.slot);
  }
  const teamIds = room.teams.map((t) => t.id).filter((id) => byTeam[id].length > 0);
  const order = [];
  if (!teamIds.length) {
    room.turnOrder = [];
    return;
  }
  const cursors = Object.fromEntries(teamIds.map((id) => [id, 0]));
  const totalPlayers = teamIds.reduce((n, id) => n + byTeam[id].length, 0);
  // Build at most totalPlayers * 2 entries — enough that cycling never repeats
  // the same slot back-to-back on the same team.
  const maxLen = Math.max(totalPlayers * 4, 8);
  while (order.length < maxLen) {
    for (const id of teamIds) {
      const slots = byTeam[id];
      const slot = slots[cursors[id] % slots.length];
      cursors[id]++;
      order.push(slot);
      if (order.length >= maxLen) break;
    }
  }
  room.turnOrder = order;
}

function pickFirstActive(room) {
  rebuildTurnOrder(room);
  room.turnOrderIdx = 0;
  room.activeSlot = room.turnOrder[0] ?? null;
}

function advanceToNextActive(room) {
  if (!room.turnOrder.length) rebuildTurnOrder(room);
  if (!room.turnOrder.length) { room.activeSlot = null; return; }
  room.turnOrderIdx = (room.turnOrderIdx + 1) % room.turnOrder.length;
  room.activeSlot = room.turnOrder[room.turnOrderIdx];
}

function teamForSlot(room, slot) {
  const p = room.players[slot];
  if (!p) return null;
  return room.teams.find((t) => t.id === p.teamId) || null;
}

function startNewTurn(room) {
  room.die = null;
  room.turnCards = [];
  room.turnScore = 0;
  room.turnSkipsUsed = 0;
  room.privateCard = null;
  room.phase = 'playing';
  clearTurnTimer(room);
  broadcast(room);
}

// After a turn ends, how long we linger on the recap (score, revealed cards)
// before auto-advancing to the next clue-giver. Hostless design: nobody has
// to remember to press Next.
const TURN_END_LINGER_MS = 5000;

function endTurn(room, reason) {
  clearTurnTimer(room);
  // Any in-flight card (not yet marked got/foul) doesn't score. Reveal its
  // subject so everyone can see what the clue-giver had.
  for (const c of room.turnCards) {
    if (!c.outcome) c.outcome = reason === 'timeout' ? 'timeout' : 'ended';
  }
  // Credit team with turnScore
  const team = teamForSlot(room, room.activeSlot);
  if (team) team.score += room.turnScore;
  room.privateCard = null;
  room.phase = 'turn-ended';

  // Check win condition
  const winner = room.teams.find((t) => t.score >= room.winTarget);
  if (winner) {
    room.winner = { teamId: winner.id, teamName: winner.name, score: winner.score };
    room.phase = 'over';
    setMsg(room, `${winner.name} wins with ${winner.score}!`, 8000);
    // Only schedule the auto-reset when the host explicitly opted in. Off by
    // default so a surprise countdown doesn't rip the winner screen away.
    if (room.autoResetEnabled) scheduleAutoReset(room);
  } else {
    setMsg(room, reason === 'timeout' ? "Time's up!" : 'Turn ended.', 2500);
    // Schedule the hand-off to the next clue-giver. Use the turn timer slot
    // so the client can show a visible countdown ("Next up in 5…"). If
    // someone manually advances via host:nextTurn in the meantime, the
    // timeout no-ops because phase will no longer be 'turn-ended'.
    const expiresAt = Date.now() + TURN_END_LINGER_MS;
    room.timer = { expiresAt, seconds: Math.round(TURN_END_LINGER_MS / 1000), kind: 'lingering' };
    if (room.timerId) clearTimeout(room.timerId);
    room.timerId = setTimeout(() => {
      if (room.phase !== 'turn-ended') return;
      room.timer = null;
      room.timerId = null;
      advanceToNextActive(room);
      startNewTurn(room);
    }, TURN_END_LINGER_MS);
  }
  broadcast(room);
}

function resetGame(room) {
  clearTurnTimer(room);
  clearAutoReset(room);
  room.phase = 'lobby';
  room.players.forEach((p) => { p.name = ''; p.joined = false; p.ready = false; });
  // Keep team assignments but zero scores.
  room.teams.forEach((t) => { t.score = 0; });
  room.activeSlot = null;
  room.turnOrder = [];
  room.turnOrderIdx = -1;
  room.die = null;
  room.turnCards = [];
  room.turnScore = 0;
  room.privateCard = null;
  room.drawPool = [];
  room.winner = null;
  room.skipsByPlayer = {};
  room.deckId = null;
  room.deckName = null;
  // Reload the (possibly edited) deck from disk.
  room.deck = loadCards();
}

// ---------- Socket.IO ----------
io.on('connection', (socket) => {
  socket.data.room = null;
  socket.data.role = null;
  socket.data.slot = null;

  socket.on('join', ({ code, role, slot, passphrase }, cb) => {
    const wanted = (code || DEFAULT_ROOM).toUpperCase();
    const supplied = String(passphrase || '');
    const existing = rooms.get(wanted);
    if (!existing) {
      if (cb) cb({ ok: false, error: 'room_not_found', code: wanted });
      return;
    }
    if (existing.passphrase !== supplied) {
      if (cb) cb({ ok: false, error: 'passphrase_required', code: wanted });
      return;
    }
    socket.join(existing.code);
    socket.data.room = existing.code;
    socket.data.role = role;
    socket.data.slot = typeof slot === 'number' ? slot : null;
    if (cb) cb({ ok: true, code: existing.code });
    broadcast(existing);
  });

  // ---- lobby / players ----
  socket.on('player:setName', ({ slot, name }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const n = Math.max(0, Math.min(room.numPlayers - 1, Number(slot) || 0));
    const p = room.players[n];
    if (!p) return;
    p.name = String(name || '').slice(0, 24);
    p.joined = true;
    socket.data.slot = n;
    broadcast(room);
  });

  socket.on('player:ready', ({ slot, ready }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const n = Math.max(0, Math.min(room.numPlayers - 1, Number(slot) || 0));
    const p = room.players[n];
    if (!p) return;
    p.ready = !!ready;
    p.joined = true;
    broadcast(room);
  });

  socket.on('player:setTeam', ({ slot, teamId }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const n = Math.max(0, Math.min(room.numPlayers - 1, Number(slot) || 0));
    const p = room.players[n];
    if (!p) return;
    if (!room.teams.some((t) => t.id === teamId)) return;
    p.teamId = teamId;
    broadcast(room);
  });

  // ---- host setup ----
  socket.on('host:setNumPlayers', ({ numPlayers }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const n = Math.max(2, Math.min(10, Number(numPlayers) || 4));
    if (n === room.numPlayers) return;
    const prev = room.players;
    room.numPlayers = n;
    room.players = Array.from({ length: n }, (_, i) => prev[i] || {
      slot: i, name: '', teamId: i % 2 === 0 ? 'A' : 'B', joined: false, ready: false,
    });
    broadcast(room);
  });

  socket.on('host:setTurnSeconds', ({ seconds }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    room.turnSeconds = Math.max(15, Math.min(180, Number(seconds) || 60));
    broadcast(room);
  });

  socket.on('host:setWinTarget', ({ target }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    room.winTarget = Math.max(1, Math.min(100, Number(target) || 10));
    broadcast(room);
  });

  socket.on('host:setAutoReset', ({ enabled }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    room.autoResetEnabled = !!enabled;
    // If the game's already in `over` phase, honour the toggle live:
    // turning on starts the countdown, turning off cancels it.
    if (room.phase === 'over') {
      if (room.autoResetEnabled) scheduleAutoReset(room);
      else clearAutoReset(room);
    }
    broadcast(room);
  });

  socket.on('host:setSkipsPerTurn', ({ skips }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    // Lobby-only — in-game changes would be unfair mid-turn.
    if (room.phase !== 'lobby') return;
    room.skipsPerTurn = Math.max(0, Math.min(10, Number(skips) || 0));
    broadcast(room);
  });

  socket.on('host:setTeamName', ({ teamId, name }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const t = room.teams.find((x) => x.id === teamId);
    if (!t) return;
    t.name = String(name || '').slice(0, 24) || t.id;
    broadcast(room);
  });

  socket.on('host:setTeamColor', ({ teamId, color }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const t = room.teams.find((x) => x.id === teamId);
    if (!t) return;
    // Only accept colors that are in the published palette — prevents arbitrary
    // CSS injection via a crafted payload.
    if (!TEAM_PALETTE.includes(color)) return;
    t.color = color;
    broadcast(room);
  });

  socket.on('host:loadDeck', ({ deckId }, cb) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const data = loadData();
    const deck = data.decks.find((d) => d.id === deckId) || activeDeck(data);
    if (!deck || !deck.cards.length) {
      if (cb) cb({ ok: false, error: 'deck_empty' });
      return;
    }
    data.activeDeckId = deck.id;
    saveData(data);
    room.deck = deck.cards.slice();
    room.deckId = deck.id;
    room.deckName = deck.name;
    shufflePool(room);
    if (cb) cb({ ok: true });
    broadcast(room);
  });

  socket.on('host:startGame', (_, cb) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    if (!joinedActivePlayers(room).length) {
      if (cb) cb({ ok: false, error: 'no_players' });
      return;
    }
    if (!room.deck.length) {
      // Fall back to the on-disk active deck
      room.deck = loadCards();
    }
    if (!room.deck.length) {
      if (cb) cb({ ok: false, error: 'deck_empty' });
      return;
    }
    shufflePool(room);
    room.teams.forEach((t) => { t.score = 0; });
    room.winner = null;
    pickFirstActive(room);
    startNewTurn(room);
    if (cb) cb({ ok: true });
  });

  socket.on('host:setActive', ({ slot }) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const n = Number(slot);
    if (!room.players[n] || !room.players[n].joined) return;
    room.activeSlot = n;
    // Align the round-robin cursor so "next" from here moves forward.
    rebuildTurnOrder(room);
    const idx = room.turnOrder.indexOf(n);
    if (idx !== -1) room.turnOrderIdx = idx;
    broadcast(room);
  });

  socket.on('host:nextTurn', () => {
    const room = rooms.get(socket.data.room);
    if (!room || room.phase === 'over') return;
    advanceToNextActive(room);
    startNewTurn(room);
  });

  socket.on('host:endTurn', () => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    if (room.phase === 'performing' || room.phase === 'playing') {
      endTurn(room, 'manual');
    }
  });

  socket.on('host:resetGame', () => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    resetGame(room);
    broadcast(room);
  });

  socket.on('host:setPassphrase', ({ passphrase }, cb) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const p = String(passphrase || '').trim().slice(0, 64);
    if (!p) { if (cb) cb({ ok: false, error: 'passphrase_required' }); return; }
    room.passphrase = p;
    if (cb) cb({ ok: true });
    broadcast(room);
  });

  socket.on('host:deleteRoom', (_, cb) => {
    const code = socket.data.room;
    if (!code) { if (cb) cb({ ok: false, error: 'not_joined' }); return; }
    if (code === DEFAULT_ROOM) {
      if (cb) cb({ ok: false, error: 'cannot_delete_default_room' });
      return;
    }
    const room = rooms.get(code);
    if (!room) { if (cb) cb({ ok: false, error: 'room_not_found' }); return; }
    clearTurnTimer(room);
    io.to(code).emit('room_deleted', { code });
    rooms.delete(code);
    if (cb) cb({ ok: true });
    setTimeout(() => { io.in(code).disconnectSockets(true); }, 50);
  });

  // ---- turn actions ----
  socket.on('player:roll', (_, cb) => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    if (room.phase !== 'playing') { if (cb) cb({ ok: false, error: 'wrong_phase' }); return; }
    // Hostless/democratic: any joined player may trigger turn actions as a
    // referee backup. The skip budget still enforces its own limit.
    room.die = rollDie();
    if (cb) cb({ ok: true, die: room.die });
    broadcast(room);
  });

  socket.on('player:revealCard', (_, cb) => {
    // Clue-giver taps "I've read my card" → starts the timer and reveals the
    // first card privately. Everyone else just sees the mode + timer.
    const room = rooms.get(socket.data.room);
    if (!room) return;
    if (!room.die) { if (cb) cb({ ok: false, error: 'roll_first' }); return; }
    const card = drawNextCard(room);
    if (!card) { if (cb) cb({ ok: false, error: 'deck_empty' }); return; }
    room.privateCard = card;
    room.turnCards.push({ id: card.id, topic: card.topic, subject: card.subject, outcome: null });
    room.phase = 'performing';
    startTurnTimer(room);
    if (cb) cb({ ok: true });
    broadcast(room);
  });

  function resolveCurrentCard(room, outcome) {
    if (!room.privateCard) return;
    const cur = room.turnCards[room.turnCards.length - 1];
    if (cur && !cur.outcome) cur.outcome = outcome;
    if (outcome === 'got') room.turnScore += 1;
    room.privateCard = null;
  }

  function drawFollowupCard(room) {
    const card = drawNextCard(room);
    if (!card) {
      endTurn(room, 'deck-empty');
      return null;
    }
    room.privateCard = card;
    room.turnCards.push({ id: card.id, topic: card.topic, subject: card.subject, outcome: null });
    return card;
  }

  socket.on('player:gotIt', () => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    if (room.phase !== 'performing') return;
    resolveCurrentCard(room, 'got');
    drawFollowupCard(room);
    broadcast(room);
  });

  socket.on('player:foul', () => {
    // Rule-break: discard this card and draw a new one. Score unchanged.
    const room = rooms.get(socket.data.room);
    if (!room) return;
    if (room.phase !== 'performing') return;
    resolveCurrentCard(room, 'foul');
    drawFollowupCard(room);
    broadcast(room);
  });

  socket.on('player:skip', () => {
    // Pass the card without penalty, bounded by the per-turn skip budget.
    // House-rule extension — the published game has no skip mechanic at all.
    const room = rooms.get(socket.data.room);
    if (!room) return;
    if (room.phase !== 'performing') return;
    if (room.turnSkipsUsed >= room.skipsPerTurn) {
      setMsg(room, 'No skips left this turn.', 1800);
      return;
    }
    room.turnSkipsUsed++;
    if (room.activeSlot != null) {
      const key = String(room.activeSlot);
      room.skipsByPlayer[key] = (room.skipsByPlayer[key] || 0) + 1;
    }
    resolveCurrentCard(room, 'skipped');
    drawFollowupCard(room);
    broadcast(room);
  });

  socket.on('disconnect', () => {
    // Nothing to clean up server-side — game state outlives sockets.
  });
});

// Bootstrap the default room so it's always reachable.
newRoom(DEFAULT_ROOM);

if (require.main === module) {
  server.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`Show Me Don't Tell Me server listening on :${PORT} (default room ${DEFAULT_ROOM})`);
  });
}

module.exports = { app, server, io };

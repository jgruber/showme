#!/usr/bin/env node
/*
 * End-to-end smoke test: boots the server in-process, joins as host + board +
 * two players (on opposite teams), loads the seeded deck, plays through one
 * turn (roll, reveal, got-it, got-it, end-turn), and asserts the score moved
 * and the board never saw the in-flight card subject.
 */
const path = require('path');
const { io: Client } = require('socket.io-client');

process.env.PORT = process.env.PORT || '3456';
process.env.SMDTM_DEFAULT_PASSPHRASE = 'smoketest';

require(path.join(__dirname, '..', 'server.js'));

const BASE = `http://localhost:${process.env.PORT}`;
const ROOM = 'LOBBY';
const PASS = 'smoketest';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Keep a rolling "latest state" per socket so a test can always inspect the
// current state without racing the broadcast that precedes the emit.
function track(sock) {
  const t = { latest: null, privateCards: [] };
  sock.on('state', (s) => { t.latest = s; });
  sock.on('card:private', (c) => { t.privateCards.push(c); });
  sock._t = t;
  return t;
}

function join(role, extra) {
  return new Promise((resolve, reject) => {
    const sock = Client(BASE, { transports: ['websocket'] });
    track(sock);
    sock.on('connect', () => {
      sock.emit('join', Object.assign({ code: ROOM, role, passphrase: PASS }, extra || {}), (reply) => {
        if (!reply || !reply.ok) return reject(new Error('join_failed: ' + JSON.stringify(reply)));
        resolve(sock);
      });
    });
    sock.on('connect_error', (e) => reject(e));
  });
}

async function waitFor(fn, label, ms = 3000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await sleep(25);
  }
  throw new Error('timeout waiting for ' + label);
}

async function main() {
  const host = await join('host');
  const board = await join('board');
  const p0 = await join('player', { slot: 0 });
  const p1 = await join('player', { slot: 1 });

  p0.emit('player:setName', { slot: 0, name: 'Alice' });
  p0.emit('player:setTeam', { slot: 0, teamId: 'A' });
  p0.emit('player:ready', { slot: 0, ready: true });

  p1.emit('player:setName', { slot: 1, name: 'Bob' });
  p1.emit('player:setTeam', { slot: 1, teamId: 'B' });
  p1.emit('player:ready', { slot: 1, ready: true });

  await waitFor(() => host._t.latest && host._t.latest.players[0].ready && host._t.latest.players[1].ready, 'both ready');

  const startReply = await new Promise((resolve) => host.emit('host:startGame', null, resolve));
  if (!startReply.ok) throw new Error('startGame failed: ' + JSON.stringify(startReply));

  await waitFor(() => host._t.latest && host._t.latest.phase === 'playing', 'phase=playing');

  const s1 = host._t.latest;
  if (s1.activeSlot == null) throw new Error('no active slot');
  const activeSock = s1.activeSlot === 0 ? p0 : p1;

  // Roll
  activeSock.emit('player:roll');
  await waitFor(() => host._t.latest && !!host._t.latest.die, 'die rolled');
  const s2 = host._t.latest;
  if (!s2.die.face) throw new Error('die has no face');

  // Reveal
  activeSock.emit('player:revealCard');
  await waitFor(() => host._t.latest && host._t.latest.phase === 'performing', 'phase=performing');
  await waitFor(() => activeSock._t.privateCards.length > 0, 'private card to active player');
  if (!activeSock._t.privateCards[0].subject) throw new Error('private card missing subject');

  // Board must NOT receive private cards at all, and the in-flight turn card
  // must not carry a subject in the public state.
  if (board._t.privateCards.length > 0) throw new Error('board received a private card!');
  const inflight = board._t.latest.turnCards.find((c) => !c.outcome);
  if (inflight && inflight.subject) throw new Error('board leaked subject of in-flight card!');

  // Got it x2
  const scoreBefore = host._t.latest.teams.find((t) => t.id === s1.players[s1.activeSlot].teamId).score;
  activeSock.emit('player:gotIt');
  await sleep(50);
  activeSock.emit('player:gotIt');
  await sleep(50);

  // Turn score tracked
  await waitFor(() => host._t.latest.turnScore >= 2, 'turnScore >= 2');

  // End turn
  host.emit('host:endTurn');
  await waitFor(() => host._t.latest.phase === 'turn-ended' || host._t.latest.phase === 'over', 'turn ended');

  const s4 = host._t.latest;
  const activePlayer = s4.players[s1.activeSlot];
  const team = s4.teams.find((t) => t.id === activePlayer.teamId);
  if (team.score < scoreBefore + 2) throw new Error('expected team score +2, got ' + team.score);

  console.log('OK: turn produced +2 points for', team.name, '(now ' + team.score + ')');
  console.log('OK: board never saw in-flight subject, never got private card');

  // Advancing turn should alternate to the other team
  host.emit('host:nextTurn');
  await waitFor(() => host._t.latest.phase === 'playing' && host._t.latest.activeSlot !== s1.activeSlot, 'alternated active slot');
  console.log('OK: alternated to slot', host._t.latest.activeSlot);

  [host, board, p0, p1].forEach((s) => s.close());
  setTimeout(() => process.exit(0), 50);
}

main().catch((e) => {
  console.error('FAIL:', e && e.stack || e);
  process.exit(1);
});

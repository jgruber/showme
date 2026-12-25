(function () {
  document.getElementById('roomCode').textContent = SMDTM.room;
  const socket = SMDTM.connect('board', null, onState);

  const $lobby = document.getElementById('lobby');
  const $play = document.getElementById('play');
  const $qrGrid = document.getElementById('qrGrid');
  const $activeName = document.getElementById('activeName');
  const $activeTeam = document.getElementById('activeTeam');
  const $scoresStrip = document.getElementById('scoresStrip');
  const $die = document.getElementById('die');
  const $modePanel = document.getElementById('modePanel');
  const $modeFace = document.getElementById('modeFace');
  const $modeRule = document.getElementById('modeRule');
  const $turnCards = document.getElementById('turnCards');
  const $statusBanner = document.getElementById('statusBanner');
  const $timerWrap = document.getElementById('timerWrap');
  const $timerFill = document.getElementById('timerFill');
  const $timerSec = document.getElementById('timerSec');
  const $winner = document.getElementById('winner');
  const $winnerName = document.getElementById('winnerName');
  const $winnerScore = document.getElementById('winnerScore');

  const CIRC = 339.29; // 2 * pi * 54
  const FACE_RULES = {
    SHOW: { label: 'Show Don’t Tell', rule: 'No words. No sounds. Act it out.' },
    ONE_SYLLABLE: { label: 'One Syllable', rule: 'Speak freely — but only single-syllable words.' },
    FREESTYLE: { label: 'Freestyle', rule: 'Any words except the one on the card. No gestures.' },
  };

  // Rules overlay
  const $rulesOverlay = document.getElementById('rulesOverlay');
  const $rulesBackdrop = document.getElementById('rulesBackdrop');
  const $openRules = document.getElementById('openRules');
  const $closeRules = document.getElementById('closeRules');
  function openRules() { $rulesOverlay.hidden = false; $rulesBackdrop.hidden = false; }
  function closeRules() { $rulesOverlay.hidden = true; $rulesBackdrop.hidden = true; }
  $openRules.addEventListener('click', openRules);
  $closeRules.addEventListener('click', closeRules);
  $rulesBackdrop.addEventListener('click', closeRules);
  // Keyboard shortcut: press "r" to toggle, Esc to close.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeRules(); return; }
    const tag = document.activeElement && document.activeElement.tagName || '';
    if ((e.key === 'r' || e.key === 'R') && !/input|textarea|select/i.test(tag)) {
      if ($rulesOverlay.hidden) openRules(); else closeRules();
    }
  });

  let lastDieIdx = null;
  let currentDieRotation = 0;
  let timerAnimHandle = null;
  let lastState = null;

  function onState(s) {
    lastState = s;
    document.getElementById('roomCode').textContent = s.code;
    renderSettings(s);

    // Tint board background with the active clue-giver's team color (if any).
    const active = s.activeSlot != null ? s.players[s.activeSlot] : null;
    const activeTeam = active ? s.teams.find((t) => t.id === active.teamId) : null;
    if (activeTeam && activeTeam.color && s.phase !== 'lobby') {
      document.body.style.setProperty('--team-color', activeTeam.color);
      document.body.classList.add('team-tinted');
    } else {
      document.body.classList.remove('team-tinted');
    }

    const isLobby = s.phase === 'lobby';
    $lobby.hidden = !isLobby;
    $play.hidden = isLobby || s.phase === 'over';
    $winner.hidden = s.phase !== 'over';

    if (isLobby) renderLobby(s);
    else renderPlay(s);

    if (s.phase === 'over' && s.winner) {
      $winnerName.textContent = s.winner.teamName;
      $winnerScore.textContent = s.winner.score;
    }
  }

  // One-shot join-token cache, same shape as picturethis's board.
  let joinToken = null;
  let joinTokenExpiresAt = 0;
  let joinTokenInFlight = null;
  let qrTokenInUse = null;
  async function ensureJoinToken(code) {
    const pass = SMDTM.getPassphrase();
    if (!pass) return '';
    const now = Date.now();
    if (joinToken && now < joinTokenExpiresAt - 60000) return joinToken;
    if (joinTokenInFlight) return joinTokenInFlight;
    joinTokenInFlight = fetch(`/api/rooms/${encodeURIComponent(code)}/joinToken`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: pass }),
    }).then((r) => r.json()).then((j) => {
      joinTokenInFlight = null;
      if (!j || !j.ok) return '';
      joinToken = j.token; joinTokenExpiresAt = j.expiresAt; return joinToken;
    }).catch(() => { joinTokenInFlight = null; return ''; });
    return joinTokenInFlight;
  }

  function renderLobby(s) {
    $qrGrid.innerHTML = '';
    const base = `${location.origin}/player.html`;
    const pass = SMDTM.getPassphrase();
    if (pass) ensureJoinToken(s.code).then((tk) => {
      if (tk && tk !== qrTokenInUse) renderLobby(s);
    });
    qrTokenInUse = joinToken;
    // Group the QR tiles by team so Team A slots render first, then Team B.
    // Stable sort preserves slot order within each team.
    const indices = Array.from({ length: s.numPlayers }, (_, i) => i);
    indices.sort((a, b) => {
      const ta = (s.players[a] || {}).teamId || 'Z';
      const tb = (s.players[b] || {}).teamId || 'Z';
      if (ta < tb) return -1;
      if (ta > tb) return 1;
      return a - b;
    });
    for (const i of indices) {
      const p = s.players[i] || {};
      const cell = document.createElement('div');
      cell.className = 'qr-cell' + (p.joined ? ' joined' : '');
      let url = `${base}?room=${encodeURIComponent(s.code)}&slot=${i}`;
      if (joinToken) url += `&join=${encodeURIComponent(joinToken)}`;
      else if (pass) url += `&pass=${encodeURIComponent(pass)}`;
      const joinedStatus = p.joined ? (p.ready ? '✓ Ready: ' + (p.name || '?') : 'Named: ' + (p.name || '?')) : '';
      cell.innerHTML =
        `<img src="/qr?data=${encodeURIComponent(url)}" alt="QR for slot ${i + 1}" />` +
        `<a class="slot-label" href="${url}" target="_blank" rel="noopener">Slot ${i + 1} · ${p.teamId || ''}</a>` +
        (joinedStatus ? `<div class="status">${joinedStatus}</div>` : '');
      $qrGrid.appendChild(cell);
    }
  }

  function renderPlay(s) {
    // Active player
    const active = s.activeSlot != null ? s.players[s.activeSlot] : null;
    const activeTeam = active ? s.teams.find((t) => t.id === active.teamId) : null;
    $activeName.textContent = active ? (active.name || `Slot ${active.slot + 1}`) : '—';
    $activeTeam.textContent = activeTeam ? activeTeam.name : '';

    // Scores
    $scoresStrip.innerHTML = '';
    for (const t of s.teams) {
      const el = document.createElement('div');
      el.className = 'team-score' + (activeTeam && activeTeam.id === t.id ? ' active' : '');
      el.innerHTML = `<div class="tname">${t.name}</div><div class="tscore">${t.score}</div>`;
      $scoresStrip.appendChild(el);
    }

    // Die + mode panel
    if (s.die) {
      if (s.die.idx !== lastDieIdx) {
        rollDieTo(s.die.idx);
        lastDieIdx = s.die.idx;
      }
      const info = FACE_RULES[s.die.face] || { label: s.die.face, rule: '' };
      $modeFace.textContent = info.label;
      $modeRule.textContent = info.rule;
      $modePanel.className = 'mode-panel mode-' + s.die.face;
    } else {
      $modeFace.textContent = 'roll to begin';
      $modeRule.textContent = '—';
      $modePanel.className = 'mode-panel';
      lastDieIdx = null;
    }

    // Timer
    renderTimer(s);

    // Turn cards strip
    $turnCards.innerHTML = '';
    for (const c of s.turnCards) {
      const el = document.createElement('div');
      el.className = 'turn-card' + (c.outcome ? ' outcome-' + c.outcome : '');
      // Subject only shown if outcome is set (card is resolved/revealed).
      const subj = c.subject ? c.subject : '…';
      const outcomeLabel = {
        got: '✓ Got it (+1)', foul: '✕ Foul', skipped: 'Skipped',
        timeout: 'Time up', ended: 'Ended',
      }[c.outcome] || 'In hand';
      el.innerHTML =
        `<div class="tc-topic">${c.topic}</div>` +
        `<div class="tc-subject">${subj}</div>` +
        `<div class="tc-outcome">${outcomeLabel}</div>`;
      $turnCards.appendChild(el);
    }

    // Status
    $statusBanner.textContent = s.message || '';
  }

  // ---- die roll animation ----
  // The @keyframes animation (die-throw) does all the tumbling. We just set
  // --final-x / --final-y so it lands on the face the server picked, then
  // toggle the .throwing class. On animationend we pin the die to its resting
  // transform so it stays showing that face until the next roll.
  const FACE_ROTATIONS = [
    { x: 0, y: 0 },        // face-0 (SHOW)
    { x: 0, y: 180 },      // face-1 (SHOW)
    { x: 0, y: -90 },      // face-2 (ONE_SYLLABLE)
    { x: 0, y: 90 },       // face-3 (ONE_SYLLABLE)
    { x: -90, y: 0 },      // face-4 (FREESTYLE)
    { x: 90, y: 0 },       // face-5 (FREESTYLE)
  ];
  const $dieStage = document.querySelector('.die-stage');
  function rollDieTo(idx) {
    const target = FACE_ROTATIONS[idx] || FACE_ROTATIONS[0];
    // Pin the final orientation via CSS vars so the keyframe lands there.
    $die.style.setProperty('--final-x', target.x + 'deg');
    $die.style.setProperty('--final-y', target.y + 'deg');
    // Reset: remove the class, force reflow, re-add — otherwise the animation
    // won't replay for consecutive rolls that happen to use the same class.
    $die.classList.remove('throwing');
    if ($dieStage) $dieStage.classList.remove('throwing');
    // eslint-disable-next-line no-unused-expressions
    void $die.offsetWidth;
    $die.classList.add('throwing');
    if ($dieStage) $dieStage.classList.add('throwing');
    // When the animation ends, freeze the die on its landed face so later
    // state renders don't visually jump.
    const onEnd = () => {
      $die.removeEventListener('animationend', onEnd);
      $die.style.transform = `rotateX(${target.x}deg) rotateY(${target.y}deg)`;
      $die.classList.remove('throwing');
      if ($dieStage) $dieStage.classList.remove('throwing');
    };
    $die.addEventListener('animationend', onEnd);
    currentDieRotation = target.y;
  }

  // ---- timer animation ----
  function renderTimer(s) {
    if (timerAnimHandle) { cancelAnimationFrame(timerAnimHandle); timerAnimHandle = null; }
    if (!s.timer) {
      $timerFill.style.strokeDashoffset = CIRC;
      $timerSec.textContent = '—';
      $timerWrap.classList.remove('warning');
      return;
    }
    const total = s.turnSeconds * 1000;
    function tick() {
      const remaining = Math.max(0, s.timer.expiresAt - Date.now());
      const frac = remaining / total;
      $timerFill.style.strokeDashoffset = CIRC * (1 - frac);
      $timerSec.textContent = Math.ceil(remaining / 1000);
      if (remaining <= 10000) $timerWrap.classList.add('warning');
      else $timerWrap.classList.remove('warning');
      if (remaining > 0) timerAnimHandle = requestAnimationFrame(tick);
    }
    tick();
  }

  // ---------------- host controls drawer ----------------
  // Mirror of the player screen's settings drawer. Lives on the board so
  // someone at the TV can host a room (configure, load deck, start, referee)
  // without needing a phone. Emits the same `host:*` events the player
  // drawer does; server doesn't distinguish by caller role.

  const $openSettings = document.getElementById('openSettings');
  const $closeSettings = document.getElementById('closeSettings');
  const $settingsDrawer = document.getElementById('settingsDrawer');
  const $settingsBackdrop = document.getElementById('settingsBackdrop');
  const $setNumPlayers = document.getElementById('setNumPlayers');
  const $setTurnSeconds = document.getElementById('setTurnSeconds');
  const $setWinTarget = document.getElementById('setWinTarget');
  const $setSkips = document.getElementById('setSkips');
  const $setAutoReset = document.getElementById('setAutoReset');
  const $setTeamA = document.getElementById('setTeamA');
  const $setTeamB = document.getElementById('setTeamB');
  const $swatchA = document.getElementById('swatchA');
  const $swatchB = document.getElementById('swatchB');
  const $setDeckSelect = document.getElementById('setDeckSelect');
  const $setLoadDeck = document.getElementById('setLoadDeck');
  const $setDeckStatus = document.getElementById('setDeckStatus');
  const $setStartGame = document.getElementById('setStartGame');
  const $setStartHint = document.getElementById('setStartHint');
  const $setStartSection = document.getElementById('setStartSection');
  const $setTurnSection = document.getElementById('setTurnSection');
  const $setPrev = document.getElementById('setPrev');
  const $setNext = document.getElementById('setNext');
  const $setEndTurn = document.getElementById('setEndTurn');
  const $setRoll = document.getElementById('setRoll');
  const $setReveal = document.getElementById('setReveal');
  const $setGot = document.getElementById('setGot');
  const $setFoul = document.getElementById('setFoul');
  const $setSkip = document.getElementById('setSkip');
  const $setPlayers = document.getElementById('setPlayers');
  const $setPassphrase = document.getElementById('setPassphrase');
  const $setSavePassphrase = document.getElementById('setSavePassphrase');
  const $setResetGame = document.getElementById('setResetGame');
  const $setDeleteRoom = document.getElementById('setDeleteRoom');

  function openDrawer() {
    $settingsDrawer.hidden = false;
    $settingsBackdrop.hidden = false;
    requestAnimationFrame(() => {
      $settingsDrawer.classList.add('open');
      $settingsBackdrop.classList.add('open');
    });
  }
  function closeDrawer() {
    $settingsDrawer.classList.remove('open');
    $settingsBackdrop.classList.remove('open');
    setTimeout(() => {
      $settingsDrawer.hidden = true;
      $settingsBackdrop.hidden = true;
    }, 250);
  }
  $openSettings.addEventListener('click', openDrawer);
  $closeSettings.addEventListener('click', closeDrawer);
  $settingsBackdrop.addEventListener('click', closeDrawer);
  // Escape closes the drawer first; the rules overlay keydown handler above
  // runs too, but closeRules on a hidden overlay is a no-op.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$settingsDrawer.hidden) { e.preventDefault(); closeDrawer(); }
  });

  function renderSwatches(container, palette, selected, teamId, enabled) {
    const want = `${palette.length}|${selected || ''}|${enabled ? 1 : 0}`;
    if (container.dataset.state === want) return;
    container.dataset.state = want;
    container.innerHTML = '';
    for (const color of palette) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch' + (color === selected ? ' selected' : '');
      b.style.background = color;
      b.title = color;
      b.disabled = !enabled;
      b.addEventListener('click', () => socket.emit('host:setTeamColor', { teamId, color }));
      container.appendChild(b);
    }
  }

  function renderPlayersMini(s, el) {
    el.innerHTML = '';
    // Group by team (A before B), stable-sorted on original slot within a team.
    const indices = Array.from({ length: s.numPlayers }, (_, i) => i);
    indices.sort((a, b) => {
      const ta = (s.players[a] || {}).teamId || 'Z';
      const tb = (s.players[b] || {}).teamId || 'Z';
      if (ta < tb) return -1;
      if (ta > tb) return 1;
      return a - b;
    });
    for (const i of indices) {
      const p = s.players[i];
      if (!p) continue;
      const d = document.createElement('div');
      d.className = 'pm' + (p.ready ? ' ready' : '') + (s.activeSlot === i ? ' active' : '');
      const skips = (s.skipsByPlayer && s.skipsByPlayer[String(i)]) || 0;
      const skipsLabel = skips > 0 ? ` <span class="ptskips" title="Skips used this game">· ${skips} skip${skips === 1 ? '' : 's'}</span>` : '';
      d.innerHTML = `<span class="ptname">${p.name || 'Slot ' + (i + 1)}</span> <span class="ptteam">(${p.teamId})</span>${skipsLabel}`;
      d.title = 'Tap to make this slot the active clue-giver';
      d.addEventListener('click', () => socket.emit('host:setActive', { slot: i }));
      el.appendChild(d);
    }
  }

  function renderSettings(s) {
    if (document.activeElement !== $setNumPlayers) $setNumPlayers.value = s.numPlayers;
    if (document.activeElement !== $setTurnSeconds) $setTurnSeconds.value = s.turnSeconds;
    if (document.activeElement !== $setWinTarget) $setWinTarget.value = s.winTarget;
    if (document.activeElement !== $setSkips) $setSkips.value = s.skipsPerTurn;
    $setSkips.disabled = s.phase !== 'lobby';
    $setSkips.title = s.phase === 'lobby' ? '' : 'Lobby only.';
    if ($setAutoReset && document.activeElement !== $setAutoReset) {
      $setAutoReset.checked = !!s.autoResetEnabled;
    }
    const tA = s.teams.find((t) => t.id === 'A');
    const tB = s.teams.find((t) => t.id === 'B');
    if (tA && document.activeElement !== $setTeamA) $setTeamA.value = tA.name;
    if (tB && document.activeElement !== $setTeamB) $setTeamB.value = tB.name;

    const palette = (s.config && s.config.teamPalette) || [];
    renderSwatches($swatchA, palette, tA ? tA.color : null, 'A', s.phase === 'lobby');
    renderSwatches($swatchB, palette, tB ? tB.color : null, 'B', s.phase === 'lobby');

    // Deck select. Preserve the dropdown's current pick on re-render.
    const prev = $setDeckSelect.value;
    $setDeckSelect.innerHTML = '';
    for (const d of (s.availableDecks || [])) {
      const opt = document.createElement('option');
      opt.value = d.id;
      opt.textContent = `${d.name} (${d.count})${d.id === s.activeDeckId ? ' ★' : ''}`;
      $setDeckSelect.appendChild(opt);
    }
    $setDeckSelect.value = prev || s.activeDeckId;
    $setDeckStatus.textContent = s.deckInfo && s.deckInfo.deckName
      ? `Loaded: ${s.deckInfo.deckName} — ${s.deckInfo.remaining}/${s.deckInfo.count} remaining`
      : 'No deck loaded yet — pick one and press Load.';

    const joined = s.players.slice(0, s.numPlayers).filter((p) => p.joined && p.ready);
    const teamsRepresented = new Set(joined.map((p) => p.teamId));
    const canStart = s.phase === 'lobby' && joined.length >= 2 && teamsRepresented.size >= 2 && s.deckInfo && s.deckInfo.count > 0;
    $setStartGame.disabled = !canStart;
    $setStartHint.textContent = canStart
      ? 'Ready when you are.'
      : s.phase !== 'lobby' ? 'Game already in progress.'
      : joined.length < 2 ? 'Need ≥ 2 ready players.'
      : teamsRepresented.size < 2 ? 'Both teams need at least one player.'
      : !(s.deckInfo && s.deckInfo.count > 0) ? 'Load a deck first.' : '—';
    $setStartSection.hidden = s.phase !== 'lobby';

    $setTurnSection.hidden = s.phase === 'lobby' || s.phase === 'over';
    const perf = s.phase === 'performing';
    const played = s.phase === 'playing' || s.phase === 'performing' || s.phase === 'turn-ended';
    $setRoll.disabled = s.phase !== 'playing';
    $setReveal.disabled = s.phase !== 'playing' || !s.die;
    $setGot.disabled = !perf;
    $setFoul.disabled = !perf;
    $setSkip.disabled = !perf || (s.turnSkipsRemaining || 0) <= 0;
    $setSkip.textContent = `Skip (${s.turnSkipsRemaining || 0})`;
    $setEndTurn.disabled = !played;
    $setPrev.disabled = !played;
    $setNext.disabled = !played;

    renderPlayersMini(s, $setPlayers);
  }

  // Bindings (same host:* events the player drawer uses).
  $setNumPlayers.addEventListener('change', () => socket.emit('host:setNumPlayers', { numPlayers: Number($setNumPlayers.value) }));
  $setTurnSeconds.addEventListener('change', () => socket.emit('host:setTurnSeconds', { seconds: Number($setTurnSeconds.value) }));
  $setWinTarget.addEventListener('change', () => socket.emit('host:setWinTarget', { target: Number($setWinTarget.value) }));
  $setSkips.addEventListener('change', () => socket.emit('host:setSkipsPerTurn', { skips: Number($setSkips.value) }));
  if ($setAutoReset) $setAutoReset.addEventListener('change', () =>
    socket.emit('host:setAutoReset', { enabled: $setAutoReset.checked }));
  $setTeamA.addEventListener('change', () => socket.emit('host:setTeamName', { teamId: 'A', name: $setTeamA.value }));
  $setTeamB.addEventListener('change', () => socket.emit('host:setTeamName', { teamId: 'B', name: $setTeamB.value }));

  $setLoadDeck.addEventListener('click', () => {
    socket.emit('host:loadDeck', { deckId: $setDeckSelect.value }, (reply) => {
      if (!reply || !reply.ok) window.modalAlert('Could not load deck: ' + ((reply && reply.error) || 'unknown'), { title: 'Load failed' });
    });
  });
  $setStartGame.addEventListener('click', () => {
    socket.emit('host:startGame', null, (reply) => {
      if (reply && reply.ok) closeDrawer();
      else window.modalAlert('Could not start: ' + ((reply && reply.error) || 'unknown'), { title: 'Start failed' });
    });
  });

  $setPrev.addEventListener('click', () => {
    if (!lastState) return;
    const n = lastState.numPlayers;
    const cur = lastState.activeSlot ?? 0;
    for (let step = 1; step < n; step++) {
      const slot = (cur - step + n) % n;
      if (lastState.players[slot] && lastState.players[slot].joined) {
        socket.emit('host:setActive', { slot }); return;
      }
    }
  });
  $setNext.addEventListener('click', () => socket.emit('host:nextTurn'));
  $setEndTurn.addEventListener('click', () => socket.emit('host:endTurn'));
  $setRoll.addEventListener('click', () => socket.emit('player:roll'));
  $setReveal.addEventListener('click', () => socket.emit('player:revealCard'));
  $setGot.addEventListener('click', () => socket.emit('player:gotIt'));
  $setFoul.addEventListener('click', () => socket.emit('player:foul'));
  $setSkip.addEventListener('click', () => socket.emit('player:skip'));

  $setSavePassphrase.addEventListener('click', () => {
    const p = $setPassphrase.value.trim();
    if (!p) return;
    socket.emit('host:setPassphrase', { passphrase: p }, (reply) => {
      if (reply && reply.ok) {
        SMDTM.setPassphrase(p);
        $setPassphrase.value = '';
        window.modalAlert('Passphrase updated.', { title: 'Saved' });
      }
    });
  });
  $setResetGame.addEventListener('click', async () => {
    const ok = await window.modalConfirm('Reset the game? Clears players and scores.',
      { title: 'Reset game', okText: 'Reset', danger: true });
    if (ok) socket.emit('host:resetGame');
  });
  $setDeleteRoom.addEventListener('click', async () => {
    const ok = await window.modalConfirm('Delete this room? Everyone will be disconnected.',
      { title: 'Delete room', okText: 'Delete', danger: true });
    if (!ok) return;
    socket.emit('host:deleteRoom', null, (reply) => {
      if (reply && reply.ok) window.location.replace('/');
      else window.modalAlert('Could not delete: ' + ((reply && reply.error) || 'unknown'), { title: 'Delete failed' });
    });
  });
})();

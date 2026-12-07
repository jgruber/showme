(function () {
  document.getElementById('roomCode').textContent = SMDTM.room;
  SMDTM.connect('board', null, onState);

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

  function onState(s) {
    document.getElementById('roomCode').textContent = s.code;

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
    for (let i = 0; i < s.numPlayers; i++) {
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
})();

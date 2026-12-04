(function () {
  const slotFromUrl = SMDTM.qs('slot');
  let mySlot = slotFromUrl != null ? Number(slotFromUrl) : null;

  document.getElementById('roomCode').textContent = SMDTM.room;
  const socket = SMDTM.connect('player', mySlot != null ? { slot: mySlot } : null, onState, onPrivate);

  // --- main-screen refs ---
  const $slotPicker = document.getElementById('slotPicker');
  const $slotButtons = document.getElementById('slotButtons');
  const $nameEntry = document.getElementById('nameEntry');
  const $slotLabel = document.getElementById('slotLabel');
  const $nameInput = document.getElementById('nameInput');
  const $teamSelect = document.getElementById('teamSelect');
  const $readyBtn = document.getElementById('readyBtn');
  const $pickSlotBtn = document.getElementById('pickSlotBtn');
  const $readyStatus = document.getElementById('readyStatus');

  const $waitPanel = document.getElementById('waitPanel');
  const $phaseLabel = document.getElementById('phaseLabel');
  const $meName = document.getElementById('meName');
  const $meTeam = document.getElementById('meTeam');
  const $activeBanner = document.getElementById('activeBanner');
  const $guesserHint = document.getElementById('guesserHint');
  const $performerName = document.getElementById('performerName');
  const $guesserMode = document.getElementById('guesserMode');
  const $guesserRule = document.getElementById('guesserRule');
  const $phoneTimer = document.getElementById('phoneTimer');

  const $turnPanel = document.getElementById('turnPanel');
  const $meTeam2 = document.getElementById('meTeam2');
  const $rollBlock = document.getElementById('rollBlock');
  const $rollBtn = document.getElementById('rollBtn');
  const $revealBlock = document.getElementById('revealBlock');
  const $rolledFace = document.getElementById('rolledFace');
  const $rolledRule = document.getElementById('rolledRule');
  const $revealBtn = document.getElementById('revealBtn');
  const $performBlock = document.getElementById('performBlock');
  const $cardTopic = document.getElementById('cardTopic');
  const $cardSubject = document.getElementById('cardSubject');
  const $performMode = document.getElementById('performMode');
  const $performRule = document.getElementById('performRule');
  const $phoneTimerActive = document.getElementById('phoneTimerActive');
  const $gotBtn = document.getElementById('gotBtn');
  const $skipBtn = document.getElementById('skipBtn');
  const $foulBtn = document.getElementById('foulBtn');

  const $lobbyStatus = document.getElementById('lobbyStatus');
  const $playersMini = document.getElementById('playersMini');

  // --- settings drawer refs ---
  const $openSettings = document.getElementById('openSettings');
  const $closeSettings = document.getElementById('closeSettings');
  const $settingsDrawer = document.getElementById('settingsDrawer');
  const $settingsBackdrop = document.getElementById('settingsBackdrop');
  const $setNumPlayers = document.getElementById('setNumPlayers');
  const $setTurnSeconds = document.getElementById('setTurnSeconds');
  const $setWinTarget = document.getElementById('setWinTarget');
  const $setSkips = document.getElementById('setSkips');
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

  const FACE_RULES = {
    SHOW: { label: 'Show Don’t Tell', rule: 'No words. No sounds. Act it out. (Props OK.)' },
    ONE_SYLLABLE: { label: 'One Syllable', rule: 'Only one-syllable words.' },
    FREESTYLE: { label: 'Freestyle', rule: 'Any words except the card. No gestures.' },
  };

  let lastState = null;
  let privateCard = null;
  let timerHandle = null;

  function onState(s) {
    lastState = s;
    document.getElementById('roomCode').textContent = s.code;

    if (mySlot == null) {
      showSlotPicker(s);
      return;
    }
    const me = s.players[mySlot];
    if (!me) { showSlotPicker(s); return; }

    renderSettings(s);

    // Lobby: name entry until ready
    if (s.phase === 'lobby' && !me.ready) {
      $slotPicker.hidden = true;
      $nameEntry.hidden = false;
      $waitPanel.hidden = true;
      $turnPanel.hidden = true;
      $lobbyStatus.hidden = true;
      $slotLabel.textContent = `Slot ${mySlot + 1}`;
      if (document.activeElement !== $nameInput) $nameInput.value = me.name || '';
      if (document.activeElement !== $teamSelect) $teamSelect.value = me.teamId || 'A';
      const teamAName = (s.teams.find((t) => t.id === 'A') || {}).name || 'Team A';
      const teamBName = (s.teams.find((t) => t.id === 'B') || {}).name || 'Team B';
      $teamSelect.options[0].textContent = teamAName;
      $teamSelect.options[1].textContent = teamBName;
      $readyStatus.textContent = me.joined ? 'Named — tap Ready.' : 'Enter your name.';
      return;
    }

    // Lobby after ready: show "waiting for game to start" + roster
    if (s.phase === 'lobby' && me.ready) {
      $slotPicker.hidden = true;
      $nameEntry.hidden = true;
      $waitPanel.hidden = true;
      $turnPanel.hidden = true;
      $lobbyStatus.hidden = false;
      renderPlayersMini(s, $playersMini);
      return;
    }

    // Playing
    $slotPicker.hidden = true;
    $nameEntry.hidden = true;
    $lobbyStatus.hidden = true;
    $phaseLabel.textContent = s.phase;
    $meName.textContent = me.name || `Slot ${mySlot + 1}`;
    const myTeam = s.teams.find((t) => t.id === me.teamId);
    $meTeam.textContent = myTeam ? myTeam.name : me.teamId;
    $meTeam2.textContent = myTeam ? myTeam.name : me.teamId;

    const isActive = s.activeSlot === mySlot;
    if (isActive) {
      $waitPanel.hidden = true;
      $turnPanel.hidden = false;
      renderTurnBlocks(s);
    } else {
      $turnPanel.hidden = true;
      $waitPanel.hidden = false;
      renderWaiting(s);
    }
  }

  function onPrivate(card) {
    privateCard = card;
    if (lastState && lastState.activeSlot === mySlot) renderTurnBlocks(lastState);
  }

  function showSlotPicker(s) {
    $slotPicker.hidden = false;
    $nameEntry.hidden = true;
    $waitPanel.hidden = true;
    $turnPanel.hidden = true;
    $lobbyStatus.hidden = true;
    $slotButtons.innerHTML = '';
    for (let i = 0; i < s.numPlayers; i++) {
      const b = document.createElement('button');
      const taken = s.players[i] && s.players[i].joined;
      b.className = taken ? 'ghost slot-btn' : 'primary slot-btn';
      b.textContent = `Slot ${i + 1}${taken ? ' (' + (s.players[i].name || 'taken') + ')' : ''}`;
      b.addEventListener('click', () => {
        mySlot = i;
        const u = new URL(window.location.href);
        u.searchParams.set('slot', i);
        history.replaceState(null, '', u.toString());
        socket.disconnect(); window.location.reload();
      });
      $slotButtons.appendChild(b);
    }
  }

  function renderWaiting(s) {
    const active = s.activeSlot != null ? s.players[s.activeSlot] : null;
    if (active && s.die) {
      $guesserHint.hidden = false;
      $activeBanner.textContent = 'Guess out loud!';
      $performerName.textContent = active.name || `Slot ${active.slot + 1}`;
      const info = FACE_RULES[s.die.face] || { label: s.die.face, rule: '' };
      $guesserMode.textContent = info.label;
      $guesserRule.textContent = info.rule;
      $guesserHint.className = 'guesser-hint mode-' + s.die.face;
    } else {
      $guesserHint.hidden = true;
      $activeBanner.textContent = active ? `${active.name || ('Slot ' + (active.slot + 1))} is up next…` : 'Waiting for the next clue-giver…';
    }
    renderPhoneTimer(s, $phoneTimer);
  }

  function renderTurnBlocks(s) {
    $rollBlock.hidden = !!s.die;
    $revealBlock.hidden = !s.die || s.phase === 'performing';
    $performBlock.hidden = s.phase !== 'performing';

    if (s.die) {
      const info = FACE_RULES[s.die.face] || { label: s.die.face, rule: '' };
      $rolledFace.textContent = info.label;
      $rolledRule.textContent = info.rule;
      $performMode.textContent = info.label;
      $performRule.textContent = info.rule;
      $revealBlock.className = 'mode-' + s.die.face;
      $performBlock.className = 'mode-' + s.die.face;
    }

    if (s.phase === 'performing') {
      if (privateCard) {
        $cardTopic.textContent = privateCard.topic;
        $cardSubject.textContent = privateCard.subject;
      }
      renderPhoneTimer(s, $phoneTimerActive);
      // Gate the Skip button on both the active clue-giver's buttons and the
      // inline count label inside the button.
      const left = s.turnSkipsRemaining || 0;
      document.getElementById('skipsLeftInline').textContent = left;
      $skipBtn.disabled = left <= 0;
      $skipBtn.hidden = s.skipsPerTurn === 0;
    }
  }

  function renderPhoneTimer(s, el) {
    if (timerHandle) { clearInterval(timerHandle); timerHandle = null; }
    if (!s.timer) { el.textContent = '—'; el.classList.remove('warning'); return; }
    function tick() {
      const remaining = Math.max(0, Math.ceil((s.timer.expiresAt - Date.now()) / 1000));
      el.textContent = remaining + 's';
      if (remaining <= 10) el.classList.add('warning'); else el.classList.remove('warning');
      if (remaining <= 0 && timerHandle) { clearInterval(timerHandle); timerHandle = null; }
    }
    tick();
    timerHandle = setInterval(tick, 250);
  }

  function renderSwatches(container, palette, selected, teamId, enabled) {
    // Only rebuild if the DOM is empty or the selected color changed.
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
      b.addEventListener('click', () => {
        socket.emit('host:setTeamColor', { teamId, color });
      });
      container.appendChild(b);
    }
  }

  function renderPlayersMini(s, el) {
    el.innerHTML = '';
    for (let i = 0; i < s.numPlayers; i++) {
      const p = s.players[i];
      if (!p) continue;
      const d = document.createElement('div');
      d.className = 'pm' + (p.ready ? ' ready' : '') + (s.activeSlot === i ? ' active' : '');
      d.innerHTML = `<span class="ptname">${p.name || 'Slot ' + (i + 1)}</span> <span class="ptteam">(${p.teamId})</span>`;
      d.title = 'Tap to make this slot the active clue-giver';
      d.addEventListener('click', () => socket.emit('host:setActive', { slot: i }));
      el.appendChild(d);
    }
  }

  // ---------------- settings drawer ----------------

  function openDrawer() {
    $settingsDrawer.hidden = false;
    $settingsBackdrop.hidden = false;
    // trigger CSS transition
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

  function renderSettings(s) {
    // Mirror current state into the settings fields without clobbering focus.
    if (document.activeElement !== $setNumPlayers) $setNumPlayers.value = s.numPlayers;
    if (document.activeElement !== $setTurnSeconds) $setTurnSeconds.value = s.turnSeconds;
    if (document.activeElement !== $setWinTarget) $setWinTarget.value = s.winTarget;
    if (document.activeElement !== $setSkips) $setSkips.value = s.skipsPerTurn;
    // Skips setting is lobby-only (fair play — don't let people change the
    // budget mid-turn). Disable the input outside lobby, with a title hint.
    $setSkips.disabled = s.phase !== 'lobby';
    $setSkips.title = s.phase === 'lobby' ? '' : 'Lobby only.';
    const tA = s.teams.find((t) => t.id === 'A');
    const tB = s.teams.find((t) => t.id === 'B');
    if (tA && document.activeElement !== $setTeamA) $setTeamA.value = tA.name;
    if (tB && document.activeElement !== $setTeamB) $setTeamB.value = tB.name;

    // Swatch grids. Rebuild only when palette / colors change.
    const palette = (s.config && s.config.teamPalette) || [];
    renderSwatches($swatchA, palette, tA ? tA.color : null, 'A', s.phase === 'lobby');
    renderSwatches($swatchB, palette, tB ? tB.color : null, 'B', s.phase === 'lobby');

    // Tint the body background with my team's color on a player phone.
    const me = mySlot != null ? s.players[mySlot] : null;
    const myTeam = me ? s.teams.find((t) => t.id === me.teamId) : null;
    if (myTeam && myTeam.color) {
      document.body.style.setProperty('--team-color', myTeam.color);
      document.body.classList.add('team-tinted');
    } else {
      document.body.classList.remove('team-tinted');
    }

    // Deck dropdown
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

    // Start button + hint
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

    // Turn controls only during a game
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

  // --- bindings: ready / slot ---
  $readyBtn.addEventListener('click', () => {
    const name = $nameInput.value.trim();
    if (!name) { $readyStatus.textContent = 'Type a name first.'; return; }
    socket.emit('player:setName', { slot: mySlot, name });
    socket.emit('player:setTeam', { slot: mySlot, teamId: $teamSelect.value });
    socket.emit('player:ready', { slot: mySlot, ready: true });
  });
  $pickSlotBtn.addEventListener('click', () => {
    const u = new URL(window.location.href);
    u.searchParams.delete('slot');
    history.replaceState(null, '', u.toString());
    mySlot = null;
    if (lastState) showSlotPicker(lastState);
  });

  // --- bindings: turn actions ---
  $rollBtn.addEventListener('click', () => socket.emit('player:roll'));
  $revealBtn.addEventListener('click', () => socket.emit('player:revealCard'));
  $gotBtn.addEventListener('click', () => socket.emit('player:gotIt'));
  $skipBtn.addEventListener('click', () => socket.emit('player:skip'));
  $foulBtn.addEventListener('click', () => {
    if (confirm('Broke the rule? Discard this card and draw a new one?')) socket.emit('player:foul');
  });

  // --- bindings: settings drawer ---
  $setNumPlayers.addEventListener('change', () => socket.emit('host:setNumPlayers', { numPlayers: Number($setNumPlayers.value) }));
  $setTurnSeconds.addEventListener('change', () => socket.emit('host:setTurnSeconds', { seconds: Number($setTurnSeconds.value) }));
  $setWinTarget.addEventListener('change', () => socket.emit('host:setWinTarget', { target: Number($setWinTarget.value) }));
  $setSkips.addEventListener('change', () => socket.emit('host:setSkipsPerTurn', { skips: Number($setSkips.value) }));
  $setTeamA.addEventListener('change', () => socket.emit('host:setTeamName', { teamId: 'A', name: $setTeamA.value }));
  $setTeamB.addEventListener('change', () => socket.emit('host:setTeamName', { teamId: 'B', name: $setTeamB.value }));

  $setLoadDeck.addEventListener('click', () => {
    socket.emit('host:loadDeck', { deckId: $setDeckSelect.value }, (reply) => {
      if (!reply || !reply.ok) alert('Could not load deck: ' + ((reply && reply.error) || 'unknown'));
    });
  });
  $setStartGame.addEventListener('click', () => {
    socket.emit('host:startGame', null, (reply) => {
      if (reply && reply.ok) closeDrawer();
      else alert('Could not start: ' + ((reply && reply.error) || 'unknown'));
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
        alert('Passphrase updated.');
      }
    });
  });
  $setResetGame.addEventListener('click', () => {
    if (confirm('Reset the game? Clears players and scores.')) socket.emit('host:resetGame');
  });
  $setDeleteRoom.addEventListener('click', () => {
    if (!confirm('Delete this room? Everyone will be disconnected.')) return;
    socket.emit('host:deleteRoom', null, (reply) => {
      if (reply && reply.ok) window.location.href = '/';
      else alert('Could not delete: ' + ((reply && reply.error) || 'unknown'));
    });
  });
})();

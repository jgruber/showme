(function () {
  const $deckSelect = document.getElementById('deckSelect');
  const $activateDeck = document.getElementById('activateDeck');
  const $deleteDeck = document.getElementById('deleteDeck');
  const $newDeckName = document.getElementById('newDeckName');
  const $createDeck = document.getElementById('createDeck');
  const $deckStatus = document.getElementById('deckStatus');
  const $renameDeck = document.getElementById('renameDeck');
  const $saveRename = document.getElementById('saveRename');
  const $cardsText = document.getElementById('cardsText');
  const $saveCards = document.getElementById('saveCards');
  const $cardCount = document.getElementById('cardCount');

  let data = { activeDeckId: null, decks: [] };

  function cardsToText(cards) {
    return cards.map((c) => `${c.topic}: ${c.subject}`).join('\n');
  }

  function textToCards(text) {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return lines.map((line, i) => {
      const m = line.match(/^([A-Za-z]+)\s*:\s*(.+)$/);
      if (m) return { id: `c-${Date.now()}-${i}`, topic: m[1].trim(), subject: m[2].trim() };
      return { id: `c-${Date.now()}-${i}`, topic: 'Things', subject: line };
    });
  }

  function currentDeck() {
    return data.decks.find((d) => d.id === $deckSelect.value) || data.decks[0];
  }

  function render() {
    const prev = $deckSelect.value;
    $deckSelect.innerHTML = '';
    for (const d of data.decks) {
      const o = document.createElement('option');
      o.value = d.id;
      o.textContent = `${d.name} (${d.cards.length})${d.id === data.activeDeckId ? ' ★ active' : ''}`;
      $deckSelect.appendChild(o);
    }
    if (prev && data.decks.some((d) => d.id === prev)) $deckSelect.value = prev;
    else if (data.activeDeckId) $deckSelect.value = data.activeDeckId;

    const d = currentDeck();
    if (!d) return;
    $renameDeck.value = d.name;
    $cardsText.value = cardsToText(d.cards);
    $cardCount.textContent = `${d.cards.length} cards`;
    $deckStatus.textContent = d.id === data.activeDeckId
      ? `This deck is the server-wide default.`
      : `This deck exists but is not the active one.`;
  }

  async function reload() {
    const r = await fetch('/api/decks');
    data = await r.json();
    render();
  }

  $deckSelect.addEventListener('change', render);

  $activateDeck.addEventListener('click', async () => {
    const d = currentDeck(); if (!d) return;
    const r = await fetch(`/api/decks/${encodeURIComponent(d.id)}/activate`, { method: 'POST' });
    const j = await r.json();
    if (!j.ok) return alert('Could not activate: ' + j.error);
    await reload();
  });

  $deleteDeck.addEventListener('click', async () => {
    const d = currentDeck(); if (!d) return;
    if (!confirm(`Delete deck "${d.name}"?`)) return;
    const r = await fetch(`/api/decks/${encodeURIComponent(d.id)}`, { method: 'DELETE' });
    const j = await r.json();
    if (!j.ok) return alert('Could not delete: ' + j.error);
    await reload();
  });

  $createDeck.addEventListener('click', async () => {
    const name = $newDeckName.value.trim();
    if (!name) return;
    const r = await fetch('/api/decks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const j = await r.json();
    if (!j.ok) return alert('Could not create: ' + j.error);
    $newDeckName.value = '';
    await reload();
    $deckSelect.value = j.id;
    render();
  });

  $saveRename.addEventListener('click', async () => {
    const d = currentDeck(); if (!d) return;
    const name = $renameDeck.value.trim(); if (!name) return;
    const r = await fetch(`/api/decks/${encodeURIComponent(d.id)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    const j = await r.json();
    if (!j.ok) return alert('Could not rename: ' + j.error);
    await reload();
  });

  $saveCards.addEventListener('click', async () => {
    const d = currentDeck(); if (!d) return;
    const cards = textToCards($cardsText.value);
    const r = await fetch(`/api/decks/${encodeURIComponent(d.id)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cards }),
    });
    const j = await r.json();
    if (!j.ok) return alert('Could not save: ' + j.error);
    await reload();
    alert(`Saved ${cards.length} cards.`);
  });

  reload();
})();

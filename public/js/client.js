// Project-specific room bootstrap. Shared mechanics in room-client-node.
// Preserves the pre-refactor purple/gold theming and the
// (role, extra, onState, onPrivateCard) connect() signature.
window.SMDTM = RoomClient.create({
  globalName:   'SMDTM',
  storagePrefix:'smdtm:pass:',
  defaultRoom:  'SHOWME',
  accent:       '#fcbf49',
  bgGradient:   'linear-gradient(135deg, #2a1b55 0%, #5a3dad 50%, #2a1b55 100%)',
});
window.SMDTM.privateCard = null;

// Wrap the base connect() to add the show-me-specific card:private
// handler, keeping the 4-arg signature callers already use.
const _smConnect = window.SMDTM.connect.bind(window.SMDTM);
window.SMDTM.connect = function (role, extra, onState, onPrivateCard) {
  const sock = _smConnect(role, extra, onState);
  sock.on('card:private', (card) => {
    window.SMDTM.privateCard = card;
    if (onPrivateCard) onPrivateCard(card);
  });
  return sock;
};

// QR join-token flow — same logic as picturethis. On landing with
// ?join=TOKEN, redeem for the passphrase and reload clean.
(function redeemJoinToken() {
  const u = new URL(window.location.href);
  const token = u.searchParams.get('join');
  if (!token) return;
  const room = (u.searchParams.get('room') || SMDTM.room || 'SHOWME').toUpperCase();
  fetch(`/api/rooms/${encodeURIComponent(room)}/redeemJoinToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  }).then((r) => r.json()).then((j) => {
    if (!j || !j.ok) {
      u.searchParams.delete('join');
      history.replaceState(null, '', u.toString());
      return;
    }
    try { localStorage.setItem('smdtm:pass:' + room, j.passphrase || ''); } catch (_) {}
    u.searchParams.delete('join');
    window.location.replace(u.toString());
  }).catch(() => {
    u.searchParams.delete('join');
    history.replaceState(null, '', u.toString());
  });
})();

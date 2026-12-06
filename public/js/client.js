// Project-specific room bootstrap. Shared mechanics in room-client-node.
// Preserves the pre-refactor purple/gold theming and the
// (role, extra, onState, onPrivateCard) connect() signature.
window.SMDTM = RoomClient.create({
  globalName:   'SMDTM',
  storagePrefix:'smdtm:pass:',
  defaultRoom:  'LOBBY',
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

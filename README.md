# Show Me Don't Tell Me — web edition

A multi-screen web clone of the "Show Me Don't Tell Me" / "Tell Me Without
Telling Me" dice-and-card party game. One small Node.js + Socket.IO server;
the different "screens" (big board, host controls, each player's device,
deck designer) are separate URLs that all sync in real time.

## The game

A player rolls a 6-sided die (three faces, each on two sides) that decides
the **mode** they must use to convey the subject on their card:

| Face | Rule |
|---|---|
| **Show Don't Tell** | No words, no sounds. Act it out. Props allowed. |
| **One Syllable** | Speak freely — but only single-syllable words. |
| **Freestyle** | Any words except the one on the card. **No gestures.** |

A 60-second timer runs per turn. Each correct guess = +1 to the clue-giver's
team. First team to the win target wins.

## Screens

| Role           | URL                                  | Who opens it                                            |
| -------------- | ------------------------------------ | ------------------------------------------------------- |
| Landing        | `/`                                  | Anybody — pick a room and a role                        |
| Main board     | `/board.html`                        | TV / projector / shared display (never shows the card)  |
| Host           | `/host.html`                         | Game host (laptop or tablet) — sees the card            |
| Player         | `/player.html?slot=N`                | Each player on their phone (via QR code from the board) |
| Deck designer  | `/designer.html`                     | Whoever makes / edits card decks                        |

All pages read `?room=NAME` from the URL. Many rooms can run games
concurrently; each has its own passphrase.

## Private vs. public state

The subject on the current card is **secret from the board and from the other
players**. It is delivered over a per-socket `card:private` event only to the
active player's socket (and the host's). The public game state omits the
subject of any card still in play; subjects become visible only once a card
is resolved (got / foul / skipped / time's up).

## Run

### Local (Node)

```bash
npm install
npm start           # http://localhost:3000
PORT=8080 npm start # different port
```

Smoke test (boots the server in-process, plays through one turn, checks the
score moved and the board never saw an in-flight card subject):

```bash
npm run smoke
```

### Docker / Docker Compose

```bash
docker compose up -d --build   # http://localhost:3000
docker compose logs -f
docker compose down            # keep the deck volume
docker compose down -v         # wipe the deck volume
```

The container exposes `:3000`, runs as non-root (`node`), and keeps
`cards.json` on a named volume (`smdtm_data` → `/app/data`). The seed cards
are copied in on first boot; edits from the designer persist across restarts.

## Rooms & passphrases

Rooms are identified by a code (letters/digits/dashes, up to 24 chars). Every
room is locked behind a passphrase; the home page's form is the only way to
create a new room (`POST /api/rooms`). Players who scan the QR code on the
main board don't need to type the passphrase — the board embeds it in the
QR, and the player page strips it from the URL after stashing it in
localStorage.

The default room `LOBBY` is bootstrapped on server start. Its passphrase is
`show`, overridable with `SMDTM_DEFAULT_PASSPHRASE`.

## Game flow

1. **Host** opens `/host.html?room=ROOM`, sets players / teams / timer /
   win target.
2. The **main board** (`/board.html`) now shows one QR per slot.
3. Each **player** scans their slot's QR → lands on
   `/player.html?slot=N`, types a name, picks their team, taps **Ready**.
4. Host picks a deck and taps **Load deck**, then **Start game**.
5. The server picks the first clue-giver (alternating teams).
6. The clue-giver taps **🎲 ROLL** on their phone. The main board tumbles
   a 3-D die and lands on the mode. The clue-giver's phone shows the mode.
7. The clue-giver taps **Reveal my card & start** — the 60s timer begins,
   and the server sends the first card's subject *only* to that player's
   phone (and to the host).
8. Clue-giver gives clues under the mode's rule. Teammates guess out loud.
    * **Got it** → +1 to their team, draw a new card.
    * **Foul** → discard the card, draw a new one (rule broken; no score
      change).
    * **Skip** → discard, no score change (house rule; strict game omits
      this).
9. On timer expiry (or **End turn now**), the turn ends: in-flight subject
   is revealed to everyone, the turn's score is added to the team total,
   and the next clue-giver gets their roll.
10. First team to reach the win target wins. The board shows a winner banner
    for 30 s before auto-resetting to the lobby.

## Deck designer

`/designer.html` saves decks to `cards.json` on the server. Each card is
`{ id, topic, subject }`. The seeded deck ships with ~420 family-friendly
subjects across **People, Traits, Things, Places**. Add your own categories
(e.g. "NSFW" for grown-up game night) — the designer treats topics as free
text.

## What's modelled (and what isn't)

Modelled: the core team-based dice-and-card loop with the three die faces
(each weighted 2/6), a 60-second turn timer, got-it / foul / skip, team
scoring, win target, round-robin alternating teams, multiple decks,
persistent deck storage, QR-code join flow, multi-room concurrency.

Not modelled: NSFW content (add your own deck), sand-timer sound effects,
MCP agent bridge (WoF's is nice but orthogonal to the game itself).

## Credits

Game mechanics inspired by *Tell Me Without Telling Me* (Spin Master). The
clue cards in `cards.json` are original / public-domain subjects, not
from the published deck.

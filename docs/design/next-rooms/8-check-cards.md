# Design: Check cards & close (S8) (UI/UX Lead, 28 Dec 2026)

**Read, not drawn.** Main `0a0f222e5`: `closing-words.ts`, `missing-cards.ts`, `cards-returned.ts`, `roundCloseCheck`
(`tournament-status.ts:1679`), `CloseThisRound.tsx`, `RoundClosedControl.tsx`, `MissingCards.tsx`, `RoundCloseAsk.tsx`,
`entry/page.tsx:262-345`, the returns of `setRoundClosed`. The kit on `whome` cf2c8d69f (`Dock`, `RoomCard`, `RoomState`,
the dock rules of `room.css`); `wframe` 3d00326c7 has the same eight files, not diffed line by line. Rulings 27c no. 2, 28c
no. 4 and 5, 28e no. 5; ready-k5 R4 (M22-c). The browser was not opened: section 9. Words are offered to the UX Writer.
Names are invented. `{R}` is the round's label ("Round 1", "Week 3"). New screens moved today: 2 (S5 and this one).

## 1. Decisions

| # | Decided | Why, in a line |
|---|---|---|
| 1 | **One RoomCard on Score entry, under the round it scores** (`level={2}`, id `close-round` kept), with one Dock. The dock is the card's foot at every width (`--r-dock: static`), never fixed over the tab bar. | Score entry's own save owns the fixed place on a phone; two fixed bars is two answers. The card is short (decision 5), so its foot is in reach. |
| 2 | **The tick goes. One button, in the dock, named for the round: `Close {R}`.** Opening again is a quiet text press, `Reopen {R}`, in the card. | A tick reads as a setting; this is the act that makes a result official. A button can be filled only when it is the answer. |
| 3 | **The button is filled only in Ready.** To settle: the filled press opens the disputed card. Waiting: no filled press; the close is the outlined second, `Close {R} without them`. Closed: none of its own. **Never a shut or grey Close.** | One answer: Home waits while cards are out, so this room does not shout "close". The server refuses a dispute, so a Close there would be a dead end. |
| 4 | **The state line is `cardsReturnedLine` word for word** ("22 of 24 cards returned"), then one clause. Home's "cards in" count and this line must be one string: C1 hands both. | One answer. Today Home says "cards in" and the list says "returned": the UX Writer picks one. |
| 5 | **The list is one list in the rule's order, six lines at most, then `Show all 22`.** Disputed lines are always all drawn. Returned cards are never listed, only counted. | 60 players at 9 a.m. is 60 lines of "No card yet": noise. She needs the few that stand between her and the close. |
| 6 | **A line is one press, 54 high, whole line.** Disputed and not signed: it opens that player's card on this page (chevron right). No card: it opens in place (caret down) with the two answers, Enter the card and Withdrew. | The commonest cure for a dispute or a half card is the card itself. No card has two answers under the Rules, so it cannot be one jump. |
| 7 | **One question, as the card's one open row** (row id `close`): the dock then draws Cancel and the filled `Close {R} anyway` by the kit's own rule. No dialog, no `RoundCloseAsk` box inside the card, no kit change. | The kit already gives "an open row owns the dock". One box by construction: only one row can be open. |
| 8 | **The question is built before the press, by C1, from the page's facts, parts in a fixed order** (section 5), and the server is still asked: the press sends `confirmUnsigned = false` first; only if the sentence that comes back is the one on screen does the same press send `true`. A different sentence redraws the box, calm. | No payload or rule changes, one press for her, and a card that arrived while she read is never closed over untold. Principal Engineer to confirm the two calls. |
| 9 | **Home's three cards keep their facts and lose their press**: each ends in one link, `Check cards & close {R}` (`movedDoor`, job "close"). The cut's own facts (who is through, the tie) stay on Home's card and are not copied here. | One close press on the console. The cut list is a result to read, not a second control. |
| 10 | **The scoring window is the card's last line, shut**: `Scoring window   Follows the date · Sat 2 Jan   Change`. | It is a setting, used rarely; today it stands open beside the close and competes with it. |
| 11 | **Which way leads: the same on every device.** The job is done at the scorer's table on whatever is in hand; nothing here needs hover or drag. 1280 only puts the list beside the state. | Said because the rule asks for it. |
| 12 | **Match rounds say "match", never "card"**: title `Check matches & close`, lines are matches. | `closing-words.ts` rules it: a match has no scorecard and no place. |

## 2. The room, drawn in words

### 393

```
[band]  ROUND 1 · SCORE ENTRY
        Check cards & close                         WAITING
[state] 22 of 24 cards returned. 2 to come.
------------------------------------------------------------
 ! Avery Park        Disputed: waits on a ruling          >     <- only in To settle; always first
------------------------------------------------------------
   Blake Moor        No card yet                          v
   Casey Lund        7 holes in, not signed yet           >
   Show all 9                                                   <- from the 7th line
------------------------------------------------------------
 Away this week: marked out on Players, not listed here.        <- MARKED_OUT_WORDS, once, 13/muted, only in a league
 Scoring window    Follows the date · Sat 2 Jan       Change
 What closing does                                         v    <- closingWords().whole, shut
============================================================
[dock]  (clock) Waiting for 2 cards.
        ( Close Round 1 without them )        outlined, full width, 48 high
```

- The eye: the state word and count, then the first line of the list, then the dock.
- A line: name 16/600 left with `min-width: 0` and wrap, the reason 14 under it at 393 and 320 (beside it from 700 wide), the
  mark right. Disputed carries a warning icon and the word, not colour alone.
- Ready draws no list at all: the state line, the two shut lines, the dock with the filled button.

### 1280

```
[band]  Check cards & close                                   WAITING
+--------------------------------------+--------------------------------------+
| 22 of 24 cards returned. 2 to come.  |  Blake Moor    No card yet        v  |
| Scoring window  Follows the date  Change  Casey Lund  7 holes in, not signed > |
| What closing does                 v  |  (twelve lines before Show all)      |
+--------------------------------------+--------------------------------------+
[foot]  (clock) Waiting for 2 cards.                  ( Close Round 1 without them )
```

- Two columns from 900 wide: what is true on the left, who on the right. The open question takes the right column.

### 320 (must work)

- As 393. The reason always under the name. The dock's presses stack, filled last (nearest the thumb). Nothing sideways.

## 3. The four states (C1 decides which; the screen never does)

| State | When | Band | State line | Dock line | Filled | Second |
|---|---|---|---|---|---|---|
| To settle | a disputed result | To settle | `{returned line}. 1 result is disputed.` | `Next: settle Avery Park's card.` | **Open Avery Park's card** (two or more: **Open the first of 3**) | none |
| Waiting | no dispute; a card not returned or a match not finished | Waiting | `{returned line}. 2 to come.` | clock, `Waiting for 2 cards.` | none | **Close {R} without them** |
| Ready | every card owed is returned; every match is over | Ready | `24 of 24 cards returned.` | `Next: close {R}. The public board will then read Final.` | **Close {R}** | none |
| Closed | `closedAt` set | Closed | `{R} is closed. The public board reads Final.` | the event's next job | the event's next press, or none | none; `Reopen {R}` is a line of the card |
| Loading | | none | four blank ruled lines, "Getting the cards" for a screen reader | none | | |
| Saving | the press is at work | as it was | as it was | | the button reads `Closing…`, not disabled (kit) | |
| Refused after a press | the server's sentence | unchanged | redrawn as stored | `Dock` `problem`, with its way out | | |
| Locked | tournament completed | Final | `{R} is closed.` | `lockedBecause` as a locked RoomState; no press, no Reopen | none | none |

**The button never says:** Finish, Finished, Done, Approve, Submit, Confirm, Make final (that is the tournament's press), or
"Close anyway" without the round's name. It is never a tick, never greyed, and never filled in Waiting.

## 4. Each kind of round

| Round | What it gets |
|---|---|
| Individual stroke or Stableford | The card as drawn. Points: "What closing does" holds `closingWords("points")`; Ready's dock line drops "read Final" for `Marks the round as played.` |
| With a cut made from it | The same card. Only players through are owed a card (`strokeCutField`). Ready's button: **Close {R} and make the cut**. The cut's refusal (`strokeCutJudged`) is the dock's refused state with `Open {name} on Score entry`. |
| Matches (round robin, cup session with the tick) | Title `Check matches & close`. State line `matchesState`. Lines: `Park v Heath · Not finished`, by `matchIsDone`. A press opens the match. |
| League week held by the next round's day | State line is `heldRoundWords` word for word (What's next says the same). Every match in: **no filled press**; clock line; second **Close {R} now**. A match out: Waiting. |
| Open knockout; cup session of match points | No close at all (`closingTickShown` false). The card is drawn with the title `Scoring window`, the window line only, no band word, no dock. |
| A knockout closed by Make results final | Closed, with Reopen, and `closedNote`'s words about the tick going become: `Reopened, it stays open until Make results final closes it.` |
| Played in sides (cards not counted, not matches) | **Not covered by the four states.** Main says only "Open". Drawn as: band `Open`, line `{R} is open.`, no list, no filled press, second **Close {R}**. C1 must say if sides' cards can be counted; until then the app never calls it Ready. |
| Completed tournament | Locked row above. |
| Casual round; hand-scored format | No card, no line, no link. Nothing is drawn (`closingFor` returns null today). |
| Round not under way (`roundUnderWay` false) | Nothing drawn, as today. |

## 5. The one question

Opened by **Close {R} without them** (or by **Close {R}** when C1 still has something to ask). The open row, in this order,
each part one sentence, absent when it has nothing to say:

1. **Typing on this device not saved** (it loses scores a person made): `Avery Park's and Blake Moor's cards have scores typed on this device and not saved.`
2. **No card** (one to three by name, else the count): `Casey Lund and Sam Reed have no card for {R}. Closed, they have no place in it.` then the board's sentence and Rule (`noCardReturnedWords`) behind the row's i.
3. **Not signed** (`roundCloseCheck`'s own words): `Robin Vale's card isn't signed yet. It can still be signed afterwards.`
4. **Play not finished**: matches out, then nines the close halves, the server's sentences unchanged; or `Nobody has played a hole in {R} yet. …` alone.
5. **Contests with no winner** (`stakesGoBack`), last, with `You can still name a winner afterwards.`

Then one question line, once: `Close {R} anyway?`

| Case | Dock while the row is open |
|---|---|
| No unsaved typing | Cancel · **Close {R} anyway** |
| Unsaved typing | Cancel · **Save them first** (filled; saves, or goes to the first unsaved card), and in the row a text press `Close without them` |
| The answer changed while she read | the row is redrawn with the new sentence; calm line over it: `This changed while you were reading. Look again.` |

After the close: what the server `said` (the cut, the draw, a lone flight) at the top of the card by `room.say`, calm.

## 6. The words, one table (UX Writer signs)

| Key | Words | Tone |
|---|---|---|
| title | Check cards & close / Check matches & close / Scoring window | |
| band | To settle · Waiting · Ready · Closed · Open · Final | |
| state, cards | `{n} of {m} cards returned.` + `{k} to come.` / `1 result is disputed.` | calm |
| line, disputed | Disputed: waits on a ruling (as main) | caution icon, calm |
| line, none | No card yet (as main) | calm |
| line, writing | 7 holes in, not signed yet (as main; "approved" where staff approve) | calm |
| line, match | Not finished | calm |
| no-card row, open | `Enter Blake Moor's card` (link) · `Withdrew` then `Yes, Blake Moor withdrew` · note `Out of the rest of the event too.` · `WITHDREW_WORDS` behind i | calm |
| withdraw shut | `fieldDoors().withdraw`, with a lock, in the open row | locked |
| dock, waiting | Waiting for 2 cards. / Waiting for 1 match. | calm, clock |
| dock, ready | Next: close {R}. The public board will then read Final. | calm |
| buttons | Close {R} · Close {R} and make the cut · Close {R} without them · Close {R} now · Close {R} anyway · Reopen {R} · Save them first · Close without them · Open {name}'s card | |
| question | section 5 | **neither alert nor status**: a group that takes the focus |
| changed while reading | This changed while you were reading. Look again. | **calm**, `role="status"` (rule 6: nothing went wrong) |
| closed elsewhere | no sentence: the card is redrawn Closed, which is what she asked for | calm |
| refused: dispute, the cut, an earlier round first, nobody in a flight, completed, busy | the server's sentence, unchanged, with its link | **alert**: she pressed and it did not happen |
| Withdrew refused | the server's sentence | **alert** |
| not saved (no answer) | `Not closed yet. Keep this page open.` + Try again | **alert**; "Closed" only when the server answered |
| reopened | `{R} is open again. Players can enter scores.` | calm |
| Home's links | Check cards & close {R} | |

**For the UX Writer to settle, one each:** "close" against "finish" (the tick, M22-c's "Finish without them" and the cut's
"Finish the round and make the cut anyway?" say finish; the section, Home and the server's question say close; I use close);
"cards in" against "cards returned"; "Reopen" as the name of the untick.

## 7. Two desks, and typing not saved

- **The other desk closes while she has the list open.** Her next press on a line opens the card, which says its own closed
  sentence. Her press on Close succeeds and the card redraws Closed. No alert, no sentence. The page redraws on every answer.
- **The other desk settles, withdraws or signs while she reads the question:** decision 8; the calm line; her press not applied.
- **The other desk reopens after she closed:** the card is drawn as stored on her next visit; nothing is pushed.
- **Typing not saved** is the first part of the same row (section 5), read by `unsavedTypingFor` (K5 R4), so `NotSavedYet`'s
  line and the question cannot disagree. It is asked for Reopen too? No: reopening loses nothing.

## 8. What the builder must not do

- No tick, no second filled button, no grey Close, no dialog, no `RoundCloseAsk` box as well as the row.
- No state, order, count or sentence worked out in `CheckCards.tsx`: all from `check-cards.ts`. The six-line cap is the screen's.
- No colour in the component; `--color-*` only. `min-width: 0` on the name column and both 1280 columns.
- Never "Closed" or "Saved" before the server answered. Never drop the open question on a refusal.
- No new server action, no new argument to `setRoundClosed`, no change to what a close, a cut or a withdrawal does.
- Do not send `confirmUnsigned = true` for a sentence she was not shown.
- Do not list returned cards, and do not write "Full list" of 60 open by default.
- Do not fix the dock over the tab bar on Score entry. Do not put the word "card" on a match round.
- Do not draw the room for a casual round, a hand-scored format or a round not under way.

## 9. Presses, 24-player medal, two cards missing (from the open Score entry page, phone)

| Job | Today (tick, `scoreEntry` on) | This design |
|---|---|---|
| Close over two players with **no card** | 1 (tick). Nothing is asked at the press: by the rule's comment, only a card holding scores is "unsigned" | **2** (Close without them, Close anyway). One more, and it buys the names said at the press |
| Close over two cards **with holes in, not signed** | 2 (tick, Close anyway) | **2** |
| Mark both **Withdrew**, then close | 5 (2 x Withdrew + Yes, tick) | **7** (2 x open line + Withdrew + Yes, Close). Two more: Withdrew moved behind the line so the list stays one press a line |
| Every card in | 1 | **1** |

Counted from the code and this design, not walked.

## 10. Not seen, not checked

- **Nothing drawn.** No state of this room exists as a picture. The first rendered walk is owed at C2's head, 393, 1280, 320.
- **A golf question, not mine:** today a player with no card at all is not named at the press (only in a standing paragraph).
  Section 5 part 2 names them. It is a question on this device, not a server rule, but the Golf Product Lead should say yes.
- Not read: `tournament-facts.ts` (where `unsigned` is filled; the path in the ruling is not on main under that name),
  `RoundDeadlineControl`, `CutReadyCard`'s body, `strokeCutJudged`, `console-merges.ts:67/:280`, how Score entry opens one
  player's card or one match (the line's link is the builder's to name), Score entry's own save bar on a phone (decision 1
  rests on it existing), `room.css` measures beyond the dock, C1's file (not on main yet).
- Not checked: whether `Dock` with an open row that is not dirty lets another line open (read as yes from `held`); whether
  a redraw after another desk's close needs more than the action's refresh; contrast and sizes; the press counts on a device.
- Sides' rounds are outside the four states (section 4): a decision for C1 and Golf.

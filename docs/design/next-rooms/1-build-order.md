## 8. Build-ready order

### S5, Tee times and draw
| Slice | What | Files | h |
|---|---|---|---|
| T1 first | The sheet's true state, one pure rule, and its words | new `src/lib/domain/sheet-state.ts` and test; replaces the three words at `foursomes/page.tsx:761` and `:787` | 3 |
| T2 | The room: band, state line, Dock; `/foursomes` into `DOCKED_ROOMS` | `teetimes/TeeTimesScreen.tsx`, new `teetimes/teetimes.css`, `shell-here.ts:32`, `the-frame-says-it-once.test.tsx` | 5 |
| T3 | Stroke rounds: one Draw button, methods under Change | `FoursomeMaker.tsx`, `foursomes/page.tsx:740-800` | 5 |
| T4 | Matches, league week, cup lineup, knockout in the same card | `foursomes/page.tsx:580-700`, `LeagueDraw.tsx`, `TheDraw.tsx` | 5 |
| T5 | Proof: page object, specs on both faces, 320, guide | `e2e/console/teeTimes.ts`, `src/lib/guide/redesign/tee-times.ts`, `tee-times-screen.render.test.tsx` | 8 |

**T1's hard cases** (rows written by somebody else first):
- not drawn; saved and not shown; shown; a draft saved over a shown sheet (`startedGroupsRefusal`, `tee-sheet-change.ts:156`);
- play on: a group started by the clock and one started by a card in before its time (`shownSheetStays`, `:172`);
- a shotgun and a split start, where "first off" is not one group;
- "today" asked of the club (`club-clock.ts`), with `E2E_TZ` a day apart;
- a player entered or withdrawn after the draw (`SheetDriftCard`); a cut made after the sheet;
- a round of matches, a league week and a cup session, which have no groups;
- three rounds: the state is of the round asked, not the first unstarted one;
- one answer: the same words as Home's Times line (`publish-lines.ts` on `whome`) and What's next, in every state.

### S8, Check cards and close
| Slice | What | Files | h |
|---|---|---|---|
| C1 first | One pure rule: the state (waiting, to settle, ready, closed), the ordered list (disputed, no card, holes in and not signed), the button's words | new `src/lib/domain/check-cards.ts` and test, over `missing-cards.ts`, `cards-returned.ts`, `closing-words.ts`, `roundCloseCheck` | 3 |
| C2 | The control | new `src/components/entry/CheckCards.tsx`; `CloseThisRound.tsx` hands it its facts; the window behind a Customise line | 5 |
| C3 | The mount, and the other presses become links | `entry/page.tsx:268-345`, `:403`; `RoundReadyCard.tsx`, `CutReadyCard.tsx`, `CutOutOfStepCard.tsx`; `closing-a-round-is-mounted-once.test.tsx` | 4 |
| C4 | Proof and `scoreEntry` on | `e2e/console/scoreEntry.ts`, the 33 spec files that close a round, `console-merges.ts:67`, guide | 6 |

**C1's hard cases:**
- a round of matches counts matches, by `matchIsDone`, never `resolveMatch(...).complete` (`entry/page.tsx:327-333`);
- a card with holes in and not signed, and one flagged after it was certified;
- a player withdrawn, and one marked out for the week only (`MARKED_OUT_WORDS`);
- a round with a cut: only the players through are owed a card (`strokeCutField`, `entry/page.tsx:303`);
- a league round held by the next round's day (`held`, `:314`);
- closing over a back nine not played, and over contests with no winner named: the one question must stay one (`setRoundClosed`'s `confirmUnsigned`);
- the next round already under way with a card missing (`RoundReadyCard`'s `missing`);
- a completed tournament: the control is shut and says why (`lockedBecause`);
- a casual round and a hand-scored format: no control at all;
- two desks: one closes while the other has the list open;
- typing on this device not saved (K5's M22-c): asked before the close, in the same place.

**C4 is not only a look.** `scoreEntry` going on also moves the door that approves a reported knockout result (`console-merges.ts:282`) and what `entry/page.tsx:1807` opens. Read both before it.

## 9. Not checked

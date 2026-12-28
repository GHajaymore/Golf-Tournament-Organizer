# Golf rulings 28 Dec (d): groups by hand before opening

Golf Product Lead (an AI role), judging also as a golf professional would. Reading and git only, main 0a0f222e5; nothing run, no screen seen.
Answers `brief-m1-by-hand-rules-2026-12-28.md` section 6, `design-tee-times-2026-12-28.md` (decisions 7, 9, 11 and the opponents line) and `size-k7-k8-2026-12-28.md` parts 5 and 10.
Every sentence for a screen is offered to the UX Writer. Names are invented.

## 1. DECIDED: rulings 1 and 3 of 8 Dec stand, for every way of drawing. The launch as built changes.

**Ruling.** No sheet is shown to players while anybody in the round's field has no group: at the publishing save, at the flag door, and at the launch. The launch itself is never refused: the event goes live, that round's sheet stays saved and unsent, and the dialog says so before the press. The refusal is NOT narrowed to sheets with a hand mark or an empty group.

**Why.**
- Ajay's words are "no publish while anyone is unplaced". Sending the sheet at the launch and naming who is missing is a publish with somebody unplaced. The built launch is the thing that differs from his words, not the ruling.
- Golf: a start sheet is the Committee's notice of each player's starting time, and a player must start at the time the Committee set (Rule 5.3a). An entered player with no time on a sheet that has gone out has been given nothing to keep. That is true however the sheet was drawn, so one rule, not two.
- Two rules (asked only of a by-hand sheet) would give the secretary two answers to one press.

**The three cases weighed.**
| Case | What she meets | Stopped on the day? |
|---|---|---|
| Entry approved on the morning, sheet already shown | Nothing new. The sheet stays shown; the drift line and Put in a group, as today (`PlaceInGroup`, mounted for any saved sheet: `foursomes/page.tsx:458-467`) | No |
| Late entry into a drawn sheet not yet shown | Publish refused with the count and the way out; one press each in Put in a group, then publish | No: one press per player |
| Whole roster pressed in after a draw (#1925) | Publish refused with the count; Draw again is one press and nobody has been told a time | No |
| The launch with any of these | Event goes live; that sheet is not sent; said before the press, with the names `launch-shell.ts` already reads | No: the launch is never refused |

**Words.**
- The refusal, until T6: "3 players have no group. Put each in a group, or draw the sheet again." One player: "1 player has no group. Put them in a group, or draw the sheet again." T6 changes the ending when Fill exists. The PE's default is adopted.
- Every group full and one player left: today's sentence stays ("Every group is full. Re-draw the sheet to make room."). It is true and safe on a sheet nobody has seen.
- The launch dialog, before the press: "Round 1's tee times are not sent yet: 3 players have no group." then the names, as it lists them today.
- After the launch the one-answer places all say "Place 3 players on the tee sheet".

**Acceptance (M1 rows 9, 11, 18 stand as written).** Added:
- 11b: the dialog shows the sentence and the names BEFORE the press; nothing in it says that sheet goes.
- 18b: after the refusal, placing each player through Put in a group makes the same publish ok with no draw again.
- 9b: a shown sheet with one unplaced late entry is never hidden and never refused by a single day-of press.
- Budgets: the first-event journey does not move (no unplaced player in it).

## 2. DECIDED: four at most, at every door, a side included. Ruling 4's "one side of five fills an empty group" is withdrawn.

**Ruling.** Main's rule stands. M1 builds no exception, `groupSizeRefusal` is not taught what a side is, and `roomFor` has NO sentence for a side of five. The rest of ruling 4 stands (a side is never split; two opposing sides go in groups next to each other).

**Why.**
- No format on main lets a side be more than four: every `maxSideSize` in `src/lib/formats.ts` is 4 (lines 286, 298, 398, 435) and no format declares a `sideSize` above 4. A sentence for a state the app cannot make is untrue words.
- Golf: I know of no Rule that fixes the size of a group; it is the Committee's choice, and four is the normal most for pace. I am not sure of a Rule number for it, so I cite none. The Golf Professional's ruling of 8 Dec (four at most) is the golf fact and I adopt it.
- A five-ball scramble side is real at charity days. It is a format change (side size, allowance, card), not a tee-sheet exception. After opening, as its own item.

**If a stored side of more than four is ever met** (old data; not searched for): Fill leaves it unplaced and the screen says "This side has 5 players. A group takes four at most. Take one out of the side on Teams." The side is not split and the publish refusal's count includes them, so it is never silent.

**Acceptance.** Matrix invariant 5 goes back to "no group exceeds four", with no exception. The sweep keeps a match of two fours and drops the single side of five. The design's section 5 and 6.3 lose "A side of 5 goes out as one group."

## 3. DECIDED: no. On a sheet players were never shown, the clock starts nobody; only a card does.

**Ruling.** `clockStartsAGroup(shown)` returns `shown`. A group on an unshown sheet is started only by a card in from one of its players. An empty group is never started. Row 16 is switched on as "not locked".

**Why.**
- Golf: a starting time is one the Committee has set and the players have been given (Rule 5.3a turns on it). A time nobody was told is not a starting time, so its passing is evidence of nothing. A card in is evidence that play began.
- Product: at 8:05 the secretary is finishing the draft at the desk. With "yes" the 8:00 group is shut, she cannot mend it, and the first thing players hear is a time five minutes gone.
- It only loosens: a club that never makes groups by hand loses no protection it uses, because its sheet is shown before the morning.

**What it does not cover, said plainly.** A club that printed the draft and pinned it up has told players on paper and the app cannot know. A card in still locks that group; until then she can move it. Accepted.

**One caution for T6 (a screen, not M1).** Publishing a sheet whose first time has passed at the club says, in the confirm: "8:00 has already passed. Players will be told a time that has gone." A caution, never a refusal: the Committee may be sending groups off as they come.

**Acceptance.** Row 16: unshown, 8:00 has players, 8:05 at the club, no card: not locked, a player can be moved out and in. Row 16b: the same with one card in: locked with "has a card in". Row 16c: the moment it is shown at 8:05 the 8:00 group reads as teed off. Row 17 as written.

## 4. DECIDED: decision 7 confirmed; decision 9's words confirmed; a casual round stays out; opponents apart is a caution.

**Decision 7, confirmed.** By hand edits only a sheet players cannot see. A shown sheet keeps today's four day-of presses and gains nothing. Why: a shown sheet may not hold an unplaced player (ruling 1), so Take out and a part fill cannot be saved there; and a player who has been told a time is moved, not removed. This is inside Ajay's words: by hand is how the sheet is made. Condition: on a shown sheet no by-hand control is drawn shut; it is simply not there.
Acceptance: shown sheet: no Add players, no Take out, no Clear all, no Fill; Put in a group, Move to, Replace, Withdraw present.

**Decision 9, confirmed, with one spelling.** Calm, `role="status"`, in the dock, the sheet redrawn as stored, her ticks kept where the player is still unplaced. The sentence is main's own: "The sheet changed while you were choosing. Look again and choose." With it, when a ticked player was placed elsewhere: "Sam Reed is already in 8:20." No new sentence is written for two desks.
Finding for the Principal Engineer, not mine to cure: that sentence is typed six times in `src/app/actions/tee-sheet.ts` (lines 142, 435, 509, 560, 652, 773). `baseSavedAt` on `saveTeeSheet` would make a seventh. One constant.
Acceptance: two desks, the second Put is not applied, the line is a status and not an alert, ticks still unplaced stay ticked, one more press places them.

**Decision 11, confirmed: a casual round is not in this room before opening.** It has no committee sheet to show a field and is in no slice. Condition: nothing in the new room, Home or What's next sends a casual round's organizer to "Tee times & draw". Its path was not read by the designer or by me.

**Opposing sides not in groups next to each other: a caution, not nothing, never a refusal, and no door asks it.** Why: opponents who go out half an hour apart cannot see each other's play, and a slip of the thumb does that easily; but the Committee may do it on purpose, so it never blocks. It is last in the order of problem lines.
Words: "The Blues play the Whites, but their groups (8:00 and 8:30) are not next to each other. Move one so they go out together."
A contradiction in the design for the builder to settle before writing it: section 3.2 shuts By hand where the pairing is the draw, and 6.3 offers a match of more than four by hand. `opponentsApartLine` returns null wherever the round has no opposing sides in separate groups; if no round on main can reach it with By hand offered, the function ships with its unit rows and the sentence is never drawn. The builder says which in the hand-back.

## 5. DECIDED: N9's words on Wed 30 Dec, checked again Thu 14 Jan; the plan stands on deleting old screens after opening.

**N9.** The words are written Wed 30 Dec by a fresh helper, one file in N, each row with the sentence now, the true sentence and where it is said. They are read again against K8's head on Thu 14 Jan, because S3 replaces Entries and S5 the tee sheet, and a sentence on a screen that is gone needs no words. Fri 15 Jan holds.
Cured on main already: **none confirmed.** Still there: "Your session expired" (`actions/tournament.ts:6902`, `play-ended.ts:7`; whether either is the swept casual round's line I did not trace). Not found by a search of `src`: "Every active member is already in" and "Every round keeps the card"; the sort may paraphrase them, so that is not proof of a cure. The other rows were not searched.

**Old screens: the plan stands.** The pull request that switches a room on does NOT delete the old screen; deletion is S10, after opening. This changes my ruling of 10 Dec that `console-merges.ts:9-10` quotes.
Why: the switch-on round is the one most likely to run twice (59 of 167 older specs red on three rooms), and it runs alone. Deleting six old screens in it adds their unit tests and every spec's old-face branch to that one change, and takes away the way back if a room must go off again in the first weeks. What I ruled for on 10 Dec was that no person ever meets two versions. That is kept by conditions, not by deleting:
1. Once a room is on, no person reaches the old screen by any link, menu or address.
2. No fault is cured in an old screen after its room is on; it is cured in the new one only.
3. K7-on corrects the comment at `console-merges.ts:9-10` in the same change.
4. S10 is on the launch list with an owner and a day, so the old files cannot stay by forgetting.
Acceptance: with a key on, the old address answers with the new room (a browser row per room); `console-merges.test.ts:80` is edited by the first switch-on; a guard lists the old files S10 owes.

## Not checked
- Nothing run. `domain/publish-to-players.ts`, `showSheet` and the launch dialog as drawn were not read; `launch-shell.ts` lines 46 to 62 only.
- Whether Put in a group is drawn for an unshown sheet on the new room (read on the old `foursomes/page.tsx` only).
- Whether a stored team of more than four can exist by a route other than the format's range (`actions/teams.ts:946` seen, not read).
- Whether any round on main has opposing sides of more than four in all with By hand offered.
- The casual round's path. Rule 6 in `golf-rulings-2026-12-28c.md` was not reopened.
- N9: eleven of its rows not searched. Rule numbers: only 5.3a is cited; none for group size.

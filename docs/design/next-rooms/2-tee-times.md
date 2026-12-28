# Design: Tee times & draw (S5), with groups made by hand (UI/UX Lead, 28 Dec 2026)

**Read, not drawn.** Code on main `0a0f222e5`, the kit on `wframe` 8efbe8c44 and `whome` (its head today is `eae19ba78`, not the
b043bc462 the brief names), the rulings of 8 Dec, my spec of 14 Dec (text only), Golf's rule 6 (`golf-rulings-2026-12-28c.md`).
The browser was not opened. Nothing here has been seen on a screen: section 9. Words are offered to the UX Writer; none is final
until they sign. Names below are invented. New screens moved today: 1 (S5, from no design to designed).

## 1. Decisions

| # | Decided | Why, in a line |
|---|---|---|
| 1 | **One RoomCard, one Dock, in the kit.** Band (round, state word), the state line, then Groups, then Unplaced (only when there are any), then Customise, then Paper. `draw-sections.ts` keeps its five keys; they become the order inside one card, not five folds. | She looks for a time and a name; everything else is behind one press. |
| 2 | **The dock never draws a shut Publish.** While anybody has no group, the line says the job in the one-answer words and the filled button is the next act: **Add players to 8:10**. | A dead button is a dead end for a thumb; the kit already never draws a button that refuses. This replaces the PE's "shut with `unplacedRefusal`" (4.3) for the BUTTON only; the sentence stays for the server and for Home. |
| 3 | **One Draw button.** The method is a line under it with Change. Draw again is quiet, never filled, and never offered by an entry or a withdrawal. | A re-draw after players were told moves everybody; a late entry needs one place, not a new sheet. |
| 4 | **The state is one sentence that starts with Home's Times line, word for word** (`publishLines` `timesSaid`), then says who can see it. | One answer. Home and this room cannot disagree if the first half is the same string. |
| 5 | **By hand: every press saves; no Save draft button.** One save waits at a time and it carries the whole sheet. | One thing fewer to forget outdoors (my ruling 5 of 14 Dec, now needed from M1: list in section 7). |
| 6 | **The picker stays open and walks to the next group.** After "Put 4 players in 8:00" it shows 8:10, search empty, the four gone from the list. | This is the sixty-name answer: 15 groups are 15 x (4 ticks + 1 press) with the picker opened once. |
| 7 | **By hand edits only a sheet players cannot see.** On a shown sheet the room offers today's day-of presses (Put in a group, Move to, Replace, Withdraw) and nothing new. | Ruling 1 refuses every publishing save while anybody is unplaced, so Take out and a part fill cannot be saved on a shown sheet. No rule changes. |
| 8 | **Fill needs no question; it has Take it back.** | Nothing is shown to players by a fill, and one press undoes it. A two-step button costs a press every time for a risk that is not there. |
| 9 | **Changed elsewhere is calm** (`role="status"`), in the dock, the sheet redrawn as stored, her ticks kept where they still can be. Refusals about her own press are alerts only when something she expected did not happen and she could miss it. | Golf's rule 6. |
| 10 | **Which way leads.** Coarse pointer: from the group (groups first, the picker from the bottom). Fine pointer with hover: both at once, the Unplaced list is the picker, always open on the right. Both ways on both; CSS `pointer`/`hover`, never the user agent. | The job is done at a desk the night before or on a phone at the first tee. |
| 11 | **Casual round: not in this room.** It stays on today's screen and `drawSections` keeps `built: false`. | It is in no slice and I did not read its path. Golf Product Lead says if it must be in before opening. |
| 12 | **Slices:** T1 to T5 stay as cut. M1 starts today beside T1. By hand's screen is a sixth slice, **T6**, after T3. T2 builds the Group line, the Person tick and the Picker, because T6 needs them and T4 uses the Group line. | No slice is recut; one is added. |

## 2. The room, drawn in words

### 393 (the phone leads from the group)

```
[band]  Tee times & draw            Round 1 v      NOT SHOWN
[state] Round 1, from 8:00 AM, every 10 minutes.
        Saved. Players can't see it yet.
[find]  ( Find a player                            )        <- only with 7 groups or more
[line]  1 player has no tee time.            Put in a group  <- the one problem line, when there is one
------------------------------------------------------------
 8:00     Avery Park          12.4
 1st      Jamie Heath          8.1
          Robin Vale          21.0
          Sam Reed            15.2                       >
------------------------------------------------------------
 8:10     Add players                                    >   <- an empty group is a press, 54 high
 1st      4 places
------------------------------------------------------------
 ...
 + Add a group at 10:30
------------------------------------------------------------
 Unplaced · 56                                               <- heading; rows are Person lines, "Put in a group" on each
 ...
------------------------------------------------------------
 Times, group size and how players are drawn             v   <- Customise
 Paper        Print the tee sheet                        >
============================================================
[dock]  Next: place 56 players on the tee sheet.
        [ Add players to 8:10 ]            (filled, full width, 52 high)
          Fill the rest at random          (the dock's `second`, text press, 44 high)
[tab bar]
```

- The eye: the state sentence, then the first group with room, then the button that names it.
- A group is one line of the card: time 17/700 tabular on the left with the tee or hole under it, names one a line, the
  handicap right-aligned. The whole line is the press that opens it. Left column 64 wide; names take the rest with `min-width: 0`.
- Groups that have started sink to the end of the list under one heading "Started · 3", as the matrix case (b) orders them.

### 1280 (both ways at once)

```
[band]  Tee times & draw      Round 1 | Round 2      NOT SHOWN
[state] one line
+---------------------------------------------+---------------------------+
| Groups (two columns of group lines)         | Unplaced · 56             |
|  8:00 1st  Park, Heath, Vale, Reed          | ( Find a player )         |
|  8:10 1st  Add players  <- chosen: ring     | [ ] Blake Moor     9.3    |
|  ...                                        | [ ] Casey Lund    18.0    |
|                                             | ... scrolls, sticky       |
+---------------------------------------------+---------------------------+
| Times, group size and how players are drawn v      Paper: Print         |
+-------------------------------------------------------------------------+
[dock in the card's foot]  Next: place 56 players…   Fill the rest at random   [ Put 2 players in 8:10 ]
```

- Pressing a group chooses it ("Adding to 8:10" in the list's head); ticks go to the chosen group. The same Picker part, not a
  second control: at a desk it is drawn in place, on a phone from the bottom.
- Two tees at 1280: the 1st tee's groups in the left column, the 10th's in the right, the same times side by side.

### 320 (must work)

- The same as 393. The handicap drops under the name. The dock's two presses stack. The picker is the full screen.
- Nothing sideways. Every press 44 by 44.

## 3. The Draw button, and the state

### 3.1 The dock, by state (stroke round; `{R}` is `publishTimesAct`'s round)

| State | Band | State line | Dock line | Filled button | Second |
|---|---|---|---|---|---|
| Nobody confirmed | Not drawn | Round 1: no tee times yet. | Next: add your players, or open entries. | **Go to Entries** | none |
| Not drawn | Not drawn | Round 1: no tee times yet. | Next: draw the groups. | **Draw the groups** | none |
| Drawn on screen, never saved | New draw | This draw is not saved. | Players see nothing until you publish. | before launch **Publish to players**; after **Publish {R}'s tee times** | Save without showing |
| Saved, not shown | Not shown | {Times line}. Saved. Players can't see it yet. | Players see nothing until you publish. | the same | Draw again |
| Shown | Shown | {Times line}. Players can see it. | the event's next job | the event's next press, or none | none |
| New draw over a shown sheet | New draw | Players still have the sheet from 8:00 AM. This draw is new and not saved. | {n} players' times would change. | **Publish {R}'s tee times** | Keep the sheet they have |
| Play is on | In play | {Times line}. 3 of 15 groups have started. | the event's next job | the event's next press | none |
| Play is on, sheet not shown | Not shown | {Times line}. Saved. Players can't see it yet. | the same as Saved, not shown | the same | none (no Draw again once a card is in) |
| Shotgun | as above | Round 1, shotgun at 8:30 AM. … | | | |
| Completed | Final | {Times line}. | `COMPLETED_TEE_SHEET` as a locked state, way out "Reopen it on the dashboard" | none | none |

- **Under the button, always, one line:** `How   Random · groups of 4 · from 8:00 AM, every 10 minutes   Change`. Change opens the
  row: who plays with whom (a `Choice`, across 2: Random · standard, Balanced handicap, Balanced skill, Seeded, By position, By
  hand), groups of, first tee, every, one tee / two tees / shotgun. Its Save is **Draw the groups** again with those answers.
- **After an entry:** the button does not change to a draw. The problem line says `driftSentence` and its press is **Put in a
  group** (shown sheet) or the dock becomes **Add players to {time}** (sheet not shown). **After a withdrawal:** today's short-group
  line, no button of its own. Draw again stays where it was.
- The publish press keeps today's question ("Publish the tee sheet", the count of notices off) as the app's own confirm. Nothing
  about what a draw or a publish does changes.
- "Three rounds": the band's Picks choose the round; every word above is of the round chosen.

### 3.2 Every kind of round, the same card

| Round | The body's lines | Draw button | By hand | Times |
|---|---|---|---|---|
| Stroke round | Group lines | Draw the groups | offered | the state line |
| Matches (the pairing is the draw) | Group lines, each a match: "Park v Heath" | today's words ("Generate matches", "Draw Round 2's matches") | shown shut, `GROUPS_NOTE` under it | as stroke |
| Played in sides | Group lines, a side on one line: "Park & Heath" | Draw the groups | offered, whole sides | as stroke |
| League week | Meeting head, then Duel lines | Draw this week (rd02a section 5) | not offered | one row: "Tee times  None: players arrange the week"  Change; a saved sheet shows Group lines under the meetings |
| Cup session | Duel lines of the lineup | Name the lineup / Announce lineup (rd02a section 6) | not offered | as league: only where the club saved a sheet |
| Knockout | Tie lines; the tree from 700 wide | none where it is seeded | not offered | no Times line at all (as `publishLines` leaves it out); state: "The draw is made. Players can't see it yet." |
| Two tees | Group lines; the label is "8:00" over "1st" or "10th"; ordered by time, 1st before 10th | as stroke | offered | "…from 8:00 AM, every 10 minutes, two tees" only if `timesSaid` already says so; else unchanged |
| Shotgun | Group lines; the label is "Hole 1", "Hole 1B", no time on the line | as stroke | offered; she puts people on holes | "shotgun at 8:30 AM" |
| Casual | not in this room (decision 11) | | | |

## 4. Moving one player, finding a player, printing (phone)

- **Move one player.** Press the group. It opens as the card's one open row: each player a Person line with **Move to…** (a native
  select: "8:20 · 1st tee · 3 players", a full or started group listed shut with its reason) and, on a sheet not shown, **Take
  out**; then **Send off earlier**, **Send off later**. Dock: **Save the 8:10 group**, Cancel. This is today's `moveInTeeSheet`
  batch, one save. In sides and matches the Person lines show `SIDES_NOTE` / `GROUPS_NOTE` once and only the group presses.
- **Find a player.** One box, first under the state line, shown from 7 groups. It finds placed and unplaced. A placed player:
  the list scrolls to their group and the name is marked (weight and an arrow, not colour alone). An unplaced player: their Person
  line with **Put in a group**. No result: "Nobody called 'smi' is in Round 1." It is today's `FindAPlayer`, kept.
- **Printing.** The last line of the card: `Paper   Print the tee sheet`. Never in the dock, never filled. With players unplaced:
  the line under it says "56 players have no group yet. The print shows the groups made so far." (needs the print reader checked:
  section 7, no. 9).

## 5. Refusals and "changed elsewhere": where each stands

| Sentence (as on main unless marked NEW) | Where | Tone |
|---|---|---|
| "The sheet changed while you were choosing. Look again and choose." | the dock, over the button; the sheet is redrawn as stored; the picker stays open with the ticks that are still unplaced | **calm**, `role="status"` (rule 6) |
| NEW, with it when a ticked player was placed at the other desk: "Sam Reed is already in 8:20." | under the picker's head | calm |
| `unplacedRefusal(n)`: "3 players have no group. Place them or press Fill the rest." | never on a button here. It is what the server says to a publish, and what Home's refused box says, with the way out **Go to Tee times & draw** | alert only if the server says it after a press (two desks) |
| "8:10 is full. Choose a group with room." (`placeInGroup`) | under the picker's head; the tick is not made | calm (nothing was lost) |
| NEW "8:10 has 1 place. Park & Heath need 2." | the same | calm |
| NEW "A side of 5 goes out as one group. Choose an empty group." | the same | calm |
| "They are already in Group 3. To move them, re-draw the sheet." | on a shown sheet's Put in a group. **Fault in the words:** Move to exists; the sentence should end "Use Move to." UX Writer. | calm |
| `startedGroupsRefusal`, `shownSheetStays`, `scoredSheetStaysOut` | the dock's refused state, with its way out | **alert**: she pressed and it did not happen |
| "Group 3 teed off at 8:20 AM. The Committee decides if a late arrival may join." (`teedOffCaution`) | under the chosen group in Put in a group, before the press | calm caution, a warning icon and words |
| `teeSheetWarnWords` ("Players were already sent their times. 4 players' times changed. …") | the dock line after the save | calm, `status` |
| Short group ("8:40 goes out as a two.") | the one problem line, first on the card | calm |
| Opposing sides not in groups next to each other (ruling 4) NEW "The Blues and the Whites play each other, but 8:00 and 8:30 are not next to each other." | the problem line | calm, never a block |
| Pairing request split (today's kept / split line) | under the groups, as today | calm |
| "That is too many changes at once. Save, then carry on." | the dock | alert |
| No signal on a save NEW "Not saved yet. Keep this page open." + **Try again** | the dock; the groups stay as she made them, marked "Not saved" in the band | **alert**, and "Saved" is said only when the server answered (N7) |
| `COMPLETED_TEE_SHEET` | a locked RoomState in place of the dock's press | locked, not alert |

One problem line at a time, first on the card (rd02a rule 2). If two stand, the order is: not saved, players with no tee time,
a single alone, a short group, opponents apart.

## 6. Groups made by hand, whole

### 6.1 The walk, sixty names at 393

1. **Choosing it.** How › Change › **By hand** in the Choice, last, never the standard. Note under it when chosen: "You place
   the players you care about. Fill the rest deals the others at random." The order control is not drawn. Save reads **Make
   empty groups**. With a draw already saved it reads **Place by hand from this sheet** and nobody moves.
   Leaving By hand for another method: the button turns to the two-step **This replaces the 9 players you placed. Draw anyway**.
2. **Empty.** 15 group lines, each "8:00 · 1st · 4 places" with **Add players**. No Unplaced list is drawn on a phone above 12
   unplaced: only its heading "Unplaced · 60" with **Show all 60**. Dock: "Next: place 60 players on the tee sheet." /
   **Add players to 8:00** / second **Fill the rest at random**.
   Nothing is saved until the first Put: leaving now leaves the round Not drawn.
3. **The picker** (from the bottom, full height; the list scrolls, the head and the foot never do):

```
 8:00 · 1st tee                 0 of 4          Done
 [ Group: 8:00 · 1st tee  v ]                    <- native select, every group; full and started ones listed shut
 ( Find a player                  )              <- keeps the keyboard; clears after each tick
 --------------------------------------------
 [ ] Avery Park           12.4
 [ ] Blake Moor            9.3
 [x] Casey Lund           18.0   Asked to play with Sam Reed
 [ ] Sam Reed             15.2   Asked to play with Casey Lund    <- rises to first once Casey is ticked
 ...
 --------------------------------------------
 [ Put 1 player in 8:00 ]                        <- filled; "Put 4 players in 8:00"; with no tick: off, "Tick players for 8:00"
```

   - Rows are Person ticks, 54 high, the whole row the press. Order: as Entries lists them; a requested partner first once
     their partner is ticked or already in the group.
   - A fifth tick is not made and the head says "8:00 is full. Untick somebody to change who goes." The rows are never disabled:
     a disabled row tells a thumb nothing.
   - Typing two or three letters, one tick, the box clears: about four touches a player without scrolling sixty rows.
   - **After Put the picker does not close.** The head becomes the next group with room, "8:10 · 1st tee · 0 of 4", the list is
     shorter by four, and a line says "Saved. 56 to place." Done (or the last player placed) closes it.
4. **Part done.** Dock: "Next: place 52 players on the tee sheet." / **Add players to 8:20** / **Fill the rest at random**.
5. **Fill.** One press. Then the dock line: "52 players dealt into 13 groups. **Take it back**". If groups were short the same
   press adds them first ("…and 2 groups added at 10:30 and 10:40"). After a fill the second press becomes **Reshuffle the
   rest** (re-deals only those not placed by hand).
6. **Done** (0 unplaced). Dock: "Players see nothing until you publish." / **Publish to players** or **Publish {R}'s tee
   times**. Empty groups are dropped at publish and the dock says so before the press: "2 empty groups will be removed."
7. **Clear all** lives in Customise, last, a two-step in place: **Clear all** then **Take all 34 players out of their groups**.
   Started groups stay whole.

**Presses.** One four seated, fill, publish (from the open room): Add players, 4 ticks, Put, Done, Fill, Publish, confirm = **10**
(budget 10; 9 if Done is not needed because she presses outside). All sixty by hand: 1 + 15 x 5 + Done + Publish + confirm =
**79**. Twelve by hand: 1 + 15 + 3 = **19** (budget 22).

### 6.2 Every state of the by-hand sheet

| State | What she sees | Dock |
|---|---|---|
| Loading | four blank ruled lines (`RoomState loading`), "Getting the tee sheet" for a screen reader | none |
| Empty groups, nothing saved | 6.1 step 2 | Add players to 8:00 |
| Saving a Put | the names are in the group at once, the band says "Saving…" | the button stays live: the next Put waits behind this save, one waiting at most |
| Saved | band "Not shown"; line "Saved. 56 to place." | next group |
| Not saved (no signal) | band "Not saved"; the groups as she made them | alert + **Try again**; Add players still works and joins the same waiting save |
| Changed at another desk | the stored sheet, redrawn | calm line (section 5); her ticks kept |
| A group full | no Add players on it; "Full" is not written on each line. Its press opens it for Move to and Take out | |
| All groups full, people left | Unplaced heading shows the count | **Add a group at 10:30** is the filled button |
| A group started (card in, or shown and its time come) | under "Started · n", a lock and the sentence once; no Add, no Take out | |
| Shown sheet, late entry | problem line "1 player has no tee time." **Put in a group** (today's select, `placeInTeeGroup`); no picker, no Take out, no Clear all, no Fill unless it leaves nobody unplaced | the event's next job |
| Shown sheet, withdrawal | the name leaves the group (`teeSheetAsPlayed`), short-group line | unchanged |
| Completed | locked | none |

### 6.3 The hard cases

| Case | Answer |
|---|---|
| **Sixty names, one thumb** | The picker opened once, search that clears itself, the button names the group, the walk to the next group. No drag, and nothing that blocks one later: a group line and a Person line are whole elements with no nested press inside the name. |
| **Late entry, sheet not shown** | Unplaced becomes 1; every one-answer place says "Place 1 player on the tee sheet"; dock **Add players to {first group with room}**. |
| **Late entry, sheet shown** | Stays shown (ruling 1, "what stays"). Problem line and Put in a group. A whole-sheet save is not offered while they are unplaced, so the refusal cannot be met here. |
| **Withdrawal** | A hand-placed player who withdraws leaves their place; the `byHand` mark goes with them (the parser drops ids not on the sheet only if they are not in a group: see 7, no. 6). Short-group line; no re-draw is suggested. |
| **A full group** | Section 5. In the picker's Group select it is listed shut: "8:00 · 1st tee · full". |
| **A side of two** | The list offers sides ("Park & Heath · 2 players"); the counter counts players ("2 of 4"); a side that does not fit is not ticked and the head says why. |
| **A side of four** | Fills a group in one tick; the button reads **Put 1 side in 8:00**. |
| **A side of five** | Only into an empty group; sentence in section 5. |
| **A match of more than four** | Each side is a row, marked "plays the Whites". By hand anywhere; the calm problem line if they are not next to each other. |
| **Two desks at once** | Each Put carries the `savedAt` it saw. The second desk's press is not applied, the sheet is redrawn, the calm sentence stands, her ticks that are still unplaced stay ticked, and one more press places them. Never silent, never an alert. |
| **Placed after play began** | The sheet is shown by then (`shownSheetStays`), so it is Put in a group with `teedOffCaution` under a group that has gone. A by-hand draft still not shown on the morning: see 7, no. 7; I need Golf's word. |
| **Pairing request** | Marked, never applied, never a block; the split line under the groups reads the by-hand sheet. |

## 7. What M1, as designed on 8 Dec, gives and lacks

**M1 already gives (build beside the screen from today):** `byHand` and its parser · `validateTeeSheet(…, "draft" | "publish")` ·
`unplacedRefusal(n)` · `teeSheetJobOf` (the dock line and Home) · `emptyGroupsFor` (one tee, two tees, shotgun) · `placeUnit` ·
`takeOut` · `fillTheRest` (fewest first; a side whole; opposing sides in groups next to each other) · `reshuffle` · `clearAll` ·
`groupsShort` · `sideSplitRefusal` · `unitsOffered` · an empty slot is never "teed off" (1.5) · `undrawnOn` for the count.

**M1 lacks. One list:**

1. **`baseSavedAt` on `saveTeeSheet`.** The PE put it in M2 (seam 2). Every press saves, so it is needed with the rules, and
   its refusal is the calm sentence already at `tee-sheet.ts:142`. Callers: `FoursomeMaker.tsx`, the Publish box's `draw.save()`.
2. **The next group with room**, one pure function (`nextGroupWithRoom(sheet, world)`: earliest unlocked group with a place,
   else null). The dock's button, the picker's first group and the walk after a Put must be one answer.
3. **Room for a unit**, one function (`roomFor(sheet, group, unit, world)` returning ok or the sentence): "8:10 is full…", "8:10
   has 1 place. Park & Heath need 2.", "A side of 5 goes out as one group…". `placeUnit` is said to refuse a locked target only.
4. **A pure `addGroup(sheet, style, opts)`**: the next slot's time, hole and half as `startSlots` would give it. `groupsShort`
   counts them; nothing makes one.
5. **Take the fill back**: `reshuffle`'s first half on its own (everybody not `byHand` and not started goes back to Unplaced).
6. **A withdrawn player's `byHand` mark.** Their id stays in the group (`teeSheetAsPlayed` hides it), so the parser keeps the
   mark. The "9" in "This replaces the 9 players you placed" must count the field only. One line in M1, one unit case.
7. **A ruling, then a rule: a sheet nobody was shown, on the morning.** `slotLocks` locks a group whose time has come whether or
   not players ever saw the sheet, so a draft finished at 8:05 has its 8:00 group shut and "teed off". For Golf Product Lead and
   Golf Pro: is a group on an unshown sheet started by the clock, or only by a card? Until ruled, the screen says the lock's own words.
8. **The line for opposing sides apart** (ruling 4 names it; no function holds it).
9. **The draft print with empty groups and people unplaced** (`print-kit.ts`, not verified by the PE either): skip empty
   groups and say the count, or refuse in words. One of the two, decided in M1.
10. **The request mark for the picker**: `unitsOffered` gives units only. Either it carries `askedWith`, or the PE says the
    screen joins it from the pairing requests; I do not want the order ("partner first") written in the component.

Not lacking, said so nobody builds it: no new server action, no per-player door for a draft, no stored "mode", no confirm on Fill.

## 8. What the builder must not do

- No second filled button, and no shut Publish in the dock. No "Save draft".
- No colour written in a component; `--color-*` only. `min-width: 0` on every grid and flex child (the name column first).
- No rule in the screen: which group is next, who fits, who is unplaced and the counts all come from M1. `useManualSheet` holds
  the draft and nothing else.
- Never say "Saved" before the server answered. Never drop her ticks on a refusal.
- No per-line "Full" or "Fixed" marks where one heading says it.
- No device sniffing: `@media (pointer: coarse)` and `(hover: hover) and (pointer: fine)`.
- Do not dock or restyle the casual round's screen. Do not change `draw-sections.ts`' keys, a payload, or what Draw, Save and
  Publish do.
- Do not put the picker inside `.c-card` (it clips a fixed part): the room draws it, as it draws its dialogs.
- Leave drag no control and no blocker (see 6.3, first row).
- The fixed tab bar: the dock sits above it; the picker's foot sits above the keyboard (`visualViewport`), and the last row is
  never under either.

## 9. Not seen, not checked

- **Nothing drawn.** No picture exists for any state in this file. The 46 pictures of 14 Dec were not reopened; I worked from
  their table. The first rendered walk is owed at T2's head and again at T6's.
- Not read: `room.css` and `card.css` measures; `FoursomeMaker`'s render past its controls; `TheDraw`, `LeagueDraw`, the cup
  lineup; `FindAPlayer`, `PrintDoor`, `SheetDriftCard` as drawn; the casual round's path; `print-kit.ts`; `sheetFacts`; the PE's
  sections 7 to 11 (the queue and drag).
- Not checked: whether the PE answered my ruling 5 (save on every press) after 14 Dec; whether `Dock`'s `second` on `whome` is on
  `wframe` too; how Entries orders names; the press counts (counted from this design, not walked); contrast and sizes at 320.
- The tests on `origin/claude/teesheet-by-hand` c2cc991ce are one file, `matrix-tee-sheet-on-the-day.test.ts`: the day's
  rules (clock, late entry, drift), **not** by hand. Held against main: case (g) "publishing a five-ball raises no problem" is
  stale (main has `groupSizeRefusal`), and the control "an empty group is refused in words" becomes publish-only under M1.
  M1's own hard cases are still to be written, by somebody who is not its builder.
- Words: every NEW sentence and every button name here is for the UX Writer; "shown" against the app's "published" is theirs to
  settle in one word, and T1 should not freeze its strings before they do.

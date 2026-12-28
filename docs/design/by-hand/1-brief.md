# Brief: M1, the rules for a tee sheet made by hand (no screen), 28 Dec 2026

Principal Engineer (an AI role). By reading and git only, on main 0a0f222e5. **Nothing run.** It stands on `pe-design-manual-tee-sheet-8dec.md` (D below), `gpl-manual-tee-sheet-8dec.md` and `gpl-rulings-manual-tee-sheet-8dec.md` (R below), in the QA folder, and answers section 7 of `design-tee-times-2026-12-28.md` (section 8 here). Where this brief and D differ, this brief is the later word. Paths are relative to the repository; line numbers are main's today.

Read `brief-common-2026-12-20.md` first. Hard cases are written FIRST by somebody other than the builder (STANDARDS t). `ready.sh` must say READY: a saved-data change and three doors.

## 0. In one screen

- **Scope:** a saved draft may hold empty groups and players with no group; a sheet shown to players may not. The parser keeps who was placed by hand. One pure file holds place, take out, fill the rest, reshuffle, clear, and what the screen will ask of them. No screen offers any of it.
- **No migration, no new server action.** One new key in the sheet's JSON; one new REQUIRED argument on `saveTeeSheet`.
- **Size: 23 helper-hours in 9 slices for the builder, 5 hours for the rows first.** One full round if `npm run qa:changed` does not list it as arithmetic (not run by me; D expected "core").
- **Release:** it cannot ride the pair (K2a with change A): the pair's head 27ffa595b edits `src/lib/services/publish-to-players.ts` and `src/lib/services/tournament-facts.ts`, both M1's. Build M1 on the pair's head. It rides K4-A's round only if its final head is green by Sat 2 Jan; otherwise the shared round of Mon 4 Jan with K7-a.
- **Three things D did not know, each changes the build:** there are now THREE doors that show a sheet, not two; the flag door must not run the whole validation; a group of five is now refused everywhere.
- **Three questions before the build** (section 6): two for Golf, one for the Golf Professional. The first decides what a club that never makes groups by hand will notice.

## 1. D against today's main

| D | Today | Verdict |
|---|---|---|
| 1.1 `validateTeeSheet(sheet, confirmedIds)`, one caller | `src/lib/domain/tee-sheet.ts:101`; one caller, `src/app/actions/tee-sheet.ts:245`. It now also asks the size (`groupSizeRefusal`, `:83`, `:105`) | Stands, moved |
| 1.2 third REQUIRED argument `"draft"` or `"publish"`; empty group asked at publish only; `unplacedRefusal(n)` | not built | Stands, with 1.4 below |
| 1.3 `saveTeeSheet` counts with `sheetFieldFor` | still its own count, confirmed less the cut (`actions/tee-sheet.ts:233-240`) | Stands. The league case still fails the old way |
| 1.3 `missedCut` added to `SheetField` | `sheetCutRefusal` now says it by name at save and publish (`src/lib/services/sheet-field.ts:38`; `actions/tee-sheet.ts:241`, `:321`) | **Falls.** Keep `sheetCutRefusal`; add nothing |
| 1.3 settle on a publishing save, then validate | `settleSheet` (`src/lib/domain/tee-sheet-moves.ts:216`) unchanged; its only caller is the move (`actions/tee-sheet.ts:553`) | Stands |
| 1.3 the write at "164-167"; F1 to come | F1 is built another way: ONE write, `showSheet` (`actions/tee-sheet.ts:126`), which answers `edge`. A draft goes through `hideSheet` (`:163`), under the Event lock | **Moved.** The settled JSON is handed to `showSheet`'s `data` (`:257`) |
| 1.4 the flag door validates the whole sheet | `setTeeSheetPublished` (`:300`) asks the cut and the size only, on purpose: "a draft that still stores a withdrawn player's id is publishable" (`:316-318`) | **Falls as written.** See 2.2 |
| 1.4 "two publish doors" | a third: `publishToPlayersNow` shows every saved sheet (`src/lib/services/publish-to-players.ts:92-97`), asking the cut and the size (`sheetRefusal`, `:140-151`) | **New.** See 2.3 |
| 1.5 an empty group has not begun | `slotLocks` still marks by the clock alone (`tee-sheet-moves.ts:44-64`) | Stands; and question 3 |
| 2 `byHand` on the sheet, kept honest by the parser | parser unchanged (`tee-sheet.ts:45-66`); it drops the key today | Stands |
| 3 `fillTheRest` and the rest of `tee-sheet-manual.ts` | not built; `placeInGroup` at `tee-sheet.ts:455`, `applyMove` at `tee-sheet-moves.ts:76`, `undrawnOn` at `tee-sheet.ts:442` | Stands, with the size rule below |
| R ruling 4: one side of more than four fills an empty group whole | a group of five is refused at save, at both publish doors and at the launch (`GROUP_MOST`, `tee-sheet.ts:75-92`; the Golf Pro's ruling of 8 Dec, `matrix-tee-sheet-on-the-day.test.ts:28`) | **Falls unless ruled again.** Question 2 |
| M2 seam 2: `baseSavedAt` in M2 | every press of the new screen saves (design-tee-times section 7.1) | **Moved into M1** (section 8, item 1) |
| 4 `teeSheetJobOf`, `nextSheet.unplaced` | the fact is still built twice and the two differ: `src/lib/services/whats-next.ts:221` has no `saved`, `src/lib/services/event-next.ts:160` has it | **T6's**, as D said of M2. M1 defines nothing here: a function nobody asks is a dead twin |
| 5.1 matrix cell | `matrix-tee-sheet-on-the-day.test.ts` IS on main (the tests of c2cc991ce); its calls at `:264-292` take two arguments | Stands; those calls gain the third |
| 5.3 the guard pin | `src/lib/__tests__/audit-guards.test.ts:1085` | Moved |

### The readers D marked "not verified", read now

| Reader | Verdict |
|---|---|
| `sheetFacts` (`src/lib/rounds-timeline.ts:40-55`) | **Safe.** It drops groups with nobody in them; a draft of empty groups only reads as no sheet. One unit row |
| `print-kit.ts` (`src/lib/services/print-kit.ts:457-511`) | **Safe for empty groups where read.** A draft is `"draft"` (`:459`); the group cards skip a group with no players (`:594-597`); the published papers read only a published sheet (`:511`, `:767`, `:831`), which is never part-built. Not read: lines 600 to 655 and 660 to 760 |
| `TeeSheetPrint.tsx` | Returns nothing with no groups (`:175`). How it draws one group with no players: **not read.** The builder reads it and adds a render row |

Readers that have come since 8 Dec (50 `parseTeeSheet` call sites now, 35 then; I did not read all 15 new ones, the builder lists them):

| Reader | What M1 means for it |
|---|---|
| `hideSheet` (`actions/tee-sheet.ts:163-187`): `shownSheetStays`, `startedGroupsRefusal` | A draft saved over a SHOWN sheet hides it and tells its players (`tellTakenBack`, `:264`); refused once a group has started. M1 changes none of it. For T6: the first Put on a shown sheet takes it back. Rows 13 and 14 pin today's answer |
| `startedGroupsRefusal` (`src/lib/domain/tee-sheet-change.ts:156`) | Keys a group by its players, time and hole. An empty group whose time has come would be "started" and have to be kept. 1.5 cures it; one row |
| `emptiedGroups` (`tee-sheet-moves.ts:196`) | Never removes a locked group. With 1.5 an empty group has no lock, so the settle removes it. One row |
| `launch-shell.ts:44-62` | Already names the entered players a sheet going out leaves with no time. It is the count the launch needs in 2.3: reuse it, write no second count |
| `tournament-facts.ts:538` | `teeSheetSaved` is true for a draft with everybody unplaced, so the launch would list it as going out. See 2.3 |
| `groupsLeftBehind` (`tee-sheet-change.ts:186`) | Published sheets only, groups of two or more: safe |
| The new Home's Times line (`whome` b043bc462, `src/lib/domain/publish-lines.ts:137-142`) | Reads the first group's time, players or none: it would say "Round 1, from 8:00 AM" of a sheet that will not go. Not on main. For the Home branch or T6, not M1; a finding to place |

## 2. What is built

### 2.1 Domain (new and changed)
- `src/lib/domain/tee-sheet.ts`: `byHand: string[]` on `TeeSheet` and in the parser (only ids that are in a group, no duplicate, `[]` for an old sheet); `validateTeeSheet(sheet, fieldIds, use)`; `unplacedRefusal(n)`, the one spelling; **`publishRefusal(sheet, fieldIds)`**: the unplaced sentence or null, and nothing else.
- `src/lib/domain/tee-sheet-moves.ts`: a group with no players is never marked started; and the clock's part of `slotLocks` is asked through one named predicate (question 3).
- `src/lib/domain/tee-sheet-manual.ts`, new, pure, `rng` REQUIRED: `fillTheRest`, `emptyGroupsFor`, `placeUnit`, `takeOut`, `reshuffle`, `clearAll`, `groupsShort`, `sideSplitRefusal`, `unitsOffered`, as D section 3 and R rulings 2 and 4; and section 8's `roomFor`, `nextGroupWithRoom`, `addGroup`, `takeBackFill`, `placedByHand`, `opponentsApartLine`.

### 2.2 The two tee-sheet doors (`src/app/actions/tee-sheet.ts`)
- `saveTeeSheet(stageId, sheet, publish, baseSavedAt)`: the field is `sheetFieldFor(...).ids`. Draft: `validateTeeSheet(clean, ids, "draft")`. Publishing: settle first (`published` is the state before this write), then `"publish"`. The side-split refusal where the round is played in sides. The settled JSON goes to `showSheet`. `baseSavedAt` as section 8, item 1.
- `setTeeSheetPublished`, on the edge to shown: settle, then `publishRefusal` only. NOT the whole validation: a stored id that has left the field must stay publishable (`:316-318`). When the settle removed a group, the settled JSON is written with the flag, on the stored string it was read from.
- `sameSheet` ignores `byHand` (D 2.2).

### 2.3 The third door, the launch
- `src/lib/services/publish-to-players.ts`: a saved sheet with anybody unplaced is not sent and never refuses the launch (R ruling 3). The rule's list of sheets (`sheetsThePressPublishes`, `src/lib/domain/publish-to-players.ts:72`) must leave it out, and the dialog must say so before the press, from `launch-shell.ts`'s names.
- How: one new REQUIRED fact on the round, the count of unplaced, read where `teeSheetSaved` is (`tournament-facts.ts:538`), only for a saved, unshown sheet (cost: D 4.2's guard). The builder reads `domain/publish-to-players.ts` whole before choosing the field's name.

### 2.4 Not done in M1
Any screen, hook or button. `teeSheetJobOf` and `nextSheet.unplaced`. The Times line on the new Home. Drag. Any change to the automatic draw.

## 3. Files, slices, who else holds them

| Slice | Files | h |
|---|---|---|
| 1 | `tee-sheet.ts`: `byHand`, parser, `validateTeeSheet(…, use)`, `unplacedRefusal`, `publishRefusal`; `tee-sheet.test.ts`; the two-argument calls in `matrix-tee-sheet-on-the-day.test.ts` | 2 |
| 2 | `tee-sheet-moves.ts` (1.5, the clock's predicate) and its test | 1 |
| 3 | `tee-sheet-manual.ts`, D's nine functions, and its unit file | 4 |
| 4 | section 8's six functions and their unit rows | 4 |
| 5 | the matrix cell (D 5.1, R's invariant 10) | 3 |
| 6 | `actions/tee-sheet.ts` (2.2 less `baseSavedAt`); `audit-guards.test.ts:1085` re-pinned on the guarantee | 3 |
| 7 | `baseSavedAt`: the door, and its two callers passing what they drew from (`FoursomeMaker.tsx`, the Publish box's save) | 2 |
| 8 | the launch (2.3): `publish-to-players.ts` (service and domain), `tournament-facts.ts`, `launch-shell.ts` | 3 |
| 9 | `docs/one-rule-one-place.md`, `docs/claude/what-the-tests-enforce.md`, guide and Help if section 6's answer changes what a person reads; the planted-fault list | 1 |

Also touched by others: `audit-guards.test.ts` by K4 8d21df89a, the frame 8efbe8c44 and Home b043bc462 (each its own block; append conflicts). `publish-to-players.ts` and `tournament-facts.ts` by the pair 27ffa595b: **build on the pair's head.** `FoursomeMaker.tsx` is S5's T3 and T6: slice 7 lands before T3 starts on it. `actions/tee-sheet.ts`, `tee-sheet.ts`, `tee-sheet-moves.ts`, `sheet-field.ts`: in none of those four heads. Open pull requests were not listed (no `gh` call).

Before the first push read `transactions-stay-on-their-own-connection.test.ts` (slices 6 and 7 hand values to a write inside `hideSheet`'s transaction) and `tee-sheet-writers-ask-the-rule.test.ts`.

## 4. Hard cases, rows first

Audit file `a-part-built-tee-sheet-is-not-shown.audit.test.ts`, fixture `zz-manual-sheet`, twelve invented players, found for clean-up by `organization.findMany({ where: { name: { startsWith: MARK`.

| # | Case | Expected |
|---|---|---|
| 1 | Draft, 9 placed, one empty group | ok; stored JSON keeps the empty group and `byHand` |
| 2 | The same, publishing | refused, exactly `unplacedRefusal(3)`; row byte-identical |
| 3 | `setTeeSheetPublished(true)` on that draft | the same sentence; row identical; no notice |
| 4 | All twelve placed, one empty group, publishing save | ok; the empty group gone, the others keep their own times; shown |
| 5 | The same through the flag door | ok; the settled JSON stored with the flag |
| 6 | League asking each week, two of twelve out; sheet of ten | publishes (the row that fails on the old count) |
| 7 | A round a cut was made into; sheet of those through | publishes; `stroke-cut-is-applied.audit.test.ts` stays green |
| 8 | Pairs; two partners in different groups | refused, draft and publish |
| 9 | Shown sheet; a thirteenth enters | stays shown; `placeInTeeGroup` places them; a whole publishing save before that is refused with `unplacedRefusal(1)` and the row stays shown (R ruling 1) |
| 10 | A stored id that has since withdrawn; flag door | publishes, as today (`:316-318`) |
| 11 | Launch with 9 of 12 placed | ok; event live; sheet not shown, byte-identical; no tee-time notice; the dialog named it before |
| 12 | Launch with all placed and one empty group | the sheet goes; whether the launch settles it or leaves the empty group is the builder's reading of 2.3: say which in the hand-back |
| 13 | A draft with empty groups saved over a SHOWN sheet, nobody started | hidden; its players told once, as today |
| 14 | The same once a group has started | refused with `shownSheetStays`'s sentence, as today |
| 15 | A draft finished on the morning: the 8:00 group is empty and 8:00 has passed at the club | not locked; a player can be placed in it; the settle removes it if still empty |
| 16 | The same with players in the 8:00 group, sheet never shown | as question 3 is ruled; the row is written both ways and one is switched on |
| 17 | Rows 15 and 16 with `E2E_TZ` a day apart | the club's day decides |
| 18 | The whole roster added in one press (#1925) after an automatic draw was saved | publish refused with the count; after a draw again it publishes |
| 19 | Two desks: desk B saves with the `savedAt` it drew from after desk A saved | B refused in the calm sentence; A's sheet stored whole; with the same `savedAt` it is taken |
| 20 | `baseSavedAt` "" with no sheet stored; "" with one stored; not a string | taken; refused; refused |
| 21 | A save landing between another save's read and its write (`lands-in-between.ts`) | the later one refused, never both taken |
| 22 | A player's session at each of the three doors | refused |
| 23 | `byHand` sent naming an id in no group, and one twice | stored without it, once |
| 24 | A sheet of 64 KB with `byHand` | the size refusal as today |

Unit and matrix: D 5.1's nine invariants, R's tenth, and: Fill never makes a group of five of the field; 13 players at size 4 give 4, 3, 3, 3; `roomFor`'s three sentences; `nextGroupWithRoom` skips a started and a full group; `addGroup` equals `startSlots` for one tee, two tees and a shotgun past the hole count; `takeBackFill` then `fillTheRest` equals `reshuffle` on one seed; `placedByHand` leaves out a withdrawn player; `sheetFacts` and the print with an empty group.

## 5. The fault list, to be written (`qa-breaks-m1-by-hand-2026-12-29.json`)

D 5.4's fifteen and R's sixteenth, re-aimed at today's lines, less number 5's `missedCut`. Added:
- the flag door runs the whole validation (row 10 goes red);
- the launch sends a part-built sheet (row 11);
- the launch refuses over one (row 11);
- the empty-group rule made in `markTeedOff` instead (a picker-order row goes red);
- Fill lets a fifth in (the size row);
- the draft path skips `hideSheet` (rows 13, 14);
- `baseSavedAt` compared before the lock, not under it (row 21); and not compared at all (row 19);
- `placeUnit` asks its own room, not `roomFor` (a source guard);
- the clock's predicate turned round (row 16).

Each "from" occurs once; audit files under "audit".

## 6. What must not change for a club that never makes groups by hand, and three questions

Must not change, each held by a row above or a test already on main: an automatic draw saves and publishes as today; the day's single presses (place, move, replace, withdraw) ask nothing new; a shown sheet stays shown; an old stored sheet reads as before (`byHand: []`); no notice is sent that is not sent today; the journeys' presses.

**What such a club WILL meet, and does not meet today:**
1. A publish is refused when the field grew after the draw (an entry approved, the whole roster added). Today it goes out and the drift banner names them. (R ruling 1)
2. At the launch that sheet is not sent. Today it is sent and the dialog names who has no time (`launch-shell.ts:44-62`). This was built after R's ruling 3, and the other way.
3. The league and cut counts become the screen's own (a caller sending somebody marked out is refused).
4. Two desks drawing one sheet: the second save is refused and says so. Today the last one silently wins.

**Question 1 (Golf Product Lead).** Do rulings 1 and 3 still stand over the launch as built? Default: yes. If no, the refusal is asked only of a sheet that holds a hand mark or an empty group, and rows 9, 11 and 18 change.
**And its words.** R's sentence ends "or press Fill the rest". No such button exists until T6. Default for M1: "3 players have no group. Put each in a group, or draw the sheet again." (both exist today); T6 changes it when Fill is there. UX Writer confirms.

**Question 2 (Golf Product Lead, with the Golf Professional).** A side of five. Main refuses five in a group at every door; R's ruling 4 lets one side of five fill an empty group, and the new design's `roomFor` has the sentence "A side of 5 goes out as one group". Default: main's rule; Fill leaves the side out and `roomFor` says why. If the side goes out whole, `groupSizeRefusal` needs to know a side, at four doors: that is its own change, not M1.

**Question 3 (Golf Professional). One question.** A tee sheet has been saved and never shown to players. Its 8:00 group has players in it, and it is now 8:05 on the round's day at the club. Has that group started?
- **Yes, the clock starts it** (today's code): the group is shut; its players, time and hole stay; the secretary moves the others and publishes.
- **No, only a card starts a group nobody was told about:** the group stays open until the sheet is shown or one of its players has a card in.
Built so either is one line: `slotLocks` is told `shown` (REQUIRED) and asks one exported predicate, `clockStartsAGroup(shown)`, in `tee-sheet-moves.ts`. It returns `true` today. "No" is `return shown`. Its callers (`slotLocksFor`, `actions/tee-sheet.ts`) pass the stored flag. An EMPTY group is never started under either answer.

## 7. Not checked

Nothing run. `showSheet`'s body (`actions/tee-sheet.ts:126-150`) and `domain/publish-to-players.ts` were not read whole. The 15 newer `parseTeeSheet` readers, `print-kit.ts` 600 to 760, `TeeSheetPrint` past line 175. Whether any audit fixture publishes fewer than its field (D risk 4). Whether `qa:changed` calls this arithmetic. Open pull requests. Of `design-tee-times-2026-12-28.md` only section 7 was read; its line `tee-sheet.ts:142` for the calm sentence was not opened. Where pairing requests are stored (item 10).

## 8. The ten things the Tee times design says M1 lacks

| # | Asked | Where | Why |
|---|---|---|---|
| 1 | `baseSavedAt` on `saveTeeSheet` | **M1**, slice 7 | Every press of T6 saves, so two desks is the screen's first fault, and it is a door: it belongs with the rules and their round. REQUIRED, compared under the lock the write takes (`hideSheet` has it; the builder reads `showSheet` for the shown path). It changes one thing for everybody (section 6, point 4), and that is a cure |
| 2 | `nextGroupWithRoom(sheet, world)` | **M1**, slice 4 | Pure; three places must give one answer |
| 3 | `roomFor(sheet, group, unit, world)` | **M1**, slice 4 | It is the rule `placeUnit` asks, not a second one: `placeUnit` calls it and returns its sentence. The side-of-five words wait for question 2 |
| 4 | `addGroup(sheet, style, opts)` | **M1**, slice 4 | Pure, from `startSlots`; `groupsShort` counts what it makes. D's risk 6 (a shotgun's letters past the hole count) is decided here: only the new group is lettered, unless the Golf Professional says otherwise |
| 5 | Take the fill back | **M1**, slice 4 | `takeBackFill`; `reshuffle` becomes it followed by `fillTheRest`, so there is no second copy |
| 6 | A withdrawn player's hand mark | **M1**, slice 4 | The parser cannot know the field, so the mark stays stored. `placedByHand(sheet, field)` is the count the warning says |
| 7 | An unshown sheet on the morning | **Question 3**; M1 builds the one line | Above |
| 8 | The line for opposing sides apart | **M1**, slice 4 | `opponentsApartLine(sheet, world)`: a sentence or null. A warning; no door asks it |
| 9 | The draft print with empty groups and people unplaced | **Decided: skipped and counted, never refused.** M1 holds the rows; T6 draws the line | A draft print is a working paper, and the group cards already skip an empty group (`print-kit.ts:594-597`). The count is `undrawnOn`. The line on the paper is a screen change, so T6. The builder reads `print-kit.ts` 600 to 760 first; if a paper there prints a blank card for an empty group, the cure is M1's |
| 10 | The request mark for the picker | **M1**, slice 4 | `unitsOffered(sheet, world, requests)` carries `askedWith` and the order, `requests` REQUIRED and `[]` where there are none, so the order is not in a component. The builder reads where requests are kept (not read by me) |

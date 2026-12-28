# Technical design: the Manual tee sheet (M1 in full, M2's seams, drag and drop)

Principal Engineer, 8 Dec 2026. Read-only design from main at `e74656071`. Binding product decision:
`gpl-manual-tee-sheet-8dec.md`. Nothing here was run; every claim cites the file and line it was read from.

## 0. Summary and decisions

| # | Decision |
| --- | --- |
| 1 | **No migration.** "Placed by hand" is one new key in the sheet's JSON (`Stage.teeSheet`, a `String`, `schema.prisma:2272`). |
| 2 | **No new server action in M1 or M2.** A Manual sheet is saved whole through the existing `saveTeeSheet`. The rule change is in `validateTeeSheet` and the two publish doors. |
| 3 | `validateTeeSheet` takes a third REQUIRED argument, `"draft"` or `"publish"`. A draft may hold empty groups and unplaced players. A publish refuses both. |
| 4 | The publish rule counts the field with `sheetFieldFor`, not `saveTeeSheet`'s private copy (`tee-sheet.ts:142-150`). Counted the old way, every weekly league publish would be refused. |
| 5 | One new domain file, `src/lib/domain/tee-sheet-manual.ts`. It composes the two existing rules (`placeInGroup`, `applyMove`) and copies neither. |
| 6 | "Who is unplaced" already exists: `undrawnOn` (`tee-sheet.ts:386`). M1 uses it and writes no twin. |
| 7 | The one answer is one function, `teeSheetJobOf`, fed by one new REQUIRED fact, `nextSheet.unplaced`. |
| 8 | **Drag and drop: not inside M2. It is M3, straight after M2, 3.25 person-days plus one round.** Both ways on every device, no setting; the device decides which leads (sections 8 and 11). |
| 9 | The GPL's queue on `actions/tee-sheet.ts` is partly out of date (section 7). The real order is #1405, F1, M1. S4 and #1437 do not edit the file. |

Four points need a ruling before the build (section 10): the publish rule on a re-publish, how Fill sizes groups,
what S4's launch does with a part-built sheet, and a side bigger than four.

## 1. The rule change: a draft may be part-built, a publish may not

### 1.1 Today

`src/lib/domain/tee-sheet.ts:75-95`, `validateTeeSheet(sheet, confirmedIds)`:

- line 79 refuses an empty group ("… has nobody in it.");
- lines 81-83 refuse a player outside the field;
- lines 85-87 refuse a player in two groups;
- line 93 refuses a sheet with no groups;
- nothing refuses an unplaced player.

It has **one production caller**: `saveTeeSheet`, `src/app/actions/tee-sheet.ts:154`, which runs it the same way for a
draft and a publish. Other references:

| Where | What it is |
| --- | --- |
| `src/app/actions/tee-sheet.ts:7` | the import |
| `src/app/actions/tee-sheet.ts:154` | the one call |
| `src/lib/__tests__/audit-guards.test.ts:1041` | a source guard pinning the expression `validateTeeSheet(clean, new Set` |
| `src/lib/__tests__/tee-sheet.test.ts:56, 61, 67, 72, 76` | five unit tests, two arguments each |
| `src/app/(app)/foursomes/page.tsx:427`, `src/lib/domain/tee-sheet.ts:196` | comments only |
| S4's design (`pe-design-s4-8dec.md`, the `publishNow` block) | a planned call inside the launch transaction, with `sheetFieldFor(...).ids` |

`setTeeSheetPublished(stageId, true)` (`tee-sheet.ts:202-250`) publishes the stored sheet and validates nothing. It
only checks a sheet exists (line 211). Today that is safe because nothing can store a part-built sheet. After M1 it
is the open door, so it gets the rule too.

### 1.2 The change in `domain/tee-sheet.ts`

```ts
export type SheetUse = "draft" | "publish";

export function validateTeeSheet(sheet: TeeSheet, fieldIds: ReadonlySet<string>, use: SheetUse): string[]
```

- `use` is REQUIRED, so every caller must say which it is.
- Lines 81-91 (outside the field, drawn twice) are unchanged for both uses.
- Line 93 (no groups at all) is unchanged for both uses.
- Line 79 (empty group) is asked only when `use === "publish"`.
- New, only when `use === "publish"`: `const n = undrawnOn(sheet, [...fieldIds]).length; if (n > 0) problems.unshift(unplacedRefusal(n))`.
  It goes first because the action returns `problems[0]`.
- New constant function beside it, the ONE spelling of the sentence, used by the server and by the shut button:

```ts
export function unplacedRefusal(n: number): string
// "3 players have no group. Place them or press Fill the rest."   (n === 1: "1 player has no group. Place them or …")
```

Rename the second parameter `confirmedIds` to `fieldIds`: it is the round's field, not the confirmed roster
(decision 4).

### 1.3 The change in `saveTeeSheet` (`actions/tee-sheet.ts:115-199`)

| Lines today | Change |
| --- | --- |
| 142-153 | Replace the private field (confirmed, then the cut) with `const sf = await sheetFieldFor(session.eventId, stageId)`. `sheetFieldFor` is already imported (line 9) and is documented as "the one answer" (`services/sheet-field.ts:8-18`). Keep the missed-the-cut sentence: add `missedCut: Set<string>` to `SheetField` (confirmed and in for the week, but outside the cut), computed where the cut is already applied (`sheet-field.ts:55-56`). The sentence at 151-153 then reads `sf.missedCut`. |
| 154-155 | When `publish` is true, first settle: `const settled = settleSheet(clean, sf.ids, {}, stage.teeSheetPublished)` (`tee-sheet-moves.ts:216`). This removes empty groups and keeps the times with the slots, the rule the moves follow. `published` is the state BEFORE this write, so a first publish renumbers and a re-publish keeps the printed names. Then `validateTeeSheet(sheetToStore, sf.ids, publish ? "publish" : "draft")`. |
| new, after 155 | Where the round is played in sides (`moveModeOf(stage) === "sides"`): `sideSplitRefusal(sheetToStore, await sidesOfRound(...))` from the new domain file. It refuses a sheet that puts two placed members of one side in different groups. `sidesOfRound` (line 775) is the same `sidesByMatch` the screen draws from (`foursomes/page.tsx:462`). This needs `type, format, holes, handicapAllowance, allowanceWeights` added to the select at line 126. |
| 158-162 | Unchanged. `startedGroupsRefusal` still holds every started group, so "Clear all leaves it whole" is enforced at the server too. |
| 164-167 | Stores the settled sheet. F1 will have changed this write (section 7). |

Why decision 4 matters, with the measurement: `saveTeeSheet`'s field is everyone confirmed, less a cut. The screen's
field is `sheetFieldFor` (`foursomes/page.tsx:207-208`), which also drops players marked out for a league week. A
league of twenty with fourteen in for the week draws fourteen. Counted against twenty, "6 players have no group"
would refuse every publish, permanently. The page's own comment at `foursomes/page.tsx:181-194` records the same
mistake made once already in the drift banner.

Behaviour that tightens: a caller who sends a player marked out for the week is now refused ("isn't in the confirmed
field"). The screen cannot send one, because it draws from the same field.

### 1.4 The change in `setTeeSheetPublished` (`actions/tee-sheet.ts:202-250`)

On the false-to-true edge only (`published && !stage.teeSheetPublished`):

1. parse the stored sheet, read `sheetFieldFor`, settle it (`settleSheet(sheet, ids, {}, false)`);
2. `validateTeeSheet(settled, ids, "publish")`, and return `problems[0]` when there is one;
3. write the settled JSON and the flag together, conditional on the stored `teeSheet` string being the one read
   (compare-and-set, as `placeInTeeGroup` does at lines 311-315) and on F1's `teeSheetPublished: false`;
4. notify with the settled sheet.

Re-affirming a published sheet, and unpublishing, are unchanged.

### 1.5 One supporting rule: an empty slot has not begun

`slotLocks` (`tee-sheet-moves.ts:44-64`) locks a group once its time has come at the club, whoever is in it. No
stored sheet can hold a group with no ids today (`validateTeeSheet` line 79 and `settleSheet` both prevent it), so
this never mattered. A Manual draft finished on the morning would find its 8:00 empty group "teed off" and shut.
M1 adds one condition: a group with `playerIds.length === 0` is never marked teed off. Unit test in
`tee-sheet-moves` tests; no existing behaviour changes because no such group exists today.

### 1.6 Readers of a saved, unpublished sheet with empty groups

I read every `parseTeeSheet` caller outside tests (35 call sites). Verdict by reader:

| Reader | Reads an unpublished sheet? | Empty group safe? |
| --- | --- | --- |
| `dashboard/page.tsx:691`, `registration.ts:407`, `me/money/page.tsx:132`, `services/me.ts:470`, `group-keeping.ts:56,71`, `field-change.ts:59`, `tournament.ts:531,1201`, `group-cards.ts:36` | No, each asks `teeSheetPublished` first | Not reached |
| `pace.ts:55-56` | Yes | Yes, filters `playerIds.length > 0` |
| `GroupGames.tsx:114-118` | Yes | Yes, filters `length > 1` |
| `skins-pot.ts:308-310` | Yes | Yes, an empty group falls back to the whole field |
| `messaging.ts:225-229`, `expenses.ts:1444-1445`, `game-access.ts:186-190`, `side-games.ts:348`, `skins.ts:256`, `pot-audience.ts:36` | Yes | Yes, each looks a player or a name up; an empty group matches nobody |
| `foursomes/page.tsx:179, 488, 706`, `FoursomeMaker.tsx` | Yes | **M2's work.** `savedGroups` are drawn as cards; an empty one must draw as an empty group, not a blank row. |
| `stages/page.tsx:845` (`sheetFacts`) | Yes | **Not verified.** I did not read `sheetFacts`. The M1 builder reads it and adds a unit case with an empty group. |
| `print-kit.ts:444-446` | Yes, as `"draft"` | **Not verified past line 462.** A draft print with empty groups and unplaced players must either skip empty groups or be refused in words. M1 builder reads `print-kit.ts` and `TeeSheetPrint`; #1495 is open on the print's twin, so coordinate. |
| `tournament-facts.ts:469` | Yes | Safe, but note: a draft with everybody unplaced counts as `teeSheetSaved: true`. That is what lets the one answer speak (section 4). |

## 2. The data shape, and no migration

### 2.1 What is stored

`TeeSheet` (`domain/tee-sheet.ts:24-30`) gains one key:

```ts
export interface TeeSheet {
  savedAt: string;
  startType: string;
  groups: TeeSheetGroup[];
  /** Ids the organizer put in their group by hand (Manual). Fill and Reshuffle never move them. [] on a drawn sheet. */
  byHand: string[];
}
```

- **Per player, at the sheet's level, not per group.** `applyMove` rebuilds groups with `{ ...sheet, groups }`
  (`tee-sheet-moves.ts:102-109, 128-137`), so a sheet-level list survives every existing move with no edit to that
  file. A per-group list would need every move to carry it across.
- **It survives Fill** because Fill returns `{ ...sheet, groups }` and never writes `byHand`.
- **It survives a re-draw into Manual** because M2 starts from the saved sheet (which carries it), not from empty.
- **It does not survive a re-draw by an automatic rule**, and should not: `FoursomeMaker.persist`
  (`FoursomeMaker.tsx:339-351`) builds a new sheet, and the parser gives it `byHand: []`. The two-step button warns
  first ("This replaces the 9 players you placed"); the 9 is `byHand.length`.
- The Unplaced list is **never stored**. It is `undrawnOn(sheet, field)`: derived, so it cannot go stale against the
  field.

### 2.2 The parser is where it is kept honest

`parseTeeSheet` (`tee-sheet.ts:45-66`) builds the object key by key and drops everything else. So today a `byHand`
sent by a caller, or stored, is silently lost. M1 changes the parser:

```ts
byHand: [...new Set((Array.isArray(raw.byHand) ? raw.byHand : []).filter((id) => typeof id === "string" && placed.has(id)))]
```

where `placed` is every id in a group. So `byHand` can never name somebody who is not on the sheet, can never hold a
duplicate, and an old stored sheet (no key) reads as `[]`. The type is non-optional, so the eight hand-built sheets
in tests and `matrix.test.ts:4419` need the key added; tsc finds each.

Size: an id is about 25 characters; 150 players add about 4 KB against the 64 KB cap (`tee-sheet.ts:105`).

`sameSheet` (`tee-sheet.ts:123`) deliberately ignores `byHand`: it answers "do the same people go off at the same
time", and a mark is not a fact a player acts on.

### 2.3 Migration

**None.** No column, no table, no index. `Stage.teeSheet` is `String @default("")` (`schema.prisma:2272`) and is read
as a unit. The newest migration folder is `A055_round_handicap_records_its_par`; nothing here takes `A056`. There is
no SQL to read. Old rows need no backfill because the parser's default is the correct reading of them.

## 3. Fill the rest at random: one pure function

New file `src/lib/domain/tee-sheet-manual.ts`. Pure: no prisma, no clock, no `Math.random`.

```ts
export interface ManualWorld {
  /** The round's field (`sheetFieldFor(...).ids`). */
  field: ReadonlySet<string>;
  /** Who moves together. One id each in an individual round; the round's sides (`sidesByMatch`) where partners play together. */
  units: readonly (readonly string[])[];
  /** The chosen group size, 2 to 4. */
  size: number;
  /** Slots that have begun (`slotLocks`). */
  locks: SlotLocks;
}

export function fillTheRest(sheet: TeeSheet, world: ManualWorld, rng: () => number): { sheet: TeeSheet; left: string[] }
```

`rng` is REQUIRED (the screen's seeded generator, `FoursomeMaker.tsx:209-215`), so the same seed deals the same sheet
and the test is exact.

The algorithm:

1. Trim each unit to the field. Take the units with nobody placed. A unit with one partner already placed is not
   dealt: its unplaced members join the partner's group if there is room, else they go to `left`. Fill never makes a
   split.
2. Shuffle those units (Fisher-Yates on `rng`, the shuffle `FoursomeMaker.tsx:237-243` uses).
3. For each unit, choose the open group with the **fewest players in the field**, earliest on a tie, where
   `count + unit.length <= size`. An empty group takes a whole unit whatever its size, as `groupBySides` does
   (`draw.ts:219-231`). A locked slot is never chosen.
4. Append the unit's ids to that group. Nothing else is written: no id is removed from any group, no group's name,
   time, hole or half is touched, `byHand` is returned as it came.
5. A unit with no group that fits goes to `left`.

What that guarantees, by construction:

- **Never moves a hand-placed player.** It never moves anybody: it only appends ids that were in no group.
- **Never splits a side or a pair.** A unit is appended whole to one group, or not at all.
- **Group sizes.** No group is filled past the chosen size. By hand a group may still go to `GROUP_MOST`
  (`tee-sheet.ts:301`).
- **Shotgun and two tees.** Fill does not make or change slots. The empty groups come from `startSlots`
  (`draw.ts:338`), so the holes, times and halves are the ones the automatic draw gives.

Why "fewest first" and not strictly "earliest first": 13 players in four groups of four, dealt earliest first, gives
4, 4, 4, 1. The automatic draw gives 4, 3, 3, 3 (`flightSizes`, `grouping.ts:106-110`). A lone player on the last tee
is the worst outcome on the sheet. Fewest-first gives 4, 3, 3, 3 and still breaks ties to the earliest group. This
refines the GPL's "earliest group first"; it is point 2 in section 10.

The rest of the file (all pure, all returning `{ ok: true, sheet } | { ok: false, says }` like `applyMove`):

| Function | What it does | Built from |
| --- | --- | --- |
| `emptyGroupsFor(units, others, size, style, opts)` | The empty sheet: as many groups as the automatic draw would make, each with its hole and time | `groupBySides` / `flightSizes` for the count, `startSlots` for the slots. No new arithmetic. |
| `placeUnit(sheet, ids, toGroup, world)` | THE one place (section 8). Unplaced ids go in; placed ids move. Marks them `byHand`. | `placeInGroup` (`tee-sheet.ts:399`) for the unplaced, `applyMove` (`tee-sheet-moves.ts:76`) for the placed. Refuses on a locked target. |
| `takeOut(sheet, ids, world)` | Back to Unplaced; removes the `byHand` mark | refuses a locked slot with the lock's own sentence |
| `reshuffle(sheet, world, rng)` | Takes out everybody who is not `byHand` and not in a locked slot, then `fillTheRest` | the two above |
| `clearAll(sheet, world)` | Empties every unlocked group; `byHand` keeps only ids in locked groups | |
| `groupsShort(sheet, world)` | How many more groups the unplaced need at the chosen size (0 normally) | M2's Fill press adds that many slots, then fills, so one press reaches 0 unplaced |
| `sideSplitRefusal(sheet, units)` | The sentence when two placed members of a unit are in different groups, else null | used by `saveTeeSheet` (1.3) |
| `unitsOffered(sheet, world)` | The Unplaced list as whole units ("6 sides, not 12 players") | |

Deliberately NOT done in M1: balanced fill, chasing pairing requests, any new server action, any screen.

## 4. The one answer: "Place N players on the tee sheet"

### 4.1 Today there are two copies of the words and two copies of the fact

| What | Where |
| --- | --- |
| The words "Publish the tee sheet" and "… tee sheet for … is not published" | `domain/needs-you-now.ts:587-589` AND `domain/event-next.ts:558` |
| The fact `nextSheet` | `services/whats-next.ts:182-185` AND `services/event-next.ts:138-141` |
| The type | `TournamentJobFacts.nextSheet`, `needs-you-now.ts:161` |

That is a finding on its own (two builders of one job). M2 must not add a third copy; it removes the second.

### 4.2 The one function

In `domain/tee-sheet.ts`, beside `unplacedRefusal`:

```ts
export type TeeSheetJob =
  | { key: "place"; action: string; text: string; unplaced: number }   // "Place 3 players on the tee sheet"
  | { key: "publish"; action: string; text: string; unplaced: 0 };     // "Publish the tee sheet"

export function teeSheetJobOf(s: { round: string; day: string; unplaced: number }): TeeSheetJob
```

- `unplaced > 0` gives `place`; `unplaced === 0` gives `publish`, word for word what both sites say today.
- The fact: `nextSheet.unplaced: number`, REQUIRED. It is 0 when no sheet is saved (so the first-event journey's
  words do not move, as the GPL ruled) and 0 when the sheet is published (a late entry after publication stays the
  drift banner's job, `foursomes/page.tsx:434-442`).
- The fact is built ONCE: one exported `nextSheetFactsOf(state, unplaced)` that both services call. The count is
  `undrawnOn(parseTeeSheet(next.teeSheet), [...(await sheetFieldFor(eventId, next.id)).ids]).length`.
- **Cost guard:** `sheetFieldFor` is two to four queries. The home lists every event at the club
  (`whats-next.ts:141-155`). So it is called only when the next round has a saved, unpublished sheet
  (`teeSheet.trim() && !teeSheetPublished`). Every other event costs nothing extra.

### 4.3 Who asks it

| Surface | Reads today | After M2 |
| --- | --- | --- |
| Home, What's next | `whatsNext`, `needs-you-now.ts:577-592` | `teeSheetJobOf` |
| Step bar's Now and its count; the Now press | `tournamentJob` / `event-next.ts:556-559` | `teeSheetJobOf`; the count is `job.unplaced` |
| Status card | `cardPressOf`, which reads the same job | no own change |
| The tee sheet's primary button | `FoursomeMaker`'s own "Save & publish" | `teeSheetJobOf` with the draft's live count; shut with `unplacedRefusal(n)` while `n > 0` |
| The server | none | `validateTeeSheet(…, "publish")`, the same `unplacedRefusal(n)` |

The sweep: extend the existing one-answer walk (`e2e/expect-tournament-says.ts`) with the Manual state, and add a
source guard that the two literal strings appear in exactly one file (read through `readSource`, with a planted
control). #1479 (the one-answer state sweep) is open and red on main; M2 adds its state there once it merges.

Not changed, said so it is not a surprise: the launch dialog's line "Round 1's tee sheet is saved but not published"
(`launch-check.ts:162-181`) stays. It is still true of a part-built draft. Giving it the count would add a fact to
`RoundFacts` in the state machine's core for one sentence.

## 5. Tests

### 5.1 The matrix cell (`src/lib/__tests__/matrix.test.ts`)

New `describe("a tee sheet built by hand, at every field size, group size, start and side size")`, placed after "a
shotgun, at every field size…" (line 4689).

Sweep: field 1, 2, 3, 4, 5, 6, 7, 8, 13, 16, 28 × size 2, 3, 4 × start tee, split, shotgun × holes 9, 18 × unit size
1, 2 (and 4, for a match's four) × hand-placed 0, one group, half the field, all × three seeds. A CONTROL test first
proves the sweep holds more than one group, a shotgun over the hole count, and a field with an odd side.

Invariants, each worked by a route the code does not take (counting ids in a flat list, never by calling the
functions under test):

1. **Placed exactly once after publish.** After `fillTheRest` (with `groupsShort` groups added) and a `"publish"`
   validation that returns `[]`: the multiset of ids across groups equals the field. Nobody twice, nobody missing,
   nobody from outside.
2. **At most once at every step.** After any mix of place, take out, fill, reshuffle and clear (a generated sequence
   from the seed), every id is in at most one group.
3. **No side split.** For every unit, the groups holding its members number at most one.
4. **Hand-placed preserved.** For every id in `byHand` before Fill or Reshuffle: same group index and same position
   in `playerIds` after. And `byHand` itself is unchanged.
5. **Sizes.** Fill never leaves a group above the chosen size unless the group is one whole unit; no operation
   leaves a group above `GROUP_MOST` unless it is one whole unit.
6. **Slots untouched.** Every group's name, time, start hole and half are identical before and after Fill,
   Reshuffle, Take out and Clear. And the empty sheet's slots equal `startSlots` for the same count (acceptance 7).
7. **Locked slots untouched.** A locked group's `playerIds` are identical after every operation.
8. **A draft is a draft.** `validateTeeSheet(sheet, field, "draft")` is `[]` for every reachable state;
   `"publish"` is `[]` exactly when nobody is unplaced and no group is empty.
9. **No lone player by Fill.** With no hand placement and a field of 5 or more, Fill leaves no group of one.

### 5.2 The audit test (real rows): `src/lib/__tests__/a-part-built-tee-sheet-is-not-published.audit.test.ts`

Fixture: a throwaway organization and event marked `zz-manual-sheet`, twelve invented players
(`zz-manual-sheet-p01@example.invalid` …), one stroke round, staff signed in with `signedInNow(user.id)`. Everything
deleted in a `finally`. Run under `vitest.audit.config.ts`.

Cases:

1. `saveTeeSheet(stage, sheet with 9 placed and one empty group, false)` is `{ ok: true }`; the stored JSON still has
   the empty group and `byHand`.
2. `saveTeeSheet(…same…, true)` is refused with exactly `unplacedRefusal(3)`; the row is byte-identical
   (`teeSheet` and `teeSheetPublished` read before and after).
3. `setTeeSheetPublished(stage, true)` on that stored draft is refused with the same sentence; row byte-identical;
   no notice sent.
4. All twelve placed, one empty group left, `saveTeeSheet(…, true)` is ok; the stored sheet has the empty group
   removed, the other groups keep their own times, and `teeSheetPublished` is true.
5. The same through `setTeeSheetPublished(stage, true)`: ok, empty group removed in the stored JSON.
6. **The league control.** Attendance asked each week, two of twelve marked out: a sheet of the ten publishes. This
   is the case that fails if the count is taken against the confirmed roster.
7. **The cut control.** A round a cut has been made into: a sheet of those who made it publishes (already half
   covered at `stroke-cut-is-applied.audit.test.ts:287-291`; keep that test green).
8. A round in pairs: a sheet with two partners in different groups is refused, draft and publish.
9. After publication, a thirteenth entry: the sheet stays published, `placeInTeeGroup` still places them, and
   nothing is refused.
10. Roles: a player's session is refused by both actions (already held by `requireStaffSession`; one assertion).

`tee-sheet-change.audit.test.ts:133-248` saves full sheets of the fixture's nine; they should stay green. If one
goes red, read it before touching it: it means the fixture's field and `sheetFieldFor` disagree, which is a finding.

### 5.3 Guards to extend, not work around

- `audit-guards.test.ts:1041` pins `validateTeeSheet(clean, new Set`. The expression will change. Pin the
  GUARANTEE instead: the action calls `validateTeeSheet` with a use, before `prisma.stage.update`, and
  `setTeeSheetPublished` calls it with `"publish"`.
- `tee-sheet-writers-ask-the-rule.test.ts`: no new writer, so no change; confirm it stays green.
- `tee-sheet.test.ts:56-76`: five calls gain the third argument; add the draft cases.

### 5.4 The mutations that must go red (commit first, then each one, then `git checkout -- <file>`)

| # | Mutation | Must fail |
| --- | --- | --- |
| 1 | `validateTeeSheet`: drop the unplaced check | audit 2 and 3; matrix 8 |
| 2 | `validateTeeSheet`: ask the empty group of a draft too | audit 1; matrix 8 |
| 3 | `validateTeeSheet`: do not ask the empty group at publish, and skip the settle | audit 4 |
| 4 | `setTeeSheetPublished`: remove the validation | audit 3 |
| 5 | `saveTeeSheet`: count against the confirmed roster, not `sheetFieldFor` | audit 6 |
| 6 | `fillTheRest`: deal ids one by one instead of by unit | matrix 3 |
| 7 | `fillTheRest`: shuffle everybody on the sheet, not only the unplaced | matrix 4 |
| 8 | `fillTheRest`: ignore `size` | matrix 5 |
| 9 | `fillTheRest`: ignore `locks` | matrix 7 |
| 10 | `fillTheRest`: earliest-first instead of fewest-first | matrix 9 |
| 11 | `reshuffle`: do not skip `byHand` | matrix 4 |
| 12 | `parseTeeSheet`: drop `byHand` | audit 1 (stored `byHand`); a parser unit test |
| 13 | `parseTeeSheet`: keep a `byHand` id that is in no group | parser unit test |
| 14 | `takeOut` / `clearAll`: ignore a lock | matrix 7 |
| 15 | `slotLocks`: mark an empty group teed off again | the 1.5 unit test |

A mutation that stays green means the theory of the defect is wrong before it means the harness is.

## 6. M1 and M2: what each PR holds

### M1 (ships alone; no screen offers Manual, so nothing a person sees changes)

| File | Change |
| --- | --- |
| `src/lib/domain/tee-sheet-manual.ts` | new (section 3) |
| `src/lib/domain/tee-sheet.ts` | `byHand`, the parser, `validateTeeSheet(…, use)`, `unplacedRefusal`, `teeSheetJobOf` (defined, not yet asked) |
| `src/lib/domain/tee-sheet-moves.ts` | 1.5 only |
| `src/lib/services/sheet-field.ts` | `missedCut` |
| `src/app/actions/tee-sheet.ts` | 1.3 and 1.4 |
| tests | the matrix cell, the audit file, `tee-sheet.test.ts`, `audit-guards.test.ts`, a unit file for the new domain file |
| `docs/one-rule-one-place.md`, `docs/claude/what-the-tests-enforce.md` | the new rule's row |

Tier: `npm run qa:changed` decides; I expect core (an action every tee sheet goes through). Help/docs: nothing to
change in M1, because no screen or press changes; the one new sentence can only be reached by a caller sending a
part-built sheet.

The only behaviour an existing user could meet in M1: a publish of an automatic draw is refused if the field grew
between the draw and the press (somebody approved in another tab). The sentence tells them what to do, and a
re-draw includes the newcomer. That is the rule working.

### M2's seams (what M1 leaves ready)

1. **The editor is client state over the domain file.** One hook, `useManualSheet(saved, world)`, holds the draft
   `TeeSheet` and exposes `place`, `takeOut`, `fill`, `reshuffle`, `clearAll`, `addGroup`. Each is the M1 function.
   The screen holds no rule.
2. **Saving is `saveTeeSheet`.** M2 adds one REQUIRED argument, `baseSavedAt: string` ("" when no sheet was seen),
   refused when the stored `savedAt` differs, with the sentence the moves use (`tee-sheet.ts:389`). Without it two
   desks building one sheet overwrite each other silently; a whole-sheet save has no compare-and-set today
   (line 164). Callers to update: `FoursomeMaker.tsx:352`, S4's `draw.save()`, and the two audit files in 5.2.
3. **The sixth choice** joins the `Pairing` list (`FoursomeMaker.tsx:39-50`); the order control is hidden while it
   is chosen; it is shut, with `GROUPS_NOTE`, where `moveModeOf` is `"groups"`.
4. **Reopening.** A saved, unpublished sheet with `undrawnOn > 0` or an empty group opens in the Manual editor.
   That is derived; no mode is stored.
5. **The one answer** is wired (section 4): `nextSheet.unplaced`, `nextSheetFactsOf`, the two word sites.
6. **Empty groups on screen**: the saved-sheet cards, `sheetFacts`, the draft print (1.6).
7. `e2e/manual-tee-sheet.spec.ts` (phone and computer, as the secretary) with its line in
   `scripts/qa/spec-durations.json` and its area in `scripts/qa/specs-by-area.mjs`; two rows in
   `e2e/journey-budgets.ts`; the guide step in `src/lib/guide-steps.ts`. Player's Help: nothing to change.

## 7. The queue on `src/app/actions/tee-sheet.ts`

Checked 8 Dec against GitHub and `origin/main`:

| Item | State | Lines of `tee-sheet.ts` |
| --- | --- | --- |
| **#1405** (B59 N1, draft) | open | one hunk, `@@ -577,7 +577,8`, inside `replaceInTeeSheet` (the guest's figure). Nowhere near M1. |
| **F1** (one push per first publish) | no branch on origin yet; specified in `pe-design-s4-8dec.md` | `saveTeeSheet` 164-167 and 175-194; `setTeeSheetPublished` 214-217 and 222-244. The flag flips conditionally and the notice is sent only when one row changed. |
| **#1437** | **merged** (inside train-18). Its file list does not include `tee-sheet.ts`. | none. It is not in the queue. |
| **S4** | designed, not built | none: its design says "`tee-sheet.ts`: #1405, then F1. S4 does not edit it." It READS `validateTeeSheet` inside `publishNow`. |
| **M1** | this design | 7 (imports), 126 (select), 142-155, new lines after 155, 164-167, 211-217 |

**Order: #1405, then F1, then M1, then S4, then M2.**

- #1405 and M1 do not overlap. Either may go first; #1405 is older, so it goes first.
- **F1 before M1.** They edit the same two writes (164-167 and 214-217). F1 is a defect fix and S4's hard
  prerequisite, so it is not held for a feature. M1 rebases onto it: F1's conditional flag write stays, and M1 adds
  the settled JSON to the same `updateMany` and the stored-string condition beside F1's.
- **M1 before S4** is new, and it matters. S4's `publishNow` calls `validateTeeSheet(sheet, fieldIds)`. If S4 is
  built first it is built on the two-argument form and then broken by M1. With M1 first, S4 calls
  `validateTeeSheet(sheet, ids, "publish")` and gets the unplaced rule in the third door for free. If S4 does land
  first, M1 owns the one-line change in `publish.ts` and S4's audit case.
- If F1 has not started by Mon 21 Dec, M1 is built anyway and F1 rebases; the overlap is two `updateMany` calls.
- **M2** stays behind S4, as the GPL ruled: it writes on the renamed press and S4's 12-press journey.

Other files M1 touches and who else holds them: `matrix.test.ts` is also in #1537, #1503 and #1493 (each adds its
own `describe`; an append conflict, resolved by hand). `sheet-field.ts`, `tee-sheet.ts` (domain) and
`tee-sheet-moves.ts` are in no open PR. M2's `whats-next.ts` is in #1401 (B32, another region).

## 8. Drag and drop (the owner's addition, 8 Dec): the seam, the cost, the decision

### 8.1 The seam: one place, four callers

`placeUnit(sheet, ids, toGroup, world)` in `tee-sheet-manual.ts` is the ONE rule for "put this player, or this side,
in that group". It holds no rule of its own:

- ids in no group go through `placeInGroup` (field, already drawn, group on the sheet, full);
- ids already in a group go through `applyMove` (`kind: "player"` or `"side"`: locks both ways, room, field);
- it refuses a locked target, and marks the ids `byHand`.

In M2 the hook exposes one function, `place(ids, toGroup)`, and every control calls it:

| Control | Call |
| --- | --- |
| Tick-list, Done | `place(unit, group)` for each ticked unit, in the order ticked |
| "Put in a group" on an Unplaced row | `place(unit, chosenGroup)` |
| "Move to…" on a placed player | `place(unit, chosenGroup)` |
| Drag, on drop (M3) | `place(unit, groupUnderThePointer)` |

A guard test holds it: in `FoursomeMaker.tsx` and the Manual components, `placeUnit` is reached only through the
hook, and neither `placeInGroup` nor `applyMove` is called for a Manual draft (read through `readSource`, with a
planted control). So drag is a fourth way to make a call that already exists. It adds no rule, no sentence and no
server change, and a refusal on drop is the same sentence the select shows.

The two day-of actions on a saved sheet outside Manual (`placeInTeeGroup`, `moveInTeeSheet`) stay as they are; they
already replay `placeInGroup` and `applyMove`, the same two rules.

### 8.2 The cost

What exists: `FlightBoard.tsx:243-250, 407-409` uses the browser's own drag events with a select beside it because,
as its comment at line 432 says, that drag does not work on a touch screen. There is no drag library in
`package.json`. So nothing can be reused for the phone.

What "drag on the tee sheet, phone and computer, press-and-hold, keyboard-accessible, picker staying" needs:

| Piece | Person-days |
| --- | --- |
| Pointer-event drag for mouse and touch: press-and-hold (about 400 ms) to pick up, a lifted copy under the finger, drop targets on group cards and the Unplaced list, cancel on Escape or a second finger | 1.0 |
| The phone's hard part: the sheet is one long page, so a drag must scroll it at the edges, and a hold must not fight a normal scroll or the text-selection menu (`touch-action`, WebKit) | 0.75 |
| Keyboard and screen reader: the picker stays as the keyboard path; drag adds a spoken "picked up / dropped in Group 2 / refused, because …" line. No arrow-key lifting (that is the rest of D33). | 0.25 |
| Browser spec on phone and computer, WebKit included (touch drags in Playwright are slow to make reliable; zero retries), its durations and area lines, a budget row | 1.0 |
| **Total** | **3.0, plus one round** |

It is not 1 to 2 person-days. Mouse-only drag on a computer, the `FlightBoard` way, would be 0.5, but it would not
meet "phone and computer" and would be thrown away by the real one.

Weight: hand-written pointer handling, no library, loaded only when Manual is chosen. A drag library would add
roughly 10 to 15 KB compressed to `/foursomes` (my estimate, not measured), the screen a secretary opens on a
phone on the course. The M3 PR states the route's first-load figure from CI's build table before and after.

### 8.3 The decision

**Drag and drop is not added to M2. It is M3, started the day M2 passes its gate. Size: 3 person-days plus one
round.**

Why it is not safe inside M2:

- M2 is 2.5 person-days in the week of 4 Jan, with its gate on Fri 15 Jan. Adding 3.0 more than doubles it and
  leaves no room for a second round.
- The risk is in the one part that cannot be hurried: a touch drag that is reliable in the browser tests. A flaky
  drag spec would hold M2's gate, and M2 is already the first item to slip past launch.
- Nothing is lost by the order. M2 ships complete without drag (every control is a button, a tick box or a select),
  and 8.1 means M3 changes no rule and no server code.

Dates: if M2 gates by Fri 15 Jan, M3 can reach its gate about Fri 22 Jan. It is a launch target, never a launch gate:
if it is not through by then it ships the first week after launch. The marketing line does not mention drag until M3
is on main.

M3's tier should be "function in one area, ONE round" because it changes one screen and no rule;
`npm run qa:changed` confirms.

## 9. Risks

1. **The field mismatch (decision 4)** is the one that would break production behaviour. Audit case 6 and
   mutation 5 exist for it.
2. **The side-split check at the server** is new for every team-format save, not only Manual. If any existing
   automatic sheet splits a side, it is now refused. I found no path that does (`groupBySides` never splits;
   `moveInTeeSheet` moves whole sides; Replace keeps the pair), but I read the code, I did not run the team audits.
   The builder runs the whole audit config and reports any red by name.
3. **`sheetFacts` and the draft print** with empty groups were not read (1.6). They are M1 builder tasks, not
   assumptions.
4. **The existing audit suites** save sheets through `saveTeeSheet(…, true)` in fixtures whose field I did not
   enumerate. Any that publishes fewer than its field will go red, correctly.
5. **Two desks, one sheet** stays last-write-wins until M2's `baseSavedAt`. Acceptable in M1 because no screen
   builds a sheet over minutes yet.
6. **Shotgun labels when a group is added past the hole count.** `startSlots` letters every group once the field
   outgrows the course (`draw.ts:355-361`), so an added group can change the labels of groups already filled. M2
   must decide: relabel (and say so) or letter only the new group. Golf Pro's call.

## 10. Four rulings needed before the build

1. **Is the unplaced refusal for a first publish only, or every `saveTeeSheet(…, true)`?** The decision says first
   publish. I designed it for every publishing save, because `saveTeeSheet` sends a whole sheet: an automatic draw
   always holds the whole field, so nothing changes for it, and in Manual it stops a published sheet being re-saved
   with somebody taken out and left with no time. A late entry after publication is still placed by
   `placeInTeeGroup`, never blocked. If the GPL holds to "first publish only", it is one condition
   (`&& !stage.teeSheetPublished`) and audit case 9 gains a line.
2. **Fill deals to the group with the fewest players, earliest on a tie** (section 3), not strictly earliest first,
   so no player is left alone on the last tee. GPL and Golf Pro to confirm.
3. **S4's launch with a part-built Round 1 sheet.** `publishNow` validates the sheet inside the launch transaction
   and rolls the launch back on a problem. With M1, a part-built draft would refuse the LAUNCH. A club may launch
   with no tee sheet at all, so I recommend the sheet simply does not go out (`goes` false, the dialog says "Round
   1's tee sheet has 3 players with no group, so it is not sent") and the launch proceeds. This is S4's design to
   change, not M1's.
4. **A unit bigger than four** (a match between two four-person sides is eight). `groupBySides` already sends it
   out as one group. Manual does the same: a whole unit may fill an empty group whatever its size. Acceptance 11's
   "no group exceeds four" then reads "unless it is one whole unit". Golf Pro to confirm.

## 11. Both ways on every device, and the device decides which leads (the owner's ruling, 8 Dec; this is now the spec)

The owner: "we can go with both options and organizer can select what is best based on the device." This section
replaces nothing in section 8.1 (the seam) and tightens 8.2 and 8.3.

### 11.1 The rule

- **No setting, no toggle, nothing stored.** No column, no cookie, no local storage, no per-club or per-person
  preference. So still no migration.
- **Both ways are in the page on every device, always.** "Add players" is on every group and "Put in a group" is on
  every Unplaced row, on a computer as much as on a phone. Every card can be dragged, on a phone as much as on a
  computer. The organizer chooses by doing, not by choosing a mode.
- **The device decides only which way LEADS**, meaning what is drawn most prominently and how a drag starts.

| | Computer (a mouse or trackpad) | Phone or tablet (a finger) |
| --- | --- | --- |
| Leads | Drag: a grip mark on every card, and the hint line "Drag a name to a group" | "Add players" as the group's main button, and "Put in a group" on each Unplaced row |
| Also there | "Add players" on every group, "Put in a group", "Move to…" | Drag: press and hold a card to pick it up; hint line "Press and hold a name to move it" |
| A drag starts | at once, after the pointer moves about 4 px | after a hold of about 400 ms without moving |
| Keyboard | the picker (unchanged) | the picker (unchanged) |

### 11.2 How the device is read: two different questions, two different readers

1. **What leads (how it looks) is CSS only**, with pointer and hover media queries:
   - `@media (hover: hover) and (pointer: fine)`: the grip mark and the drag hint are shown and the cards carry the
     grab cursor;
   - `@media (pointer: coarse)`: "Add players" takes the primary button style and the press-and-hold hint is shown.
   The server renders ONE markup for everybody and the stylesheet does the rest. No component reads the device
   while rendering, so there is no hydration mismatch to cause (`docs/claude/hydration-418.md`): a `matchMedia`
   read during render is exactly how the server and the browser come to disagree. If a later need forces a script
   read, it happens in an effect after hydration, never in render.
2. **How a drag starts is read from the gesture itself**: `PointerEvent.pointerType`. `"mouse"` and `"pen"` start at
   once; `"touch"` waits for the hold. This is per press, not per device, so a laptop with a touch screen gets an
   immediate drag from its trackpad and press-and-hold from its screen, in the same minute, with no setting. A
   media query cannot answer this on such a machine; the event can.

**Never the user agent.** No `navigator.userAgent`, `navigator.platform`, `navigator.maxTouchPoints` or screen-width
test decides anything here. A guard test holds it: the Manual components and the drag hook are read through
`readSource` and refused if they name any of those, with a planted control that proves the sweep can fail.

Colours and sizes follow the house rules: the grip and hint read `--color-*` tokens, every control is at least
44 px tall, and the hint lines are words, not an icon alone.

### 11.3 The one place still holds

Every drop calls the hook's `place(ids, toGroup)`, which is `placeUnit` (section 8.1). So does the tick-list, "Put in
a group" and "Move to…". A drop onto the Unplaced list calls `takeOut`. A refused drop says the same sentence the
select would have, beside the group it was dropped on, and the card returns to where it was. The guard test in 8.1
covers the drag hook as a fourth caller. There is no second rule and no server change.

### 11.4 What changes in the plan

- **M2 is unchanged and already meets its half of the ruling**: the picker is the same control on every device, so
  "Add players" and "Put in a group" are on a computer and a phone from the day M2 merges. M2 adds only the
  `pointer: coarse` primary-button style, which is a few lines of CSS.
- **M3 (drag) grows from 3.0 to 3.25 person-days, plus one round.** The extra quarter-day is the lead styling and
  the hint lines for both kinds of device, the per-press `pointerType` branch, the no-user-agent guard, and one more
  assertion in each browser project.
- **The decision of 8.3 stands: drag is M3, not inside M2.** The ruling makes both ways permanent; it does not make
  the drag cheaper or its browser test less risky. Until M3 merges every device has the picker and none has drag,
  which is a complete Manual tee sheet. From M3 every device has both.
- Dates as in 8.3: M2's gate Fri 15 Jan, M3's about Fri 22 Jan, neither a launch gate.

### 11.5 Tests for the ruling (M3)

1. **Computer project** (mouse, `hover: hover`, `pointer: fine`): the grip and the drag hint are visible; a mouse
   drag of a card from Unplaced to Group 1 places it with no hold; "Add players" is present on every group and
   works.
2. **Phone project** (`hasTouch`, 393 wide, `pointer: coarse`): "Add players" is the primary button and the hold
   hint is visible; a touch held 400 ms then moved places the card; a touch moved at once scrolls the page and
   places nobody; "Put in a group" works. WebKit included.
3. **Both ways give the same sheet**: placing the same four by drag in one run and by the tick-list in another
   stores byte-identical `groups` and `byHand`.
4. **Keyboard alone** builds and publishes a sheet on both projects (the picker; acceptance 10).
5. **A refused drop** (a full group, a group with a card in) shows the picker's own sentence and moves nobody.
6. The source guard of 11.2, with its control. Each new spec arrives with its `spec-durations.json` line and its
   area, and waits for the loaded sheet before any "nothing here" check.

Mutations to watch go red: make touch start a drag at once (test 2's scroll case); route a drop round `place`
(the 8.1 guard); hide "Add players" under `pointer: fine` (test 1); add a `navigator.userAgent` read (test 6).

# Golf rulings, 28 Dec 2026 (e): entry files after R8, the new Home's wait, a completed event, words for groups by hand

Golf Product Lead (an AI role). Read: the papers the brief names; at wk4 03644780a `src/lib/csv.ts:364-398` (`NEVER_ONE_DIGIT`,
`commaInHandicap`) and the keys in `entry-member.ts:82-90`; on main `launch-lists.ts:25-29`, `tee-sheet.ts:324-338`
(`driftSentence`), `event-next.ts:630, 723`. Nothing run. No screen seen. Everybody is invented. Screen words are offered as
the UX Writer would write them and are theirs to sign.

| # | Question | Ruling | Reason, in a line | Case, worked from the rule |
|---|---|---|---|---|
| 1a | One digit after the handicap, under a handicap ID or a name heading, on a FULL line: nothing said | **NOT right. "Check" comes back, and the digit is not kept as an ID or a name.** `handicapId` and the name headings join `NEVER_ONE_DIGIT` (`csv.ts:364`); the cell is read as blank | A member number, a flight or a locker can be 4. A handicap ID never is (the ones I know are 7 to 10 digits) and a name never is. And since KE23 an ID is proof of "same player" | `Name,Handicap,Handicap ID`; `zz-Tom Hale,12,4` (father, 12.4) and `zz-Tom Hale,20,4` (son, 20.4). As built: both hold ID "4", same name, so 1 of 2 enters and the son is left out as "same handicap ID", with no word about the comma. Ruled: 2 of 2 enter, off 12 and 20, no ID on either, `Check 2 handicaps: line 2 and line 3 …` |
| 1b | The club requires a mobile, the comma leaves the line with no phone: left out | **Left out is right, and it is NAMED with the club's rule as the reason.** My "she always enters" (c, no. 1) is corrected to: no line is left out FOR the comma; the club's own rule still applies to every line | The mobile rule is the club's, set by the same organizer. The file never held a mobile for this player, comma or not. A person the club cannot ring is the thing the rule exists to stop | 40 lines, club requires a mobile, `Name,Handicap,Phone,Email`; line 2 `zz-Bea,12,4,bea@example.invalid`. "4" is no phone (row 1 of the table), so 39 enter and 1 is left out. Said, Check the list and after: `1 line was left out because this club asks for a mobile: line 2 (zz-Bea). The handicap may be written with a comma: 12 with "4" in the next cell. Add the mobile to the file, or add zz-Bea on Entries.` Never "skipped 1" alone |
| 2 | Father and son, one name, one family member number, BOTH on Members, one email | **Both enter, each with "Check". Left out and named is right only where Members holds ONE member of that name and number.** This corrects the word given to the builder | A number proves one person only while it names one person. The club's own list says it names two. Leaving a real entrant out puts a man on the first tee with no time; a double is seen and removed in one press. Before this change both entered, so the change cures its own fault | Members: zz-Tom 12.4 with `dad@example.invalid`, zz-Tom 20.1 with none, both number 101. File: `zz Tom,dad@example.invalid,12.4,,101` and `zz Tom,,20.1,,101`. Members of that name and number = 2, lines = 2, so 2 of 2 enter. The email line is the father's (the email agrees). The other is filed under nobody (c, no. 3: he is not "the one member of the name") and plays off 20.1. Said: `zz Tom is on this list twice with member number 101, and Members has two people of that name and number. Both will be in the field. If they are one person, remove one on Entries.` Control: Members holds one zz-Tom on 101: 1 of 2 enters, the name-only line is left out and named, never "Already in the field" |
| 3 | "nothing to do until then" over a row that is waiting; which is the job | **Drop the tail while any row stands below: right. And the job is the missing lineup, not the wait.** The wait is said only when nothing is owed. `event-next.ts` must hand over the lineup before Home is switched on (how is the Principal Engineer's) | One answer: a job she can do today is never under a line that says there is none. No lineup means no matches on the day; a wait blocks nothing | Cup, Session 1 on Sat 2 Jan, today Mon 28 Dec, no lineup. Now, What's next, the status card and the button all say `Name Session 1's lineup`, count 1, rows below 0. Lineup named: `Session 1 tees off Sat 2 Jan · nothing to do until then`, count 0, rows 0. A row that is truly somebody else's to do: the line is `Session 1 tees off Sat 2 Jan`, no tail, 1 row |
| 4 | Suspend play and Resume play refused on a completed tournament | **Right in golf.** No message to any phone, nothing stored | Rule 5.7 is the Committee stopping PLAY. A completed competition has no play to stop or resume. Clearing a terrace at a prize-giving is the club's safety call, made by its own siren and staff, and a "stop play" on every phone would be false | Completed 16:40. Lightning at 17:05 during the prize-giving. Desk B, on a stale screen, presses Suspend play: refused in the completed sentence, phones told 0, `playSuspendedAt` null, the screen redrawn with neither press. If groups are in fact still out, the event was completed in error: Reopen (1 press), then Suspend play (1 press) |
| 5 | Words for groups by hand; "shown" or "published" | **"published", one word, everywhere a person reads.** Sentences below | The press is already Publish to players, and the dialog heading on main is "What players see the moment you publish" (`launch-lists.ts:27`). Two words for one state is two answers | Below |
| 6 | Does R8 finding 1 change c, no. 3 | **The rule stands. One clause is added, and that clause is due NOW, in this change, not 22 Jan** | Finding 1 is made by this change, and it is the same principle one step on: a name alone lends nothing | Below |

## 5. The words (UX Writer's to sign)

**One word.** Band and state: `Published`, `Not published`. Never "shown", "sent out" or "live" for a sheet. "sent" is kept for a
message only (`12 players are sent their time`). What it means is said in a plain sentence beside it: `Saved. Players can't see it
yet.` / `Players can see it.` Code names (`showSheet`, `shown`) are the Principal Engineer's and no person reads them.

**"Group", not "tee time", at the desk.** A shotgun has holes and no times, so "no group" is true of every sheet. The design's
problem line `1 player has no tee time.` becomes `1 player has no group.` Players keep "tee time". Main's `driftSentence`
("confirmed players have no tee time") changes with T6 and its specs, not before.

| Where | Words |
|---|---|
| Publish refused, 2 or more | CONFIRMED: `3 players have no group. Put each in a group, or draw the sheet again.` |
| Publish refused, 1 | `1 player has no group. Put them in a group, or draw the sheet again.` |
| Design section 5's `unplacedRefusal` | Its "Place them or press Fill the rest." is wrong until T6. Use the two lines above |
| Every group full, players left | Main's stays: `Every group is full. Re-draw the sheet to make room.` |
| A side split, one side | `Avery Park and Jamie Heath are a side, but they are in different groups. Put them in one group.` |
| A side split, 2 or more | `2 sides are split between groups. Put each side in one group.` |
| A side does not fit (picker) | CONFIRMED: `8:10 has 1 place. Park & Heath need 2.` |
| Already placed, a published sheet | `They are already in 8:20. Use Move to.` (today's ends "re-draw the sheet", which is untrue) |
| A side of 5 | No sentence (d, no. 2) |
| Launch dialog, under "What players see the moment you publish" (heading kept) | A sheet that goes: as today. A sheet that stays: `Round 1's tee times are not published: 3 players have no group.` |
| Launch dialog, under "Not done yet, and not stopping you" (heading kept) | `Round 1: Avery Park, Blake Moor and Casey Lund have no group. Put each in a group, then publish Round 1's tee times.` Link: `Tee times & draw`. More than 5: the first 5, then `and 4 more`. This replaces d's "are not sent yet" |
| One-answer places after the launch | `Place 3 players on the tee sheet` (d, unchanged) |

**Case.** 12 entered, Round 1 saved with 9 placed, Round 2 saved with 12 placed. Launch dialog: Round 2 is listed as going with 12
messages; Round 1 says `not published: 3 players have no group` and names 3. After the press: event live, Round 1's row
byte-identical, 0 tee-time messages for Round 1, 12 for Round 2, and Now reads `Place 3 players on the tee sheet`.

## 6. Ruling c, no. 3, with R8 finding 1

Added as item 5 of that rule: **an entry filed under a member by name alone holds none of his ID, number or email as proof.**
"Same player" is proved only by what was typed on the entry or on the line itself. When a later line agrees with the member by ID,
number or email, that line enters as the member's, and the name-only entry is filed under nobody and said.

**Case.** Members: the father only, ID 7001, 12.4.
- Line A `zz Tom Hale,,20.1`: 20.1 less 12.4 is 7.7, more than 5.0, so by item 2 (due 22 Jan) it is filed under nobody. Today it is
  filed under the father.
- Line B `zz Tom Hale,dad@example.invalid,12.4,7001`: entry A holds no typed ID, so nothing is proved. B enters, as the father.
  Field: 2 entries, 20.1 and 12.4. As built: 1 entry, the son's, and she is told to put the father's email on it.
- With A at 14.0 (1.6, inside 5.0) A is filed under the father by name. B still enters (7001 was typed on B only); B takes the
  father; A is filed under nobody. Field: 2.

Due now: the proof clause (R8's cure). Due 22 Jan, unchanged: items 1 to 4.

## Not checked
- That `handicapIdCell` keeps a "4" as an ID (read: the key at `entry-member.ts:82` strips zeros only; not traced to the store).
- What the importer did with a phone of "4" before this change (the cloud says left out and counted).
- Who may name a cup lineup. If only a captain can, the row is "somebody else's" and no. 3's third line applies; I ruled on the
  organizer being able to.
- The completed sentence itself and whether it names Reopen: not read.
- How `launch-shell.ts` lists names today (not on main at the path the brief gives); the 5-name limit is new if it lists all.
- The 8 Dec side-split wording (R ruling 2): not read; the sentence above is offered fresh.

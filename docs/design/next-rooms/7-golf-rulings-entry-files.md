# Golf rulings, 28 Dec 2026 (c): the entry-file rules for K4-A, the ended suspension, and rule 6

Golf Product Lead. Read: the brief's papers; at K4-A 8d21df89a (wk4) `csv.ts` `commaInHandicap`, `cellsRead`; `domain/csv-signups.ts`
`planCsvSignups`; `domain/entry-member.ts` `TABLE`, `whoIsEntering`; `registration-intake.ts`, `handicap-label.ts` (the minus sign).
At main 3ee2061ee: `actions/tee-sheet.ts`, `actions/organization.ts:116-130`, `actions/play-status.ts`, `domain/play-status.ts`,
`actions/tournament.ts:8225-8300`. Nothing run. No screen walked. No row seen green or red. Everybody is invented.

| # | Question | Ruling |
|---|---|---|
| 1 | The wider comma table | CONFIRMED with two changes: a full line under Home club, Tee, Gender or Notes is read as 12 and she is asked to check (never 12.4, never blank); a 9/18 heading is let by. She always enters |
| 2 | Email line beside a no-email entry, same handicap | The handicap changes nothing. The same handicap ID or member number does: one person, left out, said. In one file the name-only line is the one left out, in either order |
| 3 | R4 no. 9 and no. 10 | One rule: at an entry door a name alone may file an entry, and never writes on a member |
| 4 | Event ended while suspended | Yes, ending ends the suspension. No siren, no "Play resumed" |
| 5 | Rule 6 | Covers the tee sheet's sentence (six places, not two). Does not cover `organization.ts:124` |
## 1. The comma table. DECIDED
A line is never refused or left out for this, and she always enters. What changes is the handicap she enters with. All of it is
shown on Check the list, before anything is saved, and again after the import. Only in a comma file.

| Handicap cell | Next cell | Its heading | Line | Result |
|---|---|---|---|---|
| whole number, `+` or `-` allowed (`12`, `+1`, `-1`) | one OR two digits (`4`, `40`) | Phone or Email | any, full included | SURE: no handicap, no such phone or email, "left blank" said |
| the same | one digit | Home club, Tee, Gender, Notes | full | NEW: read as 12, "Check" said |
| the same | one digit | any but 9/18 | short, or last cell empty | as ruling 5: read as 12, "Check" said |
| the same | one digit | Member number, an unknown heading | full | as today: read, nothing said |
| the same | any figure | Handicap type (`9/18`, `Holes`) | any | NEW: let by, nothing said (K4A3-3: a 9 there is meant) |
| the same | two digits | anything but Phone or Email | any | as today (a tee named 57 and a note of 40 are real) |
- **Why 12 and asked, not 12.4:** the app never writes a figure she did not write. Had the comma been a decimal on a full line, a
  later cell would sit under the wrong heading too, so the app is not sure, and ruling 5 blanks only where it is sure.
- **Why not blank on a full line:** a real tee "4" or note "4" would blank a right handicap for a whole field.
- `-1` is read today as plus 1 (`readHandicapIndex`). The sentence quotes the cell as written: `read as -1 with "2" in the next cell`.
**Examples** (headings first, then the line, then what she sees).
- `Name,Handicap,Phone` / `zz-Bea,12,40`: zz-Bea enters with no handicap and no phone.
  `1 handicap was left blank because it may be written with a comma: line 2 (zz-Bea), read as 12 with "40" in the next cell. …`
- `Name,Handicap,Email,Tee` / `zz-Cal,-1,2,White`: no handicap, no email, White tees. The same sentence, `read as -1 with "2"`.
- `Name,Handicap,Tee,Notes` / `zz-Dan,12,4,buggy`: enters off 12; the Tee cell "4" is handled by the tee ruling of 22 Dec.
  `Check 1 handicap: line 2 (zz-Dan) was read as 12, with "4" in the next cell. …`
**The last words of both sentences (K4A3-8).** On Check the list: `…or save the file with semicolons, then choose the file again.`
After the import, on Entries: `…or type the handicap on Entries.` On Members after the import: `…then import that line again.`
Reason: on Entries a line sent again is a duplicate and is left out, so "import that line again" is not true there (not traced).
## 2. A line with an email beside an entry with none, same name. DECIDED
The field holds `zz-Tom Hale`, no email. The principle of 22 Dec stands: only an ID or a number tells golfers of one name apart.

| Entry in the field | Line | Right answer |
|---|---|---|
| no ID, no number, 12.4 | `zz-Tom Hale,tom@example.invalid,12.4` | Entered, not linked, as ruled. The same handicap changes nothing |
| ID 7001 | email, ID `7001` or `007001` | One person: left out as already in the field. His email is NOT added |
| number 101 | email, number `101` or `00101` | The same: left out, email not added |
| no ID | email, ID 7001 | Nothing agrees but the name: entered, not linked |
- **Both "entered, not linked" rows are said on Check the list**, so 40 doubled players are seen before saving:
  `zz-Tom Hale is on this list with an email, and a zz-Tom Hale with no email is already in the field. Both will be in the field. If they are one person, remove one on Entries.`
- **Left out:** `zz-Tom Hale is already in the field (same handicap ID). His email was not added: add it with Edit, on Entries.`
  An address is added to a person only by a press that names him. Whether Edit may add it is Security's, as on 22 Dec.
- **In one file, nobody in the field** (`zz-Tom Hale,,12.4` and `zz-Tom Hale,tom@example.invalid,12.4`): one entry, the line with
  the email; the name-only line is left out with today's same-name words. The same in either order. IDs or numbers that differ:
  both enter. Today the answer follows the order (name-only first: two entries; email first: one).
- **Acceptance:** every row above in both file orders, the same answer, with the control of 22 Dec that both orders were reached.
## 3. R4 no. 9 and no. 10. DECIDED: one rule, "a name alone files, it never writes"
At every entry door (entry list, Add player, Edit), where the line and the member agree on nothing but the name (no email, number
or ID is "same" in `signsBetween`):
1. **Nothing on the member changes:** not his index, email, phone, handicap ID or member number. The entry holds what the line
   gave, so this event's strokes are the file's. This is no. 10's cure, and no. 9's for the email.
2. **The entry is filed under him** only when he is the one member of the name, nothing is against, and the index does not move
   by more than 5.0 (`movesTooFar`, the figure 4b already uses). Further than that it is unsure: enters, filed under nobody.
   This is no. 9's cure for the index (father 12.4, the son's line 20.1).
3. **Said once per file:** `3 players matched a member by name only. Their handicaps on Members were not changed.`
4. Where an email, number or ID agrees, 4c writes as today. The Members import is unchanged: that list is the club's record.

| Case (father the only member: no email, 12.4) | Right answer |
|---|---|
| Entry list `zz-Tom Hale,tom@example.invalid,14.0` | Enters off 14.0, filed under the father; the father keeps 12.4 and no email; said |
| Entry list `zz-Tom Hale,,20.1` | Enters off 20.1, filed under nobody; the father untouched |
| Entry list `zz-Tom Hale,,13.0`, father holds number 101 and the line has 101 | The number agrees: the father, 13.0 written, as today |
Cost, accepted: a club with no emails, IDs or numbers no longer refreshes its Members handicaps from entry lists. Stale and seen
is better than another man's figure unseen. It narrows the Golf Professional's Q4 line ("writes what 4c allows once settled") for
this one case; he should read it. Finished or published events: lists are locked there already (case 18), so nothing changes.
## 4. An event ended while play is suspended. DECIDED: ending it ends the suspension
A suspension is the Committee stopping play it means to resume (Rule 5.7). A completed event has no play to resume. Completing
after a storm is the ordinary way a round is abandoned, so it is never refused for being suspended.
- Completing clears the suspension in the same write, and the record gains `Suspension ended: the tournament was completed`.
- **No siren and no "Play resumed" message.** Nobody is sent back out. The field gets the completion's own message only.
- Events already completed or archived with a suspension stored are read as not suspended (how is the Principal Engineer's).
**Screens after.** Chip `Completed`, never `· Suspended`. No Resume play, no Suspend play and no banner on the console, My card,
the round code, the public board or the live link. An archived event says read-only and nothing about resuming. One answer: the
completed state's own job is the only filled press.
**While suspended and live** (the finding's third part): scores of holes already played are still entered, so score entry stays
open, drawn outlined. Resume play is the one filled press.
**Acceptance:** zz- event live, suspended, completed: `playSuspendedAt` null; no phone receives "Play resumed"; no screen above
shows the banner or either press; reopened: still not suspended; `one-answer-in-every-state` gains completed-was-suspended.
## 5. Rule 6. DECIDED
- **Covered: "The sheet changed while you were choosing. Look again and choose."** Nothing went wrong and she did nothing wrong.
  The sentence is at SIX places on main, `tee-sheet.ts:142, 435, 509, 560, 652, 773`, and all six turn calm together.
  Calm is not quiet, at 7 a.m. on the first tee: the line is in view (the `globals.css:656` margin is cured in the same change),
  the sheet is redrawn as stored, and her choice is not applied. `role="status"`, never `role="alert"`.
- **Not covered: `organization.ts:124`.** It is a press about who may get into the club. A removal that did not happen must not
  be missable, and Security's read keeps access and role refusals as alerts. It stays red. Its words gain what happened:
  `Nothing was changed: somebody else changed the club's people at the same moment. Try again.` LOW, 22 Jan, with the others.
## Not checked
- The wider table as job E built it: no paper holds it, so no. 1 is ruled from the brief's sentence. R4's "three gaps" are not named.
- Whether an entry line sent again updates a handicap on Entries; whether anything is said today for the "entered, not linked" row.
- What completing sends to the field, and every reader of `playSuspendedAt` (17 source files name it).

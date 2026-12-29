# Golf rulings, 29 Dec 2026 (a): the champion of a final nobody played, and nine more

Golf Product Lead (an AI role), answering also as a golf professional would. Read: the brief, 28h, 28i, 28j, 28k (part), 28m, 28n,
the league design, `league-rows-and-point-C-2026-12-29.md`, and main at 5c6e42ae0 by piece (`domain/league-playoff.ts`,
`services/league.ts:545-935`, `league-report.ts`, `phase-gate.ts:366-423`, `tournament-status.ts:1246-1370`, `reopenMatch`,
`effectiveScoreStatus`). Nothing run, no screen seen. Clubs and people are invented. Words are the UX Writer's to sign.

## DECIDED
| # | Answer |
|---|---|
| 10 | **(a) Yes, and the rule is wider: a week drawn as a season week is never the final, and it stays in the season table.** (b), (c) words below. **(d) Yes:** nothing drawn, choose No play-offs; begun and not finished, she is asked and no champion is named. **(e) Agreed.** It holds Go live |
| 1 | **Acceptable in 1a,** because 1b holds Go live. The card needs its own words for this case |
| 2 | Words below. No "week" form is needed |
| 3 | **Signed with two changes:** the screen's name, and the marker |
| 4 | **28m holds.** The file leaves it and names it |
| 5 | Sentence below |
| 6 | **Signed,** as the first line of an answer, not as an error |
| 7 | Two sentences below |
| 8 | **Signed with "with no email" added.** Plural below |
| 9 | **Yes, counted is enough until 22 Jan.** The sentence for then is below |

## 10. The champion of a final nobody played

### (a) Yes. The rule, whole
1. **A final is a week drawn as the final.** A week drawn as a season week stays a season week, whatever is chosen afterwards.
   Two clubs who met in week 3 played a league match. Nobody told them it was for the title.
2. **No champion is named until the final, drawn as the final, has a winner.**
3. **Its points stay in the season table.** This is the second half of the same fault, and the facts paper does not name it. The
   table adds up only the weeks before the "play-off" weeks (`services/league.ts`, `for (const stageId of season)`), so saving
   Top 2 also takes week 3 OUT of the table. By their figures: zz-Ardlui 20, zz-Balfron 15½, zz-Crieff 7½ becomes 10, 9½, 7½
   the moment she saves. Worked by me from the code, not run. In a bigger league that can change who the top two are.
4. **Ask the SETTING, not whether play-off weeks were found.** Two shapes slip past a rule written on the weeks:
   - Top 4 chosen and only two weeks in all: the code finds no play-offs (`splitSeason`), and the report names the top of the
     table as the league's winner.
   - Top 4 chosen with three clubs: no bracket, the same report, and two weeks are missing from its table.
5. **Top 4 needs two new weeks and Top 8 three.** With one added, the draw is refused, not made from week 3's winners.

**The mark.** Part 1a stores a play-off draw but writes nothing for a season week, so "nothing stored" would mean both. A season draw
must leave its own mark. How is the Principal Engineer's.
**A week drawn before that release has no mark,** and the app cannot know. There it reads as today and Make results final asks:
`Week 3 is read as the final, so zz-Ardlui is the champion. If Week 3 was a week of the season, add a round for the final on
Rounds & formats first. Make results final anyway?`
Asked, not refused: a club whose Week 3 really was the final would have no way out of a refusal.

### (b) Where the champion would stand
Shown once every season meeting has a result and the play-offs are not drawn. To everybody, members too:
- Title: `No champion yet`
- Top 2: `The top 2 clubs play a final. It has not been drawn.`
- Top 4: `The top 4 clubs play semi-finals and a final. They have not been drawn.`
- Top 8: `The top 8 clubs play quarter-finals, semi-finals and a final. They have not been drawn.`

Staff only, under it: `Add a round for the final on Rounds & formats, then draw it.` (Top 4: `Add 2 rounds for the play-offs on Rounds
& formats, then draw them.` Top 8: 3.) Where the week is there and not drawn: `Name the pairs for Week 4, then draw it.`
The line under it, `Final (1) zz-Ardlui v zz-Balfron (2)`, stays, seeded from the WHOLE season table.

### (c) The refusal at Make results final
- **Top 2, no week for it:** `The final has not been drawn, so there is no champion. To play it, add a round on Rounds & formats and
  draw it. If the season table decides the title, choose No play-offs in the league settings on Teams & pairs. Then make the
  results final.`
- **Top 4:** `The semi-finals and the final have not been drawn, so there is no champion. To play them, add 2 rounds on Rounds &
  formats and draw them. If the season table decides the title, choose No play-offs in the league settings on Teams & pairs. Then
  make the results final.` Top 8: `The quarter-finals, the semi-finals and the final have not ...`, `add 3 rounds`.
- **The week is there, not drawn:** the second sentence is `To play it, name the pairs for Week 4 and draw it.`
- **Too few clubs:** `The play-offs are for the top 4, and this league has 3 clubs. Choose Top 2 or No play-offs in the league settings
  on Teams & pairs. Then make the results final.` (Top 8 with 4 to 7 clubs: `Choose Top 4, Top 2 or No play-offs`.)
- **The draw, one week short (rule 5):** `The play-offs need 2 rounds after the season, and there is 1. Add a round on Rounds & formats,
  then draw the semi-finals.`

"None" is not a word on the screen: the choice reads `No play-offs`. The press reads `Add a round`.
**Why a refusal here, when an unfinished knockout is only asked about.** A forgotten final and "the table decides" look the same to the
app and give different winners. Only the committee knows which it meant, and one setting says it.

### (d) Ending the season with the play-offs unplayed: yes
A committee may end its season as its own terms allow. What it does depends on how far the play-offs went.
- **Nothing drawn:** choose No play-offs, save, Make results final. The table decides and the report names its top club.
- **Drawn or begun, not finished:** asked, never refused: `The play-offs are not finished: the final has no result. Making the
  results final names no champion. Make results final anyway?` (`the semi-finals and the final have no result`.) Yes: the report
  says what it says today, `The play-offs have no winner.`, with the season table under it.
- **The final level, no play-off hole recorded:** `The final finished level, and nobody has recorded who won the play-off hole. Making
  the results final names no champion. Make results final anyway?`
- In a box with other parts each joins as a sentence of fact (28i A3). A round it names is not also said as `has no scores`.
- **She is never sent to No play-offs once a play-off match has a score.** By today's code the semi-finals would then become season
  weeks and their points go into the table. That change should be refused: `The semi-finals have a score, so the play-offs stay as
  they are.` It alters row 12 of the design (Top 4 to Top 2 with semi-finals played), so QA must be told. Wanted with this cure;
  it does not hold it, because setting the choice back puts the table right.

### (e) A season already made final: agreed
It keeps reading as it was read out, table and champion, as every earlier league rule was kept. Reopened, it is an open league again
and this rule applies from that moment: the card says `No champion yet`. A name the committee put on the honours board stays.

### When
**It holds Go live,** beside 1a and 1b. It does not hold the January release while sign-ins are held. It follows 1a: same files,
and it needs 1a's stored draw.

### Acceptance
| Case | Must read |
|---|---|
| 3 clubs, weeks 1 to 3 played, zz-Ardlui 10-6 in week 3, then Top 2 | Table 20 / 15½ / 7½, unchanged. `No champion yet`. Make results final refused, words (c) |
| The same, No play-offs saved | Completes. `zz-Ardlui won the league`. No word of a final |
| The same, week 4 added, drawn, zz-Balfron wins it | Champion zz-Balfron. Table still 20 / 15½ / 7½ |
| Week 4 drawn and not played | Asked. Yes: no champion |
| 4 clubs, 30 / 25½ / 15½ / 14, Top 4 after week 3 | Table unchanged. Refused, `add 2 rounds` |
| The same with one week added | Draw refused, words (c) last line |
| Top 4 with 2 weeks in all; Top 4 with 3 clubs | Both refused. No winner in the report |
| Top 2 chosen on day one, weeks 1 and 2 as the season, week 3 drawn as the final and played | Control: its winner is champion, nothing asked |
| Completed before the release | Every word as today |
Way out by the table: 3 presses (No play-offs, Save league settings, Make results final) and 1 change of screen.

## 1. A final drawn before both semi-finals were replayed
**Yes, acceptable in 1a.** It is 28k no. 10 again: the final is kept as drawn and said, until the committee draws it again. What makes a week
without the press safe is that 1b holds Go live. If Go live were ever to come before 1b, this answer is no: the club that lost the
replayed semi-final would be playing for the title.
**One correction, and it is 1a's.** The card's line says "The season table changed after this draw". Here the table did not change, the
semi-finals did. For a round after the first the line reads:
- Replays finished: `The semi-final results have changed since this final was drawn. By those results it would be zz-Doune v zz-Crieff.
  This draw stands unless the committee draws it again.`
- A semi-final open again: `The semi-finals are not finished, so this final may change. This draw stands unless the committee draws it
  again.`
- Eight clubs: `The quarter-final results have changed since these semi-finals were drawn. By those results they would be ...`

**Example.** zz-Ardlui beat zz-Doune, zz-Balfron beat zz-Crieff; final zz-Ardlui v zz-Balfron. Both cleared and replayed, zz-Doune and
zz-Crieff win. In 1a the final still reads zz-Ardlui v zz-Balfron with the first line. Row 9 stands as written.
**The nod asked for in 1b, step 4:** yes. For eight clubs, a semi-final with no score is taken down with its round and drawn again the
same when the quarter-finals finish. No score is lost by it.

## 2. The refusal for quarter-finals
- **One semi-final has a score:** `A semi-final has a score, so the quarter-finals cannot be drawn again. If the committee has decided to
  replay it, clear its scores on Score entry, then draw the quarter-finals again.`
- **Both have:** `The semi-finals have scores, so the quarter-finals cannot be drawn again. If the committee has decided to replay them,
  clear their scores on Score entry, then draw the quarter-finals again.`
- **The final has a score too:** `The semi-finals and the final have scores, so the quarter-finals cannot be drawn again. If the committee
  has decided to replay them, clear their scores on Score entry, then draw the quarter-finals again.` Said at once, so she is not
  refused twice.

**No "week" form.** The refusal is only asked of a play-off round, and with 2, 4 or 8 clubs each has a name of its own.

## 3. The guide's sentence for a group of one
`When a group has one player, Tee times & draw says so above the groups, so you can move somebody before you publish. In stroke play a
player sent out alone needs somebody to mark their card.`
The menu's name for the screen is `Tee times & draw`. The second sentence is Rule 3.3b, in the words 28n no. 4 already uses.

## 4. A result nobody confirmed, a day old, and a file
**28m holds: the file leaves it and names it.** The club chose that a result nobody answers stands after 24 hours, and the round says so to
the players. So it is the final result under the committee's own terms (Rule 3.2a(5)). A file that writes over it does what no player
may do, and nobody has read it.
- **The way past exists.** On Score entry an Organizer has `Reopen` on such a match: the button is not hidden for it
  (`ScoreEntryClient.tsx:3006`) and `reopenMatch` takes it, "by a person or by the clock". The reader's reason is not true of that
  screen. The list for a round of pairs was not read.
- **For the builder:** ask the status as the app reads it (`effectiveScoreStatus` with the club's setting), never the stored word, which
  still says "pending". One predicate.
- **No exception for a result a file or the desk typed.** The app stores the same name for both, so it cannot tell them. Cost: a wrong
  results file found two days later is put right one match at a time.
- The line: `zz-Ann Lee v zz-Bo Park: this result stands and was left as it is. The file has zz-Bo Park 2 and 1, the match has zz-Ann
  Lee 3 and 2. To change it, reopen it on Score entry.`

**Example.** Entered Sat 10:00, nobody confirms. A file on Sat 15:00: written. The same file on Sun 15:00: left and named. Where the
committee approves results the clock never runs, so on Sunday it is still written.

## 5. A cup session with no lineup
`Session 2 has no lineup yet, so these cards have no match to go to. Set the lineup on Team cup, then import the file again.`
Use the session's own name. Where the lineup is set on Tee times & draw (`cupLineupPlace`), say that screen instead. A lineup set and not
yet announced has its matches, so the file is taken.
**Example.** Session 2, foursomes, no matches, a file of 8 side cards: 0 stored. Four matches set, the same file: 8 stored.

## 6. Nothing written
**Signed:** `Nothing was imported.`, then each card left and why. Two conditions:
- It is shown as the answer, not in the red of an error. Nothing went wrong, and `Nothing could be imported.` stays for a file that could
  not be read.
- Every card the same: `Nothing was imported. All 24 signed cards already match the file.`

**Example.** 24 signed cards, one differs: `Nothing was imported. zz-Ann Lee's card is signed and was left as it is. The file has 4 on hole
7, the card has 5. 23 signed cards already match the file.`

## 7. The guide on a hole with no score
In place of (for example "Incomplete ..."): `Work through Needs attention with Approve anyway where right.` Then:
`A card with a hole left blank can be approved. In stroke play it has no total and no place once the round is closed. In Stableford the
blank hole counts 0 points, and in Modified Stableford −3 points once the round is closed.`
True for both: 0 and −3 are the lowest each table gives (`blankHolePoints`, `stroke.ts`). Keep the existing bold and button marks.
**Example.** Hole 7 blank, 17 holes at net par, round closed: Stableford 34 and 0 = 34. Modified 0 and −3 = −3. Stroke play: no place.

## 8. A line with no email, beside an entry that has one
- **One, before:** `zz Tom is on this list with no email, and a zz Tom with an email is already in the field. Both will be in the field. If
  they are one person, remove one on Entries.` After: `Both are in the field.`
- **Several, before:** `3 lines have no email, and players of those names with an email are already in the field: line 2 (zz Tom), line 5
  (zz-Ann Lee), line 9 (zz-Bo Park). Each name will be in the field twice. If the two are one person, remove one on Entries.` After:
  `Each name is in the field twice.` More than three names: three, then `and 7 more`, as 28h.
- Once the tournament is published: `withdraw one on Entries` (28h no. 9).

"with no email" is the reason they were not joined, and it tells her what to add to her file.
**Example.** Field: zz Tom, tom@example.invalid. Line 2: `zz Tom,,12.4`. 2 in the field, the first sentence.

## 9. Counted as already in, the email not named
**Yes, enough until Fri 22 Jan.** The answer is right golf: the ID is on the entry itself, so it is one man, once. Nothing is lost or
changed, and it is what the live site does. What she is not told is that his entry still has no email, so nothing emailed reaches him.
That is a missing sentence, not a wrong field.
- B of 28h no. 12 is not put off: if the line's handicap is not the entry's, it is said now.
- From 22 Jan: `1 line will be left out, because its handicap ID is on the zz Tom already in the field: line 3 (zz Tom). Its email will not
  be added to that entry: add it in the Email box beside the name, on Entries.`

**Example.** Field: zz Tom, 7001, no email, 12.4. Line: `zz Tom,tom@example.invalid,12.4,7001`. 1 in, counted 1 already in, no email on him.

## Not checked
- No. 10: whether the save refuses Top 4 with three clubs (the draw's own refusal suggests it does not); what the honours board offers a
  league with no champion; which weeks 1a leaves without a stored draw because a match was kept (its case 1): those need the mark too.
- No. 4: the matches' list for a round of pairs or a cup, and whether it offers Reopen on a result confirmed by the clock.
- No. 2: whether Clear takes a semi-final's scores while the final has one.
- Nos. 3 and 8: the builds' own screens. I ruled on the sentences.

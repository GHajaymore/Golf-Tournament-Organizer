# Golf rulings, 28 Dec 2026 (k): correcting a card after the next round is played; flag the card; play-off nos. 10 and 11

Golf Product Lead (an AI role), answering as a golf professional would. This is an AI's reading of the Rules, not a
person's opinion and not a ruling from The R&A or the USGA. Nothing run, no code read for this file. Clubs and people are invented.

**What I read at the source tonight, and what I did not.**
- Read on randa.org (Rule 20 page): 20.1b(2) and (3), 20.2d(1) and (2), 20.2e(1) and (2), 20.2f, 20.3.
- Read in the main session's saved copies of randa.org pages: 3.2a(5); 3.3b(3) and (4); Committee Procedures 6C(4) and (5).
- NOT read: 3.3b(2) in full (two lines only), 3.2c on handicaps in a match (two lines only), Committee Procedures 5A and 5D,
  and the rest of 6C. Where I rely on those it says "as far as I know".
- These are the Rules of Golf of The R&A and the USGA. There is no separate "PGA rule": the PGA, the PGA Tour and clubs play
  by these Rules, each with its own Terms of the Competition.

# JOB 1. For Ajay: may a card be corrected after the next round or match has been played?

**Short answer.** Yes, when it is the committee putting right its own mistake: the Rules set no time limit on that. No, when
it is a player changing a score he has handed in. And whatever is corrected, a match that has been played is not wiped out
by it. The app should allow the committee's correction, warn, and never move a draw by itself. That is what 28j ruled; two
points of it are corrected below.

## (a) Is it allowed, by whom, until when

| Who changes what | Stroke play | Match play |
|---|---|---|
| **A player or marker changing a card** | Until the card is returned. After that the player may not change it (Rule 3.3b(2), as far as I know; read in part) | There is no card. The result is final when the committee's terms say so, such as when it is posted (Rule 3.2a(5), read). After that a player can reopen it only if the opponent gave wrong information and knew it (Rule 20.1b(3), read) |
| **The committee correcting its own slip** (typed 5 for 4, added wrong, wrong handicap applied, wrong winner posted) | Allowed with no time limit, even after the competition has closed. The Rule says it should be corrected and the results amended (Rule 20.2d(2), read) | The same Rule, the same words: "even after the result of a match is final" |
| **A wrong score the player himself returned** | Not "corrected" to the true figure. A score too high stands. A score too low disqualifies him, even after the close, unless it was a penalty he did not know of (Rules 3.3b(3) and 20.2e(2), read). Where a medal qualifies for match play, the medal closes for him when he tees off in his first match | Does not arise: no card |
| **A wrong handicap** | Adding up and applying the handicap is the committee's job (Rule 3.3b(4), read), so a wrong one is the committee's slip: corrected, no time limit | A player who declares a handicap too high is disqualified; too low stands (Rule 3.2c, as far as I know). After the match is final, only by Rule 20.1b(3) |

**And the draw that came from it.** The one place the Rules speak of this is Committee Procedures 6C(5) (read): a handicap
wrongly applied in a qualifying round gives a wrong match-play draw. The committee should deal with it "in the fairest way
possible" (R&A, Committee Procedures 6C(5)) and should consider amending the draw and cancelling the matches affected. Once
the SECOND round of match play has started, it is too late to correct the draw.

## (b) Is it normal
The committee correcting a typing or adding slip: yes, ordinary, and usually within a day or two. A correction that reaches
back past a played semi-final is rare, and when it happens it is a committee meeting, not a clerk's keystroke.
**A league's own conditions decide most of this.** A league table is not in the Rules of Golf: the Terms of the Competition
set the points, the tie-break, when a result is final and how late it may be questioned. As far as I know, leagues commonly
write a deadline, such as a number of days after the result is posted, or "before the next stage starts". I give no figure
for how many do.

## (c) What must NOT happen as a result
1. A match that was played disappears, or is shown as "to play", or is paired again by the save. (This is the fault found.)
2. A draw changes by itself, with nobody deciding.
3. A draw is changed after the second round of match play has started.
4. A player's returned score is quietly lowered, or a card is changed by a player after it is returned.
5. The table is left showing a figure the committee knows is wrong.

## (d) What TourneyHQ should do. DECIDED
- **Allow** the committee (organizer or assistant) to correct a card at any time. Refusing would break Rule 20.2d(2).
- **Warn** at the save when a play-off or knockout has been drawn or played from that table.
- **Never** let the save move the draw. The committee decides, with its own press.
- **Refuse** only a change that would rewrite who won a play-off match whose next match already has a score.
- **After launch:** a league setting "results are final N days after posting", so a club can write its own deadline.

**Example.** Four clubs, zz-Ardlui, zz-Balfron, zz-Crieff, zz-Doune. Semi-finals played on Sat 9 Jan, the final due Sat 16 Jan.
On Mon 11 Jan the secretary finds a week-1 card typed 5 for 4, which changes who should have been fourth.
- She corrects it: allowed, and the table shows the truth.
- The app says the table changed after the draw and that the play-offs stand as drawn.
- The final has not started, so the committee may still cancel the semi-final affected and draw again. That is its choice.
- Had she found it on Sun 17 Jan, after the final: the table is still corrected, the draw is not, and the final stands.

## What changes in 28j
| 28j said | Corrected |
|---|---|
| "Committee Procedures treat a wrong qualifying score found after match play has begun ... (Section 6C, as far as I know)" | Wrong as stated. 6C(5) is about a HANDICAP the committee misapplied in a qualifying round. I apply it to a league table by likeness (Rule 20.3: a case the Rules do not cover is settled reasonably and consistently). It also gives a limit I did not have: the second round of match play |
| "Rule 20.1b: no later claim reopens it except for facts the opponent could not have known" | Loosely put. 20.1b(3): the player did not know the facts, AND the opponent gave wrong information and knew it |
| No. 5: "The semi-finals stand" | Softened. They stand **unless the committee cancels them**, which it may do until the final starts. The app's behaviour is unchanged: kept, told, and the committee's press (clear the semi-final's result, then Draw the play-offs again). The card's line gains: `The committee may still draw again until the final starts.` |
| No. 1: the champion is the winner of the final as played | Stands as the app's default. For a play-off that is only a final, the Rules give no single answer: the match is final, and the title is the committee's to decide fairly. The app keeps what was played and offers the replay |
| The rule itself, and nos. 2, 3, 4, 6, 8, 9 | Unchanged. 20.2d(2) was not cited in 28j and is the Rule that lets the correction be made at all |

# JOB 2. Flag the card. The recommendation, which is the decision

**DECIDED: a card on which one person's figure for a hole was replaced by another person's is not a clean card. The
smallest form of that goes in BEFORE opening, with the release of Fri 22 Jan. The rest waits until after opening.**
I disagree in part with "after opening", and say so plainly: see no. 6.

**1. Is it worth a flag.** Yes, in two cases only.
| Case | Flag |
|---|---|
| The same person puts right their own figure | **Never** |
| Player and marker differ, the card not yet certified | No. Settling it is their job before the card is returned (Rule 3.3b). It is flagged only if the card is then certified WITHOUT the other one seeing the figure kept: see no. 4 |
| A figure the desk typed is replaced from a phone | **Yes.** The committee's own record was changed |
| The desk replaces a phone's figure | No: the committee did it knowingly. The player sees it on his card |
| A hole on a card nobody has certified | No more than "not certified", which is flagged today |
| Any figure changed after the card was certified | **Yes, always** |

**2. Where.** Stroke play: yes. Stableford: yes (a stroke changes the points). Sides with one card: yes, as stroke play. A
league week: by its format. Match play by hole results: yes, only where the two sides gave different results for a hole.
A casual round: no, it has no committee.

**3. What the flag does.** It takes the card out of the one-press approval and into Needs attention. It does not hide the
card from the board and does not refuse a close: the close names it, as it names an unsigned card. The organizer or an
assistant settles it by opening the card, where the row reads `Hole 7: 5 from zz-Ann Lee, 4 from zz-Bo Park. 4 is kept.`
with `Keep 4` and `Change to 5`. Either press clears the flag. The player sees one line on My card while it stands:
`Hole 7 was entered as 5 and as 4. The committee is checking.`

**4. Both have certified the kept figure since.** The flag falls by itself. Certifying is the agreement Rule 3.3b asks for.
It does not fall where the figure replaced was the desk's: that one waits for staff.

**5. Other flags.** None now. Not a score far out of line (a 12 is golf, and a list everybody sweeps is worth nothing). A
hole picked up in stroke play is already "holes missing". A marker's silence is already "not certified".

**6. When.** Before opening, the smallest honest form: the card joins Needs attention with the one line of no. 3, and is
left out of the one-press approval. No new presses, no line on My card, no falling by itself: she opens the card and
approves it as she does today. Why a club cannot open without it: approving a card is the committee saying "this is the
card he returned". Approving, unseen and in one press, a card on which the marker's 5 became the player's 4 is the one
thing a marker exists to prevent. After opening: `Keep` and `Change`, the player's line, the automatic fall, match play.
If the Principal Engineer finds the replaced figure is not stored anywhere, that is a different size: it comes back to me
the same day, and until then the approval's button says what it does: `Approve 22 cards as entered`.

**Worked examples.**
- *No. 1.* zz-Bo Park marks zz-Ann Lee: 5 on hole 7. zz-Ann changes it to 4 on her phone. Not certified yet: no flag. She
  certifies; zz-Bo has not seen the 4: flagged. Control: zz-Ann types 5, then 4 a minute later herself: never flagged.
- *No. 3.* 24 cards, 23 clean, zz-Ann's flagged. One-press approval reads `Approve 23 cards`. Needs attention: 1. The board
  shows her on the 4, not final. At Close she is named with the unsigned.
- *No. 4.* zz-Bo opens the card, sees 4 and certifies. Both have now certified the 4: the flag is gone, 24 clean, one press.

# Play-off, nos. 10 and 11 (also added to the end of 28j)

**10. DECIDED: yes, part 1 is right, and not only for the first release.** A semi-final's winner changed by a correction,
the final drawn and not played: the final is kept as drawn, said, until she presses Draw again. **28j no. 7's "it saves and
the final follows the new winner" is WITHDRAWN.** With 6C(5) read, kept-and-told is nearer the Rules than a draw that moves
by itself. One condition: it is said AT THE SAVE, not only on the Play-offs card. What a club could otherwise do wrong: play
the final with the club that lost the corrected semi-final. Words at the save: `Saved. zz-Doune now wins this semi-final, and
the final is still drawn as zz-Ardlui v zz-Balfron. Draw the play-offs again to put zz-Doune in it.`

**11. DECIDED: the seed it was drawn with.** A seed is a fact about the draw, not about today's table; the table beside it
shows the place now, and the card's line says they differ. If part 1 does not store the seed as drawn, print NO seed on a
fixed draw. Never today's place in the seed's position.
**Example.** Final drawn `(1) zz-Ardlui v zz-Balfron (2)`; corrected table puts zz-Balfron 4th. The card still reads
`(1) zz-Ardlui v zz-Balfron (2)`; the table reads zz-Balfron 4th on 8.5; the line says the table changed after this draw.

## Not checked
- `card-review.ts` and whether a replaced figure is stored (the flag's size rests on it).
- Whether a marker certifies in the app today, or only the player (no. 4 assumes both can).
- Rules 3.3b(2), 3.2c, Committee Procedures 5A and 5D: not read in full tonight.

# Amendment, 28 Dec 2026, late: one number per hole, and the flag is DROPPED

Two rulings by Ajay tonight:
- ONE number per hole in the app; a player and marker who disagree settle it on the paper card and the organizer enters
  the answer.
- "no if card is signed, that means it is true and acceptable to both parties": no flag for a card changed after signing.
So **everything in JOB 2 above is WITHDRAWN**: the two-figure line, `Keep 4` / `Change to 5`, the player's line, every
flag case, and no. 6's "before opening, 22 Jan". No code read, nothing run. Read tonight in the saved R&A text: Rule
3.3b(1) (its end) and 3.3b(2), whole.

**Is Ajay right about the game?** Yes, on both. A disagreement over a hole goes to the committee before the card is
handed in, and the committee decides (Rule 3.3b(1): a marker may refuse to certify a hole and the committee then decides
the score; 3.3b(2): the player raises any issue with the committee). The card that is returned carries one figure, and the
signatures are the agreement.

## 1. What is left to flag: nothing. The flag is dropped
- **(a) A hole changed after signing: nothing is left.** By the main session's reading of the code tonight, a certified
  card takes no more scores, and a change by its player or the committee takes the signature off, so it must be certified
  again. A card that reads "signed" is therefore, by construction, the card as signed. The changed card is "Not certified",
  which Needs attention already lists and the one-press approval already leaves out. The UX Writer's line
  (`zz-Bo Park changed hole 7 after this card was signed. It now reads 4.`) says something true, but there is no state
  left for it to be shown in. It is not built.
- **(b) A figure the desk typed, replaced from a phone before signing: not needed.** Before signing nothing is agreed yet,
  so there is nothing to protect: the card is still being written, and the signature that follows is the agreement on
  whatever it then holds. If the desk has decided a hole, it enters the answer and approves the card.
- No other case earns a flag (no. 5 above stands: none).
**Example.** zz-Ann Lee signs with 5 on hole 7. Her marker zz-Bo Park opens the card and makes it 4. The signature comes
off: 23 of 24 clean, the one press reads `Approve 23 cards`, and her row says `Not certified yet`. She certifies the 4: 24
clean. Nothing new was needed to catch it.

## 2. A club with no paper cards. DECIDED: keep today's two presses, unchanged
The phone's "this card is wrong" (stroke play) and "That's not right" (match play) are the paperless walk to the scoring
table. They carry no second number, so they fit Ajay's rule: the press says only "the committee must look". The settling
stays manual: the organizer asks the two people and enters the one answer. The card or result stays off the board until
then, as today: a result the committee has been told is wrong should not stand as a result. Taking the presses out would
leave a player at a paperless club with no way to do what Rule 3.3b(2) tells him to do. Not checked: that neither press
asks for a figure.
**Example.** zz-Ann sees 5 on hole 7 and says it was 4. She presses that the card is wrong. Her card leaves the board. The
organizer rings zz-Bo, types 4 on Score entry and approves. Only one figure was in the app at any moment.

## 3. The guide's sentence
`The app keeps one score for each hole. If a player and a marker disagree, they note it on the paper card, or the player
says on their phone that the card is wrong; you decide, and enter the one score on Score entry.`

## 4. Timing
Nothing to build, before opening or after. The guide's sentence goes in with the next change that touches the guide.

## 5. Play-offs drawn again: played semi-finals
**DECIDED: kept where the same two clubs still meet; a played semi-final the new draw would change must be cleared first.**
Committee Procedures 6C(5) speaks of cancelling "the matches affected", not all of them.
Under the press: `Semi-finals already played are kept where the same two clubs still meet. Clear the result of one that
would change, then draw again.`
**Example.** Semis played: zz-Ardlui beat zz-Doune, zz-Balfron beat zz-Crieff. The corrected table puts zz-Ettrick fourth.
Draw again is refused until zz-Ardlui v zz-Doune is cleared; then zz-Ardlui v zz-Ettrick is to play, and zz-Balfron's win
over zz-Crieff is kept as played.

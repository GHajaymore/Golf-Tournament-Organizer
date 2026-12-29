# Words, one batch (UX Writer, an AI role, 29 Dec 2026)

Rulings read: 28h no. 14, 28j section 6, 28n no. 1, 29a. Names checked in the main checkout at 5c6e42ae0. **Nothing run, no screen seen.**
All clubs and people invented. SIGNED = build it word for word. MY WORDS = build mine; the reason is beside it.

**Parts 1 to 3 are final. Build from them.**

## 1. League (being built now)
| # | Where | Text | |
|---|---|---|---|
| 1a | Draw, the press that lost to another | `The play-offs were drawn on another screen first, so nothing was drawn here. Reload to see the draw as it is.` | MY WORDS |
| 1b-1 | Final, the semi-finals have other winners now | `The semi-final results have changed since this final was drawn. By the results now, the final would be zz-Doune v zz-Crieff. This draw stands unless the committee draws it again.` | MY WORDS |
| 1b-2 | Final, a semi-final without a winner now | `The semi-finals do not both have a winner now, so these may not be the clubs for this final. This draw stands unless the committee draws it again.` | MY WORDS |
| 1b-3 | Semi-finals (8 clubs), the quarter-finals have other winners now | `The quarter-final results have changed since these semi-finals were drawn. By the results now, the semi-finals would be zz-Ardlui v zz-Doune and zz-Balfron v zz-Crieff. This draw stands unless the committee draws it again.` | MY WORDS |
| 1b-4 | Semi-finals (8 clubs), a quarter-final without a winner now. Not in 29a | `The quarter-finals do not all have a winner now, so these may not be the clubs for these semi-finals. This draw stands unless the committee draws it again.` | NEW |
| 1c-1 | Quarter-finals refused, one semi-final has a score | `A semi-final has a score, so the quarter-finals cannot be drawn again. If the committee has decided to replay it, clear its scores on Score entry, then draw the quarter-finals again.` | SIGNED |
| 1c-2 | Both have | `The semi-finals have scores, so the quarter-finals cannot be drawn again. If the committee has decided to replay them, clear their scores on Score entry, then draw the quarter-finals again.` | SIGNED |
| 1c-3 | The final has one too | `The semi-finals and the final have scores, so the quarter-finals cannot be drawn again. If the committee has decided to replay them, clear their scores on Score entry, then draw the quarter-finals again.` | SIGNED |

Why:
- **1a.** The first draft did not say that her press did nothing, and "then press" sends her to redraw a draw that is probably right. **"Reload" is needed:** `LeagueDraw` refreshes only on a lock, so her screen still shows the old draw. `Reload to see the draw as it is.` is already the app's sentence for a knockout draw (`knockout-results.ts:72`).
- **1b-1, 1b-3.** "those results" can be read as the old ones. "By the results now, the final would be" has the shape of the season table's line (28j section 6), which stays as it is.
- **1b-2, 1b-4.** "may change" beside "stands" says two things: the draw does not change by itself (28k (c) 2). And "not finished" is untrue where a corrected semi-final is now level and waits for its play-off hole. "a winner" is true of both. **Condition:** shown whenever the round before lacks a winner; 1b-1 and 1b-3 only when every meeting there has one.
- 1c: the button itself reads `Redraw this week`. "draw the quarter-finals again" is a plain verb and does not name a button, so nothing is wrong. An approved or signed-off card is refused by Clear in its own words, a second step she is told of there.

## 2. Entry files (being finished now)
| # | Where | Text | |
|---|---|---|---|
| 2a | One line, before | `zz Tom is on this list with no email, and a zz Tom with an email is already in the field. Both will be in the field. If they are one person, remove one on Entries.` | SIGNED |
| 2b | One line, after | The same with `Both are in the field.` | SIGNED |
| 2c | Several, before | `3 lines have no email, and players of those names with an email are already in the field: line 2 (zz Tom), line 5 (zz-Ann Lee), line 9 (zz-Bo Park). All of them will be in the field. If two of them are one person, remove one on Entries.` | MY WORDS |
| 2d | Several, after | The same with `All of them are in the field.` | MY WORDS |
| 2e | More than three names | `10 lines have no email, and players of those names with an email are already in the field: line 2 (zz Tom), line 5 (zz-Ann Lee), line 9 (zz-Bo Park) and 7 more.` then as 2c or 2d | SIGNED |
| 2f | Published | `withdraw one on Entries` for `remove one on Entries`, in 2a to 2e | SIGNED |
| 2g | Add, the ID is only the member's, not launched | `zz Tom is already in the field under that name, and Members gives handicap ID 7001 to that name. If this is a different zz Tom, add their email, then add them again. With no email, remove the one already entered and add both, each with their own handicap ID.` | MY WORDS |
| 2h | Add, 7001 is on the entry itself | `zz Tom is already in the field with handicap ID 7001.` | SIGNED |

Why:
- **2c, 2d.** "Each name will be in the field twice" is untrue when two lines have one name, or two of that name are in already. The new words are those of 28h no. 9's plural, so she reads one sentence, not two kinds.
- **2g.** No button reads `Add`. It reads `Add to field`, and `Add late entry` once launched (`RegistrationClient.tsx:1780`). "then add them again" is true of both. "their own": else both could be given 7001.
- **2g has the forms `namesakeInFieldWords` already has; keep its branches, and change only the end:**
  - Launched, and the first loses nothing: `With no email, withdraw the one already entered, add this one with their own handicap ID, then press Put back beside the first.`
  - The first would lose their place, or is entered with an email: `With no email, make this one's name different, such as with a middle initial, then add them again.`
  - A guest (no Email box): the same without `add their email, then add them again. With no email, `.
- **2h where the first is withdrawn or disqualified:** main's own two sentences, with `with handicap ID 7001` where they say `under that name`. Never "already in the field" for those two.
- **28h no. 12, sentence A, has the same fault:** `add them with Add player and give their email`. Nothing on Entries is called Add player. Where it is built: `If it is a different person, add them under Add someone new, with their email.` More than one line: `If one of them is a different person, add them under Add someone new, with their email.` On the new Entries the heading is `Add players`: there, `under Add players`.
- Debt, not for this change: main's three `press Add again` (`entry-member.ts:310-321`). Correct them with 2g if the tests allow it in one pass.

## 3. The guide, a group of one (being finished now)
| # | Where | Text | |
|---|---|---|---|
| 3a | `guide-steps.ts`, Tee times & draw, in **Change a saved sheet without a re-draw**, straight after `A group left with two or three players is said under the draft.` | `When a group has one player, **Tee times & draw** says so above the groups, so you can move somebody before you publish. In stroke play a player sent out alone needs somebody to mark their card.` | SIGNED |

SIGNED, 29 Dec 2026, UX Writer: parts 1 to 3.

## 4. The January score release: the guide on a hole with no score
| # | Where | Text | |
|---|---|---|---|
| 4a | `guide-steps.ts:610`, in place of `Work through **Needs attention** (for example “Incomplete — 14 of 18”) with [[Approve anyway]] where right.` | `Work through **Needs attention** with [[Approve anyway]] where right. You can approve a card that has no score on a hole. In stroke play that card has no total, and once the round is closed the player has no place in it. In Stableford the hole counts 0 points. In Modified Stableford it counts −3 points once the round is closed.` | MY WORDS |

- Same facts as 29a no. 7, in the box's own words: "a hole with no score" and "no place in it" are what she reads at Close. "left blank" would be a second name for one thing, and "In stroke play it has no place" said it of the card.
- It replaces my own line for `:610` in the score paper, section 4 ("Also found, same change"). The rest of the paragraph stays, from `An {organizer} can [[Reopen]]`.

## 5. The scores file
| # | Where | Text | |
|---|---|---|---|
| 5a | A match left: its result stands, and the file has another | `zz-Ann Lee v zz-Bo Park: this result stands and was left as it is. The file has zz-Bo Park winning 2&1, the match has zz-Ann Lee winning 3&2.` | MY WORDS |
| 5b | The same, one side level | `The file has it halved, the match has zz-Ann Lee winning 3&2.` | NEW |
| 5c | The same, a file of who won each hole. One hole | `The file has hole 7 to zz-Bo Park, the match has it halved.` | NEW |
| 5d | Two or three holes. More | `The file differs on holes 7 and 12.` `The file differs on 5 holes.` | NEW |
| 5e | A player's card left because its match stands | `zz-Ann Lee’s card is in a match whose result stands, and was left as it is. The file has 4 on hole 7, the card has 5.` | NEW |
| 5f | Under the list, once: matches | `To change it, an Organizer can reopen the match on Score entry.` More than one: `To change one, an Organizer can reopen the match on Score entry.` | MY WORDS |
| 5g | Matches the same as the file, counted | `6 match results already agree with the file.` One: `1 match result already agrees with the file.` | NEW |
| 5h | A cup session with no lineup | `Session 2 has no lineup yet, so these cards have no match to go to. Set the lineup on Team cup, then import the file again.` With `Set the lineup on Tee times & draw` where `cupLineupPlace` says so | SIGNED |
| 5i | Nothing written, some differ | `Nothing was imported.` then the lines | SIGNED |
| 5j | Nothing written, every card the same | `Nothing was imported. All 24 signed cards already match the file.` | SIGNED |
| 5k | A card left that staff approved and nobody signed | `zz-Ann Lee’s card is approved and was left as it is. The file has 4 on hole 7, the card has 5.` | MY WORDS |
| 5l | The count where some were approved and some signed | `23 signed or approved cards already match the file.` All of one kind: `signed` or `approved` alone. One: `1 signed card already matches the file.` | MY WORDS |

**5a is the line nobody had written.** One form for a result somebody confirmed and one the clock confirmed: "stands" is true of both.
- `3&2`, not "3 and 2": the app draws it so everywhere (`match.ts:272`).
- **The way out is said once, under the list,** not on every line: with six matches left Golf's sentence would come six times. "an Organizer", because the button is drawn for nobody else (`ScoreEntryClient.tsx:3006`).
- 5k, 5l: "signed" is untrue of a card only staff approved. The score release already keeps the two words apart.
- **For the builder:** `ScoreImport` draws every one of these lines in the danger colour with a warning mark. Nothing went wrong: plain text for lines left and counts, danger only for a row that could not be read. And no `Imported 0 rows.`

A list of several, whole:
`Nothing was imported.`
`zz-Ann Lee v zz-Bo Park: this result stands and was left as it is. The file has zz-Bo Park winning 2&1, the match has zz-Ann Lee winning 3&2.`
`zz-Cy Park v zz-Di Ode: this result stands and was left as it is. The file has it halved, the match has zz-Cy Park winning 1 up.`
`6 match results already agree with the file.`
`To change one, an Organizer can reopen the match on Score entry.`

## 6. The league with no final drawn
### (b) The card
| # | Where | Text | |
|---|---|---|---|
| 6a | Title | `No champion yet` | SIGNED |
| 6b | Top 2 | `The top 2 clubs play a final. It has not been drawn.` | SIGNED |
| 6c | Top 4 | `The top 4 clubs play semi-finals and a final. They have not been drawn.` | SIGNED |
| 6d | Top 8 | `The top 8 clubs play quarter-finals, semi-finals and a final. They have not been drawn.` | SIGNED |
| 6e | Staff, no week for it, Top 2 | `Add a round for the final on Rounds & formats, then draw it.` | SIGNED |
| 6f | Staff, Top 4 or 8 | `Add 2 rounds for the play-offs on Rounds & formats, then draw them.` (Top 8: 3) | SIGNED |
| 6g | Staff, some of the weeks are there | `Add 1 more round for the play-offs on Rounds & formats, then draw them.` (`Add 2 more rounds`) | NEW |
| 6h | Staff, the week is there and not drawn | `Name the pairs for Week 4 on Teams & pairs, then draw it.` | MY WORDS |

### (c) Refused at Make results final
| # | Where | Text | |
|---|---|---|---|
| 6i | Top 2, no week | `The final has not been drawn, so there is no champion. To play it, add a round on Rounds & formats and draw it. If the season table decides the title, choose No play-offs in League settings on Teams & pairs and press Save league settings. Then make the results final.` | MY WORDS |
| 6j | Top 4, no weeks | `The semi-finals and the final have not been drawn, so there is no champion. To play them, add 2 rounds on Rounds & formats and draw them.` then as 6i from `If the season table` | MY WORDS |
| 6k | Top 8, no weeks | `The quarter-finals, the semi-finals and the final have not been drawn, so there is no champion. To play them, add 3 rounds` ... as 6j | MY WORDS |
| 6l | The week is there, not drawn | Second sentence of 6i: `To play it, name the pairs for Week 4 on Teams & pairs and draw it.` | MY WORDS |
| 6m | Top 4, too few clubs | `The play-offs are for the top 4, and this league has 3 clubs. In League settings on Teams & pairs, choose Top 2 and play a final, or choose No play-offs if the season table decides the title. Then press Save league settings.` | MY WORDS |
| 6n | Top 8, 4 to 7 clubs | `The play-offs are for the top 8, and this league has 6 clubs. In League settings on Teams & pairs, choose Top 4 or Top 2 and play them, or choose No play-offs if the season table decides the title. Then press Save league settings.` | MY WORDS |
| 6o | The draw, a week short | `The play-offs need 2 rounds after the season, and there is 1. Add a round on Rounds & formats, then draw the semi-finals.` Top 8: `need 3 rounds`, `there are 2`, `Add 2 rounds`, `the quarter-finals`, by the figures | SIGNED |

- "and press Save league settings": choosing alone changes nothing (`LeagueSettings.tsx:350`). `League settings` with a capital is what the fold is called, and what main's own refusal says (`league.ts:936`).
- **6m, a step that led nowhere:** Golf's "Choose Top 2 or No play-offs ... Then make the results final" refuses her a second time after Top 2, because that final is not drawn either.
- 6h, 6l: pairs are named on Teams & pairs; the draw press may be on Tee times & draw, so the sentence names the screen of the first step only.

### (d) The play-offs begun and not finished, and the setting refused
| # | Where | Text | |
|---|---|---|---|
| 6p | Only the final open | `The play-offs are not finished: the final has no result, so there will be no champion.` | MY WORDS |
| 6q | More open | `The play-offs are not finished: the semi-finals and the final have no result, so there will be no champion.` One semi-final: `a semi-final and the final have no result` | MY WORDS |
| 6r | The final level | `The final finished level and nobody has recorded who won the play-off hole, so there will be no champion.` | MY WORDS |
| 6s | The setting changed after a play-off score | `The semi-finals have scores, so the play-offs stay as Top 4.` One: `A semi-final has a score`. Top 2: `The final has a score, so the play-offs stay as Top 2.` Top 8: `The quarter-finals have scores, ... Top 8.` | MY WORDS |

- **6p to 6r are facts and hold no question,** as every sentence in that box since A13. "Making the results final ..." is left to the cards' tail, or it comes twice in a full box. The last line of the box is `Make results final anyway?` **only where the box's heading does not ask already;** on main it does (`Complete “{name}”?`, `Complete anyway`).
- 6s: "stay as they are" did not say what they are. If the refusal also drops her other changes in League settings, add `Nothing was saved.`

### A week drawn before the release: the question
| # | Where | Text | |
|---|---|---|---|
| 6t | Top 2 | `Week 3 counts as the final, so zz-Ardlui is the champion. If Week 3 was a week of the season, add a round for the final on Rounds & formats first.` | MY WORDS |
| 6u | Top 4. Not in 29a | `Weeks 3 and 4 count as the semi-finals and the final, so zz-Ardlui is the champion. If they were weeks of the season, add 2 rounds for the play-offs on Rounds & formats first.` | NEW |

- "counts as" for "is read as". The question itself by the rule under 6p.
- **For Golf:** the other way out is not said here. If Week 3 was a season week and the table decides, she needs No play-offs. If you agree, add: `If the season table decides the title, choose No play-offs in League settings on Teams & pairs instead.`

### Found beside it: a sentence that becomes untrue the day no. 10 ships
Under the Play-offs box in League settings (`LeagueSettings.tsx:293`) main says `The last team round is the final, and the table counts only the weeks before.` That is the fault itself, told as a rule. New:
- Top 2: `The final is a week of its own after the season, and its points are not in the season table. Seeds follow the season table, in the order it is printed. A level final is settled on a play-off hole.`
- Top 4 or 8: `The play-offs are 2 weeks of their own after the season, and their points are not in the season table. Seeds follow the season table, in the order it is printed. A level play-off meeting is settled on a play-off hole.` (Top 8: 3)

SIGNED, 29 Dec 2026, UX Writer: parts 4 to 6.

## 7. New Entries, new Home, Check cards: only what I would change
Read: `wentries` 2e9cb354d (`add-players.ts`, `entries-terms.ts`, `EntriesFolds`, `InvitePlayers`, `PublicLink`, whole or by their sentences; `AddPlayers` and `FieldList` by search), `whome` 25d6201d3 (`home-also`, `home-card`, `home-dock`, `publish-lines`, `FinalConfirm`, by their sentences), `wsheet1` da430b30a (`check-cards.ts`, `sheet-state.ts`, whole). A sentence not listed is one I would keep or did not reach. **UNTRUE** = says something that is not so; do those first.

### New Entries
| # | Where | Now | New |
|---|---|---|---|
| 7a | `EntriesFolds`, all three | The fold's name, then the card inside says it again: `Withdrawn (2)` / `Withdrawn (2)`, `Recent changes to the field` twice | The fold keeps its name. The card inside draws **no title** when it is in a fold (it keeps the name for a screen reader) |
| 7b | The same, the ruling | Fold `Committee ruling`, card inside `Disqualification`: two names for one thing | Fold `Disqualification`, no title inside. It holds nothing else |
| 7c | `add-players.ts`, under the form | `Auto-confirms while under capacity; overflow goes to the waitlist.` | `A new name goes into the field while there is a place, then onto the waiting list.` |
| 7d | The same, an index | `Indexes aren't read from GHIN automatically yet — type this player's index as GHIN shows it.` | `Type this player’s index as GHIN shows it. The app does not read it from GHIN.` |
| 7e | `tickedAnswer` | `Added 0 · no mobile for zz-Ann Lee — not entered · add their details under Manage members, then pick them again.` | `Nobody was added. zz-Ann Lee has no mobile number, which this tournament asks for. Add it under Manage members, then press again.` She keeps her ticks, so nobody is picked again. Some added: `Added 3. zz-Ann Lee was not added: no mobile number, which this tournament asks for.` |
| 7f | `tickedAnswer` | `2 waitlisted` | `2 on the waiting list` |
| 7g | `ROSTER_EMPTY` | `The roster is empty. Everybody you add as somebody new, or from a list, joins it, so next season's field is a few presses. Or bring in your whole members list now and tick who is playing.` | `You have no members yet. Everybody you add as somebody new, or from a file, joins Members, so next time you only tick who is playing. Or import your whole members list now.` |
| 7h | `AddPlayers:417`, under the way `Club members` | `Add from the club roster` | `Tick who is playing` ("roster" is not on the menu: it says Members) |
| 7i | `AddPlayers:272` | `Couldn't add that signup.` | `That player was not added. Try again.` |
| 7j | `entriesDetail` | `unlimited field` | `no limit on the field` |
| 7k | `PublicLink:133` | `The link is live but this tournament is not taking entries — anyone who follows it is turned away (…).` | `The link works, but this tournament is not taking entries now, so anybody who opens it is turned away (…).` |
| 7l | `PublicLink:182` | `Most tournaments don't need it — every extra required field costs you entries.` | `Most tournaments do not need it.` The rest is a claim nobody has measured |
| 7m | `InvitePlayers`, the note | `Share the sign-up message and link. (Direct sending to a WhatsApp group needs the WhatsApp Business API — for now this opens a share sheet you confirm.)` | `WhatsApp, SMS and Share open your own app with the message ready, and you press send there. TourneyHQ sends nothing itself.` |
| 7n | `InvitePlayers`, no link | `Open entries first — the sign-up link doesn’t exist until you do, so there is nothing to invite anyone to yet.` | `There is no sign-up link until you press Open entries.` |

### New Home
| # | Where | Now | New |
|---|---|---|---|
| 7o **UNTRUE** | `event-next.ts:691, 721, 748, 754`: a cup session of match points, all over | `Close Session 1`. It opens a round with no tick to close it, and it stays once Session 2 is announced | No sentence can cure it: a session with no tick (`closingTickShown`) is never the closing job. The job is the next session's own, in its own words. Until there is one: `Session 1 · every match is finished`, with no press |
| 7p **UNTRUE** | `event-next.ts`, `underWayText` and `part-played`: the same session, still playing (an open knockout too, by the same function) | `Session 1 is being played. It can be closed once the last match is finished` | `Session 1 is being played`. The second sentence only where the round has the tick |
| 7q | `FinalConfirm:53` | `Go to Reports` | `Go to Results` (the menu's name) |
| 7r | `REOPEN_SAYS` | `... Rounds stay closed — re-open the round you need to change its cards — and you can complete the tournament again afterwards. ...` | `The boards stop reading Final. Rounds stay closed: reopen the round whose cards you need to change. Then press Make results final again. The champion and prize winners go back to be confirmed again. Prizes measured on the course, such as nearest the pin, keep their winners.` |
| 7s | `FinalConfirm:102, 105, 207` | `Complete “{name}”?` · `Complete anyway` · `Complete it`, under a press named `Make results final` | Heading `Make results final?` · `Make results final` · `Keep playing`. All three together, with K7-a, and the guide's `[[Complete anyway]]` the same day. The heading asks, so the body never does (6p) |

### Check cards
| # | Where | Now | New |
|---|---|---|---|
| 7t **UNTRUE** | The second press while cards are to come | `Close Round 1 without them` | `Close Round 1 now`. A card entered and not signed is among "them", and it counts as it stands |
| 7u | The state line, a disputed card | `11 of 12 cards returned. 1 result is disputed.` | `1 card is disputed.` / `2 cards are disputed.` For matches: `1 match is disputed.` |
| 7v | `closeAsks`, a cut follows | `Finish the round and make the cut anyway?` | `Close Round 1 and make the cut anyway?` (ruled in 28f no. 3; the function needs the round's name) |
| 7w | The held and Open docks | As first built | Signed on 28 Dec in `words-check-cards-2026-12-28.md` and **not in this head**: `Waiting for Week 4’s day.` and the two Open lines |

SIGNED, 29 Dec 2026, UX Writer: part 7, except 7o, where the job itself is QA's and the Principal Engineer's.

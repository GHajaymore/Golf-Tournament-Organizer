# Course cards

> Moved out of `CLAUDE.md` on 2026-10-24, verbatim, so that the file every session reads stays short. Read this when your task touches: card validation, the catalogue, `--revalidate`. Index: `CLAUDE.md`.

## Course cards: measure a guard before you ship it

A wrong card is invisible — a bad stroke index allocates shots to the wrong holes for the
life of the course — so the instinct is to add another check. **A guard that refuses a real
golf course is worse than no guard**, and on 2026-08-23 four separate plausible-looking
guards would each have thrown one away:

- a par range that assumed a regulation course, which made **par-3 courses** unstorable
  (9 holes = 27, 18 = 54);
- sorted-par detection on a **nine**, where 3,3,3,3,4,4,4,5,5 is a real executive routing,
  not a scrambled card — nine values across three pars is too small a sample;
- treating a **flat card** as a placeholder, when every one in the catalogue was a genuine
  par-3 course with a real per-hole stroke index;
- refusing a card that disagreed with the source's own stated par, whose single observed
  catch was a **real par-72 course** whose `par` field described one nine.

The yardage version of this actually landed: a re-validation pass cleared 33 good cards
because their yardage was missing or odd. Yardage is optional and nothing scores off it —
it must never be why a card is thrown away.

So before adding or tightening a card rule:

1. **Judge the real catalogue first, READ-ONLY.** `--revalidate` is not a report — it
   **DESTROYS every card it refuses**, writing `pars`, `yards` and `strokeIndex` back as
   empty strings. That is precisely how 33 good cards were lost, and re-fetching them costs
   API quota at 500 requests a day. This file used to describe it as costing no quota and
   say nothing about the wipe, which reads like a safe check. It is not one.

   So write a throwaway script that reads `courseCatalog`, calls `cardRefusal` on each row
   and PRINTS what would go — no `update` anywhere in it. Run that, read it, delete it.
   Against 892 stored cards on 2026-09-04 it took seconds and refused nothing, which made
   the real command a proven no-op before it was run.
2. **Look at what it would refuse, by name**, before believing the count — which is only
   possible if step 1 came first. A rule that clears a large slice is wrong about golf, not
   right about the data.
3. **Use `cardRefusal`** — do not reimplement the range in a script. An ad-hoc checker that
   omitted the par-3 exemption reported three good courses as failures. Judge pars and
   stroke index only: pass an empty yards array, exactly as `revalidateStored` does, or the
   range check on yardage takes good scoring data down with it.

## GolfCourseAPI is on demand only (Ajay, 7 Nov 2026: "Switch it off")

The provider's terms forbid compiling its dataset. The walk (`importGcaSlice`, the 676-term search list,
`scripts/import-golfcourseapi.ts`) is **deleted**, not parked. The one daily cron (`api/cron/course-catalogue`) walks
OpenGolfAPI only (open data, ODbL, credited beside results) and must never reach `golfcourseapi-live.ts`;
`golfcourseapi-on-demand.test.ts` fails if it does, or if a GolfCourseAPI importer comes back.

What it does now (`services/golfcourseapi-live.ts`, called from `services/course-directory.ts`):

- **Search**: the stored catalogue first; then the open directory (OpenGolfAPI); only when both have nothing, ONE
  GolfCourseAPI search for what the organizer typed (never while typing as you go: `localOnly` asks no network).
  Hits are ids `gca:<id>`. It shares the per-person hourly budget (`directoryBudget`) with every other live door.
- **Pick**: `fetchDirectoryCourse("gca:..", live)` fetches that ONE course, judges it with `cardRefusal` (`gcaCard`) and
  upserts it into `CourseCatalog`, so the next club asks us. A refused card is stored as its reason, never as a
  card, and never blanks a card already held. Re-check against source (`fetchLiveDirectoryCourse`) reads without storing.
- **Whose card** (row 12, the Golf Pro, 9 Dec 2026): the provider lists tee sets by gender, and the women's card
  can have its own pars and index. `gcaCourseCard` makes the course's ONE card the men's complete card, otherwise
  any complete card; one gender only or identical cards keep the first complete card as before. The set it came
  from is marked `cardFrom: true` on the stored catalogue tees (`CourseCatalog.tees`; not the `cardFrom()` function
  of `domain/course-directory.ts`). That card is a fallback for the STROKE INDEX only, never a set's par: every set
  keeps its own `par_total`. The mark is not carried to a club's course: import copies each tee's named fields only.
- **Down or slow**: a 6 second timeout; any failure returns the plain-words notice (`GCA_UNAVAILABLE_NOTICE`) and
  never throws, and the paste box and manual entry stay beside it. No `GOLFCOURSE_API_KEY` means silence, not a notice.
- Courses already stored (`gca:` rows) stay. The key is configuration: never log it, never put one in a test.

## Loading the catalogue into production (J29, 2026-11-06)

Nobody holds production's database credentials (CLAUDE.md), so the dev catalogue reaches production
through the app, by the owner:

1. `DOTENV_CONFIG_PATH=<main checkout>/.env npx tsx scripts/export-catalogue.ts [outDirOrFile]` reads the
   LOCAL dev database only (it refuses any other host) and writes ONE JSON file outside the repo
   (default `Documents/Apps/Golf Tournament App/catalogue-exports/`; it refuses a path inside the repo).
2. On `/owner`, the **Course catalogue** card takes that file. The browser checks the format/version and
   sends it in chunks (`chunkRows`: 100 rows and 600 KB at most per request, under a server action's 1 MB
   body limit); the server (`loadCourseCatalogue`, owner only, `services/catalogue-load.ts`) judges every row
   with `judgeRow` (`domain/catalogue-load.ts`), which calls `cardRefusal`.
3. **Never delete: a usable stored row is never touched, an unusable one is filled, and an empty value
   never replaces a stored one.** A refused card is SKIPPED and counted, never stored blank. The card
   reports loaded / updated / unchanged / skipped / refused (gca) and keeps one audit line per load
   (the last 30) in `PlatformSetting` `catalogue-load-log`.
4. **`gca:` rows are never exported and never loaded** (GolfCourseAPI's terms forbid compiling its
   dataset; Ajay). Refused by id, before anything else is read, and counted apart. Only OpenGolfAPI
   (ODbL, credit required — `DIRECTORY_ATTRIBUTION`, shown on the card and beside every catalogue search).
5. Measured 2026-11-06: of the dev rows with an empty `cardProblem`, 334 carry a stroke index of all zeros
   (a placeholder `catalogueRefusal` keeps on purpose, `cardRefusal` refuses). They are not exported, so
   production receives the cards that pass the strict rule: that is the point of the load.

Tests: `catalogue-load.test.ts` (judgement), `catalogue-load.audit.test.ts` (real rows),
`e2e/owner-catalogue-load.spec.ts` (the owner's press).

## An empty box is not a par (C2, 5 Dec 2026)

`saveClubCourse` used to fill a blank par with 4, a blank yardage with 400 and a blank index with 1..18, and
`cardRefusal` passed the invention, so a course saved by its name alone scored against a par-72 nobody played.
Now `clubCardToStore` (`domain/club-course-card.ts`) is the one place: no par and no index in any box means the
course is saved with NO card (`pars: ""`, `strokeIndex: ""`, so `hasCard` is false and launch says "missing"); once
one box is filled every hole needs a par ("Par is needed for hole 7."), and the index is all or nothing ("Stroke index is
needed for hole 7."); a par-only card is stored but reads as no card (launch refuses it) until the index is added
(gross-only scoring is follow-up F-1465-8, not built); "rescore" may not strip the card or index from a course rounds
were scored on; yardage is never invented
(blank stores 0, none at all stores `[]`). Rows saved before this may carry the fingerprint (18 x 4, index 1..18,
18 x 400): `scripts/report-placeholder-club-courses.ts` counts them read-only; what to do with them is the
owner's call. Test: `club-course-card.test.ts`, `club-course-name-only-has-no-card.audit.test.ts`.

### A missing stroke index is never hole order (N-S2b, 11 Dec 2026)

`saveClubCourse` stopped inventing one on 5 Dec; three doors still did. `clubCourses` and `eventCourses` handed the
screens 4s, 400s and 1 to 18 for a missing card, and score entry's course prompt put them in its boxes and saved them.
`assignCardRows` read a pasted table's unlabelled hole numbers as the index. `applySourceCard` wrote the directory's
eighteen zeros over a club's own index. Now the services hand over `[]`, `cardBoxes` (`domain/club-course-card.ts`)
turns a missing column into empty boxes, an unlabelled 1 to 18 row is always the holes (a LABELLED one is the club's
word), `saveCustomCourse` goes through `clubCardToStore`, and a directory card with no index keeps the club's.

**Cards already stored in hole order are SAID, not changed**: `inHoleOrder` (`domain/card-trust.ts`) warns where the
course is picked and scored until somebody verifies the card. Rounds have been scored on them, so nothing is rewritten
and they are not treated as missing. 26 of 1,551 exported directory cards (1.7%) read this way, which is why it warns
and never refuses.

## No stroke index, no strokes (B2, 5 Dec 2026)

A directory card can arrive with pars and an all-zero stroke index (`cardProblems(..., allowMissingIndex)` keeps it on
purpose: the pars are worth having). It is a card for GROSS scoring and not for strokes:

- `needsStrokeIndex` (`domain/no-stroke-index.ts`) is the one answer; `hasUsableIndex` (`lib/courses.ts`) asks it of a stored column.
- `roundCardStatus` is `missing` for a net, both or Stableford round on it (`CardSource.hasIndex`, `indexedVenues`), so launch
  stops; a gross round needs par only and stays ready. A net match with no index is refused in words by `match-from-cards.ts`.
- `holeStrokesReceived` gives a stroke index of 0 (missing) no strokes (it used to read `0 <= PH % n` as true on every hole, so
  a scratch player received 18) and gives an index outside 1..holes (a non-integer or off the card) none either. It does
  not throw: it is a reader of every screen (corrected 6 Dec 2026; this line said "by throwing", which the code does not).
- A round MOVED after publishing is asked the same question (H13-11, 18 Dec 2026): `venueAsked` hands `roundCardLines` the round as
  it would be, and refuses with `movedCardRefusal`. Not a draft, nor a casual round (its home moves with it). A single MATCH given its
  own course (`setMatchCourse`) is not asked yet.
- A round CHANGED after publishing is asked it too (24 Dec 2026): a new format, or gross made net, that the card cannot score is refused
  (`cardStopsTheChange`), and so is the first card of strokes (`courseNotChosenRefusal`). A round already scored off such a card shows words in
  place of its points or net scores (`boardWaitsFor`), and the answer **Keep** is not offered when its card is saved: there is no old card to keep.
- Nothing is made up from the noughts once the tournament is completed either (24 Dec 2026, the fifteenth sheet): **Make results final** asks first and
  names the round and the course; after the yes nobody is placed, and the words stay. An index saved later gives such a tournament its result, completed or
  not (`howItIsKept`). One completed before the day this shipped (`BOARDS_NEED_AN_INDEX_ON`, `rule-dates.ts`) stays as it was published. The yes to that
  question is its own words, so one that has changed since is asked again. Best net on a board not ranked on net waits with no card at all too, and says which is missing. Net skins wait for the index, or for the card (`docs/claude/money.md`).
- Test: `a-format-that-needs-a-card-its-course-lacks.audit.test.ts`, `domain/__tests__/no-index-no-strokes.test.ts`, the `matrix.test.ts` cell, `launch-needs-the-course-card.audit.test.ts`, `a-live-round-moves-only-to-a-carded-course.audit.test.ts`.
- Still open (not this change): the pages that print stroke dots (`entry/page.tsx`, `play/page.tsx`) and `?? 18` per-hole
  defaults (Brief B1, below), and the library's `hasCard` flag, which still counts pars + zero index as a card for DISPLAY.

## A missing par or index fails closed (B1, 6 Dec 2026)

The Golf Pro's ruling: "A missing par or index is not a number; the hole is not scored and the card says why. Never a
default." Reached when a card is SHORTER than the strokes (a round's holes changed after cards came in, a card replaced
by a shorter one) or a hole holds the stored 0.

- `holeOnCard(card, i, holes)` (`domain/hole-on-card.ts`) is the one answer: `{ par, strokeIndex }`, each null when the
  card holds nothing usable (par: a whole number above 0; index: a whole number in 1..9 or 1..18 by the round's length).
  Par and index are answered separately because a gross round needs par alone. `strokesOnCardHole` is the strokes a hole
  receives: the caller's allocation where the card has an index, 0 off scratch, and null (unknown) on a hole with no
  index in a round that gives strokes.
- Through them: `cardPoints` (no par, or no index when strokes are given: no points, never points at 0 strokes),
  `pickedUpHoles` (no pick-up without par and index), `cardFigures` (`parKnown`; `netKnown`, false part-way round when a
  played hole's strokes are unknown; a FINISHED round's net is gross less the whole playing handicap, because the strokes
  dealt add up to it wherever they fall), `cardWorking` (the hole's "why" says no par / no index, "no strokes are given
  here" only beside an empty box, never "stroke index 18"; "No net yet" in place of a net that cannot be worked) and
  `adjustedGrossScore` (any uncarded hole and the round is skipped from the club handicap record as `no-card`).
- The player's card dots (`me/card/page.tsx`) still read `?? 18`, ON PURPOSE: they move together with the board's
  readers (`stroke.ts`, `stroke-agg.ts`), so the card and the board never show two nets for one round.
- `no-par-or-index-is-made-up.test.ts` refuses `pars[i] ?? 0`, `?? 4` and `strokeIndex[i] ?? 18` in `src`, with an OWED
  ledger naming each file's holder, under a ceiling frozen on 6 Dec 2026 (a count may only come down).
  `a-missing-par-or-index-fails-closed.test.ts` is the matrix-style cell, worked by dealing strokes by hand.
- The card's Net (`PlayerCard`) and the full card's Net total (`ScorecardTable`) read `netKnown` and show "–" part-way
  round when a played hole cannot be priced (`no-net-is-shown-before-it-can-be-worked.test.tsx`).
- **No stroke index on ANY hole, and the player receives strokes** (golf ruling of 24 Dec 2026, no. 7; 27 Dec 2026):
  `cardPoints` answers `null`, never the 0 that adding nothing on every hole came to. The card's Points show the dash
  and `cardWorking`'s `pointsWhy` is `noPointsYet(course)`: "No points yet. The card for … has no stroke index, so
  nobody can say which holes your strokes fall on. Your scores are kept." Off 0, and on a card priced by nobody, the
  points stay; an index missing on SOME holes is counted over the rest, as above. The rule asks `needsStrokeIndex`
  (`no-stroke-index.ts`) and the words are in `figure-working.ts`, NOT `board-without-an-index.ts`: My card's script may
  take nothing that leads to the date words, `card-trust.ts` included (`the-console-shell-stays-light.test.ts`). `domain/__tests__/card-points.test.ts`.
- Teams and reports (P44-B1b, 7 Dec 2026): `team.ts`, `report-graphics.ts` and `report-highlights.ts` read `holeOnCard`.
  A side's card (`TeamCard`) carries `parKnown`, `netKnown` and `pointsKnown`; a hole past the card (a round of eighteen
  on a nine-entry card) is the card's gap, never a par of 0; a single ball's finished round is net = gross less the
  playing handicap; a four-ball hole whose strokes cannot be placed is not scored on a net round; a team match hole with
  no index is undecided where the balls play off different figures; the report leaves out a hole strip or a side's card
  that has a hole with no par, and an ace on such a hole says no par. The sinks that print `TeamCard` (`services/teams.ts`,
  `entry/page.tsx`, held by #1515, #1507, #1493, #1506) do not yet read the three flags: owed with them.
- Owed: the readers in OWED; the to-par on the cards and `ranked-score.ts` reading `parKnown`; the board pricing an
  index-less hole fail-closed (P44-B1c, due 13 Dec 2026, in #1407 and #1381/#1392).

## A copy plays today's card; a take writes only what was checked (P-COPY-CARD, D22, 22 Dec 2026)

The Golf Product Lead's ruling of 22 Dec 2026.

- **A copy plays the course as the club has it today** (`domain/copied-course.ts`, the one rule; `cloneEvent` writes it).
  A card KEPT on a tournament ("Keep those results as they were", or a completed one's, which stays under "Score those
  results again" too) remembers which course it was kept from by id (`Event.fromCourseId`, a plain column that outlives the course). Its copy points at that course
  and holds no card of its own, so a correction made later reaches it. A card typed only for that tournament (nothing
  remembered) comes across as typed. Never by name: two courses with one name are two courses.
- **The course no longer in the club's courses** (it can only go once nothing scored is worked out from it, `mayBeDeleted`):
  the copy has NO course and NO card, keeps the name as text, and its
  Event details, its home's Now and its one job ask for the course (`courseGoneFrom`); launch stops on the missing card as
  before. It never re-attaches to a course added again under the same name. Event details draws the course line empty, and that empty
  line sent back with another change is no answer: the name and the memory stay until a course is chosen or typed (`saveEvent`). The Copy last event card says which before
  the press (`copyCourseNote`): an older card, or a course no longer there.
- Copies made before this carry the old card and are left alone (follow-up: count them read-only).
- **The directory take** (`applySourceCard`, `domain/take-as-checked.ts`) is told both cards the check compared (`press`, REQUIRED:
  `saw`, the club's, and `shown`, the directory's, handed back by `checkCourseAgainstSource`). The club's scoring card is compared
  FIRST, before the directory is asked, then the directory's. Either moved: nothing is written (no card, no checked mark, no
  keep-history, no re-score), the refusal is said where Take was pressed, and Check source is offered again. The club's half says
  the Check source sentence (`checkSourceAgain`, 23 Dec, which replaced the ruling's first words for it); the directory's, `DIRECTORY_CARD_CHANGED`. Yardage alone never refuses: nothing scores off it. The same take pressed again, once
  its card is the club's, is not a change: it is how a take that could not finish its matches or prizes is finished (H13-2).

## A corrected card works its matches again (H13-2, 18 Dec 2026)

"Re-score them on the new card" was true of a medal, which is added up as it is read, and not of a match: `Match.holes`
stores who won each hole, and those winners came from the old stroke index. `writeScoringCard` (`services/corrected-card.ts`)
is now the one write of a course's pars and index on a course already held, from the editor and from the directory.

- The list is read BEFORE the card is written (`scoredFromCardsOn`): afterwards a result worked from cards cannot be told
  from one somebody tapped. A result that is not what its cards say is the committee's, and is never touched.
- Each is worked again after (`workAgainOnTheNewCard`). The same holes again keep their signatures. A changed result goes
  back to be confirmed, prizes given on it are asked about again, and a closed round's draw is asked, as after a
  corrected score. One the new card cannot score stays as it stands.
- Every tournament of the club's that uses the course is asked, not only the one on screen, except a COMPLETED one, and one
  in a lapsed club's ARCHIVE, finished or not. Nothing in those moves (20 Dec 2026): when the live ones are scored again,
  each is kept on the card it was scored on, as Keep keeps the rest, in the same transaction, and is named. Before that only
  its matches stayed, and its medals, birdie pots and net skins were worked out again on the new card after people had been paid.
- If the card was wrong on the day, reopen the tournament FIRST, then correct the card. Reopened afterwards it stands on the
  old card, and there is no way back to the corrected one but to clear its scores.
- One whose card cannot be kept (played there away from its own course, or scored with no card) keeps its match results
  (`refuseScoreWriteIfCompleted`, `archiveRefusalFor`), and the rest of it follows the new card. The question and the answer say so.
- The card is written only over the one the save read, and the results are kept in the same transaction, every tournament locked
  first (20 Dec 2026): all of it is stored or none. A second correction saved in between is refused in words, and the screen is
  refreshed, so opening the course again shows the other person's card.
- The work can stop part way, so what is to be worked is put on record before the card is written
  (`services/card-correction.ts`, one line a round in the tournament's log under `card-correction-owed`, left out of recent
  changes). Each round is settled on its own: its matches, then its prizes and draw. A match that fails stops nothing else;
  it is named on the Courses screen and stays on record, and the next save of that course finishes it, whether or not the
  card changes again.
- "Keep those results as they were" changes no match. What it keeps is the card the scored rounds READ (`howItIsKept`,
  `services/card-kept.ts`, 20 Dec 2026): the course's old card is copied onto the tournament, or, where the course had no card and
  the tournament plays one typed for it, the typed card stays. The course's empty card used to be written over that typed one. A round
  still to play is given the course by name (`roundsToPlayOn`), so it is played on the corrected card wherever that is a whole one.
- It is not offered, and is refused if it is sent, where it cannot be done: a round or a match played there away from the
  tournament's own course (it carries no card), or a round scored with no card at all (there is none to keep),
  or on a card with no stroke index where the round gives strokes or a net skins pot with a stake waits on it. The question names
  each tournament under its own reason. Gross match play with no side game worked off the card needs no card and stops nothing.
- The question is asked again when the card is written, with every tournament at the course locked: one scored during the press is
  asked about before the card under it changes, and nothing is kept for the others until it is answered.
- **A casual round** scored on the club's course keeps the card it was scored on whichever button is pressed, and where nothing is
  asked (`keepACasualRoundsCard`): it is its players' own, and what it paid is settled between them. It is in no question, count or
  list. One nobody has scored in plays the corrected card.
- Known: there is no way back to the corrected card after Keep but to clear the scores, and a round ADDED after Keep reads the kept
  card until it is given the course on Rounds & formats.
- Not changed: a round already under way keeps the Course Handicap it froze, also when the par is what was corrected.

**A new set of tees goes after the course's own (H13-8).** The first set by position is what a player with no tees chosen is
given (`teeForPlay`). `saveTee` and `nameMatchVenue` both ask `nextTeePosition`; the second used to leave 0, so a set typed
for one match could become the whole field's.

**"Every round with a score in it keeps the card it was scored on" is said only where this press kept one** (24 Dec 2026). The door
answers `kept`, and the screen's words read it (`afterKeepWords`). Keep sent for a card another desk had just re-scored, with a new name
in the same press, writes the name and keeps nothing, and used to say it all the same.

Tested: `a-corrected-card-works-its-matches-again.test.ts`, `how-a-card-is-kept.test.ts`, and on rows
`kept-results-keep-their-card.audit.test.ts` and `a-corrected-card-leaves-what-was-played.audit.test.ts`.

## A course keeps its card while a published round is still to be played on it (24 Dec 2026)

Every stroke index box emptied on a course, or the whole card, with a published round still to be played there: the round was then
scored on the tournament's other course, strokes on the wrong holes and par 70 for 73, and nothing said so. Golf's ruling: the whole
press is refused, in words that name the round, and nothing of it is saved. Put the figures back, or move the round first.

- **One question, launch's own** (`roundCardLines`), asked before the card is written (`toPlayOnTheCard`) and after it
  (`cardStillNeeded`, `services/course-after-scores.ts`), inside `writeScoringCard`'s transaction and behind the lock of every
  tournament at the course. A round that was not "missing" and is now stops the save. One that had no card before is Publish's to stop.
- **Which rounds**: of a published tournament of the club's, not casual and not completed; played, with no score, not closed. A draft is
  stopped by Publish and a casual round is told at Score entry. Scores there are asked about FIRST, in the words they always had; under
  Keep the card is then refused for the round still to play, and nobody is kept by halves.
- **A stored index of eighteen noughts** is "no index" already, so saving it again takes nothing away. Emptying the pars of such a card
  leaves the noughts where they are (only what a press changed is written), and with no pars it is no card.
- **The words are the door's** (`CardDoor`, a required argument of `cardStillNeededRefusal`). The editor says "Not saved." and what to put
  back: the stroke index, both, or the par alone where the card had no index to lose or keeps it (`takenFromTheCard`). Take the directory's card says
  "Not taken." and to leave the card as it is: she typed nothing there, and it has no boxes. In practice that door only ever lacks a
  stroke index: a directory card with no pars is refused before this, in the directory's own reason, and the club's index is kept
  wherever the two cards are the same length, so the case is the directory's nine holes over the club's eighteen.
- **Every way to overwrite a stored card** goes through that one write: the course editor and Take the directory's card. Adding a
  course, importing one and typing one for a match only ever fill a course that has no card.
- A MATCH standing at a course of its own is not in the sentence, which speaks of rounds: score entry stops it (L1).

Tested on rows: `a-round-to-play-keeps-its-card.audit.test.ts`.

**And the presses that race it ask again once they hold the tournament (M14, 27 Dec 2026).** A card save is let through while
nothing published is to be played on the course, so a Publish or a move of a round that read the card first and wrote after the
save left a published round on a course no net score can be worked on. Publish asks launch's own card reader again on its
transaction, straight after the event lock (`roundsMissingCards(eventId, tx)`), and a round's move asks `movedCardRefusalFor`
again in `roundMayMove`, after the course row is held. Whichever lands second is refused, in the words it always had. On rows:
`publish-asks-its-card-under-the-lock.audit.test.ts` and `a-round-is-not-moved-onto-an-emptied-card.audit.test.ts`.

**A round added once published is never refused for its card (24o-6, 27 Dec 2026).** It says so at once
(`roundAddedNeedsACard`, returned by `addStage` as `said`), and Rounds & formats goes on saying it (`cantTakeScoresYet`) until
the card is there or the round has another course.

## A course with scores on it is not removed (20 Dec 2026)

`deleteClubCourse` used to copy the card onto each tournament that would lose it. The copy kept the pars and the stroke index and
lost the tees, so a live tournament's next card was worked off no rating; and a round of a tournament with two courses has no card of
its own to copy to, so it was read off the other course. Nothing is copied now. The golf ruling is to refuse:

- **A round or a match scored there**, in any tournament, finished or not. Its scores are worked out from this card. Renaming the
  course is always open.
- **A closed round, or a completed tournament, scored with no course**, that would be given a card because the course goes (two
  courses become one).
- **A round or a match a PUBLISHED tournament is still to play there.** A draft does not stop it, nor a completed or an archived one.
- **A casual round set up in the last day.** It is kept in the player's own organization, so the tournaments are looked for in EVERY
  organization, not only the club's. It is counted and never named: it is private.

The order, the reasons and the round named are `mayBeDeleted` (`services/course-after-scores.ts`), which asks the side games of a
finished round whose results stand whatever the card: with none worked off it, its going changes nothing. The sentences are in
`domain/course-after-scores-words.ts`. It is asked after every tournament using the course is locked, by id, and then the course, so a
score that lands during the press is seen. Each tournament of the club's that had the course gets a line in Recent changes.

**The same rule holds at the other three doors: a round with scores stays on the course and card it was scored on.** A card typed on
Score entry (`typedCardAnswer`), a round's own course (`setStageCourse`) and the tournament's course on Event details
(`detailsAnswer`), which saves where it can write the old course on each scored round and answers which stayed and which moved.
"Which card a round reads" is worked out before and after the change by one function, `readingOf`, not by the name on the round.

**And at the doors that were left (20 Dec 2026, the second group).** All of them ask under the Event lock and write nothing when they refuse:

- **The ticked courses** (`setEventCourses`): not where a closed round scored with no course would be given a card that changes its
  results or its side-game money (`closedRoundsGivenACard`, asked of `whatTheCardWouldChange`), nor where a published round still to play would be left at a course with no card (`leftWithNoCard`, which
  `saveEvent` asks too). That is asked of the rows as written, so the refusal is thrown (`CourseNotSaved`) and everything rolls back.
- **One save for a whole round** (`saveRound`): `roundMayMove`, the same question as `setStageCourse`, before any part of it is written.
- **Where a match was played** (`setMatchCourse`, `nameMatchVenue`): `matchMayBeAt`. A course new to the club, a card typed for one that
  had only a name and a set of tees are stored with the match or not at all. A typed card reaches every tournament at that course, so
  it is refused where a round scored there is read off another card, or is finished and was scored with none.
- **A set of tees** (`deleteTee`): not while anybody's scores were worked off it, the ladies' set included (`scoredOffTheSet`, asked
  first and said first); nor, nobody having scored off it, while a tournament of the club's that is not completed names it or a published
  one is priced off it (`removalRefusalFor`, under the same lock). Golf Product Lead, 23 Dec 2026.
- **A flight's tees** (`setFlightTee`): one set at one course. A set at a second course is refused while the flight plays off one at
  the first (`flightTeeRefusal`).

Tested: `a-course-changed-or-taken-away-after-scores.audit.test.ts`, `what-a-course-refusal-says-and-keeps.audit.test.ts`,
`a-round-keeps-its-course-when-another-moves.audit.test.ts`, `the-other-doors-that-give-a-scored-round-a-course.audit.test.ts`,
`what-the-course-doors-leave-alone.audit.test.ts`, `a-course-under-a-score-is-not-moved.test.ts`.

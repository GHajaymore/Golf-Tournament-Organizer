# Principal Engineer: Check cards & close (K8), the lineup on Home (K7), completing's record lines (28 Dec 2026)

Read, nothing run: main `0a0f222e5` (`setRoundClosed` tournament.ts:11537-11660, `roundCloseCheck` tournament-status.ts:1592-1718,
`roundCloseFactsFor` tournament-facts.ts:643-700, `missing-cards.ts`, `cards-returned.ts`, `closing-words.ts:1-60`, completing
tournament.ts:8244-8372); `whome` cf2c8d69f (`services/event-next.ts` whole, `domain/event-next.ts:236-262, 540-600, 680-740`,
`needs-you-now.ts:30-90`, `home-also.ts` whole, `dashboard/page.tsx:610-630, 905-926`, `cup.ts:287-320`). No test, build or screen.

---

## A. Check cards & close: decision 8 is CORRECTED

### A1. The decision

**The question is the server's, not built on the page; and the yes carries the sentence it answers.**

1. First press (`Close {R}`, `Close {R} without them`): `setRoundClosed(stageId, true, "")`. The server closes, refuses, or
   answers with its one sentence (`needsUnsignedConfirm`, as today). The row opens on that sentence.
2. Second press (`Close {R} anyway`): `setRoundClosed(stageId, true, <the sentence on screen>)`. Under the lock the server works
   its sentence again and closes only if the two are the same string. Otherwise it answers with the new sentence, nothing
   written; the row is redrawn with it and the calm line ("This changed while you were reading. Look again.").

This is what completing already does on main (tournament.ts:8259-8260: `agreedTo !== request.asks` is asked again, and a bare
`true` is answered with `oldScreenWords`). One pattern for "a yes names its question", not a second one.

So `confirmUnsigned` becomes `agreed: string | boolean = false`. **A door's payload widens: yes, a door moves** (Security reads
it). It is only ever compared (`typeof agreed === "string" && agreed === asks`), never stored or echoed.

### A2. Why the two calls in decision 8 are not enough

| Case | Decision 8 as written (false, then true) | Corrected |
|---|---|---|
| **Built "from the page's facts"** | The page does not hold them. The server's sentence is `[strokeCutJudged.ask, roundCloseCheck ask]` joined (tournament.ts:11601): it needs the nines the close halves (`nassauNinesOf`), the unwon contests (`unwonContestsOf`) and the cut's ask. To build it before the press, Score entry would run `roundCloseFactsFor` and `strokeCutJudged` on every load (about a dozen reads, on a screen with a read budget, and a read that names people, which tournament-facts.ts:634 says is never made on a load), and C1 would hold a second copy of line 11601 | No read added to Score entry. No second copy: the sentence exists in one place |
| **A score lands between the two calls** | The window shrinks from her reading time to the gap between two requests, and stays open: the second call's `true` is a bare boolean, so it closes over whatever is asked at that instant. The comment at tournament.ts:11543 ("cannot confirm a question the caller was not shown") is true inside one call only | Closed. The lock makes the compare and the mark one step |
| **Contests with no winner** | The serious half of the same window: the close DECIDES them (every stake goes back, `contestState`). A winner taken back, or a contest added, between the calls is settled unsaid. That is money | The sentence names the contests (`stakesGoBack`), so a changed list is a changed sentence and is asked again |
| **Two desks** | Both queue on `lockEventFirst`; the second is judged on what the first left. Desk B closes while A reads: A's `true` closes again | Same queue. A's sentence no longer matches only if something changed; if nothing is left to ask the close goes through |
| **Cost** | Two transactions, two locks, `roundCloseFactsFor` twice on every close that asks | The same two calls as today's tick, no more |

**On main today, and worse than either:** every caller (`RoundClosedControl.tsx:66`, `RoundReadyCard.tsx:53`, `CutReadyCard.tsx:125`,
`CutOutOfStepCard.tsx:25`, `DisqualifiedInDrawAdvice.tsx:34`) shows the server's question, lets her read for as long as she
likes, then sends `true`. The whole reading time is the window. The correction cures them all: each already holds the sentence
(`res.error`) and hands it back. When the last caller is moved, a bare `true` is answered with `oldScreenWords("Not closed")`,
as completing answers it. Until then `true` keeps today's meaning, so nothing shipped breaks mid-change.

**A close on a round already closed is not a no-op and must not be made one:** `CutOutOfStepCard` closes a closed round on purpose,
to make the cut again. So desk A's close after desk B's re-stamps `closedAt`, runs `applyStrokeCut` again and writes a second
"Closed Round 1" line. Older, low; I did not read `applyStrokeCut`'s body to prove the second run changes nothing.

### A3. Players with no card: the shape for a yes

If Golf says they are named at the press, **it is a server rule, in the one sentence**, never a device-only part. (A device-only
part could not be confirmed by the server, would be absent from the other four closes, and a public endpoint would close over
them untold.)

- `RoundCloseFacts` gains a REQUIRED `noCard: { names: readonly string[]; losesPlace: boolean }`.
- Filled in `roundCloseFactsFor` from rows it already reads (`field`, `cards`), by `playersWithNoCard` (missing-cards.ts:22), the
  one rule: the round's own field (`strokeCutField` after a cut) and the week's marked-out set. Empty for a match round, for a
  round played in sides, and for a round nobody played (the "Nobody has played a hole" sentence stands alone, as now).
- `losesPlace` is `closingKind`'s answer: true on a stroke board and a Stableford made one competition, false on a season's
  points. "Closed, they have no place in it" is said only where it is true.
- Sentence, after the matches and nines, before the unsigned cards: one to three by name, else the count.
- **What it moves, to be said in the impact list:** every close over a missing card gains a press on all five existing screens
  (`e2e/journey-budgets.ts` holds the close journey near line 260), and every fixture of `RoundCloseFacts` needs the field.
- For a NO: no field, no sentence; C1 still returns the lines.

**The order of the parts is the server's** (matches, nines, no card, not signed, the question, contests), not section 5's. One
sentence cannot be drawn in two orders. Typing not saved on this device stays outside it and is drawn first: only the device
knows it (`unsavedTypingFor`), and no server answer confirms it.

### A4. What C1 returns

C1 does **not** build the question. It owns the state, the list, the dock and every word, and it takes over the one line that
joins the server's sentence, so the action and the tests read one function.

```ts
// src/lib/domain/check-cards.ts  (pure: no clock, no I/O, no directive)
import type { CardsReturned } from "./cards-returned";
import type { ClosingKind } from "./closing-words";
import type { RoundCloseFacts } from "./tournament-status";

export type CheckState = "to-settle" | "waiting" | "ready" | "closed" | "open" | "held" | "locked" | "window-only";

export interface CheckPress {
  label: string;                                   // "Close Round 1", "Open Avery Park's card", ...
  act: "close" | "open-card" | "open-match" | "reopen";
  /** The player or match a press opens. */
  id?: string;
}

export interface CheckLine {
  id: string;
  what: "card" | "match";
  name: string;
  says: string;                                    // notReturnedWords, or "Not finished"
  state: "disputed" | "none" | "writing" | "unfinished";
  /** "card": opens that card; "here": opens in place (Enter the card, Withdrew); "match": opens the match. */
  opens: "card" | "here" | "match";
  warn: boolean;
}

export interface CheckCardsFacts {
  round: string;                                   // "Round 1", "Week 3"
  kind: ClosingKind;
  /** `closingTickShown`: false for an open knockout and a cup session of match points. */
  closeOffered: boolean;
  closed: boolean;
  /** `lockRefusalWords`, "" while the tournament is live. */
  locked: string;
  /** `cardsReturned(...)` for a round of individual cards; null for matches and for sides. */
  cards: CardsReturned | null;
  /** A match round's matches, by `matchIsDone`; null otherwise. */
  matches: ReadonlyArray<{ id: string; label: string; done: boolean }> | null;
  /** `heldRoundWords`, "" when the league is not held on this round. */
  held: string;
  /** Closing this round makes a cut. */
  makesCut: boolean;
  league: boolean;
  /** Reopened, it stays open until Make results final closes it (`tickGoesWhenOpened`). */
  tickGoesWhenOpened: boolean;
}

export interface CheckCards {
  state: CheckState;
  title: string;                                   // "Check cards & close" | "Check matches & close" | "Scoring window"
  band: string;                                    // "" for window-only
  /** "22 of 24 cards returned. 2 to come." Its first sentence is `cardsIn`. */
  stateLine: string;
  /** The one string Home's count and this line share (decision 4). "" where nothing is counted. */
  cardsIn: string;
  /** In the rule's order: disputed, no card, being written. Returned cards are never here. */
  lines: CheckLine[];
  dock: { says: string; waiting: boolean; filled: CheckPress | null; second: CheckPress | null } | null;
  /** "Reopen Round 1", a line of the card; null unless closed and not locked. */
  reopen: CheckPress | null;
  /** The filled press of the open question: "Close Round 1 anyway". */
  anyway: string;
  /** Said once in a league (`MARKED_OUT_WORDS`), else "". */
  awayNote: string;
  /** `closingWords(kind).whole`, behind "What closing does". */
  whatClosingDoes: string;
}

/** Null where nothing is drawn: a casual round, a hand-scored format, a round not under way (the caller's three facts). */
export function checkCards(f: CheckCardsFacts): CheckCards;

/** THE SERVER'S ONE SENTENCE (was tournament.ts:11601): the cut's ask, then the round's own. "" when there is nothing to ask. */
export function closeAsks(cutAsk: string, check: { refuse: string } | { ask: string } | null): string;

/** Does this yes answer this question: the same string, and nothing else. A boolean `true` only while old screens send it. */
export function agreedToClose(agreed: unknown, asks: string): boolean;

export const CHANGED_WHILE_READING = "This changed while you were reading. Look again.";
```

`checkCards` returns a value for every state (the caller decides the three "nothing drawn" cases before calling, from
`roundUnderWay` and the format, which it already asks). The six-line cap stays the screen's. C2 holds only: which row is open,
the sentence the server last sent, and the press in flight.

Tests C1 owes beyond its own table: `closeAsks` byte-equal to today's line 11601 over the four combinations (cut ask or not,
round ask or not); `agreedToClose` refuses `"true"`, `1`, an object, a sentence with one name changed, and `""` against a
non-empty ask.

### A5. Not read

`applyStrokeCut`'s body; `strokeCutJudged`'s body; where the week's marked-out set is stored (entry/page.tsx hands it to
`closingFor` as an argument); the C1 file itself (not on main); `transactions-stay-on-their-own-connection.test.ts` (the builder
must: nothing here moves an `await` off `tx`).

---

## B. The lineup on Home: the service hands it over, with no new read

### B1. The decision

`services/event-next.ts` fills `facts.lineup` from rows it already reads. **Database reads added: none**, on Home or anywhere.

- The stage select at event-next.ts:56 gains `lineupPublished: true`. The fixtures of each session are already there:
  `tf.rounds[].matches` and `.matchesOver` (`tournamentFactsForMany`, tournament-facts.ts:518-537).
- **One rule, new, in `needs-you-now.ts`:** `sessionOwingLineup(sessions)`, the first session in play order that is not
  announced, with `drafted` saying whether it has matches. `needsYouNow` (lines 80-86) calls it for its own row, and the
  service calls it for the job, so the row and the job can never name two sessions.
- **The job only when it is the next thing:** every earlier session has fixtures and all are over. While Session 1 is being
  played, Home's job stays Session 1's, and Session 2's lineup is a row under it (no "nothing to do" line is on screen then, so
  the ruling is met). I did not use `closedAt` for "earlier is done": a cup session of match points has no close.
- `EventNextFacts.lineup` becomes `{ roundId; round; drafted: boolean } | null`. The domain's branch (event-next.ts:581) says
  `Name Session 1's lineup`, or for a draft `Announce Session 1's lineup`: a draft she has not announced is also hers to do
  today, so by the ruling's own reason it cannot stand under "nothing to do until then" either. Words are the UX Writer's.
- **The tail is dropped as well** (the cloud's cure, ruled right): a waiting job with any row under it is drawn without
  "· nothing to do until then". That is the backstop for every other row, a course to choose included.

`home-also.ts:60`'s lineup half is then reached: the job's `roundId` is the stage id, and the row's is the same id from
`cupBoard`. Both lineup rows of that session (no lineup, ready to announce) leave the list when it is the job.

**One answer everywhere: yes.** The fact is set in `eventNextForMany`, which every reader goes through: What's next
(whats-next.ts:170-173, the club's other cups too, with no `cupBoard` per event), the status card and Now (dashboard/page.tsx:585),
the head (layout.tsx:186), Event, Rounds and the tournaments list. The players' board reads only `phase` and `play`
(board-word.ts:82), so it does not move; the builder confirms `phase` is not worked from the job's key.

Golf's open point is answered by the code: naming a lineup is staff's (`requireStaffEvent`, actions/cup.ts:60, 378, 495), so it is
the organizer's job, not "somebody else's".

### B2. The rows that prove it

| # | Given | Expect |
|---|---|---|
| 1 | Cup, Session 1 on Sat 2 Jan, today Mon 28 Dec, no lineup (the ruling's case) | job `lineup`, names Session 1, door `/cup`, not quiet; `homeAlso` null; count 1 |
| 2 | Lineup named and announced | the wait, with its tail, quiet; rows 0; count 0 |
| 3 | Drafted, not announced | job `lineup`, the announce words; rows 0 |
| 4 | Session 1 has 4 matches, 2 over; Session 2 has none | job is Session 1's; one row, Session 2's lineup; no "nothing to do" in the page |
| 5 | Session 1's 4 matches all over, never closed; Session 2 none | job is Session 2's lineup |
| 6 | A waiting job with a course-to-choose row under it | the line has no tail; with no row, it has |
| 7 | Control: a medal and a league | `facts.lineup` null; the job byte-equal to before |
| 8 | Completed cup | no lineup job |
| 9 | Real rows (audit): one cup, each of rows 1, 3, 5 | the service's session is `needsYouNow`'s from `cupBoard({ staff: true })`: same id |
| 10 | Real rows: the same cup NOT the open event | `eventNextForMany` gives What's next the same text as the status card |
| 11 | Browser, as the organizer, row 1 | Home, What's next and the button say it; the press lands on Team cup |
| Fault | drop `lineupPublished` from the select; or hand `null` | rows 1, 9 and 11 go red |

Row 9 is the one that matters: `tf.rounds[].matches` leaves out `round: 0` (tournament-facts.ts:519) and `cupBoard` counts its
own list. I assume a session's fixtures are never `round: 0` (only the play-off for third is); row 9 proves or refutes it.

Not read: `HomeJob.tsx` beyond its header, the status card's component, the existing `event-next` domain tests (a grep found no
lineup row in them, so the branch at :581 has never been tested).

---

## C. Completing: the record lines before the rounds are closed (R7 L5)

**On main today: one line. In the new Home: two.**

- Main `0a0f222e5`: the event is written (tournament.ts:8305), then `tournament-completed` is recorded (:8319), then the open
  rounds are closed in separate statements (:8352-8361).
- `whome` adds `play-suspension-ended` before it (its :8331). So the change adds one more thing that can fail in the gap; the
  gap itself is main's.

**"Write them after" is right for K7 and is not the cure.** The fault is not the lines: the status write and the closes are
separate statements with no transaction. Between them stand `setActiveEvent`, the record lines, a `findMany`,
`flightsNotFixedYet` and up to three `updateMany`. Any one failing leaves a completed tournament with rounds open, so a player
with no card keeps a place among the finishers (`missedAClosedRound` only unranks for a closed round), and the press cannot be
repeated: the machine answers `ALREADY_COMPLETED` (tournament-status.ts:1170). The only way out is Reopen and complete again,
which takes every award back to "confirm again" (`takeBackAwards`). Moving the lines cures the two record writes and nothing
else, and a failure in the closes themselves is untouched.

**The cure, as its own change (not K7, not K8):** completing in one transaction, as `setRoundClosed` is since 11 Dec: the event
locked first, then the flights mark, the closes and the event's own write on `tx`; record lines, `setActiveEvent` and `refresh`
after it commits. Then a failure writes nothing and the press can be repeated. It changes what a money-locking door does under
failure, so it goes through the ready sheet (Golf, Security, the hard cases) and alone.

**For K7 now:** move `play-suspension-ended` to after the closes, beside the round-closed line, so K7 adds nothing to main's gap.

Not read: `withNameBackstop`, `closedWithoutAsking`, whether `refresh` can throw.

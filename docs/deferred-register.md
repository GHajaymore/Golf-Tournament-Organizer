# Deferred register — what was left, and why

A living log of work that was **deliberately not done**, kept so it survives the
session it was decided in. `parked-ideas.md` holds things that were *asked for
and never started*; this holds the other kind — boundaries drawn while shipping
something else, decisions waiting on Ajay, and changes that cannot simply be
made because existing data would not survive them.

Every entry says what it is, why it was left, and what has to be answered before
it can be picked up. **Add to it whenever a change stops short of something**,
and delete an entry when it is done rather than marking it done — git remembers.

Last reviewed 2026-09-17.

---

## 1. Decisions waiting on Ajay

These are not bugs. Each has a defensible answer either way and must not be
decided unilaterally.

**ALL FIVE WERE PUT TO HIM ON 2026-09-23, ALL FIVE ARE ANSWERED, AND NOTHING
IN THIS SECTION IS OUTSTANDING.** Each entry now opens with its answer; the
reasoning is kept beneath because it is why the question was worth asking.

    launch gate          gate NEW tournaments only     SHIPPED #583
    live board / raw strokes   both halves already shipped   nothing to do
    shared places        leave it, the club chose      nothing to do
    free plan phone      keep it as a paid feature     nothing to do
    charity-day template it is the intent              nothing to do

An empty section is the honest state and should be left empty rather than
padded. When something genuinely needs a human it goes here; until then the
work that is merely UNDONE lives in sections 2 and 3, which is a different
claim about it.

**A DECIDED QUESTION LEFT IN THIS SECTION IS THE EXPENSIVE KIND OF STALE.**
This is the list somebody reads to find out what needs a human. Two entries
here were already answered before anybody asked — one shipped three days
earlier, one fixed on 2026-09-15 — and both cost an hour of attention before
the code was checked. Check the code before believing an entry, and mark it
the way these now are.

### Launching a tournament gates nothing — DECIDED AND SHIPPED (#583)

**Ajay chose GATE NEW TOURNAMENTS ONLY on 2026-09-23. Do not re-raise.**
`Event.accessGated` defaults true and migration `82_event_access_gated`
backfills false for every tournament that already existed — verified on the
development database at 14 events, 0 gated. Nothing being played in draft is
affected, which was the blocker this entry names. The accepted cost is two
permanent classes of tournament.

**DRAFT ONLY, AND NOT `!isLaunched` — the part to read before changing it.**
Pre-launch is THREE statuses. The first implementation gated all of them and
shut players out during REGISTRATION, which is when they most want the app: to
see they are in, on the waiting list, or not entered. `verify-player-states`
caught it as the rule it exists to protect — "somebody on the waiting list is
not told so", with the stranger control beside it. The gate is now `draft`
alone, and `launch-opens-the-player-app.test.ts` pins it as a DIFFERENCE from
not-launched rather than an agreement, because "surely this is just
`!isLaunched`" is the refactor that would reintroduce it.

Staff are never gated: looking at the player app before launching is exactly
when an organizer opens it.

The original, for the blocker it describes:
Launch moves `status` and locks setup. It does **not** restrict player access —
a player can reach the board and their card in a tournament that was never
launched.

**Blocked on old data.** Building the gate needs a migration story for
tournaments currently being *played in draft*, of which the seeded Demo Cup is
one. Turning the gate on retroactively would lock live players out of rounds
they are in the middle of.

### A live board ranks on raw strokes — BOTH HALVES FIXED, NOT WAITING ON ANYBODY

**This sat under "decisions waiting on Ajay" until 2026-09-23 and had not been
waiting since the 20th.** Both halves it describes are done, and it is left
here rather than deleted because the measurement is the reason either was
believed.

- **Ranking on raw totals** — taken on Ajay's word on 2026-09-20. `scoreOnBasis`
  now returns `(gross | net) - parThru`, and `points - levelPoints` for a
  points board, so a partial card is measured over the holes it covers. The
  entry's own suggested fix, in its own words.
- **Printing a different statistic from the one it ranks on** — fixed
  2026-09-22 on the seeded club's April Medal, where a board headed "Ranked by
  net strokes" printed the GROSS to-par. `toParOnBasis` moved the subtraction
  into `standingRows`, so every reader — console, public board, Reports, the
  player's own screen — prints what the engine hands it rather than each
  applying the rule. `board-prints-what-it-ranked-on.test.ts` enumerates all
  five ranking units, and `verify-public-boards.mjs` walks the rendered boards.

The entry was right that the two wanted to land together, and they did — the
ordering fix first, the printed figure two days later.

**A STALE ENTRY IN THIS SECTION IS THE EXPENSIVE KIND.** Section 1 is the list
somebody reads to find out what needs a human. Leaving a decided question in it
costs an hour of somebody's attention on a question that has an answer, and
risks it being re-decided differently. Check the code before believing any
entry here, and mark it the way this one now is.

The original, for the measurement:

**Found by looking at the board, 2026-09-18.** Not by reading the code — every
one of 7,682 unit tests and 1,192 audit tests passes on it, because after the
last card is in it is correct.

Measured on the seeded fixture, `/leaderboard`, mid-round:

```
#   PLAYER                       THRU  GROSS  NET  TO PAR
1   Ned Calloway                        9     36   34   E
2   Sang-woo Kim                   18     71   56   E
3   Síle Ní Bhraonáin-O’Dwyer      18     71   60   E
4   Marcus Webb                    18     71   63   E
```

All four are level par. Ned Calloway is first on **net 34 against net 56** — a
number that is lower only because it covers nine holes rather than eighteen.
The dashboard states it outright: *"Ned Calloway leads at level par (net 34)."*

The mechanism is one line. `compareOnBasis` in `domain/stroke-countback.ts`
compares `scoreOnBasis`, which is the raw `gross`, `net` or `points` total.
Raw totals are only comparable between players who have played the same holes.
`StrokeAgg` already carries `parThru` — par for the holes THAT PLAYER played —
and `x.net - x.parThru` would be the comparable figure.

**Why it is here and not fixed.** After the round it changes nothing:
`parThru` is equal for everyone, so the ordering is identical, which is why no
test sees it. During the round it changes the board, the cut line, the
qualification bubble and anything reading `strokeStandings` — the most
dangerous code in the repo to alter at three in the morning on one person's
reading of golf convention.

And it is partly a product question. Ranking by to-par mid-round is what every
televised leaderboard does and what `stroke-agg.ts` already says it intends —
its own comment defends ranking a partial card with the example *"thru 12,
−1"*, which is a to-par reading, not a raw-strokes one. But a club watching its
own medal may prefer the board to mean nothing until the cards are in, rather
than to reorder every few minutes.

**And the number the board PRINTS is a different statistic from the one it
ranks on** — found on the same fixture later that day, by reading the player's
Board tab and the public `/live` link rather than the organizer's table. Those
two show one number per player, from `rankedScore` in
`domain/ranked-score.ts`, whose own doc calls it "the one number a player is
RANKED on". It returns `toParText(row.toPar)`, and `toPar` is
`gross - parThru` — GROSS to par — on a round whose `scoringBasis` is `net`.
So both boards read:

```
1  Ned Calloway                   thru 9   E
2  Sang-woo Kim               F        E
3  Síle Ní Bhraonáin-O’Dwyer  F        E
4  Marcus Webb                F        E
```

Four players ranked one to four, all level, and nothing on the board a
spectator can use to see why. The organizer's table at least has a Net column
beside it; the public link does not.

**These are one decision, not two, and the order matters.** Printing net to
par on its own would make those rows `−2 (thru 9)`, `−15`, `−11`, `−8` — so the
public board would put −2 above −15 in plain sight. Correct numbers over the
wrong order is worse to show a field than the uninformative "E"s it has now.
Ranking on net to par (the fix above) and printing net to par want to land
together: `RankedRow` carries `toPar` only, so it needs the net figure or the
strokes received, and the three readers of `rankedScore` — the Board tab, the
Today card and the public board — change with it.

Adjacent and already decided the other way: `lowScoreWinners` has the same
shape and is deliberately withheld until final, because CLAUDE.md's money rule
asks "can the amount still change" rather than "has the event happened". No
money moves off this board — only what an organizer and a field see while they
play.

### Shared places vs the tiebreak chain — DECIDED 2026-09-23, NOTHING TO BUILD

**Ajay: leave it. The club chose. Do not re-raise.**

**And the walked symptom below is already fixed, which is the part to read
before believing this entry.** `rankPlayers` computes
`configured ? chain : chain.filter(k => k !== "lower-handicap")`, where
`configured` means the chain differs from `DEFAULT_TIEBREAKERS` in any way. So
on an untouched chain `lower-handicap` orders the list and cannot SEPARATE
anybody: the empty gross league prints 1, 1, 1 … and not 1 to 8. That is the
rule Ajay set on 2026-09-15 — the standard as the default, the custom chain
honoured exactly where a club wrote one.

What remained was therefore narrower than the entry says: whether a GROSS
round should override a chain a club deliberately configured to end in
`lower-handicap`. Answered no. A committee that went to the tiebreak screen and
kept it gets it, on gross as on net.

**Measured before asking, and the measurement is why the question changed.** A
first attempt at "drop lower-handicap on gross" was written, and its own
control cell failed: the NET case returned shared places too, which is what
exposed that the default chain already refuses to separate on handicap. The
change would have overridden a decision Ajay had already made, to fix a
symptom that no longer existed. Reverted unshipped.

The original, for the five-surfaces question, which is still real if sharing
places on equal points is ever wanted for CONFIGURED chains:
`rankPlayers` shares a place only when the club's whole tiebreak chain comes
back level, and the default chain ends in `lower-handicap`, which separates
almost everybody. Five surfaces were changed on 2026-09-11 (#289, #290 ×3, #291)
to print the engine's place rather than re-deriving it — which fixed a real bug
and also committed all five to that reading.

Many clubs print a league table or flight sheet with places **shared** on equal
points regardless of countback. If that is wanted, it is five surfaces, not one,
plus a question about whether the chain should end in `lower-handicap` at all
for a **gross** event.

Visible consequence, walked 2026-09-11: a gross match-play league with eight
players and no scores shows places 1–8 in ascending handicap order. Before a
ball is struck, the board names a leader.

### The free plan requires a mobile from every entrant — DECIDED 2026-09-23, REVERSED 2026-10-21

**SUPERSEDED.** Ajay, decisions review 2026-10-21, item A7 ("go with your
recommendations"): a player's mobile is optional on every plan. The organizer
decides per tournament with `Event.requirePhone` (off by default) and the plan
plays no part; a tournament that asks, asks whatever the sign-in.
`phoneRequiredFor(eventRequirePhone)` is the rule, `PHONE_REQUIRED_FREE` and the
locked switch are gone, and the landing table's "Players' mobile numbers" row
came out because every plan now reads the same. The reason: a forced mobile
costs entries, and the members it turns away are disproportionately the older
ones. On 2026-10-17 codes had already been exempted (a code tournament on free
asked no mobile). Kept below as the history of the decision.

**Was — Ajay: keep it as a paid feature. Do not re-raise.** Deciding contact
requirements per tournament stays a reason to upgrade, which is what
`PHONE_REQUIRED_FREE` already says on the screen. The consequence is accepted
rather than overlooked: a names-only society cannot run a tournament on free,
and the fix in #296 buys the paid plan rather than the free one.

The option offered and declined was to mirror #296 exactly — drop the phone
requirement on free when Round Codes are on, since the code is then how a
player reaches their card. Recorded because it is the obvious next suggestion
and has been considered.
`phoneRequiredFor` returns true for any free-plan organization regardless of the
per-tournament setting. After #296 made email optional under Round Codes, this
**independently blocks the same use case on free**: a society with a names-only
list still cannot enter anybody, now because of the phone field.

Deliberate and documented — `PHONE_REQUIRED_FREE` says upgrading lets you decide
per tournament, "useful when a good part of your membership has no mobile at
all". So it is a pricing decision, not a bug. Worth knowing that the fix landed
in #296 buys the paid plan, not the free one.

### The charity-day template pairs "after the round" with a public leaderboard — DECIDED 2026-09-23, IT IS THE INTENT

**Ajay: leave it. Do not re-raise.** A charity scramble is a shotgun with one
card a team handed in at the end; hole-by-hole entry across a field that size
is not realistic, and the public board filling as the cards come in is what a
club wants on the clubhouse screen afterwards. The pairing was flagged in case
it was accidental. It is not.
`scoreEntryWindow: "after"` and `leaderboardVisibility: "public"` together mean
the clubhouse screen shows nothing until cards are submitted whole. Judged a
product choice rather than a bug; flagged in case it is not the intent.

---

## 2. Deliberately not touched

Scope boundaries drawn while shipping something adjacent. Each is a real gap,
not an oversight.

### In-app messaging is keyed on email, everywhere
Threads, read receipts, authorship and the direct-thread key
(`direct:<sorted participant emails>`) are all email strings. After #296 a
player may be entered with no address, and such a player therefore **has no
messaging identity at all** — no threads, no direct messages.

What they do get: SMS (which reads `phone` from the roster, not email),
announcements on `/me`, and the tee sheet.

**Blocked on old data.** Moving these keys to `memberId` is a backfill across
every existing thread, and threads whose participants have no `Member` row —
staff added by email only — have nothing to migrate *to*. Needs a decision about
what happens to those before any schema change.

### `/me` — the signed-in player app — still resolves by email
`myPlayerIds` matches `Player.email` against the session address. An email-less
player cannot use the player app; they are a Round Code player and score at
`/play`. This is consistent and intended for now, but it means the two player
surfaces have different entry requirements, which will eventually confuse
somebody.

### Open registration still requires an email
Not relaxed with the organizer paths in #296, and the difference is not about
identity: the public form rate-limits on the address, has nothing else to
de-duplicate a stranger on, and sends a confirmation. If a society ever wants a
public link that accepts name-only entries, all three of those need an answer
first.

### ~23 unanchored `toMatch(/<prop>=\{/)` assertions — SWEPT 2026-09-15, there was ONE
#292 found that `/hasTeeSheet=\{/` matches inside `x-hasTeeSheet={` — an
attribute React never reads — so the assertion passed against markup that did
not do the job. The two instances found were anchored; the rest of the suite
shares the weakness. Not swept, because camelCase makes real collisions narrow
and a mechanical 20-file change was judged scope expansion at the time.

**The estimate was wrong in the good direction.** Swept: **35** `=\{`
assertions exist and **34 of them pin a whole VALUE** —
`staffApproves={!allowsAutoConfirm(settings)}` — which cannot be satisfied by a
longer prop name, because the collision would have to eat the name *and* the
expression. Exactly one was a bare presence check (`organizationNamed=\{`), and
no attribute in the product collides with it. So the suite was already clean
and the "mechanical 20-file change" never existed to be deferred.

**The HAZARD is real even though the suite is clean, which is why this closed
with a guard rather than a tick.** Measured across the 175 product `.tsx` files
with comments stripped: 390 distinct attribute names and **59 real suffix
collisions** among them. A bare assertion written tomorrow on any of these is
silently satisfied by its neighbour:

    label <- aria-label      key <- data-flip-key    round <- ground
    hidden <- aria-hidden    hole <- submitWhole     locked <- configUnlocked
    selected <- aria-selected   expanded <- aria-expanded   fill <- prefill

`aria-label` is the one to think about: a test meaning to assert a component
receives a `label` prop passes on any element in the file with an accessible
name.

`presence-assertions-are-anchored.test.ts` is the sink — it refuses a bare
`name=\{`, and carries controls on its own extractor, on the classifier, and on
the collision scan. **One trap it records:** the first version of the collision
scan did not strip comments and reported `x-hasTeeSheet` as live markup. It is
not — it exists only inside the comment in `render.test.tsx` documenting this
bug. The file explaining a defect becomes the first hit of every sweep for it.

---

## 3. Hazards created by recent changes, not yet addressed

### `isStroke` is the EVENT's format — MEASURED AND CLOSED 2026-09-23

**Measured on Ajay's instruction to open the sites before proposing anything,
after a call count overstated a different refactor by forty times.** The
entry below is kept for the mechanism, which is exactly right. Two of its
claims are not.

**IT IS SIX LIVE READERS, AND ALL SIX ASK A QUESTION THE EVENT OWNS.**
Everything else a grep for `isStroke` finds is either `boardIsStroke` — already
per-round — or a COMMENT recording a fault that was fixed.

    single-match.ts:114     which standings SEED a play-off
    week-view.ts:629        how the SEASON is ranked, for the movement column
    foursomes/page.tsx:88   which standings order the TEE SHEET draw
    week-view.ts:524        whether this week counts in the standings table
    draft-facts.ts:72       what the AI is told the board says
    finish-order.ts:80      the EVENT's final order

Every one of them is choosing between `strokeStandings` and `overall` — that
is, asking WHICH AGGREGATE THIS TOURNAMENT IS RANKED ON. That is not a
property of a round. `event.format` is the event-level answer to an
event-level question, and reading it here is correct.

**A FIRST PASS CALLED THREE OF THEM "REAL" AND WAS WRONG**, which is worth
keeping because it is the same mistake this file warns about one section along.
They were classified from the SHAPE of the call — a ternary on `isStroke`
choosing a standings list — rather than from what the answer is used for. The
distinction was already written in `week-view.ts` and I read past it: the fault
recorded there is "THE WEEK'S OWN TYPE, not the tournament's format", about
which table to check for ONE WEEK's scores, while `standingsWithMovement` sums
a SEASON and its own comment says the chain "is an event-level chain".

So opening a site is not enough; what it DECIDES has to be followed to where
the answer is used. Two greps and a glance produced a confident, wrong list.

**AND THE HEADLINE CONSEQUENCE IS ALREADY FIXED.** This entry's own summary —
a stroke qualifier into a match-play bracket printing strokes for a round whose
result is "3&2" — is about the BOARDS, and every board reads `boardIsStroke`:
the console leaderboard, `/live`, the player's screens, the dashboard.
`finishingPositions` reaches its bracket branch before it ever asks `isStroke`,
so the commonest championship format does not reach any of the six.

So this is NOT the product-wide scoring-presentation change the text below
describes, and should not be commissioned as one. **There is nothing left to
fix here.** The defect was the boards, the boards were fixed, and what remains
reads the event's format to answer a question about the event.

**THE ONE THING THAT WOULD MAKE ANY OF THEM WRONG** is a genuinely MIXED
tournament — one whose `format` says stroke while the rounds that decide it are
match play, or the reverse. That is a real shape (a stroke qualifier into a
knockout) and worth knowing about, but it is a question about what "leading"
MEANS in such a tournament, not a bug in these six lines. Nobody has reported
it, and answering it would be a product decision about mixed-format ranking.

**Closed rather than carried. If a club ever reports a wrong order on a mixed
tournament, this is the entry to reopen, and that paragraph is where to start.**

The original, for the mechanism and the two screens it names:

**Found 2026-09-11 by walking the player app. The four boards are fixed; the
rest of the sweep is open.** `state.boardIsStroke` now answers "what is the
ROUND on screen" and `state.isStroke` still answers "what is the EVENT", which
is the right question for deciding which engine runs.

**Fixed:** the player's board, the console leaderboard, `/live` and
`services/me` — the four that print a per-player result, and the four that each
wrote `state.activeStage ?? state.stages[0] ?? null` for themselves.

**UPDATE 2026-09-12.** The sweep was walked, and it turned up a fifth board, two
more defects and one of my own regressions. Verdicts below — the value here is
the JUDGEMENT on each, because working it out again costs a fixture apiece.

| reader | verdict |
|---|---|
| `(app)/reports/page.tsx:41` | **was wrong, FIXED.** The fifth board: same `LeaderboardTable`, same `standingRows` as the leaderboard, and it writes the CSV. It is in the `BOARDS` sweep now, so a sixth cannot appear without one. |
| `(app)/dashboard/page.tsx:263` | **was wrong, FIXED.** Not the cards — the bracket's FEEDER, which `bracket-visibility.ts` explicitly says is measured in the feeder's own unit. See the next entry. |
| `services/week-view.ts:227, 343` | **was wrong, FIXED** (with the legacy-medal shape, below). |
| `services/tournament.ts:1315, 1338, 1447` | **EVENT, correctly.** Tried moving them onto `boardIsStroke` and three audit fixtures went red. The ROWS come from the engine the event runs; only the DISPLAY follows the round. Do not try again without reading those three. |
| `services/finish-order.ts:80` | **EVENT, correctly.** An event's finishing order is decided one way, and a bracket short-circuits it before this line. |
| `(app)/foursomes/page.tsx:60`, `services/single-match.ts:114` | **EVENT, correctly.** Both ask "what standing is this competition ranked on" to draw or seed off it — a season question, not a round one. |
| `services/draft-facts.ts:72` | **EVENT, correctly.** It narrates the tournament. |
| `(app)/dashboard/page.tsx:163` | **EVENT, and left alone deliberately.** A flight table on a match league chains points across weeks, which is the season. Genuinely arguable; nobody has a complaint to point at, and a change here wants a real one first. |
| `services/week-view.ts:397` | **EVENT, correctly** — it picks the SEASON table's engine, which is an event-level question. The two worries recorded beside it have now been MEASURED rather than left open, and one of them was real: see below. |

**The two things measured at `week-view.ts:397`, so nobody re-opens them.**

*A legacy medal inside the match-points chain does NOT corrupt the season.*
`roundRobinStages` filters by TYPE, so a Round Robin set to Stroke Play is in
`rrStages` while a Stroke Play Round is not — which looks like it should zero
the carried points on that week. It does not: `overall` holds the LAST
iteration of the chain, and `currentRoundIndex` skips matchless stages when
choosing where the chain stops. Four fixtures — no medal, a Stroke Play Round,
a legacy medal, a legacy medal with carry off — all give the identical season
table. No change made, and none wanted.

*The season table was under the wrong week, and that WAS real.* Fixed 2026-09-12.
`chainRoundStandings` is parallel to `rrStages`; the sheet read it at the index
of the WEEK, which counts Stroke Play Rounds too. Medal night first:

```
week 1 (the MEDAL)  -> standings 2.5/0   <- week 2's match points
week 2 (the MATCH)  -> standings (none)  <- its own, missing
```

Counted by stage now. It survived because every earlier fixture put the medal
week LAST, where the off-by-one has nothing after it to expose — which is the
transferable part: **an index bug hides wherever the odd row is at the end.**

**The lesson that cost the most.** The board fix first derived `roundIsStroke`
from the stage TYPE alone, on reasoning written into `stage-types.ts` and
believed by me. It is half right. A **Round Robin set to Stroke Play** is
head-to-head by type and a medal in fact — `stage-types.ts` itself calls it the
only way to run one before `Stroke Play Round` existed, and those rows are still
in the database. Judging them on the type alone printed a blank cell where a 72
should be, on every board at once, and it was live for a day.

It was caught by MEASURING both directions on a fixture of that shape. The
boolean looked defensible and the printed row did not. Whatever else is taken
from this entry: on this axis, assert the output, not the flag.

`loadEventState` sets `isStroke` from `event.format`, which is ONE value for a
whole tournament. Every round carries its own format, and `setStageFormat`
changes a round's without touching the event's, so the two disagree by design.

The player's board reads it for two things: whether to print a score or a
win-loss-halved record, and whether to head the column with strokes or "match
points". So:

- a **Stroke Play round in a match-format event** — a league playing one medal
  week — shows the player `0-0-0` under "Ranked by match points". A player who
  shot 75 is told nothing about their round.
- a **Match Play round in a stroke-format event** — *the second half of an
  ordinary club championship*, qualifier then bracket — tries to print strokes
  for a round whose result is "3&2".

The second is the one that matters: stroke-play qualifier into a match-play
bracket is the commonest championship format there is.

**Why it is not fixed here.** `state.isStroke` has 33 readers across 14 files,
including the public `/live` board, the organizer leaderboard, reports, the
week view and finish order. Changing it at the source is a scoring-presentation
change across the whole product, and CLAUDE.md's combination sweep exists for
exactly this shape — format × stage type is what `matrix.test.ts` enumerates.

**The shape the fix probably wants** is not to change `isStroke` but to admit
there are TWO questions that were conflated: what format the EVENT is, and what
format the ROUND being shown is. Adding the second to the state — computed once,
in `loadEventState`, beside the first — lets each reader ask what it actually
means, and is the "enforce at the sink" shape this repo prefers over a guard
each caller must remember.

**The reproduction**, so nobody has to find it again:

```ts
// src/lib/__tests__/…audit.test.ts — needs the audit config, for the alias
const event = await prisma.event.create({ data: { …, format: "stroke" } });
await prisma.stage.create({
  data: { eventId: event.id, position: 1, type: "Bracket Stage", format: "Match Play", … },
});
const state = await loadEventState(event.id);
expect(state!.isStroke, "a Match Play round is presented as stroke play").toBe(false);
// fails: isStroke is true, because the EVENT says stroke
```



### A tournament that entered email-less players and later switches to email sign-in — ALREADY FIXED, verified 2026-09-23

**This is not open and the app does not say nothing about it. It REFUSES.**
`domain/access-lockout.ts` exists for exactly this, and is wired at both ends:

- `settings.ts` calls `lockoutRefusal` **before the update**, so the settings
  are not written and the codes are not revoked. `strandedCount` is counted
  from the rows server-side — "counted rather than trusted from the client:
  this is a `"use server"` export" — and counts only entrants still in the
  field;
- `PlaySettings.tsx` renders `lockoutNotice` beside the control, so the
  organizer is told before the click rather than refused after it.

It is narrow on purpose: it fires only when codes are actually being switched
off AND somebody would be stranded, so a tournament whose entrants all have
addresses switches freely.

Its own docstring says it was found "by checking a claim about the code rather
than trusting a summary of it" — which is how this entry was found to be stale,
and the fourth such entry in this file. **Check the code before believing any
entry here.**

The original, for the mechanism, which is still worth reading:

**It is sharper than "they have no way in".** `saveTournamentSettings` reacts to
the change: `if (!nowUsingCodes && wasUsingCodes) await revokeRoundCodes(eventId)`.
So the switch **actively destroys** the credential those players were using. A
field that was scoring fine on Round Codes on Saturday morning is locked out the
moment somebody changes one dropdown, and neither the action nor the screen
mentions it. Read off `src/app/actions/settings.ts` on 2026-09-11.

Not data loss — entries and scores are intact — but it is a silent dead end
reachable in one click. The answer settled on is a REFUSAL, in the same shape as
the existing "this is the only Organizer on this event" — the organizer cannot
see who this would strand, the damage lands on other people, and the remedy is
cheap and obvious once named.

**DONE 2026-09-15.** `src/lib/domain/access-lockout.ts` holds the rule, and both
halves are now wired. Worth recording that this entry said "written and **wired
to nothing**" while the first half had in fact already landed — a register is
only as good as its last reading, and a claim about the code is worth checking
against the code before acting on it.

- `saveTournamentSettings` REFUSES the change, before anything is written. A
  test asserts the refusal precedes both `event.update` and `revokeRoundCodes`,
  because refusing afterwards would leave the damage done and report that it
  had not been.
- the settings screen now says the same sentence under the sign-in control
  while codes are still on, so the cost is known before the choice rather than
  after it. `lockoutNotice` defers to `lockoutRefusal` rather than phrasing its
  own, and `strandedEntrantCount` is one function rather than the same query
  written twice — this rule had exactly that fault once, when a duplicated
  condition in the caller shadowed the real one and left a mutation green.

Still narrow on purpose: it fires only when codes are actually being switched
off AND somebody would be stranded, so a tournament whose entrants all have
addresses switches freely — the ordinary case, and the one a club growing out
of Round Codes is in.

### Duplicate rows created before de-duplication was fixed are not cleaned up
The entry CSV importer de-duplicated on email alone and, for address-less rows,
on nothing at all. Any field imported that way before #296 may hold duplicates.
The fix prevents new ones; **nothing sweeps existing rows**, and doing so safely
means deciding which of two entries keeps the scorecard, the tee slot and the
money.

---

### Casual rounds are still started from the organizer console
**Parked 2026-09-11**, deliberately, after checking what removal would cost.

Ajay: take "Just playing a round?" out of the organizer/admin setup and make it
a member-side thing. Right instinct — a Sunday fourball is not club
administration — but the two entry points on `/choose` and in `EventSwitcher`
are the **only** links to `/match/new` in the entire app. Grep it before
believing otherwise:

```
src/app/choose/page.tsx:240        href="/match/new"
src/components/EventSwitcher.tsx:410   href="/match/new"
```

So removing them strands the feature at a URL nobody can reach. The move needs
its member-side door built in the SAME change — the landing page's "Playing
today? Enter your round code" is the natural neighbour, and `/play` is the
player's entry — rather than a removal now and a replacement later.

**Half done, 2026-09-17: the member-side door exists.** The player app's Today
screen (`/me`) now has "Play a casual round" beside "Events", and
`createMatch` already accepts any signed-in person. So removing the console
doors no longer strands the feature.

**The removal itself is still Ajay's call**, because the comments on both
console doors record why they were ADDED: two abandoned draft tournaments in
the development database, five minutes apart, from somebody who wanted one
match and built a tournament twice. `/choose` is also where a plain member
lands after sign-in, not only an organizer. Taking the doors out trades that
evidence for a cleaner console — worth asking rather than assuming.

### What the club section should be CALLED
Open, and small. The sidebar heading and the settings screen are relabelled per
organization kind today — "Club", "Society", "Outing" — from
`orgProfile.groupLabel`, because a society being addressed as a club was a real
complaint the console had in eight places. The setup FLOW is identical for all
three; only the word differs. Worth deciding whether one fixed name is wanted
instead, and what it should be, before more screens grow the per-kind wording.

### The tournament step is a gate now, and only the first one
Recorded because it REVERSES a rule this repo argued for at length. `org-setup.ts`
said "a checklist, not a gate", on the sound grounds that organizers do not work
in order and a hard gate invites a placeholder member to unlock the next step.

Asked for on 2026-09-11 — *"how come create your first tournament is complete and
enabled when club settings are not complete?"* — and the reasoning that changed it
is that the club and the tournament are not peers on one list: a club is set up
once and its tournaments are many.

What is now true, so nobody has to re-derive it:

- The gate is `blockedByClubSetup`, and `eventCount > 0` turns it off for ever.
  It can never fire twice for anybody and never touches an existing club.
- It waits on `required` steps only — the name and the members. **The course card
  and the money setting are deliberately NOT prerequisites**, and leaving money
  out is also what keeps a standalone organizer free without a `kind === "personal"`
  special case. Making either one required would break that escape.
- `/roster` works without a tournament now, which is what made members askable at
  all. `/event` still does not and never will: it IS a tournament's own screen.
- The eventless sidebar is CLOSED to the club's own screens plus a link back to
  `/choose`. Adding a screen to it means making that screen work without an event
  first; `nav-without-a-tournament.test.ts` holds both directions.

### The club's house DEFAULTS could follow its kind, and don't
Asked for on 2026-09-11: *"make the app more PGA driven but room for
customizations like we have now… Club can be more PGA related but
Communities/societies can have custom configurations. We can provide the custom
options to club as well."*

**Half of it is done.** `startFromGroups` now orders the starting points by the
kind of outfit — a club leads with the forms the Rules of Golf name, a society
with the social ones — and it ORDERS rather than filters, so nothing is hidden
from anybody. That is the "room for customization" half, and it is the half
that needed no schema change.

**The half not done is the SETTINGS.** `Organization` already carries seven
house defaults (`defaultLeaderboardVisibility`, `defaultScoreEntryBy`,
`defaultScoreEntryWindow`, `defaultVoiceEntry`, `defaultPlayerAccess`,
`defaultScoreApproval`, `defaultMaxPerMatch`) and every one of them is a column
default today, identical for a championship club and four friends. The
PGA-standard answers for a club — committee scoring, staff approval,
attestation by marker, one set of tees — and the flexible ones for a society —
players score themselves, the board moves live, own tees — are genuinely
different, and the app already knows which outfit it is talking to at sign-up.

Not built, deliberately, and the reason is worth keeping: seeding those columns
from `kind` at sign-up is a one-line change that silently decides seven things
for somebody, and getting it wrong is worse than the flat default because they
will not know it happened. It wants:

- the two sets written down and **checked against what a club actually does**,
  the way the course-card guards had to be judged against the real catalogue;
- a screen that shows what was chosen and why, so the first tournament does not
  arrive with settings nobody picked;
- and a decision on **existing organizations**, which all carry the flat
  defaults — almost certainly leave them alone, the same call `eventCount > 0`
  makes for the club-first gate.

### "Society" is a British word — BOTH HALVES BUILT 2026-09-15
**What shipped (#373).** A `community` is a *league* in the United States and a
*society* everywhere else, resolved from `Organization.country` through
`orgProfile(kind, country)` and delivered by `OrgProfileProvider`, which was
already the sink for this — eleven components read that context. All five
strings vary together; a test pins that, and another pins that no country
flips any behavioural flag on any kind (a society in Boston still fronts the
minibus).

**And the ORGANIZER AS AUTHORITY half (#377).** `Organization.communityNoun`
holds the outfit's own word — society, league or association — and it beats the
country. Empty means "follow the country", which is what every row already
meant, so nothing was backfilled.

Building it found that the COUNTRY half had never reached four readers: the
settings page heading, the sidebar, the browser tab title and the setup
checklist all resolved from `orgProfile(kind)` alone. The first of those sits
directly under the control that sets the word, so an organizer could pick
"league", save, and watch the page not change. Nine of eleven such calls now
pass all three arguments, and `the-outfit-is-resolved-whole.test.ts` refuses a
twelfth — the two that remain cannot produce a word anybody reads.

Found by RENDERING, not reading. Same lesson as the five hardcoded "club"
strings in #373, two of which were `aria-label`s that no assertion on visible
text could have caught.

**Australia is a decision, not an omission.** The note below says such an
outfit is "often just a club". Calling a `community` a "club" collides with the
`club` KIND — an Australian society and an Australian golf club would read
identically on every screen — so it resolves to "society" and there is a test
saying so by name. Somebody should make that trade deliberately rather than
discover it.

**The transferable part: RENDER IT.** Building this turned up five hardcoded
"club" strings in components that already had the right word one line above,
two of them `FieldInfo` labels that become `aria-label` — so a society's
screen-reader user was told about "the club's currency". Reading the source
found none of them. What found them was a CONTROL that failed: the first render
test asserted against a sentence inside a collapsed popover, which is not in
the static markup at all, so the "no wrong word present" assertions would have
passed against a page naming the outfit nowhere.

Asked for on 2026-09-11: should the wording follow the user's country?

**Yes — and `kind` is only half of it.** The three kinds describe how the golf
is ORGANISED and they travel fine; what does not travel is the noun for
`community`. The same outfit is a *society* in Britain and Ireland, a *golf
league* or *golf association* or *men's club* in the United States, and often
just a *club* in Australia. `club` and `outing` are understood everywhere, so
this is one noun set on one kind — narrow, not a rewrite.

**Not off the login country, though.** That is a fact about a PERSON and the
word describes an OUTFIT: an Irish secretary living in Boston still runs a
society, and a US league secretary on holiday in Dublin does not become one.
`Organization.country` already exists (`schema.prisma`, beside `city` and
`region`, collected so "courses near us" has a region to search) and is the
club's own answer about itself.

**So: the country as the DEFAULT, the organizer as the AUTHORITY.** Preselect
the local word from `country` and let it be changed on the settings screen —
the same shape the app already uses for `currencySymbol`, whose comment says
why: *"Not a locale — clubs write their own currency and this is the shortest
honest way to let them."*

Two things to get right before building it:

- `country` is **free text and defaults to `""`**, so the resolver must fall
  back to today's wording on empty and must not try to tell "United States"
  from "USA" from "US". Either normalise on the way in or store a code — there
  is precedent for the latter in `scripts/backfill-country-codes.ts`, which did
  this for courses.
- The noun is read in more places than `noun` — `label`, `settingsLabel`,
  `groupLabel` and `blurb` all spell the outfit out. They must all come from
  one resolver or they will drift, which is the defect `orgProfile` exists to
  prevent. Extend `orgProfile` to take the country; do not add a second table.

### A mixed tournament may never show its stroke round’s board — FIXED 2026-09-12
**The defect is closed; the product question below is still open.** `boardStage`
now takes the later of the chain's round and the last round with results, so a
medal can reach the board without moving `activeStage`, which is load-bearing.
Verified against the Demo Cup itself, read-only:

```
playRounds    = Round Robin/Match Play | Stroke Play Round/Stroke Play
                | Single Match Stage/Match Play | Bracket Stage/Match Play
activeStage   = Round Robin/Match Play        (the chain, unmoved)
boardStage    = Stroke Play Round/Stroke Play (the board, correct)
boardIsStroke = true      cards on that round = 7
```

The original entry follows, because its reasoning is what found it.

Observed on the Demo Cup 2026-09-11, which is a Round Robin, then a Stroke Play
Round, then a Single Match, then a Bracket — and has **7 cards returned on the
stroke round**.

`activeStage` is `rrStages[activeRrIdx] ?? rrStages[last] ?? playRounds[...]`, so
a tournament with ANY Round Robin resolves it to one for ever. Every board reads
`boardStage`, which is `activeStage` — so those 7 cards are on a round no board
will display, and the leaderboard still reads "match points breakdown".

**This is not an accident**, and that is why it is an entry rather than a bug.
`activeStage`’s own doc says what it is: "the current/most recent Round Robin
round — what score entry and `current round` default to". Score entry reaches
every round through `playRounds`, so the cards can be ENTERED; it is the boards
that cannot follow.

So the question is a product one: **should an organizer be able to look at the
board for a round other than the active one?** A club championship with a
qualifier, a medal and a bracket has three boards and the app shows one. If the
answer is yes, the shape is probably a round selector on the board rather than a
change to `activeStage`, which is load-bearing for score entry and for "which
round are we on" across the app.

Noted while verifying `boardIsStroke` against real data: the fix is correct and
does not fire here, because `activeStage` never reaches the stroke round.

**What is still open, now that the board follows the field.** The app shows ONE
board — the latest round with results — and a club championship has three. A
round selector is still the shape if the answer is yes, and it is still a
product question. What has changed is that the default is no longer a round the
field finished three weeks ago.

### Which round seeds a bracket, when the tournament has several kinds — DECIDED AND SHIPPED 2026-10-08
**Decided as the golf answer (Ajay delegated the scoring calls on 2026-10-08):
a knockout is qualified and seeded by the LAST round the field plays before
the bracket, in that round's own unit.** A stroke-play qualifier is read off its
cards and a round robin off its match points, whatever the EVENT's format says,
and a single match is structure rather than a qualifier (`isStructuralStage`).
This is the club championship's shape: 36 holes of qualifying, then the draw.
`qualifiesOnCards` in `services/tournament.ts`, pinned by
`a-bracket-is-seeded-from-its-qualifier.audit.test.ts`, whose cards run against
the seeds, for both who qualifies and the seeding order (1 v 4, 2 v 3).

The original entry follows.

**Found 2026-09-12 on the seeded Demo Cup's PUBLIC board, and NOT fixed — it
decides who plays in a knockout, which is not a 4am call.**

The symptom was a sentence:

> Walkthrough Player is **-12 shots** outside qualification.

The LEADER, at six under, told they were outside, by a negative margin, on a
screen anybody with the link can open. That sentence is suppressed now —
`qualificationBubble` refuses a negative gap, because `Bubble.gap` is
documented as "never negative" and "-12 shots outside" is not a statement about
anything. **The sentence was the bug that was fixed. What follows was not.**

`qualifierIds` branches on `isStroke` — the EVENT's format. The Demo Cup is a
match-format event whose rounds are a Round Robin, then a Stroke Play Round,
then a Single Match, then a Bracket. So the bracket's field is chosen from the
MATCH-POINTS chain while the round the field has actually just played is a
medal with seven cards in it. The leader of that medal has played no matches,
so `stillIn` drops him and he can never qualify.

The same family as everything else fixed on 2026-09-11/12, and the highest
stakes of any of them — which is exactly why it is here rather than done:

- **It is a product question first.** With a round robin AND a medal AND a
  single match before the bracket, which one decides the field? The app has no
  answer beyond `qualifyMode` applied to "the standings", and which standings is
  the whole question.
- `boardIsStroke` is NOT obviously the right substitute. The board shows the
  latest round with results; a bracket's feeder is the round before the bracket.
  They coincide today and need not.
- A wrong answer reseeds a knockout — the same reasoning as "a guard that
  refuses a real golf course is worse than no guard".

**MEASURED 2026-09-12, so nobody has to start by arguing.** Three shapes, eight
players, six cards, and — the part that matters — **the card order reversed
against the seed order**, because seeded the same way round a qualifier chosen
off seed order looks identical to one chosen off the cards. The first version
of this fixture passed all three and proved nothing:

| shape | picks the four best cards? |
|---|---|
| stroke event, Stroke Play Round qualifier (**the club championship**) | **YES** |
| stroke event, legacy medal qualifier (Round Robin/Stroke Play) | **YES** |
| **match** event, Stroke Play Round qualifier | **NO** |

So the common path is safe and this is ONE shape: a bracket qualified out of a
medal inside an event whose format says match. With no matches played,
`overall` is still its zero-point initialiser, `anyPlayed` is false, and the
top four by SEED are seeded into the knockout while six cards sit unread.

That narrows the product question rather than answering it. The obvious fix —
ask the round that feeds the bracket, in its own unit, exactly as
`bracketFeederProgress` now does — still has to say WHICH feeder wins when
there are several of different kinds. On the Demo Cup the last feeder before
the bracket is a Single Match Stage while the substantive qualifier is the
medal two rounds earlier, and no rule in the app prefers one.

### `/foursomes` defaults to a round nobody is about to play — FIXED 2026-09-12
**`nextUnplayedRound` is that third answer and it is on `EventState` now**: the
first playing round with nothing on it, counted through the same
`roundProgress` that already knows a medal's results are cards and a match
round's are fixtures. Null once every round has something, where the screen
falls back to `boardStage` — what somebody reopening a finished sheet wants.

The entry stands below because the reasoning is what produced the fix: the tee
sheet wants a question neither of the other two asks, and the answer was to add
one rather than to pick the least wrong of the two.

Worth keeping from the testing of it: every fixture in
`board-shows-the-latest-round.audit.test.ts` had two of the three answers
coinciding, so `nextUnplayedRound = boardStage` passed two cells out of three.
It took a fixture where all three differ — the Demo Cup's own shape, a decided
match night, a medal with cards in, and an untouched third round — to tell them
apart. Measured rather than assumed: that mutation was run first and only the
everything-played case caught it.

**Original entry:** Every other screen that defaults a round was moved onto `boardStage`
— the round with the newest results — because each of them is about a round
that has been played: the boards, the week sheet, `/prizes`, `/group-games`,
`/me/money`.

`/foursomes` is not. It DRAWS a tee sheet, so the round it wants is the next
one nobody has started, and neither `activeStage` (the chain's position) nor
`boardStage` (the last one played) is that. On the Demo Cup it opens on Round 1
with Rounds 1 and 2 behind the field, which is the worst of the three answers —
but `boardStage` would only make it the second worst.

The fix is a `nextUnplayedRound`, which is a small addition to
`loadEventState` and wants somebody to decide what it does at the end of a
tournament (the last round? none?). Not guessed at here.

### Server actions disagree about which ROLE authorizes them — DECIDED AND SHIPPED (#585)

**Ajay chose `role` on 2026-09-23. Do not re-raise.** All nineteen checks now
ask the account's real standing, so an organizer previewing as a player is
never refused their own work. `messaging.ts` had already written the rule the
rest now follow: "Preview is a display setting; who you are in a conversation
is not."

`which-role-an-action-asks.test.ts` is gone, which is what it asked for — it
pinned the split by filename while the question was open and named its own end
condition, "Whoever settles the question deletes this test". Two hand-kept
lists were right for stopping drift and wrong for a settled rule: a new action
is on neither, and the four that had drifted were the four written most
recently. `one-answer-about-who-you-are.test.ts` sweeps `src/app/actions` from
disk instead, names the file and the guard when it fails, and carries a control
so a sweep looking in the wrong place cannot pass quietly.

**ONE DIFFERENCE WAS DELIBERATELY LEFT.** `card-photo.ts` reads a course card
under `role !== "admin"` — admin only — where its two sibling actions allow
assistants. That is a question about WHICH STAFF may do a thing, not about
whether a preview toggle decides it, and sweeping it up in a change about
something else would have settled it without anybody deciding it.

The original, for the measurement:

A session carries two roles:

| | |
|---|---|
| `role` | the account's real standing in this tournament |
| `viewRole` | the same, unless an admin has switched the dashboard's "Viewing as — Organizer / Assistant / Player" toggle |

So an organizer previewing as a player has `role: "admin"` and
`viewRole: "player"`, and the two checks give **opposite answers** for them.

The actions disagree about which to ask: **fifteen checks across twelve files
ask `role`; four across four files ask `viewRole`**. The four are all the newer
AI features — card reading, contests, drafting, setup suggestion.

`card-photo.ts` asks BOTH, in three sibling actions that all read a photograph
with the model:

```
readScorecardPhoto    viewRole, admin or assistant
readGroupCardPhoto    viewRole, admin or assistant
readCourseCardPhoto   role,     admin ONLY   <- also excludes assistants
```

**Neither is a hole**, and that is why this is an entry rather than a bug. The
person is an admin either way and switches the toggle back in one click. But
the same organizer, mid-preview, is refused by four actions and allowed by
fifteen, and nothing on screen explains why.

**What each answer costs.** Settling on `viewRole` makes the preview a real
role switch — safer, consistent with the UI hiding organizer controls in
preview, and it newly REFUSES fifteen actions to an organizer who forgot they
were previewing. Settling on `role` makes the preview purely visual and newly
ALLOWS four actions that are refused today, which is a check being loosened and
wants saying out loud.

`readCourseCardPhoto` being admin-only is a third question and may well be
deliberate — a course card defines par and stroke index for every future round,
which is club configuration rather than a day's scoring. Nothing says so.

`which-role-an-action-asks.test.ts` pins the split in both directions so it
cannot drift further while this is open, and so that whoever settles it has a
list rather than a search. Delete that test when it is settled.

## 4. Environment and ops

### `CRON_SECRET` is not set on the Vercel project
The casual-round 24-hour expiry sweep returns 401 without it. User action —
nothing in the repo can fix it.

---

## 5. Notes for whoever picks these up

- **Anything touching identity should read `entryNeedsEmail` first.** The rule
  is that email is a *credential*, not the identity: `Player.id` and
  `Member.id` are the identity, and `createPlaySession` has always used them.
- **Check what is already true before building a gate.** Both "launch gates
  nothing" and the messaging migration are blocked on existing rows, not on
  design — and the blocking question is the same one in each case: what happens
  to the records that predate the rule.

---

## 6. The scoring engine, mutation-tested

Measured 2026-09-15 by breaking each rule and counting what went red. Recorded
because a clean result is expensive to produce and worthless once forgotten —
the next person otherwise re-derives it, and CLAUDE.md's own line is that
learning a class is finished is itself the result worth having.

Every mutation below was **confirmed applied** before the run. That matters
more than it sounds: three of these silently did not apply the first time,
because a `node -e` replace written with `\n` matches nothing against a
CRLF checkout, exits 0, and produces a GREEN run that reads exactly like
"the test cannot catch this" — the one outcome that makes somebody weaken a
good test. Mutate through the Edit tool, or print whether the file changed.

| what was broken | tests that failed |
|---|---|
| `holesPlayed` — a nine-hole round allocates on an 18-hole base | **64** |
| `closeoutOf` — dormie counted as closed out (off by one) | **23** |
| `holeStrokesReceived` — shots go to the easiest holes, not the hardest | **18** |
| `survivors` — the cut advances the BOTTOM of the field | **18** |
| `seasonStandings` — ranked on the raw sum, so missing weeks wins the league | 27 |
| `playSkins` — a tied hole pays the first player instead of carrying | 10 |
| `courseHandicap` — the WHS slope term dropped | 9 |
| `stablefordPointsForHole` — off by one, net par scores 1 | 9 |
| `rankPlayers` — standings comparator inverted | 9 |
| `seedOrder` — naive 1,2,3,4 draw, so seeds 1 and 2 meet in round one | 8 |
| `playSkins` — the carry dropped, a carried hole pays 1 | 6 |
| `indexForHoles` — the nine-hole index conversion ignored | 6 |
| **`allocatedStrokes` — the handicap allowance ignored entirely** | **1** |

The last row is the one that mattered. Every player off their full course
handicap in every team format — four-ball, foursomes, greensomes, Chapman,
both scrambles — failed exactly ONE test in a suite of seven thousand.
`aggregateTeamCard` is the scoring path for all of them.

`matrix.test.ts` has a block named "round handicaps, at every field size and
every allowance", which is why nobody looked: it sweeps how a handicap is
RESOLVED — member, override, frozen, editable — and never what a side plays off
once the format's allowance is applied. Closed in #381 with nineteen cells,
one per team format per legal side size.

**The same blind spot, twice in one day.** The allowance TABLE had it too:
reverting Chapman to its old wrong value left `matrix.test.ts` at 595 of 595
passing, and only `handicap-allowances.test.ts` caught it. Both gaps sat behind
a block whose NAME suggested coverage it did not have. When judging whether a
cell earns its green, read what it asserts rather than what it is called.

## A halved four-ball — DECIDED 2026-09-23, NOTHING TO BUILD

**Ajay chose STAYS HALVED. Do not re-raise.** A four-ball that finishes level
is halved and both sides take the half point; a tiebreaker orders the
standings rather than deciding whether a match was won.

**That is already the behaviour, and it was verified rather than assumed
before anything was written.** `Event.matchTiebreakers` defaults to `""`, so
`decidedOutcome` returns "H" and two cells already pin it — "an empty sequence
leaves the match halved" and "halves it when no sequence is set" in
`match-tiebreak.test.ts`.

What DOES break a half is an explicit sequence the organizer configured, under
"1. A match finishes all square" on the Rounds screen. That is an opt-in club
customization rather than a default, which is why it stands: the standing
instruction is to honour customizations. If that ever needs revisiting it is a
separate question about whether the setting should exist, not about what a
halved match is.

## Removing a scored player from a side, 2026-09-22 — DECIDED AND SHIPPED (#579)

**Ajay chose WARN, THEN PROCEED on 2026-09-23. Do not re-raise.** The action
now counts that player's `TeamScorecard` rows for the side and comes back
`needsConfirm` with the number; confirming goes through, and the card is left
in place rather than deleted, so a committee can put them back. Refusing
outright was rejected: it makes a committee delete a card to get at the
membership, which is worse than the thing prevented.

Kept below for the reasoning and for the shape of the defect, which recurs.

`removeTeamMember` deleted the `TeamMember` row and stopped. If that player has
already returned a card, their `TeamScorecard` survives — it is keyed by team
and player, not by membership — and is simply no longer read, because
`aggregateTeamCard` maps over the MEMBERS. So the side's score changes
silently and a returned card is orphaned.

The same shape as the `BracketWinner` case fixed that day: a destructive action
that discards a result without saying so. `hasPlayingHistory` protects a PLAYER
from being deleted once they have played; there is no equivalent when they are
taken out of a SIDE.

**Not fixed, because the right answer is a decision rather than a correction.**
Refusing outright would block a committee who genuinely needs to re-draw;
warning is probably right, and "keep the card but stop counting it" is a third
answer with its own consequences for the money. A club that hits this is doing
something unusual — removing somebody mid-round who has already scored — so it
wants a deliberate design rather than a reflex.

**Fixture handicaps must be spread.** Four equal handicaps make a 25/20/15/10
scramble table and a flat 17.5% agree exactly, so an even fixture cannot tell a
weighted format from a flat one. That is precisely how Chapman shipped a
pre-WHS flat 50% for months — right on the evenly-matched pairs anybody checks
it with, wrong on the mismatched ones the allowance exists for.

## "Qualification watch" runs after qualifying is over — DECIDED AND SHIPPED (#578)

**Ajay chose HIDE ONCE SETTLED on 2026-09-23. Do not re-raise.** The watch and
the "updates live with scores" clause both go once the race cannot move; the
cutoff FIGURE stays, because it is true in every state. `qualifyingSettled` is
decided in `loadEventState` — a decided tie in the knockout, or every feeder
round closed — so the dashboard and both branches of `computeHighlights` read
one value and cannot drift apart.

One thing worth keeping from building it: the first implementation read the
decided-tie count off `ties`, which is null unless the BOARD is showing a
knockout — so "has anybody played out of the draw" depended on which tab an
organizer had open. A presentation value used as a verdict, caught only
because the fixture asserts the before-state as well as the after.

Kept below for the measurement.

## The original entry, 2026-09-22

Observed on the seeded club's Summer Knockout, whose bracket is at the
semi-finals — five ties already decided, an announcement on the dashboard about
the *second* semi-final. The leaderboard's highlight panel still reads:

    🎯 Qualification watch
       Nkechi Obioma holds the final qualifying spot on 10.5 pts.

Present tense, about a race that finished before the bracket was drawn. Nobody
is on a bubble; the qualifiers are in the draw and half of them are out of it
again.

`computeHighlights` emits this whenever `advancingIds` is non-empty, with no
check that qualifying is still decidable. **Both the match and the stroke
branches do it the same way**, so this is not two readers disagreeing — it is a
consistent choice, which is why it is recorded rather than corrected.

**AND THE DASHBOARD SAYS SOMETHING STRONGER ON THE SAME EVENT**, which is the
part worth deciding first:

    Top 8 overall
    Cutoff line ≈ 10.5 pts · updates live with scores

That is not a settled fact stated in the present tense, it is a promise about
FUTURE behaviour, and it is false: the feeder round is over, so the cutoff will
not move again however many scores come in. The leaderboard's wording is
arguably defensible; "updates live with scores" on a line that cannot update is
harder to defend, and it is a second screen carrying the same staleness.

Both were read off the rendered screens rather than inferred — the dashboard
shows the active round as `Round 2 · Bracket Stage` and carries a club
announcement about the SECOND semi-final, so qualifying is long finished.

**Not fixed, because the right answer is a judgement rather than a defect.**
The sentence is TRUE — that player did hold the last spot — and a committee may
well want to see who scraped in. Three defensible answers: drop the highlight
once the feeder rounds are settled, keep it and put it in the past tense
("took the final qualifying spot"), or keep it exactly as it is on the grounds
that a results panel is allowed to state a settled fact. Only the first changes
behaviour, and none of them is obviously right.

Related: this is the shape `money-layout.ts` reasons about from the other side
— there the rule is that a figure which can still change must not be reported
as final, and here a figure that can no longer change is reported as live.

## A stroke aggregate flatters a player who missed a round — DECIDED AND SHIPPED (#577)

**Ajay chose UNRANK, WITH THE ORGANIZER CLOSING THE ROUND, on 2026-09-23. Do
not re-raise.** `Stage.closedAt` is the signal the entry below says was
missing: a timestamp the organizer sets, never inferred. On a STROKE board a
player with no card for a closed round holds no position — shown without a
place, as a card that stopped short already is. A POINTS board is untouched,
because a missed week already costs the points it was worth via `chargedHoles`;
unranking there would be the #565 defect wearing the other face.

**Extended 2026-09-26, also Ajay's call: marking a tournament Completed closes every round still
open** (`setEventStatus`). Completing IS the organizer saying so, and without it a finished cut
championship went on ranking the players cut after round 1 among those who played 36. A round
closed earlier keeps its time; reopening the tournament does not re-open rounds. A player
unranked this way is captioned "didn't play Round 2", not "card incomplete".

**And closing a round makes a stroke-play cut out of it (Ajay, 2026-09-26)** — automatically,
"top N and ties". Before this a cut on a stroke round was configured and printed but never
applied, so a cut player could start the next round's card. See `services/stroke-cut.ts`.

**And the week sheet had the same fault in a worse form until 2026-10-21.** Its season table
did not read the board at all: it summed each player's cards and ranked the totals, so it
never saw `closedAt`, the cut or `isRanked`, and on strokes it put the FEWEST rounds first —
the seeded Club Championship's "standings after round 2" were led by the twelve cut after
round 1. It now asks the board (`standingsThroughRound`), so everything above applies to it.

Two things worth keeping:

- **`chargedHoles` deliberately does NOT read `closedAt`.** It derives settled
  from "not the round on the board", which works with no organizer action at
  all. Switching it would mean nothing is charged until a club closes
  something, which regresses #565 for every existing event. Two notions of
  settled, each with the looseness its own job can afford.
- **The migration was renamed by hand.** Prisma named it `20260923162459_…`
  and migrations replay lexicographically, so that sorts between `19_` and
  `27_` and would have replayed in the middle of history on the fresh database
  CI builds every run. It is `81_stage_closed_at`, with the
  `_prisma_migrations` row renamed to match.

Kept below for the measurement and for why strokes and points differ.

## The original entry, 2026-09-22

Found while fixing the Stableford half of the same fault, and it is the half
that cannot be fixed the same way.

`strokeStandings` ranks a stroke board on `gross - parThru` or `net - parThru`,
where `parThru` is par for the holes that player actually played. Over one
round that is right and is what lets a live board read "thru 12, -1". Over an
aggregate it means a player who missed a round is measured only over the rounds
they did play, so one round at +4 out-ranks two rounds at +6:

    played both rounds   gross 150   par 144   shown  +6
    played both rounds   gross 158   par 144   shown +14
    missed round two     gross  76   par  72   shown  +4   <- leads

Note what makes this hard to see: the column is **monotonic the whole way
down**. It reads perfectly, every figure is right about its own question, and
`board-prints-what-it-ranked-on.test.ts` stays green over it — deliberately,
and its docstring says so. The defect is not the printed cell, it is who holds
a position at all.

**Points can express a missed round and strokes cannot.** A missed week costs a
Stableford player the points it was worth, which is why `chargedHoles` fixes
that side by charging a settled round in full to everyone. Charging par with no
strokes against it moves a stroke player the wrong way — a missed round would
read as 72 under par — so the stroke answer is the standard one: a player who
has not completed the competition holds no position. That is `isRanked`.

**Blocked on a round not knowing whether it is over.** `Stage` has `holes` and
`playedOn` and no status. "Not the active round" is sufficient for the level
term, where every player carries the same charge and a future empty round moves
the whole board by a constant; it is nowhere near sufficient for unranking
somebody, where a round that exists and nobody has played would unrank the
entire field. Fixing this properly wants a real per-round completeness signal —
a schema change and a lifecycle decision, not a correction.

Until then a two-round stroke event with uneven attendance ranks wrongly, and
`isRanked`'s own docstring is where a fix belongs.

## A member who missed a cut has not "played" that tournament, as a season counts it — OPEN, Ajay's call (2026-10-13)

Found by drawing the season table with a real championship in it for the first
time (`e2e/club-record.spec.ts`).

A season scores a tournament from its FINISHING POSITIONS, and a player cut
after round one holds none: `finishingPositions` reads the stroke standings
where `ranked` means "holds a position", and a card that stopped short does
not. So in a championship of twenty-eight cut to sixteen:

    the sixteen who finished    a place, its points, and Played 1
    the twelve who were cut     not in the season table at all

**No points for a missed cut is ordinary golf** — it is what the professional
tours' season races do — and it is not what this entry is about.

**"Played" is.** A season can require a number of tournaments before a member
is ranked (`minEvents`, "Rounds to qualify"). A member who entered two
tournaments, finished one and missed the cut in the other reads Played 1, and
under "2 to qualify" is left off the ranking as somebody who has not turned up
enough — having turned up twice. The tours count a missed cut as an event
played.

It was not changed in passing, for two reasons. The rule that keeps a NO-SHOW
out of "played" is the one that stopped three absentees scoring sixty points
each (`series-no-card.test.ts`), and a missed cut has to be told apart from a
no-show, a withdrawal and a disqualification before any of them may count —
which the season's reader cannot do today: all four arrive as "not ranked".
And how a club's own order of merit treats a missed cut is the committee's
rule, so it wants a decision and possibly a setting, not a default chosen here.

What the screen does now, which is at least true: it says how many entries hold
no finishing place and why ("a missed cut, a withdrawal or a card not
returned"), separately from entries that placed and have no roster record. It
used to count both under the roster's name.

Recommended when it is taken up: count a missed cut as played, with no points;
keep a no-show, a withdrawal before play and a disqualification as not played.

## A club with nobody in it locks out whoever adds its first member — NOT FIXED, a legacy state only (2026-10-13)

Found by the first browser test to add somebody to a club (`e2e/club-staff.spec.ts`).

`org-access.ts` lets a tournament's organizer administer a club that has **no
members at all** — the "ownerless" hatch, kept so that a club from before
memberships existed is not left unadministrable. The moment that club has ANY
member, the hatch is shut and only its Commissioners and Admins may administer
it. That is the rule that stops one tournament's organizer taking a club, and
it is right.

Put together they give this, measured on the e2e fixture's club, which is
ownerless: the organizer opens Club settings, adds a colleague as Admin, and
every control on the screen is disabled a moment later — the organizer has no
membership of their own, and the club is no longer memberless. Add the first
person as a **Member** instead, who has no rights, and nobody at all can
administer the club from then on.

**Who can be in that state.** Not a club made through the app: `createOrganizationWithOwner`
gives its maker the Commissioner's seat, and has since memberships existed. Only
an organization that predates them and has not been through
`scripts/backfill-org-owners.ts`. Every club in production today is test data,
so nobody is waiting on this.

**Why it was not changed in passing.** The obvious repair — when an ownerless
club's organizer adds its first member, seat the organizer as Commissioner in
the same write — is a change to who owns a club, in the file the 2026-08-12
audit called the most dangerous thing it found. It wants its own change and its
own tests, not a line added beside a test about something else.

Recommended: run the backfill everywhere, then delete the hatch, so that the
state cannot exist at all. Until then the fixture's club is given a Commissioner
by any spec that manages its staff.

## Two presses whose answer nobody waits for — SEEN, NOT CHANGED (2026-10-13)

`ScoreEntryClient`'s Reopen was the third of three presses on one card — confirm,
dispute, reopen — and the only one still painted on the screen before the server
had answered, with the request sent off and nobody listening. That one is fixed.
Looking for the same shape (`startTransition(() => void action(…))`) finds two
more, neither reachable as a wrong screen in ordinary use today:

- `MatchTiebreakControl` — the order of a match's tie-breakers is drawn at once
  and saved behind it. A refusal would leave the screen showing an order that
  was not kept. Its controls are disabled once setup is locked, which is the
  refusal it could get.
- `StagesClient`, "Delete the round anyway" — sent after the question has been
  answered, and the server does not refuse a forced delete; it can only fail
  outright, and then says nothing.

Both want the shape `doConfirm` has: wait, then draw what the server said.
Neither action is performed by any browser test yet (`setMatchTiebreakers`,
`removeStage`), and the test should come with the change.

## Left alone beside the handicap allowance fix — SEEN, NOT CHANGED (2026-10-13)

The allowance is taken of the course handicap before it is rounded now (Rules of
Handicapping, 6.2a; see CLAUDE.md, "Handicaps"). Reading every place a
percentage meets a handicap turned up five more things. None is that defect, and
each wants its own change rather than a line added beside this one.

**An individual round's allowance cannot be changed. — DONE the same day**: the
card of every individual net round has a **Handicap allowance** line with
[[Change]] (`RoundAllowance`, `individualAllowanceFor`), the rules sheet states
the figure on every such round, and `e2e/round-allowance.spec.ts` changes it
and holds the board to the Rules at both figures. What it said: Stroke Play and
Stableford play at 95%, which is Appendix C's figure for a field of thirty or
more; the same appendix suggests 100% for a smaller one. A team round has a
[[Change]] beside its allowance on the round's card. An individual round has no
control at all: `Stage.handicapAllowance` is honoured if it is set, and nothing
on any screen sets it. The guide said otherwise until today ("Change it per
round under Handicaps for this round") and has been corrected to say what is
true. Recommended: the same control, on the same card, with the same question
before cards are re-scored. A society of twelve is exactly who would use it.

**CLOSED 2026-10-14: a singles net MATCH derived from its cards was priced off
the course handicap alone, while the screens that show its strokes priced it
properly.** This entry said the two "cannot be made to differ", and about the
ALLOWANCE that was true: it is 100 on a head-to-head round and nothing can set
another. It looked at one half and missed the other. The strokes for tees of a
higher par (Rule 6.2b) were on the screens and not in the result, and those
differ the moment two players in a net match are on sets of different par: a
woman off the par-72 reds, shown a stroke against a man off the par-71 whites,
had her 1-up win stored as a half. Reproduced on real rows
(`stored-results-give-the-strokes-for-the-pars.audit.test.ts`), and fixed by
pricing both through `playingHandicapInRound`, which now prices every round
(`a-round-is-priced-one-way.test.ts`). A register entry that rules a case
unreachable has to say which inputs it ruled on.

**The rules sheet states a TEAM round's allowance only when a committee has set
one.** An individual net round's sheet says "95% of course handicap" since
2026-10-13, the Rules' figure or the committee's. A four-ball at the Rules' 85%,
a foursomes at half the pair and a scramble at its shares still say nothing
about handicaps on `/rules` and `/me/rules`; the round's card in the console
does. It wants one sentence per kind of team handicap (a flat figure, a share
of the pair, a split by position), which `RoundTeamScoring` already words for
the organizer. Recommended: word it once and print it in both places.

**A league night played to a shared ball would be priced off nothing.**
`leagueMeetings` prices each `TeamScorecard` row off the player it belongs to.
A shared-ball card belongs to no player, so it would play off scratch, where
`recomputeTeamMatch` prices the same card off the side's handicap. Not checked:
whether a league can be set to a shared-ball format at all.

**The H/CAP column on a four-ball board is a figure no side plays off.** It is
the allowance of the two partners' handicaps added together. In a four-ball each
ball plays off its own handicap and the side has none; the column is left over
from the formats where it does. Harmless and unexplained.

**Four-ball MATCH play differs by country.** Appendix C gives each player 90% of
their course handicap and plays the match off the lowest of the four. Since
2024 England, Scotland, Wales and Ireland take the difference from the lowest
COURSE handicap first and then 90% of that difference. The app does the first.
The two can differ by a stroke for the higher handicaps in a match. Ajay's call
whether a club should be able to choose; nothing is wrong for a club outside
those four.

**CLOSED 2026-12-06 (S7):** Best Ball is now priced per SIDE, from the side's
size as drawn and the round's count (`bestBallAllowance` in `round-allowance.ts`;
the Golf Pro's ruling golfpro-s7-f1504g1). Sides of four 75/85/100/100 by count,
a pair 85 (90 in a match, 100 both balls), three of three 100 (the last two
are no row, J20 below: 100 as a club convention since the 9 Dec ruling). The shapes the
table does not give — a side of three counting one or two, a side bigger than a
pair in a match — keep 85 (90) as a club convention; the proposed 80/95 and
"stroke play + 5" were withdrawn by the Golf Product Lead, 9 Dec 2026. A round frozen before
`RoundHandicap.frozenAllowance` existed keeps 85 (90) for every side. Left open:
a FOUR-BALL pair counting both balls still plays at 85 where Appendix C's
aggregate figure is 100. The entry below is kept as it was written.

**J20, 8 Dec 2026: the shapes Appendix C does not give, corrected.** Read
against the R&A's current table (the image) and the 2020 text, the table has no
stroke-play row for a PAIR counting both balls and none for any side of three:
its every-ball row is "All 4 of 4", a side of four. S7 had priced a pair counting
both, and three of three, at 100 as "the Rules' figure"; that was an inference.
Both now keep 85 and are said as a club convention (`bestBallAllowance`;
`BEST_BALL_PAIR_BOTH_COUNT_CONVENTION`, `BEST_BALL_SIDE_OF_THREE_CONVENTION`),
and the rules sheet before sides are drawn says "the Rules' four-ball figure",
not "the Rules' for a pair". The FOUR-BALL line just above is corrected the
same way: there is no aggregate row for a pair at stroke play, so 85 there is
not a mismatch with the text, only not the Rules' (the Rounds panel still calls
it "the recommended allowance for this format"; held page files). No played
card moves: a round frozen since S7 holds its side's figure in
`frozenAllowance`, a round frozen before keeps 85 (90), and the dev database
holds no Best Ball round (read 8 Dec).

**Golf Product Lead, 9 Dec 2026: the FIGURE for every-ball shapes is 100.** J20's
label stands (no row, so "club convention", never "the Rules'"), but its 85/90
for a side counting every ball does not: when every ball counts nothing is
picked, so nothing is cut; both every-ball rows the table has carried say 100;
and at 85 a best-3 round drawn 4 / 4 / 3 would give the three, who must count
every ball, fewer strokes than the fours. So a pair counting both, three of
three, and four of four in a match play 100, club convention
(`BEST_BALL_EVERY_BALL_CONVENTION`, which replaces
`BEST_BALL_PAIR_BOTH_COUNT_CONVENTION`). A three counting one or two stays 85
and any other side in a match 90, convention, closed. Still OPEN, from the same
ruling: a FOUR-BALL round set to count both balls is priced by
`recommendedAllowance`, not `bestBallAllowance`, and still plays 85 (90 in a
match); one small follow-up on `round-allowance.ts` after this merges.

**OPEN (J20): a pair counting both balls IN A MATCH.** The 2020 text lists
"Total score of 2, match play, 100%"; the R&A's current table does not, and the
USGA's 2024 text refused the fetch (HTTP 403), so it is unread. Since the 9 Dec
ruling the pair plays 100 there, said as a club convention. If the 2024 text keeps
the row: `bestBallAllowance(2, 2, true)` becomes 100 with `rules: true` (only the
label moves), and the matrix cell in `matrix.test.ts` (J20) moves with it.

**Best Ball plays at 85% whatever the size of the side or the number of balls
that count, and Appendix C does not.** The table gives best 1 of 4 at 75%, best
2 of 4 at 85% and best 3 of 4 (and all four) at 100%; a pair playing their best
ball is a four-ball, 85% at stroke play. The app's Best Ball allows sides of two
to four and any count, at one figure, and calls that figure "the recommended
allowance for this format". It is right for a pair and for best 2 of 4, ten
points generous for best 1 of 4, and fifteen short for best 3 of 4. Not fixed
with the four-ball figure (`round-allowance.ts`, 2026-10-13) because it needs
the allowance worked per SIDE: a round can hold sides of different sizes, and
the table says nothing for a side of three. Recommended: work it from the side's
size and the round's count where the table gives a figure, keep 85% and say
"club convention" where it does not, and ask before cards are re-scored. Until
then a committee running best 1 of 4 should set 75% itself, which the round's
card lets it do. **In a MATCH, fixed 2026-11-09:** a Best Ball round on a
head-to-head stage (round robin, knockout, cup session) is recommended 90%, four-ball
match play (`FOUR_BALL_MATCH_PLAY`, `recommendedAllowance`); it had been offered the
stroke-play 85%. A committee's own figure still wins. The stroke-play side sizes
above are unchanged.

And one thing that is deliberate: **a round frozen before 2026-10-13 keeps the
strokes it was played off**, which were worked the old way. It holds the whole
number alone, and the allowance is taken of that. Every club today is test data.
A club that wanted such a round re-scored by the Rule would clear its scores and
enter them again.

## Left alone beside the strokes for tees of a higher par, and the tee rule — SEEN, NOT CHANGED (2026-10-13)

Rule 6.2b went in (`roundPlayingHandicap`, CLAUDE.md "Tees of a higher par, and
who chooses the tees"), and so did Ajay's ruling that the organizer decides the
tees. These were seen beside them and left, each for a stated reason.

**A nine-hole round gives no strokes for the pars.** A set of tees stores the par
of its eighteen, not of each nine: half of 72 is 36 whether the nines are 36 and
36 or 35 and 37, so the difference in pars between two sets over nine holes is
not something the row knows. Giving a stroke on a guess is worse than giving
none. To do it properly a tee (or the course card per tee) needs its par by nine.
Until then a committee can set a player's handicap for the round by hand, on the
round's card.

**A nine is rated as half its set's eighteen, front or back** (seen 2026-11-14,
fixing Which nine wiping a round's tees, `teeAfterVenue` in `domain/venue.ts`).
A tee stores one Course Rating and Slope for eighteen holes, and `nineHoleTee`
halves the rating and par for either nine, so the front and the back of one set
price a player alike. Where a club has published its own nine-hole ratings
(Rule 6.1b allows them, and they often differ by a few tenths between the nines)
the app cannot hold them: that needs a rating and slope per nine on the tee, a
schema change, and its own decision. The tees the ROUND is played from are now
kept when the nine changes (`a-rounds-tees-survive-its-nine.audit.test.ts`, and a
`matrix.test.ts` cell); which nine-hole figures those tees carry is this entry.

**A side that shares one ball is given its strokes for the pars** (foursomes,
greensomes, a scramble): decided and built 13 Dec 2026, the average of its
partners' (`sideParStrokes`, `docs/claude/handicaps-and-tees.md`).

**A match at another course is worked from the index the round froze** (found and
built 13 Dec 2026, `RoundHandicap.frozenIndex`, migration A065; the rule is in
`docs/claude/handicaps-and-tees.md`). Two things are left as they are. A round whose
first card came in before the column existed kept no index, so a match of it played
elsewhere still gets the number of strokes the round's own course gives; clearing
the round's scores and entering them again works it afresh. And the freeze does not
hold which TEES a player was on (`frozenTeeId`, `docs/one-rule-one-place.md`): a
player moved to other tees on the roster after the round's first card is priced off
the new ones in a match played elsewhere that is worked again after the move.

**A match takes the difference of two WHOLE playing handicaps**: singles, a
four-ball and every side sharing one ball. Decided 13 Dec 2026 (Golf Product
Lead), and it is what the app does. The text both bodies share decides it: Rule
6.2a rounds each Playing Handicap to a whole number, and Appendix C has the lowest
play off nought and the others receive their own less his. The USGA's committee
guidance (US pages only) takes the allowance of the unrounded difference, which can
be one stroke different. After launch, if a US club asks: a club setting for it.

**The field whose lowest par counts is everybody confirmed in the tournament**,
not the survivors of a cut and not the players with a card in. So after a cut
that removed everybody on the lower par, the survivors on the higher par still
receive the difference. Rule 6.2b says "the tees with the lowest par" in the
competition; reading that as the round's own field would mean a player's
handicap changing between rounds of one championship because of who missed the
cut. Left as the tournament's field, and written down so that it is a decision.

**Somebody who withdrew after playing keeps the strokes they played off, and
their tees no longer count** towards the lowest par for anybody else. That moves
nobody already frozen; before a round freezes it can move the live figure by a
stroke the moment the only player on a lower par withdraws. Seen, and judged the
right way round: a par nobody is playing should not lower anybody's handicap.

**The ladies' default knows a woman only where the roster says so.** The roster's
form has a Gender box now and an imported file may carry one; the public entry
form does not ask, so an entrant who is not a member is on the tournament's tees
until the organizer moves her or puts her in a flight with its own. Asking on a
public form is a product question (it is a personal question, and it is the
entrant influencing her tees), so it was not added silently.

**Where a course rates several sets for women, the default is the lowest-rated**,
which is the shortest. A course card from the directory often rates every colour
for both, and "the ladies' tees" then has no single answer in the data. A club
that wants another set puts it on the flight or the player. If clubs ask, the
answer is a "ladies play" choice beside the tournament's tees.

**A member's handicap RECORD resolves its round's tees from the tournament's
default set alone** (`handicap-record.ts`), not through `teeForPlay`, so a round
whose own tees were set (`Stage.teeId`) is rated off the tournament's. It reads
the ladies' rung now like every other reader, but that older gap is still there.
It feeds a member's suggested index and nothing on a board. It is layer 3 of the
one-rule-one-place work (`docs/one-rule-one-place.md`).

**A match's two players are priced from the whole field's lowest par.** In a
match the strokes are the difference between the two, so the reference cancels
and nothing changes; it is written down because the figure printed beside each
player on a match card can include a stroke for a par neither of them is
"giving" the other.

## Left alone beside one answer to whether a cut has been made — SEEN, NOT CHANGED (2026-10-14)

**No browser test makes a cut over a card started early.** The finding came
from reading the readers side by side, and it is held by
`a-cut-is-made-once-for-every-reader.audit.test.ts`, which goes through the
real actions (a player saves the card, the organizer closes the round) but not
through a screen. A browser test needs a two-round tournament with a cut that
is not yet made, which neither the seeded club (its championship is finished)
nor the e2e fixture holds; building one through the screens is the work.

**Nothing on the dashboard says, at the moment of closing, whose card the cut
took out.** It is written to Recent changes, by name and with the holes, and
the guide says where to look. Saying it in the close confirmation itself means
carrying a sentence back through `setRoundClosed` and the three controls that
call it, two of which unmount once the cut is made.

**A cut that could not be made reads as not made.** If round 1 closes with no
ranked card, `applyStrokeCut` refuses and records nothing, so round 2 stays
open to everybody — the same as before. The old inference ("the round holds a
card") said the same thing for the same reason.

## A halved match's countback reads the tournament's card, not the card of the course it was played on — SEEN, NOT CHANGED (2026-10-14)

A match tiebreak of "the toughest N holes" ranks the holes by stroke index. Three readers take
that index from the TOURNAMENT's course (`resolveCourse(event)`): the match standings in
`services/tournament.ts`, the league week view (`week-view.ts`, which documents it) and a
player's history against an opponent (`services/head-to-head.ts`, which does not). By the Rules
the hardest holes of a match are those of the course it was played on, so for a match played
away the countback reads the wrong holes. The three agree with each other, so no screen
contradicts another.

Measured read-only against the development database: **no tournament uses a toughest-holes
tiebreak at all**, so there is no halved match in a round played away for it to mis-read. Left
because the fix changes how the leaderboard breaks a tie — all three readers at once, through
`roundCard(stage, event, venue).strokeIndex` per match — and nothing a club holds can show it
yet. Do it with a test that halves a match at an away course whose hardest holes differ from
the home card's, and asserts the winner both ways.

**DONE — J26, 2026-11-06.** Four readers, not three: the cut out of a match-play round
(`regroup.ts`) read the same card. All four now decide each match on its own venue's card
through ONE function, `matchCountbackIndex` (`course-resolution.ts`; match venue, then the
round's, then the tournament's, narrowed to the nine played — the per-match twin of `roundCard`
above), reached by `countbackCardsFor` and `state.countbackCardFor`. The standings' own "toughest
N holes" tiebreaker ranks each match's own card too. Sweep with a control:
`the-countback-card-is-the-match-venue.test.ts`; the test asked for above, both ways and by
property: `an-away-match-is-decided-on-the-away-card.test.ts`; on real rows:
`an-away-match-countback.audit.test.ts` and `e2e/an-away-halve-on-the-away-card.spec.ts`.

**Captions tied to no box: about thirty candidates, measured 2026-10-14, read-only.** The
invitation box on Registration had `<label>Message</label>` with no `htmlFor`, so a screen
reader announced an unnamed text area; that one is fixed, and its browser test finds the box
by the label. A sweep for the same shape — a bare `<label>Text</label>` directly over an
`<input>`, `<textarea>` or `<select>` with no `aria-label` — finds about 37 places, VenuePrompt
the most (9); the count is rough, because the search window also catches some option groups,
whose caption is fine. Most of those boxes have a placeholder, which a screen reader falls
back on and which disappears once somebody types, which is probably why `a11y.spec.ts` passes
them. Left because it is thirty small changes to screens across the app, on the last of a
week's budget. Do it with a source sweep that refuses a bare caption over a single box (with
a control), then tie each one with the component's `useId`.

## Left alone beside the Rounds & formats review — SEEN, NOT CHANGED (2026-10-16)

From the four-reviewer panel on PR #888 (`docs/panel-review-888-2026-10-16.md`). Each is a golf
or committee question, not a screen fault, and each changes who wins or who goes through, so
none was made on the strength of a review.

**A tie for the last qualifying place that countback cannot break goes to list order.**
`qualifierIds` in `services/tournament.ts` takes `scored.slice(0, qualifyOverall)` (and the
per-flight and match-side equivalents). The standings are ordered by score and then countback,
so most ties are settled as a club settles them; a tie that survives the countback is decided
by whatever order the rows arrive in. A committee prints its rule for this — a play-off, or
the countback with a stated last resort — and the app neither asks for one nor says which it
used. Do it as a choice on the knockout's card ("If players tie for the last place: play-off /
countback, then draw"), and with a play-off the draw waits until the committee names who went
through. Test with a field where two players are level on every step of the ladder.

**Net countback off a full handicap. — DONE 2026-11-09 (the Golf Pro and the Tournament
Director, on Ajay's "decide on best practice").** Committee Procedures 5A(6) recommends taking
1/2, 1/3, 1/6 and 1/18 of the handicap off the last nine, six, three and one in a handicap
stroke-play competition, and keeps the strokes "as they were applied" only where the stroke
table scores the competition (four-ball stroke play, Stableford, par/bogey). An individual net
stroke round now counts back by those fractions of the playing handicap the round actually gave
(gross less net over the card), and a nine-hole round by 2/3, 1/3 and 1/9
(`countbackCardOn` in `stroke-countback.ts`, used by the board, its cut, the report and a league
night). An event CREATED before 2026-11-09 00:00 UTC keeps hole-by-hole net for its whole life
(`netCountbackMethodFor`), because places are worked out on read and a finished event must not
re-order itself. Left for later: a committee option on the round to choose hole-by-hole net
(there is no stroke-countback setting to hang it on today), and the same fractions for a
shared-ball team medal (foursomes, a scramble), whose countback in `services/teams.ts` is still
the side's hole-by-hole net.

**A halved round-robin match is half a point each**, with the all-square tiebreakers applied
only where the organizer ticks them. Most leagues play it that way; some award no points.
**One prize per player** is a tick-box on Prizes since 2026-10-21 (`domain/one-prize.ts`, kept by
`setPrizeWinner`; placing lines count, skill lines do not, gross is awarded first). It governs the
PRIZE LIST only: the card-settled side games (low gross, low net) and the skins pots still pay one
player twice, which is right for money a player staked. **A plate for
those who did not qualify** (17th to 32nd), beside the plate for first-round losers, is not
offered. **Gross Stableford** is still not a choice (see the Stableford entry).

## Left alone beside a tie for the last place at a stroke cut — SEEN, NOT CHANGED (2026-10-23)

A cut between two stroke rounds now asks how a tie for the last place is settled (ties go
through, the default; a play-off the committee records; or the board's countback, then a draw
the committee records) — `strokeCutOutcome` in `domain/cut.ts`. Three neighbours were left:

**The knockout's qualification tie** (the first entry of the section above) is still list order
past the countback. It is the same question on a field of FIXED size, so "ties go through" is
not one of its answers; `strokeCutOutcome` with only the play-off and countback rules, and the
dashboard's tie panel, are the pattern to copy. Left because the bracket's draw, its freeze
(`drawFrozen`) and the qualification panel all read `qualifierIds`, and it wants its own pass.

**A round robin's cut** (`generateCutRound`, `survivors`) still takes the standings' order,
whose last fallback is the club's tiebreak chain. Same shape, same fix, not asked for.
**DONE in J31 (2026-11-06):** the same rule and the same setting — `cutLineOutcome` (the one
function; `strokeCutOutcome` is its stroke name) asked of the table through
`roundRobinCutOutcome`, on points for "ties" and a play-off and on the table's shared places
(its own tie-breaks) for a countback. `generateCutRound` refuses to draw through an unsettled
tie, the board lights and marks it the same way, and the committee records it on the round the
cut draws (`settleCutTie`, `roundRobinCutOf`). The knockout's qualification tie (J30, ruled for
after launch) is still list order; it is to call `cutLineOutcome` with its own rows and no
"ties" (a draw of fixed size, Committee Procedures 5G(1)).

**A head-to-head cycle at a round robin's line is ranked by entry order — SEEN in the J31 review,
NOT CHANGED (2026-11-07).** Round robin → round robin with a cut → a second cut on countback.
Round 2 among four: Ann beats all three; Bea b Cat, Cat b Dot, Dot b Bea, each 1 up. Bea, Cat
and Dot are level on 2 points, each won 1 hole and lost 2, and their meetings go round in a
circle — nothing they DID separates them, so the countback should end in a draw by lot for the
one place. `rankPlayers` (`domain/standings.ts`) sorts the three by the club's chain (all zero)
and then seed, and gives shared places by asking `separated` of each NEIGHBOURING PAIR's own
meeting: Bea b Cat, Cat b Dot — so it numbers them 2, 3, 4, and the cut sends Bea, the earliest
entry, through. The board and the draw agree (they read the same table), so nothing on screen
disagrees; both are wrong the same way. Pinned as an `it.todo` in
`the-board-and-the-draw-agree-on-a-cut.audit.test.ts`. The fix is in `rankPlayers`: decide a
shared place over the whole level GROUP's mini-league (as the sort already does), not pair by
pair. Left because it moves every round robin board in the app, not only a cut, and wants its
own matrix cells and three rounds.
**DONE (2026-11-07, `claude/h2h-cycle-mini-league`):** `domain/level-places.ts` decides a
level group's places over the group — head-to-head as the mini-league among only the tied,
re-asked of any part still level; a cycle goes on to the next step together; whoever the chain
cannot separate shares the place. `rankPlayers` and the league of clubs' `orderClubs` (which had
the same fault as an intransitive sort) both use it. The `it.todo` is a real test on real rows
(board and draw both owe a draw for the one place, in two entry orders); the matrix carries a
3-cycle and a 4-player partial cycle; `a-head-to-head-cycle-shares-the-place.test.ts` works the
rule by hand in every entry order and sweeps for a second copy. Long form:
`docs/claude/knockouts-and-leagues.md`, "A table's ties".

**Net countback off a full handicap** (above) was unchanged then (fractions since 2026-11-09),
and the cut's countback is the board's: hole-by-hole net at the time. `a-tie-at-the-cut.audit.test.ts` builds its net fixtures so the
fractional method agrees, and says so.

## A stale tab's Launch still launches the tournament the session names — CLOSED 2026-12-12 (was: OPEN, owner S4, 2026-12-08)

**Closed by the one rule for every press** (`docs/one-rule-one-place.md`, "which event a press is for"): the browser says which
event its screen shows on every server action, and `launchTournament`, like every other organizer action that writes, takes its
session through `sessionOnScreen`, which refuses when another is open. No shown id is passed by a caller, so neither Launch
mount had to change. Proved by `a-press-lands-on-the-event-it-shows.audit.test.ts` and `e2e/right-event-right-dates.spec.ts`.
What follows is the entry as it was.

F2 (#1553) made Complete and Reopen carry the id of the tournament on screen.
`setEventStatus(shownEventId, …)` now goes through `adminForPress`, which refuses
"This screen is out of date" unless that id is still the session's tournament.
It also stopped `setEventStatus("live")` from launching. `launchNow` has ONE
caller, `launchTournament()`, pinned by `launch-facts-built-once.test.ts`.

**`launchTournament()` still takes no shown id.** Say tab A shows draft X and tab B
switches the session to draft Y. Launch in A then launches Y.

What limits it today:

- It is not a security boundary. Only an Organizer of Y can do it, and only
  through the full launch gate (`refusals.launch`).
- It is an integrity defect: the wrong one of the presser's own drafts goes live.

Why it cannot wait past the sign-in hold:

- **Launching tells the field**, and a message sent cannot be taken back.
- So the gap MUST close before the sign-in hold lifts (`signInsHeld`, the Go live
  switch).

The fix:

- S4 renames the door to `publishToPlayers(shownEventId)`, gated through
  `adminForPress`.
- **BOTH Launch mounts must pass the shown id**: the dashboard's status card
  (`LifecycleBar`) and the shell's press (`NowPress` / `LaunchOffer` in
  `next/NowPress.tsx`). Both open `LaunchConfirm.tsx`, which makes the call.
- The fix is not in #1553 because `LaunchConfirm.tsx` was held by #1543.
- Security review: `sec-review-1553-8dec.md` §6.
- Test it the way `a-status-press-moves-the-shown-tournament.audit.test.ts` does:
  a Launch carrying X's id while the cookie names Y is refused, and neither
  tournament changes.

## The Best Ball "under way" notice and its press are built but not on a screen — OPEN, launch item 10 (2026-12-09)

#1701 (GPL ruling 9, migration A061) keeps the starting 85% (90% in a match) for
the remaining Best Ball rounds of an event already under way, and builds the
notice (`bestBallChangeNoticeFor`) and the press (`moveBestBallToTheRules`,
`keepBestBallFigure`) as `server-only` services. It adds no `"use server"` action,
because the Rounds screen (`src/app/(app)/stages/page.tsx`) was held by #1604, #1497
and #1487. Pricing is already safe; only the organizer's notice and the one press
are missing. The wiring PR's action must pass the 8 checks listed in #1701's body
(staff role, no payload, `assertEventWritable`, `rounds` lock, the mark repeated in
the WHERE, Keep's "nothing played" re-checked in the same write, silent on a
completed event, a spec plus its `known-actions.json` line). It must also prove the
press audit can fail (the WHERE without the mark, a played round moved, round 1's
frozen rows touched) and swap the guide sentence for the press words.

## The copied Best Ball round's notice and its "Use 85%" press are built but not on a screen — OPEN, launch item 10 (2026-12-09)

GPL ruling 7 (Copy last event and the A060 pin). `cloneEvent` no longer carries the
85% (90% in a match) that migration A060 wrote as the committee figure of a played
Best Ball round. A060 left no mark, so the copy recognises the pin as the ruling
allows: a played Best Ball round whose figure is exactly the old default. The copy
takes the per-side figure and is marked `bestBallAtChange = "copied"`.

Acceptance 3 is deferred: the notice shown once on the copied round, offering the old
figure in one press. The words and the press are pure and tested in
`domain/best-ball-at-change.ts` (`bestBallCopiedNotices`, `copiedFigurePress`,
`usedTheCopiedFigureSaid`, `usedTheCopiedFigureAuditLine`). They ship with launch
item 10, the Rounds-page wiring above, which waits on `src/app/(app)/stages/page.tsx`.
The wiring PR's action needs:

- the same checks as #1701's presses (staff role, no payload, `assertEventWritable`,
  the `rounds` lock);
- the write repeating `bestBallAtChange = "copied"`, `handicapAllowance = 0` and
  "not played" in its WHERE;
- the audit line filed as `round.recomputed`;
- its spec and its `known-actions.json` line.

When the notice is on screen, the guide sentence under Copy last event ("set it on the
round's card") becomes the press words.

Until then the only visible change is the copied round's figure and its rules sheet:
"Sides of 4: 75%, the Rules' figure" instead of "85% ..., set by the committee".

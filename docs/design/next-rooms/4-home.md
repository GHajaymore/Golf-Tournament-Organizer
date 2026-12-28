# Home in the new look, with the Publish box and "results wait to be signed off" (S2 of K7)

UI/UX Lead (an AI role), Sun 27 Dec 2026. For the builder who starts it next. Picture: `design-home-2026-12-27.html` (this folder).
Read on worktree `wclubs` at 2e7eb1b7d, by reading only. **Nothing was run and no screen was seen.** Every quoted app word was read from the source named beside it; a word I could not find is marked (new).
It stands on: `uiux-spec-scorecard-C-6dec.md` (design C, approved by Ajay 6 Dec), `uiux-spec-rd01-14dec.md` (the room kit's measures and the Publish box), `docs/navigation.md` (one "next"), the two frames (RD-15, RD-16). Where this file and those differ, this file is the later word for Home only.

## 0. Decided, in one screen

1. **Home is one card and one press.** The card says which event, where it is, and the one job. Everything else on today's Home (11 blocks) leaves or goes quiet beside it.
2. **The job is `eventNext(...).job`, drawn once.** Home works nothing out. The heading is `job.text`, the button is `job.action`, the refusal is `job.refusal`, word for word.
3. **The one filled button is in the Dock:** at the thumb above the tabs on a phone, at the foot of the card at a desk. Home joins `DOCKED_ROOMS`, so the rail's Now block and the phone's Now line stand aside (they already do on Home).
4. **A refused job never shows a button that refuses.** The heading names the act, the machine's sentence says why, and the one filled button is the machine's way out ("Open Score entry"). This is the rule the frame already follows for Publish (`docs/navigation.md`, "a refused one is said on its row and on Home").
5. **A wait has no filled button.** "Round 1 tees off Sat 16 Jan · nothing to do until then" is a heading and nothing to press. An invented button would send her somewhere for nothing.
6. **No money on Home.** Final only, never live (`money-layout.ts`). The finished Home names winners, not amounts.
7. **No name is changed.** "Open Entries" stays (12 specs and 5 unit tests say "Open <room>"; list in section 4). The heading carries the meaning.
8. **Which way leads:** set-up is desk work and the day is phone work, but Home's order is the same on every device: card, job, what else waits, the quiet rest. Only the Dock's place and the aside's place move, by width, never by user agent. Every press exists on both.

## 1. The one job, per state

`<R>` is the machine's own label: Round 1, Week 3 (league), Session 2 (cup) (`roundOrWeekLabel`). Words are from `event-next.ts` unless marked.

| State (phase word in the band) | The heading (`job.text`) | The one press (`job.action`) | What is quiet |
|---|---|---|---|
| No event | Home is not drawn: `/dashboard` sends her to `/choose` (`page-helpers.ts:101`). The empty state is Events' and the create's (S1) | "Create tournament" there | - |
| Draft · **Setting up** | The Now stop's reason, e.g. "Nobody has entered yet." / "The tees are not chosen yet." | "Open Entries" / "Open Event details" (link) | Publish is not drawn unless `launchOffered`; then it is the second, outlined |
| Draft, entries open, closing day ahead · Setting up | "Entries close Fri 15 Jan" + muted "nothing to do until then" | **none filled.** Outlined "See entries"; outlined "Publish to players" beside it (rule 1 of 18 Dec) | everything else |
| Draft, an interrupt (entries to approve, strokes owed) | "Entries close Fri 15 Jan · 3 entries awaiting approval" | "Approve entries" / "Give strokes" | Publish outlined, second |
| Set up, not published · **Ready to publish** | "Ready to publish to players" | "Publish to players" (opens the box, section 3.4) | Share is folded: nothing to share yet |
| Ready, refused | heading "Publish to players" with the word "Needs you"; under it the refusal, word for word | the way out, e.g. "Open Event details" | Publish itself is not drawn |
| Published · **Upcoming** | "Round 1 tees off Sat 16 Jan" + muted "nothing to do until then" | none. If the sheet is not out: "Round 1 tee sheet for Sat 16 Jan is not published" + "Publish Round 1's tee times" | Share is OPEN here: this is the week to send the link |
| On the day · **Live** | "Round 1 has no scores in yet", then "Round 1 · 18 of 24 cards in" | "Open score entry" | Leaders (top 3), pace, Share folded |
| On the day, an interrupt | "1 disputed result to settle" / the guests' morning line | "Settle it" / the guests' own press | the cards line drops to "Also waiting" |
| Live · Suspended | "Play is suspended in Round 1. Resume play when the course is ready" | the frame's Resume (Suspend play is the frame's, S9); Home draws no second one | - |
| A round over · **Between rounds** (or Live, all in) | "Round 1 · all 24 cards in" | "Close Round 1" (opens that round's close, as today) | next round's line under "Also waiting" |
| Between rounds, next not drawn | "The next round is not drawn yet" | the machine's `next.label` | - |
| Results waiting · **Play over** | "Every round is closed · results are not final" | "Make results final" (opens its box) | Leaders become "Result so far" |
| Play over, **results wait to be signed off** | heading "Make results final" + "Needs you"; then: "2 results are still waiting to be signed off, so the result is not settled yet. Approve or correct them on Score entry, then finish." (`phase-gate.ts:274`) | "Open Score entry" (`COMPLETE_WAY_OUT`) | section 3.5 |
| Finished · **Results final** | "2 prizes to award" | "Award prizes" (link, `/prizes#winners`) | the result |
| Finished · **Complete** | for seven club days: "Results are ready · share them with the players"; after: the result only | none filled. Outlined "Share the results" inside the window | Reopen results is under More |
| Archived | the phase word as it was, and the archive's own sentence (`NowPress`, today's words) | none. Outlined "Copy this event" (`CopyThisEvent`) | every control is off, as `archive` rules today |

**By family.** Same card, same job rule. Only the facts row, the labels and the day body change.

| Family | Facts row (4) | Totals' PLAY cell | Day body (section 2, block D) |
|---|---|---|---|
| Stroke / Stableford event | Date · First tee · Field · Par | "Round 1 · Sat" | cards in (figure) + Leaders, top 3 |
| League | Season dates · This week · Field · Format | "Week 3 of 10" | "Week 3 · 4 of 6 matches finished" + the table's top 3. Job e.g. "Open Week 3 scores", "Close Week 3" |
| Knockout | Dates · Round now ("Quarter-finals") · Field · Play by | "Round 2 of 4" | ties still out, by name, with the play-by day (up to 4, then "and 3 more") |
| Cup | Dates · Session now · Teams (the two names) · Matches | "Session 2 of 3" | the two team totals in large figures (words beside them, never colour alone). Job "Name the lineup" / "Set the lineup" |
| Casual round | **Not Home.** It is one screen of its own and `/dashboard` sends it to `/entry` (`page-helpers.ts:238`). Unchanged | - | - |

## 2. Layout

**The eye, at every width:** 1 the band (which event, where it is); 2 the job heading; 3 the filled button; 4 the three totals; then the rest.

Blocks, in source order (this is also the focus order):
- **A. Band** (`ClubBand`, level 1). Kicker: club · course. Title, the page's `h1`: "<event name> · <phase word>" (as today, `dashboard/page.tsx:857`). Right: the phase chip; "Live" has the light beside the word.
- **B. Facts** (`CardFacts`): four cells.
- **C. Totals** (`CardTotals`): SET UP n/m · PLAY · FINISH from `eventNext.count` (one count rule; export `groupCount`, C1's note). The Now cell is lit and says "Now".
- **D. The job** (new `HomeJob`): kicker "Now · <stop label>" (or "Needs you · <stop label>", or "Waiting"); heading; one muted sentence when there is one; the day body when the phase has one.
- **E. Also waiting** (today's `NeedsYouNow` items, as ruled rows): each row is one line and one link word at the right. Never a filled button.
- **F. Foot of the card:** the lock line (`eventNext.lockLine`), "Counts for <Season>." (as today), and **More** (End early, Reopen results, Make a committee correction: what `LifecycleBar` holds under More today).
- **G. Dock** (`Dock`): the one filled button. Its line is empty on Home (D says it); it speaks only for saving, a problem or a refusal that came back from a press.
- **H. Aside:** Share with players (`ShareCard`), Your other events (`WhatsNext`), Setting up your club (`OrgSetupChecklist`). Folded rows on a phone; a column at a wide desk.

There are no spacing tokens in the code (`globals.css` has none; the kit writes pixels). So spacing is the kit's own scale, **4 · 8 · 14 · 16 · 24 · 32**, and nothing else. Colour is tokens only (section 6).

| | 320 | 393 | 834 | 1280 | 1440 |
|---|---|---|---|---|---|
| Frame | phone: bar 47, tabs 57 | phone | desk: bar 56, rail 232 | rail 264 | rail 264 |
| Room for Home | 320 | 393 | 602 | 1016 | 1176 |
| Card | 14 from the edges (292) | 14 from the edges (365) | 32 from the rail, 538 | 680 | 760 (the kit's most) |
| Aside | under the card, folded | same | under the card, open | beside, 248, gap 24 | beside, 320, gap 32 |
| Band | title 25, padding 16 16 13 | title 29 | title 36, padding 20 24 17 | same | same |
| Facts | 2 by 2 | 4 across | 4 across | 4 across | 4 across |
| Totals | 3 across; figure 26; the sub-line wraps to two lines | figure 30 | figure 38 | 38 | 38 |
| Job heading | 22 / 28, wraps | 26 / 32 | 30 / 36 | same | same |
| Job sentence | 15 / 22 | 16 / 24 | 16 / 24, 60 characters wide at most | same | same |
| Rows (E, H) | 56 least; link word 44 by 48 | same | 52 | 52 | 52 |
| Dock | fixed above the tabs; button 54 high, full width less 14 each side | same | card's foot, sticky to the window's bottom; button 48 high, at the right, 180 wide at least | same | same |
| Second press (outlined) | under the filled one, full width, 48 | same | left of the filled one | same | same |

- **The aside goes beside the card when Home's own room is 960 or more** (a container query on the room, not the window). So 1280 and 1440 have two columns; 834 and a 1024 window have one.
- **Thumb:** on a phone the Dock's button sits 57 to 111 px from the bottom edge. It never scrolls. The page's last 130 px are padding so nothing hides behind it.
- **Wraps, never cut:** the event's name (two lines, then three), the job heading, the refusal, a round's name, a player's or a team's name, any button that says a name (`btn-name`). **May shorten:** nothing on Home. The club kicker wraps too.
- Every grid and flex child has `min-width: 0`. Home has no table and nothing that scrolls sideways at 320.
- The band is the room's. The rail's event name sits on plain paper (RD-01 section 8), so there is one band on the screen.
- **At two columns the day body's board rows (Leaders, Result so far, Result) head the aside**, so the job and its button stay on the first screen at 1280 by 800. At one column they follow the job inside the card.
- **Once play is over the facts row's "First tee" gives its cell to "Cards in"** ("38 of 38"): a first tee time is no use after the last putt.

## 3. Every state

### 3.1 The page
| State | What is drawn |
|---|---|
| Loading | The band with a blank bar for the title, four blank ruled lines (`RoomState` waiting, `loading`), **no button**: a wrong button is never drawn first. `aria-busy`, hidden "Loading…". How the wait is given (a `loading.tsx` or none) is the Principal Engineer's; the picture is this |
| Empty (a new draft, nothing answered) | Facts show "-" in muted text. Totals: SET UP 0/5. Job: the first stop's reason. Button: "Open Event details" |
| One (one player, one round) | Same card. "1 of 1 cards in". Leaders shows one row. Singular words (`plural`) |
| Many (200 in the field, 4 rounds) | Field reads "200". Leaders stays 3 rows; "See the leaderboard" under it. Totals' ticks stop at 8 a cell, then the figure alone. Also waiting stops at 4 rows, then "and 3 more" opening the fifth and on |
| Locked | The lock line at the foot, word for word (`lockLine`). No stop reads "To do" under a lock. Never the words "Setup locked" |
| Archived | Chip "Archived". No Dock button. Controls off by the archive's one rule. "Copy this event" outlined |

### 3.2 The press
| State | What is drawn |
|---|---|
| Saving | The button says the progressive words ("Publishing…", "Making final…" (new)), `aria-busy`, `aria-disabled`; it keeps its place and width. Nothing else moves |
| Done | One `role="status"` line at the top of the card ("Published. All 38 players have their tee time."), the card redraws with the next job, focus goes to the job heading. The button is in the same place, so the thumb does not move |
| Refused by the server | The machine's sentence in the Dock's line with the warning edge, `role="alert"`, over the button that was pressed. The way out is a link under it. What was on the screen stays |
| Failed (the server answered with a fault) | "Not published. <why>" in the same place (`LaunchConfirm` says this today). The button is live again |
| No signal | "Not published, because there is no signal. Press it again when the signal is back." (`inWords`, as the roster press says it). Where nobody can tell whether it went through: the whole sentence the press already has, and Home re-reads itself when the signal is back |
| A helper with fewer rights (assistant) | She reads the job and has no button for it: the Dock holds one line, "Only an Organizer can publish to players." (new; the act's own name goes in), and no off button. Rows she may not open are words, not links (`shutTo`, `doorsShutTo`). What she may do (Open score entry) is filled as for anybody |
| A member who opens `/dashboard` | The band, facts and totals with no links, her own tee-time line as today, and one outlined "Leaderboard". No job block, no More, no aside |

### 3.3 "Cannot be done" is said where it was pressed
There are only three places a press lives on Home: the Dock, a row's link word, More. Each says its own refusal in its own place: the Dock's line; under the row; inside More's sheet beside the item. Never a toast, never the top of the page.

### 3.4 The Publish box (RD-13; `LaunchConfirm`)
Opened by "Publish to players" from Home's Dock, the rail's Now, the phone's Now line or Tee times & draw: one box, mounted once.
- **Phone:** a sheet from the bottom, radius 18 at the top, 92% of the height at most. The lines scroll; the two buttons never do. **Desk:** 600 wide, centred.
- **Band:** "Sat 16 Jan · <course>" over the event's name.
- **Six lines** (ruled, label 82 / answer): Players "38 confirmed" · Times "Round 1, from 8:00 AM, every 10 minutes" · Round "Stroke play, 18 holes" · Tees · Allowance "95% of course handicap" · Ties "Countback". A seventh only for a cut or flights. Each has Change (leaves the box for that line, already open), except Ties.
- **What players see** (the publish rule's own lines, `publishToPlayers(...).tells`), then: "Publishing opens scoring and fixes the set-up. After that, one part at a time changes with a committee correction." (on main today).
- **Still open, not stopping you** (`launchRows`): left out when empty. A draw on the screen not yet saved: "The draw on your screen is saved first, and these are the times players are sent." (today's words).
- **Buttons:** "Not yet" (outlined; today it reads "Cancel", see section 4), then **Publish to players**, last and filled. Busy: "Publishing…"; Esc and the backdrop do nothing while busy.
- **Refused:** the line at fault is lit ("Tees · Not chosen yet"), the sentence under it, and the one button is the way out ("Open Event details"). Publish is not drawn.
- **No signal / lost answer:** today's sentences, in the box, over the buttons; the box stays open.
- **Focus:** opens on the box's title; lines; Not yet; Publish. Closing gives focus back to the button that opened it.

### 3.5 Results wait to be signed off
This is the play-over state when `job.refusal` is the sentence of `phase-gate.ts:274`.
- **Eye:** 1 the band "Winter Medal · Play over"; 2 "Needs you · Make results final"; 3 the sentence, whole; 4 the filled "Open Score entry".
- **Under the sentence, the count by kind**, one ruled row each, only the kinds that are not zero (the review queue's own figures, `state.reviewing`): "Cards to approve · 2", "Match results to approve · 1", "Knockout results reported · 1", "Disputed results · 1". A row is a link to Score entry (at that round where the item gives one). These rows ARE block E here, so nothing is said twice.
- **"Make results final" is not drawn** as a button, on or off. When the last one is signed off the card redraws: heading "Every round is closed · results are not final", button "Make results final".
- **The Make results final box** (today's dialog in `LifecycleBar`, lifted out as the Publish box was): same shape as 3.4. Band: the event. Lines: Rounds closed · Cards in · Ties for first (who won a play-off: `firstPlaces`) · What is deleted at completion when the plan says so (`wipesOnCloseFor`, word for word). Buttons: "Not yet", **Make results final**.

## 4. Words

Every word below is the app's own today unless marked (new). The UX Writer owns them; nothing here renames a room, an act or a phase.

| Where | Words |
|---|---|
| `h1` | "<event name> · <phase word>": Setting up, Ready to publish, Upcoming, Live, Live · Suspended, Between rounds, Play over, Results final, Complete (`PHASE_WORDS`) |
| Totals | "Set up", "Play", "Finish" (`GROUP_WORDS`); the cell's name for a reader: "Set up · 3 of 5 done · 2 optional" (`countWords`); the lit cell adds "Now" |
| Job kicker | "Now · <stop label>" · "Needs you · <stop label>" (`STATE_WORD.held`) · "Waiting" (new, one word) |
| Buttons | `job.action`, never typed on Home: "Open <room>", "See entries", "Approve entries", "Give strokes", "Publish to players", "Publish Round 1's tee times", "Open score entry", "Settle it", "Close Round 1", "Open Round 1 scores", "Make results final", "Award prizes", "Share the results" |
| Also waiting | heading "Also waiting" (new). Rows: `needsYouNow`'s own text and action |
| Job sentence | Ready to publish: the publish rule's own first line ("All 38 players are sent their tee time.") and "Nothing goes out until you press." (new). Every other state: none, unless `job.text` has a quiet tail |
| Day body | "Leaders" (new, heading) · "See the leaderboard" (new, link) · "Result so far" (new, at play over) · "Result" (new, when final) |
| Foot | the lock line; "Counts for <Season>." / "Counts for no season."; "More" |
| Aside | "Share with players" (new heading over `ShareCard`'s own words) · "Your other events" (new; today's card says "What's next", which on Home now names the job, so the list of OTHER events takes a plain name) · "Setting up your club" (today's) |
| Box | "Not yet" (new on main: RD-01 ruled it; `LaunchConfirm.tsx:309` says "Cancel") |
| Helper | "Only an Organizer can <act, lower case>." (new) |

**Changed names, and every place that says them:**
- "Cancel" to "Not yet" in the Publish box: `src/components/launch/LaunchConfirm.tsx:309`; the specs that press it are found with `grep -rn 'name: "Cancel"' e2e | grep -i -E "publish|launch"` (not listed here: I did not run it over the whole of `e2e`, and the builder must before changing the word).
- "What's next" (the card's title on Home) to "Your other events": `src/components/NeedsYouNow.tsx` (`WhatsNext`), `docs/claude/secretary-home.md`, `docs/navigation.md` ("What's next" as a surface name stays in the docs; only the card's title on Home changes), `src/lib/guide-steps.ts` wherever the home's card is named. The builder greps `"What's next"` in `e2e`, `src/lib/guide-steps.ts` and `src/lib/guide/` and lists the lines in the PR.
- **Not changed:** "Open Entries" and its family. RD-01 section 8 asked for "Go to Entries"; I withdraw that for K7. It is in `event-next.ts:640`, `tournament-status.ts` and 12 specs (`launch-reads-setup`, `one-setting-up-step`, `preview-walk-on-a-phone`, `rounds-timeline`, `status-knockout-flights`, `status-knockout`, `status-league`, `status-match`, `status-round-robin-flights`, `status-stableford`, `status-stroke`, `status-timeline`) and 5 unit tests (`launch-is-mounted-once`, `the-phone-frame-says-it-once`, `event-next`, `timeline-step`, `tournament-status`), with `RailNow.tsx`. A rename is the UX Writer's own change, after launch.

## 5. Presses, against `e2e/journey-budgets.ts`

No ceiling rises. Home adds no press to any walk, and no screen.

| Journey | Where Home is | Today | With this Home |
|---|---|---|---|
| `secretary-standard-setup@redesign` (7 desk, 8 phone) | the start only: "Tournaments" in the menu is press 1 | 7 / 8 | 7 / 8. Home is not pressed again: Publish is pressed on Tee times & draw |
| `secretary-playable-event@redesign` (12) | not visited | 12 | 12 |
| `secretary-run-day` (desk 12, phone 13) | "Open score entry", then back for "Close Round 1" and its confirm | same | same count. The button is the Dock's in both visits, in one place |
| `secretary-finish` (5) | "Make results final" and its confirm, then "Award prizes" | 5 | 5. After the confirm the Dock redraws as "Award prizes" under the same thumb: no scroll, no hunt |
| Publish from Home (not a journey) | Dock, then the box | 2 | 2 |

**Where a press can go** (not in this change, for the Golf Product Lead): `secretary-finish`'s target is 4. The fifth is the confirm of Make results final, which fixes the result and may delete data on a plan: it stays.
The ratchet holds both ways, so a builder who finds a walk one press shorter lowers that ceiling in the same pull request.

## 6. Accessibility, both grounds, outdoors

- **Order:** top bar, rail (desk), `h1`, totals (on a phone the three cells are one button, "Every step", which opens the list of stops; at a desk they are not focusable, the rail is the list), job heading (`h2`), the day body's link, Also waiting rows, More, the aside's rows, then the Dock (on a phone after the card and before the tabs).
- **After a press:** focus goes to the job heading (`tabindex="-1"`); the status line is announced once.
- **Names:** the totals cell's name is `countWords`; a row's link is "<its words>: <its action>"; the phase chip is text; the live light is `aria-hidden` beside the word "Live".
- **Targets:** every press is 48 by 48 at least on a coarse pointer (the Dock's button 54), 44 on a fine one. Rows are whole-row presses.
- **Contrast:** only the card's roles and the meaning tokens: `--color-band`, `--color-on-band`, `--color-on-band-muted`, `--color-link`, `--color-tint`, `--color-ring`, `--color-hi`, `--color-on-hi`, `--color-text`, `--color-text-muted`, `--color-surface`, `--color-surface-2`, `--color-rule`, `--color-warning`. They are solved for both grounds at 7:1 on the band and the lit cell and 4.5 on paper (`themes.test.ts`, "the card's roles"). Home adds no pair that test does not hold. No meaning colour is drawn on the band.
- **Never by colour alone:** Now has its word, a refusal has "Needs you" and an icon, Live has its word, a team's total has the team's name.
- **Outdoors:** no text under 13 px except the caps kickers (11.5, 700, at muted strength or stronger); nothing dimmed with opacity; no text on a tint weaker than `--color-tint`. Figures are Geist tabular; Fraunces italic only for the title, the job heading and winners' names.
- **Motion:** the live light, and the status line's arrival. Both stop under `prefers-reduced-motion`.

## 7. For the builder

**Existing pieces used, not copied:** `ClubBand`, `RuledCard`, `CardFacts`, `CardTotals` (both leave `WAITS_FOR_ROOM` in `domain-is-reachable.test.ts` the day they are drawn), `Dock`, `RoomState`, `RoomHeading`, `ShareCard`, `WhatsNext`, `OrgSetupChecklist`, `LaunchConfirm`, `NowPress` (its press and dialog), `RefusedAction`'s words, `CutReadyCard` / `CutHeldCard` / `CutOutOfStepCard` / `RoundReadyCard` (mounted as they are inside block D until S8 replaces them), `PaceOfPlay`, `eventNextFor`, `nowOn`, `pressOf`, `viewOf`, `needsYouNow`, `shutTo`.

**New, and why nothing existing would do:**
- `src/components/home/HomeCard.tsx` (server): blocks A, B, C, F. `RoomCard` cannot be it: a room card is a list of `SetupRow`s with one open, and Home has no rows to edit. It must still set the look, and `data-look="card"` may be set only in `RoomCard.tsx` (`the-card-look-is-scoped.test.ts`). **Decided:** lift the wrapper that sets the attribute into one small `CardLook` in `src/components/room/` that both use, and repoint the guard at it. The Principal Engineer confirms; this is the one architecture question in the piece.
- `src/components/home/HomeJob.tsx`: block D and the Dock's press. `LifecycleBar` (677 lines) is the old status card and holds what this needs; it is not restyled, it is emptied: its two dialogs (Make results final, Reopen) and its More move out as `FinalConfirm` and `HomeMore`, and the old card is deleted in the pull request that turns `home` on.
- `src/components/home/HomeAlso.tsx`: block E (ruled rows from `needsYouNow`). `NeedsYouNow.tsx` draws cards with buttons; the rows are a new look of the same items.
- `src/components/home/HomeDay.tsx`: the day body, by family (four small bodies, each reading what today's Home already reads: `boardProgress`, `standingRows`' first three, `cupBoard`, the bracket's open ties).
- `src/components/home/home.css`, imported by `HomeCard`.

**What leaves Home, and where it is** (the builder checks each door with `unhousedJobs` before deleting; nothing leaves until its home is reachable):
StatCards and FactCards (the facts row and Leaderboard) · Quick actions (the rail and the tabs) · the full Leaderboard table, Standings, Current round, Bracket status, Flight standings (Leaderboard; Home keeps three rows) · the staff's tee-sheet line (Tee times & draw; the facts row says first tee) · "Enter scores" and "Leaderboard" head buttons (tabs and rail) · `SetupChecklist` (the track) · announcements (Messages) · `LifecycleBar` (blocks D, F and the two boxes).

**Pieces, each merged with `home` still "building".** Sizes are a designer's, in hours of one agent's work, reviews not counted; the Principal Engineer's size wins.

| # | Piece | Files | Hours | After |
|---|---|---|---|---|
| H1 | The card: band, facts, totals, foot. `CardLook` lifted | `home/HomeCard.tsx`, `home/home.css`, `room/RoomCard.tsx`, `dashboard/page.tsx` (under `shown.has("home")`), the scope guard, `domain-is-reachable.test.ts` | 4 | the frame on this head |
| H2 | The job and the Dock: every row of section 1, refused, wait, helper, archived; `/dashboard` into `DOCKED_ROOMS` | `home/HomeJob.tsx`, `lib/shell-here.ts`, `the-frame-says-it-once.test.tsx`, a render test per phase and family | 6 | H1 |
| H3 | The Publish box in the new look, and `FinalConfirm` lifted out of `LifecycleBar` in the same shape | `launch/LaunchConfirm.tsx`, new `launch/FinalConfirm.tsx`, `LifecycleBar.tsx` | 4 | beside H1 (other files) |
| H4 | Also waiting, and results waiting to be signed off | `home/HomeAlso.tsx`, `dashboard/page.tsx` | 3 | H2 |
| H5 | The day body, four families, and the finished result | `home/HomeDay.tsx` | 4 | H2; beside H4 |
| H6 | The aside and the two-column room | `home/HomeAside.tsx`, `home.css`, `NeedsYouNow.tsx` (title) | 2 | H1; beside H2 |
| H7 | The proof and the words: `e2e/console/home.ts`, the one-answer cells for Home, the 320 check, lines off `e2e/built-screen-checks-known.json` and `console-sweep-known.json`, the guide (`src/lib/guide/redesign/home.ts`) and Help | those files | 4 | H2 to H6 |

About 27 hours. Two builders: one takes H1, H2, H4 (one file, in order); the other H3, H6, H5; either takes H7. `dashboard/page.tsx` is edited by H1, H2, H4 and H5: one after the other, never two at once.
Weight: the dashboard's script is one of the four measured before a pull request (the 1 KB rule of 24 Dec). `HomeCard`, `HomeAlso`, `HomeDay` and `HomeAside` are server components; only the Dock's press and the two boxes are sent, and the boxes load when pressed, as today.

## 8. Ten checks I will hold the finished picture to

1. At every phase and family, the band's phase, the lit total, the job heading, the Dock's button, the rail's Now row and Your other events never name two different jobs. I read it against `one-answer-in-every-state.test.ts`.
2. One filled button on the screen, or none while the event only waits. Never two.
3. At 393 by 851 the filled button is inside the bottom 120 px, and never moves when the job changes.
4. No button that refuses: a refused act is words and a way out.
5. Results waiting: the sentence is whole at 320, the counts add up to its number, and "Make results final" is nowhere as a button.
6. The Publish box: six lines, the player count equals Entries' confirmed count, "Publish" on one button only, buttons never scroll away.
7. 320 works: no sideways scroll, no cut word, the event's name whole.
8. Both grounds: lowest text pair 7:1 on dark and 4.5 on light, read from the rendered page, not from this file.
9. Nothing said twice: no second progress list beside the rail at a desk, no line that links to the page it is on, no money.
10. A helper sees no press she cannot make, and reads why in one line. An archived event has no live control.

## 9. Questions for the Golf Product Lead, with my answer (I went on)

1. **May results be signed off from Home in one press ("Approve all")?** My answer: no. A result is read before it is approved; Home counts them and sends her to Score entry.
2. **Leaders on Home while a round is live: gross or net?** My answer: the board's own first three, in the order Leaderboard gives them (`standingRows`) and under the board's own heading, so Home can never disagree with the board. Staff see them even where the club holds the standings from players (`STANDINGS_HELD`); a member who opens Home never sees them.
3. **At Complete, which winners does Home name?** My answer: the overall result's first three and, where prizes were offered, "See winners" to Winners & money. No amounts.
4. **Is "Close Round 1" pressed on Home or on Rounds & formats?** Today the job's door is the round on Rounds & formats, and `RoundReadyCard` on Home also closes it. My answer for S2: keep both as they are (S8 makes them one control); Home's Dock follows `job.door`.

## 10. Not done, not checked

- No screen was run or seen. Every measure is from the kit's style sheets and RD-01; the built screen gets my walk at 320, 393, 834, 1280 and 1440, both grounds.
- The frame is being brought onto today's code by another helper. I read the frame as it is in this worktree (`src/components/shell/`): rail 232 and 264, bar 56, phone bar 47, tabs 57. If those move, the table in section 2 moves with them.
- The exact way-out words of each refusal are the machine's; I quoted only "Open Score entry" and "Open Event details", which I read.
- New screens moved today: 2 designed (Home, Entries), 0 built.

## Answers for the Dock, 28 Dec

UI/UX Lead (an AI role). Read on `claude/new-look-home` at 72b742d1b61fe5bf469078ae5eba335a84d826de, by reading only: nothing was run and no screen was seen. Read: the Principal Engineer's Dock design, the impact file, `home-dock.ts`, `HomeDock.tsx`, `Dock.tsx`, `home-sheet.ts:168-204`, `room.css:470-475,586-612`, `HomeCard.tsx:98-116`.

### 1. The create and the Dock on one Home: the create keeps the filled press. As built.

**The rule:** on Home the filled press belongs to work that is running. The create is drawn only while nothing is running at the club (`whats-next.ts:149`, `nothingOn`), which means the open event is finished; whatever is left on a finished event is offered, not urged, so it is outlined, first in the row, and the create is the one filled press.
**Why:** the club's next real job is then the next event. A finished event can no longer hold "Make results final" or a refused act, so nothing urgent is ever put second by this rule; only links are ("Award prizes", "Confirm the winner").
No change to `home-dock.ts:114-117`. Still never two filled.

### 2. "The page's last 130 px": NOT needed. Withdrawn. Build nothing.

I wrote it for a Dock that is `position: fixed`. It was built `position: sticky` (`room.css:471`), as the last child of the card's own column (`HomeCard.tsx:112`, inside `.h-home`). A sticky Dock keeps its own place in the flow, so at the end of the scroll it sits under the card's last row and covers nothing; and it cannot leave `.h-home`, so it never lies over the aside or anything below the card. This holds at every width (phone: stuck above the tabs; from 821: the card's foot).
The table row "Thumb … the page's last 130 px are padding" in section 2 is struck. What stays owed is only the walk's measure: at 393 by 851, with the card taller than the window, the filled button's bottom edge is inside the last 120 px above the tabs.
One thing this changes from section 2, accepted: once she scrolls past the card to the aside on a phone, the Dock goes with the card. The aside is the quiet rest; the press is there the moment she comes back up.

### 3. The words: all kept.

| Words | Ruling |
|---|---|
| "Only an Organizer can <act>." (`home-dock.ts:44-47`) | Kept. The club's word is "organizer" or "organiser" only (`golf-terms.ts:98`), so "an" is always right. If a third word is ever added there, this sentence becomes "Only the <word> can <act>." in the same change |
| "needs you" (the refused Publish box's name for a reader) | Kept |
| "Round 1: no tee times yet" | Kept |
| "Waiting" (`HomeJob.tsx:10`) | Kept |
| "Making final…", "Reopening…", "Completing…" (`BoxLook.tsx:193-196`) | Kept. "Reopening…" is already the app's (`ConfirmMatchResult.tsx:120`) |

The UX Writer may still change any of them; none blocks.

### 4. A completion the machine refuses: the reason as the Dock's line AND the way out as the filled link. Right.

It is rule 4 of section 0: never a button that refuses, and the one filled press is the machine's way out. The reason is said once, in the Dock, directly over the press it explains (`home-dock.ts:96-100`). Where the way out's room is shut to her, the line alone: right too.

**One fault of this change, LOW:** in that state the job card's kicker still reads "Now · <stop>" (`HomeJob.tsx:61`, `refused` is `jobRefused(job)` only) over a Dock that says the act is refused. Section 3.5 gives it "Needs you". Cure, with H4 and not before: Home hands `HomeJob` one more fact, "the machine refuses the job's own move" (true exactly where `home-dock.ts:96` goes to its `else`), and the kicker reads `STATE_WORD.held` then. The heading and the Dock stay as they are.

### Not checked
No screen. How two outlined presses over a filled one read at 320, and the Dock's shadow and edges inside Home's width (`home-sheet.ts:170-173` takes the side margins off, `room.css:589-592` keeps the phone's ground and its 24 px shadow): the walk. I did not read `usePublishPress`, `now-facts.tsx`, the new tests or the walk spec.

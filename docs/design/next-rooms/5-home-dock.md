# Home, part H2, steps 5 and 7: the Dock on Home, and the old status card's job taken away

Principal Engineer (an AI role), 28 Dec 2026. Worktree `whome`, branch `claude/new-look-home`, head `0966cafd0`.
**By reading only. Nothing was run, no screen was seen, no file there was changed.** Paths are relative to the repository; line numbers are at `0966cafd0`.
It stands on `design-home-2026-12-27.md` (the ruled design), `review-home-2-2026-12-28.md` (the H2 build list), `impact-home-h2-2026-12-28.md` and the H2 builder's findings.

## 0. Decided, in one screen

1. **The Dock draws the one filled press on Home, at every width, wherever `home` is shown.** The stepper's Home box and the status card draw no press and no job line there. With `home` off nothing moves: the status card keeps the press, the Dock's script is not sent.
2. **Which press it is, is one pure rule, `homeDock(...)`, new in `src/lib/domain/home-dock.ts`**, worked on the server from `pressOf` (the status card's own rule, so no machine move is lost) and `nowOn` (the frame's own answer). The Dock draws its answer and decides nothing.
3. **Home's Dock is the room kit's `Dock`, in an inert room.** `Dock` gains one optional prop (`second`, the outlined presses); with it absent its markup is today's to the letter. `useRoom` still throws outside a room.
4. **It is loaded as a late part** (`HomeDockLazy`, the house pattern of `CreateEventLazy`), drawn on the server too, so today's Home is sent a shim of a few lines and nothing else.
5. **The facts of the Publish box stay the layout's, worked once.** Home's Dock reads them from a small provider the layout mounts only where `home` is shown. The same provider carries the status card's "Make results final" to the Dock.
6. **The refused Publish box is opened by the outlined "Publish to players" in Home's Dock.** It is a live press whether or not the machine would refuse; refused, the box opens with the reason first and the way out as its one filled button.
7. **The Tees line is lifted later, not now:** before `home` is switched on, held by a test that goes red on the switch. Five lines tell her nothing false.
8. **Two things in the ruled design cannot both hold** and get the smallest change: "one filled button, never two" against the ready cards "mounted as they are" (their filled buttons go outlined under the switch), and against the create that Home draws while nothing is on (the create keeps the filled one).

Size: **about 8.5 hours of one builder**, one sitting, seven steps (section 8).

## 1. One filled press on Home, never two

| Piece | `home` off (today) | `home` on, phone | `home` on, computer |
|---|---|---|---|
| **Stepper's Home box** (`LifecycleStepper.tsx:126-142`) | Kicker and the job's line; no press (`nowPressDrawn` is false on `/dashboard`, `now-press.ts:43`). Unchanged | **Not drawn**, nor the lock line (`:169`): `HomeJob` and the card's foot say both. The count, the track and "Every step" stay until the totals cell becomes that button (later, section 8) | Not drawn. The frame's sheet then hides the whole stepper (`shell.css:27`, `.ls:not(:has(.ls-now, .ls-lock))`) |
| **Status card** (`LifecycleBar.tsx`) | The one filled press: the job's link (`:362`), the draw link (`:372`), the status move (`:379`), or the refused button (`:432`). Unchanged | No job line, no filled press (section 4) | The same |
| **Job card** (`HomeJob.tsx`) | Not drawn | Words only: kicker, heading, the refusal. It has no press by its shape (`HomeJob.tsx:31-33`) | The same |
| **Dock** | Not mounted; its script is not sent | **The one filled press**, sticky above the tabs (`room.css:586-598`) | **The one filled press**, the card's foot, sticky to the window's bottom (`room.css:600-612`) |
| Rail's Now block, phone's Now line | Not on Home (`EventRail.tsx:113`, `PhoneFoot.tsx:39`) | Not on Home | Not on Home |

**Why the Dock, not the stepper's box.** `NowPress` with `variant="primary"` is a filled `btn btn-primary` (`NowPress.tsx:129`) and at this head `nowPressDrawn` answers true on Home for publishing while `home` is shown (`now-press.ts:43`). So a Dock on Home would be a second filled button (the builder's finding). The stepper is drawn above the page, outside the card and outside `data-look="card"` (`layout.tsx:435`), so it can never be "at the thumb above the tabs" or "at the foot of the card" (design, decided 3). The Dock can.

**The change.** `now-press.ts:43` becomes `if (here === "/dashboard") return false;` (the file's own header says "S3 ... deletes the dashboard clause; this is the one place it changes"). `LifecycleStepper.tsx:126` and `:169` each gain `&& !press.homeShown`. With `home` off `homeShown` is false and line 43 already answered false: nothing changes.

**Four more filled buttons Home can hold today, each named with what it draws under the switch:**

| Where | Today | Under `shown.has("home")` | Why |
|---|---|---|---|
| The head's "Leaderboard" (`dashboard/page.tsx:1020`) | Filled when the status card offers the reader nothing (an assistant, a member, a finished event) | Always `btn btn-secondary` | Design 3.2: a member has "one outlined Leaderboard" |
| `RoundReadyCard`'s "Close Round 1" (`RoundReadyCard.tsx:85`) | Filled | Outlined (a new `filled` prop, false under the switch) | The Dock says "Close Round 1" filled. **The design contradicts itself here** (section 7 "mounted as they are" against check 2). Smallest change: the class only. S8 makes them one control |
| `CutReadyCard` (`CutReadyCard.tsx:65`, `:173`) | Filled | Outlined, the same prop | The same |
| The create's own Dock (`dashboard/page.tsx:1105-1107`, drawn while nothing is on at the club, `whats-next.ts:149`) | Filled "Create tournament" | Stays filled. **Home's Dock gives way:** its filled press is drawn outlined (`createDrawn` in the rule) | The open event is finished then; the create is that screen's job (ruling of 20 Dec, `shell-here.ts:34-35`). The two docks never stick at once: each sticks only inside its own room. **Assumed, for the UI/UX Lead to confirm** |

FINDING (for UI/UX and the Golf Product Lead, not cured here): under the switch the filled "Close Round 1" is a link to the room, and the outlined one in `RoundReadyCard` closes in place with one confirm. The filled press is the longer path until S8.

## 2. How Home gets a Dock

**Three new files, one changed kit file, one provider.**

- **`src/components/home/HomeDockLazy.tsx`** (client, about 10 lines): `dynamic(() => orNeedsSignal(() => import("./HomeDock").then((m) => m.HomeDock)))`, exactly as `create/CreateEventLazy.tsx:23` and `shell/ConsoleFrameLazy.tsx:15`. The page imports this, renders it only as `HomeCard`'s `dock` (`HomeCard.tsx:37,112` already has the slot). The server draws it (`ssr` is left on), so the first paint has the button. It imports **no sheet**: `card.css` and `room.css` already come with every Home through `CreateEventLazy.tsx:4-5` (held by `home-card.test.tsx:539`), and `late-parts-bring-no-style.test.ts` refuses a late part that brings one.
- **`src/components/home/HomeDock.tsx`** (client, the late part): draws `<Dock>` inside the inert room, turns the rule's answer into `DockPress`, and mounts the Publish box.
- **`src/components/next/now-facts.tsx`** (client leaf, React only): `NowFactsProvider` and `useNowFacts()`. Value: `{ publish: PublishDialog | null, previewMode, final: { current: (() => void) | null } }`. The layout wraps the page with it at `layout.tsx:447` **only where `merges.has("home")`**, handing `press.publish` and `previewMode` (`layout.tsx:313-321`). Off, the tree is today's.

**Why a provider.** The Publish box's facts (`launchShellFor`, `publishLinesFor`) are worked in the layout (`layout.tsx:297-312`) and the page holds none of them. Working them again in the page would be a second read of the same rows on a counted screen and a second place the lines are made; the review's step 2 says "worked on the server, once". The stepper no longer mounts the box on Home, so the box is still mounted once per page.

**`Dock` (`src/components/room/Dock.tsx`), the one change:** an optional `second?: ReactNode`. At `:53` the early return also asks `!second`. At `:76`: `second ? <div className="r-two">{second}{press && <Filled press={press} room={room} />}</div> : press && <Filled ... />`. While a row is open (`save`), `second` is not drawn. Every room that passes none gets today's markup, byte for byte (`EventDetails.tsx:520`, `RoundsCard.tsx:1209`, `CreateEvent.tsx:701`, `CreateLimitCard.tsx:36`).

**An inert room, not `useRoom`'s real one, and not a change to the throw.** `Dock` reads four things of the room: `save`, `blocked`, `cancel`, and the room it hands a press (`Dock.tsx:48-52,70,76`). Home has no row, so all four are constant. `RoomCard.tsx` gains one export beside the context it already owns (`:100`):

`export const NO_ROWS: Room` (nothing open, no save, not blocked, every function a no-op, `closeRow` true) and `export function RoomWithNoRows({ children })`, which provides it.

`useRoom` (`RoomCard.tsx:103-107`) keeps its throw, so "a row or a dock outside a room says so" (`room-kit.test.tsx:101`) still holds: Home says, in one word, that it is a room with no rows. `RoomCard` itself cannot be Home's (design section 7: a room is a list of rows with one open).

**Three rules for whoever writes `HomeDock`:**
1. **No box around `.r-dock`.** The dock is `position: sticky` (`room.css:470-471`) and sticks only inside its parent's box. A wrapping `div` as tall as the dock would stop it sticking. The provider adds no element; the one wrapper for test hooks is `style={{ display: "contents" }}`, carrying `data-home-dock` and, when a publish press is in it, `data-now-press data-act="publish"` (so `e2e/console/home.ts`'s `shellLaunch()` keeps finding it).
2. **Nothing `position: fixed` inside `.h-room`** (L5 of review 1): the boxes are portalled to `#club-theme` as `NowPress.tsx:54,172-175` does.
3. **The box is mounted by one piece of code.** `NowPress.tsx` mounts it twice already (`:170-175`, `:234-238`). Lift both into one exported `usePublishPress(publish, previewMode)` in that file, returning `{ press, box }`; `NowPress`, `LaunchOffer` and `HomeDock` call it. Read `launch-is-mounted-once.test.tsx:187-215,283-295` before the edit: it reads this file's source.

**Weight.** Today's Home gains: the shim, the provider (in the layout's part, every console page, a few lines), an effect in `LifecycleBar`, and the lifted hook in `NowPress` (net smaller). Name each beside the 1 KB rule. The new Home alone is sent `Dock`, `RoomCard` and `RoomState` in the late part; not measured.

## 3. The way out of a refused Publish box

**Today no press opens it.** `NowPress` returns nothing when the job is refused (`NowPress.tsx:125`); `LaunchOffer` refused is a button that does nothing (`:206-223`); the rail and the phone's line do not draw a refused Publish at all (`RailNow.tsx:40,45`).

**Decided: the outlined "Publish to players" in Home's Dock opens it.** The rule puts that press in `second` whenever `nowOn(...).offer` is true (`now-press.ts:76`: Publish offered beside a job that is not publishing, an Organizer, not archived), **enabled or not**. Pressed while `publish.enabled` is false, the same box opens in the state the builder already made: the machine's sentence first (`BoxLook.tsx:77-80`), the line at fault lit, no Publish button, and the one filled button is the way out, a link (`BoxLook.tsx:169-173`, `data-box-way-out`). So: the reason in front of her, and one press to the place that cures it.

- It is not "a button that refuses" (design rule 4): it never does nothing. Its label stays the app's own; a different word for the refused case is the UX Writer's (Later).
- **When publishing IS the job and is refused**, there is no outlined Publish (`offer` is false) and no box is needed: `HomeJob` says the reason (`HomeJob.tsx:63-64,77-81`) and the Dock's filled press is the way out. The box's refused state is then reached only if the machine starts refusing while the box is open.
- `LaunchOffer`'s own refused branch is not touched: the rail, the strip and the phone's line are as they are.
- The lit line's Change and the box's filled way out go to the same address (T3, built).

## 4. Step 7: what comes off the status card

All in `LifecycleBar.tsx`, under `homeShown` (`:204`, already there). Each is one `!homeShown &&` on a block that exists.

| Line | Block | Under the switch | Why |
|---|---|---|---|
| `:334` | kicker "Tournament status" | Off | Nothing left under it states a status |
| `:340` | the phase chip | Off | The band's chip says it (`HomeCard.tsx:78-81`) |
| `:344` | the line under "Play over" (`chipDetail`) | **Stays** | I found no other place on Home that says which round is still open; not said at all is worse than a line without its chip |
| `:349` | the lock line | Off | The card's foot says it to staff (`HomeCard.tsx:101-106`) |
| `:357` | the job's line | Off | `HomeJob`'s heading |
| `:362` | the job's link, filled | Off | The Dock |
| `:372` | the draw or day link, filled | Off | The Dock (the rule takes it from `pressOf`) |
| `:379` | the status move | **Complete off** (the Dock presses it). **Reopen stays**, outlined as it is | Design: Reopen is under More; H4 moves it |
| `:432` | the refused button | Off for Complete (`HomeJob` and the Dock's way out say it). For Reopen it stays, with `primary={false}` | No filled-looking off button |
| `:367`, `:429`, `:590` | Launch beside, its refusal, the card's own Publish box | Already off (`launchHere` is false, `page.tsx:1181`) | - |

**Stays under the switch, unchanged:** More and "End this event early…" (`:390-421`); the first-place lines an assistant reads (`:423`); the "results in, still a draft" sentence (`:445`); both free-plan notices (`:453`, `:469`); the committee correction's button and its open line (`:488`, `:493`); the server's refusal card (`:510`); every final box (`:545`); the `?job=` opening on arrival (`:290-303`), which reads `press`, not the drawn button.
**If nothing of the card is left** (no More, no Reopen, no notice, no correction), the card's `div` is not drawn: no empty box.

**How the Dock presses "Make results final".** `LifecycleBar` reads `useNowFacts()` and, in an effect with no dependency list, sets `final.current` to `() => pressMove(action)` only while `homeShown`, an Organizer, and `press` is an enabled move with act `final`; else null; null again on unmount. `HomeDock`'s press calls `final.current?.()`. Every question the card asks before completing (an unplayed round, the free plan's terms, the confirmation, `:262-285`) is asked as today, because it is the same function.

**`home` off still draws, unchanged:** every block above. `homeShown` is false, the provider is not mounted (`useNowFacts()` is null and the effect returns at once), `launchHere` is true.

**Also step 7, in `dashboard/page.tsx`:** the Leaderboard's class (`:1020`), `filled={!shown.has("home")}` on the two ready cards (`:1061`, `:1079`), `dock={...}` on `HomeCard` (`:944`). `NeedsYouNow` (`:1034`) stays until H4; its own buttons are outlined already (`NeedsYouNow.tsx:63,139`).

## 5. The Tees line: later, with a date

**Decision: not in this sitting. Before `home` is switched on, as its own change; proposed date 5 Jan 2027, the Program Manager sets it against H7.**

- **Size.** The Tees row's words are `teesFace` (`event-rows.ts:211-262`), private, and its input is the event page's whole gather (`EventRowsInput`, `event-rows.ts:77-117`: the club's courses, each set on each card, the standing set, the policy, two doors), assembled in `event/page.tsx` before `:292`. Lifting it is a service that gathers what that page gathers, the page repointed at it, and new reads in the layout. About 3 hours with its tests, in a file another helper may hold. Not a one-sitting addition. Not read: the gather itself.
- **A second way to write the answer is refused.** The layout could name the stored set, but then two places would say which tees an event plays from (one rule, one place).
- **What she is told with five lines.** Nothing false. Tees owed: the line is there, lit, "Not chosen yet" (`publish-line-facts.ts:68`). Tees chosen: no line, so she is **not told** which set a net event's handicaps are worked from, on the last screen before the set-up is fixed. Today's box does not say it either, so nothing is lost; but the review's own rule (a line is left out only where its screen has no such row) is not met.
- **Held by a test, so the date cannot slip past the switch:** one row in `publish-line-facts.test.ts`: while `home` is "building" a net round with tees chosen may have no Tees line; **the day `home` is "on", that row must find one.** It reads the merges table, so it is green now and red in the switch-on pull request until the lift is in.

## 6. Every state

`homeDock` answers `{ filled, second, line }` or null (no Dock, and `HomeCard` is not `r-docked`). Words are `job.text`, `job.action` and the machine's, never typed. Owner and Organizer are one column: every gate is the view role "admin" (`LifecycleBar.tsx` `isAdmin`; `layout.tsx:298`); I found no owner-only right on Home. A link's address is the status card's own (`movedDoor`, `LifecycleBar.tsx:246`), so "Close Round 1" opens the room that holds it.

| State | Said (kicker · heading) | Owner, Organizer: filled, and where it goes | Outlined beside it | Assistant | Reader (a member) |
|---|---|---|---|---|---|
| Draft, something missing (the job is a room; the machine refuses Publish) | "Now · Event details" · the stop's reason | "Open Event details" → the job's door | "Publish to players" → the box, refused: reason, lit line, way out | The link if the room is not shut to her (`doorsShutTo`); else the line "Only an Organizer can open Event details." No Publish | No job, no Dock; band, facts, totals; outlined "Leaderboard" |
| Draft, publishing is the job, refused | "Needs you · <stop>" · "Publish to players", the sentence under it | The way out (`on.wayOut.says`) → its address | none | The way out if not shut; else the line | the same |
| Draft, an interrupt | "Now · <stop>" · "... 3 entries awaiting approval" | "Approve entries" / "Give strokes" → the job's door | "Publish to players" → the box | The link if not shut | the same |
| Draft, a wait (entries close on a day) | "Waiting" · "Entries close Fri 15 Jan · nothing to do until then"; ruling 19's sentence when Publish would not be refused | **none** | "See entries" → Entries; "Publish to players" → the box | "See entries" if not shut | the same |
| Draft ready | "Now · <stop>" · "Ready to publish to players" | "Publish to players" → the box → Publish | none | Line: "Only an Organizer can publish to players." | the same |
| Published, before play | "Waiting" · "Round 1 tees off Sat 16 Jan · nothing to do until then" | none: **no Dock** | none | none | the same, with her tee-time line as today |
| Published, the sheet not out | "Now · Tee times & draw" · "Round 1 tee sheet ... is not published" | "Publish Round 1's tee times" → the job's door | none | The link if not shut | the same |
| A round on | "Now · Score entry" · "Round 1 · 18 of 24 cards in" | "Open score entry" → Score entry | none | The same filled link | the same |
| A round to close | "Now · <stop>" · "Round 1 · all 24 cards in" | "Close Round 1" → the round's close | none (the ready card's own Close is outlined) | The link if not shut; else the line | the same |
| Results to make final | "Now · <stop>" · "Every round is closed · results are not final" | "Make results final" → the card's boxes, asked in today's order | none | Line: "Only an Organizer can make results final." | the same |
| The same, results wait to be signed off | "Needs you · <stop>" · "Make results final", the sentence whole | "Open Score entry" → Score entry | none | The same link if not shut | the same |
| Final, prizes to award | "Now · <stop>" · "2 prizes to award" | "Award prizes" → `/prizes#winners` | none | The link if not shut | the same |
| Final, complete | no kicker · the finish's line | none | The job's own press if it has one ("Share the results"); Reopen stays outlined in the card below | none | the same |
| Archived, any phase | as it was, and the archive's sentence | **no Dock** | none | none | the same |
| Any, while the create is drawn on Home | as above | none (the create's "Create tournament") | what would have been filled, first | the same | the same |

Rule order inside `homeDock`: archived → null; refused job → the way out; else by `pressOf(job, machine, endEarly, false)` (`next-press.ts:45`): a link is filled unless the job is a wait; a move `final` is the button; a move `publish` is the button when publishing is the job, otherwise the job's own link is filled and Publish is `second`; a move `reopen` and "none" have no filled press. `second` gains Publish whenever `on.offer`. Where `pressOf` gives the Complete move for a job that is not refused itself (`next-press.ts:64`) and the machine refuses it, `line` is the machine's sentence, so the reason is never missing.

New words (the design's own, for the UX Writer): "Only an <Organizer> can <the act, first letter lower case>." with the club's word for organizer (`golfTermsFor`, `layout.tsx:252`).

## 7. The tests, each with where it fails today

**Unit and render** (all new rows; none can pass at `0966cafd0`, where the rule and the part do not exist; what the SCREEN does today is beside each).

| # | File | Row | Today |
|---|---|---|---|
| U1 | new `src/lib/domain/__tests__/home-dock.test.ts`, over the cells of `one-answer-in-every-state.test.ts` | In every family and phase: at most one filled; wherever `pressOf` gives a link or an enabled Complete, the Dock's filled press has the same words and address | Home shown: the status card and the stepper share the press between them |
| U2 | same | The rows of section 6, one each: refused is the way out and never the act; a wait has none filled and "See entries" outlined; an interrupt is filled with Publish second; archived is null; the create drawn demotes | Refused: a dead outlined button (`NowPress.tsx:211`). Wait: "See entries" is filled (`next-press.ts:57`) |
| U3 | same | An assistant: a press door is the line and no button; a shut room is the line; score entry is filled | The card gives an assistant no press at all (`LifecycleBar.tsx:362`) |
| U4 | `launch-is-mounted-once.test.tsx:156` (changed) and its page rows `:97-115` | `nowPressDrawn` is false on `/dashboard` with Home shown; the stepper on Home draws no `data-now-press` and no `.ls-now`; with Home off its html is what it was | `:156` expects true |
| U5 | `room-kit.test.tsx`, "Dock" | `second` is drawn before the filled press; not while a row is open; absent, the markup equals today's; `RoomWithNoRows` lets a Dock stand, and a Dock with no room still throws | No such prop |
| U6 | new `src/lib/__tests__/home-dock.test.tsx` (render, under the provider) | Publish filled opens the box; Publish outlined while refused opens the box with `data-box-stopped` and `data-box-way-out` and no Publish button; "Make results final" calls the registered press, and does nothing when none is registered; no element with a box stands between `.h-home` and `.r-dock` | No press opens a refused box |
| U7 | `home-card.test.tsx`, a new block | `LifecycleBar` with Home shown, in every cell: no `btn-primary`, no job line, no chip, no lock line; More, Reopen, the notices and the boxes are there; with Home not shown its html equals the html before this change (the cells of `one-answer` (b), which already render it) | Filled press drawn (`:362`, `:379`) |
| U8 | `home-card.test.tsx:536-544` (changed, the guard read first) | Today's Home is sent exactly one new file, the shim; `HomeDock.tsx`, `Dock.tsx` and `RoomCard.tsx` are not among what the page is sent outright | The guarantee is "nothing new"; it becomes "the shim only" |
| U9 | `home-card.test.tsx`, source rows | The page hands `filled={!shown.has("home")}` to both ready cards and never draws the Leaderboard filled under the switch; the layout mounts the provider only under `merges.has("home")` | `:1020` |
| U10 | `publish-line-facts.test.ts` | Section 5's row | Green now; red at the switch |
| U11 | `the-frame-says-it-once.test.tsx:205-215`, `the-phone-frame-says-it-once` | Home with the switch on: the frame says nothing of the Now, and the page has one press | Passes today on the stepper's box; must pass on the Dock |

**The one browser walk:** new `e2e/home-one-press.spec.ts`, **project `phone`** (the Dock above the tabs is the thing to prove; say `"project": "phone"` in its planted-fault entry), through `HomeScreen` (`e2e/console/home.ts`), a `zz-` club and event, signed in with `signedInNow`, `serviceWorkers: "block"`. With its two list lines (`spec-durations.json`, `specs-by-area.mjs`). Every "none" check waits first for the job heading (`#home-job`).
1. A draft with no tees: inside `main`, one filled press, "Open Event details". **Fails today:** there is none (the card's Publish is off under the switch, the stepper's is outlined).
2. Press the outlined "Publish to players": the box says the machine's sentence, has no Publish button, and its way out lands on the address the machine gave. **Fails today:** the press is `aria-disabled` and opens nothing.
3. The tees chosen (written by the fixture, then a reload): one filled press, "Publish to players", its bottom edge inside the last 120 px above the tabs; the box opens not refused; "Not yet" shuts it and the keyboard is back on the button.
4. Every round closed (fixture): the Dock's "Make results final" opens the confirmation; "Not yet"; still one filled press. **Fails today:** that button is in the card, not the Dock.
Reach is stated with the result (`e2e-coverage.mjs`). Not walked: desktop, 320, an assistant (unit rows hold those).

**Planted faults** (the form of `scripts/qa/breaks.mjs`; each "from" once; run on the final head):

| # | Line the test passes through | The fault | Goes red |
|---|---|---|---|
| P1 | `now-press.ts:43` | put back `door.kind === "press" && a.homeShown` | U4; walk step 3 (two presses named Publish) |
| P2 | `home-dock.ts`, the refused branch | hand back the act, not the way out | U2 |
| P3 | `home-dock.ts`, the wait | a wait's link is filled | U2 |
| P4 | `home-dock.ts`, `second` | Publish offered only while `enabled` | U2, U6, walk step 2 |
| P5 | `home-dock.ts`, the create | drop `createDrawn` | U2 |
| P6 | `LifecycleBar.tsx:362` | drop `!homeShown` | U7 |
| P7 | `LifecycleBar.tsx:362` | write `homeShown` for `!homeShown` | `one-answer`, "A1 the card's press is the job" (the off side) |
| P8 | `LifecycleBar.tsx`, the registry effect | register while the action is not enabled | U6 |
| P9 | `Dock.tsx:76` | draw `second` while a row is open | U5 |
| P10 | `HomeDock.tsx` | a plain `div` around the Dock | U6 |
| P11 | `dashboard/page.tsx:1020` | the old class | U9 |

## 8. Build list

`home` stays "building" throughout. One builder, in this order; each step leaves the tree whole.

| # | Step | Files | Hours |
|---|---|---|---|
| 1 | The rule and its rows (U1 to U3) | new `src/lib/domain/home-dock.ts`, its test; `docs/one-rule-one-place.md` (one row) | 1.5 |
| 2 | `Dock`'s `second`, the inert room (U5) | `src/components/room/Dock.tsx`, `RoomCard.tsx`, `room-kit.test.tsx` | 0.5 |
| 3 | One mount of the box; the stepper stands aside on Home (U4, U11) | `src/components/next/NowPress.tsx`, `src/lib/domain/now-press.ts`, `src/components/LifecycleStepper.tsx`, `launch-is-mounted-once.test.tsx`, the two frame tests | 1 |
| 4 | The provider | new `src/components/next/now-facts.tsx`, `src/app/(app)/layout.tsx:447` | 0.5 |
| 5 | The Dock on Home (U6, U8) | new `home/HomeDock.tsx`, `home/HomeDockLazy.tsx`; `home/home-sheet.ts` (the two outlined presses under the filled one on a phone, left of it from 600; the page's last 130 px); `dashboard/page.tsx` (`homeDock(...)` beside `homeJob` at `:824`, `dock=` at `:944`) | 1.5 |
| 6 | Step 7 (U7, U9) | `LifecycleBar.tsx`, `RoundReadyCard.tsx`, `CutReadyCard.tsx`, `dashboard/page.tsx:1020,1061,1079` | 1.5 |
| 7 | The walk, the Tees row (U10), the fault list, the impact list, the help line | new `e2e/home-one-press.spec.ts`, two list files, `publish-line-facts.test.ts`, a `qa-breaks` file | 2 |

**About 8.5 hours.** No migration, no server action, no door moved, no read added to any screen (the rule is worked from what the page already holds: `next`, `status.nextAction`, `endEarlyOf`, `homeJob.on`). Help and docs: nothing to change while `home` is "building"; the guide is H7's.
Guards to read before the first edit: `launch-is-mounted-once.test.tsx`, `room-kit.test.tsx:634-645`, `the-console-shell-stays-light.test.ts` (a new client file in the layout), `late-parts-bring-no-style.test.ts`, `home-card.test.tsx:476-544`, `domain-is-reachable.test.ts` (a new domain file must be reached).

**Belongs to a later part:**
- **H4:** More and Reopen move from the card to the card's foot (`HomeMore`); the final boxes' state leaves `LifecycleBar`, and with it the registry of section 4 goes; a server's refusal of "Make results final" is then said in the Dock's line (today it stays the card's own notice at `:510`, below the card: the one place this build does not meet design 3.3); Also waiting replaces `NeedsYouNow`.
- **H5:** the day body; the ready cards inside it.
- **H7 or the switch-on:** the Tees reader (section 5); the totals cell as the phone's "Every step" button, which lets the stepper leave Home on a phone; "Done" said once at the top of the card and the keyboard put on the job heading after a press (design 3.2); the browser tests named in the builder's findings, and one more: two controls are named "Close Round 1" on Home under the switch (a link in the Dock, a button in the ready card).

**Later (new ideas, not built):**
- A word of its own for the outlined Publish while it would be refused (the UX Writer).
- `useRoom`, `Room` and the context in a leaf of their own, so Home's late part is not sent `RoomCard`: only if the new Home's weight line asks for it.
- `RoundsCard`'s third gather of "every round that has the row" (the builder's LOW finding): the one-rule sweep.

## 9. Not checked

- No run, no screen, no weight figure, no type check. Every line number was read at `0966cafd0`.
- How `eventNext` writes the finished event's "Share the results", a suspended round's job and the cup's lineup jobs: the rule takes them from `pressOf` and `job` whatever they are, and U1 will show a state where the two differ.
- `movedDoor`'s and `doorsShutTo`'s bodies; `sentWith`'s treatment of `import()`; whether React sends `press.publish` once or once per reader.
- The sheet: how `.r-two` reads with two outlined presses at 320, and the dock's side margins inside `.h-home` (`room.css:589` assumes a room's 14 px). The UI/UX Lead's walk.
- The event page's gather for the Tees row (section 5's size is an estimate).
- Whether `homeCard` can be null where a track is drawn (then Home would say no job under the switch): `told` and `next` come from the same two readers in both files, so I believe not.
- The open pull requests' files (standard b): the builder checks `RoundReadyCard.tsx`, `CutReadyCard.tsx`, `Dock.tsx` and `layout.tsx` before the first edit.

# secretary-home


## Moved from CLAUDE.md (20 Nov 2026): The secretary's home: what's next, and copy last event

The panel's item 4 (approved by Ajay, 2026-10-24). The dashboard's **What's next** is one line for
each job waiting on the person in every tournament they run at the open tournament's club — entries
awaiting approval, a tee sheet for the next fortnight unpublished, a launch, the next draw or week,
cards not returned, results not released — soonest first. Per-round facts come from the screens' own
functions (`services/whats-next.ts`: `awaitingApproval`, `nextUnplayedRound`, `boardProgress`); each
tournament's own job is the state machine's `nextAction`, with its refusal and way out
(`lifecycleJob`), never worked out on the home. `whatsNext` in `domain/needs-you-now.ts` only words
and orders them, so the home cannot disagree with the screen it sends you to. Buttons only with the
club's `canEdit`; a job in another tournament opens it through `enterTournament(eventId, screen)`,
which honours `JOB_SCREENS` (`/registration`, `/foursomes`, `/stages`, `/entry`, `/dashboard`) and nothing else.

**Copy last event** is `cloneEvent` given a first day: `copiedCalendar` moves the entry window and the
rounds by the same distance against the club's own today, side games come across as games with nobody
in them (`CLONED_CONTEST_FIELDS` and its two siblings in `clone.ts`), and the copy is made only by the
club's Commissioner or an Admin (`organizationAccessFor`). **It asks "Counts for <Season>?"** (journey
decision 10a, 19 Dec 2026): the season is never carried over silently, because the copy used to count for nothing and
nobody was told. The rule is `domain/season-entry.ts`, asked by all four doors to a copy (`useCopySeason`) and again by
`cloneEvent`; the original's own answer is chosen first, so it costs no press, and Home says "Counts for …" or "Counts
for no season." while a season could take the open tournament. **A club that never saved its season dates is asked, not
told** (product ruling, 20 Dec 2026): there a day in another year chooses nothing and refuses nothing, because the
calendar year is only a guess at a winter league's January. Two seasons of one name are told apart there by their
own days (`tellApart`, through `copySeasonsFor`). **The journeys are MEASURED and RATCHETED**
(row 0b, 14 Nov): seven walks at a person's pace — sign-up to an entry link, a first event somebody can
PLAY (held under ten minutes), copy last event, a member's and a guest's first hole, a signed-out member,
a whole card on one bar — print one `JOURNEY {…}` line each, and fail CI over OR under their ceilings in
`e2e/journey-budgets.ts`. Read `docs/claude/journeys.md` before touching one or answering a breach.

**Which card the copy plays (22 Dec 2026):** a card KEPT on the source never travels. The copy plays the course it was kept from
as the club has it today, or has no course when that course has left the club's list (`copiedCourse`, `domain/copied-course.ts`);
the Copy last event card says which before the press (`docs/claude/course-cards.md`).


**Home and the redesign (R10a, 30 Nov 2026):** while `home` is shown, Home holds the Share card (who can see the board, its links, the Round Codes; `components/home/ShareCard.tsx`) and drops the event checklist (`SetupChecklist`; the stepper is the only progress), and its shortcut tiles follow their rooms (`relocate`).
**Launch in the shell (R10b, 2 Dec 2026):** once `home` is shown, Launch is pressed from the ONE Now press (navigation S2: `components/next/NowPress.tsx`, which replaced `ShellLaunch`; the strip's trailing action in every room, the Now box's button on Home) while the job is publishing, drawn by the stepper once when `nowPressDrawn` says so (`domain/now-press.ts`) and handed its dialog only for the Organizer, never on an archive (`(app)/layout.tsx`). While Home is shown the status card draws no Launch (`LifecycleBar` takes a REQUIRED `launchHere`, `!shown.has("home")`); S3 retires that clause. The dialog is `LaunchConfirm`, shared with the card, and says three things from the machine (`launchListsOf`, `domain/launch-lists.ts`): what becomes fixed (`locksFor` open now, locked live), what players see the moment it is pressed, and what is not done yet and not stopping you (`launchRows`; left out when empty). `launch-is-mounted-once.test.tsx` holds exactly one Launch per page; `the-launch-lists-say-what-launch-does.audit.test.ts` holds list 1 to what publishing then locks.
**Publish to players, one press (S4, 12 Dec 2026):** the press is called **Publish to players** everywhere (`domain/launch-words.ts`) and does what it says: the tournament goes live AND every saved tee sheet is shown to players, except one where a player has no group, in one transaction (`publishToPlayersNow`, `services/publish-to-players.ts`; the rule, `domain/publish-to-players.ts`, chooses the sheets and writes the box's "What players see" lines, so the box cannot promise a sheet the press does not send). The one door is `publishToPlayers(shownEventId)` in `actions/tournament.ts`, through `adminForPress`: the Organizer of the tournament ON SCREEN, so a stale tab publishes nothing. On Tee times & draw, with Round 1's groups on the screen and not saved, the press saves that draw first (`components/next/publish-draw.ts`, a small module store; `registersDraw` holds the five conditions) and a refused save publishes nothing. What was done is said on the screen by `PublishedLine`. Afterwards a round whose sheet is not out is offered as **Publish Round N's tee times** (`publishTimesAct`; **Week N** in a league and **Session N** in a cup, and there only when a sheet is saved, 18 Dec 2026), which is also the way forward after a sheet is taken back: taking one back tells its players once and is refused once the round has scores (`domain/tee-sheet-change.ts`). Only the press that MOVES a sheet tells anybody (`showSheet` in `actions/tee-sheet.ts`). Cup lineups are never sent by it. Held by `publish-to-players.test.ts`, `publish-to-players.audit.test.ts`, `the-publish-door.audit.test.ts`, `tee-sheet-change.audit.test.ts` and `e2e/publish-to-players.spec.ts`.
**The home's head and What's next (#1501, 6 Dec 2026):** the head of a tournament's own dashboard is "<event name> · <phaseWord>" (`dashboard/page.tsx:812`; `phaseWord` is `PHASE_WORDS[phase]` in `domain/event-next.ts:49`, with "Live · Suspended" at `:611`; `docs/navigation.md`). What's next lists the club's OTHER events, one line each (`whatsNext`, `domain/needs-you-now.ts`): a line with a job has a button, and a job that only waits is a quiet line with none (`quiet`, `nextLineOf`). The open event's own job is the head and the status card, never a line, so no line sends you to the page you are on. A press door enters with `?job=publish|final` (`DOOR_TAIL`, `PRESS_DOOR_HREF`), which opens that dialog on arrival. B32's share is the complete phase's one quiet job, "Results are ready · share them with the players", for a week after completion (`resultsReadyShare`, `RESULTS_READY_TEXT`); a Reopened event has no day, so no line.

**The TD's list 2 and list 3, before the `home` flip (5 Dec 2026, PE ruling F1 on #1339):** list 2 says what the press sends (since S4 the publish rule's own lines, `publishToPlayers(...).tells`); list 3 names a round with no tee sheet (`teeSheetWarning` in `launch-check.ts`; a SAVED sheet is no longer a warning, because the press publishes it), a player a saved sheet leaves with no time (`leftOffWarning`) and a playing round whose day is before the club's day, unplayed, in a tournament not launched (`roundDayPassedWarning`, beside `DATES_PASSED_UNLAUNCHED`, which alone speaks once every date has passed). Both are warnings, never refusals, and the dashboard's card dialog says them too. The fourth of the TD's lines ("a later round's card not checked") is NOT a machine fact and was ruled to the backlog. The journey through all of it is `secretary-playable-event@redesign` (`docs/claude/journeys.md`).

**Home makes the next tournament (20 Dec 2026).** Whoever may act for the club (the same `mayAct` the job buttons ask) has Create tournament on Home. With nothing on at the club (`nothingOn`: every tournament this person runs there is completed or archived), the redesign's events shown and no plan limit reached, the one create is drawn under What's next (`CreateEvent`, door "home", this club only) and Leaderboard goes quiet, so the screen has one main press. Otherwise it is a quiet link to the form on Events (`/tournaments#new-tournament`). It is the same action with the same checks as every other door; Home only decides whether the form is drawn there (`one-create-four-doors.test.ts`). It comes in a file of its own (`create/CreateEventLazy.tsx`, 25 Dec 2026): imported outright it was in every organizer's Home, drawn or not, about 29 KB more to download. The server still draws it with the page.

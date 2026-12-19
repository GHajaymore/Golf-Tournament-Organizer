# The demo club

> Written 2026-10-24, when Ajay approved the panel's design. Read this when your task touches: `Organization.isDemo`, `/demo`, `/api/cron/demo-replay`, `services/demo-club.ts`, the owner console's Demo club card, or anything that counts clubs, freezes deploys, limits or bills a club, or sends a message. Index: `CLAUDE.md`.

## What it is

An INVENTED club, live in production, that anybody can watch from the front door's **See a demo club's day**:
Quillstone Golf Club (searched: not a real club; not the seeded development club; not a test tournament),
twenty-four invented players, no addresses at all, on the club clock of `America/New_York`. Two tournaments:

- **Quillstone Autumn Championship**, finished: two rounds four and three days ago, every card written
  through `writeScorecard`, approved, the rounds closed and the tournament completed, so its board is Final,
  its event page is in the "afterwards" state and its final report is whole.
- **Quillstone Club Medal**, playing now: drawn in threes from 08:00, half an hour apart; a hole every
  fourteen minutes of the ROUND (`holesDueAt`). **Since 2026-12-08 the round is under way at every hour**
  (`demoRoundMinute`). On 7 Dec at 19:37 and 20:15 ET the board read Live, "updated just now", with all 24
  "not started". Now the club's whole day, midnight to midnight, is stretched over the part of the round
  when somebody has played a hole and somebody is still out: 8:14 (the first group's first hole) to 15:41
  (a minute before the last group's last). So a group's hole comes about every 45 minutes of the club's
  clock, the board moves every few minutes, and it is never "Live with nobody started" and never "All in".
  The tee sheet still reads 8:00 to 11:30. It starts again on the first replay after the club's midnight,
  and that replay also writes the first group's first hole. The championship moves with it, so it is
  always earlier in the week.

Every demo page — the board, the clubhouse screen (`?screen=clubhouse`), the event page, the report and
`/demo` itself — carries **Demo club, invented players** (`DemoClubLabel`, `data-demo-club`).

## Who writes it

- **The owner's button** on `/owner` ("Demo club: create / refresh", `refreshDemoClub` in
  `actions/owner.ts`) calls `buildDemoClub`. Ajay presses it in production. Nothing else there can, and
  no session, script or runner of ours ever touches production.
- **The replay** (`/api/cron/demo-replay`, `advanceDemoReplay`) writes the medal's cards up to the club's
  present minute, through `writeScorecard` — the console's and the round code's own writer. A missed tick
  is made up by the next: what is written depends on the clock, not on how many ticks ran. Three things
  call it:
  - **A visitor's view (the heartbeat, since 2026-12-08).** `/demo`, every `/demo/<door>` into a built
    demo, and the medal's own board `/live/<the demo's today token>` (and its clubhouse screen) call
    `catchUpDemoAfterResponse` (`services/demo-catch-up.ts`): after the page or redirect has been
    sent (Next's `after`), and at most once every two minutes (`DEMO_CATCH_UP_EVERY_MINUTES`), whoever and
    however many are looking. The once-every is a `RateLimitHit` row claimed in ONE statement (insert, or
    update only when the stored claim has expired), so two views at the same moment cannot both write. It
    takes nothing from the request (the demo is `demoMark()`, the instant is the server's clock), it has no
    route of its own, and it runs only the replay — never the build.
  - **GitHub's schedule (the backstop).** `.github/workflows/demo-replay.yml` (bearer `DEMO_REPLAY_TOKEN`;
    the runner holds that token and nothing else) asks for every quarter hour, but GitHub runs a schedule
    when it has room: **measured 5-7 Dec 2026, every 6 to 14 hours.** On 7 Dec the public board sat on
    "Live" with nobody off from 07:53 ET into the evening. Never describe it as quarter-hourly again.
  - **Vercel Cron, once a day** at the club's early morning (`vercel.json`, bearer `CRON_SECRET`). It starts
    the day (resets the medal) if no view has since midnight; the project's plan runs Vercel crons once a day.
- **The demo is asked for at the WRITER, not by the caller.** `advanceDemoReplay` finds the club by its name
  AND `isDemo`, and reads the tournament every write goes under back with `organization: { isDemo: true }`,
  so the catch-up, the cron and the build are all held to the demo whatever they pass.
  `the-demo-club-catch-up.audit.test.ts` holds it with a CONTROL: a non-demo `zz-` club carrying a demo's
  name and medal token is never written, while the demo-flagged one is.
- **No reader has a branch for it.** The boards, the report, the scoring readers and the event page treat
  the demo's rows exactly as a club's. The label is the only difference on screen. The one exception is
  the board page `/live/[token]`. It compares the address with the demo's medal token
  (`demoShareTokens(demoMark()).today`) and, when they match, asks for the catch-up after it has
  answered. That changes nothing on screen, and the address never reaches the writer. The coordinator
  asked for it on 8 Dec, because a visitor who kept the board's link saw it idle all evening.

Three promises `services/demo-club.ts` keeps itself:

1. **It never touches a club that is not the demo.** The club is found by its name AND `isDemo`. A club
   with the demo's name and without the mark is refused, whole, before anything is written
   (`DEMO_NAME_TAKEN`); so is a share token held by some other club's tournament.
2. **Idempotent.** Refresh keeps the club row, deletes its own tournaments and course, and builds them again:
   one club, the same two share tokens (`demoShareTokens`), so every link anybody kept still works.
3. **It sends nothing**, and the senders refuse it besides (below).

Players keep their own cards (`scoreEntryBy: "players"`), so a visitor who opens a card from the landing's QR
can tap a score and see it save. The replay writes the script over every hole a group has PLAYED
(`demoStrokesDue`), so a stranger's tap on a played hole lasts until the next tick. (The round-code card for a
tournament whose cards are kept by staff offers buttons that then refuse to save — seen while building this,
and left alone: it is the play surface's, not the demo's.)

## In dev and in tests

`demoMark()` reads `DEMO_CLUB_MARK`, which production ignores. `playwright.config.ts` and `scripts/qa/round.mjs`
give the test server `demoTestMark()` (`e2e/demo-fixture.mjs`, a per-worktree `zz-demo-…` mark), so the owner
spec's press builds that worktree's own demo, which `removeDemoClub` takes down in a `finally`. The database
tests call `buildDemoClub` with their own mark. Nothing a test does can refresh or remove the bare demo.

## Where it is LEFT OUT, and the test that proves each

Every exclusion is tested with a CONTROL — a real club in the same place is NOT left out — so an exclusion
cannot pass by excluding everybody. All in `src/lib/__tests__/the-demo-club.audit.test.ts` unless named.

| Left out of | Where | Test |
|---|---|---|
| The deploy freeze | `services/deploy-window.ts`: both queries ask `isDemo: false` — a tournament "on today" every day would freeze deploys for ever | demo tournament today → not frozen; a real club's today → frozen |
| The hourly canary | `scripts/prod-smoke.mjs` refuses a board carrying `data-demo-club` | `prod-smoke-refuses-the-demo.test.ts` (real board passes; demo board fails, saying why) |
| Owner analytics and counts | `services/owner-counts.ts` (every count and list on `/owner`), `peopleOwningSeveralParClubs` | totals equal all minus the demo's; a real club is in Newest and Live, the demo is not |
| Interest counts | `interestShown` leaves out the demo's domain (`demo.example.invalid`); the demo writes none | a demo-domain row is not listed, another is |
| Plan limits | `services/limits.ts` `enforcementActive` answers no for the demo, whatever the master switch | demo on the free terms is capped by nothing; a real club on them is |
| Billing | `checkoutUrl` refuses before Stripe (`DEMO_NOT_BILLED`); `setClubPlan` cannot find it | the demo is refused and given no billing row; a real club is not refused for it |
| Listings of real clubs | `otherOrganizationNamed` (the namesake question at sign-up and branding) asks `isDemo: false` | the demo's name finds nothing; a real club's name is found |
| The namesake notice (7 Nov) | `noteNamesake` (`services/organization.ts`) starts none for the demo (`mayStartNamesakeNotice`) and finds none through `otherOrganizationNamed` | `namesake-notice.audit.test.ts`: the demo is never told and never tells |
| Email, text, push | `services/demo-guard.ts` `demoRefusesMessage`, asked at the wire: the Resend client in `email.ts`, `sendSms` (scope REQUIRED), `sendPushTo` (scope REQUIRED) | nothing reaches the wire for the demo or its domain; a real club's does |
| Search engines | `robots.ts` disallows `/demo` (and `/live/`); every demo page says noindex; `/demo/<door>` sends `X-Robots-Tag` | `the-demo-club-is-not-indexed.test.ts`, and `e2e/demo-club.spec.ts` reads the robots meta on each page |

A new place that counts clubs, freezes, limits, bills, lists or sends must ask the same question — and get its
own line here, and its own test with a control.

## The browser specs

- `e2e/demo-club.spec.ts`: a stranger finds no button and builds nothing; the owner creates, then refreshes
  (one club, same boards); a signed-out visitor follows the landing's button and finds the label on every
  demo page; the replay is shut without its token and with it writes what the club's clock says is due;
  and a signed-out visitor's view of the board's own address, with no token, writes it too (the catch-up).
  "Never Live with nobody started" is held at every minute of the day in `demo-catch-up.test.ts` and on the
  app's own board reader in `the-demo-club-catch-up.audit.test.ts`.
- `e2e/landing-demo-doors.spec.ts`: the five front-door borrowings, and the editions — a US visitor never
  reads "society", a British one does.

## When the replay fails

The 503 and the workflow's log name one word (`src/lib/domain/failure-reason.ts`), never an error's text: the log
is public. `database-connect` is a database that could not be reached, `database-P2024` no free connection in time
(any Prisma code reads the same way), `app-TypeError` a fault of ours. A word in capitals is the host's, such as
`FUNCTION_INVOCATION_TIMEOUT`, the time limit; `no-answer-curl-28` is nothing at all inside 60 seconds. One failure
that cures itself needs no repair of the demo, since the next tick writes what is due.

**18 Dec 2026, 16:39 UTC, before the word existed:** 503, and fine at the next tick. Proved from the log: the
route's own `catch` answered, so not the time limit; and nothing had been written, because the next tick wrote all
432 holes of the day. So one of the replay's three opening reads of the database threw. Why it threw was not
recorded; a moment without a database connection is likely, not proven.

## For Ajay, in production, after the merge

1. Vercel → the project → Settings → Environment Variables, Production: add `DEMO_REPLAY_TOKEN` (a long random
   string). `CRON_SECRET` is already there for the other crons. Redeploy is done by the merge itself.
2. GitHub → the repository → Settings → Secrets and variables → Actions: add `DEMO_REPLAY_TOKEN` with the same value.
3. Open `/owner`, find **Demo club**, press **Create the demo club**, confirm.

CODE REVIEW: CHANGES NEEDED (2 MODERATE, both small, both in H2) — c4e5629ae857feb97a1473f093b0d368c1a0b915

# Third read: the new Home's second piece (K7, H2)

Principal Engineer (an AI role), 28 Dec 2026. Worktree `whome`, branch `claude/new-look-home`, `git diff b8ab26436..c4e5629ae` (24 commits, 65 files).
**By reading only. Nothing was run, no screen was seen, no file there was changed.** Paths are relative to the repository; line numbers are at `c4e5629ae`.

**Verdict.** No SERIOUS fault. With the switch off I found nothing a club sees, presses or is sent that differs from main, beyond a few lines of script named in part 1. Two MODERATE faults, each cured in a few lines, both before the planted faults run. Twelve LOW, all of which may wait.

Counts: SERIOUS 0, MODERATE 2, LOW 12.

## 1. With the switch off: is anything different from main?

Read line by line; each is the same answer as before when `home` is not shown.

| Change | Off | Why it is the same |
|---|---|---|
| `now-press.ts:44` `/dashboard` always false | same | it was `door.kind === "press" && a.homeShown`, false when off |
| `jobRefused` in `lifecycle-track.ts:149` and `now-press.ts:71` | same | both were `!job.enabled`. `home-card.ts:83` dropped `&& refusal !== null`, but `homeTotals` is asked only by `HomeCard.tsx:97` (under the switch) |
| `LifecycleBar.tsx:206` `homeShown = !launchHere` | same | one mount (`dashboard/page.tsx:1207`), `launchHere={!shown.has("home")}` at `:1216`; every new condition is `!homeShown ||` or `!homeShown &&`; `RefusedAction` gets `primary={true}`, its default (`RefusedAction.tsx:28`) |
| `LifecycleStepper.tsx:127,170` | same | `press.homeShown` is `merges.has("home")` |
| `NowPress.tsx` one mount (`usePublishPress`) | same | the look is loaded only when `publish.box` is there; `box` is null unless `merges.has("home")` (`layout.tsx:305`) |
| `stages/page.tsx:109` `teamAllowanceSet` | same | the two expressions moved, not changed |
| `rounds-rows.ts` `roundAnswer` | same | lifted text, same words |
| `Dock.tsx` `second` | same | absent, the branch is never taken |
| The four `filled` props, the Leaderboard's class | same | default true; `|| shown.has("home")` |
| `ShareCard.tsx:101` Save outlined | same | mounted only at `dashboard/page.tsx:884-886`, under `shown.has("home")` |
| `layout.tsx:298` `ARCHIVED_SAYS` | same | the same sentence, now named |

**Sent to today's screens, and not there on main** (small; no figure was measured by me, the build's table is the judge): `now-facts.tsx` in the layout's part (every console page), the shim `HomeDockLazy.tsx` on Home, two effects and a context read in `LifecycleBar`, one more field (`box: null`) in what the layout hands the stepper. `BoxLook`, `HomeDock`, `Dock`, `RoomCard` are not sent: `LifecycleBar.tsx:211` asks for the look only when `homeShown`.

No read is added off: `publishLinesFor` (`layout.tsx:304-313`), `archiveRefusalFor` and `golfTermsForEvent` (`dashboard/page.tsx:828,859`) are all behind the switch.

## 2. MODERATE (cure in H2)

### M1. The Dock's "Generate Round 2 pairings" opens the wrong room: the status card moved that door and the Dock does not

- **Where.** `src/lib/domain/home-dock.ts:89` (`own` is `press.href === job.door.href`), `src/app/(app)/dashboard/page.tsx:864-865` (only an `own` link goes through `movedDoor`).
- **How it goes wrong.** After Round 1 closes with Round 2's draw owed, the machine's action is `draw`, `href: "/stages"`, `roundId` set (`tournament-status.ts:1410-1414`). `pressOf` hands back the link `/stages?round=<id>` (`next-press.ts:66-67`). The job's own door is `/stages` (`event-next.ts:669`), so `own` is false and the address is left as it is. Today's status card passes EVERY link of `pressOf` through `jobLink` (`LifecycleBar.tsx:248`, the link at `:399`), and the move `{ from: "/stages", job: "draw", … to: roundOf("/foursomes") }` (`console-merges.ts:278`) sends it to Tee times & draw. So on the new Home the one filled press lands her on Rounds & formats, where the draw no longer lives. This is fault B106 again, for the draw.
- **Why no test sees it.** U1 (`home-dock.test.ts:44-47`) compares the rule's raw address with `pressOf`'s raw address; the move is applied afterwards, in the page, where no test reaches.
- **Smallest cure.** In `home-dock.ts:89` hand `true` for every link that came from `pressOf` (it is the status card's press, and the card moves all of them); `own: false` stays for a way out only. One row: a cell with a draw owed, through the page's `at` with `shown` holding `teeTimes`, ends at `/foursomes?round=<id>`. To make that row possible, lift `at` out of the page into `home-dock.ts` (pure, takes `shown` and `previewMode`).

### M2. Two walks choose their branch from the page and never say which they took, and no unit row presses Publish in the Dock

- **Where.** `e2e/home-one-press.spec.ts:86-95`; `e2e/launch-reads-setup.spec.ts:407-410`; `src/lib/__tests__/home-dock.test.tsx` (whole file).
- **How it goes wrong.**
  1. `home-one-press`: if the fixture's machine answers "publishing is the job, refused", the test returns at line 94. It never presses Publish and never opens a box, and still passes under the title "Publish opens its box from the Dock". Planted fault 55 (`{box && null}`) and fault 53 then cannot go red.
  2. `launch-reads-setup`, the assistant: the Dock's line "Only an Organizer can publish to players." is asserted only if the job happens to be an unrefused publish. Otherwise nothing is asked of the Dock for an assistant.
  3. The design's U6 ("Publish outlined while refused opens the box with `data-box-stopped`, `data-box-way-out` and no Publish button") is not in `home-dock.test.tsx`: no row there presses Publish, and its `facts()` hands `box: null`. So the chain Dock, `usePublishPress`, `LaunchConfirm`, the look's `stopped` is held by the browser alone, on a branch nobody pinned.
- **Smallest cure.** After the first cloud run shows which state each fixture is in, pin it: `await expect(job).toHaveAttribute("data-home-job", "<the key seen>")` and the refused mark, as a CONTROL, in both specs; keep the other branch only if a second fixture reaches it. Add the U6 row: under the provider with `box: { lines: [], stopped: { says: "zz …", wayOut: { says: "Open Entries", href: "/registration" } } }`, press the outlined Publish, await the load, expect `data-box-stopped`, `a[data-box-way-out]` and no Publish button.

## 3. LOW (may wait; where each belongs is said)

| # | File:line | What | Cure | When |
|---|---|---|---|---|
| L1 | `dashboard/page.tsx:994`, `HomeCard.tsx:98` | A member is handed `false` as the card's children, and `children !== null` draws an empty `.h-body` | `homeJob && isStaff ? <HomeJob … /> : null` | H2 if the file is open for M1, else H4 |
| L2 | `dashboard/page.tsx:865` | `role: "admin"` for a link an assistant is now drawn. Harmless today (every job move names both roles, and the admin-only doors are shut to her) | pass `session.viewRole` | with M1 |
| L3 | `LifecycleBar.tsx:629` with `:292-296` | Arriving with `?job=publish` (a row of "Your other events") opens the card's OWN Publish box on the new Home: today's look, "Cancel", no ruled lines, a second mount. It publishes correctly | the arrival calls the Dock's press through the provider | H4, when the boxes leave the card |
| L4 | `dashboard/page.tsx:831` against `layout.tsx:299-302` | Whether the box is handed is written twice. If they ever differ, `HomeDock.tsx:30` drops Publish silently and the card keeps `r-docked` over an empty Dock | one function both ask, or the provider's answer | H4 |
| L5 | `home-dock.ts:83` | The way out is `job.wayOut`, not the frame's `on.wayOut` (design section 6). The frame drops a way out to the screen it is on (`now-press.ts:73`); no job has one to `/dashboard` today | take `on.wayOut` | H4 |
| L6 | `NowPress.tsx:36-41` | If the look's part fails to load, `orNeedsSignal` hands back "needs signal" AS the box (`LazyPanel.tsx:42`), inside a dialog that did load, and `if (!got)` never asks again. Today's dialog has the same no-retry | a failed look falls back to today's box (`Box: null`) | H4 |
| L7 | `home-sheet.ts:176-180` | On a phone the Dock is `column-reverse`: the eye reads filled, Publish, See entries; Tab reaches them the other way round. Accepted for the box in review 2; say so for the Dock too | UI/UX Lead's ruling | H5 walk |
| L8 | `home-sheet.ts:176-197` | Three stacked presses (two outlined and a filled, or beside the create) plus a line is about 200 px stuck above the tabs at 320 by 568. Not seen on a screen | the walk; perhaps a row of two | H5 walk |
| L9 | `LifecycleBar.tsx:368-396` | What is left of the card has no heading: "More actions" or Reopen in an unnamed box, and a card with only the mismatch sentence keeps an empty first row. The one-answer walk no longer reads it (`e2e/one-answer.ts:30-31` says so) | a mark (`data-status-left`) and a name | H4 |
| L10 | `e2e/one-answer.ts:224-227` | Refused, the judge accepts NO filled press at all, so a lost way out is not a finding in the walk (the unit row `home-dock.test.ts:58-70` accepts none too: `?? "link"`) | where `job.wayOut` exists, require one filled press | H4 |
| L11 | `publish-lines.ts:65-66`, `publish-line-facts.ts:32` | "No tee times yet", "No rounds yet", "Not chosen yet" are typed again here; the screens type their own (`foursomes/page.tsx:787`, `dashboard/page.tsx:337`, `launch-check.ts:192`). `pathOf` is written three times (`home-dock.ts:41`, `now-press.ts:21`, `publish-lines.ts:112`) | the screens import the constants | the one-rule sweep |
| L12 | `services/publish-lines.ts:38-39` | Under the switch every console screen of an Organizer's draft awaits `bestBallSheetFacts` round by round (three reads for each Best Ball round, none for others) | `Promise.all`; a line in `e2e/read-budgets.ts` at the switch-on | H7 |

## 4. What was asked, and what I found

**Can the Dock and the status card disagree, or a press be lost?** Both ask `pressOf(job, machine, endEarly, false)` with the same job, the same machine (`statusCardOf` passes `nextAction` through, `tournament-status.ts:1831`) and the same `endEarlyOf`. Walked by reading: draft, refused, a wait, an interrupt, ready, published, live, a round to close, every round closed, final, complete, archived, assistant, member. One disagreement: M1. Otherwise:
- "Make results final": `finalPress` (`LifecycleBar.tsx:313`) and the rule's `final` (`home-dock.ts:93-95`) are true together, in one render. The boxes and the server's refusal card stand outside `cardLeft` (`:556`, `:601`), so a refusal after the press is still said when no card is left.
- Reopen stays on the card (`reopenHere`); the Dock has none.
- A member: no job, no Dock, no status card.
- Archived: no Dock; the job card says the archive's sentence.

**Doors.** No file under `src/app/actions`, `src/app/api` or `prisma` is in the range. No check moved. Detail in the private note.

**A late answer, a double press, a failed press.** The Dock's `final` calls the card's own `pressMove`, so its guards are today's. A press before the card has left its hand does nothing and throws nothing (held by a row). L6 is the one fault of this kind.

**Review 2's list in this range.** Present by reading: T1 (`BoxLook.tsx:52`), T2 (`publish-lines.ts:121-131`), T3 (`:169`), T4 (`publish-line-facts.ts:56-62`), T5 (`publish-lines.ts:138`), S1 and S2 (`BoxLook.tsx:62,73,77-81`), S4 (`box-sheet.ts:149-152`), S5 (`BoxLook.tsx:192-197,261`), S6 (`BoxLook.tsx:96-103`), M6 `jobRefused`, the three words. S3 and S7 were for later and are not here. Not rechecked beyond that.

**The fault list (55).** Faults 11 and 25 change nothing a person could see (`!enabled && jobRefused(job)` is `jobRefused(job)`); they go red only because a test reads the source. That is a sweep refusing a second copy, which is legitimate, but neither proves a behaviour. Faults 53 and 55 depend on M2's branch.

**The re-aimed specs.** Thirteen were re-aimed. The others that still read the old card (`lifecycle-menu`, `lifecycle-stepper`, `preview-walk-on-a-phone`, `publish-to-players`, `secretary-run-day`, `rounds-locked-once`, `a-failed-press-keeps-the-screen`, `expect-tournament-says.ts`, `end-early.ts`) open the plain `/dashboard`, where the old Home still stands: they hold now and all change at the switch-on. `results-ready-on-whats-next` reopens through `pressReopen`, which opens the plain dashboard too.

## 5. Not checked

- No run, no screen, no weight figure, no type check. The Dock at 320, its margins, and whether Playwright counts the `display: contents` wrapper visible (`shellLaunch()`).
- The test bodies beyond `home-dock.test.ts:1-110`, `home-dock.test.tsx` and `the-status-card-on-the-new-home.test.tsx`; `publish-lines.test.ts`, `the-boxes-take-a-look.test.tsx` and `launch-is-mounted-once.test.tsx` were not opened.
- `termsFor`, `allowanceFace` and `acrossRounds` (golf words: the Golf Pro's).
- Whether the redesigned Rounds & formats still draws a "Generate pairings" control. M1 stands either way: the status card sends her to Tee times & draw and the Dock does not.
- `setEventStatus` itself (not in the range).

# Testing TourneyHQ

How the app is tested, how much testing a change needs, and how the tests are kept true as the
app grows. The rules here are Ajay's; the machinery is in `scripts/qa/`.

> "I care more about functionality and operationality of the app that is the meat. anything
> surrounding it like documentations should not fail the app … I can understand if making any
> process flow or navigational thing impacting functionality may require thorough testing."
>
> "you should be building these permanent test script which covers all aspects of the app and use
> it whenever we make any change in the app. Keep it updated whenever we add any functionality."
>
> "make the testing efficient." — Ajay, 2026-10-13

Who decides: the QA lead decides what a round covers and what counts as a finding. The golf
professional and the tournament manager decide whether what a screen shows is right golf and right
operations — against the Rules, not against what the app did last week. The designer decides
whether it can be read and used.

## The four commands

| Command | What it answers | When |
|---|---|---|
| `npm run qa:changed` | What did this change touch, and how much testing does that need? | First, on every finished change. Quote it in the pull request. It also names a new e2e spec missing from `specs-by-area.mjs` or `spec-durations.json` ("UNPLACED SPEC" / "NO TIMING"). |
| `npm run qa:round -- <NAME>` | Is this app sound, all over? | Before function or core changes reach production. |
| `npm run qa:status` | How many clean rounds does this app have? | Whenever somebody asks. Never answer from memory. |
| The **Round** workflow on GitHub | The same round, its parts side by side, in under an hour | The normal way to run a whole round. |
| `node scripts/qa/burn-in.mjs` | Do the tests this change adds or touches pass every time, not most times? | Before a round is spent on them. See "What a round costs" below. |
| The **Breaks** workflow on GitHub | Does each new test go red when the app is broken the way it is meant to catch? | With every change that adds a test. See "Proving a test by breaking the app". |
| `npm run mutation` | Would the unit tests notice the foundation being broken, module by module? | The nightly round runs the arithmetic core with the ratchet on (the `mutation` layer); by hand after adding tests to a core module. See "How strong are the tests". |
| `node scripts/qa/retro.mjs --write` | What did the last rounds cost, whose failures were they, and which layers found anything? | When deciding to change the testing. See "The retro". |
| `node scripts/qa/put-back-account.mjs` | What must the club hold after these presses, when a score went over an entered match? Worked out from the presses alone, in every short history. | When a save of a match changes. The unit test walks the short version; `an-entry-comes-back.audit.test.ts` presses a sample on the real screen and rows. |
| `node scripts/qa/quarantine.mjs` | Is every quarantined test sound and in date? | Before adding to `e2e/quarantine.json`; the nightly runs it. |

`ci.yml` is not on this list because nobody runs it: it runs itself on every push, on one browser,
and answers "did this change break something that was working". A round is a different question.
Since 2026-11-04 its browser legs are shards (all three viewports in three, cut by measured time),
and its `e2e-cover` job (`scripts/qa/shards-cover.mjs`) fails `verify` unless the shards together
ran every test of every project — see `docs/claude/playwright-runs.md`.
Since 2026-11-12 the browser-test bundle is built ONCE (job `e2e-build`, `NEXT_DIST_DIR=.next-e2e`, stamped with
the commit in `BUILT_FROM`) and every shard downloads it as an artifact instead of building its own;
`E2E_PREBUILT=1` makes `playwright.config.ts` start `next start` on it after `scripts/ci/check-prebuilt.mjs` has refused a
missing build or another commit's. The job graph: `unit` · `build` (smoke) · `e2e-build` → eight `e2e` shards →
`e2e-cover`; `verify` needs all of them.
Nor are the **Nightly round**, the **Weekly round**, the hourly **Deploy** and the **Production
canary**: they run themselves on main (see "Rounds, nights and weeks" and "Deploys").

**Since 2026-10-23 the pipeline is the testing panel's** — rounds by tier, a nightly and a weekly,
the deploy gate and freeze, infrastructure that is "did not run", a quarantine, and three new checks.
The decision and its reasons are in `docs/testing-panel-2026-10-23.md`.

## How much testing a change needs

Decided by **what the change touches**, read off its files by `npm run qa:changed` — never by how
small the change is or what it is called. The first rule that matches a file decides it
(`TIER_RULES` in `scripts/qa/layers.mjs`); a file no rule knows is treated as core.

| Tier | What it is | Before production |
|---|---|---|
| **Tests and tooling** | `e2e/`, `scripts/qa/`, workflows, test files | The tests it changes, run. Nothing ships to anybody. The panel's row is "No round — CI only" (`docs/testing-panel-2026-10-23.md`, section A), with ONE exception (B170, 30 Nov 2026): a change to the shared e2e rig — a non-spec helper in `e2e/`, anything in `e2e/console/` or `e2e/scenarios/`, or `playwright.config.ts` (`isSharedE2eRig`) — is **one full round**, three countries, no wait for the nightly, because the pull request's own run is Chromium only and runs no scenario. Spec edits, `.github/`, `scripts/qa`, JSON and unit tests stay at no round. |
| **Words and documents** | The guide, the player's Help, `docs/`, `CLAUDE.md` | Its own tests and CI. No round. |
| **The front door** | The landing page, FAQ, privacy, terms | The landing specs on three sizes, and CI. No round: its stylesheet cannot reach an app screen. |
| **Function in one area** | How a form reads what is typed, one action, one flow, one screen | A browser test for it, proven by breaking the code; CI; and **one round** (`round/<name>-1`) on the commit that will be production, before it merges. When every file is in ONE area of `scripts/qa/specs-by-area.mjs` that round is **targeted**. Since 2026-11-01 every function commit, targeted or full, then waits for a clean nightly before production — see "Targeted rounds". |
| **Core and shared** | Scoring, handicaps, money, draws and brackets, sign-in and access, the database, the shells and stylesheets every screen stands on, the build | Batch it, and **one round that visits all six countries** on the commit that will be production, before it merges. It then reaches production only once **the nightly round** on main, on that commit or a later one containing it, is clean — the deploy job holds it until then. |
| *Money or handicap arithmetic* (core) | `ARITHMETIC` in `layers.mjs` | **Three rounds**, all six countries, for now — until property-based tests and the nightly mutation ratchet are on main (`ARITHMETIC_KEEPS_THREE_ROUNDS`). And the nightly, as core. |

`npm run qa:changed` prints the exact rounds: the branches to push, the countries, whether the
console crawl is in them and which file asked for it, and whether the nightly gates production. The
Round workflow reads the same plan off the pushed branch, so push the branches it names and nothing
else. The crawl is in a change's round when it touches what a secretary types or picks (a console
screen or action, or a component or rule named for entry, handicaps, tees, scores, courses, members,
flights, formats and the like — `crawlNeeded`) and for every core change; otherwise the nightly runs it.

Three consecutive clean rounds is also the bar before go-live, whatever has changed.

**The count belongs to the app, not to the commit.** `scripts/qa/app-id.mjs` fingerprints every
file that is function or core. A commit that rewords the guide or recolours the front door has the
same fingerprint, so the count on it stands. Any change to a function or core file is a different
app, and its count starts at nothing.

**A rename touches two paths.** Every planner reads a diff through `scripts/qa/changed-paths.mjs`
(`--name-status -M`), which names a moved file's old path as well as its new one: a file moved out
of `src/app/` into `docs/` is still an app change. A second hand-rolled `--name-only` diff in
`scripts/qa` is refused by `changed-paths-one-reader.test.ts`.

## What a round is

`npm run qa:round -- --list` prints it from the source. Each layer says who it stands for, what is
really run, and what it cannot see — so a row in the report is never read as more than it is.

| Asked for | Layer | What is really run |
|---|---|---|
| Laptop, phone, Android | **The whole suite** | Chromium at 1280 wide, as a Pixel 5, and at 320 wide: every spec, every screen opened as each kind of person, every control operated and read back, every server action called by a stranger |
| Anybody typing into a box | **Every text box** | `e2e/every-text-box.spec.ts`: every text box on every console and player screen of every seeded tournament given empty, over-long, bad and good input, saved the way its screen saves, reloaded and read back, and put back as it was. Three shares, one machine each (`TEXT_PARTS`) |
| Nearly every visitor | **With the animation on** | The front door's specs with the page's motion left on. Every other layer asks for reduced motion, which almost nobody has set; a test about how a page looks at rest has to wait for rest |
| A club in another time zone | **Somewhere else** | Every screen again with the browser and the club on another calendar day from the server |
| US members and organizers | **An American club** | Every screen with the club in Indiana: dollars, the month first, American golf words |
| International | **Abroad** (three a round, or all six) | Every screen with the club in India, Japan, Australia, South Africa, Ireland — and a Scottish club read from a German browser. A function change's round visits three; a core change's round and the nightly visit all six |
| Tablet (Android) | **An Android tablet** | Chromium as a Galaxy Tab, upright and on its side, touch |
| Chrome, Edge | **As installed** | The real Chrome and the real Edge, not the test build |
| iOS | **An iPhone**, **Safari**, **An iPad** | WebKit — Safari's engine — as an iPhone 13, an iPhone SE, a Mac, and an iPad upright and on its side |
| Firefox | **Firefox** | The standing suite on Firefox at three sizes |
| Security, from outside | In **the whole suite** | `security.spec`: the headers every answer is sent in; that no screen opens signed out and nothing of a club comes back instead; that a "go on to" address cannot be another site; that no secret is in the scripts a browser downloads; that a name, a title, a club's colour and a notice are text wherever they are drawn; that another site cannot act as you; that a wrong address never shows the inside of the app. With `every-action-vs-a-stranger`, which calls every server action as the wrong person |
| Dependencies, known holes | `node scripts/qa/dependencies.mjs` | High or critical advisories in the production tree fail it (unless accepted in `known-vulnerabilities.json`); moderate ones are WARNED by name (`WARN moderate: name (title)`) after the verdict and never fail it |
| Security, known holes | **Known holes in the libraries** | npm's advisory database, asked about everything a deployment installs. High or critical is a finding |
| Security, in the repository | Every push | `no-secret-is-committed.test.ts`: no tracked file carries a key, a token or an address with a password in it |
| Search engines, shared links | In **the whole suite** | `seo.spec`: each public page's title, description, one heading, language and its own canonical address; the share card and its picture; structured data that parses; a sitemap that lists exactly the public pages; and every private screen telling crawlers to keep out |
| People who cannot see it or use a mouse | In **the whole suite** | `a11y.spec`: axe, against WCAG 2.1 A and AA, on every public page, every organizer screen and every player screen |
| A weak signal | In **the whole suite** | `weight.spec`: what a phone downloads for the screens people open most, held to a budget (kept per platform: a build made on Windows hints no font, so GitHub's figure is the one production matches); `fonts.spec`, every font file a screen downloads is one it draws with; `slow-page.spec`, which delivers pages slowly on purpose; and `slow-signal-scoring.spec`, which holds every save back and scores ahead of them; `honest-card.spec`, which holds a round-code player's saves back and cuts their signal, and asks of each hole whether "On your phone", "Sent" and "Not sent" are true — within 100 ms of the tap, and read back from the database; `round-code-on-3g.spec`, which times a round code on slow 3G from a cold `/play` — Continue pressable the moment the box is drawn, the whole flow for a quick thumb and at a human pace, and two seconds from a confirmed name to a pad that takes a score; `round-code-keeps-a-group.spec`, the cup's wrong card pressed the new way — the code, the match as one group, the one confirmation, a hole to side B by its team's name, and the public board crediting side B; and `round-code-before-the-script.spec`, a press made before the script held on the page and taken up when it lands, the plain form posts with JavaScript off or a script that never comes, and the icon sprite sent once a page rather than twice; and, for the doors into a group (2026-11-05), `round-code-doors.spec` (a sign's group link opens the one confirmation and skips the list, a fragment that is not a group's is refused; a phone is offered the group it kept last time in the next round, and nothing when that group has changed), `round-code-share.spec` (Share hands the domain's message to `navigator.share`, or copies it as "Copy message") and `play-board.spec` (`/play/board` for a code holder under all three visibility settings, while `/live` stays a 404 for a board that is not public) |
| The app doing its job | **Twelve tournaments, played** | Twelve tournaments (eleven of 110–120 invented players, and one ordinary Saturday medal of 24 walked from Publish to the results shown), entered, drawn, scored, cut, ranked and paid through the screens, with the results checked against the Rules of Golf and of Handicapping |

On one machine that is about six hours. On GitHub the same layers are cut into about thirty parts
(`partsFor` in `layers.mjs`), each with a machine and a database of its own and all drawing one
build, so a round takes as long as its slowest part.

### Rounds, nights and weeks

Not every layer runs in every round (the panel, 2026-10-23). Each layer says when (`when` in
`layers.mjs`; `npm run qa:round -- --list --schedule=pr` prints a schedule's layers):

| | Runs | Layers |
|---|---|---|
| **A change's round** (`pr`) | when a change pushes `round/<name>-N` | the whole suite (Chromium at its three sizes), somewhere else, the American club, abroad, the iPhone, Safari (Mac and iPhone SE), the twelve tournaments — and the console crawl when the change touches input screens |
| **The nightly** | scheduled 02:17 UTC on main (`nightly.yml`) — but GitHub starts a scheduled run when it has room, and the last eight (to 31 Oct) started **07:30–08:15 UTC** | every `pr` layer, all six countries, the console crawl in full, **plus the other browsers: the iPad, Firefox at three sizes, Chrome as installed**, the Android tablet, the libraries' holes and the quarantine's dates. When clean, it deploys what it cleared |
| **The weekly** | Sunday 03:00 UTC (`weekly.yml`) | Edge as installed (and Chrome as installed again), the front door with its animation on |

**Which browser runs where (the browser split, testing panel, 1 Nov 2026).** Core browsers per
change; the rest nightly; Edge weekly. The thinking: the engines that most players and organizers
use (Chromium, and Safari's engine on a phone and a Mac) are where a change can break something
a club sees, so those gate a merge; Firefox, the iPad and installed Chrome find different faults
rarely and are the same code at other widths, so they are seen every night, and a clean nightly
is what lets a core or function change reach production (the deploy gate counts them: they are
layers of the Nightly round's verdict). Nothing was dropped; `qa-pipeline.test.ts` holds that the
three schedules together run every browser that ran before.

| Browser | A change's round | Nightly | Weekly |
|---|---|---|---|
| Chromium: desktop, phone, small phone (the whole suite) | yes | yes | |
| iPhone (WebKit) | yes | yes | |
| Safari: Mac and iPhone SE | yes | yes | |
| iPad (WebKit) | | yes | |
| Firefox: desktop, phone, small phone | | yes | |
| Android tablet | | yes | |
| Chrome as installed | | yes | yes |
| Edge as installed | | | yes |

**After launch**, Firefox's small phone and Edge move into a change's round.

`npm run qa:round` on one machine still runs every layer (`--schedule=all`) unless told otherwise.

### Targeted rounds

Decided by the QA & Test Lead with the testing panel on 2026-11-01, on evidence: of eleven recent
NOT CLEAN rounds, eight failed in the area the change touched — two of those seen only by the
screen-wide sweeps — three outside it with none shown to be caused by the change, and one was the
machine. So a change of **function in one area** gets a round cut to that area, and the full suite
is left to the nightly, which already runs every night.

**When a round is targeted** (`targetFor` in `layers.mjs`, from `scripts/qa/specs-by-area.mjs`):
only when EVERY changed file is plainly inside ONE area — a function file an area names, an e2e spec
that area lists, a unit test, or words. Anything else gives today's full round, exactly as before:
core, a shared component no area names, money or handicap arithmetic (still three rounds), `prisma/`,
`.github/`, `scripts/qa/`, an e2e helper or fixture, package files, the front door, two areas at
once, or a file nobody names. `npm run qa:changed` says which, and which file made it full. *Run
workflow* with `target: full` forces a full round.

**What a targeted round runs.** Every layer that runs the whole suite (the suite at three sizes, the
iPhone, Firefox at three sizes) runs instead **the area's specs plus the always-on set**, at the same
sizes, one part per size (no `--shard`: a shard of a short list can hold only tests that skip at that
size). The always-on set, whatever the area (`ALWAYS_ON`):

- the every-screen walk (`everything.spec`) — the smoke set in a browser; CI's `smoke:all` still
  runs on the pull request as on every push;
- the console crawl (`every-control.spec`, its four shares) — always, whatever `crawlNeeded` says;
- every text box (the `text-boxes` layer, three shares);
- every action against a stranger (`every-action-vs-a-stranger.spec`);
- accessibility (`a11y.spec`) and fonts (`fonts.spec`);
- layout and legibility (`layout`, `legible`, `nothing-is-covered`, `touch`);
- the built redesign screens (X1, in `console-sweep.spec`: every `builtScreenPaths()` path at 320 and 393 px on both grounds, held to axe serious/critical, text contrast, the 13px type floor and 44px touch targets, as a ratchet on `e2e/built-screen-checks-known.json`; the measurements are `e2e/screen-checks.ts`, shared with `legible` and `touch`);
- the console sweep (`console-sweep.spec`, and the same walk as an assistant, `console-sweep-assistant.spec`), on Chromium's small phone only;
- the reach check, held to `reach-baseline.json` for the area's own action files (the rest is
  printed, not held — most actions are not meant to be reached in a targeted round).

Kept exactly as in any change's round: somewhere else, the American club, the walks abroad, and
Safari's and the iPad's screen layers. The scenarios are the area's own (a bracket change plays the
matchplay knockout; a Rounds-screen change plays all twelve); an area with none plays none.
**Countries:** all six when the area's specs read days, times or zones (`dateSensitive` — brackets, print kit,
rounds, registration, tee sheet, reports, the player app), otherwise the three that round's number
picks, as any function round.

**Its verdict says so**, first thing: "TARGETED round: <area> — <n> specs + the always-on set; the
full suite runs in the nightly", and the plan job's summary says the same. A targeted CLEAN is not
evidence about any spec outside the area and the always-on set.

**What stays full**: every core change's round, every money or handicap change's three, the nightly
and the weekly (never targeted — `layersFor` refuses it), and any function change that is not
plainly in one area.

**The nightly is the full net, and the gate holds for it.** EVERY commit that changes function —
its round targeted or full — does not deploy until a clean nightly contains it, exactly as a core
commit (`nightlyWait` in `deploy-rules.mjs`). The gate reads only the TIER of each commit's files and
never asks the manifest: asked at the deploying commit, a later manifest edit (or turning targeting
off) would otherwise re-read a held targeted commit as "full" and let it through unseen (the
Operations/Reliability Lead's review of #982). It fails closed: a git command that fails stops the
gate (exit 1, the deploy is red, nothing ships), and a commit whose files cannot be read waits. With
the nightly starting around 08:00 UTC, a function change merged in the day usually reaches production
the next morning.

**The urgent path for a held fix during a live event:** run **`nightly.yml`** by hand (*Run
workflow* on the Nightly round) on `main` once the fix is merged. Only a clean NIGHTLY round releases
a held commit — a clean full `round/…` on that commit does not, because the gate reads Nightly runs
only. *Override freeze* overrides the freeze and nothing else.

**A scheduled nightly never repeats a commit (B75, 17 Nov).** Its first job (`scripts/qa/nightly-dedupe.mjs`) skips a SCHEDULED run when another Nightly run on the same head sha finished successfully or is queued or running: the summary says "Nightly: skipped — <run id> already covers <sha>", no round starts, no `Round / Verdict` is posted and nothing deploys. A hand-started (dispatched) run is never skipped; a sha whose only nightlies failed or were cancelled runs again.

**The cap on parts at a time is counted at plan time, by ROUNDS** (`round-cap.mjs`, since 12 Dec 2026):
every round in flight together (Round, Nightly round, Weekly round) shares 26 of the account's 40
machines, so the cap is floor(26 / rounds), at least 6 and at most 20: one round 20, two 13, three 8.
The 14 left (12 until 25 Dec 2026, when CI's phone and desktop tests went to four parts each) are one CI run and the deploy, so they do not wait behind three rounds; a round that
starts beside one that took more is a little over until the first ends. Three pushed together on
one commit are counted as three (the plan job waits up to 30 seconds for their runs). The suites
are cut finer (`SHARDS`) and the matrix is listed longest first. Watch the deploy job's queue time
by the panel's rule in `docs/release-strategy.md` step 9.

**The manifest only lists what belongs to one area.** Every file an area names is imported by nothing
outside that area's own paths (`outsideImporters`, swept over the whole manifest by
`qa-framework.test.ts`). The first sweep (2026-11-01) moved about forty shared files out — among them
`lib/owner.ts` (now core: the sign-in gate reads it), `services/messaging.ts`, `services/waitlist.ts`,
`CommentaryFeed.tsx`, `services/event-report.ts` and `bracket-visibility.ts` — so a change to any of
them gets a full round.

**The two-week measurement** (from the first targeted round): for each targeted round, did the next
nightly find something it did not, in its area or anywhere it could have reached? Each `retro.json`
records the round's `target`. **Revert to full rounds** (`targetFor` returning full for every
change is one line) if a leak reaches production, if two or more leaks are found by the nightly in
the two weeks, or if held deploys average more than 24 hours.

**Keeping the manifest true.** Every spec in `e2e/` is in an area, in `ALWAYS_ON`, or in `FULL_ONLY`;
every path and spec it names exists; an area whose specs read dates is `dateSensitive`
(`qa-framework.test.ts`). A new spec is a line there; a new screen of an area is a line in its
`paths`, or its changes get full rounds — the safe mistake.

### Does end-to-end cover everything? Not yet — and the gap has a number

Asked twice by Ajay on 2026-10-12, and the answer he is owed each time is the measured one, not
"the suite is large".

| | Covered by a browser test |
|---|---|
| Every screen opens, as organizer, member and signed out, on every seeded tournament | Yes — the lists are read from the app, so a new screen is included unasked |
| Every dropdown, choice and tick-box is changed, saved and read back | Yes |
| Every screen on the organizer's menu, setting up and live, at 320 wide: no sideways scroll, every greyed control says why (on the control, or in a sentence within 96px; an idle save button and a pager at one end of its run are their own reason), one primary button to a row or card | Yes, as a RATCHET, since 2026-11-11 — `e2e/console-sweep.spec.ts` (J51). The screens are read from the menu (`navForRole`), so a new one is swept unasked. Today's violations are `e2e/console-sweep-known.json`, which may only shrink: a new one fails, and a fixed one fails until its line is deleted; the failing run prints the whole file ready to paste. Chromium at 320 only. It does not see a screen this medal's menu leaves out (Teams, Bracket, Team cup, This week), anything behind a press other than a tab, or the stages after live. The rules themselves are held without a browser by `console-sweep-rules.test.ts`, and the screens fixed for the first day's 24 findings by `a-greyed-control-says-why.test.tsx` (a control shut by a screen's lock points at the banner's words with `aria-describedby={SCOPE_LOCK_REASON_ID}`; the distance was not widened). **Also as an ASSISTANT** (`e2e/console-sweep-assistant.spec.ts`, the role `assistant`: an `Account` on the tournament, no seat in the club, signed in with `signedInNow`): the same medal, stages and rules over `navForRole("assistant")`, which drops Tournament details, Staff & helpers, Club settings and Tournaments; it is where a control shut by the ROLE (not by a lock) must still say why. Its known lines are in the same file with `assistant-` in front of the stage (`assistant-live /grouping :: …`), each walk held to its own (`knownFor`), and the list started empty (the first CI run prints the lines to paste). It cannot see a flight's tees select (drawn only where tees are set by flight and the field is drawn), nor the screens the role has no menu entry for |
| **Every form control changed by a test** | **Measured, since 2026-11-11, not yet whole.** `node scripts/e2e-coverage.mjs` prints "form controls changed by a test: N of M" and names, by screen, each control no test changed. It replaces "382 of 711", which no script re-reads: the console crawl's count of dropdowns, choices and tick-boxes (2026-10-13) plus the text boxes counted in the code (2026-10-10). The text-box crawl (#923) prints its own count in every round. M is the console sweep's inventory, so it is the organizer's menu screens at 320px (setting up and live, one medal) and at 1280px (setting up, that medal and one knockout), and no more; and "changed" is not "saved and read back". See "Form controls changed by a test" below |
| Every action is tried by the wrong person and refused | Yes |
| Whole tournaments played from entry to payout | Yes — twelve |
| **Every action done by the RIGHT person, with the result checked** | **No.** 36 of 263 on 2026-10-10; 127 of 272 in the first clean round (2026-10-13, commit `77d59567`), with 17 more performed by specs written after it. Every round re-measures it and names each action nothing performs |
| Every text box given good, bad, empty and over-long input | Yes, since 2026-10-21 — the **Every text box** layer (`e2e/every-text-box.spec.ts`). A box that appears only after a press the crawl does not make (a dialog, a second step), and a box behind a button that sends, deletes or spends an allowance, are not tried; each share lists them by name |
| Every figure a club can TYPE, in every language it can choose | Amounts, handicaps and course ratings: yes, since 2026-10-13 (`figures-are-read-in-every-language.test.ts`). Any other decimal somebody types: only once it goes through `minorUnitsFrom` or `decimalPoint` |

**What writing a spec per flow has found.** Ten flows were written in the two nights to
2026-10-13, and six of them found at least one fault on the first run — eight faults in all,
each of which every other layer had passed:
a pin that could not be cleared, commentary nobody but the committee could read, four screens
dating things by the server's day, a negative prize left standing in its box, "take 5.00" with no
currency, a stake read as a hundred times what a German club typed, a side bet started for
nothing a head, and a withdrawal whose confirmation was wiped before it could be read. That rate
has not fallen yet. So the reach figure is not a formality: the actions nothing performs are
where the next faults are, and a clean round says nothing about them.

**And it did not fall the next morning.** Four more areas were used in a browser for the first
time on 2026-10-13, and three held faults that were live: a club could only ever have one season,
and a second season wore the first one's rules; members who missed a cut were described as
entries with no roster record; the course editor refused a wrong card in a sentence that was not
on the screen; and one tap on a radio changed somebody's role at the club. The fourth, the
honours board, was right — and the test written for it was wrong about it, which is the other
thing a spec per flow finds.

**Two of those were one fault, and the round now looks for it everywhere.** A refusal printed at
the top of a long screen, under a press made at the bottom, is a button that appears to do
nothing. Every page of every browser test watches for words that look like a refusal, appearing
within four seconds of a press, with none of them on the screen (`watchRefusals` in
`e2e/coverage.ts`); `scripts/e2e-coverage.mjs` lists them beside the reach. It is a list to read,
not a count to fail on: an entry marked "red" was recognised by its colour alone, and a kitty
that is short is red too.

**Form controls changed by a test** (2026-11-11). The board's "form controls tested: 382 of 711"
added the console crawl's dropdown count (2026-10-13) to the text boxes counted in the code
(2026-10-10), and no script re-reads that sum. This is a figure a script prints, from two instruments:

- **The inventory (M).** The console sweep (`e2e/console-sweep.spec.ts`) writes down every form
  control drawn on each screen and section it measures: `input`, `select`, `textarea`, and anything
  with the role `combobox`, `switch`, `checkbox` or `radio`. A control is its screen's address plus
  `role "accessible name"`, with the fixture's invented names, figures, days and ids taken out the
  way the sweep's known list takes them out (`controlSignature` in `e2e/form-controls.ts`). Forty
  score boxes of one name on one screen are one control. It goes to
  `.e2e/coverage/form-controls-inventory-<pid>.txt`.
- **The changes (N).** Every browser context of every spec (`e2e/coverage.ts`, the one fixture every
  spec imports) hears a control being changed: `fill`, `selectOption`, `check`, `uncheck`,
  `setInputFiles`, typing, and a click on a radio, tick-box or switch. It writes
  `C <screen> | <what it was left as> | <control>` to the ledger, once a worker for each control.
  What it was left as is only what the browser can say honestly: `filled`, `empty`, `refused` (the
  browser's own check, `validity.valid`), `on`, `off`, or `pressed` for a switch that is not a
  native box. There is no "good, bad, long": the text-box crawl judges that, by trying each.

`scripts/qa/form-controls.mjs` joins them and `node scripts/e2e-coverage.mjs` prints the figure,
the controls no test changed by screen, and puts both in `--json` (`formControls`).
`--form-controls --ledger=<folder>` prints it alone and needs no build.

**What the figure is not**, and the line itself says the first of these every time it is printed:

- M is the organizer's menu screens at 320px, at two stages (setting up, live), for one medal, and
  at 1280px (`e2e/form-controls-reach.spec.ts`, Chromium desktop) setting up, for that medal and for
  one knockout. A control that only another format (a cup, a league), a later stage, a dialog, a folded panel, the
  player's app or a public page shows is not in M. The report counts the changes on those screens
  that matched nothing the sweep saw, so the size of that gap is printed, not guessed.
- A control greyed or read-only at both stages is left out of M and counted beside it.
- CHANGED is not "every choice made, saved and read back". One option of a dropdown chosen once
  counts the dropdown. Saved-and-read-back is the console crawl's and the text-box crawl's claim,
  for the controls they reach.
- The inventory knows its own fixture's names and writes `<name>` for them; a spec with another
  fixture has other names. So `<name>` in an inventory signature matches any words, which can
  count "Remove <name>" as changed by a press on another "Remove …" on the same screen.
- A custom dropdown whose options are pressed, not typed, is heard only when typed into.
- No inventory in the ledger (the sweep runs on Chromium's small phone only) prints NOT MEASURED,
  never 0 of 0.

**Every round states it.** `scripts/qa/merge.mjs` writes `**Form controls:** form controls changed by a test: N of M …` into the round's `summary.md` (from the `formControls` the reach carries), or says it was not measured. `e2e/important-controls-are-changed.spec.ts` changes, with its effect read, controls the first report named as untouched: the 9/18-hole choice, two side-game stakes, the scoring picker and a selection.

**Where to read it.** On a pull request: the `End-to-end shards cover the suite` job, step
"Form controls changed by a test", and that job's summary; each shard hands in its ledger and the
job adds them up. That is the pull request's suite on Chromium at three sizes. A round also runs
the console crawl, which changes far more, so a round's `reach.json` (in its `verdict` artifact,
under `formControls`) is the fuller figure; say which run a figure came from. The sweep's own log
line, `[form-controls] inventory: …`, gives M alone, in the small phone's shard. It is a measure,
not a gate: nothing fails on it until a floor is decided. Its controls: `form-controls-measure.test.ts`
(the signature, the join and the words, without a browser) and `e2e/form-controls.spec.ts` (a page
of its own with one box changed; the ledger must hold exactly that one).

**Roughly thirteen actions cannot be performed here at all**, because they call a paid service
that a test must not reach: reading a card from a photograph (3), drafting words with the AI
(`draftMessage`, `suggestCommentary`, `suggestSetup`, `applySetupProposal`), Stripe
(`startCheckout`, `openBillingPortal`), a text to a whole club (`broadcastToScope`,
`broadcastWithText`) and push (`savePushSubscription`, `removePushSubscription`). They are refused
to the wrong person by the every-action sweep and held by database tests; "done by the right
person in a browser" will stay short of the whole by that many.

The fifth row is the work: a spec per flow, until the named list is empty. The figure is on the
testing board and in every round's verdict, and it is never quoted from memory — the ledger only
means anything against the build it was recorded on (`scripts/e2e-coverage.mjs` says so when the
two do not match).

**What no layer covers, and the report says so every time:** a real phone or tablet in a hand; the
App Store and Google Play builds (an iPhone here is Safari's engine with an iPhone's screen, on a
Linux machine); Safari and Firefox on a Mac or on Windows; push notifications on Safari's engine.
Those are checked by a person with the device.

## Running a round

**On GitHub — the normal way.** Push the branches `npm run qa:changed` names: `round/<anything>-1`
(and `-2`, `-3` when it says three; with three countries, the number decides which three). The plan
job reads the changed files against main and decides the countries and the crawl itself. Or use *Run
workflow* on the **Round** workflow and give the plan by hand. The verdict and the table are the
run's summary, and the summary says which kind of round it was and what it leaves to the nightly or
the weekly.

**Watching it: one reader, never a loop.** `node scripts/qa/reader.mjs --watch <sha>` asks GitHub once
every ten minutes and writes `.qa/reader.txt` in the main checkout; everybody else, every agent
included, reads that file. Nobody runs `gh run watch` or polls: in the week of 2026-10-28 watchers
hit GitHub's burst limit and called a round with 4 of its 36 parts done "finished". The reader
says "finished" only when the Verdict job finished with every planned part done, says "unknown —
re-ask" when GitHub would not answer (and then reads the run's public page), and the Verdict job
posts the verdict on the commit it tested as the `round-verdict` status, so one read of a commit
answers "what did the round say". The ruleset does not require that status.
Each reading asks for the recent runs AND, once per asked head, that head's own runs
(`actions/runs?head_sha=<full sha>`, a short sha expanded with `git rev-parse`), merged by run id: on
18 Dec 2026 about forty newer runs pushed a round off the recent list and the watch ended with
two jobs still running. A head GitHub will not answer for, or a sha that cannot be expanded, makes the
reading REFUSED, and a refused reading keeps the watch waiting.
**A round is clean by that verdict, never by its workflow run's conclusion** (a run can conclude
success with a NOT CLEAN or missing verdict): `scripts/qa/round-verdict.mjs` is the one reader, it
counts a verdict only on the exact commit it was posted on, and
`round-verdict-is-the-only-reader.test.ts` refuses a second one (B99).

**A round the machine did not finish is re-run, not read.** When a verdict is INCOMPLETE, the
**Round waiter** workflow re-runs its failed jobs — exactly the parts the machine stopped — up to
the third attempt. Nothing else is re-run: NOT CLEAN is a finding.

**Reading what a part found.** The verdict lists every finding a part printed, not only the line
saying it failed — each of the text-box crawl's, by share. Each machine's own files are an artifact
named `part-<id>`, and inside it every file of the part's own is named by the part
(`.qa/rounds/<tag>/text-boxes-2of3.log`, `…-kept/` with the crawl's ledger of every try,
`summary-text-boxes-2of3.md`), so two parts fetched into one folder do not overwrite each other
(`partFile` in `layers.mjs`; until 2026-10-21 three shares wrote one `text-boxes.log`). Fetch
them one artifact to a folder with a short path: `gh run download <run> -n part-<id> -D <dir>`.

**Reading what a part found.** The verdict lists every finding a part printed, not only the line
saying it failed — each of the text-box crawl's, by share. Each machine's own files are an artifact
named `part-<id>`, and inside it every file of the part's own is named by the part
(`.qa/rounds/<tag>/text-boxes-2of3.log`, `…-kept/` with the crawl's ledger of every try,
`summary-text-boxes-2of3.md`), so two parts fetched into one folder do not overwrite each other
(`partFile` in `layers.mjs`; until 2026-10-21 three shares wrote one `text-boxes.log`). Fetch
them one artifact to a folder with a short path: `gh run download <run> -n part-<id> -D <dir>`.

**On one machine** — for one layer, or when a part needs looking at:

```bash
npm run qa:round -- T1 --build --only=suite          # database suite, fresh build, one layer
npm run qa:round -- T1 --only=scenarios --scenario=c # one tournament
npm run qa:round -- T1 --only=tablet-android
```

It refuses to start with uncommitted changes, or on a build made from a different app. Never two
at once on one machine. No edits to `src`, `e2e` or `scripts` while one runs, and no other build.

**Recording it.** `npm run qa:status -- --record <NAME>` writes a round's verdict into
`docs/qa-ledger.json`, which is committed. `npm run qa:status` then says how many consecutive
clean, all-over rounds the app that is checked out has. That file is the answer to "where are we
with testing" — with the commit, the reach and what was left out beside every count.

## What makes a round not clean

Any one of these, in any layer:

- a test that failed, was flaky, or did not run;
- a run that exited badly, or in which nothing passed (it tested nothing);
- a tournament that stopped part-way;
- a hydration mismatch recorded on any page, whether or not a test was looking at it;
- a server action no screen test calls that `scripts/qa/reach-baseline.json` does not already
  list — something added to the app without a test, or a test that was lost.

A layer that was left out or could not run makes a round **clean, but not all over**. It is said
that way and never rounded up. (A layer the KIND of round leaves to the nightly or the weekly is not
"left out": the summary names it, and where it runs.)

**INCOMPLETE — re-run** is the fourth verdict: no finding, but a part the MACHINE never ran — the
runner lost, its container or database image refused, the dependencies or the throwaway database not
set up, the build not downloaded, the browser not installed, a registry not reached
(`scripts/qa/infra.mjs`, which says why only those). A planned part that wrote no result is the
machine's unless its tests had begun and failed: that one is read by a person.
It is evidence about nothing, so it is neither clean nor not clean, `qa:status` will not record it,
and the waiter re-runs it. A crashed browser, a timed-out test and a server that would not start
are NOT the machine: each has been the app before.

**A quarantined test still runs and does not count.** Zero retries stays. `e2e/quarantine.json`
lists tests known to be wrong about themselves — spec, test, owner, reason, an expiry at most 30
days out. The round reports each in a section of its own; an entry past its date quarantines nothing
and fails the nightly's check. It starts empty, and adding to it is a decision written in the pull
request, with the failing log beside it.

**A known-red spec** (not the quarantine, which is for tests wrong about themselves) is one right about a build that is not finished: it asserts the whole walk, collects its findings, and counts only the FINDINGS as the expected red (`KNOWN_RED` in the spec; a crash, a missing element or a short walk still fails, and zero findings fails too). Owner: the Test Engineer. Delete the flag when the slices it waits for merge; it expires on its `KNOWN_RED_UNTIL` day. Known-red specs today: none. In the two one-answer specs (`e2e/one-answer-every-state.spec.ts`, a medal, and `e2e/one-answer-families.spec.ts`, a knockout, a league and a team cup) What's next lists the OTHER events, never the open one (#954), so the open event's answer is the track's Now, the home's head, the status card and the primary button, and a What's next line for it is a finding.

**Rows written ahead of their fix** (20 Dec 2026, the lost scores) are named one by one in `src/lib/__tests__/parked-rows.json`, each under the piece of work it waits for; `parked-rows.ts` gives each piece an owner and a date. They run every time: red is expected, and the day one passes the run goes red on it, so its name is taken out of the list and it is a row like any other. A row deleted or renamed turns the run red as well. Only a race, which can go either way, is skipped. In the browser the same is said with `test.fail(true, PART_2)` just before the line that fails, so a walk that breaks earlier is still red.

### What a finding costs

"Not clean" means *a finding*, not *the app failed*. Every finding is written down with what a
user would have seen, and then it is one of two things:

- **It touches function** — a wrong score, wrong money, wrong access, lost data, a flow that cannot
  be finished, a screen that cannot be used on a device people hold. It is fixed, the fix is a
  change like any other (so it has a tier), and the count restarts on the new app.
- **It is surroundings** — a word, a document, a picture on the front door, a cosmetic fault on one
  screen. It is fixed and that screen is re-tested. The fix does not change the app's fingerprint
  unless it has to touch a function or core file, so the count stands.

The second kind must not be used to wave through the first. If there is doubt about which it is,
it is the first.

## What a round costs, and how it is kept short

Ajay, 2026-10-13: "how can we reduce the testing time without impacting the testing
efficiencies". Measured that day on a clean round (35 parts):

| | |
|---|---|
| Machine time for one round | 445 minutes |
| Wall clock for one round | 74 minutes |
| Its longest part | 62 minutes: the laptop suite's first shard, which held the console crawl |
| Its next longest part | 34 minutes |
| A part's longest wait for a machine | 21 minutes, with three rounds pushed together |
| Rounds that week which stopped on a test's own mistake | 2 of the last 7; none of the 7 stopped on the app |

So three things, in order of what they save. None of them removes a test.

1. **A round is not spent on a test's own mistakes.** A test that is wrong about timing passes
   most of the time, so one run of it proves little. Before a round, `node scripts/qa/burn-in.mjs`
   runs every spec the change adds or touches five times at laptop and phone size, and each must
   pass every time. A round that stops on a new test costs that round and the one that confirms
   the fix: two hours, against the ten minutes this takes.
2. **A round takes as long as its slowest part, so no part is twice the others.** The console
   crawl is one test and `--shard` cannot cut a test, so it is cut by SCREEN into four parts
   (`E2E_CRAWL_PART`, `CRAWL_PARTS` in `layers.mjs`); the merge adds the four counts and holds the
   total to the crawl's own minimum. When a part grows past about thirty minutes, cut it the same
   way rather than waiting on it. The text-box crawl (2026-10-21) was built cut: it is one test per
   share, so `--shard` splits it exactly, into `TEXT_PARTS` parts of its own layer.
3. **Nothing is run twice for no reason.** The every-push checks do not run on a `round/**`
   branch: a round is a push of a commit that already has its pull request's checks.

**Measured again the same evening, with all three in and forty machines** (Ajay upgraded the
account; `round/league-1`, 39 parts):

| | |
|---|---|
| Wall clock for one round | 39 minutes, for the same checks and eight more |
| The build and the database suite every part waits for | 6 minutes (since 2026-11-12 the database suite is a job of its own, beside the build, so parts wait for the build alone: about 3 minutes; the verdict still reads the suite's result and a red one makes the round NOT CLEAN) |
| Its longest part | 33 minutes: Firefox at laptop size |
| Its next longest | Firefox phone 30, the iPhone 30, the iPad 27, Chrome 24, the Android tablet 23, Firefox small phone 22, Safari 21 |
| A share of the console crawl, which had been 62 | 16 minutes |
| Everything in the standing suite itself | 16 to 19 minutes a part |

So the limit had moved, as rule 2 says it will: to the other browsers, each still running a whole
suite on one machine. Ajay, that evening: "the test round you promised me was 35 mins. why its
taking so long?" Those eight parts are cut in two by `--shard` (`SHARDS` in `layers.mjs`), which
puts the longest part at about seventeen minutes and a round at about twenty-five. **When a round
is slower than it was said to be, measure the parts before explaining it**: the first answer that
came to mind that evening was the queue, and the queue was nought.

**Update 10 Dec 2026:** Firefox at laptop size grew from 52 to 62 minutes over five nightlies and its
second share stopped on time at its 60-minute limit (nightly G113-1: 426 passed, 0 failed, 3 did not
run). It is now cut in THREE (`"firefox:desktop": 3` in `SHARDS`); every other part stays at two.
Firefox phone (49 and 51 minutes wall) and small phone (36 and 41) are the next to watch.

4. **A deliberate break is proven on a machine of its own, not one after another on a desk.**
   A browser test is only worth its green if the app, broken, turns it red, and that takes a
   build per break. Eighteen of them run one at a time on the machine the app is written on took
   eighty-five minutes and held its working tree the whole time. `breaks.yml` runs them on
   GitHub, a few to a machine: push the list to a `breaks/**` branch (see "Proving a test by breaking the app").

What decides the time of THREE rounds pushed together is machine time over the machines the
account may use at once: about 1,400 minutes over forty is 35 minutes of queue-free running, so
three rounds together finish in a little over the time of one and a half.

**What is not on the list, deliberately:** fewer browsers, a shorter crawl, or re-running a failed
part until it passes. Each of those is where a fault this suite found was found. (Fewer rounds for a
core change WAS decided on 2026-10-23 — one round of all six countries and the nightly before
production, with three kept for money and handicap arithmetic until the instruments that look along
those axes exist. Nothing stopped being tested; the layers that left a change's round run every
night or every week. See `docs/testing-panel-2026-10-23.md`.) And a part the MACHINE did not run is
re-run, which is not re-running a failure: it never got as far as a test.

## Deploys: the gate and the freeze

`deploy.yml` is the only way into production (called by `ci.yml` after `verify`, by the nightly
after a clean round, hourly, and by hand). It deploys a commit when `verify` is green on it, every
core commit since the last deploy — and, since 2026-11-01, every function commit, its round targeted
or full — is in a clean nightly round, and no club is in its freeze — a
tournament on today in the club's own time, or Saturday and Sunday 05:00–14:00 in any club's zone.
**That is the rule once accounts are live (Ajay, 2026-11-06).** Until 20 Nov 2026 (`FREEZE_RESUMES`,
00:00 in UTC+14) the freeze is off altogether; from then while sign-ins are held, only a pilot club
(somebody on `SIGNIN_ALLOW_EMAILS` is its staff) playing today freezes, and weekend mornings do not.
The reason the gate prints says which rule applied (`deployWindowFor` in `src/lib/domain/deploy-window.ts`).
The app answers the freeze itself (`/api/deploy-window`, `{ frozen, reason }` only), because the
runner may not hold production's database credentials. A held deploy is green and says why; the
hourly run picks it up. *Override freeze* on *Run workflow* is for emergencies and overrides the
freeze only — a core fix that cannot wait runs the Nightly round by hand.

Two more read-only watchers: the **Production canary** every hour (the public doors and one public
board; a failed run is GitHub's email to whoever last changed its schedule), and the shotgun load
test (`scripts/load/README.md`: 144 players and 300 phones, against a preview with a
production-sized database — never production). The load rehearsal's seeder (`scripts/load/seed-guard.mjs`) refuses any database that is not this machine's own, or a preview copy the caller names; see `scripts/load/README.md`.

## The retro

`node scripts/qa/retro.mjs --last=20 --write` is how the testing is refined from evidence rather
than memory (Ajay's standing order: "keep learning and refining the testing approach and keep making
it efficient"). Every round's verdict job writes `retro.json` beside its verdict — wall-clock and
runner-minutes, parts, each failure classed **app / test / infrastructure**, assertion failures per
layer, flaky and quarantined counts — and the retro reads the last N back from GitHub with time to
merge per pull request, runner-minutes per round, the infrastructure share of failures, which layers
found real defects and which found nothing (candidates to move to the nightly or the weekly — for the
panel to decide), and the mutation score once `mutation-baseline.json` exists. It writes
`docs/testing-retro.md`; commit that when it is used to argue a change.

## Proving a test by breaking the app

A test is only worth its green if the app, broken, turns it red. Every change that adds a test
breaks the code it covers, watches the test fail, and puts the code back (`CLAUDE.md`, "Prove a
new test can fail"). For a browser test that is a build per break, so it is not done on a desk:

1. Commit the work. A break is judged against that commit, and is undone with `git checkout`.
2. Write the list: a JSON array, one entry a break. `scripts/qa/breaks.mjs` says what an entry
   holds: the file, the one line to change and what to change it to, and the tests that should
   notice (a browser spec, unit tests, database tests).
3. `node scripts/qa/breaks.mjs --check <list>` says whether every break would apply, before any
   machine is spent. Then, on a branch named `breaks/<anything>`, on top of that commit, commit the list as
   `qa-breaks.json` at the root, and push. The **Breaks** workflow cuts the list into batches, one
   machine and one database each. The branch is thrown away afterwards; the list is never merged.
4. Read the verdict, which names every break in the list. A job is GREEN when a test went red for
   every break in it, so a red job holds a break the tests missed; its summary says which.

**Several breaks share a machine, and none is lost or helped by it** (18 Dec 2026; a machine for each
break spent over half its time being made ready). A batch holds at most eight breaks of unit and
database tests, or three once a browser test is among them, in list order; a spec file run whole that
takes over five minutes has a machine to itself. They are applied ONE AT A TIME. Before each later
one the leftover processes are stopped, every uncommitted file and build folder is deleted, the
database is replaced by a copy taken at the start, and then `git status` and the row count of every
table are checked against the start: a break that cannot have a clean machine is DID NOT RUN, with the
reason. Only the type checker's cache is kept, because its answer is worked from each file's
contents. A break has 12 minutes (35 when it is alone). One that hangs or stops the tool is DID NOT
RUN and the next still has its turn. A break that repeats an earlier one exactly, the same edit and
the same tests, is run once and reported under both names ("same as break 3"). The verdict is red
unless every break in the list was reported, under its own name, and CAUGHT.
`node scripts/qa/breaks.mjs --plan qa-breaks.json` shows the batches and runs nothing.
`--run-batch` refuses to run anywhere but GitHub, because it deletes uncommitted files.

| Result | What it means |
|---|---|
| CAUGHT | A test the break names failed, and the row says WHY: each failed test with the first line of its own error ("name: AssertionError: expected 1 to be 2"), so a red can be read for being the fault itself. The same tests PASS with nothing broken, which the run checks first on a machine of its own (job 0). If they do not, the verdict says NOTHING PROVEN: a break "caught" by a test that was already red proves nothing, and the first browser list this workflow was given did exactly that. |
| NOT CAUGHT | They all passed. Either the tests cannot see that fault, or the break changes nothing anybody would notice. Work out which and write it in the pull request; do not assume. |
| NOT APPLIED | The line was not found exactly once, so nothing was broken. Never read this as "not caught". |
| DOES NOT COMPILE | The type checker refused the break, so nothing ran. Rewrite the break. |
| DID NOT RUN | A browser test's build or server failed, or the type checker itself stopped (out of memory, 13 Dec 2026), or it ran out of time, or a unit or database run crashed, timed out, ran out of memory or could not reach its database (every failed test's error says so, or no test is named at all: the machine's red, never a catch and never a miss), or the machine could not be put back as it started, or its machine stopped before its turn: the detail says which, and it is never a pass. Run it again. A break that leaves a variable unused fails the build's lint: keep it used (`x * 0`, `x && ""`). |

One break on a desk, to see it work before pushing a list: `node scripts/qa/breaks.mjs --run=1
qa-breaks.json`. Quote the count in the pull request, with every break that was not caught explained.

## How strong are the tests: properties and mutation

Ajay, 2026-10-23: "I need the foundation / backbone of the app really strong and tested." Two
instruments answer a question a green suite cannot — not "did the tests pass" but "would they have
noticed".

**Property tests** (`src/lib/domain/__tests__/properties-*.test.ts`, fast-check). Each states a
Rule — of Handicapping, of Golf, of a side game, of money — and checks it over thousands of
generated cases against the same Rule worked a second way, in whole numbers, in
`properties-reference.ts`: a Course Handicap as an exact fraction over 1130, strokes handed out one
at a time from stroke index 1, a match walked hole by hole the way a referee walks the card. Fixed
seeds, so a run is the same run on every machine. **A failure fast-check shrinks is pinned as an
ordinary test** beside the property (the first one found a margin no match can finish on —
"6&3" — accepted and stored as 5&4). When you change a rule they cover, run them; when you add a
rule, add its property, worked by a route the code does not take.

**Mutation testing** (`npm run mutation`, Stryker, `stryker.config.mjs`). It breaks the foundation
one small change at a time — a `<` made `<=`, a `+ 1` made `- 1`, a condition made `true` — in the
modules that hold a rule (handicap, strokes by stroke index, a card's points and to-par, a match,
ranking and countback, the cut, the draw, money, a round's allowance, the club's dates) and runs
the unit suite against each. A change no test notices SURVIVED. The score per module is the share
that were noticed.

| Command | What it does |
|---|---|
| `npm run mutation` | the whole set; hours on one machine (incremental: a second run re-tests only what changed) |
| `npm run mutation -- --mutate src/lib/domain/money.ts` | one module, minutes (two or more: ONE comma-separated value, `--mutate a.ts,b.ts`; repeating `--mutate` does not mutate both) |
| `npm run mutation -- --report-only` | the scores of the last run, from `reports/mutation/mutation.json` |
| `npm run mutation -- --scope=arithmetic` | the arithmetic core only (`ARITHMETIC_CORE` in `scripts/qa/mutation-ratchet.mjs`) — what the nightly runs |
| `node scripts/qa/mutation-part.mjs --part=team` | one of the night's parts (`MUTATION_PARTS` in the same file): breaks its pieces and prints their counts; it judges nothing, because a piece may be a third of a module |
| `npm run mutation -- --ratchet` | the same, and FAILS if any module in scope is more than one caught mutant below `mutation-baseline.json` (one below holds, and is named) |
| `npm run mutation -- --write-baseline` | RAISE the floors of the modules in scope to this run's scores — after the tests that earned them. A floor is never lowered by the script: a lower score is said and the old floor kept |

It is **not in `ci.yml`**: a run is too long for every push. It is a NIGHTLY RATCHET (since
2026-10-31, backlog A7): the nightly round's `mutation` layer runs what
`node scripts/mutation.mjs --scope=arithmetic --ratchet --quiet --concurrency 4` runs, in parts — handicap, a
round's allowance and figure, strokes by stroke index, a side's strokes, the split to the cent,
skins and the skins split — and the score of each module may rise and may never fall below its
floor. A fall is one finding per module in the verdict; the score line is printed under the reach
(`**Mutation score:**`) and kept in the round's `retro.json`. Stryker's incremental file is kept
between nights (`round.yml`'s cache), so a night re-tests only the mutants whose code or covering
tests changed, and every plain timeout (below). `gameNets`, the sink every side game's money passes through, reads the database and
is out of the unit suite's reach: the audit suite holds it. The rest of the foundation is still run
by hand (`npm run mutation`). The floors started at the first measured score per module
(2026-10-23, `docs/foundation-pass-2026-10-23.md`). The unit suite runs whole under it except three
files that cannot run in Stryker's sandbox, listed with their reasons in `vitest.mutation.config.ts`.

**The night runs in seven parts and is judged once** (23 Dec 2026). On one machine the core had grown to
2,547 mutants and two to three hours, and it was the last part of the round to finish every night. Each part
(`MUTATION_PARTS`) breaks its own pieces: whole modules, or a share of `round-allowance.ts`, which is a third
of the time by itself and is cut at two of its functions (`MODULE_CUTS`). A part only COUNTS. The verdict job
adds the pieces of each module together and holds the module to its one floor, with its one mutant of slack
(`judgeParts`), and prints one score line, as one machine did. A module whose every piece was not counted,
once, has no verdict, and the round is INCOMPLETE. Each part keeps its own incremental file under its own
name, and its report is the artifact `report-mutation-<part>`.

- **A module added to `ARITHMETIC_CORE`** goes in a part in the same commit; `mutation-ratchet.test.ts` is red
  until it does, and is red if it is in two.
- **A cut is the name of an exported function**, never a line number: Stryker silently leaves out a mutant that
  lies across the edge of its range. Rename that function and the part stops and says so
  (`the-mutation-parts-are-cut-between-functions.test.ts` says it first, on the pull request).
- **To try the parts on GitHub without a whole nightly**: run the Round workflow by hand on the branch with
  schedule `nightly` and `only` set to `mutation`. Its verdict is INCOMPLETE by design; read its score line.

**What makes a night long is not how many mutants it tries.** A mutant in code that runs as a file loads is
tried against the WHOLE unit suite, and when nothing catches it the timer cuts it off after 8 to 14 minutes of
one core: a plain timeout. There were 37 on 23 Dec 2026, every one of that kind, and they are tried again every
night (`withoutPlainTimeouts`, since 15 Dec; a mutant whose tests crashed as well, since 25 Dec): on 20 Dec, 2,477 of 2,513 results were remembered and the other 36
took two hours. The night's own extra run (below) leaves them alone. A test that catches one, or a line of code that cannot be broken that way, takes about ten
minutes off a part for good.

**A mutant whose test process died is asked once more, in the same night** (25 Dec 2026, the QA Director's ruling).
Prisma's engine takes a test process down with it at least once every night (SIGABRT: 17 times in seven nights of
main). Stryker tries that mutant a second time by itself; when both tries die it is left `RuntimeError`, which is no
answer, and the night was red on it twice in those seven. So after its run a part takes ONLY those mutants out of the
saved results and runs Stryker once more (`scripts/qa/mutation-crashes.mjs`). A mutant still without an answer is RED,
as before; no plain timeout is tried again in that run; there is at most one, and none when more than 3 mutants were
lost, or when less than 40 minutes of the part's 115 are left. The part's log says every night how many test processes
died ("Test processes that died, first run: 3 (SIGABRT pid …)"), also when nothing was lost by it. The first run's own
Stryker log is kept in the same artifact, as `stryker-first-run.log`.

**A timeout counts as caught only when Stryker stopped an endless loop** (its "hit limit"). A
timeout because the tests merely ran slowly depends on the machine's load, and counts as not
caught: on 2026-10-31 three equivalent mutants in `skins.ts` were timeouts in one run and survivors
in the next, and `skins.ts` read 96.77% one night and 91.94% the next with nothing changed. The
arithmetic core's floors were re-measured under this rule that day; the other modules' floors are
still the 2026-10-23 figures, counted the old way (every timeout caught), so re-measure them before
relying on `npm run mutation -- --ratchet` over the whole set.

**Measure a floor the ratchet's way, never by Stryker's own table** (2026-11-09). Stryker's
clear-text "% Mutation score" counts EVERY timeout as caught; the ratchet counts only a stopped
loop. On 9 Nov `money.ts`'s floor had been raised to 94.06 from Stryker's own figure (80 killed + 15
timeouts of 101); the nightly counted 87 of 101 and held production. Read the per-module line
`scripts/mutation.mjs` prints ("killed, or an endless loop stopped") — `npm run mutation -- --mutate
<module>` against the whole suite, not a narrowed test set — and write the floor from that.

**An endless loop the hit limit cannot see is caught at a deadline** (2026-11-09). Stryker's hit
limit counts passes over the MUTATED line, so a mutant in a list built before a loop (`settle`'s
debtors and creditors) makes the loop endless without ever tripping it, and ends as a plain
timeout: not caught. A test that would only ever hang on such a mutant goes in a `*.ends.test.ts`
file and makes its calls through `endsWithin` (`src/lib/__tests__/ends-within.ts`), which stops the
call at a deadline with `vm`'s timeout and FAILS the test. The mutation run sorts those files first
(`EndsFirstSequencer` in `vitest.mutation.config.ts`), because Stryker stops at the first failing
test and the deadline has to come before any other test walks into the same loop.
`mutation-ratchet.test.ts` holds the helper, the order, and the naming both ways.

**One mutant of slack per module** (2026-11-02). The nightly of 2 Nov held production on
`stroke.ts` at 207 of 271 caught against a floor of 208: one mutant killed on the build machine
was a plain timeout on the slower runner. So the floor is turned into the COUNT of mutants it asks
of the run's total (`floorCount`), and a module one caught mutant below it holds; two below fails.
A module on its slack is named at the end of the score line — "ON ITS ONE MUTANT OF SLACK:
stroke.ts (207 of 271 caught, floor 208)" — which is the line the verdict prints, so slack in use
is never silent. Read that module's survivors before the next one goes.

**Lowering a floor** is a hand edit of `mutation-baseline.json`, in a commit that says which
survivors were read and why they are not golf (an equivalent mutant, a word in an explanation).
`mutation-ratchet.test.ts` holds the ratchet itself: a drop of two mutants fails and of one holds
and is named (the boundary on the 2 Nov figures), an unmeasured module fails, a
module with no floor fails, and writing a baseline never lowers one.

**In a worktree whose `node_modules` is a junction** Stryker finds no `node_modules` to link into
its sandbox (it skips links), and `font-hosts.test.ts` fails the dry run. Make `node_modules` a real
folder of junctions, one per package, instead of one junction for the whole folder.

Read a survivor before writing a test for it. Some are EQUIVALENT — the change does nothing a
golfer could see (a `>=` that can only ever meet a strict case) — and a test written to kill one
asserts nothing about golf. A survivor in strokes by stroke index or in money is a real gap until
shown otherwise.

## Keeping it true when the app changes

A change is not finished until the tests know about it. What to add, by what was added:

| You added | Add |
|---|---|
| A screen | Nothing for the walk or the layout sweep — they read the screens from the filesystem. Its guide and Help lines (`CLAUDE.md`, "Help and docs travel with the change"). |
| A redesigned screen | Its page object in `e2e/console/<screen>.ts`, its `SCREENS_BUILT` line in `e2e/console/index.ts` (the 320px console sweep then walks it at its building address, unedited), and a `@redesign` describe in each spec it ports. A page that varies by a redesigned screen asks `screensShownFor(session)`, never `mergesShown(`. |
| A phone-folded part of a redesigned screen | The kit's `SectionFold` (`src/components/setup/`), opened in a spec by the page object's opener, which calls `openFold(line)`; the control is found inside the section. Its `@redesign` describe must press something that writes and reload or `goto` after (`redesign-specs-press.test.ts`). The guide's words for the screen go in its own file `src/lib/guide/redesign/<screen>.ts`; the registry is not edited. |
| An action, a form, a flow | A spec in `e2e/` that **does** it as the person who would, and reads the result back. Prove it can fail: break the code, watch it go red, put it back. Until it exists the next round reports the action as *no screen test calls it* — a finding, not a note. A new server action also gets its line in `newSince` in `scripts/qa/known-actions.json` (`"app/actions/<file>.ts:<name>": "e2e/<spec>.spec.ts"`, put at its SORTED place by key, never appended at the end, so two PRs adding different actions do not conflict; the same test refuses an unsorted file): the unit job's `every-new-action-has-a-spec.test.ts` is red until it does, so a forgotten spec costs six minutes, not a round. |
| A format, a draw, a cut, a money rule | A scenario in `e2e/scenarios/`, or a phase in one: a tournament of that kind played by a full field, with a check against the Rules rather than against the app. List it in `SCENARIOS`. And the cell in `src/lib/__tests__/matrix.test.ts`. And its property in `src/lib/domain/__tests__/properties-*.test.ts`, worked by a route the code does not take — and for a money rule, its row in `SIDE_GAME_PAYS` (when its amount may be reported) and a case worked by hand in `side-games-by-their-own-rules.test.ts`. |
| A country, a currency, a language | A language's dates are the app's own: add its tag to `TAGS` in `scripts/build-date-words.mjs`, run it, **read the new line by eye** (it is what a club will see), and only then offer it in `LOCALES` — `date-words.test.ts` refuses a tag the picker offers and the table does not hold. The row in `LOCALES` / `CURRENCIES` is then swept by `formats-agree`. A place for the seeded club is a line in `scripts/seed-club.mjs` and in `ABROAD`. A country gets its typed NAME in `country.ts`, and is checked against the week, paper, distance, register and handicap-body tables. A language whose own calendar is not the Gregorian one (Thailand's Buddhist era) is read under a tag that asks for Gregorian and Latin digits (`READ_AS` in the builder), kept under the tag a club holds; read bare, the builder's proof refuses it. `e2e/intl-lines-in-club-settings.spec.ts` picks each line and its currency on Club settings and reads the date and amount examples back. |
| A date or a time on a screen | Nothing new: write it with `formatDay` / `formatDayAt` / `formatMonthDayAt` / `formatDayRange` / `formatClock` / `shortDate`. A screen that asks the platform to word one itself is refused by `date-words.test.ts`, because two browsers word it two ways. |
| A box with no Save button | `onKeyDown={leaveOnEnter}` above its `onBlur` (`src/lib/leave-on-enter.ts`), so Enter keeps what was typed. `saves-on-leave-saves-on-enter.test.ts` finds every box that acts when it is left and holds it to that, or to a stated reason. |
| A sentence that says no | Print it beside the press it answers, with `role="alert"` and brought into view (words that say another screen changed the figure are information, `role="status"`; `<RefusalLine>` tells them apart): draw it with `<RefusalLine>` (and ask `useAction().refusedAt(place)` on a screen with several places to press), never in one line at the top of a long screen. The spec that provokes it asserts `toBeInViewport()` as well as `toBeVisible()`; the round lists any refusal that appeared off the screen. |
| A national handicap body, or a word about one | Its row in `HANDICAP_BODIES` (`src/lib/domain/handicap-body.ts`) with what its members' numbers are called, and its country in `defaultHandicapBody` — the body follows the club's COUNTRY, never a picker and never an American default. A line in the country table of `a-club-names-its-own-handicap-body.test.tsx`, and the place in `PLACES` in `e2e/handicap-body.spec.ts`, which reads Club settings, Members and Entries for it. A sentence that names the body takes it as an argument (`refuseHandByHand`, `handicapStanding`), never the word "GHIN". |
| A screen behind a plan | A spec that opens it on a club that HAS the plan. The seeded club is on Birdie; the e2e fixture's club is on none, so a spec there gives it a plan row for as long as it runs and takes it away again (`seasons.spec.ts`). |
| A figure a board prints (a net, a handicap, points, money) | A spec that works the figure out **for itself**, from the stored rows and the Rule, and holds the board to it — never by calling the app's own function, and never by accepting two answers. Use a field where a wrong method gives a different figure, and assert that it does (a control), or the check cannot fail. A golfer's index has a decimal place: a fixture of whole-number handicaps cannot tell rounding first from rounding last, which is how a stroke's error for one player in five sat under 11,800 green tests (`e2e/team-allowance.spec.ts`, `allowance-is-taken-of-the-exact-figure.test.ts`). |
| A figure a screen explains (a "why" opened by tapping it) | The sentence comes from `lib/domain/figure-working.ts`, from the same call or the same inputs as the figure, drawn by `FigureWhy` (or the card's working line). Its reader in `figure-reading.ts` takes the numbers out of the words, and `every-figure-explains-itself.test.tsx` holds them to the figure on the rendered screen and to the Rule; `e2e/every-figure-explains-itself.spec.ts` presses it in a browser. A screen that writes a Rule's citation for itself is refused by that test's sweep. |
| An allowance, a share, any percentage of a handicap | Take it with `playingHandicapFrom(exact, pct)`, of the figure BEFORE rounding (`CourseHandicaps.exact`, `resolveRoundHandicap().exact`, a side member's `handicapExact`). The sweep in `allowance-is-taken-of-the-exact-figure.test.ts` reads every caller and refuses the arithmetic written out by hand. |
| A block inside an answer or a page that shares the landing chrome | A rule for its class in `lib/landing/styles.ts` (`landing-answers-are-dressed.test.ts` refuses a class with none), and a look at it OPEN in a browser: `e2e/faq-blocks.spec.ts` measures the three the questions page has. |
| Anything in the seeded club (`scripts/seed-club.mjs`), or a control on a console screen | Before a round, the crawl, locally: `E2E_EVERYTHING=1 npx playwright test e2e/every-control.spec.ts e2e/everything.spec.ts --project=desktop`. The ordinary local run leaves it out because it takes most of an hour, and it is the one layer that reads every control on every seeded tournament. Putting the seeded club on a paid plan unlocked one tick-box, the crawl lost track of it, and a round of thirty-four parts was spent finding that out (2026-10-13). `E2E_ONLY_EVENT=<slug> E2E_ONLY_SCREEN=<name>` narrows it to one screen in a few minutes. |
| A printed document, or anything new on one | One renderer: a page kind in `services/print-kit.ts` (its data, sealed with `seal`, so the fingerprint covers what it prints) and its drawing in `components/print/PrintPages.tsx` — never a second print button on a screen. Its count, its page size and the QR on it in `e2e/print-kit.spec.ts` (a page per sheet in the PDF at A4 and Letter, nothing running off a page, every QR decoded, `paperRefusals` over every text); any stroke it prints in `print-kit-paper-equals-screen.audit.test.ts`, hole by hole against the score-entry screen. Decisions: `docs/print-kit-panel-2026-10-23.md`. |
| A text box | Nothing new: the text-box crawl finds it. Run its share locally before a round: `E2E_EVERYTHING=1 E2E_TEXT_BOXES=1 npx playwright test e2e/every-text-box.spec.ts --project=desktop` (add `--shard=k/6` for one share, `E2E_TEXT_SHARES=1` for the whole crawl as one test, `E2E_ONLY_SCREEN` / `E2E_ONLY_BOX` to narrow it, `E2E_TEXT_INVENTORY=1` to list the boxes without typing). Give the box a `maxLength` where the server keeps only so many characters, or the crawl reports it **cut silently**; say a refusal beside the press, or it reports **refused out of view**. Where the crawl reports a fault on a screen that is right, prove it from the screen and fix how it READS (`e2e/text-box-reading.ts`, with a case in `text-box-reading.test.ts`): ten of its first eleven findings were its own. |
| Anything on the front door | `await landingSettled(page)` before measuring or pressing: the page grows by thousands of pixels when its script starts (`e2e/landing-settled.ts`). |
| A kind of file nothing here names | A line in `TIER_RULES`. Until then it is treated as core, which is the safe mistake. |
| A new money or handicap rule file | Its path in `ARITHMETIC` (`layers.mjs`) while `ARITHMETIC_KEEPS_THREE_ROUNDS` is on; `qa-pipeline.test.ts` holds every listed file to existing and being core. |
| A reader a screen asks more than once | Remember it for the draw (React's `cache`, taking plain strings only), never between draws, and never inside a transaction: `a-transaction-reads-for-itself.test.ts` finds every `= cache(` by itself; a function standing in front of one is named in its list. How often a screen reads the database is counted on the test server by `e2e/reads-per-draw.spec.ts`, printed as `READS PER DRAW`, table by table, and held by the ceilings in `e2e/read-budgets.ts`: over a ceiling, and more than three under it, both fail. |
| A new input screen whose file name says nothing of input | A word in `CRAWL_WORDS`, or the console crawl will be left out of the rounds of changes to it. |
| A spec | Its line in `scripts/qa/specs-by-area.mjs`: the area it tests, `ALWAYS_ON`, or `FULL_ONLY`. `qa-framework.test.ts` is red until it is in one. |
| A format family, a stage a tournament can stand in, or a rule about what is shut and when (J13) | Three things are held at every stage: the STATUS, the LOCK and the one NEXT ACTION. The stage in that family's walk in `src/lib/domain/__tests__/tournament-status-by-family.test.ts` (the sweeps under the walks then ask it of every rule without a line more), and the same stage in the family's browser walk `e2e/status-<family>.spec.ts`: `expectTournamentSays` for the chip and the button on every panel, with its `lock` field (`"open"`, `"live"`, `"completed"`: what the banner on Rounds & formats says at that stage) on EVERY call, and `e2e/expect-tournament-locks.ts` for the rest of what is shut — `expectScopeLock` (a screen's banner: the scope, the reason, and the way out, which after launch is the committee correction and after completion is Reopen), `expectRoundDoors` (a round's format and holes: open until its first card, then shut with the sentence) and `expectTeesDoor` (its venue and tees on Score entry). Write the sentence out in the spec; never import it from the app. A walk that still stops short of a stage says so under "WHAT IT CANNOT SEE". Two cells have no lock banner to read and say what they read instead: a casual round (no Rounds & formats screen; `status-casual.spec.ts` asserts Score entry shows no lock) and a flighted knockout's draw (`status-knockout-flights.spec.ts` reads the Bracket screen's move control). |
| A way of putting somebody in the field, or a question asked of who an entry is (member or guest) | A spec in the **registration** area of `specs-by-area.mjs` that presses it as the organizer and reads `Player.standing` back. The two since 2026-11-07: `e2e/add-a-member-or-guest.spec.ts` (Add: a guest, a member without an email, a member with one) and `e2e/import-marks-member-or-guest.spec.ts` (the CSV preview and import, row by row). The roster rows behind them are held against real rows by `member-or-guest-is-stored.audit.test.ts`, where a guest with a member's name is never matched onto the member. |
| Something a guest's player link may do (J39/J40) | Its action on `GUEST_ACTIONS` (`domain/player-link.ts`; `a-guest-acts-only-through-its-list.test.ts` is red until it is), an abuse case in `a-guest-reaches-only-its-entry.audit.test.ts` (another entry's, event's and club's ids refused), and the step pressed by the guest in `e2e/a-guest-takes-full-part.spec.ts`, reached through `/p` and never a hand-made cookie. |
| A code a player types (a round code, a guest's player link code; after J39 PR 3B an entry code) | It goes through the one door, `openAnyCode` (`services/code-door.ts`), never a lookup of its own (`one-door-for-a-typed-code.test.ts` is red until it does); a shape in `codeShapeOf` with its row in `code-shape.test.ts`; a case in `one-code-door.audit.test.ts`; and a cell in `e2e/one-code-box.spec.ts` typed at each box. |
| A guest entering themselves on the sign-up link (J39/J40 PR 3B) | The press in `e2e/guest-enters-on-the-link.spec.ts` (the box ticked, the poster's code, Enter as a guest, the waiting screen, Approve with the figure, Decline, the typed code, New link, a closed link, the morning line); `e2e/guest-entry-approval.spec.ts` (a guest with a member's name: Approve: a different person and Decline: already entered; auto mode still waits; a gross-only event asks no figure) and `e2e/guest-entry-the-guests-path.spec.ts` (journey `guest-enters-by-poster`'s two presses; an empty name and a bad handicap refused in view; a lost answer, Try again, one entry); the Security Lead's conditions each by its file (`entry-code-is-redeemed-in-one-place`, `entry-code-failures-cost-the-same`, `registration-code-lifecycle`, `a-whole-field-enters-on-one-network`, `a-self-entered-guest-is-approved-as-a-guest`, `new-link-rotates-the-code`, `a-retry-returns-the-same-entry`, `a-typed-code-never-names-an-event`, `a-waiting-guest-is-never-public` (audit; and, in the browser at go-live, `e2e/live-shows-no-guests-at-go-live.spec.ts`, B97: the public board, the event page and the share picture, held then live, name and count no waiting guest), `the-guest-door-makes-no-sign-in`, `entry-code-lookup-has-one-caller`, `code-refusals-name-no-kind`, `guest-figure-payload`, `waiting-refresh`, `a-code-box-routes-by-shape` (unit)), each with a break-it seen red. |
| A guest in messages or notices (J39/J40 PR 2) | The press in `e2e/a-guest-in-messages.spec.ts` (the round post marked Guest, Message the organizer, Mute, the notices toggle asked of the server), with the browser's push machinery stubbed in the page and never in the app; the abuse cases in `a-guest-is-messaged-by-key.audit.test.ts`; a send in `a-guest-push-dies-with-its-link.audit.test.ts` or `round-moved-tells-the-field.audit.test.ts`, through the real `sendPushTo` with `web-push` stubbed. A who-key is never taken from a caller (`a-who-key-never-comes-from-the-caller.test.ts`). |
| A screen or component that belongs to one area | Its path in that area's `paths` in `specs-by-area.mjs`, so a change to it gets a targeted round; until then its changes get full rounds. |
| A layer, or a change to when one runs | Its `when` in `layersFor`, and the table in "Rounds, nights and weeks" — and the panel's say, recorded beside `docs/testing-panel-2026-10-23.md`. |

Three tests hold this page to the code (`src/lib/__tests__/qa-framework.test.ts`): every scenario
file is listed and every listed file exists; the parts of a round add up to exactly its layers;
and every file named as core exists — so a rename cannot quietly demote the scoring engine to
"function in one area".

`scripts/qa/reach-baseline.json` is the list of server actions no screen test calls yet. It may
only get shorter. Shortening it — writing the test that reaches one — is the most useful testing
work there is: a clean round says the paths walked behaved, and that list is the paths nobody
walked.

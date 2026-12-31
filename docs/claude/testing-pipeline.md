# testing-pipeline


## Moved from CLAUDE.md (20 Nov 2026): The testing pipeline

A round on GitHub is a push to `round/<name>-1` (`round.yml`: about thirty parts side by side).
Firefox will not start on this Windows machine at all — it is run there or not at all — and
its first run is where the dates above and `src/lib/leave-on-enter.ts` came from.

**SINCE 2026-10-23 THE PIPELINE IS THE TESTING PANEL'S** (`docs/testing-panel-2026-10-23.md`; the
manual is `docs/testing.md`). In one paragraph, so nobody acts on the old rules:

- **Rounds by tier**: tests, words and the front door need none; function in one area ONE —
  TARGETED (that area's specs + the always-on sweeps) when `scripts/qa/specs-by-area.mjs` places
  every file in one area; every function commit, targeted or full, then waits for the NIGHTLY; core
  ONE round that visits all six countries, and then it waits for the NIGHTLY before production;
  money or handicap arithmetic keeps THREE until property-based tests and the mutation ratchet are
  on main (`ARITHMETIC_KEEPS_THREE_ROUNDS` in `layers.mjs` is the switch). `npm run qa:changed`
  prints the exact branches; the Round workflow plans a pushed branch with the same function.
- **The nightly** (scheduled 02:17 UTC, but it has been starting 07:30–08:15 UTC; `nightly.yml`) runs every per-PR layer with all six countries, the
  console crawl in full, the Android tablet and the libraries' holes, and deploys what it cleared.
  **The weekly** (`weekly.yml`) runs Chrome, Edge and the front door's motion. A change's round
  runs the console crawl only when it touches input screens (`crawlNeeded`).
- **The machine is not the app**: a part the runner, the setup, the build download or the browser
  install stopped makes the verdict `INCOMPLETE — re-run`, never NOT CLEAN, and `round-waiter.yml`
  re-runs it. A crashed browser or a timed-out test is still a finding.
- **Zero retries stays**; `e2e/quarantine.json` (owner, reason, expiry) is the only way a red test
  does not count, and every entry is reported in every verdict.
- **`node scripts/qa/retro.mjs --write`** is the evidence for changing any of this.

A part stopped by its job's time limit is run again too, like one the machine stopped; a round stopped by hand is not.

**TWO SESSIONS ON ONE MACHINE SHARE ONE FIXTURE, AND A PLAYWRIGHT RUN IN EITHER WIPES THE
OTHER'S.** Every run seeds the e2e fixture at its start and tears it down at its end, under one
mark, in the one development database — whichever worktree it is started from. On 2026-10-13 a
second session's runs (nine of them between 01:25 and 02:08) deleted the rows this session's
specs were reading: two "caught" results in a break-the-app run were the fixture vanishing, not
the test working, and both read exactly like success. A wiped fixture produces FAILURES, so a
"caught" or a red result taken while another session was running is the suspect one. The rule
the two sessions settled, by message: before any Playwright run, one line to the other session
("fixture turn: starting, ~N min"), wait for "go", and say "done" when the teardown has finished.
Unit tests, a build into your own dist directory and a server on your own port collide with
nothing.

**A train holds up to eight PRs (QA ruling 5 Dec 2026; `MAX_MEMBERS` in `scripts/qa/train-rules.mjs`).**
`node scripts/qa/train.mjs build` writes the steps file, `train-<n>-steps.md` in the working directory (or the
path in `--steps-out=`), on a dry run and on a push alike: the base, each step's PR head, step commit and tree,
the tip, and the `TRAIN_OF` / `TRAIN_STEPS` lines `chain.sh` and `merge.sh` read.
With `--push` it starts the train's round in ALL SIX countries, whatever the changes are (QA ruling, 18 Dec 2026). A train
branch pushed by hand is planned from its files like any other, so with no core change in it that round visits three:
use *Run workflow* on it with countries `all`.

**A background round stopped with TaskStop is NOT stopped.** The shell dies and its children do
not: on 2026-10-13 a "stopped" round went on reseeding the club for hours under later trials,
which read as the app losing a sign-in mid-walk, and then started a build over the working
tree. After stopping one, list the processes (`Get-CimInstance Win32_Process` for `node.exe`
with `playwright`, `next` or `round.mjs` in the command line) and kill what is left.


**A part that hangs ends inside its job (B171-b, 1 Dec 2026).** Every round part has two limits, written
into the part by `limitsFor` in `scripts/qa/layers.mjs` from the slowest measured step of each part: Playwright
`--global-timeout` (passed by `round.mjs`; it interrupts the test in flight and names it in the log) and the
workflow step's `timeout-minutes` (`matrix.part.stepMinutes`, the backstop), both at least ten minutes under the
job's 100 (a mutation part 130) so the log, trace and ledger are uploaded. Raise one only with a new measurement
(`ci-e2e-matrix.test.ts` holds the order, as it does for ci.yml's shards).

**The Actions cache is 10 GB and the nightly's mutation memory lives in it (9 Dec 2026).** Measured 9 Dec: 10.4 GB
in 38 entries, 29 of them `codeql-dependencies-1-Linux-java-*` at about 321 MB each (9.3 GB), none of them ours.
They come from GitHub's CodeQL DEFAULT setup (no CodeQL workflow is in this repository; the run is the dynamic
`CodeQL` workflow), whose language list was read from the repository's `android/` and `ios/` folders and included
`java-kotlin` and `swift` beside `javascript-typescript` and `actions`. Each PR run saved one new java entry under a new
key. Remedy, applied 9 Dec on Ajay's ruling: default setup narrowed to `javascript-typescript` and `actions`
(`gh api -X PATCH repos/{owner}/{repo}/code-scanning/default-setup -f state=configured
-f 'languages[]=javascript-typescript' -f 'languages[]=actions'`), and the 30 `codeql-dependencies-1-Linux-java-*`
entries deleted (after: 11 entries, 0.68 GB). Stryker's `stryker-incremental-*` entry was
never missing for want of an `if:` — round.yml's save step is already `always()`; it is SKIPPED because
`hashFiles('reports/stryker-incremental.json')` is empty: Stryker writes that file only when a run finishes, and a
run cut off at the step limit (nightly 9 Dec 19:53, 2h) or failed in its dry run (9 Dec 14:46) writes nothing. The first
finished night saves it; GitHub evicts least-recently-used entries when the total passes 10 GB. With the java saves
stopped, the first finished night's Stryker entry should survive; if `java-kotlin` or `swift` returns to the
language list, so does the eviction.
Since 23 Dec 2026 there are seven entries a night, one for each part (`stryker-part-mutation-<part>-*`, about 4 MB
each), and the old single `stryker-incremental-*` is read only by a part that has none of its own. Measured that
day: 10.8 GB in 17 entries, 13 of them CodeQL's `codeql-overlay-base-database-*` at about 800 MB, one for each push
to main. No night from 13 to 23 Dec missed its Stryker entry, but a dozen pushes between two nights could evict it.
Since 25 Dec 2026 a part may run Stryker twice (a mutant whose test process died, `docs/testing.md`). The cache step comes
after the part, so what is kept is the LAST run's results, or the first run's when the extra run did not finish. The longest
part measured is 57 minutes; the extra run is allowed 40 and is stopped before round.mjs stops the part at 115.

## Moved here from CLAUDE.md (18 Dec 2026), verbatim

Ajay, 2026-10-13: "you should be building these permanent test script which covers all aspects
of the app and use it whenever we make any change in the app. Keep it updated whenever we add
any functionality." That is `scripts/qa/` and `docs/testing.md`, and three habits come with it:

- **`npm run qa:changed` first, on every finished change.** It reads the files touched and says which tier
  of testing the change needs (tests, words and the front door need none; function in one area ONE round;
  core ONE round that visits all six countries and then waits for the nightly; money or handicap arithmetic
  keeps THREE) and prints the exact branches. Quote it in the pull request.
- **A change is not done until the tests know about it.** A new action needs a spec that DOES it as the person
  who would; a new format needs a scenario; a new language needs a line in the date table. `docs/testing.md`
  has the table of what to add for what, and `qa-framework.test.ts` holds the framework's lists to the files on disk.
- **"Is everything covered?" is answered with the measured figure** (`node scripts/e2e-coverage.mjs`), never
  with the size of the suite.

Since 2026-10-23 the pipeline is the testing panel's (`docs/testing-panel-2026-10-23.md`; manual `docs/testing.md`): rounds by tier, the nightly and weekly, zero retries, `e2e/quarantine.json`. **Two sessions on one machine share one e2e fixture and a Playwright run in either wipes the other's:** send "fixture turn: starting" and wait for "go". A round stopped with TaskStop is not stopped; kill what is left. Read `docs/claude/testing-pipeline.md`.

- **The machine is not the app**: a part the runner, the setup, the build download or the browser
  install stopped makes the verdict `INCOMPLETE — re-run`, never NOT CLEAN, and `round-waiter.yml`
  re-runs it. A crashed browser or a timed-out test is still a finding.

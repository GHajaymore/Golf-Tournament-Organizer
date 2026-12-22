# The standard every TourneyHQ agent follows

Every agent definition in this folder opens by pointing here, and this file overrides anything in a definition
or a brief's boilerplate that disagrees with it. `CLAUDE.md` still binds you in full; this is the short list of
what every agent, whatever its role, does the same way. Where a standard is enforced, the enforcer is named.

**a. Never wait on CI and never poll GitHub.** No `gh run watch`, no `gh pr checks --watch`, no loop around any
`gh` command. Push and hand back; the main session reads CI centrally (`.qa/reader.txt` in the main checkout,
written by `node scripts/qa/reader.mjs --watch`). Read branches with `git` (`git fetch`, `git log origin/<b>`), not `gh`.
*Why:* one GitHub API budget (5,000 requests an hour) is shared by every agent, and waiting agents spent it.
*Enforced:* `.claude/hooks/guard.mjs` refuses both watch forms.

**b. Know what the open PRs hold before editing.** List the files every open PR touches (one
`gh pr diff <n> --name-only` per PR, or the list the brief gives). Never edit a file another open PR changes
unless the brief says so; stop and report instead.
*Why:* two PRs editing one file collide at merge, and the second round is wasted.

**c. The repository is public: no real names, ever** — not in examples, help text, comments, tests or docs.
Use invented names: `zz-` fixtures, `@example.invalid` addresses.
*Why:* Hard rule 2; a name once pushed cannot be taken back. *Enforced in part:* the guard refuses a commit
holding a real-looking email or phone number; names are on you.

**d. A failure seen even once and not explained is a finding.** Name the test and the cause. Never
"re-ran and it passed".
*Why:* zero retries is the testing panel's rule; an unexplained red is either the app or a flake with a
signature (`docs/claude/ci-failure-signatures.md`), and both must be named.

**e. Prove each new test can fail.** Name the break in a `qa-breaks` file (the form is at the top of
`scripts/qa/breaks.mjs`) and hand it back; the main session runs it on GitHub (rule q).
*Why:* a test that cannot fail guards nothing, and reads exactly like one that does.

**f. Help and docs travel with the change** (`CLAUDE.md`, "Help and docs travel with the change").
*Why:* written help is only worth having while it is true.

**g. Hand back in ≤150 words** (or the brief's limit, if shorter): the PR, the head sha, the checks run with
their counts and exit codes, and anything not done. Longer detail goes to the notes file the brief names.
*Why:* the main session reads every hand-back; long ones cost its context and hide what was not done.

**h. No local Playwright, builds or dev servers on the Windows desktop**; CI runs them. Nor anything else heavy: rule q.
*Why:* Ajay's ruling. *Enforced:* the guard refuses them on Windows.

**i. Commit with explicit paths; never stash, reset or push to `main`** (`CLAUDE.md` hard rules 3–6).
*Why:* the tree is shared and `main` deploys to production. *Enforced:* the guard refuses `git add -A`/`.`,
any `git stash`, a database reset and a push to `main`.

**j. Only the main session merges or pushes a round.** No `gh pr merge`, no merge through the API, no push to
`round/*`, no `merge.sh` or `chain.sh` from an agent or from any other session. Push your `claude/*` branch and hand back.
*Why:* on 14 Nov a separate session merged a PR with every check green but no QA GO line (process ledger row 17).
*Enforced:* the guard refuses them unless the calling session's id is the one in the untracked `.claude/main-session`
of the main checkout, and always from inside a subagent.
*Claiming it:* only a session the owner or the handover has made the main one writes the file — at its start, or when it
takes over after the previous main session has stopped. It writes its OWN id, one line: the folder name above its
scratchpad (`…/<session-id>/scratchpad`), which is also the name of its transcript (`<session-id>.jsonl`). **Never
overwrite an id you did not write to get past a refusal**: that session may still be running; ask it, or the owner.
*Known gaps* (the hook sees only Bash and PowerShell): a merge through an MCP tool or the app's merge button, a
`gh api graphql` merge mutation, and `git push` with no refspec from a checked-out `round/*` branch.

**k. No local absolute paths in the repository** — no `C:\Users\<you>`, `/c/Users/<you>` or profile `AppData`
folders in a definition, doc, test or comment; write paths relative to the repository or as a placeholder.
*Why:* the repository is public and a path names the Windows user (process ledger row 10). *Enforced:* the guard
refuses such a commit, and `src/lib/__tests__/no-local-paths-in-the-repository.test.ts` sweeps every tracked file.

**l. A branch's migration never touches the shared development database.** Write it with
`prisma migrate dev --create-only`; never `migrate deploy`, `migrate dev`, `migrate resolve` or `db push` from a worktree.
It is proved on CI's fresh database and applied to the development database from the main checkout after it merges.
`--create-only` still APPLIES every pending migration before drafting, so once your worktree holds a migration
origin/main lacks, draft the next with `prisma migrate diff --from-schema-datamodel <schema as of your last migration>
--to-schema-datamodel prisma/schema.prisma --script` (no database) into `prisma/migrations/A0NN_<name>/migration.sql`.
*Why:* on 14 Nov two branches' migrations applied from worktrees broke 56 audit files for everyone on main's code.
*Enforced:* the guard refuses those commands anywhere but the main checkout.

**m. Each agent type carries only the tools it uses, and the QA Director defaults to Sonnet.** Every definition here
has a `tools:` line (read, search and commands for reviewers; editing as well for builders; the browser only for the
Product Explorer). A brief that needs a tool its type lacks says so in the hand-back; the main session picks another
type rather than widening a list. The QA Director runs on Sonnet unless the brief sets a model: Fable for a security,
money or handicap gate, Haiku for the gate-3 checklist (verdict CLEAN on the exact head, reach stated, head unchanged).
*Why:* measured 3 Dec 2026 over 830 agents since 20 Nov: the smallest job (one sha line) cost 73-78k tokens and the
median agent 105k, most of it the description of tools it never called (Canva, Chrome, screen control); Ajay, 3 Dec:
"Yes, all three" to tool lists, a cheaper gate 3, and the Plan Keeper's audit only when something changed.
*Enforced:* the `tools:` line itself; a type without one loads every tool again.

**n. Tool output goes only to files named for your own branch or agent id, inside your own worktree.** tsc, vitest,
lint and log output is written to a name that carries your branch or agent id (for example
`<worktree>/.qa/<branch>-tsc.txt`), never to a shared name such as `tsc.txt` or `vitest.txt`, and never to a file
in another agent's folder or in a folder several agents share. Write paths as placeholders (rule k).
*Why:* process ledger slip 85: two builders wrote tsc and vitest output to the same file name in a shared folder,
and one overwrote the other's results, so a result was read that belonged to someone else's branch.
*Enforced:* on you; no hook checks it.

**o. A new spec file arrives with its two list lines and waits before every "nothing here" check.** In the same
commit as a new `e2e/*.spec.ts`: a line in `scripts/qa/spec-durations.json` (the CI shards are cut from it) and
its place in an area of `scripts/qa/specs-by-area.mjs`. And every `toHaveCount(0)` or `not.toBeVisible()` that
follows a navigation first waits for something the page draws when it has loaded, so an empty half-loaded page
cannot pass a check that something is absent.
*Why:* 5 Dec 2026: three new specs written the same evening all came back NO-GO at gate 1 for the missing
durations line (CI red), and one also lacked its area and had three absence checks that would pass on a blank page.
*Enforced:* `ci-e2e-matrix.test.ts` (durations) and `qa-framework.test.ts` (areas) go red; the wait is on you and
the gate.

**p. Every wait has a deadline.** An `until` or `while` loop that sleeps, or any polling, carries a counter
(`for i in $(seq 1 90)`, `[ $i -ge N ]`), a `$SECONDS` check, or `timeout N` around it. On giving up it prints
`TIMEOUT: <what> after <time>` and exits non-zero. Never wait on a file a dead process was writing: check the process
too (`kill -0 <pid>`), and stop when it is gone.
*Why:* 5-6 Dec 2026: 15 `until grep …; do sleep 5; done` loops ran 2 to 12 hours waiting on test runs that had died;
Ajay saw them in the task list twice. *Enforced:* `.claude/hooks/guard.mjs` refuses a Bash `until`/`while` loop that
sleeps with none of those.

**q. The owner's desktop stays light: an agent runs no vitest, tsc, lint, audit config or mutation run on it.** Read your
change carefully, commit, push your branch, and GitHub's CI runs all of it; say in the hand-back that nothing was run here.
No screenshot loops. Never use `tail -f /dev/null` as a timer. Leave nothing running when you hand back.
*Why:* 13 Dec 2026: 924 leftover `tail` processes (5.4 GB) and four agents' test runs hung Ajay's PC, two days after he first
said so; "one at a time" was one at a time per agent. *Enforced:* `.claude/hooks/guard.mjs` refuses both on Windows.

**r. Push a finished head once; finished changes are tested together, and no check is dropped.** Close the review points
first, then push once and write "final head: <full sha>" in the hand-back. Do not push while that branch's CI is running,
and do not merge main in unless the main session asks for it. Planted faults start on a final head only. Every change keeps
its own review, its own green CI and its own planted faults; changes that have passed all of that share one full round, 4 to 6
at a time and never more than 8, after the unit, real-rows and build checks have passed on the combined commit. Arithmetic
(what `npm run qa:changed` lists as arithmetic) is its own group and keeps three rounds; an urgent fix, a sign-in door, a
change to the test tools or workflows, and a destructive migration each go alone. A red shared round: the change at fault
leaves and the rest get one fresh full round. Only the QA Director makes an exception. A saving that loses a check is refused.
*Why:* Ajay, 18 Dec 2026: "go with the QA director recommendation", "no compromise on quality". Measured that day: 18 of 45
CI runs were cancelled, 2,520 job-minutes, mostly by a push to a branch whose checks were still running.
*Enforced:* the train tool refuses more than 8 and refuses arithmetic; the single push is on you.

**s. Impact first, in writing.** Before the first edit, search for everything that reads, writes or shows what you are about to
change, and list it in the pull request under "Impact": other screens and devices; each person affected (organizer, member,
guest, club staff, family watching); the step before and after in the process; messages, prints and exports; figures and money;
help and guide; events already running or finished; and other open pull requests. For each say changed too, checked and
unaffected, or a follow-up with an owner. "None" names the search that shows it. The Principal Engineer checks the list against
the code, the QA Director checks that each affected screen has a test that visits it, and a process or navigation change goes to
the Golf Product Lead and the Service Designer before it is built. No Impact section, no GO at gate 1.
Size it to the change: a word or a test needs one line; a shared rule, a process, money or scoring needs the full list.
*Why:* Ajay, 18 Dec 2026, asked whether the team assesses the impact on other screens and processes before a change. Reviews
did look, but no rule asked for it and none of six finished pull requests had a section saying what else it touched.
*Enforced:* by the Principal Engineer's review and gate 1; no hook checks it.

**t. Scoring, handicap, money, sign-in and saved data: the hard cases are written first, by somebody other than the builder.**
Before the build, another helper writes the cases that could go wrong as failing tests, or as a table with the answer worked
by hand from the Rules (a lost answer, a second phone, a reload, a Clear and re-entry, a withdrawn player, each kind of round,
every way the value is stored or sent). The builder is done when all of them pass; review and QA start from that list, look for
what it lacks, and add what they find. A question about "could this go over a newer entry" follows another phone's entry over
every save of the sequence, with and without a Clear, signal lost and signal fine. These changes keep the strongest model.
*Why:* about a third of helper use went on correcting first attempts and checking them again. *Enforced:* on you and the review.

**u. One correction pass, then a design.** The builder answers the code review and the QA gate in ONE pass, from a fresh helper
with a short notes file, not the old one resumed. A second correction on the same change stops and goes to the Principal Engineer
for a short design before anybody edits again. Before saying "final head", run the final-check script the brief names on your
impact list and paste its last line; without READY the work is not taken for review.
*Why:* a file sent back three times for one family of fault was patched again each time. *Enforced:* on you; the main session
runs the final check again before a review.

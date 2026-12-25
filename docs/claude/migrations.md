# Migrations

> Moved out of `CLAUDE.md` on 2026-10-24, verbatim, so that the file every session reads stays short. Read this when your task touches: any Prisma schema change. Index: `CLAUDE.md`.

## Migrations

`schema.prisma` splits the datasource: `url` is the pooled connection, `directUrl` the direct
one. Migrations need the direct URL — advisory locks and DDL cannot cross a pooler.

Before creating a migration, read the SQL it generated. Prisma emits everything it considers
drift, so an unrelated `DROP DEFAULT` can ride along with a one-line change. If that happens,
fix the *schema* so it matches the database rather than accepting the drop.

**NAME A NEW MIGRATION `A001_…`, `A002_…` — never `100_` and never Prisma's timestamp.** A fresh
database (CI makes one on every run) replays the folders in TEXT order. Two digits ran out at
`99_`, and `100_` sorts before `10_`; a timestamp name sorts between `19_` and `20_`, where 26
of them already sit from August and September — history, which replays there and works, and
is left as it is. A capital letter sorts after every digit, so `A000` to `A999` replay after all
of it, then `B000`. `migrations-replay-in-the-order-written.test.ts` refuses anything else. When
`prisma migrate dev --create-only` names one by timestamp, rename the folder before applying it.

**A renumbered migration must be idempotent (13-21 Nov, F1).** Previews share one preview database,
so a migration renamed from a timestamp to `A0NN_` is a NEW name to a database that already ran it:
`migrate deploy` applies it again. Write it so a second run changes nothing (`IF NOT EXISTS`,
`DROP ... IF EXISTS`, guarded `DO` blocks), or the preview turns red for every branch.

**A preview build never reaches production (F2).** Every build script that creates a client or reads
`DATABASE_URL` imports `scripts/build-database.mjs` FIRST: it swaps in `PREVIEW_DATABASE_URL*`, or
exits 1 if a preview has none. `preview-build-never-reaches-production.test.ts` refuses a script that
does not (a person-run script is listed there by name).

**A new model means restarting the dev server, not just recompiling.** A running Next process
holds the generated client in memory, so `prisma.yourNewModel` stays `undefined` however many
times the page hot-reloads — and the screen fails with `Cannot read properties of undefined
(reading 'findMany')`, which reads like a bug in the query rather than a stale process. It
happened twice on 2026-08-22, to `courseCatalog` and then `honoursEntry`. It never reproduces
in production, because a deploy is always a fresh build.

So after `prisma migrate deploy`: `npx prisma generate`, then stop and restart the dev server
before believing anything the browser tells you.

**There is ONE generated client for every worktree (2026-11-07).** `.claude/settings.json` links each
worktree's `node_modules` to the main checkout's, so `node_modules/.prisma/client` is shared. On 6-7 Nov
an engineer ran `prisma generate` from a branch adding `Event.correctionScope`, and three other engineers'
tsc and audit runs failed with "The column Event.correctionScope does not exist" — which reads like their
own bug. The guard hook (`.claude/hooks/guard.mjs`, `sharedClientRefusal`) now refuses `prisma generate`
and `npm run db:generate` in a worktree whose `prisma/schema.prisma` differs from the main checkout's;
from the main checkout itself it is allowed (that is the repair). So a branch with a schema change does
not generate: `node scripts/prisma-client-check.mjs` (read-only) says whose schema the shared client
holds, the engineer's report says the client is stale for the new columns, and the main session
regenerates from main after the merge and restarts the dev server. `PRISMA_SHARED_CLIENT_OK=1` in front
of the command overrides, only when nobody else is mid-run. A true per-worktree client would need a copy
of `@prisma/client` and `.prisma/client` in each worktree (Node resolves the real path of a symlink) —
heavier than the problem, and not done.

**Type-checking a schema change no longer waits for CI (2026-11-17).** "Client stale" left a branch that adds
a column with no local type check, and the main session's train-tip check had started skipping tsc for one
(train D: #1158's `slipPrintedAt`). `node scripts/qa/typecheck-own-client.mjs` is the fix: when the
checkout's schema differs from the shared client's it generates that schema's client into
`.qa/tmp/own-client` (a custom `output`), points `@prisma/client` at it with a private tsconfig extending the
real one, runs tsc, and hashes the shared client's schema copy before and after (changed = exit 2). Measured
on train D's tip: 58 s, its new column accepted, an invented column refused, the shared client untouched. It
covers TYPES only; an audit test that reads a new column still needs the migration applied to the database.

**An index Prisma cannot express lives in SQL alone (2026-11-01).** `A036_a_name_in_play_is_the_clubs_once`
makes `Event_name_in_play_key`, a partial unique index on an expression (one name in play per club;
the rule is `domain/tournament-name.ts`). It is not in `schema.prisma`, only a comment beside
`Event`'s indexes. Measured: CI's `prisma migrate diff --from-migrations … --to-schema-datamodel …
--exit-code` says "No difference detected" with it in place, so the drift check stays green. If a
migration Prisma GENERATES later carries `DROP INDEX "Event_name_in_play_key"`, delete that line
before applying it. It is GUARDED: a `DO $$ … $$` block that creates it only where no club already
holds two in-play tournaments of one name, so production's real events are never renamed or
blocked; where it was skipped the app's own check still holds, and its SQL can be run again by
hand with `prisma db execute --file` (it is idempotent) once the clubs have resolved their duplicates. Check whether it exists
with `select indexname from pg_indexes where indexname = 'Event_name_in_play_key'`.

**A CHECK Prisma cannot express, the same way (state machine PR 8, 2026-11-13).**
`A045_old_setting_up_rows_keep_their_word` moved every `Event` stored as `registration` or `ready` to
`draft`, keeping the old word in `Event.legacyStatus` (read by `openToMembers`), and then adds
`Event_status_is_one_the_app_writes`: `CHECK ("status" IN ('draft', 'live', 'completed'))`. From then on
`isLaunched` is "not `draft`", so a row written in any other word would read as LAUNCHED; the CHECK
refuses the writer. It is not in `schema.prisma` (a comment beside `status` says so). So that the deploy
cannot fail on a word nobody expected (Ajay, 14 Nov: the only real risk is a deploy that fails partway,
P3009), every other status is first MAPPED by one written rule: `live` (what the old code read any such
word as), or `completed` where `live` would share a name in play under A036's index; the word is kept
in `legacyStatus`. The CHECK is still GUARDED like A036 (a NOTICE, never a failure), and every
statement is safe to run twice. Rollback is the CODE first, then the reversal in the file's comment
(it touches only rows still `draft`), then deleting A045's `_prisma_migrations` row; a failed apply is
`prisma migrate resolve --rolled-back` by the owner. So a fixture, seed or audit test that writes an invented status (`"active"`, `"complete"`
were found in twelve audit files and moved to `"live"`) now fails at the insert, loudly. Check it with
`select pg_get_constraintdef(oid) from pg_constraint where conname = 'Event_status_is_one_the_app_writes'`.
The proof is `a-legacy-row-keeps-its-word.audit.test.ts`, which runs the file's own text against a
scratch copy of a zz- club's rows.

## Moved from CLAUDE.md (20 Nov 2026): Migrations

`schema.prisma` splits the datasource: `url` pooled, `directUrl` direct; migrations need the direct URL.
Read the SQL a migration generated — fix the *schema* if an unrelated `DROP DEFAULT` rides along. **Name a new
migration folder `A001_…`, `A002_…` (`A0NN`) — never `100_`, never Prisma's timestamp** (a fresh database
replays folders in text order; `migrations-replay-in-the-order-written.test.ts` refuses anything else).
`prisma migrate dev --create-only` then rename the folder; apply with `prisma migrate deploy`; never a reset
(Hard rule 6). After a new model: `npx prisma generate` and RESTART the dev server (a running Next process
holds the old client: `prisma.yourNewModel` is `undefined`). `docs/claude/migrations.md`.


## The first triggers: A074, a knockout result names its tie (n14, 23 Dec 2026)

`A074_a_result_names_its_tie` adds `BracketWinner.players`, `BracketReport.players` (the tie, "a|b") and
`Event.bracketDrawWas` (the draw as it stood the last time a non-empty draw was replaced), and the schema's FIRST
two triggers: `event_keeps_the_draw_it_had` (a changed draw is kept in `bracketDrawWas`, whichever build changed it)
and `bracket_winner_names_its_tie` (a result written with no tie, on a tournament whose draw has changed, is refused
with SQLSTATE `TQ014`). They hold the rule for a build that does not know the columns: the minutes of a deploy, a warm
function on the old code.

What a trigger changes about migrations here:

- **Prisma does not model triggers or functions.** `prisma migrate diff` never shows one, in either direction, so a
  drift "fixed by hand" from its output could drop one and nothing would say so. CI's drift check (the setup's
  `prisma migrate diff --from-migrations` into an empty shadow database) is blind to them for the same reason.
- **So a test says they exist:** `the-database-holds-the-tie-rule.audit.test.ts` asks `pg_trigger` for both, enabled,
  on the right tables, and reads A074's own file to prove each statement in it is safe to replay.
- **The empty-database replay is CI's own setup step** ("Apply migrations": every folder in text order, on a fresh
  database, for every job that needs one). A074 is additive, constant defaults, `IF NOT EXISTS`, `CREATE OR REPLACE`
  and `DROP TRIGGER IF EXISTS`: it runs on an empty database and on a populated one, and twice.
- A new trigger is written the same way, named in its migration's header, and added to that test.
- **Never roll production back past A074 with the trigger in place.** A Vercel roll-back to a build from before A074
  leaves `bracket_winner_names_its_tie` in the database, and that build writes results with no tie: every knockout
  result on a tournament whose draw has changed since A074 is then refused ("Not recorded", no reason given) until the
  new build is back. To roll back past it, first drop that trigger by hand
  (`DROP TRIGGER IF EXISTS "bracket_winner_names_its_tie" ON "BracketWinner";`), and when the new build is back put it
  back with the migration's own `CREATE TRIGGER` statement.
- Trigger 2 fires on `INSERT OR UPDATE OF "winnerId"` on purpose: the margin's own write (`setBracketResult`, an
  `updateMany` of `result` alone) names no tie and must not fire it. Do not widen it to every UPDATE.

## The match half: A075, a match drawn again remembers its sides (n13, 23 Dec 2026)

`A075_a_redrawn_match_remembers_its_sides` adds `Match.drawnFrom` (the pairs a match had before, oldest first: JSON
`[{a,b,at}]`, "" for a match never drawn again), `Match.writeNo` and `MatchScorecard.writeNo` (moved on by every write made
under the rule), and two more triggers, the schema's third and fourth:

- `match_remembers_its_sides` (`BEFORE UPDATE` on `Match`): players changed by a writer that kept no history are kept for
  it; and a result (`holes`, `resultOnly`, `forfeitedBy`, `absentSide`) written on a match drawn again, by a write that does
  not move `writeNo`, is refused with SQLSTATE `TQ013`. A match of sides is let through: it is never drawn again in place.
- `match_card_says_its_pair` (`BEFORE INSERT OR UPDATE OF "strokes"` on `MatchScorecard`): the same for a stroke card. It
  takes `FOR SHARE` on the match, so it waits for a draw in flight and reads what that left. For a card that is new it takes
  the event `FOR KEY SHARE` before that (the order every press takes them in): the card's foreign key would take it after, and
  a writer that had not taken it itself then met a clear or a redraw the wrong way round, and the card was the one ended (40P01).

What goes with them:

- **Every write of a match's result spreads `...STAMPED` in its data, and every first write of a stroke card
  `...STAMPED_NEW`** (`domain/drawn-as-seen.ts`), whether or not it knows a pair. One left out passes every test on a match
  never drawn again and is refused on one that was.
- **Matches drawn again before this shipped are marked from the record of the press**, sides not known (`a` and `b` empty).
  Only a save that does not say its pair is refused on those.
- **Never roll production back past A075 with these two in place**, for A074's reason: a build that does not move
  `writeNo` has every score on a match drawn again refused with no words. To roll back past it, first drop both by hand
  (`DROP TRIGGER IF EXISTS "match_remembers_its_sides" ON "Match";` and
  `DROP TRIGGER IF EXISTS "match_card_says_its_pair" ON "MatchScorecard";`), and when the new build is back put them back
  with the migration's own two `CREATE TRIGGER` statements.
- `the-database-holds-the-tie-rule.audit.test.ts` asks `pg_trigger` for all four, and reads both files for replaying.

## A score remembers which press put it there: A079 (24 Dec 2026)

`A079_a_score_remembers_which_press_put_it_there` adds `sends` to `Match`, `MatchScorecard`, `Scorecard` and `TeamScorecard`,
and `writeNo` to the two that had none. Adding only, constant defaults, no row filled in, no trigger, safe to run twice. An
empty `sends` means nobody known, and is judged as every score was before.

- **No read is handed `sends`, nor `writeNo` of a stroke card or a side's card, unless it names it** (`KEPT_FROM_READS` in
  `lib/db.ts`, the client's own `omit`): `select: { sends: true }`, or `omit: { sends: false }` on a whole row. The row's TYPE still
  lists them, so a read that forgot finds `undefined`, not a type error. `sends` never reaches a browser; `writeNo` may be named in
  a door's answer, because it is what a page says it has seen.
- **A roll-back past A079 is safe with the columns in place.** A build that does not know them writes the score alone, and a
  stamp is believed only while the hole holds the value it was stamped with.

## A cleared card leaves its number on its round: A082 (24 Dec 2026)

`A082_a_cleared_card_leaves_its_number` adds `Stage.cleared`: one JSON object, the key of each card a Clear took (`p:<player>`
for a stroke card, `t:<side>:<player>` for a side's card in no match) to the write number that Clear was. Adding only, a constant
default, no row filled in, no trigger, safe to run twice. `""` means nothing was ever cleared, and is judged as every round was.

- **Read and written by the rule alone** (`readCleared`, `clearedColumn`, `numberOfANewCard` in `domain/save-order.ts`), and
  **left out of every read that does not name it** (`KEPT_FROM_READS.stage`): a round is read on nearly every page. A loader
  that tells a page the number of a card nobody has begun names it: `select: { cleared: true }`.
- **A roll-back is safe with the column in place.** Old code leaves no mark and begins a card at 1; the next Clear by new code
  goes above the higher of the mark and the card. A copied tournament does not carry it (`NOT_CLONED_STAGE_FIELDS`).
- Drafted by hand from the schema (STANDARDS l): nothing was generated or applied from the worktree.

## A round remembers who was drawn together: A083 (24 Dec 2026)

`A083_a_round_remembers_who_was_drawn_together` adds `Stage.teeGroupsWas`: the groups a change to a SHOWN tee sheet left behind,
JSON `[{ at, players }]`, oldest first, the newest 300. Adding only, a constant default, no row filled in, no trigger, safe to run
twice. `""` is a round nobody has been moved in.

- **Every writer of a stored sheet spreads `groupsLeftBehind(...)` into the same update** and is conditional on the sheet, the shown
  flag and this column as it read them (`actions/tee-sheet.ts`). `onceDrawnTogether` is the one reader.
- **No read is handed it unless it names it** (`KEPT_FROM_READS`, as `sends` above).
- **While the old build still answers, and after a roll-back past A083, a move leaves nothing behind.** Scores a phone then sends for
  that player are refused in the words of a stranger, as they were before it, and stay on the phone.

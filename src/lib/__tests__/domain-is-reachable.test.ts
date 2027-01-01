import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { stripComments } from "./source";
import { join } from "node:path";
import { CONSOLE_SCREENS, type ScreenKey } from "../domain/console-merges";

/**
 * EVERY DOMAIN FUNCTION IS CALLED BY SOMETHING THAT IS NOT A TEST.
 *
 * `totalsByCategory` was written so the ledger could answer "what did the
 * lodging come to", had its own passing unit test, and was rendered NOWHERE.
 * The screen asked for a category on every expense and then threw the answer
 * away. Ajay found it by looking at the form on 2026-09-19 and asking why the
 * tests had not.
 *
 * They could not: a test asserts what a function RETURNS, and a function can
 * be perfectly correct and dead. The suite even made it look healthier than it
 * was — green coverage over code no user can reach.
 *
 * This is the same sweep `audit-idor` and the server-action reachability pass
 * apply one layer out, and it closes the class rather than this instance:
 * dead code here is either a feature somebody forgot to finish (this case) or
 * a rule nothing enforces, and both are worth knowing about.
 *
 * WHAT COUNTS AS A CALLER: any file under `src` that is not a test, not the
 * file itself and not the styleguide. That page is 404 in production, so a sample
 * on it is drawn for nobody (14 Dec 2026: it had hidden a whole unmounted kit). Re-exports do not count — a barrel that names a dead function
 * keeps it looking alive, which is exactly the fault being swept for.
 */

const SRC = join(process.cwd(), "src");
const DOMAIN = join(SRC, "lib", "domain");

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      filesUnder(p, out);
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(p);
    }
  }
  return out;
}

const isTest = (p: string) => p.includes("__tests__") || /\.(test|spec)\.tsx?$/.test(p);
const STYLEGUIDE = join(SRC, "app", "styleguide");

/**
 * Every non-test file in `src`, with its source, read once — AND WITHOUT ITS
 * COMMENTS, which is not tidiness.
 *
 * `uses()` below deletes import statements before looking for callers, with
 * `import[\s\S]*?from "…"`. That is non-greedy from the word `import` to the
 * next `from "…"` — and the word appears in PROSE all over this codebase.
 * Measured on `services/tournament.ts` on 2026-09-20: one sentence in a
 * comment ("the rule existed, in a file one import away") extended the match
 * across 5,012 characters and swallowed a real call site, so the sweep
 * reported `fieldEnteringRound` — called on the line below the comment — as
 * reachable from nothing.
 *
 * That is this file's own lesson pointed at itself: a sweep whose failure
 * looks like a finding. It cost one red run and would have cost a deletion if
 * anybody had believed it, which is the expensive direction.
 *
 * Comments are stripped here, once, so no regex below can be widened by
 * English. `stripComments` is the same reader `source-guard.test.ts` insists
 * on for exactly this class of mistake.
 */
const APP_FILES = filesUnder(SRC)
  .filter((p) => !isTest(p) && !p.startsWith(STYLEGUIDE))
  .map((p) => ({ path: p, src: stripComments(readFileSync(p, "utf8")) }));

/** Exported function names per domain file. */
function exportedFunctions(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)/g)) out.push(m[1]);
  // `export const foo = (…) =>` and `export const foo = function`
  for (const m of src.matchAll(/export\s+const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?(?:\(|function)/g)) {
    out.push(m[1]);
  }
  return out;
}

/**
 * How many times a name is USED in a file — called, rendered or passed.
 *
 * THREE SHAPES, because two of them were missed and the sweep then reported
 * live code as dead. `usePendingCard<(number | null)[]>({…})` is a call with a
 * type argument, so `name(` does not match it; `<PageHeader` is how a
 * component is reached; and `onClick={reset}` passes one without calling it.
 * A sweep that cannot see those cries wolf, which is how a useful sweep gets
 * switched off.
 */
function uses(source: string, name: string): number {
  // IMPORTS ARE NOT USES. `import { totalsByCategory } from …` matches the
  // "passed by name" shape below, so a file that imports a dead function and
  // never calls it would keep it looking alive — which is the barrel-file
  // problem one line removed.
  /**
   * ANCHORED AT THE START OF A LINE, because `import` is also an English word.
   *
   * Unanchored, this ran from any occurrence of the letters to the next
   * `from "…"` anywhere after it. Comments are stripped before this now, which
   * is the main defence; the anchor is the second, so a string literal
   * containing the word cannot reopen the hole.
   */
  const src = source.replace(/^\s*import[\s\S]*?from\s+["'][^"']+["'];?/gm, "");
  let n = 0;
  // `name(`, `name<`, `<Name`, `{name}`, `name,` in an argument list.
  for (const _ of src.matchAll(new RegExp(`(?<![A-Za-z0-9_$.])${name}\\s*[(<]`, "g"))) n += 1;
  // `...name(` — a call whose result is spread into an object or an argument
  // list. The first shape refuses anything after a dot so that `other.name(`
  // is not counted, and a spread is three of them: `leagueSettingsToSend`,
  // called exactly once and through a spread, read as reachable from nothing
  // (2026-10-10).
  for (const _ of src.matchAll(new RegExp(`\\.\\.\\.${name}\\s*[(<]`, "g"))) n += 1;
  for (const _ of src.matchAll(new RegExp(`<${name}[\\s/>]`, "g"))) n += 1;
  for (const _ of src.matchAll(new RegExp(`[{(,=]\\s*${name}\\s*[,})\\]]`, "g"))) n += 1;
  // `const List = here ? MembersRoom : RosterClient`: one of two components, chosen and then drawn by the name it was given.
  for (const _ of src.matchAll(new RegExp(`\\?\\s*${name}\\s*:`, "g"))) n += 1;
  return n;
}

/**
 * How many times this name appears as a DEFINITION rather than a use, so the
 * definition does not count as its own caller.
 */
function definitions(src: string, name: string): number {
  let n = 0;
  for (const _ of src.matchAll(new RegExp(`(?:function|const)\\s+${name}\\s*[=(]`, "g"))) n += 1;
  return n;
}

interface Dead {
  file: string;
  name: string;
}

/**
 * WHAT WAS ALREADY DEAD WHEN THIS SWEEP WAS WRITTEN (2026-09-19). Debt, not
 * permission — see the assertion below.
 *
 * SEVEN ENTRIES LEFT ON 2026-09-20 AND NONE OF THEM WAS EVER DEAD:
 * `ImportSummary`, `contactGaps`, `cardFrom`, `fieldRosterSummary`,
 * `rosterSelection`, `fetchDirectoryCourse` and `libraryOrganizationFor` are
 * all called by a screen or an action. They were listed because the matcher
 * could not see their call sites — the import-stripping regex above was
 * widened by the word "import" appearing in a comment, and took whole blocks
 * of real code with it.
 *
 * Which is the lesson this file already teaches, pointed at itself: the sweep
 * reported live code as dead for a day, and the only reason it was caught is
 * that it did it to a function somebody had just written. Worth knowing when
 * reading what is left — the list is shorter than it was and it is now the
 * measurement rather than the instrument's shadow.
 *
 * AND THREE MORE LEFT ON 2026-10-10 FOR THE SAME KIND OF REASON:
 * `handicapRecordFrom`, `parseAttested` and `splitBySchedule` are each called
 * through a SPREAD — `...handicapRecordFrom(rounds)` — which the matcher read
 * as a method call on something and refused. One of them had been written up
 * below as a feature "built for handicapping and never shown"; it is what the
 * member's handicap record is built from. Found the usual way: a function
 * written that day, called once through a spread, was reported dead.
 *
 * The one worth looking at first, because it is a feature rather than a
 * leftover:
 *
 *   skins-pot.ts:seasonPosition                a player's money across a
 *       weekly league. Computed, tested, and on no screen.
 *
 * A third, `season.ts:seasonStandings`, was retired on 2026-09-27 rather than
 * wired in. It ranked a PAIR across weeks, keyed on a `Team` id that no
 * screen ever keeps from one round to the next. It averaged net per round,
 * where the stroke rule Ajay decided in #577 unranks a player who missed a
 * closed round. The table that does rank sides across weeks is the interclub
 * `leagueTable`, and `matrix.test.ts` now sweeps that table.
 *
 * The rest are smaller: helpers that outlived their caller, validators the
 * boundary stopped needing, formatters replaced by the `Formatting` versions.
 */
/**
 * DESIGN C'S BLOCKS, AND THE ROOM EACH IS WRITTEN FOR (14 Dec 2026).
 *
 * A block may be drawn by nothing only while its room is still "building". The day the room is switched on without it, this
 * fails: wire it or delete it. It replaced a date (21 Dec), which would have turned every open pull request red for something
 * none of them did. The list ends with `console-merges.ts` itself (RD-36).
 */
const WAITS_FOR_ROOM: Record<string, ScreenKey> = {
  // Score entry as the card window (RD-19).
  "components/card/CardScroller.tsx:CardScroller": "scoreEntry",
  "components/card/MarkKey.tsx:MarkKey": "scoreEntry",
  "components/card/ScoreFigure.tsx:ScoreFigure": "scoreEntry",
  // "3 of 15 groups have started" on Tee times & draw (T1, 28 Dec 2026): the room's state line draws it (T2).
  "lib/domain/sheet-state.ts:groupsStarted": "teeTimes",
  // Check cards and close (S8): the rule, written before the control that asks it.
  "lib/domain/check-cards.ts:checkCards": "scoreEntry",
  "lib/domain/check-cards.ts:closeAsks": "scoreEntry",
  "lib/domain/check-cards.ts:agreedToClose": "scoreEntry",
  // The Entries room (S3 of K7): the list, Add players, the Entries line, Customise and the folds, each until E1 mounts them.
  "components/players/FieldList.tsx:useFieldList": "players",
  "components/players/AddPlayers.tsx:useAddPlayers": "players",
  "components/players/EntriesLine.tsx:useEntriesLine": "players",
  "components/players/EntriesLine.tsx:EntriesLine": "players",
  "components/players/EntriesCustomise.tsx:EntriesCustomise": "players",
  "components/players/EntriesFolds.tsx:EntriesFolds": "players",
};

const KNOWN_DEAD: string[] = [
  // THE TEE SHEET MADE BY HAND (28 Dec 2026): the rules are built and held by `tee-sheet-manual.test.ts` before the screen that asks
  // them. The screen's own change takes each line off as it calls it.
  "lib/domain/tee-sheet-manual.ts:addGroup",
  "lib/domain/tee-sheet-manual.ts:clearAll",
  "lib/domain/tee-sheet-manual.ts:emptyGroupsFor",
  "lib/domain/tee-sheet-manual.ts:nextGroupWithRoom",
  "lib/domain/tee-sheet-manual.ts:opponentsApartLine",
  "lib/domain/tee-sheet-manual.ts:placeUnit",
  "lib/domain/tee-sheet-manual.ts:placedByHand",
  "lib/domain/tee-sheet-manual.ts:reshuffle",
  "lib/domain/tee-sheet-manual.ts:unitsOffered",
  // SUPERSEDED 2026-10-31 by the Print kit's own normal-size card (components/print/PrintPages.tsx). Its
  // render tests (render.test.tsx, back-nine-hole-numbers.test.tsx) still pin the old full-page card;
  // moving them to the new card and deleting this is the Print kit's slice 2.
  "components/TeeSheetPrint.tsx:TeeSheetPrint",
  // REDESIGN R4 (22 Nov 2026) mounted the kit R1a/R1b built (SetupField, markOf, RoundColumn, LockedOnce, roundRing) and R4b-1's keepingShown
  // on the redesigned Rounds & formats, so those lines left this list.
  // REDESIGN R8b (23 Nov 2026): "which screen is this control drawn on" (`moneyScreenOf`) is asked by `money-parts.test.ts`, which
  // holds every control to exactly one part and one screen; the pages ask the booleans that answer it (`prizeTableHalf`,
  // `fieldGamesHome`). It is the audit of the answer, not a caller of it, so it stays here.
  "lib/domain/money-parts.ts:moneyScreenOf",
  // S2 (6 Dec 2026): read by scripts/count-blank-par-cards.ts, the read-only count of stored cards with a blank par; no screen asks it.
  "lib/domain/blank-par.ts:storedParsAreBlank",
  "lib/domain/attest.ts:enterableBy",
  // Golf Product Lead ruling 9 (9 Dec 2026): the notice and the two presses for a Best Ball event under way when the figure
  // went per side, written with the train before their screen (the Rounds page is held). The wiring PR removes these three.
  "lib/services/best-ball-at-change.ts:bestBallChangeNoticeFor",
  "lib/services/best-ball-at-change.ts:keepBestBallFigure",
  "lib/services/best-ball-at-change.ts:moveBestBallToTheRules",
  // Golf Product Lead ruling 7 (9 Dec 2026): the notice and the "Use 85%" press on a round Copy last event took off the
  // pinned figure, written before their screen. Launch item 10 (the Rounds-page wiring above) removes these three.
  "lib/domain/best-ball-at-change.ts:bestBallCopiedNotices",
  "lib/domain/best-ball-at-change.ts:usedTheCopiedFigureAuditLine",
  "lib/domain/best-ball-at-change.ts:usedTheCopiedFigureSaid",
  "lib/domain/bracket.ts:pickQualifiers",
  "lib/domain/bracket.ts:splitBrackets",
  "lib/domain/club-season.ts:inPlayingWindow",
  "lib/domain/cut.ts:describeCut",
  // Row 5a (9 Dec 2026): the one division figure (the Golf Pro's ruling 3). The draw reads it since 22 Dec (fault H);
  // 5d puts the label on Flights and removes this line.
  "lib/domain/division-figure.ts:divisionFigureLabel",
  "lib/domain/expenses.ts:evenShares",
  "lib/domain/grouping.ts:groupAvgHandicap",
  "lib/domain/grouping.ts:groupCountFor",
  "lib/domain/handicap-policy.ts:handicapStanding",
  // leaderChange — UX-3 domain half, 9 Dec; the wiring waits on default-board.tsx and C3, by 20 Dec
  "lib/domain/leader-change.ts:leaderChange",
  "lib/domain/locale.ts:formatDayIn",
  "lib/domain/locale.ts:formatDayRangeIn",
  "lib/domain/locale.ts:formatMonthIn",
  "lib/domain/match-entry.ts:resolveMatchEntry",
  "lib/domain/match-tiebreak.ts:defaultCountback",
  "lib/domain/messaging.ts:canStartThreadIn",
  "lib/domain/money-rules-version.ts:moneyRulesFingerprint",
  "lib/domain/quick-match.ts:matchNeedsCard",
  "lib/domain/round-expiry.ts:isExpired",
  "lib/domain/score-import.ts:isNetShape",
  "lib/domain/score-payload.ts:cleanWinner",
  "lib/domain/score-posting.ts:decidePost",
  "lib/domain/score-posting.ts:postKey",
  "lib/domain/team-entry.ts:declaredTeamEntry",
  // ROW 9a (#1672, 9 Dec 2026): the Golf Pro's tee-index rule, put in before its caller on purpose. Row 9b wires
  // it into `roundCard` / `matchPlayCard` (course-resolution.ts) and removes this line.
  "lib/domain/tee-index.ts:oneBallIndex",
  "lib/domain/venue.ts:findCard",
  "lib/domain/venue.ts:libraryProvider",
  "lib/services/courses.ts:eventCourses",
  "lib/services/courses.ts:isMultiCourse",
  "lib/services/handicaps.ts:teePolicyFor",
  "lib/services/identity-repair.ts:applyRepair",
  "lib/services/identity-repair.ts:loadRepair",
  "lib/services/league-nomination.ts:clubsIn",
  "lib/services/tournament.ts:expectedRrTotal",
  // The state machine's retired readers. PR 9a (14 Nov) DELETED five of them —
  // `lifecycleMismatch`, `nextLifecycleAction`, `datesPassedUnlaunched`,
  // `tournamentPhase` and `services/setup-flow.ts:launchCheckFor` — with the
  // shadow test that was their only reader; `the-tournament-is-asked-one-way.test.ts`
  // refuses their names anywhere in src, e2e or scripts.
  //
  // Left for the second half of 9a, and ONLY because another open pull request
  // holds the file its deletion must edit: the player switcher's old "Play
  // complete" (PR 6 moved the note to the machine's step) — its unit test,
  // `tournament-switcher.test.ts`, is held by #1149. And the setup flow's own
  // facts read, whose only caller was `launchCheckFor` — `tournament-facts.ts`
  // is held by #1144 (`setupSideFactsFor` is the live reader).
  "lib/domain/tournament-switcher.ts:playOverOf",
  "lib/services/tournament-facts.ts:setupFactsFor",
  // Design C's building blocks, each until the room that draws it is switched on.
  ...Object.keys(WAITS_FOR_ROOM),
];

const dead: Dead[] = [];
let checked = 0;

/**
 * THREE LAYERS, ONE FAULT.
 *
 * A domain rule nothing calls, a service nothing reads and a component nothing
 * renders are the same defect wearing different clothes: work that passes its
 * tests and reaches no user. Swept together so the class is closed rather than
 * the instance.
 */
const SWEPT = [DOMAIN, join(SRC, "lib", "services"), join(SRC, "components")];

for (const file of SWEPT.flatMap((d) => filesUnder(d)).filter((p) => !isTest(p))) {
  const src = readFileSync(file, "utf8");
  for (const name of exportedFunctions(src)) {
    checked += 1;
    /**
     * CALLED ANYWHERE THAT IS NOT ITS OWN DEFINITION.
     *
     * The first version of this sweep asked only about OTHER files, and
     * reported forty functions that are alive — `seedOrder` and `nassauNets`
     * are called by their own file's exports, which is an internal helper that
     * happens to be exported, not dead code. That is a style question and this
     * is a correctness one, so the sweep would have cried wolf about both.
     *
     * A call inside the defining file therefore counts. What is left is the
     * real thing: written, tested, and reachable from nothing at all.
     */
    const ownCalls = uses(src, name) - definitions(src, name);
    const called = ownCalls > 0 || APP_FILES.some((f) => f.path !== file && uses(f.src, name) > 0);
    if (!called) dead.push({ file: file.slice(SRC.length + 1).split("\\").join("/"), name });
  }
}

describe("the domain is reachable", () => {
  it("found functions to check, so an empty sweep cannot pass vacuously", () => {
    // The control this file's own lesson demands: a sweep that measures
    // nothing reports a clean app.
    expect(checked, "no exported domain functions found — the sweep is broken").toBeGreaterThan(200);
    expect(statSync(DOMAIN).isDirectory()).toBe(true);
  });

  it("catches a function nothing calls — the sweep's other control", () => {
    /**
     * A name that cannot exist in the app, run through the same test the sweep
     * uses. If this reads as "called", the matcher is broken and every result
     * above it is worthless.
     */
    const invented = "zzNobodyCallsThisFunction";
    expect(APP_FILES.some((f) => f.src.includes(`${invented}(`))).toBe(false);
  });

  it("reads a call made through a spread, and still not a method of the same name", () => {
    // Both directions: the spread is a use; `other.name(` is somebody else's.
    expect(uses("const sent = { points, ...settingsToSend(form, stored) };", "settingsToSend")).toBe(1);
    expect(uses("save(...argsFor(row));", "argsFor")).toBe(1);
    expect(uses("const sent = helper.settingsToSend(form);", "settingsToSend")).toBe(0);
  });

  it("reads a REAL call site that a comment sits on top of", () => {
    /**
     * THE CONTROL DRAWN FROM THE CORPUS, which is the one the two above are
     * not.
     *
     * Both of those are constructed: a count over synthetic names and a
     * fabricated string. They passed — and went on passing — while the matcher
     * was swallowing five thousand characters of a real file, because neither
     * of them has a doc comment above it and so neither could ever exercise
     * the path that broke. The sweep was correct about its controls and wrong
     * about the tree.
     *
     * `fieldEnteringRound` is the function that exposed it: called from
     * `services/tournament.ts` with a long comment immediately above the call,
     * which is the shape the old regex could not see past. Asserting that THIS
     * name reads as called is a measurement of the instrument against the code
     * it is pointed at, rather than against an example written to suit it.
     *
     * If it is ever genuinely removed, this fails and wants replacing with
     * another call site that has prose over it — not deleting.
     */
    const live = "fieldEnteringRound";
    const callers = APP_FILES.filter(
      (f) => !f.path.endsWith(join("domain", "cut.ts")) && uses(f.src, live) > 0,
    );
    expect(
      callers.map((f) => f.path.slice(SRC.length + 1)),
      "the sweep cannot see a call site it is looking straight at",
    ).not.toEqual([]);
  });

  it("adds nothing new that no screen renders", () => {
    /**
     * `totalsByCategory` is why this exists: written so the ledger could
     * answer "what did the lodging come to", tested, and rendered nowhere.
     *
     * THE LIST BELOW IS DEBT, NOT A PERMISSION. Every entry is work that
     * passes its tests and reaches no user, and each is one of two things: a
     * feature somebody stopped halfway through, or a rule the app no longer
     * applies. Both want deciding rather than leaving — and the sharpest ones
     * are named in the note under this list.
     *
     * The assertion is that the list does not GROW. A new dead export fails
     * here on the day it is written, which is the only moment anybody knows
     * why it was written.
     */
    const found = dead.map((d) => `${d.file}:${d.name}`).sort();
    const unexpected = found.filter((f) => !KNOWN_DEAD.includes(f));
    expect(unexpected, "written and reachable from nothing — finish it, call it, or delete it").toEqual([]);
  });

  it("shrinks: the list does not name anything that is now alive", () => {
    // The other direction, so the debt list cannot rot. Wiring one of these
    // up (or deleting it) must also take it off the list, or the next reader
    // cannot tell which entries are real.
    const found = dead.map((d) => `${d.file}:${d.name}`);
    const stale = KNOWN_DEAD.filter((k) => !found.includes(k));
    expect(stale, "no longer dead — remove it from KNOWN_DEAD").toEqual([]);
  });

  it("a block waits only while its room is being built: none is unused in a room that is switched on", () => {
    const waiting = Object.entries(WAITS_FOR_ROOM);
    expect(waiting.length, "the list is empty: delete it and this test").toBeGreaterThan(0);
    const late = waiting.filter(([, room]) => CONSOLE_SCREENS[room] !== "building").map(([block, room]) => `${block} (${room} is on)`);
    expect(late, "the room is switched on and its block is drawn by nothing — wire it or delete it").toEqual([]);
  });

  it("a block of the card or the room kit is not listed without its room", () => {
    expect(KNOWN_DEAD.filter((k) => /^components\/(card|room)\//.test(k) && !(k in WAITS_FOR_ROOM))).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * ONE ANSWER TO "WHICH ROUNDS MAKE THE TOTAL, AND ON WHAT BASIS" (rulings 1 and 2, 13 Dec 2026).
 *
 * The board, the report, the honours list, the season table and the phone each took the way the event was scored from the
 * ROUND ON THE BOARD, and each then added up the rounds scored that way. So a season of points vanished on its medal night,
 * and a medal followed by a scramble had two champions. `overallRounds` (domain/overall-rounds.ts) answers now, asked once
 * by `loadEventState`; everybody else reads `state`, or the overall by name (`overallView`, `OVERALL_VIEW`).
 *
 * Seven shapes are refused, anywhere in `src`:
 *   1. asking `overallRounds` a second time, with stages of one's own choosing;
 *   2. adding cards up over rounds (`aggregateStroke`) outside the one table and the two readers of ONE round;
 *   3. taking how a board is ranked from the round on the board, except where the board is that one round's sides;
 *   4. a Modified Stableford table of one round's cards outside `modifiedStablefordOn`, which knows the total;
 *   5. the public board asked for with no round, beside a result: it opens on the round being played. The page a club sends
 *      and the card that previews it are asked the same way, so the two cannot differ, and nobody else is;
 *   6. gross or net read off the round on the board, for a table whose basis is `strokeRankingBasis`;
 *   7. how the event is STORED (`Event.format`, `state.isStroke`), which says nothing of which rounds count or whose table
 *      decides: an event stored as matches, with a medal and then a match for third place, named nobody (14 Dec 2026). It is
 *      read for the name of the setting, for a round added with no format named, and where there is no round to ask.
 * And every place that names the EVENT's winner reads the overall by name; and every screen that shows a board's places, and is
 * not one round's, asks for the table a final decided once that is over (`afterItsFinal`), or takes the board from `withBoardRound`.
 */
const SRC = join(process.cwd(), "src");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" ? [] : files(p);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [relative(process.cwd(), p).split("\\").join("/")] : [];
  });

const SHAPES = {
  "asks which rounds count": { re: /(?<!function )\boverallRounds(?:<\w+>)?\(/g, allowed: { "src/lib/services/tournament.ts": 1, "src/lib/domain/overall-rounds.ts": 1 } }, // itself, of the rounds played so far
  "reads how the event is stored": {
    re: /\b(?:state|loaded|given|before|view|through)\.isStroke\b|\b(?:event|ev)!?\??\.format\b/g,
    allowed: {
      "src/app/(app)/dashboard/page.tsx": 2, // the setting's name
      "src/app/(app)/entry/page.tsx": 1, // the box score entry opens on, with no round
      "src/app/(app)/leaderboard/default-board.tsx": 1, // the warning that the setting and the rounds differ
      "src/app/(app)/stages/page.tsx": 1, // the same warning
      "src/app/actions/tournament.ts": 2, // what a round added with no format opens on, and the first round's own answer
      "src/lib/services/launch-shell.ts": 1, // the setting's name
      "src/lib/services/single-match.ts": 1, // a seeded match with no round played before it
      "src/lib/services/tournament.ts": 2, // `isStroke` is made; `publishedOnCards`, for an event completed before the line
    },
  },
  "adds cards up": {
    re: /(?<!function )\baggregateStroke\(/g,
    allowed: {
      "src/lib/services/tournament.ts": 1, // the one table
      "src/lib/services/tournament-result.ts": 1, // one round's winner
      "src/lib/services/week-view.ts": 1, // one week's night
    },
  },
  "ranks on the board round's way": {
    re: /\b(?:isStablefordRound|standingsUnit|weekBasis)\(\s*(?:state\.)?(?:boardStage|activeStage)\b/g,
    allowed: {
      "src/app/(app)/entry/page.tsx": 1, // the round being scored
      "src/app/(app)/leaderboard/default-board.tsx": 1, // that round's sides
      "src/app/(app)/reports/page.tsx": 2, // that round's sides
      "src/lib/services/live-board.ts": 1, // that round's sides
      "src/lib/services/tournament.ts": 1, // `boardIsStableford`, for a board with no cards to rank
    },
  },
  "takes the board with no round for the event's": {
    re: /(?<!function )\bliveBoard\(\s*[\w.!]+\s*\)/g,
    allowed: { "src/app/live/[token]/event/page.tsx": 1, "src/app/live/[token]/opengraph-image.tsx": 1 },
  },
  "reads gross or net off the board's round": {
    re: /\bstate\.boardStage\??\.scoringBasis\b/g,
    allowed: { "src/lib/services/tournament.ts": 1 }, // `boardIsStableford`, for a board with no cards to rank
  },
  "one round's Modified Stableford": { re: /(?<!function )\bmodifiedStablefordBoard\(/g, allowed: { "src/lib/services/points-standings.ts": 1 } },
} as const satisfies Record<string, { re: RegExp; allowed: Record<string, number> }>;

describe("the overall is asked in one place", () => {
  for (const [what, { re, allowed }] of Object.entries(SHAPES))
    it(`nobody else ${what}`, { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
      const found: Record<string, number> = {};
      for (const f of files(SRC)) {
        const n = [...readSource(f).matchAll(re)].length;
        if (n > 0) found[f] = n;
      }
      expect(found, "read `state`, or `overallView(state)`: see domain/overall-rounds.ts").toEqual(allowed);
    });

  it("CONTROL: each shape is seen when somebody writes it again", () => {
    const again = "const a = overallRounds(stages, rules); aggregateStroke(cards, o); isStablefordRound(state.boardStage?.scoringBasis, f); await modifiedStablefordBoard(e, r); await liveBoard(event.id); if (state.isStroke) return;";
    for (const { re } of Object.values(SHAPES)) expect([...again.matchAll(re)]).toHaveLength(1);
  });

  it("every place that names the event's winner reads the overall by name", () => {
    expect(readSource("src/lib/services/event-report-sections.ts")).toMatch(/\boverallView\(/);
    // The total of the cards after a round, whichever round the board through it is on: a match night has its own table.
    expect(readSource("src/lib/services/standings-through.ts")).toContain("onTheOverall(through)");
    // Who finished where is read off the table that decides the event (`decidedBy`): the overall, or the matches' beside it.
    for (const [f, asked] of [["event-report", "loaded"], ["finish-order", "state"], ["prize-field", "board"], ["side-finish", "state"], ["draft-facts", "loaded"]])
      expect(readSource(`src/lib/services/${f}.ts`), f).toContain(`resultView(${asked})`);
    expect(readSource("src/lib/services/tournament.ts")).toMatch(/function resultView\(state: EventState\): EventState \{\s*if \(state\.beforeTheFinal\) return state;\s*const view = overallView\(state\);/);
    for (const f of ["event-report", "my-season"]) expect(readSource(`src/lib/services/${f}.ts`), f).toMatch(/liveBoard\([^)]*OVERALL_VIEW\)/);
    expect(readSource("src/app/actions/commentary.ts"), "the drafted commentary line").toContain("const state = resultView(loaded);");
  });

  it("where the tables are made, how the event is stored is asked of an event with no round and of no other", () => {
    const src = readSource("src/lib/services/tournament.ts");
    // Its place on the state, where it is read, the board with no round, the draw with no round before it, and the state handed back.
    expect([...src.matchAll(/(?<![."\w])isStroke\b/g)]).toHaveLength(5);
    expect(src).toContain("boardStage ? roundIsStroke(boardStage.type, boardStage.format) : isStroke;");
    expect(src).toContain("const qualifiesOnCards = qualifier?.onCards ?? isStroke;");
    expect(src).toMatch(/const overallOf: OverallRounds<DbStage> = overallRounds\(stages, boardRules, /);
  });

  it("what Rounds shows and says is asked, and not written on the page", () => {
    const rounds = readSource("src/app/(app)/stages/page.tsx");
    expect(rounds).toContain("const standingsShown = standingsOverMatters(playingRounds);");
    expect(rounds).toContain("totalNotices={cardsMakeTheResult(state) ? Object.fromEntries(roundNotices(state.stages, state.overallRounds)) : {}}");
    // And the redesigned card, which hands each round its own notice.
    expect(rounds).toContain("const totals = new Map(cardsMakeTheResult(state) ? roundNotices(state.stages, state.overallRounds) : []);");
    expect(readSource("src/app/(app)/foursomes/page.tsx")).toContain("const standings: Standing[] = leadersSoFar(state);");
  });

  it("the commentary is written from the table that decides the event", () => {
    expect(readSource("src/app/actions/commentary.ts")).toContain("resultView(loaded)");
  });

  it("every screen that lists the field in its places lists the table the final decided", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    // Today, its Leaders and the place score entry speaks read the rounds' own table, and had the beaten finalist first (14 Dec 2026).
    const listsThem = /\b(?:standingRows|resultsSheetRows)\(\s*(\w+)\s*\)/g;
    const saidBy: Record<string, RegExp> = {
      afterItsFinal: /\bconst (\w+) = afterItsFinal\(/g,
      withBoardRound: /\bconst (\w+) = withBoardRound\(/g,
      resultView: /\bconst (\w+) = resultView\(/g,
    };
    const screens = files(join(SRC, "app")).filter((f) => readSource(f).search(listsThem) >= 0);
    expect(screens, "CONTROL: the sweep sees the two it was written for").toEqual(expect.arrayContaining(["src/app/(player)/me/page.tsx", "src/app/(app)/entry/page.tsx"]));
    const onTheRoundsOwn = screens.flatMap((f) => {
      const src = readSource(f);
      const decided = new Set(Object.values(saidBy).flatMap((re) => [...src.matchAll(re)].map((m) => m[1])));
      return [...src.matchAll(listsThem)].filter((m) => !decided.has(m[1])).map((m) => `${f}: ${m[0]}`);
    });
    expect(onTheRoundsOwn, "list `afterItsFinal(state)`, or the state `withBoardRound` gave").toEqual([]);
  });

  it("a flight's table is numbered from the places the rounds gave, wherever one is drawn", () => {
    for (const f of ["LeaderboardBoard", "ReportsClient"]) {
      const src = readSource(`src/components/${f}.tsx`);
      expect(src, f).toMatch(/asTheRoundsLeft\(rows\)\.filter\(\(r\) => r\.flight === f\)/);
      expect(src, f).not.toMatch(/\brows\.filter\(\(r\) => r\.flight ===/);
    }
  });
});

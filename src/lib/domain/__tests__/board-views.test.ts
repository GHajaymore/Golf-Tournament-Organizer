import { describe, it, expect } from "vitest";
import { BOARD_VIEW_LABEL, boardFactsOf, boardRoundHref, boardViews, defaultBoardIs, navFlagsOf, viewAsked, type BoardView, type BoardViewFacts } from "../board-views";
import { FAMILIES, FAMILY_FIXTURES } from "./tournament-facts-fixtures";

/**
 * WHICH BOARDS AN EVENT HAS (R11). The expectations are worked from what each shape IS, not from the function: a medal has
 * its table; a straight knockout's table IS its draw; a team cup's table IS the cup; a knockout after qualifying has a
 * table and a bracket; a league has a table and a week.
 */

/** The facts of a round list, the way `leaderboard/page.tsx` asks them. `week`/`cup` say whether those boards answered. */
function factsOf(types: string[], answered: { week?: boolean; cup?: boolean; viewed?: string } = {}): BoardViewFacts {
  const f = navFlagsOf(types);
  return boardFactsOf({
    stages: types.map((type) => ({ type })),
    // The round the board shows is, unless a test picks another, the first.
    viewedStageType: answered.viewed ?? types[0],
    weekReady: f.isLeague && (answered.week ?? true),
    cupReady: f.hasCup && (answered.cup ?? true),
  });
}

/** A view is listed only when it shows something the default board does not, once, default first. Returns what is wrong, or null. */
function problemWith(views: readonly BoardView[], f: BoardViewFacts): string | null {
  if (views[0] !== "board") return `the default is not first: ${views.join(",")}`;
  if (new Set(views).size !== views.length) return `a view is listed twice: ${views.join(",")}`;
  const same = defaultBoardIs(f);
  if (same !== "board" && views.includes(same)) return `${same} is listed but is already the default board`;
  return null;
}

describe("the nine families, from the state machine's own fixtures", () => {
  const expected: Record<string, BoardView[]> = {
    stroke: ["board"],
    stableford: ["board"],
    match: ["board"],
    // One round robin is a round of matches, not a week.
    roundRobinFlights: ["board"],
    // The straight knockout's table IS its draw, so no Bracket tab; the same with flights.
    knockout: ["board"],
    flightedKnockout: ["board"],
    // A cup's table IS the cup.
    teamCup: ["board"],
    // Three weeks make a league.
    league: ["board", "week"],
    casual: ["board"],
  };

  it("covers every family there is", () => {
    expect(Object.keys(expected).sort()).toEqual([...FAMILIES].sort());
  });

  for (const family of FAMILIES) {
    it(`${family}: ${expected[family].join(" + ")}`, () => {
      const types = FAMILY_FIXTURES[family]().rounds.map((r) => r.type);
      const f = factsOf(types);
      const views = boardViews(f);
      expect(views).toEqual(expected[family]);
      expect(problemWith(views, f), family).toBeNull();
    });
  }

  it("a straight knockout's default IS the bracket, a cup's IS the cup, a league's is the table", () => {
    expect(defaultBoardIs(factsOf(["Bracket Stage"]))).toBe("bracket");
    expect(defaultBoardIs(factsOf(["Team Session", "Team Session"]))).toBe("cup");
    expect(defaultBoardIs(factsOf(["Round Robin", "Round Robin", "Round Robin"]))).toBe("board");
  });
});

describe("which board opens: a cup, a knockout and a stroke event each open the board the rule names", () => {
  it("a stroke event opens the table; a cup opens the cup; a straight knockout opens the draw", () => {
    expect(defaultBoardIs(factsOf(["Stroke Play Round"]))).toBe("board");
    expect(defaultBoardIs(factsOf(["Team Session", "Team Session"]))).toBe("cup");
    expect(defaultBoardIs(factsOf(["Bracket Stage"]))).toBe("bracket");
  });

  it("a straight knockout viewed on a picked stroke round opens the table, and then the draw is a tab (B150 D4)", () => {
    const f = factsOf(["Bracket Stage", "Stroke Play Round"], { viewed: "Stroke Play Round" });
    expect(f.straightKnockout).toBe(true);
    expect(defaultBoardIs(f)).toBe("board");
    expect(boardViews(f)).toEqual(["board", "bracket"]);
    // On the knockout round itself it is the draw and carries no Bracket tab.
    const own = factsOf(["Bracket Stage", "Stroke Play Round"], { viewed: "Bracket Stage" });
    expect(defaultBoardIs(own)).toBe("bracket");
    expect(boardViews(own)).toEqual(["board"]);
  });

  it("a cup that has not answered opens the table, and the cup wins over a knockout in the event", () => {
    expect(defaultBoardIs(factsOf(["Team Session"], { cup: false }))).toBe("board");
    expect(defaultBoardIs(factsOf(["Bracket Stage", "Team Session"]))).toBe("cup");
  });
});

describe("a knockout after qualifying", () => {
  it("has the board and the bracket: a stroke round first, then the draw", () => {
    const f = factsOf(["Stroke Play Round", "Bracket Stage"]);
    expect(f.straightKnockout).toBe(false);
    expect(boardViews(f)).toEqual(["board", "bracket"]);
  });

  it("does not depend on how the draw is divided: flights are drawn INSIDE the one bracket view", () => {
    // The fixture's flighted knockout is straight (no qualifying), so its three flights are three draws of ONE default board.
    const straight = FAMILY_FIXTURES.flightedKnockout();
    expect(straight.knockout?.draws).toHaveLength(3);
    expect(boardViews(factsOf(straight.rounds.map((r) => r.type)))).toEqual(["board"]);
  });
});

describe("a league's week", () => {
  it("is listed only when the week answered", () => {
    const types = ["Round Robin", "Round Robin", "Round Robin"];
    expect(boardViews(factsOf(types, { week: true }))).toEqual(["board", "week"]);
    expect(boardViews(factsOf(types, { week: false }))).toEqual(["board"]);
  });

  it("one weekly round is a medal and has no week", () => {
    expect(boardViews(factsOf(["Stroke Play Round"]))).toEqual(["board"]);
    expect(navFlagsOf(["Stroke Play Round"]).isLeague).toBe(false);
    expect(navFlagsOf(["Stroke Play Round", "Round Robin"]).isLeague).toBe(true);
  });
});

describe("a cup that cannot be scored yet, and a cup with a knockout", () => {
  it("a cup that has not answered has no cup view (and the default board says why)", () => {
    expect(boardViews(factsOf(["Team Session"], { cup: false }))).toEqual(["board"]);
  });

  it("a cup that also has a knockout still has the bracket as its second view; the cup stays the default", () => {
    const f = factsOf(["Team Session", "Bracket Stage"]);
    expect(f.straightKnockout).toBe(false);
    expect(defaultBoardIs(f)).toBe("cup");
    expect(boardViews(f)).toEqual(["board", "bracket"]);
  });
});

describe("the one place that asks the menu's three questions", () => {
  it("is the menu's own: a knockout type, a cup session, more than one weekly round", () => {
    expect(navFlagsOf([])).toEqual({ hasKnockout: false, hasCup: false, isLeague: false });
    expect(navFlagsOf(["Bracket Stage"])).toEqual({ hasKnockout: true, hasCup: false, isLeague: false });
    expect(navFlagsOf(["Team Session"])).toEqual({ hasKnockout: false, hasCup: true, isLeague: false });
    expect(navFlagsOf(["Round Robin", "Stroke Play Round"])).toEqual({ hasKnockout: false, hasCup: false, isLeague: true });
  });
});

describe("the view asked for", () => {
  it("is drawn when the event has it, and otherwise the default board is: never an error", () => {
    expect(viewAsked("bracket", ["board", "bracket"])).toBe("bracket");
    expect(viewAsked("week", ["board"])).toBe("board");
    expect(viewAsked("cup", ["board"])).toBe("board");
    expect(viewAsked("nonsense", ["board", "week"])).toBe("board");
    expect(viewAsked(undefined, ["board", "week"])).toBe("board");
  });

  it("every view has its tab's words", () => {
    expect(BOARD_VIEW_LABEL).toEqual({ board: "Board", bracket: "Bracket", cup: "Team cup", week: "This week" });
  });
});

describe("a round change inside a board keeps the view and the preview", () => {
  it("is one function: the path, the round, then what must survive", () => {
    expect(boardRoundHref("/leaderboard", "r2")).toBe("/leaderboard?round=r2");
    expect(boardRoundHref("/leaderboard", "r2", "stepper=1&build=1")).toBe("/leaderboard?round=r2&stepper=1&build=1");
    expect(boardRoundHref("/leaderboard", "r2", "view=week&stepper=1&build=1")).toBe("/leaderboard?round=r2&view=week&stepper=1&build=1");
  });
});

describe("the check itself (a control: it can fail)", () => {
  it("refuses a view that duplicates the default board, a repeat, and a default that is not first", () => {
    const straight = factsOf(["Bracket Stage"]);
    expect(problemWith(boardViews(straight), straight)).toBeNull();
    // PLANTED: a straight knockout that lists the bracket beside a default board that already IS the bracket.
    expect(problemWith(["board", "bracket"], straight)).toMatch(/already the default/);
    expect(problemWith(["board", "board"], straight)).toMatch(/twice/);
    expect(problemWith(["week", "board"], straight)).toMatch(/not first/);
  });
});

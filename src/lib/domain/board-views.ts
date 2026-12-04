import { boardFactsOf, defaultBoardIs, navFlagsOf, type BoardViewFacts } from "./default-board-is";

/**
 * WHICH BOARDS AN EVENT HAS, AS VIEWS OF THE ONE LEADERBOARD (R11). NO DIRECTIVE: pure, so the page that draws the tabs and
 * the tests that pin them ask the same function, and a server component can call it.
 *
 * `/leaderboard` is where somebody reads who is winning. The bracket, the team cup and the week used to be doors of their
 * own; while the redesign shows the leaderboard they are views of it (`?view=`). A view is listed ONLY when it shows
 * something the default board does not, and the default comes first:
 *   - a team cup's default board IS the cup, so it gets no cup view;
 *   - a straight knockout's default board IS its draw, so it gets no bracket view;
 *   - a knockout after qualifying has its standings and its bracket;
 *   - a league has its standings and its week.
 * A view asked for that is not listed draws the default board: never a 404 and never a redirect.
 *
 * The SEASON is deliberately not a view here. It is a club-level screen (`/series`, by organization) with no row in the
 * redesign's moves, and what an event's board should show of its season has no design yet.
 */
export type BoardView = "board" | "bracket" | "cup" | "week";

/** The words on the tabs: the old menu's own (Board, Bracket, Team cup, This week). */
export const BOARD_VIEW_LABEL: Readonly<Record<BoardView, string>> = {
  board: "Board",
  bracket: "Bracket",
  cup: "Team cup",
  week: "This week",
};

/** The facts, the menu's three questions and the default board's rule live in `default-board-is.ts` (the plain page imports that, not this file). */
export { boardFactsOf, defaultBoardIs, navFlagsOf, type BoardViewFacts };

/** The views this event has, the default first. One entry means no tabs. */
export function boardViews(f: BoardViewFacts): BoardView[] {
  const base = defaultBoardIs(f);
  const out: BoardView[] = ["board"];
  if (f.hasKnockout && base !== "bracket") out.push("bracket");
  if (f.hasCup && f.cupReady && base !== "cup") out.push("cup");
  if (f.isLeague && f.weekReady) out.push("week");
  return out;
}

/**
 * WHERE A ROUND CHANGE INSIDE A BOARD GOES: the path it is on, the round, and the query that must survive the press (`view=week`,
 * the redesign preview's own). ONE function for every in-board navigation (the round picker, the week strip), so none builds its own
 * address and drops the view or the preview.
 */
export function boardRoundHref(path: string, roundId: string, carry?: string): string {
  return `${path}?round=${roundId}${carry ? `&${carry}` : ""}`;
}

/** The view to draw for `?view=`: the one asked for when the event has it, else the default. */
export function viewAsked(asked: string | undefined, views: readonly BoardView[]): BoardView {
  return (views as readonly string[]).includes(asked ?? "") ? (asked as BoardView) : views[0];
}

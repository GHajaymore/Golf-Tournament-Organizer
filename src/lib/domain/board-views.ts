import { KNOCKOUT_STAGE_TYPES, WEEKLY_ROUND_TYPES, type StageTypeKey } from "../stage-types";

/** `TEAM_SESSION` of `services/cup.ts`, which reads the database and so cannot be imported here; typed, so a rename of the type breaks this line. */
const TEAM_SESSION_TYPE: StageTypeKey = "Team Session";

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

/**
 * THE THREE QUESTIONS THE MENU ASKS OF AN EVENT'S ROUNDS, asked in ONE place: is there a knockout, is there a cup, is it a
 * league. `stageTypes` are the event's rounds' types. (`(app)/layout.tsx` and the dashboard each ask the same three inline
 * today; they should adopt this in their next change, and nothing here edits them.)
 */
export function navFlagsOf(stageTypes: readonly string[]): { hasKnockout: boolean; hasCup: boolean; isLeague: boolean } {
  return {
    hasKnockout: stageTypes.some((t) => (KNOCKOUT_STAGE_TYPES as readonly string[]).includes(t)),
    hasCup: stageTypes.some((t) => t === TEAM_SESSION_TYPE),
    // "This week" earns a slot once there is more than one round to be a week OF: one round is a medal.
    isLeague: stageTypes.filter((t) => (WEEKLY_ROUND_TYPES as readonly string[]).includes(t)).length > 1,
  };
}

export interface BoardViewFacts {
  hasKnockout: boolean;
  /** The bracket is the first round (`isStraightKnockout`): the standings ARE the draw. */
  straightKnockout: boolean;
  hasCup: boolean;
  isLeague: boolean;
  /** `weekViewFor` answered: there is a week to show. */
  weekReady: boolean;
  /** `cupBoard` answered ok: two teams and at least one session. */
  cupReady: boolean;
}

/** What the default board IS for these facts, in the order `leaderboard/page.tsx` decides it: the cup, then the draw, then the table. */
export function defaultBoardIs(f: BoardViewFacts): "cup" | "bracket" | "board" {
  if (f.hasCup && f.cupReady) return "cup";
  if (f.hasKnockout && f.straightKnockout) return "bracket";
  return "board";
}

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

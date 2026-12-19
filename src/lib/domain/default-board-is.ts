import { KNOCKOUT_STAGE_TYPES, WEEKLY_ROUND_TYPES, isKnockoutRound, isPlayingRound, isStraightKnockout, isStructuralStage, type StageTypeKey } from "../stage-types";

/** `TEAM_SESSION` of `services/cup.ts`, which reads the database and so cannot be imported here; typed, so a rename of the type breaks this line. */
const TEAM_SESSION_TYPE: StageTypeKey = "Team Session";

/**
 * THE THREE QUESTIONS THE MENU ASKS OF AN EVENT'S ROUNDS, asked in ONE place: is there a knockout, is there a cup, is it a
 * league. `stageTypes` are the event's rounds' types. (`(app)/layout.tsx` and the dashboard each ask the same three inline
 * today; they should adopt this in their next change, and nothing here edits them.)
 */
export function navFlagsOf(stageTypes: readonly string[]): { hasKnockout: boolean; hasCup: boolean; hasWeeks: boolean } {
  return {
    hasKnockout: stageTypes.some((t) => (KNOCKOUT_STAGE_TYPES as readonly string[]).includes(t)),
    hasCup: stageTypes.some((t) => t === TEAM_SESSION_TYPE),
    // "This week" earns a slot once there is more than one round to be a week OF: one round is a medal.
    hasWeeks: stageTypes.filter((t) => (WEEKLY_ROUND_TYPES as readonly string[]).includes(t)).length > 1,
  };
}

/**
 * WHICH BOARD OPENS BY DEFAULT, DECIDED IN ONE PLACE (B150 D4). PURE, and apart from `board-views.ts` on purpose: the plain
 * `/leaderboard` (`leaderboard/default-board.tsx`) asks it and must import nothing of the redesign (`weight.spec.ts`,
 * `the-plain-leaderboard-carries-no-redesign.test.ts`), while the redesigned route's tabs (`board-views.ts`) ask it too. Before this the
 * page decided the order inline and `defaultBoardIs` was read only by the tabs, so the two could disagree (a straight knockout
 * viewed on a picked stroke round drew the table and got no Bracket tab).
 */

export interface BoardViewFacts {
  hasKnockout: boolean;
  /** The bracket is the first round (`isStraightKnockout`): the standings ARE the draw. */
  straightKnockout: boolean;
  /** The round the board is showing (`?round=` or its own) is a knockout round: a picked stroke round of a straight knockout shows its table. */
  viewedRoundIsKnockout: boolean;
  hasCup: boolean;
  /** The board is ON a round beside the cup: the one being played, which it opens on, or one picked by name. */
  onARoundBesideTheCup: boolean;
  hasWeeks: boolean;
  /** `weekViewFor` answered: there is a week to show. */
  weekReady: boolean;
  /** `cupBoard` answered ok: two teams and at least one session. */
  cupReady: boolean;
}

/**
 * WHETHER THIS ROUND STANDS BESIDE A TEAM CUP (ruling 5 of RD-08, 14 Dec 2026): a medal, a scramble or a round robin in an event
 * that also holds cup sessions. It has a table and a winner of its own, and the cup's score never changes for it. A knockout or a
 * single match has no table, and leaves the board on the cup.
 */
export function isBesideACup(stages: readonly { type: string }[], roundType: string | undefined): boolean {
  if (roundType === undefined || roundType === TEAM_SESSION_TYPE || !isPlayingRound(roundType) || isStructuralStage(roundType)) return false;
  return stages.some((s) => s.type === TEAM_SESSION_TYPE);
}

/**
 * THE FACTS, ASSEMBLED IN ONE PLACE: the default board and the tabs both build them here, so neither carries its own reading of
 * "is this a straight knockout". `stages` are the event's rounds in order; `viewedStageType` is the type of the round the board shows,
 * and `roundPicked` whether it is there by that round (`EventState.roundPicked`: `withBoardRound` opened on it, or was asked for it).
 */
export function boardFactsOf(input: {
  stages: readonly { type: string }[];
  viewedStageType: string | undefined;
  roundPicked: boolean;
  weekReady: boolean;
  cupReady: boolean;
}): BoardViewFacts {
  return {
    ...navFlagsOf(input.stages.map((s) => s.type)),
    straightKnockout: isStraightKnockout(input.stages),
    viewedRoundIsKnockout: input.viewedStageType !== undefined && isKnockoutRound(input.viewedStageType),
    onARoundBesideTheCup: input.roundPicked && isBesideACup(input.stages, input.viewedStageType),
    weekReady: input.weekReady,
    cupReady: input.cupReady,
  };
}

/**
 * What the default board IS for these facts, and the ONLY place that decides it: the cup, then the draw, then the table. The organizer's
 * board, the public link, the clubhouse TV and the phone's Board tab all ask it. A round beside the cup has its own table while it is
 * being played, and when it is picked; every other time a cup opens on the cup.
 */
export function defaultBoardIs(f: BoardViewFacts): "cup" | "bracket" | "board" {
  if (f.hasCup && f.cupReady && !f.onARoundBesideTheCup) return "cup";
  if (f.hasKnockout && f.straightKnockout && f.viewedRoundIsKnockout) return "bracket";
  return "board";
}

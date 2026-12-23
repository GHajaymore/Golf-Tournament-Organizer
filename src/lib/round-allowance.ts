import { findFormat, isManualFormat, isStrokeScored, needsTeams, sideSizeRange } from "./formats";
import { isHeadToHead, isIndividualStrokeRound } from "./stage-types";
import { NO_PAR_STROKES, roundPlayingHandicap } from "./domain/handicap";
import { committeeWeights } from "./domain/team";
import { basisFor } from "./domain/week-basis";
import { completedBefore, MATCH_PRICING_FROM, type CompletedOn } from "./domain/rule-dates";
import {
  resolveRoundHandicap,
  roundFrozenBeforeSideAllowance,
  roundParStrokesOf,
  type ResolvedRoundHandicap,
  type RoundHandicapRow,
} from "./domain/round-handicap";

/** Appendix C: four-ball stroke play. The format's own figure, 90, is four-ball match play. */
export const FOUR_BALL_STROKE_PLAY = 85;

/**
 * Appendix C: four-ball MATCH play, 90% — and what a Best Ball side plays at in
 * a match (2026-11-09).
 *
 * A pair counting its better ball IS a four-ball, and Appendix C's only figure
 * for a better ball in a match is this one. Best Ball's own 85% is the
 * four-ball STROKE-play figure, and it was offered in a match as well, so a
 * pair in a Best Ball round robin or knockout played five points of its
 * handicap short (a course handicap of 20: 17 where the Rules give 18). The
 * stroke-play figure is unchanged, and a committee's own figure still wins
 * (`effectiveAllowance`): this is the recommendation only.
 */
export const FOUR_BALL_MATCH_PLAY = 90;

/**
 * THE ALLOWANCE A ROUND PLAYS AT, WHICH DEPENDS ON THE ROUND AND NOT ONLY ON
 * ITS FORMAT.
 *
 * The Rules of Handicapping, Appendix C, give a four-ball two figures:
 *
 *     Four-ball stroke play   85%
 *     Four-ball match play    90%
 *
 * The format table holds one number per format, and for Four-Ball it held the
 * match-play one. So a four-ball MEDAL — a stroke-play round, every side
 * returning a card against the field — was offered 90% as "the recommended
 * allowance for this format", and played at it unless a committee knew better.
 * The seeded club's own four-ball round carries 85% "set by your committee, in
 * place of the usual 90%": whoever wrote the fixture knew the right figure and
 * had to type it over the app's.
 *
 * Found 2026-10-13 by reading the table while writing a test that works each
 * board out from the Rules. It is the same kind of fault as taking an allowance
 * of the rounded handicap (see `domain/handicap.ts`): a figure that looks
 * settled, defended by nothing, and one stroke in ten wrong on the day.
 *
 * `stageType` is REQUIRED, and that is the point. With it optional, a caller
 * that left it out would price a stroke four-ball at 90% while the board beside
 * it used 85% — two screens, one side, different handicaps. The compiler finds
 * every caller instead.
 *
 * BEST BALL IS WORKED PER SIDE (S7, 2026-12-06): `bestBallAllowance`, below.
 * What this returns for Best Ball is the figure for a side whose shape is not
 * known — a pair, the format's own size — and the figure every Best Ball round
 * frozen before the per-side rule keeps.
 */
export function recommendedAllowance(format: string, stageType: string | null | undefined): number {
  const f = findFormat(format);
  if (f.name === "Four-Ball" && !isHeadToHead(stageType ?? "")) return FOUR_BALL_STROKE_PLAY;
  if (f.name === "Best Ball" && isHeadToHead(stageType ?? "")) return FOUR_BALL_MATCH_PLAY;
  return f.allowance;
}

/**
 * What every Best Ball round played at before the figure was worked per side,
 * whatever its sides and whatever counted: the four-ball figures. A round
 * frozen before `RoundHandicap.frozenAllowance` existed keeps them
 * (`roundFrozenBeforeSideAllowance`).
 */
export const BEST_BALL_BEFORE_PER_SIDE = { stroke: FOUR_BALL_STROKE_PLAY, match: FOUR_BALL_MATCH_PLAY } as const;

/**
 * A SIDE OF THREE COUNTING ONE OR TWO BALLS, at stroke play or Stableford: no row
 * in Appendix C (its only three-player row is the scramble), so the figure is the
 * committee's to set and the app's default is a club convention: 85, what clubs
 * play today. CLOSED by the Golf Product Lead, 9 Dec 2026: TourneyHQ does not
 * invent a figure between the table's rows (the 6 Dec proposal of 80 and 95 is
 * withdrawn), and 85 is fair in direction — a three at best 1 gets more strokes
 * than a four at best 1 (75), right for a side with fewer balls.
 */
export const BEST_BALL_SIDE_OF_THREE_CONVENTION = 85;

/**
 * A SIDE THAT COUNTS EVERY BALL, where Appendix C has no row for it: a pair
 * counting both, a three counting all three (stroke play or a match), and a four
 * counting all four in a match. 100, said as a CLUB CONVENTION (Golf Product Lead,
 * 9 Dec 2026, the one change to J20's 85/90):
 *
 *   - an allowance is cut below 100 because a side PICKS its best ball, which
 *     favours high handicaps; when every ball counts nothing is picked and the
 *     side's score is the sum of its players' nets;
 *   - both every-ball rows the table has ever carried say 100 ("All 4 of 4"
 *     stroke play; "Total score of 2" match play in the 2020 text);
 *   - at 85 a best-3 round drawn 4 / 4 / 3 would play the fours at 100 and the
 *     three, who must count every ball, at 85: fewer balls AND fewer strokes.
 *
 * Never "the Rules' figure" (J20's finding stands: Appendix C has no row for a
 * pair counting both at stroke play or for any side of three). A pair counting
 * both in a match becomes the Rules' figure only once somebody has read "Total
 * score of 2 match play 100%" in the 2024 printed text. A four counting all four
 * at STROKE play is the table's own row and is not this (`rules: true`).
 */
export const BEST_BALL_EVERY_BALL_CONVENTION = 100;

/**
 * A SIDE BIGGER THAN A PAIR IN A MATCH, counting fewer than all its balls: no row
 * in Appendix C (its match-play rows are four-ball, 90, and total of two, 100), so
 * the default is a club convention: 90, the four-ball match figure. Closed by the
 * same 9 Dec ruling. Every ball counting is 100 (`BEST_BALL_EVERY_BALL_CONVENTION`).
 */
export const BEST_BALL_MATCH_CONVENTION = FOUR_BALL_MATCH_PLAY;

/**
 * THE ALLOWANCE A BEST BALL SIDE IS RECOMMENDED, FROM ITS OWN SHAPE — the one place
 * it is worked out (S7, 2026-12-06).
 *
 * Rules of Handicapping (2024), Appendix C, prices a SHAPE: how many balls a side
 * has and how many of them count on each hole.
 *
 *     stroke play (and Stableford, which Appendix C gives the same figures)
 *       best 1 of 2 (four-ball)   85        best 1 of 4   75
 *                                           best 2 of 4   85
 *                                           best 3 of 4  100
 *                                           all 4 of 4   100
 *     match play
 *       best 1 of 2 (four-ball)   90
 *
 *     (par/bogey, which the app does not offer, is its own column: four-ball 90;
 *     best 1, 2, 3, 4 of 4 at 75, 80, 90, 100. The 2020 text's "total of 2" in a
 *     match, 100, is not in the R&A's current table and is not cited: J20.)
 *
 * The fewer of a side's balls that count, the more a high handicap's good holes
 * help it, so the allowance falls. Where the table has no row the figure is a club
 * convention, said as one (`rules: false`): every ball counting is 100
 * (`BEST_BALL_EVERY_BALL_CONVENTION`), a three counting one or two 85, and any side
 * but a better-ball pair in a match 90 (Golf Product Lead, 9 Dec 2026):
 *
 *     side  counting   stroke / Stableford     match
 *     4     best 1     75  Rules               90  convention
 *     4     best 2     85  Rules               90  convention
 *     4     best 3    100  Rules               90  convention
 *     4     all 4     100  Rules              100  convention
 *     2     better     85  Rules               90  Rules
 *     2     both      100  convention         100  convention
 *     3     best 1-2   85  convention          90  convention
 *     3     all 3     100  convention         100  convention
 *
 * `sideSize` is the side AS DRAWN: a partner who withdraws or makes no return does
 * not change the others' strokes (Rule 23.1, and Appendix C's note on four-ball).
 * `countBest` is the round's count, the effective one (`effectiveCountBest`); a
 * count above the side's size is the whole side. Every argument is REQUIRED, so a
 * caller cannot leave the shape out and be priced as a pair.
 *
 * This is the RECOMMENDATION. A committee's own figure (`Stage.handicapAllowance`)
 * wins over it for every side (`allowanceForBall`).
 */
export function bestBallAllowance(sideSize: number, countBest: number, headToHead: boolean): { pct: number; rules: boolean } {
  const size = Math.round(sideSize);
  const unknown = { pct: headToHead ? BEST_BALL_BEFORE_PER_SIDE.match : BEST_BALL_BEFORE_PER_SIDE.stroke, rules: false };
  // A side of one is not a Best Ball side (`teamProblems` says so) and has no shape to price.
  if (!Number.isFinite(size) || size < 2) return unknown;
  const asked = Number.isFinite(countBest) ? Math.round(countBest) : 1;
  const counting = Math.min(size, Math.max(1, asked));
  if (size > 4) return unknown;
  // All 4 of 4 at stroke play is the table's own row; every other side counting every ball has none.
  if (counting === size && !(size === 4 && !headToHead)) return { pct: BEST_BALL_EVERY_BALL_CONVENTION, rules: false };
  if (headToHead) {
    if (size === 2) return { pct: FOUR_BALL_MATCH_PLAY, rules: true };
    return { pct: BEST_BALL_MATCH_CONVENTION, rules: false };
  }
  if (size === 4) return { pct: counting === 1 ? 75 : counting === 2 ? 85 : 100, rules: true };
  if (size === 2) return { pct: FOUR_BALL_STROKE_PLAY, rules: true };
  return { pct: BEST_BALL_SIDE_OF_THREE_CONVENTION, rules: false };
}

/**
 * WHETHER A BEST BALL SIDE PLAYS A FIGURE OTHER THAN ITS SHAPE'S — the one comparison (S7, Golf Pro check
 * of 10 Dec 2026, owed item 1). `figure` is what the side's balls are priced at, as the loader resolves it
 * (`sideAllowancesFor`: a frozen row's figure, then the pin, then the shape); `size` the side as drawn and
 * `countBest` the round's effective count. Returns the figure its shape would give where the two differ —
 * a side that has BEGUN keeps the figure it began at (golfpro-f1515-1), so a four that began as a three
 * keeps 85 where a four counting one is 75 — and null where they agree. The print, the report and the
 * notice at a join all ask this, so they cannot disagree about which side keeps another figure.
 */
export function shapeFigureWhereKept(figure: number, size: number, countBest: number, headToHead: boolean): number | null {
  const shape = bestBallAllowance(size, countBest, headToHead).pct;
  return figure === shape ? null : shape;
}

/**
 * THE ONE LINE A JOIN SAYS WHEN THE SIDE KEEPS ANOTHER FIGURE (Golf Pro check, 10 Dec 2026, owed item 1): a
 * player joined a Best Ball side whose figure — what the loader prices its balls at, `figure` — is not the
 * figure for its shape now. The side keeps it (a side's figure is fixed by the shape it began in, and only a
 * committee re-prices it); the committee is told, with no press added, naming the side and both figures,
 * so a desk that typed a four in one at a time can see the side has kept the figure of the side it began as. The line
 * says the figure the side KEEPS, never the one it began at (GPL, 11 Dec 2026): after a re-work they differ.
 *
 * Null where there is nothing to say: any format but Best Ball, a committee's flat figure (which every side
 * plays), a round kept at the figure it began at (`pinned`: every side plays it, and the rules sheet says
 * so), no figure yet, or a figure that IS the shape's. Every argument REQUIRED; `countBest` is the
 * effective count (`effectiveCountBest`).
 */
export function keptFigureLine(
  round: { format: string; type: string; countBest: number; handicapAllowance: number },
  side: { name: string; size: number },
  figure: number | null,
  pinned: boolean,
): string | null {
  if (findFormat(round.format).name !== "Best Ball" || round.handicapAllowance > 0 || pinned || figure === null) return null;
  if (side.size < 2) return null;
  const headToHead = isHeadToHead(round.type);
  const shape = shapeFigureWhereKept(figure, side.size, round.countBest, headToHead);
  if (shape === null) return null;
  return `${side.name} keeps ${figure}% in this round. A ${sideShapeSaid(side.size, round.countBest, headToHead)} plays ${shape}%.`;
}

/**
 * A BEST BALL SIDE'S SHAPE IN WORDS, after "a": "side of 4 counting 1 ball", "side of 2 counting both balls". The one
 * wording of a shape, so the join's line (`keptFigureLine`) and the re-work's confirm (`domain/best-ball-side-rework.ts`)
 * name the same shape the same way. `countBest` is the effective count; a count above the side is the whole side.
 */
export function sideShapeSaid(size: number, countBest: number, headToHead: boolean): string {
  // How many of the side's balls count: the one statement of "a count above the side is the whole side".
  const counting = bestBallFiguresBySize([size], countBest, headToHead)[0]?.counting ?? 0;
  const balls = counting === size ? (size === 2 ? "both balls" : "every ball") : counting === 1 ? "1 ball" : `${counting} balls`;
  return `side of ${size} counting ${balls}`;
}

/** A Best Ball round's sheet with sides drawn: before then no size is known, so no side's figure is either. */
function sidesDrawn(bestBall: BestBallSheetPriced | null): bestBall is BestBallSheetPriced {
  return bestBall !== null && bestBall.sizes.length > 0;
}

/** What a Best Ball round with no committee figure plays, said whole: each side its own (S7). */
const EACH_SIDES_OWN = "each side's own figure";

/**
 * A TEAM ROUND'S ALLOWANCE IN A FEW WORDS, for paper and the results report (PE review M2, 9 Dec 2026):
 * "85%", or for a Best Ball round whose sides play different figures, each one by the size of side
 * ("75% for sides of 4, 85% for sides of 3"). A side that keeps a figure other than its shape's (it has
 * begun, golfpro-f1515-1) is said as kept, never folded into its size's figure: "75% for sides of 4, 85%
 * kept by a side of 4" (Golf Pro check, 10 Dec 2026), so a printed card never states a figure a side is
 * not playing at. `bestBall` is `bestBallSheetFacts` (REQUIRED, null for any other round or before sides
 * are drawn, which says the round's own figure), and its `sides` — each side's figure AS ITS ROWS CARRY
 * IT — are REQUIRED here: without them the sizes alone would answer with the shape's figure. The
 * committee's own figure wins, flat, as it does on the ball.
 */
export function teamAllowanceShort(
  s: { format: string; type: string; handicapAllowance: number },
  bestBall: BestBallSheetPriced | null,
): string {
  if (s.handicapAllowance > 0) return `${s.handicapAllowance}%`;
  const headToHead = isHeadToHead(s.type);
  if (findFormat(s.format).name === "Best Ball" && sidesDrawn(bestBall)) {
    if (bestBall.pinned) return `${headToHead ? BEST_BALL_BEFORE_PER_SIDE.match : BEST_BALL_BEFORE_PER_SIDE.stroke}%`;
    const figures = sideFiguresOf(bestBall, headToHead).sort(
      (a, b) => b.size - a.size || Number(b.asShape) - Number(a.asShape) || a.pct - b.pct,
    );
    if (new Set(figures.map((f) => f.pct)).size === 1) return `${figures[0].pct}%`;
    return figures
      .map((f) => (f.asShape ? `${f.pct}% for sides of ${f.size}` : `${f.pct}% kept by ${f.count === 1 ? "a side" : `${f.count} sides`} of ${f.size}`))
      .join(", ");
  }
  return `${recommendedAllowance(s.format, s.type)}%`;
}

/** What a screen that states a round's one allowance says instead for a Best Ball round (`bestBallAllowanceSaid`). */
export interface BestBallAllowanceSaid {
  /** Drawn bold, after "Handicap allowance". */
  figure: string;
  /** The rest of the sentence, its own punctuation included. */
  rest: string;
  /** What the round plays with no committee figure set: "Back to …", and "Keep …" where none is set. */
  ownFigures: string;
}

/**
 * "HANDICAP ALLOWANCE …" ON THE ROUND'S CARD AND ON TEAMS & PAIRS, for a Best Ball round (N-BB2, 12 Dec 2026). No one
 * figure is true of every side, so neither screen may state the round's own 85% (Teams & pairs did, over fours playing
 * 75%). Said in the order the ball is priced in: a committee's figure, on every side; the figure a round under way
 * keeps, on every side; else each side's own, in `teamAllowanceShort`'s words, so a four keeping 85% is named as
 * keeping it and never as 75%. Null for any other format, whose one figure is true. `bestBall` is
 * `bestBallSheetFacts` (REQUIRED; null before sides are drawn).
 */
export function bestBallAllowanceSaid(
  s: { format: string; type: string; handicapAllowance: number },
  bestBall: BestBallSheetPriced | null,
): BestBallAllowanceSaid | null {
  if (findFormat(s.format).name !== "Best Ball") return null;
  const drawn = sidesDrawn(bestBall);
  const own = teamAllowanceShort({ ...s, handicapAllowance: 0 }, bestBall);
  const ownFigures = drawn && bestBall.pinned ? own : EACH_SIDES_OWN;
  if (s.handicapAllowance > 0) return { figure: `${s.handicapAllowance}%`, rest: " on every side, set by your committee in place of each side's own figure.", ownFigures };
  if (!drawn) return { figure: "set for each side", rest: ", by its size and how many scores count.", ownFigures };
  if (bestBall.pinned) return { figure: own, rest: " on every side, the figure the round began at.", ownFigures };
  return { figure: "set for each side", rest: own.includes(" ") ? `: ${own}.` : `: every side plays ${own}.`, ownFigures };
}

/**
 * THE SHARES A ROUND'S "HANDICAP SPLIT" LINE SHOWS, best player first: the committee's own where one is stored for the format's
 * side, else the format's for its side (greensomes' 60 / 40); null for a round priced by one figure. Teams & pairs, Rounds &
 * formats and the allowance door all read it, so the line, its Back button and a refusal cannot name different splits.
 */
export function roundSplitShares(s: { format: string; allowanceWeights: readonly number[] }): number[] | null {
  const f = findFormat(s.format);
  return s.allowanceWeights.length === f.sideSize ? [...s.allowanceWeights] : (f.weightsBySideSize?.[f.sideSize] ?? null);
}

/**
 * THE WORDS AFTER "Back to" ON A ROUND'S ALLOWANCE BUTTON (the Golf Product Lead, "The allowance refusal on Best Ball and split
 * rounds", 23 Dec 2026, question 3): a round scored by a split goes back to "the split"; a Best Ball round to its sides' own
 * (`bestBallAllowanceSaid(...).ownFigures`: "each side's own figure", or the one figure a round kept at its first figure plays);
 * any other round to its one recommended figure. Read by both buttons (`RoundAllowance`, `RoundTeamScoring`) and by the door's
 * refusal ("You pressed Back to the split"), so the refusal always names a button the person can find.
 */
export function allowanceBackWords(r: { shares: readonly number[] | null; bestBall: { ownFigures: string } | null; recommended: number }): string {
  if (r.shares) return "the split";
  if (r.bestBall) return r.bestBall.ownFigures;
  return `${r.recommended}%`;
}

/**
 * THE ALLOWANCE A ROUND PLAYS NOW, AS ITS CARD SAYS IT (the same ruling, rule 1): the first half of "Changed to … on another
 * screen" and both halves of Recent changes. Never a figure no side plays: with no committee figure a split round plays its split
 * ("the 60 / 40 split", as `roundSplitShares` gives it), never the flat figure its format stores and never uses; a Best Ball round
 * each side's own (`teamAllowanceShort` of its sheet), or, before any side is drawn, "each side's own figure", since no size is
 * known yet. `shares` is `roundSplitShares`; `bestBall` is `bestBallSheetFacts` (null for any other round, or before the draw).
 */
export function allowanceInForceWords(
  s: { format: string; type: string; handicapAllowance: number },
  shares: readonly number[] | null,
  bestBall: BestBallSheetPriced | null,
): string {
  if (s.handicapAllowance > 0) return `${s.handicapAllowance}%`;
  if (shares) return `the ${shares.join(" / ")} split`;
  if (findFormat(s.format).name === "Best Ball") return sidesDrawn(bestBall) ? teamAllowanceShort(s, bestBall) : EACH_SIDES_OWN;
  return `${recommendedAllowance(s.format, s.type)}%`;
}

/**
 * WHAT A BEST BALL ROUND'S SHEET IS TOLD (`bestBallSheetFacts`, S7): the size of each side as drawn, the round's
 * effective count, whether it plays the figure it began at, and each side's figure AS ITS ROWS CARRY IT.
 *
 * `sides` is the second read's point 6 (9 Dec 2026): the sheet, the print and the report state the figure the
 * ball is priced at, not the figure the side's live shape would give. A four frozen at 75% that loses a partner
 * plays 75% (golfpro-f1515-1), and the sheet said "Sides of 3: 85%". Each entry is the loader's own figure
 * (`sideAllowancesFor`: a frozen row's figure, then the side's shape). It is optional in the type only because
 * `TermsInput` (`rules.ts`, held by another pull request) declares the older shape; the one producer,
 * `bestBallSheetFacts`, always fills it (`best-ball-count-change-reprices.audit.test.ts`), and without it the
 * live shape answers, as before.
 */
export interface BestBallSheet {
  sizes: readonly number[];
  countBest: number;
  pinned: boolean;
  sides?: ReadonlyArray<{ size: number; pct: number }>;
}

/** The sheet with each side's figure as its rows carry it, REQUIRED: what `teamAllowanceShort` prints from. */
export type BestBallSheetPriced = Omit<BestBallSheet, "sides"> & { sides: ReadonlyArray<{ size: number; pct: number }> };

/**
 * EACH DIFFERENT (size, figure) A BEST BALL ROUND'S SIDES PLAY, with how many sides play it: the figure the rows
 * carry where the sheet was told it, else the figure for the side's shape; `asShape` says whether the two agree
 * (`shapeFigureWhereKept`), so the words can say "the figure this side keeps" where they do not.
 */
function sideFiguresOf(b: BestBallSheet, headToHead: boolean): { size: number; pct: number; asShape: boolean; count: number }[] {
  const sides = b.sides ?? b.sizes.map((size) => ({ size, pct: bestBallAllowance(size, b.countBest, headToHead).pct }));
  const seen = new Map<string, { size: number; pct: number; asShape: boolean; count: number }>();
  for (const s of sides) {
    if (s.size <= 0) continue;
    const key = `${s.size}:${s.pct}`;
    const was = seen.get(key);
    if (was) was.count += 1;
    else seen.set(key, { size: s.size, pct: s.pct, asShape: shapeFigureWhereKept(s.pct, s.size, b.countBest, headToHead) === null, count: 1 });
  }
  return [...seen.values()];
}

/**
 * WHOSE A BEST BALL SIDE'S FIGURE IS, in the words the sheet and the count change's confirm both use: "club
 * convention" where Appendix C has no row, "the stroke-play figure" where a Stableford round carries the
 * stroke-play row over (Appendix C has Stableford rows only for the individual and the four-ball; golfpro-s7 (e),
 * F-1515-5), else "the Rules' figure". Asks `bestBallAllowance` for the row.
 */
export function bestBallFigureWhose(size: number, countBest: number, headToHead: boolean, stableford: boolean): string {
  const { rules } = bestBallAllowance(size, countBest, headToHead);
  const carried = stableford && !(size === 2 && Math.min(Math.max(1, countBest), size) === 1);
  return !rules ? "club convention" : carried ? "the stroke-play figure" : "the Rules' figure";
}

/**
 * EACH SIZE OF SIDE A BEST BALL ROUND HAS, WITH ITS FIGURE, largest side first: what the notice to an event under
 * way says the Rules' figure would be (Golf Product Lead ruling 9, `domain/best-ball-at-change.ts`). `counting` is
 * how many of that side's balls count (the count, capped at the side). Asks `bestBallAllowance` and nothing else.
 */
export function bestBallFiguresBySize(
  sizes: readonly number[],
  countBest: number,
  headToHead: boolean,
): { size: number; counting: number; pct: number; rules: boolean }[] {
  return [...new Set(sizes.filter((n) => n > 0))]
    .sort((a, b) => b - a)
    .map((size) => ({ size, counting: Math.min(size, Math.max(1, countBest)), ...bestBallAllowance(size, countBest, headToHead) }));
}

/**
 * THE SIDES A ROUND IS PLAYED IN — the one answer (PE review S2, 9 Dec 2026): the
 * round's own sides where it has any, else the tournament's (`stageId` null).
 * Never both: a round with its own sides that also took the tournament's would
 * field every pairing twice. `teamsForStage`, the side figure's loaders and a
 * joiner's figure all ask this, so they cannot disagree about which side a
 * player is on.
 */
export function sidesOfRound<T extends { stageId: string | null }>(teams: readonly T[], stageId: string): T[] {
  const scoped = teams.filter((t) => t.stageId === stageId);
  return scoped.length > 0 ? scoped : teams.filter((t) => t.stageId === null);
}

/**
 * EACH PLAYER'S RECOMMENDED FIGURE IN A BEST BALL ROUND, by the side they are on.
 *
 * `sides` are the sides AS DRAWN — every member, withdrawn or not (`withdrawn` is
 * carried so that a caller says it has not filtered them out: a side drawn as four
 * stays a four). `pinned` is `roundFrozenBeforeSideAllowance` for the round: then
 * every side keeps the figure the round began at. Empty for any other format, whose
 * players take the round's own recommendation.
 */
export function bestBallSideAllowances(
  round: { format: string; type: string | null | undefined; countBest: number },
  sides: ReadonlyArray<ReadonlyArray<{ playerId: string; withdrawn: boolean }>>,
  pinned: boolean,
): Map<string, number> {
  const out = new Map<string, number>();
  if (findFormat(round.format).name !== "Best Ball") return out;
  const headToHead = isHeadToHead(round.type ?? "");
  for (const side of sides) {
    const pct = pinned
      ? headToHead
        ? BEST_BALL_BEFORE_PER_SIDE.match
        : BEST_BALL_BEFORE_PER_SIDE.stroke
      : bestBallAllowance(side.length, round.countBest, headToHead).pct;
    for (const m of side) out.set(m.playerId, pct);
  }
  return out;
}

/**
 * WHAT A BEST BALL ROUND WAS WHEN ITS FIGURE WENT PER SIDE (`Stage.bestBallAtChange`, written once by
 * migration A061; Golf Product Lead ruling 9, 9 Dec 2026):
 *
 *   BEST_BALL_KEPT   its event was under way (any round played, in any format) and it was not: it keeps the figure
 *                    the event started at, 85 (90 in a match), until the committee moves it
 *   BEST_BALL_MOVED  its event had nothing played: it takes the per-side figure; the organizer is told once
 *   ""               every round made since
 */
export const BEST_BALL_KEPT = "kept";
export const BEST_BALL_MOVED = "moved";

/**
 * WHETHER A BEST BALL ROUND PLAYS THE FIGURE IT BEGAN AT — 85 (90 in a match) for every side — rather than
 * each side's own: a round frozen before the per-side figure (`roundFrozenBeforeSideAllowance`), or a round of
 * an event already under way when it landed (`BEST_BALL_KEPT`). A software release never changes the terms of a
 * competition in play; the committee may, by its own press. Both arguments REQUIRED: the loader, the freeze, a
 * joiner and the rules sheet each ask this, so they cannot disagree about which rounds are pinned.
 */
export function roundKeepsTheFigureItBeganAt(
  atChange: string,
  rows: Iterable<{ frozen?: number | null; frozenAllowance?: number | null }>,
): boolean {
  return atChange === BEST_BALL_KEPT || roundFrozenBeforeSideAllowance(rows);
}

/** A player's frozen row, as far as the allowance is concerned. */
type FrozenAllowanceRow = { frozen?: number | null; frozenAllowance?: number | null };

const frozenFigure = (row: FrozenAllowanceRow | null | undefined): number | null =>
  row && typeof row.frozen === "number" && typeof row.frozenAllowance === "number" && row.frozenAllowance > 0
    ? row.frozenAllowance
    : null;

/**
 * EACH PLAYER'S FIGURE IN A BEST BALL ROUND — the one rule the loader asks (`roundHandicapRows`), in this order
 * (Golf Pro ruling golfpro-f1515-1, 6 Dec 2026):
 *
 *   0. a committee's flat figure (`Stage.handicapAllowance > 0`) wins over all of this. It is asked by
 *      `allowanceForBall`, where the round is priced, because a screen may preview a figure of its own;
 *   1. a FROZEN row's `frozenAllowance`: what the side started at. The allowance is a term of the
 *      competition, fixed by the shape the side began in, so a partner removed, a move or a substitute
 *      never re-prices anybody (`joinerFrozenAllowance` writes a joiner's);
 *   2. a round frozen before that was written down, or a round of an event under way when it was
 *      (`roundKeepsTheFigureItBeganAt`, `atChange` is `Stage.bestBallAtChange`): the old 85/90, for every
 *      side and every player in it;
 *   3. a round with no card: the side's figure for its shape as drawn now (`bestBallSideAllowances`).
 *
 * Empty for any other format, whose players take the round's own recommendation.
 */
export function sideAllowancesFor(
  round: { format: string; type: string | null | undefined; countBest: number },
  sides: ReadonlyArray<ReadonlyArray<{ playerId: string; withdrawn: boolean }>>,
  rows: ReadonlyMap<string, FrozenAllowanceRow>,
  atChange: string,
): Map<string, number> {
  const out = bestBallSideAllowances(round, sides, roundKeepsTheFigureItBeganAt(atChange, rows.values()));
  for (const playerId of out.keys()) {
    const stored = frozenFigure(rows.get(playerId));
    if (stored !== null) out.set(playerId, stored);
  }
  return out;
}

/**
 * THE FIGURE TO WRITE FOR A PLAYER WHO JOINS A SIDE IN A ROUND ALREADY UNDER WAY — moved from another side,
 * a substitute, a late add (golfpro-f1515-1 (1b, 1c)). One side, one figure: the RECEIVING side's frozen
 * figure, never one the joiner carried from elsewhere and never the side's new live shape. Null in a round
 * frozen before the per-side figure (`pinned`), so the joiner reads the same pin as his partners. This is
 * the rule for a side that HAS BEGUN (`bestBallSideHasBegun`); a side that has not is priced at its shape,
 * every member at once (`figureAfterSideChange`), because its partners' stored figures were never its own.
 *
 * `others` are the side's other members' rows; `sizeAfter` the side's size with the joiner on it.
 */
export function joinerFrozenAllowance(
  round: { format: string; type: string | null | undefined; countBest: number },
  others: ReadonlyArray<FrozenAllowanceRow | null | undefined>,
  pinned: boolean,
  sizeAfter: number,
): number | null {
  if (pinned) return null;
  for (const row of others) {
    const stored = frozenFigure(row);
    if (stored !== null) return stored;
  }
  return bestBallAllowance(sizeAfter, round.countBest, isHeadToHead(round.type ?? "")).pct;
}

/**
 * Golf Pro check, 10 Dec 2026: a side that had members when the round froze, and has not yet scored, IS re-priced by a
 * change to the draw. The first group's card says nothing about a side still to tee off. Were it ever ruled the other
 * way, this one line keeps such a side at the figure the freeze wrote.
 */
export const A_SIDE_THERE_AT_THE_FREEZE_HAS_BEGUN: boolean = false;

/**
 * WHETHER A BEST BALL SIDE HAS BEGUN A ROUND, so that it has a figure of its own to keep (GPL ruling 10 Dec 2026, N-BBSTART).
 *
 * A side begins at its OWN first score: a hole score saved for a member while he is on it, which `SideInRound.beganAt`
 * records (`services/side-in-round.ts`). Until then every member's stored figure was written for something else (the
 * round's recommendation for a player on no side, the side he was moved from, the side of ONE he was while his partners
 * were added), and each change to the side works it out again from its shape.
 *
 * This asked when the `Team` row was MADE. A side created empty before the round's first card and filled after it
 * read as begun, so each partner took the figure of the side of one before him: a four counting 1 played 85 for
 * Appendix C's 75. A side whose players had each returned a card BEFORE they were put on it read as begun too.
 *
 * Every fact is required. `holdsCard`: a side whose only score was a slip, since cleared, has not begun.
 */
export function bestBallSideHasBegun(side: { beganAt: Date | null; thereAtFreeze: boolean; members: number; holdsCard: boolean }): boolean {
  if (side.members < 1) return false;
  if (A_SIDE_THERE_AT_THE_FREEZE_HAS_BEGUN && side.thereAtFreeze) return true;
  return side.beganAt !== null && side.holdsCard;
}

/**
 * WHAT IS WRITTEN WHEN A BEST BALL SIDE'S MEMBERSHIP CHANGES in a round already frozen — the one rule the
 * membership actions ask (`joinerTakesSideFigure`, `sideLostAMember`):
 *
 *   - a round kept at the figure it began at (`pinned`): the pin, null, for a joiner only;
 *   - a side that HAS BEGUN (`bestBallSideHasBegun`): the joiner takes the receiving side's frozen figure and
 *     nobody else moves (`joinerFrozenAllowance`, golfpro-f1515-1); a removal writes nothing;
 *   - a side that has NOT begun: the figure for its shape now — its size after the change and the round's
 *     count (`bestBallAllowance`) — written on EVERY member (`everyone`), so a side made up one player at a
 *     time is worked out again at each step and never inherits the side of one it started as.
 *
 * `joining` says whether a player joined (else one left); `others` are the rows of the side's members other
 * than the joiner (all of them, after a removal); `sizeAfter` is the side as drawn after the change.
 */
export function figureAfterSideChange(
  round: { format: string; type: string | null | undefined; countBest: number },
  change: { joining: boolean; others: ReadonlyArray<FrozenAllowanceRow | null | undefined>; sizeAfter: number },
  pinned: boolean,
  begun: boolean,
): { figure: number | null; everyone: boolean } | null {
  if (pinned) return change.joining ? { figure: null, everyone: false } : null;
  if (begun) return change.joining ? { figure: joinerFrozenAllowance(round, change.others, false, change.sizeAfter), everyone: false } : null;
  if (change.sizeAfter < 1) return null;
  return { figure: bestBallAllowance(change.sizeAfter, round.countBest, isHeadToHead(round.type ?? "")).pct, everyone: true };
}

/**
 * THE ALLOWANCE ONE PLAYER'S OWN BALL IS PRICED AT: the committee's figure for the
 * round when it has set one, else this player's side's figure where the round
 * works it per side (Best Ball, through the row the loader resolved), else the
 * round's recommendation. `playingHandicapPartsInRound` asks this and nothing else.
 */
export function allowanceForBall(round: RoundPricing, row: RoundHandicapRow | null | undefined): number {
  if (round.handicapAllowance > 0) return round.handicapAllowance;
  const side = row?.sideAllowance;
  if (typeof side === "number" && side > 0 && findFormat(round.format).name === "Best Ball") return side;
  return recommendedAllowance(round.format, round.type);
}


/**
 * How many partners' scores count on each hole for this round.
 *
 * Zero means the organizer has said nothing, which is one — the single best
 * ball, as four-ball and best ball are normally played. A stored zero must
 * never read as "count none", which would score every hole as blank.
 *
 * Capped at the number of players a side can hold: "best 6 of 4" is not a
 * format, and letting it through would just be a confusing way of writing
 * "everyone counts".
 *
 * Here since S7 (moved from `services/teams.ts`, which still exports it): a
 * Best Ball side's allowance is worked from it (`bestBallAllowance`).
 */
export function effectiveCountBest(format: string, override: number): number {
  if (!Number.isFinite(override) || override <= 0) return 1;
  return Math.min(Math.round(override), sideSizeRange(format).max);
}

/** The allowance actually in force for a round: the committee's, or the
 *  recommendation for that format in that kind of round when they have set none. */
export function effectiveAllowance(format: string, override: number, stageType: string | null | undefined): number {
  return override > 0 ? override : recommendedAllowance(format, stageType);
}

/**
 * WHETHER A ROUND IN THIS FORMAT GIVES THE STROKES FOR TEES OF A HIGHER PAR
 * (Rules of Handicapping 6.2b — see `roundPlayingHandicap` in `domain/handicap.ts`).
 *
 * The Rule covers stroke play and match play counted in gross or net STROKES,
 * and names what it leaves out: where the result is counted against par —
 * Stableford, par/bogey — each player is already measured against the par of
 * their own tees, and nothing is added.
 *
 *   yes   stroke play, match play, a Nassau, skins, and the formats where
 *         every player plays their own ball and one or more count
 *         (four-ball, best ball, a shamble)
 *   no    Stableford and Modified Stableford, by the Rule
 *   no    a player whose side shares one ball (foursomes, greensomes, a
 *         scramble). He has no ball of his own to give them to: the SIDE takes
 *         them, in `sideParStrokes` below
 *   no    a round scored by hand, which this app does not price.
 */
export function parStrokesApply(format: string, scoringBasis: string | null | undefined): boolean {
  return findFormat(format).ball !== "single" && countedInStrokes(format, scoringBasis);
}

/**
 * THE STROKES FOR THE PARS OF A SIDE THAT SHARES ONE BALL (Golf Product Lead, ruling 5, 13 Dec 2026): the AVERAGE of its
 * players' own, each against the lowest par the field is playing. `sideHandicapFromPartners` adds it whole to the side's share,
 * before the one rounding, so a half from partners on different pars is kept until then. Nobody else adds it.
 *
 * Rule 6.2b(i) gives the difference in pars and adds it AFTER the allowance; it speaks of a player and not of a side. The side's
 * figure is CONGU's (Guidance on the Rules of Handicapping, v1.7, 2024): "half the combined adjustments for each side" in
 * foursomes and greensomes, a quarter for a scramble of four. That is the average. A scramble of two or three is by the same reasoning.
 *
 * `partners` are the players who PLAY. None where the round is counted against par, and nought over nine holes, whose pars no
 * tee says (`CourseHandicaps.parStrokes`).
 */
export function sideParStrokes(
  round: { format: string; scoringBasis: string | null | undefined },
  partners: readonly number[],
): number {
  if (partners.length === 0 || findFormat(round.format).ball !== "single" || !countedInStrokes(round.format, round.scoringBasis)) return NO_PAR_STROKES;
  return partners.reduce((sum, n) => sum + n, 0) / partners.length;
}

/** Rule 6.2b's own question: is the result counted in strokes, and not against the par of each player's tees? */
function countedInStrokes(format: string, scoringBasis: string | null | undefined): boolean {
  if (isManualFormat(format)) return false;
  const f = findFormat(format);
  if (f.engine === "stableford" || f.engine === "modified-stableford") return false;
  // A round can also be SET to points whatever its format is — a four-ball
  // Stableford, or a stroke round stored the older way. It is counted against
  // par all the same, so the basis is asked as well as the format, and it is
  // not optional: a caller with only the format in hand would give a points
  // round a stroke the Rule withholds.
  const basis = (scoringBasis ?? "").trim().toLowerCase();
  return basis !== "stableford" && basis !== "modified-stableford";
}

/**
 * ONE PLAYER'S PLAYING HANDICAP IN ONE ROUND, where they play their own ball:
 * the round's figure for them (frozen, then the committee's, then the roster's
 * — `resolveRoundHandicap`), its allowance taken of the unrounded figure
 * (Rule 6.2a), and then the strokes for tees of a higher par where the round
 * gives them (Rule 6.2b). In that order, and here only.
 *
 * It was written out three times. The board and the screens that show a match
 * (`handicapFor`, `matchHandicapFor`) had all three steps; the stored result of
 * a singles match decided from its two cards had the first alone, so a woman
 * off the par-72 reds was shown a stroke against a man off the par-71 whites
 * and had her win stored as a half
 * (`stored-results-give-the-strokes-for-the-pars.audit.test.ts`).
 *
 * `member` is that player's figures off the tees this round is played from:
 * `CourseHandicaps.get`, `.exact` and `.parStrokes`. `round` is null only when
 * the round cannot be found, and is then priced at 100% with nothing for pars.
 * `handicapAllowance` is the committee's figure, nought for none — a caller
 * holding an override of its own passes that.
 *
 * `roundPlayingHandicap` is called here and in `domain/team.ts` only
 * (`a-round-is-priced-one-way.test.ts`).
 */
export function playingHandicapInRound(
  round: RoundPricing | null | undefined,
  row: RoundHandicapRow | null | undefined,
  member: { whole: number; exact: number; parStrokes: number },
): number {
  return playingHandicapPartsInRound(round, row, member).playing;
}

/** What `playingHandicapInRound` prices a round off. */
export interface RoundPricing {
  format: string;
  type: string | null | undefined;
  scoringBasis: string | null | undefined;
  handicapAllowance: number;
}

/**
 * A MATCH IS PRICED AS A MATCH, WHATEVER ITS ROUND WAS LEFT ON (13 Dec 2026): how the HOLE is won decides, not what is stored.
 *
 * ONE PLAYER AGAINST ANOTHER. Appendix C: individual match play, 100%. A round robin from before the format list was narrowed can still hold Stroke Play
 * or Stableford; its BOARD is a medal (`roundIsStroke`) and keeps the medal's 95%, but a match drawn in it is won hole by
 * hole, and was priced at that 95% too: 24.8 v 3.7 gave 22 strokes where the Rules give 24. So is the basis: a round left on
 * points counts against par and gives no strokes for tees of a higher par, and its matches, won in net strokes, do (6.2b).
 *
 * SIDE AGAINST SIDE (Golf Product Lead, ruling 3, 13 Dec 2026): a four-ball, a best ball and a side sharing one ball are their
 * own format already, so only the basis moves. In a head-to-head round left on points every hole is still won on the lower net
 * score (`matchHolesOffTheLow` has no points route), which is Rule 6.2b(i)'s case: they get the strokes for tees of a higher par.
 * 6.2b(ii) and (iii) withhold them where the RESULT is points, so a Stableford medal played in sides, which is not head to
 * head, comes back as it went in: `teamsForStage` prices both and asks this of each.
 *
 * Asked by every reader of a match: the stored result, the league table, `matchHandicapFor` (the phone, Score entry, the cup),
 * the sides on a screen and the printed card. A committee's own figure still wins. `event` is REQUIRED: a tournament
 * completed before the correction keeps the strokes it published; null is only for a tournament that cannot be found.
 */
export function matchPricing<R extends RoundPricing>(round: R, event: CompletedOn | null): R;
export function matchPricing<R extends RoundPricing>(round: R | null | undefined, event: CompletedOn | null): R | null | undefined;
export function matchPricing<R extends RoundPricing>(round: R | null | undefined, event: CompletedOn | null): R | null | undefined {
  if (!round || isManualFormat(round.format)) return round;
  if (event && completedBefore(event, MATCH_PRICING_FROM)) return round;
  const points = /stableford/i.test(round.scoringBasis ?? "");
  if (needsTeams(round.format)) return points && isHeadToHead(round.type ?? "") ? { ...round, scoringBasis: "net" } : round;
  if (!isStrokeScored(round.format) && !points) return round;
  return { ...round, format: "Match Play", scoringBasis: points ? "net" : round.scoringBasis };
}

/**
 * WHAT "HANDICAPS FOR THIS ROUND" IS PRICED AS, and the strokes band above it: sides that play each other as their match is;
 * an individual round as its own board is, which for an old round robin left on Stroke Play is the medal's figure.
 */
export function roundListPricing<R extends RoundPricing>(round: R, event: CompletedOn | null): R {
  return needsTeams(round.format) ? matchPricing(round, event) : round;
}

/**
 * The same figure with its parts, for a screen that lists them beside it (the
 * round's handicap list, a side's members): so the parts shown and the figure
 * they add up to are one calculation.
 */
export function playingHandicapPartsInRound(
  round: RoundPricing | null | undefined,
  row: RoundHandicapRow | null | undefined,
  member: { whole: number; exact: number; parStrokes: number },
): { resolved: ResolvedRoundHandicap; allowance: number; parStrokes: number; playing: number } {
  const allowance = round ? allowanceForBall(round, row) : 100;
  const resolved = resolveRoundHandicap({
    frozen: row?.frozen,
    frozenExact: row?.frozenExact,
    override: row?.override,
    member: member.whole,
    memberExact: member.exact,
  });
  const parStrokes =
    round && parStrokesApply(round.format, round.scoringBasis) ? roundParStrokesOf(row, member.parStrokes) : NO_PAR_STROKES;
  return { resolved, allowance, parStrokes, playing: roundPlayingHandicap(resolved.exact, allowance, parStrokes) };
}

/**
 * Whether a round takes a share of a handicap at all: a team round, by its
 * format's own panel, or an individual net round, by the line on its card. What
 * the action asks before it stores a figure, so that what a screen OFFERS and
 * what the server ACCEPTS are one list.
 */
export function roundTakesAllowance(s: { format: string; type: string; scoringBasis: string; handicapAllowance: number }): boolean {
  return needsTeams(s.format) || individualAllowanceFor(s) !== null;
}

/**
 * WHAT A COMMITTEE'S ALLOWANCE IS A PERCENTAGE OF, in a round of this format.
 *
 *   "player"       each player's own handicap — an individual net round
 *   "side:<name>"  the side's handicaps, the way THIS format combines them:
 *                  foursomes takes a share of the combined figure, a four-ball
 *                  a share of each partner's, a scramble a table of shares
 *   "none"         nothing — a gross round's strokes, a match's difference, a
 *                  bet, a round scored by hand
 *
 * Basis-free on purpose: a medal flipped from net to gross and back is the same
 * round, and the committee's 100% (Appendix C lets a field under thirty play
 * at it) still means what it meant.
 */
export function allowanceMeans(s: { format: string; type: string }): string {
  if (needsTeams(s.format)) return `side:${findFormat(s.format).name}`;
  if (isManualFormat(s.format) || !isIndividualStrokeRound(s)) return "none";
  const engine = findFormat(s.format).engine;
  return engine === "stroke" || engine === "stableford" || engine === "modified-stableford" ? "player" : "none";
}

/**
 * THE COMMITTEE'S FIGURES A ROUND KEEPS WHEN ITS FORMAT CHANGES.
 *
 * Found by the panel on 2026-10-17: `setStageFormat` kept `handicapAllowance`
 * and `allowanceWeights` whatever the new format was. A committee's 95 on a
 * medal, switched to Foursomes, then played at 95% of the pair's COMBINED
 * handicaps — the side given nearly twice the strokes Appendix C gives it
 * (50%) — and a greensomes 55/45 switched to foursomes overrode foursomes'
 * flat half with a split foursomes does not use (`sidePlayingHandicap` lets a
 * committee's split win over anything). Nothing said so; the screen showed
 * the committee's figure as if it had been chosen for the round in front of it.
 *
 * The rule: a figure is kept only where it still means the same thing.
 *   - the allowance, when `allowanceMeans` is the same before and after;
 *   - the per-player split, only when the format itself is unchanged — a split
 *     is a statement about one format's table.
 * Otherwise the round goes back to the recommendation (0 and []), which the
 * screen shows as such, for the committee to set again if it means to.
 */
export function overridesAfterFormatChange(
  before: { format: string; type: string; handicapAllowance: number; allowanceWeights: number[] },
  nextFormat: string,
): { handicapAllowance: number; allowanceWeights: number[] } {
  const after = { format: nextFormat, type: before.type };
  const sameFormat = findFormat(before.format).name === findFormat(nextFormat).name;
  return {
    handicapAllowance: allowanceMeans(before) === allowanceMeans(after) ? before.handicapAllowance : 0,
    allowanceWeights: sameFormat ? before.allowanceWeights : [],
  };
}

/**
 * WHAT A ROUND STORES WHEN ITS FORMAT IS SAVED, for both presses that save one (`setStageFormat`, `saveRound`): the format;
 * the basis that goes with it (`basisFor`: a round becoming Stableford becomes net, every other keeps its own); and the
 * committee's figures, where they still mean the same thing (above). ONLY A CHANGE of format moves the basis: the rounds
 * rule lets the same format be saved again with cards in, and that must not turn a legacy round on points into a net medal
 * (PE review of #1756, M2).
 */
export function roundAsFormat(
  before: { format: string; type: string; scoringBasis: string; handicapAllowance: number; allowanceWeights: number[] },
  to: string,
): { format: string; scoringBasis?: string; handicapAllowance: number; allowanceWeights: number[] } {
  return {
    format: to,
    ...(before.format === to ? {} : { scoringBasis: basisFor(to, before.scoringBasis) }),
    ...overridesAfterFormatChange(before, to),
  };
}

/**
 * A COMMITTEE'S OWN SPLIT, WHERE THE FORMAT USES ONE: only a side that shares a
 * ball is priced as a side. A four-ball prices each player's own ball
 * (`aggregateTeamCard`) and ignores a stored split, so neither the side figure
 * nor the rules sheet may state one there. `sidePlayingHandicap` and
 * `teamAllowanceWords` both read this, so the precedence is held once.
 */
export function committeeSplitInForce(format: string, weights: number[] | undefined | null, sideSize: number): number[] | null {
  return findFormat(format).ball === "single" ? committeeWeights(weights, sideSize) : null;
}

/**
 * THE WORDS AFTER "Plays off" FOR A SIDE OF PLAYERS WHO EACH PLAY THEIR OWN BALL
 * ("7 · 9", in the order the names are listed), or null when nobody has a
 * figure of their own — a shared-ball side, whose figure is the side's, or a
 * side with nobody in it. `TeamMemberView.playing` is null exactly there, so
 * this takes those and does no arithmetic and no deciding of its own.
 */
export function playsOffWords(figures: ReadonlyArray<number | null | undefined>): string | null {
  const own = figures.filter((n): n is number => typeof n === "number");
  return own.length > 0 ? own.join(" · ") : null;
}

/**
 * WHAT A TEAM ROUND'S PLAYERS ARE TOLD THEY PLAY OFF, for the rules sheet (J21).
 *
 * Always a sentence, whether or not a committee has set anything: the sheet
 * used to say a team round's allowance only after somebody changed it (and then
 * as "60% of course handicap", whatever the format), so a four-ball's players
 * were never told the 85% their own playing handicap is.
 *
 * It states what `sidePlayingHandicap` / `aggregateTeamCard` actually apply, in
 * the order they apply it: a committee's own split, then a committee's flat
 * figure, then the format's declared split (greensomes, a scramble), then
 * `recommendedAllowance(format, type)` — the same function the Rounds screen and
 * the board ask — and says whose it is: the Rules' recommendation, the club
 * convention the Rules do not give, or the committee's.
 *
 * Null for a round that is not a team round.
 *
 * `bestBall` is a Best Ball round's sides as drawn (their sizes), its effective
 * count, and whether it froze before the figure was worked per side — REQUIRED,
 * null for any other round or one whose sides are not drawn yet, so the sheet
 * states the figure for each size of side present and never one figure that is
 * false for some of them (S7).
 */
export function teamAllowanceWords(
  s: { format: string; type: string; handicapAllowance: number; allowanceWeights: number[]; scoringBasis?: string },
  bestBall: BestBallSheet | null,
): string | null {
  if (!needsTeams(s.format)) return null;
  const perSide = findFormat(s.format).name === "Best Ball" && bestBall !== null && bestBall.sizes.length > 0 ? bestBall : null;
  if (perSide) {
    const headToHead = isHeadToHead(s.type);
    if (s.handicapAllowance > 0) return `${s.handicapAllowance}% of each player's handicap, set by the committee`;
    if (perSide.pinned) {
      const pct = headToHead ? BEST_BALL_BEFORE_PER_SIDE.match : BEST_BALL_BEFORE_PER_SIDE.stroke;
      return `${pct}% of each player's handicap, the figure the round began at.`;
    }
    const stableford = /stableford/i.test(s.scoringBasis ?? "") || /stableford/i.test(s.format);
    // Each side's figure as its rows carry it (point 6): a side whose figure is not its shape's says so.
    const parts = sideFiguresOf(perSide, headToHead)
      .sort((a, b) => a.size - b.size || a.pct - b.pct)
      .map(({ size, pct, asShape }) => {
        const whose = asShape ? bestBallFigureWhose(size, perSide.countBest, headToHead, stableford) : "the figure this side keeps";
        return `Sides of ${size}: ${pct}%, ${whose}.`;
      });
    return `Of each player's handicap. ${parts.join(" ")}`;
  }
  const f = findFormat(s.format);
  const ownBall = f.ball !== "single";
  // SHORT ON PURPOSE: this is read on a player's phone, where no sentence may run to
  // 12 words (`e2e/player-words.spec.ts`), so each is a figure and whose it is.
  const flatOf = ownBall ? "of each player's handicap" : "of the side's combined handicaps";
  const splitWords = (w: number[]) =>
    w.length === 2 ? `${w[0]}% lower, ${w[1]}% higher handicap` : `${w.join("% / ")}% of the players' handicaps, lowest first`;

  const committeeSplit = committeeSplitInForce(s.format, s.allowanceWeights, s.allowanceWeights.length);
  if (committeeSplit) return `${splitWords(committeeSplit)}, set by the committee`;

  const recommended = recommendedAllowance(s.format, s.type);
  const declared = f.weightsBySideSize;
  if (s.handicapAllowance > 0) {
    const flat = `${s.handicapAllowance}% ${flatOf}`;
    if (declared || s.handicapAllowance !== recommended) return `${flat}, set by the committee`;
    return `${flat}: the committee's, same as the Rules`;
  }
  if (declared) {
    const sizes = Object.keys(declared).map(Number).sort((a, b) => a - b);
    if (sizes.length === 1) return `${splitWords(declared[sizes[0]])}, the Rules' figure`;
    const names = ["", "One", "Two", "Three", "Four"];
    const parts = sizes.map((n) => `${names[n] ?? n}: ${declared[n].join(" / ")}.`);
    return `Lowest handicap first. ${parts.join(" ")} The Rules' figure.`;
  }
  // Best Ball with no sides drawn yet: the four-ball figure, which is the
  // format's own size. Once sides are drawn the sentence above names each size.
  // NOT "the Rules' for a pair" (J20): the four-ball row prices a pair's BETTER
  // ball, and Appendix C has no row for a pair counting both.
  if (f.name === "Best Ball") {
    return `${recommended}% ${flatOf}. The app's default; the Rules' four-ball figure ${isHeadToHead(s.type) ? "in a match" : "at stroke play"}.`;
  }
  return f.allowanceIsConvention
    ? `${recommended}% ${flatOf}, club convention, not the Rules`
    : `${recommended}% ${flatOf}, the Rules' figure`;
}

/** What an individual net round's card says about its allowance. */
export interface RoundAllowanceInfo {
  /** The allowance in force — the committee's, or the recommendation. */
  allowance: number;
  recommended: number;
  /** The committee has set a figure of its own. */
  overridden: boolean;
}

/**
 * THE ALLOWANCE LINE OF AN INDIVIDUAL NET ROUND, or null where a round has none.
 *
 * Null for a team round, which has its own panel; for a match, played at the
 * full difference between the two; for a gross round, which gives no strokes;
 * for skins and a Nassau, which are bets laid over a round; and for a round
 * scored by hand. Stableford is always off handicap, so it has the line
 * whatever its "result calculation" says.
 *
 * Here and not on the screen so that the rule has a test: a line offered on a
 * round that ignores it is a control with nothing behind it, and one missing
 * from a round that honours it is the gap this closed (2026-10-13 — a medal's
 * allowance could not be changed from any screen, and Appendix C lets a field
 * under thirty play at 100%).
 */
export function individualAllowanceFor(s: {
  format: string;
  type: string;
  scoringBasis: string;
  handicapAllowance: number;
}): RoundAllowanceInfo | null {
  if (needsTeams(s.format) || isManualFormat(s.format)) return null;
  if (!isIndividualStrokeRound(s)) return null;
  const engine = findFormat(s.format).engine;
  if (engine !== "stroke" && engine !== "stableford" && engine !== "modified-stableford") return null;
  if (engine === "stroke" && s.scoringBasis.trim().toLowerCase() === "gross") return null;
  return {
    allowance: effectiveAllowance(s.format, s.handicapAllowance, s.type),
    recommended: recommendedAllowance(s.format, s.type),
    overridden: s.handicapAllowance > 0,
  };
}

/**
 * ONE PLAYER AGAINST ANOTHER, HOLE BY HOLE: a round whose matches `matchPricing` prices as Match Play. A round robin left on
 * strokes or points is not one: its board is a medal (`roundIsStroke`), and it says the medal's allowance.
 */
export function isSinglesMatchRound(s: { format: string; type: string; scoringBasis: string; handicapAllowance: number }): boolean {
  if (needsTeams(s.format) || isManualFormat(s.format) || !isHeadToHead(s.type)) return false;
  if (s.type === "Round Robin" && isStrokeScored(s.format)) return false;
  return matchPricing(s, null).format === "Match Play";
}

/**
 * THE ALLOWANCE LINE OF A ROUND OF SINGLES MATCHES (ruling 2 of RD-08, 14 Dec 2026): the Rules' 100%, or the committee's
 * figure, the same one its matches are priced at. Null for any other round, and for a gross one, which gives no strokes.
 * The rules pages and the printed cards both ask it.
 */
export function singlesMatchAllowance(s: {
  format: string;
  type: string;
  scoringBasis: string;
  handicapAllowance: number;
}): RoundAllowanceInfo | null {
  if (!isSinglesMatchRound(s) || s.scoringBasis.trim().toLowerCase() === "gross") return null;
  return {
    allowance: effectiveAllowance("Match Play", s.handicapAllowance, s.type),
    recommended: recommendedAllowance("Match Play", s.type),
    overridden: s.handicapAllowance > 0,
  };
}

/** Whose figure a round's default allowance is, said beside it (R4; the golf professional, Q8). */
export type AllowanceSource = "the Rules' recommendation" | "the Rules" | "usual";

/**
 * WHERE THE DEFAULT ALLOWANCE COMES FROM: "the Rules' recommendation" for a format the Rules of Handicapping give a
 * percentage for (95% of an individual stroke round, 85% four-ball), "the Rules" where the Rules give the full handicap
 * (100%), and "usual" where it is a club convention the appendix does not state (a scramble of three, until it is checked).
 * Asked of the format, never of the screen: `recommendedAllowance` is the figure, this is its citation.
 */
export function allowanceSource(format: string, stageType: string | null | undefined): AllowanceSource {
  if (findFormat(format).allowanceIsConvention) return "usual";
  return recommendedAllowance(format, stageType) === 100 ? "the Rules" : "the Rules' recommendation";
}

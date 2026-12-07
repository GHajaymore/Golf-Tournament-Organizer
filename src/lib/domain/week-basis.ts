import { lookupFormat } from "@/lib/formats";
import {
  countbackCompare,
  compareOnBasis as compareRanked,
  scoreOnBasis,
  type BasisScore,
  type CountbackCard,
} from "./stroke-countback";

/**
 * What a league night is decided on, and what to call it.
 *
 * The weekly sheet asked one question — "is this Stableford?" — and answered
 * everything else with NET. So a round set to gross was ranked by net and
 * labelled "net strokes", while the ordinary leaderboard ranked the identical
 * round by gross.
 *
 * MEASURED, not reasoned about. On 2026-09-10 a society league week was built
 * with four cards chosen so gross and net order reverse: 76/77/78/79 off
 * handicaps of 10/12/14/16. The leaderboard read "zz-lg Player 1 leads at +4"
 * and put 76 first; `/week` put the 79 first and the 76 third, over the words
 * "Stroke Play · 18 holes · net strokes". The season table beneath it totalled
 * net as well, so the whole league was being run on a figure the round had not
 * been set to.
 *
 * `/week` is the SOCIETY's screen — it exists only for a league — so this is
 * the one product where the wrong answer is the answer people see every week.
 *
 * NOT `cardTotals`, which answers a neighbouring question: which figures to
 * PRINT on a card. Its first entry is not the ranking key — a net competition
 * prints gross first, because gross is what was written down — so ranking off
 * it would put a net league in gross order. One rule per question.
 */

/** The three ways a night is ranked. */
export type WeekBasis = "stableford" | "gross" | "net";

/**
 * Which of the three this round is scored on.
 *
 * THE FORMAT GIVES THE UNIT; THE BASIS GIVES THE ALLOCATION. That is how a
 * golf club runs it, and it is Ajay's ruling of 2026-09-20: a Stableford
 * competition is decided on POINTS, and gross/net only says whether handicap
 * strokes are applied while computing them. So the two settings were never in
 * conflict — this function was simply reading one of them.
 *
 * It asked the BASIS alone, so eight weeks of the seeded club's Thursday
 * league — every one `format: "Stableford"`, `scoringBasis: "net"` — were
 * ranked on net strokes under a heading reading
 *
 *     Stableford · 18 holes · net strokes
 *
 * which names the competition and then says the night is decided on something
 * else, on one line.
 *
 * WHAT IT DOES NOT DO IS MOVE ANYBODY. Measured across all four played weeks
 * before the change: points and net produce the identical order, every week,
 * because the two can only diverge on a hole whose points FLOOR at zero and no
 * card in that fixture has one — the 99 and the 84 on week 3 both net 75 and
 * both score 32. So this is a correctness and labelling fix rather than a
 * re-decision, and the test that proves it works has to build a card with a
 * wipe on it. See `stableford-ranks-on-points.audit.test.ts`.
 *
 * THE FORMAT IS REQUIRED, not optional. Ten callers each had the stage in hand
 * and passed only the basis; an optional argument would have left all ten free
 * to keep forgetting, which is the shape `cardForStage` was in when five
 * boards scored a round against the wrong course (#521). A parameter you must
 * pass cannot be forgotten.
 *
 * "both" means both prizes are given, and it stays on NET here deliberately:
 * that is the figure a league table has always carried. Anything unrecognised
 * lands on net for the same reason — it is what every round got before this
 * existed.
 */
export function weekBasis(
  scoringBasis: string | null | undefined,
  format: string | null | undefined,
): WeekBasis {
  // The format first: a Stableford round is decided on points whatever the
  // basis says, and the basis then decides whether those points are computed
  // off net or off scratch.
  const engine = lookupFormat((format ?? "").trim())?.engine;
  if (engine === "stableford" || engine === "modified-stableford") return "stableford";

  const b = (scoringBasis ?? "").trim().toLowerCase();
  // A basis naming a UNIT rather than an allocation is the older way of saying
  // the same thing, and is still live on rows written before the format
  // carried it. Kept, so nothing already stored changes meaning.
  if (b === "stableford" || b === "modified-stableford") return "stableford";
  if (b === "gross") return "gross";
  return "net";
}

/** Whether this FORMAT is scored in Stableford points (standard or modified). */
export function isStablefordFormat(format: string | null | undefined): boolean {
  const engine = lookupFormat((format ?? "").trim())?.engine;
  return engine === "stableford" || engine === "modified-stableford";
}

/**
 * THE BASIS A ROUND IS STORED WITH — every write of `Stage.scoringBasis` goes
 * through this (Ajay, 2026-09-28: "go with what other professional clubs would
 * do").
 *
 * Clubs play Stableford off handicap. A scratch competition is played as stroke
 * play, not as Stableford — so a Stableford round is always NET, and "gross" is
 * neither offered nor stored for one. The points engine has always allocated
 * strokes on a Stableford round whatever the basis said, so this changes no
 * result: it stops the app storing, and printing, "Gross" over a round it scores
 * off handicap (report decision 9).
 *
 * Existing rows are not rewritten — that would be a write to live events for a
 * label. A screen showing a stored basis asks `isStablefordFormat` first and
 * says "off handicap" for one, which is the truth about it.
 */
export function basisFor(format: string | null | undefined, requested: string | null | undefined): string {
  if (isStablefordFormat(format)) return "net";
  const b = (requested ?? "").trim().toLowerCase();
  return ["gross", "net", "both", "stableford"].includes(b) ? b : "gross";
}

/**
 * Whether this round is a Stableford one — the same question `weekBasis` asks,
 * for the screens that want a boolean rather than the basis.
 *
 * Eight of them asked `scoringBasis === "stableford"` directly: the dashboard,
 * both console boards, the printed sheet, the player's board and Today. Every
 * one answered FALSE for the seeded club's league, whose weeks are
 * `format: "Stableford"` with `scoringBasis: "net"` — so a Stableford
 * competition was given stroke columns and stroke sentences.
 *
 * That was survivable while the RANKING agreed with them and wrong in the same
 * direction. It stopped being survivable the moment the ranking moved to
 * points: a board ordered on points under a column headed Net is a worse
 * screen than the one we started with. So this exists, and the guard in
 * `audit-guards.test.ts` keeps the direct comparison from coming back.
 */
export function isStablefordRound(
  scoringBasis: string | null | undefined,
  format: string | null | undefined,
): boolean {
  return weekBasis(scoringBasis, format) === "stableford";
}

/**
 * What separates level players in a stroke-play round robin's table BEFORE the
 * tiebreak steps — the start of the "Level in the table" line under Ties
 * (2026-10-16; it was a sentence of its own above the steps).
 *
 * Through `isStablefordRound`, never the raw basis: a Stableford FORMAT is
 * stored with basis "net" (the Stableford template has started one since
 * 2026-09-27), and that screen read `basis === "stableford"` — a local copy of
 * the raw field, which is why the guard above could not see it — and would
 * have told the new round "scored as Stroke Play, so ties break by lowest net".
 */
export function individualTieBreak(
  scoringBasis: string | null | undefined,
  format: string | null | undefined,
): string {
  return isStablefordRound(scoringBasis, format)
    ? "highest Stableford points"
    : "lowest net, then lowest gross";
}

/** What the sheet calls it, in the words a league would use. */
export const WEEK_BASIS_LABEL: Record<WeekBasis, string> = {
  stableford: "Stableford points",
  gross: "gross strokes",
  net: "net strokes",
};

/** The column heading for the figure a night is decided on. */
export const WEEK_BASIS_COLUMN: Record<WeekBasis, string> = {
  stableford: "Points",
  gross: "Gross",
  net: "Net",
};

/**
 * Ranked best-first, over the three figures a night can be decided on.
 *
 * Points descend and strokes ascend, which is why this is one function rather
 * than a comparator written out at each call site — the sheet, the season
 * table and the movement column all have to agree about which way is winning.
 */
export function compareOnBasis(
  basis: WeekBasis,
  a: { gross: number; net: number; points: number },
  b: { gross: number; net: number; points: number },
): number {
  if (basis === "stableford") return b.points - a.points;
  if (basis === "gross") return a.gross - b.gross;
  // Gross breaks a net tie, which is the countback a committee reaches for
  // first and what this comparison already did.
  return a.net - b.net || a.gross - b.gross;
}

/**
 * A NIGHT'S FIGURES PLUS THE CARD A COUNTBACK READS.
 *
 * `countback` is this round's card on the night's own basis, built by
 * `countbackCardOn` from `holesByStage` exactly as the leaderboard builds it:
 * points for Stableford, gross for gross, and for net the gross less fractions
 * of the playing handicap (hole-by-hole net in an event created before
 * 2026-11-09). Empty when there is no card to count back over, which the
 * countback reads as "cannot separate".
 */
export interface NightRow extends BasisScore {
  countback: CountbackCard;
}

/**
 * WHAT THE HOLES A CARD HAS PLAYED WERE WORTH, for `compareNight` to rank
 * against: par for those holes, and for points what a LEVEL round scores over
 * them — 2 a hole on Stableford, 0 on Modified (which pays 0 for a net par), as
 * the board's `levelPoints` in `tournament.ts`. A CLOSED night charges every
 * card the whole round, so points rank as points (Rule 21.1c: a hole not played
 * scores none), as the board's `chargedHoles` does. Zero for a strokes night,
 * where points are not the figure ranked.
 */
export function nightParFigures(
  basis: WeekBasis,
  card: { parThru: number; thru: number },
  night: { modifiedStableford: boolean; closed: boolean; holes: number },
): { parThru: number; levelPoints: number } {
  const levelHoles = night.closed ? night.holes : card.thru;
  return {
    parThru: card.parThru,
    levelPoints: basis === "stableford" ? levelStablefordPoints(levelHoles, 1, night.modifiedStableford) : 0,
  };
}

/**
 * WHAT A LEVEL STABLEFORD ROUND SCORES over these holes, the term a live points
 * board ranks against (`scoreOnBasis` subtracts it): 2 for every score that
 * counts on a hole (Rule 21.1b: a net par scores 2), so 2 a hole for one ball and
 * 4 a hole on a best-two-of-four; 0 on Modified Stableford, which pays 0 for a
 * par. `scoresPerHole` is the FORMAT's count, not the scores a side happens to
 * have returned: a partner who picked up scored 0 on the hole (Rule 21.1c) and
 * is not excused the hole by it.
 */
export function levelStablefordPoints(holes: number, scoresPerHole: number, modifiedStableford: boolean): number {
  return modifiedStableford ? 0 : 2 * scoresPerHole * holes;
}

/**
 * Rank two rows for a league NIGHT, best first, breaking a tie by countback.
 *
 * This is `compareOnBasis` with the LEADERBOARD's tiebreak in place of gross.
 * Breaking a net tie on gross hands the night to exactly the low handicapper a
 * countback exists to stop, and disagreed with the board and `/live`, which
 * break the same tie on the last nine (then six, three, one) of the night's own
 * figure — see `cbCard` in `tournament.ts`. The tiebreak is the shared
 * `countbackCompare`, so the sheet and the board cannot order two level players
 * differently.
 *
 * AND THE PRIMARY FIGURE IS THE BOARD'S TOO, relative to the holes each player
 * has PLAYED (6 Dec 2026). This compared the raw totals, so while a night was
 * still being played the sheet put a card thru 6 on net 25 (+1) first and a card
 * thru 18 on net 72 (level) last: whoever had played least led, the fault
 * `scoreOnBasis` was written to end on the leaderboard (2026-09-18) and that the
 * week sheet kept. Ranked through `scoreOnBasis` now — net or gross less par for
 * the holes played, points less a level round's points for them — the one rule
 * the board ranks by. Once every card is in, the term subtracted is the same for
 * everybody and a finished night ranks exactly as it did
 * (`matrix.test.ts`, "a league night still being played").
 */
export function compareNight(basis: WeekBasis, holeCount: number, a: NightRow, b: NightRow): number {
  const primary = compareRanked(a, b, basis);
  if (primary !== 0) return primary;
  return countbackCompare(
    a.countback,
    b.countback,
    holeCount,
    basis === "stableford",
  );
}

/**
 * Whether two rows are genuinely level on the night — the same figure AND a
 * countback that cannot separate them, the same tie the board shows. Used to
 * assign shared places, so the places match the order `compareNight` produced.
 */
export function nightLevel(basis: WeekBasis, holeCount: number, a: NightRow, b: NightRow): boolean {
  return scoreOnBasis(a, basis) === scoreOnBasis(b, basis) && compareNight(basis, holeCount, a, b) === 0;
}

/** Whether two rows finished level on the night's own figure. */
export function levelOnBasis(
  basis: WeekBasis,
  a: { gross: number; net: number; points: number },
  b: { gross: number; net: number; points: number },
): boolean {
  if (basis === "stableford") return a.points === b.points;
  if (basis === "gross") return a.gross === b.gross;
  return a.net === b.net && a.gross === b.gross;
}

/** The number a row is ranked on, for a season total. */
export function valueOnBasis(
  basis: WeekBasis,
  row: { gross: number; net: number; points: number },
): number {
  if (basis === "stableford") return row.points;
  return basis === "gross" ? row.gross : row.net;
}

/**
 * A TEAM BOARD'S ORDER — RELATIVE TO PAR WHILE THE ROUND IS ON (2026-10-10).
 *
 * The team board compared raw totals, so in the middle of a round a side
 * through 9 on 33 led a side through 18 on 68 — three under against four
 * under, the wrong way round, on the board members follow as the round is
 * played. The individual board has always ranked relative to the holes played
 * (`scoreOnBasis`), and a team row's `toPar` is already on the round's own
 * basis (`toParOnBasis`). Once every side is round the par subtracted is the
 * same for all of them, so a finished order is unchanged. Stableford keeps its
 * points.
 *
 * ON THE ROUND'S FIGURE ALONE, and level means level (2026-10-14). This fell
 * back to `compareOnBasis`, which breaks a NET tie on GROSS — so two sides on
 * net 64 were ordered by who had the lower gross, which is the low-handicap
 * side every time, and `compareNight` says in its own words why that is the
 * wrong tie-break. A tie goes to the countback now, as on the individual board:
 * `teamStandings` asks it next. A season's pair total, with no single card to
 * count back on, shares the place.
 *
 * AND STABLEFORD RELATIVE TO A LEVEL ROUND, as the individual board ranks it
 * (6 Dec 2026). "Stableford keeps its points" compared the raw points, so while
 * a four-ball round was on a side thru 18 on 36 points (level) sat above a side
 * thru 9 on 22 (four better than a level 18): whoever had played MORE led, the mirror of
 * the strokes fault above. Points now rank less `levelPoints`
 * (`levelStablefordPoints`: 2 a counted score a hole played), through the same
 * `scoreOnBasis` the individual board uses; a closed round charges every side
 * the whole round, so a finished board ranks on its points exactly as before.
 * A season's pair total sums its rounds' own `levelPoints`: a closed round in full, the round in flight by the holes played.
 */
type TeamRowFigures = { gross: number; net: number; points: number; toPar: number; levelPoints: number };
const teamPoints = (r: TeamRowFigures) =>
  scoreOnBasis({ gross: r.gross, net: r.net, points: r.points, parThru: 0, levelPoints: r.levelPoints }, "stableford");

export function compareTeamRows(basis: WeekBasis, a: TeamRowFigures, b: TeamRowFigures): number {
  if (basis === "stableford") return teamPoints(b) - teamPoints(a);
  return a.toPar - b.toPar || valueOnBasis(basis, a) - valueOnBasis(basis, b);
}

/**
 * THE ONE RULE FOR "THIS SIDE'S RANKED FIGURE CAN BE TRUSTED" (P44-B1b): points on a Stableford round, the to-par on the
 * others (which on a net basis already needs the net). Absent is known; only `false` is a refusal. A side that fails it is
 * never ordered or placed on its partial figure: `teamStandings` and a pair's total both ask this and nothing else.
 */
export function rankedFigureKnown(
  basis: WeekBasis,
  row: { pointsKnown?: boolean; parKnown?: boolean },
): boolean {
  return basis === "stableford" ? row.pointsKnown !== false : row.parKnown !== false;
}

/**
 * The figure a team board's `#` column places on, matching `compareTeamRows`:
 * points against a level round for Stableford, the to-par otherwise. Placing on
 * the raw figure while ordering on the other would number a part-played board
 * out of sequence.
 */
export function teamPlaceValue(basis: WeekBasis, row: TeamRowFigures): number {
  return basis === "stableford" ? teamPoints(row) : row.toPar;
}

/** Which way a season total is best: points high, strokes low. */
export function directionOnBasis(basis: WeekBasis): "asc" | "desc" {
  return basis === "stableford" ? "desc" : "asc";
}

import { lookupFormat } from "@/lib/formats";
import { countbackCompare, countbackOnBoard, type CountbackCard } from "./stroke-countback";
import type { BoardRules } from "./board-rules";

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

/**
 * DOES THIS ROUND GIVE HANDICAP STROKES, HOLE BY HOLE? So does its card need a stroke index (24 Dec 2026).
 *
 * The one answer for a STORED row, read by the round's board, by launch and the course card, and by Keep on a course edit. All three
 * asked `scoringBasis !== "gross"`, and a Stableford from before 28 Sep 2026 may be stored gross while its points have always been
 * worked out off handicap. With pars and no stroke index each of them let it through, and its points were shown with no strokes given.
 *
 * NOT `basisFor`, which says what to WRITE: it reads a row that says nothing as gross, and every board reads that row as net.
 */
export function givesStrokes(scoringBasis: string | null | undefined, format: string | null | undefined): boolean {
  return weekBasis(scoringBasis, format) !== "gross";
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
  // A UNIT in the allocation field is never written again (QA's gate SHOULD 1, 9 Dec 2026). A
  // Stroke Play round stored "stableford" is a points round to the boards (`weekBasis`) and a
  // Stroke Play round to anything that reads the format alone; the picker stopped offering it, and
  // this, the one writer, stops the endpoint and a copied round writing it. A round wanting points
  // sets its FORMAT to Stableford. What was asked was Stableford, which is played off handicap, so
  // the allocation it meant is net. Rows already stored are not rewritten.
  if (b === "stableford" || b === "modified-stableford") return "net";
  return ["gross", "net", "both"].includes(b) ? b : "gross";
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
export interface NightRow {
  gross: number;
  net: number;
  points: number;
  countback: CountbackCard;
}

/** The figure a night is ranked on. */
export function nightFigureOf(basis: WeekBasis, r: { gross: number; net: number; points: number }): number {
  return basis === "stableford" ? r.points : basis === "gross" ? r.gross : r.net;
}

/**
 * Rank two rows for a league NIGHT, best first, breaking a tie by countback.
 *
 * This is `compareOnBasis` with the LEADERBOARD's tiebreak in place of gross.
 * Breaking a net tie on gross hands the night to exactly the low handicapper a
 * countback exists to stop, and disagreed with the board and `/live`, which
 * break the same tie on the last nine (then six, three, one) of the night's own
 * figure — see `cbCard` in `tournament.ts`. The primary figure is unchanged;
 * only the tiebreak moves, onto the shared `countbackCompare`, so the sheet and
 * the board cannot order two level players differently.
 *
 * `cards` is REQUIRED (9 Dec 2026, the third reads of #1653): the night's cards
 * are read as the board reads them (`countbackOnBoard`), so a standard
 * Stableford pick-up is 0 points once the night is closed and a step holding a
 * blank waits while it is open.
 */
export function compareNight(basis: WeekBasis, holeCount: number, a: NightRow, b: NightRow, cards: NightCards): number {
  const fa = nightFigureOf(basis, a);
  const fb = nightFigureOf(basis, b);
  const primary = basis === "stableford" ? fb - fa : fa - fb;
  if (primary !== 0) return primary;
  return countbackCompare(
    a.countback,
    b.countback,
    holeCount,
    countbackOnBoard({ basis, modified: cards.modified, cardsReturned: cards.returned, rules: cards.rules }),
  );
}

/** The night's facts the countback reads its blanks by: a Modified Stableford table, the cards in, and the event's rules. */
export interface NightCards {
  modified: boolean;
  /** The night's round is closed, or the event completed. */
  returned: boolean;
  /** `boardRulesFor(event)`: a league completed before the line keeps the places it was published on. */
  rules: BoardRules;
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

/** "70 gross", "41 points": what a row is placed on, as a first place and the honours board say it. */
export function figureOnBasis(basis: WeekBasis, row: Parameters<typeof valueOnBasis>[1]): string {
  const value = valueOnBasis(basis, row);
  return basis === "stableford" ? `${value} ${value === 1 ? "point" : "points"}` : `${value} ${basis}`;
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
 * `teamStandings` asks it next, and a pair's total on the last round's card.
 *
 * THE TO-PAR AND NOTHING AFTER IT (11 Dec 2026). The raw strokes came second, so
 * of two sides four under par the one through 9 was placed ahead of the one
 * round in 68, for having played fewer holes. The individual board shares that.
 *
 * `rules` is REQUIRED (ruling 1): an event completed before the line keeps the raw strokes second.
 */
export function compareTeamRows(
  basis: WeekBasis,
  a: { gross: number; net: number; points: number; toPar: number },
  b: { gross: number; net: number; points: number; toPar: number },
  rules: BoardRules,
): number {
  if (basis === "stableford") return b.points - a.points;
  return a.toPar - b.toPar || (rules === "as-published" ? valueOnBasis(basis, a) - valueOnBasis(basis, b) : 0);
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
 * A SIDE'S CARD FOR THE COUNTBACK, hole by hole ON THE ROUND'S FIGURE: the team board and the pairs' total both build
 * it here. A gross round counts back on the gross, so a card with no stroke index (whose nets are unknown) is still
 * counted back; a hole nobody holed out on is null.
 *
 * `fractionOf` is REQUIRED: the handicap a one-ball side's net is counted back by fractions of, its gross read with it
 * (`netCountbackMethodOn` decides, and `TeamStanding.countbackHandicap` carries the answer); null reads the net hole by hole.
 */
export function sideCountbackCard(
  basis: WeekBasis,
  sideId: string,
  holes: readonly { gross: number | null; net: number | null; points: number }[],
  fractionOf: number | null,
): CountbackCard {
  if (basis === "net" && fractionOf !== null) return { playerId: sideId, total: 0, holes: holes.map((h) => h.gross), fractionOf };
  return {
    playerId: sideId,
    total: 0, // unused: only ever handed to the countback
    holes: holes.map((h) => (h.gross == null ? null : basis === "stableford" ? h.points : basis === "gross" ? h.gross : h.net)),
  };
}

/** Which way a season total is best: points high, strokes low. */
export function directionOnBasis(basis: WeekBasis): "asc" | "desc" {
  return basis === "stableford" ? "desc" : "asc";
}

// From `./stroke`, not the barrel: `LeaderboardTable` (client) imports this file, and the barrel is every rule in the app (B180).
import { toParText } from "./stroke";

/**
 * The one number a player is RANKED on, and what to call it.
 *
 * The same board legitimately shows three different things depending on the
 * round — strokes to par, Stableford points, match points — and the choice
 * between them was written out wherever somebody needed it. Three copies at
 * the last count: twice inside `PlayerLeaderboard` and once in the player's
 * own Today card.
 *
 * That duplication is not a tidiness complaint, it is the cause of a shipped
 * bug. The two copies inside `PlayerLeaderboard` disagreed about when a score
 * exists at all, so a match-play board printed a dash for every player's
 * points except your own — a board headed "Ranked by match points", sorted by
 * match points, with no match points on it. And Today printed a to-par over a
 * match-play round, so one player's own two screens showed "4" and "+4" for
 * the same tournament: two different statistics that look alike.
 *
 * One rule, one reader.
 */

export interface RankedRow {
  /** Match points, preformatted — "10.5". Empty on a stroke row. */
  pts: string;
  /** Stableford points. */
  points: number;
  toPar: number;
  thru: number;
  /** Holes this row's own counted cards cover. */
  holesOwed: number;
  /**
   * WHETHER THERE IS A PAR TO BE UNDER.
   *
   * `toPar` is `gross - parThru`, so a round with no course card behind it
   * returns the GROSS score unchanged — and this reader then printed "+71" for
   * a 71, in the accent colour, under a heading that says the number is a
   * to-par.
   *
   * The organizer's `LeaderboardTable` was taught to print "—" for that on
   * 2026-09-09, off a real tournament whose venue had been set by ticking it in
   * the course library, which attaches the course for the venue picker and
   * leaves the ids everything actually scores against null. The fix went to the
   * table that was reported and stopped there. This reader — the one behind the
   * player's own Board tab, the Today card and the PUBLIC share link — was
   * never given the question to ask, so the console said "—" and the board a
   * spectator opens said "+71" about the same round.
   *
   * Optional, and `undefined` reads as known: every existing caller passes a
   * row that has it, and a caller written later against a source that genuinely
   * has par is not made to prove it.
   */
  parKnown?: boolean;
  /**
   * Whether this row has a RESULT yet.
   *
   * Not `thru > 0`. A match-play round keeps its results on the matches, so
   * `thru` is nought for everybody in one however many matches they have won.
   */
  started: boolean;
  /**
   * Gross and net strokes, which a NET board needs to show the right to-par.
   *
   * `toPar` is `gross - parThru` and is therefore always a GROSS figure. On a
   * net competition the board is ranked on net, so printing `toPar` shows a
   * number that does not explain the order — see the note on `rankedScore`.
   * Net to par is `toPar - (gross - net)`: the handicap strokes received,
   * taken off the gross figure. No new data and no second opinion about par.
   *
   * Optional because a match row has neither and never reaches that branch.
   */
  gross?: number;
  net?: number;
  /** What `holdsNoOverallTotal` reads: the sink's own answer on the row, so a board never decides it again. */
  ranked?: boolean;
  missedRound?: string;
  missedCut?: string;
  /** Their score at the cut, on a row placed behind a final scored another way (`StrokeStanding.cutScore`). */
  cutScore?: string;
  withdrew?: boolean;
  disqualified?: boolean;
  didNotStart?: boolean;
}

/** "Missed the cut (68 points)": the one wording, on every board, the phone, the report and the files (13 Dec 2026). */
export const missedTheCut = (score: string): string => `Missed the cut (${score})`;

/**
 * Whether the unit a board PRINTS is a net one.
 *
 * Read off the caption rather than off `scoringBasis`, deliberately, and it is
 * the point of the fix. The defect was a board headed "Ranked by net strokes"
 * showing a gross figure; taking the same string that heads the board and
 * letting it choose the figure underneath means the two agree BY CONSTRUCTION
 * rather than because two readers happened to be given the same input.
 *
 * `standingsUnit` produces these labels — "net strokes", "gross strokes",
 * "Stableford points" — so this is one step from the basis and never a second
 * opinion about it. An empty unit reads as gross, which is what every board
 * printed before this existed.
 */
export function unitIsNet(unit: string | undefined): boolean {
  return /\bnet\b/i.test(unit ?? "");
}

export interface RankedScore {
  /** Ready to print. A dash where there is nothing to report. */
  text: string;
  /** What the number is: "Match points", "Thru 14", "Final". */
  label: string;
}

/**
 * THE LABEL, SAYING WHICH TO-PAR IT IS: "Thru 11 · net".
 *
 * Found 2026-09-26 walking the player app on the seeded April Medal. Today
 * hung the player's card under "YOUR CARD · THRU 11" with −2 beside it — the
 * NET to-par, the figure the medal is ranked on and the Board prints — while
 * My card, one tab along, read "Gross 49 · To par +5 · Net 42". Both right;
 * a golfer reads −2 as two under and +5 as five over, of the same round.
 *
 * "To par" beside a gross total means gross to par, as it does on every card
 * in golf, so that screen stays. The figure with no word on it gets the word,
 * decided by `unitIsNet` on the same caption that heads the Board — so Today,
 * the Board and this label cannot disagree about which to-par it is.
 *
 * Stroke rounds only, and only with a number beside it: Stableford points and
 * match points are already their own unit, and a dash is not a to-par.
 */
export function withStrokeBasis(score: RankedScore, strokeRound: boolean, unit: string): string {
  if (!strokeRound || score.text === "–") return score.label;
  return `${score.label} · ${unitIsNet(unit) ? "net" : "gross"}`;
}

/**
 * ONE CELL, FOR EVERY TABLE THAT PRINTS A TO-PAR.
 *
 * `toPar` is `gross - parThru`, so a round with no course card returns the
 * GROSS — and a column headed "To par" then carries a 71 as "+71". The
 * organizer's board learned to refuse that in September; the exported CSV, the
 * player's board and the scoring screen did not, so the console and the share
 * link said different things about the same round.
 *
 * `placeholder` because the tables already use different dashes and changing
 * one would be a copy change with nothing behind it.
 *
 * LEVEL PAR IS A REAL ANSWER and comes back as "E". The question is whether par
 * is known, never whether the number is falsy — a rule written the other way
 * swallows the round somebody shot exactly to par.
 */
/**
 * THE TO-PAR OF THE FIGURE A BOARD IS RANKED ON. One definition, two engines.
 *
 * `strokeStandings` and `aggregateTeamCard` both return `gross - par`, and a
 * board ranked on NET that prints it cannot be read downward: two rows level
 * on net show different numbers, and the leader can appear worse than fourth.
 * Measured on the seeded club's April Medal, 2026-09-22 — +10, +9, -1, +20
 * down a board sorted 53, 61, 63, 65.
 *
 * `net - par` is `toPar - (gross - net)`, using only fields the row already
 * carries, so this cannot disagree with the ranking about which par applies.
 *
 * CALLED BY THE ENGINES, NOT BY THE SCREENS. `standingRows` applies it to the
 * individual rows and `teamStandings` to the sides, so every reader — the
 * console board, the public share link, Reports, the week sheet, the player
 * screens, the dashboard — prints what it is handed. The defect this replaces
 * was exactly a rule applied by one renderer and not the next: `rankedScore`
 * subtracted and `toParCell`, in this same file, did not.
 *
 * `isNet` is a boolean rather than a basis string because the two engines know
 * it differently — one from the board's own unit caption, the other from the
 * round's `scoringBasis` — and neither should have to learn the other's way of
 * asking.
 *
 * PAR UNKNOWN is left alone: `toPar` is then a raw total, and subtracting from
 * it turns one wrong number into another. Readers already print a dash there.
 */
export function toParOnBasis(
  row: { toPar: number; gross?: number; net?: number; parKnown?: boolean },
  isNet: boolean,
): number {
  if (!isNet || row.parKnown === false) return row.toPar;
  if (typeof row.gross !== "number" || typeof row.net !== "number") return row.toPar;
  return row.toPar - (row.gross - row.net);
}

export function toParCell(
  row: { toPar: number; parKnown?: boolean },
  placeholder = "—",
): string {
  return row.parKnown === false ? placeholder : toParText(row.toPar);
}

export function rankedScore(
  row: RankedRow,
  opts: { isStroke: boolean; isStableford?: boolean; isNet?: boolean },
): RankedScore {
  if (row.cutScore) return { text: "–", label: missedTheCut(row.cutScore) };
  if (!row.started) return { text: "–", label: "Not started" };

  if (!opts.isStroke) {
    // A match round is decided on match points, whatever stroke cards happen
    // to exist alongside it.
    return { text: row.pts || "–", label: "Match points" };
  }

  /**
   * "F" is a claim about this player's own round, not about eighteen holes.
   *
   * Measured against what their counted cards cover: a round robin puts three
   * matches inside one round, so eighteen holes returned is a third of it, and
   * calling that "F" tells somebody still on the course they have finished.
   */
  const label = row.holesOwed > 0 && row.thru >= row.holesOwed ? "Final" : `Thru ${row.thru}`;
  // Stableford points are counted off the card and need no par of their own,
  // so only the to-par branch asks. A missing figure is a smaller failure than
  // a wrong one — and LEVEL PAR IS A REAL ANSWER, so the question is whether
  // par is known, never whether the number is falsy.
  if (!opts.isStableford && row.parKnown === false) return { text: "–", label };
  if (opts.isStableford) return { text: holdsNoOverallTotal(row) ? "–" : String(row.points), label };

  /**
   * A NET BOARD SHOWS A NET TO-PAR, because `toPar` is a gross figure.
   *
   * Measured on the seeded club's April Medal, 2026-09-22, on the PUBLIC share
   * link a club sends its members. The board is headed "Ranked by net strokes"
   * and was sorted correctly on net — and the one number on each row was the
   * GROSS to-par, so the order could not be read off the board:
   *
   *     1 Marnie     81 gross   53 net   shown +10
   *     2 Hattie     80         61       shown  +9
   *     3 Nkechi     70         63       shown  -1
   *     4 Priyanka   91         65       shown +20
   *
   * A member sees the leader at +10, third place at -1 and fourth at +20. Both
   * numbers were right about their own question and nothing reconciled them —
   * the class this whole file exists for, and the same fault its own docstring
   * records for match play: "a board headed 'Ranked by match points', sorted by
   * match points, with no match points on it."
   *
   * `toPar - (gross - net)` is net minus the same par, so the four rows above
   * become -18, -10, -8, -6: ascending, and the order is now legible. It uses
   * only fields the row already carries, so this cannot disagree with the
   * ranking about which par applies.
   *
   * THE SUBTRACTION HAS MOVED TO `standingRows`, AND THAT IS THE FIX.
   *
   * It lived here, and here is one of TWO readers of the same rows: this
   * function serves the player and public boards, while `toParCell` — twenty
   * lines up, in this same file — serves the console board and Reports and
   * printed `row.toPar` raw. So the fix above reached the share link and never
   * reached the screen an organizer runs the competition from, and the April
   * Medal read -18 in public and +10 in the console on the same afternoon.
   *
   * A rule applied by a RENDERER is a rule the next renderer will not apply.
   * `standingRows` now hands out the to-par of the figure it ranked on, both
   * readers print what they are given, and the two cannot drift again. This
   * function keeps the `isNet` option because its callers describe the board
   * they are drawing, but it no longer does arithmetic with it.
   */
  return { text: toParText(row.toPar), label };
}

/**
 * A ROW THAT HOLDS NO OVERALL TOTAL (B152-c, QA ruling of 30 Nov 2026): the sink unranked it for a closed round it has no
 * card for (`noReturnRound`), so its board line reads "Not ranked — didn't play Round N" and prints NO overall figure: "no
 * total and no place" means the total cell is empty, as stroke play's unranked row. The rounds it did play keep their own
 * points on each round's result. A withdrawn, disqualified or cut row is not this: it keeps the figures it returned.
 *
 * ONE reader for every screen that prints a Stableford total (the console board, the player and public boards, Reports, the
 * report page and the figure on the player's own card), so none decides it again. A row that does not say it was unranked
 * (`ranked` undefined) holds its total as before.
 */
export function holdsNoOverallTotal(row: {
  ranked?: boolean;
  missedRound?: string;
  missedCut?: string;
  withdrew?: boolean;
  disqualified?: boolean;
  didNotStart?: boolean;
}): boolean {
  return row.ranked === false && !!row.missedRound && !row.missedCut && !row.withdrew && !row.disqualified && !row.didNotStart;
}

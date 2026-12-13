import { findFormat, isManualFormat } from "@/lib/formats";
import { standingsUnit, type StandingsUnit } from "@/lib/format-chain";
import { boardKindForRound, isPlayingRound, roundIsStroke } from "@/lib/stage-types";
import type { BoardRules } from "./board-rules";
import { roundLabel, roundNumber } from "./round-label";

/**
 * WHICH ROUNDS MAKE THE OVERALL, ON WHAT BASIS, AND WHICH STAND ALONE: the one answer (rulings 1 and 2, 13 Dec 2026).
 *
 * Scores add only with scores of the same kind: points and strokes have no joint total (committee custom, Committee
 * Procedures 5A). So an event whose rounds are scored in different ways is decided on the total of the rounds scored the
 * way MOST of its rounds are; level counts go to the earliest round's way. Every other round is a competition of its own:
 * its own sheet, its own winner, never in the total.
 *
 *  - "Most" counts every round SET UP, played or not, so the answer moves only when the organizer adds or edits a round.
 *    The unit was the board's round's, and the board moves by itself: three Stableford weeks vanished from a season's
 *    table the morning a medal week came up.
 *  - Only rounds each player is ranked alone in are counted. A scramble, a foursomes, a four-ball, a skins night, a
 *    Nassau and a round scored by hand stand alone; then "most" is asked of what is left.
 *  - GROSS AND NET ARE BOTH STROKES, and every card has both (the round's handicap is frozen for a gross round as for a
 *    net one), so a gross round and a net one do add: on the basis of most of the rounds, level to the earliest. A round
 *    set to "both" takes either.
 *  - A round of matches is neither: it is in the table of match points, which has a carry rule of its own.
 *
 * Every reader of a total asks this, through `loadEventState`: the live board, the TV, the organizer's boards, the
 * player's board and phone, the week sheet, the season table, the report, the prize list, honours, the result file and
 * the season's points. `the-overall-is-asked-in-one-place.test.ts` refuses a second answer.
 */
export interface OverallStage {
  id: string;
  type: string;
  format: string;
  scoringBasis: string;
  position?: number;
}

export interface OverallRounds<T extends OverallStage> {
  /** The rounds added together, in play order. Empty: no round ranks players alone, and there is no such total. */
  counting: T[];
  /** The first of them: the round whose way the total is scored. */
  lead: T | null;
  unit: StandingsUnit | null;
  /** Strokes are ranked gross or net; points on neither. */
  basis: "gross" | "net" | null;
  /** The rounds with a result of their own, in play order. */
  alone: T[];
  /** The counting rounds played on the other stroke basis: in the total on the total's, with a result on their own. */
  onOtherBasis: T[];
  /** Whether the rounds differ at all: a notice is owed, and each round's own table can be opened. */
  differ: boolean;
  /**
   * Whether picking a round opens THAT round's table rather than the total: where the rounds differ, and over several
   * rounds of Modified Stableford, whose boards were always one a round and had no total at all.
   */
  opensEachRound: boolean;
}

/** `?round=overall`: the total, where the board's own round is not it. */
export const OVERALL_VIEW = "overall";

/** The two scorings of a stroke round that are said to somebody; "both" is neither. */
const strokeBasis = (s: OverallStage): "gross" | "net" | null => {
  const b = (s.scoringBasis ?? "").trim().toLowerCase();
  return b === "gross" ? "gross" : b === "both" ? null : "net";
};

const ADDS: ReadonlySet<StandingsUnit> = new Set(["strokes", "Stableford points", "modified Stableford points"]);

/** A round each player is ranked alone in, on a card the app adds up. */
export function ranksPlayersAlone(s: OverallStage): boolean {
  if (!isPlayingRound(s.type) || isManualFormat(s.format) || !roundIsStroke(s.type, s.format)) return false;
  const kind = boardKindForRound(s.format, s.type);
  return (kind === "standard" || kind === "modified-stableford") && ADDS.has(standingsUnit(s.format, s.scoringBasis));
}
/** The kind most of `rounds` are; level counts go to the kind met first. */
function mostOf<T, K>(rounds: readonly T[], kindOf: (r: T) => K): K | null {
  const counts = new Map<K, number>();
  for (const r of rounds) counts.set(kindOf(r), (counts.get(kindOf(r)) ?? 0) + 1);
  let best: K | null = null;
  for (const [kind, n] of counts) if (best === null || n > counts.get(best)!) best = kind;
  return best;
}

const NONE = { counting: [], lead: null, unit: null, basis: null, alone: [], onOtherBasis: [], differ: false, opensEachRound: false };

/**
 * `rules` is REQUIRED (`boardRulesFor`): an event completed before the line keeps the board it was published on, the unit
 * of its last round, so it has no such answer here and its readers do what they did.
 */
export function overallRounds<T extends OverallStage>(stages: readonly T[], rules: BoardRules): OverallRounds<T> {
  if (rules === "as-published") return { ...NONE };
  const played = stages
    .filter((s) => isPlayingRound(s.type) && roundIsStroke(s.type, s.format))
    .map((s, i) => ({ s, at: s.position ?? i }))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.s);
  const own = played.filter(ranksPlayersAlone);
  if (own.length === 0) return { ...NONE };
  const unitOf = (s: T) => standingsUnit(s.format, s.scoringBasis);
  const unit = mostOf(own, unitOf)!;
  const counting = own.filter((s) => unitOf(s) === unit);
  const basis =
    unit === "strokes"
      ? (mostOf(
          counting.filter((s) => strokeBasis(s) !== null),
          strokeBasis,
        ) ?? "net")
      : null;
  const alone = played.filter((s) => !counting.includes(s));
  const onOtherBasis = basis === null ? [] : counting.filter((s) => strokeBasis(s) !== null && strokeBasis(s) !== basis);
  const differ = alone.length + onOtherBasis.length > 0;
  const opensEachRound = differ || (unit === "modified Stableford points" && counting.length > 1);
  return { counting, lead: counting[0], unit, basis, alone, onOtherBasis, differ, opensEachRound };
}

/* ------------------------------------------------------------------------ */
/*  The words                                                                */
/* ------------------------------------------------------------------------ */

/** How a round is scored, in the committee's words: "Medal (net)", "Stableford", "Scramble". */
export function wayWords(s: OverallStage, basis: "gross" | "net" | "" = ""): string {
  const { what, on } = wayParts(s, basis);
  return on ? `${what} (${on})` : what;
}

/** The same inside brackets: "Medal, net", "Stableford". */
const wayInside = (s: OverallStage, basis: "gross" | "net" | "" = ""): string => {
  const { what, on } = wayParts(s, basis);
  return on ? `${what}, ${on}` : what;
};

function wayParts(s: OverallStage, basis: "gross" | "net" | "" = ""): { what: string; on: string } {
  if (isManualFormat(s.format)) return { what: "scored by hand", on: "" };
  const name = findFormat(s.format).name;
  if (!ranksPlayersAlone(s)) return { what: name, on: "" };
  const unit = standingsUnit(s.format, s.scoringBasis);
  if (unit === "Stableford points") return { what: "Stableford", on: "" };
  if (unit === "modified Stableford points") return { what: "Modified Stableford", on: "" };
  return { what: "Medal", on: basis || strokeBasis(s) || "gross and net" };
}

const nameOf = (stages: readonly OverallStage[], s: OverallStage) => roundLabel(stages, s.id) || "That round";

const andList = (xs: readonly string[]): string =>
  xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/** "Round 1", "Rounds 1 and 3", "Rounds 1 to 3", "Rounds 1, 2 and 4". */
export function roundsWords(stages: readonly OverallStage[], rounds: readonly OverallStage[]): string {
  const ns = rounds.map((r) => roundNumber(stages, r.id));
  if (ns.length === 1) return `Round ${ns[0]}`;
  const run = ns.length > 2 && ns.every((n, i) => i === 0 || n === ns[i - 1] + 1);
  return `Rounds ${run ? `${ns[0]} to ${ns[ns.length - 1]}` : andList(ns.map(String))}`;
}

/** "Round 4 (Medal, net)". */
export function roundWithItsWay(stages: readonly OverallStage[], s: OverallStage): string {
  return `${nameOf(stages, s)} (${wayInside(s)})`;
}

/** The heading of a round that stands alone, beside rounds that are added up. */
export const OWN_RESULT = "Own result";

/**
 * UNDER THE BOARD, THE SEASON TABLE AND THE REPORT'S RESULT: which rounds the total is over, and which are not in it.
 * "" while every round is scored the same way, where there is nothing to tell.
 *
 * "Total of Rounds 1 to 3 (Stableford). Round 4 (Medal, net) has its own result."
 */
export function totalNote(stages: readonly OverallStage[], o: OverallRounds<OverallStage>): string {
  if (!o.lead || !o.differ) return "";
  const way = wayInside(o.lead, o.basis ?? "");
  const total =
    o.counting.length > 1
      ? `Total of ${roundsWords(stages, o.counting)} (${way}).`
      : `The overall result is ${roundsWords(stages, o.counting)}'s (${way}).`;
  const other = o.onOtherBasis.map(
    (s) => `${nameOf(stages, s)} counts in it on each player's ${o.basis} score, and its own result is ${strokeBasis(s)}.`,
  );
  const alone =
    o.alone.length === 0
      ? []
      : [`${andList(o.alone.map((s) => roundWithItsWay(stages, s)))} ${o.alone.length === 1 ? "has its own result" : "have their own results"}.`];
  return [total, ...other, ...alone].join(" ");
}

const leadBasisRound = (stages: readonly OverallStage[], o: OverallRounds<OverallStage>): string =>
  nameOf(stages, o.counting.find((s) => strokeBasis(s) === o.basis) ?? o.lead!);

/**
 * WHEN THE ROUND IS SAVED, AND ON ROUNDS WHILE IT STAYS SO: what the organizer is told about each round that is not scored
 * the way the overall is. Keyed by round, so the notice sits on the round it is about.
 *
 * Skins, a Nassau and a round scored by hand were never added to anything and nobody expects them to be: they are in the
 * line under the board and are not warned about here. A scramble or a four-ball is, because its strokes look as if they
 * would count.
 */
export function roundNotices(stages: readonly OverallStage[], o: OverallRounds<OverallStage>): Map<string, string> {
  const out = new Map<string, string>();
  if (!o.lead || !o.differ) return out;
  const lead = wayWords(o.lead, o.basis ?? "");
  const leadName = nameOf(stages, o.lead);
  const other = o.unit === "strokes" ? "strokes" : "points";
  for (const s of o.alone) {
    const kind = boardKindForRound(s.format, s.type);
    const name = nameOf(stages, s);
    if (kind === "team" || kind === "team-match") {
      out.set(s.id, `${name} is ${wayWords(s)}, played by sides. ${name} will have its own result and will not count in the total, which is of the rounds each player is ranked alone in.`);
      continue;
    }
    if (!ranksPlayersAlone(s)) continue;
    const unit = standingsUnit(s.format, s.scoringBasis);
    const cannot =
      unit === "strokes" || other === "strokes"
        ? "points and strokes cannot be added"
        : "the two kinds of points cannot be added";
    const sameWay = o.alone.filter((x) => ranksPlayersAlone(x) && standingsUnit(x.format, x.scoringBasis) === unit).length;
    if (sameWay === o.counting.length) {
      // Level: the earliest round's way, said as such.
      out.set(
        s.id,
        `${leadName} is ${lead} and ${name} is ${wayWords(s)}. They cannot be added. The overall result will be ${
          o.counting.length > 1 ? `the total of ${roundsWords(stages, o.counting)}` : `${leadName}'s`
        }. ${name} will have its own result.`,
      );
      continue;
    }
    out.set(
      s.id,
      `${name} is ${wayWords(s)}. The other rounds are ${lead}, and ${cannot}. ${name} will have its own result and will not count in the total. To count it, score it the same way as the others.`,
    );
  }
  for (const s of o.onOtherBasis) {
    const name = nameOf(stages, s);
    const mine = strokeBasis(s);
    const others = o.counting.filter((x) => strokeBasis(x) === mine).length;
    const level = others === o.counting.filter((x) => strokeBasis(x) === o.basis).length;
    out.set(
      s.id,
      `${name} is ${mine}. The total is ${o.basis}, as ${level ? `${leadBasisRound(stages, o)} is` : "most rounds are"}. ${name} counts in the total on each player's ${o.basis} score, and its own result is ${mine}.`,
    );
  }
  return out;
}

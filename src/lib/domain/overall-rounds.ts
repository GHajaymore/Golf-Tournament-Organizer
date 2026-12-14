import { findFormat, isManualFormat } from "@/lib/formats";
import { standingsUnit, type StandingsUnit } from "@/lib/format-chain";
import { boardKindForRound, hasKnockoutStage, isPlayingRound, roundIsStroke } from "@/lib/stage-types";
import type { BoardRules } from "./board-rules";
import { cutFeederOf } from "./cut-ready";
import { roundsOfTheCompetition } from "./round-competition";
import { roundLabel, roundNumber, roundWordFor, type RoundWord } from "./round-label";

/**
 * WHICH ROUNDS MAKE THE OVERALL, ON WHAT BASIS, AND WHICH STAND ALONE: the one answer (rulings 1 and 2, 13 Dec 2026).
 *
 * Scores add only with scores of the same kind: points and strokes have no joint total (committee custom, Committee
 * Procedures 5A). So an event whose rounds are scored in different ways is decided on the total of the rounds scored the
 * way MOST of its rounds are; level counts go to the earliest round's way. Every other round is a competition of its own:
 * its own sheet, its own winner, never in the total.
 *
 *  - "Most" counts every round SET UP, played or not, so the answer does not move with the board: three Stableford weeks
 *    vanished from a season's table the morning a medal week came up. A round that is OVER WITH NO CARD is left out first
 *    (`roundsOfTheCompetition`): a medal day rained off before the Stableford was played took the event with it, and the
 *    report named nobody.
 *  - A CUT INTO A FINAL SCORED ANOTHER WAY: the final decides. The rounds after the cut are the ones that count, whatever
 *    "most" would say, and the rounds before it decide who plays it (`qualifying`). Scored the same way as the rounds
 *    before, the totals carry through the cut.
 *  - THE TABLE IS NEVER EMPTY: while no round of the total has a card, the rounds that have been played show their own
 *    (`soFar`), under a line that says so, and nobody is named as leading or winning on it.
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
  /** `Stage.cutEnabled`: the round is played by the players who made a cut. */
  cutEnabled?: boolean;
}

/** Whether a round is over (the Committee closed it, or completed the event), and whether anybody has a hole on a card for it. */
export type RoundFacts<T> = (round: T) => { over: boolean; played: boolean };

export interface OverallRounds<T extends OverallStage> {
  /** The rounds added together, in play order. Empty: no round ranks players alone, and there is no such total. */
  counting: T[];
  /** The first of them that was or will be played: the round whose way the total is scored. */
  lead: T | null;
  unit: StandingsUnit | null;
  /** Strokes are ranked gross or net; points on neither. */
  basis: "gross" | "net" | null;
  /** The rounds with a result of their own, in play order. */
  alone: T[];
  /** The rounds that only decide who makes the cut into a final scored another way, in play order. */
  qualifying: T[];
  /** The cut into that final and every cut taken on cards after it, in play order; none without such a final. */
  cuts: { into: T; feeder: T }[];
  /** Over with no card on them: cancelled, and no round of the competition. Never in the words. */
  rainedOff: T[];
  /** While no round of the total has a card and another has: what the played rounds make between themselves. */
  soFar: OverallRounds<T> | null;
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

/**
 * Whether the total is a table of its own beside the rounds' own, so that the round picker offers it: not where it is one
 * round's and that round's table is it.
 */
export const overallHasItsOwnTable = (o: OverallRounds<OverallStage>): boolean =>
  o.opensEachRound && (o.counting.length > 1 || o.qualifying.length > 0 || o.soFar !== null);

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

/** A round of singles matches: the one kind of match in the table of match points. */
export const isSingles = (s: Pick<OverallStage, "type" | "format">): boolean =>
  s.type === "Round Robin" && !roundIsStroke(s.type, s.format) && boardKindForRound(s.format, s.type) !== "team-match";

/** What "one competition or a season" is asked of: a round as it is saved, or as the add-rounds form is about to save it. */
export type AskedRound = Pick<OverallStage, "type" | "format" | "scoringBasis">;

/**
 * WHETHER "ONE COMPETITION OR A SEASON" CHANGES WHO WINS (14 Dec 2026): matches and cards in one event, where one competition
 * is decided by the last of them to be played and a season by the way most of its rounds are scored. Rounds shows the answer,
 * the add-rounds form asks it and `addStage` stores it, all off this. Not where a knockout or a team cup decides instead.
 */
export const matchesAndCards = (rounds: readonly AskedRound[]): boolean =>
  !hasKnockoutStage(rounds) &&
  !rounds.some((s) => s.type === "Team Session") &&
  rounds.some(isSingles) &&
  rounds.some((s) => ranksPlayersAlone({ id: "", ...s }));

/** The kind most of `rounds` are; level counts go to the kind met first. */
function mostOf<T, K>(rounds: readonly T[], kindOf: (r: T) => K): K | null {
  const counts = new Map<K, number>();
  for (const r of rounds) counts.set(kindOf(r), (counts.get(kindOf(r)) ?? 0) + 1);
  let best: K | null = null;
  for (const [kind, n] of counts) if (best === null || n > counts.get(best)!) best = kind;
  return best;
}

const NONE = { counting: [], lead: null, unit: null, basis: null, alone: [], qualifying: [], cuts: [], rainedOff: [], soFar: null, onOtherBasis: [], differ: false, opensEachRound: false };

/**
 * `rules` is REQUIRED (`boardRulesFor`): an event completed before the line keeps the board it was published on, the unit
 * of its last round, so it has no such answer here and its readers do what they did. `facts` is REQUIRED too: without it
 * a round rained off counts as one of the most.
 */
export function overallRounds<T extends OverallStage>(stages: readonly T[], rules: BoardRules, facts: RoundFacts<T>): OverallRounds<T> {
  if (rules === "as-published") return { ...NONE };
  const inOrder = stages
    .map((s, i) => ({ s, at: s.position ?? i }))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.s);
  const cards = inOrder.filter((s) => isPlayingRound(s.type) && roundIsStroke(s.type, s.format));
  const kept = new Set(roundsOfTheCompetition(cards.map((s) => ({ s, ...facts(s) })), rules).map((r) => r.s));
  const rainedOff = cards.filter((s) => !kept.has(s));
  const own = cards.filter(ranksPlayersAlone);
  const held = own.filter((s) => kept.has(s));
  if (held.length === 0) return { ...NONE, rainedOff };
  const unitOf = (s: T) => standingsUnit(s.format, s.scoringBasis);

  // The last cut taken on cards: what is played after it is the final, and the final decides.
  const cutInto = held.flatMap((round, at) => {
    const line = round.cutEnabled ? cutFeederOf(inOrder, round.id) : null;
    return line?.kind === "card" && ranksPlayersAlone(line.feeder) ? [{ at, feeder: line.feeder }] : [];
  });
  const unit = mostOf(held.slice(cutInto[cutInto.length - 1]?.at ?? 0), unitOf)!;
  // Scored another way than the rounds that led to it, the final starts again; scored the same way, the totals carry.
  const final = [...cutInto].reverse().find((c) => unitOf(c.feeder) !== unit) ?? null;
  const from = final ? inOrder.indexOf(held[final.at]) : 0;
  const counting = own.filter((s) => unitOf(s) === unit && inOrder.indexOf(s) >= from);
  const said = counting.filter((s) => kept.has(s));
  const qualifying = final ? held.filter((s) => inOrder.indexOf(s) < from && unitOf(s) === unitOf(final.feeder)) : [];
  const cuts = final ? cutInto.filter((c) => c.at >= final.at).map((c) => ({ into: held[c.at], feeder: c.feeder })) : [];
  const basis =
    unit === "strokes"
      ? (mostOf(
          said.filter((s) => strokeBasis(s) !== null),
          strokeBasis,
        ) ?? "net")
      : null;
  const alone = cards.filter((s) => kept.has(s) && !counting.includes(s) && !qualifying.includes(s));
  const onOtherBasis = basis === null ? [] : said.filter((s) => strokeBasis(s) !== null && strokeBasis(s) !== basis);
  const differ = alone.length + onOtherBasis.length + qualifying.length > 0;
  const opensEachRound = differ || (unit === "modified Stableford points" && said.length > 1);
  // Where a cut leads to the final, the rounds it is taken on are the ones being played for.
  const toTheCut = qualifying.filter((s) => facts(s).played);
  const begun = toTheCut.length > 0 ? toTheCut : held.filter((s) => facts(s).played);
  const soFar = begun.length > 0 && !counting.some((s) => facts(s).played) ? overallRounds(begun, rules, facts) : null;
  return { counting, lead: said[0], unit, basis, alone, qualifying, cuts, rainedOff, soFar, onOtherBasis, differ, opensEachRound };
}

/** The counting rounds the words name: those that were or will be played. */
const saidIn = <T extends OverallStage>(o: OverallRounds<T>): T[] => o.counting.filter((s) => !o.rainedOff.includes(s));

/**
 * THE ROUNDS `round` IS ADDED TOGETHER WITH, itself among them. [] for a round that stands alone, one scored on the other stroke
 * basis (its own result is its own), and while no round of the total has been played. A team cup's board asks it of a medal.
 */
export function addedTogetherWith<T extends OverallStage>(o: OverallRounds<T>, round: OverallStage): T[] {
  if (o.soFar || o.onOtherBasis.some((s) => s.id === round.id)) return [];
  const said = saidIn(o);
  return said.some((s) => s.id === round.id) ? said : [];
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
export function roundsWords(stages: readonly OverallStage[], rounds: readonly OverallStage[], word: RoundWord = "Round"): string {
  const ns = rounds.map((r) => roundNumber(stages, r.id));
  if (ns.length === 1) return `${word} ${ns[0]}`;
  const run = ns.length > 2 && ns.every((n, i) => i === 0 || n === ns[i - 1] + 1);
  return `${word}s ${run ? `${ns[0]} to ${ns[ns.length - 1]}` : andList(ns.map(String))}`;
}

/** "Round 4 (Medal, net)". */
export function roundWithItsWay(stages: readonly OverallStage[], s: OverallStage): string {
  return `${nameOf(stages, s)} (${wayInside(s)})`;
}

/** The heading of a round that stands alone, beside rounds that are added up. */
export const OWN_RESULT = "Own result";

/**
 * Over the live table of a round that is not in what decides the event, with that one press away: "Round 4, Medal (net). Own result,
 * not in the total." `notIn` is REQUIRED: beside a team cup there is no total, and it is the cup the round is not in.
 */
export const ownRoundHeading = (stages: readonly OverallStage[], s: OverallStage, notIn: "total" | "cup"): string =>
  `${nameOf(stages, s)}, ${wayWords(s)}. ${OWN_RESULT}, not in the ${notIn}.`;

/** The same over the total of several rounds beside a team cup: "Rounds 2 and 3, Medal (net). Own result, not in the cup." */
export const ownTotalHeading = (stages: readonly OverallStage[], rounds: readonly OverallStage[], basis: "gross" | "net" | null): string =>
  `${roundsWords(stages, rounds)}, ${wayWords(rounds[0], basis ?? "")}. ${OWN_RESULT}, not in the cup.`;

/**
 * THE CUT AND THE FINAL, in one line: at set-up on the round the cut is made into, and under the board. "" where no final is
 * scored another way. "Rounds 1 and 2 (Stableford) decide who makes the cut. Round 3 (Medal, net) decides the event."
 */
function finalWords(stages: readonly OverallStage[], o: OverallRounds<OverallStage>): string {
  if (o.qualifying.length === 0) return "";
  const said = saidIn(o);
  const verb = (n: number) => (n === 1 ? "decides" : "decide");
  return (
    `${roundsWords(stages, o.qualifying)} (${wayInside(o.qualifying[0])}) ${verb(o.qualifying.length)} who makes the cut. ` +
    `${roundsWords(stages, said)} (${wayInside(o.lead!, o.basis ?? "")}) ${verb(said.length)} the event.`
  );
}

/** "Weeks 3 to 5 (Medal, net) will make the season total. Weeks 1 and 2 (Stableford) have their own result." */
function toComeWords(stages: readonly OverallStage[], o: OverallRounds<OverallStage>, season: boolean): string {
  const word = roundWordFor(stages, season);
  const own = new Map<string, OverallStage[]>();
  for (const s of o.alone) own.set(wayInside(s), [...(own.get(wayInside(s)) ?? []), s]);
  return [
    `${roundsWords(stages, saidIn(o), word)} (${wayInside(o.lead!, o.basis ?? "")}) will make the ${season ? "season total" : "total"}.`,
    ...[...own].map(([way, rounds]) => `${roundsWords(stages, rounds, word)} (${way}) ${rounds.length === 1 ? "has its" : "have their"} own result.`),
  ].join(" ");
}

/**
 * UNDER THE BOARD, THE SEASON TABLE AND THE REPORT'S RESULT: which rounds the total is over, and which are not in it.
 * "" while every round is scored the same way, where there is nothing to tell.
 *
 * "Total of Rounds 1 to 3 (Stableford). Round 4 (Medal, net) has its own result."
 */
export function totalNote(stages: readonly OverallStage[], o: OverallRounds<OverallStage>, season: boolean): string {
  if (!o.lead || !o.differ) return "";
  const way = wayInside(o.lead, o.basis ?? "");
  const said = saidIn(o);
  if (o.soFar && o.qualifying.length === 0) return toComeWords(stages, o, season);
  const total =
    finalWords(stages, o) ||
    (said.length > 1
      ? `Total of ${roundsWords(stages, said)} (${way}).`
      : `The overall result is ${roundsWords(stages, said)}'s (${way}).`);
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
  nameOf(stages, saidIn(o).find((s) => strokeBasis(s) === o.basis) ?? o.lead!);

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
  const said = saidIn(o);
  // On the round the cut is made into: it decides the event, and the rounds before it do not.
  if (o.qualifying.length > 0) out.set(o.lead.id, finalWords(stages, o));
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
    if (sameWay === said.length) {
      // Level: the earliest round's way, said as such.
      out.set(
        s.id,
        `${leadName} is ${lead} and ${name} is ${wayWords(s)}. They cannot be added. The overall result will be ${
          said.length > 1 ? `the total of ${roundsWords(stages, said)}` : `${leadName}'s`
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
    const others = said.filter((x) => strokeBasis(x) === mine).length;
    const level = others === said.filter((x) => strokeBasis(x) === o.basis).length;
    out.set(
      s.id,
      `${name} is ${mine}. The total is ${o.basis}, as ${level ? `${leadBasisRound(stages, o)} is` : "most rounds are"}. ${name} counts in the total on each player's ${o.basis} score, and its own result is ${mine}.`,
    );
  }
  return out;
}

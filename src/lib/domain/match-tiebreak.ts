import type { HoleResult } from "./types";
import { isKnockoutRound } from "../stage-types";
import { needsStrokeIndex } from "./no-stroke-index";
import { onceEach } from "./tee-index";
import { RESULT_ONLY_COUNTBACK } from "./result-only";
import { TOUGHEST_HOLES_PUBLISHED_FROM } from "./rule-dates";

/**
 * Deciding a single match that finished all square.
 *
 * Distinct from the standings tiebreakers, and the distinction matters: those
 * separate two players who are level on *points across the tournament* — head
 * to head, most wins, hole differential. This separates two players who are
 * level *in one match*, on the card in front of you.
 *
 * The app had no answer to the second question at all. A halved match was
 * simply halved, which is correct match play and wrong for every club event
 * that has to produce a winner by the prize-giving.
 *
 * The sequence is the organizer's; these are the pieces it is built from, and
 * they are the ones the rules of golf actually recommend.
 */

export type MatchTiebreakKey =
  | "halved"
  | "last-9"
  | "last-6"
  | "last-3"
  | "last-1"
  | "toughest-6"
  | "toughest-3"
  | "toughest-1"
  | "sudden-death";

/** Every key the engine understands, including ones not offered in the UI. */
export const MATCH_TIEBREAK_KEYS: MatchTiebreakKey[] = [
  "last-9",
  "last-6",
  "last-3",
  "last-1",
  "toughest-6",
  "toughest-3",
  "toughest-1",
  "sudden-death",
  "halved",
];

/**
 * The keys an organizer may actually pick.
 *
 * Sudden death was held back while nothing could record who won a play-off —
 * offering a step the app cannot complete is the same trap as listing a format
 * with no engine behind it. The organizer override in match-entry.ts is that
 * mechanism: the play-off happens on the course and its result is entered
 * against the match, so the step now completes and is offered.
 */
export const OFFERED_MATCH_TIEBREAKS: MatchTiebreakKey[] = [...MATCH_TIEBREAK_KEYS];

export const MATCH_TIEBREAK_LABELS: Record<MatchTiebreakKey, string> = {
  halved: "Leave it halved",
  "last-9": "Last 9 holes",
  "last-6": "Last 6 holes",
  "last-3": "Last 3 holes",
  "last-1": "Last hole",
  "toughest-6": "Toughest 6 holes (by stroke index)",
  "toughest-3": "Toughest 3 holes (by stroke index)",
  "toughest-1": "Toughest hole (stroke index 1)",
  "sudden-death": "Sudden death play-off",
};

export const MATCH_TIEBREAK_BLURBS: Record<MatchTiebreakKey, string> = {
  halved: "A tie stands. Correct match play, and the right answer when nothing has to be decided today.",
  "last-9": "Who won more of the back nine. The first step of the standard card countback.",
  "last-6": "Who won more of the last six.",
  "last-3": "Who won more of the last three.",
  "last-1": "Who won the 18th. The last step of the countback, and rarely decisive on its own.",
  // The card is the one the match was PLAYED on — an away match's own course
  // (J26, `matchCountbackIndex`), so the words say so.
  "toughest-6": "Who won more of the six hardest holes, by the stroke index of the course the match was played on.",
  "toughest-3": "Who won more of the three hardest holes.",
  "toughest-1": "Who won stroke index 1 — the hardest hole on the course the match was played on.",
  "sudden-death": "Played off on the course. The app records the result rather than computing it.",
};

/**
 * The countback the rules of golf actually recommend, in order.
 *
 * Last nine, then last six, then last three, then the last hole. Offered as a
 * one-click default because it is what a committee will be asked to justify,
 * and "we used the standard countback" is the answer that ends the argument.
 */
export const STANDARD_COUNTBACK: MatchTiebreakKey[] = ["last-9", "last-6", "last-3", "last-1"];

/** The same idea over nine holes, where a "last 9" is the whole round. */
export const STANDARD_COUNTBACK_9: MatchTiebreakKey[] = ["last-6", "last-3", "last-1"];

export interface MatchTiebreakOutcome {
  /** null when nothing separated them, or the step needs a human. */
  winner: "A" | "B" | null;
  /** Which step decided it. */
  decidedBy: MatchTiebreakKey | null;
  /** Whether a person has to enter the result (sudden death). */
  needsManualResult: boolean;
  /** One line an organizer can read out. */
  detail: string;
}

/**
 * WHY A CARD CANNOT SAY WHICH HOLES ARE ITS HARDEST, or "" when it can (Golf Pro's rulings, 9 Dec 2026).
 *
 * "Toughest" is the Committee's published order of holes and nothing else, so the order is used only where the
 * card holds one: every hole its own whole figure from 1 to 18 (`onceEach`, the app's one test of a published
 * order; nine different figures rank a nine). All zeros is how a card with no index is stored, and a
 * figure used twice or outside 1 to 18 orders nothing. Until 12 Dec 2026 such a card was sorted anyway, the
 * level holes fell back to hole order, and holes 1, 2 and 3 were called the hardest: the wrong player won.
 */
export function toughestHolesUnknown(strokeIndex: readonly number[], holeCount: number): string {
  if (needsStrokeIndex(strokeIndex)) return "the card has no stroke index";
  if (strokeIndex.length < holeCount || !onceEach(strokeIndex)) {
    return "the card's stroke index cannot be used, as each hole needs its own number from 1 to 18";
  }
  return "";
}

/**
 * THE `n` TOUGHEST HOLES of a card, hardest first, as 0-based holes — or null where the card cannot say which
 * they are. The one answer for a level match (`breakMatchTie`) and for players level in the table (standings.ts).
 */
export function toughestHoles(strokeIndex: readonly number[], holeCount: number, n: number): number[] | null {
  if (toughestHolesUnknown(strokeIndex, holeCount)) return null;
  return Array.from({ length: holeCount }, (_, i) => i)
    .sort((a, b) => strokeIndex[a] - strokeIndex[b])
    .slice(0, n);
}

/**
 * RESULTS ENTERED FROM THIS MOMENT ARE DECIDED ON A PUBLISHED ORDER ONLY; one entered before it keeps the order it
 * was decided on.
 *
 * Who won a level match is worked out when the table is read, never stored, so the rule above would silently hand
 * a finished match to the other player. Asked of the MATCH's own result (`Match.scoredAt`), not of the event, so a
 * league under way gets the right answer for every match still to come. Enter or change the result again and it
 * is decided by the rule; the committee's own decision always stands above both.
 *
 * The day is `TOUGHEST_HOLES_PUBLISHED_FROM` (rule-dates.ts). True: it keeps the order it was decided on.
 */
export function decidedOnTheOldOrder(scoredAt: Date | string | null | undefined): boolean {
  return !!scoredAt && new Date(scoredAt).getTime() < TOUGHEST_HOLES_PUBLISHED_FROM.getTime();
}

/** Holes counted by a step, as indexes into the round. */
function holesForStep(
  key: MatchTiebreakKey,
  holeCount: number,
  strokeIndex: number[],
): number[] | null {
  const all = Array.from({ length: holeCount }, (_, i) => i);

  const last = (n: number): number[] => all.slice(Math.max(0, holeCount - n));

  switch (key) {
    case "last-9":
      return last(9);
    case "last-6":
      return last(6);
    case "last-3":
      return last(3);
    case "last-1":
      return last(1);
    case "toughest-6":
    case "toughest-3":
    case "toughest-1": {
      const n = key === "toughest-6" ? 6 : key === "toughest-3" ? 3 : 1;
      return toughestHoles(strokeIndex, holeCount, n);
    }
    case "sudden-death":
    case "halved":
    default:
      return null;
  }
}

/** Who won more of a given set of holes. */
function compareOn(holes: HoleResult[], indexes: number[]): { a: number; b: number } {
  let a = 0;
  let b = 0;
  for (const i of indexes) {
    const h = holes[i];
    if (h === "A") a += 1;
    else if (h === "B") b += 1;
  }
  return { a, b };
}

/**
 * Walk the organizer's sequence and stop at the first step that separates them.
 *
 * Applied only to a match that is genuinely level — the caller decides that.
 * A step that also ties falls through to the next, and if every step ties the
 * match stays halved, which is the honest outcome rather than an arbitrary one.
 */
export function breakMatchTie(
  holes: HoleResult[],
  strokeIndex: number[],
  sequence: MatchTiebreakKey[],
  /**
   * The match came in as a Final result (`readResultOnly`, QS2/QG2): its holes
   * are sixteen-plus halves written out from "Halved", so there is nothing to
   * count back. Every countback step is passed over. A play-off still reads as
   * a play-off; a sequence that would have ENDED on a countback sends the match
   * to the Committee (`needsManualResult`), because the round was set up so
   * that a halve gets a winner. "Leave it halved" is untouched.
   */
  resultOnly = false,
): MatchTiebreakOutcome {
  if (resultOnly) {
    let countbackSkipped = false;
    for (const key of sequence) {
      if (key === "halved") break;
      if (key === "sudden-death") {
        return {
          winner: null,
          decidedBy: "sudden-death",
          needsManualResult: true,
          detail: "All square — play off on the course, then record the winner here.",
        };
      }
      countbackSkipped = true;
    }
    return countbackSkipped
      ? { winner: null, decidedBy: null, needsManualResult: true, detail: RESULT_ONLY_COUNTBACK }
      : { winner: null, decidedBy: null, needsManualResult: false, detail: "All square — nothing in the countback separated them." };
  }
  return walkTheSequence(holes, strokeIndex, sequence).outcome;
}

/** The walk itself, with the words for a toughest-holes step it had to pass over ("" when none was). */
function walkTheSequence(
  holes: HoleResult[],
  strokeIndex: number[],
  sequence: MatchTiebreakKey[],
): { outcome: MatchTiebreakOutcome; passedOver: string } {
  let passedOver = "";
  const also = () => (passedOver ? `; ${passedOver}` : "");
  const ended = (outcome: MatchTiebreakOutcome) => ({ outcome, passedOver });
  for (const key of sequence) {
    if (key === "halved") break;

    if (key === "sudden-death") {
      return ended({
        winner: null,
        decidedBy: "sudden-death",
        needsManualResult: true,
        detail: `All square — play off on the course, then record the winner here${also()}.`,
      });
    }

    const indexes = holesForStep(key, holes.length, strokeIndex);
    // A toughest-N step on a card that cannot order its holes is not applied:
    // the committee's next step is asked, and the words say why.
    if (!indexes) {
      passedOver = `toughest holes not counted: ${toughestHolesUnknown(strokeIndex, holes.length)}`;
      continue;
    }

    const { a, b } = compareOn(holes, indexes);
    if (a === b) continue;

    const label = MATCH_TIEBREAK_LABELS[key];
    return ended({
      winner: a > b ? "A" : "B",
      decidedBy: key,
      needsManualResult: false,
      detail: `${label}: ${Math.max(a, b)}–${Math.min(a, b)}${also()}.`,
    });
  }

  return ended({
    winner: null,
    decidedBy: null,
    needsManualResult: false,
    detail: `All square — nothing in the countback separated them${also()}.`,
  });
}

/**
 * WHY A LEVEL MATCH STAYED HALVED on a chain that asked for its toughest holes — "toughest holes not counted: the
 * card has no stroke index" — or "" when no step was passed over. For the lines that say "Halved".
 */
export function countbackPassedOver(holes: HoleResult[], strokeIndex: number[], sequence: MatchTiebreakKey[]): string {
  return walkTheSequence(holes, strokeIndex, sequence).passedOver;
}

/**
 * THE COUNTBACK THAT DECIDED A LEVEL MATCH, in words a player reads
 * ("last 9 holes: 3–2"), or "" when no step separated them. Words only: WHO
 * won is `decidedOutcome`'s answer (standings.ts), which the table, the
 * head-to-head, the player's own match and the casual line all ask.
 */
export function countbackDetail(holes: HoleResult[], strokeIndex: number[], sequence: MatchTiebreakKey[]): string {
  const r = breakMatchTie(holes, strokeIndex, sequence);
  if (!r.winner || !r.decidedBy) return "";
  return r.detail.replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase());
}

/** Whether a stored sequence is usable, dropping anything unrecognised. */
export function cleanMatchTiebreakers(input: unknown): MatchTiebreakKey[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: MatchTiebreakKey[] = [];
  for (const v of input) {
    if (typeof v !== "string") continue;
    if (!(MATCH_TIEBREAK_KEYS as string[]).includes(v)) continue;
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v as MatchTiebreakKey);
  }
  return out;
}

/** The club's steps as they are stored (`Event.matchTiebreakers`); anything unparseable means "leave it halved". */
export function parseMatchTiebreakers(raw: string | null | undefined): MatchTiebreakKey[] {
  if (!raw) return [];
  try {
    return cleanMatchTiebreakers(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** What becomes of a match all square after its last hole. */
export type LevelMatch = "extra-holes" | "halved" | "countback";

/**
 * WHAT A LEVEL MATCH DOES, BY THE KIND OF ROUND IT IS IN (ruling 1 of RD-08, 14 Dec 2026). The one answer: the screens
 * that settle a match ask it for the club's steps (`levelMatchSteps`), and the rules pages ask it for their words
 * (`levelMatchLine`), so a page cannot print the tie rule of a round of another shape.
 *
 *   knockout, single match   the two play on, from the first hole of the round; nothing is counted back
 *   team session             halved, half a point to each side (`domain/cup.ts`)
 *   round robin              the club's own answer, `Event.matchTiebreakers`; with none set it stays halved
 */
export function levelMatchIs(stageType: string): LevelMatch {
  if (isKnockoutRound(stageType) || stageType === "Single Match Stage") return "extra-holes";
  return stageType === "Team Session" ? "halved" : "countback";
}

/** The club's countback for a match of this round, or no steps at all where a level match is never counted back. */
export function levelMatchSteps(stageType: string, clubs: MatchTiebreakKey[]): MatchTiebreakKey[] {
  return levelMatchIs(stageType) === "countback" ? clubs : [];
}

/**
 * WHETHER A MATCH LEVEL AFTER ITS LAST HOLE IS CARRIED ON, hole by hole (Golf Pro, 25 Dec 2026): a knockout's and a single match's
 * always, and a round robin's where the club's own steps come to a sudden death. A countback is not golf played, so a round
 * robin with countback steps only, or none, stays level; and so does a cup's, whatever the club's steps say. A step after
 * "leave it halved" is never reached (`breakMatchTie` stops there), so whichever of the two comes first decides.
 */
export function levelMatchPlaysOn(stageType: string, clubs: MatchTiebreakKey[]): boolean {
  if (levelMatchIs(stageType) === "extra-holes") return true;
  return levelMatchSteps(stageType, clubs).find((k) => k === "halved" || k === "sudden-death") === "sudden-death";
}

/** The default sequence for a round of this many holes. */
export function defaultCountback(holes: number): MatchTiebreakKey[] {
  return holes === 9 ? [...STANDARD_COUNTBACK_9] : [...STANDARD_COUNTBACK];
}

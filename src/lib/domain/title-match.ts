import { matchWord, type MatchCalled } from "./card-write";
import { joinedNames } from "./side-name";
import { parseSingleMatchRule } from "./single-match";

/**
 * A FINAL NAMES ITS WINNER (14 Dec 2026). A club plays a round robin or a medal, and then one match for first place. The
 * table of the rounds says who got there; the final says who won. Nothing stored calls a single match a final, so this reads
 * it off the rule that picks the two players.
 *
 *   "final"         first against second, or the winners of two rounds
 *   "leads-to-one"  first against somebody else: a semi-final, whose own final says who won
 *   "asks"          two named players, or no rule kept: a final only where the two stood first and second before it
 *   "no"            third against fourth, or a match for a lower place: first place stays where it was
 *
 * A final halved goes on to extra holes, or the Committee settles it (Committee Procedures, Section 5A(6)), as a halved
 * knockout tie does: it says who won the play-off in the Make results final box, or the two share it (`settleHalvedFinal` in
 * domain/first-place.ts). The table of the rounds before it never parts the two: they have played for it since.
 *
 * Pure. `titleMatch` in services/tournament.ts finds the match and is its one reader.
 */
export type SingleMatchIs = "final" | "leads-to-one" | "asks" | "no";

export function singleMatchIs(stage: { type: string; singleMatchRule: string }): SingleMatchIs {
  if (stage.type !== "Single Match Stage") return "no";
  const rule = parseSingleMatchRule(stage.singleMatchRule);
  if (!rule || rule.kind === "named") return "asks";
  if (rule.kind === "stage-winners") return "final";
  if (rule.a !== 1 && rule.b !== 1) return "no";
  return rule.a === 2 || rule.b === 2 ? "final" : "leads-to-one";
}

/**
 * What a match is called in a sentence ("this final was drawn again"): the play-off for third is round 0, and the round's
 * one match is the final only where its own rule says so (above). Anything else is a match.
 */
export function matchCalledOf(match: { round: number }, stage: { type: string; singleMatchRule: string } | null): MatchCalled {
  if (match.round === 0) return "third";
  return stage !== null && singleMatchIs(stage) === "final" ? "final" : "other";
}
/** The same, as the word itself. */
export function matchWordOf(match: { round: number }, stage: { type: string; singleMatchRule: string } | null): string {
  return matchWord(matchCalledOf(match, stage));
}

/** The two a committee named for it, before the match is made; none for any other rule. */
export function parseNamedPair(singleMatchRule: string): string[] {
  const rule = parseSingleMatchRule(singleMatchRule);
  return rule?.kind === "named" ? [rule.a, rule.b] : [];
}

/**
 * "vacant": the one who won it holds no place in the results (disqualified since), or it was halved, nobody has said who won the
 *   play-off and one of the two holds none. That is the Committee's to settle.
 * "unsaid": the leader of the rounds lost a match the committee named, and nothing says what it was for.
 */
export type FinalIs = "won" | "halved" | "to-play" | "vacant" | "unsaid";

export interface FinalResult {
  is: FinalIs;
  /** The winner first where there is one; as drawn otherwise; empty while nobody is drawn; the leader who lost where it is "unsaid". */
  names: string[];
  /** "3&2", "1 up", "by concession", "in a play-off at the 2nd extra hole"; "" where nobody won it. */
  how: string;
  /** The tournament's results are final. */
  completed: boolean;
  /** "unsaid", where the two stood first and second in one flight: the flight whose final it was. */
  flight?: string;
}

/**
 * A TABLE WITH ITS FINAL READ INTO IT: the winner first, the player he beat second, and everybody else from third in the
 * order the rounds left them, sharing a place where they shared one. Halved, the two are first together.
 */
export function withTheFinal<R extends { rank: number }>(input: {
  rows: readonly R[];
  who: (row: R) => string;
  holds: (row: R) => boolean;
  winnerId: string;
  loserId: string;
  halved: boolean;
}): R[] {
  const { rows, who, holds, winnerId, loserId, halved } = input;
  const inIt = (r: R) => holds(r) && (who(r) === winnerId || who(r) === loserId);
  const two = rows.filter(inIt);
  if (!halved) two.sort((a, b) => Number(who(b) === winnerId) - Number(who(a) === winnerId));
  const out: R[] = two.map((r, i) => ({ ...r, rank: halved ? 1 : i + 1 }));
  const others = rows.filter((r) => holds(r) && !inIt(r));
  others.forEach((r, i) => {
    const level = i > 0 && others[i - 1].rank === r.rank;
    out.push({ ...r, rank: level ? out[out.length - 1].rank : out.length + 1 });
  });
  return [...out, ...rows.filter((r) => !holds(r))];
}

/* ── The words ────────────────────────────────────────────────────────── */

/** On the prize list, never the score the rounds before it were won on: "won the final 3&2". */
export const wonTheFinal = (how: string): string => `won the final${how ? ` ${how}` : ""}`;
export const LOST_THE_FINAL = "lost the final";
export const HALVED_THE_FINAL = "halved the final";

/** Under every board and on the report: who won it, or why nobody is first. */
export function finalNote({ is, names, how, completed, flight }: FinalResult): string {
  if (is === "won") return `${names[0]} ${wonTheFinal(how)}, beating ${names[1]}.`;
  if (is === "halved") return `${joinedNames(names)} halved the final, so they share first place.`;
  if (is === "vacant") return "One of the two in the final holds no place in the results any more, so nobody is first. The committee decides who has the title.";
  if (is === "unsaid" && flight) return `${names[0]} led after the rounds and then lost the final of ${flight}, so nobody is first in the tournament. The committee decides who has the title.`;
  if (is === "unsaid") return `${names[0]} led after the rounds and then lost a match the committee chose. The app cannot tell what that match was for, so nobody is first.`;
  const final = names.length === 2 ? `The final, ${names[0]} v ${names[1]},` : "The final";
  return completed ? `${final} has no result, so nobody is first.` : `${final} is still to be won. Nobody is first until it is over.`;
}

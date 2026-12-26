import type { HoleResult } from "./types";
import type { ResultOnly } from "./result-only";
import { playNassau } from "./nassau";

/**
 * SCORES SENT AFTER A CONCESSION THAT CHANGE A NASSAU (F2, Golf Product Lead and Golf Pro, 25 Dec 2026).
 *
 * A nine is paid on the holes on the card, whenever they arrived: the ordinary late hole was played before the concession, on a phone
 * with no signal. The app cannot know it, and the organizer can, so Recent changes tells her what those scores did and what to do if
 * they were played afterwards. Two things are said: a nine the side that conceded has now won and had not, and a card that has just
 * come out level in a round that goes to extra holes, where it is read as conceded in the play-off and the eighteen is halved.
 *
 * Only `recordConcession` asks, and the words are here with the rule: not beside the concession's own lines, which phones download.
 */

/** One match's card as a Nassau reads it. */
export interface CardOfAConcession {
  holes: HoleResult[];
  startHole: number;
  resultOnly: ResultOnly | null;
}
export type LateChange = { leg: "front" | "back"; margin: string } | { leg: "level" };

/** What a save over a standing concession changed, `gave` being the side that conceded. Nothing where the card is a result typed. */
export function lateChanges(was: CardOfAConcession, now: CardOfAConcession, gave: "A" | "B"): LateChange[] {
  // A Final result's holes are a margin written out, and nobody sent them as scores.
  if (now.resultOnly !== null) return [];
  const legs = (card: CardOfAConcession) => playNassau(card.holes, card.startHole, card.resultOnly).segments;
  const decided = (key: "front" | "back" | "overall", card: CardOfAConcession) => {
    const result = legs(card).find((s) => s.key === key)?.result;
    return result?.complete ? result : null;
  };
  const nines = (["front", "back"] as const).flatMap((leg): LateChange[] => {
    const won = decided(leg, now);
    return won?.winner === gave && decided(leg, was)?.winner !== gave ? [{ leg, margin: won.resultText.replace("UP", "up") }] : [];
  });
  const levelNow = decided("overall", now)?.winner === "H" && decided("overall", was)?.winner !== "H";
  return levelNow ? [...nines, { leg: "level" }] : nines;
}

/** Golf's words. `gave` is the side that conceded, by the name in `names`. */
export function lateChangeWords(change: LateChange, names: { a: string; b: string }, gave: "A" | "B"): string {
  const who = gave === "A" ? names.a : names.b;
  const did = change.leg === "level" ? "make the card level, so the eighteen is halved in a Nassau" : `give ${who} the ${change.leg} nine, ${change.margin}, and it counts in a Nassau`;
  return `${names.a} v ${names.b}: scores sent after ${who} conceded ${did}. If those holes were played after the concession, take them off the card.`;
}

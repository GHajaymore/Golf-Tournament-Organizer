/**
 * CLEARING A ROUND'S SCORES: what it says, before and after (GPL ruling on N4, 11 Dec 2026).
 *
 * Clearing a WHOLE round un-plays it for everybody who played it, whatever kind of card they kept: players' cards,
 * side cards and match results go in one press, with the round's frozen handicaps and every side's start. Clearing a
 * SELECTION keeps the freeze and the starts; a side that keeps one card, or plays one match, is cleared as a unit.
 * Money is never touched. The server (`clearRoundScores`) and the panel (`ClearScores`) say it in these words, so the
 * confirm and the refusal cannot drift apart. "Side cards" everywhere, never "team cards".
 */

/**
 * A MATCH WITH NO RESULT, whole: no hole, no concession (Rule 3.2b makes one a result), nobody's confirmation or
 * attestation. What every clear of a match writes, so one of them cannot forget a half the other took away.
 */
export const noResult = (holes: number) => ({
  holes: JSON.stringify(new Array(holes).fill(null)),
  // What the result was goes with it, or the same holes tapped again would be read as the old cards' (domain/result-only.ts).
  resultOnly: "",
  // Nor does an entry kept under its scores come back after a clear (domain/entry-under.ts).
  under: "",
  forfeitedBy: "",
  // Who did not turn up went with the result it was recorded as (domain/absent-pair.ts).
  absentSide: "",
  scoreStatus: "pending",
  scoredAt: null,
  confirmedById: null,
  confirmedBy: "",
  attestedBy: "[]",
});

/** The marks of every score stored for each round, by its id: what a page hands its Clear scores (`services/scores-shown.ts`). */
export type ScoresShown = Readonly<Record<string, readonly string[]>>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The panel's paragraph: what goes, what stays. */
export const CLEAR_SCORES_EXPLAINED = {
  goes: "Removes every score in this round: players' cards, side cards and match results.",
  stays: "Entries, flights, sides, pairings and tee times are untouched",
  after: ", so the round can be scored again. Pots, side games and prizes stay as set up.",
} as const;

/**
 * Above the whole-round confirm, when the round holds side cards: how many of each go, and that the handicaps are
 * taken again from the first new card. Null when there is no side card (a medal of players' own cards says nothing
 * new). `inSides`: the round is played in sides, whose screen draws no player's own card. One typed for it all the same
 * goes with the rest, so it is said whenever there is one.
 */
export function sideCardsLine(sideCards: number, playerCards: number, inSides: boolean): string | null {
  if (sideCards <= 0) {
    if (!inSides || playerCards <= 0) return null;
    return `This clears ${plural(playerCards, "player card", "player cards")}, which this screen does not show. Handicaps for this round are released and will be taken again from the first new card.`;
  }
  return `This clears ${plural(sideCards, "side card", "side cards")} as well as ${plural(playerCards, "player card", "player cards")}. Handicaps for this round are released and will be taken again from the first new card.`;
}

/**
 * Above the confirm, whole round or ticked players, when a match being cleared holds a result entered before the scores
 * that went over it (`Match.under`): the screens of a round in sides do not draw it, and a clear ends it. Null when none does.
 */
export function resultsUnderLine(results: number): string | null {
  if (results <= 0) return null;
  return results === 1
    ? "This also removes 1 result entered before the scores now on its match."
    : `This also removes ${results} results entered before the scores now on their matches.`;
}

const staysAsDecided = (kept: number) =>
  kept === 1 ? "the league result the committee overturned stays as decided." : "the league results the committee overturned stay as decided.";

/**
 * Above the whole-round confirm, when the round settled league meetings (PE review of #1739, C3): a play-off result
 * goes with no undo, and a committee decision that overturned a result stays. Each half only when there is one; null
 * when there is neither.
 */
export function playoffsLine(playoffs: number, kept: number): string | null {
  const lines = [
    ...(playoffs > 0 ? [`This also removes ${plural(playoffs, "play-off result", "play-off results")}, settled on these scores.`] : []),
    ...(kept > 0 ? [`${plural(kept, "committee decision is", "committee decisions are")} kept: ${staysAsDecided(kept)}`] : []),
  ];
  return lines.length ? lines.join(" ") : null;
}

/**
 * In the confirm, when the tournament already holds recorded payments (T5): a clear never touches them. Null when there
 * are none, so the line is never said for nothing.
 */
export function paymentsLine(payments: number): string | null {
  if (payments <= 0) return null;
  return `${plural(payments, "payment already recorded stays", "payments already recorded stay")} recorded.`;
}

/** A side of a team round, as the selection's confirm needs it. `oneCard`: the side keeps ONE card (a shared ball). */
export interface ClearSide {
  id: string;
  name: string;
  memberIds: readonly string[];
  oneCard: boolean;
}

/** A team match of the round, by its two sides' ids. */
export interface ClearTeamMatch {
  a: string;
  b: string;
}

/**
 * Above the selection's confirm: each side that is cleared as a unit because somebody on it was ticked. A match is one
 * line for both sides ("A v B is one match"); a side keeping one card names the ticked player. Each said once.
 */
export function selectionLines(
  picked: readonly string[],
  nameOf: (playerId: string) => string,
  sides: readonly ClearSide[],
  matches: readonly ClearTeamMatch[],
): string[] {
  const ticked = new Set(picked);
  const touched = sides.filter((s) => s.memberIds.some((id) => ticked.has(id)));
  const byId = new Map(sides.map((s) => [s.id, s]));
  const lines: string[] = [];
  const inAMatch = new Set<string>();
  for (const m of matches) {
    if (!touched.some((s) => s.id === m.a || s.id === m.b)) continue;
    inAMatch.add(m.a);
    inAMatch.add(m.b);
    lines.push(`${byId.get(m.a)?.name ?? "Side"} v ${byId.get(m.b)?.name ?? "Side"} is one match, so both sides' cards are cleared.`);
  }
  for (const s of touched) {
    if (!s.oneCard || inAMatch.has(s.id)) continue;
    const who = s.memberIds.filter((id) => ticked.has(id)).map(nameOf);
    lines.push(`${s.name} keeps one card for the side, so clearing ${who.join(" and ")} clears the side's card.`);
  }
  return lines;
}

/** The done line. A league play-off result that went is named as one: it is not a card. */
export function clearedWords(cards: number, playoffs: number): string {
  const results = plural(playoffs, "play-off result", "play-off results");
  if (playoffs <= 0) return `Cleared ${plural(cards, "card", "cards")}.`;
  return cards > 0 ? `Cleared ${plural(cards, "card", "cards")} and ${results}.` : `Cleared ${results}.`;
}

/** Refused: a signed-off match in what is being cleared. Re-entering the holes does not bring back who signed it. */
export function signedOffRefusal(n: number): string {
  return n === 1
    ? "One match here has been signed off. Reopen it first: clearing a signed-off match would delete the result and the record of who signed it."
    : `${n} matches here have been signed off. Reopen them first: clearing a signed-off match would delete the result and the record of who signed it.`;
}

/**
 * Refused: a score in what is being cleared is not one the page was opened with (19 Dec 2026): saved or changed since, on this page
 * or another phone, or after a clear whose answer was lost. An open page's cards do not show it, so it is opened again (`ClearScores`).
 */
export const SCORES_CHANGED_SINCE =
  "Some scores here were saved or changed after this page was opened, so nothing was cleared. Open this page again, look at the scores, then clear them.";

/** Refused: the press names no scores at all, as a page opened before the app was updated sends. */
export const SCORES_NOT_NAMED = "This page cannot say which scores it showed you, so nothing was cleared. Reload it, look at the scores, then clear them.";

/** Refused: the round is marked finished (`Stage.closedAt`). */
export function finishedRefusal(round: string): string {
  return `${round} is marked finished. Unmark it on Rounds first, then clear it.`;
}

/**
 * Refused: a cut has been made out of this round (`cutsMadeAfter`, the one answer), so the next round's field stands on
 * these scores. The cut is undone by its own door, as the rounds rule says it (`domain/round-change.ts`).
 */
export function cutMadeRefusal(round: string): string {
  return `A cut has been made from ${round}, so its scores can't be cleared. Undo the cut first: untick “This round is finished” on ${round}.`;
}

/**
 * The audit line's tally, each kind named on its own: a team-only round leaves a line too (it left none when only
 * players' cards and matches were counted). A league play-off settled on the round's level result goes with its
 * scores and is named when one went; a committee decision that OVERTURNED a league result (`overrode`, with its
 * written reason) is a ruling, not a score: it is kept, and the line says how many were (PE review of #1739, C1).
 */
export function clearedTally(c: { playerCards: number; sideCards: number; matches: number; playoffs: number; kept: number }): string {
  return [
    plural(c.playerCards, "player card", "player cards"),
    plural(c.sideCards, "side card", "side cards"),
    plural(c.matches, "match", "matches"),
    ...(c.playoffs > 0 ? [plural(c.playoffs, "play-off result", "play-off results")] : []),
    ...(c.kept > 0 ? [`${plural(c.kept, "committee decision", "committee decisions")} kept`] : []),
  ].join(", ");
}

/**
 * Beside the done line, when a whole-round clear kept a committee decision that overturned a league result: it has
 * no undo and carries a written reason, so it stays, and the Organizer is told so. Null when none was kept.
 */
export function keptWords(kept: number): string | null {
  if (kept <= 0) return null;
  return `${plural(kept, "committee decision", "committee decisions")} kept: ${staysAsDecided(kept)}`;
}

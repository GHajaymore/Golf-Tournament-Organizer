import { DRAW_HAS_CHANGED } from "./bracket";

/**
 * A DISQUALIFIED QUALIFIER IN A PUBLISHED DRAW: WHAT THE COMMITTEE IS TOLD (G1 addendum; Golf Product Lead, 13 Dec 2026).
 *
 * The app cannot know WHY he was disqualified. For his qualifying card he has no score in that round (Rule 1.3c), so he
 * never qualified and the next player comes in. For anything after it he qualified fairly, and his opponent has a walkover.
 * So his disqualification moves nobody, both answers are said beside it, and closing the round again is the press that
 * says which. Advice, never a job: doing nothing is one of the two right answers.
 */
export interface DisqualifiedInDraw {
  playerId: string;
  said: string;
  /** The qualifying round to re-open, or to close again where it is open; null once a tie has a result: the draw stands. */
  round: { stageId: string; name: string; open: boolean } | null;
}

/** "A", "A and B", "A, B and C". */
const listed = (names: readonly string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** Who comes in, with its verb: named only where somebody is plainly next; "" where nobody is left to. */
function comesIn(next: readonly string[] | "level"): string {
  if (next === "level") return "the next qualifier comes in";
  return next.length === 0 ? "" : `${listed(next)} ${next.length === 1 ? "comes" : "come"} in`;
}

export function disqualifiedInDrawWords(f: {
  name: string;
  /** His opponent; "" where that place is not decided yet; null where the opponent has left the field too. */
  opponent: string | null;
  tiePlayed: boolean;
  round: { name: string; open: boolean };
  /** Who would be in the draw made without him and is not in it now, or "level" where two are level for the place. */
  next: readonly string[] | "level";
}): string {
  const walkover = f.opponent === null ? "his tie is the Committee's to decide" : `${f.opponent || "his next opponent"} has a walkover`;
  if (f.tiePlayed) return `${f.name} is still in the draw. A tie has been played, so the draw stands and ${walkover}. Record it on the Bracket.`;
  const again = comesIn(f.next) ? `${comesIn(f.next)} and the draw is made again` : "the draw is made again without him";
  if (f.round.open) return `${f.name} is still in the draw. ${f.round.name} is open: when you close it, ${again}.`;
  return (
    `${f.name} is still in the draw, and the draw has not changed. If he was disqualified for his card in ${f.round.name}, ` +
    `reopen ${f.round.name} and close it again: ${again}. If it was for anything else, leave it: ${walkover}.`
  );
}

/** The close that made the draw again without him: who is in it now and was not, and who is out of it. */
export function drawnWithoutWords(cameIn: readonly string[], out: readonly string[]): string {
  const change = cameIn.length === 0 ? `${listed(out)} ${out.length === 1 ? "is" : "are"} out of it` : `${listed(cameIn)} ${cameIn.length === 1 ? "is" : "are"} in for ${listed(out)}`;
  return `${DRAW_HAS_CHANGED}: ${change}. Look at the Bracket and tell the players.`;
}

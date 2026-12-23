/**
 * A SCORE THAT REACHES A ROUND THE SWEEP ALREADY DELETED (Golf Product Lead, 22 Dec 2026, question 3).
 *
 * With a casual round's day running from its last score (P2), the sweep only takes a round after a whole day in which
 * no score reached the club, so this is a phone that stayed offline or asleep for over a day. The club does NOT bring
 * the round back and keeps nothing on the server: an orphan score would break the free plan's deletion promise to every
 * other player in the group, and has no round, course or players to hang on. The PHONE keeps it, shown, until the
 * person presses Done, and is told the truth. A plain refusal the phone understands as FINAL: never a thrown error,
 * never "Not saved, try again", never retried.
 *
 * ONE set of words and one test of an answer, read by the server's doors (the answer), the card queue (which stops
 * retrying) and the pad (which says it). No "@/" import here: a browser test reads it too.
 */

/** The score pad's heading. */
export const ROUND_DELETED_HEADING = "This round was deleted.";

/** The score pad's line, and the server's answer to a save for a round that is gone. */
export const ROUND_DELETED_LINE =
  "Nobody had scored on it for a day, so it was removed before this score arrived. Nothing was saved. Your scores stay on this phone until you press Done.";

/**
 * Whether a server's refusal is "this round was deleted". By the words, because a server action's answer reaches a
 * phone's queue as the reason it carries (`throw new Error(res.error)` in each card's send) and the words are the one
 * thing every door already sends.
 */
export function isRoundGoneAnswer(message: string | null | undefined): boolean {
  return (message ?? "").trim() === ROUND_DELETED_LINE;
}

/**
 * Where the phone keeps a deleted round's card until Done: the names and pars to draw it, and the scores typed (a
 * card queue that cannot say them keeps the round's mark alone, and the card says the words without the tiles). Keyed by the round (`stageId`), so Done can take every copy the phone holds of that round with it
 * (`ownsTheRound`): each store the cards use names the round in its key.
 */
export const GONE_ROUND_PREFIX = "tourneyhq:gone-round:";
export const goneRoundKey = (stageId: string): string => `${GONE_ROUND_PREFIX}${stageId}`;

/** Said by a card that has just been answered "this round was deleted", so the card that says it finds it at once. */
export const ROUND_GONE_EVENT = "tourneyhq:round-gone";

export interface GoneRound {
  stageId: string;
  /** The players on the card, in card order, with what this phone holds for each hole (null: nothing typed). */
  players: Array<{ name: string; scores: Array<number | null> }>;
  /** The par of each hole, where the card knew it. */
  pars: Array<number | null>;
  /** The number of the card's first hole (10 for a back nine). */
  firstHole: number;
}

/** A stored copy read back, or null for one that is not this shape (an older page, a damaged store). */
export function readGoneRound(raw: string | null): GoneRound | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<GoneRound> | null;
    if (!v || typeof v.stageId !== "string" || !v.stageId || !Array.isArray(v.players) || !Array.isArray(v.pars)) return null;
    const players = v.players
      .filter((p): p is GoneRound["players"][number] => !!p && typeof p.name === "string" && Array.isArray(p.scores))
      .map((p) => ({ name: p.name, scores: p.scores.map((s) => (typeof s === "number" && Number.isFinite(s) ? s : null)) }));
    const firstHole = typeof v.firstHole === "number" && Number.isInteger(v.firstHole) && v.firstHole > 0 ? v.firstHole : 1;
    return { stageId: v.stageId, players, pars: v.pars.map((p) => (typeof p === "number" && Number.isFinite(p) ? p : null)), firstHole };
  } catch {
    return null;
  }
}

/**
 * Whether a stored key is one of this round's copies on the phone — the queue's, the typed card's, the kept round's.
 * A round's id is a long generated one; a short stand-in ("play", "") names no round and takes nothing.
 */
export function ownsTheRound(key: string, stageId: string): boolean {
  return stageId.length >= 8 && key.includes(stageId);
}

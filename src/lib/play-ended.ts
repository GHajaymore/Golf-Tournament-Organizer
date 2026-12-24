import "server-only";
import { resolvePlay } from "./play-auth";

/** To a player who has withdrawn or been disqualified since they opened their card with the round's code. */
export const NOT_IN_THIS_ROUND = "You're not in this round any more. Ask the organizer.";

const EXPIRED = "Your session expired. Enter the round code again.";

/**
 * WHY A PLAY PRESS FOUND NO SESSION, and what to do next. Entering the code again helps somebody whose twelve hours are up
 * and never somebody who has left the field, so the two are not told the same thing. Asked only once `getPlaySession` has
 * said no. It decides nothing: anything it cannot read is the ordinary answer.
 */
export async function playEndedWords(): Promise<string> {
  try {
    const answer = await resolvePlay();
    return answer.session === null && answer.leftTheField ? NOT_IN_THIS_ROUND : EXPIRED;
  } catch {
    return EXPIRED;
  }
}

/** The same answer as a match card's save gives it, with its mark (`RefusalMarks`). */
export async function playEnded(): Promise<{ error: string; wait?: "code" }> {
  const error = await playEndedWords();
  // Only a session that ran out is mended by the code: a match card waits on the phone for that, and for nothing else.
  return error === EXPIRED ? { error, wait: "code" } : { error };
}

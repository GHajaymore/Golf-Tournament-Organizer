import type { DrawSetting } from "./bracket";

/**
 * CHANGING WHO GOES THROUGH TO A KNOCKOUT, IN WORDS (rulings, 20 Dec 2026): the one wording for Top N overall, Top N of each
 * flight, and the choice between them. What the draw itself answered is `drawAskedWords` and the sentences beside it.
 */

/** Once a tie has a result the draw is played, and a new number would leave the two saying different things. */
export const WHO_GOES_THROUGH_REFUSAL = "This knockout has results, so who goes through was not changed. Clear the results on the Bracket first.";

/** Flights the Organizer divided are never thrown away by a number. `place` is the screen its Start again is on. */
export function flightsStayWords(place: "teeTimes" | "bracket"): string {
  const screen = place === "teeTimes" ? "Tee times & draw" : "the Bracket";
  return `The flights stay as they were divided, so the new number is not used yet. To use it, the Organizer presses Start again on ${screen} and divides the field again.`;
}

/** The same on the record, which tells nobody what to press. */
export const FLIGHTS_STAY_RECORD = "The flights stay as they were divided.";

const settingWords = (s: DrawSetting): string => (s.by === "overall" ? `the top ${s.top} overall` : `the top ${s.top} of each flight`);

/** The record's line: what is taken now and what it was, the old number alone where the kind has not changed. */
export function whoGoesThroughRecord(now: DrawSetting, was: DrawSetting): string {
  return `The knockout now takes ${settingWords(now)}. It was ${now.by === was.by ? `the top ${was.top}` : settingWords(was)}.`;
}

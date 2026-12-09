import { keepsASeason } from "./league-of";

/**
 * IS THIS ROUND A COMPETITION IN ITS OWN RIGHT, OR A LEG OF A TOTAL? (FC1, the Golf Pro's ruling of 8 Dec 2026.)
 *
 * The one question that decides how a round's winner line breaks a tie:
 *
 *  - A competition in its own right has a result of its own: a one-round event, a league or series week, a
 *    stroke round on a day whose rounds are not added together. Its tie is decided by the Terms of the
 *    Competition (Committee Procedures 5A(6)), which here is the board's countback, so the line names the
 *    players the board places 1st and no one else (Ruling 1).
 *  - A LEG is a round whose score the board adds to another round's to make one total (a 36-hole medal). The
 *    Rules give a leg no winner (Rule 3.3a: the winner completes ALL rounds in the fewest strokes), so there is
 *    nothing to break: a level pair is shared, the countback unasked (Ruling 2).
 *
 * Read from FACTS, never the kind word (`playKind` is copy only):
 *  - `summedIds`: the rounds the board adds together (`EventState.strokeRounds`). A round outside them, or the
 *    only one in them, is added to nothing.
 *  - a SEASON: the Committee said each round stands alone (`Event.standingsOver` is "season"), or the event keeps a
 *    league table or a weekly sign-up (`keepsASeason`, which may never be "one competition"). A league week is
 *    its own competition however the season table adds the weeks up, as the week sheet already counts it back.
 *
 * "" (never asked) with several rounds added together is a medal of legs: what the board has always done.
 */
export function roundStandsAlone(
  roundId: string,
  summedIds: readonly string[],
  event: { standingsOver: string; leaguePoints: string; attendanceMode: string },
): boolean {
  if (event.standingsOver === "season" || keepsASeason(event)) return true;
  if (!summedIds.includes(roundId)) return true;
  return summedIds.length < 2;
}

/**
 * WHO THE COUNTBACK PLACES FIRST among cards level on the round's score: every card that no other card beats on
 * the board's own countback (`countbackCompare`, passed in, never copied). Negative `countback(a, b)` means `a`
 * ranks ahead, as the board reads it.
 *
 * Asked as "unbeaten" rather than "first after a sort", so the answer cannot depend on the order the cards were
 * listed in (Ruling 3: a tie the countback cannot break is shared, never settled by name, entry or list order).
 * Where the countback is a total order, which it is between finished cards, this is exactly the board's 1st.
 */
export function firstOnCountback<T>(level: readonly T[], countback: (a: T, b: T) => number): T[] {
  return level.filter((x) => !level.some((y) => y !== x && countback(y, x) < 0));
}

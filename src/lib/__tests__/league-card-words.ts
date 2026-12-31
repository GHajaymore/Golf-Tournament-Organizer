/**
 * WHAT A SAVE SAYS OF A LEAGUE WEEK THAT IS NOT DRAWN, OF A PAIR WITH NO MATCH IN IT, AND OF OLDER SCORES IN THE WAY, as the UX Writer
 * signed them (29 and 30 Dec 2026). Typed here from the signed page and never read off the app, so a word that moves in the app moves
 * nothing here. For the rows of "one side, one card": `a-league-card-waits-for-its-draw.audit.test.ts` and
 * `a-week-not-drawn-says-so.test.ts`.
 *
 * `week` is the round as its own league counts it: "Week 3".
 */
export const NOT_DRAWN_SAVE = {
  staff: (week: string) => `${week} has not been drawn, so these scores were not saved. Write them down, draw ${week}, then enter them on the match.`,
  player: (week: string) => `${week} has not been drawn, so these scores were not saved. Write them on paper, and ask the organizer to draw ${week}.`,
};
/** The side is in a match, and the save names none: the page is from before the draw. Staff and player alike. */
export const DRAWN_SINCE = (week: string) =>
  `${week} has been drawn since you opened this page, so these scores were not saved. Write them down, open this page again, and enter them on the match if they are not there.`;
/** Nobody was put up against the pair, or it is one more than its club was asked for. */
export const NO_MATCH_IN_IT = {
  staff: (pair: string, week: string) => `${pair} has no match in ${week}, so these scores were not saved.`,
  player: (pair: string, week: string) => `${pair} has no match in ${week}, so these scores were not saved. Keep them on paper, and ask the organizer.`,
};
/**
 * A save on a match while a pair in it has scores in the week that are not on it. Signed by the UX Writer, 30 Dec 2026.
 * `list`: every such card, "zz-Ann, 4 5 – 4; zz-Bo, 5 picked up 4", the match's side A first and partners in their order.
 */
export const OTHER_SCORES_SAVE = {
  staff: (week: string, list: string) =>
    `These scores were not saved, because of other scores in ${week} that are not on this match: ${list}. Write those down, and any scores on this match too. Then an organizer opens Clear scores on Score entry, ticks each player named here, and clears them. After that, enter the right scores.`,
  player: (week: string, list: string) =>
    `These scores were not saved, because of other scores in ${week} that are not on this match: ${list}. Write down what you entered, and show the organizer this message.`,
};

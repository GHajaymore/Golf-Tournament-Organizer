/**
 * WHAT IS HELD FOR LATER (29 Dec 2026): scores from a file, and a club league's play-offs. Built and kept, and offered to nobody until
 * its constant here says so. Whether a door is shut for this request is asked of `src/lib/held-doors.ts`, never of these.
 *
 * Pure: the two constants, typed `boolean` so nothing behind them reads as unreachable, and what a refused press is told.
 */
export const SCORE_FILES_HELD: boolean = true;
export const LEAGUE_PLAYOFFS_HELD: boolean = true;

/** A file of scores, at either action that takes one. */
export const SCORE_FILE_REFUSAL =
  "Nothing was saved. Scores go in on Score entry, card by card: type them, or let players keep their own on a phone.";
/** A play-off size, in a league with none. */
export const LEAGUE_PLAYOFF_REFUSAL = "Nothing was saved. This league is decided by its table. For a final, make a tournament of its own.";
/** Another size, in a league that already holds one. */
export const LEAGUE_OTHER_SIZE_REFUSAL = "Nothing was saved. Leave the play-offs as they are, or choose No play-offs.";
/** "No play-offs", once a play-off week has a match. */
export const LEAGUE_PLAYOFFS_DRAWN_REFUSAL = "Nothing was saved. The play-offs are drawn, so they stay as they are.";
/** Beside the play-offs a league already holds. */
export const LEAGUE_PLAYOFFS_STAY = "Your play-offs stay. You can take them off until they are drawn.";

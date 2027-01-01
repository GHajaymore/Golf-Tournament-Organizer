/**
 * THE TWO SENTENCES CHECK CARDS & CLOSE SAYS OF A PLAYER WITH NO CARD (R12), for the page and the card alike. Nothing here writes:
 * "No card returned" is what closing the round MEANS for him (`missedAClosedRound`), and "Withdrew" is the withdrawal that already exists
 * (`removeSignup`, which after launch keeps the player, so the sheet lists WD).
 */

/** What Withdrew does, said before it is pressed: event-wide, kept on the sheet, and undone by Put back. */
export const WITHDREW_WORDS =
  "Withdrew is for a player who has left or will not play again: it takes them out of the rest of the event as well and lists them WD on the results sheet (DNS if they never began). A player who only missed this round and plays the next is No card returned. Put back, on Players, undoes it.";

/** Said under the list: somebody away for the week is not a missing card, and the filter that leaves them out is named. */
export const MARKED_OUT_WORDS = "Somebody who is away only this week is marked out for the week on Players, and is not listed here.";

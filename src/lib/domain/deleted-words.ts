/**
 * WHAT DELETING AN EVENT SAYS, AND WHERE IT LANDS (the Golf Product Lead, 11 Dec 2026).
 *
 * The secretary pressed a bin on a list, so they expect that list with one row fewer. They stay on the Events list (`/tournaments`), never
 * on another event's Home with its live buttons (how the wrong event gets edited), and one line at the top says what went, once.
 *
 * The line travels in a short-lived cookie (`DELETED_COOKIE`), never the address: the event's name is not put in a URL. The page that
 * draws it (`DeletedNotice`) clears the cookie, so the next visit does not say it again.
 *
 * Pure: no directive, no clock, no I/O.
 */

/** The cookie the delete leaves for the next screen. Not httpOnly: the notice clears it in the browser once it has said it. */
export const DELETED_COOKIE = "thq-deleted";

/** Where a delete lands when other events remain: the list, with nothing in the address. */
export const AFTER_DELETE = "/tournaments";

/** How long the line waits for a screen to say it, in seconds. */
export const DELETED_LINE_LIFETIME = 120;

/**
 * THE EVENT THIS BROWSER HAD OPEN WAS DELETED SOMEWHERE ELSE (12 Dec 2026, the break hunt): another device, another organizer, the free
 * plan's sweep. A bookmark to its details opened another event's details with no word. Every screen of one event now lands on the list
 * with this line instead, and the person picks; the name went with the event, so it is not said.
 */
export const OPEN_EVENT_DELETED_LINE = "The event you had open has been deleted. Pick the one you want below.";

const quoted = (name: string) => `“${name.trim() || "Untitled"}”`;

export function deletedLine(input: {
  /** The event's name, as it was. */
  name: string;
  /** Its players, as the list counted them. */
  players: number;
  /** The event they are now in, when the one they were in was deleted and another remains. Empty otherwise. */
  movedTo: string;
  /** No event is left to land on: the first-tournament screen says it. */
  noneLeft: boolean;
}): string {
  const { name, players, movedTo, noneLeft } = input;
  const gone = players > 0 ? `${quoted(name)} was deleted, with its ${players} ${players === 1 ? "player" : "players"} and every score.` : `${quoted(name)} was deleted.`;
  if (noneLeft) return `${gone} Create a tournament to carry on.`;
  return movedTo ? `${gone} You are now in ${quoted(movedTo)}.` : gone;
}

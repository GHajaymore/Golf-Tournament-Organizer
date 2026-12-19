/**
 * A BOX SHOWS WHAT IS STORED, OR ITS ROW SAYS IT IS NOT SAVED (19 Dec 2026).
 *
 * For a box that saves when it is left. "Nothing changed, so send nothing" was decided by comparing what was typed with the
 * figure on the screen, and that figure is the club's only when nothing has been sent since the screen was drawn. So what was
 * sent, and how it was answered, is kept per row, and each thing that can happen to a row is one function here. Nothing here
 * knows React, a figure's words or an action: `useTypedBoxes` is the one caller a screen uses.
 *
 * The saves of one row are answered in the order they were sent (`useSaveQueue` sends them one at a time).
 */
export interface TypedBox<V> {
  /** Sent and not answered yet, the oldest first. */
  readonly onWay: readonly V[];
  /** The last one the club said yes to, until the screen shows it. `over` is what the screen showed when the yes came. */
  readonly held?: { readonly value: V; readonly over: V };
  /**
   * The last one that is not known to be stored, and the words that say so. `unsure`: an answer was lost, so the club may hold
   * it or not, and only a yes settles that.
   */
  readonly notSaved?: { readonly value: V; readonly words: string; readonly unsure: boolean };
}

export const NOTHING_SENT: TypedBox<never> = { onWay: [] };

/** A save that failed in a way nobody can read: the club may hold it or not. */
export const MAY_NOT_HAVE_SAVED = "That may not have saved. Leave the box again to send it.";

/** What every box of the row shows: the last one typed and sent, else what the club last said yes to, else the stored one. */
export function boxShows<V>(box: TypedBox<V>, stored: V): V {
  if (box.onWay.length > 0) return box.onWay[box.onWay.length - 1];
  if (box.notSaved) return box.notSaved.value;
  return box.held ? box.held.value : stored;
}

/** The words beside the box, or null. While a later one is on its way that one's answer decides, and the row says "Saving…". */
export function notSavedWords<V>(box: TypedBox<V>): string | null {
  return box.onWay.length === 0 && box.notSaved ? box.notSaved.words : null;
}

/**
 * The box was left with `typed` in it, and `stored` is what its screen says the club holds. `send`: it has to be sent.
 * It is left unsent only when the club is KNOWN to hold it (or will, once the last one on its way lands). Sent once too often
 * costs nothing; not sent leaves a box showing what nobody stored.
 */
export function boxLeft<V>(box: TypedBox<V>, typed: V, stored: V): { box: TypedBox<V>; send: boolean } {
  const sent = { box: { ...box, onWay: [...box.onWay, typed] }, send: true };
  if (box.onWay.length > 0) return typed === box.onWay[box.onWay.length - 1] ? { box, send: false } : sent;
  if (box.notSaved?.unsure) return sent;
  if (typed !== stored || (box.held && typed !== box.held.value)) return sent;
  return { box: withoutWords(box), send: false }; // the box shows what is stored again, so a refusal has nothing left to say
}

/** The box was left with something it does not take, so it goes back to `shows`. What is not known to be stored stays said. */
export function boxPutBack<V>(box: TypedBox<V>, stored: V): { box: TypedBox<V>; shows: V } {
  const next = box.onWay.length > 0 || box.notSaved?.unsure ? box : withoutWords(box);
  return { box: next, shows: boxShows(next, stored) };
}

/** The club said yes to the oldest one on its way. `shown` is what the screen says is stored at that moment. */
export function answeredYes<V>(box: TypedBox<V>, shown: V): TypedBox<V> {
  const [value, ...onWay] = box.onWay;
  return { onWay, held: { value, over: shown } };
}

/** The club said no to it, so what it holds has not changed. After a lost answer what it holds is still not known. */
export function answeredNo<V>(box: TypedBox<V>, words: string): TypedBox<V> {
  const [value, ...onWay] = box.onWay;
  return { ...box, onWay, notSaved: { value, words, unsure: box.notSaved?.unsure ?? false } };
}

/** Its answer never came, or could not be read: the club may hold it or not, and what it held before proves nothing now. */
export function answerLost<V>(box: TypedBox<V>, words: string): TypedBox<V> {
  const [value, ...onWay] = box.onWay;
  return { onWay, notSaved: { value, words, unsure: true } };
}

/**
 * A screen is UP that says `stored` (up, not only drawn: React can draw one and put it up later, and the box still on the page is
 * then compared with the old figure). What the club said yes to is let go once the screen shows it, or shows something newer.
 * An unsure row is never settled by a screen: it may have been drawn before the save whose answer was lost.
 */
export function screenIsUp<V>(box: TypedBox<V>, stored: V): TypedBox<V> {
  if (!box.held || box.onWay.length > 0) return box;
  if (stored !== box.held.value && stored === box.held.over) return box;
  return box.notSaved ? { onWay: box.onWay, notSaved: box.notSaved } : NOTHING_SENT;
}

/**
 * The row is not on the screen any more. What the club said yes to was shown over a figure that has gone with it, so it says
 * nothing if the row comes back. What was NOT stored is still not stored.
 */
export function rowGone<V>(box: TypedBox<V>): TypedBox<V> {
  return box.held ? { onWay: box.onWay, ...(box.notSaved ? { notSaved: box.notSaved } : {}) } : box;
}

/** The words have been read and answered: nothing is left to say. */
export function withoutWords<V>(box: TypedBox<V>): TypedBox<V> {
  return box.notSaved ? { onWay: box.onWay, ...(box.held ? { held: box.held } : {}) } : box;
}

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

/**
 * The box was left and NOTHING WAS TYPED in it since it was last settled (told by the input event, never by comparing: the
 * Golf Product Lead's ruling of 22 Dec 2026, Q1 and Q3). Only what a person typed travels, so it is never sent, unless what it
 * holds is a press still to be answered or settled (on its way, refused, or an answer lost), which `boxLeft` decides as before.
 * `changed`: the box still holds a figure the screen has moved on from (another screen saved it), so it is to show `changed`,
 * and its line says so (Q4).
 */
export function boxLeftUntouched<V>(box: TypedBox<V>, inBox: V, stored: V): { box: TypedBox<V>; send: boolean; changed?: V } {
  if (box.onWay.length > 0 || box.notSaved) return boxLeft(box, inBox, stored);
  const shows = boxShows(box, stored);
  return inBox === shows ? { box, send: false } : { box, send: false, changed: shows };
}

/**
 * The club said no to the oldest one on its way because what it holds is no longer the figure the person saw (rule 2). `now` is
 * what it holds, so the box shows that (a box never shows an unsaved figure once left), until a screen that shows it, or a newer
 * one, is up. `shown` is what the screen says is stored at that moment. Nothing of it is "not saved": the refusal's own line says it.
 */
export function answeredChanged<V>(box: TypedBox<V>, now: V, shown: V): TypedBox<V> {
  const [, ...onWay] = box.onWay;
  return { onWay, held: { value: now, over: shown } };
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

/*
 * A FORM WITH A SAVE BUTTON (19 Dec 2026): the same rule for each fact of the form, asked when Save is pressed. `useStoredFacts` is the
 * one caller. What is typed is the form's own until then, so a form is started from what the club is known to hold.
 */

/** What the club is known to hold: what it last said yes to, else what the screen says. */
export function boxKnown<V>(box: TypedBox<V>, stored: V): V {
  return box.held ? box.held.value : stored;
}

/** An answer was lost, and no yes has come since: what the club holds is not known. */
export function boxUnsure<V>(box: TypedBox<V>): boolean {
  return box.onWay.length === 0 && (box.notSaved?.unsure ?? false);
}

/**
 * Has a form still to send `typed`? Not when the club is KNOWN to hold it: what it just said yes to is stored, though the screen still
 * shows the figure before it, so the form says Saved and does not offer the same thing again.
 */
export function boxOwes<V>(box: TypedBox<V>, typed: V, stored: V): boolean {
  return box.onWay.length > 0 || (box.notSaved?.unsure ?? false) || typed !== boxKnown(box, stored);
}
/** The same failure under a Save button: the club may hold it or not. */
export const FORM_MAY_NOT_HAVE_SAVED = "That may not have saved. Press Save to send it again.";
/** Of a press that saves at once ("Use the standard"): there is no Save to press again. */
export const PRESS_MAY_NOT_HAVE_SAVED = "That may not have saved. Press it again to send it.";
/** Where the form was left after that, and the answer it was about is read again. */
export const LEFT_UNSURE = "Your last change may not have saved. Save it again.";
/** The same, where the screen does not show what that answer was: nothing is chosen for the person, so it is asked again. */
export const CHOOSE_AGAIN = "Your last answer may not have saved. Choose again, then press Save.";
/** A yes came for what was sent, and the form has been changed since. */
export const STILL_TO_SAVE = "What you changed while it was saving is not saved yet.";

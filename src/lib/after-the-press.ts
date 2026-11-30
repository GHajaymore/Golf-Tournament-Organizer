/**
 * A REFUSAL SAID ON BLUR WAITS FOR THE PRESS TO FINISH (B165).
 *
 * A box that refuses what was typed when it is LEFT draws its refusal at the moment of leaving. When the
 * organizer leaves it by pressing a button, that moment is the button's mousedown: the refusal line is drawn
 * (and `bringIntoView` scrolls it into view), the page moves, and the button is no longer under the pointer
 * at mouseup, so the press is lost without a word. A reserved line would not help the scroll, and a line
 * reserved on every row would take a screen of space.
 *
 * So the blur handler says its refusal through `saidAfterPress(() => setRefused(...))`: with no pointer
 * down it runs at once (a Tab key, a tap away); with one down it runs after the press has been delivered
 * (pointerup, then a task later, once `click` has fired). The refusal is still said where the press was,
 * still `role="alert"`; it simply arrives after the press it must not eat.
 */

let pointerDown = false;
const waiting: Array<() => void> = [];

function release() {
  pointerDown = false;
  if (waiting.length === 0) return;
  // A task later: `click` follows `pointerup` in the same task, and the redraw must come after it.
  setTimeout(() => {
    if (pointerDown) return;
    for (const run of waiting.splice(0)) run();
  }, 0);
}

if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => { pointerDown = true; }, true);
  document.addEventListener("pointerup", release, true);
  document.addEventListener("pointercancel", release, true);
}

/** Run `say` now, or once the pointer that is down has been released and its click delivered. */
export function saidAfterPress(say: () => void): void {
  if (!pointerDown) {
    say();
    return;
  }
  waiting.push(say);
}

/**
 * A REFUSAL SAID ON BLUR WAITS FOR THE PRESS TO FINISH (B165).
 *
 * A box that refuses what was typed when it is LEFT draws its refusal at the moment of leaving. When the
 * organizer leaves it by pressing a button, that moment is the button's mousedown: the refusal line is drawn
 * (and `bringIntoView` scrolls it in), the page moves, and the button is no longer under the pointer at
 * mouseup, so the press is lost without a word.
 *
 * So the blur handler says its refusal through `saidAfterPress(() => setRefused(...))`: with no press under
 * way it runs at once (a Tab key, a click on nothing); with one under way it runs after the press has been
 * delivered, one task after mouseup, once `click` has fired.
 *
 * A PRESS IS TWO SEQUENCES, NOT ONE. A mouse sends pointerdown, mousedown (the blur), pointerup, mouseup, click.
 * A FINGER sends pointerdown, pointerup, and only THEN the compatibility mousedown (the blur), mouseup, click:
 * by the time focus leaves the box the pointer is already up. So the hold starts on pointerdown OR mousedown and
 * a touch pointerup does not end it; the mouseup that follows does (pointercancel ends a scroll or a long press).
 *
 * A REFUSAL IS NEVER STUCK OR LEFT UNSAID. A press can start and never finish where this page can see it (a
 * select's popup, a context menu, a drag, a switch of window). So the hold also ends, and the queue is said, on
 * keydown, window blur, visibilitychange, dragend, contextmenu, and at a ceiling of `CEILING_MS` after the last
 * press began.
 */

export const CEILING_MS = 1200;

let pressing = false;
let ceiling: ReturnType<typeof setTimeout> | undefined;
const waiting: Array<() => void> = [];

/** The press is over (or given up on): say everything held. */
function flush() {
  pressing = false;
  if (ceiling !== undefined) clearTimeout(ceiling);
  ceiling = undefined;
  for (const run of waiting.splice(0)) run();
}

function begin() {
  pressing = true;
  if (ceiling !== undefined) clearTimeout(ceiling);
  ceiling = setTimeout(flush, CEILING_MS);
}

/** One task later: `click` follows `mouseup` in the same task, and the redraw must come after it. */
function endSoon() {
  setTimeout(() => {
    if (pressing) flush();
  }, 0);
}

if (typeof document !== "undefined") {
  const on = (target: EventTarget, type: string, fn: (e: Event) => void) => target.addEventListener(type, fn, true);
  on(document, "pointerdown", begin);
  on(document, "mousedown", begin);
  // A finger's pointerup comes BEFORE the mousedown that blurs the box: it must not end the hold.
  on(document, "pointerup", (e) => {
    if ((e as PointerEvent).pointerType !== "touch") endSoon();
  });
  on(document, "mouseup", endSoon);
  on(document, "pointercancel", flush);
  for (const type of ["keydown", "visibilitychange", "dragend", "contextmenu"]) on(document, type, flush);
  // THE WINDOW's blur only. A capture listener here would hear EVERY element's blur (focus events do not bubble but
  // do capture): the box's own blur, the very one being held, ended the hold (CI run 46343971443, prizes.spec.ts:188).
  if (typeof window !== "undefined") {
    window.addEventListener("blur", (e) => {
      if (e.target === window) flush();
    });
  }
}

/** Run `say` now, or once the press that is under way has been delivered. */
export function saidAfterPress(say: () => void): void {
  if (!pressing) {
    say();
    return;
  }
  waiting.push(say);
}

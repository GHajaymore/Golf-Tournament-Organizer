/**
 * A REFUSAL IS SAID WHERE THE PRESS WAS — brought into view when it appears, and kept
 * there while the page settles.
 *
 * Used as a ref: `<p role="alert" ref={bringIntoView}>`. It scrolls the least it can
 * (`block: "nearest"`), so a refusal already on the screen does not move anything.
 *
 * ONE FUNCTION, DECLARED ONCE, ON PURPOSE. Written inline — `ref={(el) =>
 * el?.scrollIntoView(...)}` — the ref is a new function on every render, and React
 * calls it again each time: while a refusal stayed up, every keystroke anywhere on
 * the screen scrolled the page back to it, so somebody who had scrolled away to fix
 * the field it named was pulled back down as they typed. A function with one
 * identity is called when the element appears and not again (2026-10-21).
 * `bring-into-view.test.ts` refuses the inline form anywhere in `src`.
 *
 * AND KEPT IN VIEW WHILE THE PAGE SETTLES (J12, 2026-11-09; B177, 2026-12-01).
 * A press refused by a scoped lock draws the screen again (`useCaughtUp`): the
 * "Locked" banner arrives ABOVE the control a moment after the refusal was said
 * under it, and cards and images above can arrive late too. Further down a page the
 * browser holds the place (scroll anchoring); at the very top it does not, so the
 * layout's growth pushed a refusal that had been said in view to below the fold —
 * "Cut the field for Round 2" on Rounds & formats, pressed without scrolling,
 * answered with a sentence nobody could see (`locked-setup-refuses-in-words.spec.ts`,
 * CI run 42718807588: the page's scroll was 0 from the press to the failure).
 * So for `SETTLE_MS` after it appears, an IntersectionObserver answers a LAYOUT
 * SHIFT (the element moved down the page with nobody scrolling) by scrolling the
 * least once more. It never answers the PERSON's scroll: their own input ends the watch
 * first, so a report is never read as theirs by the element's place (B177-e). It stops on the person's own
 * input, on focus moving away from the refusal (`focusScopeLockBanner` takes the
 * press to the way out), after `SETTLE_MS`, and after `MOST_RETURNS` returns.
 *
 * WHEN THE REDRAW IS SLOWER THAN 1.2 s the banner takes focus the moment it is drawn and scrolls itself to
 * the top: `focusin` ends this watch before the observer reports, and the press ends at the banner, which
 * says why and holds the way on (measured: CI run 46791323375, redraw 1764 ms). That is intended; the
 * keeper answers shifts, never that move.
 */

/** How long after a refusal appears the page may still be catching up with the press (a lock's redraw, a card arriving). */
export const SETTLE_MS = 3000;
/** Never a tug of war: this many returns and it lets go. */
export const MOST_RETURNS = 4;
/** The person's own input: from then on the page is theirs. */
export const THE_PERSON_MOVES = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/**
 * THE SCROLL IS NEVER SMOOTH (B177-d, 2026-12-02). `html { scroll-behavior: smooth }` (globals.css) makes a bare
 * `scrollIntoView` an ANIMATION: `scrollY` has not moved when the call returns, and the observer's first report
 * comes mid-flight with the element not yet whole and its place on the page unchanged, which reads exactly like
 * "somebody scrolled" and ended the watch on the keeper's OWN scroll. Measured in the traces of CI run 46829198531
 * (`tournament-access.spec.ts:230`, 3 of 10 repeats): the refusal mounted while "Saving…" held the buttons on one
 * line, scrolled 22px to its bottom edge and stopped; the press then finished, "Cancel" wrapped to a second
 * line, the refusal fell about 40px below the fold and nothing was watching. `behavior: "instant"` is the one
 * value that overrides the page's own, so the keeper's scroll has landed before it listens.
 */
const INSTANT: ScrollIntoViewOptions = { block: "nearest", behavior: "instant" };
/**
 * FLUSH ON THE EDGE IS WHOLE (B177-d, second measurement: run 46832475155, 7 of 20 repeats still red WITH "instant"). A
 * refusal scrolled to the fold sits flush on it, and its bottom edge is a fraction of a pixel past it (a 13px line is
 * not a whole number of pixels, scrollY is): ratio 0.97, "not whole", place on the page unchanged, so the first
 * report read as "somebody scrolled" and ended the watch; and with one threshold at 1 a drop from 0.97 to 0 crosses
 * none, so the observer would not have reported it at all. Thresholds sit below 1 too.
 *
 * AND WHOLE IS COUNTED IN PIXELS, NOT AS A SHARE (B177-e2, measured on the phone: CI run 47486257621,
 * `tournament-access.spec.ts:338`). "Whole" was a ratio of 0.9, which is a fraction of a pixel for a one-line
 * refusal but a whole line of text for a tall one: on the phone the refusal wraps to two lines, sits mid-screen, and
 * grown by 240px it was about 280px tall with about 17px past the fold, ratio 0.94, so the keeper read it as whole and
 * left the end of the sentence out of view (the screencast's last frame: the refusal had not moved). On the desktop
 * the same growth left a one-line refusal at ratio 0.08 and it was returned, which is why only the phone was red.
 * Now more than `FLUSH_PX` of it outside the band is "not whole", whatever its height.
 */
export const FLUSH_PX = 1;
const THRESHOLDS = [0, 0.25, 0.5, 0.9, 1];

/** True when more than a fraction of a pixel of the element is outside the band it is watched in. */
export function cutOff(entry: Pick<IntersectionObserverEntry, "boundingClientRect" | "intersectionRect">): boolean {
  return entry.boundingClientRect.height - entry.intersectionRect.height > FLUSH_PX;
}

/**
 * THE BAND IS WHAT THE PERSON CAN SEE, THE SAME BAND THE KEEPER'S OWN SCROLL USES. The page keeps a strip clear with
 * `scroll-padding` (globals.css: the phone's fixed tab bar at the foot, 80px; the console's sticky band at the top),
 * and `scrollIntoView` honours it, but an IntersectionObserver on the window does not: a refusal whose last line sat
 * behind the tab bar was counted "in view". The observer's root is shrunk by the same padding, read when the watch
 * starts.
 */
export function visibleBand(): string {
  if (typeof getComputedStyle !== "function" || typeof document === "undefined" || !document.documentElement) return "0px 0px 0px 0px";
  const style = getComputedStyle(document.documentElement);
  const px = (v: string) => {
    const n = parseFloat(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  return `${-px(style.scrollPaddingTop)}px 0px ${-px(style.scrollPaddingBottom)}px 0px`;
}

export function bringIntoView(el: HTMLElement | null): void | (() => void) {
  if (!el) return;
  el.scrollIntoView(INSTANT);
  if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
  let returns = 0;
  const away = (e: FocusEvent) => {
    if (!(e.target instanceof Node && el.contains(e.target))) stop();
  };
  const io = new IntersectionObserver(
    ([entry]) => {
      if (!entry || !cutOff(entry)) return;
      // Place on the page unchanged and not whole: the page did not MOVE under it; it grew, or something that was not
      // the person scrolled it away (their wheel, touch, keys and pointer already ended this watch). The keeper
      // RETURNS on that, as on a shift; it never stops on it (B177-e).
      if (++returns > MOST_RETURNS) return stop();
      el.scrollIntoView(INSTANT); // bring it back, the least
    },
    { threshold: THRESHOLDS, rootMargin: visibleBand() },
  );
  // A GROWTH that crosses no threshold (a refusal flush on the edge at 0.99 that grows a line, to 0.93) is not reported
  // by the observer at all. Its size changing is: observing again asks the observer for a fresh report of where it is.
  const grows =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          io.unobserve(el);
          io.observe(el);
        });
  const timer = window.setTimeout(stop, SETTLE_MS);
  function stop() {
    io.disconnect();
    grows?.disconnect();
    window.clearTimeout(timer);
    for (const t of THE_PERSON_MOVES) window.removeEventListener(t, stop, true);
    document.removeEventListener("focusin", away, true);
  }
  io.observe(el);
  grows?.observe(el);
  for (const t of THE_PERSON_MOVES) window.addEventListener(t, stop, { capture: true, passive: true });
  document.addEventListener("focusin", away, true);
  return stop;
}

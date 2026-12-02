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
 * least once more. It never answers a scroll: if the element's place on the page is
 * unchanged, somebody scrolled and the page is theirs. It stops on the person's own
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
 * WHOLE IS 90%, NOT 100% (B177-d, second measurement: run 46832475155, 7 of 20 repeats still red WITH "instant"). A
 * refusal scrolled to the fold sits flush on it, and its bottom edge is a fraction of a pixel past it (a 13px line is
 * not a whole number of pixels, scrollY is): ratio 0.97, "not whole", place on the page unchanged, so the first
 * report read as "somebody scrolled" and ended the watch; and with one threshold at 1 a drop from 0.97 to 0 crosses
 * none, so the observer would not have reported it at all. Thresholds now sit below 1 too.
 */
const WHOLE = 0.9;

export function bringIntoView(el: HTMLElement | null): void | (() => void) {
  if (!el) return;
  const log = (...a: unknown[]) => console.info("[keeper]", Math.round(performance.now()), ...a);
  log("start", "top", el.getBoundingClientRect().top, "scrollY", window.scrollY, "h", el.getBoundingClientRect().height, "innerH", window.innerHeight);
  el.scrollIntoView(INSTANT);
  log("after first scroll", "top", el.getBoundingClientRect().top, "scrollY", window.scrollY);
  if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
  // Where it sits on the PAGE, not on the screen: a scroll changes the second, not the first.
  let onPage = el.getBoundingClientRect().top + window.scrollY;
  let returns = 0;
  const away = (e: FocusEvent) => {
    if (!(e.target instanceof Node && el.contains(e.target))) stop("focus-away: " + (document.activeElement ? document.activeElement.tagName + " " + (document.activeElement.textContent ?? "").slice(0, 30) : "none") + " target " + (e.target instanceof Element ? e.target.tagName : "?"));
  };
  const io = new IntersectionObserver(
    ([entry]) => {
      log("report", "ratio", entry?.intersectionRatio, "top", el.getBoundingClientRect().top, "scrollY", window.scrollY, "connected", el.isConnected);
      if (!entry || entry.intersectionRatio >= WHOLE) return;
      const now = el.getBoundingClientRect().top + window.scrollY;
      if (Math.abs(now - onPage) < 1) return stop("done: place on page unchanged (read as scrolled)"); // the page was SCROLLED (by anybody): leave it there
      if (++returns > MOST_RETURNS) return stop("cap");
      onPage = now;
      log("re-scroll", returns, "moved by", now - onPage);
      el.scrollIntoView(INSTANT); // the page MOVED under it: bring it back, the least
    },
    { threshold: [0, 0.25, 0.5, WHOLE, 1] },
  );
  const timer = window.setTimeout(() => stop("timer"), SETTLE_MS);
  function stop(reason: unknown = "input/cleanup") {
    log("stop", typeof reason === "string" ? reason : "input: " + (reason as Event)?.type);
    io.disconnect();
    window.clearTimeout(timer);
    for (const t of THE_PERSON_MOVES) window.removeEventListener(t, stop, true);
    document.removeEventListener("focusin", away, true);
  }
  io.observe(el);
  for (const t of THE_PERSON_MOVES) window.addEventListener(t, stop, { capture: true, passive: true });
  document.addEventListener("focusin", away, true);
  return stop;
}

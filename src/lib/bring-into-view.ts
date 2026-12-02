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
 * So for `SETTLE_MS` (10 s, the wait the banner itself is given) after it appears, an IntersectionObserver answers a LAYOUT
 * SHIFT (the element moved down the page with nobody scrolling) by scrolling the
 * least once more. It never answers a scroll: if the element's place on the page is
 * unchanged, somebody scrolled and the page is theirs. It stops on the person's own
 * input, on focus moving away from the refusal (`focusScopeLockBanner` takes the
 * press to the way out), after `SETTLE_MS`, and after `MOST_RETURNS` returns.
 */

/**
 * How long after a refusal appears the page may still be catching up with the press: as long as the lock
 * banner is waited for (`focusScopeLockBanner`, `waitMs` 10 s). The redraw is a network round trip (`router.refresh()`)
 * and on a slow connection or a loaded runner it lands seconds after the refusal; 3 s was shorter than that
 * (CI run 46791323375: banner drawn, refusal below the fold, the watch already over). The banner taking focus
 * (`focusin` away) ends the watch sooner in the case it exists for.
 */
export const SETTLE_MS = 10_000;
/** Never a tug of war: this many returns and it lets go. */
export const MOST_RETURNS = 4;
/** The person's own input: from then on the page is theirs. */
export const THE_PERSON_MOVES = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

export function bringIntoView(el: HTMLElement | null): void | (() => void) {
  if (!el) return;
  el.scrollIntoView({ block: "nearest" });
  if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
  // Where it sits on the PAGE, not on the screen: a scroll changes the second, not the first.
  let onPage = el.getBoundingClientRect().top + window.scrollY;
  let returns = 0;
  const away = (e: FocusEvent) => {
    if (!(e.target instanceof Node && el.contains(e.target))) stop();
  };
  const io = new IntersectionObserver(
    ([entry]) => {
      if (!entry || entry.intersectionRatio >= 1) return;
      const now = el.getBoundingClientRect().top + window.scrollY;
      if (Math.abs(now - onPage) < 1) return stop(); // the page was SCROLLED (by anybody): leave it there
      if (++returns > MOST_RETURNS) return stop();
      onPage = now;
      el.scrollIntoView({ block: "nearest" }); // the page MOVED under it: bring it back, the least
    },
    { threshold: [1] },
  );
  const timer = window.setTimeout(stop, SETTLE_MS);
  function stop() {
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

import type { Locator } from "@playwright/test";

/**
 * A REFUSAL IS IN VIEW ONCE THE PAGE HAS SETTLED, NOT ONLY AT THE FIRST INSTANT (B177-b).
 *
 * `toBeInViewport()` straight after the refusal is visible passes BEFORE the "Locked" banner has been
 * drawn above it, which is why the J12 fault (CI run 42718807588) and `tournament-access.spec.ts:230`
 * were seen once each instead of every run. Ask the question after the shift instead.
 *
 * `bringIntoView` (src/lib/bring-into-view.ts) is what keeps the answer yes. The banner's own
 * move to the way out (`focusScopeLockBanner`, 1.2 s after the answer) is the chosen end of a lock
 * press, so this reads the refusal BEFORE it: banner drawn, two animation frames, then the rect.
 */
export async function inViewOnceTheLockIsDrawn(
  refusal: Locator,
  bannerId = "scope-lock-banner",
  waitMs = 15_000,
): Promise<{ drawn: boolean; inView: boolean }> {
  return refusal.evaluate(
    (el, { id, ms }) =>
      new Promise<{ drawn: boolean; inView: boolean }>((resolve) => {
        const read = (drawn: boolean) => {
          // The keeper answers the shift from an IntersectionObserver callback, a frame or two after the
          // layout: give it up to 600 ms (the banner's own move is 1.2 s) to bring the refusal back.
          const from = performance.now();
          const look = () => {
            const r = el.getBoundingClientRect();
            const inView = r.bottom > 0 && r.top < window.innerHeight;
            if (inView || performance.now() - from > 600) return resolve({ drawn, inView });
            requestAnimationFrame(look);
          };
          requestAnimationFrame(() => requestAnimationFrame(look));
        };
        if (document.getElementById(id)) return read(true);
        const watch = new MutationObserver(() => {
          if (!document.getElementById(id)) return;
          watch.disconnect();
          window.clearTimeout(giveUp);
          read(true);
        });
        const giveUp = window.setTimeout(() => {
          watch.disconnect();
          read(false);
        }, ms);
        watch.observe(document.body, { childList: true, subtree: true });
      }),
    { id: bannerId, ms: waitMs },
  );
}

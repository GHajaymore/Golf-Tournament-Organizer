import type { Locator } from "@playwright/test";

/**
 * A REFUSAL IS IN VIEW, OR THE PRESS HAS ENDED AT THE WAY OUT, ONCE THE LOCK IS DRAWN (B177-b).
 *
 * `toBeInViewport()` straight after the refusal is visible passes BEFORE the "Locked" banner has been
 * drawn above it, which is why the J12 fault (CI run 42718807588) and `tournament-access.spec.ts:230`
 * were seen once each instead of every run. Ask the question after the shift instead.
 *
 * Two ends are right, and the answer says which held:
 *  - "refusal": `bringIntoView` (src/lib/bring-into-view.ts) brought the refusal back after the banner
 *    pushed it down (the redraw landed inside the banner's 1.2 s beat).
 *  - "way-out": the redraw landed after 1.2 s, so `focusScopeLockBanner` moved focus to the Locked banner
 *    and scrolled it to the top at once (state machine 9b, design 4f; measured from the trace of CI run
 *    46791323375: redraw 1764 ms). The keeper rightly stops on that focus, the press ends at the banner,
 *    which says why and holds the way on, and the refusal need not still be on screen.
 * J12 (banner drawn, focus NOT on it, refusal below the fold) is "none" and fails.
 */
export type HeldAtTheLock = "refusal" | "way-out" | "none" | "no-banner";

export async function inViewOnceTheLockIsDrawn(
  refusal: Locator,
  bannerId = "scope-lock-banner",
  waitMs = 15_000,
): Promise<HeldAtTheLock> {
  return refusal.evaluate(
    (el, { id, ms }) =>
      new Promise<"refusal" | "way-out" | "none" | "no-banner">((resolve) => {
        const onScreen = (e: Element) => {
          const r = e.getBoundingClientRect();
          return r.bottom > 0 && r.top < window.innerHeight;
        };
        const read = () => {
          // The keeper answers from an IntersectionObserver callback a frame or two after the layout:
          // give it up to 600 ms (the banner's own move is 1.2 s after the answer) to land one end.
          const from = performance.now();
          const look = () => {
            const banner = document.getElementById(id);
            if (onScreen(el)) return resolve("refusal");
            if (banner && document.activeElement === banner && onScreen(banner)) return resolve("way-out");
            if (performance.now() - from > 600) return resolve("none");
            requestAnimationFrame(look);
          };
          requestAnimationFrame(() => requestAnimationFrame(look));
        };
        if (document.getElementById(id)) return read();
        const watch = new MutationObserver(() => {
          if (!document.getElementById(id)) return;
          watch.disconnect();
          window.clearTimeout(giveUp);
          read();
        });
        const giveUp = window.setTimeout(() => {
          watch.disconnect();
          resolve("no-banner");
        }, ms);
        watch.observe(document.body, { childList: true, subtree: true });
      }),
    { id: bannerId, ms: waitMs },
  );
}

/** What a spec asserts: one of the two right ends, named in its message. */
export const RIGHT_ENDS = /^(refusal|way-out)$/;

/**
 * A REFUSAL STILL IN VIEW AFTER THE SCREEN HAS SETTLED, for a refusal that draws no "Locked" banner (B177-c).
 *
 * The refusals of a negative prize, a second placing prize, a team's name taken, a handicap that is no number,
 * and the same refusal when something mounts ABOVE it after it is said (the Access screen's mail card), have
 * no banner to wait on, so `inViewOnceTheLockIsDrawn` would answer "no-banner" for 15 s. The caller waits for
 * the refusal to be visible (and, where something is to mount above it, for that to be visible) and then asks
 * this: it lets `settleMs` of frames pass (the keeper, `bringIntoView`, answers a layout shift within a few
 * frames and for 3 s) and reports whether the refusal is on screen at the END of that beat.
 */
export async function inViewOnceSettled(refusal: Locator, settleMs = 1500): Promise<boolean> {
  return refusal.evaluate(
    (el, ms) =>
      new Promise<boolean>((resolve) => {
        const from = performance.now();
        const tick = () => {
          if (performance.now() - from < ms) return void requestAnimationFrame(tick);
          const r = el.getBoundingClientRect();
          resolve(r.bottom > 0 && r.top < window.innerHeight);
        };
        requestAnimationFrame(tick);
      }),
    settleMs,
  );
}

/**
 * THE KEEPER RETURNS ON A GROWTH, NOT ONLY ON A SHIFT (B177-e).
 *
 * Makes the refusal taller by `extraPx` at once (its top does not move: nothing shifted, nothing was scrolled, and
 * no input was made, so the keeper's watch is still running) and lets `settleMs` of frames pass. The answer is
 * whether the refusal is WHOLE on the screen at the end. A keeper that stops on "its place on the page is
 * unchanged" leaves the new bottom below the fold.
 *
 * B177-e2 (CI run 47486257621, phone): "on the screen" is the band the person can see, not the window. The page keeps
 * its `scroll-padding` clear (the phone's fixed tab bar at the foot, the console's sticky band at the top), so a
 * refusal whose last line sits behind the tab bar is not whole. The band is read from the page, never assumed.
 */
export async function wholeOnceItGrows(refusal: Locator, extraPx = 240, settleMs = 1200): Promise<boolean> {
  return refusal.evaluate(
    (el, { extra, ms }) =>
      new Promise<boolean>((resolve) => {
        (el as HTMLElement).style.paddingBottom = `${extra}px`;
        const from = performance.now();
        const tick = () => {
          if (performance.now() - from < ms) return void requestAnimationFrame(tick);
          const r = el.getBoundingClientRect();
          const style = getComputedStyle(document.documentElement);
          const px = (v: string) => (Number.isFinite(parseFloat(v)) ? Math.max(0, parseFloat(v)) : 0);
          resolve(r.top >= px(style.scrollPaddingTop) - 1 && r.bottom <= window.innerHeight - px(style.scrollPaddingBottom) + 1);
        };
        requestAnimationFrame(tick);
      }),
    { extra: extraPx, ms: settleMs },
  );
}

/**
 * B177-f2: THE BANNER'S MOVE LANDS WHEN THE CALL RETURNS, EVEN ON A SMOOTH PAGE.
 *
 * `focusScopeLockBanner` scrolls the Locked banner to the top. On `scroll-behavior: smooth` (the page's own, set
 * here too so the probe does not depend on a stylesheet) "auto" is an animation: the banner has not moved when
 * `scrollIntoView` returns. Installed BEFORE the press, this wraps `scrollIntoView` and, for the banner only, reads
 * its top the instant the call returns (no frame, no settle wait). The caller reads the records after the press.
 * `needed` is false when there was nothing to scroll (banner already at the top, or the page already at its end), so
 * a record that proves nothing is not counted as a pass.
 */
export async function watchTheBannersMove(page: import("@playwright/test").Page, bannerId = "scope-lock-banner"): Promise<void> {
  await page.evaluate((id) => {
    document.documentElement.style.scrollBehavior = "smooth";
    const w = window as unknown as { __bannerMoves?: { needed: boolean; topAfter: number }[] };
    w.__bannerMoves = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, ...args: Parameters<Element["scrollIntoView"]>) {
      if (this.id !== id) return original.apply(this, args);
      const topBefore = this.getBoundingClientRect().top;
      const room = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
      original.apply(this, args);
      w.__bannerMoves!.push({ needed: topBefore > 2 && room > topBefore + 2, topAfter: this.getBoundingClientRect().top });
    };
  }, bannerId);
}

/** The records `watchTheBannersMove` took: how many calls had something to scroll, and how many of those had landed on return. */
export async function theBannersMoves(page: import("@playwright/test").Page): Promise<{ needed: number; landed: number }> {
  return page.evaluate(() => {
    const moves = (window as unknown as { __bannerMoves?: { needed: boolean; topAfter: number }[] }).__bannerMoves ?? [];
    const needed = moves.filter((m) => m.needed);
    return { needed: needed.length, landed: needed.filter((m) => m.topAfter <= 2).length };
  });
}

/**
 * B177-f2, THE FIRST PROBE COULD NOT FAIL (mutation run 47451708639 stayed green with "instant" put back to "auto").
 * The suite runs every context with `reducedMotion: "reduce"` (playwright.config.ts) and `design-system.css` answers
 * that with `scroll-behavior: auto !important` on every element, which beats the probe's inline `smooth`: the page
 * was never smooth, so "auto" and "instant" were the same thing. The probe has to turn motion ON for the move it
 * watches, as nearly every visitor has it. Called AFTER the press (Playwright's own click is kept unanimated; the
 * banner moves 1.2 s after the press is answered) and undone by `restoreReducedMotion`. Returns the page's computed
 * `scroll-behavior`: the caller asserts it is "smooth", the control that the probe is on a smooth page at all.
 */
export async function allowMotion(page: import("@playwright/test").Page): Promise<string> {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  return page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior);
}

export async function restoreReducedMotion(page: import("@playwright/test").Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
}

import type { Locator } from "@playwright/test";

/**
 * EVERY LINE OF THE WORDS CAN BE READ, once the screen has settled (19 Dec 2026, from the round that recorded refusals drawn out of sight).
 *
 * `toBeVisible` passes on words below the fold, and "in the window" passes on words behind a bar that stays put or scrolled out of their
 * own box. So each drawn line is asked two things: is it inside the window, and is it the thing on top at its own middle. The answer is the
 * lines that fail, in words, and empty when all of it can be read; words that draw no line at all are a failure too.
 */
export async function linesOutOfSight(words: Locator, settleMs = 1500): Promise<string[]> {
  return words.evaluate(
    (el, ms) =>
      new Promise<string[]>((resolve) => {
        const read = () => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const lines = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
          if (lines.length === 0) return resolve(["no words are drawn"]);
          const wide = document.documentElement.clientWidth;
          const high = window.innerHeight;
          const out: string[] = [];
          for (const [i, r] of lines.entries()) {
            const said = `line ${i + 1} of ${lines.length}`;
            if (r.top < -1 || r.left < -1 || r.bottom > high + 1 || r.right > wide + 1) {
              out.push(`${said} is at ${Math.round(r.top)}-${Math.round(r.bottom)}px down a window of ${high}px`);
              continue;
            }
            const top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            if (!top || !el.contains(top)) out.push(`${said} is covered by ${top ? `${top.tagName.toLowerCase()}.${top.getAttribute("class") ?? ""}` : "nothing the window draws"}`);
          }
          resolve(out);
        };
        const from = performance.now();
        const tick = () => (performance.now() - from < ms ? void requestAnimationFrame(tick) : read());
        requestAnimationFrame(tick);
      }),
    settleMs,
  );
}

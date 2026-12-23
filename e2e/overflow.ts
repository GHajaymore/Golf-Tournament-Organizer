import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/**
 * Everything on the page whose right edge is past the viewport's.
 *
 * Lifted out of `layout.spec.ts` when a second spec needed it. One copy on
 * purpose: the interesting part is the EXEMPTION below, and two copies of a
 * rule with an exemption in it is two rules the first time somebody edits one.
 */
export async function overflowing(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out: { cls: string; right: number; text: string }[] = [];
    document.querySelectorAll("body *").forEach((el) => {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return;
      const r = el.getBoundingClientRect();
      if (!r.width || r.right <= vw + 1) return;
      // Inside something that scrolls horizontally is fine — that is a table
      // in its wrapper doing exactly what it should.
      let n = el.parentElement;
      let scrollable = false;
      while (n && n !== document.body) {
        const ox = getComputedStyle(n).overflowX;
        if (ox === "auto" || ox === "scroll") { scrollable = true; break; }
        n = n.parentElement;
      }
      if (!scrollable) {
        out.push({
          // An SVG's `className` is an object (it printed as "[object SVGAnimatedString]"): read its baseVal, and name the tag.
          cls: (el instanceof SVGElement ? `${el.tagName.toLowerCase()}.${(el.className as unknown as SVGAnimatedString).baseVal ?? ""}` : String((el as HTMLElement).className ?? "")).slice(0, 40),
          right: Math.round(r.right),
          text: (el.textContent ?? "").trim().slice(0, 40),
        });
      }
    });
    return out;
  });
}

/**
 * NOTHING SIDEWAYS AT 320px, the ONE copy (backlog B154 K1; guarded by `src/lib/__tests__/one-320-fit-check.test.ts`).
 * Sets the viewport to 320x568, reloads, waits for `screen`, and asserts: the document does not scroll sideways, the screen
 * does not scroll sideways, nothing on the page is past the edge (`overflowing`), and every control named is visible and
 * inside 0..321. The viewport is put back after. The console page objects (leaderboard, messages) delegate here.
 * `controls` are found by the caller, by role, inside the screen.
 */
export async function expectFitsAt320(page: Page, screen: Locator, where: string, controls: readonly Locator[]): Promise<void> {
  const before = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 568 });
  try {
    await page.reload();
    await screen.waitFor({ state: "visible" });
    // Every control drawn BEFORE any one-shot read: the landmark alone is not proof the screen has finished painting.
    for (const [i, control] of controls.entries()) {
      await expect(control, `${where}: control ${i + 1} is not drawn at 320px`).toBeVisible();
    }
    const over = await pageSidewaysPx(page);
    expect(over, `${where}: the page scrolls sideways by ${over}px at 320px`).toBeLessThanOrEqual(0);
    const sideways = await screen.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways, `${where}: the screen scrolls sideways at 320px`).toBeLessThanOrEqual(0);
    expect(await overflowing(page), `${where}: something runs past the edge at 320px`).toEqual([]);
    for (const [i, control] of controls.entries()) {
      const box = await control.boundingBox();
      expect(box, `${where}: control ${i + 1} has no box at 320px`).not.toBeNull();
      expect(box!.x, `${where}: control ${i + 1} starts left of the viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${where}: control ${i + 1} runs past the right edge (320px)`).toBeLessThanOrEqual(321);
    }
  } finally {
    if (before) await page.setViewportSize(before);
  }
}

/**
 * How far the PAGE scrolls sideways, in pixels (0 when it does not): the document's width past the window's. The
 * one place this is read besides `expectFitsAt320` (the delight bar's `noPageScrollX` in `the-bar.ts` calls it).
 */
export async function pageSidewaysPx(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** Two invented people with names as long as double-barrelled ones run: 40 and 42 characters, half of what the app takes (`PERSON_NAME_MAX`). */
export const LONG_NAMES = ["Zz Maria-Magdalena Fitzgerald-Montgomery", "Zz Bartholomew Featherstone-Ravenscroft Jr"] as const;

/**
 * HOW FAR ONE BUTTON THAT SAYS A NAME RUNS PAST THE EDGE, measured, with the sentence that says so (QA, 23 Dec 2026).
 *
 * A plain `.btn` is `white-space: nowrap`, so its words are as wide as the name in them. `overflowing` sees the button's
 * box and not its words, and words centred in a box that was held to its column spill out of BOTH sides of it; so this
 * measures the box and the words, and both edges. The edge is the screen's, or that of whatever clips the button on the
 * way up. A button inside something that scrolls sideways is not past it, the same exemption as `overflowing`.
 *
 * `words` finds the button by what it SAYS (never its aria-label); of several, the one furthest out is answered for. None
 * drawn is an error, never a pass. Read in one `page.evaluate`, not through a named locator (Firefox, B183).
 */
export async function buttonPastTheEdge(page: Page, words: string): Promise<{ past: number; said: string }> {
  const found = await page.evaluate((wanted) => {
    const tidy = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
    const vw = document.documentElement.clientWidth;
    const buttons = [...document.querySelectorAll<HTMLElement>(".btn")].filter(
      (b) => b.getClientRects().length > 0 && getComputedStyle(b).visibility !== "hidden" && tidy(b.textContent).includes(wanted),
    );
    const each = buttons.map((b) => {
      let left = 0;
      let right = vw;
      let scrolls = false;
      for (let n = b.parentElement; n && n !== document.body; n = n.parentElement) {
        const ox = getComputedStyle(n).overflowX;
        if (ox === "auto" || ox === "scroll") {
          scrolls = true;
          break;
        }
        if (ox === "hidden" || ox === "clip") {
          const r = n.getBoundingClientRect();
          left = Math.max(left, r.left);
          right = Math.min(right, r.right);
        }
      }
      const box = b.getBoundingClientRect();
      // Words the button itself cuts short (an ellipsis) are not past its edge.
      const cuts = [b, ...b.querySelectorAll("*")].some((el) => el instanceof HTMLElement && getComputedStyle(el).overflowX !== "visible");
      const range = document.createRange();
      range.selectNodeContents(b);
      const text = cuts ? box : range.getBoundingClientRect();
      const says = tidy(b.textContent);
      const rightBy = scrolls ? 0 : Math.max(0, Math.round(Math.max(box.right, text.right) - right));
      const leftBy = scrolls ? 0 : Math.max(0, Math.round(left - Math.min(box.left, text.left)));
      const fits = Math.max(0, says.length - Math.ceil((rightBy + leftBy) / (text.width / Math.max(1, says.length))));
      return { says, rightBy, leftBy, fits, vw };
    });
    return each.sort((a, b) => Math.max(b.rightBy, b.leftBy) - Math.max(a.rightBy, a.leftBy))[0] ?? null;
  }, words);
  if (!found) throw new Error(`no button on the screen says "${words}", so nothing was measured`);
  const past = Math.max(found.rightBy, found.leftBy);
  const left = found.leftBy > 0 ? ` and ${found.leftBy}px past the left one` : "";
  return {
    // A pixel either way is rounding, as in `overflowing`.
    past: past <= 1 ? 0 : past,
    said:
      `the button "${found.says}" (${found.says.length} characters) runs ${found.rightBy}px past the right edge${left} ` +
      `of a screen ${found.vw}px wide; about ${found.fits} characters would fit on its one line`,
  };
}

/** That button is whole on the screen, and then nothing else is past the edge either. The button first, so a failure names it. */
export async function expectButtonInsideTheEdge(page: Page, words: string, where: string): Promise<void> {
  const { past, said } = await buttonPastTheEdge(page, words);
  expect(past, `${where}: ${said}`).toBe(0);
  expect(await overflowing(page), `${where}: the button "${words}" fits, and something else runs past the edge`).toEqual([]);
  expect(await pageSidewaysPx(page), `${where}: the button "${words}" fits, and the page scrolls sideways`).toBeLessThanOrEqual(0);
}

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
      // The inside of an <svg> (a <use>, <path>, <circle>) is drawn clipped to its own <svg>, which is judged as itself:
      // a symbol's geometry can reach past its viewBox without being seen or scrolled to.
      if (el instanceof SVGElement && el.tagName.toLowerCase() !== "svg") return;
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
          // An SVG's `className` is an object (it printed as "[object SVGAnimatedString]"): read the attribute, and name the tag.
          cls: (el instanceof SVGElement ? `${el.tagName.toLowerCase()}.${el.getAttribute("class") ?? ""}` : String((el as HTMLElement).className ?? "")).slice(0, 40),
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
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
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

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
      // Not drawn either: the words folded away in a closed "more" (`<details>`). Firefox answers with the width they had
      // before the window was made narrower, so a fold nobody has opened read as running off the page (27 Dec 2026).
      if (!el.checkVisibility()) return;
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

/** The words an ellipsis cuts short inside `within` (a CSS selector), each as the whole of what it should say. */
export async function wordsCutShort(page: Page, within: string): Promise<string[]> {
  return page.evaluate(
    (place) =>
      [...document.querySelectorAll<HTMLElement>(`${place} *`)]
        .filter((el) => getComputedStyle(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth)
        .map((el) => el.textContent ?? ""),
    within,
  );
}

/** Two invented people with names as long as double-barrelled ones run: 40 and 42 characters, half of what the app takes (`PERSON_NAME_MAX`). */
export const LONG_NAMES = ["Zz Maria-Magdalena Fitzgerald-Montgomery", "Zz Bartholomew Featherstone-Ravenscroft Jr"] as const;

/**
 * WHAT IS WRONG WITH ONE BUTTON THAT SAYS A NAME, measured, each fault as the sentence that says so; empty when it is right (QA, 23 Dec 2026).
 *
 *   past the edge   a plain `.btn` is `white-space: nowrap`, so its words are as wide as the name in them. `overflowing` sees the
 *                   button's box and not its words, and words centred in a box that was held to its column spill out of BOTH sides
 *                   of it; so this measures the box and the words, and both edges. The edge is the screen's, or that of whatever
 *                   clips the button on the way up. Inside something that scrolls sideways is not past it, as in `overflowing`.
 *   past its own    words more than a pixel wider than the button they are in, though they still fit the screen: they lie over
 *                   what stands beside it. A button that cuts its words short (an ellipsis) or scrolls them is not one.
 *   no room         a button that wraps is as tall as its words: under 4px between them and its top or bottom edge, they touch it.
 *   squeezed        wrapped to a column of letters (`overflow-wrap: anywhere` in a row that cannot wrap): under 6 characters a line.
 *
 * `words` finds the button by what it SAYS (never its aria-label), inside `within` (a CSS selector) where two places say the same;
 * of several, the one furthest out is answered for. None drawn is an error, never a pass. Read in one `page.evaluate`, not through
 * a named locator (Firefox, B183).
 */
export async function buttonFaults(page: Page, words: string, within = "body"): Promise<string[]> {
  const found = await page.evaluate(([wanted, place]) => {
    const tidy = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
    const vw = document.documentElement.clientWidth;
    const buttons = [...document.querySelectorAll<HTMLElement>(`${place} .btn`)].filter(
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
      // The words alone, line by line: an icon beside them is not a line of them.
      const pieces: DOMRect[] = [];
      const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        range.selectNodeContents(walk.currentNode);
        pieces.push(...[...range.getClientRects()].filter((r) => r.width > 0));
      }
      const middles = pieces.map((r) => (r.top + r.bottom) / 2).sort((x, y) => x - y);
      const lines = middles.filter((m, i) => i === 0 || m - middles[i - 1] > 6).length;
      // Past the button's own box, wherever the screen's edge is.
      const spill = cuts ? 0 : Math.max(0, Math.round(Math.max(...pieces.map((r) => Math.max(r.right - box.right, box.left - r.left)))));
      const room = Math.min(...pieces.flatMap((r) => [r.top - box.top, box.bottom - r.bottom]));
      return { says, rightBy, leftBy, spill, fits, vw, lines, room: Math.round(room * 10) / 10, wide: Math.round(box.width) };
    });
    return each.sort((a, b) => Math.max(b.rightBy, b.leftBy, b.spill) - Math.max(a.rightBy, a.leftBy, a.spill))[0] ?? null;
  }, [words, within] as const);
  if (!found) throw new Error(`no button on the screen says "${words}"${within === "body" ? "" : ` inside ${within}`}, so nothing was measured`);
  const { says, rightBy, leftBy, spill, fits, vw, lines, room, wide } = found;
  const faults: string[] = [];
  // A pixel either way is rounding, as in `overflowing`.
  if (Math.max(rightBy, leftBy) > 1) {
    const left = leftBy > 0 ? ` and ${leftBy}px past the left one` : "";
    faults.push(
      `the button "${says}" (${says.length} characters) runs ${rightBy}px past the right edge${left} ` +
        `of a screen ${vw}px wide; about ${fits} characters would fit on its one line`,
    );
  }
  if (spill > 1) faults.push(`the words of the button "${says}" run ${spill}px past its own edge; the button is ${wide}px wide`);
  if (room < 4) faults.push(`the button "${says}" leaves ${room}px between its ${lines} lines of words and its edge; 4px is the least`);
  if (lines > 1 && says.length / lines < 6) faults.push(`the button "${says}" is squeezed to ${lines} lines in a box ${wide}px wide`);
  return faults;
}

/**
 * The whole page as it stood when a button was measured, for the UI/UX Lead to look at: `test-results/standard-setup-under-ten-*` is
 * the folder CI keeps green or red (ci.yml). The name is letters, figures and dashes only, so it is a file on Linux and on Windows.
 * It judges nothing: one that cannot be taken is said in the log, and never passes, fails or hides what was measured.
 */
async function pictureOfTheButton(page: Page, words: string, where: string): Promise<void> {
  const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);
  const name = `${plain(where)}--${plain(words)}--${page.viewportSize()?.width ?? 0}`;
  try {
    await page.screenshot({ path: `test-results/standard-setup-under-ten-names/${name}.png`, fullPage: true, timeout: 5_000 });
  } catch (why) {
    console.warn(`no picture of "${words}" (${where}): ${String(why)}`);
  }
}

/** That button is whole on the screen, with room round its words, and then nothing else is past the edge either. The button first, so a failure names it. */
export async function expectButtonInsideTheEdge(page: Page, words: string, where: string, within?: string): Promise<void> {
  try {
    const faults = await buttonFaults(page, words, within);
    expect(faults, `${where}: ${faults.join("; ")}`).toEqual([]);
    expect(await overflowing(page), `${where}: the button "${words}" fits, and something else runs past the edge`).toEqual([]);
    expect(await pageSidewaysPx(page), `${where}: the button "${words}" fits, and the page scrolls sideways`).toBeLessThanOrEqual(0);
  } finally {
    // After the measures, red or green. It never throws, so what failed above is what fails the test.
    await pictureOfTheButton(page, words, where);
  }
}

/** The same of the button alone, and the test goes on: for a screen with several to measure, so one run answers for all of them. */
export async function softlyInsideTheEdge(page: Page, words: string, where: string, within?: string): Promise<void> {
  const faults = await buttonFaults(page, words, within);
  expect.soft(faults, `${where}: ${faults.join("; ")}`).toEqual([]);
}

import { expect, type Locator, type Page } from "@playwright/test";

/**
 * A SECOND PRESS ON A REMEMBERED SPOT (1 Jan 2027). A finger does not find a control again by its name: it comes down where it
 * came down before, on whatever stands there now. These are the pieces a spec of that needs: the spot, what stands on it, and
 * the page's saves, so the club's rows are read only when every answer has come.
 */

export type Spot = { x: number; y: number };

export const middleOf = async (control: Locator): Promise<Spot> => {
  const r = (await control.boundingBox())!;
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
};

/** The control a finger is about to press, a little under the middle of the screen, and the page held still. */
export async function stand(page: Page, control: Locator) {
  // A browser that anchors the scroll hides a list that moves at some places of the page and not at others; one without it shows every one.
  await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
  await control.scrollIntoViewIfNeeded();
  const { y } = await middleOf(control);
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), y);
  await page.waitForTimeout(250);
}

/** What stands on a spot now: the dropdown or button there by its name, or the words. */
export type Stands = { kind: "select" | "button" | "words"; name: string };
export const standsAt = (page: Page, spot: Spot): Promise<Stands> =>
  page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    const control = el?.closest("select, button");
    const said = (e: Element) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim();
    if (control) return { kind: control.tagName === "SELECT" ? ("select" as const) : ("button" as const), name: said(control) };
    return { kind: "words" as const, name: (el?.textContent ?? "").trim().slice(0, 80) };
  }, spot);
export const saidOf = (s: Stands) => (s.kind === "words" ? `the words "${s.name}"` : `the ${s.kind === "select" ? "dropdown" : "button"} "${s.name}"`);

/** The saves this page sends from now on: how many, how many are still out, and when the last answer came. */
export type Saves = { sent: number; out: number; heard: number };
export function savesOf(page: Page): Saves {
  const saves: Saves = { sent: 0, out: 0, heard: 0 };
  const mine = new Set<unknown>();
  page.on("request", (req) => {
    if (req.method() !== "POST" || !req.headers()["next-action"]) return;
    mine.add(req);
    saves.sent++;
    saves.out++;
  });
  const done = (req: unknown) => {
    if (!mine.delete(req)) return;
    saves.out--;
    saves.heard = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return saves;
}

/** Every save answered, and the screen given time to draw the answer. After a press that may have sent nothing, it waits for one to leave first. */
export async function settled(page: Page, saves: Saves, what: string) {
  await page.waitForTimeout(700);
  await expect.poll(() => saves.out === 0 && Date.now() - saves.heard > 600, { timeout: 30_000, message: `${what}: a save is still out` }).toBe(true);
}

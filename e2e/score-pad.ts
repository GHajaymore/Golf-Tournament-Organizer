import { expect, type Locator, type Page } from "@playwright/test";

/**
 * THE PAD OF A CARD KEPT FOR SEVERAL (C2b, 11 Dec 2026), pressed as a scorer presses it. Each player is a tile above
 * one pad; the lit tile is whose score the pad takes; the light, and then the hole, move on by themselves. So a press
 * here waits for its own player to be lit and for the pad to take taps (a held key is `aria-disabled`, which a
 * Playwright click waits out), never for a length of time. One player's card has no tiles: its own specs press it.
 */

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every tile on the card, in card order; `.first()` is the card being there at all. */
export const tiles = (page: Page): Locator => page.locator("button.sc-tile");

/** One player's tile on one hole. Its name says the score: "Ann Zed, hole 4, par 4: 5, bogey". */
export const tileOf = (page: Page, name: string | RegExp, hole: number): Locator =>
  page.getByRole("button", { name: new RegExp(`^${typeof name === "string" ? literal(name) : name.source}, hole ${hole}(, par \\d+)?: `) });

/** The names on the card, in card order. */
export async function namesOnCard(page: Page): Promise<string[]> {
  return tiles(page).evaluateAll((all) => all.map((b) => (b.getAttribute("aria-label") ?? "").replace(/, hole \d+.*$/, "")));
}

/** The par the card gives the hole, off the tile. */
export async function parOnTile(page: Page, name: string, hole: number): Promise<number> {
  const said = /, par (\d+): /.exec((await tileOf(page, name, hole).getAttribute("aria-label")) ?? "");
  if (!said) throw new Error(`${name}'s tile gives hole ${hole} no par`);
  return Number(said[1]);
}

/** The pad for that hole, whoever is lit. */
export const padOn = (page: Page, hole: number): Locator => page.getByRole("group", { name: new RegExp(`^Score for .+, hole ${hole}$`) });

/** The key that shows `strokes` on that hole's pad. */
export const keyOn = (page: Page, hole: number, strokes: number): Locator =>
  padOn(page, hole).getByRole("button", { name: new RegExp(`^${strokes}(\\D|$)`) });

/** Where the pad starts down the PAGE, scrolled or not. */
export const padTop = (page: Page, hole: number): Promise<number> =>
  padOn(page, hole).evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));

/** The light has come to this player by itself: press their score. */
export async function scoreLit(page: Page, name: string, hole: number, strokes: number) {
  await expect(tileOf(page, name, hole), `the pad did not come to ${name} on hole ${hole}`).toHaveAttribute("aria-current", "true", { timeout: 30_000 });
  await keyOn(page, hole, strokes).click();
}

/**
 * A player's own card says it is certified, on both phones. A line since 26 Dec 2026, not a button: a certified card has nothing left
 * to sign, and [[Change my card]] under it is what opens it. The icon leaves a space before the word.
 */
export const certifiedLine = (page: Page): Locator => page.getByText(/^\s*Certified\. /);

/** Tap the player's name, then their score: any order, and how a wrong one is put right. */
export async function scoreFor(page: Page, name: string, hole: number, strokes: number) {
  await tileOf(page, name, hole).click();
  await scoreLit(page, name, hole, strokes);
}

/**
 * The page is let go while the phone has no signal. A card sends its last tap as its page is left (`useSaveBeforeLeaving`), and
 * Chromium's `setOffline` does not hold that one: it lets go of the page first, and the save reached the club in 18 of 24 runs
 * (26 Dec 2026). A phone with no signal sends nothing, so here that last try fails as every one before it did.
 */
export async function leaveWithNoSignal(page: Page) {
  await page.evaluate(() => {
    window.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  });
  await page.goto("about:blank");
}

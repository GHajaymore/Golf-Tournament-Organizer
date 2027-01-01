import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { consoleUrl } from "../../src/lib/console-url";
import type { ScreenKey } from "../../src/lib/domain/console-merges";

/**
 * THE REDESIGNED SCREENS' PAGE OBJECTS LIVE IN THIS FOLDER (R1c): one file per screen,
 * `e2e/console/<screen>.ts`. A screen's PR adds its page object here, changes its own line of
 * `SCREENS_BUILT` to its path, and adds a `@redesign` describe to each spec it ports.
 */

/**
 * Opens a building screen (`?stepper=1&build=1`), waits for its heading, and then waits until React has taken the
 * page over. A heading is drawn by the server; a person who reaches for a control before the page is live has a
 * choice put back (`TypedBeforeLoad` keeps TEXT boxes only, so a dropdown changed that early is reset by
 * hydration, and Save, still disabled, plans one request fewer: nightly G113, event-setup-calm "a tee save that
 * does not reach the server"). The signal is the one the round-code specs use: a control React drew carries its
 * fiber (`__reactFiber$`), read in the page's own world. A screen with no control at all is judged by its heading.
 *
 * EVERY control on the screen is asked, not the first one: React takes a page over from the top down, and the picker under
 * the first button was changed in between, put back, and a card typed for the wrong player (nightly 53104705834). A control
 * carries its fiber a moment before React's changes are in, so the page is given a tenth of a second more.
 */
export async function openScreen(page: Page, path: string): Promise<void> {
  await page.goto(consoleUrl(path, "build"));
  await page.locator("h1").first().waitFor({ state: "visible" });
  await page.waitForFunction(() => {
    const held = (el: Element | null) => !!el && Object.keys(el).some((k) => k.startsWith("__reactFiber$"));
    const drawn = [...document.querySelectorAll('main button, main select, main input:not([type="hidden"]), main textarea')].filter((el) => el.getClientRects().length > 0);
    return drawn.length > 0 ? drawn.every(held) : held(document.querySelector("h1"));
  });
  await page.waitForTimeout(100);
}

/**
 * The path of each redesigned screen once it is built, or null while it is not. The console sweep
 * (`console-sweep.spec.ts`) walks every non-null path at 320px, so a screen is swept the day its
 * line is set and no lane edits the sweep. One line per key, so three lanes never collide.
 */
export const SCREENS_BUILT: Readonly<Record<ScreenKey, string | null>> = {
  home: "/dashboard",
  event: "/event",
  rounds: "/stages",
  players: "/registration",
  prizes: "/prizes",
  teeTimes: "/foursomes",
  scoreEntry: "/entry",
  leaderboard: "/leaderboard",
  results: "/reports",
  money: "/money",
  events: "/tournaments",
  members: "/roster",
  courses: "/courses",
  clubSettings: "/organization",
  messages: "/messages",
};

/** The built screens' paths, in key order. */
export function builtScreenPaths(): string[] {
  return Object.values(SCREENS_BUILT).filter((p): p is string => p !== null);
}

/**
 * OPEN WHAT A PHONE FOLDS (G1). Every phone-folded part of a screen is the kit's `SectionFold`, whose line is a
 * button with `aria-expanded`. A person taps a folded line open and leaves an open one alone; the opener does
 * the same, then asserts it is open. A page object's `openSection` calls this, and the spec then finds the
 * control INSIDE the section it returns, never from `page`.
 */
export async function openFold(line: Locator): Promise<void> {
  // A SectionFold is server-rendered open and folds in a mount effect, which then sets `data-fold-ready`. Reading or
  // pressing it before then reads the server's "true" or loses the click. A plain toggle (a bare `aria-expanded`
  // button) has no such signal; the retry below, by state, covers a click React had not yet caught.
  const isSectionFold = await line.evaluate((el) => el.parentElement?.hasAttribute("data-section") === true);
  if (isSectionFold) await expect(line).toHaveAttribute("data-fold-ready", "true");
  await expect(async () => {
    if ((await line.getAttribute("aria-expanded")) === "false") await line.click();
    await expect(line).toHaveAttribute("aria-expanded", "true", { timeout: 1_500 });
  }).toPass({ timeout: 15_000 });
}

/**
 * OPEN WHAT IS NOT A SECTION FOLD (B169): a menu, a round's head, a "customize" line, any button that says
 * `aria-expanded`. Reading the attribute once and then clicking loses the click when it lands before React has
 * hydrated the button (the class B144 fixed for `openFold`): the press does nothing and the next step runs
 * against a shut disclosure. This one presses until the page says it is open, as a person would, and leaves an
 * open one alone. Every e2e file opens a disclosure through this or `openFold`; the guard in
 * `section-fold-ready-and-one-opener.test.tsx` refuses a second way.
 */
export async function openDisclosure(line: Locator): Promise<void> {
  await expect(async () => {
    if ((await line.getAttribute("aria-expanded")) !== "true") await line.click();
    await expect(line).toHaveAttribute("aria-expanded", "true", { timeout: 1_500 });
  }).toPass({ timeout: 15_000 });
}

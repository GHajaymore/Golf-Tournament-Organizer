import type { Locator } from "@playwright/test";

/**
 * FIREFOX 159 CRASHES A PAGE THAT IS ASKED ABOUT THE SAME NAMED ELEMENT FROM TWO SCRIPT WORLDS (B183).
 *
 * Playwright 1.65.x ships Firefox build 1572. To find `getByRole(.., { name })` and `getByLabel` it reads
 * `element.ariaLabelledByElements` in whichever world the call runs in, and Firefox 1572 writes through a
 * null pointer when the one element is read from the utility world and then the main world (or the other
 * way round): the content process dies with signal 11 and the test sees "Page crashed" (Mozilla bug
 * 2090055; Playwright issues 43967 and 44135; fixed in Firefox build 1575, which ships in Playwright 1.66).
 * No page script of ours reads the property, so a person on Firefox is never affected: this is the test
 * driver's own double read. Most Playwright calls run in the utility world; the ones that run in the MAIN
 * world are `allInnerTexts`, `allTextContents`, `evaluateAll`, `locator.evaluate` and `toHaveJSProperty`.
 *
 * So a locator built from a role and a NAME, or a label, is read with the utility-world calls only
 * (`count`, `nth`, `innerText`, `toHaveAttribute`), here and in the specs that crashed. Remove this file
 * and put `allInnerTexts` back when package.json is on Playwright 1.66 or later.
 * TRIPWIRE: src/lib/__tests__/playwright-workarounds-tripwire.test.ts fails at 1.66 and lists every site.
 */
export async function innerTextsOf(locator: Locator): Promise<string[]> {
  const texts: string[] = [];
  const n = await locator.count();
  for (let i = 0; i < n; i++) texts.push(await locator.nth(i).innerText());
  return texts;
}

/** The same, for what is not drawn as text: the options of a closed list, and cells read by their `textContent`. */
export async function textContentsOf(locator: Locator): Promise<string[]> {
  const texts: string[] = [];
  const n = await locator.count();
  for (let i = 0; i < n; i++) texts.push((await locator.nth(i).textContent()) ?? "");
  return texts;
}

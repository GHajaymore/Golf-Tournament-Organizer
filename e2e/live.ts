import { expect, type CDPSession, type Locator, type Page } from "@playwright/test";
import { waitForLiveScreen } from "./live-screen.mjs";

/**
 * WAITS FOR A REAL STATE, NOT FOR THE NETWORK TO GO QUIET (backlog B108).
 *
 * `waitForLoadState("networkidle")` waited for something this app never promises: the service worker keeps the
 * network busy, so the wait ran to its timeout (four CI failures on 23 Nov 2026) or, `.catch`ed, quietly spent seconds
 * and proved nothing. What a step actually needs is one of three things, and each is asked here directly.
 *
 * - The control it presses is REACT'S (`controlLive`): drawn by the server is not pressable, because a press that
 *   lands before the page's script has taken the element over reaches no handler ("typing before load",
 *   `docs/claude/e2e-traps.md`). React marks every element it has hydrated with a `__reactFiber$` key, the same
 *   signal `typed-before-load.spec.ts` and `round-code-before-the-script.spec.ts` read.
 * - The whole screen is React's (`pageLive`): the document has arrived and every control in `main` (or the page, with
 *   no `main`) carries that key. For a step that reads, measures or presses what it cannot name in advance (a
 *   crawler, a sweep, a scenario's generic `open`).
 * - Everything the page ASKED FOR HAS ARRIVED (`wireLedger`): for a spec that weighs what came down the wire. Every
 *   request the page started, as the browser's own network log reports it, has finished or failed. Chromium only.
 *
 * Each is bounded and fails in words naming what it was waiting for: a page that never goes live is a finding.
 */

const TIMEOUT = 30_000;

/** Whether React has taken this element over. */
const hasFiber = (el: Element) => Object.keys(el).some((k) => k.startsWith("__reactFiber$"));

/** The control is on the screen AND React's, so a press on it reaches its handler. */
export async function controlLive(control: Locator, what: string, timeout = TIMEOUT): Promise<void> {
  await expect(control, `${what} is not on the screen`).toBeVisible({ timeout });
  await expect
    .poll(() => control.evaluate(hasFiber), { timeout, message: `${what} is drawn but the page's script never took it over` })
    .toBe(true);
}

/**
 * The whole document has arrived (every streamed part is in it) and every control on the screen (button, box, list,
 * text area; hidden form fields aside) is React's: in `main`, or in the whole page where there is no `main` (a print
 * sheet). A screen with no control is live once it has arrived. The rule itself is `screenState` in
 * `e2e/live-screen.mjs`, shared with the scenarios' kit.
 */
export async function pageLive(page: Page, what: string, timeout = TIMEOUT): Promise<void> {
  await waitForLiveScreen(page, what, timeout);
}

/** A URL as it may be printed: the path only (a query can carry a code or a token). */
const pathOf = (url: string) => url.split(/[?#]/)[0];

/**
 * The browser's own record of what this page has asked for and what has arrived. Create it BEFORE the navigation it
 * is to see (Network must be enabled on `cdp` first); `arrived` then waits until nothing the page started is still
 * on the wire, and names what is when it gives up.
 */
export function wireLedger(cdp: CDPSession) {
  const onTheWire = new Map<string, string>();
  cdp.on("Network.requestWillBeSent", (e) => onTheWire.set(e.requestId, e.request.url));
  cdp.on("Network.loadingFinished", (e) => onTheWire.delete(e.requestId));
  cdp.on("Network.loadingFailed", (e) => onTheWire.delete(e.requestId));
  return {
    async arrived(what: string, timeout = TIMEOUT): Promise<void> {
      const until = Date.now() + timeout;
      while (onTheWire.size > 0) {
        if (Date.now() > until) {
          const waiting = [...onTheWire.values()].map(pathOf).slice(0, 5).join(", ");
          throw new Error(`${what}: ${onTheWire.size} request(s) the page started never arrived in ${timeout} ms: ${waiting}`);
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    },
  };
}

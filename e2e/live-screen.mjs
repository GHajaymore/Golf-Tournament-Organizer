/**
 * THE SCREEN IS LIVE: ONE RULE, FOR THE TYPESCRIPT SPECS (`pageLive` in `e2e/live.ts`) AND THE SCENARIOS' PLAIN
 * JAVASCRIPT KIT (`e2e/scenarios/kit.mjs`) ALIKE (backlog B108).
 *
 * Live means: the document has arrived (every streamed part is in it), and every control on the screen (button,
 * box, list, text area; hidden form fields aside) carries React's `__reactFiber$` key, so a press reaches its
 * handler and a value the script sets is set. "The screen" is `main`, or the whole page where there is no `main`
 * (a print sheet). A screen with no control is live once it has arrived.
 */

/** Run IN the page: "live", or what it is still waiting for. */
export function screenState() {
  if (document.readyState === "loading") return "the document is still arriving";
  const root = document.querySelector("main") ?? document.body;
  const controls = [...root.querySelectorAll('button, input:not([type="hidden"]), select, textarea')];
  const asleep = controls.filter((el) => !Object.keys(el).some((k) => k.startsWith("__reactFiber$"))).length;
  return asleep === 0 ? "live" : `${asleep} control(s) not yet taken over by the page's script`;
}

/**
 * Asks until the screen is live, bounded; throws in words naming what it last saw. A page being replaced (a redirect
 * mid-question) cannot be asked, and is asked again.
 */
export async function waitForLiveScreen(page, what, timeout = 30_000) {
  const until = Date.now() + timeout;
  let last = "not asked yet";
  for (;;) {
    last = await page.evaluate(screenState).catch((e) => `the page could not be asked (${String(e).split("\n")[0].slice(0, 80)})`);
    if (last === "live") return;
    if (Date.now() > until) throw new Error(`${what}: the screen never went live in ${timeout} ms: ${last}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

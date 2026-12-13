import { test, expect, type Page } from "@playwright/test";

/** EXPERIMENT ONLY, never merged: how often a quick move from one public page to the next never leaves Firefox, and what it needs. */
const ROUNDS = 150;
const LIMIT = 6_000;

const workers = (page: Page) =>
  Promise.race([
    page.evaluate(async () => {
      const reg = await navigator.serviceWorker?.getRegistration();
      const say = (w?: ServiceWorker | null) => (w ? w.state : "none");
      return reg ? `installing ${say(reg.installing)}, waiting ${say(reg.waiting)}, active ${say(reg.active)}, controlled ${!!navigator.serviceWorker.controller}` : "no registration";
    }),
    new Promise<string>((r) => setTimeout(() => r("no answer"), 3_000)),
  ]).catch((e) => `error ${String(e).slice(0, 80)}`);

for (const mode of ["goto, worker allowed", "goto, worker blocked", "a press on the link, worker allowed"] as const) {
  test(`stall count: ${mode}`, async ({ browser, baseURL }) => {
    test.setTimeout(45 * 60_000);
    let stalled = 0;
    for (let i = 0; i < ROUNDS; i += 1) {
      const ctx = await browser.newContext({ baseURL, serviceWorkers: mode.endsWith("blocked") ? "block" : "allow" });
      const page = await ctx.newPage();
      let at = "/";
      try {
        for (const path of ["/", "/faq", "/privacy", "/terms", "/interest"]) {
          at = path;
          if (mode.startsWith("a press") && path === "/privacy") {
            await page.locator('a[href="/privacy"]').last().click({ timeout: LIMIT });
            await page.waitForURL("**/privacy", { timeout: LIMIT, waitUntil: "domcontentloaded" });
          } else await page.goto(path, { waitUntil: "domcontentloaded", timeout: LIMIT });
          await page.title();
          await page.evaluate(() => document.querySelectorAll("a[href]").length);
        }
      } catch (e) {
        stalled += 1;
        const state = await workers(page);
        const t = Date.now();
        const again = await page.goto("/terms", { waitUntil: "domcontentloaded", timeout: 20_000 }).then(() => `answers in ${Date.now() - t} ms`, () => "stalls too");
        console.log(`STALL [${mode}] round ${i} at ${at}: ${String(e).split("\n")[0].slice(0, 110)} | worker: ${state} | asked again: ${again}`);
      }
      await ctx.close();
    }
    console.log(`COUNT [${mode}] ${stalled} of ${ROUNDS}`);
    expect(true).toBe(true);
  });
}

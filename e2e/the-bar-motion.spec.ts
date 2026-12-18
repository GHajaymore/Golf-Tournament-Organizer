import { join } from "node:path";
import { test, expect } from "./coverage";
import { prefersReducedMotion, withMotion } from "./the-bar";

// Signed in as the e2e organizer (as console-sweep.spec.ts does): signed out, /dashboard answers with the landing page.
test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

/**
 * MOTION IS PROVED ON, NOT ONLY OFF (UX-1, bar D2). `playwright.config.ts` runs every context with
 * `reducedMotion: "reduce"`, so the app's transitions and animations have never once run under test: the first
 * motion a slice adds (a ring that draws, a row that collapses, the leader's fade) would be measured only where it
 * is switched off. A slice that needs motion ON calls `withMotion` from `the-bar.ts` around its steps; this spec
 * is the proof that the switch is real on the app's own screens, and the pattern to copy.
 *
 *   under reduced motion    a button's transition is "none" (the rule `design-system.css` carries)
 *   inside withMotion       the same button's transition has a duration, and the page says motion is allowed
 *   afterwards              reduced motion is back, so the next step is measured as the suite measures
 *
 * Signed in as the e2e organizer, on a screen every project reaches; nothing is written.
 */
test("the app's own button transitions run with motion on and stop with it off", async ({ page }) => {
  const response = await page.goto("/dashboard");
  expect(response?.status(), "the dashboard did not answer 200").toBe(200);
  await page.locator("h1").first().waitFor();
  expect(new URL(page.url()).pathname, "sent somewhere else (not signed in?)").toBe("/dashboard");
  // Inside <main>, and visible: the sidebar's Sign out icon is also a .btn and is hidden under 820px.
  const button = page.locator("main .btn:visible").first();
  await expect(button, "the dashboard's main draws no visible .btn to measure").toBeVisible();
  expect(await button.evaluate((el) => !!el.closest("main") && !el.closest("aside, nav")), "the button picked is not one of the page's own (it is in the sidebar or nav)").toBe(true);
  const transition = () => button.evaluate((el) => { const c = getComputedStyle(el); return { property: c.transitionProperty, duration: c.transitionDuration }; });

  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await prefersReducedMotion(page), "CONTROL: the page is not under reduced motion").toBe(true);
  const off = await transition();
  expect(off.duration, `reduced motion left a transition on: ${JSON.stringify(off)}`).toBe("0s");

  const on = await withMotion(page, async () => ({ reduced: await prefersReducedMotion(page), ...(await transition()) }));
  expect(on.reduced, "withMotion left reduced motion on").toBe(false);
  expect(on.duration, `with motion on the button still has no transition: ${JSON.stringify(on)}`).not.toBe("0s");
  expect(on.property, "the transition names no property").not.toBe("none");

  expect(await prefersReducedMotion(page), "withMotion did not put reduced motion back").toBe(true);
});

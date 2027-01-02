import { test, expect, type BrowserContext, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { makeClub, dropClub, makeEvent } from "./rounds-fixture";
import { consoleUrl } from "../src/lib/console-url";
import { MIDDLE, pressUnder, saidOf, tapAgainWhereItStood, type Part } from "./tap-again-where-it-stood";

/**
 * THE CLUB HOME IN THE NEW LOOK: A SECOND TAP ON A PRESS THAT LEAVES DOES NOT SIGN HER OUT (page 87's design; QA 93.1, 2 Jan 2027).
 *
 * The rule is QA's, written for the player's screens and owed here too: Sign out does not stand where a press that leaves stood,
 * or it asks first. The club home has two ways out that take one tap and ask nothing (the bar's menu, and "Not you?"), and the
 * screens its presses lead to have their own: `/account` opens with a Sign out at its top right, which is where the menu's
 * "Your account" was tapped. That one ASKS FIRST since 2 Jan 2027 (`AccountSignOut`): a repeat that comes down on it opens its
 * question and answers nothing, and the row below says so.
 *
 *   Your account, in the bar's menu     leads to /account
 *   an event's row                      leads to that event's Home
 *
 * Each is tapped once, for real, and the spot is watched in every frame until half a second after the next screen has come
 * (`tap-again-where-it-stood.ts`). The first time a Sign out stands on it, the page taps it as a finger would. Where a Sign out
 * stood under another part of the press, that part is walked too, with the first tap on it.
 *
 * The truth is read from the browser's own session and from a fresh load of the club home, never from what a screen says.
 * At 393 and 320. One zz-marked club, invented names, `@example.invalid`, dropped in a `finally`. Memory: one page, about 150 MB.
 */

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const LIST = consoleUrl("/choose?stay=1", "build");
const SIGN_OUT = /^Sign out/;
/** The middle, and at most this many other parts of a press. */
const WALKS = 3;

const signedIn = async (context: BrowserContext) => (await context.cookies()).some((c) => c.name === "ng_session" && c.value !== "");

async function openHome(page: Page): Promise<Locator> {
  await page.goto(LIST);
  const home = page.locator("main.ch");
  await expect(home.getByRole("heading", { name: "Your events (1)", exact: true }), "CONTROL: the club home was not drawn in the new look").toBeVisible({ timeout: 30_000 });
  return home;
}

test.describe("the club home in the new look: a second tap on a press that leaves", () => {
  test("Your account and an event's row: the tap again where each stood meets no Sign out that takes one tap, and she is still signed in", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!["phone", "small-phone"].includes(testInfo.project.name), "walked at 393 and 320");
    test.setTimeout(300_000);
    const mark = `zz-ch-leaves-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const wide = page.viewportSize()?.width ?? 0;
    try {
      const club = await makeClub(mark);
      const { event } = await makeEvent(club, "Heath Medal", { stages: [{}], players: 2 });
      await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);

      const places: Array<{ says: string; to: RegExp; open: (home: Locator) => Promise<Locator> }> = [
        {
          says: "Your account, in the bar's menu",
          to: /^\/account/,
          open: async (home) => {
            const bar = home.locator("header.ch-bar");
            await bar.locator("summary").click();
            const link = bar.locator(".ch-menu").getByRole("link", { name: "Your account", exact: true });
            await expect(link, "CONTROL: the menu does not offer Your account").toBeVisible();
            // CONTROL: the watch names the menu's own Sign out as a Sign out, so it would know one on the next screen.
            const out = await bar.locator(".ch-menu").getByRole("button", { name: "Sign out", exact: true }).boundingBox();
            expect(out, "CONTROL: the menu's Sign out is not drawn").not.toBeNull();
            expect(await pressUnder(page, out!.x + out!.width / 2, out!.y + out!.height / 2), "CONTROL: the watch does not know a Sign out when it sees one").toMatch(/^the press "Sign out/);
            return link;
          },
        },
        {
          says: `${event.name}'s row`,
          to: /^\/dashboard/,
          open: async (home) => {
            const row = home.getByRole("button", { name: event.name });
            await expect(row, "CONTROL: the event has no row").toBeVisible();
            return row;
          },
        },
      ];

      for (const place of places) {
        const parts: Part[] = [MIDDLE];
        for (let i = 0; i < parts.length && i < WALKS; i++) {
          const press = await place.open(await openHome(page));
          await live(press, place.says);
          const r = await tapAgainWhereItStood(page, press, parts[i], { meets: SIGN_OUT });
          const said = `${place.says}, ${saidOf(r, wide)}`;
          testInfo.annotations.push({ type: "tries", description: said });

          // The fault itself first, so a red says it and not a control. A Sign out may stand on the spot only where it asks first:
          // the repeat then opened its question ("Stay" is there to press) and the club was told nothing.
          if (r.met) await expect(page.getByRole("button", { name: "Stay", exact: true }), `a repeat tap where the press stood met a Sign out that asks nothing: nobody chose to leave. ${said}`).toBeVisible({ timeout: 10_000 });
          expect(await signedIn(context), `she is signed out after one tap on a press that leaves. ${said}`).toBe(true);
          expect(r.first, `CONTROL: the first tap did not come down on a press: ${said}`).toMatch(/^the press "/);
          expect(r.arrived, `CONTROL: the press did not leave the club home, so nothing was proved: ${said}`).toBeGreaterThan(0);
          await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000, message: `CONTROL: the press led somewhere else: ${said}` }).toMatch(place.to);

          // The rest of the press: each part a Sign out stood under is walked once, with the first tap on it.
          if (i === 0) for (const n of r.near) parts.push({ fx: n.fx, fy: n.fy });
        }
      }

      // Read on a fresh load: the club home still opens for her.
      const home = await openHome(page);
      await expect(home.locator(".ch-you"), "after the walks she is not the one signed in").toContainText("Signed in as");
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });
});

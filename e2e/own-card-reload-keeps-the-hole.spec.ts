import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, makeEvent, dropClub, signInWith, memberSession, dayIn, CARD_PARS } from "./rounds-fixture";

/**
 * A RELOAD ON WEAK SIGNAL COSTS A PLAYER NO HOLE (13 Dec 2026, F-CARD-1).
 *
 * A player on their own card, /me/card, with five holes in:
 *
 *   1  hole 6 is scored and its save is slow (held at the network here);
 *   2  the page is loaded again, and the club draws it BEFORE that save is stored, so it shows five holes;
 *   3  the save lands, and is answered to the page being left, so the phone keeps no copy of it;
 *   4  hole 7 is scored on the new page.
 *
 * The club must hold 6 AND 7. Before the fix the player was asked to choose between two whole cards, said to be somebody
 * else's change, and either answer lost a hole: theirs had no 7, theirs alone had the 6.
 *
 * NO STEP IS A RACE. The second page is fetched from the real server while the save is held, and is what the reload is
 * given, so on every engine the new page is exactly one drawn too early. `an-own-card-loses-no-hole-to-a-reload.test.tsx`
 * replays the same four steps, and the other orders, without a browser.
 *
 * Its own throwaway club, invented names, `@example.invalid`, dropped in a `finally`.
 */

const START = CARD_PARS.slice(0, 5);
const SIXTH = CARD_PARS[5] + 1;
const SEVENTH = CARD_PARS[6] + 1;

const chip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });

/** The one-press pad: the key with the number, once the card has settled on the hole. */
async function padPress(page: Page, hole: number, strokes: number) {
  const pad = page.getByRole("group", { name: `Score for hole ${hole}`, exact: true });
  const key = pad.getByRole("button", { name: new RegExp(`^${strokes}\\s*\\D`) });
  await expect(key, `the pad for hole ${hole} has no ${strokes} key`).toBeEnabled({ timeout: 20_000 });
  await expect(key, `the pad for hole ${hole} is still holding taps`).not.toHaveAttribute("aria-disabled", "true", { timeout: 5_000 });
  await key.click();
}

test("a hole saved while the page was being loaded again is still there after the next hole", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const mark = `zz-ownreload-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const ctx = await browser.newContext({
    ...testInfo.project.use,
    baseURL,
    // A save the worker sends never meets `page.route` (e2e-traps.md), and nothing here is loaded offline.
    serviceWorkers: "block",
    storageState: { cookies: [], origins: [] },
  });
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const { event, stages, players } = await makeEvent(club, "Monday Medal", {
      status: "live",
      stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC") }],
      players: 1,
      event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
    });
    const me = players[0];
    const where = { stageId: stages[0].id, playerId: me.id };
    await prisma.scorecard.create({
      data: {
        eventId: event.id,
        ...where,
        strokes: JSON.stringify(Array.from({ length: 18 }, (_, i) => START[i] ?? null)),
        pickUpMarks: JSON.stringify(Array.from({ length: 18 }, (_, i) => (i < START.length ? false : null))),
        status: "entered",
      },
    });
    /** Holes 1 to 7 as the club's row holds them. */
    const stored = async () => (JSON.parse((await prisma.scorecard.findFirstOrThrow({ where })).strokes) as (number | null)[]).slice(0, 7);

    const { session } = await memberSession(event.id, me.email!, me.name);
    await signInWith(ctx, baseURL!, session, event.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "the player");

    let letGo = () => {};
    const gate = new Promise<void>((go) => (letGo = go));
    let held = 0;
    await page.route("**/me/card**", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      held += 1;
      await gate;
      await route.continue().catch(() => {});
    });

    await page.goto("/me/card");
    await expect(chip(page, 5)).toHaveAccessibleName(/complete/, { timeout: 30_000 });

    // 1. Hole 6, and its save is on its way and has not arrived.
    await padPress(page, 6, SIXTH);
    await expect.poll(() => held, { message: "hole 6 was never sent, so nothing was held", timeout: 20_000 }).toBeGreaterThan(0);
    expect(await stored(), "the save was not held: the club already has hole 6").toEqual([...START, null, null]);

    // 2. The club draws the page again, from the card without hole 6.
    const early = await ctx.request.get("/me/card");
    expect(early.status()).toBe(200);
    const body = await early.body();
    const headers = Object.fromEntries(
      Object.entries(early.headers()).filter(([name]) => !["content-encoding", "content-length", "transfer-encoding", "set-cookie"].includes(name)),
    );

    // 3. The save lands and is answered here, so this phone holds no copy of it any more.
    letGo();
    await expect.poll(stored, { message: "hole 6 never reached the club", timeout: 20_000 }).toEqual([...START, SIXTH, null]);
    await expect
      .poll(() => page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("tourneyhq:pending-card:")).length), {
        message: "the phone still keeps its own copy, so this is not the page that loses a hole",
        timeout: 20_000,
      })
      .toBe(0);

    let given = 0;
    await page.route("**/me/card**", async (route) => {
      if (given > 0 || route.request().resourceType() !== "document") return route.fallback();
      given += 1;
      await route.fulfill({ status: 200, headers, body });
    });
    await page.reload();
    expect(given, "the reload was not given the page drawn too early").toBe(1);
    await expect(chip(page, 5)).toHaveAccessibleName(/complete/, { timeout: 30_000 });
    await expect(chip(page, 6), "the page drawn too early already shows hole 6").toHaveAccessibleName(/not scored/);

    // 4. Hole 7, on that page.
    await chip(page, 7).click();
    await padPress(page, 7, SEVENTH);

    await expect.poll(stored, { message: "the club does not hold both holes", timeout: 30_000 }).toEqual([...START, SIXTH, SEVENTH]);
    await expect(chip(page, 6), "hole 6 is not on the player's own screen").toHaveAccessibleName(/complete/, { timeout: 20_000 });
    await expect(chip(page, 7)).toHaveAccessibleName(/complete/);
    // It is said, as this phone's own score and nobody else's, and nothing is asked.
    await expect(page.getByText(`what this phone sent before the page was loaded again. Hole 6 is now ${SIXTH}`)).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);

    // And it stands: the page as the club draws it now.
    await page.reload();
    await expect(chip(page, 7)).toHaveAccessibleName(/complete/, { timeout: 30_000 });
    await expect(chip(page, 6)).toHaveAccessibleName(/complete/);
    expect(await stored()).toEqual([...START, SIXTH, SEVENTH]);
    expect(errors).toEqual([]);
  } finally {
    await ctx.close();
    await dropClub(mark);
  }
});

import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { clickAndExplain, whileWatching } from "./stalled-click";
import { seedOrganizer, teardownOrganizer } from "./organizer-fixture.mjs";

/**
 * B112 MEASUREMENT, TEMPORARY: REMOVED BEFORE THE EXPERIMENT PR MERGES.
 *
 * `organizer-rounds-screen.spec.ts` "a match-play championship in groups, then a knockout" presses Bracket
 * at once after Add, and about 1 run in 30-60 the renderer's JS thread stops for minutes (B112). This file
 * is that walk's first half (create, Add 2 round robins, press Bracket, the format is held) repeated
 * 60 times, desktop only, one of three files of an arm that measures the stall rate. The
 * baseline (without) comes from the sightings, not from this file. Each repeat is its own test, so CI's
 * time-cut deals the whole FILE to one desktop shard (recorded as 1200 s in spec-durations.json); a stall fails one test (with the stalled-click
 * explainer) and the rest go on, which is what gives a rate.
 *
 * Budget: one repeat is about 15-25 s, so 60 repeats are roughly 15-25 minutes in ONE shard, inside its
 * 42-minute global timeout. Capped at 60, not 100, for that reason: raise it with
 * (three such files of 60 make a 180-repeat arm; this one is a part of it).
 */
const FIRST = 121; // repeats 121 to 180 of 180 (B112 measurement arm)
const LAST = 180;

test.beforeEach(async ({ context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "B112 repeats run on desktop only");
  const { session } = await seedOrganizer();
  await context.addCookies([{ name: "ng_session", value: session, url: baseURL! }]);
});
test.afterAll(async () => {
  await teardownOrganizer();
});

async function open(page: Page, path: string, ready?: ReturnType<Page["locator"]>) {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  if (ready) await expect(ready, `${path} has not drawn the control the next step uses`).toBeVisible({ timeout: 20_000 });
}

for (let i = FIRST; i <= LAST; i++) {
  test(`B112 repeat ${i}: Bracket pressed straight after Add keeps the format`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);

    await open(page, "/choose", page.getByLabel("Tournament name"));
    await page.getByLabel("Tournament name").fill(`B112 repeat ${i}`);
    await page.getByRole("button", { name: /^A series of rounds/ }).click();
    await page.getByRole("button", { name: "Create tournament" }).click();
    await page.waitForURL(/\/registration/, { timeout: 60_000 });
    await page.goto("/dashboard");

    await open(page, "/stages", page.getByRole("button", { name: /^Add a round/ }).or(page.getByRole("button", { name: /^Round robin/ })));
    const add = page.getByRole("button", { name: /^Add a round/ });
    if (await add.count()) await add.click();
    await page.getByRole("button", { name: /^Round robin/ }).click();
    await expect(page.getByLabel("Format for every round added")).toHaveValue("Match Play");
    await page.getByLabel("How many rounds to add").fill("2");
    await page.getByRole("button", { name: /^Add 2 round robins/ }).click();
    // The quick press, exactly as the :181 walk makes it.
    await clickAndExplain(page, page.getByRole("button", { name: /^Bracket/ }), "Bracket after Add (B112 repeat)", testInfo);
    const formatSelect = page.getByLabel("Format for every round added");
    await whileWatching(page, formatSelect, "Format held after Bracket (B112 repeat)", testInfo, () => expect(formatSelect).toHaveValue("Match Play", { timeout: 10_000 }), 15_000);
    await expect(page.getByRole("button", { name: /^Round 2 · Round Robin/ })).toBeVisible({ timeout: 20_000 });
    expect(errors).toEqual([]);
  });
}

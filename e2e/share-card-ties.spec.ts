import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page } from "./coverage";
import { MARK } from "./fixture.mjs";
import { expectFitsAt320 } from "./overflow";
import { seedTies, teardownTies } from "./share-card-ties-fixture.mjs";

/**
 * A TIE AT THE TOP, AS A PERSON SEES IT (UI/UX Lead's send-back on #1649).
 *
 * Journey: results and money. A member shares the board's link to the club's chat (the share card) and
 * the secretary sends the final report (its points bars). Before this a two-way tie drew an extra
 * "N level on T1" line the card had already said, and ran into the footer. Now the count rides in the
 * footer and only when some tied leaders are not drawn.
 *
 * It SAVES the pictures for a person to look at: `test-results/standard-setup-under-ten-train40-*` is the folder CI keeps green or red,
 * as the shard's `e2e-tests-*` artifact. A card's pixels cannot be read here, so what is ASSERTED about
 * it is that it renders at 1200x630 and that each tie card differs from the control; what the words say
 * and when is `the-share-card-ends-on-a-whole-place.test.ts` (`cardFooterWords`). What is asserted of the
 * report is read off the page: two leaders drawn, the caption, a whole place at the end of the bars, no
 * sideways scroll at 393 and at 320.
 */

const RUN = `${MARK}-ties`;
// CI keeps `test-results/standard-setup-under-ten-*` on a green run too (ci.yml, round.yml); `shard-proof/` was lost green.
const CAPTURES = join("test-results", "standard-setup-under-ten-train40-share-card-ties");
type Seeded = Awaited<ReturnType<typeof seedTies>>;
let seeded: Seeded;

test.beforeAll(async () => {
  seeded = await seedTies(RUN);
  mkdirSync(CAPTURES, { recursive: true });
});
test.afterAll(async () => {
  await teardownTies(RUN);
});

/** Width and height from a PNG's header. */
const pngSize = (b: Buffer) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });

test.describe("the share card", () => {
  for (const [key, what] of [
    ["two", "two level at first: both drawn, no T1 count"],
    ["six", "six level at first under a two-line name: five drawn, the footer says six"],
    ["fifth", "three level on 5th: the card ends on 4th"],
    ["clear", "one clear leader: the control"],
  ] as const) {
    test(`${what}`, async ({ request }, testInfo) => {
      const res = await request.get(`/live/${seeded[key].shareToken}/opengraph-image?bust=${Date.now()}`);
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toContain("image/png");
      const body = await res.body();
      expect(pngSize(body)).toEqual({ w: 1200, h: 630 });
      writeFileSync(join(CAPTURES, `share-card-${key}.png`), body);
      await testInfo.attach(`share-card-${key}`, { body, contentType: "image/png" });
    });
  }

  test("each tie draws a card of its own, not the control's", async ({ request }) => {
    const bytes = async (key: "two" | "six" | "fifth" | "clear") =>
      (await (await request.get(`/live/${seeded[key].shareToken}/opengraph-image?bust=${Date.now()}`)).body()).toString("base64");
    const control = await bytes("clear");
    for (const key of ["two", "six", "fifth"] as const) expect(await bytes(key), key).not.toBe(control);
  });
});

async function openReport(page: Page, token: string) {
  const res = await page.goto(`/live/${token}/report?bust=${Date.now()}`);
  expect(res?.status()).toBe(200);
  await expect(page.locator("[data-graphic=points]")).toBeVisible();
}

for (const [w, h] of [
  [393, 851],
  [320, 640],
] as const) {
  test.describe(`the report at ${w}px`, () => {
    test.use({ viewport: { width: w, height: h } });

    test("two level at first: two leader bars, the caption says so, the bars end on a whole place, nothing scrolls sideways at 320", async ({ page }, testInfo) => {
      await openReport(page, seeded.points.shareToken);
      const lead = page.locator("[data-graphic=points] .fr-bar-lead");
      await expect(lead).toHaveCount(2);
      await expect(page.locator("[data-graphic=points] figcaption")).toContainText(/finished level on \d+ points\./);
      // Whole place: the place the bars end on is not also held by a row left off.
      const places = await page.locator("[data-graphic=points] .fr-bars li .fr-bar-pl").allTextContents();
      const last = places[places.length - 1].trim();
      const board = await page
        .locator("section", { has: page.getByRole("heading", { level: 2, name: "The leaderboard", exact: true }) })
        .locator("tbody tr")
        .evaluateAll((trs) => trs.map((tr) => tr.querySelectorAll("td")[0]?.textContent?.trim() ?? ""));
      expect(board.filter((p) => p === last).length, `place ${last} is drawn whole`).toBe(places.filter((p) => p.trim() === last).length);
      const screen = page.locator("[data-graphic=points]");
      const file = join(CAPTURES, `report-${w}.png`);
      await page.locator("[data-graphic=points]").scrollIntoViewIfNeeded();
      await page.screenshot({ path: file, fullPage: true });
      await testInfo.attach(`report-${w}`, { path: file, contentType: "image/png" });
      if (w === 320) await expectFitsAt320(page, screen, "the final report with a tie at first", []);
    });

    test("two level at first after two rounds: the ladder draws two leader lines, nothing scrolls sideways at 320", async ({ page }, testInfo) => {
      const res = await page.goto(`/live/${seeded.ladder.shareToken}/report?bust=${Date.now()}`);
      expect(res?.status()).toBe(200);
      await expect(page.locator("[data-graphic=ladder] svg")).toBeVisible();
      await expect(page.locator("[data-graphic=ladder] svg .fr-svg-lead")).toHaveCount(2);
      const screen = page.locator("[data-graphic=ladder]");
      const file = join(CAPTURES, `report-ladder-${w}.png`);
      await page.locator("[data-graphic=ladder]").screenshot({ path: file });
      await testInfo.attach(`report-ladder-${w}`, { path: file, contentType: "image/png" });
      if (w === 320) await expectFitsAt320(page, screen, "the ladder with a tie at first", []);
    });
  });
}

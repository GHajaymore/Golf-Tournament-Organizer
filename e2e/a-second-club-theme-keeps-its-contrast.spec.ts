import { test, expect } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contrastRatio, themeFor, themeScale, DARK_GROUND } from "../src/lib/themes";
import { illegibleText } from "./screen-checks";
import { signInWith } from "./rounds-fixture";

/**
 * A SECOND CLUB IN ANOTHER LOOK KEEPS ITS CONTRAST, SEEN BY ITS ASSISTANT (J52).
 *
 * The shared fixture had one club in one theme (Verdigris) and one secretary, so a colour that
 * fails only on another theme, or only on a screen an assistant reaches, had nowhere to be seen:
 * `legible.spec` sweeps the first club's look and nothing else. The fixture now holds a second
 * club (`zz-e2e...-second-club`) wearing Links on the dark ground, with an assistant who is on
 * that club's event and not on the first.
 *
 * The assistant signs in with `signedInNow` (through the fixture's session) and opens Entries.
 * Two things are read off the screen the assistant actually sees:
 *   - the accent token against the ground behind it, which must clear 4.5:1 (WCAG AA for text);
 *   - every leaf of text on the screen, through the one shared measurement (`illegibleText`).
 * The first club's secretary does the same on the same screen as the CONTROL: its accent must be
 * a different colour (so the second theme really was worn, and the check is not reading one
 * club twice) and must clear the same bar.
 *
 * The absolute row: Links on the dark ground puts its accent at the 500 step of its own ramp,
 * and that colour is held to a floor computed here from the tokens, not from the page.
 *
 * One project: contrast is a property of the tokens, not of the width (as `legible.spec`).
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as {
  eventId: string;
  second: { eventId: string; themeKey: string; assistant: { session: string; event: string } };
};
const ORGANIZER = join(process.cwd(), ".e2e", "organizer.json");

const hex = (rgb: string) => {
  const [r, g, b] = (rgb.match(/[\d.]+/g) ?? ["0", "0", "0"]).map(Number);
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
};

async function wearing(page: import("@playwright/test").Page) {
  await page.goto(`/registration?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible({ timeout: 20_000 });
  return page.evaluate(() => {
    const at = document.querySelector("main") ?? document.body;
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;width:0;height:0;background:var(--color-bg);color:var(--color-accent)";
    at.appendChild(probe);
    const seen = getComputedStyle(probe);
    const out = { ground: seen.backgroundColor, accent: seen.color };
    probe.remove();
    return out;
  });
}

test("a second club in another look keeps its contrast for its assistant and the first club is the control", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "contrast does not vary with viewport width");
  test.setTimeout(120_000);
  const device = testInfo.project.use;

  // The fixture says what it made: another event, another club, a theme that is not the default.
  expect(data.second.eventId, "the second club has its own event").not.toBe(data.eventId);
  expect(data.second.themeKey).toBe("links");

  const assistantCtx = await browser.newContext({ ...device, baseURL, serviceWorkers: "block" });
  const secretaryCtx = await browser.newContext({ ...device, baseURL, storageState: ORGANIZER });
  try {
    await signInWith(assistantCtx, baseURL!, data.second.assistant.session, data.second.assistant.event);
    const assistantPage = await assistantCtx.newPage();
    const secretaryPage = await secretaryCtx.newPage();

    const second = await wearing(assistantPage);
    const first = await wearing(secretaryPage);

    // The second club's look is the one worn: Links' accent on the dark ground, an absolute row.
    const links = themeScale(themeFor("links"), DARK_GROUND)[500];
    expect(hex(second.accent), "the assistant sees the second club's accent").toBe(links.toLowerCase());
    expect(hex(second.ground), "on the dark ground the club chose").toBe(DARK_GROUND.bg.toLowerCase());

    // Contrast on the second theme: the accent against its ground.
    const ratio = contrastRatio(hex(second.accent), hex(second.ground));
    expect(ratio, `second club's accent ${hex(second.accent)} on ${hex(second.ground)}`).toBeGreaterThanOrEqual(4.5);

    // And the words the assistant reads.
    const bad = await illegibleText(assistantPage);
    expect(bad, `illegible text on the second club: ${JSON.stringify(bad.slice(0, 5))}`).toEqual([]);

    // Control: the first club wears another accent and clears the same bar.
    expect(hex(first.accent), "the first club's accent is not the second's").not.toBe(hex(second.accent));
    expect(contrastRatio(hex(first.accent), hex(first.ground)), "first club's accent on its ground").toBeGreaterThanOrEqual(4.5);
  } finally {
    await assistantCtx.close();
    await secretaryCtx.close();
  }
});

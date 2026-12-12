import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith, memberSession } from "./rounds-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { watchPageErrors } from "./page-errors";
import { projectTag } from "./journey";
import { expectAtLeastPx } from "./at-least-px";
import { live } from "./live";
import type { Page } from "@playwright/test";
import { GROUNDS, animationsUnderReducedMotion, axeSeriousFaults, axeVerdict, firstResponseMs, firstResponseVerdict, noPageScrollX, scrollXVerdict, stillMovingVerdict } from "./the-bar";

/**
 * THE ONE-PRESS SCORE PAD, IN A MEMBER'S HAND (C2a, 11 Dec 2026). What only a browser can show:
 *
 *   every key is at least 52 x 44 at 393 and at 320, the page never scrolls sideways, and at 393 the last key ends
 *   above the tab bar of a 851px phone (y 771);
 *   the pressed key and the figure in its cell change within 100 ms (F1), and nothing is left moving (D2);
 *   an 8 on a par 4 is ONE press, the card moves on by itself, and the score is read back under the pad;
 *   Previous and the right key puts a wrong score right, and the hole after it stays empty;
 *   axe finds nothing serious on either ground;
 *   and the server holds exactly the two scores the member meant.
 *
 * A double tap (80, 260 and 460 ms on a held clock) is `player.spec.ts`; offline is `honest-card.spec.ts` and `the-bar.spec.ts`.
 *
 * Fixture: `zz-one-press-<project>`, one live medal of four invented members at `@example.invalid`, dropped in a
 * `finally`. Pars are read off the event. Service workers are blocked (a save spec, for WebKit). One context, one page.
 * Not run where it was written (no browsers there): CI runs it.
 */

const ZONE = "UTC";
const axeSource = readFileSync(join(process.cwd(), "node_modules", "axe-core", "axe.min.js"), "utf8");

/** The pictures UI/UX signs from: the folder CI keeps on a green run too (ci.yml, round.yml). */
const PICTURES = join("test-results", "standard-setup-under-ten-train40-pad");
async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(PICTURES, { recursive: true });
  await page.screenshot({ path: join(PICTURES, `${name}.png`) });
}

test.use({ actionTimeout: 20_000, navigationTimeout: 60_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("one press a score: big enough, answered at once, read back, and put right through Previous", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "measured on phone widths");
  test.setTimeout(150_000);
  const mark = `zz-one-press-${projectTag(testInfo.project.name)}`;
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: ZONE });
    const made = await makeEvent(club, "Spring Medal", {
      status: "live",
      stages: [{ playedOn: clubToday(ZONE), scoringBasis: "gross" }],
      players: 4,
      event: { playerAccess: "both", scoreEntryBy: "players" },
    });
    const stageId = made.stages[0].id;
    const member = made.players[0];
    const pars = JSON.parse(made.event.customPars ?? "[]") as number[];
    expect(pars, "the fixture's card has no eighteen pars").toHaveLength(18);
    const { session } = await memberSession(made.event.id, member.email, member.name);
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      await signInWith(ctx, baseURL!, session, made.event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "member");
      await page.goto("/me/card");
      const pad = (hole: number) => page.getByRole("group", { name: `Score for hole ${hole}`, exact: true });
      const key = (hole: number, strokes: number) => pad(hole).getByRole("button", { name: new RegExp(`^${strokes}\\s*\\D`) });
      const box = (hole: number) => page.getByLabel(`Strokes on hole ${hole}`, { exact: true });
      const chip = (hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
      await expect(box(1), "the card is not on the 1st with its pad live").toBeEnabled({ timeout: 30_000 });

      const keys = pad(1).getByRole("button");
      await expect(keys, "seven figures round par, and Other beside them").toHaveCount(7);
      for (const cell of [...(await keys.all()), box(1)]) {
        const name = ((await cell.getAttribute("aria-label")) ?? (await cell.innerText())).replace(/\s+/g, " ");
        const at = (await cell.boundingBox())!;
        expectAtLeastPx(at.width, 52, `“${name}”, width`);
        expectAtLeastPx(at.height, 44, `“${name}”, height`);
      }
      const last = await box(1).evaluate((el) => el.getBoundingClientRect().bottom + window.scrollY);
      const next = await page.getByRole("button", { name: "Next", exact: true }).evaluate((el) => el.getBoundingClientRect().bottom + window.scrollY);
      console.log(`[bar] score pad (${testInfo.project.name}): last key ends at ${Math.round(last)}, Next at ${Math.round(next)}`);
      if (testInfo.project.name === "phone") expect(last, "the last key is under the tab bar of a 393x851 phone").toBeLessThanOrEqual(771);
      for (const ground of GROUNDS) {
        await page.emulateMedia({ colorScheme: ground });
        const where = `/me/card's pad (${testInfo.project.name}, ${ground})`;
        expect(scrollXVerdict(await noPageScrollX(page), where)).toBeNull();
        expect(axeVerdict(await axeSeriousFaults(page, axeSource), [], where)).toBeNull();
        await shoot(page, `pad-blank-${projectTag(testInfo.project.name)}-${ground}`);
      }

      const padTop = (hole: number) => pad(hole).evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));
      const blankTop = await padTop(1);

      // HOLE 1: four over par, once typed into Other, is one press.
      const high = pars[0] + 4;
      await live(key(1, high));
      const ms = await firstResponseMs(page, () => key(1, high).click(), pad(1));
      console.log(`[bar] F1 pad key (${testInfo.project.name}): ${ms === null ? "no change within 2 s" : `${Math.round(ms)} ms`}`);
      expect(firstResponseVerdict(ms, `${high} on the pad`)).toBeNull();
      await expect(box(2), "the card did not move on by itself").toBeVisible();
      await expect(page.getByText(`Hole 1: ${high}, +4`)).toBeVisible();
      await shoot(page, `pad-scored-readback-${projectTag(testInfo.project.name)}`);
      expect(stillMovingVerdict(await animationsUnderReducedMotion(page), "the pad after a press")).toBeNull();

      // HOLE 2: a bogey pressed for a par, then put right: Previous, and the right key.
      await key(2, pars[1] + 1).click();
      await expect(page.getByText(`Hole 2: ${pars[1] + 1}, bogey`)).toBeVisible();
      await page.getByRole("button", { name: "Previous", exact: true }).click();
      await expect(key(2, pars[1] + 1), "back on the hole, its score's key is not the filled one").toHaveAttribute("aria-pressed", "true");
      await expect(box(2)).toHaveValue(String(pars[1] + 1));
      // "Sent" is one short line at every width.
      await expect(page.locator('[data-hole-sync="sent"]'), "CONTROL: the line that says where the score is").toBeVisible({ timeout: 30_000 });
      expect(await padTop(2), "the keys sit lower on a scored hole, so a press moves them under the thumb").toBe(blankTop);
      // A figure typed over the one held replaces it: 59 is no score, and left the hole blank.
      await box(2).click();
      await page.keyboard.type("9");
      await expect(box(2), "typed after the score instead of over it").toHaveValue("9");
      await shoot(page, `pad-other-open-${projectTag(testInfo.project.name)}`);
      // And wherever the browser leaves the caret. WebKit puts it back after the score in some runs and not in others
      // (round train-40-1: 6 held, 9 typed, and the hole was cleared and saved), so here it is PUT there, every time.
      const openWithCaretAfter = async () => {
        await box(2).click();
        await box(2).evaluate((el: HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length));
      };
      await openWithCaretAfter();
      await page.keyboard.type("8");
      await expect(box(2), "the caret stood after the 9 held, and an 8 typed did not replace it").toHaveValue("8");
      await openWithCaretAfter();
      await page.keyboard.type("0");
      await expect(box(2), "a figure that is no score lost the 8 held").toHaveValue("8");
      await page.keyboard.type("10");
      await expect(box(2), "1 then 0 is not a 10").toHaveValue("10");
      await openWithCaretAfter();
      await page.keyboard.press("Backspace");
      await expect(box(2), "deleting a 10 left something behind").toHaveValue("");
      await key(2, pars[1]).click();
      await expect(page.getByText(`Hole 2: ${pars[1]}, par`)).toBeVisible();
      await expect(box(3), "the card did not come back by itself").toHaveValue("");

      const stored = async () => {
        const row = await prisma.scorecard.findFirst({ where: { stageId, playerId: member.id }, select: { strokes: true } });
        return row ? (JSON.parse(row.strokes) as (number | null)[]).slice(0, 4) : [];
      };
      await expect.poll(stored, { message: "the server does not hold the two scores the member meant", timeout: 30_000 }).toEqual([high, pars[1], null, null]);
      await expect(chip(2)).toHaveAttribute("data-sync", "sent");
      await expect(chip(3)).toHaveAttribute("aria-label", /not scored/);
    } finally {
      await ctx.close();
    }
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a Stableford hole picked up: the card shows it pressed, at 393 and 320", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "measured on phone widths");
  test.setTimeout(150_000);
  const mark = `zz-one-press-pick-${projectTag(testInfo.project.name)}`;
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: ZONE });
    const made = await makeEvent(club, "Spring Stableford", {
      status: "live",
      stages: [{ playedOn: clubToday(ZONE), format: "Stableford", scoringBasis: "stableford" }],
      players: 4,
      event: { playerAccess: "both", scoreEntryBy: "players" },
    });
    const member = made.players[0];
    const { session } = await memberSession(made.event.id, member.email, member.name);
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      await signInWith(ctx, baseURL!, session, made.event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "member");
      await page.goto("/me/card");
      await expect(page.getByLabel("Strokes on hole 1", { exact: true }), "the card is not on the 1st with its pad live").toBeEnabled({ timeout: 30_000 });
      const pick = page.getByRole("button", { name: /picked up on hole 1$/ });
      await expect(pick, "a Stableford card offers no Picked up").toBeVisible({ timeout: 20_000 });
      await live(pick);
      await shoot(page, `pad-stableford-before-pickup-${projectTag(testInfo.project.name)}`);
      await pick.click();
      await expect(page.getByLabel("Strokes on hole 2", { exact: true }), "the press did not move on from hole 1").toBeVisible();
      await page.getByRole("button", { name: "Previous", exact: true }).click();
      await expect(page.getByRole("button", { name: /picked up on hole 1$/ }), "Picked up is not shown pressed on hole 1").toHaveAttribute("aria-pressed", "true");
      await shoot(page, `pad-stableford-picked-up-${projectTag(testInfo.project.name)}`);
    } finally {
      await ctx.close();
    }
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

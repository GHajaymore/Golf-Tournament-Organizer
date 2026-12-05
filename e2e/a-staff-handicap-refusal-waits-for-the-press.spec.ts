import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";

/**
 * THE STAFF HANDICAP BOX'S REFUSAL WAITS FOR THE PRESS (B166, the QA re-gate of #1291).
 *
 * On the tournament's own Registration screen each player's row has a handicap box. A figure nobody can play
 * off is refused in words, on BLUR. The refusal is a new row drawn under the player, so a refusal drawn the
 * instant the box is left moves everything below it by a line: the press that blurred the box (mouse down on
 * the next control) then lets go over something else, and the click never lands. `saidAfterPress` holds the
 * line until the press is delivered.
 *
 * As the secretary, with the mouse taken apart so the press is the thing measured:
 *   1. type "three or so" into one player's handicap box;
 *   2. press DOWN on the "Don't show name on public pages" box of a player further down, which blurs the
 *      handicap box, and let go;
 *   3. that press landed (the box is ticked, and the row stored it), and AFTER it the refusal is said, by
 *      name, in view.
 * Nothing about the handicap is saved. Its own club and tournament (`zz-b166-<project>`), deleted after.
 * Desktop only: the table is drawn there; the rule is the same at every width.
 */

test("a refused staff handicap is said after the press that left its box, and that press still lands", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "walked at laptop size");
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-b166-${testInfo.project.name}`;
  const club = await rf.makeClub(mark);
  try {
    const { event, players } = await rf.makeEvent(club, "Spring Medal", { stages: [{}], players: 3 });
    await rf.signIn(context, baseURL!, club, event.id);
    await page.goto(`/registration?bust=${Date.now()}`);

    // The fixture's names, never assumed: the first two players it made. Which sits higher on the screen is read.
    const boxes = players.slice(0, 2).map((p) => ({ p, box: page.getByLabel(`Handicap for ${p.name}`) }));
    for (const b of boxes) await expect(b.box, `${b.p.name} has no handicap box`).toBeVisible({ timeout: 20_000 });
    const tops = await Promise.all(boxes.map(async (b) => (await b.box.boundingBox())!.y));
    const [upper, lower] = tops[0] <= tops[1] ? boxes : [boxes[1], boxes[0]];

    const lowerRow = page.locator("tr").filter({ has: lower.box });
    const target = lowerRow.locator("label").filter({ hasText: /show name on public pages/ });
    // By its accessible name: the row also holds a "Select <name>" checkbox. One element, said before the press.
    const tick = lowerRow.getByRole("checkbox", { name: /show name on public pages/ });
    await expect(tick, "the row has not exactly one 'show name' box").toHaveCount(1);
    expect(
      (await rf.prisma.player.findUniqueOrThrow({ where: { id: lower.p.id } })).publicNameWithheld,
      "CONTROL: the target starts unticked, so a tick afterwards is the press",
    ).toBe(false);

    const refusal = page
      .locator('p[role="alert"]')
      .filter({ hasText: `${upper.p.name}: Enter the handicap as a number, like 12.4` });

    // 1. A figure that is refused, in the upper player's box.
    await upper.box.fill("three or so");
    await expect(refusal, "the refusal was said before any press (the box is still being typed in)").toHaveCount(0);

    // 2. The press, taken apart: DOWN blurs the box, UP is where the click is delivered.
    // The mouse works in the viewport: a control below the fold (the first CI run found it 128px below a 900px
    // screen) takes no press at all. Bring it on screen first, and say so if it still is not.
    await target.scrollIntoViewIfNeeded();
    const at = (await target.boundingBox())!;
    const screen = page.viewportSize()!;
    expect(at.y >= 0 && at.y + at.height <= screen.height, `PRECONDITION: the target is not on the screen (y ${at.y}, screen ${screen.height})`).toBe(true);
    await page.mouse.move(at.x + 6, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.up();

    // 3. It landed, and then the refusal is said, by name, in view. If it did not, say whether the control MOVED
    // (the fault: the line was drawn between the press and its release) or simply did not toggle.
    try {
      await expect(tick).toBeChecked({ timeout: 20_000 });
    } catch (e) {
      const now = await target.boundingBox();
      const moved = now ? Math.round(now.y - at.y) : NaN;
      throw new Error(
        moved !== 0
          ? `the press that left the box did not land: the control moved ${moved}px between the press and its release (the refusal was drawn too soon)`
          : `the control did not move, and still did not toggle: ${(e as Error).message}`,
      );
    }
    await expect(refusal, "the refusal was never said after the press").toBeVisible({ timeout: 20_000 });
    await expect(refusal, "the refusal is not on the screen of the person who pressed").toBeInViewport();
    await expect
      .poll(
        async () => (await rf.prisma.player.findUniqueOrThrow({ where: { id: lower.p.id } })).publicNameWithheld,
        { message: "the press landed on screen but nothing was stored", timeout: 20_000 },
      )
      .toBe(true);
    expect(
      (await rf.prisma.player.findUniqueOrThrow({ where: { id: upper.p.id } })).handicap,
      "a refused handicap changed what was stored",
    ).toBe(upper.p.handicap);
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

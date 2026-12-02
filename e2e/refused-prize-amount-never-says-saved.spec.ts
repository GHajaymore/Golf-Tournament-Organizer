import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";

/**
 * A REFUSED PRIZE AMOUNT IS SAID, STAYS SAID, AND NEVER HAS "SAVED" BESIDE IT (B137-c; gate 1 of #1270, finding F2).
 *
 * #1270 made every press on Prizes clear the refusals the screen holds, so a stale one cannot hide a true "Saved".
 * F2 was its first draft wiping a refusal the CLIENT had raised, too: the secretary typed a figure nobody can pay,
 * pressed another control, the refusal words went, the box went back to what is stored, and the screen said
 * "Saved". Only unit and guard tests pinned it. This is the browser's turn, as the secretary:
 *
 *   1. Add a prize with an amount of -5: the refusal is said beside Add, the box keeps the -5 she typed so she can
 *      correct it, nothing is added, and the badge never says Saved (right after the press, nor 2.6 s later, past
 *      the 2.4 s the badge stays up for).
 *   2. Type -5 into an existing prize's amount box and press "Flight winners" (a press that works on the server and
 *      adds nothing here, because the field has no flights). The press blurs the box first, which refuses the -5
 *      on the client; the press must NOT wipe that refusal. Its words stay, the box shows what is stored, and no
 *      Saved appears (the press itself is refused too: this field is not drawn into flights).
 *
 * The status is the badge, a live region reading exactly "Saved", never a button label or other words on the page.
 * Its own club and tournament (`zz-b137c`), deleted after.
 */

const WALKED = ["desktop", "phone"];

test("a refused prize amount stays said, the box is kept or restored as the screen says, and Saved never appears beside it", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-b137c-${testInfo.project.name}`;
  const club = await rf.makeClub(mark);
  try {
    const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}] });
    const cat = `${mark} Nearest the pin`;
    await rf.prisma.prize.create({ data: { eventId: event.id, category: cat, amount: 30 } });
    await rf.signIn(context, baseURL!, club, event.id);
    await page.goto(`/prizes?bust=${Date.now()}`);

    const prizeCount = () => rf.prisma.prize.count({ where: { eventId: event.id } });
    // The badge only (a live region), never a button or other words on the page that happen to be "Saved".
    const saved = page.locator('span[aria-live="polite"]').filter({ hasText: /^\s*Saved\s*$/ });
    const refusal = page.getByRole("alert").filter({ hasText: "A prize can't be less than nothing." }).locator("visible=true");
    const category = page.getByLabel("Category");
    const addAmount = page.getByLabel(/^Amount \(/);
    await expect(category, "Prizes has no Add form").toBeVisible({ timeout: 20_000 });

    // ── 1. Add with -5: said beside Add, the box keeps what was typed, nothing added, never Saved ──
    await category.fill(`${mark} Second`);
    await addAmount.fill("-5");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(refusal, "a refused Add did not say why").toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Add", exact: true }), "the refused press never settled").toBeEnabled({ timeout: 20_000 });
    await expect(addAmount, "the box lost what was typed").toHaveValue("-5");
    await expect(saved, "a refused Add says Saved (right after the press)").toHaveCount(0);
    await page.waitForTimeout(2_600);
    await expect(saved, "a refused Add says Saved (after the badge's own time)").toHaveCount(0);
    await expect(refusal, "the refusal went by itself").toBeVisible();
    await expect(addAmount, "the box lost what was typed, later").toHaveValue("-5");
    expect(await prizeCount(), "CONTROL: the refused Add stored a prize").toBe(1);

    // ── 2. -5 in a line's box, then a press: the client's refusal survives the press that blurred its box ──
    // A fresh screen: step 1's refusal beside Add is held until the next press (by design), so while it is up two
    // alerts carry these words and the amount's own is not the only one. Step 2 is about the line's refusal alone.
    await page.goto(`/prizes?bust=${Date.now()}`);
    // The row is drawn twice (a table and a list); one is on screen. It is drawn before anything is asked of what is absent.
    const box = page.getByLabel(`Amount for ${cat}`).locator("visible=true");
    await expect(box, "the prize is not on the screen").toHaveValue("30");
    await expect(refusal, "the reload kept step 1's refusal").toHaveCount(0);
    await box.fill("-5");
    // Leave the box first and let its refusal draw: the refusal is a line inserted above the structure buttons,
    // and a click whose mousedown blurs the box lands on a button that has moved by mouseup (no press happens).
    // The press that follows still has the client's refusal on screen to wipe, which is what F2 was.
    await box.blur();
    await expect(refusal, "the box did not refuse -5 on the client").toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /Flight winners/ }).click();
    // The server's refusal first, so the absence of Saved below is the end of a press and not a pass on nothing.
    await expect(
      page.getByRole("alert").filter({ hasText: "This field isn't drawn into flights yet" }).locator("visible=true"),
      "the press that cannot work did not say why",
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: /Flight winners/ }), "the refused press never settled").toBeEnabled({ timeout: 20_000 });
    await expect(refusal, "the press wiped the refusal of the amount (F2)").toBeVisible();
    await expect(box, "the box does not show what is stored").toHaveValue("30");
    await expect(saved, "the screen says Saved beside a refusal (F2, right after the press)").toHaveCount(0);
    await page.waitForTimeout(2_600);
    await expect(saved, "the screen says Saved beside a refusal (F2, after the badge's own time)").toHaveCount(0);
    await expect(refusal, "the amount's refusal went by itself").toBeVisible();
    expect((await rf.prisma.prize.findFirstOrThrow({ where: { eventId: event.id, category: cat } })).amount, "a refused amount changed what was stored").toBe(30);
    expect(await prizeCount(), "CONTROL: the refused press added lines").toBe(1);
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

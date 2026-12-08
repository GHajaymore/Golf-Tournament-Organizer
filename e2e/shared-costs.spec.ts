import { test, expect, type Page } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";

test.use({ storageState: join(process.cwd(), ".e2e", "player.json") });

/**
 * SHARED COSTS: A BILL ADDED, CHANGED, SETTLED, UNSETTLED AND TAKEN AWAY —
 * AND THE MONEY COMES BACK TO THE CENT.
 *
 * On a golf trip somebody pays for the buggies and somebody else for dinner,
 * and the app's job is to say who owes whom. It records money; it never moves
 * it. Five actions do all of that — `addExpense`, `updateExpense`,
 * `removeExpense`, `recordSettlement`, `removeSettlement` — and the first
 * measured round (2026-10-13) found no browser test performing any of them.
 * They had been tried by the wrong person (and refused); nobody had done them
 * as the right one and read the figure afterwards.
 *
 * The figure is the test. A member's Money screen leads with one number —
 * what they are owed, or owe — and every step below says in advance what that
 * number must become, from arithmetic done here rather than read off the app:
 *
 *   a bill is added, paid by me, split evenly   → I am owed the bill less my own share more
 *   it is changed to half                       → and that moves by half
 *   a handover to me is marked settled          → I am owed that much less; it is listed
 *                                                  as settled, with who recorded it
 *   that is undone                              → I am owed it again
 *   the bill is removed                         → and the number is EXACTLY what it was
 *                                                  before any of this
 *
 * The last line is the one a constant error cannot survive: whatever was added
 * must come off again to the cent (CLAUDE.md: an error that shifts every row
 * by the same amount is invisible to the eye).
 *
 * And the controls: a bill with no amount cannot be saved; one press of Remove
 * or Undo asks first and changes nothing.
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string };
const MARK = "zz-costs";
const BILL = `${MARK}: buggy hire for the day`;
const prisma = new PrismaClient();
const startedAt = new Date();

/** Whatever this spec left behind, if it stopped half way: the fixture's own money is every later spec's. */
async function sweep() {
  await prisma.expense.deleteMany({ where: { eventId: data.eventId, description: { startsWith: MARK } } });
  await prisma.settlement.deleteMany({ where: { eventId: data.eventId, settledAt: { gte: startedAt } } });
}
test.afterAll(async () => {
  await sweep();
  await prisma.$disconnect();
});

/** "$1,234.56" as cents. */
const cents = (text: string) => {
  const m = /\$([\d,]+)\.(\d\d)/.exec(text);
  if (!m) throw new Error(`no amount in "${text}"`);
  return Number(m[1].replace(/,/g, "")) * 100 + Number(m[2]);
};

/** The one number the screen leads with, signed: owed is positive, owing negative. */
async function standing(page: Page): Promise<number> {
  await page.goto(`/me/money?bust=${Date.now()}`);
  await expect(page.locator("main").getByText(/^You(’|')re owed$|^You owe$|^All square$|^You(’|')re square$/).first(), "the Money screen has not drawn where I stand").toBeVisible({ timeout: 20_000 });
  const head = (await page.locator("main").innerText()).split("\n").map((l) => l.trim()).filter(Boolean);
  const at = head.findIndex((l) => /^You(’|')re owed$|^You owe$|^All square$|^You(’|')re square$/.test(l));
  expect(at, `the Money screen does not lead with where I stand:\n${head.slice(0, 8).join("\n")}`).toBeGreaterThanOrEqual(0);
  if (/square/i.test(head[at])) return 0;
  return (/owed/.test(head[at]) ? 1 : -1) * cents(head[at + 1]);
}

test("a member adds a bill, changes it, settles and unsettles a handover, and removes the bill — and the money comes back to the cent", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await sweep();

  const before = await standing(page);
  const billsBefore = await prisma.expense.count({ where: { eventId: data.eventId } });

  // ── a bill with no amount cannot be saved ─────────────────────────────────
  await page.getByRole("button", { name: "Add an expense" }).click();
  const what = page.getByLabel("What was it for?");
  const amount = page.getByLabel("Amount", { exact: true });
  const save = page.getByRole("button", { name: "Save expense" });
  await what.fill(BILL);
  await expect(save, "CONTROL: a bill with no amount can be saved").toBeDisabled();
  await amount.fill("0");
  await expect(save, "CONTROL: a bill of nothing can be saved").toBeDisabled();

  // ── added: paid by me, split evenly between everybody it is shared with ───
  const payer = page.getByLabel("Who paid");
  const me = await payer.inputValue();
  expect(me, "the form does not start with me as the one who paid").toBeTruthy();
  const sharers = await page.getByRole("checkbox", { name: /^Shares for |^Include / }).count();
  // However many share it, a bill of ten each divides without a cent left over.
  const people = sharers || (await prisma.player.count({ where: { eventId: data.eventId, status: "confirmed" } }));
  expect(people, "nobody to share a bill with").toBeGreaterThan(1);
  const bill = people * 1000;
  await amount.fill((bill / 100).toFixed(2));
  await save.click();
  await expect(page.getByRole("button", { name: "Add an expense" }), "the bill was not saved: the form is still open").toBeVisible({ timeout: 20_000 });

  const stored = await prisma.expense.findMany({ where: { eventId: data.eventId, description: BILL }, include: { shares: true } });
  expect(stored.length, "the bill was stored more or fewer times than once").toBe(1);
  expect(stored[0].amountCents).toBe(bill);
  expect(stored[0].paidBy, "the bill is not recorded as paid by me").toBe(me);
  expect(stored[0].shares.length, "the bill is not shared between everybody on the form").toBe(people);
  expect(stored[0].shares.some((s) => s.playerId === me), "I am not one of those sharing my own bill").toBe(true);

  // I paid all of it and owe a share of it: I am owed the rest.
  const afterAdd = await standing(page);
  expect(afterAdd - before, `adding a bill of ${bill} cents between ${people} moved what I am owed by the wrong amount`).toBe(bill - bill / people);

  // ── changed to half ──────────────────────────────────────────────────────
  await page.locator("summary", { hasText: /^More:/ }).click();
  const line = page.locator("details", { hasText: BILL }).last();
  await line.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Amount", { exact: true }).fill((bill / 200).toFixed(2));
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("button", { name: "Add an expense" }), "the change was not saved").toBeVisible({ timeout: 20_000 });
  expect((await prisma.expense.findFirstOrThrow({ where: { eventId: data.eventId, description: BILL } })).amountCents, "the bill's new amount is not stored").toBe(bill / 2);
  expect(await prisma.expense.count({ where: { eventId: data.eventId } }), "changing a bill made a second one").toBe(billsBefore + 1);
  const afterEdit = await standing(page);
  expect(afterEdit - before, "halving the bill did not halve what it added to what I am owed").toBe((bill - bill / people) / 2);

  // ── a handover TO me is marked settled ───────────────────────────────────
  const settledBefore = await prisma.settlement.count({ where: { eventId: data.eventId } });
  const mine = page.locator("div", { has: page.getByRole("button", { name: "Mark settled" }) }).filter({ hasText: /\bYou\s*\$/ }).last();
  await expect(mine, "nobody is shown owing me anything, though I am owed").toBeVisible();
  const handed = cents(await mine.innerText());
  await mine.getByRole("button", { name: "Mark settled" }).click();
  await expect.poll(() => prisma.settlement.count({ where: { eventId: data.eventId } }), { timeout: 20_000, message: "the handover was not recorded" }).toBe(settledBefore + 1);
  const settlement = await prisma.settlement.findFirstOrThrow({ where: { eventId: data.eventId, settledAt: { gte: startedAt } }, orderBy: { settledAt: "desc" } });
  expect(settlement.cents, "the handover was recorded for a different amount from the one on the screen").toBe(handed);
  expect(settlement.toPlayerId, "the handover is not recorded as paid to me").toBe(me);
  expect(settlement.recordedBy, "the handover does not say who recorded it").toBeTruthy();
  const afterSettle = await standing(page);
  expect(afterSettle, "being handed money did not reduce what I am owed by that much").toBe(afterEdit - handed);

  // It is listed as settled, with who said so.
  await page.locator("summary", { hasText: /^More:/ }).click();
  const done = page.locator("div", { hasText: `recorded by ${settlement.recordedBy}` }).filter({ has: page.getByRole("button", { name: /Undo/ }) }).last();
  await expect(done, "the handover is not listed as settled with who recorded it").toBeVisible();

  // ── and undone: one press asks, and nothing has changed yet ──────────────
  await done.getByRole("button", { name: /Undo/ }).first().click();
  expect(await prisma.settlement.count({ where: { eventId: data.eventId } }), "one press undid a settlement without asking").toBe(settledBefore + 1);
  await done.getByRole("button", { name: "Undo it" }).click();
  await expect.poll(() => prisma.settlement.count({ where: { eventId: data.eventId } }), { timeout: 20_000, message: "the settlement was not undone" }).toBe(settledBefore);
  expect(await standing(page), "undoing the handover did not put back what I am owed").toBe(afterEdit);

  // ── the day on the bill reads as a date (2026-10-21) ─────────────────────
  // It was printed as the database keeps it, "2026-05-14", under handovers dated "May 14, 2026",
  // and on a phone it broke across two lines at the hyphen. A day somebody typed is already a day.
  await prisma.expense.updateMany({ where: { eventId: data.eventId, description: BILL }, data: { spentOn: "2026-05-14" } });
  await page.reload();

  // ── the bill is removed: asked first, then gone ──────────────────────────
  await page.locator("summary", { hasText: /^More:/ }).click();
  const again = page.locator("details", { hasText: BILL }).last();
  await expect(again, "the bill's day is not written as a date").toContainText(/May 14, 2026|14 May 2026|14\. Mai 2026/);
  expect(await again.innerText(), "the bill's day is printed as the database keeps it").not.toContain("2026-05-14");
  await again.getByRole("button", { name: "Remove" }).click();
  expect(await prisma.expense.count({ where: { eventId: data.eventId, description: BILL } }), "one press removed a bill without asking").toBe(1);
  await again.getByRole("button", { name: "Yes, remove it" }).click();
  await expect.poll(() => prisma.expense.count({ where: { eventId: data.eventId, description: BILL } }), { timeout: 20_000, message: "the bill was not removed" }).toBe(0);
  expect(await prisma.expenseShare.count({ where: { expenseId: stored[0].id } }), "the removed bill's shares are still stored").toBe(0);

  // ── to the cent ──────────────────────────────────────────────────────────
  expect(await standing(page), "after adding, changing, settling, undoing and removing, what I am owed is not what it was").toBe(before);
  expect(await prisma.expense.count({ where: { eventId: data.eventId } })).toBe(billsBefore);

  expect(errors, "the Money screen threw").toEqual([]);
});

/**
 * A BILL SPLIT BY SHARES: WHAT WAS TYPED IS WHAT IS STORED, TO THE CENT (follow-up to #1544, F2; QA gate on #1558).
 *
 * The shares box was bound to a number with a fallback of 0: a cleared 1 was 0 at once, React wrote "0" back, and
 * the 3 typed next read "03" or "30", and 30 shares were stored. Now, as the member who paid:
 *
 *   another player's box emptied and left     → said under it, in words that name them
 *   that player taken off the line (Pick)     → their box and its words go, and they do NOT hold Save back
 *   my own box cleared and 3 typed            → it reads 3
 *   Save expense                              → the line stores 3 for me and 1 for everybody else on it
 *
 * The bill is (3 + the others on the line) x $10, so every share is whole cents and the figures are worked here by
 * multiplication, not by the app's `splitExactly`: each person owes weight x 1000 cents, and what I am owed moves by
 * the bill less my 3000. The field is read from the screen and the rows, never assumed. The bill carries the spec's
 * mark and is deleted in a `finally`. Memory: the `page` fixture, one page.
 */
test("a bill split by shares: my cleared box retyped as 3 stores 3, a player taken off the line does not hold Save back, and the money is right to the cent", async ({ page }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size");
  test.setTimeout(180_000);
  const SHARES_BILL = `${MARK}: room for the night, by shares`;
  const UNIT = 1000;
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await sweep();
  try {
    const before = await standing(page);
    await page.getByRole("button", { name: "Add an expense" }).click();
    // The innermost section holding the form (an outer one, if any, comes first in the page).
    const form = page.locator("section", { has: page.getByLabel("What was it for?") }).last();
    await form.getByLabel("What was it for?").fill(SHARES_BILL);
    const me = await form.getByLabel("Who paid").inputValue();
    const myName = (await prisma.player.findUniqueOrThrow({ where: { id: me }, select: { name: true } })).name;

    await form.getByText("By shares", { exact: true }).click();
    await expect(form.getByRole("radio", { name: "By shares" })).toBeChecked();
    const boxes = form.getByRole("spinbutton", { name: /^Shares for / });
    await expect(boxes.first(), "the shares boxes are not drawn").toBeVisible();
    const names: string[] = [];
    for (let i = 0; i < (await boxes.count()); i++) names.push(((await boxes.nth(i).getAttribute("aria-label")) ?? "").replace(/^Shares for /, ""));
    expect(names.length, "the fixture's line needs three people, so one can be taken off and two still share").toBeGreaterThanOrEqual(3);
    expect(new Set(names).size, "two people on the line share a name").toBe(names.length);
    expect(names, "I am not on my own bill's line").toContain(myName);
    const leaving = names.filter((n) => n !== myName).at(-1)!;
    const onLine = names.filter((n) => n !== leaving);

    await test.step("another player's box emptied and left says so; taken off the line, the box and its words go", async () => {
      const box = form.getByLabel(`Shares for ${leaving}`, { exact: true });
      const words = form.locator('p[role="alert"]').filter({ hasText: `The share for ${leaving} is empty.` });
      await box.fill("");
      await box.press("Tab");
      await expect(words, "an emptied shares box said nothing").toHaveText(`The share for ${leaving} is empty. Type a whole number from 0 to 99.`);
      await expect(box, "the emptied box was refilled").toHaveValue("");
      await form.getByText("Pick", { exact: true }).click();
      await expect(form.getByRole("radio", { name: "Pick" })).toBeChecked();
      const chip = form.getByRole("button", { name: leaving, exact: true });
      await expect(chip).toHaveAttribute("aria-pressed", "true");
      await chip.click();
      await expect(chip, `${leaving} is still on the line`).toHaveAttribute("aria-pressed", "false");
      await expect(box).toHaveCount(0);
      await expect(words).toHaveCount(0);
    });

    await test.step("my own box cleared and 3 typed reads 3, never 03 or 30", async () => {
      const mine = form.getByLabel(`Shares for ${myName}`, { exact: true });
      await expect(mine).toHaveValue("1");
      await mine.fill("");
      await mine.pressSequentially("3");
      await expect(mine, "the cleared shares box was refilled beside what was typed").toHaveValue("3");
      await mine.press("Tab");
    });

    const bill = (3 + (onLine.length - 1)) * UNIT;
    await test.step("Save expense: stored as typed, and nobody's emptied box held it back", async () => {
      await form.getByLabel("Amount", { exact: true }).fill((bill / 100).toFixed(2));
      await form.getByRole("button", { name: "Save expense" }).click();
      await expect(page.getByRole("button", { name: "Add an expense" }), "Save expense did nothing: the form is still open").toBeVisible({ timeout: 20_000 });
    });

    await test.step("the stored weights, and every person's cents worked here by multiplication", async () => {
      const stored = await prisma.expense.findFirstOrThrow({ where: { eventId: data.eventId, description: SHARES_BILL }, include: { shares: true } });
      expect(stored.amountCents).toBe(bill);
      const people = await prisma.player.findMany({ where: { id: { in: stored.shares.map((s) => s.playerId) } }, select: { id: true, name: true } });
      const nameOf = new Map(people.map((p) => [p.id, p.name]));
      const weights = Object.fromEntries(stored.shares.map((s) => [nameOf.get(s.playerId), s.weight]));
      const wanted = Object.fromEntries(onLine.map((n) => [n, n === myName ? 3 : 1]));
      expect(weights, "the line's shares are not what was typed").toEqual(wanted);
      expect(stored.shares.every((s) => s.amountCents === null), "a shares line was stored as exact amounts").toBe(true);
      // Each person's cents: weight x $10 by construction, and they add up to the bill with no cent over.
      const cents = Object.fromEntries(onLine.map((n) => [n, wanted[n] * UNIT]));
      expect(Object.values(cents).reduce((a, c) => a + c, 0), "the worked shares do not add up to the bill").toBe(bill);
      // The app's own figure for me: I paid the bill and owe my 3 shares, so I am owed the rest.
      expect((await standing(page)) - before, `a bill of ${bill} cents with 3 shares of ${onLine.length + 2} mine moved what I am owed by the wrong amount`).toBe(bill - cents[myName]);
    });
    expect(errors, "the Money screen threw").toEqual([]);
  } finally {
    await prisma.expense.deleteMany({ where: { eventId: data.eventId, description: SHARES_BILL } });
  }
});

/**
 * PICK LEAVES ONE PERSON: A HIDDEN SHARES BOX NEVER HOLDS SAVE BACK (QA gate 2 on #1558).
 *
 * With one person on a line there is nothing to divide, so the Split choice and every shares box go; the mode
 * stays "shares" underneath. Save used to judge that person's box anyway, and a box emptied just before was
 * refused with no words on the screen: the press did nothing. Now, as the member who paid:
 *
 *   by shares, Pick, everybody off but me and one other  → two boxes
 *   my own box emptied and left                          → said under it
 *   the other taken off                                   → the Split choice, my box and its words go
 *   Save expense                                          → saved: the line is me alone, at the 1 share my box held
 *
 * Worked here, not by the app: I paid all of it and owe all of it, so what I am owed does not move. The field is
 * read from the screen and the rows. The bill carries the spec's mark and is deleted in a `finally`. Memory: the
 * `page` fixture, one page.
 */
test("Pick leaves one person: my emptied shares box, hidden with the split, does not hold Save back", async ({ page }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size");
  test.setTimeout(180_000);
  const SOLO_BILL = `${MARK}: my own range balls, by shares`;
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await sweep();
  try {
    const before = await standing(page);
    await page.getByRole("button", { name: "Add an expense" }).click();
    const form = page.locator("section", { has: page.getByLabel("What was it for?") }).last();
    await form.getByLabel("What was it for?").fill(SOLO_BILL);
    await form.getByLabel("Amount", { exact: true }).fill("12.00");
    const me = await form.getByLabel("Who paid").inputValue();
    const myName = (await prisma.player.findUniqueOrThrow({ where: { id: me }, select: { name: true } })).name;

    await form.getByText("By shares", { exact: true }).click();
    await expect(form.getByRole("radio", { name: "By shares" })).toBeChecked();
    const boxes = form.getByRole("spinbutton", { name: /^Shares for / });
    await expect(boxes.first(), "the shares boxes are not drawn").toBeVisible();
    const names: string[] = [];
    for (let i = 0; i < (await boxes.count()); i++) names.push(((await boxes.nth(i).getAttribute("aria-label")) ?? "").replace(/^Shares for /, ""));
    expect(new Set(names).size, "two people on the line share a name").toBe(names.length);
    expect(names, "I am not on my own bill's line").toContain(myName);
    const other = names.find((n) => n !== myName);
    expect(other, "the fixture's line needs somebody besides me").toBeTruthy();

    const mine = form.getByLabel(`Shares for ${myName}`, { exact: true });
    const words = form.locator('p[role="alert"]').filter({ hasText: `The share for ${myName} is empty.` });

    await test.step("Pick: everybody off but me and one other, and my own box emptied and left says so", async () => {
      await form.getByText("Pick", { exact: true }).click();
      await expect(form.getByRole("radio", { name: "Pick" })).toBeChecked();
      for (const n of names.filter((n) => n !== myName && n !== other)) {
        const chip = form.getByRole("button", { name: n, exact: true });
        await chip.click();
        await expect(chip, `${n} is still on the line`).toHaveAttribute("aria-pressed", "false");
      }
      await expect(boxes, "two people on the line, two shares boxes").toHaveCount(2);
      await mine.fill("");
      await mine.press("Tab");
      await expect(words, "my emptied shares box said nothing").toHaveText(`The share for ${myName} is empty. Type a whole number from 0 to 99.`);
    });

    await test.step("the other taken off: the Split choice, my box and its words all go", async () => {
      const chip = form.getByRole("button", { name: other!, exact: true });
      await chip.click();
      await expect(chip, `${other} is still on the line`).toHaveAttribute("aria-pressed", "false");
      await expect(form.getByRole("radio", { name: "By shares" }), "a line of one still offers a split").toHaveCount(0);
      await expect(mine).toHaveCount(0);
      await expect(words).toHaveCount(0);
    });

    await test.step("Save expense saves: the hidden box holds nothing back", async () => {
      await form.getByRole("button", { name: "Save expense" }).click();
      await expect(page.getByRole("button", { name: "Add an expense" }), "Save expense did nothing: a hidden shares box refused it in silence").toBeVisible({ timeout: 20_000 });
    });

    await test.step("stored as me alone, at the 1 share my box held, and what I am owed does not move", async () => {
      const stored = await prisma.expense.findFirstOrThrow({ where: { eventId: data.eventId, description: SOLO_BILL }, include: { shares: true } });
      expect(stored.amountCents).toBe(1200);
      expect(stored.paidBy).toBe(me);
      expect(stored.shares.map((s) => ({ playerId: s.playerId, weight: s.weight, amountCents: s.amountCents })), "the line is not me alone at one share").toEqual([{ playerId: me, weight: 1, amountCents: null }]);
      expect((await standing(page)) - before, "a bill I paid and owe all of moved what I am owed").toBe(0);
    });
    expect(errors, "the Money screen threw").toEqual([]);
  } finally {
    await prisma.expense.deleteMany({ where: { eventId: data.eventId, description: SOLO_BILL } });
  }
});

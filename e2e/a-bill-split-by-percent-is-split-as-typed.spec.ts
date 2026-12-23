import { test, expect, type Page } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";

test.use({ storageState: join(process.cwd(), ".e2e", "player.json") });

/**
 * D19-BILL-SPLIT, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 22 Dec 2026): a bill split BY PERCENT is split as
 * the percentages were typed. Walked as the member who paid the bill, on Money: Add an expense, By percent, a box per
 * person, Save; then the one number Money leads with.
 *
 * THE FAULT ON MAIN: the form rounds each box to a whole percent before it adds them up or sends them
 * (`MoneyClient.tsx`, `Math.round(... readDecimal(...))`). So 50.4 / 49.6 is stored as 50 / 50, 50 / 49.6 is accepted as
 * 100 and saved as an even split, and 33.4 / 33.3 / 33.3 or 12.5 / 12.5 / 37.5 / 37.5, which do come to exactly 100,
 * are refused as 99 and 102.
 *
 * THE ARITHMETIC, by hand and not through the app's divider: I paid the whole bill, so what I am owed moves by the bill
 * less MY share, which is the others' shares added up. A share is the bill times its percentage, to the cent; where
 * that leaves a fraction of a cent, the cents are whole and add up to the bill, and each is the nearest cent there is
 * to the exact share (both the largest-remainder rule and plain rounding give the same cents in every row below; no
 * row has a tie).
 *   $100.00   50.4 / 49.6 / 0 / 0           mine 50.40, the other 49.60              moves +4960
 *   $100.01   50.4 / 49.6 / 0 / 0           exact 50.40504 and 49.60496: 50.41/49.60  moves +4960
 *   $10.00    33.4 / 33.3 / 33.3 / 0        3.34 / 3.33 / 3.33                         moves +666
 *   $100.00   12.5 / 12.5 / 37.5 / 37.5     mine 12.50; 12.50 + 37.50 + 37.50          moves +8750
 *   $100.00   "50,4" / "49,6" (a decimal comma, as half the test countries write it)  moves +4960
 * Refused, with nothing saved: 50 / 49.6 (99.6%, "0.4% still to allocate"), 50.4 / 50 (100.4%, "0.4% over 100").
 * CONTROLS (green on main, `-g CONTROL`): 60 / 40 moves +4000; 60 / 30 is refused "10% still to allocate"; $10.01 in four
 * quarters moves +750 or +751 (a dead heat of a quarter cent each: one of the four takes the extra cent).
 *
 * RULED 22 Dec 2026 (Golf Product Lead, Q5): at most 2 decimal places, a third REFUSED in words ("Use up to 2 decimal
 * places, like 33.33."), never rounded (P8); a box below 0 refused in words ("A percentage can't be below 0.", P10); a 0%
 * box allowed, its person owing $0.00 and never in a $0.00 handover (CONTROL P9).
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string };
const MARK = "zz-money-five";
const prisma = new PrismaClient();

async function sweep() {
  await prisma.expense.deleteMany({ where: { eventId: data.eventId, description: { startsWith: MARK } } });
}
test.afterAll(async () => {
  await sweep();
  await prisma.$disconnect();
});
test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "walked once, at desk size: every row adds and removes a bill on the shared fixture");
  test.setTimeout(120_000);
  await sweep();
});

/** "$1,234.56" as cents. */
const cents = (text: string) => {
  const m = /\$([\d,]+)\.(\d\d)/.exec(text);
  if (!m) throw new Error(`no amount in "${text}"`);
  return Number(m[1].replace(/,/g, "")) * 100 + Number(m[2]);
};
const HEAD = /^You(’|')re owed$|^You owe$|^All square$|^You(’|')re square$/;

/** The one number Money leads with, signed: owed is positive, owing negative. */
async function standing(page: Page): Promise<number> {
  await page.goto(`/me/money?bust=${Date.now()}`);
  const main = page.locator("main");
  await expect(main.getByText(HEAD).first(), "Money has not drawn where I stand").toBeVisible({ timeout: 20_000 });
  const lines = (await main.innerText()).split("\n").map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => HEAD.test(l));
  if (/square/i.test(lines[at])) return 0;
  return (/owed/.test(lines[at]) ? 1 : -1) * cents(lines[at + 1]);
}

/**
 * Open the form, type the bill, choose By percent and type a box for each of the four on the line (Everyone, as the
 * form starts). `mine` is my box; `others` are the other three, in the field's order. Returns the Save button.
 */
async function aPercentBill(page: Page, what: string, amount: string, mine: string, others: readonly [string, string, string]) {
  await page.goto("/me/money");
  const main = page.locator("main");
  await main.getByRole("button", { name: "Add an expense" }).click();
  await main.getByLabel("What was it for?").fill(`${MARK}: ${what}`);
  await main.getByLabel("Amount", { exact: true }).fill(amount);
  const me = await main.getByLabel("Who paid").inputValue();
  expect(me, "the form does not start with me as the one who paid").toBeTruthy();
  const field = await prisma.player.findMany({ where: { eventId: data.eventId, status: "confirmed" }, orderBy: { seed: "asc" }, select: { id: true, name: true } });
  expect(field.length, "the fixture's field is not the four this walk is worked for").toBe(4);
  await main.locator("label.seg-opt", { hasText: /^\s*By percent\s*$/ }).click();
  await expect(main.getByRole("radio", { name: "By percent" }), "By percent was not chosen").toBeChecked();
  const rest = field.filter((p) => p.id !== me);
  for (const [i, p] of [field.find((f) => f.id === me)!, ...rest].entries()) {
    await main.getByLabel(`Percent for ${p.name}`, { exact: true }).fill(i === 0 ? mine : others[i - 1]);
  }
  return main.getByRole("button", { name: "Save expense" });
}

/** Who is on the open form's bill, in the order `aPercentBill` types them: me first, then the other three. */
async function onTheBill(page: Page) {
  const me = await page.locator("main").getByLabel("Who paid").inputValue();
  const field = await prisma.player.findMany({ where: { eventId: data.eventId, status: "confirmed" }, orderBy: { seed: "asc" }, select: { id: true, name: true } });
  const mine = field.find((f) => f.id === me);
  if (!mine) throw new Error("the one who paid is not in the field");
  return { mine, rest: field.filter((p) => p.id !== me) };
}

/** Save a bill the form accepts, wait for the whole answer, and say how far what I am owed moved. */
async function savedAndMoved(page: Page, before: number, what: string, save: ReturnType<Page["getByRole"]>) {
  await expect(save, "a split that comes to exactly 100% was refused").toBeEnabled({ timeout: 5_000 });
  await save.click();
  await expect.poll(() => prisma.expense.count({ where: { eventId: data.eventId, description: `${MARK}: ${what}` } }), { timeout: 20_000, message: "the bill was not saved" }).toBe(1);
  await expect(page.locator("main").getByRole("button", { name: "Add an expense" }), "the form did not close after saving").toBeVisible({ timeout: 20_000 });
  return (await standing(page)) - before;
}

test("P1 $100.00 at 50.4 / 49.6 is stored as typed: what I am owed moves by $49.60, not $50.00", async ({ page }) => {
  const errors: string[] = [];
  watchPageErrors(page, errors);
  try {
    const before = await standing(page);
    const save = await aPercentBill(page, "p1 dinner", "100.00", "50.4", ["49.6", "0", "0"]);
    expect(await savedAndMoved(page, before, "p1 dinner", save), "the percentages were rounded to whole ones").toBe(4960);
    expect(errors).toEqual([]);
  } finally {
    await sweep();
  }
});

test("P2 an odd cent: $100.01 at 50.4 / 49.6 moves by $49.60 (the exact 49.60496 to the cent)", async ({ page }) => {
  try {
    const before = await standing(page);
    const save = await aPercentBill(page, "p2 dinner", "100.01", "50.4", ["49.6", "0", "0"]);
    expect(await savedAndMoved(page, before, "p2 dinner", save)).toBe(4960);
  } finally {
    await sweep();
  }
});

test("P3 $10.00 at 33.4 / 33.3 / 33.3 comes to 100% and is saved: moves by $6.66", async ({ page }) => {
  try {
    const before = await standing(page);
    const save = await aPercentBill(page, "p3 buggies", "10.00", "33.4", ["33.3", "33.3", "0"]);
    expect(await savedAndMoved(page, before, "p3 buggies", save)).toBe(666);
  } finally {
    await sweep();
  }
});

test("P4 $100.00 at 12.5 / 12.5 / 37.5 / 37.5 comes to 100% and is saved: moves by $87.50", async ({ page }) => {
  try {
    const before = await standing(page);
    const save = await aPercentBill(page, "p4 range balls", "100.00", "12.5", ["12.5", "37.5", "37.5"]);
    expect(await savedAndMoved(page, before, "p4 range balls", save)).toBe(8750);
  } finally {
    await sweep();
  }
});

test("P5 50 / 49.6 comes to 99.6%: refused in words beside the boxes, and nothing is saved", async ({ page }) => {
  try {
    const save = await aPercentBill(page, "p5 short", "100.00", "50", ["49.6", "0", "0"]);
    await expect(page.locator("main").getByText("0.4% still to allocate"), "the missing 0.4% was not said").toBeVisible();
    await expect(save, "a split of 99.6% could be saved").toBeDisabled();
    expect(await prisma.expense.count({ where: { eventId: data.eventId, description: { startsWith: MARK } } })).toBe(0);
  } finally {
    await sweep();
  }
});

test("P6 50.4 / 50 comes to 100.4%: refused in words, and nothing is saved", async ({ page }) => {
  try {
    const save = await aPercentBill(page, "p6 over", "100.00", "50.4", ["50", "0", "0"]);
    await expect(page.locator("main").getByText("0.4% over 100"), "the extra 0.4% was not said").toBeVisible();
    await expect(save, "a split of 100.4% could be saved").toBeDisabled();
  } finally {
    await sweep();
  }
});

test("P7 a decimal comma: $100.00 at 50,4 / 49,6 moves by $49.60", async ({ page }) => {
  try {
    const before = await standing(page);
    const save = await aPercentBill(page, "p7 comma", "100.00", "50,4", ["49,6", "0", "0"]);
    expect(await savedAndMoved(page, before, "p7 comma", save)).toBe(4960);
  } finally {
    await sweep();
  }
});

test("P8 a third decimal place, 33.333 / 33.333 / 33.334: refused in words, never rounded, and nothing is saved", async ({ page }) => {
  // Ruled 22 Dec (Q5): a percentage takes at most 2 decimal places, and a third is REFUSED in words. Main rounds each box
  // to a whole percent, 33 / 33 / 33, and says "1% still to allocate", which is not what was typed.
  try {
    const save = await aPercentBill(page, "p8 three places", "10.00", "33.333", ["33.333", "33.334", "0"]);
    await expect(page.locator("main").getByText("Use up to 2 decimal places, like 33.33."), "a third decimal place was not refused in words").toBeVisible();
    await expect(save, "a percentage with three decimal places could be saved").toBeDisabled();
    expect(await prisma.expense.count({ where: { eventId: data.eventId, description: { startsWith: MARK } } })).toBe(0);
  } finally {
    await sweep();
  }
});

test("P10 a minus in a box, -5 / 105: refused in words (\"can't be below 0\"), never clamped to 0 unsaid", async ({ page }) => {
  // Ruled 22 Dec (Q5): "A percentage can't be below 0." if the box takes a minus at all. Main's box is text, takes "-5"
  // and clamps it to 0 without a word (then 105% is "5% over 100"). If the cure's box refuses the minus as it is typed,
  // that is asserted instead: the box does not hold one. Either way Save stays off and nothing is stored.
  try {
    const save = await aPercentBill(page, "p10 minus", "100.00", "-5", ["105", "0", "0"]);
    const { mine } = await onTheBill(page);
    const main = page.locator("main");
    const held = await main.getByLabel(`Percent for ${mine.name}`, { exact: true }).inputValue();
    if (held.includes("-")) {
      await expect(main.getByText(/A percentage can(’|')t be below 0\./), "a minus was taken and not refused in words").toBeVisible();
    } else {
      expect(held, "the box dropped what was typed instead of refusing the minus alone").toBe("5");
    }
    await expect(save, "a split with a minus in it could be saved").toBeDisabled();
    expect(await prisma.expense.count({ where: { eventId: data.eventId, description: { startsWith: MARK } } })).toBe(0);
  } finally {
    await sweep();
  }
});

test("CONTROL P9 a 0% box is on the trip, not on this bill: the two at 0% owe $0.00, and no $0.00 handover is shown", async ({ page }) => {
  // Ruled 22 Dec (Q5): a 0% box is allowed. Worked by hand: a share is the bill times its percentage, $100.00 x 0% =
  // $0.00, so each of the two owes nothing on this bill whatever the other two boxes are rounded to (green on main, which
  // stores 50 / 50 / 0 / 0). The fixture's own bill already names them in the settle-up, so "named in no line" is held
  // here as: their stored share is nothing, and no handover of $0.00 is drawn.
  try {
    const before = await standing(page);
    const save = await aPercentBill(page, "c-p9 zero", "100.00", "50.4", ["49.6", "0", "0"]);
    const { rest } = await onTheBill(page);
    await savedAndMoved(page, before, "c-p9 zero", save);
    const shares = await prisma.expenseShare.findMany({
      where: { expense: { eventId: data.eventId, description: `${MARK}: c-p9 zero` } },
      select: { playerId: true, weight: true, amountCents: true },
    });
    for (const p of [rest[1], rest[2]]) {
      const row = shares.find((s) => s.playerId === p.id);
      expect({ weight: row?.weight ?? 0, cents: row?.amountCents ?? 0 }, `${p.name} at 0% was given a share of the bill`).toEqual({ weight: 0, cents: 0 });
    }
    // Each handover is one row beside its own Mark settled press (`standing` has drawn the page).
    const handovers = page.locator("main").getByRole("button", { name: "Mark settled", exact: true }).locator("xpath=..");
    for (const row of await handovers.all()) await expect(row, "a $0.00 handover was drawn").not.toContainText(/\$0\.00(?!\d)/);
  } finally {
    await sweep();
  }
});

test("CONTROL whole percentages: $100.00 at 60 / 40 moves by $40.00", async ({ page }) => {
  try {
    const before = await standing(page);
    const save = await aPercentBill(page, "c1 whole", "100.00", "60", ["40", "0", "0"]);
    expect(await savedAndMoved(page, before, "c1 whole", save)).toBe(4000);
  } finally {
    await sweep();
  }
});

test("CONTROL 60 / 30 comes to 90%: refused, 10% still to allocate", async ({ page }) => {
  try {
    const save = await aPercentBill(page, "c2 short", "100.00", "60", ["30", "0", "0"]);
    await expect(page.locator("main").getByText("10% still to allocate")).toBeVisible();
    await expect(save).toBeDisabled();
  } finally {
    await sweep();
  }
});

test("CONTROL an odd cent in four quarters: $10.01 moves by $7.50 or $7.51, never more or less", async ({ page }) => {
  try {
    const before = await standing(page);
    const save = await aPercentBill(page, "c3 quarters", "10.01", "25", ["25", "25", "25"]);
    const moved = await savedAndMoved(page, before, "c3 quarters", save);
    expect([750, 751], `moved by ${moved}`).toContain(moved);
  } finally {
    await sweep();
  }
});

import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { pressRadio } from "./press-radio";

/**
 * A SHARED COST SPLIT "BY PERCENT" IS KEPT AS TYPED, TO THE CENT (QA gate 1 on #1563, 7 Dec 2026).
 *
 * Finding F5 (TOP, money): the form rounded every percentage to a whole number and accepted the split when the
 * rounded figures came to 100, so 50.4 / 49.6 was stored as 50 / 50 and 33.3 / 33.3 / 33.4 as an even three-way
 * split. Now a percentage is read once, as hundredths of a percent, kept as typed, and a third decimal place is
 * refused in words.
 *
 * Zz Ailsa, who keeps this trip's book, adds a bill of $100.01 shared by three, By percent, 33.33 / 33.33 / 33.34.
 * EXPECTED, WORKED FROM THE ARITHMETIC AND NOT FROM THE APP: each share is bill x percent. In hundredths of a cent
 * the bill is 10001 cents, so Ailsa's and Bram's are 10001 x 33.33% = 3333.3333 cents and Cara's is
 * 10001 x 33.34% = 3334.3334. Whole cents are 3333 + 3333 + 3334 = 10000, one cent short of the bill, and the
 * cent left goes to the largest remainder (.3334, Cara's). So the lines read 33.33, 33.33 and 33.35, and they
 * add to the bill exactly: the one absolute row is Cara at $33.35.
 *
 *   the line      each person's amount on the list as worked above, summing to $100.01; stored 3333 / 3333 / 3334 weights
 *   Edit          reopens the line as the percentages typed: 33.33, 33.33, 33.34 in the boxes (not 3333 shares)
 *   a refusal     33.333 in a box is refused in words, naming the player, beside the box; Save does not record; nothing stored
 *
 * Decimals only here: the 50.4 / 49.6 figures of the gate and "12,5" in a decimal-comma country are held by
 * `percent-split.test.ts` (and the six-country rounds read the form's own number format).
 *
 * Its own club, tournament, three invented players, deleted afterwards. Light: one page.
 */

test.describe.configure({ mode: "serial" });
test.use({ serviceWorkers: "block" });

const prisma = new PrismaClient();
const MARK = "zz-percent-split";
const BILL = `${MARK}: minibus for the day`;
const ids = { org: "", event: "", users: [] as string[], players: [] as string[] };
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
let cookie = "";
const NAMES = ["Zz Ailsa", "Zz Bram", "Zz Cara"];

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Away Day`,
      status: "live",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${Date.now()}`,
      moneyMode: "split",
    },
  });
  ids.event = event.id;
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} group`, position: 0 } });
  const players = [];
  for (const [i, name] of NAMES.entries()) {
    players.push(
      await prisma.player.create({
        data: { eventId: event.id, groupId: group.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
      }),
    );
  }
  ids.players = players.map((p) => p.id);
  const ailsa = await prisma.user.create({ data: { email: players[0].email, name: "Zz Ailsa", password: "x:unusable" } });
  await prisma.account.create({ data: { eventId: event.id, email: players[0].email, name: "Zz Ailsa", role: "admin" } });
  ids.users = [ailsa.id];
  cookie = sign(signedInNow(ailsa.id));
});

test.afterAll(async () => {
  try {
    if (ids.event) {
      await prisma.expense.deleteMany({ where: { eventId: ids.event } });
      await prisma.event.deleteMany({ where: { id: ids.event } });
    }
    if (ids.users.length) await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

async function openMoney(page: Page, baseURL: string) {
  await page.context().clearCookies();
  await page.context().addCookies([
    { name: "ng_session", value: cookie, url: baseURL },
    { name: "ng_active_event", value: sign(ids.event), url: baseURL },
  ]);
  await page.goto(`/me/money?bust=${Date.now()}`);
  await expect(page.getByRole("button", { name: "Add an expense" }), "the Money screen has not drawn").toBeVisible({ timeout: 30_000 });
}

/** The form, open, with the bill typed and "By percent" chosen. */
async function startPercentBill(page: Page, amount: string) {
  await page.getByRole("button", { name: "Add an expense" }).click();
  await page.getByLabel("What was it for?").fill(BILL);
  await page.getByLabel("Amount", { exact: true }).fill(amount);
  await pressRadio(page.getByRole("radio", { name: "By percent" }));
  for (const name of NAMES) await expect(page.getByLabel(`Percent for ${name}`), `no percent box for ${name}`).toBeVisible();
}

const cents = (text: string) => {
  const m = /\$([\d,]+)\.(\d\d)/.exec(text);
  if (!m) throw new Error(`no amount in "${text}"`);
  return Number(m[1].replace(/,/g, "")) * 100 + Number(m[2]);
};

test("a bill split By percent with decimals is listed to the cent and adds to the bill; Edit reopens the percentages typed", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await openMoney(page, baseURL!);
  await startPercentBill(page, "100.01");
  await page.getByLabel("Percent for Zz Ailsa").fill("33.33");
  await page.getByLabel("Percent for Zz Bram").fill("33.33");
  await page.getByLabel("Percent for Zz Cara").fill("33.34");
  const save = page.getByRole("button", { name: "Save expense" });
  await expect(save, "33.33 + 33.33 + 33.34 is 100% and was not accepted").toBeEnabled();
  await save.click();
  await expect(page.getByRole("button", { name: "Add an expense" }), "the bill was not saved: the form is still open").toBeVisible({ timeout: 20_000 });

  await test.step("stored as typed: 3333 / 3333 / 3334 hundredths of a percent, and the cents add to the bill", async () => {
    const stored = await prisma.expense.findMany({ where: { eventId: ids.event, description: BILL }, include: { shares: true } });
    expect(stored.length, "the bill was stored more or fewer times than once").toBe(1);
    expect(stored[0].amountCents).toBe(10001);
    const weightOf = (i: number) => stored[0].shares.find((s) => s.playerId === ids.players[i])?.weight;
    expect([weightOf(0), weightOf(1), weightOf(2)], "the percentages were not kept as typed").toEqual([3333, 3333, 3334]);
  });

  await test.step("the list says 33.33, 33.33 and 33.35, and those add to $100.01", async () => {
    const line = page.locator("details", { hasText: BILL }).last();
    await expect(line).toBeVisible();
    const lines = (await line.innerText()).split("\n").map((l) => l.trim()).filter(Boolean);
    const amountOf = (name: string) => {
      const at = lines.indexOf(name);
      expect(at, `${name} is not listed on the bill:\n${lines.join("\n")}`).toBeGreaterThanOrEqual(0);
      return cents(lines[at + 1]);
    };
    const got = NAMES.map(amountOf);
    expect(got, "the list does not read 33.33 / 33.33 / 33.35 (the odd cent to the largest remainder)").toEqual([3333, 3333, 3335]);
    expect(got.reduce((a, b) => a + b, 0), "the lines do not add to the bill to the cent").toBe(10001);
  });

  await test.step("Edit reopens the line as the percentages typed", async () => {
    const line = page.locator("details", { hasText: BILL }).last();
    await line.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByRole("radio", { name: "By percent" }), "the line did not reopen as a percent line").toBeChecked({ timeout: 10_000 });
    await expect(page.getByLabel("Percent for Zz Ailsa")).toHaveValue("33.33");
    await expect(page.getByLabel("Percent for Zz Bram")).toHaveValue("33.33");
    await expect(page.getByLabel("Percent for Zz Cara")).toHaveValue("33.34");
  });

  expect(errors, "the Money screen threw").toEqual([]);
});

test("33.333 is refused in words beside the box, Save is not offered, and nothing is stored", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await prisma.expense.deleteMany({ where: { eventId: ids.event } });
  await openMoney(page, baseURL!);
  await startPercentBill(page, "100.00");
  await page.getByLabel("Percent for Zz Ailsa").fill("33.33");
  await page.getByLabel("Percent for Zz Bram").fill("33.33");
  await page.getByLabel("Percent for Zz Cara").fill("33.333");
  // At the place it was typed, naming the player, in the form's own words (`PERCENT_BOX_WORDS.places`).
  await expect(page.getByText("Zz Cara: the percentage takes at most 2 decimal places, like 33.33."), "the third decimal place was not refused in words").toBeVisible();
  await expect(page.getByRole("button", { name: "Save expense" }), "a refused percentage can be saved").toBeDisabled();
  // The form is drawn (the refusal is on it), so an empty ledger now means nothing was stored.
  expect(await prisma.expense.count({ where: { eventId: ids.event } }), "a refused split was stored").toBe(0);

  await test.step("typed to two places, it is taken", async () => {
    await page.getByLabel("Percent for Zz Cara").fill("33.34");
    await expect(page.getByRole("button", { name: "Save expense" })).toBeEnabled();
    await expect(page.getByText(/the percentage takes at most/)).toHaveCount(0);
  });
  expect(errors, "the Money screen threw").toEqual([]);
});

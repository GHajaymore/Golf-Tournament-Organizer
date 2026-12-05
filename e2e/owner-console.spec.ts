import { createHmac } from "node:crypto";
import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { innerTextsOf } from "./firefox-two-worlds";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { E2E_OWNER_EMAIL } from "./owner-email.mjs";
import { EARLY_LIST, OWNER_CARD } from "../src/lib/go-live";
import { JOB_WORDS } from "../src/lib/ai-config";
import { PLANS, WORLD_REGION_ID, effectivePrice, parsePricingOverrides } from "../src/lib/plans";

/**
 * THE OWNER CONSOLE, AS THE OWNER USES IT (2026-10-21).
 *
 * `setClubPlan`, `saveTierPrices`, `saveTierLimits`, `createDiscountCode` and
 * `setDiscountCodeActive` were performed by no browser test — the test server
 * had no owner, so `/owner` was a 404 to every test. It has one now, an
 * invented address (`e2e/owner-email.mjs`).
 *
 *   a club's tier, for a name nobody has → refused, in words, beside the button
 *   a club's tier                         → the club's subscription is that tier
 *   Birdie's monthly price                → stored, and on the screen after a reload
 *   a region, the months billed, passes   → stored; a country in two regions refused
 *   each of the four tabs                 → opens by its own address
 *   a tier's limit                        → stored
 *   a discount code                       → made, shown, listed; turned off; on
 *   somebody who is not the owner         → /owner is not there for them
 *
 * PRICES AND LIMITS ARE THE WHOLE APP'S, so the two settings rows are read
 * before and put back exactly as they were, whatever happens; the club and the
 * codes are this spec's own and are removed.
 */

test.describe.configure({ mode: "serial" });

const prisma = new PrismaClient();
const MARK = "zz-owner-console";
const CLUB = `${MARK} Heathfield Golf Club`;
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
const ids = { org: "", owner: "", stranger: "" };
const cookies = { owner: "", stranger: "" };
const saved: Record<string, { value: string } | null> = {};

const started = new Date(Date.now() - 1000);

async function cleanup() {
  await prisma.discountCode.deleteMany({ where: { label: { startsWith: MARK } } });
  // The early-list step's own rows: its two notes, any send it recorded, and the code(s) the press made.
  await prisma.earlyListSend.deleteMany({ where: { email: { startsWith: MARK } } });
  await prisma.interestRequest.deleteMany({ where: { email: { startsWith: MARK } } });
  await prisma.discountCode.deleteMany({ where: { label: EARLY_LIST.codeLabel, createdAt: { gte: started } } });
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  await prisma.subscription.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await prisma.user.deleteMany({ where: { OR: [{ email: E2E_OWNER_EMAIL }, { email: { startsWith: MARK } }] } });
}

test.beforeAll(async () => {
  await cleanup();
  for (const key of ["pricing", "limits", "signins", "offers", "ai-budget-cents"]) {
    saved[key] = await prisma.platformSetting.findUnique({ where: { key }, select: { value: true } });
  }
  ids.org = (await prisma.organization.create({ data: { name: CLUB, kind: "club" } })).id;
  const owner = await prisma.user.create({ data: { email: E2E_OWNER_EMAIL, name: "Zz Owner", password: "x:unusable" } });
  const stranger = await prisma.user.create({ data: { email: `${MARK}-stranger@example.invalid`, name: "Zz Stranger", password: "x:unusable" } });
  ids.owner = owner.id;
  ids.stranger = stranger.id;
  cookies.owner = sign(signedInNow(owner.id));
  cookies.stranger = sign(signedInNow(stranger.id));
});

test.afterAll(async () => {
  try {
    // The whole app's prices, limits and launch switch, back exactly as they were.
    for (const key of ["pricing", "limits", "signins", "offers", "ai-budget-cents"]) {
      const was = saved[key];
      if (was) await prisma.platformSetting.upsert({ where: { key }, update: { value: was.value }, create: { key, value: was.value } });
      else await prisma.platformSetting.deleteMany({ where: { key } });
    }
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

test("the owner sets a club's tier, a price, a limit, and makes, pauses and restarts a discount code", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "owner");
  const open = async (tab = "overview", ready?: ReturnType<typeof page.locator>) => {
    await page.goto(`/owner?tab=${tab}&bust=${Date.now()}`);
    if (ready) await expect(ready, `${tab} has not drawn the control the next step uses`).toBeVisible({ timeout: 20_000 });
  };

  await test.step("somebody who is not the owner finds nothing there", async () => {
    await page.context().addCookies([{ name: "ng_session", value: cookies.stranger, url: baseURL! }]);
    const res = await page.goto(`/owner?bust=${Date.now()}`);
    expect(res?.status(), "the owner console answered somebody else").toBe(404);
  });

  await page.context().clearCookies();
  await page.context().addCookies([{ name: "ng_session", value: cookies.owner, url: baseURL! }]);

  /**
   * THE LAUNCH SWITCH (Ajay, 2026-10-21: "make sure its an easy control which we can flip back").
   * This server is not production, so nothing is held here whatever the switch says — the card says
   * so — but the press is the same press, and the row it writes is the one production reads (what the
   * row DOES is held to real rows in `the-launch-switch.audit.test.ts`).
   */
  // What each held page then SAYS, both ways, is walked by `go-live-switch.spec.ts` on a server that holds.
  await test.step("the go-live switch: live, then held again — each asked first in a dialog, each said", async () => {
    await prisma.platformSetting.deleteMany({ where: { key: "signins" } });
    await open("accounts", page.locator("#accounts"));
    const card = page.locator("#accounts");
    await expect(card).toContainText(OWNER_CARD.held);
    await expect(card, "the card does not say this server never holds accounts").toContainText("never holds accounts");
    await expect(card).toContainText(OWNER_CARD.willGoLive);
    await card.getByRole("button", { name: OWNER_CARD.goLive }).click();
    expect(await prisma.platformSetting.findUnique({ where: { key: "signins" } }), "one press went live without asking").toBeNull();
    await page.getByRole("dialog", { name: OWNER_CARD.goLiveTitle }).getByRole("button", { name: OWNER_CARD.goLiveConfirm }).click();
    await expect(card.getByRole("status")).toContainText(OWNER_CARD.wentLive);
    await expect.poll(async () => (await prisma.platformSetting.findUnique({ where: { key: "signins" } }))?.value).toBe("open");
    await open("accounts", page.locator("#accounts"));
    await expect(page.locator("#accounts")).toContainText("Live since ");
    await page.locator("#accounts").getByRole("button", { name: OWNER_CARD.holdAgain }).click();
    await page.getByRole("dialog", { name: OWNER_CARD.holdTitle }).getByRole("button", { name: OWNER_CARD.holdConfirm }).click();
    await expect(page.locator("#accounts").getByRole("status")).toContainText(OWNER_CARD.heldAgain);
    await expect.poll(async () => (await prisma.platformSetting.findUnique({ where: { key: "signins" } }))?.value).toBe("held");
  });

  /**
   * CHECK AI (`checkAiAccount`, 2026-11-03). The servers that run this spec hold no AI key, so the
   * press reaches no API: every job must come back on its own line, NOT OK, with the reason in words.
   * A line that said OK here would be a check that passes without asking anybody. The real call per
   * job, with a key, is the owner's press on the preview (`docs/ai-account.md`).
   */
  await test.step("Check AI: one line per job, each saying why it is off when there is no key", async () => {
    await open("accounts", page.getByRole("region", { name: "AI account" }));
    const card = page.getByRole("region", { name: "AI account" });
    await expect(card).toContainText("Sends each AI job one tiny real request.");
    await card.getByRole("button", { name: "Check AI" }).click();
    const lines = card.getByRole("status").getByRole("listitem");
    await expect(lines.first()).toBeVisible({ timeout: 30_000 });
    const said = await innerTextsOf(lines); // not allInnerTexts: Firefox 159 crashes on it (firefox-two-worlds.ts; tripwire at Playwright 1.66)
    for (const job of Object.values(JOB_WORDS)) {
      const line = said.find((l) => l.startsWith(`${job}:`));
      expect(line, `no line for ${job}`).toBeTruthy();
      expect(line, `${job} said OK with no key`).not.toMatch(/: OK ·/);
      expect(line!.length, `${job} gave no reason`).toBeGreaterThan(job.length + 3);
    }
    await expect(card.getByRole("alert")).toHaveCount(0);
  });

  /**
   * THE AI BUDGET (`setAiBudget`, 2026-11-03: Ajay, "let's set the budget to $20 / month. make it
   * configurable in owner's console"). $20.00 with no row; a figure over the $1,000 ceiling is refused
   * in words and saves nothing; $12.34 is saved, written to the row in cents, and read back on the card
   * after a fresh load; then put back. The row itself is restored exactly in `afterAll`. That a spent
   * budget stops the next call is proved against real rows in `the-ai-budget-stops-the-call.audit.test.ts`.
   */
  await test.step("the AI budget: $20.00 unset, a refusal in words, $12.34 saved and read back, restored", async () => {
    const KEY = "ai-budget-cents";
    const row = async () => (await prisma.platformSetting.findUnique({ where: { key: KEY } }))?.value ?? null;
    await prisma.platformSetting.deleteMany({ where: { key: KEY } });
    await open("accounts", page.getByRole("region", { name: "AI account" }));
    let card = page.getByRole("region", { name: "AI account" });
    await expect(card.locator("p", { hasText: "spent of" })).toContainText("spent of $20.00");
    let box = card.getByLabel("Monthly AI budget (US dollars)");
    await expect(box).toHaveValue("20.00");
    await expect(card).toContainText("$0 turns AI off for everyone.");

    await box.fill("1000.01");
    await card.getByRole("button", { name: "Save budget" }).click();
    await expect(card.getByRole("alert")).toHaveText("The budget can be at most $1,000.00 a month.");
    expect(await row(), "a refused budget was saved").toBeNull();

    await box.fill("12.34");
    await card.getByRole("button", { name: "Save budget" }).click();
    await expect(card.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect.poll(row).toBe("1234");
    await open("accounts", page.getByRole("region", { name: "AI account" }));
    card = page.getByRole("region", { name: "AI account" });
    await expect(card.locator("p", { hasText: "spent of" })).toContainText("spent of $12.34");
    box = card.getByLabel("Monthly AI budget (US dollars)");
    await expect(box).toHaveValue("12.34");

    await box.fill("20");
    await card.getByRole("button", { name: "Save budget" }).click();
    await expect(card.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect.poll(row).toBe("2000");
  });

  /**
   * THE EARLY-LIST PRESS (`sendEarlyListCodes`). Shown only once live and only while somebody is owed
   * a code. The press sends to EVERY owed address, and this database is shared, so the step makes sure
   * the only ones owed are its own: a person is owed a code only if their note was written BEFORE the
   * switch went live, so the switch row's `updatedAt` is set back to 2000-01-01 and the two notes are
   * dated 1999. Every other note (all written since) is then "after launch" and owed nothing.
   * NO MAIL LEAVES: both servers that run this spec are started with `RESEND_API_KEY=""`, so the
   * sender answers "Email isn't configured" — the press then walks its refusal path (the row it
   * claimed is removed and the code it made is switched off), which is what is asserted. The success
   * path, with the sender replaced, is held to real rows in `early-list-codes.audit.test.ts`.
   */
  await test.step("the early-list press: preview, ask, send — and a refused send records nothing", async () => {
    const A = `${MARK}-a@example.invalid`;
    const B = `${MARK}-b@example.invalid`;
    const longAgo = new Date("1999-12-30T12:00:00Z");
    await prisma.interestRequest.create({ data: { name: "Zz Ann", email: A, club: "Zz Club", role: "secretary", createdAt: longAgo } });
    await prisma.interestRequest.create({ data: { name: "Zz Bo", email: B, club: "Zz Club", role: "society", createdAt: new Date(longAgo.getTime() + 1000) } });
    await prisma.platformSetting.upsert({ where: { key: "signins" }, update: { value: "open" }, create: { key: "signins", value: "open" } });
    await prisma.$executeRaw`UPDATE "PlatformSetting" SET "updatedAt" = ${new Date("2000-01-01T00:00:00Z")} WHERE "key" = 'signins'`;

    await open("accounts", page.locator("#early-list"));
    const section = page.locator("#early-list");
    await expect(section, "somebody is owed a code, so the section is drawn").toBeVisible();
    await expect(section).toContainText("2 on the early list are waiting for their code");
    await expect(section).toContainText(EARLY_LIST.previewTo("Zz Ann"));
    await expect(section).toContainText(EARLY_LIST.email.subject);

    await section.getByRole("button", { name: /^Send 2 codes/ }).click();
    expect(await prisma.earlyListSend.count({ where: { email: { startsWith: MARK } } }), "one press sent without asking").toBe(0);
    await page.getByRole("dialog", { name: EARLY_LIST.confirmTitle }).getByRole("button", { name: EARLY_LIST.confirm }).click();

    // The mail service is not configured on this server, so the first send is refused and the press stops there.
    await expect(section.getByRole("status")).toContainText(EARLY_LIST.failed(0, "Email isn't configured on this server."), { timeout: 20_000 });
    expect(await prisma.earlyListSend.count({ where: { email: { startsWith: MARK } } }), "a refused send was recorded as sent").toBe(0);
    const made = await prisma.discountCode.findMany({ where: { label: EARLY_LIST.codeLabel, createdAt: { gte: started } } });
    expect(made.length, "the press stopped at the first refusal, after making one code").toBe(1);
    expect(made[0]).toMatchObject({ percentOff: EARLY_LIST.percentOff, maxRedemptions: 1, active: false });

    // Still owed, both of them: nothing was spent on a refusal.
    await open("accounts", page.locator("#early-list"));
    await expect(page.locator("#early-list")).toContainText("2 on the early list are waiting for their code");
  });

  await test.step("a club's tier: refused for a name nobody has, then set", async () => {
    await open("plans", page.locator("#owner-club-plan-name"));
    await page.locator("#owner-club-plan-name").fill(`${MARK} No Such Club`);
    await page.locator("#owner-club-plan-tier").selectOption("society");
    const setTier = page.getByRole("button", { name: "Set tier" });
    await setTier.click();
    const refused = page.getByText(`No club is called “${MARK} No Such Club”.`);
    await expect(refused).toBeVisible({ timeout: 20_000 });
    // Said BESIDE the button — measured as distance, because the press scrolls
    // the button only just into view and a line under it then sits past the
    // edge however close it is.
    const [b, r] = [await setTier.boundingBox(), await refused.boundingBox()];
    expect(Math.abs((r?.y ?? 1e6) - (b?.y ?? 0)), "the refusal is not beside Set tier").toBeLessThan(200);

    await page.locator("#owner-club-plan-name").fill(CLUB);
    await page.locator("#owner-club-plan-tier").selectOption("society");
    await page.getByRole("button", { name: "Set tier" }).click();
    await expect
      .poll(async () => (await prisma.subscription.findUnique({ where: { organizationId: ids.org } }))?.plan, { message: "the tier was not stored" })
      .toBe("society");
  });

  await test.step("Birdie's monthly price is stored and read back", async () => {
    await open("plans", page.getByLabel("Rest of world Birdie price per month in USD"));
    const price = page.getByLabel("Rest of world Birdie price per month in USD");
    await price.fill("51");
    await page.getByRole("button", { name: "Save prices" }).click();
    await expect(page.getByText("Saved — live everywhere.").first()).toBeVisible({ timeout: 20_000 });
    const stored = await prisma.platformSetting.findUnique({ where: { key: "pricing" } });
    // Read the row as the app reads it, never with a pattern over its text: Rest of world's
    // `"countries":[]` sits between its id and its prices, so a pattern that refuses `]` there can
    // never match (it was red on a row holding the price). Rest of world's own figure, and what a
    // club in a country of no region is quoted through the one reader.
    const overrides = parsePricingOverrides(stored?.value);
    const world = overrides.regions?.find((r) => r.id === WORLD_REGION_ID);
    expect(world?.monthly.society, "the price was not stored as Rest of world's").toBe(51);
    expect(effectivePrice(PLANS.society, overrides, "BR"), "a club in a country of no region is not quoted it").toBe(51);
    await open("plans", page.getByLabel("Rest of world Birdie price per month in USD"));
    await expect(page.getByLabel("Rest of world Birdie price per month in USD")).toHaveValue("51");
  });

  await test.step("a region is added with its own currency and prices, and the months billed for a year change", async () => {
    await open("plans", page.getByRole("button", { name: "Add a region" }));
    await page.getByRole("button", { name: "Add a region" }).click();
    await page.getByLabel(/^Region \d+ name$/).last().fill(`${MARK} India`);
    await page.getByLabel(/ currency$/).last().fill("INR");
    await page.getByLabel(/ countries$/).last().fill("IN");
    await page.getByLabel(/ Birdie price per month$/).last().fill("2999");
    await page.getByLabel(/ Eagle price per month$/).last().fill("9999");
    await page.getByLabel("Months billed for a year, every region without its own").fill("9");
    await page.getByRole("button", { name: "Save prices" }).click();
    await expect(page.getByText("Saved — live everywhere.").first()).toBeVisible({ timeout: 20_000 });
    const stored = await prisma.platformSetting.findUnique({ where: { key: "pricing" } });
    expect(stored?.value ?? "", "the region was not stored").toMatch(/"currency":"INR"/);
    expect(stored?.value ?? "", "the months billed were not stored").toMatch(/"annualMonths":9/);
    // A country already in a region is refused, beside the press, naming where it is.
    await open("plans", page.getByLabel(/ countries$/).last());
    await page.getByLabel(/ countries$/).last().fill("IN, GB");
    await page.getByRole("button", { name: "Save prices" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "is already in" })).toBeVisible({ timeout: 20_000 });
  });

  await test.step("event passes and the seasonal plan are saved, still not on sale, and shown nowhere public", async () => {
    await open("plans", page.getByLabel("Seasonal plan price in Rest of world"));
    await page.getByLabel("Seasonal plan price in Rest of world").fill("250");
    await page.getByRole("button", { name: "Save passes and season" }).click();
    await expect(page.getByText("Saved — still not on sale.")).toBeVisible({ timeout: 20_000 });
    const row = await prisma.platformSetting.findUnique({ where: { key: "offers" } });
    expect(row?.value ?? "", "the season was not stored").toMatch(/"world":250/);
    expect(row?.value ?? "", "it went on sale on its own").toMatch(/"onSale":false/);
    // The front door and the FAQ say nothing of a pass while the switch is off.
    for (const path of ["/", "/faq"]) {
      const html = await (await page.request.get(path)).text();
      expect(html, `${path} shows an event pass`).not.toMatch(/Event pass|Any-field pass/);
    }
  });

  await test.step("each tab opens as the owner, by its own address, and marks where you are", async () => {
    const nav = () => page.getByRole("navigation", { name: "Owner console sections" });
    for (const [tab, label] of [["overview", "Overview"], ["plans", "Plans & pricing"], ["accounts", "Accounts & launch"], ["content", "Content"]] as const) {
      await open(tab);
      await expect(nav().getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
      await page.reload();
      await expect(nav().getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
    }
    await open("plans");
    await expect(page.getByRole("heading", { name: "Plans" })).toBeVisible();
    await open("accounts");
    await expect(page.locator("#accounts")).toBeVisible();
    await open("content");
    await expect(page.getByText("Demo club").first()).toBeVisible();
  });

  await test.step("a tier's limit is stored", async () => {
    await open("plans");
    await page.getByLabel("Birdie Active events (blank for no cap)").fill("7");
    await page.getByRole("button", { name: "Save limits" }).click();
    await expect(page.getByText("Saved — live everywhere.").last()).toBeVisible({ timeout: 20_000 });
    const stored = await prisma.platformSetting.findUnique({ where: { key: "limits" } });
    expect(stored?.value ?? "", "the limit was not stored").toMatch(/"activeEvents":7\b/);
  });

  await test.step("a discount code is made, listed, turned off and on again", async () => {
    await open("plans");
    await page.getByLabel("Percent off").fill("15");
    await page.locator("#disc-label").fill(`${MARK} launch`);
    await page.getByRole("button", { name: "Generate" }).click();
    await expect(page.getByText(/New code — 15% off the first payment/)).toBeVisible({ timeout: 20_000 });
    const made = await prisma.discountCode.findFirstOrThrow({ where: { label: `${MARK} launch` } });
    expect(made.percentOff).toBe(15);
    expect(made.active).toBe(true);

    // Listed after a fresh load, on the tab the codes live on (Plans & pricing; the bare address is the Overview).
    await open("plans");
    const row = page.locator("tr", { hasText: made.code });
    await expect(row, "the new code is not listed on Plans & pricing").toHaveCount(1);
    await row.getByRole("button", { name: "Turn off" }).click();
    await expect.poll(async () => (await prisma.discountCode.findUniqueOrThrow({ where: { code: made.code } })).active).toBe(false);
    await expect(row.getByRole("button", { name: "Turn on" })).toBeVisible({ timeout: 20_000 });
    await row.getByRole("button", { name: "Turn on" }).click();
    await expect.poll(async () => (await prisma.discountCode.findUniqueOrThrow({ where: { code: made.code } })).active).toBe(true);
  });

  expect(errors, errors.join("\n")).toEqual([]);
});

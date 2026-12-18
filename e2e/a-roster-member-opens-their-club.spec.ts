import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { landingSettled } from "./landing-settled";
import { verifyByCode } from "./verify-by-code";

/**
 * A MEMBER ON THE CLUB'S LIST OPENS THEIR CLUB'S TOURNAMENT (2026-12-14).
 *
 * The secretary imported the members. One of them opens TourneyHQ for the first
 * time, with nothing but the address on that list:
 *
 *   they press "Invited, and never set a password?", choose one, type the
 *     emailed code, see the club's tournaments under the name the club has for
 *     them, and press one. It opens. (It answered "You don't have access to
 *     that tournament", and before that the code never came.)
 *   or they create an account instead, and land on the same list, with no
 *     empty club of their own made beside it
 *
 * Two tournaments, because one is opened without being asked which.
 * The rows behind it: `a-rostered-member-signs-in.audit.test.ts`.
 */

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const prisma = new PrismaClient();
const STEM = "zz-roster-e2e";
const PASSWORD = "four-Putts-then-87-home";

test.afterAll(async () => {
  try {
    const users = await prisma.user.findMany({ where: { email: { startsWith: STEM } }, select: { id: true } });
    const owned = await prisma.organizationMember.findMany({ where: { userId: { in: users.map((u) => u.id) } }, select: { organizationId: true } });
    await prisma.event.deleteMany({ where: { name: { startsWith: STEM } } });
    await prisma.organization.deleteMany({ where: { OR: [{ name: { startsWith: STEM } }, { id: { in: owned.map((o) => o.organizationId) } }] } });
    await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
  } finally {
    await prisma.$disconnect();
  }
});

/** A society with two open tournaments and one imported member, who has no account. */
async function societyWithAMember(mark: string) {
  const email = `${mark}@example.invalid`;
  const org = await prisma.organization.create({ data: { name: `${mark} Society`, kind: "society" } });
  for (const name of ["Spring Medal", "Summer Medal"]) {
    await prisma.event.create({
      data: {
        organizationId: org.id, name: `${mark} ${name}`, registrationOpen: true,
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${mark}-${name}`,
      },
    });
  }
  await prisma.member.create({ data: { organizationId: org.id, name: "Zz Rhona Fairway", email, status: "active" } });
  expect(await prisma.user.count({ where: { email } }), "CONTROL: they have no account yet").toBe(0);
  return { email, spring: `${mark} Spring Medal`, summer: `${mark} Summer Medal` };
}

async function panel(page: Page, tab: "Log in" | "Sign up") {
  await landingSettled(page);
  await page.getByRole("tab", { name: tab, exact: true }).click();
  await expect(page.getByRole("tab", { name: tab, exact: true })).toHaveAttribute("aria-selected", "true");
}

const clubsOf = (email: string) => prisma.organizationMember.count({ where: { user: { email } } });

test("a member on the club's list sets a password and opens the club's tournament", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "first sign-in");
  const { email, spring, summer } = await societyWithAMember(`${STEM}-in-${process.pid}-${testInfo.project.name}`);

  await page.goto("/");
  await panel(page, "Log in");
  await page.locator("#login-email").fill(email);
  await page.getByPlaceholder("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByText(/Wrong email or password/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Invited, and never set a password?" }).click();
  await expect(page.getByText("Set your password")).toBeVisible({ timeout: 20_000 });
  await page.getByPlaceholder("Choose a password").fill(PASSWORD);
  await page.getByRole("button", { name: "Set password & continue" }).click();
  await verifyByCode(page, email);

  // Their club's tournaments, under the name the club's list has for them.
  await page.waitForURL((u) => u.pathname === "/choose", { timeout: 30_000 });
  await expect(page.getByText("Signed in as Zz Rhona Fairway")).toBeVisible();
  await expect(page.getByRole("button", { name: spring })).toBeVisible();
  await page.getByRole("button", { name: summer }).click();

  // And the one they pressed opens, as a player who is not entered in it.
  await page.waitForURL((u) => u.pathname === "/me", { timeout: 30_000 });
  await expect(page.getByRole("region", { name: "Watching" })).toContainText("watching this one");
  await expect(page.getByText(summer).locator("visible=true").first()).toBeVisible();
  expect(await clubsOf(email), "a seat at a club was made for them").toBe(0);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a member who creates an account lands on their club, with no empty one made", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "sign up");
  const { email, spring, summer } = await societyWithAMember(`${STEM}-up-${process.pid}-${testInfo.project.name}`);

  await page.goto("/");
  await panel(page, "Sign up");
  await page.getByPlaceholder("Full name").fill("Zz Rhona Typed");
  await page.locator("#login-email").fill(email);
  await page.getByPlaceholder("Choose a password").fill(PASSWORD);
  await page.getByText("A one-off game with friends").click();
  await page.getByRole("button", { name: "Create account" }).click();
  await verifyByCode(page, email);

  await page.waitForURL((u) => u.pathname === "/choose", { timeout: 30_000 });
  await expect(page.getByText("Signed in as Zz Rhona Typed")).toBeVisible();
  await expect(page.getByRole("button", { name: spring })).toBeVisible();
  await expect(page.getByRole("button", { name: summer })).toBeVisible();
  expect(await clubsOf(email), "they were made the owner of a club of their own").toBe(0);
  expect(errors, errors.join("\n")).toEqual([]);
});

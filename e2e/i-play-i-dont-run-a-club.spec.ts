import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { landingSettled } from "./landing-settled";
import { verifyByCode } from "./verify-by-code";

/**
 * SOMEBODY WHO ONLY PLAYS SAYS SO, AND IS NOT GIVEN A CLUB (19 Dec 2026).
 *
 * Every answer to the sign-up question made a club, and the next screen was a
 * form for creating a tournament. A golfer with no club to run now:
 *
 *   presses Create account without answering, and is told what is missing;
 *   chooses "I play, I don't run a club or league" and is not asked for a
 *     discount code, which belongs to a club;
 *   types the emailed code and lands on their own Events, which says where a
 *     club's tournaments will appear. No club was made;
 *   and, on the choose screen a later sign-in opens, is one press from Events.
 *
 * The projects are the widths: `small-phone` is 320 and `phone` is 393. That a
 * club IS made for the other answers, by the same two calls, is the control in
 * `an-address-is-proved-before-it-signs-in.audit.test.ts`.
 */

// A stranger, and no service worker: a worker's own fetches are not the page's.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const prisma = new PrismaClient();
const STEM = "zz-iplay-e2e";
const LABEL = "I play, I don't run a club or league";

test.afterAll(async () => {
  try {
    // A club only if the rule under test is broken; found through its owner, so nothing else can be reached.
    const made = await prisma.organizationMember.findMany({ where: { user: { email: { startsWith: STEM } } }, select: { organizationId: true } });
    await prisma.organization.deleteMany({ where: { id: { in: made.map((m) => m.organizationId) } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
  } finally {
    await prisma.$disconnect();
  }
});

test("a golfer who runs nothing signs up to play, and lands on Events with no club made", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "asked of a phone: 320 (small-phone) and 393 (phone)");
  test.setTimeout(150_000);
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "sign up to play");
  const email = `${STEM}-${process.pid}-${testInfo.project.name}@example.invalid`;
  const main = page.getByRole("main");

  await page.goto("/");
  await landingSettled(page);
  await main.getByRole("tab", { name: "Sign up", exact: true }).click();
  await expect(main.getByRole("tab", { name: "Sign up", exact: true })).toHaveAttribute("aria-selected", "true");
  await main.getByRole("textbox", { name: "Your name", exact: true }).fill("Zz Wynn Onlyplays");
  await main.getByRole("textbox", { name: "Email", exact: true }).fill(email);
  await main.getByPlaceholder("Choose a password").fill("four-Putts-then-87-home");

  // The question has not been answered for them, and the press says so.
  const iPlay = main.getByRole("radio", { name: LABEL });
  await expect(iPlay).not.toBeChecked();
  await main.getByRole("button", { name: "Create account" }).click();
  await expect(main.getByText("To create your account, add how you'll use TourneyHQ.")).toBeVisible();

  // The whole answer is inside the screen at this width.
  const answer = main.locator("label").filter({ has: iPlay });
  await answer.scrollIntoViewIfNeeded();
  const box = (await answer.boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(box.x, "the answer starts off the left edge").toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `the answer is cut off at ${width}px`).toBeLessThanOrEqual(width);
  expect(box.height, "too small for a thumb").toBeGreaterThanOrEqual(44);

  // CONTROL: the discount box is on this form until they say they only play.
  const discount = main.getByRole("button", { name: "Have a discount code?" });
  await expect(discount).toBeVisible();
  await main.getByText(LABEL, { exact: true }).click();
  await expect(iPlay).toBeChecked();
  await expect(discount).toHaveCount(0);

  await main.getByRole("button", { name: "Create account" }).click();
  await verifyByCode(page, email);

  // Their own Events, not a form for creating a tournament.
  await page.waitForURL((u) => u.pathname === "/me/events", { timeout: 30_000 });
  await expect(main.getByRole("heading", { name: "Events", exact: true })).toBeVisible();
  await expect(main.getByText("No tournaments yet")).toBeVisible();
  await expect(main.getByRole("link", { name: "Play a casual round" }).first()).toBeVisible();
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true, emailVerifiedAt: true } });
  expect(user.emailVerifiedAt, "CONTROL: the sign-up went through").toBeInstanceOf(Date);
  expect(await prisma.organizationMember.count({ where: { userId: user.id } }), "a club was made for somebody who runs none").toBe(0);

  // A later sign-in opens the choose screen: their events are one press away there too.
  await page.goto("/choose");
  await expect(main.getByText(/Here to play\? Press See your events\./)).toBeVisible();
  await main.getByRole("link", { name: "See your events" }).click();
  await page.waitForURL((u) => u.pathname === "/me/events", { timeout: 30_000 });
  await expect(main.getByText("No tournaments yet")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

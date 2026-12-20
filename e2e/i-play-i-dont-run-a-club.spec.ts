import { createHmac } from "node:crypto";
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
 *   presses Today, the next thing on the screen: with no tournament that is the
 *     choose screen, and it is one press from Events.
 *
 * And what `/choose` hands the rule, on the page itself: it lets them stay when
 * they ask, it tells them a tournament of theirs has gone, and (CONTROL) whoever
 * runs a club keeps the create form.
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
/** A cookie the app will believe: its own signature (`verify`, lib/auth.ts). */
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;

test.afterAll(async () => {
  try {
    // The control's club, or one the rule under test made when broken; found through its owner, so nothing else can be reached.
    const made = await prisma.organizationMember.findMany({ where: { user: { email: { startsWith: STEM } } }, select: { organizationId: true } });
    await prisma.organization.deleteMany({ where: { id: { in: made.map((m) => m.organizationId) } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
  } finally {
    await prisma.$disconnect();
  }
});

test("a golfer who runs nothing signs up to play, and lands on Events with no club made", async ({ page, baseURL }, testInfo) => {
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

  // The whole answer is inside the screen at this width. `has` is looked for INSIDE the label, so it starts at the page, not at main.
  const answer = main.locator("label").filter({ has: page.getByRole("radio", { name: LABEL }) });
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

  // Today, the first tab, needs a tournament: somebody in none is sent to the choose screen, and their events are one press away there too.
  await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Today", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/choose", { timeout: 30_000 });
  await expect(main.getByText(/Here to play\? Press See your events\./)).toBeVisible();
  await main.getByRole("link", { name: "See your events" }).click();
  await page.waitForURL((u) => u.pathname === "/me/events", { timeout: 30_000 });
  await expect(main.getByText("No tournaments yet")).toBeVisible();

  // Asked to stay, they stay: without it, this address is sent on to Events.
  await page.goto("/choose?stay=1&next=%2Fme");
  await expect(main.getByText(/Here to play\? Press See your events\./)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/choose");

  // The tournament they had open has gone: they are told so, not sent past it.
  await page.context().addCookies([{ name: "ng_active_event", value: sign("zz-iplay-gone"), url: baseURL! }]);
  await page.goto("/choose?next=%2Fme");
  await expect(main.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/choose");
  await page.context().clearCookies({ name: "ng_active_event" });

  // CONTROL, last because it changes who they are: once they run a club they keep the create form, and no second way round it.
  await prisma.organization.create({ data: { name: `${STEM} Club`, kind: "club", members: { create: { userId: user.id, role: "owner" } } } });
  await page.goto("/choose?next=%2Fme");
  await expect(main.getByText(/otherwise create your own below/)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/choose");
  await expect(main.getByRole("link", { name: "See your events" })).toHaveCount(0);
  expect(errors, errors.join("\n")).toEqual([]);
});

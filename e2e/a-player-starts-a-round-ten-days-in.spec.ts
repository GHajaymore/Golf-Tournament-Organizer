import { createHmac } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { test, expect, type Browser, type Page, type TestInfo } from "./coverage";
import { live } from "./live";
import { signedInNow } from "../scripts/session-cookie.mjs";

/**
 * A PLAYER WHO SIGNED IN TEN DAYS AGO STARTS A CASUAL ROUND AND GETS IT, in a browser.
 *
 * Starting a round gives somebody an organization of their own, and whoever has one is asked to sign in again after
 * seven days, where a player has thirty. So the press itself has to leave them signed in, or the round they have just
 * made opens on the sign-in page. Nothing else on this path does it: "Set up a round" is not one of the player's own
 * screens, so opening it renews nobody, and each walk checks that before its press.
 *
 * Two ways there. One plays at a club that has the course on its list, so Start is the only press that counts. The
 * other has no club and finds the course by searching, so adding the course comes first. The CONTROL opens the same
 * screen ten days in as somebody who already helps run a club, and is asked to sign in.
 *
 * How long each lasts is held against real rows in `a-player-stays-signed-in.audit.test.ts`. One project: a rule
 * about a session, not about a width.
 */

const prisma = new PrismaClient();
const STEM = "zz-ten-days-in-e2e";
const DAY = 24 * 60 * 60 * 1000;
const CARD = {
  pars: JSON.stringify([4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5]),
  yards: JSON.stringify([400, 390, 170, 520, 410, 380, 160, 405, 530, 395, 175, 415, 510, 385, 400, 165, 420, 525]),
  strokeIndex: JSON.stringify([1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18]),
};
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;

const sessionHeld = async (page: Page) => (await page.context().cookies()).find((c) => c.name === "ng_session")?.value ?? "";
const seatsOf = (userId: string) => prisma.organizationMember.count({ where: { userId } });

/** Everything here is called after the stem, an organization the app makes for one of these people included. */
async function sweep() {
  await prisma.event.deleteMany({ where: { organization: { name: { startsWith: STEM } } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.courseCatalog.deleteMany({ where: { id: { startsWith: STEM } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
}

/** Somebody who signed in ten days ago, and the sign-in their browser has held since. */
async function tenDaysIn(who: string) {
  const person = await prisma.user.create({
    data: { email: `${STEM}-${who}@example.invalid`, name: `${STEM} ${who}`, password: "x:unusable", emailVerifiedAt: new Date(Date.now() - 11 * DAY) },
  });
  return { ...person, cookie: sign(signedInNow(person.id, Date.now() - 10 * DAY)) };
}

async function phoneHolding(browser: Browser, testInfo: TestInfo, baseURL: string, cookie: string) {
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined, serviceWorkers: "block" });
  await context.addCookies([{ name: "ng_session", value: cookie, url: baseURL }]);
  return context;
}

/** The setup screen from the top to the press of Start, then the round it makes. */
async function startARound(page: Page, person: { id: string; cookie: string }, courseName: string) {
  await page.goto("/match/new");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1, name: "Set up a round", exact: true }), "ten days in, they could not open the setup screen").toBeVisible({ timeout: 20_000 });
  const matchPlay = main.getByRole("button", { name: /^Match Play\b/ });
  await live(matchPlay, "Match Play");
  await matchPlay.click();
  await main.getByRole("button", { name: /play level \(gross\)/ }).click();
  await main.getByRole("combobox", { name: "Player 2 name" }).fill("Zz Guest");
  expect(await sessionHeld(page), "CONTROL: something before the press renewed the sign-in").toBe(person.cookie);
  expect(await seatsOf(person.id), "CONTROL: they had an organization before the press").toBe(0);

  const course = main.getByRole("combobox", { name: "Where are you playing?" });
  await course.click();
  await course.fill(courseName);
  const option = main.locator('#course-picker-list [role="option"]', { hasText: courseName }).first();
  await expect(option, `the course box never offered ${courseName}`).toBeVisible({ timeout: 20_000 });
  await option.click();
  await expect(course).toHaveValue(new RegExp(courseName));
  return main.getByRole("button", { name: /Start the (round|match)/ });
}

/** In the round just made, on this press and on the next visit. */
async function expectTheRound(page: Page, person: { id: string; cookie: string }) {
  const theRound = page.getByRole("main").getByRole("heading", { level: 1, name: "The round", exact: true });
  await expect(theRound, "their own press asked them to sign in instead of opening the round they made").toBeVisible({ timeout: 30_000 });
  expect(await seatsOf(person.id), "CONTROL: starting a round gave them no organization, so this proves nothing").toBe(1);
  const now = await sessionHeld(page);
  expect(now, "they are in the round with no sign-in").not.toBe("");
  expect(now, "the press left them the sign-in of ten days ago").not.toBe(person.cookie);
  await page.goto("/entry");
  await expect(theRound, "they were in on the press and out on the next visit").toBeVisible({ timeout: 20_000 });
}

test("a player who signed in ten days ago starts a casual round and is taken to it", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "one project: a rule about a session, not about widths");
  test.setTimeout(180_000);
  try {
    await sweep();
    const club = await prisma.organization.create({ data: { name: `${STEM} Club`, kind: "club", timeZone: "America/New_York" } });

    // CONTROL: ten days is too long for somebody who helps run a club, on this very screen.
    const helper = await tenDaysIn("Helper");
    await prisma.organizationMember.create({ data: { organizationId: club.id, userId: helper.id, role: "admin" } });
    const helping = await phoneHolding(browser, testInfo, baseURL!, helper.cookie);
    const asked = await helping.newPage();
    await asked.goto("/match/new");
    await expect(asked.getByRole("tab", { name: "Log in", exact: true }), "CONTROL: they were not asked to sign in").toBeVisible({ timeout: 20_000 });
    await helping.close();

    // On a club's list of players, at the club's own course: Start is the press that makes them an organization.
    await prisma.course.create({ data: { organizationId: club.id, name: `${STEM} Mill Lane`, city: "Nowhere", ...CARD } });
    const member = await tenDaysIn("Member");
    await prisma.member.create({ data: { organizationId: club.id, name: member.name, email: member.email } });
    const atTheClub = await phoneHolding(browser, testInfo, baseURL!, member.cookie);
    const first = await atTheClub.newPage();
    const start = await startARound(first, member, "Mill Lane");
    expect(await sessionHeld(first), "CONTROL: choosing the club's own course renewed the sign-in, so Start has nothing to prove").toBe(member.cookie);
    await expect(start, "Start is refused with every question answered").toBeEnabled();
    await start.click();
    await expectTheRound(first, member);
    await atTheClub.close();

    // With no club: the course is found by searching, and adding it is the press that makes them an organization.
    await prisma.courseCatalog.create({ data: { id: `${STEM}-links`, name: `${STEM} Quarry Bottom`, city: "Nowhere", state: "OH", country: "US", par: 72, ...CARD } });
    const visitor = await tenDaysIn("Visitor");
    const onTheirOwn = await phoneHolding(browser, testInfo, baseURL!, visitor.cookie);
    const second = await onTheirOwn.newPage();
    const startTheirs = await startARound(second, visitor, "Quarry Bottom");
    await expect(startTheirs, "Start is refused with every question answered").toBeEnabled();
    await startTheirs.click();
    await expectTheRound(second, visitor);
    await onTheirOwn.close();
  } finally {
    await sweep();
    await prisma.$disconnect();
  }
});

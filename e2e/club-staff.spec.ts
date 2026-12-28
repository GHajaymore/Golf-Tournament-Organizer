import { createHmac } from "node:crypto";
import { test, expect, closeAll, type Locator, type Page } from "./coverage";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { openSettingsTab } from "./settings-tabs";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { makeClub, dropClub, makeEvent, signIn, signInWith, sessionOf } from "./rounds-fixture";
import { openStaffAndAccess, openAccessSection, openClubTab } from "./console/clubSettings";
import { live } from "./live";
import { buttonFaults, overflowing } from "./overflow";
import { expectAtLeastPx } from "./at-least-px";
import { cardAt } from "./people-card";

/**
 * WHO RUNS THE CLUB: SOMEBODY ADDED, MOVED DOWN, MOVED UP, AND REMOVED.
 *
 * A role at the club reaches further than one on a tournament: an Admin is an
 * organizer on EVERY tournament the club runs, without being added to any.
 * `addOrganizationMember` and `removeOrganizationMember` were performed by no
 * browser test (round 1 on the frozen app, 2026-10-13), and the role itself
 * was only ever changed by the control crawl, which flips every radio it finds.
 *
 * Reading the screen to write this found the class the tournament's access
 * screen was fixed for and this one was not: THE ROLE WAS CHANGED BY THE RADIO.
 * One stray tap made a member an organizer everywhere, or a co-organizer a
 * guest, and the only sign was the row redrawing.
 *
 * The person being added has a browser of their own, and after each thing the
 * secretary does they ask for a tournament's Registration screen — which an
 * organizer may open and a member may not:
 *
 *   before anything                     → turned away (the control)
 *   an address that is not one          → refused in words, where the button is
 *   added as an Admin                   → Registration opens. Until they have
 *                                          been back, the list shows the address
 *                                          that was typed and "not opened yet" —
 *                                          not the name on their account, which
 *                                          is theirs, and is NOT changed to the
 *                                          one the secretary typed
 *   …and once they have opened it       → the list shows their own name
 *   Member picked — asked first         → nothing changes until it is confirmed;
 *                                          then they are turned away
 *   Admin picked — asked first          → told what it hands over; then in again
 *   removed — asked first               → turned away, and off the list
 *   the secretary, the only Commissioner → moving themselves down is warned
 *                                          about and then refused, and so is
 *                                          removing themselves — each said where
 *                                          the press was
 *
 * WHAT IT CANNOT SEE: the invitation email, and a plan's limit on staff seats
 * (`a-promotion-takes-a-seat.audit.test.ts` holds that against real rows).
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string };
const ORGANIZER = join(process.cwd(), ".e2e", "organizer.json");
const MARK = "zz-clubstaff";
const THEIR_NAME = "Morgan Ashdown";
const TYPED_NAME = "Robin Typedname";
const prisma = new PrismaClient();
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;

let clubId = "";
let secretary = { id: "", email: "" };
/** The seat this spec gives the secretary, to take away again; empty if they already held one. */
let commissionerSeat = "";
let madeTheSeat = false;
const sweep = async () => {
  await prisma.organizationMember.deleteMany({ where: { user: { email: { startsWith: MARK } } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
};
test.beforeAll(async () => {
  clubId = (await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { organizationId: true } })).organizationId!;
  await sweep();
  /**
   * THE SECRETARY IS THE CLUB'S COMMISSIONER, as whoever makes a club through the app is. The
   * fixture's club has nobody at all — a state only a club from before memberships can be in, where
   * the tournament's organizer may manage it UNTIL it has its first member, and is then shut out by
   * the rule that stops one tournament's organizer taking a club. The first draft of this spec added
   * somebody as that secretary and found every control on the screen disabled a moment later.
   * (`docs/deferred-register.md` has what that does to a real ownerless club.)
   */
  const account = await prisma.account.findFirstOrThrow({ where: { eventId: data.eventId, role: "admin" }, select: { email: true } });
  const user = await prisma.user.findUniqueOrThrow({ where: { email: account.email }, select: { id: true, email: true } });
  secretary = user;
  const held = await prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: clubId, userId: user.id } } });
  madeTheSeat = !held;
  commissionerSeat = (held ?? (await prisma.organizationMember.create({ data: { organizationId: clubId, userId: user.id, role: "owner" } }))).id;
});
test.afterAll(async () => {
  if (madeTheSeat && commissionerSeat) await prisma.organizationMember.deleteMany({ where: { id: commissionerSeat } });
  await sweep();
  await prisma.$disconnect();
});

/** One person's role in the club's list: a drop-down named for them. */
const roleOf = (row: Locator) => row.getByLabel(/^Role for /);

/** What the person gets when they ask for a tournament's Registration screen: "in", or where they were sent instead. */
async function asks(page: Page): Promise<string> {
  await page.goto(`/registration?bust=${Date.now()}`);
  await page.waitForLoadState("networkidle").catch(() => {});
  const path = new URL(page.url()).pathname;
  if (path !== "/registration") return `sent to ${path}`;
  return (await page.getByRole("heading", { level: 1 }).count()) ? "in" : "a screen with no heading";
}

test("the secretary adds somebody to the club, changes their role, removes them, and cannot lose the only Commissioner — and that person's own browser agrees each time", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const device = testInfo.project.use;
  // One person per size, so three sizes are three people and none of them meets another's rows.
  const email = `${MARK}-${testInfo.project.name}@example.invalid`;
  const person = await prisma.user.create({ data: { email, name: THEIR_NAME, password: "x:unusable" } });
  const organizer = await browser.newContext({ ...device, baseURL, storageState: ORGANIZER });
  const theirs = await browser.newContext({ ...device, baseURL, storageState: undefined });
  // Signed in, and nothing more: which tournament they are in is theirs to open, below.
  await theirs.addCookies([{ name: "ng_session", value: sign(signedInNow(person.id)), url: baseURL! }]);
  const tournament = (await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { name: true } })).name;
  try {
    const desk = await organizer.newPage();
    const own = await theirs.newPage();
    watchPageErrors(desk, errors, "secretary");
    watchPageErrors(own, errors, "the person added");
    const settings = async () => {
      await desk.goto(`/organization?bust=${Date.now()}`);
      // The club's staff are on their own tab: Club settings shows one section at a time.
      await openSettingsTab(desk, "Staff & access");
    };
    const membership = () => prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: clubId, userId: person.id } } });
    const row = () => desk.locator("tbody tr", { hasText: email }).first();
    /** Picks a role in one person's drop-down, once the page is live: a choice made before that is put back. */
    const pick = async (whose: Locator, role: string) => {
      await live(roleOf(whose));
      await roleOf(whose).selectOption({ label: role });
    };
    const addCard = () => desk.locator(".card", { has: desk.locator(".card-title", { hasText: /^Add staff$/ }) }).last();
    const addAs = async (role: string) => {
      await settings();
      const add = addCard();
      await add.getByLabel("Name").fill(TYPED_NAME);
      await add.getByLabel("Email").fill(email);
      await add.getByLabel("Role", { exact: true }).selectOption({ label: role });
      await add.getByRole("button", { name: "Add staff" }).click();
    };

    /**
     * The person OPENS the tournament, from the list of what they may open — the way a person
     * arrives. The first draft handed them a cookie that said they were already in it, and the
     * staff list went on saying "not opened yet": rightly, because being drawn a page is not
     * arriving, and the app marks somebody as back only when they open something.
     */
    const arrive = async () => {
      await own.goto(`/choose?bust=${Date.now()}`);
      await own.waitForLoadState("networkidle").catch(() => {});
      const door = own.locator("button", { hasText: tournament }).first();
      if (await door.count()) {
        await door.click();
        await own.waitForLoadState("networkidle").catch(() => {});
      }
    };

    // ── holding a sign-in is not being let in ───────────────────────────────
    await arrive();
    expect(await asks(own), "CONTROL: somebody with no role anywhere was let into the console").not.toBe("in");

    // ── an address that is not one ──────────────────────────────────────────
    await settings();
    const add = addCard();
    await add.getByLabel("Email").fill("not an address");
    await add.getByRole("button", { name: "Add staff" }).click();
    const refusal = desk.getByText("Enter a valid email address.");
    await expect(refusal, "an address that is not one is not refused in words").toBeVisible({ timeout: 20_000 });
    await expect(refusal, "the refusal is printed where the person who pressed Add staff cannot see it").toBeInViewport();
    expect(await prisma.user.count({ where: { email: "not an address" } }), "an account was made for an address that is not one").toBe(0);

    // ── added as an Admin ───────────────────────────────────────────────────
    await addAs("Admin");
    await expect.poll(async () => (await membership())?.role, { timeout: 20_000, message: "the person was not added" }).toBe("admin");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: person.id } })).name, "adding somebody renamed their account to what the secretary typed").toBe(THEIR_NAME);
    await settings();
    await expect(row(), "somebody just added is not marked as not yet back").toContainText("Invited — not opened yet");
    await expect(row(), "the list shows the name on an account its owner has not yet brought here").not.toContainText(THEIR_NAME);
    await arrive();
    expect(await asks(own), "an Admin of the club cannot open one of its tournaments").toBe("in");
    await settings();
    await expect(row(), "the list does not show the person's own name once they have been back").toContainText(THEIR_NAME);
    await expect(row(), "somebody who has been back is still shown as not opened yet").not.toContainText("not opened yet");

    // ── moved down: asked first ─────────────────────────────────────────────
    await pick(row(), "Member");
    await expect(row(), "picking a role does not ask before it changes one").toContainText(`Make ${THEIR_NAME} a member?`);
    expect((await membership())?.role, "one press changed somebody's role at the club without asking").toBe("admin");
    await expect(row(), "the question does not say what the person keeps").toContainText("Morgan stays a player where entered.");
    const down = row().getByRole("button", { name: `Yes — make ${THEIR_NAME} Member` });
    await expect(down, "Yes takes a role away, and is drawn as the filled press").not.toHaveClass(/\bbtn-primary\b/);
    await down.click();
    await expect.poll(async () => (await membership())?.role, { timeout: 20_000, message: "the role was not changed" }).toBe("member");
    expect(await asks(own), "a Member of the club can open the organizer's console").not.toBe("in");

    // ── moved up: asked first, and told what it hands over ──────────────────
    await settings();
    await pick(row(), "Admin");
    await expect(row(), "making somebody an Admin does not say what that hands over").toContainText(`${THEIR_NAME} becomes an organizer on every tournament this`);
    // Cancelled first: the drop-down goes back, and nothing is changed.
    await row().getByRole("button", { name: "Cancel" }).click();
    await expect(roleOf(row()), "cancelling did not put the role back on the screen").toHaveValue("member");
    expect((await membership())?.role, "cancelling changed the role").toBe("member");
    await pick(row(), "Admin");
    await row().getByRole("button", { name: `Yes — make ${THEIR_NAME} Admin` }).click();
    await expect.poll(async () => (await membership())?.role, { timeout: 20_000, message: "the role was not changed back" }).toBe("admin");
    await arrive();
    expect(await asks(own), "an Admin made one again is still shut out").toBe("in");

    // ── removed: asked first ────────────────────────────────────────────────
    await settings();
    await row().getByTitle("Remove from organization").click();
    expect(await membership(), "one press removed somebody from the club without asking").not.toBeNull();
    await row().getByRole("button", { name: "Remove them" }).click();
    await expect.poll(membership, { timeout: 20_000, message: "the person was not removed" }).toBeNull();
    expect(await asks(own), "somebody removed from the club can still open its tournaments as an organizer").not.toBe("in");
    await settings();
    await expect(addCard(), "Staff & access did not draw its Add staff card").toBeVisible();
    await expect(row(), "somebody removed is still on the list").toHaveCount(0);

    // ── the only Commissioner is kept ───────────────────────────────────────
    // The secretary themselves: the only one this club has.
    const mine = () => desk.locator("tbody tr", { hasText: secretary.email }).first();
    const seat = () => prisma.organizationMember.findUnique({ where: { id: commissionerSeat } });
    await settings();
    await pick(mine(), "Admin");
    await expect(mine(), "the only Commissioner is not warned that this will be refused").toContainText("This is the only Commissioner — promote someone else first, or this will be refused.");
    await mine().getByRole("button", { name: /^Yes — make / }).click();
    const kept = desk.getByText("This is the only Commissioner — make somebody else a Commissioner first.");
    await expect(kept, "the refusal is not said in words").toBeVisible({ timeout: 20_000 });
    await expect(kept, "the refusal is printed where the person who pressed cannot see it").toBeInViewport();
    expect((await seat())?.role, "the only Commissioner was moved down").toBe("owner");

    await settings();
    await mine().getByTitle("Remove from organization").click();
    await mine().getByRole("button", { name: "Remove them" }).click();
    const stays = desk.getByText("This is the only Commissioner — make somebody else a Commissioner before removing them.");
    await expect(stays, "removing the only Commissioner is not refused in words").toBeVisible({ timeout: 20_000 });
    await expect(stays, "the refusal is printed where the person who pressed cannot see it").toBeInViewport();
    expect((await seat())?.role, "the only Commissioner was removed").toBe("owner");

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await prisma.organizationMember.deleteMany({ where: { userId: person.id } });
    await closeAll(organizer, theirs);
  }
});

/**
 * THE CLUB'S OWN STAFF AND ONE CLUB DEFAULT, ON CLUB SETTINGS WHILE THE REDESIGN IS SHOWN (R7).
 *
 * In a club of this spec's own, the Commissioner adds somebody to "Club staff" (a bad address refused in words
 * beside the button, a good one kept after a reload), and changes the club's currency, which is read again
 * after a reload. The only Commissioner is then refused, in words where they pressed, when they move themselves
 * down: the rule of the old screen, on the new one.
 */
test.describe("@redesign", () => {
  test("the Commissioner adds club staff and changes a club default, both kept after a reload, and cannot lose the only Commissioner", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-r7staff-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const device = testInfo.project.use;
    const desk = await browser.newContext({ ...device, baseURL, storageState: undefined });
    try {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}] });
      const email = `${mark}-person@example.invalid`;
      const person = await prisma.user.create({ data: { email, name: THEIR_NAME, password: "x:unusable", emailVerifiedAt: new Date() } });
      await signIn(desk, baseURL!, club, event.id);
      const page = await desk.newPage();
      watchPageErrors(page, errors, "commissioner");
      const membership = () => prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: club.orgId, userId: person.id } } });

      // ── an address that is not one: refused in words, beside the button ───
      await openStaffAndAccess(page);
      let staff = await openAccessSection(page, "club");
      const add = staff.locator(".card", { has: page.locator(".card-title", { hasText: /^Add staff$/ }) }).last();
      await add.getByLabel("Email").fill("not an address");
      await add.getByRole("button", { name: "Add staff" }).click();
      const refusal = page.getByText("Enter a valid email address.");
      await expect(refusal, "an address that is not one is not refused in words").toBeVisible({ timeout: 20_000 });
      await expect(refusal, "the refusal is printed where the person who pressed Add staff cannot see it").toBeInViewport();

      // ── added as a Member, kept after a reload ────────────────────────────
      await add.getByLabel("Name").fill(TYPED_NAME);
      await add.getByLabel("Email").fill(email);
      await add.getByLabel("Role", { exact: true }).selectOption({ label: "Member" });
      await add.getByRole("button", { name: "Add staff" }).click();
      await expect.poll(async () => (await membership())?.role, { timeout: 20_000, message: "the person was not added" }).toBe("member");
      await expect(staff.locator("tbody tr", { hasText: email }).first(), "the person added is not listed before the reload").toBeVisible();
      await page.reload();
      await openStaffAndAccess(page);
      staff = await openAccessSection(page, "club");
      await expect(staff.locator("tbody tr", { hasText: email }).first(), "the person added is not listed after a reload").toBeVisible();

      // ── the only Commissioner is kept: told before, refused after, where they pressed ─
      const mine = staff.locator("tbody tr", { hasText: `${mark}-secretary@example.invalid` }).first();
      await live(roleOf(mine));
      await roleOf(mine).selectOption({ label: "Admin" });
      await expect(mine, "the only Commissioner is not warned that this will be refused").toContainText("This is the only Commissioner — promote someone else first, or this will be refused.");
      await mine.getByRole("button", { name: /^Yes — make / }).click();
      const kept = page.getByText("This is the only Commissioner — make somebody else a Commissioner first.");
      await expect(kept, "the refusal is not said in words").toBeVisible({ timeout: 20_000 });
      await expect(kept, "the refusal is printed where the person who pressed cannot see it").toBeInViewport();
      expect((await prisma.organizationMember.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: club.orgId, userId: club.userId } } })).role, "the only Commissioner was moved down").toBe("owner");

      // ── one club default: the currency, kept after a reload ───────────────
      const money = await openClubTab(page, "Money");
      await live(money.getByLabel("Currency", { exact: true }));
      await money.getByLabel("Currency", { exact: true }).selectOption("EUR");
      await expect
        .poll(async () => (await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId } })).currency, { timeout: 20_000, message: "the currency was not saved" })
        .toBe("EUR");
      await expect(money.getByText("Saved.").first(), "the currency does not say it was saved").toBeVisible();
      await page.reload();
      const again = await openSettingsTab(page, "Money");
      await expect(again.getByLabel("Currency", { exact: true }), "the club default is not kept after a reload").toHaveValue("EUR");

      expect(errors, "a screen threw").toEqual([]);
    } finally {
      await closeAll(desk);
      await dropClub(mark);
    }
  });

  /**
   * THE ROLE IS A DROP-DOWN, AND A PERSON IS WHOLE ON THE SCREEN (UI/UX review, 23 Dec 2026). The four radios broke into three
   * ragged rows at every width, the last column was cut at 1280, and on a phone the name was off the screen. A long name and a long
   * address, on purpose. A role is picked, looked at and cancelled, so nothing is saved. Each project is one width: 320, 393, 1280;
   * the desktop's window is then drawn in to 1138 (a tablet on its side, where the Add staff box goes under the list), 1024 and 768,
   * and to 960, 834 and 700, where a person is a card (`cardAt`, 27 Dec 2026). A picture of the row is kept at each.
   */
  test("a person on the staff list is whole on the screen: name, role and presses", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const mark = `zz-staffcard-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const desk = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
    try {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}] });
      const longName = "Zz Bartholomew Featherstonehaugh-Cholmondeley";
      const email = `${mark}-bartholomew.featherstonehaugh@example.invalid`;
      const person = await prisma.user.create({ data: { email, name: longName, password: "x:unusable", emailVerifiedAt: new Date() } });
      await prisma.organizationMember.create({ data: { organizationId: club.orgId, userId: person.id, role: "member" } });
      await signIn(desk, baseURL!, club, event.id);
      const page = await desk.newPage();
      await openStaffAndAccess(page);
      const staff = await openAccessSection(page, "club");
      const row = staff.locator("tbody tr", { hasText: email }).first();
      await expect(roleOf(row), "the person's role is not a drop-down").toHaveValue("member");

      const width = page.viewportSize()!.width;
      const whole = async (what: Locator, says: string, target: boolean, at = width) => {
        const list = (await staff.locator(".table-scroll", { has: page.getByText(email) }).first().boundingBox())!;
        const right = Math.min(at, list.x + list.width) + 1;
        const box = (await what.boundingBox())!;
        expect(box.x, `${says} starts left of the list at ${at}px`).toBeGreaterThanOrEqual(list.x - 1);
        expect(box.x + box.width, `${says} is cut at the edge of the list at ${at}px`).toBeLessThanOrEqual(right);
        if (cardAt(at) && target) expectAtLeastPx(box.height, 48, `${says}, at ${at}px`);
      };
      await whole(row.getByText(email).first(), "the address", false);
      await whole(roleOf(row), "the role", true);
      await whole(row.getByTitle("Remove from organization"), "Remove", true);

      await live(roleOf(row));
      await roleOf(row).selectOption({ label: "Admin" });
      const yes = row.getByRole("button", { name: /^Yes — make / });
      await expect(yes, "picking a role does not ask before it changes one").toBeVisible();
      await whole(yes, "the Yes press, with the whole name on it", true);
      await expect(yes, "Yes gives a role and takes none away, and is not the filled press").toHaveClass(/\bbtn-primary\b/);
      const pictures = join("test-results", "standard-setup-under-ten-names");
      mkdirSync(pictures, { recursive: true });
      await page.screenshot({ path: join(pictures, `staff-${width}.png`), fullPage: true, animations: "disabled" });
      expect(await overflowing(page), `Staff & access: something runs past the edge at ${width}px`).toEqual([]);
      if (testInfo.project.name === "desktop") {
        const asDrawn = page.viewportSize()!;
        for (const at of [1138, 1024, 960, 834, 768, 700]) {
          await page.setViewportSize({ width: at, height: 900 });
          await row.scrollIntoViewIfNeeded();
          await whole(yes, "the Yes press, with the whole name on it", true, at);
          expect(await buttonFaults(page, "Yes — make"), `the Yes press at ${at}px`).toEqual([]);
          await whole(row.getByTitle("Remove from organization"), "Remove", true, at);
          await row.screenshot({ path: join(pictures, `staff-row-${at}.png`), animations: "disabled" });
        }
        await page.setViewportSize(asDrawn);
      }
      await row.getByRole("button", { name: "Cancel" }).click();
      await expect(roleOf(row), "cancelling did not put the role back").toHaveValue("member");
    } finally {
      await closeAll(desk);
      await dropClub(mark);
    }
  });

  /** The words that say the report has columns past the edge. */
  const more = (page: Page) => page.getByText("Scroll sideways for more", { exact: false });
  /** Each heading's words are inside its own cell, and the cell inside the frame. */
  async function headingsAreWhole(page: Page, report: Locator, names: readonly string[], at: number) {
    const frame = (await report.boundingBox())!;
    for (const name of names) {
      await expect(report.getByRole("columnheader", { name })).toHaveCount(1);
      const words = await page.evaluate((says) => {
        const heading = [...document.querySelectorAll("th")].find((one) => one.textContent === says)!;
        const drawn = document.createRange();
        drawn.selectNodeContents(heading);
        const [cell, text] = [heading.getBoundingClientRect(), drawn.getBoundingClientRect()];
        return { left: text.left - cell.left, right: cell.right - text.right, end: text.right };
      }, name);
      expect(Math.min(words.left, words.right), `the heading "${name}" runs out of its column at ${at}px`).toBeGreaterThanOrEqual(-1);
      expect(words.end, `the heading "${name}" is cut at the edge at ${at}px`).toBeLessThanOrEqual(frame.x + frame.width + 1);
    }
  }

  /**
   * MORE TOURNAMENTS THAN THE FRAME HOLDS, AND THE SCREEN SAYS SO (27 Dec 2026). The table scrolls inside its card with no sign that it does: the
   * words are there wherever a column is past the edge, are read out with the table's name, and are nowhere else. Nothing is pressed.
   */
  test("Who can access what says to scroll sideways where a tournament is past the edge, and only there", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const mark = `zz-reportwide-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const desk = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
    try {
      const names = ["Spring Medal", "Midsummer Championship", "Captain's Day", "Autumn Foursomes", "Winter League", "Texas Scramble", "Seniors Open", "Club Championship", "Ladies Salver", "Turkey Trot"];
      let first = "";
      for (const name of names) {
        const { event } = await makeEvent(club, name, { stages: [{}] });
        first ||= event.id;
      }
      await signIn(desk, baseURL!, club, first);
      const page = await desk.newPage();
      await openStaffAndAccess(page);
      await openAccessSection(page, "club");
      const report = page.getByRole("region", { name: "Who is in which tournament" });
      await expect(report).toBeVisible();
      const look = async (at: number) => {
        const past = async () => (await report.locator("table").boundingBox())!.width > (await report.boundingBox())!.width + 1;
        await expect.poll(past, { message: `CONTROL: a column is past the edge at ${at}px` }).toBe(!cardAt(at));
        if (cardAt(at)) return expect(more(page), `at ${at}px each person is a card, and nothing scrolls`).toBeHidden();
        await expect(more(page), `at ${at}px nothing says the rest is past the edge`).toBeVisible();
        await expect(report, "a screen reader is not told").toHaveAccessibleDescription(/Scroll sideways for more/);
        const [words, frame] = [(await more(page).boundingBox())!, (await report.boundingBox())!];
        expect(words.x + words.width, "the words are cut themselves").toBeLessThanOrEqual(frame.x + frame.width + 1);
        // And the way it names works: the last tournament is past the edge, and scrolled to, it is in.
        const last = report.getByRole("columnheader").last();
        const ends = async () => {
          const box = (await last.boundingBox())!;
          return Math.round(box.x + box.width - (frame.x + frame.width));
        };
        expect(await ends(), `CONTROL: the last tournament is past the edge at ${at}px`).toBeGreaterThan(1);
        await last.scrollIntoViewIfNeeded();
        expect(await ends(), `the last tournament cannot be reached at ${at}px`).toBeLessThanOrEqual(1);
      };
      await look(page.viewportSize()!.width);
      if (testInfo.project.name === "desktop") {
        for (const at of [834, 1138, 768]) {
          await page.setViewportSize({ width: at, height: 900 });
          await look(at);
        }
      }
    } finally {
      await closeAll(desk);
      await dropClub(mark);
    }
  });

  /**
   * WHO CAN ACCESS WHAT, WHOLE ON A PHONE (27 Dec 2026). The role was off the screen at 320 and cut at 393, and the tournaments were a
   * sideways scroll past it. A person is a card there: the person, the role, then each tournament they have a part in, by its name.
   * Two tournaments with long names; one helper on one of them alone, so the other is left out of that card. At a desk it is the table
   * it was (the control). Each project is one width, 320, 393 and 1280, and the desktop's is then drawn in to 834. Nothing is pressed.
   */
  test("a person in Who can access what is whole on the screen: the person, the role, then the tournaments", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const mark = `zz-reportcard-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const desk = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
    try {
      const { event } = await makeEvent(club, "Spring Medal for the Featherstonehaugh Salver", { stages: [{}] });
      const { event: other } = await makeEvent(club, "Autumn Foursomes for the Cholmondeley Rosebowl", { stages: [{}] });
      const helper = { name: "Zz Bartholomew Featherstonehaugh-Cholmondeley", email: `${mark}-bartholomew.featherstonehaugh@example.invalid` };
      await prisma.account.create({ data: { eventId: event.id, ...helper, role: "assistant" } });
      await signIn(desk, baseURL!, club, event.id);
      const page = await desk.newPage();
      await openStaffAndAccess(page);
      await openAccessSection(page, "club");
      const report = page.getByRole("region", { name: "Who is in which tournament" });
      const helps = report.locator("tbody tr", { hasText: helper.email });
      // The secretary runs the club, so holds a role there and in both tournaments.
      const runs = report.locator("tbody tr").filter({ hasText: "Commissioner" }).first();

      const pictures = join("test-results", "standard-setup-under-ten-names");
      mkdirSync(pictures, { recursive: true });
      const look = async (at: number) => {
        await helps.scrollIntoViewIfNeeded();
        await expect(helps.getByText(helper.name), `the person at ${at}px`).toBeVisible();
        await report.screenshot({ path: join(pictures, `who-can-access-what-${at}.png`), animations: "disabled" });
        if (!cardAt(at)) {
          await expect(report.getByRole("columnheader", { name: "Org role" }), `the headings are gone at ${at}px`).toBeVisible();
          // Two tournaments with long names: their headings wrap, so both are on the screen, and nothing says there is more.
          await headingsAreWhole(page, report, [event.name, other.name], at);
          await expect(more(page), `at ${at}px it says there is more, and there is none`).toBeHidden();
          return;
        }
        const list = (await report.boundingBox())!;
        const right = Math.min(at, list.x + list.width) + 1;
        const whole = async (what: Locator, says: string) => {
          await expect(what, `${says} is not drawn at ${at}px`).toBeVisible();
          const box = (await what.boundingBox())!;
          expect(box.x, `${says} starts left of the list at ${at}px`).toBeGreaterThanOrEqual(list.x - 1);
          expect(box.x + box.width, `${says} is cut at the edge of the list at ${at}px`).toBeLessThanOrEqual(right);
          return box;
        };
        const cell = (row: Locator, label: string) => row.locator(`td[data-label="${label}"]`);
        for (const [who, row, tournaments] of [["the secretary", runs, [event.name, other.name]], ["the helper", helps, [event.name]]] as const) {
          const name = await whole(row.locator("td").first(), `${who}'s name`);
          const role = await whole(cell(row, "Org role"), `${who}'s role`);
          expect(role.y, `${who}'s role is not under the name at ${at}px`).toBeGreaterThanOrEqual(name.y + name.height - 1);
          for (const tournament of tournaments) {
            const box = await whole(cell(row, tournament), `${who}: ${tournament}`);
            await expect(cell(row, tournament), `${who}: "${tournament}" does not start under the role at ${at}px`).toHaveCSS("text-align", "left");
            expect(box.y, `${who}: "${tournament}" is not under the role at ${at}px`).toBeGreaterThanOrEqual(role.y + role.height - 1);
          }
        }
        await expect(cell(helps, event.name), "the helper's role on the tournament they help with").toContainText("Assistant");
        await expect(cell(helps, other.name), "a tournament the helper has no part in is on their card").toBeHidden();
        await whole(report.locator("table"), "the whole table");
        await expect(more(page), `at ${at}px each person is a card, and nothing scrolls`).toBeHidden();
        expect(await overflowing(page), `Who can access what: something runs past the edge at ${at}px`).toEqual([]);
      };
      const width = page.viewportSize()!.width;
      await look(width);
      if (testInfo.project.name === "desktop") {
        await page.setViewportSize({ width: 834, height: 900 });
        await look(834);
      }
    } finally {
      await closeAll(desk);
      await dropClub(mark);
    }
  });

  test("an Admin taken off the staff while their screen is open is refused in words where they pressed Add staff, and the screen is read-only after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-r7refused-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const device = testInfo.project.use;
    const ctx = await browser.newContext({ ...device, baseURL, storageState: undefined });
    try {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}] });
      // Set-up: a club Admin (with the Commissioner already in the club) who also runs this tournament.
      const admin = await prisma.user.create({
        data: { email: `${mark}-admin@example.invalid`, name: "Quinn Clubadmin", password: "x:unusable", emailVerifiedAt: new Date() },
      });
      await prisma.organizationMember.create({ data: { organizationId: club.orgId, userId: admin.id, role: "admin" } });
      await prisma.account.create({ data: { eventId: event.id, email: admin.email, name: admin.name, role: "admin" } });
      await signInWith(ctx, baseURL!, sessionOf(admin.id), event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "club admin");
      const newcomer = `${mark}-newcomer@example.invalid`;
      const WORDS = "Only a Commissioner or Admin can manage staff.";

      await openStaffAndAccess(page);
      let staff = await openAccessSection(page, "club");
      const add = staff.locator(".card", { has: page.locator(".card-title", { hasText: /^Add staff$/ }) }).last();
      await expect(add.getByLabel("Email"), "CONTROL: the Admin cannot type in Add staff before anything changes").toBeEnabled();
      await add.getByLabel("Name").fill("Casey Newcomer");
      await add.getByLabel("Email").fill(newcomer);

      // The Commissioner takes them off the staff while their screen is open (set-up, not the thing under test).
      await prisma.organizationMember.deleteMany({ where: { organizationId: club.orgId, userId: admin.id } });

      await add.getByRole("button", { name: "Add staff" }).click();
      const refusal = staff.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ hasText: WORDS });
      await expect(refusal, "the stale press is not refused in words where it was pressed").toBeVisible({ timeout: 20_000 });
      await expect(refusal).toBeInViewport();
      expect(await prisma.user.count({ where: { email: newcomer } }), "an account was made for the stale press").toBe(0);
      expect(
        await prisma.organizationMember.count({ where: { organizationId: club.orgId, user: { email: newcomer } } }),
        "somebody was added to the staff by a stale press",
      ).toBe(0);

      await page.reload();
      await openStaffAndAccess(page);
      staff = await openAccessSection(page, "club");
      // B185: a person no longer on the staff is not shown the club's staff screen at all, read-only or not.
      // Wait for the sentence first, then ask what is absent.
      await expect(
        staff.getByText("The club's staff list is for its Commissioner and Admins."),
        "the reason is not said where the staff list was",
      ).toBeVisible();
      await expect(staff.getByRole("button", { name: "Add staff" }), "Add staff is still offered after a reload").toHaveCount(0);
      await expect(staff.getByText(`${mark}-secretary@example.invalid`), "the Commissioner's address is still shown").toHaveCount(0);

      expect(errors, "a screen threw").toEqual([]);
    } finally {
      await closeAll(ctx);
      await dropClub(mark);
    }
  });
});

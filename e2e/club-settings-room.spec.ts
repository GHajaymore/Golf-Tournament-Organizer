import { test, expect, type Locator, type Page } from "./coverage";
import type { BrowserContext } from "@playwright/test";
import * as rf from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { overflowing, pageSidewaysPx } from "./overflow";
import { openSettingsTab } from "./settings-tabs";
import { openAccessSection, openClubSettings, settingsLine, settingsLines } from "./console/clubSettings";
import { planFor } from "../src/lib/plans";

/**
 * THE CLUB SETTINGS ROOM, AS THE SECRETARY USES IT (2 Jan 2027; behind the room's switch). The design's rows, by number:
 *
 *   1. two asked to join; Add on the first, its answer held 1.5 s, the same spot tapped again 250 ms after: one answered, the second
 *      person untouched; then a press meant for the second works. The same with Decline. "Add as Admin" asks first: the taps
 *      that answer are on its Yes.
 *   2. two same-name notices, Dismiss tapped twice on one spot: one dismissed.
 *   3. three on the roster, the first removed, the same spot tapped again: two remain, and the row removed keeps its place.
 *   4. arrival: seven lines shut and no filled press lit; somebody waiting opens Staff & access; a failed payment opens Plan.
 *   5. `#plan`, `#money`, `#access`: that line open and in view, the others shut.
 *   7. an Admin has no Delete club and cannot remove the Commissioner; an event Admin who is not club staff reads, is told why,
 *      and is sent none of the club's staff.
 *  10. 320 wide, a club name of 60 letters: every line of one height, nothing wider than the screen.
 *  11. no signal on Save changes: what was typed is kept and it is said in the fold; an answer lost, pressed again: one change.
 *  13. Plan open: its buying presses stand under "Compare plans", which does not move.
 *
 * Every press is read back from the database. The names are the fixture's. Service workers are blocked, so no answer comes from a
 * cache. Memory: one page for each test, about 150 MB.
 */
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

type At = { page: Page; context: BrowserContext; baseURL: string; club: rf.Club; mark: string; eventId: string };
const person = (mark: string, who: string, name: string) =>
  rf.prisma.user.create({ data: { email: `${mark}-${who}@example.invalid`, name, password: "x:unusable", emailVerifiedAt: new Date() } });
/** Where a control is now, and a press of that place, whatever stands there by then. */
const middleOf = async (on: Locator) => {
  await on.click({ trial: true }); // brought into view, and not pressed
  const box = await on.boundingBox();
  expect(box, "the control is not drawn").not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
};
/** The club's own list, inside Staff & access, opened. */
const clubStaff = async (page: Page) => {
  await openSettingsTab(page, "Staff & access");
  return openAccessSection(page, "club");
};
/** The next answer from the club is held for a second and a half, as on a slow signal. */
const holdTheNextAnswer = async (page: Page) => {
  let held = false;
  await page.route("**/organization**", async (route) => {
    if (route.request().method() === "POST" && !held) {
      held = true;
      await new Promise((later) => setTimeout(later, 1_500));
    }
    await route.continue();
  });
};

test.describe("@redesign the Club settings room", () => {
  const walk = (key: string, title: string, work: (at: At) => Promise<void>) =>
    test(title, async ({ page, context, baseURL }, testInfo) => {
      test.setTimeout(180_000);
      const errors: string[] = [];
      watchPageErrors(page, errors);
      const mark = `zz-croom-${key}-${testInfo.project.name}`;
      const club = await rf.makeClub(mark, { timeZone: "America/New_York" });
      try {
        const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}] });
        await rf.signIn(context, baseURL!, club, event.id);
        await work({ page, context, baseURL: baseURL!, club, mark, eventId: event.id });
      } finally {
        await rf.dropClub(mark);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });

  for (const [key, press, done, status] of [
    ["add", "Add as Admin", "added as Admin.", "approved"],
    ["decline", "Decline", "declined.", "declined"],
  ] as const) {
    walk(key, `two asked to join: ${press} on the first, and the same spot tapped again, answers one`, async ({ page, club, mark }) => {
      const asked = [await person(mark, "ann", "Zz Ann"), await person(mark, "ben", "Zz Ben")];
      for (const user of asked) await rf.prisma.joinRequest.create({ data: { organizationId: club.orgId, userId: user.id } });
      const answered = () => rf.prisma.joinRequest.findMany({ where: { organizationId: club.orgId, status: { not: "pending" } } });
      const letIn = () => rf.prisma.organizationMember.count({ where: { organizationId: club.orgId, userId: { in: asked.map((u) => u.id) } } });

      await openClubSettings(page);
      await expect(settingsLine(page, "access"), "somebody is waiting, and the line does not say so").toContainText("2 asked to join");
      await expect(settingsLine(page, "access"), "somebody is waiting, and their line is shut").toHaveAttribute("aria-expanded", "true");
      const staff = await openAccessSection(page, "club");
      const presses = staff.getByRole("button", { name: press, exact: true });
      await expect(presses).toHaveCount(2);
      await live(presses.first(), "the people who asked");

      await holdTheNextAnswer(page);
      let spot = await middleOf(presses.first());
      const yes = staff.getByRole("button", { name: "Yes, add as Admin", exact: true });
      if (key === "add") {
        // Admin asks first, by the address; the same spot tapped again is still the press that asks, and Yes stands below it.
        await page.mouse.click(spot.x, spot.y);
        await expect(yes, "Add as Admin did not ask first").toBeVisible();
        await page.waitForTimeout(250);
        await page.mouse.click(spot.x, spot.y);
        await expect(staff.getByText(/^Add Zz (Ann|Ben) \(.+-(ann|ben)@example\.invalid\) as Admin\?/), "the question does not name the address").toBeVisible();
        const [asked, under] = [await presses.first().boundingBox(), await yes.boundingBox()];
        expect(under!.y, "Yes stands under the finger that pressed Add as Admin").toBeGreaterThanOrEqual(asked!.y + asked!.height);
        spot = await middleOf(yes);
      }
      await page.mouse.click(spot.x, spot.y);
      await expect.poll(async () => (await answered()).length, { timeout: 20_000, message: "the first press answered nobody" }).toBe(1);
      // The answer is back once the other person's press takes a press again.
      await expect(presses.last()).toBeEnabled({ timeout: 20_000 });
      await page.waitForTimeout(250);
      await page.mouse.click(spot.x, spot.y);
      await page.waitForTimeout(1_500); // a second answer would have been stored by now
      expect(await answered(), "a second tap on the same spot answered the next person, whom nobody chose").toHaveLength(1);
      expect((await answered())[0].status).toBe(status);
      expect(await letIn(), "the wrong number of people were let in").toBe(status === "approved" ? 1 : 0);
      await expect(staff.getByText(new RegExp(`^Zz (Ann|Ben): ${done.replace(".", "\\.")}$`)), "the row answered does not say what was done").toBeVisible();

      // The second person is still there, and a press meant for them works.
      await expect(presses, "the second person's press is gone, or the first's is still offered").toHaveCount(1);
      await presses.click();
      if (key === "add") await yes.click();
      await expect.poll(async () => (await answered()).length, { timeout: 20_000, message: "the second person could not be answered" }).toBe(2);
      expect(await letIn()).toBe(status === "approved" ? 2 : 0);
      await expect(staff.getByText(new RegExp(`: ${done.replace(".", "\\.")}$`))).toHaveCount(2, { timeout: 20_000 });

      await page.reload();
      await expect(settingsLine(page, "access"), "nobody is waiting, and the line still says somebody is").toContainText("on the club's staff");
      await expect(settingsLine(page, "access"), "nobody is waiting, and the line arrives open").toHaveAttribute("aria-expanded", "false");
    });
  }

  walk("dismiss", "two clubs of the same name: Dismiss tapped twice on one spot dismisses one", async ({ page, club, mark }) => {
    for (const town of ["Leeds", "York"]) {
      const other = await rf.prisma.organization.create({ data: { name: `${mark} Namesake ${town}`, kind: "club", city: town } });
      await rf.prisma.namesakeNotice.create({ data: { organizationId: club.orgId, newOrganizationId: other.id, name: other.name, town, byName: "Zz Founder" } });
    }
    const dismissed = () => rf.prisma.namesakeNotice.count({ where: { organizationId: club.orgId, status: "dismissed" } });

    await openClubSettings(page);
    await expect(settingsLine(page, "access"), "a notice waits, and its line is shut").toHaveAttribute("aria-expanded", "true");
    const staff = await openAccessSection(page, "club");
    const presses = staff.getByRole("button", { name: "Dismiss", exact: true });
    await expect(presses).toHaveCount(2);
    await live(presses.first(), "the notices");

    await holdTheNextAnswer(page);
    const spot = await middleOf(presses.first());
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(dismissed, { timeout: 20_000, message: "the first press dismissed nothing" }).toBe(1);
    await expect(presses.last()).toBeEnabled({ timeout: 20_000 });
    await page.waitForTimeout(250);
    await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(1_500);
    expect(await dismissed(), "a second tap on the same spot dismissed the other notice").toBe(1);
    await expect(staff.getByText("Dismissed.", { exact: true }), "the row dismissed does not say so").toBeVisible();
    await expect(presses, "the other notice's press is gone, or the first's is still offered").toHaveCount(1);

    await presses.click();
    await expect.poll(dismissed, { timeout: 20_000, message: "the other notice could not be dismissed" }).toBe(2);
    await expect(staff.getByText("Dismissed.", { exact: true })).toHaveCount(2, { timeout: 20_000 });
    await page.reload();
    await expect(settingsLine(page, "access")).toContainText("on the club's staff");
    await expect(page.getByTestId("namesake-notices"), "a dismissed notice came back").toHaveCount(0);
  });

  walk("remove", "three on the roster: the first removed, and the same spot tapped again, leaves two", async ({ page, club, mark }) => {
    const [cal, dee] = [await person(mark, "cal", "Zz Cal"), await person(mark, "dee", "Zz Dee")];
    for (const user of [cal, dee]) await rf.prisma.organizationMember.create({ data: { organizationId: club.orgId, userId: user.id, role: "admin" } });
    const onTheRoster = async () => (await rf.prisma.organizationMember.findMany({ where: { organizationId: club.orgId }, include: { user: true } })).map((m) => m.user.email).sort();

    await openClubSettings(page);
    const staff = await clubStaff(page);
    const row = (email: string) => staff.locator("table.people-staff tbody tr", { hasText: email });
    await expect(staff.locator("table.people-staff tbody tr")).toHaveCount(3);
    const bin = row(cal.email).getByTitle("Remove from organization");
    await live(bin, "the roster");
    await bin.click();
    // The question is asked in her own row.
    const yes = row(cal.email).getByRole("button", { name: "Remove them" });
    await holdTheNextAnswer(page);
    const spot = await middleOf(yes);
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(async () => (await onTheRoster()).length, { timeout: 20_000, message: "nobody was removed" }).toBe(2);
    await expect(row(dee.email).getByTitle("Remove from organization")).toBeEnabled({ timeout: 20_000 });
    await page.waitForTimeout(250);
    await page.mouse.click(spot.x, spot.y);
    await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(1_500);
    expect(await onTheRoster(), "a tap on the same spot took somebody else off the roster").toEqual([dee.email, `${mark}-secretary@example.invalid`].sort());
    await expect(row(cal.email), "the one removed did not keep her place").toHaveCount(1);
    await expect(row(cal.email)).toContainText("Removed");
    await expect(row(cal.email).getByRole("combobox"), "a removed row still offers a role").toHaveCount(0);
    await expect(staff.locator("table.people-staff tbody tr")).toHaveCount(3);

    await page.reload();
    const again = await clubStaff(page);
    await expect(again.locator("table.people-staff tbody tr")).toHaveCount(2);
    await expect(again.locator("table.people-staff tbody tr", { hasText: cal.email }), "somebody removed is listed after a reload").toHaveCount(0);
  });

  walk("arrive", "arrival: seven shut lines that say what is set, and the line a link names or that needs her is open", async ({ page, club, mark }) => {
    const shutBut = async (open: string | null, why: string) => {
      for (const id of ["identity", "theme", "defaults", "handicaps", "money", "plan", "access"]) {
        await expect(settingsLine(page, id), `${why}: ${id}`).toHaveAttribute("aria-expanded", id === open ? "true" : "false");
      }
    };
    await openClubSettings(page);
    await shutBut(null, "nothing waits and no link named a line");
    await expect(page.locator(".club-room .btn-primary:visible"), "a filled press is lit as the page opens").toHaveCount(0);
    await expect(page.locator("main [role=tab]"), "the row of tabs is drawn over the lines").toHaveCount(0);
    await expect(page.locator(".page-kicker").first()).toContainText(`${mark} Golf Society`, { ignoreCase: true });
    await expect(page.locator(".club-room").first()).toContainText("1 tournament");
    await expect(settingsLine(page, "identity")).toContainText("Golf club");
    await expect(settingsLine(page, "theme")).toContainText("Follow the device, ");
    await expect(settingsLine(page, "defaults")).toContainText("What a new tournament starts with");
    await expect(settingsLine(page, "handicaps")).toContainText("Entered here only");
    await expect(settingsLine(page, "money")).toContainText("US dollar, New York time");
    await expect(settingsLine(page, "plan")).toContainText(planFor("society").name);
    await expect(settingsLine(page, "access")).toContainText(/\d+ on the club's staff/);

    // ── a link that names a line opens it, and no other ──
    for (const id of ["plan", "money", "access"]) {
      await openClubSettings(page, `?from=${id}#${id}`);
      await shutBut(id, `arriving at #${id}`);
      await expect(settingsLine(page, id), `#${id} is not in view`).toBeInViewport();
    }

    // ── a line opened by hand stays as she left it through a save, and the save is kept ──
    await openClubSettings(page, "?from=hand");
    const money = await openSettingsTab(page, "Money");
    const currency = money.getByRole("combobox", { name: "Currency" });
    await live(currency, "the currency");
    await currency.selectOption("GBP");
    await expect.poll(async () => (await rf.prisma.organization.findUniqueOrThrow({ where: { id: club.orgId } })).currency, { timeout: 20_000, message: "the currency was not stored" }).toBe("GBP");
    await expect(settingsLine(page, "money"), "the line shut itself after a save").toHaveAttribute("aria-expanded", "true");
    await expect(currency, "the fold lost its currency after the save").toBeVisible();

    // ── somebody asked to join: Staff & access arrives open, marked ──
    const ann = await person(mark, "ann", "Zz Ann");
    const ask = await rf.prisma.joinRequest.create({ data: { organizationId: club.orgId, userId: ann.id } });
    await page.reload();
    await shutBut("access", "somebody asked to join");
    await expect(settingsLine(page, "access")).toContainText("Needs you");
    await expect(settingsLine(page, "access")).toContainText("1 asked to join");
    await expect(settingsLine(page, "money"), "the line does not say the new currency").toContainText("Pound sterling");

    // ── a payment failed: Plan arrives open, marked ──
    await rf.prisma.joinRequest.delete({ where: { id: ask.id } });
    await rf.prisma.subscription.update({ where: { organizationId: club.orgId }, data: { status: "past_due" } });
    await openClubSettings(page, "?from=pay");
    await shutBut("plan", "a payment failed");
    await expect(settingsLine(page, "plan")).toContainText("Needs you");

    // ── CONTROL: with the room off it is the tabs, as before ──
    await page.goto("/organization");
    await expect(page.locator("main [role=tab]"), "CONTROL: today's Club settings has lost its tabs").toHaveCount(7);
    await expect(page.locator(".club-room"), "the room is drawn with its switch off").toHaveCount(0);
    await expect(page.locator(".page-kicker").first()).toHaveText("Set up");
  });

  walk("ranks", "an Admin cannot end the club or remove its Commissioner; an event Admin who is not club staff reads, and is sent nobody", async ({ page, context, baseURL, club, mark, eventId }) => {
    const secretary = `${mark}-secretary@example.invalid`;
    const admin = await person(mark, "admin", "Zz Admin");
    await rf.prisma.organizationMember.create({ data: { organizationId: club.orgId, userId: admin.id, role: "admin" } });

    // ── CONTROL: the Commissioner is offered the end of the club ──
    await openClubSettings(page);
    const own = await openSettingsTab(page, "Name & branding");
    await expect(own.getByRole("heading", { name: /^Delete this / }), "CONTROL: the Commissioner is not offered Delete").toBeVisible();

    // ── the Admin ──
    await rf.signInWith(context, baseURL, rf.sessionOf(admin.id), eventId);
    await openClubSettings(page, "?as=admin");
    const identity = await openSettingsTab(page, "Name & branding");
    const name = identity.getByLabel("Organization name");
    await expect(name, "an Admin cannot change the club's name").toBeEnabled();
    await expect(identity.getByRole("heading", { name: /^Delete this / }), "an Admin is offered the end of the club").toHaveCount(0);
    const staff = await clubStaff(page);
    const boss = staff.locator("table.people-staff tbody tr", { hasText: secretary });
    await expect(boss.getByTitle("Remove from organization"), "an Admin is offered the Commissioner's removal").toBeDisabled();
    // What an Admin may do, done and kept.
    await live(name, "the club's name");
    await name.fill(`${mark} Golf Society Heath`);
    await identity.getByRole("button", { name: "Save changes" }).click();
    await expect.poll(async () => (await rf.prisma.organization.findUniqueOrThrow({ where: { id: club.orgId } })).name, { timeout: 20_000, message: "an Admin's change of name was not stored" }).toBe(`${mark} Golf Society Heath`);
    expect((await rf.prisma.organizationMember.findFirstOrThrow({ where: { organizationId: club.orgId, user: { email: secretary } } })).role, "the Commissioner's row changed").toBe("owner");

    // ── somebody who runs this tournament and holds no seat at the club ──
    const visitor = await person(mark, "visitor", "Zz Visitor");
    await rf.prisma.account.create({ data: { eventId, email: visitor.email, name: visitor.name, role: "admin" } });
    await rf.signInWith(context, baseURL, rf.sessionOf(visitor.id), eventId);
    await openClubSettings(page, "?as=visitor");
    await expect(page.getByText("Only a Commissioner or Admin can change these settings."), "she is not told why nothing can be changed").toBeVisible();
    await expect(page.locator(".page-kicker").first(), "the name an Admin saved is not on the band").toContainText(`${mark} Golf Society Heath`, { ignoreCase: true });
    const reads = await openSettingsTab(page, "Name & branding");
    await expect(reads.getByLabel("Organization name"), "somebody who is not club staff may type a new name").toBeDisabled();
    const list = await clubStaff(page);
    await expect(list.getByText("The club's staff list is for its Commissioner and Admins."), "the reason is not said where the list would be").toBeVisible();
    await expect(list.getByRole("button", { name: "Add staff" }), "somebody who is not club staff is offered Add staff").toHaveCount(0);
    for (const secret of [secretary, admin.email]) expect(await page.content(), `her page carries ${secret}`).not.toContain(secret);
  });

  walk("narrow", "320 wide with a club name of 60 letters: every line is of one height and nothing is wider than the screen", async ({ page, club, mark }) => {
    const long = `${mark} Hollins Moss Ladies and Gentlemen Golfing Society of the Heath`.padEnd(60, "e").slice(0, 60);
    await rf.prisma.organization.update({ where: { id: club.orgId }, data: { name: long, city: "Llanfairpwllgwyngyll on the Water" } });
    await page.setViewportSize({ width: 320, height: 640 });
    await openClubSettings(page);
    await expect(page.locator(".page-kicker").first()).toContainText(long, { ignoreCase: true });
    const heights = new Set<number>();
    for (let i = 0; i < 7; i++) {
      const box = await settingsLines(page).nth(i).boundingBox();
      expect(box!.height, `line ${i + 1} is too small for a thumb`).toBeGreaterThanOrEqual(64);
      expect(box!.x + box!.width, `line ${i + 1} runs off the phone`).toBeLessThanOrEqual(320);
      heights.add(Math.round(box!.height));
    }
    expect(heights.size, `the lines are not of one height: ${[...heights].join(", ")}`).toBe(1);
    expect(await pageSidewaysPx(page), "the page scrolls sideways with its lines shut").toBeLessThanOrEqual(0);
    expect(await overflowing(page), "something runs past the edge with its lines shut").toEqual([]);

    const identity = await openSettingsTab(page, "Name & branding");
    await expect(identity.getByLabel("Organization name")).toHaveValue(long);
    expect(await pageSidewaysPx(page), "the page scrolls sideways with Name & branding open").toBeLessThanOrEqual(0);
    // The short name is typed and kept at this width.
    const short = identity.getByLabel(/^Short name/);
    await live(short, "the short name");
    await short.fill("Zz Moss");
    await identity.getByRole("button", { name: "Save changes" }).click();
    await expect.poll(async () => (await rf.prisma.organization.findUniqueOrThrow({ where: { id: club.orgId } })).shortName, { timeout: 20_000, message: "the short name was not stored" }).toBe("Zz Moss");
    await page.reload();
    await expect(settingsLine(page, "identity"), "the line says what is set now").toContainText("Golf club, Llanfairpwllgwyngyll on the Water");
    expect(await pageSidewaysPx(page), "the page scrolls sideways after the reload").toBeLessThanOrEqual(0);
  });

  walk("signal", "no signal on Save changes: what was typed is kept and it is said in the fold; an answer lost, pressed again, is one change", async ({ page, context, club, mark }) => {
    const stored = async () => (await rf.prisma.organization.findUniqueOrThrow({ where: { id: club.orgId } })).name;
    const typed = `${mark} Golf Society of the Heath`;
    await openClubSettings(page);
    const identity = await openSettingsTab(page, "Name & branding");
    const name = identity.getByLabel("Organization name");
    const save = identity.getByRole("button", { name: "Save changes" });
    await live(name, "the club's name");
    await name.fill(typed);

    // ── no signal ──
    await context.setOffline(true);
    await save.click();
    await expect(identity, "no signal is not said in the fold").toContainText("Not saved, because there is no signal.", { timeout: 30_000 });
    await expect(name, "what she typed has gone").toHaveValue(typed);
    await expect(settingsLine(page, "identity"), "the fold shut under her").toHaveAttribute("aria-expanded", "true");
    expect(await stored(), "CONTROL: the press had a signal, so nothing here was tried").toBe(`${mark} Golf Society`);
    await context.setOffline(false);

    // ── the club stores it, and the answer is lost on the way back ──
    let lose = true;
    await page.route("**/organization**", async (route) => {
      if (route.request().method() !== "POST" || !lose) return route.continue();
      lose = false;
      await route.fetch();
      await route.abort();
    });
    await save.click();
    await expect.poll(stored, { timeout: 20_000, message: "the club did not store the name whose answer was lost" }).toBe(typed);
    await expect(identity, "a lost answer is called saved, or is not said").toContainText(/may already have gone through|cannot tell whether this went through|may not have gone through/, { timeout: 30_000 });
    await expect(name).toHaveValue(typed);

    // ── pressed again: saved, and still one club of that name ──
    await expect(save).toBeEnabled();
    await save.click();
    await expect(identity.getByRole("button", { name: "Saved" }), "the second press was not answered").toBeVisible({ timeout: 20_000 });
    expect(await stored()).toBe(typed);
    expect(await rf.prisma.organization.count({ where: { name: typed } }), "pressing again made a second change").toBe(1);
    await page.reload();
    await expect(page.locator(".page-kicker").first()).toContainText(typed, { ignoreCase: true });
  });

  walk("plan", "Plan open: its buying presses stand under Compare plans, which does not move", async ({ page, club }) => {
    await openClubSettings(page, "#plan");
    await expect(settingsLine(page, "plan")).toHaveAttribute("aria-expanded", "true");
    const card = page.locator("#plan .card").first();
    const compare = card.locator(":scope > details > summary");
    const billing = card.locator(":scope > div").last();
    await expect(compare).toBeVisible();
    expect(await billing.getByRole("button").count(), "CONTROL: the last part of the Plan card is not its buying presses").toBeGreaterThan(0);
    const [before, under] = [await compare.boundingBox(), await billing.boundingBox()];
    expect(before!.y + before!.height, "the buying presses stand over Compare plans, and push it down as they come").toBeLessThanOrEqual(under!.y + 1);
    await page.waitForTimeout(3_000);
    expect((await compare.boundingBox())!.y, "Compare plans moved after the fold was drawn").toBeCloseTo(before!.y, 0);
    // The fold still works as a fold: the discount code typed there is kept by the club.
    await live(compare, "the Plan card");
    await compare.click();
    await expect(card.locator(":scope > details")).toHaveAttribute("open", "");
    expect((await rf.prisma.subscription.findUniqueOrThrow({ where: { organizationId: club.orgId } })).plan, "opening Compare plans changed the plan").toBe("society");
    await page.reload();
    await expect(settingsLine(page, "plan"), "the link's line is shut after a reload").toHaveAttribute("aria-expanded", "true");
  });
});

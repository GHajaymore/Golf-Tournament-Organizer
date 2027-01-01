import { test, expect, type BrowserContext, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, sessionOf, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { expectFitsAt320 } from "./overflow";
import { PlayersPage } from "./console/players";
import { PRESS_IT_AGAIN, wholeRosterButton } from "../src/lib/domain/roster-entry";
import { PLAYER_LINK_WORDS } from "../src/lib/domain/player-link";

/**
 * THE ENTRIES ROOM, USED AS A SECRETARY USES IT (the UI/UX Lead's page 80, section 7, 1 Jan 2027; behind the Players room's switch).
 *
 * One list, one foot, and NOTHING MOVES UNDER A FINGER. Most rows here are about that: a second tap, an answer that never came, an
 * entry that arrives while a row is open. Every figure expected is counted by hand from the fixture and read back from what is stored.
 *
 *   1. two taps on one Accept accept one person, and the same with Decline; a full field sends the next to the waiting list, and says so
 *   2. an open row keeps its place and what is typed in it while the list under it changes
 *   3. the whole roster, its answer lost on the way, pressed again: nobody goes in twice
 *   4. somebody already entered, come back by the form and by a file: one entry
 *   5. several removed, one of them hidden by the search: all three go, and the question says who moves in
 *   6. two taps on the foot as its press changes: one act, and entries are not closed by the second
 *   7. tees and a flight given in the row, at 320
 *   8. a guest's link opens in their own row
 *   9. one of 200 players found and opened in two actions
 *  10. a club that has lapsed is offered no press that would refuse; an assistant's Change works
 *
 * The reasons a file's line is left out are not walked again: both screens draw the one `EntryFile`, and `importer-parity.test.ts`
 * and the import specs hold its words. Clubs are `zz-heath-…`, names invented, dropped in a `finally`.
 */

const COURSE_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5];
const COURSE_SI = [7, 3, 15, 1, 11, 5, 17, 13, 9, 8, 4, 16, 2, 12, 6, 18, 14, 10];

// Answers are held and dropped here, and a service worker would answer in their place.
test.use({ serviceWorkers: "block" });

interface Desk {
  club: Club;
  page: Page;
  room: PlayersPage;
}

/** One club for one test, its secretary signed in at a page, and everything dropped after. */
async function atTheDesk(what: string, { page }: { page: Page }, testInfo: TestInfo, work: (desk: Desk) => Promise<void>) {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-heath-${what}-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    await work({ club, page, room: new PlayersPage(page) });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
}

/** Somebody who has asked to play and waits for the secretary. */
const asks = (club: Club, eventId: string, name: string, seed: number) =>
  prisma.player.create({ data: { eventId, name, email: `${club.mark}-ask${seed}@example.invalid`, handicap: 14, seed, status: "pending" } });
const statusOf = async (id: string) => (await prisma.player.findUnique({ where: { id }, select: { status: true } }))?.status ?? "gone";
const open = async (room: PlayersPage, context: BrowserContext, baseURL: string, club: Club, eventId: string) => {
  await signIn(context, baseURL, club, eventId);
  await room.open("Entries");
  await expect(room.entries(), "the Entries room is not drawn").toBeVisible();
};

test.describe("@redesign the Entries room", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size; row 7 is at 320 on both");
  });

  test("two taps on one Accept accept one person, the same with Decline, and a full field says the waiting list", async ({ page, context, baseURL }, testInfo) => {
    await atTheDesk("taps", { page }, testInfo, async ({ club, room }) => {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 4, event: { capacity: 5 } });
      const [ann, bo, cy] = [await asks(club, event.id, "Zz Ann Heath", 11), await asks(club, event.id, "Zz Bo Heath", 12), await asks(club, event.id, "Zz Cy Heath", 13)];
      await open(room, context, baseURL!, club, event.id);
      const row = (id: string) => room.entries().locator(`[data-pending-row="${id}"]`);

      const accept = row(ann.id).getByRole("button", { name: /^Accept/ });
      await live(accept);
      await accept.hover();
      const thumb = (await accept.boundingBox())!;
      await accept.dblclick();
      await expect(row(ann.id)).toContainText("Accepted, in the field", { timeout: 20_000 });
      // A third tap, late, where the press was: the next entry has not come up under the thumb.
      await page.mouse.click(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
      await expect(row(bo.id).getByRole("button", { name: /^Accept/ }), "the second entry's press went away").toBeVisible();
      expect([await statusOf(ann.id), await statusOf(bo.id), await statusOf(cy.id)]).toEqual(["confirmed", "pending", "pending"]);

      await row(bo.id).getByRole("button", { name: /^Decline/ }).dblclick();
      await expect(row(bo.id)).toContainText("Declined", { timeout: 20_000 });
      expect(await statusOf(bo.id), "the declined entry is still in the event").not.toBe("confirmed");
      expect(await statusOf(cy.id), "the second tap answered the next entry").toBe("pending");

      // Five places, five in: the next one waits, and the row says where they went.
      await row(cy.id).getByRole("button", { name: /^Accept/ }).click();
      await expect(row(cy.id)).toContainText("Accepted, on the waitlist", { timeout: 20_000 });
      expect(await statusOf(cy.id)).toBe("waitlisted");
      await expect(room.figure("confirmed")).toContainText("5 of 5");

      await page.reload();
      await expect(page.getByText("Zz Cy Heath").filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
      await expect(room.figure("waitlisted")).toContainText("1");
      await expect(room.figure("pending")).toContainText("0");
      await expect(row(ann.id), "an entry answered before the reload is still asked about").toHaveCount(0);
    });
  });

  test("an open row keeps its place and what is typed while the list under it changes", async ({ page, context, baseURL }, testInfo) => {
    await atTheDesk("still", { page }, testInfo, async ({ club, room }) => {
      const { event, players } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 4 });
      const waiting = await asks(club, event.id, "Zz Bo Heath", 12);
      await open(room, context, baseURL!, club, event.id);
      const mine = room.row(players[1].name);
      const change = mine.getByRole("button", { name: `Change ${players[1].name}` });
      await live(change);
      await change.click();
      const box = mine.getByRole("textbox", { name: `Handicap for ${players[1].name}` });
      await box.fill("15.5");
      const first = room.row(players[0].name);
      const gap = async () => Math.round((await mine.boundingBox())!.y - (await first.boundingBox())!.y);
      const before = await gap();

      // Another entry comes in from elsewhere, and the list is read again by an answer given lower down it.
      await prisma.player.create({ data: { eventId: event.id, name: "Aaron Zz Heath", email: `${club.mark}-late@example.invalid`, handicap: 3, seed: 0, status: "confirmed" } });
      await room.entries().locator(`[data-pending-row="${waiting.id}"]`).getByRole("button", { name: /^Accept/ }).click();
      await expect(room.row("Aaron Zz Heath"), "CONTROL: the list was not read again, so nothing here was tried").toBeVisible({ timeout: 20_000 });
      await expect(box, "what was typed was lost").toHaveValue("15.5");
      expect(await gap(), "the open row moved").toBe(before);

      await room.dock().getByRole("button", { name: "Save player" }).click();
      await expect.poll(async () => (await prisma.player.findUniqueOrThrow({ where: { id: players[1].id } })).handicap, { timeout: 20_000, message: "the handicap typed was not stored" }).toBe(15.5);
      await expect(room.dock().getByRole("button", { name: "Save player" }), "the row did not close").toHaveCount(0, { timeout: 20_000 });
      await page.reload();
      await expect(room.row(players[1].name)).toContainText("15.5");
    });
  });

  test("the whole roster, its answer lost on the way, pressed again: nobody goes in twice", async ({ page, context, baseURL }, testInfo) => {
    await atTheDesk("lost", { page }, testInfo, async ({ club, room }) => {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 0 });
      for (const [i, name] of ["Ann", "Bo", "Cy", "Di", "Ed"].entries()) {
        await prisma.member.create({ data: { organizationId: club.orgId, name: `Zz ${name} Heath`, email: `${club.mark}-m${i}@example.invalid`, phone: `555010${i}`, handicap: 8 + i } });
      }
      await open(room, context, baseURL!, club, event.id);
      const inTheField = () => prisma.player.count({ where: { eventId: event.id } });

      let lost = 0;
      await page.route(/\/registration(?:\?.*)?$/, async (route) => {
        if (route.request().method() !== "POST" || lost > 0) return route.fallback();
        lost += 1;
        await route.fetch();
        await route.abort("connectionreset");
      });
      const addAll = room.dock().getByRole("button", { name: wholeRosterButton(5, event.name) });
      await live(addAll);
      await addAll.click();
      await expect(room.dock(), "a lost answer is not said where the press was").toContainText(PRESS_IT_AGAIN, { timeout: 30_000 });
      expect(lost, "CONTROL: no answer was lost").toBe(1);
      expect(await inTheField(), "CONTROL: the club did not store them, so nothing here was lost").toBe(5);

      await addAll.click();
      await expect(room.dock()).not.toContainText(PRESS_IT_AGAIN, { timeout: 30_000 });
      await expect.poll(inTheField, { message: "pressing again put people in twice" }).toBe(5);
      await page.reload();
      await expect(room.entries().locator("[data-field-row]")).toHaveCount(5);
    });
  });

  test("somebody already entered, come back by the form and by a file, is one entry", async ({ page, context, baseURL }, testInfo) => {
    await atTheDesk("once", { page }, testInfo, async ({ club, room }) => {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 1 });
      await prisma.player.create({ data: { eventId: event.id, name: "Zz Rowan Heath", handicap: 9.1, handicapSource: "ghin", ghin: "7654321", seed: 2, status: "confirmed" } });
      await open(room, context, baseURL!, club, event.id);
      const rowans = () => prisma.player.count({ where: { eventId: event.id, name: "Zz Rowan Heath" } });

      await room.addBy("Somebody new");
      await page.getByRole("textbox", { name: "Player name" }).fill("Zz Rowan Heath");
      const ghin = page.locator('input[name="new-source"][value="ghin"]');
      await ghin.locator("xpath=ancestor::label[1]").click();
      await expect(ghin).toBeChecked();
      await page.locator('input[name="new-handicap"]').fill("9.1");
      await page.locator('input[name="new-ghin"]').fill("7654321");
      await room.dock().getByRole("button", { name: "Add to field" }).click();
      await expect(room.dock(), "nobody said they are entered already").toContainText(/already/i, { timeout: 20_000 });
      expect(await rowans(), "the form entered one person twice").toBe(1);
      await room.dock().getByRole("button", { name: "Cancel" }).click();

      await room.addBy("From a file");
      const csv = ["name,email,handicap,handicap id", "Zz Rowan Heath,,9.1,7654321", `Zz Perrin Heath,${club.mark}-perrin@example.invalid,12,`].join("\n");
      await page.locator('input[type="file"][accept*="csv"]').setInputFiles({ name: "entries.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
      const check = page.getByTestId("csv-preview");
      await check.getByRole("button", { name: "Import 1 player" }).click();
      await expect.poll(() => prisma.player.count({ where: { eventId: event.id, name: "Zz Perrin Heath" } }), { message: "CONTROL: the file entered nobody" }).toBe(1);
      expect(await rowans(), "the file entered one person twice").toBe(1);
      await expect(page.getByText(/Imported 1/)).toBeVisible({ timeout: 20_000 });
      await page.reload();
      await expect(room.row("Zz Rowan Heath")).toHaveCount(1);
    });
  });

  test("several removed, one of them hidden by the search: all three go, and the question says who moves in", async ({ page, context, baseURL }, testInfo) => {
    await atTheDesk("several", { page }, testInfo, async ({ club, room }) => {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 0, event: { capacity: 12 } });
      const entered = (n: number, status: string) => ({ eventId: event.id, name: `Zz Number ${String(n).padStart(3, "0")}`, email: `${club.mark}-n${n}@example.invalid`, handicap: n, seed: n, status });
      await prisma.player.createMany({ data: [...Array.from({ length: 12 }, (_, i) => entered(i + 1, "confirmed")), entered(13, "waitlisted"), entered(14, "waitlisted")] });
      await open(room, context, baseURL!, club, event.id);
      const start = room.entries().getByRole("button", { name: "Remove several" });
      await live(start);
      await start.click();
      for (const n of ["002", "005", "009"]) await room.entries().getByRole("checkbox", { name: `Remove Zz Number ${n}` }).click();
      await room.entries().getByRole("searchbox", { name: "Find a player" }).fill("number 00");
      await room.entries().getByRole("searchbox", { name: "Find a player" }).fill("number 005");
      await expect(room.entries().locator("[data-field-row]"), "CONTROL: the search hides nobody").toHaveCount(1);

      let asked = "";
      page.once("dialog", (d) => {
        asked = d.message();
        void d.accept();
      });
      await room.dock().getByRole("button", { name: "Remove 3 players" }).click();
      // Three places come free and two people wait for them.
      await expect.poll(() => asked).toContain("Remove 3 players? 3 places will be free, so the first 2 on the waiting list move in and are emailed.");
      await expect.poll(() => prisma.player.count({ where: { eventId: event.id, status: "confirmed" } }), { timeout: 20_000 }).toBe(11);
      const left = await prisma.player.findMany({ where: { eventId: event.id, status: { in: ["confirmed", "waitlisted"] } }, select: { name: true }, orderBy: { name: "asc" } });
      expect(left.map((p) => p.name.slice(-3)), "the three that were ticked are not the three that went").toEqual(["001", "003", "004", "006", "007", "008", "010", "011", "012", "013", "014"]);
      await expect(room.entries()).toContainText("3 removed.", { timeout: 20_000 });
      await page.reload();
      await expect(room.figure("confirmed")).toContainText("11 of 12");
    });
  });

  test("two taps on the foot as its press changes are one act: entries are not closed by the second", async ({ page, context, baseURL }, testInfo) => {
    await atTheDesk("foot", { page }, testInfo, async ({ club, room }) => {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 4, event: { registrationOpen: true } });
      await asks(club, event.id, "Zz Ann Heath", 11);
      await open(room, context, baseURL!, club, event.id);
      const approve = room.dock().getByRole("button", { name: "Approve entries" });
      await live(approve);
      await approve.dblclick();
      await expect(room.figure("pending"), "the press did not show who waits").toHaveAttribute("aria-pressed", "true");
      await expect(room.entries().locator("[data-field-row]")).toHaveCount(1);
      // With nothing else to do here the foot's next press closes entries: the second tap must not have been it.
      await expect(room.dock().getByRole("button", { name: "Close entries" }), "CONTROL: the press under the second tap is not the one this row is about").toBeVisible();
      await page.reload();
      await expect(room.figure("pending")).toContainText("1");
      const after = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { registrationOpen: true, registrationOverride: true } });
      expect(after, "the second tap closed entries").toEqual({ registrationOpen: true, registrationOverride: null });
    });
  });

  test("tees and a flight are given in the row, at 320", async ({ page, context, baseURL }, testInfo) => {
    await atTheDesk("narrow", { page }, testInfo, async ({ club, room }) => {
      const course = await prisma.course.create({
        data: {
          organizationId: club.orgId,
          name: `${club.mark} Links`,
          city: "",
          pars: JSON.stringify(COURSE_PARS),
          yards: JSON.stringify(COURSE_PARS.map((p) => (p === 3 ? 165 : p === 4 ? 385 : 515))),
          strokeIndex: JSON.stringify(COURSE_SI),
        },
      });
      const white = await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 71, slopeRating: 131, par: 72, position: 0 } });
      const yellow = await prisma.tee.create({ data: { courseId: course.id, name: "Yellow", gender: "any", courseRating: 68, slopeRating: 118, par: 72, position: 1 } });
      const { event, players, flights } = await makeEvent(club, "Spring Medal", {
        stages: [{}],
        players: 4,
        flights: 2,
        event: { course: course.name, courseId: course.id, defaultTeeId: yellow.id, teePolicy: "own" },
      });
      await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
      await prisma.player.update({ where: { id: players[3].id }, data: { groupId: null } });
      await open(room, context, baseURL!, club, event.id);
      await expectFitsAt320(page, room.entries(), "Entries", [room.figure("confirmed"), room.figure("no-handicap"), room.row(players[3].name), room.dock()]);

      await page.setViewportSize({ width: 320, height: 640 });
      const mine = room.row(players[3].name);
      await expect(mine).toContainText("No flight");
      await mine.getByRole("button", { name: `Change ${players[3].name}` }).click();
      await mine.getByRole("combobox", { name: `Tees for ${players[3].name}` }).selectOption(white.id);
      await mine.getByRole("combobox", { name: `Flight for ${players[3].name}` }).selectOption(flights[1].id);
      await room.dock().getByRole("button", { name: "Save player" }).click();
      const stored = () => prisma.player.findUniqueOrThrow({ where: { id: players[3].id }, select: { teeId: true, groupId: true } });
      await expect.poll(stored, { timeout: 20_000, message: "the tees or the flight were not stored" }).toEqual({ teeId: white.id, groupId: flights[1].id });
      await expect(room.dock().getByRole("button", { name: "Save player" })).toHaveCount(0, { timeout: 20_000 });
      await page.reload();
      await expect(room.row(players[3].name)).toContainText("White");
      await expect(room.row(players[3].name)).not.toContainText("No flight");
    });
  });

  test("a guest's link opens in their own row", async ({ page, context, baseURL }, testInfo) => {
    await atTheDesk("guest", { page }, testInfo, async ({ club, room }) => {
      const { event, players } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 3 });
      await prisma.player.update({ where: { id: players[2].id }, data: { email: "", standing: "guest" } });
      await open(room, context, baseURL!, club, event.id);
      const mine = room.row(players[2].name);
      const change = mine.getByRole("button", { name: `Change ${players[2].name}` });
      await live(change);
      await change.click();
      const link = mine.getByRole("button", { name: `${PLAYER_LINK_WORDS.panelButton} for ${players[2].name}` });
      await link.click();
      await expect(mine, "the link did not open in the row it was pressed in").toContainText(PLAYER_LINK_WORDS.panelLead);
      await expect(link).toHaveAttribute("aria-expanded", "true");
      // Nothing was typed, so the row shuts without asking, and the page says the same after a reload.
      await room.dock().getByRole("button", { name: /^(Close|Cancel)$/ }).click();
      await expect(link).toHaveCount(0);
      await page.reload();
      await expect(room.row(players[2].name)).toBeVisible();
    });
  });

  test("one of 200 players is found and opened in two actions", async ({ page, context, baseURL }, testInfo) => {
    await atTheDesk("many", { page }, testInfo, async ({ club, room }) => {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 0, event: { capacity: 0 } });
      await prisma.player.createMany({
        data: Array.from({ length: 200 }, (_, i) => ({ eventId: event.id, name: `Zz Number ${String(i + 1).padStart(3, "0")}`, email: `${club.mark}-n${i}@example.invalid`, handicap: i % 30, seed: i + 1, status: "confirmed" })),
      });
      await open(room, context, baseURL!, club, event.id);
      await expect(room.figure("confirmed")).toContainText("200 · unlimited field");
      await room.entries().getByRole("searchbox", { name: "Find a player" }).fill("number 137");
      await expect(room.entries()).toContainText("Showing 1 of 200");
      await room.row("Zz Number 137").getByRole("button", { name: "Change Zz Number 137" }).click();
      const box = room.row("Zz Number 137").getByRole("textbox", { name: "Handicap for Zz Number 137" });
      await box.fill("21.3");
      await room.dock().getByRole("button", { name: "Save player" }).click();
      await expect.poll(() => prisma.player.count({ where: { eventId: event.id, name: "Zz Number 137", handicap: 21.3 } }), { timeout: 20_000 }).toBe(1);
      await expect(room.dock().getByRole("button", { name: "Save player" })).toHaveCount(0, { timeout: 20_000 });
      await page.reload();
      await expect(room.row("Zz Number 137")).toContainText("21.3");
    });
  });

  test("a club that has lapsed is offered no press that would refuse; an assistant's Change works", async ({ page, context, browser, baseURL }, testInfo) => {
    await atTheDesk("shut", { page }, testInfo, async ({ club, room }) => {
      const { event, players } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 3 });
      await asks(club, event.id, "Zz Ann Heath", 11);

      // The assistant first, while the club is open.
      const helper = await prisma.user.create({ data: { email: `${club.mark}-helper@example.invalid`, name: "Zz Helper", password: "x:unusable", emailVerifiedAt: new Date() } });
      await prisma.account.create({ data: { eventId: event.id, email: helper.email, name: "Zz Helper", role: "assistant" } });
      const theirs = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
      try {
        await signInWith(theirs, baseURL!, sessionOf(helper.id), event.id);
        const desk = new PlayersPage(await theirs.newPage());
        await desk.open("Entries");
        const change = desk.row(players[0].name).getByRole("button", { name: `Change ${players[0].name}` });
        await live(change);
        await change.click();
        await desk.row(players[0].name).getByRole("textbox", { name: `Handicap for ${players[0].name}` }).fill("10.4");
        await desk.dock().getByRole("button", { name: "Save player" }).click();
        await expect.poll(async () => (await prisma.player.findUniqueOrThrow({ where: { id: players[0].id } })).handicap, { timeout: 20_000, message: "a press offered to an assistant was refused" }).toBe(10.4);
      } finally {
        await theirs.close();
      }

      const lapsedAt = new Date(Date.now() - 86_400_000);
      await prisma.subscription.update({
        where: { organizationId: club.orgId },
        data: { plan: "free", status: "canceled", provider: "stripe", providerCustomerId: `cus_${club.mark}`, providerSubscriptionId: `sub_${club.mark}`, planTermsApply: true, lapsedAt, currentPeriodEnd: lapsedAt },
      });
      await prisma.event.update({ where: { id: event.id }, data: { archivedAt: lapsedAt, launchedAt: lapsedAt } });
      await open(room, context, baseURL!, club, event.id);
      await expect(room.row(players[0].name), "the field cannot be read").toContainText("10.4");
      await expect(room.entries().getByRole("button", { name: /^(Change|Accept|Decline|Add|Remove|Close entries|Open entries|Approve)/ }), "a press that would refuse is offered").toHaveCount(0);
      // Who is in can still be read through the figures, as anywhere.
      await live(room.figure("pending"));
      await room.figure("pending").click();
      await expect(room.entries().locator("[data-field-row]")).toHaveCount(1);
      await page.reload();
      await expect(room.entries().locator("[data-field-row]")).toHaveCount(4);
    });
  });
});

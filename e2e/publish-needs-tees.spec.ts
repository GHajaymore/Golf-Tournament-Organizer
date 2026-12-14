import { test, expect, type BrowserContext, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { clubZoneFor } from "./club-zone";
import { pressSaveAndWaitForIt } from "./save-lands";
import { addDays, dayIn, dropClub, makeClub, makeEvent, prisma, signIn } from "./rounds-fixture";

/**
 * PUBLISHING WAITS FOR THE TEES (RD-39), as the secretary meets it, the day before a two-course net medal.
 *
 * Round 1 is at the event's own course and Round 2 at another; each card has two men's sets, and nobody has chosen any.
 *
 *   on Home              Publish to players is refused in one sentence; its way out is Event details
 *   on Event details     the box reads "Not chosen yet"; she chooses White and saves
 *   on Home again        White is not a set at Round 2's course, so the refusal names Round 2; its way out opens that round
 *   on Rounds & formats  the round asks for its tees, with that course's sets only; she chooses Black
 *   on Home again        the same press opens the box, and publishes
 *
 * Fixture: one club per screen size, marked `zz-teesowed-`, invented names, `@example.invalid`, dropped in a `finally`. Service
 * workers blocked. Memory: one context and one page, about 150 MB. WHAT IT CANNOT SEE: the server doors and the handicaps the
 * chosen set gives (`publish-needs-tees.audit.test.ts`), and who owes what (`tees-owed.test.ts`).
 */

const ZONE = clubZoneFor(undefined);
const PARS = new Array(18).fill(4);

async function courseWith(orgId: string, name: string, sets: [string, number, number][]) {
  const course = await prisma.course.create({
    data: {
      organizationId: orgId,
      name,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const ids: Record<string, string> = {};
  for (const [position, [tee, courseRating, slopeRating]] of sets.entries()) {
    ids[tee] = (await prisma.tee.create({ data: { courseId: course.id, name: tee, gender: "any", courseRating, slopeRating, par: 72, position } })).id;
  }
  return { course, ids };
}

/** Home's press, and the reason under it while it is refused. */
async function onHome(page: Page): Promise<{ press: Locator; reason: () => Promise<Locator> }> {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  const press = page.getByRole("button", { name: "Publish to players" }).first();
  await expect(press, "Home draws no Publish to players").toBeVisible({ timeout: 30_000 });
  return {
    press,
    reason: async () => {
      await expect(press, "publishing was offered on tees nobody chose").toHaveAttribute("aria-disabled", "true");
      return page.locator(`#${await press.getAttribute("aria-describedby")}`);
    },
  };
}

test("publishing is refused until the tees are chosen, and each refusal leads to where they are chosen", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const mark = `zz-teesowed-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const errors: string[] = [];
  let ctx: BrowserContext | null = null;
  try {
    const club = await makeClub(mark);
    const home = await courseWith(club.orgId, `${mark} Heathfield`, [["Blue", 73.5, 135], ["White", 71.0, 128]]);
    const away = await courseWith(club.orgId, `${mark} Saltmarsh`, [["Yellow", 70.4, 124], ["Black", 72.8, 133]]);
    const day = addDays(dayIn(ZONE), 1);
    const { event, stages } = await makeEvent(club, "Two Course Medal", {
      status: "draft",
      stages: [{ playedOn: day }, { playedOn: addDays(day, 1) }],
      players: 4,
      event: { dates: "Tomorrow", startOn: day, endOn: addDays(day, 1), moneyMode: "none", courseId: home.course.id, course: home.course.name },
    });
    for (const c of [home, away]) await prisma.eventCourse.create({ data: { eventId: event.id, courseId: c.course.id } });
    await prisma.stage.update({ where: { id: stages[1].id }, data: { courseId: away.course.id } });
    const status = async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { status: true } })).status;

    ctx = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    await signIn(ctx, baseURL!, club, event.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");

    await test.step("no tees chosen: refused in one sentence, and the way out is Event details", async () => {
      const reason = await (await onHome(page)).reason();
      await expect(reason).toContainText("Choose the tees first. Handicaps are worked from the tees played.");
      await live(reason.getByRole("link", { name: "Choose tees on Event details" }));
      await reason.getByRole("link", { name: "Choose tees on Event details" }).click();
      await page.waitForURL(/\/event(\?|#|$)/, { timeout: 30_000 });
      expect(await status(), "a refused press changed the tournament").toBe("draft");
    });

    await test.step("Event details says nobody has chosen them; she chooses White", async () => {
      const tees = page.locator("#default-tee");
      await expect(tees, "Event details draws no tees to choose").toBeEnabled({ timeout: 30_000 });
      await expect(tees, "the way out landed away from the tees").toBeInViewport({ timeout: 15_000 });
      await expect(page.locator('label[for="default-tee"]'), "the box does not say publishing waits for it").toContainText("Required before publishing");
      await expect(tees.locator("option").first(), "the blank names a set nobody chose").toHaveText("Not chosen yet");
      await live(tees);
      await tees.selectOption(home.ids.White);
      await pressSaveAndWaitForIt(page, page.getByRole("button", { name: "Save settings" }));
      await expect
        .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { defaultTeeId: true } })).defaultTeeId, { timeout: 20_000, message: "the tees were not stored" })
        .toBe(home.ids.White);
    });

    await test.step("White is not a set at Round 2's course: the refusal names the round and opens it", async () => {
      const reason = await (await onHome(page)).reason();
      await expect(reason).toContainText("Choose the tees for Round 2 first. Handicaps are worked from the tees played.");
      const way = reason.getByRole("link", { name: "Choose Round 2’s tees on Rounds & formats" });
      await live(way);
      await way.click();
      await page.waitForURL(new RegExp(`/stages\\?.*round=${stages[1].id}`), { timeout: 30_000 });
    });

    await test.step("the round asks for its tees, with that course's sets and no others; she chooses Black", async () => {
      const tees = page.locator(`#round-tees-${stages[1].id}`);
      await expect(tees, "Round 2 is not open, or does not ask for its tees").toBeEnabled({ timeout: 30_000 });
      await expect(tees.locator("option")).toHaveText(["Not chosen yet", "Yellow — 70.4 / 124", "Black — 72.8 / 133"]);
      await live(tees);
      await tees.selectOption(away.ids.Black);
      await expect
        .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stages[1].id }, select: { teeId: true, courseId: true } })), { timeout: 20_000, message: "the round's tees were not stored" })
        .toEqual({ teeId: away.ids.Black, courseId: away.course.id });
    });

    await test.step("everything chosen: the same press publishes", async () => {
      const { press } = await onHome(page);
      await expect(press, "publishing stayed refused with the tees chosen").toBeEnabled({ timeout: 30_000 });
      await live(press);
      await press.click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Publish to players" }).click();
      await expect.poll(status, { timeout: 20_000, message: "the press did not publish it" }).toBe("live");
    });
    expect(errors).toEqual([]);
  } finally {
    await ctx?.close().catch(() => {});
    await dropClub(mark).catch(() => {});
    await prisma.$disconnect();
  }
});

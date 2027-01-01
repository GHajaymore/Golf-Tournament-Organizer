import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, sessionOf, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { PlayersPage } from "./console/players";

/**
 * THE FLIGHTS ROOM, USED AS A SECRETARY USES IT (the UI/UX Lead's page 81, section 7, 1 Jan 2027; behind the Players room's switch).
 *
 * One card, each flight behind its own Change, and one foot. Six of section 7's rows are walked here; the rest are pressed in
 * `src/lib/__tests__/flights-room.test.tsx`. Every press is read back from what is stored, and every figure from the fixture.
 *
 *   1. (rows 1, 7, 6, 4) a draw made by hand: the first player is moved, the next name does not rise into his place, and a second press on the same spot moves nobody else; the flight is
 *      renamed by the press and by Enter, and a blank name is refused with the box kept; confirmed, nothing is offered to change and
 *      Edit flights brings it back; Generate asks before it deals the flights again
 *   2. (row 3) a round robin with matches drawn: two taps on Generate put the question up and remove nothing
 *   3. (row 9) tees by flight: the organizer sets them behind Change, at 320, and an assistant reads them in the heading
 *
 * Clubs are `zz-heath-…`, names the fixture's, dropped in a `finally`. Memory: one browser context and one page, a second context for
 * the assistant in the third test, about 200 MB.
 */

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5];
const SI = [7, 3, 15, 1, 11, 5, 17, 13, 9, 8, 4, 16, 2, 12, 6, 18, 14, 10];

// A press here waits for its answer, and a service worker would answer in its place.
test.use({ serviceWorkers: "block" });

/** One club for one test, its secretary's page, and everything dropped after. */
async function atTheDesk(what: string, page: Page, testInfo: TestInfo, work: (club: Club, room: PlayersPage) => Promise<void>) {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-heath-fl-${what}-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    await work(club, new PlayersPage(page));
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
}

/** A press in the foot, once it takes one: it is quiet for a second after it becomes another act. */
async function ready(room: PlayersPage, name: string | RegExp): Promise<Locator> {
  const press = room.flightsDock().getByRole("button", typeof name === "string" ? { name, exact: true } : { name });
  await expect(press).toBeVisible({ timeout: 20_000 });
  await expect(press).not.toHaveAttribute("aria-disabled", "true");
  return press;
}

const flightOf = async (playerId: string) => (await prisma.player.findUniqueOrThrow({ where: { id: playerId }, select: { groupId: true } })).groupId;
const flightNames = async (eventId: string) => (await prisma.group.findMany({ where: { eventId, isCarrier: false }, orderBy: { position: "asc" }, select: { name: true } })).map((g) => g.name);
const matchIds = async (eventId: string) => (await prisma.match.findMany({ where: { eventId }, select: { id: true } })).map((m) => m.id).sort();
const confirmed = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { flightsConfirmed: true } })).flightsConfirmed;

test.describe("@redesign the Flights room", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size; the third test is at 320 on both");
  });

  test("a draw made by hand: a moved player keeps his line, a flight is renamed, the draw is confirmed and reopened, and Generate asks first", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await atTheDesk("hand", page, testInfo, async (club, room) => {
      const { event, players, flights } = await makeEvent(club, "Spring Medal", { stages: [{}], players: 8, flights: 2, event: { formationRule: "manual" } });
      const [first, second] = players;
      expect([await flightOf(first.id), await flightOf(second.id)], "CONTROL: the fixture puts the first two in the first flight").toEqual([flights[0].id, flights[0].id]);
      await signIn(context, baseURL!, club, event.id);
      await room.open("Flights");
      await expect(room.flights(), "the Flights room is not drawn").toBeVisible();
      const a = room.flight(0);

      // Row 1: the first player is moved, and the next name stays where it was.
      const change = a.getByRole("button", { name: /^Change / });
      await live(change);
      await change.click();
      const moveFirst = a.getByLabel(`Move ${first.name} to another flight`);
      const moveSecond = a.getByLabel(`Move ${second.name} to another flight`);
      await expect(moveSecond).toBeVisible();
      const place = async () => Math.round((await moveSecond.boundingBox())!.y - (await a.boundingBox())!.y);
      const was = await place();
      const thumb = await moveFirst.boundingBox();
      const spot = { x: thumb!.x + thumb!.width / 2, y: thumb!.y + thumb!.height / 2 };
      await moveFirst.selectOption({ label: "Flight B" });
      await expect.poll(() => flightOf(first.id), { timeout: 20_000, message: "the move was not stored" }).toBe(flights[1].id);
      await expect(a, "the moved player's line went, so the next name rose under the thumb").toContainText("In Flight B");
      await expect(a).toContainText(first.name);
      expect(await place(), "the second player's line moved").toBe(was);
      // The second tap of a double tap. A dropdown's list is the phone's own and no test can tap it: so whatever dropdown stands on
      // the remembered spot is given the same choice. On his own line, or on words, nothing more is pressed.
      const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("select")?.getAttribute("aria-label") ?? "", spot);
      if (/^Move .* to another flight$/.test(under) && under !== `Move ${first.name} to another flight`) {
        const answer = page.waitForResponse((r) => r.request().method() === "POST", { timeout: 20_000 });
        await a.getByLabel(under, { exact: true }).selectOption({ label: "Flight B" });
        await answer;
      }
      testInfo.annotations.push({ type: "seen", description: `on the spot of the first move then stood: ${under || "no dropdown"}` });
      for (const p of players.slice(1, 4)) expect(await flightOf(p.id), `${p.name} was moved too`).toBe(flights[0].id);

      // Row 7: renamed by the press and by Enter; a blank name is refused in the foot and the box is kept.
      const box = a.getByRole("textbox");
      await box.fill("Zz Seniors");
      await a.getByRole("button", { name: "Save name", exact: true }).click();
      await expect.poll(() => flightNames(event.id), { timeout: 20_000, message: "Save name stored nothing" }).toEqual(["Zz Seniors", "Flight B"]);
      await box.fill("Zz Vets");
      await box.press("Enter");
      await expect.poll(() => flightNames(event.id), { timeout: 20_000, message: "Enter stored nothing" }).toEqual(["Zz Vets", "Flight B"]);
      await expect(a.getByRole("button", { name: "Change Zz Vets", exact: true })).toBeVisible({ timeout: 20_000 });
      await box.fill("");
      await box.press("Enter");
      await expect(room.flightsDock().getByText("Give the flight a name.")).toBeVisible({ timeout: 20_000 });
      await expect(box, "the box went with the refusal").toHaveValue("");
      expect(await flightNames(event.id), "a blank name was stored").toEqual(["Zz Vets", "Flight B"]);

      // Closed, he is in the other flight's list.
      await a.getByRole("button", { name: "Change Zz Vets", exact: true }).click();
      await expect(room.flight(1)).toContainText(first.name);
      await expect(a).not.toContainText(first.name);

      // Row 6: confirmed, nothing is offered to change; Edit flights brings it back.
      await (await ready(room, "Confirm flights")).click();
      await expect.poll(() => confirmed(event.id), { timeout: 20_000, message: "the draw was not confirmed" }).toBe(true);
      const edit = room.flights().getByRole("button", { name: "Edit flights", exact: true });
      await expect(edit).toBeVisible({ timeout: 20_000 });
      await expect(room.flights().getByRole("button", { name: /^Change / }), "a confirmed draw offers a Change").toHaveCount(0);
      await expect(room.flights().getByRole("combobox"), "a confirmed draw offers a move").toHaveCount(0);
      await page.reload();
      await expect(room.flight(1)).toContainText(first.name, { timeout: 20_000 });
      await expect(room.flights().getByRole("button", { name: /^Change / })).toHaveCount(0);
      await live(edit);
      await edit.click();
      await expect.poll(() => confirmed(event.id), { timeout: 20_000, message: "Edit flights did not reopen the draw" }).toBe(false);
      await expect(a.getByRole("button", { name: "Change Zz Vets", exact: true })).toBeVisible({ timeout: 20_000 });

      // Row 4: sorted by hand, so Generate asks; Keep the flights sends nothing.
      await room.flights().getByRole("button", { name: "Change How flights are made", exact: true }).click();
      await (await ready(room, "Generate flights")).click();
      await expect(room.flightsDock()).toContainText("Players you moved go back to the order they entered.", { timeout: 20_000 });
      await (await ready(room, "Keep the flights")).click();
      await expect(room.flightsDock()).not.toContainText("Players you moved go back");
      expect([await flightOf(first.id), await flightNames(event.id)], "Keep the flights changed the draw").toEqual([flights[1].id, ["Zz Vets", "Flight B"]]);
      await (await ready(room, "Generate flights")).click();
      await (await ready(room, "Make the flights again")).click();
      await expect.poll(async () => (await flightNames(event.id)).includes("Zz Vets"), { timeout: 20_000, message: "the flights were not made again" }).toBe(false);
      expect(await flightOf(first.id), "the first two are not back in one flight, in the order they entered").toBe(await flightOf(second.id));
      await expect(room.flights()).not.toContainText("Zz Vets", { timeout: 20_000 });
      await page.reload();
      await expect(room.flight(0)).toContainText(first.name, { timeout: 20_000 });
      await expect(room.flights()).not.toContainText("Zz Vets");
    });
  });

  test("a round robin with matches drawn: two taps on Generate put the question up and remove nothing", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await atTheDesk("drawn", page, testInfo, async (club, room) => {
      const { event } = await makeEvent(club, "Winter League", { stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross" }], players: 4 });
      await signIn(context, baseURL!, club, event.id);
      await room.open("Flights");
      await expect(room.flightsDock()).toContainText("Players meet inside their flight, so flights come first.", { timeout: 20_000 });

      // The flights, and with them the matches, are made by the one press in the foot.
      const generate = await ready(room, "Generate flights");
      await live(generate);
      await generate.click();
      await expect.poll(async () => (await matchIds(event.id)).length, { timeout: 30_000, message: "no match was drawn with the flights" }).toBeGreaterThan(0);
      const drawn = await matchIds(event.id);
      await expect(room.flight(0)).toBeVisible({ timeout: 20_000 });

      const how = room.flights().getByRole("button", { name: "Change How flights are made", exact: true });
      await expect(how).toBeVisible({ timeout: 20_000 });
      await how.click();
      await (await ready(room, "Generate flights")).dblclick();
      const remove = room.flightsDock().getByRole("button", { name: /^Remove \d+ match(es)? and make them again$/ });
      await expect(remove, "the question did not come up").toBeVisible({ timeout: 20_000 });
      await expect(remove).toContainText(`Remove ${drawn.length} `);
      await expect(room.flightsDock().getByRole("button", { name: "Keep the flights", exact: true })).toBeVisible();
      expect(await matchIds(event.id), "the second tap removed the drawn matches").toEqual(drawn);

      await page.reload();
      await expect(room.flight(0)).toBeVisible({ timeout: 20_000 });
      expect(await matchIds(event.id), "the drawn matches went after the question").toEqual(drawn);

      // Asked and answered: they are removed and drawn again.
      await live(how);
      await how.click();
      await (await ready(room, "Generate flights")).click();
      await (await ready(room, /^Remove \d+ match(es)? and make them again$/)).click();
      await expect
        .poll(async () => { const now = await matchIds(event.id); return now.length > 0 && !now.some((id) => drawn.includes(id)); }, { timeout: 30_000, message: "the matches were not drawn again" })
        .toBe(true);
    });
  });

  test("tees by flight: the organizer sets them behind Change at 320, and an assistant reads them in the heading", async ({ page, context, browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await atTheDesk("tees", page, testInfo, async (club, room) => {
      const course = await prisma.course.create({
        data: {
          organizationId: club.orgId,
          name: `${club.mark} Links`,
          city: "",
          pars: JSON.stringify(PARS),
          yards: JSON.stringify(PARS.map((p) => (p === 3 ? 165 : p === 4 ? 385 : 515))),
          strokeIndex: JSON.stringify(SI),
        },
      });
      const white = await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 71, slopeRating: 131, par: 72, position: 0 } });
      const yellow = await prisma.tee.create({ data: { courseId: course.id, name: "Yellow", gender: "any", courseRating: 68, slopeRating: 118, par: 72, position: 1 } });
      const { event, flights } = await makeEvent(club, "Spring Medal", {
        stages: [{}],
        players: 4,
        flights: 2,
        event: { course: course.name, courseId: course.id, defaultTeeId: yellow.id, teePolicy: "flight", formationRule: "divisions" },
      });
      await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
      const teeOf = async (groupId: string) => (await prisma.group.findUniqueOrThrow({ where: { id: groupId }, select: { teeId: true } })).teeId;

      await page.setViewportSize({ width: 320, height: 640 });
      await signIn(context, baseURL!, club, event.id);
      await room.open("Flights");
      const a = room.flight(0);
      await expect(a).toContainText("Yellow");
      expect(await pageSidewaysPx(page), "the room runs off a 320 phone").toBeLessThanOrEqual(0);

      const change = a.getByRole("button", { name: "Change Flight A", exact: true });
      await live(change);
      await change.click();
      await a.getByLabel("Tees for Flight A").selectOption({ label: "White" });
      await expect.poll(() => teeOf(flights[0].id), { timeout: 20_000, message: "the flight's tees were not stored" }).toBe(white.id);
      await expect(a.locator(".t-head")).toContainText("White", { timeout: 20_000 });
      expect(await teeOf(flights[1].id), "the other flight's tees changed").toBeNull();
      expect(await pageSidewaysPx(page), "an open flight runs off a 320 phone").toBeLessThanOrEqual(0);

      // An assistant reads them, and is offered nothing that would refuse.
      const helper = await prisma.user.create({ data: { email: `${club.mark}-helper@example.invalid`, name: "Zz Helper", password: "x:unusable", emailVerifiedAt: new Date() } });
      await prisma.account.create({ data: { eventId: event.id, email: helper.email, name: "Zz Helper", role: "assistant" } });
      const theirs = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
      try {
        await signInWith(theirs, baseURL!, sessionOf(helper.id), event.id);
        const desk = new PlayersPage(await theirs.newPage());
        await desk.open("Flights");
        await expect(desk.flight(0).locator(".t-head")).toContainText("White", { timeout: 20_000 });
        await expect(desk.flights().getByRole("button", { name: /^Change Flight/ }), "an assistant is offered a flight's Change").toHaveCount(0);
        await expect(desk.flights().getByLabel("Tees for Flight A")).toHaveCount(0);
      } finally {
        await theirs.close();
      }

      await page.reload();
      await expect(room.flight(0).locator(".t-head")).toContainText("White", { timeout: 20_000 });
    });
  });
});

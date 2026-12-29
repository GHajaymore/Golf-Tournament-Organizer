import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, dayIn, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * A GROUP OF FIVE IS REFUSED, AT SAVE AND AT PUBLISH; FOUR, FOUR AND ONE IS PUBLISHED.
 *
 * The rule: a group takes four at most (`GROUP_MOST`); a group of five or more is refused at Save and at Publish in one
 * sentence with its way out, and a single is allowed (an odd field leaves one; the committee appoints a marker, Rule 3.3b).
 *
 * Pressed as the secretary would, on a zz- club:
 *   1. Save sheet on a draw in which one group holds five: the refusal is said beside the button, nothing is stored.
 *      The screen's draw offers sizes 2, 3 and 4 only, so the press itself is the screen's; the five is put into the
 *      request in flight (a caller that sends one is the case the server must refuse), and the spec fails if it did not.
 *   2. A league week's saved sheet that has come to hold five by the route `tee-sheet-change.audit.test.ts` names (a
 *      member says out, a late entry takes the place, the member says back in): the fixture writes the END of that route;
 *      Publish this sheet, then Publish the tee sheet, is refused with the same sentence and the sheet stays unpublished.
 *   3. CONTROL: a saved sheet of four, four and one publishes (the screen says so and the database holds it).
 *
 * The club's clock is told: UTC, the round tomorrow. Service workers blocked (a save spec's rule on WebKit).
 * Memory: one browser context and one page per test, about 150 MB.
 */

const ZONE = "UTC";
const MARK = "zz-fiveball";
const FIVE = "Group 1 has 5 players. A group takes four at most. Move one to another group.";

const readStage = async (stageId: string) => {
  const s = await prisma.stage.findUnique({ where: { id: stageId }, select: { teeSheet: true, teeSheetPublished: true } });
  return { raw: s?.teeSheet ?? "", published: s?.teeSheetPublished ?? false };
};

async function open(page: Page, stageId: string, ready: ReturnType<Page["locator"]>) {
  await page.goto(`/foursomes?round=${stageId}&bust=${Date.now()}`);
  await expect(page.getByRole("heading", { name: "Tee times & draw", exact: true }).first()).toBeVisible();
  await expect(ready, "the tee sheet has not drawn the control the next step uses").toBeVisible({ timeout: 20_000 });
}

const sheetOf = (groups: string[][]) =>
  JSON.stringify({
    savedAt: new Date().toISOString(),
    startType: "tee",
    groups: groups.map((playerIds, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${String(i * 10).padStart(2, "0")} AM`, playerIds })),
  });

test.describe("tee sheet: a group of five", () => {
  let club: Club;
  const errors: string[] = [];

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
  });
  test.afterAll(async () => {
    try {
      await dropClub(MARK);
    } finally {
      await prisma.$disconnect();
    }
  });
  test.afterEach(() => {
    expect(errors, "the page threw").toEqual([]);
  });

  test("Save sheet refuses a group of five where it was pressed, and stores nothing", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const made = await makeEvent(club, "Five at save", { status: "live", stages: [{ playedOn: addDays(dayIn(ZONE), 1) }], players: 8 });
    const stageId = made.stages[0].id;
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(context, baseURL!, club, made.event.id);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "organizer");
      // The press is the screen's own; the draw it sends has the first group of the second moved into the first (5 and 3).
      let tampered = false;
      await page.route("**/foursomes**", async (route) => {
        const req = route.request();
        const body = req.postData();
        if (req.method() !== "POST" || !req.headers()["next-action"] || !body || tampered) return route.continue();
        let args: unknown;
        try {
          args = JSON.parse(body);
        } catch {
          return route.continue();
        }
        const sheet = Array.isArray(args) ? (args as Array<{ groups?: Array<{ playerIds: string[] }> }>).find((a) => a && Array.isArray(a.groups)) : undefined;
        if (!sheet?.groups || sheet.groups.length < 2) return route.continue();
        sheet.groups[0].playerIds.push(sheet.groups[1].playerIds.shift()!);
        tampered = true;
        return route.continue({ postData: JSON.stringify(args) });
      });
      const save = page.getByRole("button", { name: /^Save sheet/ });
      await open(page, stageId, save);
      await save.click();
      const said = page.getByText(FIVE, { exact: true });
      await expect(said, "the refusal was not said").toBeVisible({ timeout: 20_000 });
      expect(tampered, "the five was never put into the request, so nothing was proved").toBe(true);
      // Where the press was: within reach of Save sheet, on the screen.
      await expect(said).toBeInViewport();
      const a = await said.boundingBox();
      const b = await save.boundingBox();
      expect(a && b).toBeTruthy();
      const gap = Math.max(0, a!.y - (b!.y + b!.height), b!.y - (a!.y + a!.height));
      expect(gap, `the refusal is ${Math.round(gap)}px from Save sheet`).toBeLessThanOrEqual(400);
      expect(await readStage(stageId), "a refused save wrote a sheet").toEqual({ raw: "", published: false });
    } finally {
      await context.close();
    }
  });

  test("a saved sheet that has come to hold five is refused at Publish, in the same words, and stays unpublished", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const made = await makeEvent(club, "Five at publish", {
      status: "live",
      stages: [{ playedOn: addDays(dayIn(ZONE), 1) }],
      players: 8,
      event: { attendanceMode: "opt-out" },
    });
    const { id: eventId } = made.event;
    const stageId = made.stages[0].id;
    const ids = made.players.map((p) => p.id);
    // The league route, written as its end: a member (3) says out, a late entry (7) is placed in that spot, the member says
    // back in. The sheet is then saved with five in Group 1, all five in the field.
    await prisma.roundAttendance.create({ data: { eventId, stageId, playerId: ids[3], status: "out", decidedBy: "zz-fiveball" } });
    await prisma.stage.update({
      where: { id: stageId },
      data: { teeSheetPublished: false, teeSheet: sheetOf([[ids[0], ids[1], ids[2], ids[3], ids[7]], ids.slice(4, 7)]) },
    });
    await prisma.roundAttendance.deleteMany({ where: { eventId, playerId: ids[3] } });
    const before = await readStage(stageId);
    expect(JSON.parse(before.raw).groups[0].playerIds, "the fixture did not store a five").toHaveLength(5);

    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(context, baseURL!, club, eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "organizer");
      const publish = page.getByRole("button", { name: /^Publish this sheet/ });
      await open(page, stageId, publish);
      await publish.click();
      const confirm = page.getByRole("button", { name: "Publish the tee sheet", exact: true });
      await confirm.click();
      const said = page.getByText(FIVE, { exact: true });
      await expect(said, "the refusal was not said").toBeVisible({ timeout: 20_000 });
      await expect(said).toBeInViewport();
      const a = await said.boundingBox();
      // The confirm step closes on the press (FoursomeMaker `setConfirmPublishSaved(false)`), so the button that is still
      // on the screen where the press was is "Publish this sheet", back in its place.
      await expect(publish, "Publish this sheet did not come back after the refusal").toBeVisible();
      const b = await publish.boundingBox();
      expect(a && b).toBeTruthy();
      const gap = Math.max(0, a!.y - (b!.y + b!.height), b!.y - (a!.y + a!.height));
      expect(gap, `the refusal is ${Math.round(gap)}px from Publish`).toBeLessThanOrEqual(400);
      await expect(page.getByText("Published to players", { exact: false })).toHaveCount(0);
      expect(await readStage(stageId), "a refused publish changed the sheet or published it").toEqual(before);
    } finally {
      await context.close();
    }
  });

  test("CONTROL: a saved sheet of four, four and one publishes", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const made = await makeEvent(club, "Four four one", { status: "live", stages: [{ playedOn: addDays(dayIn(ZONE), 1) }], players: 9 });
    const stageId = made.stages[0].id;
    const ids = made.players.map((p) => p.id);
    await prisma.stage.update({
      where: { id: stageId },
      data: { teeSheetPublished: false, teeSheet: sheetOf([ids.slice(0, 4), ids.slice(4, 8), ids.slice(8)]) },
    });
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(context, baseURL!, club, made.event.id);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "organizer");
      const publish = page.getByRole("button", { name: /^Publish this sheet/ });
      await open(page, stageId, publish);
      await expect(page.getByText("Group 3 goes out with one player.", { exact: true }), "the group of one is not said, or is said twice").toHaveCount(1);
      await publish.click();
      await page.getByRole("button", { name: "Publish the tee sheet", exact: true }).click();
      await expect(page.getByText("Published to players — this is the sheet they have.")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("A group takes four at most", { exact: false })).toHaveCount(0);
      const after = await readStage(stageId);
      expect(after.published).toBe(true);
      expect(JSON.parse(after.raw).groups.map((g: { playerIds: string[] }) => g.playerIds.length)).toEqual([4, 4, 1]);
    } finally {
      await context.close();
    }
  });
});

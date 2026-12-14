import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";
import { openScreen } from "./console";

/**
 * B188: THE TEAM CUP PAGE NEVER POINTS AT A ROUNDS SCREEN THAT DOES NOT DRAW THE CUP'S SETTINGS.
 *
 * Journey: set up an event (the secretary), the step between "the cup's two teams are made" and "the lineups are set". The cup page
 * used to say "Points to win and who holds the cup are set on Rounds & formats" whenever Rounds was shown, but Rounds draws that tile
 * for the team-cup family only, and a casual round is refused Rounds (it is sent to Score entry). A cup-shaped CASUAL event (`shape:
 * "match"` holding a Team Session and two flights) therefore had a pointer to nowhere. The rule is `cupSettingsPlace`
 * (`domain/draw-sections.ts`), asked by Rounds, the Team cup page and Tee times & draw; the casual event's settings are on the cup page.
 *
 * Read-only (a plain test, no press): what the secretary sees on /cup, then what /stages does for the same event.
 */
test("a casual-shaped cup's page draws the cup's settings itself and never points at a Rounds screen that does not", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-b188-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const { event } = await makeEvent(club, "Casual Cup", {
      stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net" }],
      players: 4,
      flights: 2,
      event: { shape: "match", format: "match" },
    });
    // The fixture's own facts, read back: it IS casual-shaped and holds the session (never assumed).
    const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { shape: true } });
    expect(row.shape, "the fixture is not casual-shaped").toBe("match");
    await signIn(context, baseURL!, club, event.id);

    await openScreen(page, "/cup");
    // CONTROL: the cup page drew its lineup (a session lineup), so the settings question is really being asked of a drawn cup.
    await expect(page.locator("section[aria-label$=' lineup']").first(), "CONTROL: the cup page drew no session lineup").toBeVisible();

    const pointer = page.locator("[data-cup-settings-moved]");
    const tile = page.locator("#cup-target");
    const pointsAtRounds = await pointer.count();
    const drawsHere = await tile.count();

    // Where does the pointer's Rounds lead? Press it if it is there; else ask /stages directly.
    await page.goto("/stages");
    await page.waitForLoadState("domcontentloaded");
    const roundsDrawsIt = (await page.locator('[data-setup-row="to-win"]').count()) > 0;

    expect(pointsAtRounds === 0 || roundsDrawsIt, `the cup page sends the settings to Rounds (${pointsAtRounds} pointer) which draws none of them`).toBe(true);
    expect(drawsHere + (roundsDrawsIt ? 1 : 0), "a casual-shaped cup's points to win can be set nowhere").toBeGreaterThan(0);
    // The chosen behaviour: the settings are on the cup page itself, with no pointer away.
    expect(drawsHere, "the cup page does not draw the points to win").toBe(1);
    expect(pointsAtRounds, "the cup page still points at Rounds").toBe(0);

    // The press: set the points to win where the page says to, and it is kept.
    await openScreen(page, "/cup");
    // CONTROL: nothing is stored before the press.
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).cupPointsToWin, "CONTROL: points to win already set").toBe(0);
    await page.locator("#cup-target").fill("2.5");
    await page.locator("form").filter({ has: page.locator("#cup-target") }).getByRole("button", { name: "Save", exact: true }).click();
    await expect
      .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).cupPointsToWin, { message: "the points to win were not stored" })
      .toBe(2.5);
    await page.reload();
    await expect(page.locator("#cup-target"), "after a reload the page has forgotten the points to win").toHaveValue("2.5");
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

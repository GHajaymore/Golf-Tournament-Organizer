import { test, expect } from "./coverage";
import { dropClub, makeClub, makeEvent, memberSession, prisma, sessionOf, signIn, signInWith, CARD_PARS } from "./rounds-fixture";
import { CLUB_SETTINGS_LOOKS, openClubStaff } from "./console/clubSettings";
import { watchPageErrors } from "./page-errors";
import { STANDINGS_HELD } from "../src/lib/tournament-settings";
import { BOARD_POTS_WAIT } from "../src/lib/domain/money-layout";

/**
 * A PRIVATE BOARD IS PRIVATE ON EVERY SCREEN, AND A CLUB'S MEMBER IS NOT ONE OF ITS PLAYERS — as the people themselves.
 *
 * Three players have finished a round. The organizer keeps the standings to the staff, and low gross is worth something, so
 * who leads is worth knowing. The player who came second reads his own score and no place; the board's own screens are not
 * his; what the pot paid waits. Then the organizer publishes, and the same screens say all of it: a screen that shows nobody
 * anything cannot pass.
 *
 * The same rule read off real rows is `a-private-board-is-private-everywhere.audit.test.ts`.
 */

test.afterAll(async () => {
  await prisma.$disconnect();
});

test("a player and a member of the club are shown what is theirs, and the rest when the organizer publishes it", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const mark = `zz-private-board-${testInfo.project.name}`;
  const errors: string[] = [];
  const player = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  const member = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  try {
    const club = await makeClub(mark);
    const { event, stages, players } = await makeEvent(club, "Autumn Medal", {
      status: "completed",
      stages: [{ scoringBasis: "gross" }],
      players: 3,
      event: { leaderboardVisibility: "staff", moneyMode: "split", launchedAt: new Date() },
    });
    // One under, level and one over the card: the second of them is the player this test is.
    for (const [i, p] of players.entries()) {
      const strokes = CARD_PARS.map((par, hole) => (hole === 0 ? par - 1 + i : par));
      await prisma.scorecard.create({ data: { eventId: event.id, stageId: stages[0].id, playerId: p.id, strokes: JSON.stringify(strokes), status: "certified" } });
    }
    await prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date() } });
    await prisma.sideGame.create({ data: { eventId: event.id, stageId: stages[0].id, kind: "low-gross", buyInCents: 1000, entryMode: "opt-out" } });

    const second = players[1];
    const his = await memberSession(event.id, second.email!, second.name);
    await signInWith(player, baseURL!, his.session, event.id);
    const phone = await player.newPage();
    watchPageErrors(phone, errors, "player");
    const main = phone.locator("main").first();

    // 1. Today: his own score, the one sentence, and no place.
    await phone.goto("/me");
    await expect(main, "Today does not say the standings are not published").toContainText(STANDINGS_HELD);
    await expect(main, "Today tells a player his place while it is kept from him").not.toContainText(/Your position|LEADERS/);

    // 2. The board's own screens are not his.
    for (const screen of ["/leaderboard", "/bracket", "/cup", "/week"]) {
      await phone.goto(screen);
      await expect(phone, `${screen} was opened to a player while the standings are kept from him`).not.toHaveURL(new RegExp(`${screen}(\\?|$)`));
      await expect(phone, `${screen} did not take him home`).toHaveURL(/\/(dashboard|me)(\?|$)/);
    }

    // 3. Money: what low gross paid waits for the results. He is playing, so a shared cost is his to add.
    await phone.goto("/me/money");
    await expect(phone.locator("[data-pots-held]").first(), "Money does not say the pot waits for the results").toContainText(BOARD_POTS_WAIT);
    await expect(phone.getByRole("button", { name: "Add an expense" })).toBeVisible();

    // 4. The report, which prints the standings, waits with them.
    await phone.goto(`/live/${event.shareToken}/report`);
    await expect(phone.getByRole("heading", { name: STANDINGS_HELD })).toBeVisible();

    // 5. A member of the club who is not in this event: watching it, with no money of it to see or to add to.
    const watcher = await prisma.user.create({ data: { email: `${mark}-member@example.invalid`, name: "Wren Onlooker", password: "x:unusable" } });
    await prisma.organizationMember.create({ data: { organizationId: club.orgId, userId: watcher.id, role: "member" } });
    await signInWith(member, baseURL!, sessionOf(watcher.id), event.id);
    const other = await member.newPage();
    watchPageErrors(other, errors, "member");
    await other.goto("/me/money");
    await expect(other, "a member who is not in the event was shown its money").toHaveURL(/\/me(\?|$)/);
    await expect(other.getByText("watching this one"), "CONTROL: the member did not reach the event at all").toBeVisible();
    await expect(other.getByRole("button", { name: "Add an expense" })).toHaveCount(0);
    const watching = other.getByRole("region", { name: "Watching", exact: true });
    await expect(watching).toContainText("You aren't entered.");
    await expect(watching, "Today says the board is open while it is kept from the players").not.toContainText(/the board/i);

    // 6. CONTROL: published, the same player is shown all of it.
    await prisma.event.update({ where: { id: event.id }, data: { leaderboardVisibility: "participants" } });
    await phone.goto("/me?bust=1");
    await expect(main, "published, Today still keeps his place from him").toContainText(/Your position|Position/);
    await expect(main).not.toContainText(STANDINGS_HELD);
    await phone.goto("/leaderboard?bust=1");
    await expect(phone.locator("main").first(), "published, the board is still kept from its players").toContainText(players[0].name);
    await expect(phone).toHaveURL(/\/leaderboard/);
    await phone.goto("/me/money?bust=1");
    await expect(phone.getByRole("button", { name: "Add an expense" })).toBeVisible();
    await expect(phone.locator("[data-pots-held]")).toHaveCount(0);
    await other.goto("/me?bust=1");
    await expect(watching, "published, a member is not told the board is there to read").toContainText("the board is open to read");

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await player.close();
    await member.close();
    await dropClub(mark);
  }
});

/** LEAVING A CLUB ENDS EVERY EVENT SEAT, and the screen says so before the press and after it. On today's Club settings, then in the room that takes its place. */
for (const look of CLUB_SETTINGS_LOOKS) test(`${look.where}removing somebody from the club says which events end for them, and who organizes those now`, async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = `zz-staff-seats-${testInfo.project.name}`;
  const errors: string[] = [];
  const desk = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  try {
    const club = await makeClub(mark);
    const { event } = await makeEvent(club, "Cup", { status: "live", stages: [{}], players: 2, event: { launchedAt: new Date() } });
    const email = `${mark}-sam@example.invalid`;
    const sam = await prisma.user.create({ data: { email, name: "Sam Oake", password: "x:unusable" } });
    await prisma.organizationMember.create({ data: { organizationId: club.orgId, userId: sam.id, role: "admin" } });
    await prisma.account.create({ data: { eventId: event.id, email, name: "Sam Oake", role: "admin" } });

    await signIn(desk, baseURL!, club, event.id);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "secretary");
    await page.goto(look.at("/organization"));
    const staff = await openClubStaff(page);
    const row = staff.locator("tbody tr", { hasText: email }).first();
    await row.getByTitle("Remove from organization").click();
    await expect(row).toContainText(`Remove Sam Oake from ${mark} Golf Society?`);
    await expect(row).toContainText(
      `Sam stops running 1 event. It has no other organizer, so you become its organizer: ${event.name}. Sam stays a player where entered.`,
    );
    await row.getByRole("button", { name: "Remove them" }).click();
    await expect(page.getByTestId("staff-done")).toHaveText(`Sam Oake removed. You now organize ${event.name}.`, { timeout: 20_000 });

    const seats = await prisma.account.findMany({ where: { eventId: event.id, role: { in: ["admin", "assistant"] } }, select: { email: true } });
    expect(seats.map((s) => s.email), "the event's seat outlived the club's, or nobody took the event").toEqual([`${mark}-secretary@example.invalid`]);
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await desk.close();
    await dropClub(mark);
  }
});

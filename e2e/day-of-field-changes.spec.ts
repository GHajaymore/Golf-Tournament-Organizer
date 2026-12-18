import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith, sessionOf, returnCard, NAMES, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";

/**
 * THE MORNING OF PLAY, AS THE ASSISTANT AT THE DESK — day-of field changes, PR A.
 *
 * A launched stroke medal, locked as `publishToPlayers` leaves it. Before this
 * change every field control on Entries shut at launch: an Assistant could not
 * record one withdrawal, and the Organizer had to unlock the format, the rounds
 * and every handicap to write one name off the sheet. Pressed by an ASSISTANT,
 * the person on the desk at 7am:
 *
 *   the banner                → "Under way", saying what is still open (not "Setup locked")
 *   Withdraw a drawn player   → asked first; then KEPT as withdrawn, never deleted
 *                               (the control: no card, so before this change the row
 *                               was deleted), and listed under Withdrawn
 *   Put back                  → back in the field, the same row
 *   Add late entry            → in the field; told to give them a tee time, and FLAGGED
 *                               "in the field but in no flight" (J04, state machine PR 7a)
 *                               on Entries and on Flights until they are placed; the
 *                               form offers a flight without forcing one
 *   Choose a flight           → placed (nobody else moves), though the draw is confirmed
 *   a card comes in           → Add stays open: with no published sheet only a CLOSED round shuts it (B152-b)
 *   a round is closed         → Choose a flight asks the remaining-rounds question; the press places them for the
 *                               rounds left, the record names the round, the board gives no total and no place;
 *                               with every round closed nobody is placed and the page says why (B152-b)
 *   the CSV import            → shut throughout, with the reason beside it
 *
 * The card is written as a row, not typed: it stands for a scorer's card, and
 * scoring is other specs' to walk. The waiting list moving up on a withdrawal,
 * the knockout refusal and the completed lock are held against real rows in
 * `a-late-changes-after-launch.audit.test.ts`.
 *
 * Service workers blocked (a save spec's rule on WebKit; nothing here is
 * offline). Memory: one browser context and one page, about 150 MB.
 *
 * WHAT IT CANNOT SEE: the tee sheet's own "no longer matches the field" line
 * and the DNS row, which are PR B's.
 */

const MARK = "zz-dayof";
const LATE = "Isolde Ravensworth";
const LATE_SECOND = "Thessaly Brandybuck";
const LATE_THIRD = "Ottoline Fairweather";
const LATE_FOURTH = "Wilhelmina Thornbury";
let club: Club;
let eventId = "";
let stageId = "";
let withdrawnId = "";
let assistantSession = "";

test.beforeAll(async () => {
  await dropClub(MARK);
  club = await makeClub(MARK);
  // The draw was CONFIRMED before launch, as a careful secretary leaves it: placing a late entrant
  // must still be offered (panel review of #1028, must-fix 1) — it moves nobody else.
  const made = await makeEvent(club, "Monthly Medal", {
    status: "live",
    stages: [{}],
    players: 4,
    flights: 2,
    event: { flightsConfirmed: true },
  });
  eventId = made.event.id;
  stageId = made.stages[0].id;
  // Read from the fixture, never assumed: the first entrant, drawn into Flight A, with no card.
  withdrawnId = made.players[0].id;
  const assistant = await prisma.user.create({
    data: { email: `${MARK}-assistant@example.invalid`, name: "Corin Abernethy", password: "x:unusable", emailVerifiedAt: new Date() },
  });
  await prisma.account.create({ data: { eventId, name: "Corin Abernethy", email: assistant.email, role: "assistant" } });
  assistantSession = sessionOf(assistant.id);
});

test.afterAll(async () => {
  try {
    await dropClub(MARK);
  } finally {
    await prisma.$disconnect();
  }
});

async function entries(page: Page) {
  await page.goto(`/registration?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible();
}
const statusOf = async (id: string) => (await prisma.player.findUnique({ where: { id }, select: { status: true } }))?.status ?? "deleted";

test("the assistant withdraws, puts back and takes a late entry on a launched medal without unlocking it", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  await signInWith(context, baseURL!, assistantSession, eventId);
  try {
    const desk = await context.newPage();
    watchPageErrors(desk, errors, "assistant");
    const first = NAMES[0];

    // ── the banner says what is open ────────────────────────────────────────
    await entries(desk);
    await expect(desk.getByText("Under way", { exact: true })).toBeVisible();
    await expect(desk.getByText(/You can withdraw a player, put one back or add a late entry/)).toBeVisible();
    await expect(desk.getByText("Setup locked", { exact: true }), "CONTROL: the old blanket banner is still drawn").toHaveCount(0);
    // The CSV import stays shut, and says why beside it.
    await expect(desk.getByText(/^Importing a list or removing several players at once is locked/).first()).toBeVisible();

    // ── withdraw: asked first, then kept, not deleted ───────────────────────
    const row = desk.locator("tr", { hasText: first }).first();
    await row.getByRole("button", { name: `Withdraw ${first}` }).click();
    expect(await statusOf(withdrawnId), "one press withdrew somebody without asking").toBe("confirmed");
    await expect(desk.getByText(`Withdraw ${first}? They come off the tee sheet and the board.`, { exact: false })).toBeVisible();
    await row.getByRole("button", { name: "Withdraw", exact: true }).click();
    await expect.poll(() => statusOf(withdrawnId), { timeout: 20_000, message: "a drawn player with no card was deleted, or not withdrawn" }).toBe("withdrawn");
    await expect(desk.getByRole("status").filter({ hasText: `${first} is out.` })).toBeVisible();
    await expect(desk.getByRole("status").filter({ hasText: "Their scores and side-game entries stay on the record." })).toBeVisible();

    // ── put back ────────────────────────────────────────────────────────────
    await entries(desk);
    const gone = desk.locator('section[aria-label="Withdrawn"]');
    await expect(gone, "the withdrawn player is on no list").toContainText(first);
    await gone.locator("li", { hasText: first }).getByRole("button", { name: "Put back" }).click();
    await expect.poll(() => statusOf(withdrawnId), { timeout: 20_000, message: "Put back did not return them to the field" }).toBe("confirmed");
    await expect(desk.getByText(`${first} is back in the field.`, { exact: false })).toBeVisible();

    // ── a late entry, and a flight for them ─────────────────────────────────
    await entries(desk);
    await desk.getByLabel("Player name").fill(LATE);
    // The Add form's own box ("Email · required…"), not a row's "Email for …".
    await desk.getByLabel(/^Email ·/).fill(`${MARK}-late@example.invalid`);
    // A flight is OFFERED in the form, never forced, in a medal (J12, panel Q3): left at "No flight yet" here.
    await expect(desk.getByLabel("Flight · optional")).toHaveValue("");
    await desk.getByRole("button", { name: "Add late entry" }).click();
    await expect.poll(async () => (await prisma.player.findFirst({ where: { eventId, name: LATE }, select: { status: true } }))?.status ?? "", { timeout: 20_000, message: "the late entry was not taken" }).toBe("confirmed");
    // Taken with the WARNING and the unplaced flag, in the panel's words (J04, state machine PR 7a).
    await expect(desk.getByRole("status").filter({ hasText: `${LATE} is in the field but in no flight. Put them in one.` })).toBeVisible();
    await expect(desk.getByRole("status").filter({ hasText: "Put them in a group on the Tee sheet." })).toBeVisible();

    const before = await prisma.player.findMany({ where: { eventId, name: { not: LATE } }, select: { id: true, groupId: true }, orderBy: { id: "asc" } });
    await entries(desk);
    // The flag stays while it is true — on Entries, and on Flights beside the board.
    await expect(desk.getByTestId("unplaced-flag")).toContainText(`${LATE} is in the field but in no flight. Put them in one.`);
    await desk.goto(`/grouping?bust=${Date.now()}`);
    await expect(desk.getByTestId("unplaced-flag")).toContainText(`${LATE} is in the field but in no flight.`);
    await entries(desk);
    await live(desk.getByLabel(`Flight for ${LATE}`));
    await desk.getByLabel(`Flight for ${LATE}`).selectOption({ index: 2 });
    await expect
      .poll(async () => (await prisma.player.findFirst({ where: { eventId, name: LATE }, select: { groupId: true } }))?.groupId ?? null, { timeout: 20_000, message: "the late entrant was not placed" })
      .not.toBeNull();
    const after = await prisma.player.findMany({ where: { eventId, name: { not: LATE } }, select: { id: true, groupId: true }, orderBy: { id: "asc" } });
    expect(after, "placing the late entrant moved somebody else").toEqual(before);
    // Placed, the flag goes.
    await entries(desk);
    await expect(desk.getByLabel("Player name"), "Entries did not draw its add-a-player form").toBeVisible();
    await expect(desk.getByTestId("unplaced-flag")).toHaveCount(0);

    // ── a card comes in: the first card closes nothing (B152-b, the Golf Pro's Q2) ───────────────
    await returnCard(eventId, stageId, withdrawnId);
    await entries(desk);
    // No published sheet: the entry stays open as long as a flight does, until a round is CLOSED. Enabled, with a name typed.
    await desk.getByLabel("Player name").fill(LATE_FOURTH);
    await desk.getByLabel(/^Email ·/).fill(`${MARK}-fourth@example.invalid`);
    await expect(desk.getByRole("button", { name: "Add late entry" }), "the first card shut the entry: Round 1 is still in play").toBeEnabled();
    await expect(desk.getByText("The first card of Round 1 is in", { exact: false })).toHaveCount(0);
    // T1 (QA gate on #1284): PRESS it, as the desk would, after the first card. Taken, not only enabled.
    await desk.getByRole("button", { name: "Add late entry" }).click();
    await expect
      .poll(async () => (await prisma.player.findFirst({ where: { eventId, name: LATE_FOURTH }, select: { status: true } }))?.status ?? "", { timeout: 20_000, message: "the late entry after the first card was refused: the first card closes nothing" })
      .toBe("confirmed");
    await expect(desk.getByRole("status").filter({ hasText: `${LATE_FOURTH} is in the field but in no flight.` })).toBeVisible();
    // Withdrawing is still open: it never reopens anything.
    await expect(desk.locator("tr", { hasText: NAMES[1] }).first().getByRole("button", { name: `Withdraw ${NAMES[1]}` })).toBeEnabled();

    // ── B152: a card is in, Round 1 is still being played: a flight can still be chosen ──────────────
    // An entrant taken before the card and left in no flight (a row, as the add form leaves them).
    const second = await prisma.player.create({
      data: { eventId, name: LATE_SECOND, email: `${MARK}-second@example.invalid`, handicap: 12, seed: 90, status: "confirmed", groupId: null },
      select: { id: true },
    });
    await entries(desk);
    await desk.getByLabel(`Flight for ${LATE_SECOND}`).selectOption({ index: 1 });
    await expect
      .poll(async () => (await prisma.player.findUnique({ where: { id: second.id }, select: { groupId: true } }))?.groupId ?? null, { timeout: 20_000, message: "the first card shut the flight chooser: Round 1 is still in play" })
      .not.toBeNull();
    await expect(desk.getByRole("status").filter({ hasText: `${LATE_SECOND} is in` }).filter({ hasText: "Put them in a group on the Tee sheet." })).toBeVisible();

    // ── B152-b: the Committee closes Round 1, and a second round is left ─────────────────────────────
    // The fixture's medal has one round: give it a second (read from the first, never assumed), so a round is LEFT to play.
    const roundOne = await prisma.stage.findUniqueOrThrow({ where: { id: stageId } });
    const roundTwo = await prisma.stage.create({
      data: { eventId, position: 1, type: roundOne.type, format: roundOne.format, holes: roundOne.holes, scoringBasis: roundOne.scoringBasis, playedOn: "", deadline: "" },
    });
    const third = await prisma.player.create({
      data: { eventId, name: LATE_THIRD, email: `${MARK}-third@example.invalid`, handicap: 15, seed: 91, status: "confirmed", groupId: null },
      select: { id: true },
    });
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    await entries(desk);
    const thirdRow = desk.locator("tr", { hasText: LATE_THIRD }).first();
    // The ordinary press is the remaining-rounds one now: the same chooser, then the question, then the press.
    const chooser = thirdRow.getByLabel(`Flight for ${LATE_THIRD}`);
    await expect(chooser, "a finished round with a round left still offers a flight, to place for the rounds left").toHaveCount(1);
    await chooser.selectOption({ index: 1 });
    expect(await prisma.player.findUnique({ where: { id: third.id }, select: { groupId: true } }), "choosing a flight wrote before the question was answered").toMatchObject({ groupId: null });
    await expect(thirdRow.getByText(`Round 1 is finished. ${LATE_THIRD} did not play it.`, { exact: false })).toBeVisible();
    await expect(thirdRow.getByText("has no total, so no cut or overall place.", { exact: false })).toBeVisible();
    await thirdRow.getByRole("button", { name: "Place for the remaining rounds" }).click();
    await expect
      .poll(async () => (await prisma.player.findUnique({ where: { id: third.id }, select: { groupId: true } }))?.groupId ?? null, { timeout: 20_000, message: "Place for the remaining rounds did not place them" })
      .not.toBeNull();
    await expect(desk.getByRole("status").filter({ hasText: `${LATE_THIRD} is in` }).filter({ hasText: "for the rounds left. Put them in a group on the Tee sheet." })).toBeVisible();
    // The record names the round he did not play.
    const placedLine = await prisma.auditLog.findFirst({ where: { eventId, action: "placed", detail: { contains: LATE_THIRD } }, select: { detail: true } });
    expect(placedLine?.detail ?? "").toContain("for the remaining rounds (did not play Round 1)");
    // The board gives him no total and no place, said as stroke play always says it: never DQ.
    await desk.goto(`/leaderboard?bust=${Date.now()}`);
    // With no card at all (thru 0) the board says it plainly (`unrankedNote`)...
    await expect(desk.locator("tr", { hasText: LATE_THIRD }).first()).toContainText("Didn't play Round 1");
    await expect(desk.locator("tr", { hasText: LATE_THIRD }).first()).not.toContainText("Not ranked");
    // ...and once he returns a Round 2 card, the line a real late player shows.
    await returnCard(eventId, roundTwo.id, third.id);
    await desk.goto(`/leaderboard?bust=${Date.now()}`);
    await expect(desk.locator("tr", { hasText: LATE_THIRD }).first()).toContainText("Not ranked — didn't play Round 1");

    // ── every round closed: nobody can be placed, and the page says why where the press was ─────────
    // The fourth entrant is the one the desk ADDED above, after the first card (T1); still in no flight.
    const fourth = await prisma.player.findFirstOrThrow({ where: { eventId, name: LATE_FOURTH }, select: { id: true } });
    await prisma.stage.update({ where: { id: roundTwo.id }, data: { closedAt: new Date() } });
    await entries(desk);
    const fourthRow = desk.locator("tr", { hasText: LATE_FOURTH }).first();
    await expect(fourthRow, "the late fourth entry is not on the Entries screen").toBeVisible();
    await expect(fourthRow.getByLabel(`Flight for ${LATE_FOURTH}`), "every round is closed, so no flight is offered").toHaveCount(0);
    await expect(fourthRow.getByText("Why not?")).toBeVisible();
    // Flights says why, and does not point at the door that refuses.
    await desk.goto(`/grouping?bust=${Date.now()}`);
    await expect(desk.getByTestId("unplaced-flag")).toContainText("Round 2 is finished, so no round is left to play.");
    await expect(desk.getByTestId("unplaced-flag").getByRole("link", { name: /Choose a flight/ })).toHaveCount(0);
    expect(await prisma.player.findUnique({ where: { id: fourth.id }, select: { groupId: true } }), "a refused placement wrote nothing").toMatchObject({ groupId: null });

    expect(errors, "the page threw").toEqual([]);
  } finally {
    await context.close();
  }
});

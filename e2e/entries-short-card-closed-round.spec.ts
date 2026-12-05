import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, returnCard, CARD_PARS, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * ENTRIES AND A SHORT CARD IN A CLOSED STROKE ROUND, AS THE SECRETARY AT THE DESK (B161 F-h, #1381).
 *
 * A two-round stroke medal; Round 1 is CLOSED by the Committee, Round 2 is still to play. Two late entrants are in the
 * field with no flight, and each holds a Round 1 card:
 *
 *   SHORT   a card of 12 of the 18 holes. Stroke play needs every hole (Rules 3.3a, 3.3c: the score is the total of every
 *           hole, holed out at each), so the board holds this player no total and no place. Choosing a flight must
 *           therefore ask the question that says so: "has no total", and NEVER "has a total as usual" (the old rule
 *           counted any hole as a round played, and told this player the opposite of what the board says).
 *   FULL    CONTROL: a card of all 18 holes in the same round. Played, so the question says "has a total as usual" and
 *           never "has no total". Without it a question that said "no total" to everybody would pass the short half.
 *
 * Only the question is pressed on: choosing a flight writes nothing until Place for the remaining rounds is answered, and
 * the spec checks that too (the group is still null after the question is shown). The words for a short card still say
 * "did not play" (finding F1 of the build, a wording follow-up); this spec pins the CONSEQUENCE, not that phrase.
 *
 * The card is written as a row, not typed: it stands for a scorer's card; scoring is other specs' to walk.
 * Service workers blocked. One context, one page.
 */

const MARK = "zz-shortcard";
const SHORT = "Oriel Pennywhistle";
const FULL = "Linnet Cragmoor";
let club: Club;
let eventId = "";
let roundOneId = "";
let shortId = "";
let fullId = "";

test.beforeAll(async () => {
  await dropClub(MARK);
  club = await makeClub(MARK);
  const made = await makeEvent(club, "Two Round Medal", { status: "live", stages: [{}, {}], players: 2, flights: 2, event: { flightsConfirmed: true } });
  eventId = made.event.id;
  roundOneId = made.stages[0].id;
  const late = async (name: string, seed: number, tag: string) =>
    (await prisma.player.create({ data: { eventId, name, email: `${MARK}-${tag}@example.invalid`, handicap: 12, seed, status: "confirmed", groupId: null }, select: { id: true } })).id;
  shortId = await late(SHORT, 90, "short");
  fullId = await late(FULL, 91, "full");
  // SHORT: twelve holes with a score (read from the fixture's own card, never typed in by hand).
  await prisma.scorecard.create({
    data: { eventId, stageId: roundOneId, playerId: shortId, strokes: JSON.stringify(CARD_PARS.slice(0, 12).map((p) => p + 1)), status: "entered" },
  });
  // FULL: the control, every hole.
  await returnCard(eventId, roundOneId, fullId, 18);
  // The Committee closes Round 1; Round 2 stays open, so a round is LEFT and a flight is still offered.
  await prisma.stage.update({ where: { id: roundOneId }, data: { closedAt: new Date() } });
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

const groupOf = async (id: string) => (await prisma.player.findUnique({ where: { id }, select: { groupId: true } }))?.groupId ?? null;

test("Entries asks a short stroke card in a closed round the 'no total' question, and a full card the 'total as usual' one", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  await signIn(context, baseURL!, club, eventId);
  try {
    const desk = await context.newPage();
    watchPageErrors(desk, errors, "secretary");
    await entries(desk);

    // ── the SHORT card: twelve of eighteen holes ─────────────────────────────────────────────────────
    const shortRow = desk.locator("tr", { hasText: SHORT }).first();
    await expect(shortRow, "the late entrant with the short card is not on Entries").toBeVisible();
    await shortRow.getByLabel(`Flight for ${SHORT}`).selectOption({ index: 1 });
    expect(await groupOf(shortId), "choosing a flight wrote before the question was answered").toBeNull();
    await expect(shortRow.getByText("Round 1 is finished.", { exact: false })).toBeVisible();
    await expect(shortRow.getByText(`${SHORT} has no total, so no cut or overall place.`, { exact: false }), "a short stroke card is told it has a total").toBeVisible();
    await expect(shortRow.getByText("has a total as usual", { exact: false }), "the old rule: a short card counted as a round played").toHaveCount(0);

    // ── the CONTROL: a full card in the same round counts as played ─────────────────────────────────
    const fullRow = desk.locator("tr", { hasText: FULL }).first();
    await expect(fullRow, "the late entrant with the full card is not on Entries").toBeVisible();
    await fullRow.getByLabel(`Flight for ${FULL}`).selectOption({ index: 1 });
    expect(await groupOf(fullId), "choosing a flight wrote before the question was answered").toBeNull();
    await expect(fullRow.getByText(`${FULL} played it, so ${FULL} has a total as usual.`, { exact: false }), "a full card is not counted as played").toBeVisible();
    await expect(fullRow.getByText("has no total", { exact: false }), "CONTROL: the question says 'no total' to a player who returned every hole").toHaveCount(0);

    expect(errors, "the page threw").toEqual([]);
  } finally {
    await context.close();
  }
});

import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, dayIn, addDays } from "./rounds-fixture";
import { RoundsScreen } from "./console/rounds";

/**
 * ROUNDS & FORMATS SAYS WHY IT IS LOCKED ONCE, AND DRAWS NO CONTROL THAT WOULD BE REFUSED (R4).
 *
 * The redesigned card (RD-08; `consoleUrl("/stages", "build")`) reads the rounds lock from the machine and says it in one
 * note under the lines; a round that has scores says its settings as words where its controls were, and a completed event
 * has every line Fixed. Each test builds the club it needs and drops it afterwards.
 *
 * WHAT IT CANNOT SEE: that a refusal is what the server would have answered (`a-locked-scope-is-refused-in-words.audit`
 * holds that). A launched league's undated week (B101) is the third test: the dashboard's button, the week's line
 * opened by it, and dating it there.
 */

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-rlo-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("a completed event draws every line fixed, the reason once, and no control", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-rlo-done-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const { event } = await makeEvent(club, "Closing Medal", { status: "completed", stages: [{}, {}], players: 2 });
    await signIn(context, baseURL!, club, event.id);
    const screen = new RoundsScreen(page);
    await screen.open();
    await expect(screen.round("Round 1")).toHaveAttribute("data-row-state", "locked");
    await expect(screen.round("Round 2")).toHaveAttribute("data-row-state", "locked");
    for (const row of ["scoring", "allowance", "cut"] as const) await expect(screen.row(row)).toHaveAttribute("data-row-state", "locked");
    await expect(screen.lockNotes(), "the lock is said once, not once a line").toHaveCount(1);
    const scope = screen.root();
    await expect(scope.locator("select"), "a completed event offers a picker").toHaveCount(0);
    await expect(scope.locator('input[type="date"]'), "a completed event offers a date box").toHaveCount(0);
    await expect(screen.addPress(), "a completed event offers a new round").toHaveCount(0);
    await expect(scope.getByRole("button", { name: /^(Change|Choose|Correct|Delete) / }), "a completed event offers a press that would be refused").toHaveCount(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a played round on a live event says its settings as words, and why", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-rlo-live-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Live Medal", { status: "live", stages: [{}, {}], players: 4 });
    await returnCard(event.id, stages[0].id, players[0].id);
    await signIn(context, baseURL!, club, event.id);
    const screen = new RoundsScreen(page);
    await screen.open();
    const played = await screen.change(screen.round("Round 1"));
    await expect(played.locator("[data-round-settings-text]")).toContainText("Round 1 was scored as");
    await expect(played.locator("[data-round-settings-text]")).toContainText("its cards would mean something else. Clear its scores on Score entry first.");
    await expect(played.getByRole("link", { name: "Go to Score entry" })).toBeVisible();
    await expect(played.getByLabel("Format", { exact: true }), "a played round offers its format").toHaveCount(0);
    const open = await screen.change(screen.round("Round 2"));
    await expect(open.getByLabel("Format", { exact: true }), "a round with no scores keeps its format control").toBeVisible();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a launched league's undated week: the dashboard's button opens its line, and dating it moves the button on (B101)", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-rlo-league-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const week1 = dayIn("");
    const { event, stages, players } = await makeEvent(club, "Autumn League", {
      status: "live",
      // A league by its kind (`playKind`), three weekly rounds, only the first dated: the others are dated as the season goes.
      event: { playKind: "league", dates: "Autumn league", startOn: week1, endOn: week1 },
      stages: [{ playedOn: week1 }, {}, {}],
      players: 4,
    });
    // Week 1 has been played (a card is in), so the next unplayed week is week 2, which is undated: the button's week.
    await returnCard(event.id, stages[0].id, players[0].id);
    await signIn(context, baseURL!, club, event.id);
    const statusCard = page.locator(".card").filter({ has: page.locator(".card-kicker", { hasText: "Tournament status" }) });
    const setRound2 = statusCard.getByRole("link", { name: "Set Round 2’s day" });

    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(setRound2, "a launched league's next undated week has no button on the dashboard").toBeVisible();
    await setRound2.click();
    await expect(page).toHaveURL((url) => url.pathname === "/stages" && url.searchParams.get("round") === stages[1].id);

    // The same link on the redesigned card opens that week's line. For a league the app proposes a WEEK on (calendar days on the
    // club's own day, no instant in it, so E2E_TZ cannot move it): the organizer presses the proposal and Save; nothing is typed.
    const screen = new RoundsScreen(page);
    await screen.open(`?round=${stages[1].id}`);
    const week2 = screen.editorOf(screen.round("Week 2"));
    await expect(week2, "the dashboard's link did not open the week it names").toBeVisible();
    const day = addDays(week1, 7);
    await week2.getByRole("button", { name: /^Use / }).click();
    await expect(week2.getByLabel("Day", { exact: true })).toHaveValue(day);
    await screen.saveAndWait("Save Week 2", "Week 2 saved.");
    await expect
      .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stages[1].id } })).playedOn, { message: "the week's day was not stored from its line" })
      .toBe(day);

    // The day is stored before the save's answer is drawn, and the answer redraws week 2 above this button: a press in that moment
    // lands where the button was (iPhone, round 49282790229). The day's box is shut while the save is out, so its opening is the end of it.
    await expect(screen.dayInput("Round 2"), "the save of week 2's day never finished on the screen").toBeEnabled({ timeout: 30_000 });
    // The next week proposes a week after that: week 3 = week 2 + 7.
    const day3 = addDays(day, 7);
    await (await screen.change(screen.round("Week 3"))).getByRole("button", { name: /^Use / }).click();
    await screen.saveAndWait("Save Week 3", "Week 3 saved.");
    await expect
      .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stages[2].id } })).playedOn, { message: "week 3 was not stored a week after week 2" })
      .toBe(day3);

    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(statusCard, "the dashboard did not draw its Tournament status card").toBeVisible();
    await expect(setRound2, "the dashboard still asks for a day the line has set").toHaveCount(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

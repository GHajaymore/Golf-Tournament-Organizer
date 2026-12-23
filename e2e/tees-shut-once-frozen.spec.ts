import { test, expect, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, centre, CARD_PARS, type Club } from "./rounds-fixture";
import { pressRadio } from "./press-radio";
import { live } from "./live";

/**
 * A ROUND'S TEES ARE DRAWN SHUT ONCE ITS HANDICAPS ARE FROZEN — NOT OFFERED AND
 * THEN REFUSED (state machine PR 7b, J12; round G594-1, 10 Nov).
 *
 * The rule is the rounds rule's (`domain/round-change.ts`): a Course Handicap is
 * for one set of tees (Rules of Handicapping 6.1), a scored round's handicaps were
 * frozen off its tees at its first card, and the index they were frozen with is
 * not stored — so the round's own tees and course, and the tournament's tees
 * while they would reach it, are REFUSED after scores (option C, 8 Nov). The
 * console crawl found two screens that still OFFERED them and refused every pick
 * at the server: Score entry's Tees (`setStageCourse`) and Tournament details'
 * Played from (`setEventDefaultTee`). Seven findings, one kind.
 *
 * SINCE N6f (the Golf Product Lead, 22 Dec 2026) the tournament's tees are TAKEN while a medal is under way: the
 * started round keeps the tees it started with (written on the round), so Played from is open and answers what it
 * did. Who may play other tees, a flight's tees and a player's stay shut: nothing keeps those for a round under way.
 *
 * Walked as the Organizer, at a club course with three rated sets:
 *
 *   a LIVE medal, Round 1 with every card in, Round 2 with none
 *     Score entry · Round 1   → Tees drawn shut, the sentence under it: "Round 1’s
 *                               handicaps were frozen off its tees at its first card.
 *                               Clear Round 1’s scores on Score entry first."
 *     Tournament details      → Who may play other tees drawn shut, the same sentence
 *                               under it; Played from OPEN (N6f, the Golf Product Lead,
 *                               22 Dec: the started round keeps its tees): Blue is
 *                               stored, the answer is "Saved: Blue from Round 2. Round 1
 *                               keeps White, because it has started.", Round 1 is kept
 *                               on White and the policy does not move
 *     Score entry · Round 2   → Tees pressable; White is stored on the round
 *     Score entry · Round 1   → still shut: the round's own tees are not the tournament's
 *   a LIVE medal with no card anywhere
 *     Tournament details      → Played from pressable; Blue is stored on Save settings
 *     Score entry · Round 1   → Tees pressable, nothing said
 *   a COMPLETED medal
 *     Score entry · Round 1   → Tees drawn shut: "The tournament is completed, so its
 *                               rounds are final. An Organizer can reopen it on the
 *                               dashboard." (the crawl's third shard, on "champs")
 *
 * The sentences are written out here, not taken from the app, so the words the
 * organizer reads are what is held. The server's refusal stays the backstop: it is
 * held on real rows by `round-changes-after-play.audit.test.ts`.
 *
 * Own zz-marked club (`zz-teesshut-…`), invented names, `@example.invalid`, dropped
 * in `afterAll`. Service workers blocked (a save spec's rule on WebKit). Memory: one
 * context and one page at a time, about 150 MB.
 *
 * And the other two levels, before launch with a card in Round 1 and without:
 *     Flights · each flight   → Tees shut with the same sentence; pressed and stored without
 *                               (the grid of drawn flights and the Manual board, both)
 *     Entries · one player    → Tees shut with the same sentence; pressed and stored without
 *
 * WHAT IT CANNOT SEE: the server refusing a press that got past the screen —
 * held on real rows by `round-changes-after-play.audit.test.ts`.
 */

const WALKED = ["desktop", "phone"];
let club: Club;
const markFor = (project: string) => `zz-teesshut-${project}`;

const FROZEN = "Round 1’s handicaps were frozen off its tees at its first card. Clear Round 1’s scores on Score entry first.";
const COMPLETED = "The tournament is completed, so its rounds are final. An Organizer can reopen it on the dashboard.";
/** A stroke index to go with the fixture's pars — invented, every hole once. */
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];

test.beforeAll(async ({}, testInfo) => {
  if (!WALKED.includes(testInfo.project.name)) return;
  await dropClub(markFor(testInfo.project.name));
  club = await makeClub(markFor(testInfo.project.name));
});

test.afterAll(async ({}, testInfo) => {
  try {
    if (WALKED.includes(testInfo.project.name)) await dropClub(markFor(testInfo.project.name));
  } finally {
    await prisma.$disconnect();
  }
});

/** The club's own course with three rated sets — the rounds fixture makes none. */
async function ratedCourse(c: Club) {
  const course = await prisma.course.create({
    data: {
      organizationId: c.orgId,
      name: `${c.mark} Hollins Moss`,
      pars: JSON.stringify(CARD_PARS),
      yards: JSON.stringify(CARD_PARS.map((p) => p * 100)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  const set = (name: string, courseRating: number, slopeRating: number, position: number, gender = "any") =>
    prisma.tee.create({ data: { courseId: course.id, name, courseRating, slopeRating, par: CARD_PARS.reduce((a, b) => a + b, 0), position, gender } });
  const [blue, white, red] = await Promise.all([set("Blue", 72.4, 134, 0), set("White", 70.1, 127, 1), set("Red", 71.0, 120, 2, "women")]);
  return { course, blue, white, red };
}

/** A medal at that course, off the Whites: two rounds, four entered. */
async function medalAt(c: Club, name: string, status: string, at: Awaited<ReturnType<typeof ratedCourse>>) {
  const made = await makeEvent(c, name, {
    status,
    stages: [{}, {}],
    players: 4,
    event: { courseId: at.course.id, defaultTeeId: at.white.id, course: at.course.name },
  });
  await prisma.eventCourse.create({ data: { eventId: made.event.id, courseId: at.course.id } });
  return made;
}

/**
 * The reason is on the screen with the shut box in the middle of it. Scrolled and looked at TOGETHER, until the page has
 * settled: on a phone Score entry swaps its wide card for the hole just after it opens, and a scroll made before the swap
 * is left pointing at nothing on WebKit, which keeps no scroll anchor (nightly G120-1, 12 Dec 2026).
 */
async function saidBeside(box: Locator, door: Locator) {
  await expect(async () => {
    await centre(box);
    await expect(door).toBeInViewport({ timeout: 500 });
  }, "the reason is not on the screen beside the shut box").toPass({ timeout: 10_000 });
}

/** Score entry, opened on one round. */
async function entryOn(page: Page, stageId: string) {
  await page.goto(`/entry?round=${stageId}&bust=${Date.now()}`);
  await expect(page.locator("main h1")).toBeVisible();
  // The Tees box sits in a label with the words beside it; the venue picker above is a combobox, not a select.
  const tees = page.locator("main label").filter({ hasText: "decides the shots" }).locator("select");
  await expect(tees, "Score entry draws no Tees box for this round").toHaveCount(1);
  await centre(tees);
  return tees;
}

/** Tournament details, scrolled to Played from. */
async function playedFrom(page: Page) {
  await page.goto(`/event?bust=${Date.now()}`);
  const box = page.locator("#default-tee");
  await expect(box, "Tournament details draws no Played from").toHaveCount(1);
  await centre(box);
  return box;
}

test("a scored round's tees and the tee policy are drawn shut with the reason; the tournament's tees are taken, the started round keeping its own; an unscored round's are pressed and stored", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  test.setTimeout(180_000);
  const at = await ratedCourse(club);
  // CONTROLS on the fixture, read back rather than assumed: three sets, all rated, so the box is drawn.
  const sets = await prisma.tee.findMany({ where: { courseId: at.course.id } });
  expect(sets.map((t) => t.name).sort()).toEqual(["Blue", "Red", "White"]);
  expect(sets.every((t) => t.slopeRating > 0), "a set is unrated").toBe(true);

  const scored = await medalAt(club, "Scored Medal", "live", at);
  const [r1, r2] = scored.stages;
  for (const p of scored.players) await returnCard(scored.event.id, r1.id, p.id);
  expect(await prisma.scorecard.count({ where: { stageId: r1.id } }), "Round 1 has no cards").toBe(scored.players.length);
  expect(await prisma.scorecard.count({ where: { stageId: r2.id } }), "Round 2 has cards").toBe(0);
  const fresh = await medalAt(club, "Fresh Medal", "live", at);

  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    watchPageErrors(page, errors, "organizer");

    // ── the scored medal ────────────────────────────────────────────────────
    await signIn(context, baseURL!, club, scored.event.id);

    // Round 1: shut before anybody presses, and the sentence under it.
    let tees = await entryOn(page, r1.id);
    await expect(tees, "Score entry offers Tees on a round whose handicaps are frozen").toBeDisabled();
    const door = page.getByTestId("tees-door");
    await expect(door).toContainText(FROZEN);
    await saidBeside(tees, door);

    // D6: the POLICY of who may play other tees is drawn shut, with the reason, never offered and then refused
    // (round-change.ts). The server's refusal is held by a-tee-policy-change-after-play-is-refused.audit.test.ts.
    const ONE = "Everyone plays the tournament's tees";
    expect((await prisma.event.findUniqueOrThrow({ where: { id: scored.event.id } })).teePolicy, "the fixture's policy is not the default").toBe("own");
    let box = await playedFrom(page);
    const policyRadios = page.getByRole("group", { name: "Who may play other tees" }).getByRole("radio");
    await expect(policyRadios, "the tee policy does not draw its three choices").toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      await expect(policyRadios.nth(i), `tee policy choice ${i + 1} is offered while a scored round would be reached`).toBeDisabled();
    }
    await centre(policyRadios.first());
    await expect(page.getByTestId("default-tee-door")).toContainText(FROZEN);
    await saidBeside(policyRadios.first(), page.getByTestId("default-tee-door"));
    expect((await prisma.event.findUniqueOrThrow({ where: { id: scored.event.id } })).teePolicy).toBe("own");

    // N6f: the TOURNAMENT's tees stay open (the Golf Product Lead, 22 Dec): Round 1 keeps White, the new set is for Round 2.
    // Pressed, kept, and answered in the ruled words, under the box; Round 1's own tees stay as they are.
    await centre(box);
    await expect(box, "Played from is shut though a started round keeps its tees (N6f)").toBeEnabled();
    await expect(page.getByTestId("played-from-door"), "Played from says a reason it does not have").toHaveCount(0);
    await live(box);
    await box.selectOption(at.blue.id);
    const keep = page.getByRole("button", { name: /^Save settings/ }).first();
    await expect(keep).toBeEnabled();
    await keep.click();
    await expect
      .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: scored.event.id } })).defaultTeeId, { timeout: 20_000, message: "Played from was not stored" })
      .toBe(at.blue.id);
    const said = page.getByRole("status").filter({ hasText: "Saved: Blue from Round 2." });
    await expect(said, "the press does not say what it did").toHaveText("Saved: Blue from Round 2. Round 1 keeps White, because it has started.");
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ hasText: "frozen off its tees" }), "the press was refused").toHaveCount(0);
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: r1.id } })).teeId, "Round 1 was not kept on White").toBe(at.white.id);
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: r2.id } })).teeId, "Round 2 was given tees of its own").toBeNull();
    expect((await prisma.event.findUniqueOrThrow({ where: { id: scored.event.id } })).teePolicy, "the policy moved").toBe("own");

    // Round 2, the same tournament: no card, so its own tees still change.
    tees = await entryOn(page, r2.id);
    await expect(tees, "Score entry shut the Tees of a round with no card").toBeEnabled();
    await expect(page.getByTestId("tees-door")).toHaveCount(0);
    await live(tees);
    await tees.selectOption({ label: "White" });
    await expect
      .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: r2.id } })).teeId, { timeout: 20_000, message: "Round 2's tees were not stored" })
      .toBe(at.white.id);

    // Round 1 is still shut on Score entry after the press: its own tees are not the tournament's (4(b), the Golf Pro's).
    tees = await entryOn(page, r1.id);
    await expect(tees, "Score entry opened Round 1's own tees after the tournament's were changed").toBeDisabled();
    await expect(page.getByTestId("tees-door")).toContainText(FROZEN);

    // ── the medal with no card anywhere ─────────────────────────────────────
    await context.clearCookies();
    await signIn(context, baseURL!, club, fresh.event.id);
    box = await playedFrom(page);
    // CONTROL: the same press, with no card anywhere, is stored and not refused (a resent same value is held by the audit test).
    const freshRadio = page.getByRole("radio", { name: ONE });
    await centre(freshRadio);
    await pressRadio(freshRadio);
    await page.getByRole("button", { name: /^Save settings/ }).first().click();
    await expect
      .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: fresh.event.id } })).teePolicy, { timeout: 20_000, message: "the policy was not stored" })
      .toBe("one");
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ hasText: "frozen off its tees" })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("radio", { name: ONE })).toBeChecked();
    box = await playedFrom(page);
    await expect(box, "Played from is shut on a tournament with no card").toBeEnabled();
    await expect(page.getByTestId("default-tee-door")).toHaveCount(0);
    await live(box);
    await box.selectOption(at.blue.id);
    const save = page.getByRole("button", { name: /^Save settings/ }).first();
    await expect(save).toBeEnabled();
    await save.click();
    await expect
      .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: fresh.event.id } })).defaultTeeId, { timeout: 20_000, message: "Played from was not stored" })
      .toBe(at.blue.id);
    await expect(page.getByRole("alert").filter({ hasText: "frozen off its tees" }), "Save was refused on a tournament with no card").toHaveCount(0);

    tees = await entryOn(page, fresh.stages[0].id);
    await expect(tees, "Score entry shut the Tees on a tournament with no card").toBeEnabled();
    await expect(page.getByTestId("tees-door")).toHaveCount(0);

    expect(errors, "the page threw").toEqual([]);
  } finally {
    await context.close();
  }
});

/** Flights, opened. */
async function gotoFlights(page: Page) {
  await page.goto(`/grouping?bust=${Date.now()}`);
  await expect(page.locator("main h1")).toBeVisible();
}

/** Entries, opened. */
async function gotoEntries(page: Page) {
  await page.goto(`/registration?bust=${Date.now()}`);
  await expect(page.locator("main h1")).toBeVisible();
}

/**
 * A FLIGHT'S TEES AND ONE PLAYER'S, the other two levels of "the organizer decides the tees":
 * `setFlightTee` and `setPlayerTee` refuse them with the same call as Played from
 * (`acrossRoundsRefusal`, "field-tees"), so they are drawn shut with the same sentence. Walked
 * BEFORE LAUNCH (cards in Round 1 of a tournament still taking entries): after launch Flights and
 * Entries are shut by the setup lock, whose banner already speaks, and the rounds rule — for
 * which launch is not a step — is the only thing left to say. Both ways a flight is shown: the
 * grid of flights the app drew (`FlightTeeSelect`) and the Manual board (`FlightBoard`).
 */
for (const rule of ["balanced", "manual"] as const) {
  test(`a flight's tees and one player's are drawn shut once a round has a card, and pressed and stored without (${rule} flights)`, async ({ browser, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    test.setTimeout(180_000);
    const at = await ratedCourse(club);
    const make = async (name: string) => {
      const made = await makeEvent(club, `${name} ${rule}`, {
        status: "draft",
        stages: [{}, {}],
        players: 4,
        flights: 2,
        event: { courseId: at.course.id, defaultTeeId: at.white.id, course: at.course.name, teePolicy: "own", formationRule: rule },
      });
      await prisma.eventCourse.create({ data: { eventId: made.event.id, courseId: at.course.id } });
      return made;
    };
    const scored = await make("Scored Open");
    for (const p of scored.players) await returnCard(scored.event.id, scored.stages[0].id, p.id);
    const fresh = await make("Fresh Open");
    // Read from the fixture, never assumed: taking entries, a flight and a player on no tees of their own,
    // every set offered by flight and by player.
    for (const m of [scored, fresh]) {
      const ev = await prisma.event.findUniqueOrThrow({ where: { id: m.event.id } });
      expect([ev.status, ev.teePolicy, ev.formationRule, ev.flightsConfirmed]).toEqual(["draft", "own", rule, false]);
      expect(m.flights.length).toBe(2);
      expect(m.flights.every((f) => f.teeId === null) && m.players.every((p) => p.teeId === null), "the fixture starts with tees set").toBe(true);
    }
    const firstPlayer = (m: typeof scored) => m.players[0];

    const errors: string[] = [];
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "organizer");

      // ── a round with cards: both shut, the sentence said ──────────────────
      await signIn(context, baseURL!, club, scored.event.id);
      await gotoFlights(page);
      // The first flight's box: flights are drawn in position order, and Flights has no other "Tees for" box.
      const flightBoxes = page.locator('main select[aria-label^="Tees for"]');
      await expect(flightBoxes, "Flights draws a Tees box per flight").toHaveCount(2);
      const flightBox = flightBoxes.first();
      await centre(flightBox);
      await expect(flightBox, "a flight's Tees is offered while a scored round would be reached").toBeDisabled();
      await expect(page.getByTestId("flight-tees-door").first()).toContainText(FROZEN);
      await saidBeside(flightBox, page.getByTestId("flight-tees-door").first());

      await gotoEntries(page);
      const playerBox = page.getByLabel(`Tees for ${firstPlayer(scored).name}`, { exact: true }).first();
      await centre(playerBox);
      await expect(playerBox, "a player's Tees is offered while a scored round would be reached").toBeDisabled();
      await expect(page.getByTestId("player-tees-door").first()).toContainText(FROZEN);
      expect((await prisma.group.findMany({ where: { eventId: scored.event.id } })).map((g) => g.teeId), "a flight's tees changed on a scored tournament").toEqual([null, null]);
      expect((await prisma.player.findUniqueOrThrow({ where: { id: firstPlayer(scored).id } })).teeId).toBeNull();

      // ── no card anywhere: both pressed, and stored ────────────────────────
      await context.clearCookies();
      await signIn(context, baseURL!, club, fresh.event.id);
      await gotoFlights(page);
      const freshFlight = page.locator('main select[aria-label^="Tees for"]').first();
      await centre(freshFlight);
      await expect(freshFlight, "a flight's Tees is shut on a tournament with no card").toBeEnabled();
      await expect(page.getByTestId("flight-tees-door")).toHaveCount(0);
      await live(freshFlight);
      await freshFlight.selectOption({ label: "Blue" });
      await expect
        // Whichever flight the first box is, one flight — and only one — is now on the Blues.
        .poll(async () => (await prisma.group.findMany({ where: { eventId: fresh.event.id } })).map((g) => g.teeId).filter(Boolean), { timeout: 20_000, message: "the flight's tees were not stored" })
        .toEqual([at.blue.id]);

      await gotoEntries(page);
      const freshPlayer = page.getByLabel(`Tees for ${firstPlayer(fresh).name}`, { exact: true }).first();
      await centre(freshPlayer);
      await expect(freshPlayer, "a player's Tees is shut on a tournament with no card").toBeEnabled();
      await expect(page.getByTestId("player-tees-door")).toHaveCount(0);
      await live(freshPlayer);
      await freshPlayer.selectOption({ label: "Red" });
      await expect
        .poll(async () => (await prisma.player.findUniqueOrThrow({ where: { id: firstPlayer(fresh).id } })).teeId, { timeout: 20_000, message: "the player's tees were not stored" })
        .toBe(at.red.id);

      expect(errors, "the page threw").toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test("a completed tournament's round tees are drawn shut, with Reopen as the way out", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  test.setTimeout(120_000);
  const at = await ratedCourse(club);
  const done = await medalAt(club, "Finished Medal", "completed", at);
  // Read from the fixture: completed, and no card at all — so it is the completion that shuts it.
  expect((await prisma.event.findUniqueOrThrow({ where: { id: done.event.id } })).status).toBe("completed");
  expect(await prisma.scorecard.count({ where: { eventId: done.event.id } })).toBe(0);

  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  await signIn(context, baseURL!, club, done.event.id);
  try {
    const page = await context.newPage();
    watchPageErrors(page, errors, "organizer");
    const tees = await entryOn(page, done.stages[0].id);
    await expect(tees, "Score entry offers Tees on a completed tournament").toBeDisabled();
    await expect(page.getByTestId("tees-door")).toContainText(COMPLETED);
    expect(errors, "the page threw").toEqual([]);
  } finally {
    await context.close();
  }
});

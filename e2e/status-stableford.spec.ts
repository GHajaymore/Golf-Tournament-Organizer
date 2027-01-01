import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { expectTournamentSays } from "./expect-tournament-says";
import { statusFixture, cardsIn, dayFromNow, prisma } from "./status-fixture";
import { expectRoundDoors, expectScopeLock, expectTeesDoor, FIELD_LOCKED_LATE_ENTRY_OPEN } from "./expect-tournament-locks";
import { pressComplete, pressReopen } from "./end-early";
import { ScoreEntryPage } from "./console/scoreEntry";
import { END_EARLY } from "../src/lib/domain/lifecycle-track";
import { live } from "./live";

/**
 * A STABLEFORD, WALKED THROUGH SETUP AND LAUNCH BY THE STATE MACHINE (PR 3;
 * proposal 5c, QA 8.4), every panel asked the same question at every step.
 *
 * One Stableford round off handicap, six entered, the money answered, a venue
 * and no dates:
 *
 *   D4  the details step holds on the dates, and Launch says so in place.
 *   D1  one field is a complete setup for an individual Stableford (Golf Pro,
 *       8.2; the Rules of Handicapping's Appendix C allowance makes a single
 *       field fair): Flights reads "Optional", nothing waits for it.
 *   J04 once flights ARE made, a player left out of them is said — on the rail
 *       and in the launch dialog — and still never holds launch.
 *
 * AND ON FROM LAUNCH (J13; the rules of state machine PR 5b, 7a and 7b, which no
 * family walk had met), at a course with two rated sets:
 *
 *   launched, no card      The field "Locked because the tournament is live.", the way
 *                          out the committee correction; Round 1's format, holes, venue
 *                          and tees all OPEN — launch shuts none of them
 *   a late entrant         added on Entries with no flight: taken, and FLAGGED by name
 *                          beside the one already in no flight (J04, 7a)
 *   the first card         Round 1's format and holes shut on Rounds & formats, its venue
 *                          and tees shut on Score entry, each with the rounds rule's
 *                          sentence; late entries closed, the way out the Organizer's
 *                          committee correction to the field
 *   every card, closed     Play over · Every round closed · results not released
 *   completed, reopened    Completed, locked by completion; then reopened by the press:
 *                          play over again, locked by the launch again
 *
 * WHAT IT CANNOT SEE: the late entrant PLACED in a flight
 * (`day-of-field-changes.spec.ts`); a tee change stored on an unscored round
 * (`tees-shut-once-frozen.spec.ts`).
 */

/*
 * Its own throwaway club (`zz-status-stableford-*`), deleted in `finally`; the late entrant is a row of
 * that tournament and goes with it. Memory: one context and one page, about 150 MB.
 */

/** Invented, like every name here. */
const LATE = "Idris Calloway";
/** The rounds rule's sentences for a Stableford round with a card in (`round-change.ts`), written out. */
const FORMAT_SHUT = "Round 1 was scored as Stableford; its cards would mean something else. Clear its scores on Score entry first.";
const HOLES_SHUT = "Round 1 has scores; at another length its cards would mean something else. Clear its scores on Score entry first.";
const TEES_FROZEN = "Round 1’s handicaps were frozen off its tees at its first card. Clear Round 1’s scores on Score entry first.";
const LATE_CLOSED =
  "Late entries are closed. Round 1 is finished, so no round is left. An Organizer can open the field with a committee correction.";

test("a Stableford says the same thing on every panel through setup and launch (D1, D4, J04)", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "stableford",
    // The late entry is typed and saved on Entries: a save spec blocks the service worker.
    saves: true,
    rounds: [{ type: "Stroke Play Round", format: "Stableford", scoringBasis: "net" }],
  });
  try {
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);

    // D4: no dates — held on Tournament details, refused in place with the way there.
    await expectTournamentSays(page, {
      chip: "Setting up",
      lock: "open",
      nextAction: "Publish to players",
      refused: { because: "This tournament has no dates", wayOut: { says: "Open Event details", href: "/event" } },
      setup: { holds: "Event details", done: 3, of: 5 },
      part: "Set up",
    });

    // D1: dated, one field — ready to launch, Flights optional.
    const day = dayFromNow(12);
    // GP-2: Tournament details is not done until the tees are chosen, so the organizer chooses the fixture's one rated set (read from it).
    const { courseId: playedAt } = await prisma.stage.findUniqueOrThrow({ where: { id: f.stageIds[0] }, select: { courseId: true } });
    const chosen = await prisma.tee.findFirstOrThrow({ where: { courseId: playedAt! }, select: { id: true } });
    await prisma.event.update({ where: { id: f.eventId }, data: { dates: "Sunday Stableford", startOn: day, endOn: day, defaultTeeId: chosen.id } });
    await expectTournamentSays(page, {
      chip: "Setting up",
      lock: "open",
      nextAction: "Publish to players",
      refused: null,
      setup: { ready: true, done: 4, of: 5, optional: ["Flights"] },
      home: { text: "ready to publish", action: "Publish to players" },
      part: "Set up",
    });
    await expect(page.locator("main")).not.toContainText("No flights yet");

    // J04: one flight of five, the sixth in none — said, never held.
    const flight = await prisma.group.create({ data: { eventId: f.eventId, name: "zz Flight A", position: 0 } });
    await prisma.player.updateMany({ where: { id: { in: f.playerIds.slice(0, 5) } }, data: { groupId: flight.id } });
    await expectTournamentSays(page, {
      chip: "Setting up",
      lock: "open",
      nextAction: "Publish to players",
      refused: null,
      setup: { ready: true, done: 4, of: 5, optional: ["Flights"] },
      home: { text: "ready to publish", action: "Publish to players" },
      part: "Set up",
    });
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await live(page.getByRole("button", { name: "Publish to players" }).first(), "Publish to players");
    await page.getByRole("button", { name: "Publish to players" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("region", { name: "Still open" })).toContainText("1 player is in the field but in no flight.", { timeout: 15_000 });
    await dialog.getByRole("button", { name: "Publish to players" }).click();
    await expect.poll(f.status, { timeout: 20_000, message: "the press did not launch it" }).toBe("live");

    await expectTournamentSays(page, {
      chip: "Live",
      lock: "live",
      chipDetail: null,
      nextAction: END_EARLY,
      refused: { because: "Nothing has been scored yet", wayOut: { says: "Open Score entry", href: "/entry" } },
      home: null,
      setup: null,
      part: "Play",
    });

    // ── launched, no card: the field is locked by the launch, the round's own settings are not ──
    // A second rated set at the fixture's course, so Score entry draws a Tees box to be open or shut.
    // Read from the fixture, never assumed: the course the round is played on, and its one set.
    const round1 = f.stageIds[0];
    const { courseId } = await prisma.stage.findUniqueOrThrow({ where: { id: round1 }, select: { courseId: true } });
    expect(courseId, "the fixture's net round has no course").toBeTruthy();
    expect(await prisma.tee.count({ where: { courseId: courseId! } }), "the fixture's course has not one set").toBe(1);
    await prisma.tee.create({ data: { courseId: courseId!, name: "White", gender: "any", courseRating: 69.8, slopeRating: 119, par: 72, position: 1 } });
    await expectTeesDoor(page, round1, null);
    await expectRoundDoors(page, round1, "Round 1", { format: null, holes: null });
    await expectScopeLock(page, "/registration", { scope: "The field", because: FIELD_LOCKED_LATE_ENTRY_OPEN, wayOut: "correction" });

    // ── a late entrant after the flights are made: taken, and flagged in no flight (J04, PR 7a) ──
    const entries = async () => {
      await page.goto(`/registration?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible();
    };
    // The one the walk left out of the flight, by the name the fixture gave them.
    const leftOut = (await prisma.player.findUniqueOrThrow({ where: { id: f.playerIds[5] }, select: { name: true, groupId: true } }));
    expect(leftOut.groupId, "the fixture's sixth player is in a flight").toBeNull();
    const flag = page.getByTestId("unplaced-flag");
    await expect(flag).toHaveText(new RegExp(`${leftOut.name} is in the field but in no flight\\. Put them in one\\.$`));
    await expect(page.getByText("You can withdraw a player, put one back or add a late entry.", { exact: false }).first()).toBeVisible();
    await page.getByLabel("Player name").fill(LATE);
    // The Add form's own box ("Email · …"), not a row's "Email for …".
    await page.getByLabel(/^Email ·/).fill(`${f.mark}-late@example.invalid`);
    // A flight is OFFERED, never forced, in a Stableford (panel Q3): left at none.
    await expect(page.getByLabel("Flight · optional")).toHaveValue("");
    await page.getByRole("button", { name: "Add late entry" }).click();
    await expect
      .poll(async () => (await prisma.player.findFirst({ where: { eventId: f.eventId, name: LATE }, select: { status: true, groupId: true } })) ?? null, {
        timeout: 20_000,
        message: "the late entry was not taken",
      })
      .toEqual({ status: "confirmed", groupId: null });
    await expect(page.getByRole("status").filter({ hasText: `${LATE} is in the field but in no flight. Put them in one.` })).toBeVisible({ timeout: 20_000 });
    // And for as long as it is true: both of them, by name, on Entries.
    await entries();
    await expect(flag).toContainText(LATE);
    await expect(flag).toContainText(leftOut.name);
    await expect(flag).toContainText("are in the field but in no flight. Put each in one.");
    // Still live, still nothing scored: a late entrant is not a step.
    expect(await f.status()).toBe("live");

    // ── the round's first card: its format, holes, venue and tees shut, each with the reason (PR 7b) ──
    await cardsIn(f, round1, f.playerIds.slice(0, 1));
    // The late entrant has no Handicap Index, and the first card froze Round 1 with them at scratch: the track names it out of order on
    // its own stop, Entries (`committee-figure.ts` `needsStrokesFor`; the card's press is "Correct the strokes"), so its head counts
    // Set up while the chip says Live. Once Round 1 is closed the round no longer asks, and the play-over call below is plain.
    await expectTournamentSays(page, {
      chip: "Live",
      lock: "live",
      chipDetail: null,
      nextAction: END_EARLY,
      refused: null,
      home: null,
      setup: null,
      interrupt: { stop: "Entries", text: "1 player was scored at scratch in Round 1" },
      part: "Set up",
    });
    await expectRoundDoors(page, round1, "Round 1", { format: FORMAT_SHUT, holes: HOLES_SHUT });
    await expectTeesDoor(page, round1, TEES_FROZEN);
    // The first card closes nothing (no sheet is published; B152-b): the entry stays open while Round 1 is in play.
    await entries();
    await page.getByLabel("Player name").fill("Maren Holloway");
    await page.getByLabel(/^Email ·/).fill(`${f.mark}-card@example.invalid`);
    await expect(page.getByRole("button", { name: "Add late entry" }), "the first card shut the late entry").toBeEnabled();
    await expect(page.getByText(LATE_CLOSED, { exact: false })).toHaveCount(0);
    // Closing the round shuts it, and the way out is the correction. Closed as the secretary closes it, on Score entry.
    const scoreEntry = new ScoreEntryPage(page);
    await scoreEntry.open(round1);
    // The press stays at work until the close answers: round G785-2 server.log measured 4721 ms to first byte, 5403 ms streaming (F-T27-3).
    const closing = await scoreEntry.openClose();
    await scoreEntry.closePress(closing).click();
    // One card of the seven is in: the close says so once, and is told to go on.
    await expect(scoreEntry.question(closing)).toContainText("6 players have no card for Round 1. Close Round 1 anyway?", { timeout: 20_000 });
    await live(scoreEntry.closeAnyway(closing), "Close Round 1 anyway");
    await scoreEntry.closeAnyway(closing).click();
    await scoreEntry.expectClosed(closing);
    await expect
      .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: round1 }, select: { closedAt: true } })).closedAt, { message: "the press did not close the round" })
      .not.toBeNull();
    await entries();
    await page.getByLabel("Player name").fill("Maren Holloway");
    await page.getByLabel(/^Email ·/).fill(`${f.mark}-card@example.invalid`);
    await expect(page.getByRole("button", { name: "Add late entry" }), "a late entry is offered after the round closed").toBeDisabled();
    await expect(page.getByText(LATE_CLOSED, { exact: false }).first()).toBeVisible();

    // ── every card in (the late entrant's too) and the round closed: play over ──
    const others = await prisma.player.findMany({ where: { eventId: f.eventId, status: "confirmed", id: { not: f.playerIds[0] } }, select: { id: true } });
    expect(others.length, "the field is not the six and the late entrant").toBe(6);
    await cardsIn(f, round1, others.map((p) => p.id));
    // Round 1 was closed by the press above, and the late cards do not reopen it.
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: round1 }, select: { closedAt: true } })).closedAt, "Round 1 is not closed").not.toBeNull();
    const over = {
      chip: "Play over",
      lock: "live",
      chipDetail: "Every round closed · results not released",
      home: { text: "Every round closed · results not released", action: "Make results final" },
      nextAction: "Make results final",
      refused: null,
      setup: null,
      part: "Finish",
    } as const;
    await expectTournamentSays(page, over);

    // ── completed, then reopened by the press: the round is still closed, so play is over again ──
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await pressComplete(page);
    await page.getByRole("alertdialog").getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ }).click();
    await expect.poll(f.status, { timeout: 20_000, message: "Complete did not complete it" }).toBe("completed");
    await expectTournamentSays(page, { chip: "Completed", lock: "completed", chipDetail: null, nextAction: "Reopen tournament", refused: null, home: null, setup: null, part: "Finish" });
    await pressReopen(page);
    await expect.poll(f.status, { timeout: 20_000, message: "Reopen did not reopen it" }).toBe("live");
    await expectTournamentSays(page, over);
    expect(errors).toEqual([]);
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});

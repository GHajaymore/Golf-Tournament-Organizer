import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { seed, teardown } from "../scripts/seed-club.mjs";
import { makeCommitteeCorrection, CORRECTION_REASON } from "./committee-correction";
import { expectAtLeastPx } from "./at-least-px";
import { inViewOnceTheLockIsDrawn, RIGHT_ENDS, watchTheBannersMove, theBannersMoves, allowMotion, restoreReducedMotion } from "./refusal-in-view";
import { live } from "./live";

/**
 * EVERY LOCKED CONTROL IS REFUSED IN WORDS, NOT AN ERROR PAGE (state machine PR 5b; J10).
 *
 * PR 5a did Teams & pairs. The 28 sites in `actions/tournament.ts` still refused
 * a locked tournament by THROWING (`assertUnlocked`), and a throw inside a
 * transition replaced the screen with "This screen didn't load". A screen drawn
 * BEFORE the lock (the Organizer launched in another tab) still offers every
 * control. They now ask their scope's lock and RETURN the reason and way out,
 * and the screen catches up (`useAction`).
 *
 * So one control per changed screen is pressed here, by the club's organizer, on
 * a screen drawn while the scope was open (a committee correction on it) and
 * locked again since (the correction ended):
 *
 *   Tournament details   Save                            → details
 *   Entries              Save entry terms                → the field
 *   Flights              Rename <the first flight> (Enter) → flights
 *   Rounds & formats     Round 1 · Cut the field for Round 2 → rounds
 *   Team cup             Save name on the first team     → the cup's teams (PR L)
 *   Prizes & payouts     Add a prize, on a tournament completed in another tab → money (PR L)
 *
 * (Round 2 is this spec's own: the seeded medal is one round, so an empty one is
 * added to this file's copy of the club before the walk. Deleting it was the
 * press until J12 PR 7b opened deleting an undrawn round (and, 8 Nov, its holes) after launch.)
 *
 * Each is refused under the press in the scope's words — "Locked because the
 * tournament is live. Make a committee correction to change the cut." — nothing
 * is written, the screen is still there, and it redraws with the banner naming
 * the scope and offering Make a committee correction.
 *
 * THEN THE CORRECTION ITSELF (TD Q2): pressed on Rounds & formats' banner, it
 * asks why, opens the rounds, the banner says who opened it and why, the record
 * holds the line, the same control now works, and Done closes it. The dashboard
 * offers the same button and never "Unlock configuration".
 *
 * ON A TOURNAMENT THAT HELD THE OLD BLANKET UNLOCK (state machine PR 9b; test plan
 * B13b, B19, B20). The whole walk runs with the retired flag still TRUE on the row,
 * as a tournament unlocked before PR 5b still holds it: 9b no longer reads it, so
 * every press above is refused all the same. After each refused press the screen
 * catches up AND focus moves to the banner, in view, where Make a committee
 * correction is drawn with its plain line ("Opens one part for changes, with your
 * reason on record.") — the way out is a button where the press ended. On a phone
 * (375 × 812) the field's press is made again: the banner is in view and focused,
 * the button is at least 48 px high, and ONE press on it opens the dialog with the
 * field already chosen. The dashboard draws no "Lock setup again" and no "unlocked
 * as a whole" note — that button and its action are deleted (9b).
 *
 * WHAT IT CANNOT PRESS, and where each is proved instead: the other 24 sites
 * (Clear scores among them), the assistant's "Ask the Organizer" words, a lapsed
 * correction and the audit lines for Launch, Complete and Reopen —
 * `a-locked-scope-is-refused-in-words.audit.test.ts`, against real rows.
 */

const prisma = new PrismaClient();
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;
const WALKED = ["desktop"];

type Club = Awaited<ReturnType<typeof seed>>;
let club: Club;
test.beforeAll(async ({}, testInfo) => {
  if (!WALKED.includes(testInfo.project.name)) return;
  club = await seed();
});
test.afterAll(async ({}, testInfo) => {
  if (WALKED.includes(testInfo.project.name)) await teardown();
  await prisma.$disconnect();
});

test("each locked control, pressed on a screen drawn before the lock, is refused in words; a committee correction opens one scope and Done closes it", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "one size: the refusal is the server's answer, the same at every width");
  test.setTimeout(360_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");

  // The fixture's facts, read from the fixture: the live medal, with flights and its rounds.
  const ev = club.events.find((e) => e.slug === "medal")!;
  const event = await prisma.event.findUniqueOrThrow({ where: { id: ev.id } });
  expect(event.status, "the seeded medal is not published").toBe("live");
  // The club's clock is set. Where it is not, an organizer's first screen offers the browser's own (`ClubClockAdopter`) and is drawn
  // again by the answer: it caught up with the lock before the press, and its Save was rightly off (Firefox, nightly 49000180385).
  await prisma.organization.update({ where: { id: event.organizationId }, data: { timeZone: "UTC" } });
  expect(event.correctionScope, "the seeded medal already has a correction open").toBeNull();
  /**
   * THE OLD BLANKET FLAG, ON (9b): this file's copy of the medal is made a tournament unlocked
   * the old way, before PR 5b. The column is named in SQL, a string: the wall allows the name as
   * an identifier nowhere outside its listed exceptions, and the column is dropped after launch.
   */
  await prisma.$executeRawUnsafe(`UPDATE "Event" SET "configUnlocked" = true WHERE id = $1`, ev.id);
  const oldFlag = async () => (await prisma.$queryRawUnsafe<{ v: boolean }[]>(`SELECT "configUnlocked" AS v FROM "Event" WHERE id = $1`, ev.id))[0]?.v;
  expect(await oldFlag(), "the old flag was not written").toBe(true);
  const seeded = await prisma.stage.findMany({ where: { eventId: ev.id }, orderBy: { position: "asc" } });
  expect(seeded.length, "the seeded medal has no round").toBeGreaterThanOrEqual(1);
  expect(seeded.some((s) => s.cutEnabled), "a cut would change the rounds' numbers this spec reads").toBe(false);
  /**
   * THE ROUND THIS SPEC DELETES IS ITS OWN. The seeded medal is ONE round, with cards on it
   * (`scripts/seed-club.mjs`), and every other spec reads it as one. So an empty round is added
   * after the last, copied from it, to the copy of the club this file seeded in `beforeAll` and
   * tears down in `afterAll` (one worker: no other spec is reading it meanwhile) — it is what is
   * refused while locked and deleted through the correction.
   */
  const last = seeded[seeded.length - 1];
  const added = await prisma.stage.create({
    data: {
      eventId: ev.id,
      position: last.position + 1,
      description: `Round ${seeded.length + 1}`,
      type: last.type,
      format: last.format,
      holes: last.holes,
      nine: last.nine,
      courseId: last.courseId,
      teeId: last.teeId,
      scoringBasis: last.scoringBasis,
    },
  });
  const addedLabel = `Round ${seeded.length + 1}`;
  // The first flight, labelled as the board labels it (`flightLabel`: a one- or two-character name reads "Flight X", a longer one as itself).
  const flight = await prisma.group.findFirstOrThrow({ where: { eventId: ev.id, isCarrier: false }, orderBy: { position: "asc" } });
  const flightName = flight.name.trim();
  const flightLabel = /^[A-Za-z0-9]{1,2}$/.test(flightName) ? `Flight ${flightName}` : flightName;

  /** The correction opened and closed by the database, so each screen is drawn open and then locked "in another tab". */
  const opened = (scope: string, eventId: string = ev.id) =>
    prisma.event.update({
      where: { id: eventId },
      data: { correctionScope: scope, correctionReason: "zz-sm5b drawn open", correctionBy: "Zz Organizer", correctionUntil: new Date(Date.now() + 60 * 60 * 1000) },
    });
  const closed = (eventId: string = ev.id) =>
    prisma.event.update({ where: { id: eventId }, data: { correctionScope: null, correctionReason: null, correctionBy: null, correctionUntil: null } });

  try {
    await context.addCookies([
      { name: "ng_session", value: club.organizer.session, url: baseURL! },
      { name: "ng_active_event", value: sign(ev.id), url: baseURL! },
    ]);
    const open = async (path: string, ready?: ReturnType<Page["locator"]>) => {
      await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
      // `ready`: the screen's own heading, when the caller knows it; else any heading or the main landmark.
      await expect(ready ?? page.locator("h1, h2, main").first()).toBeVisible({ timeout: 30_000 });
    };
    const LIVE = (what: string) => `Locked because the tournament is live. Make a committee correction to ${what}.`;

    /**
     * Draw the screen with the scope open, lock it "in another tab", press, and read the answer:
     * said and in view, nothing written, the screen still there, and caught up with the banner.
     */
    const pressedAfterTheLock = async (
      step: {
        label: string;
        path: string;
        scope: string;
        heading: RegExp;
        said: string;
        stored: () => Promise<unknown>;
        press: (page: Page) => Promise<void>;
        /** The tournament the step is about: the medal unless it says (the cup is its own). */
        eventId?: string;
        /** A screen that asks two scopes is drawn with the other one locked: what the banner must NOT say while this one is open. */
        drawnWithout?: RegExp;
      },
    ) => {
      await opened(step.scope, step.eventId);
      await open(step.path, page.getByRole("heading", { level: 1, name: step.heading }));
      const drawn = page.getByRole("region", { name: "Locked" });
      if (step.drawnWithout) await expect(drawn.filter({ hasText: step.drawnWithout }), `${step.label}: the screen was drawn locked`).toHaveCount(0);
      else await expect(drawn, `${step.label}: the screen was drawn locked`).toHaveCount(0);
      const before = await step.stored();
      await closed(step.eventId);
      await watchTheBannersMove(page); // B177-f2: the page set smooth; the banner's own move is read the instant it returns
      await step.press(page);
      // B177-f2: motion ON from here (the suite runs reduced motion, whose CSS forces scroll-behavior auto): the page is smooth for the banner's move.
      expect(await allowMotion(page), `${step.label}: CONTROL: the page is not smooth, so the probe cannot tell "auto" from "instant"`).toBe("smooth");
      // Said where the press was (its words), then the screen moves to the way out (below):
      // the refusal is read for what it is, not for where the page has scrolled to since.
      const said = page.getByText(step.said).first();
      await expect(said, `${step.label}: the refusal was not said`).toBeVisible({ timeout: 20_000 });
      // Said where the press was: the refusal itself is in the viewport, before the screen moves on.
      await expect(said, `${step.label}: the refusal was said off screen`).toBeInViewport();
      // B177-c: that passes BEFORE the Locked banner is drawn above it. Asked again once it is: in view, or the press has ended at the banner.
      expect(await inViewOnceTheLockIsDrawn(said), `${step.label}: the refusal is neither in view nor ended at the Locked banner once it is drawn`).toMatch(RIGHT_ENDS);
      await expect(page.getByRole("heading", { level: 1, name: step.heading }), `${step.label}: the screen was replaced by an error page`).toBeVisible();
      const banner = page.getByRole("region", { name: "Locked" });
      await expect(banner, `${step.label}: the screen did not catch up with the lock`).toContainText(/locked because the tournament is live\./i, { timeout: 20_000 });
      await expect(banner.getByRole("button", { name: "Make a committee correction" }), `${step.label}: the Organizer has no way out on the banner`).toBeVisible();
      // B19: the plain line under the button, the dialog's own words.
      await expect(banner.getByText(PLAIN_LINE, { exact: true }), `${step.label}: no plain line under the button`).toBeVisible();
      // B20: focus moved to the banner, and it is in view — the button is where the press ended.
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.id ?? ""), { message: `${step.label}: focus did not move to the banner`, timeout: 20_000 })
        .toBe("scope-lock-banner");
      await expect(banner, `${step.label}: the banner is not in view after the refusal`).toBeInViewport();
      // B177-f2: on a smooth page the banner's top was at the top of the screen the instant the move returned (not "auto").
      const moved = await theBannersMoves(page);
      await restoreReducedMotion(page);
      bannerMovesChecked += moved.needed;
      expect(moved.landed, `${step.label}: the banner's move was an animation: its top had not arrived when the call returned`).toBe(moved.needed);
      expect(await step.stored(), `${step.label}: written while locked`).toEqual(before);
      expect(await oldFlag(), `${step.label}: the old flag changed`).toBe(true);
    };
    let bannerMovesChecked = 0; // B177-f2 CONTROL: moves that had something to scroll, across the whole walk
    const PLAIN_LINE = "Opens one part for changes, with your reason on record.";
    const entriesPress = {
      label: "Entries · Save entry terms",
      path: "/registration",
      scope: "field",
      heading: /^Entries$/,
      said: LIVE("change the entry terms"),
      stored: async () => (await prisma.event.findUniqueOrThrow({ where: { id: ev.id } })).capacity,
      press: async (p: Page) => {
        await p.getByLabel("Places in the field (players)").fill("77");
        await p.getByRole("button", { name: "Save entry terms" }).click();
      },
    };

    await pressedAfterTheLock({
      label: "Event details · Save",
      path: "/event",
      scope: "details",
      heading: /^Event details$/,
      said: LIVE("change the tournament’s details"),
      stored: async () => (await prisma.event.findUniqueOrThrow({ where: { id: ev.id } })).name,
      press: async (p) => {
        await p.getByLabel(/^Tournament name/).first().fill(`${event.name} zz`);
        await p.getByRole("button", { name: /^Save/ }).first().click();
      },
    });

    await pressedAfterTheLock(entriesPress);

    /**
     * RENAME IS A MANUAL-RULE CONTROL. The Flights screen draws its flight board, with a
     * Rename on each flight, only under the Manual formation rule; under any other rule
     * the flights are the rule's and are shown as cards (round G569-3 waited six minutes
     * for a button the seeded medal, on Balanced skills, never draws). So this file's copy
     * of the medal is put on Manual for this step, and back in `finally`.
     */
    await prisma.event.update({ where: { id: ev.id }, data: { formationRule: "manual" } });
    await pressedAfterTheLock({
      label: `Flights · Rename ${flightLabel}`,
      path: "/grouping",
      scope: "flights",
      heading: /^Flights$/,
      said: LIVE("rename a flight"),
      stored: async () => (await prisma.group.findUniqueOrThrow({ where: { id: flight.id } })).name,
      press: async (p) => {
        await p.getByRole("button", { name: `Rename ${flightLabel}` }).click();
        const box = p.getByRole("textbox", { name: `Rename ${flightLabel}` });
        await box.fill("Handicap");
        await box.press("Enter");
      },
    });

    /**
     * THE ROUNDS' PRESS IS THE CUT. Deleting an empty round was this press until J12 PR 7b, which
     * judges a delete — and since 8 Nov a round's holes — by what it would invalidate (an undrawn round
     * goes on one press, launched or not: `round-changes-after-scores.spec.ts`). So the press here is
     * one the launch lock still holds: "Cut the field for <the added round>", on the card of the
     * seeded round before it (the stroke cut is drawn there, on the round it is made out of).
     */
    const round2 = added;
    const lastLabel = `Round ${seeded.length}`;
    const cutOn = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: round2.id } })).cutEnabled;
    const cutTheField = async (p: Page) => {
      const card = p.locator("main .card", { has: p.locator("button", { hasText: lastLabel }) }).first();
      const box = card.getByRole("checkbox", { name: `Cut the field for ${addedLabel}` });
      if (!(await box.isVisible().catch(() => false))) await card.locator("button", { hasText: lastLabel }).first().click();
      await box.click();
    };
    expect(added.cutEnabled, "the added round already has a cut").toBe(false);
    await pressedAfterTheLock({
      label: `Rounds & formats · ${lastLabel} · Cut the field for ${addedLabel}`,
      path: "/stages",
      scope: "rounds",
      heading: /^Rounds & formats$/,
      said: LIVE("change the cut"),
      stored: cutOn,
      press: cutTheField,
    });

    // ── THE COMMITTEE CORRECTION, pressed on Rounds & formats' banner (TD Q2) ──
    await open("/stages");
    const banner = page.getByRole("region", { name: "Locked" });
    await expect(banner).toContainText("Rounds");
    await makeCommitteeCorrection(page);
    const row = await prisma.event.findUniqueOrThrow({ where: { id: ev.id } });
    expect(row.correctionScope, "the correction opened the wrong scope").toBe("rounds");
    expect(row.correctionReason).toBe(CORRECTION_REASON);
    expect(row.correctionUntil!.getTime(), "the correction has no end").toBeGreaterThan(Date.now());
    await expect(page.getByText(/Open for a correction by .*: ‘zz spec: correcting a setup mistake’/), "the banner does not say who opened it and why").toBeVisible({ timeout: 20_000 });
    expect(
      (await prisma.auditLog.findMany({ where: { eventId: ev.id, action: "committee-correction" } })).map((l) => l.detail),
      "the record has no line for the correction",
    ).toEqual([expect.stringContaining(`opened rounds for a correction: ${CORRECTION_REASON}`)]);
    // The same control now works — the cut into the added round is set on one press.
    expect(await cutOn()).toBe(false);
    await cutTheField(page);
    await expect.poll(cutOn, { message: "the correction did not open the rounds" }).toBe(true);
    // Done closes it, on the record.
    await page.getByRole("button", { name: "Done" }).click();
    await expect.poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: ev.id } })).correctionScope, { message: "Done did not close the correction" }).toBeNull();
    await expect(page.getByRole("region", { name: "Locked" }), "the rounds did not lock again after Done").toContainText("Locked because the tournament is live.", { timeout: 20_000 });
    expect(await prisma.auditLog.count({ where: { eventId: ev.id, action: "committee-correction" } })).toBe(2);

    // The dashboard of a tournament that held the old unlock: the correction with its plain line,
    // never the retired buttons — no "Lock setup again", no "unlocked as a whole" note (9b).
    await open("/dashboard");
    await expect(page.getByRole("button", { name: "Make a committee correction" })).toBeVisible();
    await expect(page.getByText(PLAIN_LINE, { exact: true }).first(), "no plain line under the dashboard's button").toBeVisible();
    await expect(page.getByRole("button", { name: /Unlock configuration|Unlock setup|Lock setup again/ })).toHaveCount(0);
    await expect(page.getByText(/unlocked as a whole/), "the retired note is still drawn").toHaveCount(0);

    /**
     * THE CUP'S TEAMS (PR L). The seeded cup is its own tournament, live, with two teams: Save name on the first one is
     * pressed on a screen drawn while the `cup` scope was open and refused after it locked. The Team cup screen also asks
     * the rounds (points to win, the holder), so it is drawn with that line locked all along: what must be absent while
     * the cup is open is the cup's own line.
     */
    const cupEv = club.events.find((e) => e.slug === "cup")!;
    const cupTeams = await prisma.group.findMany({ where: { eventId: cupEv.id, stageId: null, isCarrier: false }, orderBy: { position: "asc" } });
    expect(cupTeams.length, "the seeded cup does not have two teams").toBe(2);
    const cupTeam = cupTeams[0];
    expect((await prisma.event.findUniqueOrThrow({ where: { id: cupEv.id } })).status, "the seeded cup is not published").toBe("live");
    await context.addCookies([{ name: "ng_active_event", value: sign(cupEv.id), url: baseURL! }]);
    await pressedAfterTheLock({
      label: `Team cup · Save name on ${cupTeam.name}`,
      path: "/cup",
      scope: "cup",
      eventId: cupEv.id,
      drawnWithout: /Cup teams · Locked because/,
      heading: /^Team cup$/,
      said: LIVE("change the cup’s teams"),
      stored: async () => (await prisma.group.findUniqueOrThrow({ where: { id: cupTeam.id } })).name,
      press: async (p) => {
        const card = p.getByRole("group", { name: `Team ${cupTeam.name}` });
        await card.getByLabel("Team name").fill(`${cupTeam.name} zz`);
        await card.getByRole("button", { name: "Save name" }).click();
      },
    });
    await expect(page.getByRole("region", { name: "Locked" }), "the cup's teams line is not on the banner").toContainText("Cup teams · Locked because the tournament is live.");
    await context.addCookies([{ name: "ng_active_event", value: sign(ev.id), url: baseURL! }]);

    /**
     * MONEY (PR L; Ajay, 19 Nov): nothing locks at launch; at COMPLETION what was offered locks and Reopen is the way
     * out. Prizes & payouts is drawn while the medal is live (open), the tournament is completed "in another tab", and
     * Add on a prize is refused in the money scope's words, with Reopen as a link (a correction cannot open it), nothing
     * written, the screen still there and caught up. Then awarding a prize — the ledger — still works on the
     * completed tournament, and the status is put back.
     */
    const prizeName = "zz-pr-l prize";
    const prizeCount = () => prisma.prize.count({ where: { eventId: ev.id } });
    try {
      await open("/prizes");
      await expect(page.getByRole("region", { name: "Locked" }), "Prizes & payouts was drawn locked while the tournament is live").toHaveCount(0);
      const prizesBefore = await prizeCount();
      await prisma.event.update({ where: { id: ev.id }, data: { status: "completed" } });
      await page.getByLabel("Category", { exact: true }).fill(prizeName);
      await page.getByRole("button", { name: "Add", exact: true }).click();
      const said = page.getByText("Locked because the tournament is completed. Reopen it on the dashboard to change the prizes.").first();
      await expect(said, "Money · Add a prize: the refusal was not said").toBeVisible({ timeout: 20_000 });
      await expect(said, "Money · Add a prize: the refusal was said off screen").toBeInViewport();
      expect(await inViewOnceTheLockIsDrawn(said), "Money · Add a prize: the refusal is neither in view nor ended at the Locked banner once it is drawn").toMatch(RIGHT_ENDS);
      await expect(page.getByRole("heading", { level: 1, name: /^Prizes & side games$/ }), "Money · the screen was replaced by an error page").toBeVisible();
      const moneyBanner = page.getByRole("region", { name: "Locked" });
      await expect(moneyBanner, "Money · the screen did not catch up with the lock").toContainText(/Prizes and games offered · Locked because the tournament is completed\./, { timeout: 20_000 });
      await expect(moneyBanner.getByRole("link", { name: "Reopen it on the dashboard" }), "Money · Reopen is not offered on the banner").toBeVisible();
      await expect(moneyBanner.getByRole("button", { name: "Make a committee correction" }), "Money · a committee correction is offered for a lock it cannot open").toHaveCount(0);
      expect(await prizeCount(), "Money · a prize was written while locked").toBe(prizesBefore);
      // The ledger is not behind it: a prize on a completed tournament can still be awarded. The seeded medal holds no prize,
      // so this file's own is made and awarded by the organizer's own press, then removed with the fixture.
      const made = await prisma.prize.create({ data: { eventId: ev.id, position: 99, category: prizeName, amount: 0 } });
      await open("/prizes");
      const winner = (await prisma.player.findFirstOrThrow({ where: { eventId: ev.id, status: "confirmed" }, orderBy: { name: "asc" } })).id;
      await live(page.getByLabel(`Winner of ${prizeName}`).locator("visible=true"));
      await page.getByLabel(`Winner of ${prizeName}`).locator("visible=true").selectOption(winner);
      await expect
        .poll(async () => (await prisma.prize.findUniqueOrThrow({ where: { id: made.id } })).winnerId, { message: "Money · awarding a prize was refused on a completed tournament" })
        .toBe(winner);
    } finally {
      await prisma.prize.deleteMany({ where: { eventId: ev.id, category: prizeName } });
      await prisma.event.update({ where: { id: ev.id }, data: { status: "live" } });
    }

    // ── ON A PHONE (375 × 812): the field's press again, and the way out one press away ──
    await page.setViewportSize({ width: 375, height: 812 });
    await pressedAfterTheLock(entriesPress);
    const button = page.getByRole("region", { name: "Locked" }).getByRole("button", { name: "Make a committee correction" });
    const box = await button.boundingBox();
    expectAtLeastPx(box?.height ?? 0, 48, "the banner's button is under 48 px high on a phone");
    await button.click();
    const dialog = page.getByRole("dialog", { name: "Make a committee correction" });
    await expect(dialog.getByLabel("Open which part"), "the dialog did not open on the refused part").toHaveValue("field");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);

    expect(bannerMovesChecked, "CONTROL: no banner move on this walk had anything to scroll, so the smooth-page probe proved nothing").toBeGreaterThan(0);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await prisma.$executeRawUnsafe(`UPDATE "Event" SET "configUnlocked" = false WHERE id = $1`, ev.id);
    await prisma.event.update({ where: { id: ev.id }, data: { formationRule: event.formationRule } });
    await closed();
    const cupRow = club.events.find((e) => e.slug === "cup");
    if (cupRow) {
      await closed(cupRow.id);
      await prisma.auditLog.deleteMany({ where: { eventId: cupRow.id, action: "committee-correction" } });
    }
    await prisma.auditLog.deleteMany({ where: { eventId: ev.id, action: "committee-correction" } });
  }
});

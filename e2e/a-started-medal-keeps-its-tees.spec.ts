import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, centre, CARD_PARS, type Club } from "./rounds-fixture";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { openDisclosure } from "./console";
import { EventScreen } from "./console/event";
import { faceDrawn } from "./console/which";
import { pressRadio } from "./press-radio";

/**
 * THE TOURNAMENT'S TEES CHANGED WHILE A MEDAL IS UNDER WAY (N6f, the Golf Product Lead, 22 Dec 2026): the press is TAKEN,
 * the new set is for the rounds not yet started, and the round that has started keeps the tees it started with for the
 * whole field. The organizer reads what the press did, in the ruled words:
 *
 *     "Saved: Blue from Round 2. Round 1 keeps White, because it has started."
 *
 * Before this the server took the press (#1892) but Event details still drew Played from shut after a medal's first
 * card, with the tee policy, so nobody could make it. The two are separate doors now: Played from is open; who may play
 * other tees stays shut with the rounds rule's sentence (`saveTournamentSettings` still refuses it).
 *
 * Walked as the Organizer (the club's owner), at 320px (the `small-phone` project) and at a desk (`desktop`):
 *
 *   a LIVE medal of two rounds at one course, White (pos 0) and Blue (pos 1), the tournament on White, 100%;
 *   Round 1 has one card in (the first player's), the second player still out; Round 2 has none
 *
 *     Score entry · Round 2   → CONTROL before: both on White, 16 and 8
 *     Event details, new look → the Tees row reads "A round that has started keeps its tees", and the page nowhere reads
 *                               the retired "Open until the first score" (the Golf Product Lead, 23 Dec)
 *     Event details           → Who may play other tees shut, the reason under it; Played from OPEN
 *                               Blue chosen, Save settings → the ruled answer, nothing refused, nothing sideways
 *     Score entry · Round 1   → still 16 and 8, off the White it keeps (never 21 and 12 off Blue)
 *     Score entry · Round 2   → 21 and 12, off Blue
 *     Event details, reloaded → Blue is what Played from shows; the policy is still shut
 *
 * By hand, Rules of Handicapping 6.1a, the card's par read from the fixture (71), 100%, rounded once (.5 up):
 *   15.2  White 70.1 / 125: 15.2 x 125 = 1900.0; / 113 = 16.814; - 0.9 = 15.914 -> 16
 *         Blue  73.5 / 139: 15.2 x 139 = 2112.8; / 113 = 18.697; + 2.5 = 21.197 -> 21
 *    8.1  White: 8.1 x 125 = 1012.5; / 113 = 8.960; - 0.9 = 8.060 -> 8
 *         Blue:  8.1 x 139 = 1125.9; / 113 = 9.964; + 2.5 = 12.464 -> 12
 * No figure is within 0.05 of a half. The spec works them again below in whole numbers, sharing nothing with the app.
 *
 * Round 1's card is written straight to the database and nothing is frozen, so Score entry works Round 1's figures off the
 * tees the round has NOW: what the press must not move. (Once the round is frozen the frozen figures stand whatever the
 * tees; that half, and a player let in after the press, are held on real rows by
 * `matches-still-to-play-keep-their-rounds-tees.audit.test.ts`, N6f-N6i.)
 *
 * WHAT IT CANNOT SEE: a flight's or one player's tees in a round under way (still shut, `tees-shut-once-frozen.spec.ts`).
 *
 * Own zz-marked club (`zz-startedmedal-<project>`), invented names, `@example.invalid`, dropped in `afterAll`. Service
 * workers blocked (a save spec's rule on WebKit). Memory: one context and one page at a time, about 150 MB.
 */

const WALKED = ["desktop", "small-phone"];
let club: Club;
const markFor = (project: string) => `zz-startedmedal-${project}`;

const SAID = "Saved: Blue from Round 2. Round 1 keeps White, because it has started.";
const FROZEN = "Round 1’s handicaps were frozen off its tees at its first card. Clear Round 1’s scores on Score entry first.";
/** The Tees row's words while Played from is open on a published event, and the promise they replace (23 Dec). */
const KEEPS = "A round that has started keeps its tees";
const RETIRED = "Open until the first score";
/** A stroke index to go with the fixture's pars: invented, every hole once. */
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const WHITE = { rating: 70.1, slope: 125 };
const BLUE = { rating: 73.5, slope: 139 };
const INDEX = [15.2, 8.1];

/** Index x Slope / 113 + (CR - par), rounded once, .5 up: in tenths and whole numbers, so no float decides a half. */
const byTheRule = (index: number, t: { rating: number; slope: number }, par: number) => {
  const indexTenths = Math.round(index * 10);
  const ratingTenths = Math.round(t.rating * 10);
  return Math.floor((2 * (indexTenths * t.slope + (ratingTenths - par * 10) * 113) + 1130) / 2260);
};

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

/** What Score entry's player picker says each player plays off in one round: "Name (Index 15.2 · plays off 16)". */
async function playsOffOn(page: Page, stageId: string, names: readonly string[]): Promise<number[]> {
  await page.goto(`/entry?round=${stageId}&bust=${Date.now()}`);
  await expect(page.locator("main h1")).toBeVisible();
  const options = page.locator(`select[id="${stageId}-entry-player"] option`);
  await expect(options, "Score entry draws no player picker for this round").toHaveCount(names.length, { timeout: 20_000 });
  const texts: string[] = [];
  for (let i = 0; i < names.length; i++) texts.push(((await options.nth(i).textContent()) ?? "").trim());
  return names.map((name) => {
    const line = texts.find((t) => t.startsWith(`${name} (`));
    expect(line, `Score entry does not list ${name}: ${texts.join(" | ")}`).toBeTruthy();
    const figure = /plays off (\d+)\)$/.exec(line!);
    expect(figure, `Score entry does not say what ${name} plays off: "${line}"`).not.toBeNull();
    return Number(figure![1]);
  });
}

test("the tournament's tees changed while a medal is under way: taken, the ruled answer said, the started round keeps its tees and its strokes", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at 320px and at a desk");
  test.setTimeout(180_000);

  // ── the fixture, read back rather than assumed ──────────────────────────
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: `${club.mark} Hollins Moss`,
      pars: JSON.stringify(CARD_PARS),
      yards: JSON.stringify(CARD_PARS.map((p) => p * 100)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  const par = CARD_PARS.reduce((a, b) => a + b, 0);
  const set = (name: string, t: { rating: number; slope: number }, position: number) =>
    prisma.tee.create({ data: { courseId: course.id, name, courseRating: t.rating, slopeRating: t.slope, par, position, gender: "any" } });
  const white = await set("White", WHITE, 0);
  const blue = await set("Blue", BLUE, 1);
  const made = await makeEvent(club, "Spring Medal", {
    status: "live",
    stages: [{}, {}],
    players: 2,
    event: { courseId: course.id, defaultTeeId: white.id, course: course.name },
  });
  await prisma.eventCourse.create({ data: { eventId: made.event.id, courseId: course.id } });
  const [r1, r2] = made.stages;
  await prisma.stage.updateMany({ where: { eventId: made.event.id }, data: { handicapAllowance: 100 } });
  for (const [i, p] of made.players.entries()) await prisma.player.update({ where: { id: p.id }, data: { handicap: INDEX[i] } });
  const [first, second] = made.players;
  await returnCard(made.event.id, r1.id, first.id);

  const tees = await prisma.tee.findMany({ where: { courseId: course.id }, orderBy: { position: "asc" } });
  expect(tees.map((t) => [t.name, t.courseRating, t.slopeRating, t.par]), "the fixture's tees").toEqual([
    ["White", 70.1, 125, par],
    ["Blue", 73.5, 139, par],
  ]);
  expect(par, "the card's par").toBe(71);
  const ev = await prisma.event.findUniqueOrThrow({ where: { id: made.event.id } });
  expect([ev.status, ev.defaultTeeId, ev.teePolicy], "the fixture's tournament").toEqual(["live", white.id, "own"]);
  const stages = await prisma.stage.findMany({ where: { eventId: made.event.id }, orderBy: { position: "asc" } });
  expect(stages.map((s) => [s.handicapAllowance, s.teeId, s.scoringBasis]), "the fixture's rounds").toEqual([
    [100, null, "net"],
    [100, null, "net"],
  ]);
  const field = await prisma.player.findMany({ where: { eventId: made.event.id }, orderBy: { seed: "asc" } });
  expect(field.map((p) => [p.handicap, p.teeId, p.gender, p.status]), "the fixture's field").toEqual([
    [15.2, null, "", "confirmed"],
    [8.1, null, "", "confirmed"],
  ]);
  expect([await prisma.scorecard.count({ where: { stageId: r1.id } }), await prisma.scorecard.count({ where: { stageId: r2.id } })], "cards in Round 1 and Round 2").toEqual([1, 0]);

  const names = [first.name, second.name];
  const offWhite = INDEX.map((i) => byTheRule(i, WHITE, par));
  const offBlue = INDEX.map((i) => byTheRule(i, BLUE, par));
  // CONTROL on the figures: worked by hand above; and the two sets give different strokes, so the wrong tees are seen.
  expect([offWhite, offBlue], "the figures worked by hand").toEqual([[16, 8], [21, 12]]);

  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    watchPageErrors(page, errors, "organizer");
    await signIn(context, baseURL!, club, made.event.id);

    // CONTROL before the press: Round 2 is on White too.
    expect(await playsOffOn(page, r2.id, names), "Round 2 before the press").toEqual(offWhite);

    // ── Event details in the new look, after Round 1's first card: the Tees row says what stays true ──
    const screen = new EventScreen(page);
    await screen.open();
    await expect(screen.row("tees"), "the Tees row does not say that a round that has started keeps its tees").toContainText(KEEPS);
    await expect(page.locator("body"), "the page still promises the tees are open until the first score").not.toContainText(RETIRED);

    // ── Event details: the policy shut, Played from open ────────────────
    await page.goto(`/event?bust=${Date.now()}`);
    const box = page.locator("#default-tee");
    const face = await faceDrawn(page, "event", "Event details", { old: box, new: screen.root() });
    const policy = page.getByRole("group", { name: "Who may play other tees" }).getByRole("radio");
    /** The new look: who may play other tees is a fixed line with no Change, its reason once under the card, and the tees line is open. */
    const policyLineShut = async (when: string) => {
      await screen.ready();
      await openDisclosure(screen.customise());
      await expect(screen.row("other-tees"), `who may play other tees is not fixed ${when}`).toHaveAttribute("data-row-state", "locked");
      await expect(screen.changePress("other-tees"), `who may play other tees may be changed ${when}`).toHaveCount(0);
      await expect(screen.lockNotes().filter({ hasText: FROZEN }), "the shut policy does not say why").toHaveCount(1);
    };
    if (face === "new") {
      await policyLineShut("after Round 1's first card");
      await expect(screen.changePress("tees"), "the event's tees are shut, though Round 1 keeps its own (N6f)").toBeEnabled();
      await screen.change("tees");
      await pressRadio(screen.tee("Blue"));
      await expect(screen.save("tees")).toBeEnabled();
      await screen.save("tees").click();
    } else {
      await expect(box, "Event details draws no Played from").toHaveCount(1, { timeout: 30_000 });
      await expect(policy, "who may play other tees does not draw its three choices").toHaveCount(3);
      for (let i = 0; i < 3; i++) await expect(policy.nth(i), `who may play other tees: choice ${i + 1} is offered after Round 1's first card`).toBeDisabled();
      await expect(page.getByTestId("default-tee-door"), "the shut policy does not say why").toContainText(FROZEN);

      await centre(box);
      await expect(box, "Played from is shut, though Round 1 keeps its tees (N6f)").toBeEnabled();
      await expect(page.getByTestId("played-from-door"), "Played from says a reason it does not have").toHaveCount(0);
      await live(box);
      await box.selectOption(blue.id);
      const save = page.getByRole("button", { name: /^Save settings/ }).first();
      await centre(save);
      await expect(save).toBeEnabled();
      await save.click();
    }
    await expect
      .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: made.event.id } })).defaultTeeId, { timeout: 20_000, message: "Played from was not stored" })
      .toBe(blue.id);
    const said = page.getByRole("status").filter({ hasText: "Saved: Blue" });
    await expect(said, "the press does not say what it did, in the ruled words").toHaveText(face === "new" ? `Tees saved for this event. ${SAID}` : SAID, { timeout: 20_000 });
    await centre(said);
    await expect(said, "the answer is not on the screen").toBeInViewport();
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ hasText: /frozen off its tees|Couldn/ }), "the press was refused").toHaveCount(0);
    if (face === "new") await expect(screen.refusal(), "the press was refused").toHaveCount(0);
    expect(await pageSidewaysPx(page), "the answer pushes the page sideways").toBeLessThanOrEqual(0);

    // What was stored: Round 1 kept on White, Round 2 left to follow the tournament, the policy unmoved.
    const after = await prisma.stage.findMany({ where: { eventId: made.event.id }, orderBy: { position: "asc" }, select: { teeId: true } });
    expect(after.map((s) => s.teeId), "Round 1 was not kept on White, or Round 2 was given tees of its own").toEqual([white.id, null]);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: made.event.id } })).teePolicy, "the policy moved").toBe("own");

    // ── the strokes shown ───────────────────────────────────────────────
    expect(await playsOffOn(page, r1.id, names), `Round 1 moved off the White it started on (off Blue it would be ${offBlue.join(" and ")})`).toEqual(offWhite);
    expect(await playsOffOn(page, r2.id, names), "Round 2, not started, did not take Blue").toEqual(offBlue);

    // ── a fresh load: Blue is what the box shows, the policy still shut ─
    await page.goto(`/event?bust=${Date.now()}`);
    if ((await faceDrawn(page, "event", "Event details, loaded again", { old: box, new: screen.root() })) === "new") {
      await policyLineShut("after the press");
      await screen.change("tees");
      await expect(screen.tee("Blue"), "the tees line does not show what was stored").toBeChecked();
    } else {
      await expect(box).toHaveCount(1, { timeout: 30_000 });
      await expect(box, "Played from does not show what was stored").toHaveValue(blue.id);
      await expect(box).toBeEnabled();
      await expect(policy.first(), "who may play other tees opened after the press").toBeDisabled();
    }

    expect(errors, "the page threw").toEqual([]);
  } finally {
    await context.close();
  }
});

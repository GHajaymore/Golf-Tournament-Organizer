import { randomBytes } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, CARD_PARS, type Club } from "./rounds-fixture";
import { RoundsScreen } from "./console/rounds";
import { pressRadio } from "./press-radio";
import { openDisclosure } from "./console/index";

/**
 * PICTURES OF ROUNDS & FORMATS FOR THE SIGN-OFF (RD-08, 14 Dec 2026). Never merged.
 * Each is the whole page (full page: the window where the page is shorter); each is a fresh load at its size. The club, its events and
 * its players carry invented names; the mark stays in ids and addresses, and a picture with "zz-" on it is refused.
 *
 * Five events of one club: a one-round medal, a three-week league, a cup of three sessions, a medal over two days that is published with
 * its cards in (the cut and the rounds' words), and a one-round medal with a card in.
 */
const SIZES = [[393, 852], [1280, 900]] as const;
const D1 = "2027-05-15";
const D2 = "2027-05-16";
const WEEKS = ["2027-05-15", "2027-05-22", "2027-05-29"];

const base = (name: string, startOn: string, endOn: string) => ({
  name,
  course: "Larchmere Links",
  city: "Invented Bay",
  startOn,
  endOn,
  dates: startOn === endOn ? "May 15, 2027" : "May 15 to 16, 2027",
  shareToken: `larchmere-${randomBytes(6).toString("hex")}`,
});

/** The club's events, each by name. */
async function makeAll(club: Club, ground: string) {
  await prisma.organization.update({ where: { id: club.orgId }, data: { name: "Larchmere Golf Club", themeAppearance: ground } });
  // One course with rated tees, so a net round reads clean and no "no tees" notice stands on the card.
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: "Larchmere Links",
      city: "Invented Bay",
      pars: JSON.stringify(CARD_PARS),
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      yards: JSON.stringify(new Array(18).fill(390)),
    },
  });
  await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 71.2, slopeRating: 125, par: CARD_PARS.reduce((a, b) => a + b, 0) } });
  const withCourse = async (made: { event: { id: string } }) => {
    await prisma.eventCourse.create({ data: { eventId: made.event.id, courseId: course.id } });
    await prisma.stage.updateMany({ where: { eventId: made.event.id }, data: { courseId: course.id } });
    return made;
  };
  const medal = await makeEvent(club, "Spring Medal", { stages: [{ playedOn: D1 }], players: 8, event: base("Spring Medal", D1, D1) });
  const league = await makeEvent(club, "Tuesday League", {
    stages: WEEKS.map((playedOn) => ({ playedOn })),
    players: 8,
    event: { ...base("Tuesday League", WEEKS[0], WEEKS[2]), playKind: "league", dates: "Spring league" },
  });
  const cup = await makeEvent(club, "Larchmere Cup", {
    stages: [1, 2, 3].map(() => ({ type: "Team Session", format: "Match Play", scoringBasis: "net" })),
    players: 8,
    flights: 2,
    event: { ...base("Larchmere Cup", D1, D2), format: "match" },
  });
  const locked = await makeEvent(club, "Two Day Medal", { stages: [{ playedOn: D1 }, { playedOn: D2 }], players: 8, event: base("Two Day Medal", D1, D2) });
  await prisma.event.update({ where: { id: locked.event.id }, data: { status: "live", launchedAt: new Date() } });
  for (const s of locked.stages) await returnCard(locked.event.id, s.id, locked.players[0].id);
  const scored = await makeEvent(club, "Saturday Medal", { stages: [{ playedOn: D1 }], players: 8, status: "live", event: { ...base("Saturday Medal", D1, D1), launchedAt: new Date() } });
  await returnCard(scored.event.id, scored.stages[0].id, scored.players[0].id);
  for (const made of [medal, league, cup, locked, scored]) await withCourse(made);
  return { medal, league, cup, locked, scored };
}

/** The window as it is: nothing a person could not read may carry the fixture's mark. */
async function shoot(page: Page, testInfo: { outputPath: (n: string) => string }, name: string, ground: string) {
  await page.waitForTimeout(500);
  const read = await page.evaluate(() => document.body.innerText + [...document.querySelectorAll<HTMLInputElement>("input, textarea, select")].map((i) => ` ${i.value}`).join(""));
  expect(read, "the fixture's mark can be read in the picture").not.toMatch(/zz-/i);
  const w = page.viewportSize()!.width;
  // The window, as a person sees it (the dock and foot stand where they stand), and the whole page, which a fixed bar may cross.
  await page.screenshot({ path: testInfo.outputPath(`${name}-${w}-${ground}-window.png`) });
  await page.screenshot({ path: testInfo.outputPath(`${name}-${w}-${ground}-fullpage.png`), fullPage: true });
}

/** One event's card opened afresh at a size. */
async function openAt(page: Page, context: Parameters<typeof signIn>[0], baseURL: string, club: Club, eventId: string, w: number, h: number) {
  await signIn(context, baseURL, club, eventId);
  await page.setViewportSize({ width: w, height: h });
  await new RoundsScreen(page).open();
}

for (const ground of ["light", "dark"]) {
  const light = ground === "light";
  for (const [w, h] of SIZES) {
    test(`pictures: rounds ${w} ${ground}`, async ({ page, context, baseURL }, testInfo) => {
      test.setTimeout(480_000);
      const mark = `zz-pic8a-${w}-${ground}`;
      const club = await makeClub(mark);
      try {
        const e = await makeAll(club, ground);
        const screen = new RoundsScreen(page);

        // A ONE-ROUND MEDAL: at rest, Customize open, and one line open and being changed.
        await openAt(page, context, baseURL!, club, e.medal.event.id, w, h);
        await expect(screen.row("allowance")).toBeVisible();
        await shoot(page, testInfo, "1-medal-at-rest", ground);
        await openCustomize(screen);
        await shoot(page, testInfo, "2-medal-customize-open", ground);
        await openAt(page, context, baseURL!, club, e.medal.event.id, w, h);
        const editor = await screen.change("allowance");
        await pressRadio(editor.getByRole("radio", { name: /^100%/ }));
        await shoot(page, testInfo, "3-medal-allowance-being-changed", ground);
        if (light) {
          await openAt(page, context, baseURL!, club, e.medal.event.id, w, h);
          await screen.change(screen.round("Round 1"));
          await shoot(page, testInfo, "3-medal-round-open", ground);
        }

        // A THREE-WEEK LEAGUE, A CUP OF THREE SESSIONS.
        await openAt(page, context, baseURL!, club, e.league.event.id, w, h);
        await shoot(page, testInfo, "4-league-three-rounds", ground);
        await openAt(page, context, baseURL!, club, e.cup.event.id, w, h);
        await shoot(page, testInfo, "5-cup-sessions", ground);

        // LOCKED: published over two rounds with a card in each, and one round with a card in.
        await openAt(page, context, baseURL!, club, e.locked.event.id, w, h);
        await expect(screen.lockNotes().first()).toBeVisible();
        await shoot(page, testInfo, "6-locked-published-cards-in", ground);
        if (light) {
          const open = await screen.change("allowance");
          await shoot(page, testInfo, "6-locked-allowance-correction-asked", ground);
          await pressRadio(open.getByRole("radio", { name: "Round 1" }));
          await pressRadio(open.getByRole("radio", { name: /^100%/ }));
          await shoot(page, testInfo, "6-locked-allowance-correction", ground);
        }
        await openAt(page, context, baseURL!, club, e.scored.event.id, w, h);
        await shoot(page, testInfo, "7-one-round-card-in", ground);
      } finally {
        await prisma.organization.deleteMany({ where: { id: club.orgId } });
        await dropClub(mark);
      }
    });
  }
}

/** Customize, opened by its own button, and its first line drawn. */
async function openCustomize(screen: RoundsScreen) {
  await openDisclosure(screen.customise());
  await screen.row("who-scores").waitFor({ state: "visible" });
}

/** 320 wide once: the medal at rest, and one line open. */
test("pictures: rounds 320 wide", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const mark = "zz-pic8a-320";
  const club = await makeClub(mark);
  try {
    const e = await makeAll(club, "light");
    const screen = new RoundsScreen(page);
    await openAt(page, context, baseURL!, club, e.medal.event.id, 320, 568);
    await shoot(page, testInfo, "8-small-medal-at-rest", "light");
    await openCustomize(screen);
    await shoot(page, testInfo, "8-small-customize-open", "light");
    await openAt(page, context, baseURL!, club, e.medal.event.id, 320, 568);
    const editor = await screen.change("allowance");
    await pressRadio(editor.getByRole("radio", { name: /^100%/ }));
    await shoot(page, testInfo, "8-small-allowance-being-changed", "light");
  } finally {
    await prisma.organization.deleteMany({ where: { id: club.orgId } });
    await dropClub(mark);
  }
});

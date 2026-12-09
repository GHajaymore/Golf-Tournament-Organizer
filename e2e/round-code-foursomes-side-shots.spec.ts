import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { keepCardOf } from "./keep-on-play";

/**
 * A NET FOURSOMES SAYS WHO GETS A SHOT ON THE HOLE PER SIDE, and a match on its own tees says it off ITS tees
 * (QA gate on #1644 and #1651, 9 Dec 2026: "a finding from reading code becomes a browser test").
 *
 * A foursomes side plays ONE ball. Its playing handicap is 50% of the partners' COMBINED unrounded course
 * handicaps, rounded once, and the higher SIDE receives the difference (Rules of Handicapping, Appendix C).
 * The tap card used to price each partner alone, off the lowest single player, which named the wrong people
 * and dealt the wrong holes. Worked on paper, index x slope / 113 + (rating - par), par 72, decimal:
 *
 *            index   off the Whites 72.3/136   off the Blues 70.1/120
 *   Alder     7.6        9.4469                   6.1708
 *   Birch    12.4       15.2239                  11.2681
 *   Cedar    18.5       22.5655                  17.7460
 *   Damson   23.3       28.3425                  22.8434
 *
 *   Alder & Birch    12.3354 -> 12      8.7195 -> 9
 *   Cedar & Damson   25.4540 -> 25     20.2947 -> 20
 *   difference           13                 11
 *
 * Cedar & Damson receive 13 off the round's Whites (S.I. 1-13) and 11 off the match's own Blues (S.I. 1-11).
 * Rounding each partner first off the Blues would give 12, so the figure 11 can only be the Rules' one.
 * Priced off the bare indexes, with no tees reached at all, it is (7.6 + 12.4) / 2 = 10.0 v (18.5 + 23.3) / 2
 * = 20.9 -> 21, also 11: so the Blues' 11 alone cannot tell the match's tees from none, and the Whites' 13 can.
 *
 *   on the round's Whites     hole 14 (S.I. 12) and hole 9 (S.I. 13): "Shots here" names BOTH Cedar and Damson
 *   no shot to the lower side Alder and Birch are named on no hole at all
 *   after the pair names      hole 5 (S.I. 11): still both partners; hole 14 (S.I. 12) and hole 9 (S.I. 13):
 *   the Blues                 "No shots on this hole" — 11 and not 13
 *
 * THE VENUE PROMPT ITSELF is walked by `course-cards-and-venues.spec.ts` (it needs a league with no fixed
 * course, which a round on the Whites is not). What it STORES is the two columns this spec writes, the match's
 * own `courseId` and `teeId`; the audit file `a-match-on-its-own-tees.audit.test.ts` presses `nameMatchVenue`
 * and reads the same card.
 *
 * Its own club, tournament, session, course with two tees, four invented players and one match, deleted
 * afterwards. WHAT IT CANNOT SEE: the same figures on Score entry's side card and in the stored result
 * (the audit file holds both).
 */

test.describe.configure({ mode: "serial" });

const prisma = new PrismaClient();
const MARK = "zz-foursomes-shots";
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const CODE = "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
const ids = { org: "", event: "", match: "", course: "", blue: "" };

const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 3, 5, 4, 4];
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 14, 18, 2, 12, 16, 4, 10, 6];
/** The hole whose stroke index is `n`, 1-based, as the card names it. */
const holeWithSi = (n: number) => SI.indexOf(n) + 1;

test.beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} society`, kind: "society" } });
  ids.org = org.id;
  const course = await prisma.course.create({
    data: {
      organizationId: org.id,
      name: `${MARK} course`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(PARS.map((p) => p * 100)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  ids.course = course.id;
  // The Whites first by position: the set the round is played from.
  await prisma.tee.create({ data: { courseId: course.id, name: `${MARK} White`, gender: "any", courseRating: 72.3, slopeRating: 136, par: 72, position: 0 } });
  ids.blue = (
    await prisma.tee.create({ data: { courseId: course.id, name: `${MARK} Blue`, gender: "any", courseRating: 70.1, slopeRating: 120, par: 72, position: 1 } })
  ).id;

  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Autumn Cup`,
      status: "live",
      shape: "single",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${CODE}`,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(PARS.map((p) => p * 100)),
      customStrokeIndex: JSON.stringify(SI),
      playerAccess: "code",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
    },
  });
  ids.event = event.id;
  // The course is one of the tournament's venues, linked before the round points at it, as `setStageCourse`,
  // `createMatch` and `nameMatchVenue` all link it. Without the row no tee here is the tournament's
  // (`playedOnBy`), every partner is priced off the bare index, 10 v 21, and the side receives 11, not 13:
  // CI run 48204163642 showed exactly that, "No shots on this hole" on S.I. 12.
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Team Session",
      format: "Foursomes",
      description: "Foursomes, net",
      scoringBasis: "net",
      handicapAllowance: 50,
      holes: 18,
      nine: "full",
      courseId: course.id,
      accessCode: CODE,
      lineupPublished: true,
    },
  });
  const [reds, greens] = await Promise.all(
    ["Reds", "Greens"].map((name, position) => prisma.group.create({ data: { eventId: event.id, name, position } })),
  );
  const carrier = await prisma.group.create({
    data: { eventId: event.id, name: "Foursomes — cup session", position: 2, stageId: stage.id, isCarrier: true },
  });
  const person = (name: string, groupId: string, i: number, handicap: number) =>
    prisma.player.create({
      data: {
        eventId: event.id,
        groupId,
        name,
        email: `${MARK}-${i}@example.invalid`,
        status: "confirmed",
        seed: i + 1,
        handicap,
        handicapType: "18",
        handicapSource: "manual",
      },
    });
  // Four invented players who share a first name, so the line names them in full.
  const alder = await person("Zz Alder", reds.id, 0, 7.6);
  const birch = await person("Zz Birch", reds.id, 1, 12.4);
  const cedar = await person("Zz Cedar", greens.id, 2, 18.5);
  const damson = await person("Zz Damson", greens.id, 3, 23.3);
  const side = (name: string, flight: string, players: string[]) =>
    prisma.team.create({
      data: {
        eventId: event.id,
        stageId: stage.id,
        name,
        clubGroupId: flight,
        members: { create: players.map((playerId, position) => ({ playerId, position })) },
      },
    });
  const sa = await side("Zz Alder & Zz Birch", reds.id, [alder.id, birch.id]);
  const sb = await side("Zz Cedar & Zz Damson", greens.id, [cedar.id, damson.id]);
  ids.match = (
    await prisma.match.create({
      data: {
        eventId: event.id,
        stageId: stage.id,
        groupId: carrier.id,
        round: 1,
        playerAId: "",
        playerBId: "",
        teamAId: sa.id,
        teamBId: sb.id,
        holes: JSON.stringify(new Array(18).fill(null)),
        nine: "full",
        courseId: course.id,
      },
    })
  ).id;
});

test.afterAll(async () => {
  try {
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.course) await prisma.course.deleteMany({ where: { id: ids.course } });
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
  } finally {
    await prisma.$disconnect();
  }
});

/** The code, then the match this player is in, confirmed once, as a scorer does. */
async function enter(page: import("@playwright/test").Page, name: string) {
  await page.goto("/play");
  await expect(page.getByLabel("Your code")).toBeVisible();
  await page.getByLabel("Your code").fill(CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await keepCardOf(page, name);
}

/** Opens a hole on the card and returns what the card says about the shots there. */
async function shotsAt(page: import("@playwright/test").Page, hole: number) {
  await page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) }).click();
  // Both lines are drawn by the same element; wait for one of them so an unloaded page cannot pass an absence.
  const line = page.getByText(/^Shots here: |^No shots on this hole$/);
  await expect(line, `hole ${hole} does not say who gets a shot`).toBeVisible({ timeout: 20_000 });
  return line;
}

test("off the round's Whites a foursomes side receives 13: both partners of the higher side are named, nobody on the lower", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  try {
    await enter(page, "Zz Birch");
    // Hole 14 is S.I. 12 and hole 9 is S.I. 13: the 12th and 13th shots of a side given 13.
    for (const n of [12, 13]) {
      const line = await shotsAt(page, holeWithSi(n));
      await expect(line, `S.I. ${n}: the higher side's shot is not named`).toHaveText(/^Shots here: /);
      await expect(line).toContainText("Zz Cedar");
      await expect(line).toContainText("Zz Damson");
      await expect(line, `S.I. ${n}: a shot fell on the lower side`).not.toContainText("Zz Alder");
      await expect(line).not.toContainText("Zz Birch");
    }
    // Hardest hole: the same two, and still nobody on the lower side. A hole beyond the 13th gives none.
    const first = await shotsAt(page, holeWithSi(1));
    await expect(first).toContainText("Zz Cedar");
    await expect(first).toContainText("Zz Damson");
    await expect(first).not.toContainText("Zz Alder");
    await expect(first).not.toContainText("Zz Birch");
    await expect(await shotsAt(page, holeWithSi(18)), "S.I. 18 is past the 13th shot").toHaveText("No shots on this hole");
  } finally {
    await ctx.close();
  }
});

test("after the pair names the Blues, the card deals 11, not 13", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  // What the venue prompt stores on a match: the course and the set it was played from.
  await prisma.match.update({ where: { id: ids.match }, data: { courseId: ids.course, teeId: ids.blue } });
  const ctx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  try {
    await enter(page, "Zz Birch");
    // The 11th shot is still dealt, to both partners of the higher side.
    const eleventh = await shotsAt(page, holeWithSi(11));
    await expect(eleventh, "S.I. 11 is the Blues' last shot").toHaveText(/^Shots here: /);
    await expect(eleventh).toContainText("Zz Cedar");
    await expect(eleventh).toContainText("Zz Damson");
    await expect(eleventh).not.toContainText("Zz Alder");
    await expect(eleventh).not.toContainText("Zz Birch");
    // The 12th and 13th went to the round's Whites and to nobody now.
    for (const n of [12, 13]) {
      await expect(await shotsAt(page, holeWithSi(n)), `S.I. ${n}: the card still deals the round's 13`).toHaveText("No shots on this hole");
    }
  } finally {
    await prisma.match.updateMany({ where: { id: ids.match }, data: { teeId: null } });
    await ctx.close();
  }
});

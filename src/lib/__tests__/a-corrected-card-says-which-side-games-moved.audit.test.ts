import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * MONEY THAT MOVES IS ALWAYS SAID (the Golf Product Lead's ruling of 18 Dec 2026, "What to build" 3; placed in K3 by the QA
 * Director, 27 Dec). Test Engineer, 28 Dec 2026, written before the build, on real rows, pressed at the Courses screen's own door.
 *
 * After a course card is corrected and "Re-score" is chosen, every side game on the round that was already SETTLED is compared
 * before and after. Where a share changed, the person who pressed is told how many games and in which tournament, and never
 * which game, which group or which player: a group's game is private. Nothing moved, nothing said. A game still being played
 * is not settled, so it is not said either (final only, never live). It is said whether or not a prize was ever given.
 *
 * BY HAND. Three scratch players, every hole a par 4, one closed round with a second round still to play.
 *   Ann: 4 on every hole and 3 on the 10th.  Ben and Cal: 4 on every hole.
 *   The field's birdie game, $10 a head, everybody in: $30. A birdie game divides by every birdie made.
 *     Card as played:    one birdie, Ann's on the 10th. Ann takes $30: Ann +$20.00, Ben -$10.00, Cal -$10.00.
 *     The 4th corrected to a par 5: every 4 there is a birdie. Ann 2, Ben 1, Cal 1: four shares of $7.50.
 *                        Ann $15.00, Ben $7.50, Cal $7.50: Ann +$5.00, Ben -$2.50, Cal -$2.50.
 *   Group 1's own birdie game (Ann and Ben), $6 a head: $12.
 *     As played: Ann's one birdie takes $12: Ann +$6.00, Ben -$6.00.
 *     Corrected: Ann 2, Ben 1: three shares of $4.00. Ann $8.00, Ben $4.00: Ann +$2.00, Ben -$2.00.
 *   A stroke index swapped between the 1st and the 3rd moves no birdie (a birdie is counted gross against par): nothing moves.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-corrected-card-says-which-side-games-moved.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveClubCourse } = await import("@/app/actions/courses");
const { moneyFor } = await import("@/lib/services/expenses");

const watch = new PrismaClient();
const MARK = "zz-card-games";
const RUN = randomBytes(4).toString("hex");
const FOURS = new Array<number>(18).fill(4);
/** The 4th corrected to a par 5. */
const FIVE_AT_THE_4TH = FOURS.map((p, i) => (i === 3 ? 5 : p));
const INDEX = Array.from({ length: 18 }, (_, i) => i + 1);
/** The 1st and the 3rd change places. */
const INDEX_SWAPPED = INDEX.map((s) => (s === 1 ? 3 : s === 3 ? 1 : s));
const WHO = ["Ann", "Ben", "Cal"] as const;
type Who = (typeof WHO)[number];
let made = 0;
const club = { id: "", email: "", user: "", course: "", courseName: "" };

async function cleanup() {
  const clubs = (await watch.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } })).map((o) => o.id);
  await watch.event.deleteMany({ where: { organizationId: { in: clubs } } });
  await watch.course.deleteMany({ where: { organizationId: { in: clubs } } });
  await watch.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await watch.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

async function aClub() {
  made += 1;
  club.id = (await watch.organization.create({ data: { name: `${MARK} club ${made} ${RUN}`, kind: "club" } })).id;
  club.email = `${MARK}.sec.${made}.${RUN}@example.invalid`;
  club.user = (await watch.user.create({ data: { email: club.email, name: `${MARK} secretary`, password: "x", emailVerifiedAt: new Date() } })).id;
  await watch.organizationMember.create({ data: { organizationId: club.id, userId: club.user, role: "owner" } });
  club.courseName = `${MARK} links ${made} ${RUN}`;
  club.course = (
    await watch.course.create({ data: { organizationId: club.id, name: club.courseName, city: "", pars: JSON.stringify(FOURS), yards: "", strokeIndex: JSON.stringify(INDEX) } })
  ).id;
}

interface Medal {
  eventId: string;
  name: string;
  round: string;
  id: Record<Who, string>;
  email: (w: Who) => string;
}

/**
 * A gross medal at the club's course with all three cards in. `closed`: Round 1 is closed (its games are settled) and Round 2 is
 * still to play. Not closed: Cal has nine holes in, so the round is being played. `groupGame`: Group 1's own game as well.
 */
async function medal(o: { closed: boolean; groupGame?: boolean }): Promise<Medal> {
  await aClub();
  const name = `${MARK} medal ${made} ${RUN}`;
  const { id: eventId } = await watch.event.create({
    data: {
      organizationId: club.id, courseId: club.course, name, status: "live", shape: "series", format: "stroke", moneyMode: "split",
      dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: randomBytes(10).toString("hex"),
    },
  });
  await watch.eventCourse.create({ data: { eventId, courseId: club.course } });
  await watch.account.create({ data: { eventId, email: club.email, name: `${MARK} secretary`, role: "admin" } });
  const groupId = (await watch.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const email = (w: Who) => `${MARK}.${made}.${RUN}.${w}@example.invalid`.toLowerCase();
  const id = {} as Record<Who, string>;
  for (const [i, w] of WHO.entries()) {
    id[w] = (await watch.player.create({ data: { eventId, groupId, name: `${MARK} ${w}`, email: email(w), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
  }
  const teeSheet = JSON.stringify({
    savedAt: "2026-12-01T08:00:00.000Z",
    startType: "tee",
    groups: [
      { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [id.Ann, id.Ben] },
      { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [id.Cal] },
    ],
  });
  const round = (
    await watch.stage.create({
      data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, nine: "full", scoringBasis: "gross", handicapAllowance: 100, teeSheet },
    })
  ).id;
  await watch.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, nine: "full", scoringBasis: "gross", handicapAllowance: 100 } });
  await watch.sideGame.create({ data: { eventId, stageId: round, kind: "birdies", buyInCents: 1000, entryMode: "opt-out", groupKey: "" } });
  if (o.groupGame) await watch.sideGame.create({ data: { eventId, stageId: round, kind: "birdies", buyInCents: 600, entryMode: "opt-out", groupKey: "Group 1" } });
  const cards: Record<Who, (number | null)[]> = {
    Ann: FOURS.map((s, i) => (i === 9 ? 3 : s)),
    Ben: [...FOURS],
    Cal: o.closed ? [...FOURS] : FOURS.map((s, i) => (i < 9 ? s : null)),
  };
  for (const w of WHO) await watch.scorecard.create({ data: { eventId, stageId: round, playerId: id[w], strokes: JSON.stringify(cards[w]) } });
  if (o.closed) await watch.stage.update({ where: { id: round }, data: { closedAt: new Date() } });
  session = { eventId, email: club.email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: club.user, accountId: "" };
  return { eventId, name, round, id, email };
}

const rescore = (card: { pars?: number[]; strokeIndex?: number[] }) =>
  saveClubCourse({ id: club.course, name: club.courseName, city: "", pars: card.pars ?? FOURS, yards: [], strokeIndex: card.strokeIndex ?? INDEX, played: "rescore" });
const games = async (t: Medal) => {
  const out = {} as Record<Who, number>;
  for (const w of WHO) out[w] = (await moneyFor(t.eventId, t.email(w))).gamesCents;
  return out;
};
/** Everything the door answered, as the screen is handed it. */
const said = (answer: unknown) => JSON.stringify(answer);
const record = async (t: Medal) => (await watch.auditLog.findMany({ where: { eventId: t.eventId }, select: { detail: true } })).map((l) => l.detail);
const ONE = (t: Medal) => `1 side game in ${t.name} came out differently. Open its Winners & money to see what is left to pay.`;
const TWO = (t: Medal) => `2 side games in ${t.name} came out differently. Open its Winners & money to see what is left to pay.`;

beforeAll(cleanup);
afterAll(async () => {
  try {
    session = null;
    await cleanup();
  } finally {
    await watch.$disconnect();
  }
});

describe("a par corrected under a closed round with a settled birdie game, and no prize ever given", () => {
  it("the game comes out differently, and the person who pressed is told: one side game, and the tournament by name", async () => {
    const t = await medal({ closed: true });
    expect(await watch.prize.count({ where: { eventId: t.eventId } }), "fixture: no prize was ever given").toBe(0);
    expect(await games(t), "CONTROL: the card as played, worked by hand").toEqual({ Ann: 2000, Ben: -1000, Cal: -1000 });
    const answer = await rescore({ pars: FIVE_AT_THE_4TH });
    expect(answer).toMatchObject({ ok: true });
    expect(await games(t), "the corrected card, worked by hand").toEqual({ Ann: 500, Ben: -250, Cal: -250 });
    expect(said(answer)).toContain(ONE(t));
  });

  it("and it is written on the tournament's record that the game was worked out again", async () => {
    const t = await medal({ closed: true });
    expect(await rescore({ pars: FIVE_AT_THE_4TH })).toMatchObject({ ok: true });
    expect((await record(t)).filter((line) => line.includes("worked out again"))).toHaveLength(1);
  });

  it("two games moved, one of them a group's own: two side games, and never the group or a player by name", async () => {
    const t = await medal({ closed: true, groupGame: true });
    expect(await games(t), "CONTROL: the card as played, worked by hand").toEqual({ Ann: 2600, Ben: -1600, Cal: -1000 });
    const answer = await rescore({ pars: FIVE_AT_THE_4TH });
    expect(answer).toMatchObject({ ok: true });
    expect(await games(t), "the corrected card, worked by hand").toEqual({ Ann: 700, Ben: -450, Cal: -250 });
    expect(said(answer)).toContain(TWO(t));
    expect(said(answer)).not.toContain("Group 1");
    for (const w of WHO) expect(said(answer)).not.toContain(`${MARK} ${w}`);
  });
});

describe("what the same press says nothing about", () => {
  it("CONTROL: a stroke index swapped moves no birdie: the money is as it was, and nothing is said of side games", async () => {
    const t = await medal({ closed: true });
    const answer = await rescore({ strokeIndex: INDEX_SWAPPED });
    expect(answer).toMatchObject({ ok: true });
    expect(await games(t)).toEqual({ Ann: 2000, Ben: -1000, Cal: -1000 });
    expect(said(answer)).not.toContain("came out differently");
    expect((await record(t)).filter((line) => line.includes("worked out again"))).toEqual([]);
  });

  it("CONTROL: the round is still being played (Cal has nine holes in): no money is reported before or after, and nothing is said of side games", async () => {
    const t = await medal({ closed: false });
    expect(await games(t), "final only, never live").toEqual({ Ann: 0, Ben: 0, Cal: 0 });
    const answer = await rescore({ pars: FIVE_AT_THE_4TH });
    expect(answer).toMatchObject({ ok: true });
    expect(await games(t), "final only, never live").toEqual({ Ann: 0, Ben: 0, Cal: 0 });
    expect(said(answer)).not.toContain("came out differently");
    expect((await record(t)).filter((line) => line.includes("worked out again"))).toEqual([]);
  });
});

import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { asShown } from "./as-shown";

/**
 * A PRESS WRITES THE ONE ROW IT NAMES, IN ITS OWN CLUB (24 Dec 2026). Real rows, through the doors the screens press.
 *
 * Two clubs, each with a course, two sets of tees and a won contest with paid stakes; and in the first club's tournament two
 * players with an expense line and a match each. A set of tees, a contest, an expense line and a match are each named to a door by
 * one id. Handed two in the place of one, the door has been told nothing it can act on: it writes nothing, for either club or
 * either player. The page only ever sends one, and each door has its CONTROL: the ordinary press still does what it says, to that
 * row alone.
 *
 *   npx vitest run --config vitest.audit.config.ts a-press-writes-only-the-row-it-names
 */
const prisma = new PrismaClient();
const MARK = "zz-names-one-row";
const RUN = `${process.pid}`;
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { deleteTee, saveTee } = await import("@/app/actions/courses");
const { setContestEntrants, setContestWinners } = await import("@/app/actions/contests");
const { updateExpense } = await import("@/app/actions/expenses");
const { disputeMatch } = await import("@/app/actions/tournament");

const FIRST = ["Idony", "Barnaby", "Clemency", "Osric"] as const;
interface Club {
  event: string;
  course: string;
  white: string;
  blue: string;
  contest: string;
  players: string[];
  secretary: Record<string, string>;
}
let mine: Club;
let theirs: Club;
/** Idony's and Barnaby's: the line each of them entered, and the match each of them played. */
const line: string[] = [];
const match: string[] = [];

/** Two ids in the place of one. */
const both = (a: string, b: string) => ({ in: [a, b] }) as unknown as string;
/** What the door answers is not the question here, only what it wrote: a refusal may be said or thrown. */
const press = async (door: () => Promise<unknown>): Promise<void> => {
  await door().catch(() => undefined);
};
const emailOf = (name: string) => `${MARK}-${name.toLowerCase()}-${RUN}@example.invalid`;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

async function club(name: string, field: readonly string[]): Promise<Club> {
  const email = emailOf(`${name}-secretary`);
  const user = await prisma.user.create({ data: { email, name: `${MARK} ${name} secretary`, emailVerifiedAt: new Date() } });
  const org = await prisma.organization.create({ data: { name: `${MARK} ${name}`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} ${name} Day`, status: "live", format: "match", dates: "", course: "", city: "", address: "",
      regDeadline: "", shareToken: `${MARK}-${name}-${RUN}`,
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email, name: `${MARK} ${name} secretary`, role: "admin" } });
  const players: string[] = [];
  for (const [i, who] of field.entries()) {
    const row = await prisma.player.create({ data: { eventId: event.id, name: `${MARK} ${who}`, email: emailOf(who), handicap: 12.4, seed: i + 1, status: "confirmed" } });
    players.push(row.id);
  }
  const course = await prisma.course.create({ data: { organizationId: org.id, name: `${MARK} ${name} Links`, city: "Zedbury", pars: "[]", yards: "[]", strokeIndex: "[]" } });
  // The same figures at both clubs, as two clubs' White tees may well have: the rating does not tell the sets apart.
  const tee = (called: string, courseRating: number, slopeRating: number, position: number) =>
    prisma.tee.create({ data: { courseId: course.id, name: called, gender: "any", courseRating, slopeRating, par: 72, position } });
  const white = await tee("White", 70.1, 125, 0);
  const blue = await tee("Blue", 71.8, 131, 1);
  const contest = await prisma.contest.create({ data: { eventId: event.id, kind: "closest-pin", name: `${MARK} nearest the pin`, buyInCents: 1000 } });
  return {
    event: event.id, course: course.id, white: white.id, blue: blue.id, contest: contest.id, players,
    secretary: { eventId: event.id, email, viewRole: "admin", name: `${MARK} ${name} secretary`, role: "admin", userId: user.id, accountId: "" },
  };
}

const asPlayer = (who: string) => ({ eventId: mine.event, email: emailOf(who), viewRole: "player", name: `${MARK} ${who}`, role: "player", userId: "", accountId: "" });

const teesOf = (c: Club) =>
  prisma.tee.findMany({ where: { courseId: c.course }, orderBy: { position: "asc" }, select: { id: true, name: true, gender: true, courseRating: true, slopeRating: true, par: true } });
const potOf = (c: Club) => prisma.contestEntry.findMany({ where: { contestId: c.contest }, orderBy: { playerId: "asc" }, select: { playerId: true, won: true, confirmed: true } });
const linesNow = () => prisma.expense.findMany({ where: { eventId: mine.event }, orderBy: { id: "asc" }, select: { id: true, description: true, category: true, amountCents: true } });
const matchesNow = () => prisma.match.findMany({ where: { eventId: mine.event }, orderBy: { id: "asc" }, select: { id: true, scoreStatus: true } });

beforeAll(async () => {
  await scrub();
  mine = await club("Brackenholm", FIRST);
  theirs = await club("Thornwick", ["Perpetua", "Lettice"]);
  const flight = await prisma.group.create({ data: { eventId: mine.event, name: `${MARK} flight`, position: 0 } });
  const stage = await prisma.stage.create({ data: { eventId: mine.event, position: 0, type: "Round Robin", format: "Match Play", holes: 18 } });
  const holes = JSON.stringify([...new Array(10).fill("A"), ...new Array(8).fill("H")]);
  for (const [i, who] of (["Idony", "Barnaby"] as const).entries()) {
    const expense = await prisma.expense.create({
      data: {
        eventId: mine.event, description: `${who}'s balls`, amountCents: 2400, paidBy: mine.players[i], category: "other", createdBy: emailOf(who),
        shares: { create: mine.players.map((playerId) => ({ playerId, weight: 1 })) },
      },
    });
    line.push(expense.id);
    // Idony against Clemency, Barnaby against Osric.
    const played = await prisma.match.create({
      data: { eventId: mine.event, stageId: stage.id, groupId: flight.id, round: 1, playerAId: mine.players[i], playerBId: mine.players[i + 2], holes, scoreStatus: "pending", scoredAt: new Date() },
    });
    match.push(played.id);
  }
}, 120_000);

beforeEach(async () => {
  session = mine.secretary;
  for (const c of [mine, theirs]) {
    await prisma.contestEntry.deleteMany({ where: { contestId: c.contest } });
    await prisma.contestEntry.createMany({ data: c.players.map((playerId, i) => ({ contestId: c.contest, playerId, won: i === 0, confirmed: true })) });
  }
  await prisma.match.updateMany({ where: { id: { in: match } }, data: { scoreStatus: "pending", scoredAt: new Date() } });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

describe("a set of tees", () => {
  const White = { gender: "any", courseRating: 70.1, slopeRating: 125, par: 72 };

  it("saved: a press that names two sets at two courses changes neither club's", async () => {
    const before = [await teesOf(mine), await teesOf(theirs)];
    await press(() => saveTee(both(mine.course, theirs.course), { ...White, name: "Medal" }, both(mine.white, theirs.white)));
    expect(await teesOf(theirs), "another club's tees were changed").toEqual(before[1]);
    expect(await teesOf(mine)).toEqual(before[0]);
  });

  it("CONTROL: the ordinary edit is saved, on that set alone", async () => {
    const before = [await teesOf(mine), await teesOf(theirs)];
    expect(await saveTee(mine.course, { ...White, name: "White (medal)" }, mine.white)).toMatchObject({ ok: true });
    expect(await teesOf(mine)).toEqual(before[0].map((t) => (t.id === mine.white ? { ...t, name: "White (medal)" } : t)));
    expect(await teesOf(theirs)).toEqual(before[1]);
  });

  it("removed: a press that names two sets removes neither club's", async () => {
    const before = [await teesOf(mine), await teesOf(theirs)];
    await press(() => deleteTee(both(mine.blue, theirs.blue)));
    expect(await teesOf(theirs), "another club's tees were removed").toEqual(before[1]);
    expect(await teesOf(mine)).toEqual(before[0]);
  });

  it("CONTROL: a set nobody uses, named by its id, goes, and no other does", async () => {
    const before = [await teesOf(mine), await teesOf(theirs)];
    expect(await deleteTee(mine.blue)).toMatchObject({ ok: true });
    expect(await teesOf(mine)).toEqual(before[0].filter((t) => t.id !== mine.blue));
    expect(await teesOf(theirs)).toEqual(before[1]);
  });
});

describe("a contest", () => {
  it("its winner: a press that names two contests, and nobody, clears neither club's", async () => {
    const before = [await potOf(mine), await potOf(theirs)];
    expect(before[1].filter((e) => e.won), "STAGING: the other club's contest has a winner").toHaveLength(1);
    await press(() => setContestWinners(both(mine.contest, theirs.contest), []));
    expect(await potOf(theirs), "another club's winner was cleared").toEqual(before[1]);
    expect(await potOf(mine)).toEqual(before[0]);
  });

  it("CONTROL: nobody named on one's own contest clears its winner, and no other club's", async () => {
    const before = [await potOf(mine), await potOf(theirs)];
    expect(await setContestWinners(mine.contest, [])).toMatchObject({ ok: true });
    expect(await potOf(mine)).toEqual(before[0].map((e) => ({ ...e, won: false })));
    expect(await potOf(theirs)).toEqual(before[1]);
  });

  it("who is in: a press that names two contests, and nobody, takes no stake out of either club's", async () => {
    const before = [await potOf(mine), await potOf(theirs)];
    expect(before[1], "STAGING: the other club's pot holds stakes").toHaveLength(2);
    await press(() => setContestEntrants(both(mine.contest, theirs.contest), []));
    expect(await potOf(theirs), "another club's stakes were removed").toEqual(before[1]);
    expect(await potOf(mine)).toEqual(before[0]);
  });

  it("CONTROL: nobody ticked on one's own contest empties it, and no other club's", async () => {
    const before = await potOf(theirs);
    expect(await setContestEntrants(mine.contest, [])).toMatchObject({ ok: true });
    expect(await potOf(mine)).toEqual([]);
    expect(await potOf(theirs)).toEqual(before);
  });
});

/*
 * Each player presses in turn: which of the two rows a read answers with first is the database's choice, and each door asks "is it
 * yours" of that one.
 */
describe("a player's own", () => {
  it("expense line: a press that names two lines changes neither, whoever of the two sends it", async () => {
    const before = await linesNow();
    for (const who of ["Idony", "Barnaby"]) {
      session = asPlayer(who);
      await press(() => updateExpense(both(line[0], line[1]), { description: `${who} has both`, category: "food" }));
      expect(await linesNow(), `${who} changed a line that is not theirs`).toEqual(before);
    }
  });

  it("CONTROL: whoever entered a line still changes it, and nobody else's", async () => {
    const before = await linesNow();
    session = asPlayer("Idony");
    expect(await updateExpense(line[0], { description: "Two sleeves of balls" })).toMatchObject({ ok: true });
    expect(await linesNow()).toEqual(before.map((x) => (x.id === line[0] ? { ...x, description: "Two sleeves of balls" } : x)));
  });

  it("result: a press that names two matches disputes neither, whoever of the two sends it", async () => {
    const before = await matchesNow();
    for (const who of ["Idony", "Barnaby"]) {
      session = asPlayer(who);
      await press(async () => disputeMatch(both(match[0], match[1]), await asShown(match[0])));
      expect(await matchesNow(), `${who} disputed a match they did not play in`).toEqual(before);
    }
  });

  it("CONTROL: a player still disputes the match they played, and no other", async () => {
    session = asPlayer("Idony");
    expect(await disputeMatch(match[0], await asShown(match[0]))).toMatchObject({ ok: true });
    const now = Object.fromEntries((await matchesNow()).map((m) => [m.id, m.scoreStatus]));
    expect(now).toEqual({ [match[0]]: "disputed", [match[1]]: "pending" });
  });
});

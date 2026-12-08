import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A RULING ON THE FIELD WORKS OUT AGAIN THE TEAM MATCH STILL BEING PLAYED (L1, 2026-12-08).
 *
 * A team match's stored holes are worked out from its cards and from who is still in the field (FA1d:
 * a partner who has left is not waited on). They were worked out only when a CARD was saved, so a
 * partner disqualified after the last card came in left the match as it stood: holes waiting on a
 * blank that will never be filled, the match never over, its bracket still. Pressed through the
 * committee's real doors, Disqualify (`disqualifyPlayer`) and Reinstate (`reinstatePlayer`), after
 * the cards are in.
 *
 * The fixture: tees 71.0 / 125, par 71, every player off index 0 with no allowance, so every Course
 * Handicap is 0 and a net is the gross. Worked by hand from the Rules (23.4 a side may be represented
 * by the partners who remain; the committee's count; 3.2 a hole played stands, and a side with nobody
 * to play a hole concedes it), counting each side's scores hole by hole:
 *
 *   BEST BALL, TWO count. A1 4s; A2 4s on 1-3, then ruled out; B1 4s, B2 5s.
 *     1-3: A 4+4=8 v B 4+5=9, A's. 4-18 while A2 is in: A2's blank is a score to come, open.
 *     Stored: A 3 up through 3, not over.
 *     A2 disqualified: from 4 A has one score of the two it must return, so none; B has 9, B's.
 *     After 6 all square; after 13 B 7 up with 5 to play: B wins 7&5. The leader is now the loser.
 *
 *   FOUR-BALL, ONE counts. A1 4s but picked up on 12; A2 4s on 1-9, then ruled out; B1 4s, B2 5s.
 *     Every hole but 12: A's best 4 v B's best 4, halved. 12 while A2 is in: A1 out of the hole,
 *     A2's blank to come, open. Stored: all square, not over.
 *     A2 disqualified: nobody plays 12 for A, conceded, B's. B 1 up after 18, over.
 *
 *   REINSTATED, FOUR-BALL, ONE counts. A1 4s, picked up on 12 and 13; A2 4s on 1-11; B1 4s and B2 5s
 *     on 1-15, B's cards not in from 16. Stored: 1-11 and 14-15 halved, 12-13 open on A2, 16-18 open
 *     on B. A2 disqualified: 12 and 13 conceded, B 2 up through 15, three to play, not over.
 *     A2 reinstated (the ruling made in error): 12 and 13 wait on A2's card again.
 *
 *   OVER BEFORE THE RULING (the boundary). Best Ball, TWO count. A1 5s, A2 5s; B1 4s, B2 4s on 1-14,
 *     then blank. 1-14 B 8 v A 10, B's; B won 10&8 and it was signed off; 15-18 open on B2's blank.
 *     B2 disqualified afterwards: worked out again, 15-18 would turn A's — a result posted is never
 *     reopened by the press, so every column stays exactly as it was.
 *
 *   NOBODY HAS STRUCK A BALL (the boundary). Best Ball, TWO count, no card anywhere, both of A ruled
 *     out. Worked out, a side with nobody left concedes every hole: the app would award B a walkover.
 *     A walkover before a ball is the committee's (`domain/field-change.ts`): the match stays unplayed.
 *
 *   npx vitest run --config vitest.audit.config.ts leaving-the-field-rereads-the-match
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { disqualifyPlayer, reinstatePlayer } from "@/app/actions/disqualify";
import { recomputeTeamMatch } from "@/lib/services/match-from-cards";

const prisma = new PrismaClient();
const TAG = "zz-leaving-rereads";
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const PARS = new Array(18).fill(4);
const WHY = "zz invented breach for the test";

type Hole = "A" | "B" | "H" | null;
type Card = { strokes: (number | null)[]; pickedUp?: boolean[] } | null;
type Fixture = { id: string; stageId: string; teamAId: string; teamBId: string; players: string[][]; format: string };

let eventId = "";
let organizerId = "";
let bestTwo: Fixture;
let fourBall: Fixture;
let reinstated: Fixture;
let posted: Fixture;
let unplayed: Fixture;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** One match of two sides of two: each player's card (null is none). Every player starts in the field. */
async function buildMatch(round: number, format: string, countBest: number, courseId: string, carrierId: string, sides: Card[][]): Promise<Fixture> {
  const stage = await prisma.stage.create({
    data: { eventId, position: round - 1, type: "Bracket Stage", format, holes: 18, scoringBasis: "net", handicapAllowance: 0, countBest, courseId },
    select: { id: true },
  });
  const sideIds: string[] = [];
  const players: string[][] = [];
  for (const [s, cards] of sides.entries()) {
    const tag = s === 0 ? "a" : "b";
    const side = await prisma.team.create({ data: { eventId, stageId: stage.id, name: `${TAG} r${round} ${tag}`, seed: s + 1 }, select: { id: true } });
    sideIds.push(side.id);
    players.push([]);
    for (const [i, card] of cards.entries()) {
      const player = await prisma.player.create({
        data: {
          eventId,
          name: `${TAG} r${round} ${tag}${i + 1}`,
          email: `${TAG}.r${round}.${tag}${i + 1}@example.invalid`,
          handicap: 0,
          handicapType: "18",
          seed: round * 10 + s * 2 + i,
          status: "confirmed",
        },
        select: { id: true },
      });
      players[s].push(player.id);
      await prisma.teamMember.create({ data: { teamId: side.id, playerId: player.id, position: i } });
      if (card) {
        await prisma.teamScorecard.create({
          data: { eventId, stageId: stage.id, teamId: side.id, playerId: player.id, strokes: JSON.stringify(card.strokes), pickedUp: JSON.stringify(card.pickedUp ?? []) },
        });
      }
    }
  }
  const row = await prisma.match.create({
    data: { eventId, stageId: stage.id, groupId: carrierId, round: 1, playerAId: "", playerBId: "", teamAId: sideIds[0], teamBId: sideIds[1], holes: JSON.stringify(new Array(18).fill(null)) },
    select: { id: true },
  });
  await prisma.teamScorecard.updateMany({ where: { stageId: stage.id }, data: { matchId: row.id } });
  return { id: row.id, stageId: stage.id, teamAId: sideIds[0], teamBId: sideIds[1], players, format };
}

/** The last card coming in: the match worked out as a card save works it out, by the side's first player. */
async function lastCardIn(m: Fixture) {
  await recomputeTeamMatch(eventId, m, m.format, 18, { name: `${TAG} scorer`, playerId: m.players[0][0] });
}

const stored = async (id: string) => {
  const row = await prisma.match.findUniqueOrThrow({ where: { id } });
  return { ...row, list: JSON.parse(row.holes) as Hole[] };
};

const halvedBut = (open: Record<number, Hole>): Hole[] => Array.from({ length: 18 }, (_, h) => (h + 1 in open ? open[h + 1] : "H"));

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const course = await prisma.course.create({
    data: { organizationId: org.id, name: `${TAG} links`, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(new Array(18).fill(400)), strokeIndex: JSON.stringify(SI) },
  });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} saturday`,
      status: "live",
      format: "stroke",
      formationRule: "balanced",
      dates: "",
      course: `${TAG} links`,
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      shareToken: `${TAG}-${process.pid}`,
      registrationToken: `${TAG}r-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(SI),
      teePolicy: "one",
    },
  });
  eventId = event.id;
  await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
  const tee = await prisma.tee.create({ data: { courseId: course.id, name: `${TAG} whites`, courseRating: 71.0, slopeRating: 125, par: 71, position: 0 } });
  await prisma.event.update({ where: { id: eventId }, data: { defaultTeeId: tee.id } });
  const carrier = await prisma.group.create({ data: { eventId, name: `${TAG} fixtures`, position: 0, isCarrier: true }, select: { id: true } });

  const all = (n: number) => new Array(18).fill(n) as number[];
  const upTo = (n: number, last: number) => all(n).map((s, h) => (h < last ? s : null));
  const pickedUpOn = (holes: number[]) => ({
    strokes: all(4).map((s, h) => (holes.includes(h + 1) ? null : s)),
    pickedUp: all(0).map((_, h) => holes.includes(h + 1)),
  });

  bestTwo = await buildMatch(1, "Best Ball", 2, course.id, carrier.id, [
    [{ strokes: all(4) }, { strokes: upTo(4, 3) }],
    [{ strokes: all(4) }, { strokes: all(5) }],
  ]);
  fourBall = await buildMatch(2, "Four-Ball", 0, course.id, carrier.id, [
    [pickedUpOn([12]), { strokes: upTo(4, 9) }],
    [{ strokes: all(4) }, { strokes: all(5) }],
  ]);
  reinstated = await buildMatch(3, "Four-Ball", 0, course.id, carrier.id, [
    [pickedUpOn([12, 13]), { strokes: upTo(4, 11) }],
    [{ strokes: upTo(4, 15) }, { strokes: upTo(5, 15) }],
  ]);
  posted = await buildMatch(4, "Best Ball", 2, course.id, carrier.id, [
    [{ strokes: all(5) }, { strokes: all(5) }],
    [{ strokes: all(4) }, { strokes: upTo(4, 14) }],
  ]);
  unplayed = await buildMatch(5, "Best Ball", 2, course.id, carrier.id, [
    [null, null],
    [null, null],
  ]);
  for (const m of [bestTwo, fourBall, reinstated, posted, unplayed]) await lastCardIn(m);
  // The posted match was signed off by the other side.
  await prisma.match.update({ where: { id: posted.id }, data: { scoreStatus: "confirmed", attestedBy: JSON.stringify([posted.players[0][0]]), confirmedBy: `${TAG} a1` } });

  const user = await prisma.user.create({ data: { email: `${TAG}.org@example.invalid`, name: "org", password: "x", emailVerifiedAt: new Date() } });
  organizerId = user.id;
  await prisma.account.create({ data: { eventId, email: `${TAG}.org@example.invalid`, name: "org", role: "admin" } });
}, 180_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

async function signInAsOrganizer() {
  jar.clear();
  await createSession(organizerId);
  await setActiveEvent(eventId);
}

describe("a partner is disqualified after the last card is in", () => {
  it("counting two: the side short of its two scores loses the holes left, and the leader loses 7&5", async () => {
    const before = await stored(bestTwo.id);
    // CONTROL: before the press, A three up through three and every later hole waiting on A2.
    expect(before.list).toEqual(["A", "A", "A", ...new Array(15).fill(null)]);
    expect(before.scoredAt).toBeNull();

    await signInAsOrganizer();
    expect(await disqualifyPlayer(bestTwo.players[0][1], WHY)).toEqual({ ok: true });

    const after = await stored(bestTwo.id);
    expect(after.list, "from 4, A returns one score of two: none; B's 9 wins").toEqual(["A", "A", "A", ...new Array(15).fill("B")]);
    expect(after.scoredAt, "B 7 up with 5 to play after 13: over, so the bracket moves on").not.toBeNull();
    expect(after.enteredBy, "the press re-read the cards and wrote none: who entered them stands").toBe(`${TAG} scorer`);
    expect(after.enteredById).toBe(bestTwo.players[0][0]);
  });

  it("counting one: nobody plays 12 for A, so B wins it and the match, one up", async () => {
    const before = await stored(fourBall.id);
    // CONTROL: all square with 12 waiting on A2.
    expect(before.list).toEqual(halvedBut({ 12: null }));
    expect(before.scoredAt).toBeNull();

    await signInAsOrganizer();
    expect(await disqualifyPlayer(fourBall.players[0][1], WHY)).toEqual({ ok: true });

    const after = await stored(fourBall.id);
    expect(after.list, "A1 picked up and A2 is ruled out: A conceded 12").toEqual(halvedBut({ 12: "B" }));
    expect(after.scoredAt, "B one up after eighteen: over").not.toBeNull();
  });

  it("reinstated: the holes the ruling decided wait on their card again", async () => {
    const open = { 12: null, 13: null, 16: null, 17: null, 18: null };
    // CONTROL: 12 and 13 waiting on A2, 16-18 on B.
    expect((await stored(reinstated.id)).list).toEqual(halvedBut(open));

    await signInAsOrganizer();
    expect(await disqualifyPlayer(reinstated.players[0][1], WHY)).toEqual({ ok: true });
    const ruled = await stored(reinstated.id);
    expect(ruled.list, "12 and 13 conceded: nobody plays them for A").toEqual(halvedBut({ ...open, 12: "B", 13: "B" }));
    expect(ruled.scoredAt, "B 2 up through 15 with three to play: not over").toBeNull();

    expect(await reinstatePlayer(reinstated.players[0][1])).toEqual({ ok: true });
    const back = await stored(reinstated.id);
    expect(back.list, "A2 is in the field again: 12 and 13 wait on their card").toEqual(halvedBut(open));
    expect(back.scoredAt).toBeNull();
  });
});

describe("what a ruling on the field never changes", () => {
  it("a match already over and signed off is not reopened by a disqualification afterwards", async () => {
    const before = await stored(posted.id);
    // CONTROL: B won it at the 10th; 15-18 still open on B2's blank, which a re-read WOULD turn to A.
    expect(before.list).toEqual([...new Array(14).fill("B"), null, null, null, null]);
    expect(before.scoredAt).not.toBeNull();

    await signInAsOrganizer();
    expect(await disqualifyPlayer(posted.players[1][1], WHY)).toEqual({ ok: true });

    const after = await stored(posted.id);
    expect(after.holes, "the holes as posted").toBe(before.holes);
    expect(after.scoredAt?.getTime()).toBe(before.scoredAt?.getTime());
    expect(after.scoreStatus, "the sign-off stands").toBe("confirmed");
    expect(after.attestedBy).toBe(before.attestedBy);
  });

  it("a match nobody has struck a ball in is not given away: the walkover is the committee's", async () => {
    await signInAsOrganizer();
    expect(await disqualifyPlayer(unplayed.players[0][0], WHY)).toEqual({ ok: true });
    expect(await disqualifyPlayer(unplayed.players[0][1], WHY)).toEqual({ ok: true });

    const after = await stored(unplayed.id);
    expect(after.list).toEqual(new Array(18).fill(null));
    expect(after.scoredAt).toBeNull();
    expect(after.forfeitedBy).toBe("");
  });
});

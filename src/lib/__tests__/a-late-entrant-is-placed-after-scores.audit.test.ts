import "dotenv/config";
import { describe, it, expect, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { remainingOnlyWords } from "@/lib/domain/field-change";

/**
 * A LATE ENTRANT IS PLACED IN A FLIGHT WHILE ROUND 1 IS BEING PLAYED (B152-a), against real rows.
 *
 * Before: any card in the event answered "Matches have been scored. Place them on Flights", and Flights lists only the
 * placed, so the late entrant of a three-round medal with Round 1 half-played had no way into a flight. The Golf Pro's
 * ruling (29 Nov 2026): the line is "a counting round has finished without him", not "a round has scores".
 *
 * Through the real `placeInFlight` as staff, on a launched three-round medal with three Round 1 cards in:
 *   (a) an unplaced late entrant is placed, only their own `groupId` is written, nobody else moves, the audit line names them;
 *   (c) once the cut is made nobody can be placed, said in words, nothing written;
 *   (d) a completed event refuses;
 *   (e) a knockout with a result refuses;
 *   (f) another event's flight is not found; a round robin player whose own matches hold results is not placed (that
 *       would discard them) and the match survives;
 *   (g) a card already in an open round on tees a flight would change is never moved onto them;
 *   (b) B152-b: a closed Round 1 refuses the ordinary press and places him for the remaining rounds on the deliberate
 *       one (only the boolean true), the record names the round, and the board gives him no total and no place while
 *       everybody else keeps theirs; (b2) every round closed, or a single round closed, places nobody, correction or not.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-late-entrant-is-placed-after-scores.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-b152";

const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { placeInFlight } = await import("@/app/actions/tournament");
const { loadEventState } = await import("@/lib/services/tournament");

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const STROKES = JSON.stringify([4, 5, 4, ...new Array(15).fill(null)]);

/** The door's sentence, asked of the function that writes it: this pins that the press is refused with it, not the words. */
const REMAINING_ONLY = remainingOnlyWords(["Round 1"]);
const CUT_MADE = "The cut after Round 1 is made. Nobody can be placed now. They stay in the field with no flight.";
/** A full card of `total` strokes on a par 72: fours, with the strokes over spread from the first hole on. */
const fullCard = (total: number) => JSON.stringify(Array.from({ length: 18 }, (_, i) => 4 + (i < total - 72 ? 1 : 0)));

interface Made {
  orgId: string;
  eventId: string;
  stageIds: string[];
  flightA: string;
  flightB: string;
  inA: string[];
  late: string;
}

/** A launched medal: three rounds, two flights, three placed players with a Round 1 card each, one unplaced late entrant. */
async function medal(over: { status?: string; stages?: { type: string; format: string }[]; teePolicy?: string; standingsOver?: string } = {}): Promise<Made> {
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} event`, status: over.status ?? "live", shape: "tournament", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      teePolicy: over.teePolicy ?? "own",
      standingsOver: over.standingsOver ?? "",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
    },
    select: { id: true },
  });
  const kinds = over.stages ?? [0, 1, 2].map(() => ({ type: "Stroke Play Round", format: "Stroke Play" }));
  const stageIds: string[] = [];
  for (const [i, k] of kinds.entries()) {
    stageIds.push((await prisma.stage.create({ data: { eventId: event.id, position: i, type: k.type, format: k.format, holes: 18 }, select: { id: true } })).id);
  }
  const [flightA, flightB] = await Promise.all(
    ["A", "B"].map((n, i) => prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight ${n}`, position: i }, select: { id: true } })),
  );
  const mk = (i: number, groupId: string | null, name = `${TAG} p${i}`) =>
    prisma.player.create({ data: { eventId: event.id, name, seed: i, status: "confirmed", groupId }, select: { id: true } });
  const inA = [(await mk(1, flightA.id)).id, (await mk(2, flightA.id)).id, (await mk(3, flightB.id)).id];
  for (const playerId of inA) {
    await prisma.scorecard.create({ data: { eventId: event.id, stageId: stageIds[0], playerId, strokes: STROKES } });
  }
  const late = (await mk(4, null, `${TAG} late`)).id;
  session.eventId = event.id;
  return { orgId: org.id, eventId: event.id, stageIds, flightA: flightA.id, flightB: flightB.id, inA, late };
}

const groupOf = async (id: string) => (await prisma.player.findUniqueOrThrow({ where: { id } })).groupId;
const audits = (eventId: string, action: string) => prisma.auditLog.findMany({ where: { eventId, action } });

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

/** Two courses of this club, linked to the event; the round is played on `home` off `homeWhites`. Returns the sets. */
async function twoCourses(f: Made) {
  const mkCourse = (name: string) => prisma.course.create({ data: { organizationId: f.orgId, name: `${TAG} ${name}`, pars: "[]", yards: "[]", strokeIndex: "[]" }, select: { id: true } });
  const [home, away] = [await mkCourse("home"), await mkCourse("away")];
  const mkTee = (courseId: string, name: string) =>
    prisma.tee.create({ data: { courseId, name: `${TAG} ${name}`, courseRating: 70, slopeRating: 120, par: 72 }, select: { id: true } });
  const [homeWhites, homeBlues, awayTee] = [await mkTee(home.id, "whites"), await mkTee(home.id, "blues"), await mkTee(away.id, "away")];
  await prisma.eventCourse.createMany({ data: [{ eventId: f.eventId, courseId: home.id }, { eventId: f.eventId, courseId: away.id }] });
  await prisma.event.update({ where: { id: f.eventId }, data: { courseId: home.id, defaultTeeId: homeWhites.id } });
  return { homeWhites: homeWhites.id, homeBlues: homeBlues.id, awayTee: awayTee.id };
}

describe("a late entrant placed in a flight after the first cards (B152-a)", () => {
  it("(g2) a player's own set that is NOT on this round's course is stepped past: the flight's set would move the card, so refused", async () => {
    await cleanup();
    const f = await medal({ teePolicy: "own" });
    try {
      const t = await twoCourses(f);
      await prisma.group.update({ where: { id: f.flightB }, data: { teeId: t.homeBlues } });
      await prisma.player.update({ where: { id: f.late }, data: { teeId: t.awayTee } });
      await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageIds[0], playerId: f.late, strokes: STROKES } });
      const refused = await placeInFlight(f.late, f.flightB);
      expect(refused.ok).toBe(false);
      expect(refused.error).toMatch(/Round 1 card is off other tees/);
      expect(await groupOf(f.late)).toBeNull();
      // CONTROL: his own set IS on this course, so it beats the flight's and nothing moves.
      await prisma.player.update({ where: { id: f.late }, data: { teeId: t.homeWhites } });
      expect(await placeInFlight(f.late, f.flightB)).toMatchObject({ ok: true });
    } finally {
      await cleanup();
    }
  }, 40000);

  it("(g3) a card in a CLOSED round is not moved either, correction or not", async () => {
    await cleanup();
    const f = await medal({ teePolicy: "flight" });
    try {
      const t = await twoCourses(f);
      await prisma.group.update({ where: { id: f.flightB }, data: { teeId: t.homeBlues } });
      await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageIds[0], playerId: f.late, strokes: STROKES } });
      await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { closedAt: new Date() } });
      // The Round 1 card is closed, so the way in is the remaining-rounds press (a correction no longer opens the ordinary one, B152-b)...
      // ...and even that never moves a card onto other tees than the closed round's card was played from.
      const refused = await placeInFlight(f.late, f.flightB, true);
      expect(refused.ok).toBe(false);
      expect(refused.error).toMatch(/Round 1 card is off other tees/);
      expect(await groupOf(f.late)).toBeNull();
      // CONTROL: a flight on the tees he already plays (the round's own set) moves nothing.
      await prisma.group.update({ where: { id: f.flightB }, data: { teeId: t.homeWhites } });
      expect(await placeInFlight(f.late, f.flightB, true)).toMatchObject({ ok: true });
    } finally {
      await cleanup();
    }
  }, 40000);

  it("(a) Round 1 open with three cards in: placed, only their own row written, the line names them", async () => {
    await cleanup();
    const f = await medal();
    try {
      const before = await Promise.all(f.inA.map(groupOf));
      const res = await placeInFlight(f.late, f.flightB);
      expect(res).toEqual({ ok: true, said: `${TAG} late is in ${TAG} flight B. Put them in a group on the Tee sheet.` });
      expect(await groupOf(f.late)).toBe(f.flightB);
      expect(await Promise.all(f.inA.map(groupOf)), "nobody else moves").toEqual(before);
      expect((await audits(f.eventId, "placed")).map((l) => l.detail)).toEqual([`${TAG} late was placed in ${TAG} flight B.`]);
      // Placing in a flight is not a tee time and touches no card.
      expect(await prisma.scorecard.count({ where: { eventId: f.eventId } })).toBe(3);
    } finally {
      await cleanup();
    }
  }, 40000);

  it("(a2) a finished Round 1 refuses in words and writes nothing; so does the made cut, which no correction opens", async () => {
    await cleanup();
    const f = await medal();
    try {
      await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { closedAt: new Date() } });
      const over = await placeInFlight(f.late, f.flightB);
      expect(over).toEqual({ ok: false, error: REMAINING_ONLY });
      expect(await groupOf(f.late)).toBeNull();
      expect(await audits(f.eventId, "placed")).toHaveLength(0);

      // (c) Round 2 is fed by a cut and Round 1 is closed, with the cut recorded as its press records it: the cut is made
      // (`cutHasBeenMade`, the one answer). Neither press places him.
      await prisma.stage.update({ where: { id: f.stageIds[1] }, data: { cutEnabled: true, cutMadeAt: new Date() } });
      const cut = await placeInFlight(f.late, f.flightB);
      expect(cut).toEqual({ ok: false, error: CUT_MADE });
      expect(await placeInFlight(f.late, f.flightB, true)).toEqual({ ok: false, error: CUT_MADE });
      expect(await groupOf(f.late)).toBeNull();
    } finally {
      await cleanup();
    }
  }, 40000);

  it("(d) a completed event refuses", async () => {
    await cleanup();
    const f = await medal({ status: "completed" });
    try {
      const res = await placeInFlight(f.late, f.flightB);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/^The tournament is completed/);
      expect(await groupOf(f.late)).toBeNull();
    } finally {
      await cleanup();
    }
  }, 40000);

  it("(e) a knockout with a decided tie refuses", async () => {
    await cleanup();
    const f = await medal({ stages: [{ type: "Bracket Stage", format: "Match Play" }] });
    try {
      await prisma.bracketWinner.create({ data: { eventId: f.eventId, key: "0-0", winnerId: f.inA[0], result: "3&2" } });
      const res = await placeInFlight(f.late, f.flightB);
      expect(res.ok).toBe(false);
      expect(await groupOf(f.late)).toBeNull();
    } finally {
      await cleanup();
    }
  }, 40000);

  it("(f) another tournament's flight is not found; a round robin player whose own matches hold results is not placed", async () => {
    await cleanup();
    const f = await medal();
    try {
      const other = await prisma.event.create({
        data: {
          organizationId: f.orgId, name: `${TAG} other`, status: "live", shape: "tournament", format: "stroke", formationRule: "balanced",
          dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
          shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
        },
        select: { id: true },
      });
      const stranger = await prisma.group.create({ data: { eventId: other.id, name: `${TAG} stranger`, position: 0 }, select: { id: true } });
      expect(await placeInFlight(f.late, stranger.id)).toEqual({ ok: false, error: "Flight not found in this tournament." });
      expect(await groupOf(f.late)).toBeNull();
    } finally {
      await cleanup();
    }

    // A draft round robin: the late player already holds a match with a result (an unplaced player's own match).
    const rr = await medal({ status: "draft", stages: [{ type: "Round Robin", format: "Match Play" }] });
    try {
      const holes = JSON.stringify(["A", ...new Array(17).fill(null)]);
      const match = await prisma.match.create({
        data: { eventId: rr.eventId, stageId: rr.stageIds[0], groupId: rr.flightA, round: 1, playerAId: rr.late, playerBId: rr.inA[0], holes },
        select: { id: true },
      });
      const res = await placeInFlight(rr.late, rr.flightA);
      expect(res).toEqual({ ok: false, error: "Their earlier matches have results. Placing them would discard those. Clear them on Score entry first." });
      expect(await prisma.match.findUnique({ where: { id: match.id } }), "the match survives").not.toBeNull();
      expect(await groupOf(rr.late)).toBeNull();
    } finally {
      await cleanup();
    }
  }, 60000);

  it("(g) a card already in an open round is never moved onto other tees by a placement", async () => {
    await cleanup();
    const f = await medal({ teePolicy: "flight" });
    try {
      const course = await prisma.course.create({ data: { organizationId: f.orgId, name: `${TAG} course`, pars: "[]", yards: "[]", strokeIndex: "[]" }, select: { id: true } });
      const tee = await prisma.tee.create({ data: { courseId: course.id, name: `${TAG} whites`, courseRating: 70, slopeRating: 120, par: 72 }, select: { id: true } });
      await prisma.group.update({ where: { id: f.flightB }, data: { teeId: tee.id } });
      // The late entrant has already been scored once (a card, unplaced): flight B would put that card on other tees.
      await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageIds[0], playerId: f.late, strokes: STROKES } });
      const refused = await placeInFlight(f.late, f.flightB);
      expect(refused).toEqual({ ok: false, error: `${TAG} late’s Round 1 card is off other tees than ${TAG} flight B. Placing them would change it. Choose a flight on the same tees, on Entries.` });
      expect(await groupOf(f.late)).toBeNull();
      // The control: a flight that claims no tees changes nothing, so the same player is placed.
      expect(await placeInFlight(f.late, f.flightA)).toMatchObject({ ok: true });
      expect(await groupOf(f.late)).toBe(f.flightA);
    } finally {
      await cleanup();
    }
  }, 40000);
});

const INDIVIDUAL = { type: "Stroke Play Round", format: "Individual Stroke Play" };

/** Round 1 complete for the three placed players (full cards, approved), the way a closed round is. */
async function closedRoundOne(f: Made) {
  const totals = [72, 75, 78];
  await prisma.scorecard.deleteMany({ where: { eventId: f.eventId } });
  for (const [i, playerId] of f.inA.entries()) {
    await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageIds[0], playerId, strokes: fullCard(totals[i]), status: "approved" } });
  }
  await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { closedAt: new Date() } });
}

const rowOf = async (eventId: string, playerId: string) => (await loadEventState(eventId))!.strokeStandings.find((s) => s.player.id === playerId);

describe("a late entrant placed for the REMAINING rounds (B152-b)", () => {
  it("(b) Round 1 closed: the ordinary press is refused, the remaining-rounds press places him, and the board gives him no total and no place", async () => {
    await cleanup();
    const f = await medal({ stages: [INDIVIDUAL, INDIVIDUAL, INDIVIDUAL] });
    try {
      await closedRoundOne(f);
      // The ordinary press is refused in words, nothing written, even under the Organizer's committee correction (F2).
      expect(await placeInFlight(f.late, f.flightB)).toEqual({ ok: false, error: REMAINING_ONLY });
      await prisma.event.update({
        where: { id: f.eventId },
        data: { correctionScope: "field", correctionReason: "A walk-in after Round 1 closed", correctionBy: `${TAG} organizer`, correctionUntil: new Date(Date.now() + 3_600_000) },
      });
      expect(await placeInFlight(f.late, f.flightB)).toEqual({ ok: false, error: REMAINING_ONLY });
      // Only the boolean true is the other press: the string "true" is the ordinary one, and is refused the same way.
      expect(await placeInFlight(f.late, f.flightB, "true")).toEqual({ ok: false, error: REMAINING_ONLY });
      expect(await groupOf(f.late)).toBeNull();
      expect(await audits(f.eventId, "placed")).toHaveLength(0);

      const before = await Promise.all(f.inA.map(groupOf));
      const res = await placeInFlight(f.late, f.flightB, true);
      expect(res).toEqual({ ok: true, said: `${TAG} late is in ${TAG} flight B for the rounds left. Put them in a group on the Tee sheet.` });
      expect(await groupOf(f.late)).toBe(f.flightB);
      expect(await Promise.all(f.inA.map(groupOf)), "nobody else moves").toEqual(before);
      expect((await audits(f.eventId, "placed")).map((l) => l.detail)).toEqual([`${TAG} late was placed in ${TAG} flight B for the remaining rounds (did not play Round 1).`]);
      expect(await prisma.scorecard.count({ where: { eventId: f.eventId } }), "no card was written").toBe(3);

      // Round 2: the three play it, and so does he. By the Rules (3.3a) he holds no total and no place; the others' standing is unchanged by him.
      const r2 = [73, 74, 79];
      for (const [i, playerId] of f.inA.entries()) {
        await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageIds[1], playerId, strokes: fullCard(r2[i]), status: "approved" } });
      }
      const others = async () => Promise.all(f.inA.map(async (id) => { const r = await rowOf(f.eventId, id); return [r?.rank, r?.gross, r?.ranked]; }));
      const without = await others();
      expect(without, "gross totals by hand: 72+73, 75+74, 78+79").toEqual([[1, 145, true], [2, 149, true], [3, 157, true]]);
      await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageIds[1], playerId: f.late, strokes: fullCard(70), status: "approved" } });
      expect(await others(), "his Round 2 card changes nobody else's place or total").toEqual(without);
      const him = await rowOf(f.eventId, f.late);
      expect(him, "he is on the sheet").toBeTruthy();
      // 70 would lead Round 2 on its own, and still holds no place in the tournament: no total, never a disqualification.
      expect([him!.ranked, him!.rank, him!.missedRound]).toEqual([false, 0, "Round 1"]);
      expect(him!.withdrew ?? false).toBe(false);
    } finally {
      await cleanup();
    }
  }, 60000);

  it("(b2) F2: with EVERY round closed, or a single round closed, nobody is placed, a correction or not", async () => {
    await cleanup();
    const every = await medal({ stages: [INDIVIDUAL, INDIVIDUAL] });
    try {
      await closedRoundOne(every);
      await prisma.stage.update({ where: { id: every.stageIds[1] }, data: { closedAt: new Date() } });
      const SAYS = "Round 2 is finished, so no round is left to play. Reopen it on Score entry to place them.";
      for (const press of [undefined, true] as const) {
        expect(await placeInFlight(every.late, every.flightB, press)).toEqual({ ok: false, error: SAYS });
      }
      await prisma.event.update({
        where: { id: every.eventId },
        data: { correctionScope: "field", correctionReason: "A walk-in after the last round", correctionBy: `${TAG} organizer`, correctionUntil: new Date(Date.now() + 3_600_000) },
      });
      for (const press of [undefined, true] as const) {
        expect(await placeInFlight(every.late, every.flightB, press), `correction open, press ${String(press)}`).toEqual({ ok: false, error: SAYS });
      }
      expect(await groupOf(every.late)).toBeNull();
    } finally {
      await cleanup();
    }
    const single = await medal({ stages: [INDIVIDUAL] });
    try {
      await closedRoundOne(single);
      const SAYS = "Round 1 is finished, so no round is left to play. Reopen it on Score entry to place them.";
      expect(await placeInFlight(single.late, single.flightB)).toEqual({ ok: false, error: SAYS });
      expect(await placeInFlight(single.late, single.flightB, true)).toEqual({ ok: false, error: SAYS });
      // CONTROL (the way out is real): reopening the round makes the ordinary press work again, in full.
      await prisma.stage.update({ where: { id: single.stageIds[0] }, data: { closedAt: null } });
      expect(await placeInFlight(single.late, single.flightB)).toMatchObject({ ok: true });
    } finally {
      await cleanup();
    }
  }, 60000);

  it("(b3) the remaining-rounds press is refused where nobody has missed a round, and in Stableford it is open like stroke play (B152-c)", async () => {
    await cleanup();
    const open = await medal({ stages: [INDIVIDUAL, INDIVIDUAL] });
    try {
      // Round 1 is in play: the press is "Choose a flight as usual".
      expect(await placeInFlight(open.late, open.flightB, true)).toEqual({ ok: false, error: "Nobody has missed a round yet. Choose a flight as usual." });
      expect(await groupOf(open.late)).toBeNull();
    } finally {
      await cleanup();
    }
    const stableford = await medal({ standingsOver: "competition", stages: [{ type: "Stroke Play Round", format: "Stableford" }, { type: "Stroke Play Round", format: "Stableford" }] });
    try {
      await closedRoundOne(stableford);
      // B152-c lifted the interim refusal: Stableford places for the remaining rounds as stroke play does, the ordinary press
      // is refused in the same words, and the sink gives him no total and no place (F5: no flight place for a no-return).
      expect(await placeInFlight(stableford.late, stableford.flightB)).toEqual({ ok: false, error: REMAINING_ONLY });
      expect(await placeInFlight(stableford.late, stableford.flightB, true)).toMatchObject({ ok: true });
      expect(await groupOf(stableford.late)).toBe(stableford.flightB);
      await prisma.scorecard.create({ data: { eventId: stableford.eventId, stageId: stableford.stageIds[1], playerId: stableford.late, strokes: fullCard(72), status: "approved" } });
      const him = await rowOf(stableford.eventId, stableford.late);
      expect([him!.ranked, him!.rank, him!.missedRound]).toEqual([false, 0, "Round 1"]);
    } finally {
      await cleanup();
    }
  }, 60000);

  // The same placement under each of the Committee's other answers (QA ruling of 30 Nov 2026): a season, and an event that
  // was never asked, rank the joiner on the weeks played; one competition (above) does not.
  for (const answer of ["season", ""] as const) {
    it(`(b4) a Stableford whose standingsOver is "${answer}": placed for the remaining rounds he is RANKED on the weeks he plays, and the round he missed is named`, async () => {
      await cleanup();
      const f = await medal({ standingsOver: answer, stages: [{ type: "Stroke Play Round", format: "Stableford" }, { type: "Stroke Play Round", format: "Stableford" }] });
      try {
        await closedRoundOne(f);
        expect(await placeInFlight(f.late, f.flightB, true)).toMatchObject({ ok: true });
        await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageIds[1], playerId: f.late, strokes: fullCard(72), status: "approved" } });
        const him = await rowOf(f.eventId, f.late);
        expect([him!.ranked, him!.missedRound]).toEqual([true, "Round 1"]);
        expect(him!.rank, "ranked, so a place").toBeGreaterThan(0);
      } finally {
        await cleanup();
      }
    }, 60000);
  }
});

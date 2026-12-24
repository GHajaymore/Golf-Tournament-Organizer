import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState } from "../services/tournament";
import { roundHandicapsFor } from "../services/round-handicap";
import { teamsForStage } from "../services/teams";
import { skinsPotFor } from "../services/skins-pot";
import { skinsBoard } from "../services/points-standings";
import { playingHandicapFrom } from "../domain/handicap";

/**
 * EVERY READER PRICES THE AWAY ROUND OFF THE AWAY CLUB.
 *
 * `a-card-is-priced-by-its-own-round.test.ts` sweeps the SOURCE and proves
 * nobody calls the event-wide resolver any more. That is a fact about which
 * function is called and says nothing about the number it returns, so this
 * asserts the VALUE, on real rows, against the WHS arithmetic off the ratings
 * the fixture stores.
 *
 * Six readers resolved the tee event-wide — three through `teeSetupFor`, three
 * through `roundTeeId` — and every one of them had the round in hand. Three of
 * them WRITE what they compute. The two most expensive to be wrong about are
 * here because they decide money and what a pair is told on the tee:
 *
 *     the board            `loadEventState`, which was already right
 *     the round's screen   `roundHandicapsFor`
 *     a side's handicap    `teamsForStage` — the number read out on the tee
 *     net skins            `skinsPotFor` — money, won outright, so one
 *                          differing stroke flips a hole and carries onward
 *
 * The fixture is a member-guest over two clubs whose ratings are eleven strokes
 * apart at a 12 index, with `Event.defaultTeeId` CONFIGURED to the host's whites
 * — which is the ordinary state of a club that opened the setting once, and the
 * state `two-venue-tees.audit.test.ts` deliberately does not have.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-EVERYREADER";

let eventId = "";
let homeRoundId = "";
let awayRoundId = "";
let awayTeamRoundId = "";
const player: Record<string, string> = {};

const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

/** The host club, and the tournament's configured set. */
const HOST = { courseRating: 74.9, slopeRating: 144, par: 72 };
/** The away club, a far gentler course. */
const AWAY = { courseRating: 68.2, slopeRating: 105, par: 72 };

const INDEX = 12;

/** WHS: Course Handicap = Index x Slope/113 + (CR - par), rounded. */
const playsOff = (t: { courseRating: number; slopeRating: number; par: number }, index = INDEX) =>
  Math.round(index * (t.slopeRating / 113) + (t.courseRating - t.par));

/** The same figure before rounding — what an allowance is taken of (Rule 6.2a). */
const exactOff = (t: { courseRating: number; slopeRating: number; par: number }, index = INDEX) =>
  index * (t.slopeRating / 113) + (t.courseRating - t.par);

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} society`, kind: "club" } });
  const card = {
    pars: JSON.stringify(PARS),
    yards: JSON.stringify(new Array(18).fill(400)),
    strokeIndex: JSON.stringify(SI),
  };
  const [host, away] = await Promise.all([
    prisma.course.create({ data: { organizationId: org.id, name: `${TAG} host`, city: "", ...card } }),
    prisma.course.create({ data: { organizationId: org.id, name: `${TAG} away`, city: "", ...card } }),
  ]);
  const [hostTee, awayTee] = await Promise.all([
    prisma.tee.create({ data: { courseId: host.id, name: `${TAG} host white`, ...HOST, position: 0 } }),
    prisma.tee.create({ data: { courseId: away.id, name: `${TAG} away white`, ...AWAY, position: 1 } }),
  ]);

  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} member-guest`,
      dates: "",
      course: `${TAG} host`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(SI),
      courseId: host.id,
      // The rung that made every reader wrong: a real set, at the wrong club.
      defaultTeeId: hostTee.id,
      teePolicy: "own",
    },
  });
  eventId = event.id;
  await prisma.eventCourse.createMany({
    data: [
      { eventId, courseId: host.id },
      { eventId, courseId: away.id },
    ],
  });

  const round = (position: number, courseId: string, teeId: string | null, format: string, handicapAllowance = 0) =>
    prisma.stage.create({
      data: { eventId, position, type: "Stroke Play Round", format, holes: 18, courseId, teeId, handicapAllowance },
    });
  const [r1, r2, r3] = await Promise.all([
    round(0, host.id, null, "Stroke Play"),
    round(1, away.id, awayTee.id, "Stroke Play"),
    // A team round away, for `teamsForStage` — the seeded club's own away round
    // is a team round, which is why this cell is worth having.
    // At the committee's own 90%. A four-ball at STROKE play is 85% by Appendix C,
    // and at 85% this pair's handicaps come out the same rounded first or last; at
    // 90% they differ by a stroke each way, which is what the side test below needs.
    round(2, away.id, awayTee.id, "Four-Ball", 90),
  ]);
  homeRoundId = r1.id;
  awayRoundId = r2.id;
  awayTeamRoundId = r3.id;

  /**
   * TWO DIFFERENT INDEXES, WHICH IS WHAT LETS THE SKINS POT EXPRESS A WRONG
   * ANSWER.
   *
   * A first draft put both players on 12. Net skins then made a level game off
   * EITHER club's tees — the pair are equal whichever slope is applied — so the
   * assertion could not fail and was coverage in appearance only, which is the
   * thing CLAUDE.md says to mutate for before trusting a cell.
   *
   * On 12 and 20 the GAP between them moves with the slope, and that is what
   * decides a net skin:
   *
   *     away, slope 105    Ann 7, Bob 15   — Bob is given 8 more strokes
   *     host, slope 144    Ann 18, Bob 28  — Bob is given 10 more
   *
   * With identical gross cards that is not a shading of a total, it is a
   * different player holding the pot: off the away club Bob receives a stroke on
   * stroke-index 8 through 15 and Ann does not, so those holes are his; off the
   * host's, Ann is the one receiving the extra on 1 through 10. The winner
   * changes hands, which is exactly why skins is the sharpest money to be wrong
   * about.
   */
  const INDEXES: Record<string, number> = { ann: INDEX, bob: 20 };
  for (const [i, who] of ["ann", "bob"].entries()) {
    const p = await prisma.player.create({
      data: {
        eventId,
        name: `${TAG} ${who}`,
        email: `${TAG}.${who}@example.invalid`.toLowerCase(),
        seed: i + 1,
        status: "confirmed",
        handicap: INDEXES[who],
      },
    });
    player[who] = p.id;
  }

  // One side, for the team reader.
  const side = await prisma.team.create({
    data: { eventId, stageId: awayTeamRoundId, name: `${TAG} pair`, seed: 1 },
  });
  await prisma.teamMember.createMany({
    data: [
      { teamId: side.id, playerId: player.ann, position: 0 },
      { teamId: side.id, playerId: player.bob, position: 1 },
    ],
  });

  // A net skins pot on the away round, with both players' money in it.
  const pot = await prisma.skinsPot.create({
    data: { eventId, stageId: awayRoundId, net: true, scope: "full", groupKey: "", buyInCents: 1000 },
  });
  await prisma.skinsEntry.createMany({
    data: [
      { potId: pot.id, playerId: player.ann, confirmed: true },
      { potId: pot.id, playerId: player.bob, confirmed: true },
    ],
  });

  /**
   * IDENTICAL GROSS CARDS, so every net difference is the handicap and nothing
   * else. A four on every hole of a par-4 course: whoever receives a stroke on a
   * hole is alone on three there, and the hole is theirs.
   */
  await prisma.scorecard.createMany({
    data: [player.ann, player.bob].map((playerId) => ({
      eventId,
      stageId: awayRoundId,
      playerId,
      strokes: JSON.stringify(new Array(18).fill(4)), status: "certified",
    })),
  });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the two venues really are different", () => {
  it("separates them by more than a rounding accident", () => {
    // Without this every assertion below could pass on a fixture whose two
    // courses price one index identically.
    expect(playsOff(HOST)).toBeGreaterThan(playsOff(AWAY) + 5);
  });
});

describe("every reader prices the away round off the away club", () => {
  it("the board does, which it always did", async () => {
    const state = await loadEventState(eventId);
    expect(state).not.toBeNull();
    // Stroke Play's 95%, applied by the board and not by a Course Handicap.
    expect(state!.strokeHandicapFor(player.ann, awayRoundId)).toBe(
      playingHandicapFrom(exactOff(AWAY), 95),
    );
    // The control in the same call: the home round is still the host's.
    expect(state!.strokeHandicapFor(player.ann, homeRoundId)).toBe(
      playingHandicapFrom(exactOff(HOST), 95),
    );
  });

  it("the round's own handicap screen does", async () => {
    const away = await roundHandicapsFor(eventId, awayRoundId);
    const home = await roundHandicapsFor(eventId, homeRoundId);
    expect(away.find((r) => r.playerId === player.ann)?.member).toBe(playsOff(AWAY));
    expect(home.find((r) => r.playerId === player.ann)?.member).toBe(playsOff(HOST));
  });

  it("a side's handicap does, which is the number read out on the tee", async () => {
    /**
     * `teamsForStage` resolved the set through `teeSetupFor`, so the seeded
     * club's evening nine at Ardmore had its pairings priced off Braid Hollow's
     * championship whites — 129/70.8 against 96/58.6. A shared ball makes it
     * worse rather than better: one side handicap is the only number the pair
     * receives all round.
     */
    // 90: the round's own figure, as every caller in the app hands it over.
    const sides = await teamsForStage(eventId, awayTeamRoundId, "Four-Ball", 90, 18, undefined, null);
    expect(sides, "the side is missing, so this asserts nothing").toHaveLength(1);
    const byId = new Map(sides[0].members.map((m) => [m.playerId, m.handicap]));
    /**
     * EACH MEMBER ON THEIR OWN INDEX, which is stronger than asserting one
     * number twice: the pair are on 12 and 20, so a fixture where both came back
     * equal would be visibly wrong rather than quietly passing.
     */
    expect(byId.get(player.ann), "Ann was priced off the host club").toBe(playsOff(AWAY, 12));
    expect(byId.get(player.bob), "Bob was priced off the host club").toBe(playsOff(AWAY, 20));
    // And the two differ, so neither value is an accident of them matching.
    expect(playsOff(AWAY, 12)).not.toBe(playsOff(AWAY, 20));
    /**
     * AND WHAT EACH BALL PLAYS OFF, which is the allowance of the figure BEFORE
     * rounding (Rule 6.2a). This pair tells the two methods apart for both of
     * them, by a stroke each way:
     *
     *     Ann 12   7.35  -> course 7,  90% of 7.35  = 6.6  -> 7    (of the 7:  6.3 -> 6)
     *     Bob 20  14.78  -> course 15, 90% of 14.78 = 13.3 -> 13   (of the 15: 13.5 -> 14)
     */
    const ann = sides[0].members.find((m) => m.playerId === player.ann)!;
    const bob = sides[0].members.find((m) => m.playerId === player.bob)!;
    expect(ann.handicapExact).toBeCloseTo(exactOff(AWAY, 12), 6);
    expect(bob.handicapExact).toBeCloseTo(exactOff(AWAY, 20), 6);
    expect([ann.playing, bob.playing]).toEqual([7, 13]);
    // CONTROL: of the rounded figures it is 6 and 14, so this can fail.
    expect([Math.round(playsOff(AWAY, 12) * 0.9), Math.round(playsOff(AWAY, 20) * 0.9)]).toEqual([6, 14]);
  });

  it("net skins do, which is money", async () => {
    /**
     * Skins are won OUTRIGHT and carry onward, so a differing stroke does not
     * shade a total — it moves a hole, and every hole after it that was carried.
     * This pot's strokes came off the host club's 144 slope while the board that
     * names the winners used the away club's 105.
     *
     * Asserted through the view's own `result`, which is what the settle-up and
     * the Prizes screen read, rather than through a helper only this test calls.
     */
    const view = await skinsPotFor(eventId, awayRoundId, true, "full", "");
    expect(view, "no pot view came back").not.toBeNull();
    expect([...view!.entrantIds].sort()).toEqual([player.ann, player.bob].sort());

    const bobsHoles = view!.holes.filter((h) => h.playerId === player.bob).map((h) => h.hole);
    /**
     * WHICH HOLES, NOT WHO — and getting that wrong is worth recording, because
     * the first version of this assertion could not fail.
     *
     * It asserted that Bob holds the pot and Ann does not. Bob has the higher
     * index, so with identical gross cards he receives more strokes and wins net
     * skins off EITHER club: the mutation that priced this pot off the host was
     * run and the test stayed green. A money assertion that survives the defect
     * it names is the "plausible measurement" CLAUDE.md warns about, and only
     * mutating found it.
     *
     * What the venue actually changes is WHERE his extra strokes fall, because
     * the GAP between the two of them moves with the slope. Stroke Play's 95%
     * is applied to both, because net skins are paid on the strokes on the CARD
     * — Ajay's ruling of 2026-09-21, see the agreement test below:
     *
     *     away, slope 105   Ann 7 → 7,   Bob 15 → 14  → Bob alone on SI 8..14
     *     host, slope 144   Ann 18 → 17, Bob 28 → 27  → Bob alone on SI 1..9
     *                                                   and 18, Ann's 17
     *                                                   leaving her nothing on 18
     *
     * The stroke index here is 1..18 in hole order. The two sets share NO hole,
     * so any one of them settles it; holes 14 and 1 are asserted because they
     * settle it in both directions and keep this clear of carry arithmetic.
     */
    expect(bobsHoles.length, "nobody won a net skin, so this asserts nothing").toBeGreaterThan(0);
    expect(bobsHoles, "hole 14 is only Bob's when the pot is priced off the AWAY club").toContain(14);
    expect(bobsHoles, "hole 1 is Bob's only when the pot is priced off the HOST club").not.toContain(
      1,
    );
    // Ann receives fewer strokes than Bob at either venue, so she wins nothing
    // with identical cards. Stated so the two assertions above are not read as
    // being about her.
    expect(view!.holes.filter((h) => h.playerId === player.ann)).toEqual([]);
  });

  it("the public skins board does too, which is a different reader again", async () => {
    /**
     * `skinsBoard` prices through `points-standings.ts`, which fetched the whole
     * stage row and still passed no per-stage map to `strokeHandicapResolver` —
     * so every league night was priced off whichever set the tournament had
     * configured. It is the third fixed reader and the only one the sweep
     * covered without a value behind it.
     *
     * Asserted on the holes Bob is alone on, which distinguishes the two venues
     * unambiguously:
     *
     *     away, slope 105   Ann 7, Bob 15 → playing 7 and 14 → alone on 8..14
     *     host, slope 144   Ann 18, Bob 28 → playing 17 and 27 → alone on 1..9
     *                       and 18, because Ann's 17 leaves her nothing on SI 18
     *
     * Those two sets share no hole at all, so this cannot pass off the wrong
     * club however the rounding falls.
     */
    const board = await skinsBoard(eventId, awayRoundId, 18, true, SI);
    const holes = board.outcome.holes
      .filter((h) => h.playerId === player.bob)
      .map((h) => h.hole)
      .sort((a, b) => a - b);
    expect(holes.length, "the board names no winner, so this asserts nothing").toBeGreaterThan(0);
    expect(holes, "the board priced this round off the HOST club").toContain(14);
    expect(holes, "hole 1 is Bob's only off the host club's slope").not.toContain(1);
  });

  it("and the board and the MONEY name the same holes", async () => {
    /**
     * THE PAIR CLAUDE.md RECORDS AS HAVING DIVERGED ONCE, now pinned to agree.
     *
     * They diverged again, on a different axis, and this test spent a day
     * asserting the divergence rather than either answer:
     *
     *     the money   `skinsPotFor`   COURSE handicap  → Bob alone on 8..15
     *     the board   `skinsBoard`    PLAYING handicap → Bob alone on 8..14
     *
     * `skinsPotFor` handed `roundHandicapOf(...)` straight to `playSkins`;
     * `skinsBoard` goes through `strokeHandicapResolver`, whose last line applies
     * `effectiveAllowance` — 95% for Stroke Play. Bob's 15 became 14 and Ann's 7
     * stayed 7, so the gap shrank from 8 to 7 and hole 15 changed hands. Skins
     * are won outright and carry onward, so that is a different player holding
     * the pot from the one the club's own board named.
     *
     * DECIDED 2026-09-21 by Ajay: "just go with the standard way golf clubs do."
     * WHS runs Index -> Course Handicap -> allowance -> PLAYING handicap, and the
     * Playing Handicap is the number written on the card — the one figure a
     * player plays off for the round. A club running a medal with a skins pot
     * alongside does not compute a second handicap for the skins. So the pot
     * applies the allowance now, and the two readers answer the same question the
     * same way.
     *
     * ASSERTED, NOT MERGED. The two still compute independently — consolidating
     * them would make them agree whether or not they are right, which is
     * `pin-two-readers-dont-merge-them`. So this pins the AGREEMENT, and the
     * values either side of it are pinned to the WHS arithmetic by the tests
     * above, which is what stops two wrong readers nodding at each other.
     */
    const view = await skinsPotFor(eventId, awayRoundId, true, "full", "");
    const board = await skinsBoard(eventId, awayRoundId, 18, true, SI);
    const bobs = (holes: ReadonlyArray<{ hole: number; playerId: string | null }>) =>
      holes
        .filter((h) => h.playerId === player.bob)
        .map((h) => h.hole)
        .sort((a, b) => a - b);

    const money = bobs(view!.holes);
    const shown = bobs(board.outcome.holes);
    expect(money.length, "neither reader named a winner, so this asserts nothing").toBeGreaterThan(
      0,
    );
    expect(money, "the settle-up and the public board name different skin winners").toEqual(shown);
    /**
     * AND THE AGREED ANSWER IS THE PLAYING HANDICAP'S, not the Course
     * Handicap's — which is the half that makes this more than "the two match".
     *
     * Bob plays off 15 before the allowance and 14 after, so on the card he is
     * alone on stroke index 8..14 and hole 15 is halved. Asserting hole 15 is
     * NOT his is what would catch both readers moving back to the full Course
     * Handicap together.
     */
    expect(money, "hole 15 is only Bob's off the full Course Handicap").not.toContain(15);
    expect(money, "hole 14 is his once the allowance is applied").toContain(14);
  });

  it("and the board and the round's screen agree on every round", async () => {
    /**
     * THE TWO READERS, PINNED. The values above are pinned to the WHS
     * arithmetic so this cannot be satisfied by breaking both; this catches a
     * later change to either the day it is made.
     */
    const state = await loadEventState(eventId);
    for (const stageId of [homeRoundId, awayRoundId, awayTeamRoundId]) {
      const rows = await roundHandicapsFor(eventId, stageId);
      const row = rows.find((r) => r.playerId === player.ann)!;
      const allowance = stageId === awayTeamRoundId ? 90 : 95;
      // Off the figure BEFORE rounding, which the screen now carries beside the
      // whole number. This took the allowance of `row.handicap` itself — the
      // arithmetic the board no longer does, and a stroke out on the away round.
      expect(row.allowance).toBe(allowance);
      expect(
        playingHandicapFrom(row.exact, allowance),
        `round ${stageId} disagrees between its screen and its board`,
      ).toBe(state!.strokeHandicapFor(player.ann, stageId));
    }
  });
});

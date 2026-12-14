import { beforeEach, describe, expect, it, vi } from "vitest";
import { cutFixture, SECRETARY, type More } from "./cut-fixture";

/**
 * TWO PLAYERS LEVEL ON EVERYTHING, AND THE CLUB PARTS THEM ON THE LOWER HANDICAP INDEX (ruling 9, 14 Dec 2026): the board, the
 * cut, the play-off seeds, the week sheet, the report, the prizes, the season and the phone say one thing. The real services
 * and actions over a database in memory.
 *
 * Two groups of five, every match won 10 and 8. a1 and b1 have four wins and share first; a2 and b2 have three and are level on
 * every step there is. Off a set rated 72.0, slope 120, par 72, Index x 120 / 113: 10.1 gives 10.73 and 10.4 gives 11.04, so
 * both play off 11. The board went by that 11 and the cut by the index. a2 was entered before b2, so a list that leaves them
 * level, or sends one through on the order of entry, has a2 first.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/auth", () => ({ getSession: async () => SECRETARY, setActiveEvent: async () => {} }));
vi.mock("@/lib/services/push", async (real) => ({ ...(await real<object>()), sendPushTo: async () => {} }));

const { generateNextRound } = await import("@/app/actions/tournament");
const { loadEventState } = await import("@/lib/services/tournament");
const { finishingPositions } = await import("@/lib/services/finish-order");
const { liveBoard } = await import("@/lib/services/live-board");
const { eventReport } = await import("@/lib/services/event-report");
const { prizeFieldFor } = await import("@/lib/services/prize-field");
const { matchTableAfter } = await import("@/lib/services/week-view");
const { roundRobinCutOf } = await import("@/lib/services/regroup");
const { meFor } = await import("@/lib/services/me");
const { exportRank } = await import("@/lib/domain/csv-export");

const F = cutFixture(fake);
beforeEach(F.clear);
const ON_THE_INDEX = JSON.stringify(["lower-handicap"]);
const NO_INDEX: More = { handicap: 0, handicapSource: "none" };

const event = (a2: More, b2: More, r2: More = { type: "Round Robin", format: "Match Play", scoringBasis: "net", cutScope: "overall", cutCount: 3, cutTies: "countback" }) => {
  F.twoGroups(r2);
  fake.add("Tee", { id: "t1", courseId: "c1", name: "White", courseRating: 72, slopeRating: 120, par: 72 });
  F.set("Event", "e", { defaultTeeId: "t1", tiebreakers: ON_THE_INDEX });
  F.set("Player", "a2", a2);
  F.set("Player", "b2", b2);
};
/** The one round, and the tournament final. */
const overAfterOne = (completedAt = "2026-12-20T20:00:00Z") => {
  fake.db.Stage = fake.db.Stage.filter((s) => s.id === "r1");
  F.set("Stage", "r1", { closedAt: new Date("2026-06-06T18:00:00Z") });
  F.set("Event", "e", { status: "completed", completedAt: new Date(completedAt) });
};
const load = async (round?: string) => (await loadEventState("e", round))!;
const given = (stageId: string, playerId: string, override: number) => fake.add("RoundHandicap", { eventId: "e", stageId, playerId, override });
const placeOn = async (round: string, name: string) => (await liveBoard("e", round))!.rows.find((r) => r.name === `zz ${name}`)!.rank;
/**
 * The places of Round 1's table ONCE ROUND 2 IS DRAWN. An event of matches has one board, the round being played's, and from
 * the draw that is Round 2's, which starts level with nobody placed until somebody plays. Round 1's own table is then read on
 * its week sheet and in the report: `matchTableAfter`.
 */
const placesAfterRoundOne = async () => {
  const table = matchTableAfter(await load(), "r1");
  return ["a2", "b2"].map((id) => table.find((r) => r.playerId === id)!.position);
};

/** a2's place and b2's, from everybody who says one. */
const places = async () => {
  const state = await load();
  const board = (await liveBoard("e"))!;
  const report = (await eventReport("e", { kind: "staff" } as never))!;
  const prizes = prizeFieldFor(state, { step: "completed" } as never).players;
  const of = async (id: string) => {
    const row = board.rows.find((r) => r.name === `zz ${id}`)!;
    return {
      board: row.rank,
      exported: exportRank(row),
      report: report.rows.find((r) => r.name === `zz ${id}`)!.place,
      places: finishingPositions(state).find((p) => p.playerId === id)!.rank,
      prizes: prizes.find((p) => p.name === `zz ${id}`)!.place,
      week: matchTableAfter(state, "r1").find((r) => r.playerId === id)!.position,
      phone: (await meFor(state, `${id}@example.invalid`)).standing!.position,
    };
  };
  return { a2: await of("a2"), b2: await of("b2") };
};
const everywhere = (n: number, shared = false) => ({ board: n, exported: `${n}`, report: shared ? `T${n}` : `${n}`, places: n, prizes: n, week: n, phone: shared ? `T${n}` : `${n}` });

describe("the places, on every screen that says one", () => {
  it("10.4 and 10.1, both playing off 11: b2 on 10.1 is third and a2 fourth", async () => {
    event({ handicap: 10.4 }, { handicap: 10.1 });
    overAfterOne();
    expect(await places()).toEqual({ a2: everywhere(4), b2: everywhere(3) });
  });

  it("a tournament completed before 12 December keeps the third place it published as shared; CONTROL: completed on the 14th", async () => {
    event({ handicap: 10.4 }, { handicap: 10.1 });
    overAfterOne("2026-12-11T20:00:00Z");
    expect(await places()).toEqual({ a2: everywhere(3, true), b2: everywhere(3, true) });
    F.set("Event", "e", { completedAt: new Date("2026-12-14T09:00:00Z") });
    expect(await places()).toEqual({ a2: everywhere(4), b2: everywhere(3) });
  });

  it("CONTROL: 10.4 and 10.4: they share third", async () => {
    event({ handicap: 10.4 }, { handicap: 10.4 });
    overAfterOne();
    expect(await places()).toEqual({ a2: everywhere(3, true), b2: everywhere(3, true) });
  });

  it("no handicap index and 11 typed for the round: before a 12.0, and behind it with nothing typed", async () => {
    event({ handicap: 12 }, NO_INDEX);
    given("r1", "b2", 11);
    overAfterOne();
    expect(await places()).toEqual({ a2: everywhere(4), b2: everywhere(3) });

    fake.db.RoundHandicap = [];
    expect(await places(), "CONTROL: nothing typed is not nought").toEqual({ a2: everywhere(3), b2: everywhere(4) });
  });

  it("a plus player is lower than a scratch golfer, and a nine-hole 6.8 is 13.6", async () => {
    event({ handicap: 0 }, { handicap: -1.2 });
    overAfterOne();
    expect((await places()).b2).toEqual(everywhere(3));

    event({ handicap: 10.1 }, { handicap: 6.8, handicapType: "9" });
    overAfterOne();
    expect((await places()).a2).toEqual(everywhere(3));
  });
});

describe("the last place at a cut goes to the player the board has in front", () => {
  it("three go through: b2 on 10.1 does, and a2 on 10.4 does not", async () => {
    event({ handicap: 10.4 }, { handicap: 10.1 });
    expect([await placeOn("r1", "a2"), await placeOn("r1", "b2")]).toEqual([4, 3]);
    // The tie card and the cut watch read the cut before it is made: the same three, and no tie to settle.
    const { outcome } = (await roundRobinCutOf("e", "r2"))!;
    expect([[...outcome.through].sort(), outcome.undecided]).toEqual([["a1", "b1", "b2"], []]);
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(F.inMatches("r2")).toEqual(["a1", "b1", "b2"]);
  });

  it("CONTROL: 10.4 and 10.4 are still level, so neither the board nor the cut parts them", async () => {
    event({ handicap: 10.4 }, { handicap: 10.4 });
    expect([await placeOn("r1", "a2"), await placeOn("r1", "b2")]).toEqual([3, 3]);
    const r = await generateNextRound("r2");
    expect(r).toMatchObject({ ok: false });
    expect(F.matches("r2")).toEqual([]);
  });

  it("the cut made, an index changed since moves nobody on the table it was made on", async () => {
    event({ handicap: 10.4 }, { handicap: 10.1 });
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    // Worked from the ruling: no points carried and no match played, so nobody on Round 2's board has a place.
    expect([await placeOn("r1", "a1"), await placeOn("r1", "a2"), await placeOn("r1", "b2")], "the board is Round 2's now, and nobody has played it").toEqual([0, 0, 0]);
    F.set("Player", "a2", { handicap: 8.3 });
    expect(await placesAfterRoundOne()).toEqual([4, 3]);
    expect(await generateNextRound("r2", true)).toEqual({ ok: true });
    expect(F.inMatches("r2"), "and the same three go through when it is drawn again").toEqual(["a1", "b1", "b2"]);
  });

  it("the same of a player the committee gave strokes for the round: his 10.1 is kept beside them", async () => {
    event({ handicap: 10.4 }, { handicap: 10.1 });
    given("r1", "b2", 9);
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    F.set("Player", "b2", { handicap: 11 });
    expect(await placesAfterRoundOne()).toEqual([4, 3]);
    expect(await generateNextRound("r2", true)).toEqual({ ok: true });
    expect(F.inMatches("r2")).toEqual(["a1", "b1", "b2"]);
  });

  it("one write or none: the indexes cannot be kept, so the cut is not made", async () => {
    event({ handicap: 10.4 }, { handicap: 10.1 });
    fake.hooks.failing = "roundHandicap.createMany";
    try {
      await expect(generateNextRound("r2")).rejects.toThrow("stand-in");
    } finally {
      fake.hooks.failing = "";
    }
    expect(F.matches("r2")).toEqual([]);
  });

  it("CONTROL: changed before the cut is made, it is the index he has", async () => {
    event({ handicap: 10.4 }, { handicap: 10.1 });
    F.set("Player", "a2", { handicap: 8.3 });
    expect([await placeOn("r1", "a2"), await placeOn("r1", "b2")]).toEqual([3, 4]);
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(F.inMatches("r2")).toEqual(["a1", "a2", "b1"]);
  });

  it("no index, and 11 typed: through ahead of a 12.0", async () => {
    event({ handicap: 12 }, NO_INDEX);
    given("r1", "b2", 11);
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(F.inMatches("r2")).toEqual(["a1", "b1", "b2"]);
  });
});

describe("the seeds of a knockout", () => {
  it("four qualify from the table: b2 on 10.1 is seeded third and a2 on 10.4 fourth; CONTROL: the other way about", async () => {
    const seeds = async (a2: number, b2: number) => {
      event({ handicap: a2 }, { handicap: b2 }, { type: "Bracket Stage", format: "Match Play", cutEnabled: false });
      F.set("Event", "e", { qualifyMode: "overall", qualifyOverall: 4 });
      F.set("Stage", "r1", { closedAt: new Date("2026-06-06T18:00:00Z") });
      return (await load()).qualifiers.map((p) => p.id).slice(2);
    };
    expect(await seeds(10.4, 10.1)).toEqual(["b2", "a2"]);
    expect(await seeds(10.1, 10.4)).toEqual(["a2", "b2"]);
  });
});

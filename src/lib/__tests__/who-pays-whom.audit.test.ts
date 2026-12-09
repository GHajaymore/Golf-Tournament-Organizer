import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// The report reads the board, which is `unstable_cache`d and throws outside a Next request; the identity runs the real builder.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: () => {},
  revalidatePath: () => {},
}));
import { PrismaClient } from "@prisma/client";
import { moneyFor } from "@/lib/services/expenses";
import { moneyViewerOf, whoPaysWhom, whoSeesWhatIn } from "@/lib/services/who-pays-whom";
import { casualMoney, moneyWaitsFor } from "@/lib/services/casual-round";
import type { EventState } from "@/lib/services/tournament";
import { eventReport } from "@/lib/services/event-report";

/**
 * WHO PAYS WHOM, AGAINST REAL ROWS (golf money Phase 1, PR 2).
 *
 * 1. It works out nothing of its own: for staff its handovers ARE `moneyFor(...).transfers` and its people ARE
 *    `moneyFor(...).standing`, on the same rows, and the people sum to nought.
 * 2. R9, at the boundary: a player of a club's default event ("Costs handled outside the app"), a kitty event, or an event
 *    whose mode comes from a golf club's kind RECEIVES their own figure and nothing naming anybody else: no other net, no
 *    handover, no other person's paid record, no other row on a round. Asked of the function's return value, because the
 *    page hands that value whole to client components. Control: the same player in a Split event, a casual round (R12)
 *    and an event whose mode comes from a society's kind receives the whole list.
 * 3. A player who has withdrawn keeps their own lines (S14).
 * 4. Final only (R1, R13, F13): nine holes in on an open round is `waiting` with no handover, and the round is named as
 *    still to come; a contest whose winner is named while the round is out is in no figure (R13 at the sink, PR 2c) and
 *    pays once the round is closed, with the round still named until then; a Nassau's finished front nine is in the
 *    figures while the round is out. Control: the closed round has the skin.
 * 5. QA F1: a casual round (no Close) with a named contest and every card in is `complete` with nothing still to come,
 *    because the list asks the figures' own finality (`contestFinalityFor`, through `moneyFor`'s `contests[].final`).
 * 6. QA FU-F1a (Golf Pro ruling b, HOLD): a staked contest nobody has won holds the list, Completed or not: an outing
 *    contest at Completed with nobody named is `waiting` with no handover and its line names the contest; a casual round's
 *    contest with every card in and nobody named is never `complete` and never "Round 1 is still to come". Control: a
 *    winner named afterwards makes it `complete`, with the figures worked by hand.
 * 7. Fable's DISAGREE on #1629 (8 Dec 2026): the two readers that still read `moneyFor` themselves hold by the same rule.
 *    On that casual round, the round's own money (`casualMoney`, drawn on the casual screen and the money page) and the
 *    report's settle-up (`moneySections`' `pending`) show no handover and no position while the contest is unnamed; they
 *    once asked `decided && !final`, so the skins handovers printed as final and moved when Cat was named.
 *
 * Every row is a throwaway `zz` organization and event with invented names and `@example.invalid` addresses, deleted in a
 * `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/who-pays-whom.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-audit-whopays";
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const NAMES = ["Ann", "Bea", "Cat", "Dan"] as const;
type Name = (typeof NAMES)[number];
const at = (key: string, n: string) => `${TAG}.${key}.${n}@example.invalid`.toLowerCase();
const STAFF_EMAIL = `${TAG}.secretary@example.invalid`;
const card = (birdies: number[], through = 18) =>
  JSON.stringify(PARS.map((p, i) => (i >= through ? null : birdies.includes(i) ? p - 1 : p)));
/** Ann birdies the 2nd, everybody else pars round: Ann takes skins, the other three are down a stake. */
const BIRDIES: Record<Name, number[]> = { Ann: [1], Bea: [], Cat: [], Dan: [] };

const staff = { email: STAFF_EMAIL, isStaff: true };
const player = (key: string, n: Name) => moneyViewerOf({ email: at(key, n), role: "player", viewRole: "player" }, "screen");

interface Made {
  eventId: string;
  stageId: string;
  ids: Record<Name, string>;
}
const made: Record<string, Made> = {};

async function cleanup() {
  const events = await prisma.event.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.settlement.deleteMany({ where: { eventId: { in: events.map((e) => e.id) } } });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** One club, one stroke round with a 10 skins pot all four are in, every card in, the round closed unless `live`. */
async function makeEvent(
  key: string,
  o: { orgKind: string; moneyMode: string; shape?: string; live?: boolean; noSkins?: boolean; status?: string },
): Promise<Made> {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${key} outfit`, kind: o.orgKind } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${key}`,
      status: o.status ?? "live",
      moneyMode: o.moneyMode,
      shape: o.shape ?? "single",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${key}-${process.pid}`.slice(0, 60),
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
    },
  });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Stroke Play Round",
      format: "Individual Stroke Play",
      holes: 18,
      scoringBasis: "gross",
      closedAt: o.live ? null : new Date(),
    },
  });
  const pot = o.noSkins ? null : await prisma.skinsPot.create({ data: { eventId: event.id, stageId: stage.id, buyInCents: 1000, net: false } });
  const ids = {} as Record<Name, string>;
  for (const [i, n] of NAMES.entries()) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${key} ${n}`, email: at(key, n), seed: i + 1, status: "confirmed", handicap: 0 },
    });
    ids[n] = p.id;
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: card(BIRDIES[n], o.live ? 9 : 18), status: "approved" },
    });
    if (pot) await prisma.skinsEntry.create({ data: { potId: pot.id, playerId: p.id, confirmed: true } });
  }
  // Two paid records: Bea's to Ann, and one between two other people that Bea must never receive.
  await prisma.settlement.create({ data: { eventId: event.id, fromPlayerId: ids.Bea, toPlayerId: ids.Ann, cents: 300, recordedBy: "staff" } });
  await prisma.settlement.create({ data: { eventId: event.id, fromPlayerId: ids.Cat, toPlayerId: ids.Dan, cents: 100, recordedBy: "staff" } });
  return { eventId: event.id, stageId: stage.id, ids };
}

const WITHHELD = ["none", "float", "inherit-club"] as const;
const SEES = ["split", "casual", "inherit-society"] as const;

beforeAll(async () => {
  await cleanup();
  made.none = await makeEvent("none", { orgKind: "club", moneyMode: "none" });
  made.float = await makeEvent("float", { orgKind: "club", moneyMode: "float" });
  made["inherit-club"] = await makeEvent("inherit-club", { orgKind: "club", moneyMode: "" });
  made.split = await makeEvent("split", { orgKind: "club", moneyMode: "split" });
  made.casual = await makeEvent("casual", { orgKind: "club", moneyMode: "", shape: "match" });
  made["inherit-society"] = await makeEvent("inherit-society", { orgKind: "community", moneyMode: "" });
}, 300_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("it works out nothing of its own", () => {
  it.each([...WITHHELD, ...SEES])("%s: staff receive moneyFor's handovers and standing, unchanged, summing to nought", async (key) => {
    const { eventId } = made[key];
    const [got, view] = await Promise.all([whoPaysWhom({ eventId, viewer: staff }), moneyFor(eventId, STAFF_EMAIL, { isStaff: true })]);
    expect(got.state).toBe("complete");
    expect(got.handovers.length, "the fixture has no money, so this test cannot see any").toBeGreaterThan(0);
    expect(got.handovers.map(({ fromPlayerId, toPlayerId, cents }) => ({ fromPlayerId, toPlayerId, cents }))).toEqual(
      view.transfers.map(({ fromPlayerId, toPlayerId, cents }) => ({ fromPlayerId, toPlayerId, cents })),
    );
    expect(got.handovers.every((h) => h.fromKind === "player" && h.toKind === "player" && h.mayMarkPaid)).toBe(true);
    expect(got.people).toEqual(view.standing);
    expect(got.people.reduce((a, p) => a + p.netCents, 0)).toBe(0);
    expect(got.paid.length).toBe(2);
    expect(got.ledger).not.toBeNull();
  });
});

describe("R9: what a player of a club's default or kitty event receives", () => {
  it.each(WITHHELD)("%s: Bea receives her own figure and nothing naming anybody else", async (key) => {
    const { eventId, ids } = made[key];
    const got = await whoPaysWhom({ eventId, viewer: player(key, "Bea") });
    const own = await moneyFor(eventId, at(key, "Bea"));
    expect(got.seesEveryone).toBe(false);
    expect(got.handovers, "a handover reached a player of a club's default event").toEqual([]);
    expect(got.people.map((p) => p.playerId)).toEqual([ids.Bea]);
    expect(got.people[0].netCents).toBe(own.netCents);
    expect(got.you?.netCents).toBe(own.netCents);
    expect(got.ledger, "the whole MoneyView was handed to a player").toBeNull();
    expect(got.paid.map((p) => [p.fromPlayerId, p.toPlayerId])).toEqual([[ids.Bea, ids.Ann]]);
    expect(got.rounds.outingStanding.map((s) => s.playerId).every((id) => id === ids.Bea)).toBe(true);
    for (const r of got.rounds.rounds) expect(r.standing.every((s) => s.playerId === ids.Bea), r.label).toBe(true);
    // The whole value the page receives, less her own paid record (which names Ann, its other party).
    const sent = JSON.stringify({ ...got, paid: [] });
    for (const other of ["Ann", "Cat", "Dan"]) expect(sent, `${other} reached Bea`).not.toContain(`${TAG} ${key} ${other}`);
    for (const other of [ids.Ann, ids.Cat, ids.Dan]) expect(sent).not.toContain(other);
  });

  it.each(WITHHELD)("%s: CONTROL, the organizer of the same event receives the whole list", async (key) => {
    const got = await whoPaysWhom({ eventId: made[key].eventId, viewer: staff });
    expect(got.seesEveryone).toBe(true);
    expect(got.people.length).toBe(4);
    expect(got.rounds.rounds[0].standing.length).toBeGreaterThan(1);
  });

  it.each(SEES)("%s: CONTROL, Bea receives the handovers (Split, a casual round, a society's own mode)", async (key) => {
    const { eventId } = made[key];
    const [got, asStaff] = await Promise.all([whoPaysWhom({ eventId, viewer: player(key, "Bea") }), whoPaysWhom({ eventId, viewer: staff })]);
    expect(got.seesEveryone).toBe(true);
    expect(got.handovers.map((h) => [h.fromPlayerId, h.toPlayerId, h.cents])).toEqual(asStaff.handovers.map((h) => [h.fromPlayerId, h.toPlayerId, h.cents]));
    expect(got.people).toEqual(asStaff.people);
    expect(got.ledger).not.toBeNull();
    // Mark paid is offered on her own lines only.
    for (const h of got.handovers) expect(h.mayMarkPaid).toBe(h.fromPlayerId === made[key].ids.Bea || h.toPlayerId === made[key].ids.Bea);
  });

  it("the viewer rule is asked of the mode in force, and an organizer previewing as a player is handed a player's", async () => {
    expect((await whoSeesWhatIn(made["inherit-club"].eventId, player("inherit-club", "Bea"))).mode).toBe("none");
    expect((await whoSeesWhatIn(made["inherit-society"].eventId, player("inherit-society", "Bea"))).mode).toBe("split");
    const previewing = { email: STAFF_EMAIL, role: "admin" as const, viewRole: "player" as const };
    expect(moneyViewerOf(previewing, "screen").isStaff).toBe(false);
    expect(moneyViewerOf(previewing, "action").isStaff).toBe(true);
    const got = await whoPaysWhom({ eventId: made.none.eventId, viewer: moneyViewerOf(previewing, "screen") });
    expect(got.handovers).toEqual([]);
    expect(got.people).toEqual([]);
  });

  it("the sentence names who collected in the outfit's own word", async () => {
    expect((await whoPaysWhom({ eventId: made.none.eventId, viewer: staff })).sentence).toContain("If the club already collected the entry money");
    expect((await whoPaysWhom({ eventId: made.casual.eventId, viewer: staff })).sentence).toContain("If the organizers already collected");
  });

  it("a player who has withdrawn keeps their own lines, and still receives nobody else's", async () => {
    const { eventId, ids } = made.none;
    await prisma.player.update({ where: { id: ids.Dan }, data: { status: "withdrawn" } });
    const got = await whoPaysWhom({ eventId, viewer: player("none", "Dan") });
    const own = await moneyFor(eventId, at("none", "Dan"));
    expect(got.you, "a withdrawn player lost their money").not.toBeNull();
    expect(got.you!.netCents).toBe(own.netCents);
    expect(got.people.map((p) => p.playerId)).toEqual([ids.Dan]);
    expect(got.paid.map((p) => [p.fromPlayerId, p.toPlayerId])).toEqual([[ids.Cat, ids.Dan]]);
    expect(got.handovers).toEqual([]);
  });
});

describe("final only: what the list holds while a round is out (R1, R13, F13)", () => {
  let live: Made;
  beforeAll(async () => {
    live = await makeEvent("live", { orgKind: "club", moneyMode: "split", live: true });
    await prisma.settlement.deleteMany({ where: { eventId: live.eventId } });
  }, 120_000);

  it("nine holes in on an open round: waiting, no handover, nobody up or down, the round still to come", async () => {
    const got = await whoPaysWhom({ eventId: live.eventId, viewer: staff });
    expect(got.state).toBe("waiting");
    expect(got.handovers).toEqual([]);
    expect(got.people.every((p) => p.netCents === 0)).toBe(true);
    expect(got.waitingFor).toEqual([got.rounds.rounds[0].label]);
    expect(got.stillToCome, "only a so-far list says what is to come").toBe("");
  });

  it("a staked contest with its winner named while the round is out is not in the figures (R13), and the round is still to come", async () => {
    const contest = await prisma.contest.create({
      data: { eventId: live.eventId, stageId: live.stageId, kind: "closest", name: `${TAG} closest`, hole: 3, buyInCents: 500, entryMode: "opt-in" },
    });
    for (const n of NAMES) await prisma.contestEntry.create({ data: { contestId: contest.id, playerId: live.ids[n], confirmed: true, won: n === "Cat" } });
    const got = await whoPaysWhom({ eventId: live.eventId, viewer: staff });
    // R13 at the sink (PR 2c, #1579): a winner named on an open round is only leading, so the contest pays and charges
    // nobody yet. Nine holes in, the skins pot is not final either: nobody is up or down, no handover, the list waits.
    expect(got.people.find((p) => p.playerId === live.ids.Cat)!.netCents, "a leader on an open round is paid (R13)").toBe(0);
    expect(got.people.every((p) => p.netCents === 0)).toBe(true);
    expect(got.state).toBe("waiting");
    expect(got.handovers).toEqual([]);
    expect(got.waitingFor, "R13: a contest on an open round keeps the round to come").toEqual([got.rounds.rounds[0].label]);
    expect(got.stillToCome, "only a so-far list says what is to come").toBe("");
    const cat = await whoPaysWhom({ eventId: live.eventId, viewer: player("live", "Cat") });
    expect(cat.you!.netCents).toBe(0);
    expect(cat.you!.gamesRemainderCents, "a contest that is only leading is in no figure, so there is no remainder").toBe(0);
  });

  it("R13: every card in is not final for a round with a contest; the committee's close is", async () => {
    for (const n of NAMES) {
      await prisma.scorecard.updateMany({ where: { eventId: live.eventId, playerId: live.ids[n] }, data: { strokes: card(BIRDIES[n]) } });
    }
    const allIn = await whoPaysWhom({ eventId: live.eventId, viewer: staff });
    expect(allIn.state, "the last group through is not final").toBe("so-far");
    // By hand: skins 4 x 10 = 40, every card in, Ann's birdie takes it: Ann +30, the rest -10. The contest (4 x 5, Cat
    // named) is still only leading, so Cat is down her skins stake and nothing else.
    expect(allIn.people.find((p) => p.playerId === live.ids.Cat)!.netCents, "a leader on an open round is paid (R13)").toBe(-1000);
    await prisma.stage.update({ where: { id: live.stageId }, data: { closedAt: new Date() } });
    const closed = await whoPaysWhom({ eventId: live.eventId, viewer: staff });
    expect(closed.state).toBe("complete");
    expect(closed.waitingFor).toEqual([]);
    expect(closed.people.find((p) => p.playerId === live.ids.Ann)!.netCents, "CONTROL: the closed round's skin is in").toBeGreaterThan(0);
    // Closed, the contest is final: Cat -10 + 15 = +5; Ann +30 - 5 = +25; Bea and Dan -10 - 5 = -15 each. Sum 0.
    const net = (n: Name) => closed.people.find((p) => p.playerId === live.ids[n])!.netCents;
    expect([net("Ann"), net("Bea"), net("Cat"), net("Dan")], "the closed round's contest is not in the figures").toEqual([2500, -1500, 500, -1500]);
  });

  it("a staked contest on the whole event is never named as to come, and holds the list short of complete until it is final", async () => {
    const longest = await prisma.contest.create({
      data: { eventId: live.eventId, stageId: "", kind: "longest", name: `${TAG} season long drive`, hole: 0, buyInCents: 500, entryMode: "opt-in" },
    });
    for (const n of NAMES) await prisma.contestEntry.create({ data: { contestId: longest.id, playerId: live.ids[n], confirmed: true, won: false } });
    const got = await whoPaysWhom({ eventId: live.eventId, viewer: staff });
    expect(got.state).toBe("so-far");
    expect(got.waitingFor).toEqual([]);
    await prisma.event.update({ where: { id: live.eventId }, data: { status: "completed" } });
    // FU-F1a (Golf Pro ruling b, HOLD): Completed with nobody named is NOT final, so the list is not complete, and its line
    // names the contest (never "still to come").
    const unwon = await whoPaysWhom({ eventId: live.eventId, viewer: staff });
    expect(unwon.state, "an outing contest nobody won read complete at Completed (FU-F1a)").toBe("so-far");
    expect(unwon.noWinnerYet).toEqual([`${TAG} season long drive`]);
    expect(unwon.stillToCome).toBe(`No winner named yet for ${TAG} season long drive.`);
    // CONTROL: Dan named at Completed: final, the list is complete.
    await prisma.contestEntry.updateMany({ where: { contestId: longest.id, playerId: live.ids.Dan }, data: { won: true } });
    const named = await whoPaysWhom({ eventId: live.eventId, viewer: staff });
    expect(named.state).toBe("complete");
    expect(named.stillToCome).toBe("");
  });
});

describe("a Nassau's finished front nine, while the round is out (F13)", () => {
  const ids: Record<string, string> = {};
  let eventId = "";
  beforeAll(async () => {
    const org = await prisma.organization.create({ data: { name: `${TAG} nassau outfit`, kind: "club" } });
    const course = await prisma.course.create({
      data: {
        organizationId: org.id,
        name: `${TAG} course`,
        city: "",
        pars: JSON.stringify(new Array(18).fill(4)),
        yards: JSON.stringify(new Array(18).fill(400)),
        strokeIndex: JSON.stringify(SI),
      },
    });
    const event = await prisma.event.create({
      data: {
        organizationId: org.id,
        name: `${TAG} nassau`,
        dates: "",
        course: `${TAG} course`,
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-nassau-${process.pid}`.slice(0, 60),
        customPars: JSON.stringify(new Array(18).fill(4)),
        customYards: JSON.stringify(new Array(18).fill(400)),
        customStrokeIndex: JSON.stringify(SI),
        moneyMode: "split",
        status: "live",
        shape: "single",
        format: "match",
        courseId: course.id,
      },
    });
    eventId = event.id;
    await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
    const stage = await prisma.stage.create({
      data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18, nine: "full", scoringBasis: "gross", courseId: course.id },
    });
    const group = await prisma.group.create({ data: { eventId, name: "A", position: 0 } });
    for (const [i, who] of ["won", "lost"].entries()) {
      const p = await prisma.player.create({
        data: { eventId, groupId: group.id, name: `${TAG} nassau ${who}`, email: at("nassau", who), handicap: 0, handicapType: "18", status: "confirmed", seed: i + 1 },
      });
      ids[who] = p.id;
    }
    await prisma.match.create({
      data: {
        eventId,
        stageId: stage.id,
        groupId: group.id,
        round: 1,
        playerAId: ids.won,
        playerBId: ids.lost,
        holes: JSON.stringify(["A", "A", "A", "A", "A", "H", "H", "H", "H", ...new Array(9).fill(null)]),
      },
    });
    await prisma.sideGame.create({ data: { eventId, stageId: stage.id, kind: "nassau", buyInCents: 1000, entryMode: "opt-out" } });
  }, 120_000);

  it("is in the figures and the handovers while the round is still to come, as moneyFor has it", async () => {
    const [got, view] = await Promise.all([whoPaysWhom({ eventId, viewer: staff }), moneyFor(eventId, STAFF_EMAIL, { isStaff: true })]);
    expect(got.people).toEqual(view.standing);
    const won = got.people.find((p) => p.playerId === ids.won)?.netCents ?? 0;
    expect(won, "the settled front nine is not in the figures").toBeGreaterThan(0);
    expect(got.state).toBe("so-far");
    expect(got.handovers.map((h) => [h.fromPlayerId, h.toPlayerId, h.cents])).toEqual([[ids.lost, ids.won, won]]);
    expect(got.waitingFor).toEqual([got.rounds.rounds[0].label]);
  });
});

/**
 * QA F1 (8 Dec 2026): A CASUAL ROUND'S CONTEST IS FINAL WITH ITS CARDS, AND THE LIST SAYS SO. A casual round has no Close,
 * so its contest is final once every card is in and a winner is named (Golf Product Lead's casual close,
 * `contestMoneyIsFinal`). The figures already paid it then; the list asked a second, closed-round-only copy of R13, stayed
 * "so-far" and printed "Round 1 is still to come." beside handovers that were final. Worked by hand: skins 4 x 10 = 40 to
 * Ann (her birdie on the 2nd), Ann +30, the rest -10; the closest to the pin 4 x 5 = 20 to Cat, Cat +15, the rest -5.
 * Ann +25, Bea -15, Cat +5, Dan -15 (sum 0). Settled in at most three payments: $25 reaches Ann, $5 reaches Cat, and Bea
 * and Dan each hand over $15. The tournament control (the same facts on an event with a Close) is the "final only" block
 * above: every card in and Cat named is "so-far" with the round still to come until the committee closes it.
 */
describe("QA F1: a casual round with a named contest and every card in is complete, with nothing still to come", () => {
  let casual: Made;
  beforeAll(async () => {
    casual = await makeEvent("casual-contest", { orgKind: "club", moneyMode: "", shape: "match", live: true });
    await prisma.settlement.deleteMany({ where: { eventId: casual.eventId } });
    const contest = await prisma.contest.create({
      data: { eventId: casual.eventId, stageId: casual.stageId, kind: "closest", name: `${TAG} casual closest`, hole: 3, buyInCents: 500, entryMode: "opt-in" },
    });
    for (const n of NAMES) await prisma.contestEntry.create({ data: { contestId: contest.id, playerId: casual.ids[n], confirmed: true, won: n === "Cat" } });
  }, 120_000);

  it("CONTROL: nine holes in, Cat named: the casual contest is not final either, so the list waits and names the round", async () => {
    const got = await whoPaysWhom({ eventId: casual.eventId, viewer: staff });
    expect(got.state).toBe("waiting");
    expect(got.handovers).toEqual([]);
    expect(got.waitingFor).toEqual([got.rounds.rounds[0].label]);
  });

  it("every card in, Cat named, nothing pressed: complete, stillToCome empty, and the handovers are the final figures", async () => {
    for (const n of NAMES) {
      await prisma.scorecard.updateMany({ where: { eventId: casual.eventId, playerId: casual.ids[n] }, data: { strokes: card(BIRDIES[n]) } });
    }
    const [got, view] = await Promise.all([
      whoPaysWhom({ eventId: casual.eventId, viewer: staff }),
      moneyFor(casual.eventId, STAFF_EMAIL, { isStaff: true }),
    ]);
    expect(view.contests.find((c) => c.name === `${TAG} casual closest`)?.final, "the figures hold the casual contest as final").toBe(true);
    expect(got.state, "the list disagrees with the figures (F1)").toBe("complete");
    expect(got.waitingFor).toEqual([]);
    expect(got.stillToCome, "\"is still to come\" printed beside final handovers (F1)").toBe("");
    const net = (n: Name) => got.people.find((p) => p.playerId === casual.ids[n])!.netCents;
    expect([net("Ann"), net("Bea"), net("Cat"), net("Dan")]).toEqual([2500, -1500, 500, -1500]);
    expect(got.handovers.map(({ fromPlayerId, toPlayerId, cents }) => ({ fromPlayerId, toPlayerId, cents }))).toEqual(
      view.transfers.map(({ fromPlayerId, toPlayerId, cents }) => ({ fromPlayerId, toPlayerId, cents })),
    );
    expect(got.handovers.length).toBe(3);
    const to = (n: Name) => got.handovers.filter((h) => h.toPlayerId === casual.ids[n]).reduce((a, h) => a + h.cents, 0);
    const from = (n: Name) => got.handovers.filter((h) => h.fromPlayerId === casual.ids[n]).reduce((a, h) => a + h.cents, 0);
    expect([to("Ann"), to("Cat"), from("Bea"), from("Dan")]).toEqual([2500, 500, 1500, 1500]);
  });
});

/**
 * QA FU-F1a, the Golf Pro's ruling b (HOLD, 8 Dec 2026): A STAKED CONTEST NOBODY HAS WON HOLDS THE LIST, COMPLETED OR NOT.
 * Worked by hand: an outing, no other game; Ann, Bea, Cat and Dan each put $5 on a closest to the pin on the 3rd across
 * the whole event (stageId ""), a $20 pot. Nobody hits the green and the tournament is Completed. Nobody is named, so the
 * contest is not final (`contestMoneyIsFinal`): nobody is up or down, no handover, and the list waits naming the
 * contest. The committee then names Bea: Bea takes $20 having put in $5, +$15; Ann, Cat and Dan are each out $5, -$5;
 * sum 0; three handovers of $5, each to Bea. Before the fix the list read `complete` with nobody named, because the
 * outing count asked only "is the tournament Completed".
 */
describe("FU-F1a: an outing contest nobody won keeps the settle-up waiting at Completed", () => {
  let outing: Made;
  let contestId = "";
  beforeAll(async () => {
    outing = await makeEvent("outing-unwon", { orgKind: "club", moneyMode: "split", noSkins: true, status: "completed" });
    await prisma.settlement.deleteMany({ where: { eventId: outing.eventId } });
    const contest = await prisma.contest.create({
      data: { eventId: outing.eventId, stageId: "", kind: "closest", name: `${TAG} outing closest`, hole: 3, buyInCents: 500, entryMode: "opt-in" },
    });
    contestId = contest.id;
    for (const n of NAMES) await prisma.contestEntry.create({ data: { contestId, playerId: outing.ids[n], confirmed: true, won: false } });
  }, 120_000);

  it("4 x $5, nobody on the green, Completed: waiting, no handovers, the line names the contest", async () => {
    const [got, view] = await Promise.all([whoPaysWhom({ eventId: outing.eventId, viewer: staff }), moneyFor(outing.eventId, STAFF_EMAIL, { isStaff: true })]);
    expect(view.contests.find((c) => c.id === contestId)?.final, "the figures hold the unwon contest as not final").toBe(false);
    expect(got.state, "the list said complete while the figures held the contest open (FU-F1a)").toBe("waiting");
    expect(got.handovers).toEqual([]);
    // Four rows, so the `every` below cannot pass on an empty list.
    expect(got.people).toHaveLength(4);
    expect(got.people.every((p) => p.netCents === 0)).toBe(true);
    expect(got.waitingFor).toEqual([]);
    expect(got.noWinnerYet).toEqual([`${TAG} outing closest (hole 3)`]);
    expect(got.stillToCome).toBe(`No winner named yet for ${TAG} outing closest (hole 3).`);
  });

  it("CONTROL: Bea named afterwards, at Completed: complete, Bea +$15, the others -$5, three handovers of $5 to Bea", async () => {
    await prisma.contestEntry.updateMany({ where: { contestId, playerId: outing.ids.Bea }, data: { won: true } });
    const got = await whoPaysWhom({ eventId: outing.eventId, viewer: staff });
    expect(got.state).toBe("complete");
    expect(got.stillToCome).toBe("");
    const net = (n: Name) => got.people.find((p) => p.playerId === outing.ids[n])!.netCents;
    expect([net("Ann"), net("Bea"), net("Cat"), net("Dan")]).toEqual([-500, 1500, -500, -500]);
    expect(got.handovers.map((h) => [h.fromPlayerId, h.toPlayerId, h.cents]).sort()).toEqual(
      [[outing.ids.Ann, outing.ids.Bea, 500], [outing.ids.Cat, outing.ids.Bea, 500], [outing.ids.Dan, outing.ids.Bea, 500]].sort(),
    );
  });
});

/**
 * The same ruling on a casual round's own contest: every card in, a staked closest to the pin on the round with nobody
 * named. Not final by the one rule, so never complete; the golf is over, so the line names the contest and never
 * "Round 1 is still to come". By hand: skins 4 x $10 = $40 to Ann (her birdie on the 2nd), Ann +$30, the rest -$10;
 * the contest pays nobody yet. Three handovers of $10 to Ann.
 */
describe("FU-F1a: a casual round with every card in and a contest nobody won", () => {
  let casual: Made;
  let contestId = "";
  beforeAll(async () => {
    casual = await makeEvent("casual-unwon", { orgKind: "club", moneyMode: "", shape: "match" });
    await prisma.settlement.deleteMany({ where: { eventId: casual.eventId } });
    const contest = await prisma.contest.create({
      data: { eventId: casual.eventId, stageId: casual.stageId, kind: "closest", name: `${TAG} casual unwon`, hole: 3, buyInCents: 500, entryMode: "opt-in" },
    });
    contestId = contest.id;
    for (const n of NAMES) await prisma.contestEntry.create({ data: { contestId, playerId: casual.ids[n], confirmed: true, won: false } });
  }, 120_000);

  it("so-far with the skins handovers, the contest named, never 'Round 1 is still to come'", async () => {
    const got = await whoPaysWhom({ eventId: casual.eventId, viewer: staff });
    expect(got.state).toBe("so-far");
    expect(got.waitingFor).toEqual([]);
    expect(got.noWinnerYet).toEqual([`${TAG} casual unwon (hole 3)`]);
    expect(got.stillToCome).toBe(`No winner named yet for ${TAG} casual unwon (hole 3).`);
    const net = (n: Name) => got.people.find((p) => p.playerId === casual.ids[n])!.netCents;
    expect([net("Ann"), net("Bea"), net("Cat"), net("Dan")]).toEqual([3000, -1000, -1000, -1000]);
  });

  it("the casual round's own money (casualMoney) is NOT final: no handover, no position, while the contest is unnamed", async () => {
    const cash = await casualMoney(casual.eventId, STAFF_EMAIL);
    expect(cash.anyGame).toBe(true);
    expect(cash.final, "every card in and a staked contest unnamed read as final (Fable, #1629)").toBe(false);
    expect(cash.handovers, "the skins handovers printed as final; naming Cat moves them").toEqual([]);
    expect(cash.positions).toEqual([]);
  });

  it("the sentence shown with every card in and the contest unnamed NAMES the contest, not 'every card is in' (Fable C-words)", async () => {
    const cash = await casualMoney(casual.eventId, STAFF_EMAIL);
    expect(cash.waitingOnSideGames).toEqual([`${TAG} casual unwon (hole 3)`]);
    // The very sentence both screens draw (`moneyWaitsFor`); the state argument is not read when a side game waits.
    const sentence = moneyWaitsFor({} as EventState, cash.nassau, cash.waitingOnSideGames);
    expect(sentence).toBe(`Who pays whom shows here once every side game has its winner. No winner named yet for ${TAG} casual unwon (hole 3).`);
    expect(sentence).not.toMatch(/every card is in/);
  });

  it("the report's settle-up waits too: no settle-up, no standing, and the one line names the side game still to be decided", async () => {
    const r = (await eventReport(casual.eventId, { kind: "staff", email: STAFF_EMAIL }))!;
    expect(r, "the casual round has no report").not.toBeNull();
    expect(r.settleUp, "a settle-up drawn while a staked contest has nobody named (Fable, #1629)").toBeNull();
    expect(r.standing).toBeNull();
    expect(r.moneyPending).toBe(`Side games settle once every side game has its winner. No winner named yet for ${TAG} casual unwon (hole 3).`);
  });

  it("CONTROL: Cat named: complete, and the contest is in the figures", async () => {
    await prisma.contestEntry.updateMany({ where: { contestId, playerId: casual.ids.Cat }, data: { won: true } });
    const got = await whoPaysWhom({ eventId: casual.eventId, viewer: staff });
    expect(got.state).toBe("complete");
    expect(got.stillToCome).toBe("");
    const net = (n: Name) => got.people.find((p) => p.playerId === casual.ids[n])!.netCents;
    expect([net("Ann"), net("Bea"), net("Cat"), net("Dan")]).toEqual([2500, -1500, 500, -1500]);
  });

  it("CONTROL: Cat named: casualMoney is final, Ann +$25, Cat +$5, Bea and Dan -$15 each, and the report draws its settle-up", async () => {
    const cash = await casualMoney(casual.eventId, STAFF_EMAIL);
    expect(cash.final).toBe(true);
    // CONTROL for the waiting sentence: all final, nothing to wait on, so no side-game sentence.
    expect(cash.waitingOnSideGames).toEqual([]);
    // By hand: Bea and Dan each owe $15 and Ann is owed $25, Cat $5, so 2 or 3 handovers totalling $30.
    expect(cash.handovers.length).toBeGreaterThan(0);
    const pos = (n: Name) => cash.positions.find((p) => p.name === `${TAG} casual-unwon ${n}`)?.text;
    expect(pos("Ann")).toMatch(/^\+\D*25\.00$/);
    expect(pos("Cat")).toMatch(/^\+\D*5\.00$/);
    expect(pos("Bea")).toMatch(/^−\D*15\.00$/);
    expect(pos("Dan")).toMatch(/^−\D*15\.00$/);
    const r = (await eventReport(casual.eventId, { kind: "staff", email: STAFF_EMAIL }))!;
    expect(r.settleUp?.lines.length ?? 0, "the report's settle-up never drew once every contest was final").toBeGreaterThan(0);
    expect(r.moneyPending).toBe("");
  });
});

/**
 * THE BROWSER TEST'S OWN CASE, ON REAL ROWS (#1629, CI run 48211991125): the lines the casual screen prints, before and after.
 *
 * A casual round, no skins, every card in, two side games of $5 from all four: a closest to the pin on the 3rd with Ann
 * named, and a long drive on the 9th with nobody named. `casualMoney.handovers` are the very strings "The money" lists.
 *
 * BY HAND, from the side games' own rules:
 * - Before (drive unnamed): the drive can still go to anyone, so nothing is final. No line at all. (The old rule,
 *   `decided && !final`, held nothing back for an UNNAMED contest and printed the pin alone as final: "Bea pays Ann $5.00",
 *   "Cat pays Ann $5.00", "Dan pays Ann $5.00", which moved the moment the drive was named.)
 * - After (Ann named on the drive): two pots of 4 x $5 = $20, both to Ann. Ann put in $10 and takes $40: +$30. Bea, Cat and
 *   Dan each put in $10 and take nothing: -$10. Settled in the fewest handovers: "Bea pays Ann $10.00", "Cat pays Ann $10.00",
 *   "Dan pays Ann $10.00" (three lines, $30 changing hands, nets sum to 0).
 */
describe("#1629: a casual round with one side game named and one not prints no line until both are", () => {
  let casual: Made;
  let driveId = "";
  const who = (n: Name) => `${TAG} casual-two ${n}`;
  beforeAll(async () => {
    casual = await makeEvent("casual-two", { orgKind: "club", moneyMode: "", shape: "match", noSkins: true });
    await prisma.settlement.deleteMany({ where: { eventId: casual.eventId } });
    const sideGame = async (kind: string, name: string, hole: number, named: boolean) => {
      const c = await prisma.contest.create({
        data: { eventId: casual.eventId, stageId: casual.stageId, kind, name: `${TAG} ${name}`, hole, buyInCents: 500, entryMode: "opt-in" },
      });
      for (const n of NAMES) {
        await prisma.contestEntry.create({ data: { contestId: c.id, playerId: casual.ids[n], confirmed: true, won: named && n === "Ann" } });
      }
      return c.id;
    };
    await sideGame("closest-pin", "casual-two pin", 3, true);
    driveId = await sideGame("long-drive", "casual-two drive", 9, false);
  }, 120_000);

  it("before: every card in, the pin named, the drive not: no handover line, no position, and the sentence names the drive", async () => {
    const cash = await casualMoney(casual.eventId, STAFF_EMAIL);
    expect(cash.anyGame).toBe(true);
    expect(cash.final, "every card in with the drive unnamed read as final").toBe(false);
    expect(cash.handovers, "the pin alone printed as final handovers; naming the drive moves every one").toEqual([]);
    expect(cash.positions).toEqual([]);
    expect(cash.waitingOnSideGames).toEqual([`${TAG} casual-two drive (hole 9)`]);
  });

  it("after: Ann named on the drive: final, exactly three lines of $10.00 to Ann, Ann +$30, the rest -$10", async () => {
    await prisma.contestEntry.updateMany({ where: { contestId: driveId, playerId: casual.ids.Ann }, data: { won: true } });
    const cash = await casualMoney(casual.eventId, STAFF_EMAIL);
    expect(cash.final).toBe(true);
    expect(cash.waitingOnSideGames).toEqual([]);
    expect(cash.handovers.length, "not three handovers").toBe(3);
    const from = (["Bea", "Cat", "Dan"] as const).map((n) => cash.handovers.find((h) => h.startsWith(`${who(n)} pays ${who("Ann")} `)));
    for (const [i, h] of from.entries()) {
      expect(h, `${["Bea", "Cat", "Dan"][i]} does not hand Ann a line`).toBeDefined();
      expect(h, "a line is not two stakes of $5").toMatch(/\D10\.00$/);
    }
    const pos = (n: Name) => cash.positions.find((p) => p.name === who(n))?.text;
    expect(pos("Ann")).toMatch(/^\+\D*30\.00$/);
    for (const n of ["Bea", "Cat", "Dan"] as const) expect(pos(n)).toMatch(/^−\D*10\.00$/);
  });
});

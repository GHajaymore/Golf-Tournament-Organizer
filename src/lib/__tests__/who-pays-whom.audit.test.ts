import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { moneyFor } from "@/lib/services/expenses";
import { moneyViewerOf, whoPaysWhom, whoSeesWhatIn } from "@/lib/services/who-pays-whom";
import { STAKE_HOLDER_ID, STAKE_HOLDER_NAME } from "@/lib/domain/held-stakes";

/**
 * WHO PAYS WHOM, AGAINST REAL ROWS (golf money Phase 1, PR 2).
 *
 * 1. It works out nothing of its own: for staff its handovers ARE `moneyFor(...).transfers` and its people ARE
 *    `moneyFor(...).standing`, on the same rows. The pot holding ticked stakes is a party to the handovers and never a
 *    person (F-g): the people are the field and sum to what the pot still pays out (nought where nobody collects).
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
async function makeEvent(key: string, o: { orgKind: string; moneyMode: string; shape?: string; live?: boolean }): Promise<Made> {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${key} outfit`, kind: o.orgKind } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${key}`,
      status: "live",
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
  const pot = await prisma.skinsPot.create({ data: { eventId: event.id, stageId: stage.id, buyInCents: 1000, net: false } });
  const ids = {} as Record<Name, string>;
  for (const [i, n] of NAMES.entries()) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${key} ${n}`, email: at(key, n), seed: i + 1, status: "confirmed", handicap: 0 },
    });
    ids[n] = p.id;
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: card(BIRDIES[n], o.live ? 9 : 18), status: "approved" },
    });
    await prisma.skinsEntry.create({ data: { potId: pot.id, playerId: p.id, confirmed: true } });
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

/**
 * THE POT IS A PARTY, NEVER A PERSON (F-g, the Principal Engineer's ruling, 8 Dec 2026). Every event here but the casual
 * round is one where somebody collects: a pot the outfit runs for its field, every entry ticked in (A1). There the pot that
 * holds the stakes is a party to the handovers (its lines typed "pot") and never one of the people. A casual round holds
 * nothing: every line is between players, and there is no pot.
 *
 * The first block's figures, by the cash rather than by nets (skins 4 x $10, Ann's birdie takes it; Bea has handed Ann $3
 * and Cat has handed Dan $1):
 *   held (every event but the casual round): each has $10 in the tin, so what is LEFT is the result plus the stake back,
 *     less what they have handed over: Ann 30 + 10 - 3 = 37; Bea -10 + 10 + 3 = 3; Cat -10 + 10 + 1 = 1;
 *     Dan -10 + 10 - 1 = -1. The tin holds $40 and pays out all of it: 37 + 3 + 1 - 1 = 40.
 *   the casual round: nobody collected, so the results are the debts: Ann 30 - 3 = 27; Bea -10 + 3 = -7;
 *     Cat -10 + 1 = -9; Dan -10 - 1 = -11. Sum 0.
 */
const club = (key: string) => key !== "casual";
const LEFT: Record<"held" | "casual", Record<Name, number>> = {
  held: { Ann: 3700, Bea: 300, Cat: 100, Dan: -100 },
  casual: { Ann: 2700, Bea: -700, Cat: -900, Dan: -1100 },
};

describe("it works out nothing of its own", () => {
  it.each([...WITHHELD, ...SEES])("%s: staff receive moneyFor's handovers and standing, unchanged; the pot a party, never a person", async (key) => {
    const { eventId, ids } = made[key];
    const [got, view] = await Promise.all([whoPaysWhom({ eventId, viewer: staff }), moneyFor(eventId, STAFF_EMAIL, { isStaff: true })]);
    expect(got.state).toBe("complete");
    expect(got.handovers.length, "the fixture has no money, so this test cannot see any").toBeGreaterThan(0);
    expect(got.handovers.map(({ fromPlayerId, toPlayerId, cents }) => ({ fromPlayerId, toPlayerId, cents }))).toEqual(
      view.transfers.map(({ fromPlayerId, toPlayerId, cents }) => ({ fromPlayerId, toPlayerId, cents })),
    );
    // Each end's kind from its id, worked here by hand: the tin's id is "pot", every other end "player"; the pot is never paid.
    for (const h of got.handovers) {
      expect(h.fromKind, `${h.fromName} pays ${h.toName}`).toBe(h.fromPlayerId === STAKE_HOLDER_ID ? "pot" : "player");
      expect(h.toKind, `${h.fromName} pays ${h.toName}`).toBe("player");
      expect(h.toPlayerId, "a line pays the pot").not.toBe(STAKE_HOLDER_ID);
      expect(h.mayMarkPaid, "staff may mark any line paid").toBe(true);
    }
    expect(got.handovers.some((h) => h.fromKind === "pot"), club(key) ? "the tin holds $40 and pays none of it" : "a pot where nobody collects").toBe(club(key));
    // The people are the four players, never the pot, and they sum to what the pot still pays out.
    expect(got.people).toEqual(view.standing);
    expect(got.people.map((p) => p.playerId).sort()).toEqual(NAMES.map((n) => ids[n]).sort());
    expect(got.people.reduce((a, p) => a + p.netCents, 0)).toBe(club(key) ? 4000 : 0);
    expect(got.pot).toEqual(club(key) ? { name: STAKE_HOLDER_NAME, toPayOutCents: 4000 } : null);
    const left = (n: Name) => got.people.find((p) => p.playerId === ids[n])!.netCents;
    expect(NAMES.map(left), "what is left for each").toEqual(NAMES.map((n) => LEFT[club(key) ? "held" : "casual"][n]));
    expect(got.handovers.filter((h) => h.fromKind === "pot").reduce((a, h) => a + h.cents, 0), "the tin pays out what it holds").toBe(club(key) ? 4000 : 0);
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
    expect(got.pot, "the pot's figure is everybody's stakes, not hers (D5)").toBeNull();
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
    // Four players. The pot holding their stakes is a party to the list, never a fifth person (F-g).
    expect(got.people.length).toBe(4);
    expect(got.pot?.toPayOutCents).toBe(4000);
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
    // Her four parts explain her one figure exactly: costs, games, the stake she handed in, and what she has paid.
    const you = got.you!;
    expect(you.costsCents + you.gamesCents + you.heldCents + you.paidCents).toBe(you.netCents);
    expect({ games: you.gamesCents, held: you.heldCents, paid: you.paidCents, left: you.netCents }).toEqual(
      club(key) ? { games: -1000, held: 1000, paid: 300, left: 300 } : { games: -1000, held: 0, paid: 300, left: -700 },
    );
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

  it("the sentence names who collected in the outfit's own word, and says the pot pays once stakes are held", async () => {
    // A club's pot with every stake ticked in: the stakes are in the pot, so the lines between players are real debts
    // and are never to be ignored (F-g).
    const held = (await whoPaysWhom({ eventId: made.none.eventId, viewer: staff })).sentence;
    expect(held).toContain("Entry money already paid in is in the pot");
    expect(held).not.toContain("ignore the lines between players");
    // Nobody collects in a casual round: the sentence in the outfit's own word, as before.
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
    /**
     * By the cash (F-g): every stake was ticked in, so the tin holds $40 of skins and $20 of the contest. Every card is in,
     * so the skins are final: Ann's birdie takes them, Ann +30 and the rest -10 as RESULTS. The contest (Cat named) is still
     * only leading on an open round, so it holds nothing on the list and pays nothing yet (R13). What is LEFT is the result
     * plus the skins stake already in the tin: Ann 30 + 10 = 40, Bea, Cat and Dan -10 + 10 = 0. One line: the tin pays Ann
     * $40, which is every skins stake it holds. Cat's RESULT is still -10; her LEFT is 0.
     */
    const people = (v: typeof allIn) => NAMES.map((n) => v.people.find((p) => p.playerId === live.ids[n])!.netCents);
    const results = async () =>
      Promise.all(NAMES.map(async (n) => (await whoPaysWhom({ eventId: live.eventId, viewer: player("live", n) })).you!.gamesCents));
    expect(people(allIn), "what is left: a leader on an open round is paid nothing (R13)").toEqual([4000, 0, 0, 0]);
    const catOpen = await whoPaysWhom({ eventId: live.eventId, viewer: player("live", "Cat") });
    expect({ left: catOpen.you!.netCents, result: catOpen.you!.gamesCents }, "Cat: left 0, her skins result -10").toEqual({ left: 0, result: -1000 });
    expect(allIn.pot).toEqual({ name: STAKE_HOLDER_NAME, toPayOutCents: 4000 });
    expect(allIn.handovers.map((h) => [h.fromKind, h.fromPlayerId, h.toPlayerId, h.cents])).toEqual([["pot", STAKE_HOLDER_ID, live.ids.Ann, 4000]]);

    await prisma.stage.update({ where: { id: live.stageId }, data: { closedAt: new Date() } });
    const closed = await whoPaysWhom({ eventId: live.eventId, viewer: staff });
    expect(closed.state).toBe("complete");
    expect(closed.waitingFor).toEqual([]);
    expect(closed.people.find((p) => p.playerId === live.ids.Ann)!.netCents, "CONTROL: the closed round's skin is in").toBeGreaterThan(0);
    /**
     * Closed, the contest is final. RESULTS (pinned, unchanged by any reading of the tick): Cat -10 + 15 = +5;
     * Ann +30 - 5 = +25; Bea and Dan -10 - 5 = -15 each. Sum 0.
     * LEFT, by the cash: the tin now holds $40 + $20 and every player has both stakes in it, so each is owed the result plus
     * $15: Ann 25 + 15 = 40, Bea and Dan -15 + 15 = 0, Cat 5 + 15 = 20. The tin pays Ann $40 and Cat $20 and is empty;
     * nobody pays anybody.
     */
    expect(await results(), "the closed round's contest is not in the results").toEqual([2500, -1500, 500, -1500]);
    expect(people(closed), "what is left once the tin pays out").toEqual([4000, 0, 2000, 0]);
    expect(closed.pot).toEqual({ name: STAKE_HOLDER_NAME, toPayOutCents: 6000 });
    expect(closed.handovers.every((h) => h.fromKind === "pot" && h.fromPlayerId === STAKE_HOLDER_ID), "a line between players").toBe(true);
    expect(closed.handovers.map((h) => [h.toPlayerId, h.cents]).sort()).toEqual(
      [
        [live.ids.Ann, 4000],
        [live.ids.Cat, 2000],
      ].sort(),
    );
  });

  it("a staked contest on the whole event is never named as to come, and holds the list short of complete until Completed", async () => {
    await prisma.contest.create({
      data: { eventId: live.eventId, stageId: "", kind: "longest", name: `${TAG} season long drive`, hole: 0, buyInCents: 500, entryMode: "opt-in" },
    });
    const got = await whoPaysWhom({ eventId: live.eventId, viewer: staff });
    expect(got.state).toBe("so-far");
    expect(got.waitingFor).toEqual([]);
    await prisma.event.update({ where: { id: live.eventId }, data: { status: "completed" } });
    expect((await whoPaysWhom({ eventId: live.eventId, viewer: staff })).state).toBe("complete");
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

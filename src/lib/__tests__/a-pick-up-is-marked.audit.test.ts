import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PICK-UP IS MARKED ON THE CARD, AND THE MONEY AND THE HANDICAP READ THE MARK (A063, 11 Dec 2026).
 *
 * A Stableford pick-up is recorded as a number, net double bogey off the strokes the competition gives. A hole
 * HOLED in exactly that number used to be taken for a pick-up: its skin went to another player, and the club
 * handicap record counted a stroke more than was holed. Real rows, through the real doors: the console
 * (`saveScorecard`, `saveScorecards`), the round code (`savePlayCard`), the import (`importScores`), then the two
 * readers that cost somebody something, `moneyFor` and `memberHandicapRecord`.
 *
 * Every figure is worked by hand beside its case. NEEDS MIGRATION A063 APPLIED AND ITS CLIENT GENERATED.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-pick-up-is-marked.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-pick-up-mark";
const at = (who: string) => `${TAG}.${who}@example.invalid`;
const session = { email: at("organizer"), name: "Oona", eventId: "", role: "admin", viewRole: "admin" };
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { saveScorecard, saveScorecards, importScores } = await import("@/app/actions/tournament");
const { savePlayCard } = await import("@/app/actions/play");
const { CERTIFIED_CARD_REFUSAL_STAFF } = await import("@/lib/domain/card-approval");
const { memberHandicapRecord } = await import("@/lib/services/handicap-record");
const { moneyFor } = await import("@/lib/services/expenses");
const { skinsPotFor } = await import("@/lib/services/skins-pot");

type Card = (number | null)[];
type Marks = (boolean | null)[];
const BLANK: Card = new Array(18).fill(null);
const NONE: Marks = new Array(18).fill(null);
/** `changes` by hole number. */
const on = <T,>(base: readonly T[], changes: Record<number, T>): T[] => base.map((v, i) => (i + 1 in changes ? changes[i + 1] : v));

/** Par 72; stroke index in order but for hole 17 (a par 4), which is 18, and hole 18, which is 17. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5];
const SI = [...Array.from({ length: 16 }, (_, i) => i + 1), 18, 17];

let organizationId = "";
let courseId = "";
let teeId = "";
let eventId = "";
let stableford = "";
let medal = "";
const id: Record<string, string> = {};
const member: Record<string, string> = {};
const HANDICAP: Record<string, number> = { ann: 0, bea: 18, cat: 0 };

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await scrub();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  courseId = (
    await prisma.course.create({
      data: { organizationId, name: `${TAG} course`, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(new Array(18).fill(400)), strokeIndex: JSON.stringify(SI) },
    })
  ).id;
  teeId = (await prisma.tee.create({ data: { courseId, name: "White", courseRating: 71.0, slopeRating: 125, par: 72 } })).id;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId, name: `${TAG} day`, status: "live", shape: "single", moneyMode: "split", dates: "", course: "Home", city: "", address: "", regDeadline: "",
        shareToken: `${TAG}-${process.pid}`, scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
        customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(SI),
      },
    })
  ).id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: session.email, name: "Oona", role: "admin" } });
  const stage = (position: number, format: string) =>
    prisma.stage.create({ data: { eventId, position, type: "Stroke Play Round", format, holes: 18, scoringBasis: "net", handicapAllowance: 100 } });
  stableford = (await stage(0, "Stableford")).id;
  medal = (await stage(1, "Stroke Play")).id;
  for (const [seed, who] of Object.keys(HANDICAP).entries()) {
    id[who] = (
      await prisma.player.create({ data: { eventId, name: `${TAG} ${who}`, email: at(who), handicap: HANDICAP[who], handicapType: "18", seed: seed + 1, status: "confirmed" } })
    ).id;
  }
}, 120_000);

beforeEach(async () => {
  await prisma.scorecard.deleteMany({ where: { eventId } });
  play = null;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const stored = async (who: string, stageId = stableford) => {
  const r = await prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId: id[who] } });
  return { strokes: JSON.parse(r.strokes) as Card, marks: r.pickUpMarks === null ? null : (JSON.parse(r.pickUpMarks) as Marks), status: r.status };
};
const given = (who: string, strokes: Card, marks: Marks | null, status = "entered") =>
  prisma.scorecard.create({
    data: { eventId, stageId: stableford, playerId: id[who], strokes: JSON.stringify(strokes), pickUpMarks: marks ? JSON.stringify(marks) : null, status, certifiedBy: status === "certified" ? "zz" : "" },
  });
const asPlayer = (who: string) => {
  play = { eventId, stageId: stableford, playerId: id[who], playerName: `${TAG} ${who}`, roundLabel: "Round 1" };
};

describe("the doors", () => {
  it("the round code's marks land with the card; a later save that says nothing keeps them, but for the hole it changes", async () => {
    asPlayer("ann");
    const card = on(BLANK, { 3: 5, 5: 6, 7: 5 });
    const said = on(NONE, { 3: true, 5: true, 7: false });
    const first = await savePlayCard(card, { read: BLANK, pickUps: said, readPickUps: NONE });
    expect(first.ok, first.error).toBe(true);
    expect(await stored("ann")).toMatchObject({ strokes: card, marks: said });

    // A phone from before the mark: hole 14 entered, hole 5 changed, and not a word about pick-ups.
    const later = await savePlayCard(on(card, { 5: 5, 14: 4 }), { read: card });
    expect(later.ok, later.error).toBe(true);
    expect((await stored("ann")).marks, "3 still picked up, 7 still holed, 5 and 14 not said").toEqual(on(NONE, { 3: true, 7: false }));
  });

  it("the console's typed numbers are holed scores, one card or several", async () => {
    expect((await saveScorecard(stableford, id.ann, on(BLANK, { 1: 6 }), undefined, BLANK, { typed: true })).ok).toBe(true);
    expect((await stored("ann")).marks).toEqual(on(NONE, { 1: false }));
    const many = await saveScorecards(stableford, [{ playerId: id.bea, strokes: on(BLANK, { 1: 7 }), read: BLANK, typed: true }]);
    expect(many[0].ok, many[0].error).toBe(true);
    expect((await stored("bea")).marks).toEqual(on(NONE, { 1: false }));
  });

  it("a pick-up said on a medal round, or sent as anything but a list of marks, is refused and nothing is written", async () => {
    await expect(saveScorecard(medal, id.ann, on(BLANK, { 1: 6 }), undefined, BLANK, { pickUps: on(NONE, { 1: true }) })).rejects.toThrow(/Stableford/);
    asPlayer("ann");
    const bad = await savePlayCard(on(BLANK, { 1: 6 }), { read: BLANK, pickUps: "true" as unknown as Marks });
    expect(bad.ok).toBe(false);
    expect(await prisma.scorecard.count({ where: { eventId } })).toBe(0);
  });

  it("an imported number is a holed score, and a file sent again leaves a pick-up somebody pressed alone", async () => {
    const file = [{ playerId: id.ann, strokes: on(PARS, { 1: 6, 5: 6 }) }];
    expect((await importScores(stableford, "strokes", file)).ok).toBe(true);
    expect((await stored("ann")).marks).toEqual(new Array(18).fill(false));
    // Hole 1 is put right on the phone: it was a pick-up. The same file again, with hole 5 corrected to 5.
    await prisma.scorecard.updateMany({ where: { stageId: stableford, playerId: id.ann }, data: { pickUpMarks: JSON.stringify(on(new Array(18).fill(false), { 1: true })) } });
    expect((await importScores(stableford, "strokes", [{ playerId: id.ann, strokes: on(PARS, { 1: 6 }) }])).ok).toBe(true);
    expect((await stored("ann")).marks).toEqual(on(new Array(18).fill(false), { 1: true }));
  });
});

describe("two keepers of one card, each having read hole 5 blank", () => {
  const seven = on(BLANK, { 5: 7 });

  it("Picked up lands first: the console's typed 7 is refused in words, and nothing is written over it", async () => {
    asPlayer("ann");
    expect((await savePlayCard(seven, { read: BLANK, pickUps: on(NONE, { 5: true }), readPickUps: NONE })).ok).toBe(true);
    const typed = await saveScorecard(stableford, id.ann, seven, undefined, BLANK, { typed: true });
    expect(typed.ok).toBe(false);
    if (!typed.ok) expect(typed.conflict.words).toContain("hole 5 is now picked up, you have 7");
    expect((await stored("ann")).marks).toEqual(on(NONE, { 5: true }));
  });

  it("the typed 7 lands first: Picked up is refused in words", async () => {
    expect((await saveScorecard(stableford, id.ann, seven, undefined, BLANK, { typed: true })).ok).toBe(true);
    asPlayer("ann");
    const pressed = await savePlayCard(seven, { read: BLANK, pickUps: on(NONE, { 5: true }), readPickUps: NONE });
    expect(pressed.ok).toBe(false);
    expect(pressed.error).toContain("hole 5 is now 7, you have picked up");
    expect((await stored("ann")).marks).toEqual(on(NONE, { 5: false }));
  });

  it("both press Picked up: it is stored once and both are told it landed", async () => {
    asPlayer("ann");
    const press = () => savePlayCard(seven, { read: BLANK, pickUps: on(NONE, { 5: true }), readPickUps: NONE });
    expect([(await press()).ok, (await press()).ok]).toEqual([true, true]);
    expect((await stored("ann")).marks).toEqual(on(NONE, { 5: true }));
  });

  // Case 12 of the ruling on a signed card (26 Dec 2026). Until then the mark went in by itself and took the signature off.
  it("changing only the mark is a change of a certified card: refused, and it goes in with the desk's yes", async () => {
    await given("ann", seven, on(NONE, { 5: false }), "certified");
    const marked = { pickUps: on(NONE, { 5: true }), readPickUps: on(NONE, { 5: false }) };
    expect(await saveScorecard(stableford, id.ann, seven, undefined, seven, marked)).toMatchObject({ ok: false, refused: CERTIFIED_CARD_REFUSAL_STAFF });
    expect(await stored("ann")).toMatchObject({ status: "certified", marks: on(NONE, { 5: false }) });
    expect((await saveScorecard(stableford, id.ann, seven, undefined, seven, { ...marked, certificate: "change" })).ok).toBe(true);
    expect(await stored("ann")).toMatchObject({ status: "entered", marks: on(NONE, { 5: true }) });
  });
});

describe("the skins pot: a $10 gross pot of three on a closed Stableford round", () => {
  /**
   * Hole 1, par 4, stroke index 1. Ann (0) reads 6, Bea (18, one stroke) 7, Cat (0) 8; every other hole is level at
   * par, so it carries and is never won. The one skin takes the $30 pot: its winner is +$20, the others -$10.
   *   Ann HOLED her 6, Bea picked up, Cat holed 8: the low score holed out is Ann's.
   *   Nothing said: Ann's 6 sits at her pick-up figure (4 + 2) and is read as one, as before, so Cat wins.
   */
  const cards = { ann: on(PARS, { 1: 6 }), bea: on(PARS, { 1: 7 }), cat: on(PARS, { 1: 8 }) } as Record<string, Card>;
  const cents = async () => Promise.all(["ann", "bea", "cat"].map(async (w) => (await moneyFor(eventId, at(w))).gamesCents));

  beforeEach(async () => {
    await prisma.skinsPot.deleteMany({ where: { eventId } });
    const pot = await prisma.skinsPot.create({ data: { eventId, stageId: stableford, buyInCents: 1000, net: false } });
    await prisma.skinsEntry.createMany({ data: Object.values(id).map((playerId) => ({ potId: pot.id, playerId, confirmed: true })) });
    await prisma.stage.update({ where: { id: stableford }, data: { closedAt: null } });
  });
  const close = () => prisma.stage.update({ where: { id: stableford }, data: { closedAt: new Date() } });

  it("the holed 6 wins: Ann +$20", async () => {
    for (const who of ["ann", "cat"]) expect((await saveScorecard(stableford, id[who], cards[who], undefined, undefined, { typed: true })).ok).toBe(true);
    asPlayer("bea");
    expect((await savePlayCard(cards.bea, { read: BLANK, pickUps: on(NONE, { 1: true }), readPickUps: NONE })).ok).toBe(true);
    await close();
    const view = await skinsPotFor(eventId, stableford, false, "full", "");
    expect(view?.holes.find((h) => h.hole === 1)?.playerId).toBe(id.ann);
    expect(await cents()).toEqual([2000, -1000, -1000]);
  });

  it("cards that say nothing settle as they did before: Cat +$20", async () => {
    for (const who of ["ann", "bea", "cat"]) await given(who, cards[who], null);
    await close();
    expect(await cents()).toEqual([-1000, -1000, 2000]);
  });
});

describe("a four-ball scored on points, with a $10 gross skins pot", () => {
  /**
   * Hole 1, par 4, nobody receives a stroke (a gross pot). Ann HOLED a 6 on her own card, her partner Bea picked up (no
   * score on it, `pickedUp`), Cat holed an 8. The low score holed out is Ann's 6 (her team card's number was typed as a
   * score, so its being net double bogey says nothing). Read from the figure it went to Cat.
   */
  it("Ann's holed 6 wins hole 1", async () => {
    const stageId = (await prisma.stage.create({ data: { eventId, position: 2, type: "Stroke Play Round", format: "Four-Ball", holes: 18, scoringBasis: "stableford", handicapAllowance: 100, closedAt: new Date() } })).id;
    try {
      const side = async (name: string, who: string[]) =>
        (await prisma.team.create({ data: { eventId, stageId, name: `${TAG} ${name}`, members: { create: who.map((w) => ({ playerId: id[w] })) } } })).id;
      const one = await side("one", ["ann", "bea"]);
      const two = await side("two", ["cat"]);
      const file = (teamId: string, who: string, strokes: Card, up: number[] = []) =>
        prisma.teamScorecard.create({ data: { eventId, stageId, teamId, playerId: id[who], strokes: JSON.stringify(strokes), pickedUp: JSON.stringify(PARS.map((_, i) => up.includes(i + 1))) } });
      await file(one, "ann", on(PARS, { 1: 6 }) as Card);
      await file(one, "bea", on<number | null>(PARS, { 1: null }), [1]);
      await file(two, "cat", on(PARS, { 1: 8 }) as Card);
      const pot = await prisma.skinsPot.create({ data: { eventId, stageId, buyInCents: 1000, net: false } });
      await prisma.skinsEntry.createMany({ data: Object.values(id).map((playerId) => ({ potId: pot.id, playerId, confirmed: true })) });
      const view = await skinsPotFor(eventId, stageId, false, "full", "");
      expect(view?.holes.find((h) => h.hole === 1)?.playerId).toBe(id.ann);
    } finally {
      await prisma.skinsPot.deleteMany({ where: { stageId } });
      await prisma.teamScorecard.deleteMany({ where: { stageId } });
      await prisma.team.deleteMany({ where: { stageId } });
      await prisma.stage.delete({ where: { id: stageId } });
    }
  });
});

describe("the answer a screen is given when both changed one hole, and a Modified round", () => {
  const modified = async <T,>(run: (stageId: string) => Promise<T>): Promise<T> => {
    await prisma.stage.update({ where: { id: stableford }, data: { format: "Modified Stableford" } });
    try {
      return await run(stableford);
    } finally {
      await prisma.stage.update({ where: { id: stableford }, data: { format: "Stableford" } });
    }
  };
  const six = on(BLANK, { 5: 6 });
  // The money tests above close the round, and a closed round takes nothing from a round code.
  beforeAll(() => prisma.stage.update({ where: { id: stableford }, data: { closedAt: null } }));

  it("names the marks of the card the club holds, so the screen shows the X and not a 6", async () => {
    await given("ann", six, on(NONE, { 5: true }));
    const typed = await saveScorecard(stableford, id.ann, on(BLANK, { 5: 7 }), undefined, BLANK, { pickUps: on(NONE, { 5: false }), readPickUps: NONE });
    expect(typed.ok).toBe(false);
    if (!typed.ok) expect([typed.conflict.strokes[4], typed.conflict.pickUps?.[4]]).toEqual([6, true]);
    const many = await saveScorecards(stableford, [{ playerId: id.ann, strokes: on(BLANK, { 5: 7 }), read: BLANK, pickUps: on(NONE, { 5: false }), readPickUps: NONE }]);
    expect(many[0].ok).toBe(false);
    expect(many[0].pickUps).toEqual(on(NONE, { 5: true }));
    asPlayer("ann");
    const byCode = await savePlayCard(on(BLANK, { 5: 7 }), { read: BLANK, pickUps: on(NONE, { 5: false }), readPickUps: NONE });
    expect([byCode.ok, byCode.pickUps?.[4]], byCode.error).toEqual([false, true]);
  });

  it("the console puts a wrong X right, and marks a hole that was typed as a number", async () => {
    await given("ann", on(BLANK, { 5: 6, 7: 5 }), on(NONE, { 5: true, 7: false }));
    const read = on(BLANK, { 5: 6, 7: 5 });
    const res = await saveScorecard(stableford, id.ann, read, undefined, read, { pickUps: on(NONE, { 5: false, 7: true }), readPickUps: on(NONE, { 5: true, 7: false }) });
    expect(res.ok).toBe(true);
    expect((await stored("ann")).marks).toEqual(on(NONE, { 5: false, 7: true }));
  });

  it("a Modified round takes a pick-up too (Golf Pro, 8 Dec 2026)", async () => {
    await modified(async (stageId) => {
      expect((await saveScorecard(stageId, id.ann, six, undefined, BLANK, { pickUps: on(NONE, { 5: true }), readPickUps: NONE })).ok).toBe(true);
      expect((await stored("ann")).marks).toEqual(on(NONE, { 5: true }));
    });
  });

  it("a card with a pick-up on it, on a round since made Stroke Play, still takes the next hole", async () => {
    await given("ann", six, on(NONE, { 5: true }));
    await prisma.stage.update({ where: { id: stableford }, data: { format: "Stroke Play" } });
    try {
      const res = await saveScorecard(stableford, id.ann, on(six, { 6: 4 }), undefined, six, { pickUps: on(NONE, { 5: true, 6: false }), readPickUps: on(NONE, { 5: true }) });
      expect(res.ok).toBe(true);
      expect((await stored("ann")).strokes).toEqual(on(six, { 6: 4 }));
    } finally {
      await prisma.stage.update({ where: { id: stableford }, data: { format: "Stableford" } });
    }
  });
});

describe("the club handicap record: index 17.1 off 71.0 / 125 at 95%, a 6 on the par 4 at stroke index 18", () => {
  /**
   * Course handicap 17.1 x 125 / 113 + (71.0 - 72) = 17.916, so 18. Playing 17.916 x 0.95 = 17.02, so 17: no stroke
   * at stroke index 18, so the card's pick-up figure there is 6; off 18 net double bogey is 7. The rest at par, 68.
   *   Holed 6:    74, (113 / 125) x (74 - 71.0) = 2.712, so 2.7.
   *   Picked up:  75, (113 / 125) x (75 - 71.0) = 3.616, so 3.6. Nothing said: 3.6, as before.
   */
  const six = on(PARS, { 17: 6 }) as Card;
  async function differentials(label: string, pickUps?: Marks) {
    member[label] = (await prisma.member.create({ data: { organizationId, name: `${TAG} ${label}`, handicap: 17.1, handicapSource: "manual" } })).id;
    const ev = await prisma.event.create({
      data: {
        organizationId, name: `${TAG} record ${label}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
        shareToken: `${TAG}-${label}-${process.pid}`, courseId, defaultTeeId: teeId, format: "Stableford", customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(SI),
      },
    });
    const round = await prisma.stage.create({ data: { eventId: ev.id, position: 0, type: "Stroke Play Round", format: "Stableford", holes: 18, scoringBasis: "net", courseId, handicapAllowance: 95 } });
    const entry = await prisma.player.create({ data: { eventId: ev.id, memberId: member[label], name: `${TAG} ${label}`, email: at(label), handicap: 17.1, handicapType: "18", seed: 1, status: "confirmed" } });
    await prisma.account.create({ data: { eventId: ev.id, email: session.email, name: "Oona", role: "admin" } });
    session.eventId = ev.id;
    try {
      expect((await saveScorecard(round.id, entry.id, six, undefined, undefined, pickUps ? { pickUps } : undefined)).ok).toBe(true);
    } finally {
      session.eventId = eventId;
    }
    await prisma.scorecard.updateMany({ where: { eventId: ev.id }, data: { status: "approved" } });
    return (await memberHandicapRecord(organizationId, member[label]))?.differentials;
  }

  it("holed: 2.7", async () => expect(await differentials("holed", on(NONE, { 17: false }))).toEqual([2.7]));
  it("picked up: 3.6", async () => expect(await differentials("picked", on(NONE, { 17: true }))).toEqual([3.6]));
  it("nothing said: 3.6, exactly as before the mark", async () => expect(await differentials("unsaid")).toEqual([3.6]));
});

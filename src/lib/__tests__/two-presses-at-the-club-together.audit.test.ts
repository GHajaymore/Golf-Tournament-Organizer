import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { marginToHoles } from "@/lib/domain/match";
import { SIGNED_OFF_MATCH_REFUSAL } from "@/lib/domain/pending-card";
import type { HoleResult } from "@/lib/domain/types";

/**
 * TWO PRESSES OF ONE PAGE AT THE CLUB TOGETHER, ON REAL ROWS (24 Dec 2026; the rule is `domain/save-order.ts`).
 *
 * The signal comes back and Ann's Final result (press 7) and her Clear (press 8) reach the club in the same instant. Each door reads
 * the match, judges its press on what it read, and writes. Here one press lands whole between the other's read and its write
 * (`lands-in-between.ts`), so what was judged is no longer what is there. Whichever lands first, her LAST press is what the club
 * ends with; and where it was somebody else who wrote in between, nothing of theirs is written over, and nobody is told that a
 * score was saved, or a result signed off, when it was not.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/two-presses-at-the-club-together.audit.test.ts
 */

/** Run once, just before the app writes a match: the other press, start to finish. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  return {
    prisma: new Client().$extends({
      query: {
        match: {
          async updateMany({ args, query }) {
            const run = meanwhile.run;
            meanwhile.run = null;
            if (run) {
              await landsFreely(run);
              meanwhile.ran += 1;
            }
            return query(args);
          },
        },
      },
    }),
  };
});

const prisma = new PrismaClient();
const MARK = "zz-two-presses";
const EMAIL = `${MARK}.desk@example.invalid`;
const session = { email: EMAIL, name: `${MARK} desk`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { applyMatchResult, clearMatch, saveMatchHoles, saveMatchScorecard } = await import("@/app/actions/tournament");
const { savePlayMatchCard, savePlayMatchHoles, savePlayMatchResult } = await import("@/app/actions/play");

const ids = { event: "", taps: "", match: "" };
/** The tapped round's length, read from the row the fixture made. */
let nine = 0;

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  if (orgs.length === 0) return;
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} Winter Medal`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${MARK}-${process.pid}-${Date.now()}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = session.eventId = event.id;
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${MARK} desk`, role: "admin" } });
  const taps = await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 9 } });
  ids.taps = taps.id;
  nine = taps.holes;
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const player = async (who: string, seed: number) =>
    (await prisma.player.create({ data: { eventId: event.id, groupId: group.id, name: `${MARK} ${who}`, email: `${MARK}.${who.toLowerCase()}@example.invalid`, handicap: 0, seed, status: "confirmed" } })).id;
  const [ann, ben] = [await player("Ann", 1), await player("Ben", 2)];
  play = { eventId: event.id, stageId: taps.id, playerId: ann, playerName: `${MARK} Ann`, roundLabel: "Round 1" };
  ids.match = (
    await prisma.match.create({ data: { eventId: event.id, stageId: taps.id, groupId: group.id, round: 1, playerAId: ann, playerBId: ben, holes: JSON.stringify(new Array(nine).fill(null)) } })
  ).id;
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** Each row's page is its own: a match remembers the ones it has heard. */
let row = 0;
beforeEach(() => {
  row += 1;
  meanwhile.run = null;
  meanwhile.ran = 0;
});

const card = (...first: HoleResult[]): HoleResult[] => first.concat(new Array<HoleResult>(nine).fill(null)).slice(0, nine);
const held = async () => JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true } })).holes) as HoleResult[];
/** The match as somebody tapped it: laid on the row, and the number it is at. */
async function given(holes: HoleResult[]): Promise<number> {
  await prisma.match.update({ where: { id: ids.match }, data: { holes: JSON.stringify(holes), resultOnly: "", under: "", forfeitedBy: "", scoreStatus: "pending" } });
  return (await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { writeNo: true } })).writeNo;
}
/** One press on every hole, or a tap on hole 1, from the page Ann or the desk has open. */
const whole = (press: number, seen: number) => ({ p: `zztogether${String(row).padStart(4, "0")}`, seen, n: new Array<number>(nine).fill(press) });
const tapOn1 = (press: number, seen: number) => ({ ...whole(press, seen), n: Array.from({ length: nine }, (_, i) => (i === 0 ? press : null)) });

/** What a door says, a thrown refusal in the same shape: the desk's doors throw theirs. */
interface Answer {
  ok: boolean;
  error: string;
  notIn: readonly number[];
}
async function said(press: Promise<object>): Promise<Answer> {
  try {
    const res = (await press) as { ok: boolean; error?: string; notIn?: readonly number[] };
    return { ok: res.ok, error: res.error ?? "", notIn: res.notIn ?? [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), notIn: [] };
  }
}
const theDesksResult = (winner: "A" | "B", margin: string, shown: HoleResult[][], from?: unknown) => applyMatchResult(ids.match, winner, margin, null, shown, undefined, undefined, undefined, from);
const theDesksClear = (shown: HoleResult[][], from?: unknown) => clearMatch(ids.match, undefined, shown, "", undefined, undefined, from);

/** `press` is sent, and `other` lands whole after it has read the match and before it writes. */
async function together(press: () => Promise<object>, other: () => Promise<unknown>): Promise<Answer> {
  meanwhile.run = other;
  const answer = await said(press());
  expect(meanwhile.ran, "CONTROL: the other landed between this one's read and its write").toBe(1);
  return answer;
}
/** The desk enters Ben's 2&1, saying no order: the match holds a result, and the round has a day of play marked. */
async function aResultStands(): Promise<{ at: number; stands: HoleResult[] }> {
  await given(card());
  expect((await said(theDesksResult("B", "2&1", [card()]))).ok, "CONTROL: the result is in").toBe(true);
  const { writeNo } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { writeNo: true } });
  return { at: writeNo, stands: await held() };
}

/**
 * Beside a result, the page's other press. At the desk it is a Clear. A round code has no Clear, so there it is a tap on hole 1:
 * press 8 takes the hole off a card that has none on it, and press 7 gives Ann's hole to Ben.
 */
const DOORS = [
  {
    name: "the desk's Final result (applyMatchResult)",
    send: (winner: "A" | "B", margin: string, shown: HoleResult[][], from: unknown): Promise<object> => theDesksResult(winner, margin, shown, from),
    later: (at: number): Promise<object> => theDesksClear([card()], whole(8, at)),
    older: (at: number): Promise<object> => theDesksClear([card("A")], whole(7, at)),
    leaves: () => card(),
  },
  {
    name: "a round code's Final result (savePlayMatchResult)",
    send: (winner: "A" | "B", margin: string, shown: HoleResult[][], from: unknown): Promise<object> => savePlayMatchResult(ids.match, winner, margin, { startedFrom: shown, from }),
    later: (at: number): Promise<object> => savePlayMatchHoles(ids.match, card(), { readHoles: card(), from: tapOn1(8, at) }),
    older: (at: number): Promise<object> => savePlayMatchHoles(ids.match, card("B"), { readHoles: card("A"), from: tapOn1(7, at) }),
    leaves: () => card("B"),
  },
];
describe.each(DOORS)("$name", ({ send, later, older, leaves }) => {
  it("press 7 is the result, and press 8, which leaves the match blank, lands in between: it stays blank, and the result is named as not in", async () => {
    const at = await given(card());
    const answer = await together(
      () => send("A", "3&2", [card()], whole(7, at)),
      async () => expect((await said(later(at))).ok, "CONTROL: press 8 is taken").toBe(true),
    );
    expect(await held(), "the older result went over the later press").toEqual(card());
    expect(answer.ok).toBe(true);
    expect(answer.notIn.length, "saved is not said of a result that is not in").toBeGreaterThan(0);
    expect((await said(send("A", "3&2", [card()], whole(7, at)))).ok).toBe(true);
    expect(await held(), "press 8 is remembered: the result sent again is still the older").toEqual(card());
  });

  it("press 8 is the result, and press 7 lands in between: the result is written, and nobody is asked", async () => {
    const at = await given(card("A"));
    const answer = await together(
      () => send("B", "2&1", [card("A"), leaves()], whole(8, at)),
      async () => {
        expect((await said(older(at))).ok, "CONTROL: press 7 is taken").toBe(true);
        expect(await held(), "CONTROL: and written").toEqual(leaves());
      },
    );
    expect([answer.ok, answer.error, answer.notIn]).toEqual([true, "", []]);
    const now = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true, resultOnly: true } });
    expect(JSON.parse(now.holes), "the last press is not at the club").not.toEqual(leaves());
    expect(now.resultOnly, "it is held as a result").not.toBe("");
  });

  it("press 8 is the very result the club holds, and press 7, another one, lands in between: it is written, not only called saved", async () => {
    const { at, stands } = await aResultStands();
    const mistake = marginToHoles("A", "3&2", nine);
    const answer = await together(
      () => send("B", "2&1", [stands, mistake], whole(8, at)),
      async () => {
        expect((await said(send("A", "3&2", [stands], whole(7, at)))).ok, "CONTROL: press 7 is taken").toBe(true);
        expect(await held(), "CONTROL: and written").toEqual(mistake);
      },
    );
    expect(answer.ok).toBe(true);
    expect(await held(), "saved was said of a result the club does not hold").toEqual(stands);
  });

  it("somebody else changes hole 1 and puts it back in between: the match holds what it held, and it is asked, not written over", async () => {
    const at = await given(card("A"));
    const answer = await together(
      () => send("B", "2&1", [card("A")], whole(7, at)),
      async () => {
        expect((await saveMatchHoles(ids.match, card("B"), undefined, card("A"))).ok, "CONTROL: changed").toBe(true);
        expect((await saveMatchHoles(ids.match, card("A"), undefined, card("B"))).ok, "CONTROL: and put back").toBe(true);
      },
    );
    expect(answer.ok).toBe(false);
    expect(answer.error, "nobody signed it off").not.toBe(SIGNED_OFF_MATCH_REFUSAL);
    expect(await held()).toEqual(card("A"));
  });
});

describe("a sign-off in between", () => {
  it("CONTROL: a round code's result, in its order, still loses to it and says so", async () => {
    const at = await given(card("A"));
    const answer = await together(
      () => savePlayMatchResult(ids.match, "B", "2&1", { startedFrom: [card("A")], from: whole(7, at) }),
      () => prisma.match.update({ where: { id: ids.match }, data: { scoreStatus: "confirmed" } }),
    );
    expect([answer.ok, answer.error]).toEqual([false, SIGNED_OFF_MATCH_REFUSAL]);
    expect(await held()).toEqual(card("A"));
  });
});

/**
 * A page from before the order is judged by what it read, and asks nothing of the presses. One of Ann's says what the hole holds
 * already: nothing is written for it but the press itself. It must not be lost to a write that began before it and never knew of it,
 * or her older tap, still on its way, lands over it.
 */
describe("a save that says no order, and a press taken while it is written", () => {
  it.each<[string, () => Promise<object>]>([
    ["Score entry's tapped match", () => saveMatchHoles(ids.match, card("A", "B"), [card("A")])],
    ["a page that does not say what it started from", () => saveMatchHoles(ids.match, card("A", "B"))],
    ["a round code's page from before it said what it read", () => savePlayMatchHoles(ids.match, card("A", "B"))],
  ])("%s: hole 2 is in, and the press is still known, so the older one writes nothing", async (_door, send) => {
    const at = await given(card("A"));
    const answer = await together(send, async () => {
      expect((await said(savePlayMatchHoles(ids.match, card("A"), { readHoles: card("A"), from: tapOn1(8, at) }))).ok, "CONTROL: press 8 is taken").toBe(true);
      expect(await held(), "CONTROL: it changes nothing").toEqual(card("A"));
    });
    expect([answer.ok, answer.error]).toEqual([true, ""]);
    expect(await held()).toEqual(card("A", "B"));
    const older = await said(savePlayMatchHoles(ids.match, card("B"), { readHoles: card("A"), from: tapOn1(7, at) }));
    expect(await held(), "press 8 was forgotten, and press 7 went over it").toEqual(card("A", "B"));
    expect([older.ok, older.notIn]).toEqual([true, [1]]);
  });
});

/**
 * One page keeps who won the hole and the strokes on it. The score lands on Ann's card and leaves the match's holes as they were, so
 * the tap finds nothing moved but what the match keeps of its presses. A match of its own, for its cards would be on the other rows'.
 */
describe("a tap on a hole, and a stroke score on it", () => {
  it("RED: press 7 gives hole 1 to Ben, and press 8, Ann's 3 against his 5, lands in between: the score stands, and the tap is named as not in", async () => {
    const { groupId, playerAId, playerBId } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { groupId: true, playerAId: true, playerBId: true } });
    const { id } = await prisma.match.create({ data: { eventId: ids.event, stageId: ids.taps, groupId, round: 2, playerAId, playerBId, holes: JSON.stringify(card()) } });
    const strokes = (first: number) => Array.from({ length: nine }, (_, i) => (i === 0 ? first : null));
    const inPlay = async () => {
      const { holes, writeNo } = await prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true, writeNo: true } });
      const anns = await prisma.matchScorecard.findFirstOrThrow({ where: { matchId: id, slot: "A" }, select: { strokes: true, writeNo: true } });
      return { holes: JSON.parse(holes) as HoleResult[], writeNo, stroke: (JSON.parse(anns.strokes) as (number | null)[])[0], cardNo: anns.writeNo };
    };
    for (const [slot, stroke] of [["A", 4], ["B", 5]] as const) {
      expect((await said(saveMatchScorecard(id, slot, strokes(stroke), undefined, undefined, [card()]))).ok, "CONTROL: both cards are in").toBe(true);
    }
    const drawn = await inPlay();
    expect(drawn.holes, "CONTROL: a 4 against a 5 is Ann's hole").toEqual(card("A"));
    const answer = await together(
      () => savePlayMatchHoles(id, card("B"), { readHoles: card("A"), from: tapOn1(7, drawn.writeNo) }),
      async () => expect((await said(savePlayMatchCard(id, strokes(3), { read: strokes(4), from: tapOn1(8, drawn.cardNo) }))).ok, "CONTROL: press 8 is taken").toBe(true),
    );
    const now = await inPlay();
    expect({ holes: now.holes, stroke: now.stroke }, "the older tap gave the hole to Ben over her later score").toEqual({ holes: card("A"), stroke: 3 });
    expect([answer.ok, answer.error, answer.notIn]).toEqual([true, "", [1]]);
  });
});

/** The Clear holds the tournament while it runs, so what lands inside it is the desk's result, which waits for nothing (`aResultStands` marks the day first). */
describe("a Clear (clearMatch)", () => {
  it("press 7 is the Clear, and press 8, the result the club holds, lands in between: the result stays, and the Clear is named as not in", async () => {
    const { at, stands } = await aResultStands();
    const answer = await together(
      () => theDesksClear([stands], whole(7, at)),
      async () => expect((await said(theDesksResult("B", "2&1", [stands], whole(8, at)))).ok, "CONTROL: press 8 is taken").toBe(true),
    );
    expect(await held(), "the older Clear took off what was entered after it").toEqual(stands);
    expect(answer.ok).toBe(true);
    expect(answer.notIn.length, "cleared is not said of a match that is not").toBeGreaterThan(0);
  });

  it("press 8 is the Clear, and press 7, a result, lands in between: the match is cleared", async () => {
    const { stands } = await aResultStands();
    const at = await given(card());
    const answer = await together(
      () => theDesksClear([card(), stands], whole(8, at)),
      async () => {
        expect((await said(theDesksResult("B", "2&1", [card()], whole(7, at)))).ok, "CONTROL: press 7 is taken").toBe(true);
        expect(await held(), "CONTROL: and written").toEqual(stands);
      },
    );
    expect([answer.ok, answer.notIn]).toEqual([true, []]);
    expect(await held()).toEqual(card());
  });

  it("CONTROL: somebody else's result lands in between: refused, and it stays", async () => {
    const { stands } = await aResultStands();
    const at = await given(card());
    const answer = await together(
      () => theDesksClear([card()], whole(8, at)),
      async () => expect((await said(theDesksResult("B", "2&1", [card()]))).ok, "CONTROL: theirs is taken").toBe(true),
    );
    expect(answer.ok).toBe(false);
    expect(await held()).toEqual(stands);
  });
});

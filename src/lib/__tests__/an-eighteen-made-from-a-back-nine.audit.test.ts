import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { holesNamed } from "@/lib/domain/hole-number";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";
import type { HoleResult } from "@/lib/domain";

/**
 * A BACK-NINE ROUND MADE EIGHTEEN NAMES ITS HOLES 1 TO 18, ON REAL ROWS (24 Dec 2026).
 *
 * The round keeps `nine: "back"` when it is made eighteen, so that made nine again it is the back nine again. The doors asked the
 * nine and not the length, so the club answered "hole 12" of the 3rd: the phone marked the 12th, which nobody had touched, or asked
 * about it. Each door here is pressed three times on hole 3 of the card: a press that lands, an older press of the same page landing
 * last (`notIn`), and another page's (`disputed`). Beside each, the same on a true back nine, whose third hole IS the 12th.
 *
 * The rule is `firstHoleForRound`; `hole-numbers-go-through-one-rule.test.ts` refuses a second copy in the doors not pressed here.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-eighteen-made-from-a-back-nine.audit.test.ts
 */
const prisma = new PrismaClient();
const MARK = "zz-grown-nine";
const session = { email: `${MARK}.desk@example.invalid`, name: `${MARK} desk`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { applyMatchResult, clearMatch, saveMatchHoles, saveMatchScorecard, saveScorecard, saveTeamScorecard, setStageHoles } = await import("@/app/actions/tournament");
const { savePlayMatchCard, savePlayMatchHoles } = await import("@/app/actions/play");

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  if (orgs.length === 0) return;
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

/** The rounds a card is kept in: tapped, by strokes in a match, by one player, by a side with one ball. */
const SHAPES = {
  taps: { type: "Round Robin", format: "Match Play", scoringBasis: "gross" },
  cards: { type: "Round Robin", format: "Match Play", scoringBasis: "gross", scoreInput: "gross-cards", lineupPublished: true },
  medal: { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" },
  side: { type: "Stroke Play Round", format: "Foursomes", scoringBasis: "gross" },
} as const;
type Shape = keyof typeof SHAPES;
/** One tournament of one round, and its length as the row holds it. */
interface Round {
  event: string;
  stage: string;
  holes: number;
  flight: string;
  ann: string;
  ben: string;
  team: string;
}
let organizationId = "";
let made = 0;

/** A round on the back nine, and where it is said so, made eighteen by the organizer's own press. */
async function roundOf(shape: Shape, madeEighteen: boolean): Promise<Round> {
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId, name: `${MARK} ${made}`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${MARK}-${process.pid}-${made}-${Date.now()}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email: session.email, name: session.name, role: "admin" } });
  const stage = await prisma.stage.create({ data: { eventId: event.id, position: 0, holes: 9, nine: "back", ...SHAPES[shape] } });
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const player = async (who: string, seed: number) =>
    (await prisma.player.create({ data: { eventId: event.id, groupId: group.id, name: `${MARK} ${who}`, email: `${MARK}.${made}.${who.toLowerCase()}@example.invalid`, handicap: 0, seed, status: "confirmed" } })).id;
  const [ann, ben] = [await player("Ann", 1), await player("Ben", 2)];
  const team =
    shape === "side"
      ? (await prisma.team.create({ data: { eventId: event.id, stageId: stage.id, name: `${MARK} side`, members: { create: [{ playerId: ann, position: 0 }, { playerId: ben, position: 1 }] } } })).id
      : "";
  if (madeEighteen) {
    session.eventId = event.id;
    expect(await setStageHoles(stage.id, 18)).toMatchObject({ ok: true });
  }
  const now = await prisma.stage.findUniqueOrThrow({ where: { id: stage.id }, select: { holes: true, nine: true } });
  expect(now, "CONTROL: the round is the length asked for, and still says the back nine").toEqual({ holes: madeEighteen ? 18 : 9, nine: "back" });
  return { event: event.id, stage: stage.id, holes: now.holes, flight: group.id, ann, ben, team };
}

/** Both kinds of round, each shape of card. */
const rounds: Record<"grown" | "nine", Partial<Record<Shape, Round>>> = { grown: {}, nine: {} };

beforeAll(async () => {
  await scrub();
  organizationId = (await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } })).id;
  for (const shape of Object.keys(SHAPES) as Shape[]) {
    rounds.grown[shape] = await roundOf(shape, true);
    rounds.nine[shape] = await roundOf(shape, false);
  }
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** The third hole of the card, by index, and what each of the three presses says of it. */
const THIRD = 2;
const TAPS: HoleResult[] = ["A", "B", "H"];
const FIGURES = [4, 5, 6];
const blank = (r: Round) => new Array<null>(r.holes).fill(null);
const onTheThird = <T>(r: Round, value: T): (T | null)[] => blank(r).map((_, i) => (i === THIRD ? value : null));
/** The page Ann or the desk has open, and another one: neither has heard of a write. */
const PAGE = "zzpage0001";
const OTHER = "zzother0001";
const tap = (r: Round, p: string, press: number) => ({ p, seen: 0, n: onTheThird(r, press) });
const whole = (r: Round, press: number) => ({ p: PAGE, seen: 0, n: new Array<number>(r.holes).fill(press) });

/** The round's event is the one open, at the desk and on the phone. */
function open(kind: "grown" | "nine", shape: Shape): Round {
  const r = rounds[kind][shape]!;
  session.eventId = r.event;
  play = { eventId: r.event, stageId: r.stage, playerId: r.ann, playerName: `${MARK} Ann`, roundLabel: "Round 1" };
  return r;
}
/** A match nobody has scored: each door has its own. */
const aMatch = async (r: Round) =>
  (await prisma.match.create({ data: { eventId: r.event, stageId: r.stage, groupId: r.flight, round: 1, playerAId: r.ann, playerBId: r.ben, holes: JSON.stringify(blank(r)) } })).id;

interface Answer {
  ok: boolean;
  error?: string;
  notIn?: number[];
  disputed?: number[];
}
interface Door {
  name: string;
  shape: Shape;
  /**
   * Its refusal names the hole, in `disputed` and in words. False at Score entry's tapped match alone: it says which cards it
   * may have started from, not what it read, so a page that has not seen the match is told that the match has changed
   * (`tapsInOrder`, `read` null) and is handed the match.
   */
  words: boolean;
  /** The press on the third hole: `value` is which of the three. `match` is "" where the card is in none. */
  send: (r: Round, match: string, value: number, from: unknown) => Promise<Answer>;
}
const DOORS: Door[] = [
  { name: "a phone's tapped match (saveMatchHoles, read)", shape: "taps", words: true, send: (r, m, v, from) => saveMatchHoles(m, onTheThird(r, TAPS[v]), undefined, blank(r), undefined, undefined, from) },
  { name: "Score entry's tapped match (saveMatchHoles, startedFrom)", shape: "taps", words: false, send: (r, m, v, from) => saveMatchHoles(m, onTheThird(r, TAPS[v]), [blank(r)], undefined, undefined, undefined, from) },
  { name: "a round code's tapped match (savePlayMatchHoles)", shape: "taps", words: true, send: (r, m, v, from) => savePlayMatchHoles(m, onTheThird(r, TAPS[v]), { readHoles: blank(r), from }) },
  { name: "Score entry's strokes in a match (saveMatchScorecard)", shape: "cards", words: true, send: (r, m, v, from) => saveMatchScorecard(m, "A", onTheThird(r, FIGURES[v]), blank(r), undefined, undefined, undefined, undefined, from) },
  { name: "a round code's strokes in a match (savePlayMatchCard)", shape: "cards", words: true, send: (r, m, v, from) => savePlayMatchCard(m, onTheThird(r, FIGURES[v]), { read: blank(r), from }) },
  { name: "a player's stroke card (saveScorecard)", shape: "medal", words: true, send: (r, _, v, from) => saveScorecard(r.stage, r.ann, onTheThird(r, FIGURES[v]), undefined, blank(r), { from }) },
  { name: "a side's card (saveTeamScorecard)", shape: "side", words: true, send: (r, _, v, from) => saveTeamScorecard(r.team, "", "", onTheThird(r, FIGURES[v]), undefined, blank(r), undefined, from) },
];

describe.each([
  { round: "a back-nine round made eighteen", kind: "grown", named: 3, first: 1 },
  { round: "CONTROL: a true back nine", kind: "nine", named: 12, first: 10 },
] as const)("$round: the third hole is $named", ({ kind, named, first }) => {
  it.each(DOORS)("$name", async ({ shape, words, send }) => {
    const r = open(kind, shape);
    const match = shape === "taps" || shape === "cards" ? await aMatch(r) : "";
    expect(await send(r, match, 0, tap(r, PAGE, 2)), "CONTROL: the newer press is in").toMatchObject({ ok: true });

    const late = await send(r, match, 1, tap(r, PAGE, 1));
    expect([late.ok, late.notIn], "an older press of that page, landing last").toEqual([true, [named]]);
    expect(holesNamed(late.notIn, r.holes), "where the page puts its mark").toEqual([THIRD]);

    const refused = await send(r, match, 2, tap(r, OTHER, 1));
    expect([refused.ok, refused.disputed], "another page, which has not seen it").toEqual([false, words ? [named] : undefined]);
    if (!words) return expect(refused.error, "the whole match, and no hole of it").toBe(MATCH_CHANGED_ELSEWHERE);
    expect(holesNamed(refused.disputed, r.holes), "the hole its reader is asked about").toEqual([THIRD]);
    expect(JSON.stringify(refused)).toMatch(new RegExp(`\\bhole ${named}\\b`, "i"));
  });

  it("a Clear landing after a later tap (clearMatch)", async () => {
    const r = open(kind, "taps");
    const match = await aMatch(r);
    const tapped = onTheThird<HoleResult>(r, "A");
    expect(await saveMatchHoles(match, tapped, undefined, blank(r), undefined, undefined, tap(r, PAGE, 2)), "CONTROL: the tap is in").toMatchObject({ ok: true });
    const late = await clearMatch(match, undefined, [tapped], "", undefined, undefined, whole(r, 1));
    expect([late.ok, late.notIn]).toEqual([true, [named]]);
  });

  it("a Final result landing after a later one names holes of this card and no other (applyMatchResult)", async () => {
    const r = open(kind, "taps");
    const match = await aMatch(r);
    expect(await applyMatchResult(match, "B", "2&1", null, [blank(r)], undefined, undefined, undefined, whole(r, 2)), "CONTROL: the newer one is in").toMatchObject({ ok: true });
    const late = await applyMatchResult(match, "A", "3&2", null, [blank(r)], undefined, undefined, undefined, whole(r, 1));
    const holes = late.notIn ?? [];
    expect([late.ok, holes.length > 0]).toEqual([true, true]);
    expect(holes.filter((h) => h < first || h >= first + r.holes), "numbers that are no hole of this card").toEqual([]);
  });

  it("the club's record of a corrected card names the hole", async () => {
    const r = open(kind, "medal");
    const card = (figure: number) => onTheThird(r, figure);
    expect(await saveScorecard(r.stage, r.ben, card(4)), "CONTROL: the card is in").toMatchObject({ ok: true });
    // Approved once and opened again: from here on a change to it is a correction, and is recorded.
    await prisma.scorecard.updateMany({ where: { stageId: r.stage, playerId: r.ben }, data: { approvedAt: new Date() } });
    expect(await saveScorecard(r.stage, r.ben, card(7))).toMatchObject({ ok: true });
    const lines = await prisma.auditLog.findMany({ where: { eventId: r.event, action: "card.correct" }, select: { detail: true } });
    expect(lines.map((l) => /hole \d+: 4 → 7/.exec(l.detail)?.[0])).toEqual([`hole ${named}: 4 → 7`]);
  });
});

import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import { saw, type Seen } from "./a-press-says-what-it-saw";
import { makeClub, scrubClub, type Club } from "./money-settings-fixture-untouched-box";

/**
 * THE OTHER TWO TERMS A SIDE'S STROKES COME FROM: how a pair's handicaps are shared (`setStageAllowanceWeights`) and how many scores
 * count (`setStageCountBest`), which on a Best Ball round IS its allowance. Slot 17 of the launch order. Hard cases written before
 * the build, by the Test Engineer, not the builder. Real rows.
 *
 * Both are typed on Teams & pairs beside the allowance, and both are written over whatever the club holds with nothing said of what
 * the screen showed. The allowance beside them is judged once piece D lands; these two are not in it (the Golf Product Lead put the
 * split's own buttons "later, with their own words"). RULED since (24 Dec 2026, third sheet, section 2): the allowance's own rule, and
 * the sentences below. The round's own refusal comes first, then this one, then the "cards are in" question; a yes to that question is
 * judged again, so it is never a way to force.
 *
 *   SW-1  the split typed 70/30 over the 60/40 shown while another organizer made it 50/50: refused, 50/50 stands
 *   SW-2  back to the format's own split, pressed over the 70/30 shown while the club holds 50/50: refused, 50/50 stands
 *   SW-3  the committee's 70/30 shown and taken off since, the format's own 60/40 typed: Saved, and still no split of the committee's
 *   SW-4  a flat 40% in force as well: the refusal names the split she is replacing, never the 40%
 *   CB-1  three scores typed over the two shown while another organizer made it one: refused, one stands
 *   CB-2  a card is in, the question is asked, another organizer changes the count, and she says yes: refused
 *   SW-C, CB-C, CB-3  CONTROLS, green today: typed over what the club holds, sent twice, or said with nothing seen: stored; and no count
 *         set is a count of one
 *
 * BY HAND, Greensomes, course handicaps 10 and 20, the lower first: 60/40 is 6 + 8 = 14; 50/50 is 5 + 10 = 15; 70/30 is 7 + 6 = 13.
 * So a split written over another moves a pair by a stroke or two in every round it is played.
 *
 *   npx vitest run --config vitest.audit.config.ts a-split-or-a-count-typed-over-one-never-seen
 */
const prisma = new PrismaClient();
const MARK = "zz-lastbox-split";
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setStageAllowanceWeights, setStageCountBest } = await import("@/app/actions/teams");

type Said = { ok: boolean; error?: string; needsConfirm?: boolean };
type AnyDoor = (...args: unknown[]) => Promise<Said>;
/** THE ADAPTER: one more trailing object, after `force`. `weights` is the word piece D's cure already uses for a split. */
const seen = (figures?: Seen): unknown[] => (figures ? [saw({}, figures)] : []);

let club: Club;
let pairs = "";
let balls = "";
let carded = "";
const split = (weights: number[], shown?: number[]) => (setStageAllowanceWeights as unknown as AnyDoor)(pairs, weights, false, ...seen(shown && { weights: shown }));
const count = (n: number, shown?: number, round = balls, force = false) =>
  (setStageCountBest as unknown as AnyDoor)(round, n, force, ...seen(shown === undefined ? undefined : { countBest: shown }));
// The ruled sentences (section 2). `N of 4`: Best Ball plays at most four a side, as the list on Teams & pairs says it.
const splitTyped = (now: string, typed: string) => `Changed to the ${now} split on another screen. You typed ${typed}: type it again to replace it.`;
const splitBack = (now: string, own: string) => `Changed to the ${now} split on another screen. You pressed Back to ${own}: press it again to replace it.`;
const countChose = (now: number, chose: number) => `Changed to best ${now} of 4 on another screen. You chose best ${chose} of 4: choose it again to replace it.`;
const splitHeld = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: pairs }, select: { allowanceWeights: true } })).allowanceWeights;
const countHeld = async (round = balls) => (await prisma.stage.findUniqueOrThrow({ where: { id: round }, select: { countBest: true } })).countBest;
const holdsSplit = (allowanceWeights: number[]) => prisma.stage.update({ where: { id: pairs }, data: { allowanceWeights } });
const holdsCount = (countBest: number, round = balls) => prisma.stage.update({ where: { id: round }, data: { countBest } });

beforeAll(async () => {
  club = await makeClub(prisma, MARK, `${process.pid}`);
  const round = (position: number, format: string) =>
    prisma.stage.create({ data: { eventId: club.event, position, type: "Stroke Play Round", format, holes: 18, scoringBasis: "net" } });
  pairs = (await round(1, "Greensomes")).id;
  balls = (await round(2, "Best Ball")).id;
  // A side of three with its first card in, so the count is asked about before it is changed.
  carded = (await round(3, "Best Ball")).id;
  const side = await prisma.team.create({ data: { eventId: club.event, stageId: carded, name: `${MARK} side`, seed: 1 } });
  await prisma.teamMember.createMany({ data: club.players.map((playerId, position) => ({ teamId: side.id, playerId, position })) });
  await prisma.teamScorecard.create({ data: { eventId: club.event, stageId: carded, teamId: side.id, playerId: club.players[0], strokes: JSON.stringify(new Array(18).fill(5)) } });
});
afterAll(async () => {
  try {
    await scrubClub(prisma, MARK);
  } finally {
    await prisma.$disconnect();
  }
});
beforeEach(async () => {
  session = club.session;
  await holdsSplit([60, 40]);
  await prisma.stage.update({ where: { id: pairs }, data: { handicapAllowance: 0 } });
  await holdsCount(2);
  await holdsCount(2, carded);
});

describe("how a pair's handicaps are shared", () => {
  it("SW-1 70/30 typed over the 60/40 shown; another organizer made it 50/50 meanwhile: refused, naming 50, and 50/50 stands", async () => {
    await holdsSplit([50, 50]);
    const said = await split([70, 30], [60, 40]);
    expect(await splitHeld(), "70/30 was written over the 50/50 this screen never showed: the pair plays off 13, not 15").toEqual([50, 50]);
    expect(said.ok).toBe(false);
    expect(said.error).toBe(splitTyped("50 / 50", "70 / 30"));
    expect(saysChangedElsewhere(said.error), `not said as a change on another screen: ${said.error ?? ""}`).toBe(true);
  });

  it("SW-2 back to the format's own split over the 70/30 shown; the club holds 50/50: refused, and 50/50 stands", async () => {
    await holdsSplit([50, 50]);
    const said = await split([], [70, 30]);
    expect(await splitHeld(), "the committee's 50/50 was cleared by a press that never saw it").toEqual([50, 50]);
    expect(said.ok).toBe(false);
    expect(said.error).toBe(splitBack("50 / 50", "60 / 40"));
  });

  it("SW-3 the committee's 70/30 shown, taken off since, and 60/40 typed: Saved, and the committee still has no split of its own", async () => {
    await holdsSplit([]);
    expect(await split([60, 40], [70, 30]), "the pair plays 60/40 already, and she was refused").toMatchObject({ ok: true });
    expect(await splitHeld(), "the format's own split was written down as the committee's").toEqual([]);
  });

  it("SW-4 a flat 40% in force too, 60/40 shown, 50/50 since, 70/30 typed: refused, naming the split and never the 40%", async () => {
    await prisma.stage.update({ where: { id: pairs }, data: { handicapAllowance: 40, allowanceWeights: [50, 50] } });
    const said = await split([70, 30], [60, 40]);
    expect(await splitHeld()).toEqual([50, 50]);
    expect(said.error).toBe(splitTyped("50 / 50", "70 / 30"));
  });

  it("SW-C CONTROLS 70/30 over the 60/40 held is stored; sent again it is Saved; and a press that says nothing of what it saw is taken", async () => {
    expect(await split([70, 30], [60, 40])).toMatchObject({ ok: true });
    expect(await splitHeld()).toEqual([70, 30]);
    expect(await split([70, 30], [60, 40]), "the same split sent twice was refused").toMatchObject({ ok: true });
    expect(await split([55, 45])).toMatchObject({ ok: true });
    expect(await splitHeld()).toEqual([55, 45]);
    expect(await split([], [55, 45]), "cleared on purpose, having seen the split held").toMatchObject({ ok: true });
    expect(await splitHeld()).toEqual([]);
  });
});

describe("how many scores count", () => {
  it("CB-1 three typed over the two shown; another organizer made it one meanwhile: refused, and one stands", async () => {
    await holdsCount(1);
    const said = await count(3, 2);
    expect(await countHeld(), "three was written over the one this screen never showed: every side's total and its allowance move").toBe(1);
    expect(said.ok).toBe(false);
    expect(said.error).toBe(countChose(1, 3));
    expect(saysChangedElsewhere(said.error), `not said as a change on another screen: ${said.error ?? ""}`).toBe(true);
  });

  it("CB-2 a card is in, she is asked, another organizer makes it one, and she says yes: refused, and one stands", async () => {
    expect(await count(3, 2, carded), "STAGING: three over the two held, with a card in, is asked about").toMatchObject({ ok: false, needsConfirm: true });
    await holdsCount(1, carded);
    const said = await count(3, 2, carded, true);
    expect(await countHeld(carded), "a yes to the question about the cards wrote over a count she never saw").toBe(1);
    expect(said).toMatchObject({ ok: false, error: countChose(1, 3) });
    expect(said.needsConfirm ?? false, "asked again, instead of being told").toBe(false);
  });

  it("CB-3 CONTROL one shown and the club holds none set, which is one: two chosen is stored", async () => {
    await holdsCount(0);
    expect(await count(2, 1), "no count set was read as another organizer's change").toMatchObject({ ok: true });
    expect(await countHeld()).toBe(2);
  });

  it("CB-C CONTROLS three over the two held is stored; sent again it is Saved; and a press that says nothing of what it saw is taken", async () => {
    expect(await count(3, 2)).toMatchObject({ ok: true });
    expect(await countHeld()).toBe(3);
    expect(await count(3, 2), "the same count sent twice was refused").toMatchObject({ ok: true });
    expect(await count(1)).toMatchObject({ ok: true });
    expect(await countHeld()).toBe(1);
  });
});

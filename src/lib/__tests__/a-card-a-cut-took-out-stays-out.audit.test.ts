import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { openPage, pressesOnACard } from "@/lib/domain/page-presses";

/**
 * A CARD A CUT TOOK OUT, AND ITS PLAYER THROUGH WHEN THE CUT IS MADE AGAIN (serious row 49, 24 Dec 2026), on real rows. Written by
 * the builder of the cure, before the cut was cured, because the ruling asked for it: "if a cut removes a card whose player can come
 * back when the cut is made again, the same late save can fill the new card".
 *
 * By hand. Round 1, gross, off scratch: p1 70, p2 71, p3 72, p4 73, p5 74; cut to three, so p1, p2 and p3. Before Round 1 is marked
 * finished, Round 2 is everybody's, and p5 scores a 4 on its hole 5: the club takes it (write 1) and the answer is lost. The cut is
 * made: p5 is out, and the card is taken out. Then p5's Round 1 card is corrected to 70 and the cut is made again: p1, p5 and p2,
 * so p5 is given a blank card. The save from before the cut goes again. That card is another card, given after the first was taken:
 * the 4 stays off it, and the page is told which hole. The number the first card left is 2, and the blank card starts from it.
 *
 * Each row says RED (wrong when written, by reading: the blank card began at nothing) or CONTROL (right then, and still to be right).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-card-a-cut-took-out-stays-out.audit.test.ts
 */
const prisma = new PrismaClient();
const MARK = "zz-cut-took-out";
const EMAIL = `${MARK}.desk@example.invalid`;
const session = { email: EMAIL, name: `${MARK} desk`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { saveScorecard, setRoundClosed } = await import("@/app/actions/tournament");
const { strokeCutField } = await import("@/lib/services/stroke-cut");

const HOLES = 18;
const BLANK: (number | null)[] = new Array<number | null>(HOLES).fill(null);
const FOUR_ON_THE_5TH = BLANK.map((v, i) => (i === 4 ? 4 : v));
const strokesFor = (total: number) => JSON.stringify([...new Array<number>(17).fill(4), total - 68]);

let orgId = "";
async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  if (orgs.length === 0) return;
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}
beforeAll(async () => {
  await scrub();
  orgId = (await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" }, select: { id: true } })).id;
}, 120_000);
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** Two medals and a cut to three between them; every player's Round 1 card is in. */
async function medals() {
  const { id: eventId } = await prisma.event.create({
    data: {
      name: `${MARK} ${randomBytes(3).toString("hex")}`, organizationId: orgId, status: "live", launchedAt: new Date(), format: "stroke", scoreApproval: "players",
      dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(HOLES).fill(4)), customYards: JSON.stringify(new Array(HOLES).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: HOLES }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: EMAIL, name: `${MARK} desk`, role: "admin" } });
  const medal = { eventId, type: "Stroke Play Round", format: "Individual Stroke Play", holes: HOLES, scoringBasis: "gross" };
  const r1 = (await prisma.stage.create({ data: { ...medal, position: 0 }, select: { id: true } })).id;
  const r2 = (await prisma.stage.create({ data: { ...medal, position: 1, cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 3 }, select: { id: true } })).id;
  const p: string[] = [];
  for (const [i, total] of [70, 71, 72, 73, 74].entries()) {
    const { id } = await prisma.player.create({
      data: { eventId, name: `${MARK} p${i + 1}`, email: `${MARK}.p${i + 1}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 0 },
      select: { id: true },
    });
    p.push(id);
    await prisma.scorecard.create({ data: { eventId, stageId: r1, playerId: id, strokes: strokesFor(total), status: "certified" } });
  }
  return { eventId, r1, r2, p };
}
type T = Awaited<ReturnType<typeof medals>>;

/** A page opened on that player's Round 2 card while nobody had begun it (told 0), and a 4 pressed on hole 5: the save, sent now or again. */
function aSaveFromBeforeTheCut(t: T, n: number) {
  const presses = pressesOnACard<number>({ holes: HOLES, writeNo: 0, same: (a, b) => a === b, page: openPage() });
  presses.pressed(4, 4);
  const from = presses.orderOf(FOUR_ON_THE_5TH);
  expect(from, "CONTROL: the page says its order").toBeDefined();
  return () => saveScorecard(t.r2, t.p[n - 1], [...FOUR_ON_THE_5TH], undefined, [...BLANK], { from });
}
/** What the club holds of that player's Round 2 card: its holes and its number. Null: no card. */
async function cardOf(t: T, n: number): Promise<{ holes: (number | null)[]; writeNo: number } | null> {
  const row = await prisma.scorecard.findFirst({ where: { stageId: t.r2, playerId: t.p[n - 1] }, select: { strokes: true, writeNo: true } });
  return row ? { holes: JSON.parse(row.strokes) as (number | null)[], writeNo: row.writeNo } : null;
}
const through = async (t: T) => [...((await strokeCutField(t.eventId, t.r2)) ?? [])].map((id) => t.p.indexOf(id) + 1).sort((a, b) => a - b);
/** The numbers the cards taken from Round 2 left on it, asked of the row whole: the column is the cure's own. */
async function numbersLeftOn(stageId: string): Promise<Record<string, number>> {
  const rows = await prisma.$queryRaw<{ cleared: string | null }[]>`SELECT to_jsonb(s) ->> 'cleared' AS cleared FROM "Stage" s WHERE s.id = ${stageId}`;
  const cleared = rows[0]?.cleared ?? null;
  expect(cleared, "Stage has no column `cleared` (A082): a card taken away leaves its number nowhere").not.toBeNull();
  return cleared ? (JSON.parse(cleared) as Record<string, number>) : {};
}
const said = (answer: Awaited<ReturnType<typeof saveScorecard>>): string => (answer.ok ? "" : (answer.conflict.words ?? answer.refused ?? ""));

/** p5's 4 is in and unheard; the cut is made and takes the card; p5's Round 1 card is corrected and the cut made again: a blank card. */
async function takenOutAndLetThrough() {
  const t = await medals();
  const save = aSaveFromBeforeTheCut(t, 5);
  expect((await save()).ok, "CONTROL: the club took the save whose answer is lost").toBe(true);
  expect(await cardOf(t, 5), "CONTROL: and holds it, one write old").toEqual({ holes: FOUR_ON_THE_5TH, writeNo: 1 });
  expect(await setRoundClosed(t.r1, true, true), "CONTROL: the cut is made, over the question it asks of a card with scores").toMatchObject({ ok: true });
  expect(await through(t)).toEqual([1, 2, 3]);
  expect(await cardOf(t, 5), "CONTROL: p5 missed it, and the card was taken out").toBeNull();
  expect(await setRoundClosed(t.r1, false)).toEqual({ ok: true });
  await prisma.scorecard.updateMany({ where: { stageId: t.r1, playerId: t.p[4] }, data: { strokes: strokesFor(70) } });
  expect(await setRoundClosed(t.r1, true, true), "CONTROL: the cut is made again").toMatchObject({ ok: true });
  expect(await through(t), "CONTROL: 70, 70 and 71").toEqual([1, 2, 5]);
  expect((await cardOf(t, 5))?.holes, "CONTROL: p5 is given a blank card").toEqual(BLANK);
  return { t, save };
}

describe("row 49, a card the cut took out, and its player through when the cut is made again", () => {
  // RED: the blank card began at nothing, so the 4 its page had read a blank under was written on it.
  it("RED the save from before the cut, sent again: the card he was given stays blank, and the page is told which hole", async () => {
    const { t, save } = await takenOutAndLetThrough();
    const again = await save();
    expect((await cardOf(t, 5))?.holes, "a score from before the cut came back by itself, on the card given after it").toEqual(BLANK);
    expect(again.ok, "taken, and nobody is asked").toBe(false);
    expect(said(again), "the page says nothing of hole 5").toMatch(/\bholes? (?:\d+(?:,| and) )*5\b/i);
  });

  // RED: there was nowhere to keep one. The card taken was at 1, so 2.
  it("RED the card the cut took leaves its number on the round, and the blank card given starts from it", async () => {
    const { t } = await takenOutAndLetThrough();
    expect((await numbersLeftOn(t.r2))[`p:${t.p[4]}`]).toBe(2);
    expect((await cardOf(t, 5))?.writeNo).toBe(2);
  });

  // CONTROL against the false alarm: p1 never had a Round 2 card before the cut gave one.
  it("CONTROL a player the cut let through, on a page opened before it: the first score is written, and nothing is said", async () => {
    const t = await medals();
    const save = aSaveFromBeforeTheCut(t, 1);
    expect(await setRoundClosed(t.r1, true), "CONTROL: the cut is made").toEqual({ ok: true });
    expect(await cardOf(t, 1), "CONTROL: a blank card, begun at nothing").toEqual({ holes: BLANK, writeNo: 0 });
    const first = await save();
    expect({ ok: first.ok, said: said(first) }).toEqual({ ok: true, said: "" });
    expect((await cardOf(t, 1))?.holes).toEqual(FOUR_ON_THE_5TH);
  });

  // CONTROL against the false alarm, the cut made twice more. By hand: p3 is through on 72 and given a blank card, out when p5's card
  // is corrected to 70, and through again when it is put back to 74. Nobody ever wrote on the card p3 was given first, so nothing of
  // p3's was cleared, and the page opened on it has its first score written.
  it("CONTROL a player given a blank card, left out by the cut made again and let through by the next: the first score is written, and nothing is said", async () => {
    const t = await medals();
    const cutAgainWithP5On = async (total: number) => {
      expect(await setRoundClosed(t.r1, false)).toEqual({ ok: true });
      await prisma.scorecard.updateMany({ where: { stageId: t.r1, playerId: t.p[4] }, data: { strokes: strokesFor(total) } });
      expect(await setRoundClosed(t.r1, true, true), "CONTROL: the cut is made again").toMatchObject({ ok: true });
    };
    expect(await setRoundClosed(t.r1, true), "CONTROL: the cut is made").toEqual({ ok: true });
    const save = aSaveFromBeforeTheCut(t, 3);
    await cutAgainWithP5On(70);
    expect({ through: await through(t), card: await cardOf(t, 3) }, "CONTROL: p3 is out, and the blank card was taken").toEqual({ through: [1, 2, 5], card: null });
    await cutAgainWithP5On(74);
    expect({ through: await through(t), card: await cardOf(t, 3) }, "p3 was told of a Clear nobody made").toEqual({ through: [1, 2, 3], card: { holes: BLANK, writeNo: 0 } });
    expect(await numbersLeftOn(t.r2)).toEqual({});
    const first = await save();
    expect({ ok: first.ok, said: said(first) }).toEqual({ ok: true, said: "" });
    expect((await cardOf(t, 3))?.holes).toEqual(FOUR_ON_THE_5TH);
  });
});

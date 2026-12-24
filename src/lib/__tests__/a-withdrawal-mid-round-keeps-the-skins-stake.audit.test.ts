import "dotenv/config";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A PLAYER WITHDRAWS WITH PART OF A CARD, IN A SKINS POT OF FOUR AT 10.00, pressed as the organizer presses it.
 *
 * Dan plays holes 1 to 6 and walks in. He returns no card for the round, so no hole of his is compared with anybody's, and
 * his 10.00 stays in the pot (`aLeaversCardCounts`; the Golf Product Lead, 22 Dec 2026, Q1).
 *
 * Worked by hand. Gross skins, so no handicap comes into it. The other three are level par but for three holes:
 *
 *   hole  1   Cat 3, par 4             Cat wins one: Dan's 3 there is off a card he never returned
 *   hole  2   all in par               tied, carries
 *   hole  3   Ann 2, par 3             Ann wins two skins: holes 2 and 3
 *   hole  4   Bea 3, par 4             Bea wins one
 *   holes 5 to 18                      tied, nobody's
 *
 * The pot is 4 x 10.00 = 40.00, over the four skins won: 10.00 a skin.
 *
 *           won    put in   net
 *   Ann   20.00    10.00   +10.00
 *   Bea   10.00    10.00     0.00
 *   Cat   10.00    10.00     0.00
 *   Dan    0.00    10.00   -10.00        40.00 in, 40.00 out, the nets sum to nothing
 *
 * Refused by the same figures: his stake handed back (30.00 over four skins is 7.50 each: Ann 15.00, Bea 7.50, Cat 7.50),
 * and his holes counted (the 1st is tied and carries, so 3, 1 and 0 skins: 30.00, 10.00, 0.00).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-withdrawal-mid-round-keeps-the-skins-stake.audit.test.ts
 */

type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

const { saveSkinsPot, setSkinsEntrants } = await import("@/app/actions/skins");
const { removeSignup, saveScorecard, setRoundClosed } = await import("@/app/actions/tournament");
const { skinsPotFor } = await import("@/lib/services/skins-pot");
const { NOTHING_SEEN } = await import("@/lib/domain/game-press");
const { moneyFor } = await import("@/lib/services/expenses");

const prisma = new PrismaClient();
const TAG = "zz-midround-skins";
const RUN = randomBytes(4).toString("hex");
const SECRETARY = `${TAG}-sec-${RUN}@example.invalid`;

const NAMES = ["Ann", "Bea", "Cat", "Dan"] as const;
type Who = (typeof NAMES)[number];
const email = (who: Who) => `${TAG}-${who}-${RUN}@example.invalid`.toLowerCase();

const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
/** Level par, with these holes played as given. */
const card = (holes: Record<number, number> = {}) => PARS.map((par, i) => holes[i + 1] ?? par);
const CARDS: Record<Who, number[]> = { Ann: card({ 3: 2 }), Bea: card({ 4: 3 }), Cat: card({ 1: 3 }), Dan: card({ 1: 3 }) };
const DAN_WALKS_IN_AFTER = 6;
const firstHoles = (strokes: number[], n: number): (number | null)[] => strokes.map((s, i) => (i < n ? s : null));

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

const t = { event: "", round: "", player: {} as Record<Who, string> };

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club", timeZone: "UTC" } });
  await prisma.user.create({ data: { email: SECRETARY, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
  const course = await prisma.course.create({
    data: {
      organizationId: org.id, name: `${TAG} course ${RUN}`, city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(new Array(18).fill(380)),
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const tee = await prisma.tee.create({ data: { courseId: course.id, name: `${TAG} white`, position: 0, courseRating: 70.8, slopeRating: 125, par: 72 } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} medal ${RUN}`, status: "live", shape: "single", format: "stroke", moneyMode: "split",
      dates: "", course: course.name, courseId: course.id, defaultTeeId: tee.id, city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"),
    },
  });
  t.event = event.id;
  await prisma.eventCourse.create({ data: { eventId: t.event, courseId: course.id } });
  await prisma.account.create({ data: { eventId: t.event, email: SECRETARY, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: SECRETARY, name: `${TAG} secretary`, eventId: t.event, role: "admin", viewRole: "admin" };
  t.round = (
    await prisma.stage.create({
      data: { eventId: t.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", handicapAllowance: 100 },
    })
  ).id;
  for (const [i, who] of NAMES.entries()) {
    const { id } = await prisma.player.create({
      data: { eventId: t.event, name: `${TAG} ${who}`, email: email(who), seed: i + 1, status: "confirmed", handicap: 8.4, handicapSource: "manual" },
    });
    t.player[who] = id;
  }
});

afterAll(async () => {
  session.current = null;
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const pot = async () => (await skinsPotFor(t.event, t.round, false, "full", ""))!;

/** What each of them is up or down, as the money screen adds it up. */
async function ledger(): Promise<Record<Who, number>> {
  const out = {} as Record<Who, number>;
  for (const who of NAMES) out[who] = (await moneyFor(t.event, email(who))).gamesCents;
  return out;
}

it("no amount is said until the round is closed, and then his 10.00 is in the pot and his holes are not compared", async () => {
  expect(await saveSkinsPot(t.round, { buyInCents: 1000, net: false, scope: "full", ...NOTHING_SEEN })).toMatchObject({ ok: true });
  expect(await setSkinsEntrants(t.round, false, "full", NAMES.map((who) => t.player[who]))).toEqual({ ok: true });

  expect(await saveScorecard(t.round, t.player.Dan, firstHoles(CARDS.Dan, DAN_WALKS_IN_AFTER))).toMatchObject({ ok: true });
  expect(await removeSignup(t.player.Dan)).toMatchObject({ ok: true, outcome: "withdrawn" });
  for (const who of ["Ann", "Bea", "Cat"] as const) {
    expect(await saveScorecard(t.round, t.player[who], CARDS[who])).toMatchObject({ ok: true });
  }

  // The other three are in, and the round is open: four stakes, and no amount against anybody.
  const open = await pot();
  expect(open.result!.potCents, "four stakes with the round open").toBe(4000);
  expect(open.result!.provisional, "final while the committee still has the round open").toBe(true);
  expect(open.result!.shares).toEqual([]);
  expect(open.transfers).toEqual([]);
  expect(await ledger()).toEqual({ Ann: 0, Bea: 0, Cat: 0, Dan: 0 });

  expect(await setRoundClosed(t.round, true, true)).toMatchObject({ ok: true });

  const closed = (await pot()).result!;
  expect(closed.provisional).toBe(false);
  expect(closed.potCents, "his stake stays in").toBe(4000);
  const shares = Object.fromEntries(
    NAMES.map((who) => {
      const share = closed.shares.find((s) => s.playerId === t.player[who]);
      return [who, [share?.skins, share?.wonCents, share?.netCents]];
    }),
  );
  expect(shares, "skins, won, net").toEqual({ Ann: [2, 2000, 1000], Bea: [1, 1000, 0], Cat: [1, 1000, 0], Dan: [0, 0, -1000] });

  const nets = await ledger();
  expect(nets, "the money screen").toEqual({ Ann: 1000, Bea: 0, Cat: 0, Dan: -1000 });
  expect(NAMES.reduce((sum, who) => sum + nets[who], 0), "the nets sum to nothing").toBe(0);
});

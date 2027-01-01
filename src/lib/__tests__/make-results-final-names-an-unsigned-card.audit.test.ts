import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * MAKE RESULTS FINAL ASKS FIRST, NAMING THE CARDS ENTERED AND NEVER SIGNED (Golf rulings of 27 Dec 2026, sheet c, no. 2;
 * QA, 28 Dec 2026: MODERATE, the score release, merged by 15 Jan 2027). HARD CASES WRITTEN BEFORE THE BUILD (Test
 * Engineer, 28 Dec 2026).
 *
 * THE RULING, not the code: "Make results final asks first, naming the unsigned cards in every round the press would
 * close, in the same sentence closing that round would use." It is the same act through a second door. Rule 3.3b(2): a
 * card not certified is the player's breach and the penalty is the Committee's to give, so the app asks and never
 * refuses. After Make results final nobody can certify without a reopen, so this is the last moment to say it. A round
 * the committee already closed has had its question and is not asked again.
 *
 * The signed words (UX Writer, 28 Dec 2026, F5 to F11; after any disputed refusal; before the "no scores" sentence, one
 * sentence each, one answer). The string holds no question: the box's heading asks (the design's amendment A14).
 *   one to three   "zz-Ann Lee’s and zz-Bo Park’s cards for Round 1 aren’t signed yet and will count as they stand.
 *                  Making the results final closes Round 1."
 *   more           "5 cards for Round 1 aren’t signed yet and will count as they stand. ..."
 *   staff approve  "approved" for "signed"
 *
 * The ruling's four cases:
 *   medal, players sign, 24 in, 22 certified, two entered     asked, both named. Yes: completed. No: nothing changes
 *   the same after the round was closed, its question answered  nothing said
 *   one card disputed and one unsigned                         refused for the dispute; the question comes after it is settled
 *   a casual round                                             nothing said: no casual card is certified
 *
 * THE FAULT ON LIVE (0a0f222e5): Make results final refuses a disputed card and, where staff approve, a certified one
 * waiting, and asks only about rounds with no scores. A card only entered is named in neither kind of round, so the
 * result is declared final on a card nobody signed, untold. No figure is wrong.
 *
 * The yes is the question's own words, sent back (`agreedTo`), as it is for the question about rounds nobody played.
 *
 * THE WORDS ARE THE UX WRITER'S TO SIGN (Golf rulings of 28 Dec 2026, sheet h, no. 3 and 4 give them; nobody has signed
 * them), so a row holds the NAMES, the COUNT and whether it says signed or approved, never the sentence.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/make-results-final-names-an-unsigned-card.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-FINAL-UNSIGNED";
const session = { email: `${TAG}.sec@example.invalid`.toLowerCase(), name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { setEventStatus, setRoundClosed } = await import("@/app/actions/tournament");
const { CASUAL_IS_NEVER_COMPLETED } = await import("@/lib/domain/tournament-status");

/** The first five of every field, by name; the rest are numbered. */
const NAMED = ["zz-Ann Lee", "zz-Bo Park", "zz-Cy Ode", "zz-Di Fenn", "zz-Ed Moss"];
/** How often a name is said. */
const times = (words: string, name: string) => words.split(name).length - 1;
const DISPUTED = "1 result is disputed, so the tournament can’t be finished yet. Open it on Score entry, settle the question, then finish.";
/** The way out a refused completion carries, drawn under its sentence. */
const TO_SCORE_ENTRY = { href: "/entry", says: "Open Score entry" };
const WAITING = "1 result is still waiting to be signed off, so the result is not settled yet. Approve or correct it on Score entry, then finish.";

type CardStatus = "entered" | "certified" | "approved" | "disputed";
interface Medal {
  eventId: string;
  r1: string;
  /** Each player's card in Round 1, in field order. */
  cards: string[];
}
let orgId = "";
let made = 0;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const marks = (status: CardStatus) =>
  status === "certified"
    ? { status, certifiedBy: "zz marker", certifiedAt: new Date(Date.now() - 60 * 60_000) }
    : status === "approved"
      ? { status, approvedBy: "zz committee", approvedAt: new Date() }
      : { status };

/**
 * A live one-round medal (two rounds with `secondRound`, the second with no scores), every player's card complete, each
 * with the status `statusOf` gives it by its place in the field. The session is put on it.
 */
async function medal(o: { approval: "players" | "staff"; field: number; statusOf: (i: number) => CardStatus; shape?: string; secondRound?: boolean }): Promise<Medal> {
  const n = ++made;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} medal ${n}`, status: "live", dates: "Saturday", course: "Home", city: "", address: "",
      regDeadline: "", shareToken: `${TAG}-${process.pid}-${n}`, scoreApproval: o.approval, launchedAt: new Date(),
      ...(o.shape ? { shape: o.shape } : {}),
    },
    select: { id: true },
  });
  session.eventId = event.id;
  await prisma.account.create({ data: { eventId: event.id, email: session.email, name: session.name, role: "admin" } });
  const round = { eventId: event.id, type: "Stroke Play Round", format: "Stroke Play", holes: 18 };
  const r1 = (await prisma.stage.create({ data: { ...round, position: 0 }, select: { id: true } })).id;
  if (o.secondRound) await prisma.stage.create({ data: { ...round, position: 1 } });
  const cards: string[] = [];
  for (let i = 0; i < o.field; i += 1) {
    const player = await prisma.player.create({
      data: {
        eventId: event.id, name: NAMED[i] ?? `zz-Player ${i + 1}`, email: `${TAG}.${n}.${i}@example.invalid`.toLowerCase(),
        seed: i + 1, handicap: 10, status: "confirmed",
      },
      select: { id: true },
    });
    const card = await prisma.scorecard.create({
      data: { eventId: event.id, stageId: r1, playerId: player.id, strokes: JSON.stringify(new Array(18).fill(4 + (i % 3))), ...marks(o.statusOf(i)) },
      select: { id: true },
    });
    cards.push(card.id);
  }
  return { eventId: event.id, r1, cards };
}

/** What Make results final leaves behind: the tournament's status and how many of its rounds are closed. */
const stands = async (eventId: string) => {
  const e = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true } });
  const rounds = await prisma.stage.findMany({ where: { eventId }, select: { closedAt: true } });
  return { status: e.status, closed: rounds.filter((r) => r.closedAt !== null).length };
};
const LIVE_AND_OPEN = { status: "live", closed: 0 };
/** The press, with the Free plan's own question already answered: this file is about the golf. */
const makeFinal = (eventId: string, agreedTo = "") => setEventStatus(eventId, "completed", true, agreedTo);
/** Ann and Bo are first and second in the field. */
const twoUnsigned = (rest: CardStatus) => (i: number): CardStatus => (i < 2 ? "entered" : rest);

beforeAll(async () => {
  await scrub();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
}, 60_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

describe("Make results final, where players sign and no staff approve", () => {
  it("24 in, 22 certified, two entered: the secretary is asked “zz-Ann Lee’s and zz-Bo Park’s cards for Round 1 aren’t signed yet …”, nothing changes until she says yes, and yes completes it", async () => {
    const m = await medal({ approval: "players", field: 24, statusOf: twoUnsigned("certified") });
    const asked = await makeFinal(m.eventId);
    expect(asked.ok, "the result was declared final on two cards nobody signed, with nothing said").toBe(false);
    expect([times(asked.error ?? "", "zz-Ann Lee"), times(asked.error ?? "", "zz-Bo Park")], "each is named, once").toEqual([1, 1]);
    expect(asked.error ?? "", "where players sign it waits on a signature").toMatch(/signed/);
    expect(asked.error ?? "").not.toMatch(/approved/);
    expect(await stands(m.eventId), "asked, and completed anyway").toEqual(LIVE_AND_OPEN);
    // Yes, in the question's own words.
    expect(await makeFinal(m.eventId, asked.error)).toEqual({ ok: true });
    expect(await stands(m.eventId)).toEqual({ status: "completed", closed: 1 });
  }, 120_000);

  it("five cards entered and never signed: asked by their number, “5 cards for Round 1 aren’t signed yet …”, and nothing is completed", async () => {
    const m = await medal({ approval: "players", field: 8, statusOf: (i) => (i < 5 ? "entered" : "certified") });
    const asked = await makeFinal(m.eventId);
    expect(asked.ok, "the result was declared final on five cards nobody signed, with nothing said").toBe(false);
    expect(asked.error ?? "", "more than three are counted").toContain("5 cards");
    expect(asked.error ?? "", "more than three are counted, never listed").not.toContain("zz-Ann Lee");
    expect(await stands(m.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("one card disputed and one unsigned: refused for the dispute, and once it is settled the secretary is asked about zz-Bo Park’s card alone", async () => {
    const m = await medal({ approval: "players", field: 6, statusOf: (i) => (i === 0 ? "disputed" : i === 1 ? "entered" : "certified") });
    expect(await makeFinal(m.eventId), "STAGING: the dispute is refused first").toEqual({ ok: false, error: DISPUTED, wayOut: TO_SCORE_ENTRY });
    // The committee rules on Ann's card: it stands, certified.
    await prisma.scorecard.update({ where: { id: m.cards[0] }, data: marks("certified") });
    const asked = await makeFinal(m.eventId);
    expect(asked.ok, "the dispute settled, the result was declared final on a card nobody signed, with nothing said").toBe(false);
    expect(times(asked.error ?? "", "zz-Bo Park"), "the unsigned card is named, once").toBe(1);
    expect(asked.error ?? "", "a certified card was named").not.toContain("zz-Ann Lee");
    expect(await stands(m.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("a second round with no scores and two unsigned cards in the first: one question says both, one sentence each, and one yes completes it", async () => {
    const m = await medal({ approval: "players", field: 6, statusOf: twoUnsigned("certified"), secondRound: true });
    const asked = await makeFinal(m.eventId);
    expect(asked.ok).toBe(false);
    expect(asked.error ?? "", "STAGING: the round nobody played is asked about, as today").toContain("Round 2 has no scores.");
    expect([times(asked.error ?? "", "zz-Ann Lee"), times(asked.error ?? "", "zz-Bo Park")], "the unsigned cards were left out of the question").toEqual([1, 1]);
    expect(await stands(m.eventId)).toEqual(LIVE_AND_OPEN);
    expect(await makeFinal(m.eventId, asked.error)).toEqual({ ok: true });
    expect(await stands(m.eventId)).toEqual({ status: "completed", closed: 2 });
  }, 120_000);

  it("CONTROL (green today): the dispute is refused, in the words it has, and the unsigned card is not mentioned beside it", async () => {
    const m = await medal({ approval: "players", field: 6, statusOf: (i) => (i === 0 ? "disputed" : i === 1 ? "entered" : "certified") });
    expect(await makeFinal(m.eventId)).toEqual({ ok: false, error: DISPUTED, wayOut: TO_SCORE_ENTRY });
    expect(await stands(m.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("CONTROL (green today): the round already closed with its question answered: Make results final says nothing more", async () => {
    const m = await medal({ approval: "players", field: 24, statusOf: twoUnsigned("certified") });
    expect(await setRoundClosed(m.r1, true), "STAGING: closing the round asks, naming both").toEqual({
      ok: false,
      needsUnsignedConfirm: true,
      error: "zz-Ann Lee’s and zz-Bo Park’s cards aren’t signed yet and will count as they stand. They can still be signed after Round 1 is closed. Close Round 1 anyway?",
    });
    expect(await setRoundClosed(m.r1, true, true), "STAGING: Close anyway").toEqual({ ok: true });
    expect(await makeFinal(m.eventId), "a round that has had its question was asked again").toEqual({ ok: true });
    expect(await stands(m.eventId)).toEqual({ status: "completed", closed: 1 });
  }, 120_000);

  it("CONTROL (green today): every card signed: completed on the first press, nothing asked", async () => {
    const m = await medal({ approval: "players", field: 6, statusOf: () => "certified" });
    expect(await makeFinal(m.eventId)).toEqual({ ok: true });
    expect(await stands(m.eventId)).toEqual({ status: "completed", closed: 1 });
  }, 120_000);

  it("CONTROL (green today): a casual round is never completed, and nothing is said of a signature: no casual card is certified", async () => {
    const m = await medal({ approval: "players", field: 4, statusOf: () => "entered", shape: "match" });
    const res = await makeFinal(m.eventId);
    expect(res).toEqual({ ok: false, error: CASUAL_IS_NEVER_COMPLETED });
    expect(res.error ?? "").not.toMatch(/signed|approved/);
    expect(await stands(m.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);
});

describe("Make results final, where staff approve", () => {
  it("two cards entered and never certified: asked in the committee's word, “zz-Ann Lee’s and zz-Bo Park’s cards aren’t approved yet …”, and nothing is completed until yes", async () => {
    const m = await medal({ approval: "staff", field: 6, statusOf: twoUnsigned("approved") });
    const asked = await makeFinal(m.eventId);
    expect(asked.ok, "the result was declared final on two cards nobody approved, with nothing said").toBe(false);
    expect([times(asked.error ?? "", "zz-Ann Lee"), times(asked.error ?? "", "zz-Bo Park")], "each is named, once").toEqual([1, 1]);
    expect(asked.error ?? "", "where staff approve it waits on an approval").toMatch(/approved/);
    expect(asked.error ?? "").not.toMatch(/signed/);
    expect(await stands(m.eventId)).toEqual(LIVE_AND_OPEN);
    expect(await makeFinal(m.eventId, asked.error)).toEqual({ ok: true });
    expect(await stands(m.eventId)).toEqual({ status: "completed", closed: 1 });
  }, 120_000);

  it("CONTROL (green today): a certified card waiting for the committee is refused, not asked about", async () => {
    const m = await medal({ approval: "staff", field: 6, statusOf: (i) => (i === 0 ? "certified" : "approved") });
    expect(await makeFinal(m.eventId)).toEqual({ ok: false, error: WAITING, wayOut: TO_SCORE_ENTRY });
    expect(await makeFinal(m.eventId, WAITING), "a yes does not get past a refusal").toEqual({ ok: false, error: WAITING, wayOut: TO_SCORE_ENTRY });
    expect(await stands(m.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("CONTROL (green today): every card approved: completed on the first press, nothing asked", async () => {
    const m = await medal({ approval: "staff", field: 6, statusOf: () => "approved" });
    expect(await makeFinal(m.eventId)).toEqual({ ok: true });
    expect(await stands(m.eventId)).toEqual({ status: "completed", closed: 1 });
  }, 120_000);
});

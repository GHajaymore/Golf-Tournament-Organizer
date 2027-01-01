import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE CLOSE SAYS WHICH CARDS IT CLOSES OVER: THE ROWS STILL MISSING (design of the January score release, 28 Dec 2026,
 * "Rows still missing"; Golf rulings of 28 Dec 2026, sheet h, no. 1 to 5). HARD CASES WRITTEN BEFORE THE BUILD (Test
 * Engineer, 28 Dec 2026). The first rows are in `make-results-final-names-an-unsigned-card.audit.test.ts` and
 * `an-approved-card-with-a-hole-missing-is-still-named.audit.test.ts`.
 *
 * THE RULES AND THE RULINGS, not the design's code.
 *   Rule 3.3c    in stroke play every hole must be holed out: a card with a hole missing is no score for the round.
 *   Rule 21.1    in Stableford a hole not holed out scores 0 points and the player is placed on the rest.
 *   Rule 3.3b    a card not certified is the player's breach; the penalty is the Committee's, so the app asks.
 *   28h no. 2    a short card is named at Close and at Make results final, stroke play only, "named once, never again
 *                as unsigned". Two or three by name, more by their number ("4 cards for Round 1 have ...").
 *   28h no. 3    two rounds: one sentence each, naming its round.
 *   28h no. 4    staff approve, a card only entered: a question. One certified and waiting: refused, as today.
 *   28h no. 5    by name, A to Z, not the order the cards were made in.
 *   28h no. 1    a season: each week by its own format; a stroke week's short card has no place.
 *
 * THE WORDS ARE THE UX WRITER'S TO SIGN, so a row holds the NAMES and the COUNT and which sentence a name is in, never
 * the sentence. The one sentence held whole is today's refusal of a certified card waiting, which does not change.
 *
 * A NINE-HOLE ROUND, by counting holes: the round is nine holes, so nine holed out is every hole and the card is
 * returned; eight is one short (Rule 3.3c is about the holes of the round, not eighteen).
 *
 * THE FAULT ON LIVE (be168953d): the close and Make results final count a card's status alone. One approved with a
 * hole missing is asked about by neither, a card unsigned and short is named only as unsigned, Make results final names
 * nobody at all, and the names come in the order the cards were made.
 *
 * The yes at Make results final is the question's own words sent back, so a card signed while she reads makes another
 * sentence and she is asked again (the design, "Lock and two desks").
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-close-says-which-cards-it-closes-over.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-CLOSE-WHICH-CARDS";
const session = { email: `${TAG}.sec@example.invalid`.toLowerCase(), name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { setEventStatus, setRoundClosed } = await import("@/app/actions/tournament");

/** The way out a refused completion carries, drawn under its sentence. */
const TO_SCORE_ENTRY = { href: "/entry", says: "Open Score entry" };
const WAITING = "1 result is still waiting to be signed off, so the result is not settled yet. Approve or correct it on Score entry, then finish.";

type CardStatus = "entered" | "certified" | "approved";
interface Entrant {
  name: string;
  /** His card in each round, in round order. */
  cards: { status: CardStatus; short?: boolean }[];
}
interface Built {
  eventId: string;
  rounds: string[];
  /** The card of each player (by name) in each round. */
  cardOf: (name: string, round?: number) => string;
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
 * A live tournament of stroke rounds, the players made in the order given, each with a card in every round: every hole
 * of the round in, or (short) the 7th never holed out. The session is put on it.
 */
async function eventOf(o: {
  approval: "players" | "staff";
  field: Entrant[];
  holes?: 9 | 18;
  stableford?: boolean;
  league?: boolean;
}): Promise<Built> {
  const n = ++made;
  const holes = o.holes ?? 18;
  const roundCount = o.field[0].cards.length;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} event ${n}`, status: "live", dates: "Saturday", course: "Home", city: "", address: "",
      regDeadline: "", shareToken: `${TAG}-${process.pid}-${n}`, scoreApproval: o.approval, launchedAt: new Date(),
      ...(o.league ? { playKind: "league" } : {}),
    },
    select: { id: true },
  });
  session.eventId = event.id;
  await prisma.account.create({ data: { eventId: event.id, email: session.email, name: session.name, role: "admin" } });
  const rounds: string[] = [];
  for (let r = 0; r < roundCount; r += 1) {
    const stage = await prisma.stage.create({
      data: {
        eventId: event.id, position: r, type: "Stroke Play Round", holes,
        ...(o.stableford ? { format: "Stableford", scoringBasis: "stableford" } : { format: "Stroke Play" }),
      },
      select: { id: true },
    });
    rounds.push(stage.id);
  }
  const cardIds = new Map<string, string>();
  for (const [i, f] of o.field.entries()) {
    const player = await prisma.player.create({
      data: { eventId: event.id, name: f.name, email: `${TAG}.${n}.${i}@example.invalid`.toLowerCase(), seed: i + 1, handicap: 10, status: "confirmed" },
      select: { id: true },
    });
    for (const [r, c] of f.cards.entries()) {
      const strokes: (number | null)[] = new Array(holes).fill(4 + (i % 3));
      if (c.short) strokes[6] = null;
      const card = await prisma.scorecard.create({
        data: { eventId: event.id, stageId: rounds[r], playerId: player.id, strokes: JSON.stringify(strokes), ...marks(c.status) },
        select: { id: true },
      });
      cardIds.set(`${f.name}|${r}`, card.id);
    }
  }
  return { eventId: event.id, rounds, cardOf: (name, round = 0) => cardIds.get(`${name}|${round}`) ?? "" };
}

const one = (name: string, status: CardStatus, short = false): Entrant => ({ name, cards: [{ status, short }] });
/** Players with a complete card of `status`, numbered, to fill a field. */
const others = (count: number, status: CardStatus, rounds = 1): Entrant[] =>
  Array.from({ length: count }, (_, i) => ({ name: `zz-Player ${i + 1}`, cards: Array.from({ length: rounds }, () => ({ status })) }));

const stands = async (eventId: string) => {
  const e = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true } });
  const all = await prisma.stage.findMany({ where: { eventId }, select: { closedAt: true } });
  return { status: e.status, closed: all.filter((r) => r.closedAt !== null).length };
};
const LIVE_AND_OPEN = { status: "live", closed: 0 };
/** The press, with the Free plan's own question already answered: this file is about the golf. */
const makeFinal = (eventId: string, agreedTo = "") => setEventStatus(eventId, "completed", true, agreedTo);
/** How often a name is said. */
const times = (words: string, name: string) => words.split(name).length - 1;
/** The sentences of a question, each ending at its full stop or question mark. No invented name holds either. */
const sentences = (words: string) => words.split(/(?<=[.?])\s+/);
const sentenceNaming = (words: string, name: string) => sentences(words).find((s) => s.includes(name)) ?? "";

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

describe("cards with a hole missing, approved, in stroke play", () => {
  const twoShort = () => eventOf({ approval: "staff", field: [one("zz-Cy Ode", "approved", true), one("zz-Di Roe", "approved", true), ...others(3, "approved")] });

  it("two short cards: Close Round 1 asks, naming zz-Cy Ode and zz-Di Roe, and the round stays open", async () => {
    const b = await twoShort();
    const asked = await setRoundClosed(b.rounds[0], true);
    expect(asked.ok, "the round was closed over two cards with a hole missing, and nobody was named").toBe(false);
    expect([times(asked.error ?? "", "zz-Cy Ode"), times(asked.error ?? "", "zz-Di Roe")], "each is named, once").toEqual([1, 1]);
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("two short cards: Make results final asks, naming both, and nothing is completed", async () => {
    const b = await twoShort();
    const asked = await makeFinal(b.eventId);
    expect(asked.ok, "the result was declared final over two cards with a hole missing, and nobody was named").toBe(false);
    expect([times(asked.error ?? "", "zz-Cy Ode"), times(asked.error ?? "", "zz-Di Roe")]).toEqual([1, 1]);
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("four short cards: Close Round 1 asks by their number, “4 cards …”, naming nobody, and the round stays open", async () => {
    const short = ["zz-Cy Ode", "zz-Di Roe", "zz-Ed Moss", "zz-Flo Hale"];
    const b = await eventOf({ approval: "staff", field: [...short.map((name) => one(name, "approved", true)), ...others(3, "approved")] });
    const asked = await setRoundClosed(b.rounds[0], true);
    expect(asked.ok, "the round was closed over four cards with a hole missing, with nothing said").toBe(false);
    expect(asked.error ?? "", "more than three are counted").toContain("4 cards");
    expect(short.map((name) => times(asked.error ?? "", name)), "more than three are never listed").toEqual([0, 0, 0, 0]);
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("one card short and not approved beside one only not approved: zz-Cy Ode is named once, for the hole, and not in the sentence that names zz-Di Roe", async () => {
    const b = await eventOf({ approval: "staff", field: [one("zz-Cy Ode", "entered", true), one("zz-Di Roe", "entered"), ...others(3, "approved")] });
    const asked = await setRoundClosed(b.rounds[0], true);
    expect(asked.ok, "STAGING: the close asks today, about both as not approved").toBe(false);
    expect([times(asked.error ?? "", "zz-Cy Ode"), times(asked.error ?? "", "zz-Di Roe")], "each is named once").toEqual([1, 1]);
    expect(sentenceNaming(asked.error ?? "", "zz-Cy Ode"), "the short card was named only as not approved, in one list with a complete one").not.toContain("zz-Di Roe");
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("one card short and not approved: Make results final asks, naming zz-Cy Ode once", async () => {
    const b = await eventOf({ approval: "staff", field: [one("zz-Cy Ode", "entered", true), ...others(3, "approved")] });
    const asked = await makeFinal(b.eventId);
    expect(asked.ok, "the result was declared final over a card short and not approved, with nothing said").toBe(false);
    expect(times(asked.error ?? "", "zz-Cy Ode"), "named once, never again as not approved").toBe(1);
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);
});

describe("where a hole missing costs no place, nobody is asked", () => {
  it("GREEN TODAY, AND STAYS: Stableford, a card with a hole missing, approved: Close Round 1 asks nothing (the hole is 0 points, Rule 21.1)", async () => {
    const b = await eventOf({ approval: "staff", stableford: true, field: [one("zz-Cy Ode", "approved", true), ...others(3, "approved")] });
    expect(await setRoundClosed(b.rounds[0], true)).toEqual({ ok: true });
    expect(await stands(b.eventId)).toEqual({ status: "live", closed: 1 });
  }, 120_000);

  it("GREEN TODAY, AND STAYS: Stableford, the same card: Make results final asks nothing and completes", async () => {
    const b = await eventOf({ approval: "staff", stableford: true, field: [one("zz-Cy Ode", "approved", true), ...others(3, "approved")] });
    expect(await makeFinal(b.eventId)).toEqual({ ok: true });
    expect(await stands(b.eventId)).toEqual({ status: "completed", closed: 1 });
  }, 120_000);

  it("GREEN TODAY, AND STAYS: a nine-hole round, nine holes in and approved, is a returned card: Close asks nothing", async () => {
    const b = await eventOf({ approval: "staff", holes: 9, field: [one("zz-Cy Ode", "approved"), ...others(3, "approved")] });
    expect(await setRoundClosed(b.rounds[0], true), "nine holes of a nine-hole round were asked about").toEqual({ ok: true });
    expect(await stands(b.eventId)).toEqual({ status: "live", closed: 1 });
  }, 120_000);
});

describe("a nine-hole round and a season's week", () => {
  it("a nine-hole round, eight holes in and approved, is short: Close asks, naming zz-Cy Ode", async () => {
    const b = await eventOf({ approval: "staff", holes: 9, field: [one("zz-Cy Ode", "approved", true), ...others(3, "approved")] });
    const asked = await setRoundClosed(b.rounds[0], true);
    expect(asked.ok, "a nine-hole round was closed over a card of eight holes, and nobody was named").toBe(false);
    expect(times(asked.error ?? "", "zz-Cy Ode")).toBe(1);
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("a season's stroke week, a card with a hole missing, approved: closing the week asks, naming zz-Cy Ode", async () => {
    const b = await eventOf({ approval: "staff", league: true, field: [one("zz-Cy Ode", "approved", true), ...others(3, "approved")] });
    const asked = await setRoundClosed(b.rounds[0], true);
    expect(asked.ok, "the week was closed over a card with a hole missing, and nobody was named").toBe(false);
    expect(times(asked.error ?? "", "zz-Cy Ode")).toBe(1);
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("CONTROL (green today): a season's stroke week, every card complete and approved: the week closes, nothing asked", async () => {
    const b = await eventOf({ approval: "staff", league: true, field: [one("zz-Cy Ode", "approved"), ...others(3, "approved")] });
    expect(await setRoundClosed(b.rounds[0], true)).toEqual({ ok: true });
  }, 120_000);
});

describe("unsigned cards: two rounds, the order of names, and a card signed while she reads", () => {
  it("two open rounds at Make results final: each round says its own names, zz-Ann Lee with Round 1 and zz-Bo Park with Round 2", async () => {
    const b = await eventOf({
      approval: "players",
      field: [
        { name: "zz-Ann Lee", cards: [{ status: "entered" }, { status: "certified" }] },
        { name: "zz-Bo Park", cards: [{ status: "certified" }, { status: "entered" }] },
        ...others(3, "certified", 2),
      ],
    });
    const asked = await makeFinal(b.eventId);
    expect(asked.ok, "the result was declared final over an unsigned card in each round, with nothing said").toBe(false);
    const ann = sentenceNaming(asked.error ?? "", "zz-Ann Lee");
    const bo = sentenceNaming(asked.error ?? "", "zz-Bo Park");
    expect([ann.includes("Round 1"), ann.includes("zz-Bo Park")], "Round 1's sentence names Ann and her round, and not Bo").toEqual([true, false]);
    expect([bo.includes("Round 2"), bo.includes("zz-Ann Lee")], "Round 2's sentence names Bo and his round, and not Ann").toEqual([true, false]);
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
    // One yes, in the question's own words, closes both.
    expect(await makeFinal(b.eventId, asked.error)).toEqual({ ok: true });
    expect(await stands(b.eventId)).toEqual({ status: "completed", closed: 2 });
  }, 120_000);

  it("zz-Bo Park’s card made first, then zz-Ann Lee’s: Close Round 1 names them A to Z, Ann before Bo", async () => {
    const b = await eventOf({ approval: "players", field: [one("zz-Bo Park", "entered"), one("zz-Ann Lee", "entered"), ...others(3, "certified")] });
    const asked = await setRoundClosed(b.rounds[0], true);
    expect(asked.ok, "STAGING: the close asks today, naming both").toBe(false);
    const said = asked.error ?? "";
    expect([times(said, "zz-Ann Lee"), times(said, "zz-Bo Park")]).toEqual([1, 1]);
    expect(said.indexOf("zz-Ann Lee"), "the names came in the order the cards were made, which nobody at the desk knows").toBeLessThan(said.indexOf("zz-Bo Park"));
  }, 120_000);

  it("the same field at Make results final: asked, Ann before Bo", async () => {
    const b = await eventOf({ approval: "players", field: [one("zz-Bo Park", "entered"), one("zz-Ann Lee", "entered"), ...others(3, "certified")] });
    const asked = await makeFinal(b.eventId);
    expect(asked.ok, "the result was declared final over two unsigned cards, with nothing said").toBe(false);
    const said = asked.error ?? "";
    expect([times(said, "zz-Ann Lee"), times(said, "zz-Bo Park")]).toEqual([1, 1]);
    expect(said.indexOf("zz-Ann Lee")).toBeLessThan(said.indexOf("zz-Bo Park"));
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);

  it("zz-Bo Park signs between the question and the yes: she is asked again, about zz-Ann Lee alone, and only a yes to that completes it", async () => {
    const b = await eventOf({ approval: "players", field: [one("zz-Ann Lee", "entered"), one("zz-Bo Park", "entered"), ...others(3, "certified")] });
    const first = await makeFinal(b.eventId);
    expect(first.ok, "the result was declared final over two unsigned cards, with nothing said").toBe(false);
    expect([times(first.error ?? "", "zz-Ann Lee"), times(first.error ?? "", "zz-Bo Park")]).toEqual([1, 1]);
    // Bo certifies while she reads the box.
    await prisma.scorecard.update({ where: { id: b.cardOf("zz-Bo Park") }, data: marks("certified") });
    const second = await makeFinal(b.eventId, first.error);
    expect(second.ok, "a yes to a question about two cards was taken for a question about one").toBe(false);
    expect([times(second.error ?? "", "zz-Ann Lee"), times(second.error ?? "", "zz-Bo Park")], "the new question names Ann alone").toEqual([1, 0]);
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
    expect(await makeFinal(b.eventId, second.error)).toEqual({ ok: true });
    expect(await stands(b.eventId)).toEqual({ status: "completed", closed: 1 });
  }, 120_000);
});

describe("where staff approve", () => {
  it("GREEN TODAY, AND STAYS: of two cards not approved one is certified and waiting: Make results final is refused, as today, and nobody is asked", async () => {
    const b = await eventOf({ approval: "staff", field: [one("zz-Ann Lee", "certified"), one("zz-Bo Park", "entered"), ...others(3, "approved")] });
    expect(await makeFinal(b.eventId)).toEqual({ ok: false, error: WAITING, wayOut: TO_SCORE_ENTRY });
    expect(await makeFinal(b.eventId, WAITING), "a yes does not get past a refusal").toEqual({ ok: false, error: WAITING, wayOut: TO_SCORE_ENTRY });
    expect(await stands(b.eventId)).toEqual(LIVE_AND_OPEN);
  }, 120_000);
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A COMPLETE PAPER CARD TYPED BY STAFF COUNTS AS RETURNED (journey row 10; Golf Product Lead, 9 Dec 2026).
 *
 * Written BEFORE the change, by somebody other than its builder, from the ruling and the Rules of Golf.
 *
 * Rule 3.3b: in stroke play a card is returned when the player and the marker have certified the hole scores and it is
 * handed in. A paper card in the committee's hands is signed on the paper, so the committee typing it is recording a
 * card it already holds. THE LIMITS OF THE RULING, each with its own case below:
 *
 *   - only STAFF, and only a card with every hole in. A part-typed card is still being written;
 *   - a player keeping their own card still signs it themselves;
 *   - a disputed card keeps its dispute; an approved card stays locked until it is reopened;
 *   - the committee's acceptance stays its own step;
 *   - the record says who: "<staff name> (from the paper card)", with the time;
 *   - editing it afterwards sends it back to being written until it is saved complete again.
 *
 * "RED ON MAIN" in a name: the case fails until the change is made. It prints `status: "entered"` where `"certified"`
 * is expected, unless its own comment says otherwise. "STAYS" in a name: a control, green before and after.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-typed-paper-card-is-returned.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-typed-paper-card";
const at = (who: string) => `${TAG}.${who}@example.invalid`;

type Session = { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string };
let session: Session | null = null;
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveScorecard, saveTeamScorecard, saveMatchScorecard, approveRound, approveScorecard, reopenScorecard, disputeScorecard } = await import(
  "@/app/actions/tournament"
);
const { savePlayCard } = await import("@/app/actions/play");
const { loadEventState } = await import("@/lib/services/tournament");
const { roundCloseFactsFor } = await import("@/lib/services/tournament-facts");
const { cardsReturned } = await import("@/lib/domain/cards-returned");
const { cardRevision, NO_CARD_REVISION } = await import("@/lib/domain/pending-card");
const { cardCells } = await import("@/lib/domain/pick-up-mark");

type Card = (number | null)[];
type Marks = (boolean | null)[];
type Who = "ann" | "bea" | "cal";

const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5];
/** The paper card: 41 out, 41 in, 82. Added up by hand, and checked below. */
const PAPER: number[] = [5, 6, 4, 4, 5, 4, 3, 5, 5, 4, 6, 4, 5, 4, 5, 3, 4, 6];
const blank = (holes = 18): Card => new Array<number | null>(holes).fill(null);
/** `changes` by hole number, as it is printed on the card. */
const on = (base: readonly (number | null)[], changes: Record<number, number | null>): Card => base.map((v, i) => (i + 1 in changes ? changes[i + 1] : v));

const SECRETARY = "Oona Secretary";
const HELPER = "Ash Helper";
const paperBy = (name: string) => `${name} (from the paper card)`;

/* ── The people ───────────────────────────────────────────────────────────── */

interface Round {
  eventId: string;
  stageId: string;
  holes: number;
  id: Record<Who, string>;
}
const asStaff = (r: Round, role: "admin" | "assistant" = "admin") => {
  const who = role === "admin" ? "organizer" : "assistant";
  session = { eventId: r.eventId, email: at(who), viewRole: role, name: role === "admin" ? SECRETARY : HELPER, role, userId: `zz-${who}`, accountId: "" };
};
const asPlayer = (r: Round, who: Who) => {
  session = { eventId: r.eventId, email: at(who), viewRole: "player", name: `${TAG} ${who}`, role: "player", userId: `zz-${who}`, accountId: "" };
};

/* ── The doors, each spelled exactly as its screen spells it ──────────────── */

/**
 * SCORE ENTRY'S OWN SAVE (`StrokePlayEntry`, `saveCards`): the card on the desk's screen, the card it read, and what was
 * said of each hole. THE ONE PLACE TO CHANGE if the change adds a word to that call: put the word in `DESK_SAYS`, as
 * the screen sends it, and every case below follows.
 */
const DESK_SAYS = {};
const typedMarks = (card: Card): Marks => card.map((s) => (s === null ? null : false));
const deskSave = (r: Round, who: Who, sent: Card, read: Card = blank(r.holes), marks: { sent?: Marks; read?: Marks } = {}) =>
  saveScorecard(r.stageId, r.id[who], sent, undefined, read, {
    pickUps: marks.sent ?? typedMarks(sent),
    readPickUps: marks.read ?? typedMarks(read),
    ...DESK_SAYS,
  });

/** THE PLAYER'S CARD ON A PHONE (`PlayerCard`): the revision it was built on, the card it was drawn for, and no card read. */
const phoneSave = (r: Round, who: Who, card: Card, revision: string) =>
  saveScorecard(r.stageId, r.id[who], card, revision, undefined, { pickUps: typedMarks(card), drawnFor: { stageId: r.stageId, playerId: r.id[who] } });
/** The revision of a card whose every figure was typed in: what a phone that has just read it holds. */
const revisionOf = (card: Card) => cardRevision(cardCells(card, typedMarks(card)));

/** A refusal, however it is said: some doors throw it and some answer it. Empty when the save went through. */
async function refusal(press: () => Promise<unknown>): Promise<string> {
  try {
    const res = (await press()) as { ok?: boolean; error?: string; refused?: string; conflict?: { words?: string } } | undefined;
    return res && res.ok === false ? (res.error ?? res.refused ?? res.conflict?.words ?? "refused") : "";
  } catch (e) {
    return e instanceof Error ? e.message || "refused" : String(e);
  }
}

/* ── The fixture: one event a case, so no case can lean on another ────────── */

let organizationId = "";
let n = 0;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function round(
  opts: {
    shape?: string;
    format?: string;
    basis?: string;
    holes?: number;
    nine?: string;
    approval?: "staff" | "players";
    keeping?: string;
    access?: string;
    closed?: boolean;
    foursome?: boolean;
    field?: Who[];
  } = {},
): Promise<Round> {
  n += 1;
  const holes = opts.holes ?? 18;
  const event = await prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} ${n}`,
      status: "live",
      launchedAt: new Date(),
      shape: opts.shape ?? "single",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      playerAccess: opts.access ?? "email",
      scoreApproval: opts.approval ?? "staff",
      dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${n}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  const id: Record<Who, string> = { ann: "", bea: "", cal: "" };
  for (const [i, who] of (opts.field ?? ["ann", "bea", "cal"]).entries()) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${who}`, email: at(who), handicap: 0, seed: i + 1, status: "confirmed" },
      select: { id: true },
    });
    id[who] = p.id;
  }
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Stroke Play Round",
      format: opts.format ?? "Stroke Play",
      holes,
      scoringBasis: opts.basis ?? "gross",
      handicapAllowance: 100,
      ...(opts.nine ? { nine: opts.nine } : {}),
      ...(opts.keeping ? { scoreKeeping: opts.keeping } : {}),
      ...(opts.closed ? { closedAt: new Date() } : {}),
      ...(opts.foursome
        ? {
            teeSheetPublished: true,
            teeSheet: JSON.stringify({ savedAt: "", startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:10", playerIds: Object.values(id).filter(Boolean) }] }),
          }
        : {}),
    },
    select: { id: true },
  });
  const r = { eventId: event.id, stageId: stage.id, holes, id };
  asStaff(r);
  return r;
}

const rowOf = (r: Round, who: Who) => prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId: r.stageId, playerId: r.id[who] } } });
const strokesOf = async (r: Round, who: Who) => JSON.parse((await rowOf(r, who)).strokes) as Card;
/** A row put there as an earlier act left it. */
const given = (r: Round, who: Who, card: Card, as: { status: string; certifiedBy?: string; approvedBy?: string }) =>
  prisma.scorecard.create({
    data: {
      eventId: r.eventId,
      stageId: r.stageId,
      playerId: r.id[who],
      strokes: JSON.stringify(card),
      pickUpMarks: JSON.stringify(typedMarks(card)),
      status: as.status,
      certifiedBy: as.certifiedBy ?? "",
      certifiedAt: as.certifiedBy ? new Date() : null,
      approvedBy: as.approvedBy ?? "",
      approvedAt: as.approvedBy ? new Date() : null,
    },
  });

/** RETURNED, and the record says who typed it and when. The strokes are what is on the paper. */
async function expectReturned(r: Round, who: Who, card: Card, by: string) {
  const row = await rowOf(r, who);
  expect({ status: row.status, certifiedBy: row.certifiedBy }, "every hole is in and the committee holds the signed paper").toEqual({
    status: "certified",
    certifiedBy: paperBy(by),
  });
  expect(row.certifiedAt, "the record has the time").not.toBeNull();
  expect(JSON.parse(row.strokes)).toEqual(card);
}
/** BEING WRITTEN: nobody has returned it, and the record names nobody. */
async function expectBeingWritten(r: Round, who: Who, card: Card) {
  const row = await rowOf(r, who);
  expect({ status: row.status, certifiedBy: row.certifiedBy, certifiedAt: row.certifiedAt }).toEqual({ status: "entered", certifiedBy: "", certifiedAt: null });
  expect(JSON.parse(row.strokes)).toEqual(card);
}

beforeAll(async () => {
  await scrub();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
});
beforeEach(() => {
  session = null;
  play = null;
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

it("CONTROL: the paper card adds to 41 out, 41 in, 82", () => {
  const add = (c: number[]) => c.reduce((a, b) => a + b, 0);
  expect([add(PAPER.slice(0, 9)), add(PAPER.slice(9)), add(PAPER)]).toEqual([41, 41, 82]);
});

/* ── Every hole in ────────────────────────────────────────────────────────── */

describe("every hole in: the card is returned", () => {
  /** One hole short is still being written, whatever the round is scored on; the last hole returns it. */
  it.each([
    ["18 holes, gross", {}],
    ["18 holes, net", { basis: "net" }],
    ["Stableford", { format: "Stableford", basis: "net" }],
    ["the front nine", { holes: 9, nine: "front" }],
    ["the back nine", { holes: 9, nine: "back" }],
    ["one round of a series", { shape: "series" }],
  ] as const)("RED ON MAIN: %s, one hole short and then the last", async (_name, opts) => {
    const r = await round(opts);
    const whole: Card = PAPER.slice(0, r.holes);
    const short = on(whole, { [r.holes]: null });

    expect((await deskSave(r, "ann", short)).ok).toBe(true);
    await expectBeingWritten(r, "ann", short);

    const last = await deskSave(r, "ann", whole, short);
    expect(last.ok).toBe(true);
    await expectReturned(r, "ann", whole, SECRETARY);
    // What the screen is told is what the row says: its badge is drawn from this answer.
    expect(last.ok && last.status).toBe("certified");
  });

  it("RED ON MAIN: the whole card in one save, typed by an assistant, names the assistant", async () => {
    const r = await round();
    asStaff(r, "assistant");
    expect((await deskSave(r, "ann", PAPER)).ok).toBe(true);
    await expectReturned(r, "ann", PAPER, HELPER);
  });

  /** A Stableford pick-up is a hole with its answer in (Rule 21.1): the 18th, a par 5 off scratch, is recorded as 7. */
  it("RED ON MAIN: a Stableford card whose last hole was picked up is complete", async () => {
    const r = await round({ format: "Stableford", basis: "net" });
    const card = on(PAPER, { 18: 7 });
    const marks: Marks = [...new Array<boolean>(17).fill(false), true];
    expect((await deskSave(r, "ann", card, blank(), { sent: marks })).ok).toBe(true);
    await expectReturned(r, "ann", card, SECRETARY);
  });

  it("RED ON MAIN: a round kept from paper, where no player can ever sign on a phone", async () => {
    const r = await round({ keeping: "organizer" });
    expect((await deskSave(r, "ann", PAPER)).ok).toBe(true);
    await expectReturned(r, "ann", PAPER, SECRETARY);
  });

  it("RED ON MAIN: a card handed in late, typed after the round was closed", async () => {
    const r = await round({ closed: true });
    expect((await deskSave(r, "ann", PAPER)).ok).toBe(true);
    await expectReturned(r, "ann", PAPER, SECRETARY);
  });

  it("RED ON MAIN: two of the staff type nine holes each, the second having the first's nine in front of them", async () => {
    const r = await round();
    const out = [...PAPER.slice(0, 9), ...blank(9)];
    expect((await deskSave(r, "ann", out)).ok).toBe(true);
    await expectBeingWritten(r, "ann", out);
    asStaff(r, "assistant");
    expect((await deskSave(r, "ann", PAPER, out)).ok).toBe(true);
    await expectReturned(r, "ann", PAPER, HELPER);
  });
});

describe("the round counts it", () => {
  /** "2 of 2 cards in", one press takes both, and the closing question has nobody left to name. On main it prints `in: 0`. */
  it("RED ON MAIN: both cards are in with no press on either, one Approve takes both, and the round is ready to close", async () => {
    const r = await round({ field: ["ann", "bea"] });
    const bea = on(PAPER, { 1: 4 });
    await deskSave(r, "ann", PAPER);
    await deskSave(r, "bea", bea);

    const progress = (await loadEventState(r.eventId))!.boardProgress;
    expect({ in: progress.certified, of: progress.total }, "cards in, on the secretary's home").toEqual({ in: 2, of: 2 });
    const cards = await prisma.scorecard.findMany({ where: { stageId: r.stageId }, select: { playerId: true, status: true, strokes: true } });
    const panel = cardsReturned([{ id: r.id.ann, name: "A" }, { id: r.id.bea, name: "B" }], cards, new Set());
    expect(panel.notReturned, "the Cards returned panel on Score entry").toEqual([]);

    // Returned is not accepted: the committee's own step still stands, and closing still asks until it is taken.
    expect((await roundCloseFactsFor(r.eventId, r.stageId))!.unsigned).toHaveLength(2);
    const accepted = await approveRound(r.stageId);
    expect({ approved: accepted.approved, exceptions: accepted.exceptions }).toEqual({ approved: 2, exceptions: [] });
    expect((await roundCloseFactsFor(r.eventId, r.stageId))!.unsigned).toEqual([]);
    expect(await rowOf(r, "bea"), "the acceptance does not rub out who typed it").toMatchObject({ status: "approved", certifiedBy: paperBy(SECRETARY), approvedBy: at("organizer") });
  });

  /** On main it names Ann: prints `[ 'zz-typed-paper-card ann' ]`. */
  it("RED ON MAIN: where the players confirm, closing does not ask about a card typed from paper", async () => {
    const r = await round({ approval: "players", field: ["ann", "bea"] });
    await given(r, "bea", PAPER, { status: "certified", certifiedBy: at("bea") });
    await deskSave(r, "ann", PAPER);
    expect((await roundCloseFactsFor(r.eventId, r.stageId))!.unsigned).toEqual([]);
  });
});

/* ── What happens to it afterwards ────────────────────────────────────────── */

describe("a returned card that is touched again", () => {
  it("RED ON MAIN: corrected by staff, it is returned again in the corrector's name", async () => {
    const r = await round();
    await deskSave(r, "ann", PAPER);
    await expectReturned(r, "ann", PAPER, SECRETARY);
    asStaff(r, "assistant");
    const right = on(PAPER, { 7: 4 });
    expect((await deskSave(r, "ann", right, PAPER)).ok).toBe(true);
    await expectReturned(r, "ann", right, HELPER);
  });

  it("RED ON MAIN: a hole cleared sends it back to being written, and the hole typed again returns it", async () => {
    const r = await round();
    await deskSave(r, "ann", PAPER);
    await expectReturned(r, "ann", PAPER, SECRETARY);
    const gap = on(PAPER, { 12: null });
    expect((await deskSave(r, "ann", gap, PAPER)).ok).toBe(true);
    await expectBeingWritten(r, "ann", gap);
    expect((await deskSave(r, "ann", PAPER, gap)).ok).toBe(true);
    await expectReturned(r, "ann", PAPER, SECRETARY);
  });

  /** The save landed and its answer was lost: the screen still holds the card it read first, and Save is pressed again. */
  it("RED ON MAIN: the answer to the last hole is lost and Save is pressed again: returned once, and the record does not move", async () => {
    const r = await round();
    const short = on(PAPER, { 18: null });
    await deskSave(r, "ann", short);
    await deskSave(r, "ann", PAPER, short);
    await expectReturned(r, "ann", PAPER, SECRETARY);
    const first = await rowOf(r, "ann");
    const again = await deskSave(r, "ann", PAPER, short);
    expect(again.ok && again.status).toBe("certified");
    const second = await rowOf(r, "ann");
    expect({ by: second.certifiedBy, at: second.certifiedAt?.getTime() }).toEqual({ by: first.certifiedBy, at: first.certifiedAt?.getTime() });
  });

  it("RED ON MAIN: two of the staff save the same complete card at once: one card, returned, named for one of them", async () => {
    const r = await round();
    const secretary = deskSave(r, "ann", PAPER);
    // The first call has already read its session: `getSession` is asked before anything is awaited.
    asStaff(r, "assistant");
    const helper = deskSave(r, "ann", PAPER);
    const answers = await Promise.all([secretary, helper]);
    expect(answers.map((a) => a.ok), "the same card twice is no disagreement").toEqual([true, true]);
    const row = await rowOf(r, "ann");
    expect(row.status).toBe("certified");
    expect([paperBy(SECRETARY), paperBy(HELPER)]).toContain(row.certifiedBy);
    expect(JSON.parse(row.strokes)).toEqual(PAPER);
  });

  it("RED ON MAIN: approved, reopened and corrected by staff, it is returned and waits to be approved again", async () => {
    const r = await round();
    await deskSave(r, "ann", PAPER);
    expect((await approveScorecard(r.stageId, r.id.ann)).ok).toBe(true);
    expect((await reopenScorecard(r.stageId, r.id.ann)).ok).toBe(true);
    asStaff(r, "assistant");
    const right = on(PAPER, { 3: 3 });
    expect((await deskSave(r, "ann", right, PAPER)).ok).toBe(true);
    await expectReturned(r, "ann", right, HELPER);
    expect((await rowOf(r, "ann")).approvedBy, "who approved it before survives the reopening").toBe(at("organizer"));
  });
});

describe("the player's own phone, open on the same card", () => {
  it("RED ON MAIN: it loaded before there was a card and saves three holes later: refused, and the returned card stands", async () => {
    const r = await round();
    await deskSave(r, "ann", PAPER);
    asPlayer(r, "ann");
    const late = await phoneSave(r, "ann", on(blank(), { 1: 4, 2: 5, 3: 3 }), NO_CARD_REVISION);
    expect(late.ok, "three old holes do not replace eighteen").toBe(false);
    await expectReturned(r, "ann", PAPER, SECRETARY);
  });

  it("RED ON MAIN: it sends the same eighteen scores late: nothing changed, so the return stands", async () => {
    const r = await round();
    await deskSave(r, "ann", PAPER);
    asPlayer(r, "ann");
    expect((await phoneSave(r, "ann", PAPER, revisionOf(PAPER))).ok).toBe(true);
    await expectReturned(r, "ann", PAPER, SECRETARY);
  });

  /** On main the marker's save goes through: prints `expected '' not to be ''`. */
  it("RED ON MAIN: the marker in the same group cannot change it: a returned card is the committee's to correct (3.3b)", async () => {
    const r = await round({ foursome: true });
    await deskSave(r, "ann", PAPER);
    asPlayer(r, "bea");
    expect(await refusal(() => phoneSave(r, "ann", on(PAPER, { 1: 4 }), revisionOf(PAPER)))).not.toBe("");
    await expectReturned(r, "ann", PAPER, SECRETARY);
  });

  it("STAYS: the player changes a hole on it: back to being written, and it no longer says it came from the paper", async () => {
    const r = await round();
    await given(r, "ann", PAPER, { status: "certified", certifiedBy: paperBy(SECRETARY) });
    asPlayer(r, "ann");
    const changed = on(PAPER, { 1: 4 });
    expect((await phoneSave(r, "ann", changed, revisionOf(PAPER))).ok).toBe(true);
    await expectBeingWritten(r, "ann", changed);
  });
});

/* ── What must not be returned ────────────────────────────────────────────── */

describe("a player keeping their own card still signs it", () => {
  it("STAYS: every hole in, saved from the player's phone", async () => {
    const r = await round();
    asPlayer(r, "ann");
    expect((await phoneSave(r, "ann", PAPER, NO_CARD_REVISION)).ok).toBe(true);
    await expectBeingWritten(r, "ann", PAPER);
  });

  it("STAYS: every hole in, saved with a round code", async () => {
    const r = await round({ access: "code" });
    play = { eventId: r.eventId, stageId: r.stageId, playerId: r.id.ann, playerName: `${TAG} ann`, roundLabel: "Round 1" };
    const saved = await savePlayCard(PAPER, { read: blank(), pickUps: typedMarks(PAPER), readPickUps: blank().map(() => null) });
    expect(saved.ok, saved.error).toBe(true);
    await expectBeingWritten(r, "ann", PAPER);
  });

  /** Staff by role, a player by what they are doing: an organizer's own phone card is nobody's paper. */
  it("STAYS: an organizer who plays, keeping a card on a phone", async () => {
    const r = await round();
    asStaff(r);
    expect((await phoneSave(r, "ann", PAPER, NO_CARD_REVISION)).ok).toBe(true);
    await expectBeingWritten(r, "ann", PAPER);
  });

  /**
   * THE TRAP. Score entry saves the whole tee group, so typing Bea's paper card sends Ann's phone card again, unchanged.
   * Nobody typed Ann's and no paper of hers was handed in: she still has to sign.
   */
  it("STAYS: Score entry saves the group, and a complete phone card in it that nobody signed is sent again unchanged", async () => {
    const r = await round({ foursome: true });
    await given(r, "ann", PAPER, { status: "entered" });
    await deskSave(r, "ann", PAPER, PAPER);
    await expectBeingWritten(r, "ann", PAPER);
  });

  it("STAYS: staff typed seventeen and the player puts in the last on a phone", async () => {
    const r = await round();
    const short = on(PAPER, { 18: null });
    await deskSave(r, "ann", short);
    asPlayer(r, "ann");
    expect((await phoneSave(r, "ann", PAPER, revisionOf(short))).ok).toBe(true);
    await expectBeingWritten(r, "ann", PAPER);
  });
});

describe("not every hole was typed, or not by this save", () => {
  it("STAYS: the hole staff left blank was filled by the phone a moment before: seventeen were typed, not a whole card", async () => {
    const r = await round();
    await given(r, "ann", on(blank(), { 1: 7 }), { status: "entered" });
    // The secretary's screen was read before hole 1 landed, and hole 1 is blank on it still.
    const sent = on(PAPER, { 1: null });
    expect((await deskSave(r, "ann", sent, blank())).ok).toBe(true);
    await expectBeingWritten(r, "ann", on(PAPER, { 1: 7 }));
  });

  it("STAYS: the answer was lost, the player corrected a hole, and staff press Save again: the player's hole is kept and not signed for", async () => {
    const r = await round();
    const short = on(PAPER, { 18: null });
    await deskSave(r, "ann", short);
    await deskSave(r, "ann", PAPER, short);
    asPlayer(r, "ann");
    const theirs = on(PAPER, { 3: 6 });
    expect((await phoneSave(r, "ann", theirs, revisionOf(PAPER))).ok).toBe(true);
    asStaff(r);
    expect((await deskSave(r, "ann", PAPER, short)).ok).toBe(true);
    await expectBeingWritten(r, "ann", theirs);
  });

  /** Rule 3.3c: a hole not holed out in gross or net stroke play leaves no score to return; only a Stableford gives a pick-up a place. */
  it("STAYS: a pick-up said on a medal card is refused and nothing is written", async () => {
    const r = await round({ basis: "net" });
    const marks: Marks = [...new Array<boolean>(17).fill(false), true];
    expect(await refusal(() => deskSave(r, "ann", on(PAPER, { 18: 7 }), blank(), { sent: marks }))).toMatch(/Stableford/);
    expect(await prisma.scorecard.count({ where: { stageId: r.stageId } })).toBe(0);
  });
});

describe("a card somebody has already ruled on", () => {
  it("STAYS: a disputed card, typed complete, is still disputed", async () => {
    const r = await round();
    const short = on(PAPER, { 18: null });
    await deskSave(r, "ann", short);
    expect((await disputeScorecard(r.stageId, r.id.ann)).ok).toBe(true);
    expect((await deskSave(r, "ann", PAPER, short)).ok).toBe(true);
    const row = await rowOf(r, "ann");
    expect({ status: row.status, certifiedBy: row.certifiedBy }).toEqual({ status: "disputed", certifiedBy: "" });
    expect(JSON.parse(row.strokes)).toEqual(PAPER);
    expect((await approveRound(r.stageId)).approved, "and the one press does not sweep it up").toBe(0);
  });

  it("STAYS: an approved card refuses the save and nothing on it moves", async () => {
    const r = await round();
    await given(r, "ann", PAPER, { status: "approved", certifiedBy: at("ann"), approvedBy: at("organizer") });
    const before = await rowOf(r, "ann");
    expect(await refusal(() => deskSave(r, "ann", on(PAPER, { 1: 4 }), PAPER))).not.toBe("");
    expect(await rowOf(r, "ann")).toEqual(before);
  });
});

describe("a result that is final, and money that has been paid", () => {
  it("STAYS: in a completed tournament the save is refused; no card is made, the part card is not finished, the payment stands", async () => {
    const r = await round();
    const short = on(PAPER, { 18: null });
    await given(r, "ann", short, { status: "entered" });
    const paid = await prisma.settlement.create({ data: { eventId: r.eventId, fromPlayerId: r.id.ann, toPlayerId: r.id.bea, cents: 1500, recordedBy: SECRETARY } });
    await prisma.event.update({ where: { id: r.eventId }, data: { status: "completed", completedAt: new Date() } });
    const before = await rowOf(r, "ann");
    expect(await refusal(() => deskSave(r, "ann", PAPER, short))).toMatch(/completed/);
    expect(await refusal(() => deskSave(r, "bea", PAPER))).toMatch(/completed/);
    expect(await rowOf(r, "ann")).toEqual(before);
    expect(await prisma.scorecard.count({ where: { stageId: r.stageId } })).toBe(1);
    expect(await prisma.settlement.findMany({ where: { eventId: r.eventId } })).toEqual([paid]);
  });

  /** What a person handed over is a fact: a card returned, or corrected, afterwards does not touch the record of it. */
  it("STAYS: while it is live, a card typed after somebody has paid leaves the payment as it was recorded", async () => {
    const r = await round();
    const paid = await prisma.settlement.create({ data: { eventId: r.eventId, fromPlayerId: r.id.ann, toPlayerId: r.id.bea, cents: 1500, recordedBy: SECRETARY } });
    await deskSave(r, "ann", PAPER);
    await deskSave(r, "ann", on(PAPER, { 1: 4 }), PAPER);
    expect(await strokesOf(r, "ann")).toEqual(on(PAPER, { 1: 4 }));
    expect(await prisma.settlement.findMany({ where: { eventId: r.eventId } })).toEqual([paid]);
  });
});

describe("a player who has left the field", () => {
  it.each(["withdrawn", "disqualified"])("STAYS: a %s player's card, typed complete, is not one of the cards in and does not bring them back", async (status) => {
    const r = await round({ field: ["ann", "bea"] });
    await given(r, "ann", PAPER, { status: "certified", certifiedBy: at("ann") });
    await prisma.player.update({ where: { id: r.id.bea }, data: { status } });
    await refusal(() => deskSave(r, "bea", PAPER));
    const progress = (await loadEventState(r.eventId))!.boardProgress;
    expect({ in: progress.certified, of: progress.total }).toEqual({ in: 1, of: 1 });
    expect((await prisma.player.findUniqueOrThrow({ where: { id: r.id.bea } })).status).toBe(status);
  });
});

/* ── The rounds that have nothing to return ───────────────────────────────── */

describe("rounds whose cards nobody signs", () => {
  it("STAYS: a casual round's complete card is saved, and is neither signed nor refused", async () => {
    const r = await round({ shape: "match" });
    expect((await deskSave(r, "ann", PAPER)).ok, "the save must not fall over the casual rule that refuses a signature").toBe(true);
    await expectBeingWritten(r, "ann", PAPER);
  });

  /** One ball, one card for the side (Rule 22): in when its last hole is in, as today. Nothing on it records a signature. */
  it("STAYS: a side's card is in on its eighteenth hole and not on its seventeenth", async () => {
    const r = await round({ format: "Foursomes", field: ["ann", "bea"] });
    const side = await prisma.team.create({
      data: { eventId: r.eventId, stageId: r.stageId, name: `${TAG} side`, seed: 1, members: { create: [{ playerId: r.id.ann }, { playerId: r.id.bea }] } },
    });
    const cardsIn = async () => (await loadEventState(r.eventId))!.boardProgress.certified;
    expect(await saveTeamScorecard(side.id, "", "", on(PAPER, { 18: null }))).toMatchObject({ ok: true });
    expect(await cardsIn()).toBe(0);
    expect(await saveTeamScorecard(side.id, "", "", PAPER)).toMatchObject({ ok: true });
    expect(await cardsIn()).toBe(1);
  });

  /** Match play has no card to return (Rule 3.2); the result is agreed by the sides, and typing it is not agreeing it. */
  it("STAYS: a match whose two cards staff typed complete still waits to be confirmed", async () => {
    const r = await round({ field: ["ann", "bea"] });
    const stage = await prisma.stage.create({ data: { eventId: r.eventId, position: 1, type: "Team Session", format: "Match Play", holes: 18, lineupPublished: true } });
    const group = await prisma.group.create({ data: { eventId: r.eventId, name: `${TAG} flight`, position: 0 } });
    const match = await prisma.match.create({ data: { eventId: r.eventId, stageId: stage.id, groupId: group.id, round: 1, playerAId: r.id.ann, playerBId: r.id.bea } });
    expect(await saveMatchScorecard(match.id, "A", PAPER, blank())).toEqual({ ok: true });
    expect(await saveMatchScorecard(match.id, "B", on(PAPER, { 1: 6 }), blank())).toEqual({ ok: true });
    expect((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).scoreStatus).toBe("pending");
  });
});

/* ── Asked of the Golf Product Lead: only what is true under either answer ── */

describe("open questions: what is true whichever way they are answered", () => {
  /** No hole is lost, nothing is accepted, and if it is called returned the record names the staff who saved it. */
  async function expectHonest(r: Round, card: Card, by: string) {
    const row = await rowOf(r, "ann");
    expect(JSON.parse(row.strokes), "no hole lost").toEqual(card);
    expect(["entered", "certified"]).toContain(row.status);
    expect(row.certifiedBy, "never another person's signature over these figures").toBe(row.status === "certified" ? paperBy(by) : "");
  }

  it("STAYS: the player kept the first nine on a phone, and staff typed the rest with those nine in front of them", async () => {
    const r = await round();
    const out = [...PAPER.slice(0, 9), ...blank(9)];
    asPlayer(r, "ann");
    expect((await phoneSave(r, "ann", out, NO_CARD_REVISION)).ok).toBe(true);
    asStaff(r);
    expect((await deskSave(r, "ann", PAPER, out)).ok).toBe(true);
    await expectHonest(r, PAPER, SECRETARY);
  });

  it("STAYS: two of the staff type nine holes each at once, neither having seen the other's", async () => {
    const r = await round();
    expect((await deskSave(r, "ann", [...PAPER.slice(0, 9), ...blank(9)])).ok).toBe(true);
    asStaff(r, "assistant");
    expect((await deskSave(r, "ann", [...blank(9), ...PAPER.slice(9)])).ok).toBe(true);
    await expectHonest(r, PAPER, HELPER);
  });

  it("STAYS: staff correct one hole of a card the player kept and signed on a phone: the player's signature does not stand over it", async () => {
    const r = await round();
    await given(r, "ann", PAPER, { status: "certified", certifiedBy: at("ann") });
    const right = on(PAPER, { 7: 4 });
    expect((await deskSave(r, "ann", right, PAPER)).ok).toBe(true);
    await expectHonest(r, right, SECRETARY);
  });
});

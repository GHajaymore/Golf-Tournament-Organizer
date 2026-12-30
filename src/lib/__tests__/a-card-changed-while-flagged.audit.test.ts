import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CARD_CHANGED_BEFORE_SIGNING, CERTIFIED_CARD_REFUSAL, LOCKED_CARD_REFUSAL, NOT_OPENED_WORDS, signerOf, type CardOpens, type CertificateSays } from "@/lib/domain/card-approval";
import { shownCard } from "@/lib/domain/card-review";
import { openPage, pressesOnACard } from "@/lib/domain/page-presses";
import { cardRevision } from "@/lib/domain/pending-card";
import { answeredAs } from "./answered-as";
import { cardCells, pickUpMarksColumn, storedPickUpMarks, type PickUpMark } from "@/lib/domain/pick-up-mark";
import type { SaveFrom } from "@/lib/domain/save-order";

/**
 * A CERTIFICATE SPEAKS FOR THE FIGURES IT WAS GIVEN FOR, AND A CHANGE TO A FLAGGED CARD IS ON THE RECORD, ON REAL ROWS (Rule 3.3b(2) and Committee
 * Procedures 5A(5); the ruling of 26 Dec 2026, cases 57 to 79, whose numbers are in the names). The club's own doors and the row; the
 * rule is a table in `card-approval.test.ts`, and the phones are in `change-my-card.test.tsx`.
 *
 * - A flagged card whose figures the committee changed is certified anew: by its player, at that time, with its own 15 minutes.
 * - One nobody changed has its first certificate back, with its signer and its time.
 * - Until she presses Certify, the certificate under the flag does one thing: it keeps the card shut to her.
 * - Only its player certifies a flagged card again. A file that changes one returns it, as it returns any other card.
 * - Each save that changed something is one line on the record, by whoever did it.
 *
 * Every hole is a par 4 and nobody has a handicap, so a figure is a gross score and nothing else. Ann certified a 4 on the 7th.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-card-changed-while-flagged.audit.test.ts
 */

/** Another write, made to land just before the app's next write of a card. `ran` proves that it did. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  return {
    prisma: new Client().$extends({
      query: {
        scorecard: {
          async updateMany({ args, query }) {
            const run = meanwhile.run;
            if (run) {
              meanwhile.run = null;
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
let signedIn: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
let code: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => signedIn, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => code, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/push", async (original) => ({ ...(await original<typeof import("@/lib/services/push")>()), sendPushTo: async () => {} }));

const { prisma } = await import("@/lib/db");
const desk = await import("@/app/actions/tournament");
const play = await import("@/app/actions/play");
const { loadEventState } = await import("@/lib/services/tournament");
const { ROUND_CLOSED_REFUSAL } = await import("@/lib/services/scorecard-write");
/** Golf's words (ruling 3a, 26 Dec 2026), written out here so that the sentence is never checked against itself. */
const certifiedAgainWords = (byRoundCode: boolean): string =>
  byRoundCode ? "was certified again by round code, so its flag is off." : "was certified again, so its flag is off.";

const TAG = "ZZ-AUDIT-FLAGGED-CARD";
type Score = number | null;
const FOURS: Score[] = new Array<Score>(18).fill(4);
/** Her card with another figure on the 7th, the hole every case is about. */
const seventhIs = (value: Score): Score[] => FOURS.map((v, i) => (i === 6 ? value : v));
const FIVE = seventhIs(5);
const SIX = seventhIs(6);
const email = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();

let eventId = "";
let stageId = "";
const p: Record<"ann" | "ben", string> = { ann: "", ben: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  const { id: organizationId } = await prisma.organization.create({
    data: { name: `${TAG} club`, kind: "club", subscription: { create: { plan: "club", planTermsApply: true } } },
  });
  const event = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} medal`, status: "live", launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      scoreApproval: "players", format: "stroke", dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  await prisma.account.create({ data: { eventId, email: email("desk"), name: `${TAG} desk`, role: "admin" } });
  for (const [i, who] of (["ann", "ben"] as const).entries()) {
    p[who] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${who}`, email: email(who), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
  }
  const round = await prisma.stage.create({
    data: {
      eventId, position: 0, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", holes: 18, teeSheetPublished: true,
      teeSheet: JSON.stringify({ savedAt: "", startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:10", playerIds: [p.ann, p.ben] }] }),
    },
  });
  stageId = round.id;
}, 120_000);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** Eighteen fours each, as nobody has certified them; the club's record empty; nobody else accepts a card. */
beforeEach(async () => {
  Object.assign(meanwhile, { run: null, ran: 0 });
  await prisma.event.update({ where: { id: eventId }, data: { status: "live", completedAt: null, scoreApproval: "players" } });
  await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null, cleared: "", scoringBasis: "gross", endCheck: "off", scoreKeeping: "each" } });
  await prisma.scoringKeeper.deleteMany({ where: { stageId } });
  await prisma.scorecard.deleteMany({ where: { eventId } });
  await prisma.auditLog.deleteMany({ where: { eventId } });
  for (const playerId of [p.ann, p.ben]) await prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: JSON.stringify(FOURS) } });
});

/* ── who is at the door ───────────────────────────────────────────────── */

const asStaff = () => {
  code = null;
  signedIn = { eventId, email: email("desk"), viewRole: "admin", name: `${TAG} desk`, role: "admin" };
};
const asAnn = () => {
  code = null;
  signedIn = { eventId, email: email("ann"), viewRole: "player", name: `${TAG} ann`, role: "player" };
};
const byCode = (who: "ann" | "ben" = "ann") => {
  signedIn = null;
  code = { eventId, stageId, playerId: p[who], playerName: `${TAG} ${who}`, roundLabel: "Round 1" };
};

type Save = { cells: Score[]; read: Score[]; from?: SaveFrom; certificate?: CertificateSays; pickUps?: PickUpMark[]; readPickUps?: PickUpMark[] };
type Answer = { ok: boolean; said: string; certified?: string };
type Signed = { ok: boolean; error?: string; writeNo?: number; opens?: CardOpens };
type Door = {
  name: string;
  save: (save: Save) => Promise<Answer>;
  certify: (shown: string) => Promise<Signed>;
  flag: () => Promise<{ ok: boolean; error?: string }>;
  /** Her certificate from this door: as the row keeps it, and as the record names her. */
  signs: string;
  signer: string;
  /** What the record says after "certified" or "taken back" at this door. */
  by: string;
};

/** `saveScorecard` for Ann's card, by whoever is signed in. */
const saveSignedIn = async ({ cells, read, ...says }: Save): Promise<Answer> => {
  const res = await desk.saveScorecard(stageId, p.ann, cells, undefined, read, says);
  return res.ok ? { ok: true, said: "" } : { ok: false, said: res.refused ?? res.conflict.words ?? "", certified: res.certified };
};
const BY_CODE: Door = {
  name: "by round code",
  save: async ({ cells, read, ...says }) => {
    byCode();
    const res = await play.savePlayCard(cells, { read, ...says });
    return { ok: res.ok, said: res.error ?? "", certified: res.certified };
  },
  certify: (shown) => {
    byCode();
    return play.certifyPlayCard(undefined, shown);
  },
  // A round code flags a card in the round's end check, which is on for the press and for nothing else here.
  flag: async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { endCheck: "on" } });
    byCode();
    const flagged = await play.disputePlayCard();
    await prisma.stage.update({ where: { id: stageId }, data: { endCheck: "off" } });
    return flagged;
  },
  signs: `${TAG} ann`,
  signer: `${TAG} ann`,
  by: " by round code",
};
const SIGNED_IN: Door = {
  name: "signed in",
  save: (save) => {
    asAnn();
    return saveSignedIn(save);
  },
  certify: (shown) => {
    asAnn();
    return desk.certifyScorecard(stageId, p.ann, undefined, shown);
  },
  flag: () => {
    asAnn();
    return desk.disputeScorecard(stageId, p.ann);
  },
  signs: email("ann"),
  signer: "Somebody signed in",
  by: "",
};
const atTheDesk = (save: Save): Promise<Answer> => {
  asStaff();
  return saveSignedIn(save);
};
/** A refusal in words, whichever way the door says it: `saveScorecard` throws a closed round's, and `savePlayCard` answers with it. */
const wordsTo = (save: Promise<Answer>): Promise<string> => save.then((a) => (a.ok ? "taken" : a.said), (e: unknown) => (e instanceof Error ? e.message : String(e)));

/* ── her card and the club's record ───────────────────────────────────── */

const annsRow = () => prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId, playerId: p.ann } } });
const holes = (row: { strokes: string }) => JSON.parse(row.strokes) as Score[];
const lines = (action: string) => prisma.auditLog.findMany({ where: { eventId, action }, orderBy: { createdAt: "asc" }, select: { actor: true, detail: true } });
const line = (actor: string, detail: string) => ({ actor: `${TAG} ${actor}`, detail: `${p.ann}'s Round 1 card ${detail}` });
/** The record's own words for each press (the ruling, section 4). */
const changedLine = (what: string, who = "desk") => line(who, `changed while it was flagged — ${what}.`);
const changedByAFile = (what: string) => line("desk", `changed by a file while it was flagged — ${what}.`);
const certifiedLine = (door: Door) => line("ann", `was certified${door.by}.`);
const againLine = (door: Door) => line("ann", certifiedAgainWords(door === BY_CODE));
const takenBackLine = (door: Door, signer = door.signer) => line("ann", `had its flag taken back${door.by}, so it is certified as it was. ${signer} had certified it.`);
const openedLine = (door: Door) => line("ann", `was opened to be changed, so it is not certified now. ${door.signer} had certified it.`);

/** A page with Ann's card on it, as the club has it now, whose presses the app itself counts. */
async function aPage() {
  const row = await annsRow();
  let shown = holes(row);
  const read = holes(row);
  const presses = pressesOnACard<Score>({ holes: 18, writeNo: row.writeNo, same: Object.is, page: openPage() });
  return {
    enter(hole: number, value: Score) {
      shown = shown.map((v, i) => (i === hole - 1 ? value : v));
      presses.pressed(hole - 1, value);
    },
    told: (writeNo: number | undefined) => presses.answered(undefined, answeredAs(false, writeNo)),
    revision: () => cardRevision(shown),
    sends: (door: Door["save"]) => door({ cells: [...shown], read: [...read], from: presses.orderOf(shown) }),
  };
}
type Page = Awaited<ReturnType<typeof aPage>>;
/** Change my card, pressed at that door. The figures that go with it are looked at by nobody. */
const opens = (door: Door) => door.save({ cells: FOURS, read: FOURS, certificate: "open" });

/** Her card was certified so long ago, by the club's clock. */
const certifiedAgo = (minutes: number) =>
  prisma.scorecard.update({ where: { stageId_playerId: { stageId, playerId: p.ann } }, data: { certifiedAt: new Date(Date.now() - minutes * 60_000) } });
/** "Something on this card is wrong", and the certificate it leaves under the flag. */
async function flags(door: Door) {
  const was = await annsRow();
  expect(await door.flag(), "CONTROL: flagged").toMatchObject({ ok: true });
  const row = await annsRow();
  expect({ strokes: row.strokes, signer: signerOf(row.certifiedBy), at: row.certifiedAt, status: row.status }, "a flag moved more than the status").toEqual({
    strokes: was.strokes, signer: was.certifiedBy, at: was.certifiedAt, status: "disputed",
  });
}
/** Certified on that card so long ago, and flagged since. Answers the row as she certified it. */
async function certifiedThenFlagged(door: Door, minutes = 60, page?: Page) {
  const signed = await door.certify(cardRevision(FOURS));
  expect(signed, "CONTROL: certified").toMatchObject({ ok: true, writeNo: expect.any(Number) });
  page?.told(signed.writeNo);
  const first = await certifiedAgo(minutes);
  expect(first, "CONTROL: hers").toMatchObject({ status: "certified", certifiedBy: door.signs });
  await flags(door);
  return first;
}
/** The desk puts that on the 7th of her flagged card, which it has open as the club holds it. The flag and the first time stay. */
async function theDeskPuts(value: Score) {
  const was = await annsRow();
  const secretary = await aPage();
  secretary.enter(7, value);
  expect((await secretary.sends(atTheDesk)).ok, "CONTROL: the committee's").toBe(true);
  const row = await annsRow();
  expect([holes(row)[6], row.status, row.certifiedAt], "the figure, the flag over it, and the certificate that keeps the card shut").toEqual([value, "disputed", was.certifiedAt]);
}
const theFilePuts = async (strokes: Score[]) => {
  asStaff();
  expect(await desk.importScores(stageId, "strokes", [{ playerId: p.ann, strokes }]), "CONTROL: the file goes in").toMatchObject({ ok: true });
};
/** Pressed on a card the club does not hold any more: nothing is signed, not a column moves, and she is shown the club's. */
async function isShown(door: Door, card: Score[], onHer: Score[] = FOURS) {
  const before = await annsRow();
  expect(await door.certify(cardRevision(onHer))).toMatchObject({ ok: false, error: CARD_CHANGED_BEFORE_SIGNING, cardChanged: true, now: { strokes: card, writeNo: before.writeNo } });
  expect(await annsRow(), "not signed, and still flagged").toEqual(before);
}
/** Certify gives a NEW certificate: her own name, this time and not the first, a press on every hole, and the door says whether it opens. */
async function certifiesAnew(door: Door, card: Score[], itOpens: CardOpens = "minutes") {
  const before = await annsRow();
  const pressed = Date.now();
  expect(await door.certify(cardRevision(card)), "the door's answer").toMatchObject({ ok: true, opens: itOpens, writeNo: before.writeNo + 1 });
  const row = await annsRow();
  expect(row).toMatchObject({ strokes: JSON.stringify(card), status: "certified", certifiedBy: door.signs, writeNo: before.writeNo + 1 });
  expect(row.certifiedAt?.getTime(), "certified at this press, and not at the first").toBeGreaterThanOrEqual(pressed);
  return row;
}
/** Certify takes the flag back: that certificate again, its signer and its time with it. */
async function takesTheFlagBack(door: Door, card: Score[], certificate: { certifiedBy: string; certifiedAt: Date | null }, itOpens: CardOpens) {
  expect(await door.certify(cardRevision(card)), "the door's answer").toMatchObject({ ok: true, opens: itOpens });
  expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(card), status: "certified", certifiedBy: certificate.certifiedBy, certifiedAt: certificate.certifiedAt });
}
/** Another person's write, landing between the app's read of the card and its next write of one. Whoever pressed is still at the door after it. */
const landsMeanwhile = (write: () => Promise<unknown>) => {
  meanwhile.run = async () => {
    const was = { signedIn, code };
    await write();
    ({ signedIn, code } = was);
  };
};
/** The players on the board. */
const ranked = async () => (await loadEventState(eventId))?.strokeStandings.filter((s) => s.thru > 0).map((s) => s.player.id) ?? [];

/* ── the ruling's cases, at both doors ────────────────────────────────── */

describe.each([BY_CODE, SIGNED_IN])("a certificate speaks for the figures it was given for, $name", (door) => {
  it("case 57: another figure under the flag is shown to her first, and then certified anew, with 15 minutes of its own and one line for each press", async () => {
    await certifiedThenFlagged(door);
    await theDeskPuts(5);
    await isShown(door, FIVE);
    await certifiesAnew(door, FIVE);
    expect(await lines("card.correct")).toEqual([changedLine("hole 7: 4 → 5")]);
    expect(await lines("card.certify")).toEqual([certifiedLine(door), againLine(door)]);
    // Its own 15 minutes: over at 15, and open at 14.
    await certifiedAgo(15);
    expect(await opens(door)).toMatchObject({ ok: false, said: NOT_OPENED_WORDS.passed, certified: "passed" });
    await certifiedAgo(14);
    expect(await opens(door)).toMatchObject({ ok: true });
    expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(FIVE), status: "entered" });
  });

  it("case 58: until she certifies, the first certificate keeps the card shut: a 4 of hers and Change my card are both refused, and neither is on the record", async () => {
    const page = await aPage();
    await certifiedThenFlagged(door, 60, page);
    await theDeskPuts(5);
    const before = await annsRow();
    page.enter(7, 4);
    expect(await page.sends(door.save)).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL, certified: "passed" });
    expect(await opens(door)).toMatchObject({ ok: false, said: NOT_OPENED_WORDS.passed, certified: "passed" });
    expect(await annsRow()).toEqual(before);
    expect(await lines("card.open")).toEqual([]);
    expect(await lines("card.correct"), "the committee's, and nothing of hers").toEqual([changedLine("hole 7: 4 → 5")]);
  });

  it.each([
    { how: "10 minutes after the first certificate it opens, and the record names its signer", minutes: 10, itOpens: true },
    { how: "16 minutes after it, it does not", minutes: 16, itOpens: false },
  ])("case 59: Change my card over the committee's 5 goes by the first certificate's time: $how", async ({ minutes, itOpens }) => {
    await certifiedThenFlagged(door, minutes);
    await theDeskPuts(5);
    expect((await opens(door)).ok).toBe(itOpens);
    const row = await annsRow();
    expect({ strokes: row.strokes, status: row.status, signed: row.certifiedAt !== null }).toEqual({ strokes: JSON.stringify(FIVE), status: itOpens ? "entered" : "disputed", signed: !itOpens });
    expect(await lines("card.open")).toEqual(itOpens ? [openedLine(door)] : []);
  });

  it("a flagged card nobody changed, opened inside its 15 minutes: the record names who had certified it, and says no more of them", async () => {
    await certifiedThenFlagged(door, 10);
    expect(await opens(door)).toMatchObject({ ok: true });
    expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(FOURS), status: "entered", certifiedBy: "", certifiedAt: null });
    expect(await lines("card.open")).toEqual([openedLine(door)]);
  });

  it("case 60: inside the new minutes she opens it, puts her 4 back and certifies: hers, at that time, and every step is on the record", async () => {
    await certifiedThenFlagged(door);
    await theDeskPuts(5);
    await certifiesAnew(door, FIVE);
    await certifiedAgo(5);
    expect(await opens(door)).toMatchObject({ ok: true });
    const page = await aPage();
    page.enter(7, 4);
    expect(await page.sends(door.save)).toMatchObject({ ok: true });
    await certifiesAnew(door, FOURS);
    expect(await lines("card.correct")).toEqual([changedLine("hole 7: 4 → 5")]);
    expect(await lines("card.open")).toEqual([openedLine(door)]);
    // The last was on a card with no flag over it, and says so.
    expect(await lines("card.certify")).toEqual([certifiedLine(door), againLine(door), certifiedLine(door)]);
  });

  it("case 61: Approve anyway makes the committee's 5 final: Certify is refused in the approved words", async () => {
    await certifiedThenFlagged(door);
    await theDeskPuts(5);
    asStaff();
    expect(await desk.approveScorecard(stageId, p.ann, shownCard(FIVE, "disputed")), "CONTROL: approved").toMatchObject({ ok: true });
    const before = await annsRow();
    expect(await door.certify(cardRevision(FIVE))).toMatchObject({ ok: false, error: LOCKED_CARD_REFUSAL });
    expect(await annsRow()).toEqual(before);
    expect(before).toMatchObject({ strokes: JSON.stringify(FIVE), status: "approved" });
  });

  it.each([
    { how: "a 5", between: 5, said: ["hole 7: 4 → 5", "hole 7: 5 → 4"] },
    { how: "no score", between: null, said: ["hole 7: 4 → –", "hole 7: – → 4"] },
  ])("case 62: changed to $how and changed back: certified anew all the same, and both saves are on the record", async ({ between, said }) => {
    await certifiedThenFlagged(door);
    await theDeskPuts(between);
    await theDeskPuts(4);
    await certifiesAnew(door, FOURS);
    expect(await lines("card.correct")).toEqual(said.map((what) => changedLine(what)));
    expect(await lines("card.certify")).toEqual([certifiedLine(door), againLine(door)]);
  });

  it("case 63: the desk saves the same figures: the first certificate, its signer and its time, and what is left of its minutes", async () => {
    const first = await certifiedThenFlagged(door, 8);
    await theDeskPuts(4);
    await takesTheFlagBack(door, FOURS, first, "minutes");
    expect(await lines("card.correct")).toEqual([]);
    expect(await lines("card.certify")).toEqual([certifiedLine(door), takenBackLine(door)]);
  });

  it("case 64: where staff approve, the new certificate opens until they do", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "staff" } });
    await certifiedThenFlagged(door);
    await theDeskPuts(5);
    await isShown(door, FIVE);
    await certifiesAnew(door, FIVE, "approval");
    await certifiedAgo(24 * 60);
    expect(await opens(door), "a day later, and nobody has approved it").toMatchObject({ ok: true });
  });

  it("case 65: in a closed round it is certified anew and does not open, and its changed line takes the place of \"corrected\"", async () => {
    await certifiedThenFlagged(door);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    await theDeskPuts(5);
    await isShown(door, FIVE);
    await certifiesAnew(door, FIVE, "closed");
    expect(await wordsTo(opens(door))).toBe(ROUND_CLOSED_REFUSAL);
    expect((await annsRow()).status).toBe("certified");
    expect(await lines("card.correct"), "one line for one save").toEqual([changedLine("hole 7: 4 → 5")]);
  });

  /* ── a file ── */

  it("case 69: a file that changes it returns it: the importer's certificate and its time are what her Certify gives back, and it never opens", async () => {
    // The round is begun by a score, as every round is, before its board is read.
    const page = await aPage();
    page.enter(1, 4);
    expect(await page.sends(door.save)).toMatchObject({ ok: true });
    const returned = `${TAG} desk (from a file)`;
    await certifiedThenFlagged(door);
    const [imported, first] = [Date.now(), await annsRow()];
    await theFilePuts(FIVE);
    const row = await annsRow();
    expect({ strokes: row.strokes, status: row.status, signer: signerOf(row.certifiedBy) }).toEqual({ strokes: JSON.stringify(FIVE), status: "disputed", signer: returned });
    expect(row.certifiedAt?.getTime(), "the time of the import").toBeGreaterThanOrEqual(imported);
    // The same number until 27 Dec 2026: the hole the file changed is a write now (`stampsOfTheClub`).
    expect(row.writeNo, "a file that changes a hole takes the card's next number").toBe(first.writeNo + 1);
    const filed = await certifiedAgo(3);
    expect(await ranked(), "a flagged card is on the board").not.toContain(p.ann);
    await isShown(door, FIVE);
    await takesTheFlagBack(door, FIVE, { certifiedBy: returned, certifiedAt: filed.certifiedAt }, "file");
    expect(await ranked(), "CONTROL: her flag taken back, she is on it").toContain(p.ann);
    expect(await opens(door)).toMatchObject({ ok: false, said: NOT_OPENED_WORDS.file, certified: "file" });
    expect(await lines("card.correct")).toEqual([changedByAFile("hole 7: 4 → 5")]);
    expect(await lines("card.certify")).toEqual([certifiedLine(door), takenBackLine(door, returned)]);
  });

  it("case 70: a file with the same figures leaves her certificate hers, and nothing on the record", async () => {
    const first = await certifiedThenFlagged(door, 8);
    await theFilePuts(FOURS);
    await takesTheFlagBack(door, FOURS, first, "minutes");
    expect(await lines("card.correct")).toEqual([]);
    expect(await lines("card.certify")).toEqual([certifiedLine(door), takenBackLine(door)]);
  });

  it("case 71: a flagged card nobody ever certified is as it was: a file changes it, she changes it, and she certifies it, for the first time", async () => {
    expect(await door.flag(), "CONTROL: flagged").toMatchObject({ ok: true });
    await theFilePuts(FIVE);
    expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(FIVE), status: "disputed", certifiedBy: "", certifiedAt: null });
    const page = await aPage();
    page.enter(7, 6);
    expect(await page.sends(door.save)).toMatchObject({ ok: true });
    await certifiesAnew(door, SIX);
    expect(await lines("card.correct"), "no certificate stood under the flag").toEqual([]);
    expect(await lines("card.certify"), "never \"again\"").toEqual([certifiedLine(door)]);
  });

  it("case 72: the desk changes what the file returned: still the committee's card until she certifies it, and then hers", async () => {
    await certifiedThenFlagged(door);
    await theFilePuts(FIVE);
    await theDeskPuts(6);
    expect(await opens(door)).toMatchObject({ ok: false, said: NOT_OPENED_WORDS.file, certified: "file" });
    await isShown(door, SIX);
    await certifiesAnew(door, SIX);
    expect(await lines("card.correct")).toEqual([changedByAFile("hole 7: 4 → 5"), changedLine("hole 7: 5 → 6")]);
    expect(await lines("card.certify")).toEqual([certifiedLine(door), againLine(door)]);
  });

  it("case 73: over the committee's 5, a file with a 5 changes nothing, so she certifies it anew", async () => {
    await certifiedThenFlagged(door);
    await theDeskPuts(5);
    await theFilePuts(FIVE);
    await certifiesAnew(door, FIVE);
    expect(await lines("card.correct")).toEqual([changedLine("hole 7: 4 → 5")]);
  });

  it("case 73, on another card: over the committee's 5, a file with a 6 returns it, and her Certify gives the file's back", async () => {
    const returned = `${TAG} desk (from a file)`;
    await certifiedThenFlagged(door);
    await theDeskPuts(5);
    await theFilePuts(SIX);
    const filed = await certifiedAgo(2);
    await takesTheFlagBack(door, SIX, { certifiedBy: returned, certifiedAt: filed.certifiedAt }, "file");
    expect(await lines("card.correct")).toEqual([changedLine("hole 7: 4 → 5"), changedByAFile("hole 7: 5 → 6")]);
    expect(await lines("card.certify")).toEqual([certifiedLine(door), takenBackLine(door, returned)]);
  });

  /* ── as she presses ── */

  it("case 74: another figure lands as she presses Certify: nothing is signed, and she is shown it", async () => {
    const first = await certifiedThenFlagged(door);
    landsMeanwhile(() => theDeskPuts(5));
    expect(await door.certify(cardRevision(FOURS))).toMatchObject({ ok: false, error: CARD_CHANGED_BEFORE_SIGNING, cardChanged: true, now: { strokes: FIVE } });
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(FIVE), status: "disputed", certifiedAt: first.certifiedAt });
    expect(await lines("card.certify")).toEqual([certifiedLine(door)]);
  });

  it("case 74, again: changed and changed back as she presses: what she was shown is what the club holds, and it is certified anew, never at the first time", async () => {
    await certifiedThenFlagged(door);
    landsMeanwhile(async () => {
      await theDeskPuts(5);
      await theDeskPuts(4);
    });
    const pressed = Date.now();
    expect(await door.certify(cardRevision(FOURS))).toMatchObject({ ok: true, opens: "minutes" });
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    const row = await annsRow();
    expect(row).toMatchObject({ strokes: JSON.stringify(FOURS), status: "certified", certifiedBy: door.signs });
    expect(row.certifiedAt?.getTime(), "never the first time").toBeGreaterThanOrEqual(pressed);
    expect(await lines("card.certify")).toEqual([certifiedLine(door), againLine(door)]);
  });

  it("case 74, by a file: the file's certificate is the one her Certify gives back", async () => {
    const returned = `${TAG} desk (from a file)`;
    // The 7th was said to be holed, as a file says of a hole it changes: so the second file leaves the card the same but for whose certificate it has.
    await prisma.scorecard.update({ where: { stageId_playerId: { stageId, playerId: p.ann } }, data: { pickUpMarks: pickUpMarksColumn(FOURS.map((_, i) => (i === 6 ? false : null))) } });
    await certifiedThenFlagged(door);
    landsMeanwhile(async () => {
      await theFilePuts(FIVE);
      await theFilePuts(FOURS);
    });
    const pressed = Date.now();
    await door.certify(cardRevision(FOURS));
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect(signerOf((await annsRow()).certifiedBy), "whatever that press was told").toBe(returned);
    expect(await door.certify(cardRevision(FOURS)), "pressed again").toMatchObject({ ok: true, opens: "file" });
    const row = await annsRow();
    expect(row).toMatchObject({ strokes: JSON.stringify(FOURS), status: "certified", certifiedBy: returned });
    expect(row.certifiedAt?.getTime(), "the file's time").toBeGreaterThanOrEqual(pressed);
  });

  it("case 75: flagged again after the new certificate, and nothing changed: that one is given back, with its own time", async () => {
    await certifiedThenFlagged(door);
    await theDeskPuts(5);
    await certifiesAnew(door, FIVE);
    const second = await certifiedAgo(2);
    await flags(door);
    await takesTheFlagBack(door, FIVE, second, "minutes");
    expect(await lines("card.certify")).toEqual([certifiedLine(door), againLine(door), takenBackLine(door)]);
  });

  it("case 76: the answer was lost and she presses again: the same certificate, said once on the record, and the door says whether it still opens", async () => {
    await certifiedThenFlagged(door);
    await theDeskPuts(5);
    const { writeNo } = await certifiesAnew(door, FIVE);
    const second = await certifiedAgo(3);
    expect(await door.certify(cardRevision(FIVE))).toMatchObject({ ok: true, opens: "minutes", writeNo });
    expect(await annsRow()).toEqual(second);
    const older = await certifiedAgo(16);
    expect(await door.certify(cardRevision(FIVE)), "by the club's clock, and not by the press").toMatchObject({ ok: true, opens: "passed", writeNo });
    expect(await annsRow()).toEqual(older);
    expect(await lines("card.certify")).toEqual([certifiedLine(door), againLine(door)]);
  });

  it("case 77: a hole picked up that the desk says was holed in the same figure is a change: on the record in those words, and certified anew", async () => {
    // Net double bogey on a par 4 with no strokes is a 6: the figure a pick-up is kept as.
    await prisma.stage.update({ where: { id: stageId }, data: { scoringBasis: "stableford" } });
    const onThe7th = (mark: PickUpMark): PickUpMark[] => FOURS.map((_, i) => (i === 6 ? mark : null));
    await prisma.scorecard.update({ where: { stageId_playerId: { stageId, playerId: p.ann } }, data: { strokes: JSON.stringify(SIX), pickUpMarks: pickUpMarksColumn(onThe7th(true)) } });
    const pickedUp = cardRevision(cardCells(SIX, onThe7th(true)));
    expect(await door.certify(pickedUp), "CONTROL: certified").toMatchObject({ ok: true });
    await certifiedAgo(60);
    await flags(door);
    expect(await atTheDesk({ cells: SIX, read: SIX, pickUps: onThe7th(false), readPickUps: onThe7th(true) }), "CONTROL: the committee's").toMatchObject({ ok: true });
    const row = await annsRow();
    expect([row.strokes, storedPickUpMarks(row.pickUpMarks, 18)[6], row.status], "CONTROL: the same figure, holed").toEqual([JSON.stringify(SIX), false, "disputed"]);
    expect(await lines("card.correct")).toEqual([changedLine("hole 7: picked up → 6")]);
    expect(await door.certify(pickedUp), "the card she sees is another one").toMatchObject({ ok: false, cardChanged: true, now: { strokes: SIX, pickUps: onThe7th(false) } });
    await certifiesAnew(door, SIX);
    expect(await lines("card.certify")).toEqual([certifiedLine(door), againLine(door)]);
  });

  it("case 78: the results are final since: Certify is refused in those words, and the card is still flagged", async () => {
    await certifiedThenFlagged(door);
    await theDeskPuts(5);
    await prisma.event.update({ where: { id: eventId }, data: { status: "completed", completedAt: new Date() } });
    const before = await annsRow();
    expect(await door.certify(cardRevision(FIVE))).toMatchObject({ ok: false, error: "Locked because the tournament is completed. Ask the Organizer to reopen it on the dashboard to certify a card." });
    expect(await annsRow()).toEqual(before);
    expect(before.status).toBe("disputed");
  });

  /* ── a flag from before the certificate under one was marked ── */

  it.each([
    { how: "hers", signer: null },
    { how: "a file's", signer: `${TAG} desk (from a file)` },
  ])("case 79: a card flagged before this, with $how under the flag and nothing said of it: certified anew, once, and a flag after that is taken back", async ({ signer }) => {
    expect(await door.certify(cardRevision(FOURS)), "CONTROL: certified").toMatchObject({ ok: true });
    await certifiedAgo(60);
    // As the flag left such a row: its status, and not another column.
    await prisma.scorecard.update({ where: { stageId_playerId: { stageId, playerId: p.ann } }, data: { status: "disputed", ...(signer ? { certifiedBy: signer } : {}) } });
    await certifiesAnew(door, FOURS);
    expect(await lines("card.certify")).toEqual([certifiedLine(door), againLine(door)]);
    const second = await certifiedAgo(2);
    await flags(door);
    await takesTheFlagBack(door, FOURS, second, "minutes");
    expect(await lines("card.certify")).toEqual([certifiedLine(door), againLine(door), takenBackLine(door)]);
  });

  /* ── a pick-up nothing was said of ── */

  it.each([
    { how: "certified", flagged: false },
    { how: "certified and then flagged", flagged: true },
  ])("a $how card holds what was certified: the same figure sent again as holed out changes nothing on it, not even what was said of that hole", async ({ flagged }) => {
    await prisma.stage.update({ where: { id: stageId }, data: { scoringBasis: "stableford" } });
    const holedOut: Save = { cells: SIX, read: SIX, pickUps: FOURS.map((_, i) => (i === 6 ? false : null)), readPickUps: FOURS.map(() => null) };
    const nothingSaid = () => prisma.scorecard.update({ where: { stageId_playerId: { stageId, playerId: p.ann } }, data: { strokes: JSON.stringify(SIX), pickUpMarks: null } });
    await nothingSaid();
    expect(await door.save(holedOut)).toMatchObject({ ok: true });
    expect(storedPickUpMarks((await annsRow()).pickUpMarks, 18)[6], "CONTROL: on a card nobody certified, it is written").toBe(false);
    await nothingSaid();
    expect(await door.certify(cardRevision(SIX)), "CONTROL: certified").toMatchObject({ ok: true });
    if (flagged) await flags(door);
    const certificate = ({ strokes, pickUpMarks, status, certifiedBy, certifiedAt }: Awaited<ReturnType<typeof annsRow>>) => ({ strokes, pickUpMarks, status, certifiedBy, certifiedAt });
    const before = certificate(await annsRow());
    expect(await door.save(holedOut)).toMatchObject({ ok: true });
    expect(certificate(await annsRow())).toEqual(before);
    expect(before.pickUpMarks, "CONTROL: nothing was said of it").toBeNull();
  });
});

/* ── who may press it ─────────────────────────────────────────────────── */

describe("only its player certifies a flagged card again", () => {
  const byStaff = (card: Score[]): Promise<Signed> => {
    asStaff();
    return desk.certifyScorecard(stageId, p.ann, undefined, cardRevision(card));
  };

  it.each([
    { how: "as she certified it", changed: false },
    { how: "with the committee's 5 on it", changed: true },
  ])("case 66: staff press Certify on it $how: refused, in words that point to Approve anyway, and nothing moves", async ({ changed }) => {
    await certifiedThenFlagged(SIGNED_IN);
    if (changed) await theDeskPuts(5);
    const before = await annsRow();
    expect(await byStaff(changed ? FIVE : FOURS)).toMatchObject({
      ok: false, error: "This card is flagged, and only its player can certify it again. Put the score right on Score entry, then press Approve anyway.",
    });
    expect(await annsRow()).toEqual(before);
    expect(await lines("card.certify"), "a refused press writes no line").toEqual([certifiedLine(SIGNED_IN)]);
  });

  it("case 67: an organizer who plays certifies his own: asked by whose card it is, and never by what he is", async () => {
    const organizer = () => {
      code = null;
      signedIn = { eventId, email: email("ann"), viewRole: "admin", name: `${TAG} organizer`, role: "admin" };
    };
    const HIS: Door = {
      ...SIGNED_IN,
      certify: (shown) => {
        organizer();
        return desk.certifyScorecard(stageId, p.ann, undefined, shown);
      },
      flag: () => {
        organizer();
        return desk.disputeScorecard(stageId, p.ann);
      },
    };
    await certifiedThenFlagged(HIS);
    organizer();
    expect(await saveSignedIn({ cells: FIVE, read: FOURS }), "CONTROL: his, at the desk").toMatchObject({ ok: true });
    await certifiesAnew(HIS, FIVE);
    expect((await lines("card.certify")).at(-1)).toEqual(line("organizer", certifiedAgainWords(false)));
    expect(await lines("card.correct")).toEqual([changedLine("hole 7: 4 → 5", "organizer")]);
  });

  it("case 68: a flagged card nobody ever certified is staff's to certify, as it was, in their own name", async () => {
    expect(await SIGNED_IN.flag(), "CONTROL: flagged").toMatchObject({ ok: true });
    expect(await byStaff(FOURS)).toMatchObject({ ok: true });
    expect(await annsRow()).toMatchObject({ status: "certified", certifiedBy: email("desk") });
    expect(await lines("card.certify"), "never \"again\"").toEqual([line("desk", "was certified.")]);
  });
});

/* ── a change to a flagged card is on the record ──────────────────────── */

describe("a change to a flagged card is on the record", () => {
  it("a card approved once before: the changed line takes the place of \"corrected\", and never stands beside it", async () => {
    expect(await SIGNED_IN.certify(cardRevision(FOURS)), "CONTROL: certified").toMatchObject({ ok: true });
    asStaff();
    expect(await desk.approveScorecard(stageId, p.ann, shownCard(FOURS, "certified")), "CONTROL: approved").toMatchObject({ ok: true });
    expect(await desk.reopenScorecard(stageId, p.ann), "CONTROL: reopened").toMatchObject({ ok: true });
    await certifiedThenFlagged(SIGNED_IN);
    expect((await annsRow()).approvedAt, "CONTROL: approved before, which is what \"corrected\" goes by").not.toBeNull();
    await theDeskPuts(5);
    expect(await lines("card.correct")).toEqual([changedLine("hole 7: 4 → 5")]);
  });

  it("a groupmate's card entered by the group's scorer, by round code, has its line", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { scoreKeeping: "group" } });
    byCode("ben");
    expect(await play.savePlayCard(FIVE, { playerId: p.ann, read: FOURS, certificate: "open" })).toMatchObject({ ok: true });
    expect(holes(await annsRow()), "CONTROL: the figure went in").toEqual(FIVE);
    expect(await lines("score")).toEqual([{ actor: `${TAG} ben`, detail: `${p.ann}'s card entered via round code by the group's scorer` }]);
  });
});

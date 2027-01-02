import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CARD_CHANGED_BEFORE_SIGNING, cardOpensAsDrawn, CERTIFIED_CARD_REFUSAL, CERTIFIED_CARD_REFUSAL_STAFF, LOCKED_CARD_REFUSAL, NOT_OPENED_WORDS, SIGNED_PARTNER_REFUSAL, underAFlag, type CertificateSays } from "@/lib/domain/card-approval";
import { cardChangedDuringImportWords, shownCard } from "@/lib/domain/card-review";
import { openPage, pressesOnACard } from "@/lib/domain/page-presses";
import { cardRevision } from "@/lib/domain/pending-card";
import { answeredAs } from "./answered-as";
import { cardCells, pickUpMarksColumn, storedPickUpMarks } from "@/lib/domain/pick-up-mark";
import type { SaveFrom } from "@/lib/domain/save-order";
import { completeAnyway } from "./complete-anyway";

/**
 * A CERTIFICATE IS A PRESS ON EVERY HOLE, AND NO SAVE CHANGES A CERTIFIED CARD, ON REAL ROWS (the ruling on a signed card and the
 * decision on Change my card, 26 Dec 2026). The numbers in the names are theirs. The rule and the phone are in the tests of
 * `a-certificate-is-a-press-on-every-hole` and `change-my-card`; here, the club's own doors and the row.
 *
 * - What was pressed before the certificate and lands after it changes nothing; what somebody else read before it is asked about.
 * - A certificate is for the card the player was shown. Another one at the club by then is not signed, and the player is told.
 * - No save changes a certified card, whichever page sends it and whenever it was made. Its player opens it first (until the committee
 *   approves it, or for 15 minutes by the club's clock where nobody does), or the desk says yes to its question.
 * - Every door that takes a certificate off leaves one line on the club's record, by whoever did it.
 * - A flag is a question to the committee and not a key: a card flagged after it was certified is to its player the certified card it
 *   was, and Certify on it takes the flag back and nothing else (cases 34 to 56, "A flag never opens a certified card", 26 Dec 2026).
 * - Certify asks for every hole at the club as the button does (point 7.2 of the same ruling).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-certificate-is-a-press-on-every-hole.audit.test.ts
 */

/** Another write, made to land just before the app's next write of a card. `ran` proves that it did. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
/**
 * Another write, made to land just after a door was told whether the round is closed, and so before the card's service reads the round
 * for itself. `told` is every answer a door was given, in order: `roundClosedRefusal` is the one read of that column and no other.
 */
const doorAsked = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), told: [] as ("open" | "closed")[] }));
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  return {
    prisma: new Client().$extends({
      query: {
        stage: {
          async findFirst({ args, query }) {
            const answered = await query(args);
            if (Object.keys(args.select ?? {}).join() !== "closedAt,event") return answered;
            doorAsked.told.push((answered as unknown as { closedAt: Date | null } | null)?.closedAt ? "closed" : "open");
            const run = doorAsked.run;
            if (run) {
              doorAsked.run = null;
              await landsFreely(run);
            }
            return answered;
          },
        },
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
const { FLAGGED_ONLY_ITS_PLAYER, ROUND_CLOSED_REFUSAL } = await import("@/lib/services/scorecard-write");
/** Golf's words (ruling 3a, 26 Dec 2026), written out here so that the sentence is never checked against itself. */
const certifiedAgainWords = (byRoundCode: boolean): string =>
  byRoundCode ? "was certified again by round code, so its flag is off." : "was certified again, so its flag is off.";

const TAG = "ZZ-AUDIT-CERTIFICATE";
type Score = number | null;
const FOURS: Score[] = new Array<Score>(18).fill(4);
const given = (card: readonly Score[], hole: number, value: Score): Score[] => card.map((v, i) => (i === hole - 1 ? value : v));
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
      // Nobody else accepts a card here: what its player certifies is the result (case 17).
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

/** Ann's card and Ben's, as nobody has certified or pressed them; the club's record empty; nobody else accepts a card. */
beforeEach(async () => {
  Object.assign(meanwhile, { run: null, ran: 0 });
  Object.assign(doorAsked, { run: null, told: [] });
  await prisma.event.update({ where: { id: eventId }, data: { status: "live", completedAt: null, scoreApproval: "players" } });
  await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null, cleared: "", scoringBasis: "gross", endCheck: "off", holes: 18 } });
  await prisma.player.updateMany({ where: { eventId }, data: { status: "confirmed" } });
  await prisma.scorecard.deleteMany({ where: { eventId } });
  await prisma.auditLog.deleteMany({ where: { eventId } });
  for (const playerId of [p.ann, p.ben]) await prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: JSON.stringify(FOURS) } });
});

/* ── who is at the door ───────────────────────────────────────────────── */

const asStaff = () => {
  code = null;
  signedIn = { eventId, email: email("desk"), viewRole: "admin", name: `${TAG} desk`, role: "admin" };
};
const asPlayer = (who: "ann" | "ben") => {
  code = null;
  signedIn = { eventId, email: email(who), viewRole: "player", name: `${TAG} ${who}`, role: "player" };
};
const byCode = () => {
  signedIn = null;
  code = { eventId, stageId, playerId: p.ann, playerName: `${TAG} ann`, roundLabel: "Round 1" };
};

/**
 * One save of a page, as it was made: it reaches the club when a row says so. `from` missing: a page from before says no order.
 * `certificate`: "open" is Change my card, "change" the desk's yes to its question; no other save says anything of it.
 */
type Save = { cells: Score[]; read: Score[]; from?: SaveFrom; certificate?: CertificateSays };
/** `certified`: refused for the certificate, and whether its player may still open it. */
type Answer = { ok: boolean; said: string; card?: Score[]; writeNo?: number; status?: string; certified?: string };
type Door = { name: string; save: (save: Save) => Promise<Answer>; certify: (shown?: string) => Promise<{ ok: boolean; error?: string; writeNo?: number }> };

/** `saveScorecard` for Ann's card, by whoever is signed in. */
const saveSignedIn = async ({ cells, read, from, certificate }: Save): Promise<Answer> => {
  const res = await desk.saveScorecard(stageId, p.ann, cells, undefined, read, { ...(from ? { from } : {}), ...(certificate ? { certificate } : {}) });
  if (res.ok) return { ok: true, said: "", card: res.stored, writeNo: res.writeNo, status: res.status };
  return { ok: false, said: res.refused ?? res.conflict.words ?? "", card: res.conflict.strokes, writeNo: res.writeNo, status: res.status, certified: res.certified };
};
const BY_CODE: Door = {
  name: "by round code",
  save: async ({ cells, read, from, certificate }) => {
    byCode();
    const res = await play.savePlayCard(cells, { read, ...(from ? { from } : {}), ...(certificate ? { certificate } : {}) });
    // Beside `card` a page from before takes any refusal for two scores to choose between, and its Keep mine would be refused for ever.
    if (res.certified) expect(res.card, "the certified card goes under a name of its own").toBeUndefined();
    return { ok: res.ok, said: res.error ?? "", card: res.certifiedCard?.strokes ?? res.card, writeNo: res.writeNo, status: res.status, certified: res.certified };
  },
  certify: (shown) => {
    byCode();
    return play.certifyPlayCard(undefined, shown);
  },
};
const SIGNED_IN: Door = {
  name: "signed in",
  save: (save) => {
    asPlayer("ann");
    return saveSignedIn(save);
  },
  certify: (shown) => {
    asPlayer("ann");
    return desk.certifyScorecard(stageId, p.ann, undefined, shown);
  },
};
const atTheDesk = (save: Save): Promise<Answer> => {
  asStaff();
  return saveSignedIn(save);
};
const byAMarker = (save: Save): Promise<Answer> => {
  asPlayer("ben");
  return saveSignedIn(save);
};
/**
 * What a door says to one save, in words, and "taken" where it takes it. A closed round is one sentence said two ways: `saveScorecard`
 * throws it (`ScoreRefused`, its words in the digest for the phone), and `savePlayCard` answers with it.
 */
const wordsTo = (save: Promise<Answer>): Promise<string> => save.then((a) => (a.ok ? "taken" : a.said), (e: unknown) => (e instanceof Error ? e.message : String(e)));
const imports = (strokes: Score[]) => {
  asStaff();
  return desk.importScores(stageId, "strokes", [{ playerId: p.ann, strokes }]);
};

const annsRow = () => prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId, playerId: p.ann } } });
const holes = (row: { strokes: string }) => JSON.parse(row.strokes) as Score[];
const stands = async () => {
  const row = await annsRow();
  return { first: holes(row)[0], status: row.status };
};
const signedLines = () => prisma.auditLog.findMany({ where: { eventId, action: "card.certify" }, orderBy: { createdAt: "asc" }, select: { actor: true, detail: true } });
const opened = () => prisma.auditLog.findMany({ where: { eventId, action: "card.open" }, orderBy: { createdAt: "asc" }, select: { actor: true, detail: true } });
const flagLines = () => prisma.auditLog.findMany({ where: { eventId, action: "card.dispute" }, orderBy: { createdAt: "asc" }, select: { actor: true, detail: true } });
/** A flag taken back at that door, on her Round 1 card, as the record says it. */
const flagTakenBack = (door: Door, signer: string) => ({
  actor: `${TAG} ann`,
  detail: `${p.ann}'s Round 1 card had its flag taken back${door === BY_CODE ? " by round code" : ""}, so it is certified as it was. ${signer} had certified it.`,
});

/** A page with Ann's card on it, as the club has it now: what it shows, what it has read, and the order of its presses, by the app's own maker of it. */
async function aPage() {
  const row = await annsRow();
  let shown = holes(row);
  let read = holes(row);
  const presses = pressesOnACard<Score>({ holes: 18, writeNo: row.writeNo, same: Object.is, page: openPage() });
  const made = (): Save => ({ cells: [...shown], read: [...read], from: presses.orderOf(shown) });
  return {
    made,
    enter(hole: number, value: Score) {
      shown = given(shown, hole, value);
      presses.pressed(hole - 1, value);
    },
    /** Keep mine: said again, by somebody who has now seen the club's. */
    again: (hole: number) => void presses.again(shown, [hole - 1]),
    told: (writeNo: number | undefined) => presses.answered(undefined, answeredAs(false, writeNo)),
    revision: () => cardRevision(shown),
    /** Change my card. The figures that go with it are the page's, and nobody at the club looks at them. */
    async opens(door: Door["save"]): Promise<Answer> {
      const answer = await door({ cells: [...shown], read: [...read], certificate: "open" });
      presses.answered(undefined, answeredAs(answer.ok, answer.writeNo));
      if (answer.card) read = [...answer.card];
      return answer;
    },
    async sends(door: Door["save"], certificate?: CertificateSays): Promise<Answer> {
      const save = { ...made(), ...(certificate ? { certificate } : {}) };
      const answer = await door(save);
      presses.answered(save.from, answeredAs(answer.ok, answer.writeNo));
      if (answer.card) read = [...answer.card];
      if (answer.ok && answer.card) shown = [...answer.card];
      return answer;
    },
  };
}
type Page = Awaited<ReturnType<typeof aPage>>;
/** Certified, and the page is told its number. */
async function certified(door: Door, page?: Page) {
  const signed = await door.certify(page?.revision());
  expect(signed, "CONTROL: certified").toMatchObject({ ok: true, writeNo: expect.any(Number) });
  page?.told(signed.writeNo);
}
/** The committee approves her certified card, as it is shown to them. */
const approves = async () => {
  asStaff();
  expect(await desk.approveScorecard(stageId, p.ann, shownCard(FOURS, "certified")), "CONTROL: approved").toMatchObject({ ok: true });
};
/** Her card was certified so long ago, by the club's clock. */
const certifiedAgo = (minutes: number) =>
  prisma.scorecard.update({ where: { stageId_playerId: { stageId, playerId: p.ann } }, data: { certifiedAt: new Date(Date.now() - minutes * 60_000) } });

/** Her certificate, and what else is on the row beside the flag. */
const certificate = ({ strokes, certifiedBy, certifiedAt, writeNo, sends }: Awaited<ReturnType<typeof annsRow>>) => ({ strokes, certifiedBy, certifiedAt, writeNo, sends });
/** "Something on this card is wrong", pressed on My card. */
const flags = async () => {
  asPlayer("ann");
  expect(await desk.disputeScorecard(stageId, p.ann), "CONTROL: flagged").toMatchObject({ ok: true });
  expect((await annsRow()).status).toBe("disputed");
};
/** Certified so long ago, flagged since, and the row as that left it. */
async function certifiedThenFlagged(door: Door, minutes: number, page?: Page) {
  await certified(door, page);
  const first = await certifiedAgo(minutes);
  await flags();
  const row = await annsRow();
  expect(certificate(row), "a flag moves nothing but the status, and marks the certificate as speaking for the card").toEqual({ ...certificate(first), certifiedBy: underAFlag(first.certifiedBy) });
  return { first, row };
}
/** The desk clears a hole of her card, as it is shown there now. */
const theDeskClears = async (hole: number) => {
  const secretary = await aPage();
  secretary.enter(hole, null);
  expect((await secretary.sends(atTheDesk)).ok, "CONTROL: the committee's").toBe(true);
  expect(holes(await annsRow())[hole - 1], "CONTROL: cleared").toBeNull();
};
/** The players on the board, best first. */
const ranked = async () => (await loadEventState(eventId))?.strokeStandings.filter((s) => s.thru > 0).map((s) => s.player.id) ?? [];

/* ── the ruling's cases ───────────────────────────────────────────────── */

describe.each([BY_CODE, SIGNED_IN])("a certified card, $name", (door) => {
  it("case 6 (and 18): a 5 is held up, corrected to a 4 and certified, and the 5 lands: 4, certified, and no column moves", async () => {
    const page = await aPage();
    page.enter(1, 5);
    const five = page.made();
    page.enter(1, 4);
    expect((await page.sends(door.save)).ok).toBe(true);
    await certified(door, page);
    const before = await annsRow();
    expect((await door.save(five)).ok).toBe(true);
    expect(await annsRow()).toEqual(before);
  });

  it("case 9: the desk read the 4 before she certified, and its 5 lands after: not written, and asked; said yes to, it goes in and the certificate comes off", async () => {
    const secretary = await aPage();
    secretary.enter(1, 5);
    await certified(door);
    const asked = await secretary.sends(atTheDesk);
    // Which hole is said by the question on the page (`DeskCertifiedCard`); a page from before has these words.
    expect({ said: asked.said, ...(await stands()) }).toEqual({ said: CERTIFIED_CARD_REFUSAL_STAFF, first: 4, status: "certified" });
    secretary.again(1);
    expect((await secretary.sends(atTheDesk)).ok, "said again, and not yes to the question").toBe(false);
    expect((await secretary.sends(atTheDesk, "change")).ok).toBe(true);
    expect(await stands()).toEqual({ first: 5, status: "entered" });
  });

  it("case 14: certified on a 4, reopened, 5 and certified again: a 4 pressed on another page before that, and landing after it, is not written", async () => {
    const page = await aPage();
    await certified(door, page);
    asStaff();
    expect(await desk.reopenScorecard(stageId, p.ann), "CONTROL: reopened").toMatchObject({ ok: true });
    page.enter(1, 5);
    expect((await page.sends(door.save)).ok).toBe(true);
    const other = await aPage();
    other.enter(1, 4);
    await certified(door, page);
    expect((await other.sends(door.save)).ok).toBe(false);
    expect(await stands()).toEqual({ first: 5, status: "certified" });
  });

  // Turned round by the later ruling of 26 Dec 2026: the next score used to go in.
  it("case 16: certified and then flagged as wrong: a late older score changes nothing, the next one is refused, and the card stays flagged", async () => {
    const page = await aPage();
    page.enter(1, 5);
    const five = page.made();
    page.enter(1, 4);
    await page.sends(door.save);
    await certified(door, page);
    asPlayer("ann");
    expect(await desk.disputeScorecard(stageId, p.ann), "CONTROL: flagged").toMatchObject({ ok: true });
    expect(await wordsTo(door.save(five)), "an older press: taken, and nothing written").toBe("taken");
    expect(await stands()).toEqual({ first: 4, status: "disputed" });
    page.enter(1, 6);
    expect((await page.sends(door.save)).ok).toBe(false);
    expect(await stands()).toEqual({ first: 4, status: "disputed" });
    expect(await opened(), "nothing certified was taken off").toEqual([]);
  });

  /* ── a flag never opens a certified card (cases 34 to 54) ── */

  it.each([
    { how: "case 34: certified an hour ago, and a 5 from a page drawn before that", minutes: 60, opens: "passed" },
    { how: "case 35: certified five minutes ago, and a 5 without Change my card", minutes: 5, opens: "minutes" },
  ])("$how: refused as over a certified card, not a column moves, and nothing is on the record", async ({ minutes, opens }) => {
    const older = await aPage();
    older.enter(7, 5);
    const { row } = await certifiedThenFlagged(door, minutes);
    expect(await older.sends(door.save)).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL, certified: opens, status: "disputed", card: FOURS });
    expect(await annsRow()).toEqual(row);
    expect(await opened()).toEqual([]);
  });

  it("she certifies and flags it while a page from before, which says no order, sends a 5: refused as a certified card, never as one \"changed elsewhere\"", async () => {
    meanwhile.run = async () => {
      await certified(SIGNED_IN);
      await flags();
    };
    expect(await door.save({ cells: given(FOURS, 7, 5), read: FOURS })).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL, status: "disputed" });
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect(await stands()).toEqual({ first: 4, status: "disputed" });
  });

  it("case 36: flagged, and Change my card inside the 15 minutes: open, the certificate and the flag both off, no figure moved, one line, and no address on the record", async () => {
    const page = await aPage();
    await certifiedThenFlagged(door, 10, page);
    expect(await page.opens(door.save)).toMatchObject({ ok: true, status: "entered", card: FOURS });
    expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(FOURS), status: "entered", certifiedBy: "", certifiedAt: null });
    // Case 53: the answer was lost, and she presses it again after the 15 minutes. It is open already: said so, and written once.
    expect(await page.opens(door.save)).toMatchObject({ ok: true, status: "entered", card: FOURS });
    expect((await opened()).map((l) => l.actor)).toEqual([`${TAG} ann`]);
    page.enter(7, 5);
    expect((await page.sends(door.save)).ok).toBe(true);
    const record = await prisma.auditLog.findMany({ where: { eventId }, select: { action: true, actor: true, detail: true } });
    expect(record.map((l) => l.action), "CONTROL: her flag is on it").toContain("card.dispute");
    expect(JSON.stringify(record), "an address on the record").not.toContain("@");
  });

  it("case 37: Change my card after the 15 minutes, on a flagged card: refused in those words, and it is still flagged and still certified under it", async () => {
    const page = await aPage();
    const { row } = await certifiedThenFlagged(door, 16, page);
    expect(await page.opens(door.save)).toMatchObject({ ok: false, said: NOT_OPENED_WORDS.passed, certified: "passed", status: "disputed" });
    expect(await annsRow()).toEqual(row);
    expect(await opened()).toEqual([]);
  });

  it.each([
    { how: "case 39: 14 minutes after she first certified", minutes: 14, opens: true },
    { how: "cases 38 and 39: 16 minutes after she first certified", minutes: 16, opens: false },
  ])("$how, a flag taken back with Certify: the first certificate, its time with it, so it opens: $opens", async ({ minutes, opens }) => {
    const page = await aPage();
    const { first } = await certifiedThenFlagged(door, minutes, page);
    await certified(door, page);
    expect(await annsRow(), "the certificate she first made, and no press on any hole").toEqual({ ...first, status: "certified" });
    // The record: certified once, and the flag taken back once, which names whose certificate it is and never an address.
    const lines = await signedLines();
    expect(lines.filter((l) => l.detail.includes("flag"))).toEqual([flagTakenBack(door, door === SIGNED_IN ? "Somebody signed in" : `${TAG} ann`)]);
    expect([lines.length, JSON.stringify(lines).includes("@")], "lines in all, and an address among them").toEqual([2, false]);
    expect((await page.opens(door.save)).ok).toBe(opens);
    expect((await annsRow()).status).toBe(opens ? "entered" : "certified");
  });

  it("case 40: a card a file returned, flagged: her 5 is refused, and Certify leaves it the committee's, with their name on it", async () => {
    expect(await imports(given(FOURS, 2, 7))).toMatchObject({ ok: true });
    const filed = await annsRow();
    expect(filed.certifiedBy, "CONTROL: the file returned it").toBe(`${TAG} desk (from a file)`);
    await flags();
    const page = await aPage();
    const before = page.revision();
    page.enter(1, 5);
    expect(await page.sends(door.save)).toMatchObject({ ok: false, certified: "file" });
    expect((await door.certify(before)).ok).toBe(true);
    expect(await annsRow()).toEqual(filed);
    expect(await signedLines(), "she took the flag back, and the certificate is not said to be hers").toEqual([flagTakenBack(door, `${TAG} desk (from a file)`)]);
  });

  it("case 41: staff approve, certified yesterday and flagged today: a 5 is refused, and Change my card opens it", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "staff" } });
    const page = await aPage();
    await certifiedThenFlagged(door, 24 * 60, page);
    page.enter(1, 5);
    expect(await page.sends(door.save)).toMatchObject({ ok: false, certified: "approval" });
    expect(await stands()).toEqual({ first: 4, status: "disputed" });
    expect(await page.opens(door.save)).toMatchObject({ ok: true, status: "entered", card: FOURS });
    expect(await stands()).toEqual({ first: 4, status: "entered" });
  });

  it("case 42: flagged, and the round closed since: Certify still takes the flag back, with the first time on it, and she is on the board again", async () => {
    const page = await aPage();
    // The round is begun by a score, as every round is, before its board is read.
    page.enter(1, 4);
    expect((await page.sends(door.save)).ok).toBe(true);
    await certified(door, page);
    const first = await certifiedAgo(60);
    expect(await ranked(), "CONTROL: on the board").toContain(p.ann);
    await flags();
    expect(await ranked(), "CONTROL: held off it").not.toContain(p.ann);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    await certified(door, page);
    expect(await annsRow()).toEqual({ ...first, status: "certified" });
    expect(await ranked()).toContain(p.ann);
  });

  it("case 43: flagged, and the results are final: Certify is refused in those words, and the flag stays", async () => {
    const { row } = await certifiedThenFlagged(door, 60);
    await prisma.event.update({ where: { id: eventId }, data: { status: "completed", completedAt: new Date() } });
    expect(await door.certify(cardRevision(FOURS))).toMatchObject({ ok: false, error: "Locked because the tournament is completed. Ask the Organizer to reopen it on the dashboard to certify a card." });
    expect(await annsRow()).toEqual(row);
  });

  it("case 45: flagged, and the desk puts a 5 in: Certify on the 4 she sees signs nothing, and answers with the card to show her; signed next, it is a new certificate, hers and at that time (case 57)", async () => {
    const { first } = await certifiedThenFlagged(door, 60);
    const five = given(FOURS, 7, 5);
    expect((await atTheDesk({ cells: five, read: FOURS })).ok, "CONTROL: the committee's").toBe(true);
    const before = await annsRow();
    expect(await door.certify(cardRevision(FOURS))).toEqual({
      ok: false, error: CARD_CHANGED_BEFORE_SIGNING, cardChanged: true, now: { strokes: five, pickUps: expect.any(Array), writeNo: before.writeNo },
    });
    expect(await annsRow(), "not signed, and still flagged").toEqual(before);
    expect((await door.certify(cardRevision(five))).ok).toBe(true);
    const row = await annsRow();
    expect(row).toMatchObject({ strokes: JSON.stringify(five), status: "certified", certifiedBy: first.certifiedBy });
    expect(Date.now() - row.certifiedAt!.getTime(), "of now, and not of an hour ago").toBeLessThan(60_000);
    expect((await signedLines()).at(-1), "what the record says of it").toEqual({ actor: `${TAG} ann`, detail: `${p.ann}'s Round 1 card ${certifiedAgainWords(door === BY_CODE)}` });
  });

  it.each([
    { how: "case 55: her page is loaded 10 minutes after she certified", minutes: 10, says: "minutes", opens: true },
    { how: "case 56: it is loaded 16 minutes after", minutes: 16, says: "passed", opens: false },
  ])("flagged, and the desk clears the 7th; $how: it is told $says, and Change my card opens it with the 7th blank: $opens", async ({ minutes, says, opens }) => {
    await certifiedThenFlagged(door, minutes);
    await theDeskClears(7);
    const cleared = given(FOURS, 7, null);
    const row = await annsRow();
    expect([row.status, holes(row)], "CONTROL: the 7th alone, and still flagged").toEqual(["disputed", cleared]);
    expect(cardOpensAsDrawn(row, { staffApproves: false, roundClosed: false, now: new Date() })).toBe(says);
    const page = await aPage();
    expect(await page.opens(door.save)).toMatchObject(opens ? { ok: true, status: "entered", card: cleared } : { ok: false, said: NOT_OPENED_WORDS.passed });
    expect({ card: holes(await annsRow()), status: (await annsRow()).status }).toEqual({ card: cleared, status: opens ? "entered" : "disputed" });
  });

  /* ── Certify asks for every hole at the club as the button does (point 7.2) ── */

  const EVERY_HOLE_FIRST = { ok: false, error: "Certify once all 18 holes are in." };

  it("point 7.2: a hole is missing: Certify is refused in the button's words, not a column moves, and nothing is on the record; that hole entered, it is certified", async () => {
    const short = given(FOURS, 7, null);
    await prisma.scorecard.updateMany({ where: { stageId, playerId: p.ann }, data: { strokes: JSON.stringify(short) } });
    const before = await annsRow();
    expect(await door.certify(cardRevision(short))).toEqual(EVERY_HOLE_FIRST);
    expect(await door.certify(), "a page from before, which does not say what it showed").toEqual(EVERY_HOLE_FIRST);
    expect(await annsRow()).toEqual(before);
    expect(await signedLines()).toEqual([]);
    const page = await aPage();
    page.enter(7, 4);
    expect((await page.sends(door.save)).ok).toBe(true);
    await certified(door, page);
    expect((await annsRow()).status).toBe("certified");
  });

  it("point 7.2, where a certificate stands under a flag and the desk has cleared a hole: she is shown the card first, then refused in the same words, and it is still flagged", async () => {
    await certifiedThenFlagged(door, 5);
    await theDeskClears(7);
    const short = given(FOURS, 7, null);
    const before = await annsRow();
    const lines = (await signedLines()).length;
    expect(await door.certify(cardRevision(FOURS))).toMatchObject({ ok: false, cardChanged: true, now: { strokes: short } });
    expect(await door.certify(cardRevision(short))).toEqual(EVERY_HOLE_FIRST);
    expect(await annsRow()).toEqual(before);
    expect((await signedLines()).length).toBe(lines);
  });

  it("point 7.2, CONTROL: a round of nine is certified at nine holes, and not at eight", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { holes: 9 } });
    const nine = FOURS.slice(0, 9);
    const eight = given(nine, 9, null);
    const holds = (card: Score[]) => prisma.scorecard.updateMany({ where: { stageId, playerId: p.ann }, data: { strokes: JSON.stringify(card) } });
    await holds(eight);
    expect(await door.certify(cardRevision(eight))).toEqual({ ok: false, error: "Certify once all 9 holes are in." });
    await holds(nine);
    expect(await door.certify(cardRevision(nine))).toMatchObject({ ok: true });
    expect((await annsRow()).status).toBe("certified");
  });

  it("point 7.2, CONTROL: a Stableford card with a hole picked up is certified: a pick-up is on the card", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { scoringBasis: "stableford" } });
    const card = given(FOURS, 7, 6);
    const pickUpMarks = pickUpMarksColumn(card.map((_, i) => i === 6));
    await prisma.scorecard.updateMany({ where: { stageId, playerId: p.ann }, data: { strokes: JSON.stringify(card), pickUpMarks } });
    const marks = storedPickUpMarks((await annsRow()).pickUpMarks, 18);
    expect(marks[6], "CONTROL: it is a pick-up to the app").toBe(true);
    expect(await door.certify(cardRevision(cardCells(card, marks)))).toMatchObject({ ok: true });
    expect(await annsRow()).toMatchObject({ status: "certified", strokes: JSON.stringify(card), pickUpMarks });
  });

  it("case 47, CONTROL: flagged and never certified: her 5 goes in, the flag stays, and Certify signs it as any card, as of now", async () => {
    await flags();
    const page = await aPage();
    page.enter(1, 5);
    expect(await page.sends(door.save)).toMatchObject({ ok: true, status: "disputed" });
    expect(await stands()).toEqual({ first: 5, status: "disputed" });
    const before = await annsRow();
    await certified(door, page);
    const row = await annsRow();
    expect([row.status, row.writeNo], "a press on every hole").toEqual(["certified", before.writeNo + 1]);
    expect(Date.now() - row.certifiedAt!.getTime()).toBeLessThan(60_000);
  });

  it("case 48: opened, and flagged after that: there is no certificate, so a 5 long after goes in, and the flag stays", async () => {
    const page = await aPage();
    await certified(door, page);
    await certifiedAgo(5);
    expect((await page.opens(door.save)).ok).toBe(true);
    await flags();
    expect(await annsRow()).toMatchObject({ certifiedBy: "", certifiedAt: null });
    page.enter(1, 5);
    expect((await page.sends(door.save)).ok).toBe(true);
    expect(await stands()).toEqual({ first: 5, status: "disputed" });
  });

  it("case 51: a casual round, where nobody certifies: an old certificate under a flag stops nobody", async () => {
    const { shape } = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { shape: true } });
    await certifiedThenFlagged(door, 60);
    await prisma.event.update({ where: { id: eventId }, data: { shape: "match" } });
    try {
      const page = await aPage();
      page.enter(1, 5);
      expect((await page.sends(door.save)).ok).toBe(true);
      expect(holes(await annsRow())[0]).toBe(5);
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { shape } });
    }
  });

  it("case 17: nobody else accepts the card. A 6 held up on the certified card, the club's 4 chosen, and the 6 lands: the result does not move, and is final on the 4", async () => {
    const page = await aPage();
    // The round is begun by a score, as every round is, before its board is read.
    page.enter(1, 4);
    expect((await page.sends(door.save)).ok).toBe(true);
    await certified(door, page);
    const board = async () => (await loadEventState(eventId))?.strokeStandings;
    const was = await board();
    expect(was?.length, "CONTROL: the board was read").toBeGreaterThan(0);
    page.enter(1, 6);
    const six = page.made();
    page.enter(1, 4);
    expect((await page.sends(door.save)).ok).toBe(true);
    expect(await wordsTo(door.save(six)), "an older press: taken, and nothing written").toBe("taken");
    expect(await stands()).toEqual({ first: 4, status: "certified" });
    expect(await board()).toEqual(was);
    // Ben's too, so that no card is waited for.
    asPlayer("ben");
    expect(await desk.certifyScorecard(stageId, p.ben)).toMatchObject({ ok: true });
    asStaff();
    expect(await completeAnyway((yes) => desk.setEventStatus(eventId, "completed", true, yes)), "Make results final").toMatchObject({ ok: true });
    // Final, and its round is closed with it: the 6 is refused at the door, and is not even looked at.
    const final = await annsRow();
    expect(await wordsTo(door.save(six))).toBe(ROUND_CLOSED_REFUSAL);
    expect(await annsRow()).toEqual(final);
    expect(await stands()).toEqual({ first: 4, status: "certified" });
  });

  it("case 20: the round is closed after she certified: a late score is refused as a closed round, and the card stays as certified", async () => {
    const page = await aPage();
    await certified(door, page);
    page.enter(1, 5);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    const before = await annsRow();
    expect(await wordsTo(page.sends(door.save))).toBe(ROUND_CLOSED_REFUSAL);
    expect(await annsRow()).toEqual(before);
  });

  it("cases 1 and 2: her next score is refused, in words that name the button; opened, it goes in, she certifies it, and one line on the record says who took whose certificate off", async () => {
    const page = await aPage();
    await certified(door, page);
    const before = await annsRow();
    // Signed in, the row keeps her address and the record says only that somebody signed in had certified it.
    const signer = door === SIGNED_IN ? "Somebody signed in" : before.certifiedBy;
    page.enter(1, 5);
    expect(await page.sends(door.save)).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL, certified: "minutes", card: FOURS });
    expect(await annsRow(), "not a column of it moved").toEqual(before);
    expect(await opened()).toEqual([]);

    expect(await page.opens(door.save)).toMatchObject({ ok: true, status: "entered", card: FOURS });
    expect(await annsRow(), "not one figure moved, and nobody has certified it").toMatchObject({ strokes: before.strokes, status: "entered", certifiedBy: "", certifiedAt: null });
    const lines = await opened();
    expect(lines.map((l) => l.actor)).toEqual([`${TAG} ann`]);
    expect(lines[0].detail).toContain(`${p.ann}'s Round 1 card was opened to be changed, so it is not certified now. ${signer} had certified it.`);

    page.again(1);
    expect((await page.sends(door.save)).ok).toBe(true);
    await certified(door, page);
    expect(await stands()).toEqual({ first: 5, status: "certified" });
    expect((await opened()).length, "a score on an open card takes nothing off").toBe(1);
  });

  it("case 5: a 5 hangs, and she opens her card and sends it again: 5, not certified, and the hung one is the same figure", async () => {
    const page = await aPage();
    page.enter(1, 5);
    const hung = page.made();
    await certified(door);
    expect((await page.opens(door.save)).ok).toBe(true);
    page.again(1);
    expect((await page.sends(door.save)).ok).toBe(true);
    expect((await door.save(hung)).ok).toBe(true);
    expect(await stands()).toEqual({ first: 5, status: "entered" });
  });

  it("case 7: a second page of hers read the card before she certified, and sends a 5 after: refused, with the certified card in the answer", async () => {
    const second = await aPage();
    second.enter(1, 5);
    await certified(door);
    expect(await second.sends(door.save)).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL, card: FOURS });
    expect(await stands()).toEqual({ first: 4, status: "certified" });
  });

  it("the certificate lands while her other page's 5 is being written: refused as a certified card, never as one \"changed elsewhere\"", async () => {
    const other = await aPage();
    other.enter(1, 5);
    meanwhile.run = () => certified(SIGNED_IN);
    expect(await other.sends(door.save)).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL, certified: "minutes" });
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect(await stands()).toEqual({ first: 4, status: "certified" });
  });

  it("the committee approves it while it is being opened: the approval stands, and she is told that", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "staff" } });
    const page = await aPage();
    await certified(door, page);
    meanwhile.run = async () => {
      const was = { signedIn, code };
      await approves();
      ({ signedIn, code } = was);
    };
    expect(await wordsTo(page.opens(door.save))).toBe(LOCKED_CARD_REFUSAL);
    expect((await annsRow()).status).toBe("approved");
    expect(await opened()).toEqual([]);
  });

  it("case 13: opened, a hole cleared and its 4 entered again: the same figures, and not certified until she certifies again", async () => {
    const page = await aPage();
    await certified(door, page);
    await page.opens(door.save);
    page.enter(7, null);
    expect((await page.sends(door.save)).ok).toBe(true);
    page.enter(7, 4);
    expect((await page.sends(door.save)).ok).toBe(true);
    expect({ card: holes(await annsRow()), ...(await stands()) }).toEqual({ card: FOURS, first: 4, status: "entered" });
  });

  it("case 14 through the button: a 4 pressed on another page before she certified again, landing after it, is not written", async () => {
    const page = await aPage();
    await certified(door, page);
    await page.opens(door.save);
    page.enter(1, 5);
    expect((await page.sends(door.save)).ok).toBe(true);
    const other = await aPage();
    other.enter(1, 4);
    await certified(door, page);
    expect((await other.sends(door.save)).ok).toBe(false);
    expect(await stands()).toEqual({ first: 5, status: "certified" });
  });

  it("case 15: approved since: a late score and Change my card are both refused in the approved words, and not a column moves", async () => {
    const page = await aPage();
    await certified(door, page);
    await approves();
    const before = await annsRow();
    expect(await wordsTo(page.opens(door.save))).toBe(LOCKED_CARD_REFUSAL);
    page.enter(1, 5);
    expect(await wordsTo(page.sends(door.save))).toBe(LOCKED_CARD_REFUSAL);
    expect(await annsRow()).toEqual(before);
  });

  /* ── how long she may open it (cases 25 to 33) ── */

  it("cases 25 and 26: nobody else accepts the card: 14 minutes after certifying it opens, with one line; at 15 it does not, with none", async () => {
    const page = await aPage();
    await certified(door, page);
    await certifiedAgo(15);
    const before = await annsRow();
    expect(await page.opens(door.save)).toMatchObject({ ok: false, said: NOT_OPENED_WORDS.passed, certified: "passed", card: FOURS });
    page.enter(1, 5);
    expect(await page.sends(door.save), "and the refusal of a score says that it does not open").toMatchObject({ ok: false, certified: "passed" });
    expect(await annsRow()).toEqual(before);
    expect(await opened()).toEqual([]);
    await certifiedAgo(14);
    expect(await page.opens(door.save)).toMatchObject({ ok: true, status: "entered", card: FOURS });
    expect((await opened()).length).toBe(1);
  });

  it("case 28: staff approve: certified yesterday and not approved, it opens", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "staff" } });
    const page = await aPage();
    await certified(door, page);
    await certifiedAgo(24 * 60);
    expect(await page.opens(door.save)).toMatchObject({ ok: true, status: "entered" });
  });

  it("case 29: certifying again starts her 15 minutes again; pressing Certify on a card that is certified does not", async () => {
    const page = await aPage();
    await certified(door, page);
    const first = await certifiedAgo(10);
    await certified(door, page);
    expect(await annsRow(), "certified already: it stands as it was").toEqual(first);
    await page.opens(door.save);
    await certified(door, page);
    const again = await annsRow();
    expect(again.certifiedAt!.getTime()).toBeGreaterThan(first.certifiedAt!.getTime() + 9 * 60_000);
    await certifiedAgo(14);
    expect((await page.opens(door.save)).ok).toBe(true);
  });

  it("case 30: the round is closed, or its results are final: Change my card is refused in those words first, and the card stays certified", async () => {
    const page = await aPage();
    await certified(door, page);
    // Long past the 15 minutes as well: the close is what is said.
    await certifiedAgo(60);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    const before = await annsRow();
    expect(await wordsTo(page.opens(door.save))).toBe(ROUND_CLOSED_REFUSAL);
    await prisma.event.update({ where: { id: eventId }, data: { status: "completed", completedAt: new Date() } });
    const final = await wordsTo(page.opens(door.save));
    expect([final === "taken", final === NOT_OPENED_WORDS.passed], final).toEqual([false, false]);
    expect(await annsRow()).toEqual(before);
    expect(await opened()).toEqual([]);
  });

  it("case 30, the close lands once the door has let her in: Change my card is refused in the closed round's words all the same, and the card stays certified", async () => {
    const page = await aPage();
    await certified(door, page);
    // Well inside the 15 minutes: nothing but the close is in the way.
    await certifiedAgo(5);
    const before = await annsRow();
    const closes = (closedAt: Date | null) => prisma.stage.update({ where: { id: stageId }, data: { closedAt } });
    doorAsked.run = () => closes(new Date());
    doorAsked.told = [];
    expect(await wordsTo(page.opens(door.save))).toBe(ROUND_CLOSED_REFUSAL);
    // The door asked once and was told "open", so the refusal is not the door's: it is the service's, which read the round after the close.
    expect(doorAsked, "CONTROL: it landed after the door had asked").toEqual({ run: null, told: ["open"] });
    expect(await annsRow(), "not a column of it moved").toEqual(before);
    expect(await opened()).toEqual([]);
    await closes(null);
    expect(await page.opens(door.save), "CONTROL: but for the close, it opens").toMatchObject({ ok: true, status: "entered", card: FOURS });
    expect((await opened()).length).toBe(1);
  });

  it("case 33: Stableford: a 7 changed to an 8 scores the same no points, and is still a change: refused, and taken once she has opened it", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { scoringBasis: "stableford" } });
    await prisma.scorecard.updateMany({ where: { stageId, playerId: p.ann }, data: { strokes: JSON.stringify(given(FOURS, 1, 7)) } });
    const page = await aPage();
    await certified(door, page);
    page.enter(1, 8);
    expect((await page.sends(door.save)).ok).toBe(false);
    expect(await stands()).toEqual({ first: 7, status: "certified" });
    await page.opens(door.save);
    page.again(1);
    expect((await page.sends(door.save)).ok).toBe(true);
    expect(await stands()).toEqual({ first: 8, status: "entered" });
  });

  /* ── what "open" and "change" may not do ── */

  it("opening writes none of the figures that come with it, and is a press on every hole: an older page's 5 is asked about after it", async () => {
    const [page, old] = [await aPage(), await aPage()];
    old.enter(1, 5);
    await certified(door, page);
    page.enter(3, 9);
    expect(await page.opens(door.save)).toMatchObject({ ok: true, card: FOURS });
    expect(holes(await annsRow())).toEqual(FOURS);
    expect((await old.sends(door.save)).ok, "it was made before the card was certified and opened").toBe(false);
    expect(holes(await annsRow())).toEqual(FOURS);
  });

  it("on a card that is not certified it changes nothing, and answers the card as it is", async () => {
    const page = await aPage();
    const before = await annsRow();
    expect(await page.opens(door.save)).toMatchObject({ ok: true, status: "entered", card: FOURS });
    expect(await annsRow()).toEqual(before);
    expect(await opened()).toEqual([]);
  });

  it("the desk's \"change\" is nothing in a player's mouth", async () => {
    const page = await aPage();
    await certified(door, page);
    page.enter(1, 5);
    expect(await page.sends(door.save, "change")).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL });
    expect(await stands()).toEqual({ first: 4, status: "certified" });
  });

  it("a card returned by a file is the committee's: it does not open for its player, and Certify does not put her name on it", async () => {
    expect(await imports(given(FOURS, 2, 7))).toMatchObject({ ok: true });
    const page = await aPage();
    const before = await annsRow();
    expect(await page.opens(door.save)).toMatchObject({ ok: false, said: NOT_OPENED_WORDS.file, certified: "file" });
    expect((await door.certify(page.revision())).ok).toBe(true);
    expect(await annsRow()).toEqual(before);
  });

  it("the same figures again leave the certificate where it is, and nothing on the record", async () => {
    const page = await aPage();
    await certified(door, page);
    page.enter(1, 4);
    expect(await page.sends(door.save)).toMatchObject({ ok: true, status: "certified" });
    expect(await stands()).toEqual({ first: 4, status: "certified" });
    expect(await opened()).toEqual([]);
  });

  it("a page that never heard the certificate's number hears it from the refusal: opened, its next scores go in unasked", async () => {
    const page = await aPage();
    expect((await door.certify(page.revision())).ok).toBe(true);
    page.enter(1, 5);
    expect((await page.sends(door.save)).ok, "asked").toBe(false);
    expect(await stands()).toEqual({ first: 4, status: "certified" });
    expect((await page.opens(door.save)).ok).toBe(true);
    page.again(1);
    expect((await page.sends(door.save)).ok).toBe(true);
    page.enter(2, 6);
    expect((await page.sends(door.save)).ok).toBe(true);
    expect(holes(await annsRow()).slice(0, 2)).toEqual([5, 6]);
  });
});

it("case 44: the committee is untouched by her flag: a 5 at the desk goes in unasked with the flag still on and one line on the record, and Approve anyway makes it theirs", async () => {
  await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "staff" } });
  await certifiedThenFlagged(SIGNED_IN, 60);
  const five = given(FOURS, 7, 5);
  expect(await atTheDesk({ cells: five, read: FOURS })).toMatchObject({ ok: true, status: "disputed" });
  expect(await opened(), "no certificate was taken off").toEqual([]);
  expect(await prisma.auditLog.findMany({ where: { eventId, action: "card.correct" }, select: { actor: true, detail: true } }), "who changed it, and what").toEqual([
    { actor: `${TAG} desk`, detail: `${p.ann}'s Round 1 card changed while it was flagged — hole 7: 4 → 5.` },
  ]);
  expect(await desk.approveScorecard(stageId, p.ann, shownCard(five, "disputed"))).toMatchObject({ ok: true });
  const row = await annsRow();
  expect([holes(row)[6], row.status]).toEqual([5, "approved"]);
  expect(cardOpensAsDrawn(row, { staffApproves: true, roundClosed: false, now: new Date() }), "what her phone is told").toBe("approved");
});

/** The two doors a card is flagged by, each as its player presses it. */
const FLAG_DOORS: { name: string; said: string; flag: () => Promise<{ ok: boolean; error?: string }> }[] = [
  {
    name: "signed in",
    said: "card was disputed.",
    flag: () => {
      asPlayer("ann");
      return desk.disputeScorecard(stageId, p.ann);
    },
  },
  {
    name: "by round code",
    said: "card was disputed by round code.",
    flag: async () => {
      await prisma.stage.update({ where: { id: stageId }, data: { endCheck: "on" } });
      byCode();
      return play.disputePlayCard();
    },
  },
];
describe.each(FLAG_DOORS)("a card flagged as wrong, $name", ({ flag, said }) => {
  it("case 46: approved, reopened by an organizer and flagged: the old certificate is not on it, so her 5 goes in and the flag stays", async () => {
    await certified(SIGNED_IN);
    await approves();
    expect(await desk.reopenScorecard(stageId, p.ann), "CONTROL: reopened").toMatchObject({ ok: true });
    expect((await annsRow()).certifiedAt, "CONTROL: reopening leaves it there").not.toBeNull();
    expect(await flag()).toMatchObject({ ok: true });
    expect(await annsRow()).toMatchObject({ status: "disputed", certifiedBy: "", certifiedAt: null });
    const page = await aPage();
    page.enter(1, 5);
    expect((await page.sends(SIGNED_IN.save)).ok).toBe(true);
    expect(await stands()).toEqual({ first: 5, status: "disputed" });
  });

  it("case 49: the committee approves the card as the flag is pressed: the approval stands, the flag is refused in those words, and nothing says it was flagged", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { scoreApproval: "staff" } });
    await certified(SIGNED_IN);
    meanwhile.run = async () => {
      const was = { signedIn, code };
      await approves();
      ({ signedIn, code } = was);
    };
    expect(await flag()).toMatchObject({ ok: false, error: LOCKED_CARD_REFUSAL });
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect((await annsRow()).status).toBe("approved");
    expect(await prisma.auditLog.count({ where: { eventId, action: "card.dispute" } })).toBe(0);
  });

  it("pressed twice: flagged once, with one line, and its certificate is where it was, marked once as speaking for the card", async () => {
    await certified(SIGNED_IN);
    const first = await annsRow();
    expect(await flag()).toMatchObject({ ok: true });
    expect(await flag()).toMatchObject({ ok: true });
    expect(await annsRow()).toEqual({ ...first, status: "disputed", certifiedBy: underAFlag(first.certifiedBy) });
    expect(await flagLines(), "whose card, which round and who flagged it").toEqual([{ actor: `${TAG} ann`, detail: `${p.ann}'s Round 1 ${said}` }]);
  });
});

it("case 19: withdrawn after she certified: a late score is refused, and the card stays as certified", async () => {
  // By round code there is no page to send it: `getPlaySession` answers nobody who has left the field.
  const page = await aPage();
  await certified(SIGNED_IN, page);
  page.enter(1, 5);
  await prisma.player.update({ where: { id: p.ann }, data: { status: "withdrawn" } });
  const before = await annsRow();
  // Answered and not thrown: the club takes the figure onto its record, and none of it goes on the card (`scoresNotTaken`).
  expect(await wordsTo(page.sends(SIGNED_IN.save))).toMatch(/^You are not in this round now, so hole 1 was not saved on your card\./);
  expect(await annsRow()).toEqual(before);
});

it("case 8: the marker's phone sends a 5 to her certified card: refused in the marker's own words, and never asked, before it is certified and as it is", async () => {
  const words = SIGNED_PARTNER_REFUSAL(`${TAG} ann`);
  const marker = await aPage();
  marker.enter(1, 5);
  meanwhile.run = async () => {
    await certified(SIGNED_IN);
    asPlayer("ben");
  };
  expect(await marker.sends(byAMarker)).toMatchObject({ ok: false, said: words, certified: undefined });
  expect(meanwhile.ran, "CONTROL: it was certified in between").toBe(1);
  expect(await wordsTo(marker.sends(byAMarker))).toBe(words);
  expect(await wordsTo(marker.opens(byAMarker)), "nor may a marker open it").toBe(words);
  expect(await stands()).toEqual({ first: 4, status: "certified" });
  expect(await opened()).toEqual([]);
});

it("case 8 by round code: she certifies while the group's scorer sends a 5 for her: refused in the marker's own words, with no card to choose from", async () => {
  await prisma.stage.update({ where: { id: stageId }, data: { scoreKeeping: "group" } });
  try {
    signedIn = null;
    code = { eventId, stageId, playerId: p.ben, playerName: `${TAG} ben`, roundLabel: "Round 1" };
    meanwhile.run = () => prisma.scorecard.updateMany({ where: { stageId, playerId: p.ann }, data: { status: "certified", certifiedBy: `${TAG} ann`, certifiedAt: new Date() } });
    const res = await play.savePlayCard(given(FOURS, 1, 5), { playerId: p.ann, read: FOURS });
    expect(meanwhile.ran, "CONTROL: it was certified in between").toBe(1);
    expect(res).toEqual({ ok: false, error: SIGNED_PARTNER_REFUSAL(`${TAG} ann`) });
    expect(await stands()).toEqual({ first: 4, status: "certified" });
  } finally {
    await prisma.stage.update({ where: { id: stageId }, data: { scoreKeeping: "each" } });
    await prisma.scoringKeeper.deleteMany({ where: { stageId } });
  }
});

it("case 31: an organizer who plays, 20 minutes on: a player on My card, and the committee at the desk, by name", async () => {
  const page = await aPage();
  await certified(SIGNED_IN, page);
  await certifiedAgo(20);
  const asTheOrganizer = (save: Save): Promise<Answer> => {
    code = null;
    signedIn = { eventId, email: email("ann"), viewRole: "admin", name: `${TAG} organizer`, role: "admin" };
    return saveSignedIn(save);
  };
  expect(await page.opens(asTheOrganizer)).toMatchObject({ ok: false, said: NOT_OPENED_WORDS.passed });
  page.enter(1, 5);
  expect(await page.sends(asTheOrganizer)).toMatchObject({ ok: false, certified: "passed" });
  expect(await stands()).toEqual({ first: 4, status: "certified" });
  page.again(1);
  expect((await page.sends(asTheOrganizer, "change")).ok, "at the desk, once it has asked").toBe(true);
  expect(await stands()).toEqual({ first: 5, status: "entered" });
  expect((await opened()).map((l) => l.actor)).toEqual([`${TAG} organizer`]);
});

it("case 11: the desk's yes changes the card it was asked about: a groupmate's certified card sent with it, unchanged, stays certified", async () => {
  asPlayer("ben");
  expect(await desk.certifyScorecard(stageId, p.ben)).toMatchObject({ ok: true });
  const bens = () => prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId, playerId: p.ben } }, select: { strokes: true, status: true, certifiedBy: true, certifiedAt: true } });
  const before = await bens();
  asStaff();
  const cards = [{ playerId: p.ann, strokes: given(FOURS, 1, 5), read: FOURS }, { playerId: p.ben, strokes: FOURS, read: FOURS }];
  expect(await desk.saveScorecards(stageId, cards.map((card) => ({ ...card, certificate: "change" })))).toMatchObject([{ ok: true }, { ok: true }]);
  expect(await bens()).toEqual(before);
  // And without the yes, a change of it is refused with the certified card, for the page to ask with.
  expect(await desk.saveScorecards(stageId, [{ playerId: p.ben, strokes: given(FOURS, 1, 5), read: FOURS }])).toMatchObject([{ ok: false, error: CERTIFIED_CARD_REFUSAL_STAFF, certified: "minutes", theirs: FOURS }]);
  expect(await bens()).toEqual(before);
});

it("case 10: the desk changes a certified card once it has said yes: one line on the record, by the desk, and no address on it", async () => {
  const secretary = await aPage();
  await certified(SIGNED_IN, secretary);
  expect((await annsRow()).certifiedBy, "CONTROL: signed in, the row keeps her address").toBe(email("ann"));
  secretary.enter(1, 5);
  expect(await secretary.sends(atTheDesk)).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL_STAFF });
  expect(await opened()).toEqual([]);
  secretary.again(1);
  expect((await secretary.sends(atTheDesk, "change")).ok).toBe(true);
  expect(await stands()).toEqual({ first: 5, status: "entered" });
  const lines = await opened();
  expect(lines.map((l) => l.actor)).toEqual([`${TAG} desk`]);
  expect(lines[0].detail).toContain("Somebody signed in had certified it.");
  expect(lines[0].detail, "an address on the record").not.toContain("@");
});

/* ── the card she was shown is the card that is signed ────────────────── */

/** What changes Ann's card between the save that goes before Certify and the signature. */
const CHANGES: { who: string; changes: (card: Save) => Promise<unknown>; signs?: string }[] = [
  { who: "a marker's hole", changes: byAMarker },
  { who: "a correction at the desk", changes: atTheDesk },
  // A file returns a whole card itself, so the card she is shown next is certified already, and its certificate stands (`certifyCard`).
  { who: "a file", changes: ({ cells }) => imports(cells), signs: `${TAG} desk (from a file)` },
];
describe.each([BY_CODE, SIGNED_IN])("between Certify's save and its signature, $name", (door) => {
  it.each(CHANGES)("$who lands: nothing is signed, she is told, and the card she is shown next is signed", async ({ changes, signs }) => {
    const shown = cardRevision(FOURS);
    const seven = given(FOURS, 2, 7);
    await changes({ cells: seven, read: FOURS });
    const before = await annsRow();
    expect(holes(before), "CONTROL: it landed").toEqual(seven);
    expect(await door.certify(shown)).toEqual({ ok: false, error: CARD_CHANGED_BEFORE_SIGNING, cardChanged: true, now: { strokes: seven, pickUps: expect.any(Array), writeNo: before.writeNo } });
    expect(await annsRow(), "not a column of it moved").toEqual(before);
    expect(await door.certify(cardRevision(seven))).toMatchObject({ ok: true });
    expect(await annsRow()).toMatchObject({ status: "certified", certifiedBy: signs ?? (door === BY_CODE ? `${TAG} ann` : email("ann")) });
  });

  it("CONTROL: a page from before does not say which card it showed, and signs as it did", async () => {
    await atTheDesk({ cells: given(FOURS, 2, 7), read: FOURS });
    expect(await door.certify()).toMatchObject({ ok: true });
    expect((await annsRow()).status).toBe("certified");
  });

  it("the record says once that she certified it, by name and never by address; a second press of Certify, and one that signs nothing, say nothing", async () => {
    expect(await door.certify(cardRevision(given(FOURS, 2, 7))), "CONTROL: another card than the club's").toMatchObject({ ok: false });
    expect(await signedLines()).toEqual([]);
    expect(await door.certify(cardRevision(FOURS))).toMatchObject({ ok: true });
    expect(await door.certify(cardRevision(FOURS)), "CONTROL: pressed again").toMatchObject({ ok: true });
    const lines = await signedLines();
    expect(lines).toEqual([{ actor: `${TAG} ann`, detail: `${p.ann}'s Round 1 card was certified${door === BY_CODE ? " by round code" : ""}.` }]);
    expect(JSON.stringify(lines), "an address on the record").not.toContain("@");
  });

  it("while it signs: a press that changes no figure lands, and the card is signed, and that press is still remembered", async () => {
    const other = await aPage();
    other.enter(1, 5);
    const five = other.made();
    other.enter(1, 4);
    meanwhile.run = () => other.sends(door.save);
    expect(await door.certify(cardRevision(FOURS))).toMatchObject({ ok: true });
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect(await stands()).toEqual({ first: 4, status: "certified" });
    // The older press of that page is known for one: taken as in already, and asked of nobody.
    expect((await door.save(five)).ok, "the press that landed was written over").toBe(true);
    expect(await stands()).toEqual({ first: 4, status: "certified" });
  });

  it("while it signs: a figure moves, and nothing is signed", async () => {
    const other = await aPage();
    other.enter(2, 7);
    meanwhile.run = () => other.sends(door.save);
    const told = await door.certify(cardRevision(FOURS));
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    const row = await annsRow();
    expect(told).toEqual({ ok: false, error: CARD_CHANGED_BEFORE_SIGNING, cardChanged: true, now: { strokes: given(FOURS, 2, 7), pickUps: expect.any(Array), writeNo: row.writeNo } });
    expect([holes(row)[1], row.status, row.certifiedBy]).toEqual([7, "entered", ""]);
  });
});

it("signed in under a name that is an address: no line of the record holds it, a flag's and a flag taken back among them", async () => {
  asPlayer("ann");
  signedIn = { ...signedIn!, name: email("ann") };
  expect(await desk.certifyScorecard(stageId, p.ann)).toMatchObject({ ok: true });
  expect(await desk.disputeScorecard(stageId, p.ann)).toMatchObject({ ok: true });
  expect(await desk.certifyScorecard(stageId, p.ann)).toMatchObject({ ok: true });
  expect(await desk.saveScorecard(stageId, p.ann, FOURS, undefined, FOURS, { certificate: "open" })).toMatchObject({ ok: true });
  const [signed, flagged, off] = [await signedLines(), await flagLines(), await opened()];
  expect([signed.length, flagged.length, off.length], "CONTROL: certified, flagged, taken back and opened").toEqual([2, 1, 1]);
  expect(new Set([...signed, ...flagged, ...off].map((l) => l.actor))).toEqual(new Set(["Somebody signed in"]));
  expect(JSON.stringify([signed, flagged, off]), "an address on the record").not.toContain("@");
});

/* ── a file ───────────────────────────────────────────────────────────── */

describe("a file of cards over a certified one", () => {
  it("changes it: returned by whoever imported it, and no longer over her name", async () => {
    await certified(SIGNED_IN);
    expect(await imports(given(FOURS, 2, 7))).toMatchObject({ ok: true });
    expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(given(FOURS, 2, 7)), status: "certified", certifiedBy: `${TAG} desk (from a file)` });
  });

  it("says the same figures: her certificate stays hers", async () => {
    await certified(SIGNED_IN);
    const before = await annsRow();
    expect(await imports(FOURS)).toMatchObject({ ok: true });
    expect(await annsRow()).toMatchObject({ status: "certified", certifiedBy: before.certifiedBy, certifiedAt: before.certifiedAt });
  });

  it("she opens her card and changes it while the file comes in: her score stands, not certified, and the file says that the card changed", async () => {
    const page = await aPage();
    await certified(SIGNED_IN, page);
    meanwhile.run = async () => {
      // Opened first: the pad is not offered on a certified card, and a score is pressed on the open one.
      expect((await page.opens(SIGNED_IN.save)).ok, "CONTROL: opened").toBe(true);
      page.enter(1, 5);
      expect((await page.sends(SIGNED_IN.save)).ok, "CONTROL: her score goes in").toBe(true);
      asStaff();
    };
    const res = await imports(given(FOURS, 2, 7));
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect(res.problems).toEqual([cardChangedDuringImportWords(`${TAG} ann`)]);
    expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(given(FOURS, 1, 5)), status: "entered", certifiedBy: "" });
  });
});

/* ── a flagged card, and two hands on it at once ───────────────────────── */

describe("a flagged card with a certificate under the flag, and two hands on it at once", () => {
  /** Nothing is said of a hole beside its figure but of the 2nd, which the files change: so a file that puts its 4 back leaves that as it was too. */
  const HELD_IN_THE_2ND = pickUpMarksColumn(FOURS.map((_, i) => (i === 1 ? false : null)));

  it("two files and the desk's 5: the card has the 5, it is still flagged, and the certificate under the flag is the file's and no longer hers", async () => {
    await prisma.scorecard.updateMany({ where: { stageId, playerId: p.ann }, data: { pickUpMarks: HELD_IN_THE_2ND } });
    const { row } = await certifiedThenFlagged(SIGNED_IN, 60);
    const secretary = await aPage();
    secretary.enter(1, 5);
    meanwhile.run = async () => {
      expect(await imports(given(FOURS, 2, 7)), "CONTROL: the first file").toMatchObject({ ok: true, written: 1 });
      expect(await imports(FOURS), "CONTROL: the second file").toMatchObject({ ok: true, written: 1 });
      // What is kept of its presses was the same too until 27 Dec 2026: the 2nd the files changed and changed back is two writes now.
      const now = await annsRow();
      expect(now, "CONTROL: the same card, but for whose certificate it is").toMatchObject({
        strokes: row.strokes, pickUpMarks: row.pickUpMarks, status: row.status, writeNo: row.writeNo + 2, certifiedBy: underAFlag(`${TAG} desk (from a file)`),
      });
      expect(now.sends).not.toBe(row.sends);
    };
    expect(await secretary.sends(atTheDesk)).toMatchObject({ ok: true });
    expect(meanwhile.ran, "CONTROL: they landed in between").toBe(1);
    expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(given(FOURS, 1, 5)), status: "disputed", certifiedBy: `${TAG} desk (from a file)` });
  });

  it("the committee corrects a hole and puts it back as a file comes in: the card is as the committee left it, and the file says that it changed", async () => {
    await certifiedThenFlagged(SIGNED_IN, 60);
    meanwhile.run = async () => {
      expect(await atTheDesk({ cells: given(FOURS, 1, 5), read: FOURS }), "CONTROL: corrected").toMatchObject({ ok: true });
      expect(await atTheDesk({ cells: FOURS, read: given(FOURS, 1, 5) }), "CONTROL: put back").toMatchObject({ ok: true });
    };
    const res = await imports(given(FOURS, 2, 7));
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect(res.problems).toEqual([cardChangedDuringImportWords(`${TAG} ann`)]);
    expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(FOURS), status: "disputed", certifiedBy: email("ann") });
  });

  it("the committee presses Certify on her flagged card as she certifies it herself and flags it again: the certificate on it stays hers, and they are told whose it is", async () => {
    await flags();
    let hers = await annsRow();
    expect(hers.certifiedAt, "CONTROL: flagged, and nobody has certified it").toBeNull();
    meanwhile.run = async () => {
      await certified(SIGNED_IN);
      await flags();
      hers = await annsRow();
      asStaff();
    };
    asStaff();
    expect(await desk.certifyScorecard(stageId, p.ann, undefined, cardRevision(FOURS))).toMatchObject({ ok: false, error: FLAGGED_ONLY_ITS_PLAYER });
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect(hers.certifiedBy, "CONTROL: hers").toBe(underAFlag(email("ann")));
    expect(await annsRow(), "not a column of it moved").toEqual(hers);
  });
});

/* ── what the order alone cannot tell, and slice 1 let in ─────────────── */

describe("a score that came before the certificate, and that nothing in its order says so of: refused all the same", () => {
  it.each([BY_CODE, SIGNED_IN])("a page from before says no order. Its 5, pressed before she certified, lands after, $name: the words, and not a column moves", async (door) => {
    await certified(SIGNED_IN);
    const before = await annsRow();
    expect(await door.save({ cells: given(FOURS, 1, 5), read: FOURS })).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL });
    expect(await annsRow()).toEqual(before);
    expect(await opened()).toEqual([]);
  });

  it("a page from before that says only which card it had read, by its revision: the same, whether the card moved since or not", async () => {
    await certified(SIGNED_IN);
    asPlayer("ann");
    const before = await annsRow();
    for (const revision of [cardRevision(FOURS), cardRevision(given(FOURS, 2, 7))]) {
      expect(await desk.saveScorecard(stageId, p.ann, given(FOURS, 1, 5), revision)).toMatchObject({ ok: false, refused: CERTIFIED_CARD_REFUSAL });
    }
    expect(await annsRow()).toEqual(before);
  });

  it("a page from before whose hole the club has changed too: refused as a certified card, and never put to her as two scores", async () => {
    await certified(SIGNED_IN);
    expect(await BY_CODE.save({ cells: given(FOURS, 1, 5), read: given(FOURS, 1, 6) })).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL });
    expect(await stands()).toEqual({ first: 4, status: "certified" });
  });

  it("a card certified before 26 Dec holds no press for it. A 5 from a second page that read it before that lands after", async () => {
    const second = await aPage();
    second.enter(1, 5);
    await prisma.scorecard.updateMany({ where: { stageId, playerId: p.ann }, data: { status: "certified", certifiedBy: `${TAG} ann`, certifiedAt: new Date() } });
    expect((await second.sends(BY_CODE.save)).said).toBe(CERTIFIED_CARD_REFUSAL);
    expect(await stands()).toEqual({ first: 4, status: "certified" });
  });

  it("a card certified by a file, whose number does not move. Her 5 from before the file lands after it", async () => {
    const page = await aPage();
    page.enter(1, 5);
    const five = page.made();
    expect(await imports(given(FOURS, 2, 7))).toMatchObject({ ok: true });
    expect((await annsRow()).status, "CONTROL: certified by the file").toBe("certified");
    expect(await BY_CODE.save(five)).toMatchObject({ ok: false, said: CERTIFIED_CARD_REFUSAL, certified: "file" });
    const row = await annsRow();
    expect([holes(row).slice(0, 2), row.status]).toEqual([[4, 7], "certified"]);
  });
});

import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CARD_CHANGED_BEFORE_SIGNING, cardChangedDuringImportWords } from "@/lib/domain/card-approval";
import { openPage, pressesOnACard } from "@/lib/domain/page-presses";
import { cardRevision } from "@/lib/domain/pending-card";
import type { SaveFrom } from "@/lib/domain/save-order";
import { completeAnyway } from "./complete-anyway";

/**
 * A CERTIFICATE IS A PRESS ON EVERY HOLE, ON REAL ROWS (the ruling on a signed card, 26 Dec 2026; slice 1). The numbers in the names are
 * the ruling's. The rule and the phone are in `a-certificate-is-a-press-on-every-hole.test`; here, the club's own doors and the row.
 *
 * - What was pressed before the certificate and lands after it changes nothing; what somebody else read before it is asked about.
 * - A certificate is for the card the player was shown. Another one at the club by then is not signed, and the player is told.
 * - Every door that takes a certificate off leaves one line on the club's record, by whoever did it.
 *
 * A row that says KNOWN LIMIT pins what a certified card still lets in, and is wrong for the player: slice 2 refuses it, and turns
 * the row round.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-certificate-is-a-press-on-every-hole.audit.test.ts
 */

/** Another write, made to land just before the app's next write of a card. `ran` proves that it did. */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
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

/** Ann's card and Ben's, as nobody has certified or pressed them; the club's record empty. */
beforeEach(async () => {
  Object.assign(meanwhile, { run: null, ran: 0 });
  await prisma.event.update({ where: { id: eventId }, data: { status: "live", completedAt: null } });
  await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null, cleared: "" } });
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

/** One save of a page, as it was made: it reaches the club when a row says so. `from` missing: a page from before says no order. */
type Save = { cells: Score[]; read: Score[]; from?: SaveFrom };
type Answer = { ok: boolean; said: string; card?: Score[]; writeNo?: number; status?: string };
type Door = { name: string; save: (save: Save) => Promise<Answer>; certify: (shown?: string) => Promise<{ ok: boolean; error?: string; writeNo?: number }> };

/** `saveScorecard` for Ann's card, by whoever is signed in. */
const saveSignedIn = async ({ cells, read, from }: Save): Promise<Answer> => {
  const res = await desk.saveScorecard(stageId, p.ann, cells, undefined, read, from ? { from } : {});
  if (res.ok) return { ok: true, said: "", card: res.stored, writeNo: res.writeNo, status: res.status };
  return { ok: false, said: res.refused ?? res.conflict.words ?? "", card: res.conflict.strokes, writeNo: res.writeNo };
};
const BY_CODE: Door = {
  name: "by round code",
  save: async ({ cells, read, from }) => {
    byCode();
    const res = await play.savePlayCard(cells, { read, ...(from ? { from } : {}) });
    return { ok: res.ok, said: res.error ?? "", card: res.card, writeNo: res.writeNo, status: res.status };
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
const opened = () => prisma.auditLog.findMany({ where: { eventId, action: "card.open" }, select: { actor: true, detail: true } });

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
    told: (writeNo: number | undefined) => presses.answered(undefined, { taken: false, writeNo }),
    revision: () => cardRevision(shown),
    async sends(door: Door["save"]): Promise<Answer> {
      const save = made();
      const answer = await door(save);
      presses.answered(save.from, { taken: answer.ok, writeNo: answer.writeNo });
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

  it("case 9: the desk read the 4 before she certified, and its 5 lands after: not written, and asked again; said again, it goes in and the certificate comes off", async () => {
    const secretary = await aPage();
    secretary.enter(1, 5);
    await certified(door);
    const asked = await secretary.sends(atTheDesk);
    expect({ ok: asked.ok, ...(await stands()) }).toEqual({ ok: false, first: 4, status: "certified" });
    expect(asked.said, "the secretary is told which hole").toMatch(/\b1\b/);
    secretary.again(1);
    expect((await secretary.sends(atTheDesk)).ok).toBe(true);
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

  it("case 16: certified and then flagged as wrong: a late older score changes nothing, the next one goes in, and the card stays flagged", async () => {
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
    expect((await page.sends(door.save)).ok).toBe(true);
    expect(await stands()).toEqual({ first: 6, status: "disputed" });
    expect(await opened(), "nothing certified was taken off").toEqual([]);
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

  it("the next score after certifying is her own: it goes in unasked, and one line on the record says who took whose certificate off", async () => {
    const page = await aPage();
    await certified(door, page);
    // Signed in, the row keeps her address and the record says only that somebody signed in had certified it.
    const signer = door === SIGNED_IN ? "Somebody signed in" : (await annsRow()).certifiedBy;
    page.enter(1, 5);
    expect(await page.sends(door.save)).toMatchObject({ ok: true, status: "entered" });
    expect(await stands()).toEqual({ first: 5, status: "entered" });
    const lines = await opened();
    expect(lines.length).toBe(1);
    expect(lines[0].actor).toBe(`${TAG} ann`);
    expect(lines[0].detail).toContain(`${p.ann}'s Round 1 card changed after it was certified, so it is not certified now. ${signer} had certified it.`);
    // Not certified now: the next hole takes nothing off.
    page.enter(2, 6);
    expect((await page.sends(door.save)).ok).toBe(true);
    expect((await opened()).length).toBe(1);
  });

  it("the same figures again leave the certificate where it is, and nothing on the record", async () => {
    const page = await aPage();
    await certified(door, page);
    page.enter(1, 4);
    expect(await page.sends(door.save)).toMatchObject({ ok: true, status: "certified" });
    expect(await stands()).toEqual({ first: 4, status: "certified" });
    expect(await opened()).toEqual([]);
  });

  it("a page that never heard the certificate's number is asked once about its own next score, and no more", async () => {
    const page = await aPage();
    expect((await door.certify(page.revision())).ok).toBe(true);
    page.enter(1, 5);
    expect((await page.sends(door.save)).ok, "asked").toBe(false);
    expect(await stands()).toEqual({ first: 4, status: "certified" });
    page.again(1);
    expect((await page.sends(door.save)).ok).toBe(true);
    page.enter(2, 6);
    expect((await page.sends(door.save)).ok).toBe(true);
    expect(holes(await annsRow()).slice(0, 2)).toEqual([5, 6]);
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

it("the desk changes a certified card: one line on the record, by the desk, and no address on it", async () => {
  const secretary = await aPage();
  await certified(SIGNED_IN, secretary);
  expect((await annsRow()).certifiedBy, "CONTROL: signed in, the row keeps her address").toBe(email("ann"));
  secretary.enter(1, 5);
  expect((await secretary.sends(atTheDesk)).ok).toBe(true);
  expect(await stands()).toEqual({ first: 5, status: "entered" });
  const lines = await opened();
  expect(lines.map((l) => l.actor)).toEqual([`${TAG} desk`]);
  expect(lines[0].detail).toContain("Somebody signed in had certified it.");
  expect(lines[0].detail, "an address on the record").not.toContain("@");
});

/* ── the card she was shown is the card that is signed ────────────────── */

/** What changes Ann's card between the save that goes before Certify and the signature. */
const CHANGES: { who: string; changes: (card: Save) => Promise<unknown> }[] = [
  { who: "a marker's hole", changes: byAMarker },
  { who: "a correction at the desk", changes: atTheDesk },
  { who: "a file", changes: ({ cells }) => imports(cells) },
];
describe.each([BY_CODE, SIGNED_IN])("between Certify's save and its signature, $name", (door) => {
  it.each(CHANGES)("$who lands: nothing is signed, she is told, and the card she is shown next is signed", async ({ changes }) => {
    const shown = cardRevision(FOURS);
    const seven = given(FOURS, 2, 7);
    await changes({ cells: seven, read: FOURS });
    const before = await annsRow();
    expect(holes(before), "CONTROL: it landed").toEqual(seven);
    expect(await door.certify(shown)).toEqual({ ok: false, error: CARD_CHANGED_BEFORE_SIGNING });
    expect(await annsRow(), "not a column of it moved").toEqual(before);
    expect(await door.certify(cardRevision(seven))).toMatchObject({ ok: true });
    expect(await annsRow()).toMatchObject({ status: "certified", certifiedBy: door === BY_CODE ? `${TAG} ann` : email("ann") });
  });

  it("CONTROL: a page from before does not say which card it showed, and signs as it did", async () => {
    await atTheDesk({ cells: given(FOURS, 2, 7), read: FOURS });
    expect(await door.certify()).toMatchObject({ ok: true });
    expect((await annsRow()).status).toBe("certified");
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
    expect(await door.certify(cardRevision(FOURS))).toEqual({ ok: false, error: CARD_CHANGED_BEFORE_SIGNING });
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    const row = await annsRow();
    expect([holes(row)[1], row.status, row.certifiedBy]).toEqual([7, "entered", ""]);
  });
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

  it("her phone's score lands while the file comes in: her score stands, not certified, and the file says that the card changed", async () => {
    const page = await aPage();
    await certified(SIGNED_IN, page);
    page.enter(1, 5);
    meanwhile.run = async () => {
      expect((await page.sends(SIGNED_IN.save)).ok, "CONTROL: her score goes in").toBe(true);
      asStaff();
    };
    const res = await imports(given(FOURS, 2, 7));
    expect(meanwhile.ran, "CONTROL: it landed in between").toBe(1);
    expect(res.problems).toEqual([cardChangedDuringImportWords(`${TAG} ann`)]);
    expect(await annsRow()).toMatchObject({ strokes: JSON.stringify(given(FOURS, 1, 5)), status: "entered", certifiedBy: "" });
  });
});

/* ── what a certified card still lets in, until slice 2 ───────────────── */

describe("a score that is over a certified card, and should not be", () => {
  it("KNOWN LIMIT a: a page from before says no order. Its 5, pressed before she certified, lands after: it is written, and the certificate comes off", async () => {
    await certified(SIGNED_IN);
    expect((await BY_CODE.save({ cells: given(FOURS, 1, 5), read: FOURS })).ok).toBe(true);
    expect(await stands()).toEqual({ first: 5, status: "entered" });
    expect((await opened()).length, "and it is on the record").toBe(1);
  });

  it("KNOWN LIMIT b: a card certified before this holds no press for it. A 5 from a second page that read it before that lands after: it is written, and the certificate comes off", async () => {
    const second = await aPage();
    second.enter(1, 5);
    await prisma.scorecard.updateMany({ where: { stageId, playerId: p.ann }, data: { status: "certified", certifiedBy: `${TAG} ann`, certifiedAt: new Date() } });
    expect((await second.sends(BY_CODE.save)).ok).toBe(true);
    expect(await stands()).toEqual({ first: 5, status: "entered" });
  });

  it("KNOWN LIMIT c: a card certified by a file, whose number does not move. Her 5 from before the file lands after it: it is written, and the certificate comes off", async () => {
    const page = await aPage();
    page.enter(1, 5);
    const five = page.made();
    expect(await imports(given(FOURS, 2, 7))).toMatchObject({ ok: true });
    expect((await annsRow()).status, "CONTROL: certified by the file").toBe("certified");
    expect((await BY_CODE.save(five)).ok).toBe(true);
    const row = await annsRow();
    expect([holes(row).slice(0, 2), row.status]).toEqual([[5, 7], "entered"]);
  });
});

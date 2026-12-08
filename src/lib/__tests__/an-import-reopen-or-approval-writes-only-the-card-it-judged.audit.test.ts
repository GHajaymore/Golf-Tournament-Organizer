import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * AN IMPORT, A REOPEN OR AN APPROVAL WRITES ONLY THE CARD IT JUDGED (FA4c, 8 Dec 2026; QA gate on #1581).
 *
 * FA4 (#1574) and FA4b (#1581) made a save, a signature, a flag and both approvals conditional on the card they read.
 * QA's gate listed what was still unconditional, and the window FA4b left open:
 *
 * - (a) `importScores` read the round's cards once, worked each new status out from that read (`before`), and then
 *   UPSERTED by player alone. A card that moved in between — an approval above all — had its strokes replaced and its
 *   status set from the stale read: an approved card came out "certified", off the board, from a file.
 * - (b) `reopenScorecard` read the card and wrote "entered" by id alone, so a dispute raised in between was erased.
 * - (c) `approveScorecard` ("Approve anyway") approved the card as read AT THE PRESS. A save or a flag landing between
 *   the page drawing and the press was approved unseen. The screen now sends the card it SHOWED (`ShownCard`).
 * - (d) `approveRound`: a card judged clean that changed before its approval was written and is still clean was
 *   neither approved nor an exception — missing from every number the screen said. It is named now (`changed`).
 *
 * The gap is made, not hoped for, as in FA4 and FA4b's audits: the app's client is wrapped so that the moment the write
 * has made its READ, a second client changes the row, and only then is the read handed back.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-import-reopen-or-approval-writes-only-the-card-it-judged.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-audit-fa4c-import-reopen-approve";
const EMAIL = `${TAG}.sec@example.invalid`;
const session = { email: EMAIL, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/**
 * THE GAP. `on` names the read it follows: "import" is `importScores`' read of the round (`{ playerId, status, strokes }`,
 * no id), "reopen" is `reopenScorecard`'s `{ id, status }`, "round" is `approveRound`'s `{ id, playerId, strokes, status }`.
 */
const gap: { on: "import" | "reopen" | "round" | null; run: null | (() => Promise<void>); fired: number } = { on: null, run: null, fired: 0 };
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const real = new Client();
  const through = (target: object, key: string | symbol) => {
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  };
  const scorecard = new Proxy(real.scorecard, {
    get(target, key) {
      if (key !== "findFirst" && key !== "findMany") return through(target, key);
      return async (args: { select?: Record<string, boolean> }) => {
        const row = await (key === "findFirst" ? target.findFirst(args as never) : target.findMany(args as never));
        const s = args?.select;
        const isImportRead = key === "findMany" && !!s?.playerId && !!s?.status && !!s?.strokes && !s?.id;
        const isReopenRead = key === "findFirst" && !!s?.id && !!s?.status && !s?.strokes;
        const isRoundRead = key === "findMany" && !!s?.id && !!s?.playerId && !!s?.strokes && !!s?.status;
        const wanted = gap.on === "import" ? isImportRead : gap.on === "reopen" ? isReopenRead : gap.on === "round" ? isRoundRead : false;
        if (gap.run && wanted && gap.fired === 0) {
          gap.fired++;
          await gap.run();
        }
        return row;
      };
    },
  });
  const client = new Proxy(real, {
    get(target, key) {
      return key === "scorecard" ? scorecard : through(target, key);
    },
  });
  return { prisma: client };
});

const { importScores, reopenScorecard, approveScorecard, approveRound } = await import("@/app/actions/tournament");
const { shownCard, strokesAsShown } = await import("@/lib/domain/card-approval");

const FOURS = new Array(18).fill(4) as number[];
const FIVE_ON_FOUR = FOURS.map((v, i) => (i === 3 ? 5 : v));
const SIXES = new Array(18).fill(6) as number[];
const COMMITTEE = `${TAG} committee`;
const NAMES = ["ann", "bob", "cat", "dan"] as const;

let eventId = "";
let stageId = "";
const ids: Record<(typeof NAMES)[number], string> = { ann: "", bob: "", cat: "", dan: "" };

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} day`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during",
      customPars: JSON.stringify(FOURS), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  stageId = (
    await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })
  ).id;
  for (const [i, n] of NAMES.entries()) {
    ids[n] = (
      await prisma.player.create({
        data: { eventId, name: `${TAG} ${n}`, email: `${TAG}.${n}@example.invalid`, handicap: 0, seed: i + 1, status: "confirmed" },
      })
    ).id;
  }
}, 120_000);

afterEach(() => {
  gap.on = null;
  gap.run = null;
  gap.fired = 0;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const row = (who: (typeof NAMES)[number]) => prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId: ids[who] } });

/** Every card in the round: FOURS at `status`, signed when "certified". */
async function givenCards(status: "entered" | "certified") {
  await prisma.scorecard.deleteMany({ where: { stageId } });
  for (const n of NAMES) {
    await prisma.scorecard.create({
      data: {
        eventId, stageId, playerId: ids[n], strokes: JSON.stringify(FOURS), status,
        ...(status === "certified" ? { certifiedBy: `${TAG} ${n}`, certifiedAt: new Date() } : {}),
      },
    });
  }
}

/** Somebody else changes one card in the gap, through a client of its own. */
function inTheGap(on: "import" | "reopen" | "round", who: (typeof NAMES)[number], data: Record<string, unknown>) {
  gap.on = on;
  gap.run = async () => {
    await prisma.scorecard.updateMany({ where: { stageId, playerId: ids[who] }, data });
  };
}
const approvedByCommittee = () => ({ status: "approved", approvedBy: COMMITTEE, approvedAt: new Date() });

describe("(a) a file of cards (importScores) with a card moving between the import's read and its write", () => {
  it("CONTROL: nothing moves, so every finished card comes in returned", async () => {
    await givenCards("entered");
    const res = await importScores(stageId, "strokes", NAMES.map((n) => ({ playerId: ids[n], strokes: SIXES })));
    expect(res.ok).toBe(true);
    expect(res.written).toBe(4);
    for (const n of NAMES) {
      const card = await row(n);
      expect(card.strokes, n).toBe(JSON.stringify(SIXES));
      expect(card.status, n).toBe("certified");
    }
  });

  it("an APPROVAL landing in between is not written over: the card is skipped and named", async () => {
    await givenCards("entered");
    inTheGap("import", "ann", approvedByCommittee());
    const res = await importScores(stageId, "strokes", NAMES.map((n) => ({ playerId: ids[n], strokes: SIXES })));
    expect(gap.fired, "the gap was made").toBe(1);
    expect(res.written, "the three that did not move").toBe(3);
    expect(res.problems ?? []).toContainEqual(expect.stringMatching(new RegExp(`${TAG} ann's card changed while the file was being imported`)));
    const card = await row("ann");
    expect(card.status, "the committee's approval stands").toBe("approved");
    expect(card.approvedBy).toBe(COMMITTEE);
    expect(card.strokes, "its strokes were not replaced").toBe(JSON.stringify(FOURS));
    expect((await row("bob")).strokes).toBe(JSON.stringify(SIXES));
  });

  it("a player's SAVE landing in between is not written over either", async () => {
    await givenCards("entered");
    inTheGap("import", "bob", { strokes: JSON.stringify(FIVE_ON_FOUR) });
    const res = await importScores(stageId, "strokes", NAMES.map((n) => ({ playerId: ids[n], strokes: SIXES })));
    expect(gap.fired).toBe(1);
    expect(res.written).toBe(3);
    expect((await row("bob")).strokes, "the save that landed stands").toBe(JSON.stringify(FIVE_ON_FOUR));
  });

  it("a FIRST card made by somebody else in between is not written over", async () => {
    await givenCards("entered");
    await prisma.scorecard.deleteMany({ where: { stageId, playerId: ids.cat } });
    gap.on = "import";
    gap.run = async () => {
      await prisma.scorecard.create({ data: { eventId, stageId, playerId: ids.cat, strokes: JSON.stringify(FIVE_ON_FOUR) } });
    };
    const res = await importScores(stageId, "strokes", NAMES.map((n) => ({ playerId: ids[n], strokes: SIXES })));
    expect(gap.fired).toBe(1);
    expect(res.written).toBe(3);
    expect(res.problems ?? []).toContainEqual(expect.stringMatching(/cat's card changed while the file was being imported/));
    expect((await row("cat")).strokes).toBe(JSON.stringify(FIVE_ON_FOUR));
  });
});

describe("(b) a reopen (reopenScorecard) with the card moving between its read and its write", () => {
  it("CONTROL: nothing moves, so an approved card goes back to be corrected", async () => {
    await givenCards("certified");
    await prisma.scorecard.updateMany({ where: { stageId, playerId: ids.ann }, data: approvedByCommittee() });
    expect((await reopenScorecard(stageId, ids.ann)).ok).toBe(true);
    expect((await row("ann")).status).toBe("entered");
  });

  it("a DISPUTE raised in between is not erased; the organizer is told to look again", async () => {
    await givenCards("certified");
    inTheGap("reopen", "ann", { status: "disputed" });
    const res = await reopenScorecard(stageId, ids.ann);
    expect(gap.fired, "the gap was made").toBe(1);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/changed while you were reopening it, so nothing was changed/);
    expect((await row("ann")).status, "the dispute stands").toBe("disputed");
  });
});

describe("(c) Approve anyway (approveScorecard) on a card that changed after the screen showed it", () => {
  const shownNow = async (who: (typeof NAMES)[number]) => {
    const card = await row(who);
    return shownCard(strokesAsShown(card.strokes), card.status);
  };

  it("CONTROL: the card is as shown, so it is approved in this secretary's name", async () => {
    await givenCards("entered");
    const res = await approveScorecard(stageId, ids.ann, await shownNow("ann"));
    expect(res.ok, res.error).toBe(true);
    const card = await row("ann");
    expect(card.status).toBe("approved");
    expect(card.approvedBy).toBe(EMAIL);
  });

  it("NEW STROKES saved after the screen showed the card are not approved; the refusal says the card as it is now", async () => {
    await givenCards("entered");
    const shown = await shownNow("bob");
    await prisma.scorecard.updateMany({ where: { stageId, playerId: ids.bob }, data: { strokes: JSON.stringify(FIVE_ON_FOUR) } });
    const res = await approveScorecard(stageId, ids.bob, shown);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/changed after your screen showed it, so it was not approved/);
    expect(res.error, "the new strokes are said").toContain(`It now reads ${FIVE_ON_FOUR.join(" ")} (total 73), not certified yet.`);
    const card = await row("bob");
    expect(card.status, "nothing approved unseen").toBe("entered");
    expect(card.approvedBy).toBe("");
    // The card the refusal said is the one the next press approves.
    expect(res.now).toEqual(await shownNow("bob"));
    expect((await approveScorecard(stageId, ids.bob, res.now)).ok).toBe(true);
    expect((await row("bob")).status).toBe("approved");
  });

  it("a FLAG raised after the screen showed the card is not approved unseen", async () => {
    await givenCards("entered");
    const shown = await shownNow("cat");
    await prisma.scorecard.updateMany({ where: { stageId, playerId: ids.cat }, data: { status: "disputed" } });
    const res = await approveScorecard(stageId, ids.cat, shown);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/, disputed\. Look at it again/);
    expect((await row("cat")).status).toBe("disputed");
  });

  it("a card that is not a card is refused, never read as no card", async () => {
    await givenCards("entered");
    const res = await approveScorecard(stageId, ids.dan, { revision: 7, status: null } as never);
    expect(res.ok).toBe(false);
    expect((await row("dan")).status).toBe("entered");
  });
});

describe("(d) Approve N clean cards (approveRound) with a card that moved and is still clean", () => {
  it("CONTROL: nothing moves, so nothing is said as changed", async () => {
    await givenCards("certified");
    const res = await approveRound(stageId);
    expect(res.approved).toBe(4);
    expect(res.changed).toEqual([]);
  });

  it("counts as still needing attention only the cards waiting on a decision, never one approved earlier", async () => {
    await givenCards("certified");
    await prisma.scorecard.updateMany({ where: { stageId, playerId: ids.ann }, data: approvedByCommittee() });
    await prisma.scorecard.updateMany({ where: { stageId, playerId: ids.bob }, data: { status: "disputed" } });
    const res = await approveRound(stageId);
    expect(res.approved, "cat and dan").toBe(2);
    expect(res.exceptions.length, "CONTROL: the approved card and the dispute are both exceptions").toBe(2);
    expect(res.attention, "only the dispute is still waiting on the committee").toBe(1);
  });

  it("is named in what the press reports, not left out of every count", async () => {
    await givenCards("certified");
    // A new signature on the same numbers: still clean, but not the card judged.
    inTheGap("round", "dan", { certifiedBy: `${TAG} dan again`, certifiedAt: new Date(), strokes: JSON.stringify(FIVE_ON_FOUR) });
    const res = await approveRound(stageId);
    expect(gap.fired, "the gap was made").toBe(1);
    expect(res.approved, "the three that did not move").toBe(3);
    expect(res.exceptions.map((e) => e.playerId)).not.toContain(ids.dan);
    expect(res.changed).toEqual([{ playerId: ids.dan, playerName: `${TAG} dan` }]);
    expect((await row("dan")).status, "not approved by a press that judged other numbers").toBe("certified");
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A SIGNATURE, OR A ROUND'S "APPROVE ALL CLEAN", NEVER WRITES OVER A CHANGE THAT LANDED AFTER ITS READ (FA4b, 8 Dec).
 *
 * FA4 (#1574) made `writeScorecard` conditional on the status it read. Two more writes trusted a read the same way:
 *
 * - `certifyCard` (every door that signs a stroke card) checked the lock on a read and then updated by id alone, so a
 *   committee approval landing in between was written over: "approved" became "certified" and the card left the
 *   results with `approvedBy` still on it.
 * - `disputeScorecard` did the same: an approval landing in between became "disputed", taking an accepted card out of
 *   the results through a door that may not reach past an approval.
 * - `approveScorecard` (one card, "Approve anyway") read the id alone and approved whatever the card had become: a
 *   dispute or new numbers landing in between were accepted unseen, and another person's approval re-stamped.
 * - `approveRound` judged the round's cards with `reviewCards` on a read and approved the clean ones by id alone, so a
 *   card disputed, edited or approved by someone else in between was approved as it is NOW: a dispute swept into the
 *   results, numbers nobody signed accepted, another person's approval re-stamped with this one's name.
 *
 * The gap is made, not hoped for, as in FA4's audit: the app's database client is wrapped so that the moment the write
 * has made its READ, a second client changes the row, and only then is the read handed back.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-signature-or-round-approval-mid-change-writes-nothing-over.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-audit-fa4b-sign-approve-race";
const EMAIL = `${TAG}.sec@example.invalid`;
const session = { email: EMAIL, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({
  getPlaySession: async () => play,
  createPlaySession: async () => {},
  destroyPlaySession: async () => {},
}));

/**
 * THE GAP. `on` names the read it follows: "sign" is `certifyCard`'s `{ id, status }` (no strokes), "round" is
 * `approveRound`'s `{ id, playerId, strokes, status }` of the whole round.
 */
const gap: { on: "sign" | "one" | "round" | null; run: null | (() => Promise<void>); times: number; fired: number } = {
  on: null,
  run: null,
  times: 0,
  fired: 0,
};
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
        const read = key === "findFirst" ? target.findFirst(args as never) : target.findMany(args as never);
        const row = await read;
        const s = args?.select;
        const isSignRead = key === "findFirst" && !!s?.id && !!s?.status && !s?.strokes;
        const isOneRead = key === "findFirst" && !!s?.id && !!s?.status && !!s?.strokes && !s?.playerId;
        const isRoundRead = key === "findMany" && !!s?.id && !!s?.playerId && !!s?.strokes && !!s?.status;
        const wanted = gap.on === "sign" ? isSignRead : gap.on === "one" ? isOneRead : gap.on === "round" ? isRoundRead : false;
        if (gap.run && wanted && gap.fired < gap.times) {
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

const { certifyCard } = await import("@/lib/services/scorecard-write");
const { certifyPlayCard, disputePlayCard } = await import("@/app/actions/play");
const { approveRound, approveScorecard, disputeScorecard } = await import("@/app/actions/tournament");
const { LOCKED_CARD_REFUSAL } = await import("@/lib/domain/card-approval");

const FOURS = JSON.stringify(new Array(18).fill(4));
const FIVE_ON_FOUR = JSON.stringify(new Array(18).fill(4).map((v, i) => (i === 3 ? 5 : v)));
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
      playerAccess: "code",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  stageId = (
    await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })
  ).id;
  const group = await prisma.group.create({ data: { eventId, name: "A", position: 0 } });
  for (const [i, n] of NAMES.entries()) {
    ids[n] = (
      await prisma.player.create({
        data: { eventId, groupId: group.id, name: `${TAG} ${n}`, email: `${TAG}.${n}@example.invalid`, handicap: 0, seed: i + 1, status: "confirmed" },
      })
    ).id;
  }
}, 120_000);

afterEach(() => {
  gap.on = null;
  gap.run = null;
  gap.times = 0;
  gap.fired = 0;
  play = null;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const row = (who: (typeof NAMES)[number]) => prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId: ids[who] } });

/** Every card in the round as given: the whole round of FOURS, at `status`, signed when "certified". */
async function givenCards(status: "entered" | "certified") {
  await prisma.scorecard.deleteMany({ where: { stageId } });
  for (const n of NAMES) {
    await prisma.scorecard.create({
      data: {
        eventId, stageId, playerId: ids[n], strokes: FOURS, status,
        ...(status === "certified" ? { certifiedBy: `${TAG} ${n}`, certifiedAt: new Date() } : {}),
      },
    });
  }
}

/** Somebody else changes one card in the gap, through a client of its own. */
function inTheGap(on: "sign" | "one" | "round", who: (typeof NAMES)[number], data: Record<string, unknown>, times = 1) {
  gap.on = on;
  gap.times = times;
  gap.run = async () => {
    await prisma.scorecard.updateMany({ where: { stageId, playerId: ids[who] }, data });
  };
}
const approvedByCommittee = () => ({ status: "approved", approvedBy: COMMITTEE, approvedAt: new Date() });

describe("a signature (certifyCard) with an approval landing between its lock check and its write", () => {
  it("CONTROL: nobody approves in between, so the card is signed", async () => {
    await givenCards("entered");
    await certifyCard({ eventId, stageId, playerId: ids.ann, by: `${TAG} ann` });
    const card = await row("ann");
    expect(card.status).toBe("certified");
    expect(card.certifiedBy).toBe(`${TAG} ann`);
  });

  it("is refused in the locked-card words, and the approval stands", async () => {
    await givenCards("entered");
    inTheGap("sign", "ann", approvedByCommittee());
    await expect(certifyCard({ eventId, stageId, playerId: ids.ann, by: `${TAG} ann` })).rejects.toThrow(LOCKED_CARD_REFUSAL);
    expect(gap.fired, "the gap was made").toBe(1);
    const card = await row("ann");
    expect(card.status, "the committee's approval survives the signature").toBe("approved");
    expect(card.approvedBy).toBe(COMMITTEE);
    expect(card.certifiedBy, "nothing was signed over it").toBe("");
  });

  it("a player signing on the round code is refused in those words, and the approval stands", async () => {
    await givenCards("entered");
    play = { eventId, stageId, playerId: ids.ann, playerName: `${TAG} ann`, roundLabel: "Round 1" };
    inTheGap("sign", "ann", approvedByCommittee());
    const res = await certifyPlayCard();
    expect(res.ok).toBe(false);
    expect(res.ok ? "" : res.error).toBe(LOCKED_CARD_REFUSAL);
    expect(gap.fired).toBe(1);
    const card = await row("ann");
    expect(card.status).toBe("approved");
    expect(card.approvedBy).toBe(COMMITTEE);
    expect(card.certifiedBy).toBe("");
  });

  it("a card whose status keeps moving is refused after a bounded number of tries, never looped on", async () => {
    await givenCards("entered");
    gap.on = "sign";
    gap.times = 99;
    gap.run = async () => {
      const now = await row("ann");
      await prisma.scorecard.updateMany({
        where: { stageId, playerId: ids.ann },
        data: { status: now.status === "entered" ? "disputed" : "entered" },
      });
    };
    await expect(certifyCard({ eventId, stageId, playerId: ids.ann, by: `${TAG} ann` })).rejects.toThrow(
      /changed elsewhere while you were signing/,
    );
    expect(gap.fired, "three reads, three misses").toBe(3);
    expect((await row("ann")).certifiedBy, "nothing was signed").toBe("");
  });
});

describe("approve all clean (approveRound) with a card changing between the judging read and the approval", () => {
  it("CONTROL: nothing moves, so every clean card is approved in this secretary's name", async () => {
    await givenCards("certified");
    const res = await approveRound(stageId);
    expect(res.ok).toBe(true);
    expect(res.approved).toBe(4);
    for (const n of NAMES) {
      const card = await row(n);
      expect(card.status, n).toBe("approved");
      expect(card.approvedBy, n).toBe(EMAIL);
    }
  });

  it("a DISPUTE landing in between is not swept into the results; it is said as an exception", async () => {
    await givenCards("certified");
    inTheGap("round", "ann", { status: "disputed" });
    const res = await approveRound(stageId);
    expect(gap.fired, "the gap was made").toBe(1);
    expect(res.approved, "the three that did not move").toBe(3);
    expect(res.exceptions.map((e) => [e.playerId, e.reason])).toContainEqual([ids.ann, "disputed"]);
    const card = await row("ann");
    expect(card.status, "the dispute stands").toBe("disputed");
    expect(card.approvedBy, "nobody's approval is on it").toBe("");
    for (const n of ["bob", "cat", "dan"] as const) expect((await row(n)).status, n).toBe("approved");
  });

  it("NEW NUMBERS landing in between are not accepted unsigned; the card is said as not certified", async () => {
    await givenCards("certified");
    // A save of new strokes retracts the signature (statusAfterEdit): what the committee judged is no longer the card.
    inTheGap("round", "bob", { strokes: FIVE_ON_FOUR, status: "entered", certifiedBy: "", certifiedAt: null });
    const res = await approveRound(stageId);
    expect(gap.fired).toBe(1);
    expect(res.approved).toBe(3);
    expect(res.exceptions.map((e) => [e.playerId, e.reason])).toContainEqual([ids.bob, "not-certified"]);
    const card = await row("bob");
    expect(card.status, "the unsigned numbers are not a result").toBe("entered");
    expect(card.strokes).toBe(FIVE_ON_FOUR);
    expect(card.approvedBy).toBe("");
  });

  it("an APPROVAL given by someone else in between keeps its own name, not this press's", async () => {
    await givenCards("certified");
    inTheGap("round", "cat", approvedByCommittee());
    const res = await approveRound(stageId);
    expect(gap.fired).toBe(1);
    expect(res.approved, "this press approved the three it was first to").toBe(3);
    expect(res.exceptions.map((e) => [e.playerId, e.reason])).toContainEqual([ids.cat, "already-approved"]);
    const card = await row("cat");
    expect(card.status).toBe("approved");
    expect(card.approvedBy, "who signed it off survives").toBe(COMMITTEE);
  });
});

describe("a flag (disputeScorecard) with an approval landing between its lock check and its write", () => {
  it("CONTROL: nobody approves in between, so the card is flagged", async () => {
    await givenCards("entered");
    expect((await disputeScorecard(stageId, ids.ann)).ok).toBe(true);
    expect((await row("ann")).status).toBe("disputed");
  });

  it("is refused in the locked-card words, and the approval stands", async () => {
    await givenCards("entered");
    inTheGap("sign", "ann", approvedByCommittee());
    await expect(disputeScorecard(stageId, ids.ann)).rejects.toThrow(LOCKED_CARD_REFUSAL);
    expect(gap.fired, "the gap was made").toBe(1);
    const card = await row("ann");
    expect(card.status, "an accepted card stays in the results").toBe("approved");
    expect(card.approvedBy).toBe(COMMITTEE);
  });
});

/**
 * THE PHONE'S DOOR (QA gate on #1581, condition 1): `disputePlayCard`, a player's "My card is wrong" on the round code,
 * read the lock and then wrote by `{ id, eventId }` alone — the same defect as `disputeScorecard`, at the end of a round
 * where a player and the committee are likeliest to press at once. It is open only on a round with the end-of-round
 * check, so each case turns the check on and puts it back.
 */
describe("a player's flag on the round code (disputePlayCard) with an approval landing between its lock check and its write", () => {
  async function withEndCheck(run: () => Promise<void>) {
    await prisma.stage.update({ where: { id: stageId }, data: { endCheck: "on" } });
    try {
      play = { eventId, stageId, playerId: ids.dan, playerName: `${TAG} dan`, roundLabel: "Round 1" };
      await run();
    } finally {
      await prisma.stage.update({ where: { id: stageId }, data: { endCheck: "off" } });
    }
  }

  it("CONTROL: nobody approves in between, so the card is flagged", async () => {
    await givenCards("certified");
    await withEndCheck(async () => {
      const res = await disputePlayCard();
      expect(res.ok, res.ok ? "" : res.error).toBe(true);
      expect((await row("dan")).status).toBe("disputed");
    });
  });

  it("is refused in the locked-card words, and the approval stands", async () => {
    await givenCards("certified");
    await withEndCheck(async () => {
      inTheGap("sign", "dan", approvedByCommittee());
      const res = await disputePlayCard();
      expect(gap.fired, "the gap was made").toBe(1);
      expect(res.ok).toBe(false);
      expect(res.ok ? "" : res.error).toBe(LOCKED_CARD_REFUSAL);
      const card = await row("dan");
      expect(card.status, "an accepted card stays in the results").toBe("approved");
      expect(card.approvedBy).toBe(COMMITTEE);
    });
  });

  it("a card whose status keeps moving is refused in plain words after a bounded number of tries", async () => {
    await givenCards("certified");
    await withEndCheck(async () => {
      gap.on = "sign";
      gap.times = 99;
      gap.run = async () => {
        const now = await row("dan");
        await prisma.scorecard.updateMany({
          where: { stageId, playerId: ids.dan },
          data: { status: now.status === "certified" ? "entered" : "certified" },
        });
      };
      const res = await disputePlayCard();
      expect(res.ok).toBe(false);
      expect(res.ok ? "" : res.error).toMatch(/changed elsewhere while you were flagging it\. Nothing was overwritten\./);
      expect(gap.fired, "three reads, three misses").toBe(3);
      expect((await row("dan")).status, "nothing was flagged").not.toBe("disputed");
    });
  });
});

describe("one card's approval (approveScorecard) with the card changing between its read and its write", () => {
  it("CONTROL: nothing moves, so the card is approved anyway in this secretary's name", async () => {
    await givenCards("entered");
    expect((await approveScorecard(stageId, ids.ann)).ok).toBe(true);
    const card = await row("ann");
    expect(card.status).toBe("approved");
    expect(card.approvedBy).toBe(EMAIL);
  });

  it("a DISPUTE landing in between is not approved unseen; the committee is told to look again", async () => {
    await givenCards("entered");
    inTheGap("one", "ann", { status: "disputed" });
    const res = await approveScorecard(stageId, ids.ann);
    expect(gap.fired, "the gap was made").toBe(1);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/changed while you were approving it/);
    const card = await row("ann");
    expect(card.status, "the dispute stands").toBe("disputed");
    expect(card.approvedBy).toBe("");
  });

  it("NEW NUMBERS landing in between are not approved unseen", async () => {
    await givenCards("entered");
    inTheGap("one", "ann", { strokes: FIVE_ON_FOUR });
    const res = await approveScorecard(stageId, ids.ann);
    expect(gap.fired).toBe(1);
    expect(res.ok).toBe(false);
    const card = await row("ann");
    expect(card.status).toBe("entered");
    expect(card.approvedBy).toBe("");
  });

  it("an APPROVAL given by someone else in between keeps its own name", async () => {
    await givenCards("entered");
    inTheGap("one", "ann", approvedByCommittee());
    const res = await approveScorecard(stageId, ids.ann);
    expect(gap.fired).toBe(1);
    expect(res.ok, "the card is approved, which is what was pressed for").toBe(true);
    expect((await row("ann")).approvedBy, "who signed it off survives").toBe(COMMITTEE);
  });
});

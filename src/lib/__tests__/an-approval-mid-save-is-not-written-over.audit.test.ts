import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * AN APPROVAL THAT LANDS WHILE A CARD IS BEING SAVED IS NOT WRITTEN OVER (FA4, the foundation accuracy sweep, 8 Dec).
 *
 * `writeScorecard` checks the lock (an approved card is the committee's) on a READ, then writes. The write did not ask
 * again: the plain path was an upsert keyed on (stage, player), and the compare-and-swap matched the strokes only. So a
 * committee approval landing between the read and the write was written over — new strokes under `approvedBy`, and the
 * status reset from the stale read. A slow phone resending a queued card at the end of a round is the ordinary way in.
 *
 * The gap is made, not hoped for: the app's database client is wrapped so that the moment `writeScorecard` has READ the
 * card (its `{ id, status, strokes }` read), a second client writes the committee's approval to the row, and only then
 * is the read handed back. The write that follows is working from a status that is no longer true. Each door that
 * writes a stroke card is walked: the console's whole card, the console's read-card save, and a player's phone on the
 * round code. Then the case that must still SAVE: a signature (not an approval) landing in the gap.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-approval-mid-save-is-not-written-over.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-audit-fa4-approval-race";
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
 * THE GAP. Run once (or `times` times) right after the app has read a card's `{ id, status, strokes }` — the read
 * `writeScorecard` decides the lock on — and before that read is handed back to it.
 */
const gap: { run: null | (() => Promise<void>); times: number; fired: number } = { run: null, times: 0, fired: 0 };
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const real = new Client();
  // Everything but the one read goes straight to the real client, bound to it.
  const through = (target: object, key: string | symbol) => {
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  };
  const scorecard = new Proxy(real.scorecard, {
    get(target, key) {
      if (key !== "findFirst") return through(target, key);
      return async (args: { select?: Record<string, boolean> }) => {
        const row = await target.findFirst(args as Parameters<typeof target.findFirst>[0]);
        const s = args?.select;
        if (gap.run && gap.fired < gap.times && s?.id && s?.status && s?.strokes) {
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

const { writeScorecard } = await import("@/lib/services/scorecard-write");
const { savePlayCard } = await import("@/app/actions/play");
const { LOCKED_CARD_REFUSAL } = await import("@/lib/domain/card-approval");
const { DEFAULT_SETTINGS } = await import("@/lib/tournament-settings");

type Card = (number | null)[];
const FOURS: Card = new Array(18).fill(4);
const withHole = (card: Card, index: number, value: number | null): Card => card.map((v, i) => (i === index ? value : v));
const COMMITTEE = `${TAG} committee`;

let eventId = "";
let stageId = "";
let ann = "";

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
  ann = (
    await prisma.player.create({
      data: { eventId, groupId: group.id, name: `${TAG} ann`, email: `${TAG}.ann@example.invalid`, handicap: 0, seed: 1, status: "confirmed" },
    })
  ).id;
}, 120_000);

afterEach(() => {
  gap.run = null;
  gap.times = 0;
  gap.fired = 0;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** Ann's card as the row holds it: FOURS, signed by her ("certified"), nobody's approval yet. */
async function givenSignedCard() {
  await prisma.scorecard.deleteMany({ where: { stageId, playerId: ann } });
  await prisma.scorecard.create({
    data: { eventId, stageId, playerId: ann, strokes: JSON.stringify(FOURS), status: "certified", certifiedBy: `${TAG} ann`, certifiedAt: new Date() },
  });
}
const row = () => prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId: ann } });

/** The committee approves Ann's card in the gap, through a client of its own. */
function committeeApprovesInTheGap() {
  gap.times = 1;
  gap.run = async () => {
    await prisma.scorecard.updateMany({
      where: { stageId, playerId: ann },
      data: { status: "approved", approvedBy: COMMITTEE, approvedAt: new Date() },
    });
  };
}

async function expectApprovalStands() {
  const card = await row();
  expect(card.status, "the committee's approval survives the save").toBe("approved");
  expect(card.approvedBy, "and says who gave it").toBe(COMMITTEE);
  expect(JSON.parse(card.strokes), "the approved numbers are the ones on the card").toEqual(FOURS);
  expect(card.certifiedBy, "the player's signature is not blanked").toBe(`${TAG} ann`);
}

describe("an approval landing between the lock check and the write", () => {
  it("CONTROL: nobody approves in between, so the console's save lands", async () => {
    await givenSignedCard();
    const res = await writeScorecard({ eventId, stageId, playerId: ann, strokes: withHole(FOURS, 3, 5), settings: DEFAULT_SETTINGS, role: "admin" });
    expect(res.ok).toBe(true);
    expect(JSON.parse((await row()).strokes)[3]).toBe(5);
  });

  it("the console's whole-card save is refused in the locked-card words, and the approval stands", async () => {
    await givenSignedCard();
    committeeApprovesInTheGap();
    await expect(
      writeScorecard({ eventId, stageId, playerId: ann, strokes: withHole(FOURS, 3, 5), settings: DEFAULT_SETTINGS, role: "admin" }),
    ).rejects.toThrow(LOCKED_CARD_REFUSAL);
    expect(gap.fired, "the gap was made").toBe(1);
    await expectApprovalStands();
  });

  it("a save that says what it READ (compare-and-swap) is refused the same way, and the approval stands", async () => {
    await givenSignedCard();
    committeeApprovesInTheGap();
    await expect(
      writeScorecard({
        eventId, stageId, playerId: ann, strokes: withHole(FOURS, 3, 5), settings: DEFAULT_SETTINGS, role: "admin", readCard: FOURS,
      }),
    ).rejects.toThrow(LOCKED_CARD_REFUSAL);
    expect(gap.fired).toBe(1);
    await expectApprovalStands();
  });

  it("a player's phone resending on the round code is refused in those words, and the approval stands", async () => {
    await givenSignedCard();
    play = { eventId, stageId, playerId: ann, playerName: `${TAG} ann`, roundLabel: "Round 1" };
    committeeApprovesInTheGap();
    const res = await savePlayCard(withHole(FOURS, 3, 5), { read: FOURS });
    // A refusal, said: the phone's queue keeps the holes on the device when the server refuses (`usePendingCard`).
    expect(res.ok).toBe(false);
    expect(res.error).toBe(LOCKED_CARD_REFUSAL);
    expect(gap.fired).toBe(1);
    await expectApprovalStands();
  });

  it("a SIGNATURE landing in the gap is not an approval: the save lands from a fresh read and retracts it", async () => {
    // The card read is unsigned; the player signs in the gap; the console's new numbers then land. A save that worked
    // from the stale "entered" kept the signature on numbers its player never saw.
    await prisma.scorecard.deleteMany({ where: { stageId, playerId: ann } });
    await prisma.scorecard.create({ data: { eventId, stageId, playerId: ann, strokes: JSON.stringify(FOURS), status: "entered" } });
    gap.times = 1;
    gap.run = async () => {
      await prisma.scorecard.updateMany({
        where: { stageId, playerId: ann },
        data: { status: "certified", certifiedBy: `${TAG} ann`, certifiedAt: new Date() },
      });
    };
    const res = await writeScorecard({ eventId, stageId, playerId: ann, strokes: withHole(FOURS, 3, 5), settings: DEFAULT_SETTINGS, role: "admin" });
    expect(res.ok, "a signature does not lock the card").toBe(true);
    if (res.ok) expect(res.status).toBe("entered");
    const card = await row();
    expect(JSON.parse(card.strokes)[3]).toBe(5);
    expect(card.status, "new numbers retract the signature given for the old ones").toBe("entered");
    expect(card.certifiedBy).toBe("");
  });

  it("a card whose status keeps moving is refused after a bounded number of tries, never looped on", async () => {
    await prisma.scorecard.deleteMany({ where: { stageId, playerId: ann } });
    await prisma.scorecard.create({ data: { eventId, stageId, playerId: ann, strokes: JSON.stringify(FOURS), status: "entered" } });
    gap.times = 99;
    gap.run = async () => {
      const now = await row();
      await prisma.scorecard.updateMany({
        where: { stageId, playerId: ann },
        data: { status: now.status === "entered" ? "disputed" : "entered" },
      });
    };
    await expect(
      writeScorecard({ eventId, stageId, playerId: ann, strokes: withHole(FOURS, 3, 5), settings: DEFAULT_SETTINGS, role: "admin" }),
    ).rejects.toThrow(/changed elsewhere while you were saving/);
    expect(gap.fired, "three reads, three misses").toBe(3);
    expect(JSON.parse((await row()).strokes)[3], "nothing was written").toBe(4);
  });
});

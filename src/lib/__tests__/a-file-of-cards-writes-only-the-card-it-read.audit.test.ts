import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { cardRevision } from "@/lib/domain/pending-card";

/**
 * D19-IMPORT-ONLY: A SIGNATURE, DISPUTE, APPROVAL, IMPORT OR REOPEN CHANGES ONLY THE CARD IT READ (hard cases, written before the
 * build, 22 Dec 2026; rows M1 to M9 of the Golf Product Lead's ruling of 22 Dec, section 0). "Card" is a PLAYER'S SCORE CARD. The
 * cure is #1593 rebuilt on main, all four writes; these cases are ported from its
 * `an-import-reopen-or-approval-writes-only-the-card-it-judged.audit.test.ts` onto main ba8eab5c9. Every case is RED on main, for
 * the fault's reason; the one case a cure could break (M5, nothing in between) is green and kept apart, in
 * `a-file-of-cards-with-nothing-in-between-comes-in.audit.test.ts`.
 *
 * THE FAULT, on main:
 *   - `importScores` reads each card (`{ status, strokes }`), works the new strokes and status out of that read, and UPSERTS by
 *     player alone. A card that moved in between (an approval, a dispute, a phone's save, a first card made by a phone) is
 *     written over from the stale read; a blank in the file "keeps" the stale hole, not the one the phone saved.
 *   - `importTeamScores` does the same to a side's card.
 *   - `reopenScorecard` reads the card and writes "entered" by id alone, so a dispute raised in between is erased.
 *   - `approveScorecard` ("Approve anyway") approves whatever the card is at the press, not the card the screen showed.
 *   - `approveRound` ("Approve N clean cards"): a card judged clean that changed before its approval was written is named nowhere.
 *
 * WHAT IS RIGHT (Rules of Golf 3.3b: the player returns the card, the Committee accepts it; a Committee's act is on the card in
 * front of it): a press writes only the card it judged. A card that moved is left as it is and named:
 *   the import's problems list   "<Player>'s card changed while the file was being imported, so it was left as it is. Import the
 *                                 file again to replace it."   (a side: "<Side>'s card ...")
 *
 * THE GAP IS MADE, NOT HOPED FOR (as in #1593): the app's client is wrapped so that the moment the press has made its READ, the
 * test's own client changes the row, and only then is the read handed back. The hook knows main's reads and #1593's; a build
 * that reads another way changes only `wanted()` below. What Approve anyway sends is #1593's (`{ revision, status }`, the
 * revision `cardRevision` of the strokes shown); a build that sends it another way changes only `shown()`.
 *
 * BY HAND: a card of fours is 72 over 18; hole 4 a five makes 73. Rows marked `zz-card-copies-m`, invented names,
 * `@example.invalid`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-file-of-cards-writes-only-the-card-it-read.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole: string; userId: string; accountId: string };
type Args = { where?: Record<string, unknown>; select?: Record<string, boolean> };
type GapOn = "import" | "team" | "reopen" | "round";

const MARK = "zz-card-copies-m";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${MARK}-secretary-${RUN}@example.invalid`;
const session: { current: Session | null } = { current: null };
/** The read a press makes, and what lands right after it: `who` is the player (or side) whose card the read is of. */
const gap: { on: GapOn | null; who: string; run: null | (() => Promise<void>); fired: number } = { on: null, who: "", run: null, fired: 0 };

// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const real = new Client();
  const through = (target: object, key: string | symbol) => {
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  };
  const keyOf = (args: Args, unique: string) => args?.where?.[unique] as { playerId?: string; teamId?: string } | undefined;
  /** Is this the press's read of the card the gap is about? main's reads first, then #1593's. */
  const wanted = (model: "scorecard" | "teamScorecard", method: string, args: Args): boolean => {
    const s = args?.select ?? {};
    if (gap.on === "import" && model === "scorecard") {
      if (method === "findUnique") return !!s.status && !!s.strokes && !s.id && keyOf(args, "stageId_playerId")?.playerId === gap.who;
      return method === "findMany" && !!s.playerId && !!s.status && !!s.strokes && !s.id;
    }
    if (gap.on === "team" && model === "teamScorecard") {
      if (method === "findUnique") return !!s.strokes && keyOf(args, "stageId_matchId_teamId_playerId")?.teamId === gap.who;
      return method === "findMany" && !!s.strokes;
    }
    if (gap.on === "reopen" && model === "scorecard") return method === "findFirst" && !!s.id && !!s.status && !s.strokes;
    if (gap.on === "round" && model === "scorecard") return method === "findMany" && !!s.id && !!s.playerId && !!s.strokes && !!s.status;
    return false;
  };
  const watched = (model: "scorecard" | "teamScorecard") =>
    new Proxy(real[model] as object, {
      get(target, key) {
        if (key !== "findFirst" && key !== "findMany" && key !== "findUnique") return through(target, key);
        return async (args: Args) => {
          const read = Reflect.get(target, key) as (a: Args) => Promise<unknown>;
          const row = await read.call(target, args);
          if (gap.run && gap.fired === 0 && wanted(model, key, args)) {
            gap.fired += 1;
            await gap.run();
          }
          return row;
        };
      },
    });
  const scorecard = watched("scorecard");
  const teamScorecard = watched("teamScorecard");
  const client = new Proxy(real, {
    get(target, key) {
      return key === "scorecard" ? scorecard : key === "teamScorecard" ? teamScorecard : through(target, key);
    },
  });
  return { prisma: client };
});

const { importScores, importTeamScores, reopenScorecard, approveScorecard, approveRound } = await import("@/app/actions/tournament");

const prisma = new PrismaClient();
const FOURS = new Array<number>(18).fill(4);
const FIVE_ON_FOUR = FOURS.map((v, i) => (i === 3 ? 5 : v));
const SIXES = new Array<number>(18).fill(6);
const COMMITTEE = `${MARK} committee`;
const NAMES = ["ann", "bob", "cat", "dan"] as const;
type Who = (typeof NAMES)[number];

const ids: Record<Who, string> = { ann: "", bob: "", cat: "", dan: "" };
const f = { event: "", stage: "", scramble: "", sideOne: "", sideTwo: "" };
const nameOf = (who: Who) => `${MARK} ${who}`;
const SIDE_ONE = `${MARK} Ann and Bob`;
const SIDE_TWO = `${MARK} Cat and Dan`;
/** The ruling's words for a card that moved while the file came in. */
const leftAsItIs = (whose: string) => `${whose}'s card changed while the file was being imported, so it was left as it is. Import the file again to replace it.`;

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const orgIds = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${MARK} club ${RUN}`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} medal ${RUN}`, dates: "", course: "Invented Links", city: "", address: "", regDeadline: "",
      shareToken: `${MARK}-${RUN}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during",
      customPars: JSON.stringify(FOURS), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  f.event = event.id;
  await prisma.account.create({ data: { eventId: f.event, email: EMAIL, name: `${MARK} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${MARK} secretary`, eventId: f.event, role: "admin", viewRole: "admin", userId: "", accountId: "" };
  f.stage = (await prisma.stage.create({ data: { eventId: f.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
  f.scramble = (await prisma.stage.create({ data: { eventId: f.event, position: 1, description: "Scramble", type: "Stroke Play Round", format: "Scramble", holes: 18, scoringBasis: "gross" } })).id;
  for (const [i, n] of NAMES.entries()) {
    ids[n] = (await prisma.player.create({ data: { eventId: f.event, name: nameOf(n), email: `${MARK}-${n}-${RUN}@example.invalid`, handicap: 0, seed: i + 1, status: "confirmed" } })).id;
  }
  const side = async (name: string, members: string[]) =>
    (await prisma.team.create({ data: { eventId: f.event, stageId: f.scramble, name, members: { create: members.map((playerId, position) => ({ playerId, position })) } } })).id;
  f.sideOne = await side(SIDE_ONE, [ids.ann, ids.bob]);
  f.sideTwo = await side(SIDE_TWO, [ids.cat, ids.dan]);
}, 120_000);

afterEach(() => {
  gap.on = null;
  gap.who = "";
  gap.run = null;
  gap.fired = 0;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const row = (who: Who) => prisma.scorecard.findFirstOrThrow({ where: { stageId: f.stage, playerId: ids[who] } });
const strokesOf = async (who: Who) => JSON.parse((await row(who)).strokes) as (number | null)[];

/** Every card in the round at `status`, signed when certified; `card` gives a player other strokes. */
async function givenCards(status: "entered" | "certified", card: Partial<Record<Who, (number | null)[]>> = {}) {
  await prisma.scorecard.deleteMany({ where: { stageId: f.stage } });
  for (const n of NAMES) {
    await prisma.scorecard.create({
      data: {
        eventId: f.event, stageId: f.stage, playerId: ids[n], strokes: JSON.stringify(card[n] ?? FOURS), status,
        ...(status === "certified" ? { certifiedBy: nameOf(n), certifiedAt: new Date() } : {}),
      },
    });
  }
}

/** Somebody else changes one player's card right after the press has read it, through a client of their own. */
function inTheGap(on: GapOn, who: Who, data: Record<string, unknown>) {
  gap.on = on;
  gap.who = ids[who];
  gap.run = async () => {
    await prisma.scorecard.updateMany({ where: { stageId: f.stage, playerId: ids[who] }, data });
  };
}
const approvedByCommittee = () => ({ status: "approved", approvedBy: COMMITTEE, approvedAt: new Date() });
const theFile = (strokes: (number | null)[] = SIXES) => NAMES.map((n) => ({ playerId: ids[n], strokes }));

/** The card as Score entry SHOWED it, the way #1593's screen sends it. ONE place to change if the build sends it another way. */
async function shown(who: Who): Promise<{ revision: string; status: string }> {
  const card = await row(who);
  return { revision: cardRevision(JSON.parse(card.strokes) as (number | null)[]), status: card.status };
}
const approveAnyway = approveScorecard as unknown as (stageId: string, playerId: string, shown: { revision: string; status: string }) => Promise<{ ok: boolean; error?: string }>;

describe("a file of cards (importScores), a card moving between the import's read and its write", () => {
  it("M1 RED: the committee APPROVES a card in between: that card is skipped and named, and the approval stands", async () => {
    await givenCards("entered");
    inTheGap("import", "ann", approvedByCommittee());
    const res = await importScores(f.stage, "strokes", theFile());
    expect(gap.fired, "CONTROL: the gap was not made").toBe(1);
    const card = await row("ann");
    expect([card.status, card.approvedBy], "the file wrote over the committee's approval").toEqual(["approved", COMMITTEE]);
    expect(card.strokes, "the approved card's strokes were replaced from a file").toBe(JSON.stringify(FOURS));
    expect(res.problems ?? [], "the card left as it is was not named").toContain(leftAsItIs(nameOf("ann")));
    expect(res.written, "the three cards that did not move").toBe(3);
    expect(await strokesOf("bob"), "CONTROL: a card that did not move was not imported").toEqual(SIXES);
  });

  it("M2 RED: a DISPUTE is raised in between: that card is skipped, the dispute stands", async () => {
    await givenCards("entered");
    inTheGap("import", "dan", { status: "disputed" });
    const res = await importScores(f.stage, "strokes", theFile());
    expect(gap.fired, "CONTROL: the gap was not made").toBe(1);
    const card = await row("dan");
    expect(card.status, "the file wrote over a dispute raised while it came in").toBe("disputed");
    expect(card.strokes, "the disputed card's strokes were replaced from a file").toBe(JSON.stringify(FOURS));
    expect(res.problems ?? []).toContain(leftAsItIs(nameOf("dan")));
  });

  it("M3 RED: a phone saves hole 5 in between, and the file is blank on hole 5: the phone's 5 stands", async () => {
    // Bob's card has no hole 5 yet; the file has none either. The phone saves a 5 there right after the import read the card.
    const noFifth = FOURS.map((v, i) => (i === 4 ? null : v));
    await givenCards("entered", { bob: noFifth });
    inTheGap("import", "bob", { strokes: JSON.stringify(FOURS.map((v, i) => (i === 4 ? 5 : v))) });
    const res = await importScores(f.stage, "strokes", theFile(SIXES.map((v, i) => (i === 4 ? null : v))));
    expect(gap.fired, "CONTROL: the gap was not made").toBe(1);
    expect((await strokesOf("bob"))[4], "the import wrote its stale read of hole 5 (blank) over the 5 the phone saved").toBe(5);
    expect(res.problems ?? []).toContain(leftAsItIs(nameOf("bob")));
  });

  it("M4 RED: a phone makes the FIRST card while the import makes it too: one card, the phone's, and the import's row named", async () => {
    await givenCards("entered");
    await prisma.scorecard.deleteMany({ where: { stageId: f.stage, playerId: ids.cat } });
    gap.on = "import";
    gap.who = ids.cat;
    gap.run = async () => {
      await prisma.scorecard.create({ data: { eventId: f.event, stageId: f.stage, playerId: ids.cat, strokes: JSON.stringify(FIVE_ON_FOUR) } });
    };
    const res = await importScores(f.stage, "strokes", theFile());
    expect(gap.fired, "CONTROL: the gap was not made").toBe(1);
    expect(await prisma.scorecard.count({ where: { stageId: f.stage, playerId: ids.cat } }), "CONTROL: not one card").toBe(1);
    expect(await strokesOf("cat"), "the file wrote over the first card a phone made while it came in").toEqual(FIVE_ON_FOUR);
    expect(res.problems ?? []).toContain(leftAsItIs(nameOf("cat")));
  });
});

describe("a file of a side's cards (importTeamScores), a side's card saved in between", () => {
  it("M6 RED: the side's card is skipped and named; the other side's comes in", async () => {
    await prisma.teamScorecard.deleteMany({ where: { stageId: f.scramble } });
    for (const teamId of [f.sideOne, f.sideTwo]) {
      await prisma.teamScorecard.create({ data: { eventId: f.event, stageId: f.scramble, teamId, matchId: "", playerId: "", strokes: JSON.stringify(FOURS) } });
    }
    gap.on = "team";
    gap.who = f.sideOne;
    gap.run = async () => {
      await prisma.teamScorecard.updateMany({ where: { stageId: f.scramble, teamId: f.sideOne }, data: { strokes: JSON.stringify(FIVE_ON_FOUR) } });
    };
    const res = await importTeamScores(f.scramble, [{ teamId: f.sideOne, strokes: SIXES }, { teamId: f.sideTwo, strokes: SIXES }]);
    expect(gap.fired, "CONTROL: the gap was not made").toBe(1);
    const card = async (teamId: string) =>
      JSON.parse((await prisma.teamScorecard.findFirstOrThrow({ where: { stageId: f.scramble, teamId } })).strokes) as number[];
    expect(await card(f.sideOne), "the file wrote over the side's card saved while it came in").toEqual(FIVE_ON_FOUR);
    expect(res.problems ?? []).toContain(leftAsItIs(SIDE_ONE));
    expect(await card(f.sideTwo), "CONTROL: the side whose card did not move was not imported").toEqual(SIXES);
    expect(res.written).toBe(1);
  });
});

describe("Reopen (reopenScorecard), a dispute raised between its read and its write", () => {
  it("M7 RED: refused in words, and nothing changed: the dispute stands", async () => {
    await givenCards("certified");
    await prisma.scorecard.updateMany({ where: { stageId: f.stage, playerId: ids.ann }, data: approvedByCommittee() });
    inTheGap("reopen", "ann", { status: "disputed" });
    const res = await reopenScorecard(f.stage, ids.ann);
    expect(gap.fired, "CONTROL: the gap was not made").toBe(1);
    expect((await row("ann")).status, "the reopen erased a dispute raised while it ran").toBe("disputed");
    expect(res.ok, "a reopen that changed a card it never read was answered as done").toBe(false);
    expect(res.error ?? "", "the refusal does not say the card changed").toMatch(/changed/i);
  });
});

describe("Approve anyway (approveScorecard), on a card changed after the screen showed it", () => {
  it("M8 RED: refused with the card as it is now, and nothing approved unseen", async () => {
    await givenCards("entered");
    const asShown = await shown("bob");
    await prisma.scorecard.updateMany({ where: { stageId: f.stage, playerId: ids.bob }, data: { strokes: JSON.stringify(FIVE_ON_FOUR) } });
    const res = await approveAnyway(f.stage, ids.bob, asShown);
    const card = await row("bob");
    expect([card.status, card.approvedBy], "a card was approved that nobody had seen").toEqual(["entered", ""]);
    expect(res.ok).toBe(false);
    // By hand: seventeen fours and a five, 73.
    expect(res.error ?? "", "the refusal does not say the card as it is now").toContain(`It now reads ${FIVE_ON_FOUR.join(" ")} (total 73)`);
  });
});

describe("Approve N clean cards (approveRound), a card that moved and is still clean", () => {
  it("M9 RED: the card is not approved on numbers it did not judge, and it is named in what the press reports", async () => {
    await givenCards("certified");
    inTheGap("round", "dan", { certifiedBy: `${MARK} dan again`, certifiedAt: new Date(), strokes: JSON.stringify(FIVE_ON_FOUR) });
    const res = await approveRound(f.stage);
    expect(gap.fired, "CONTROL: the gap was not made").toBe(1);
    expect((await row("dan")).status, "a card was approved on numbers the press did not judge").toBe("certified");
    expect(res.approved, "the three that did not move").toBe(3);
    const changed = (res as { changed?: { playerId: string; playerName: string }[] }).changed ?? [];
    expect(changed, "the card that moved is named nowhere in what the press reports").toEqual([{ playerId: ids.dan, playerName: nameOf("dan") }]);
  });
});

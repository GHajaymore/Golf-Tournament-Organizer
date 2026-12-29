import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { asListed, asShown } from "./as-shown";
import type { HoleResult } from "@/lib/domain";
import { BOTH_ABSENT } from "@/lib/domain/absent-pair";
import { CHANGING_TAKES_THE_CONFIRMATION_OFF, CONFIRMATION_OFF_ACTION } from "@/lib/domain/confirmation-seen";

/**
 * A CONFIRMATION, OR A MATCH PUT BACK, THAT LANDS BETWEEN A DOOR'S READ AND ITS WRITE (Principal Engineer's finding 1 and the
 * Security Lead's L1, 27 Dec 2026).
 *
 * `a-match-is-confirmed-when-it-is-over.audit.test.ts` lands every confirmation BEFORE the door is called, which proves
 * nothing about the moment between the door's read of the match and its write. Here the other desk's write is run from a hook
 * on the app's own match write (`lands-in-between.ts`), so it is always in that moment, and `landed()` says that it was.
 *
 *   a tapped hole     desk 1 has the 4&3 on screen, pending. Its hole 7 is read against a pending match; Cat's confirmation
 *                     lands; the write finds nothing. The desk is asked, exactly as if Cat had confirmed before the press:
 *                     nothing written, Confirmed, no line on the record.
 *   a Final result    the same, from a page that says its order (asked) and from one that says none (not written, and told
 *                     in words: no box is drawn for it, which the ruling of 28 Dec allows).
 *   neither came      a match recorded as "neither side came" is confirmed by that column alone. Put back between Confirm's
 *                     read and its write, it has no result, and neither Confirm nor a bulk approval signs it.
 *
 * By hand: A wins holes 1 to 4 and the next eleven are halved, so A is 4 up after 15 with 3 to play: 4&3.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-confirmation-lands-between-the-read-and-the-write.audit.test.ts
 */
const meanwhile = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { keptWithTheCard, landsFreely } = await import("./lands-in-between");
  const first = async (data: object) => {
    const run = meanwhile.run;
    if (!run || keptWithTheCard(data)) return;
    meanwhile.run = null;
    await landsFreely(run);
    meanwhile.ran += 1;
  };
  return {
    prisma: new Client().$extends({
      query: {
        match: {
          async update({ args, query }) {
            await first(args.data);
            return query(args);
          },
          async updateMany({ args, query }) {
            await first(args.data);
            return query(args);
          },
          async updateManyAndReturn({ args, query }) {
            await first(args.data);
            return query(args);
          },
        },
      },
    }),
  };
});

/** The test's own client: what it lands is never passed through the hook above. */
const prisma = new PrismaClient();
const MARK = "zz-confirm-between";

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => (session ? { ...session } : null), setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveMatchHoles, applyMatchResult, confirmMatch, confirmMatches } = await import("@/app/actions/tournament");

const ids = { event: "", match: "" };
const names = { a: `${MARK} Ailsa`, b: `${MARK} Bram` };
const DAN = `${MARK} Dan`;
const CAT = `${MARK} Cat`;
/** Read from the round the fixture made, never assumed. */
let roundHoles = 0;

async function cleanup() {
  const clubs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

const of = (n: number, h: HoleResult): HoleResult[] => new Array<HoleResult>(n).fill(h);
const card = (...first: HoleResult[]): HoleResult[] => first.concat(of(roundHoles, null)).slice(0, roundHoles);
const fourAndThree = () => card(...of(4, "A"), ...of(11, "H"));
/** Hole 7, halved on the card, given to B. */
const hole7ToB = () => {
  const next = fourAndThree();
  next[6] = "B";
  return next;
};

const put = (holes: HoleResult[], more: Record<string, string> = {}) =>
  prisma.match.update({
    where: { id: ids.match },
    data: { holes: JSON.stringify(holes), resultOnly: "", under: "", forfeitedBy: "", absentSide: "", scoredAt: new Date(), scoreStatus: "pending", confirmedById: null, confirmedBy: "", attestedBy: "[]", ...more },
  });
const stored = async () => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: ids.match } });
  return { holes: JSON.parse(m.holes) as HoleResult[], status: m.scoreStatus, confirmedBy: m.confirmedBy };
};
const onTheRecord = async () => (await prisma.auditLog.findMany({ where: { eventId: ids.event, action: CONFIRMATION_OFF_ACTION } })).map((l) => l.detail);

/** Cat's confirmation at the other desk, as her Confirm writes it. It lands between the read and the write of whatever is pressed next. */
const meanwhileCatConfirms = () => {
  meanwhile.run = () => prisma.match.update({ where: { id: ids.match }, data: { scoreStatus: "confirmed", under: "", confirmedBy: CAT } });
};
/** The league's "put it back", as it leaves a match neither side came to: who was not there is taken off, and nothing else moves. */
const meanwhileItIsPutBack = () => {
  meanwhile.run = () => prisma.match.update({ where: { id: ids.match }, data: { absentSide: "" } });
};
const landed = () => expect(meanwhile.ran, "STAGING: nothing landed between the read and the write, so this row proves nothing").toBe(1);
const asked = `This match was confirmed by ${CAT} after you opened it. The result: ${names.a} won 4&3. Nothing was saved.`;
/** The match as Cat's confirmation left it: the 4&3, Confirmed, by her. */
const stillCats = () => ({ holes: fourAndThree(), status: "confirmed", confirmedBy: CAT });

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} matchplay`,
      status: "live",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-${process.pid}`,
      scoreApproval: "players",
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = event.id;
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18 },
  });
  roundHoles = stage.holes;
  const players = [];
  for (const [i, name] of [names.a, names.b].entries()) {
    players.push(
      await prisma.player.create({
        data: { eventId: event.id, groupId: group.id, name, email: `${MARK}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
      }),
    );
  }
  ids.match = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: players[0].id, playerBId: players[1].id, holes: JSON.stringify(of(roundHoles, null)) },
    })
  ).id;
}, 120_000);

beforeEach(async () => {
  await put(fourAndThree());
  await prisma.auditLog.deleteMany({ where: { eventId: ids.event } });
  meanwhile.run = null;
  meanwhile.ran = 0;
  session = { eventId: ids.event, email: `${MARK}-desk@example.invalid`, viewRole: "admin", name: DAN, role: "admin", userId: "", accountId: "" };
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("Cat confirms the match between desk 1's read and its write", () => {
  it("the fixture is the ruling's: eighteen holes, 4&3", () => {
    expect(roundHoles).toBe(18);
    expect(fourAndThree().slice(15)).toEqual([null, null, null]);
  });

  it("a tapped hole: nothing is written, the confirmation stays on, and the desk is asked as if it had landed before the press", async () => {
    meanwhileCatConfirms();
    const answer = await saveMatchHoles(ids.match, hole7ToB(), [fourAndThree()], undefined, undefined, undefined, undefined, "none");
    landed();
    expect(answer).toMatchObject({
      ok: false,
      error: asked,
      confirmed: {
        by: CAT,
        seen: { card: fourAndThree(), forfeitedBy: "" },
        said: [asked, `Hole 7. Confirmed: Halved. Entered here: ${names.b} won.`, CHANGING_TAKES_THE_CONFIRMATION_OFF],
      },
    });
    expect(await stored(), "the hole went over a confirmation that landed as it was saved").toEqual(stillCats());
    expect(await onTheRecord(), "nothing changed, so nothing is recorded").toEqual([]);
  });

  it("CONTROL: with nothing in between, the same hole goes in", async () => {
    expect(await saveMatchHoles(ids.match, hole7ToB(), [fourAndThree()], undefined, undefined, undefined, undefined, "none")).toMatchObject({ ok: true });
    expect(await stored()).toEqual({ holes: hole7ToB(), status: "pending", confirmedBy: "" });
  });

  it("a Final result from a page that says its order: nothing is written, and the desk is asked on the next pass", async () => {
    // The page's own order: it has seen every write so far, and this is its first press on each hole.
    const { writeNo } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { writeNo: true } });
    const order = { p: "zzconfirmbetween1", seen: writeNo, n: new Array<number>(roundHoles).fill(1) };
    meanwhileCatConfirms();
    const answer = await applyMatchResult(ids.match, "B", "1 UP", null, [fourAndThree()], undefined, undefined, false, order, "none");
    landed();
    expect(answer).toMatchObject({ ok: false, error: asked, confirmed: { by: CAT, seen: { card: fourAndThree(), forfeitedBy: "" } } });
    expect(answer.confirmed?.said.at(-1)).toBe(CHANGING_TAKES_THE_CONFIRMATION_OFF);
    expect(await stored(), "the result went over a confirmation that landed as it was saved").toEqual(stillCats());
    expect(await onTheRecord()).toEqual([]);
  });

  it("a Final result from a page that says no order: nothing is written, and it is told so in words", async () => {
    meanwhileCatConfirms();
    // No box can be drawn from this answer (the review's finding 6): what matters is that nothing goes over the confirmation.
    const answer = await applyMatchResult(ids.match, "B", "1 UP", null, [fourAndThree()], undefined, undefined, false, undefined, "none").catch((e: unknown) => ({
      ok: false as const,
      error: e instanceof Error ? e.message : "",
    }));
    landed();
    expect(answer.ok, "the result was taken over a confirmation that landed as it was saved").toBe(false);
    expect("error" in answer ? answer.error : "", "it was refused without a word").not.toBe("");
    expect(await stored()).toEqual(stillCats());
    expect(await onTheRecord()).toEqual([]);
  });

  it("CONTROL: with nothing in between, the same result goes in", async () => {
    expect(await applyMatchResult(ids.match, "B", "1 UP", null, [fourAndThree()], undefined, undefined, false, undefined, "none")).toMatchObject({ ok: true });
    expect(await stored()).toMatchObject({ status: "pending", confirmedBy: "" });
    expect((await stored()).holes, "the result entered is what the club holds").not.toEqual(fourAndThree());
  });
});

describe("a match neither side came to is put back between Confirm's read and its write", () => {
  const neitherCame = () => put(card(), { absentSide: BOTH_ABSENT });

  it("Confirm at the desk signs nothing: the match has no result by then", async () => {
    await neitherCame();
    meanwhileItIsPutBack();
    const answer = await confirmMatch(ids.match, await asShown(ids.match));
    landed();
    expect(answer.ok, "a match with nothing on it was confirmed").toBe(false);
    expect(await stored()).toMatchObject({ status: "pending", confirmedBy: "" });
  });

  it("a bulk approval leaves it out, and says it is not finished", async () => {
    await neitherCame();
    const listed = await asListed(ids.match);
    meanwhileItIsPutBack();
    const answer = await confirmMatches(listed);
    landed();
    expect(answer).toMatchObject({ ok: true, confirmed: 0, approved: [] });
    expect(answer.left).toMatchObject([{ id: ids.match, is: "not-finished" }]);
    expect(await stored()).toMatchObject({ status: "pending", confirmedBy: "" });
  });

  it("CONTROL: with nothing in between, each confirms it", async () => {
    await neitherCame();
    expect(await confirmMatch(ids.match, await asShown(ids.match))).toMatchObject({ ok: true, status: "confirmed" });
    await neitherCame();
    expect(await confirmMatches(await asListed(ids.match))).toMatchObject({ ok: true, confirmed: 1, approved: [ids.match] });
    expect(await stored()).toMatchObject({ status: "confirmed", confirmedBy: DAN });
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { COMPLETED_ROUNDS } from "@/lib/domain/round-change";
import { BEST_BALL_KEPT } from "@/lib/round-allowance";

/**
 * PIECE D'S CURE AT THE CLUB: THE ALLOWANCE DOOR (`setStageAllowance`), FINDINGS 2, 3 AND 4 of the Principal Engineer's review of
 * 50f807881 (23 Dec 2026). Hard cases written before the correction, by the Test Engineer, not the builder. Real rows; a throwaway
 * club under its own mark, invented names, `@example.invalid`, found and dropped by the mark before and after.
 *
 * Two organizers, one round. B saves first; A presses from a screen drawn before B's save, saying what A saw (`saw.allowance`, the
 * committee's figure as stored, 0 for none).
 *
 * F2  A PRESS JUDGED "ALREADY HELD" STILL WRITES ONLY OVER THE FIGURE IT READ (Golf, 22 Dec, rule 2 and rule 4; "Piece D, Fable"
 *     7a; finding 2). Rule 4 answers a press for the figure in force with Saved. But the door reads the round, judges, and writes
 *     after that: another screen's figure stored IN BETWEEN is a figure A never saw, and a write with a bare `id` in its WHERE
 *     puts A's over it with no word. The write must carry the figure it read, so a move between read and write refuses.
 *       F2a   AL-B3's press (B had gone back to 95%; A, who saw 100%, presses Back to 95%) with B's 90% landed between the door's
 *             read and its write: refused naming 90%, 90% kept                                                RED on 50f807881
 *       F2b   A types 90% having seen 100%, the club already at B's 90% (rule 4), and a third screen's 85% lands in between:
 *             refused naming 85%, 85% kept                                                                    RED on 50f807881
 *       F2-C  control: a typed change (A saw 100%, the club 100%, 75% typed) with 90% landed in between: refused naming 90%
 *       F2-C2 control: AL-B3 with nothing landed: Saved, 95% in force, never asked
 *
 * F3  THE LOCK FIRST (Golf, "Three sentences" 3 and "Gaps decided" (c): "the lock comes first", "every refusal that is not rule 2
 *     says its own words only ... and leaves 'saw' where it was"; finding 3). On a completed tournament a stale press is told the
 *     round is final, in the door's own words alone: never "type it again to replace it", which the lock would then refuse.
 *       F3a   completed; A saw 100%, B stored 90%, A types 75%: the round's own refusal, no "on another screen", no `changed`
 *                                                                                                             RED on 50f807881
 *       F3b   completed; the same with Back to 95%                                                            RED on 50f807881
 *       F3-C  control: the same press as F3a with the tournament live: the seen refusal, as ruled
 *       F3-C2 control: completed, A saw the 90% held: the round's own refusal (green before and after)
 *
 * F4  BEST BALL AND SPLIT ROUNDS: THE FIGURE AS THE CARD SAYS IT (Golf, "Piece D, Fable" 7c: "the figure in force, never 0%. A
 *     Best Ball round says the figure as its card says it (`teamAllowanceShort`)"; finding 4).
 *       F4a   Best Ball, best 1, sides of 4 and 3: A saw the committee's 80%, B took it off, A types 70%: refused naming each
 *             side's own figure, "75% for sides of 4, 85% for sides of 3", never one figure                   RED on 50f807881
 *       F4a-n Best Ball, sides not drawn: the same press: "Changed to each side's own figure on another screen", never 85%
 *                                                                                                              RED on cd437e1a2
 *       F4b   Best Ball: A saw 80%, B stored 60%, A presses Back: the pressed words are the button's own, "Back to each side's
 *             own figure", never a list of figures no button shows                                             RED on cd437e1a2
 *       F4b-p Best Ball kept at the figure it began at: the button reads "Back to 85%", and so does the refusal
 *       F4c   Greensomes (a split, 60 / 40): A saw a flat 50%, B went back to the split, A types 45%: "Changed to the 60 / 40
 *             split on another screen. Your 45% was not saved.", never "100%", never "type it again"           RED on cd437e1a2
 *       F4c-w Greensomes with the committee's own split 55 / 45: the same press names "the 55 / 45 split"     RED on cd437e1a2
 *       F4d   Greensomes: A saw 50%, B stored 40%, A presses Back to the split: "... You pressed Back to the split: ...",
 *             never "Back to 100%"                                                                             RED on cd437e1a2
 *       F4e   Greensomes: A saw a FLAT 100%, B went back to the split, A types 90%: refused, the split kept. A flat 100% of
 *             the combined handicaps and the split are never the same allowance, though `effectiveAllowance` answers 100
 *             for both, so the press is judged "seen" and 90% is written over a split A never saw            RED on cd437e1a2
 *       F4-C  control: Best Ball with a committee figure held (60%): refused naming 60%, as a flat figure is said everywhere
 *
 * The F4 sentences are the Golf Product Lead's, exactly ("The allowance refusal on Best Ball and split rounds", 23 Dec 2026): the
 * first half says what the round plays NOW as its card says it; the second quotes the Back button as it is drawn; and where the
 * split is back in force Teams & pairs draws no flat box, so nobody is told to type again ("Your 45% was not saved.").
 *
 * The figures, worked by hand from the Rules of Handicapping (2024), not by the app's route:
 *   - Appendix C: individual stroke play 95%; Best Ball at stroke play, a side of 4 counting 1 ball 75%; a side of 3 has no row
 *     and plays the club convention of 85% (Golf Product Lead, 9 Dec 2026); greensomes 60% of the lower, 40% of the higher.
 *   - 6.1b and 6.2: Course Handicap = Index x Slope / 113 + (Course Rating - Par), the allowance taken of it exactly and rounded
 *     once, .5 up. Off 12.4, slope 131, rating 71.2, par 71: 12.4 x 131 / 113 = 14.3752, + 0.2 = 14.5752. At 95% 13.8464,
 *     plays off 14; at 90% 13.1177, plays off 13; at 85% 12.3889, plays off 12.
 *
 *   - Greensomes (Appendix C) for two players off 14.5752 each: 60% x 14.5752 + 40% x 14.5752 = 14.5752, the side plays off 15;
 *     a flat 90% of the combined 29.1504 is 26.2354, off 26. That is what F4e's 90% written over the split hands the pair.
 *
 * Planted faults for the cure: the bare `id` WHERE put back for a press judged "already held" (F2a, F2b); the seen judgement moved
 * back above the rounds rule (F3a, F3b); `now` put back to `effectiveAllowance(...)%` for a Best Ball round (F4a). For the split
 * words (`qa-breaks-piece-d-split-words-2026-12-23.json`): the door's Back words given their own copy (F4b, F4d); the split said
 * as 100% (F4c, F4c-w, F4e); "type it again" left on the split sentence (F4c, F4c-w, F4e).
 *
 *   npx vitest run --config vitest.audit.config.ts piece-d-cure-hard-cases
 */

/**
 * THE OTHER SCREEN'S WRITE, LANDED BETWEEN THE DOOR'S READ AND ITS WRITE (`landsFreely`, `lands-in-between.ts`, as the stake's row
 * SG-LB stages it). A hook on the app's own client runs it once: the moment the door's first read of this round that shows it the
 * allowance has answered, or, if the door writes with no such read, just before that write. Landed before the press began, it
 * would prove nothing: the read would see it. The landing asks for the row WITHOUT waiting (`FOR UPDATE SKIP LOCKED`): a door that
 * holds the row locked from its read to its write is the very press it is staged in, and then the other screen stores its figure
 * after the press has answered, as it would have.
 */
const gap = vi.hoisted(() => ({ stage: "", run: null as null | (() => Promise<unknown>) }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const READS = ["findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow", "findMany"];
  const WRITES = ["update", "updateMany", "upsert"];
  const land = async () => {
    const run = gap.run;
    if (!run) return;
    gap.run = null;
    await landsFreely(run);
  };
  const names = (where: unknown) => gap.stage !== "" && JSON.stringify(where ?? {}).includes(gap.stage);
  /** The answer told the door the round's allowance (a read of its `eventId` alone does not). */
  const showsAllowance = (answer: unknown) => (Array.isArray(answer) ? answer : [answer]).some((r) => !!r && typeof r === "object" && "handicapAllowance" in r);
  return {
    prisma: new Client().$extends({
      query: {
        stage: {
          async $allOperations({ operation, args, query }) {
            const named = names((args as { where?: unknown } | undefined)?.where);
            if (named && WRITES.includes(operation)) await land();
            const answered = await query(args);
            if (named && READS.includes(operation) && showsAllowance(answered)) await land();
            return answered;
          },
        },
      },
    }),
  };
});
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setStageAllowance } = await import("@/app/actions/teams");

/** The plain client, for set-up, the other screen and clean-up: never hooked. */
const plain = new PrismaClient();
const MARK = "zz-piece-d-cure-audit";
const RUN = `${process.pid}`;
const ANOTHER = /on another screen/;
/** The committee's figures A's screens were drawn with, put back before every row. */
const DRAWN = { medal: 100, bestBall: 80, greensomes: 50 } as const;
/** Appendix C, individual stroke play: what the medal plays with no committee figure. */
const MEDAL_RECOMMENDED = 95;
/** 12.4 x 131 / 113 + (71.2 - 71), worked by hand (see the head). */
const COURSE_HANDICAP = 14.5752;
/** A committee's own Greensomes split, in place of Appendix C's 60 / 40 (F4c-w). */
const COMMITTEE_SPLIT = [55, 45];
/** A flat figure of the whole: full handicap of the side's combined course handicaps (F4e). */
const FLAT_FULL = 100;
/** What the medal's players play off at the figure the club holds: the allowance in force, taken exactly, rounded once, .5 up. */
const playsOff = (stored: number) => Math.floor((COURSE_HANDICAP * (stored > 0 ? stored : MEDAL_RECOMMENDED)) / 100 + 0.5);

interface Club {
  event: string;
  medal: string;
  bestBall: string;
  /** A Best Ball round kept at the figure it began at (`Stage.bestBallAtChange` "kept"), its sides drawn (F4b-p). */
  bestBallPinned: string;
  /** A Best Ball round with no sides drawn yet (F4a-n). */
  bestBallUndrawn: string;
  greensomes: string;
  session: Record<string, string>;
}
let club: Club;

/** By the mark, the club's tournaments first; its owner's membership goes with the club and the user. */
async function scrub() {
  const orgs = await plain.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  await plain.event.deleteMany({ where: { OR: [{ name: { startsWith: MARK } }, { organizationId: { in: orgs.map((o) => o.id) } }] } });
  await plain.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

async function makeClub(): Promise<Club> {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await plain.user.create({ data: { email, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  const org = (await plain.organization.create({ data: { name: `${MARK} club`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  const event = (
    await plain.event.create({
      data: {
        organizationId: org, name: `${MARK} Winter Medal`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${RUN}`,
      },
    })
  ).id;
  await plain.account.create({ data: { eventId: event, email, name: `${MARK} secretary`, role: "admin" } });
  const stage = (position: number, format: string, handicapAllowance: number, countBest = 0) =>
    plain.stage.create({ data: { eventId: event, position, type: "Stroke Play Round", format, scoringBasis: "net", holes: 18, handicapAllowance, countBest } });
  const medal = (await stage(0, "Stroke Play", DRAWN.medal)).id;
  const bestBall = (await stage(1, "Best Ball", DRAWN.bestBall, 1)).id;
  const greensomes = (await stage(2, "Greensomes", DRAWN.greensomes)).id;
  const bestBallPinned = (
    await plain.stage.create({
      data: {
        eventId: event, position: 3, type: "Stroke Play Round", format: "Best Ball", scoringBasis: "net", holes: 18,
        handicapAllowance: DRAWN.bestBall, countBest: 1, bestBallAtChange: BEST_BALL_KEPT,
      },
    })
  ).id;
  const bestBallUndrawn = (await stage(4, "Best Ball", DRAWN.bestBall, 1)).id;
  const names = ["Isolde Marchbank", "Corwin Fallowfield", "Wenna Trelawny", "Piran Holloway", "Elowen Brackett", "Tamsin Rook", "Jory Penwarden"];
  const players: string[] = [];
  for (const [seed, name] of names.entries()) {
    players.push(
      (
        await plain.player.create({
          data: { eventId: event, name: `${MARK} ${name}`, email: `${MARK}-p${seed}-${RUN}@example.invalid`, handicap: 12.4, seed: seed + 1, status: "confirmed" },
        })
      ).id,
    );
  }
  // The two drawn Best Ball rounds' sides, each its own: a four and a three, best 1 counting. The undrawn round has none, and the
  // club has no tournament-wide sides (`stageId` null) for it to fall back on (`sidesOfRound`).
  for (const round of [bestBall, bestBallPinned]) {
    for (const [n, side] of [players.slice(0, 4), players.slice(4)].entries()) {
      const team = await plain.team.create({ data: { eventId: event, stageId: round, name: `${MARK} side ${n + 1}`, seed: n + 1 } });
      await plain.teamMember.createMany({ data: side.map((playerId, position) => ({ teamId: team.id, playerId, position })) });
    }
  }
  return {
    event, medal, bestBall, bestBallPinned, bestBallUndrawn, greensomes,
    session: { eventId: event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" },
  };
}

/** Everything back to what A's screens were drawn with. */
async function drawn() {
  await plain.event.update({ where: { id: club.event }, data: { status: "draft" } });
  await plain.stage.update({ where: { id: club.medal }, data: { handicapAllowance: DRAWN.medal } });
  await plain.stage.update({ where: { id: club.bestBall }, data: { handicapAllowance: DRAWN.bestBall } });
  await plain.stage.update({ where: { id: club.bestBallPinned }, data: { handicapAllowance: DRAWN.bestBall } });
  await plain.stage.update({ where: { id: club.bestBallUndrawn }, data: { handicapAllowance: DRAWN.bestBall } });
  await plain.stage.update({ where: { id: club.greensomes }, data: { handicapAllowance: DRAWN.greensomes, allowanceWeights: [] } });
}

/** Another screen stores this figure, now, before A's press. */
const storedElsewhere = (stageId: string, handicapAllowance: number) => plain.stage.update({ where: { id: stageId }, data: { handicapAllowance } });
/** What the club holds of the round's committee figure, read straight from the row (0 for none). */
const heldOn = async (stageId: string) => (await plain.stage.findUniqueOrThrow({ where: { id: stageId }, select: { handicapAllowance: true } })).handicapAllowance;
/** A's press: the figure (0 is Back to the recommendation), the cards question unanswered, and what A saw. */
const pressed = (stageId: string, percent: number, saw: number) => setStageAllowance(stageId, percent, false, { saw: { allowance: saw } });

type Landing = "in between" | "held off" | "not staged";
/** The other screen's figure, staged inside A's press: taken in between when nothing holds the row, otherwise held off. */
function landsInsideThePress(stageId: string, figure: number): { landed: () => Landing } {
  let landed: Landing = "not staged";
  gap.stage = stageId;
  gap.run = async () => {
    const took = await plain.$transaction(async (tx) => {
      const free = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Stage" WHERE id = ${stageId} FOR UPDATE SKIP LOCKED`;
      if (free.length === 0) return false;
      await tx.stage.update({ where: { id: stageId }, data: { handicapAllowance: figure } });
      return true;
    });
    landed = took ? "in between" : "held off";
  };
  return { landed: () => landed };
}

beforeAll(async () => {
  club = await makeClub();
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await plain.$disconnect();
  }
});

beforeEach(async () => {
  gap.run = null;
  gap.stage = "";
  session = club.session;
  await drawn();
});

describe("F2 a press judged 'already held' writes only over the figure it read", () => {
  it("F2a B had gone back to 95%; A (saw 100%) presses Back to 95%; B's 90% lands between the door's read and its write: refused naming 90%, 90% kept", async () => {
    await storedElsewhere(club.medal, 0);
    const staged = landsInsideThePress(club.medal, 90);
    const said = await pressed(club.medal, 0, DRAWN.medal);
    const how = staged.landed();
    expect(how, "STAGING: the door never read the round's allowance nor wrote it, so the other screen never landed and this proves nothing").not.toBe("not staged");
    if (how === "held off") {
      // The door held the row from its read to its write: the press, for the figure in force, was right to be Saved.
      expect(said.ok, `the press held the row and asked for the figure in force, and was refused: ${said.error ?? ""}`).toBe(true);
      await storedElsewhere(club.medal, 90);
      expect(await heldOn(club.medal)).toBe(90);
      return;
    }
    expect(await heldOn(club.medal), "Back to 95%, judged 'already held', was written over the 90% another screen stored between the read and the write").toBe(90);
    expect(said.ok, "the press was answered Saved, though a 90% it never saw was held when it wrote").toBe(false);
    expect(said.error ?? "", "not the ruling's sentence (7a)").toBe("Changed to 90% on another screen. You pressed Back to 95%: press it again to replace it.");
    expect(said.changed?.allowance, "the refusal does not hand back the 90% held, so the next press cannot say it saw it (N6)").toBe(90);
    // 14.5752 x 90% = 13.1177: the field plays off 13 (at 95% it would be 14).
    expect(playsOff(await heldOn(club.medal))).toBe(13);
  });

  it("F2b the club at B's 90%; A (saw 100%) types 90% (rule 4); a third screen's 85% lands in between: refused naming 85%, 85% kept", async () => {
    await storedElsewhere(club.medal, 90);
    const staged = landsInsideThePress(club.medal, 85);
    const said = await pressed(club.medal, 90, DRAWN.medal);
    const how = staged.landed();
    expect(how, "STAGING: the other screen never landed, so this proves nothing").not.toBe("not staged");
    if (how === "held off") {
      expect(said.ok, `the press held the row and asked for the figure held, and was refused: ${said.error ?? ""}`).toBe(true);
      await storedElsewhere(club.medal, 85);
      expect(await heldOn(club.medal)).toBe(85);
      return;
    }
    expect(await heldOn(club.medal), "90%, judged 'already held', was written over the 85% stored between the read and the write").toBe(85);
    expect(said.ok, "the press was answered Saved over an 85% it never saw").toBe(false);
    expect(said.error ?? "", "not the ruling's sentence (Q2)").toBe("Changed to 85% on another screen. You typed 90%: type it again to replace it.");
    expect(said.changed?.allowance).toBe(85);
    // 14.5752 x 85% = 12.3889: plays off 12.
    expect(playsOff(await heldOn(club.medal))).toBe(12);
  });

  it("F2-C control: A (saw 100%, the club 100%) types 75%; B's 90% lands in between: refused naming 90%, 90% kept", async () => {
    const staged = landsInsideThePress(club.medal, 90);
    const said = await pressed(club.medal, 75, DRAWN.medal);
    const how = staged.landed();
    expect(how).not.toBe("not staged");
    if (how === "held off") {
      expect(said.ok, `the press held the row and saw the 100% held, and was refused: ${said.error ?? ""}`).toBe(true);
      return;
    }
    expect(await heldOn(club.medal), "75% was written over the 90% stored between the read and the write").toBe(90);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toBe("Changed to 90% on another screen. You typed 75%: type it again to replace it.");
    expect(playsOff(await heldOn(club.medal))).toBe(13);
  });

  it("F2-C2 control: AL-B3 with nothing landed: B had gone back to 95%; A (saw 100%) presses Back to 95%: Saved, never asked, plays off 14", async () => {
    await storedElsewhere(club.medal, 0);
    const said = await pressed(club.medal, 0, DRAWN.medal);
    expect(said.ok, `asked for the figure already in force, the press was refused: ${said.error ?? ""}`).toBe(true);
    expect(said.needsConfirm ?? false).toBe(false);
    expect(await heldOn(club.medal)).toBe(0);
    // 14.5752 x 95% = 13.8464: plays off 14.
    expect(playsOff(await heldOn(club.medal))).toBe(14);
  });
});

describe("F3 the lock first: a completed tournament says its own words alone", () => {
  it("F3a completed; A saw 100%, B stored 90%, A types 75%: the round's own refusal, never 'type it again', no figure handed back", async () => {
    await storedElsewhere(club.medal, 90);
    await plain.event.update({ where: { id: club.event }, data: { status: "completed" } });
    const said = await pressed(club.medal, 75, DRAWN.medal);
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the stale press was told to type it again, which the completed tournament then refuses: the lock was not asked first").not.toMatch(ANOTHER);
    expect(said.error ?? "", "not the round's own refusal, alone").toBe(COMPLETED_ROUNDS);
    expect(said.changed, "a refusal that is not rule 2 moved what A saw (Three sentences 3: it leaves 'saw' where it was)").toBeUndefined();
    expect(await heldOn(club.medal)).toBe(90);
  });

  it("F3b completed; A saw 100%, B stored 90%, A presses Back to 95%: the round's own refusal alone", async () => {
    await storedElsewhere(club.medal, 90);
    await plain.event.update({ where: { id: club.event }, data: { status: "completed" } });
    const said = await pressed(club.medal, 0, DRAWN.medal);
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the stale Back was told to press it again, which the completed tournament then refuses").not.toMatch(ANOTHER);
    expect(said.error ?? "").toBe(COMPLETED_ROUNDS);
    expect(said.changed).toBeUndefined();
    expect(await heldOn(club.medal)).toBe(90);
  });

  it("F3-C control: the same press as F3a with the tournament live: the seen refusal, as ruled", async () => {
    await storedElsewhere(club.medal, 90);
    await plain.event.update({ where: { id: club.event }, data: { status: "live" } });
    const said = await pressed(club.medal, 75, DRAWN.medal);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toBe("Changed to 90% on another screen. You typed 75%: type it again to replace it.");
    expect(await heldOn(club.medal)).toBe(90);
  });

  it("F3-C2 control: completed; A saw the 90% held and types 75%: the round's own refusal", async () => {
    await storedElsewhere(club.medal, 90);
    await plain.event.update({ where: { id: club.event }, data: { status: "completed" } });
    const said = await pressed(club.medal, 75, 90);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toBe(COMPLETED_ROUNDS);
    expect(await heldOn(club.medal)).toBe(90);
  });
});

describe("F4 Best Ball and split rounds: the refusal says the figure as the card says it", () => {
  it("F4a Best Ball, sides of 4 and 3: A saw the committee's 80%, B took it off, A types 70%: refused naming each side's own figure", async () => {
    await storedElsewhere(club.bestBall, 0);
    const said = await pressed(club.bestBall, 70, DRAWN.bestBall);
    expect(await heldOn(club.bestBall), "70% was stored over B's choice of each side's own figure, which A never saw").toBe(0);
    expect(said.ok).toBe(false);
    // Appendix C: a four counting 1 ball 75%; a three, no row, the club convention 85%. Never the format's one 85% for every side.
    expect(said.error ?? "", "not the figure as the card says it (7c)").toBe(
      "Changed to 75% for sides of 4, 85% for sides of 3 on another screen. You typed 70%: type it again to replace it.",
    );
  });

  it("F4a-n Best Ball, sides not drawn: A saw the committee's 80%, B took it off, A types 70%: refused naming each side's own figure, never 85%", async () => {
    await storedElsewhere(club.bestBallUndrawn, 0);
    const said = await pressed(club.bestBallUndrawn, 70, DRAWN.bestBall);
    expect(await heldOn(club.bestBallUndrawn), "70% was stored over B's choice of each side's own figure, which A never saw").toBe(0);
    expect(said.ok).toBe(false);
    const words = said.error ?? "";
    // No side is drawn, so no size is known: each side will play its own figure when it is. The format's one 85% is true of none.
    expect(words, "not the ruling's sentence for a Best Ball round with no sides drawn (23 Dec)").toBe(
      "Changed to each side's own figure on another screen. You typed 70%: type it again to replace it.",
    );
    expect(words, "the refusal names the format's one figure, which no side drawn later need play").not.toMatch(/\b85 ?%/);
  });

  it("F4b Best Ball: A saw 80%, B stored 60%, A presses Back: refused naming 60%, in the button's own words", async () => {
    await storedElsewhere(club.bestBall, 60);
    const said = await pressed(club.bestBall, 0, DRAWN.bestBall);
    expect(await heldOn(club.bestBall), "Back took B's 60% off, which A never saw").toBe(60);
    expect(said.ok).toBe(false);
    // The button reads "Back to each side's own figure" (`bestBallAllowanceSaid(...).ownFigures`); no button says the figures.
    expect(said.error ?? "", "the pressed words are not the button's (23 Dec, question 2)").toBe(
      "Changed to 60% on another screen. You pressed Back to each side's own figure: press it again to replace it.",
    );
  });

  it("F4b-p Best Ball kept at the figure it began at: A saw 80%, B stored 60%, A presses Back to 85%: refused naming 60%, and the pressed words are Back to 85%", async () => {
    await storedElsewhere(club.bestBallPinned, 60);
    const said = await pressed(club.bestBallPinned, 0, DRAWN.bestBall);
    expect(await heldOn(club.bestBallPinned), "Back took B's 60% off, which A never saw").toBe(60);
    expect(said.ok).toBe(false);
    // A round kept at the figure it began at plays the four-ball stroke play figure, 85% (Appendix C), on every side; its
    // button reads "Back to 85%", so the refusal quotes that, never "each side's own figure", which that round does not play.
    expect(said.error ?? "", "the pressed words are not the pinned round's button (23 Dec, question 2)").toBe(
      "Changed to 60% on another screen. You pressed Back to 85%: press it again to replace it.",
    );
  });

  it("F4c Greensomes: A saw a flat 50%, B went back to the split, A types 45%: refused naming the split, never 100%, never 'type it again'", async () => {
    await storedElsewhere(club.greensomes, 0);
    const said = await pressed(club.greensomes, 45, DRAWN.greensomes);
    expect(await heldOn(club.greensomes), "45% was stored over B's return to the split, which A never saw").toBe(0);
    expect(said.ok).toBe(false);
    const words = said.error ?? "";
    expect(words).toMatch(ANOTHER);
    expect(words, "the refusal names 100%, a flat figure no side plays: the split 60 / 40 is in force").not.toMatch(/\b100 ?%/);
    expect(words, "the refusal does not name the split in force (60 / 40)").toMatch(/60 ?\/ ?40/);
    // Appendix C, greensomes: 60% of the lower course handicap, 40% of the higher. With the split back no flat box is drawn.
    expect(words, "not the ruling's sentence for a split in force (23 Dec, question 1)").toBe(
      "Changed to the 60 / 40 split on another screen. Your 45% was not saved.",
    );
    expect(said.changed?.allowance, "the refusal does not hand back the split held (0)").toBe(0);
  });

  it("F4c-w Greensomes with the committee's own 55 / 45: A saw a flat 50%, B took the flat figure off, A types 45%: refused naming the 55 / 45 split", async () => {
    await plain.stage.update({ where: { id: club.greensomes }, data: { allowanceWeights: COMMITTEE_SPLIT } });
    await storedElsewhere(club.greensomes, 0);
    const said = await pressed(club.greensomes, 45, DRAWN.greensomes);
    expect(await heldOn(club.greensomes), "45% was stored over the committee's split, which A never saw back in force").toBe(0);
    expect(said.ok).toBe(false);
    const words = said.error ?? "";
    // The committee's own split is the one in force (the card's "Handicap split" line), never the format's 60 / 40.
    expect(words, "the refusal names the format's split, not the committee's").not.toMatch(/60 ?\/ ?40/);
    expect(words, "not the ruling's sentence for the committee's split (23 Dec, question 1)").toBe(
      "Changed to the 55 / 45 split on another screen. Your 45% was not saved.",
    );
  });

  it("F4d Greensomes: A saw 50%, B stored 40%, A presses Back to the split: refused naming 40%, in the button's own words", async () => {
    await storedElsewhere(club.greensomes, 40);
    const said = await pressed(club.greensomes, 0, DRAWN.greensomes);
    expect(await heldOn(club.greensomes), "Back to the split took B's 40% off, which A never saw").toBe(40);
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "not the ruling's sentence: the pressed words are the button's, Back to the split (23 Dec, question 3)").toBe(
      "Changed to 40% on another screen. You pressed Back to the split: press it again to replace it.",
    );
  });

  it("F4e Greensomes: A saw a flat 100%, B went back to the split, A types 90%: refused, the split kept, 90% never written over it", async () => {
    await storedElsewhere(club.greensomes, 0);
    const said = await pressed(club.greensomes, 90, FLAT_FULL);
    // A flat 100% of the combined handicaps and the 60 / 40 split are never the same allowance (the head: the pair off 15 by
    // the split, off 26 at a flat 90%). Judged as one figure, 100 = 100, the press is "seen" and writes over a split A never saw.
    expect(await heldOn(club.greensomes), "90% was written over the split B went back to: a flat 100% was judged the same allowance as the split").toBe(0);
    expect(said.ok, "the press was answered Saved over a split A never saw").toBe(false);
    expect(said.error ?? "", "not the ruling's sentence for a split in force (23 Dec)").toBe(
      "Changed to the 60 / 40 split on another screen. Your 90% was not saved.",
    );
    expect(said.changed?.allowance, "the refusal does not hand back the split held (0)").toBe(0);
  });

  it("F4-C control: Best Ball with a committee figure held: A saw 80%, B stored 60%, A types 70%: refused naming 60%", async () => {
    await storedElsewhere(club.bestBall, 60);
    const said = await pressed(club.bestBall, 70, DRAWN.bestBall);
    expect(await heldOn(club.bestBall)).toBe(60);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toBe("Changed to 60% on another screen. You typed 70%: type it again to replace it.");
  });
});

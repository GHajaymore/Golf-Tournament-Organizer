import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";

/**
 * A CARD, A SET OF TEES, A TEE POLICY OR A PRIZE THAT MOVES BETWEEN THE CLUB'S READ AND ITS WRITE IS NOT WRITTEN OVER
 * (D19-UNTOUCHED-BOX; the Principal Engineer's review of the fix, 23 Dec 2026, items 1, 4 and 9; the Golf Product Lead's ruling of
 * 22 Dec 2026, rule 2 and "Forms still to cover"). Hard cases written by the Test Engineer, not the builder. Real rows.
 *
 *   LB-C   `saveClubCourse` judges the press on one read of the course and writes guarded by a SECOND read: a stroke-index set
 *          another organizer saved between the two is judged as if it were not there, then written over, because the guard
 *          matches the newer row (review item 1).
 *   LB-T   `saveTee` the same: the rating and slope are judged on one read, and the WHERE of the write holds a second (item 1).
 *   LB-TP  `saveTournamentSettings`: a policy sent as the club held it at the read (a resend after a lost answer, rule 4) is
 *          judged "no change", so it is written with no guard, and a policy another organizer chose in between is put back
 *          (item 4).
 *   LB-PF  `updatePrize`: a figure that moves at both of the door's writes falls through to "That prize isn't in this
 *          tournament", which is not the reason; the reason is a figure on another screen (item 9).
 *
 * THE OTHER PHONE LANDS BETWEEN THE READ AND THE WRITE (`landsFreely`, `lands-in-between.ts`): a hook on the app's own client,
 * on the very row the door reads, runs it at the moment the row says. PACE "read before the lock": a landing BEFORE the door opens
 * proves nothing, so each lands only after the door's first read of the row has answered. The landing asks for the row WITHOUT
 * waiting (`FOR UPDATE SKIP LOCKED`): a door that already holds the row is the press it is staged in, and then the other phone
 * stores its figure after the press has answered ("held off"), which is right. Either way, a press is never answered yes while a
 * figure it never saw sat between its read and its write.
 *
 * RED on c4ad069bb, every row, and the first failing line is the fault: the newer figure is written over (LB-C, LB-T, LB-TP), or
 * the refusal names no figure (LB-PF).
 *
 *   npx vitest run --config vitest.audit.config.ts a-card-a-tee-or-a-policy-moved
 */

/**
 * The staging. `at` is asked at every operation of `model` that names `id`, before it runs and after it has answered; what it
 * hands back (if anything) is the other phone's write, run there and then.
 */
type Phase = "before" | "after";
const gap = vi.hoisted(() => ({
  model: "",
  id: "",
  at: null as null | ((phase: "before" | "after", operation: string, answered: unknown) => (() => Promise<unknown>) | null),
}));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const names = (args: unknown) => gap.id !== "" && JSON.stringify((args as { where?: unknown } | undefined)?.where ?? {}).includes(gap.id);
  return {
    prisma: new Client().$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            const watched = gap.at !== null && model === gap.model && names(args);
            const before = watched ? gap.at!("before", operation, undefined) : null;
            if (before) await landsFreely(before);
            const answered = await query(args);
            const after = watched && gap.at ? gap.at("after", operation, answered) : null;
            if (after) await landsFreely(after);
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

const { saveClubCourse, saveTee } = await import("@/app/actions/courses");
const { saveTournamentSettings } = await import("@/app/actions/settings");
const { updatePrize } = await import("@/app/actions/tournament");
type Card = Parameters<typeof saveClubCourse>[0];

/** The plain client, for set-up, the other phone and clean-up: never hooked. */
const plain = new PrismaClient();
const MARK = "zz-card-tee-between-audit";
const RUN = `${process.pid}`;
const ids = { org: "", event: "", course: "", tee: "", prize: "" };

/** A card `cardRefusal` takes (pars not in order, no four par 5s together; par 71), and two stroke-index sets for it. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const YARDS = PARS.map((p) => p * 95);
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** Another organizer's correction: the 1st and the 2nd swapped. */
const SI_THEIRS = [3, 7, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** This secretary's: the 3rd and the 4th swapped, over the set they saw. */
const SI_MINE = [7, 3, 1, 11, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const LOOK_AGAIN = /on another screen\. Look again before saving\./;

async function scrub() {
  await plain.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.course.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await plain.user.create({ data: { email, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  ids.org = (await plain.organization.create({ data: { name: `${MARK} club`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  ids.event = (
    await plain.event.create({
      data: {
        organizationId: ids.org, name: `${MARK} Autumn Open`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${RUN}`, teePolicy: "own",
      },
    })
  ).id;
  await plain.account.create({ data: { eventId: ids.event, email, name: `${MARK} secretary`, role: "admin" } });
  await plain.stage.create({ data: { eventId: ids.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  ids.course = (
    await plain.course.create({
      data: { organizationId: ids.org, name: `${MARK} Brackenholm`, city: "Zedbury", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
    })
  ).id;
  ids.tee = (await plain.tee.create({ data: { courseId: ids.course, name: "White", gender: "any", courseRating: 71.2, slopeRating: 131, par: 71 } })).id;
  ids.prize = (await plain.prize.create({ data: { eventId: ids.event, category: "Runner-up", amount: 20 } })).id;
  session = { eventId: ids.event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await plain.$disconnect();
  }
});

beforeEach(async () => {
  gap.model = "";
  gap.id = "";
  gap.at = null;
  // As the club holds it before anybody else's change: what this secretary's screen was drawn with.
  await plain.course.update({ where: { id: ids.course }, data: { pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI) } });
  await plain.tee.update({ where: { id: ids.tee }, data: { name: "White", courseRating: 71.2, slopeRating: 131 } });
  await plain.event.update({ where: { id: ids.event }, data: { teePolicy: "own" } });
  await plain.prize.update({ where: { id: ids.prize }, data: { amount: 20 } });
});

const READS = ["findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow", "findMany"];
type Landing = "in between" | "held off" | "not staged";

/**
 * The other phone's write to one row of `table`, staged once, the moment `when` says: taken in between when nothing holds the row,
 * otherwise held off (the door holds it, and the other phone stores after the press).
 */
function stageOnce(
  model: string,
  table: string,
  id: string,
  when: (phase: Phase, operation: string, answered: unknown) => boolean,
  write: (tx: Prisma.TransactionClient) => Promise<unknown>,
): { landed: () => Landing } {
  let landed: Landing = "not staged";
  gap.model = model;
  gap.id = id;
  gap.at = (phase, operation, answered) => {
    if (landed !== "not staged" || !when(phase, operation, answered)) return null;
    return async () => {
      const took = await plain.$transaction(async (tx) => {
        const free = await tx.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM "${table}" WHERE id = $1 FOR UPDATE SKIP LOCKED`, id);
        if (free.length === 0) return false;
        await write(tx);
        return true;
      });
      landed = took ? "in between" : "held off";
    };
  };
  return { landed: () => landed };
}
/** The moment the door's first read of the row has answered. */
const afterTheFirstRead = (phase: Phase, operation: string) => phase === "after" && READS.includes(operation);

const card = async () => {
  const c = await plain.course.findUniqueOrThrow({ where: { id: ids.course }, select: { pars: true, strokeIndex: true } });
  return { pars: JSON.parse(c.pars) as number[], strokeIndex: JSON.parse(c.strokeIndex) as number[] };
};
const tee = () => plain.tee.findUniqueOrThrow({ where: { id: ids.tee }, select: { name: true, courseRating: true, slopeRating: true } });
const policy = async () => (await plain.event.findUniqueOrThrow({ where: { id: ids.event }, select: { teePolicy: true } })).teePolicy;
const amountHeld = async () => (await plain.prize.findUniqueOrThrow({ where: { id: ids.prize }, select: { amount: true } })).amount;

describe("the course card: a stroke-index set saved between the club's read and its write (review item 1)", () => {
  it("LB-C the 3rd and 4th swapped having seen the set as drawn; the club reads that set; another organizer's 1st-and-2nd swap lands before the write: refused, theirs kept", async () => {
    const staged = stageOnce("Course", "Course", ids.course, afterTheFirstRead, (tx) =>
      tx.course.update({ where: { id: ids.course }, data: { strokeIndex: JSON.stringify(SI_THEIRS) } }),
    );
    const said = await saveClubCourse(
      saw({ id: ids.course, name: `${MARK} Brackenholm`, city: "Zedbury", pars: PARS, yards: YARDS, strokeIndex: SI_MINE } as Card, { pars: PARS, strokeIndex: SI }),
    );
    const how = staged.landed();
    expect(how, "STAGING: the door never read this course, so the other organizer's set never landed and this proves nothing").not.toBe("not staged");
    if (how === "held off") {
      // The door held the course from its read to its write: the other organizer's set is stored after the press, as it would be.
      expect(said.ok, `the press held the course and saw the set as drawn, so it was right to be stored, and was refused: ${said.error ?? ""}`).toBe(true);
      return;
    }
    expect(await card(), "the secretary's set was written over the one another organizer saved between the club's read and its write").toEqual({ pars: PARS, strokeIndex: SI_THEIRS });
    expect(said.ok, "the press was answered yes, though a set it never saw was held when it wrote").toBe(false);
    // The same press, refused for the same reason, as CC-R2 (`a-figure-typed-over-a-changed-one-is-refused.audit.test.ts`): when
    // the other organizer's save landed does not change what the secretary is told.
    expect(said.error ?? "", "the refusal is not the ruling's whole-form sentence").toMatch(LOOK_AGAIN);
    // The Golf Product Lead, "Three sentences, 23 Dec", section 2: the sentence line 604 already says, never CARD_CHANGED ("Open
    // the course again" throws the typing away), with `changed` carrying the set now held so the next press travels with it.
    expect(said.error ?? "", "the refusal does not name the stroke indexes").toContain("The stroke indexes of");
    expect(said.error, "the refusal is not the ruling's look-again sentence").toBe(
      `The stroke indexes of ${MARK} Brackenholm were changed on another screen. Look again before saving.`,
    );
    expect(said.error ?? "", "a press that said what it saw was answered CARD_CHANGED").not.toMatch(/while you were saving/);
    const held: unknown = said.changed?.strokeIndex;
    expect(typeof held === "string" ? JSON.parse(held) : held, "the answer does not hand the screen the other organizer's set").toEqual(SI_THEIRS);
  });
});

describe("a set of tees: a rating and slope saved between the club's read and its write (review item 1)", () => {
  it("LB-T 71.0 typed having seen 71.2 / 131; the club reads 71.2 / 131; another organizer's slope 135 lands before the write: refused naming 135, theirs kept", async () => {
    const staged = stageOnce("Tee", "Tee", ids.tee, afterTheFirstRead, (tx) => tx.tee.update({ where: { id: ids.tee }, data: { slopeRating: 135 } }));
    const said = await saveTee(ids.course, saw({ name: "White", gender: "any", courseRating: 71.0, slopeRating: 131, par: 71 }, { courseRating: 71.2, slopeRating: 131 }), ids.tee);
    const how = staged.landed();
    expect(how, "STAGING: the door never read these tees, so the other organizer's slope never landed and this proves nothing").not.toBe("not staged");
    if (how === "held off") {
      expect(said.ok, `the press held the tees and saw 71.2 / 131, so it was right to be stored, and was refused: ${said.error ?? ""}`).toBe(true);
      return;
    }
    expect(await tee(), "71.0 / 131 was written over the slope of 135 another organizer saved between the club's read and its write").toEqual({ name: "White", courseRating: 71.2, slopeRating: 135 });
    expect(said.ok, "the press was answered yes, though a slope it never saw was held when it wrote").toBe(false);
    expect(said.error ?? "", "the refusal does not name the slope now held").toMatch(/\b135\b/);
    expect(said.error ?? "").toMatch(LOOK_AGAIN);
  });
});

describe("the tee policy: one sent as the club held it is still never written over a newer one (review item 4)", () => {
  it("LB-TP one set for everyone was stored and its answer lost; sent again; another organizer's 'each flight' lands before the write: the club keeps theirs", async () => {
    // The first press (one set for everyone, chosen over "own") reached the club; its answer did not come back.
    await plain.event.update({ where: { id: ids.event }, data: { teePolicy: "one" } });
    const staged = stageOnce(
      "Event",
      "Event",
      ids.event,
      // The door's own read of the tournament: the first that answers with its tee policy.
      (phase, operation, answered) => afterTheFirstRead(phase, operation) && !!answered && typeof answered === "object" && "teePolicy" in answered,
      (tx) => tx.event.update({ where: { id: ids.event }, data: { teePolicy: "flight" } }),
    );
    // The screen sends it again, as it was chosen: what was on the card when the choice was made, and the choice.
    const said = await saveTournamentSettings(saw({ teePolicy: "one" as const }, { teePolicy: "own" }));
    const how = staged.landed();
    expect(how, "STAGING: the door never read the tournament's tee policy, so the other organizer's never landed and this proves nothing").not.toBe("not staged");
    if (how === "held off") {
      expect(said.ok, `the press held the tournament and the club held its policy, so it was Saved by rule 4, and was refused: ${said.error ?? ""}`).toBe(true);
      return;
    }
    expect(await policy(), "the resent policy was written, with no guard, over the one another organizer chose between the club's read and its write").toBe("flight");
    // Saved (rule 4: the club held it when the press was read, and nothing of it is written) or refused naming theirs: either is
    // true. What is never true is a yes that wrote "one" over "flight".
    if (!said.ok) {
      expect(said.error ?? "", "the refusal does not name the policy now held").toMatch(/flight may play its own tees/i);
      expect(said.error ?? "").toMatch(LOOK_AGAIN);
    }
  });
});

describe("the tee policy chosen over the one seen: another screen's, stored after the club's read, is never written over (the join with main's lock, 23 Dec)", () => {
  it("LB-TP2 one set for everyone chosen having seen 'own', which the club reads; another organizer's 'each flight' lands before the write: refused naming theirs, theirs kept", async () => {
    // The change takes the Event lock and asks the rounds rule again behind it; neither reads the policy again. The write's own guard does.
    const staged = stageOnce(
      "Event",
      "Event",
      ids.event,
      (phase, operation, answered) => afterTheFirstRead(phase, operation) && !!answered && typeof answered === "object" && "teePolicy" in answered,
      (tx) => tx.event.update({ where: { id: ids.event }, data: { teePolicy: "flight" } }),
    );
    const said = await saveTournamentSettings(saw({ teePolicy: "one" as const }, { teePolicy: "own" }));
    const how = staged.landed();
    expect(how, "STAGING: the door never read the tournament's tee policy, so the other organizer's never landed and this proves nothing").not.toBe("not staged");
    if (how === "held off") {
      expect(said.ok, `the press held the tournament and saw the policy held, so it was right to be stored, and was refused: ${said.error ?? ""}`).toBe(true);
      return;
    }
    expect(await policy(), "the policy chosen was written over the one another organizer saved between the club's read and its write").toBe("flight");
    expect(said.ok, "the press was answered yes, though a policy it never saw was held when it wrote").toBe(false);
    expect(said.error ?? "", "the refusal does not name the policy now held").toMatch(/flight may play its own tees/i);
    expect(said.error ?? "").toMatch(LOOK_AGAIN);
    expect(said.changed, "the answer does not hand the screen the policy now held").toEqual({ teePolicy: "flight" });
  });
});

describe("any other setting a screen says it showed is held to the same (Event details in the new look, 27 Dec 2026)", () => {
  const board = async () => (await plain.event.findUniqueOrThrow({ where: { id: ids.event }, select: { leaderboardVisibility: true } })).leaderboardVisibility;
  const staffOnly = () =>
    stageOnce(
      "Event",
      "Event",
      ids.event,
      (phase, operation, answered) => afterTheFirstRead(phase, operation) && !!answered && typeof answered === "object" && "leaderboardVisibility" in answered,
      (tx) => tx.event.update({ where: { id: ids.event }, data: { leaderboardVisibility: "staff" } }),
    );
  const wasStaged = (staged: ReturnType<typeof staffOnly>) => expect(staged.landed(), "STAGING: the other organizer's choice never landed, so this proves nothing").toBe("in between");
  beforeEach(async () => void (await plain.event.update({ where: { id: ids.event }, data: { leaderboardVisibility: "participants" } })));

  it("LB-LV anyone with the link chosen having seen 'participants'; 'organizers only' lands before the write: refused naming it, and it stays", async () => {
    const staged = staffOnly();
    const said = await saveTournamentSettings(saw({ leaderboardVisibility: "public" as const }, { leaderboardVisibility: "participants" }));
    wasStaged(staged);
    expect(await board(), "a board closed between the club's read and its write was opened to everybody").toBe("staff");
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(/^Who can see the leaderboard was changed to “Organizers only” on another screen\./);
    expect(said.error ?? "").toMatch(LOOK_AGAIN);
    expect(said.changed).toEqual({ leaderboardVisibility: "staff" });
  });

  it("LB-LV2 sent as the club holds it, so nothing of it is changed; 'organizers only' lands before the write: it stays", async () => {
    const staged = staffOnly();
    await saveTournamentSettings(saw({ leaderboardVisibility: "participants" as const, voiceEntry: false }, { leaderboardVisibility: "participants", voiceEntry: true }));
    wasStaged(staged);
    expect(await board(), "a setting nobody changed was written over the one another organizer chose").toBe("staff");
  });
});

describe("a prize amount that moves at both of the door's writes is refused for that reason (review item 9)", () => {
  it("LB-PF 25 typed having seen 20; 40 lands before each write, 20 between them: refused naming 40, never 'That prize isn't in this tournament'", async () => {
    let writes = 0;
    let landings = 0;
    const moveTo = (amount: number) => async () => {
      await plain.prize.update({ where: { id: ids.prize }, data: { amount } });
      landings += 1;
    };
    gap.model = "Prize";
    gap.id = ids.prize;
    gap.at = (phase, operation) => {
      if (operation !== "updateMany") return null;
      if (phase === "before") return moveTo(40);
      writes += 1;
      // Between the two writes the other phone goes back to 20, so the door's second read finds what the secretary saw.
      return writes === 1 ? moveTo(20) : null;
    };
    const said = await updatePrize(ids.prize, saw({ amount: 25 }, { amount: 20 }));
    expect(landings, "STAGING: the door did not write this prize twice, so the figure never moved at both writes").toBeGreaterThanOrEqual(2);
    expect(await amountHeld(), "25 was written over a 40 the secretary never saw").toBe(40);
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal says the prize is not in this tournament, which is not the reason").not.toMatch(/isn't in this tournament/);
    expect(said.error ?? "", "the refusal does not name the 40, in the ruling's words").toMatch(
      /^Changed to \$40(\.00)? on another screen\. You typed \$25(\.00)?: type it again to replace it\.$/,
    );
  });
});

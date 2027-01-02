import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";

/**
 * A SAVE AT THE COURSES DESK PUTS BACK NOTHING ANOTHER DESK CHANGED MEANWHILE, AND VERIFY CARD IS OVER THE CARD THAT WAS SEEN
 * (the QA & Test Director's conditions for the Courses room, 2 Jan 2027, breaks 2 and 3). Written by the Test Engineer, not the
 * builder. Real rows.
 *
 * The Rules a card is held to: the stroke index says where handicap strokes are given and the par what a net score is counted
 * against (Rules of Golf 3.3b, and the Rules of Handicapping, Appendix E), so neither may move under a desk that never saw it.
 *
 *   KD-1  a par typed, sent as the room sends it (the name, the town and the unit NOT sent: nobody typed in them); another desk's
 *         new name, town and unit land between the club's read and its write: the par is stored, and theirs stay.
 *   KD-2  a slope typed, the set's name and who it is rated for not sent; another desk's land in between: the slope is stored,
 *         and theirs stay.
 *   KD-3  a course's name typed; another desk's par lands in between: the par is theirs still, and this desk is never answered yes
 *         with nothing said while its name is not stored.
 *   KD-4  a set's name typed; another desk's slope lands in between: the slope is theirs, the name is the one typed.
 *   CV-1  Verify card saying the card as it was drawn, after another desk changed a stroke index: refused in the look-again words,
 *         nothing marked. Then saying the card now held: marked, with who.
 *   CV-2  Verify card saying nothing of what it saw (nothing, a half, a thing that is not a record): refused, nothing marked.
 *   CV-3  Verify card saying the card the club reads; another desk's par lands between that read and the mark: nothing marked.
 *
 * THE OTHER DESK LANDS BETWEEN THE READ AND THE WRITE (`landsFreely`, `lands-in-between.ts`), staged as
 * `a-card-a-tee-or-a-policy-moved-between-the-read-and-the-write.audit.test.ts` stages it: a hook on the app's own client, on the row
 * the door reads, after its first read of that row has answered. A landing before the door opens proves nothing of the door.
 *
 *   npx vitest run --config vitest.audit.config.ts the-course-doors-keep-what-another-desk-changed
 */

type Phase = "before" | "after";
const gap = vi.hoisted(() => ({
  model: "",
  id: "",
  at: null as null | ((phase: "before" | "after", operation: string) => (() => Promise<unknown>) | null),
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
            const before = watched ? gap.at!("before", operation) : null;
            if (before) await landsFreely(before);
            const answered = await query(args);
            const after = watched && gap.at ? gap.at("after", operation) : null;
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

const { saveClubCourse, saveTee, verifyCourseCard } = await import("@/app/actions/courses");
type Card = Parameters<typeof saveClubCourse>[0];
type TeeSet = Parameters<typeof saveTee>[1];
type Press = Parameters<typeof verifyCourseCard>[1];

/** The plain client, for set-up, the other desk and clean-up: never hooked. */
const plain = new PrismaClient();
const MARK = "zz-course-doors-other-desk-audit";
const RUN = `${process.pid}`;
const ids = { org: "", event: "", course: "", tee: "" };
const NAME = `${MARK} Brackenholm`;
const WHO = `${MARK} secretary`;

/** A card `cardRefusal` takes (pars not in order, no four par 5s together; par 71). */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const YARDS = PARS.map((p) => p * 95);
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** This desk's correction: the 1st a par 5 and the 2nd a par 4. Still 71. */
const PARS_MINE = [5, 4, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
/** The other desk's: the 17th a par 5 and the 18th a par 3. Still 71. */
const PARS_THEIRS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 5, 3];
/** The other desk's stroke indexes: the 1st and the 2nd swapped. */
const SI_THEIRS = [3, 7, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const LOOK_AGAIN = /on another screen\. Look again before saving\./;

async function scrub() {
  await plain.event.deleteMany({ where: { name: { startsWith: MARK } } });
  const clubs = await plain.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  await plain.course.deleteMany({ where: { organizationId: { in: clubs.map((c) => c.id) } } });
  await plain.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await plain.user.create({ data: { email, name: WHO, emailVerifiedAt: new Date() } });
  ids.org = (await plain.organization.create({ data: { name: `${MARK} club`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  ids.event = (
    await plain.event.create({
      data: {
        organizationId: ids.org, name: `${MARK} Autumn Open`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${RUN}`, teePolicy: "own",
      },
    })
  ).id;
  await plain.account.create({ data: { eventId: ids.event, email, name: WHO, role: "admin" } });
  await plain.stage.create({ data: { eventId: ids.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  ids.course = (
    await plain.course.create({
      data: { organizationId: ids.org, name: NAME, city: "Zedbury", distanceUnit: "yards", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
    })
  ).id;
  ids.tee = (await plain.tee.create({ data: { courseId: ids.course, name: "White", gender: "any", courseRating: 71.2, slopeRating: 131, par: 71 } })).id;
  session = { eventId: ids.event, email, viewRole: "admin", name: WHO, role: "admin", userId: user.id, accountId: "" };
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
  // As the club holds it before anybody else's change: what this desk's screen was drawn with.
  await plain.course.update({
    where: { id: ids.course },
    data: { name: NAME, city: "Zedbury", distanceUnit: "yards", pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), verifiedAt: null, verifiedBy: "" },
  });
  await plain.tee.update({ where: { id: ids.tee }, data: { name: "White", gender: "any", courseRating: 71.2, slopeRating: 131 } });
});

const READS = ["findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow", "findMany"];
type Landing = "in between" | "held off" | "not staged";

/** The other desk's write to one row of `table`, staged once, the moment the door's first read of that row has answered. */
function landsAfterTheFirstRead(table: "Course" | "Tee", id: string, write: (tx: Prisma.TransactionClient) => Promise<unknown>): { landed: () => Landing } {
  let landed: Landing = "not staged";
  gap.model = table;
  gap.id = id;
  gap.at = (phase: Phase, operation: string) => {
    if (landed !== "not staged" || phase !== "after" || !READS.includes(operation)) return null;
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
/** None of these doors holds the row between its read and its write, so the other desk's change is in before the write or the row proves nothing. */
const STAGED = "STAGING: the other desk's change did not land between the door's read and its write, so this proves nothing of the door";

const course = async () => {
  const c = await plain.course.findUniqueOrThrow({ where: { id: ids.course } });
  return { name: c.name, city: c.city, distanceUnit: c.distanceUnit, pars: JSON.parse(c.pars) as number[], strokeIndex: JSON.parse(c.strokeIndex) as number[] };
};
const checked = async () => {
  const c = await plain.course.findUniqueOrThrow({ where: { id: ids.course }, select: { verifiedAt: true, verifiedBy: true } });
  return { marked: c.verifiedAt !== null, by: c.verifiedBy };
};
const tee = () => plain.tee.findUniqueOrThrow({ where: { id: ids.tee }, select: { name: true, gender: true, courseRating: true, slopeRating: true } });
const AS_DRAWN = { pars: PARS, strokeIndex: SI };

describe("a card or a set of tees saved here leaves the words another desk changed meanwhile", () => {
  it("KD-1 a par typed and only the pars sent; another desk's name, town and unit land before the write: the par is stored and theirs stay", async () => {
    const theirs = { name: `${NAME} Old`, city: "Zedmouth", distanceUnit: "metres" };
    const staged = landsAfterTheFirstRead("Course", ids.course, (tx) => tx.course.update({ where: { id: ids.course }, data: theirs }));
    const said = await saveClubCourse(saw({ id: ids.course, pars: PARS_MINE } as Card, AS_DRAWN));
    expect(staged.landed(), STAGED).toBe("in between");
    expect(said.ok, `a par typed over the card as it was seen was not saved: ${said.error ?? ""}`).toBe(true);
    const held = await course();
    expect(held.pars, "CONTROL: the par typed here was not stored").toEqual(PARS_MINE);
    expect({ name: held.name, city: held.city, distanceUnit: held.distanceUnit }, "a card saved here put back the name, the town or the unit another desk had changed").toEqual(theirs);
    expect(held.strokeIndex, "the stroke indexes nobody sent were written").toEqual(SI);
  });

  it("KD-2 a slope typed and only the slope sent; another desk's name for the set and who it is rated for land before the write: the slope is stored and theirs stay", async () => {
    const staged = landsAfterTheFirstRead("Tee", ids.tee, (tx) => tx.tee.update({ where: { id: ids.tee }, data: { name: "Zz Ruby", gender: "women" } }));
    const said = await saveTee(ids.course, saw({ slopeRating: 133 } as TeeSet, { courseRating: 71.2, slopeRating: 131 }), ids.tee);
    expect(staged.landed(), STAGED).toBe("in between");
    expect(said.ok, `a slope typed over the figures as they were seen was not saved: ${said.error ?? ""}`).toBe(true);
    expect(await tee(), "a slope saved here put back the name of the set or who it is rated for, or was not stored").toEqual({ name: "Zz Ruby", gender: "women", courseRating: 71.2, slopeRating: 133 });
  });
});

describe("a name saved here never puts back a par or a slope another desk changed meanwhile", () => {
  it("KD-3 the course's name typed; another desk's par lands before the write: the par is theirs, and this desk is told if its name was not stored", async () => {
    const staged = landsAfterTheFirstRead("Course", ids.course, (tx) => tx.course.update({ where: { id: ids.course }, data: { pars: JSON.stringify(PARS_THEIRS) } }));
    const said = await saveClubCourse(saw({ id: ids.course, name: `${NAME} Links` } as Card, AS_DRAWN));
    expect(staged.landed(), STAGED).toBe("in between");
    const held = await course();
    expect(held.pars, "SERIOUS: a rename put back the pars another desk had changed, and every net score on the course moves").toEqual(PARS_THEIRS);
    expect(held.strokeIndex).toEqual(SI);
    // Either answer is right: the name is stored beside their card, or the press is refused in the look-again words and stores nothing.
    if (said.ok) expect(held.name, "answered yes, and the name typed is not stored").toBe(`${NAME} Links`);
    else {
      expect(said.error ?? "", "refused, and not in the look-again words").toMatch(LOOK_AGAIN);
      expect(held.name, "refused, and the name was stored all the same").toBe(NAME);
    }
  });

  it("KD-4 the set's name typed; another desk's slope of 135 lands before the write: the slope is 135 and the name is the one typed", async () => {
    const staged = landsAfterTheFirstRead("Tee", ids.tee, (tx) => tx.tee.update({ where: { id: ids.tee }, data: { slopeRating: 135 } }));
    const said = await saveTee(ids.course, saw({ name: "Zz Amber" } as TeeSet, { courseRating: 71.2, slopeRating: 131 }), ids.tee);
    expect(staged.landed(), STAGED).toBe("in between");
    const held = await tee();
    expect(held.slopeRating, "SERIOUS: a rename put back the slope another desk had changed, and every Course Handicap off these tees moves").toBe(135);
    expect(held.courseRating).toBe(71.2);
    if (said.ok) expect(held.name, "answered yes, and the name typed is not stored").toBe("Zz Amber");
    else expect(said.error ?? "", "refused, and not in the look-again words").toMatch(LOOK_AGAIN);
  });
});

describe("Verify card marks only the card the desk saw", () => {
  it("CONTROL: the card as the club holds it, said whole, is marked, with who", async () => {
    const said = await verifyCourseCard(ids.course, { saw: AS_DRAWN });
    expect(said.ok, said.error ?? "").toBe(true);
    expect(await checked()).toEqual({ marked: true, by: WHO });
  });

  it("CV-1 a stroke index changed by another desk since the screen was drawn: refused in the look-again words, nothing marked; over the card now held it is marked", async () => {
    await plain.course.update({ where: { id: ids.course }, data: { strokeIndex: JSON.stringify(SI_THEIRS) } });
    const said = await verifyCourseCard(ids.course, { saw: AS_DRAWN });
    expect(await checked(), "a card nobody at this desk had seen is marked as checked").toEqual({ marked: false, by: "" });
    expect(said.ok, "the press was answered yes").toBe(false);
    expect(said.error, "the refusal is not the look-again sentence for the card").toBe(`The card of ${NAME} was changed on another screen. Look again before saving.`);
    // The same for a par.
    await plain.course.update({ where: { id: ids.course }, data: { strokeIndex: JSON.stringify(SI), pars: JSON.stringify(PARS_THEIRS) } });
    expect((await verifyCourseCard(ids.course, { saw: AS_DRAWN })).ok, "a changed par was marked as checked").toBe(false);
    expect((await checked()).marked).toBe(false);
    // The screen is drawn again with the card now held, and the next press is over that one.
    const again = await verifyCourseCard(ids.course, { saw: { pars: PARS_THEIRS, strokeIndex: SI } });
    expect(again.ok, again.error ?? "").toBe(true);
    expect(await checked()).toEqual({ marked: true, by: WHO });
  });

  it("CV-2 a press that does not say both halves of the card it saw marks nothing", async () => {
    const silent: Array<[string, Press | undefined]> = [
      ["nothing at all", undefined],
      ["no record", {}],
      ["an empty record", { saw: {} }],
      ["the pars alone", { saw: { pars: PARS } }],
      ["the stroke indexes alone", { saw: { strokeIndex: SI } }],
      ["only the name", { saw: { name: NAME } }],
      ["a list, not a record of the card", { saw: [PARS, SI] } as unknown as Press],
      ["words, not a record", { saw: "pars" } as unknown as Press],
      ["a card too long to be one", { saw: { pars: new Array(400).fill(4), strokeIndex: SI } }],
    ];
    for (const [how, press] of silent) {
      const said = await verifyCourseCard(ids.course, press);
      expect(await checked(), `${how}: the card is marked as checked by a press that never said what it saw`).toEqual({ marked: false, by: "" });
      expect(said.ok, `${how}: answered yes`).toBe(false);
      expect(said.error ?? "", `${how}: not refused in words a desk can act on`).toMatch(LOOK_AGAIN);
    }
  });

  it("CV-3 the card said is the card the club reads; another desk's par lands before the mark: nothing is marked, and the desk is told to look again", async () => {
    const staged = landsAfterTheFirstRead("Course", ids.course, (tx) => tx.course.update({ where: { id: ids.course }, data: { pars: JSON.stringify(PARS_THEIRS) } }));
    const said = await verifyCourseCard(ids.course, { saw: AS_DRAWN });
    expect(staged.landed(), STAGED).toBe("in between");
    expect((await course()).pars, "CONTROL: the other desk's par is not held").toEqual(PARS_THEIRS);
    expect(await checked(), "a card changed between the club's read and its mark is marked as checked, and nobody saw it").toEqual({ marked: false, by: "" });
    expect(said.ok, "the press was answered yes").toBe(false);
    expect(said.error ?? "").toMatch(LOOK_AGAIN);
  });
});

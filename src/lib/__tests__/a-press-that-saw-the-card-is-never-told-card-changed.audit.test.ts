import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";
import type { PlayedCardChoice } from "@/lib/domain/course-payload";
import { directorySourceUrl } from "@/lib/domain/course-directory";
import { noticeTakeShows } from "./the-notice-take-shows";

/**
 * NO PRESS THAT SAID WHAT IT SAW IS EVER ANSWERED CARD_CHANGED, BY ANY PATH (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling
 * "Two more, 23 Dec", section 1). Hard cases written by the Test Engineer, not the builder. Real rows.
 *
 *   LB-K    `saveClubCourse` with "keep history" chosen, a press that said what it saw, and another organizer's stroke indexes landed
 *           between the door's read and its keep-history check (today line 428 answers CARD_CHANGED, "Open the course again", which
 *           throws the typing away): refused in the look-again sentence, `changed` holding their set, NOTHING copied onto the played
 *           tournament and no link cut. LB-K-r the same, landed just after the door's first read of the card (as LB-C lands).
 *   LB-K2   The same press again, having seen the new set, the typing and the "keep history" answer kept: stored, the played tournament
 *           keeps the card it was scored on, and the question about played rounds is not asked a second time.
 *   LB-S1   `applySourceCard` (Take the directory's card) saying it saw the card Check source compared, another organizer's pars stored
 *           since: refused in the Check source sentence, the card as they left it. LB-S1k its own keep-history path, landed inside the
 *           keep-history step: the same sentence, nothing copied, nothing cut. LB-S1w their pars land BETWEEN the door's one read
 *           and `writeScoringCard` (staged from the mocked directory fetch): the same sentence, `changed` their card, nothing written
 *           (the mapping of the write's CARD_CHANGED, and a second read of the course, are proven by this row alone).
 *   LB-S2   It saw the card the club holds: the directory's card is taken.
 *   LB-S3   Sent again after a lost answer, the club already holding the directory's card: Saved, nothing written (rule 4), the
 *           answer `already: true`, and the screen says exactly "<course> already matches the directory. Nothing was changed." with
 *           no "now", no "checked by you" and no keep-history tail (Golf, "Check source wording, 23 Dec").
 *   LB-S3b  Another organizer took the directory's card first (their press the CONTROL: "now matches the directory, and is marked as
 *           checked by you"); this secretary, whose list was drawn before, presses Take: Saved, `already`, nothing written, the
 *           checked-by stamp still theirs, the same sentence as LB-S3.
 *   LB-S4   A press that says nothing of what it saw: CARD_CHANGED, word for word (the Principal Engineer's design of 23 Dec); never written.
 *           LB-S4b the same of one that does not say the directory's card it was shown (D22, `shown`).
 *
 * LB-S1 TO LB-S4 (AND LB-S1w) ARE BUILT TO THE PRINCIPAL ENGINEER'S DESIGN of 23 Dec (`design-check-source-saw-2026-12-23.md`):
 * `applySourceCard(courseId, played, { saw: { pars, strokeIndex } })`, `saw` the card Check source compared (its `compared`), the
 * shape `a-press-says-what-it-saw.ts` chose for a door with positional arguments. `takeTheDirectorysCard` below keeps the later
 * arguments optional only so that LB-S4 can press the door as a page open across a release does.
 *
 * THE OTHER ORGANIZER'S SAVE LANDS BETWEEN THE READ AND THE CHECK (`landsFreely`, `lands-in-between.ts`, as in
 * `a-card-a-tee-or-a-policy-moved-between-the-read-and-the-write.audit.test.ts`): a hook on the app's own client runs it at the moment
 * the row says, asking for the course WITHOUT waiting (`FOR UPDATE SKIP LOCKED`). A door that already holds the course is answered
 * "held off": the other save is stored after the press, and the press was right to be stored. PACE "read before the lock": each
 * landing is after the door's read of the card, never before the door opens.
 *
 * Expected on 0fea44f2b (NOT RUN here; the desktop runs no tests): LB-K red on CARD_CHANGED; LB-K-r red on the card written over and
 * the old card copied onto the played tournament; LB-K2 green (a control of the second press); LB-S1 red (the directory's card taken
 * over theirs); LB-S1w red on CARD_CHANGED (the write's guard keeps their card, its answer is not mapped); LB-S1k red on CARD_CHANGED; LB-S2 green (control); LB-S3 red (the card stamped checked again); LB-S4 red (taken).
 *
 *   npx vitest run --config vitest.audit.config.ts a-press-that-saw-the-card
 */

type Phase = "before" | "after";
type Seen = { phase: Phase; model: string; operation: string; args: unknown; answered: unknown };
const gap = vi.hoisted(() => ({ at: null as null | ((seen: Seen) => (() => Promise<unknown>) | null) }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  return {
    prisma: new Client().$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            const before = gap.at ? gap.at({ phase: "before", model: String(model), operation, args, answered: undefined }) : null;
            if (before) await landsFreely(before);
            const answered = await query(args);
            const after = gap.at ? gap.at({ phase: "after", model: String(model), operation, args, answered }) : null;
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

/** The directory's card for this course, mocked: what the app does with the card it is handed is the subject, not the network. */
const directory = vi.hoisted(() => {
  // The 17th a par 5 (par 72); stroke indexes as the club's own.
  const pars = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4];
  return {
    id: "zz-two-more-card-audit-directory",
    pars,
    strokeIndex: [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14],
    yards: pars.map((p) => p * 95 + 5),
  };
});
/**
 * LB-S1w: the other organizer's save, run once at the moment the door asks the directory for its card (after the door's one read
 * of the course, before `writeScoringCard`), as the Principal Engineer's design says to land it.
 */
const asked = vi.hoisted(() => ({ then: null as null | (() => Promise<unknown>) }));
vi.mock("@/lib/services/course-directory", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/course-directory")>();
  const { landsFreely } = await import("./lands-in-between");
  return {
    ...real,
    fetchLiveDirectoryCourse: async (id: string) => {
      if (id !== directory.id) return null;
      const land = asked.then;
      asked.then = null;
      if (land) await landsFreely(land);
      return {
        id, name: "zz Brackenholm (directory)", city: "Zedbury", state: "", country: "", website: "", address: "",
        card: { usable: true as const, pars: directory.pars, strokeIndex: directory.strokeIndex, yards: directory.yards },
        tees: [],
      };
    },
  };
});

const { saveClubCourse, applySourceCard } = await import("@/app/actions/courses");
type Card = Parameters<typeof saveClubCourse>[0];
/** What Take the directory's card says it saw: the club's card and the directory's as Check source compared them (the PE's design; D22). */
type TakeCard = { pars: number[]; strokeIndex: number[] };
type TakePress = { saw: TakeCard; shown?: TakeCard };
const takeTheDirectorysCard = applySourceCard as unknown as (courseId: string, played?: PlayedCardChoice, press?: TakePress) => ReturnType<typeof applySourceCard>;

/** The plain client, for set-up, the other organizer and clean-up: never hooked. */
const plain = new PrismaClient();
const MARK = "zz-two-more-card-audit";
const RUN = `${process.pid}`;
const COURSE = `${MARK} Brackenholm`;
const ids = { org: "", desk: "", played: "", course: "", tee: "" };
const J = (a: number[]) => JSON.stringify(a);

/** A card `cardRefusal` takes (pars not in order, no four par 5s together; par 71). */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const YARDS = PARS.map((p) => p * 95);
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** Another organizer's correction of the stroke indexes: the 1st and the 2nd swapped. */
const SI_THEIRS = [3, 7, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** This secretary's: the 3rd and the 4th swapped, over the set they saw. */
const SI_MINE = [7, 3, 1, 11, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** The form after the look-again refusal: theirs in the boxes nobody typed in, the secretary's 3rd and 4th kept. */
const SI_BOTH = [3, 7, 1, 11, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
/** Another organizer's correction of the pars: the 7th is a 4 (par 72). */
const PARS_THEIRS = [4, 5, 3, 4, 4, 4, 4, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];

/** The ruling's words (Two more, section 1), and the constant that may answer no press that said what it saw. */
const LOOK_AGAIN_SI = `The stroke indexes of ${COURSE} were changed on another screen. Look again before saving.`;
const CHECK_SOURCE_AGAIN = `The card of ${COURSE} was changed on another screen. Check source again before taking the directory's card.`;
const CARD_CHANGED = "This card was changed by somebody else while you were saving it, so yours was not saved. Open the course again and check its card.";
/** Golf, "Check source wording, 23 Dec": a rule 4 answer, however it was reached, word for word. */
const ALREADY = `${COURSE} already matches the directory. Nothing was changed.`;
/** The app writes either apostrophe; the ruling's words are compared with straight ones. */
const straight = (s: string | undefined) => (s ?? "").replace(/[\u2018\u2019]/g, "'");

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
  const tournament = (name: string, status: string, token: string) =>
    plain.event.create({
      data: {
        organizationId: ids.org, name: `${MARK} ${name}`, status, shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${RUN}-${token}`, registrationToken: `${MARK}-r-${RUN}-${token}`,
      },
    });
  // The secretary's desk: a tournament still being set up, on no course. The course library is reached from it.
  ids.desk = (await tournament("Autumn Open", "draft", "desk")).id;
  await plain.account.create({ data: { eventId: ids.desk, email, name: `${MARK} secretary`, role: "admin" } });
  ids.course = (
    await plain.course.create({
      data: {
        organizationId: ids.org, name: COURSE, city: "Zedbury", pars: J(PARS), yards: J(YARDS), strokeIndex: J(SI), sourceUrl: directorySourceUrl(directory.id),
      },
    })
  ).id;
  ids.tee = (await plain.tee.create({ data: { courseId: ids.course, name: "White", gender: "any", courseRating: 71.2, slopeRating: 131, par: 71 } })).id;
  // A medal already played, with one card in: put on the course by the rows that need it (`played()`).
  ids.played = (await tournament("Spring Medal", "live", "played")).id;
  const stage = await plain.stage.create({ data: { eventId: ids.played, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  const player = await plain.player.create({
    data: { eventId: ids.played, name: `${MARK} Morwenna Trelease`, email: `${MARK}-morwenna-${RUN}@example.invalid`, handicap: 10, seed: 1, status: "confirmed" },
  });
  await plain.scorecard.create({ data: { eventId: ids.played, stageId: stage.id, playerId: player.id, strokes: J(new Array(18).fill(4)), status: "approved" } });
  session = { eventId: ids.desk, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await plain.$disconnect();
  }
});

beforeEach(async () => {
  gap.at = null;
  asked.then = null;
  // As the club holds it before anybody else's change: what this secretary's screen was drawn with, and Check source compared.
  await plain.course.update({ where: { id: ids.course }, data: { pars: J(PARS), yards: J(YARDS), strokeIndex: J(SI), verifiedAt: null, verifiedBy: "" } });
  await plain.event.update({
    where: { id: ids.played },
    data: { courseId: null, customPars: "", customYards: "", customStrokeIndex: "", defaultTeeId: null, defaultTeeKept: false },
  });
  // A keep-history press leaves the course among the medal's courses (#1881). Left there, with the card kept on the medal blanked above,
  // Brackenholm is the medal's ONLY course, so its card is played on and every later "ask" press is rightly asked about it.
  await plain.eventCourse.deleteMany({ where: { eventId: ids.played } });
});

/** The medal played on Brackenholm: the course's card is the one its results were worked on. */
const played = () => plain.event.update({ where: { id: ids.played }, data: { courseId: ids.course } });

const card = async () => {
  const c = await plain.course.findUniqueOrThrow({ where: { id: ids.course }, select: { pars: true, strokeIndex: true } });
  return { pars: JSON.parse(c.pars) as number[], strokeIndex: JSON.parse(c.strokeIndex) as number[] };
};
const stamped = () => plain.course.findUniqueOrThrow({ where: { id: ids.course }, select: { pars: true, yards: true, strokeIndex: true, verifiedAt: true, verifiedBy: true } });
const thePlayedMedal = () =>
  plain.event.findUniqueOrThrow({
    where: { id: ids.played },
    select: { courseId: true, customPars: true, customYards: true, customStrokeIndex: true, defaultTeeId: true, defaultTeeKept: true },
  });
/** The played medal as it was: still on the course, no card copied onto it, its tees not kept. */
const UNTOUCHED = () => ({ courseId: ids.course, customPars: "", customYards: "", customStrokeIndex: "", defaultTeeId: null, defaultTeeKept: false });
/** A set handed back in `changed`, whether as the array or as the stored text. */
const setOf = (v: unknown): unknown => (typeof v === "string" ? JSON.parse(v) : v);

const READS = ["findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow", "findMany", "count", "aggregate"];
const namesThe = (args: unknown, id: string) => JSON.stringify((args as { where?: unknown } | undefined)?.where ?? {}).includes(id);
type Landing = "in between" | "held off" | "not staged";

/**
 * The other organizer's save of the course, staged once, the moment `when` says: taken in between when nothing holds the course,
 * otherwise held off (the door holds it, and the other save is stored after the press).
 */
/** The other organizer's save itself: stored if nothing holds the course ("in between"), otherwise not ("held off"). */
async function theirSave(write: (tx: Prisma.TransactionClient) => Promise<unknown>): Promise<Landing> {
  const took = await plain.$transaction(async (tx) => {
    const free = await tx.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM "Course" WHERE id = $1 FOR UPDATE SKIP LOCKED`, ids.course);
    if (free.length === 0) return false;
    await write(tx);
    return true;
  });
  return took ? "in between" : "held off";
}

function stageOnce(when: (seen: Seen) => boolean, write: (tx: Prisma.TransactionClient) => Promise<unknown>): { landed: () => Landing } {
  let landed: Landing = "not staged";
  gap.at = (seen) => {
    if (landed !== "not staged" || !when(seen)) return null;
    return async () => {
      landed = await theirSave(write);
    };
  };
  return { landed: () => landed };
}

/** Just after the door's first read of the card has answered (where LB-C lands). */
const afterTheCardIsRead = (s: Seen) => s.phase === "after" && s.model === "Course" && READS.includes(s.operation) && namesThe(s.args, ids.course);
/**
 * Inside the keep-history step: once the door has asked which tournaments were played on this course (`playedOnCourse` reads the
 * tournaments BY the course), the next time it touches the card, before that runs. On 0fea44f2b that is the check at line 427, made
 * inside the transaction that has locked the played tournaments (and not the course).
 */
function inTheKeepHistoryStep(): (s: Seen) => boolean {
  let roundsFound = false;
  return (s) => {
    if (s.phase === "after" && s.model === "Event" && READS.includes(s.operation) && namesThe(s.args, ids.course)) roundsFound = true;
    return roundsFound && s.phase === "before" && s.model === "Course" && namesThe(s.args, ids.course);
  };
}
const theirStrokeIndexes = (tx: Prisma.TransactionClient) => tx.course.update({ where: { id: ids.course }, data: { strokeIndex: J(SI_THEIRS) } });
const theirPars = (tx: Prisma.TransactionClient) => tx.course.update({ where: { id: ids.course }, data: { pars: J(PARS_THEIRS) } });

/** This secretary's edit: the 3rd and 4th swapped over the set as drawn, "keep history" answered to the question. */
const keepHistoryPress = (strokeIndex: number[], seen: number[]) =>
  saw({ id: ids.course, name: COURSE, city: "Zedbury", pars: PARS, yards: YARDS, strokeIndex, played: "keep-history" } as Card, { pars: PARS, strokeIndex: seen });

describe("Save course with 'keep history': a seen press is answered in the look-again sentence, by every path (Two more, 1)", () => {
  const LANDINGS = [
    { row: "LB-K", where: "inside the keep-history step, once the played rounds are found and before the card is checked again", when: inTheKeepHistoryStep },
    { row: "LB-K-r", where: "just after the door's first read of the card", when: () => afterTheCardIsRead },
  ] as const;

  for (const landing of LANDINGS) {
    it(`${landing.row} the 3rd and 4th swapped having seen the set as drawn, keep history chosen; another organizer's 1st-and-2nd swap lands ${landing.where}: refused in the look-again sentence, nothing copied, nothing cut`, async () => {
      await played();
      const staged = stageOnce(landing.when(), theirStrokeIndexes);
      const said = await saveClubCourse(keepHistoryPress(SI_MINE, SI));
      const how = staged.landed();
      expect(how, "STAGING: the door never reached that moment, so the other organizer's set never landed and this proves nothing").not.toBe("not staged");
      if (how === "held off") {
        // The door held the course from its read to its check: the other organizer's set is stored after the press, as it would be.
        expect(said.ok, `the press held the course and saw the set as drawn, so it was right to be stored, and was refused: ${said.error ?? ""}`).toBe(true);
        return;
      }
      expect(await card(), "the secretary's set was written over the one another organizer saved between the club's read and its check").toEqual({ pars: PARS, strokeIndex: SI_THEIRS });
      expect(await thePlayedMedal(), "a refused press copied a card onto the played medal, kept its tees or cut it from the course").toEqual(UNTOUCHED());
      expect(said.ok, "the press was answered yes, though a set it never saw was held when it wrote").toBe(false);
      expect(said.needsConfirm, "the question about played rounds was asked again, though the press answered it").toBeFalsy();
      // Golf, Two more, 1: the secretary cannot tell the keep-history copy from the card's own write, so both say one thing.
      expect(said.error, "a press that said what it saw was answered CARD_CHANGED ('Open the course again' throws the typing away)").not.toBe(CARD_CHANGED);
      expect(said.error ?? "").not.toMatch(/while you were saving/);
      expect(said.error, "the refusal is not the ruling's look-again sentence naming the stroke indexes").toBe(LOOK_AGAIN_SI);
      expect(setOf(said.changed?.strokeIndex), "the answer does not hand the screen the other organizer's set, so the next press cannot travel with it").toEqual(SI_THEIRS);
    });
  }

  it("LB-K2 the same press again, having seen their set (their 1st and 2nd, the secretary's 3rd and 4th kept, keep history still answered): stored, the medal keeps the card it was scored on, nothing asked", async () => {
    await played();
    // As LB-K left the club: the other organizer's set on the course, the medal still on it.
    await plain.course.update({ where: { id: ids.course }, data: { strokeIndex: J(SI_THEIRS) } });
    const said = await saveClubCourse(keepHistoryPress(SI_BOTH, SI_THEIRS));
    expect(said.needsConfirm, "the question about played rounds was asked a second time, though the press carried the answer").toBeFalsy();
    expect(said.ok, `typed over the set the secretary could now see, it was refused: ${said.error ?? ""}`).toBe(true);
    expect(await card()).toEqual({ pars: PARS, strokeIndex: SI_BOTH });
    const medal = await thePlayedMedal();
    expect(
      { courseId: medal.courseId, pars: medal.customPars ? JSON.parse(medal.customPars) : null, strokeIndex: medal.customStrokeIndex ? JSON.parse(medal.customStrokeIndex) : null },
      "the played medal did not keep the card its results were worked on (the one the club held when the press was stored)",
    ).toEqual({ courseId: null, pars: PARS, strokeIndex: SI_THEIRS });
  });
});

/*
 * TAKE THE DIRECTORY'S CARD (Two more, 1: "applySourceCard is in the class, before launch"). It writes all eighteen pars and stroke
 * indexes (rule 2) and says nothing of what it saw, so a comparison drawn ten minutes ago goes over another organizer's correction
 * with no word. Built to the PE's design of `saw` on this door (see the head of the file).
 */
describe("Take the directory's card says what Check source compared, and is refused over a card it never saw (Two more, 1)", () => {
  const compared = saw({ shown: { pars: directory.pars, strokeIndex: directory.strokeIndex } }, { pars: PARS, strokeIndex: SI }) as unknown as TakePress;

  it("LB-S1 Check source compared the club's card; another organizer's 7th-hole par stored since; taken: refused in the Check source sentence, their card kept", async () => {
    await plain.course.update({ where: { id: ids.course }, data: { pars: J(PARS_THEIRS) } });
    const said = await takeTheDirectorysCard(ids.course, "ask", compared);
    expect(await card(), "the directory's card went over the pars another organizer corrected after Check source drew its differences").toEqual({ pars: PARS_THEIRS, strokeIndex: SI });
    expect((await stamped()).verifiedAt, "a refused press stamped the card checked").toBeNull();
    expect(said.ok).toBe(false);
    expect(said.error, "the refusal is CARD_CHANGED, to a press that said what it saw").not.toBe(CARD_CHANGED);
    expect(straight(said.error), "the refusal is not the ruling's Check source sentence").toBe(CHECK_SOURCE_AGAIN);
  });

  it("LB-S1w Check source compared the club's card, which the door reads as held; another organizer's 7th-hole par lands between that read and the write (while the directory is asked): refused in the Check source sentence, `changed` their card, nothing written", async () => {
    // The door's one read of the card must come first: a landing before the door opens is LB-S1, and proves nothing of the write.
    let cardRead = false;
    gap.at = (s) => {
      if (afterTheCardIsRead(s)) cardRead = true;
      return null;
    };
    // Held in an object, set from the landing: a plain `let` assigned inside a callback stays narrowed to its first value.
    const staged: { how: Landing; readFirst: boolean } = { how: "not staged", readFirst: false };
    asked.then = async () => {
      staged.readFirst = cardRead;
      staged.how = await theirSave(theirPars);
    };
    const said = await takeTheDirectorysCard(ids.course, "ask", compared);
    expect(staged.how, "STAGING: the door never asked the directory, so the other organizer's pars never landed and this proves nothing").not.toBe("not staged");
    expect(staged.readFirst, "STAGING: the directory was asked before the door read the card, so the landing was not between the read and the write").toBe(true);
    if (staged.how === "held off") {
      // The door held the course from its read across the directory's answer: their pars are stored after the press, as they would be.
      expect(said.ok, `the press held the course and saw the card held, so it was right to be taken, and was refused: ${said.error ?? ""}`).toBe(true);
      return;
    }
    expect(await card(), "the directory's card went over the pars another organizer saved between the door's read and its write").toEqual({ pars: PARS_THEIRS, strokeIndex: SI });
    expect((await stamped()).verifiedAt, "a refused press stamped the card checked").toBeNull();
    expect(said.ok, "the press was answered yes, though a card it never saw was held when it wrote").toBe(false);
    expect(said.error, "the write's own refusal (CARD_CHANGED, 'Open the course again') reached a press that said what it saw").not.toBe(CARD_CHANGED);
    expect(said.error ?? "").not.toMatch(/while you were saving/);
    expect(straight(said.error), "the refusal is not the ruling's Check source sentence").toBe(CHECK_SOURCE_AGAIN);
    expect(
      { pars: setOf(said.changed?.pars), strokeIndex: setOf(said.changed?.strokeIndex) },
      "the answer does not hand the screen the card the other organizer left, so the screen cannot say what is held now",
    ).toEqual({ pars: PARS_THEIRS, strokeIndex: SI });
  });

  it("LB-S1k its keep-history path: the medal played on the card, keep history chosen; another organizer's pars land inside the keep-history step: the same sentence, nothing copied, nothing cut", async () => {
    await played();
    const staged = stageOnce(inTheKeepHistoryStep(), theirPars);
    const said = await takeTheDirectorysCard(ids.course, "keep-history", compared);
    const how = staged.landed();
    expect(how, "STAGING: the door never reached its keep-history step, so the other organizer's pars never landed and this proves nothing").not.toBe("not staged");
    if (how === "held off") {
      expect(said.ok, `the press held the course and saw the card held, so it was right to be taken, and was refused: ${said.error ?? ""}`).toBe(true);
      return;
    }
    expect(await card(), "the directory's card went over the pars another organizer saved between the club's read and its check").toEqual({ pars: PARS_THEIRS, strokeIndex: SI });
    expect(await thePlayedMedal(), "a refused press copied a card onto the played medal, kept its tees or cut it from the course").toEqual(UNTOUCHED());
    expect(said.ok).toBe(false);
    expect(said.needsConfirm).toBeFalsy();
    expect(said.error, "the keep-history path answered CARD_CHANGED to a press that said what it saw").not.toBe(CARD_CHANGED);
    expect(straight(said.error), "the keep-history path does not say the Check source sentence").toBe(CHECK_SOURCE_AGAIN);
  });

  it("LB-S2 CONTROL Check source compared the card the club still holds: the directory's card is taken, and marked checked", async () => {
    const said = await takeTheDirectorysCard(ids.course, "ask", compared);
    expect(said.events ?? [], "STAGING: the press was asked about results scored on the card, and nothing here is at the course").toEqual([]);
    expect(said.ok, `taken over the very card Check source compared, it was refused: ${said.error ?? ""}`).toBe(true);
    expect(await card()).toEqual({ pars: directory.pars, strokeIndex: directory.strokeIndex });
    expect((await stamped()).verifiedAt, "taking the directory's card after reading its differences is checking the card").not.toBeNull();
  });

  it("LB-S3 sent again after a lost answer, the club already holding the directory's card: Saved, and nothing written (rule 4)", async () => {
    // The first press was stored, checked by this secretary on 1 Dec; its answer never came back, and the screen sends it again.
    const earlier = new Date("2026-12-01T10:00:00.000Z");
    await plain.course.update({
      where: { id: ids.course },
      data: { pars: J(directory.pars), strokeIndex: J(directory.strokeIndex), yards: J(directory.yards), verifiedAt: earlier, verifiedBy: `${MARK} secretary` },
    });
    const before = await stamped();
    const said = await takeTheDirectorysCard(ids.course, "ask", compared);
    expect(said.ok, `the same press sent twice was refused, not Saved (rule 4): ${said.error ?? ""}`).toBe(true);
    expect(await stamped(), "a press the club already held wrote the card again (stamped checked anew)").toEqual(before);
    // Golf, "Check source wording, 23 Dec": the door cannot tell a resend from another organizer who took it first, so it says so.
    expect(said.already, "a rule 4 answer does not say the club already held the card, so the screen claims a change it never made").toBe(true);
    const notice = straight(noticeTakeShows(said, undefined, COURSE));
    expect(notice, "the screen does not say the ruling's sentence for a card already held").toBe(ALREADY);
    expect(notice).not.toMatch(/checked by you/);
    expect(notice).not.toMatch(/now matches/);
    expect(notice).not.toMatch(/keeps? the card (they were|it was) scored on/);
  });

  it("LB-S3b another organizer took the directory's card first; this secretary, whose list was drawn before, presses Take: Saved, `already`, nothing written, the stamp still theirs, the same sentence", async () => {
    const mine = session;
    const otherEmail = `${MARK}-other-${RUN}@example.invalid`;
    const other = await plain.user.create({ data: { email: otherEmail, name: `${MARK} other organizer`, emailVerifiedAt: new Date() } });
    await plain.organizationMember.create({ data: { organizationId: ids.org, userId: other.id, role: "owner" } });
    try {
      // The other organizer ran Check source on the card the club held, and took the directory's card: written, and stamped theirs.
      session = { ...mine!, email: otherEmail, name: `${MARK} other organizer`, userId: other.id };
      const theirs = await takeTheDirectorysCard(ids.course, "ask", compared);
      expect(theirs.ok, `STAGING: the other organizer's press was refused, so nothing was taken first: ${theirs.error ?? ""}`).toBe(true);
      expect(await card(), "STAGING: the other organizer's press did not take the directory's card").toEqual({ pars: directory.pars, strokeIndex: directory.strokeIndex });
      // CONTROL: a press that does write says it, and that it was checked by the one who pressed.
      expect(theirs.already, "a press that wrote the card answered as if the club already held it").toBeFalsy();
      expect(straight(noticeTakeShows(theirs, undefined, COURSE)), "a press that wrote the card does not say it now matches and was checked by the one who pressed").toBe(
        `${COURSE} now matches the directory, and is marked as checked by you.`,
      );
      const before = await stamped();
      expect(before.verifiedBy, "STAGING: the other organizer's press is not stamped as theirs").toBe(`${MARK} other organizer`);

      // This secretary's list was drawn before: it compared the club's old card. The club already holds what the press would write.
      session = mine;
      const said = await takeTheDirectorysCard(ids.course, "ask", compared);
      expect(said.ok, `a press the club already holds was refused, not Saved (rule 4): ${said.error ?? ""}`).toBe(true);
      expect(said.already, "a rule 4 answer does not say the club already held the card").toBe(true);
      expect(await stamped(), "a press the club already held wrote the card again or stamped it checked by this secretary").toEqual(before);
      const notice = straight(noticeTakeShows(said, undefined, COURSE));
      expect(notice, "the screen does not say the ruling's sentence for a card another organizer took first").toBe(ALREADY);
      expect(notice, "the screen says 'checked by you' over the other organizer's stamp").not.toMatch(/checked by you/);
      expect(notice).not.toMatch(/now matches/);
    } finally {
      session = mine;
    }
  });

  it("LB-S3y the directory's pars and stroke indexes are held already, but with yards nobody compared: no resend, so refused in the Check source sentence, and those yards stay", async () => {
    const theirYards = directory.yards.map((y) => y + 10);
    await plain.course.update({ where: { id: ids.course }, data: { pars: J(directory.pars), strokeIndex: J(directory.strokeIndex), yards: J(theirYards) } });
    const before = await stamped();
    const said = await takeTheDirectorysCard(ids.course, "ask", compared);
    expect(await stamped(), "yards another organizer saved since the check were written over, or the card stamped checked").toEqual(before);
    expect(said.ok, "a press that is no resend was answered yes").toBe(false);
    expect(straight(said.error)).toBe(CHECK_SOURCE_AGAIN);
  });

  it("LB-S4 a press that says nothing of what it saw (a page open across a release): refused with CARD_CHANGED, word for word; never written", async () => {
    const said = await takeTheDirectorysCard(ids.course, "ask");
    expect(await card(), "a press that said nothing of what Check source compared took the directory's card").toEqual({ pars: PARS, strokeIndex: SI });
    expect((await stamped()).verifiedAt).toBeNull();
    expect(said.ok, "a press that said nothing of what it saw was answered yes").toBe(false);
    expect(said.error ?? "", "refused with no words").not.toBe("");
    // The PE's design, decision 4: a press that said nothing is answered with the constant, word for word.
    expect(said.error, "a press that said nothing of what it saw is not answered CARD_CHANGED, word for word").toBe(CARD_CHANGED);
  });

  it("LB-S4b a press that says the club's card and not the directory's it was shown (D22): the same words, never written", async () => {
    const said = await takeTheDirectorysCard(ids.course, "ask", { saw: compared.saw });
    expect(await card(), "a press that does not say which directory card it was shown took whatever the directory holds now").toEqual({ pars: PARS, strokeIndex: SI });
    expect((await stamped()).verifiedAt).toBeNull();
    expect(said).toMatchObject({ ok: false, error: CARD_CHANGED });
  });
});

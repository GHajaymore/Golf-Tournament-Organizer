import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A ROUND ADDED TO A PUBLISHED TOURNAMENT SAYS AT ONCE WHERE ITS COURSE'S CARD CANNOT SCORE IT, on real rows (24o-6, 27 Dec 2026).
 *
 * `addStage` ended `return { id }` and said nothing: the first anybody heard was a score refused on the tee. The round is still
 * added, every time; the answer now carries `said`, in the words typed out below as they were ruled (ADDED 1 to 3 of the brief), and
 * never read from the code that says them. ADDED 4, the line on Rounds & formats, is `cantTakeScoresYet` (pure rows in
 * `domain/__tests__/round-without-a-course.test.ts`).
 *
 * The rows are this file's own, under `zz-addedround`: a club for each test, deleted in its `finally`. The course has its pars and no
 * stroke index, which no door stores on a published tournament with a net round to play: it is staged here by hand.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-added-says-it-cannot-take-scores.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { addStage } = await import("@/app/actions/tournament");

const prisma = new PrismaClient();
const TAG = "zz-addedround";
const RUN = randomBytes(4).toString("hex");
const LINKS = `${TAG} links`;
const PAR_70 = [4, 4, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4, 4, 3, 4, 5];
const INDEX = [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14];
/**
 * PARS AND NO INDEX, AS A CARD A GROSS ROUND CAN BE SCORED ON: eighteen zeros, which is how the directory stores a course whose source
 * had pars and no index. "Is this a card" asks for par AND stroke index, each a list of 9 or 18 (`lib/courses.ts`), so the empty
 * text the other rows stage is no card for ANY round, a gross one included; the zeros are a card that gives no strokes (`usableFor`).
 */
const NO_INDEX = new Array<number>(18).fill(0);

let made = 0;
const f = {} as { club: string; email: string; org: string; course: string; event: string };

async function cleanup(club = TAG) {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: club } }, select: { id: true } })).map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
}

interface Wanted {
  status?: "live" | "draft";
  /** The course's stroke index. None unless said. */
  index?: readonly number[];
  role?: "admin" | "assistant";
}

/**
 * One test in a club of its own, gone afterwards whatever happened in it. A tournament at its own course, the par 70, with one GROSS
 * medal round on it already: a gross round needs the pars alone, so that round is in nobody's way.
 */
const inAClub = (name: string, want: Wanted, body: () => Promise<void>) =>
  it(name, async () => {
    made += 1;
    f.club = `${TAG} club ${made} ${RUN}`;
    f.email = `${TAG}-sec-${made}-${RUN}@example.invalid`;
    try {
      f.org = (await prisma.organization.create({ data: { name: f.club, kind: "club" } })).id;
      const user = await prisma.user.create({ data: { email: f.email, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
      await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
      f.course = (
        await prisma.course.create({
          data: {
            organizationId: f.org, name: LINKS, city: "", pars: JSON.stringify(PAR_70), yards: JSON.stringify(PAR_70.map(() => 380)),
            strokeIndex: want.index ? JSON.stringify(want.index) : "",
          },
        })
      ).id;
      f.event = (
        await prisma.event.create({
          data: {
            organizationId: f.org, name: `${TAG} medal ${made} ${RUN}`, status: want.status ?? "live", shape: "single", format: "stroke", formationRule: "balanced",
            courseId: f.course, course: LINKS, dates: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"),
          },
        })
      ).id;
      await prisma.eventCourse.create({ data: { eventId: f.event, courseId: f.course } });
      const role = want.role ?? "admin";
      await prisma.account.create({ data: { eventId: f.event, email: f.email, name: `${TAG} secretary`, role } });
      await prisma.stage.create({
        data: { eventId: f.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, nine: "full", scoringBasis: "gross", handicapAllowance: 100 },
      });
      session.current = { email: f.email, name: `${TAG} secretary`, eventId: f.event, role, viewRole: role };
      await body();
    } finally {
      session.current = null;
      await cleanup(f.club);
      await prisma.user.deleteMany({ where: { email: f.email } });
    }
  });

const rounds = () => prisma.stage.count({ where: { eventId: f.event } });
const CARD = `${LINKS} has no course card with par and stroke index`;

beforeAll(async () => {
  await cleanup();
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a published tournament, and its course has pars and no stroke index", () => {
  inAClub("ADDED 1: a Stableford round is added, and said at once to the organizer", {}, async () => {
    const answer = await addStage("Stroke Play Round", { format: "Stableford" });
    expect(answer.error).toBeUndefined();
    expect(answer.said).toBe(`Round 2 is added. It can't take scores yet: ${CARD}. Add the card in the course library on Event details, or choose another course for the round.`);
    expect(answer.id, "it is added all the same").toBeTruthy();
    expect(await rounds()).toBe(2);
  });

  inAClub("ADDED 1: an assistant is told who has the course library", { role: "assistant" }, async () => {
    const answer = await addStage("Stroke Play Round", { format: "Stableford" });
    expect(answer.error).toBeUndefined();
    expect(answer.said).toBe(`Round 2 is added. It can't take scores yet: ${CARD}. Ask an Organizer to add its card in Event details → Courses, or choose another course for the round.`);
    expect(await rounds()).toBe(2);
  });

  inAClub("ADDED 2: three at once are named together", {}, async () => {
    const answer = await addStage("Stroke Play Round", { count: 3, format: "Stableford" });
    expect(answer.error).toBeUndefined();
    expect(answer.said).toBe(`Rounds 2, 3 and 4 are added. They can't take scores yet: ${CARD}. Add the card in the course library on Event details, or choose another course for each of them.`);
    expect(await rounds()).toBe(4);
  });

  inAClub("ADDED 3: a gross medal needs the pars alone, and nothing is said; a Stableford round added after it is told", { index: NO_INDEX }, async () => {
    const answer = await addStage("Stroke Play Round");
    expect(answer.error).toBeUndefined();
    expect(answer.said).toBeUndefined();
    expect(await rounds()).toBe(2);
    const added = await prisma.stage.findFirstOrThrow({ where: { eventId: f.event, position: 1 }, select: { format: true, scoringBasis: true } });
    expect(added, "CONTROL: the round added repeats the last one, a gross medal").toEqual({ format: "Stroke Play", scoringBasis: "gross" });
    // CONTROL: the card is not whole. The same course cannot score a round that gives strokes, and that one is told.
    const net = await addStage("Stroke Play Round", { format: "Stableford" });
    expect(net.said).toBe(`Round 3 is added. It can't take scores yet: ${CARD}. Add the card in the course library on Event details, or choose another course for the round.`);
  });
});

describe("CONTROL: where nothing is said", () => {
  inAClub("ADDED 3: the card is whole", { index: INDEX }, async () => {
    const answer = await addStage("Stroke Play Round", { format: "Stableford" });
    expect(answer.error).toBeUndefined();
    expect(answer.said).toBeUndefined();
    expect(await rounds()).toBe(2);
  });

  inAClub("a draft: Rounds & formats says it in launch's words, and Publish stops on it", { status: "draft" }, async () => {
    const answer = await addStage("Stroke Play Round", { format: "Stableford" });
    expect(answer.error).toBeUndefined();
    expect(answer.said).toBeUndefined();
    expect(await rounds()).toBe(2);
  });
});

import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/** One browser's cookie jar, so the secretary's session round-trips for real, as `launch-needs-the-course-card` keeps one. */
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { publishToPlayers, setStageScoringBasis } from "@/app/actions/tournament";
import { setMatchCourse } from "@/app/actions/courses";
import { roundCardLines } from "@/lib/services/round-card-lines";

/**
 * L1 AND L2: A NET MATCH LEFT AT A COURSE WITH NO CARD, AND NOBODY TOLD (QA's count of 24 Dec 2026, "before the first clubs"; found by
 * the match-course hard cases). RED ROWS FIRST, written before any cure, by the Test Engineer. Real rows.
 *
 * A net match needs the pars and stroke index of the course it is played at: the strokes fall by them (Rules of Handicapping, 6.2
 * and Appendix E). Moving one match to a course that has none is refused once the tournament is published, and rightly. Two ways in
 * are open, both of them ordinary set-up:
 *
 *   L1  the match is moved while the tournament is a DRAFT (allowed: a draft may be unfinished), and then it is published. The
 *       launch check reads the round, whose tournament has a card, and calls it ready; it never looks at the match
 *   L2  the round is GROSS, so its match needs no card; then the round is made NET
 *
 * Either way the match is then scored on the TOURNAMENT'S card, a course nobody in it played: shots on the wrong holes, and the
 * result with them.
 *
 *   L1-1  published with a net match at the bare course: refused, naming the course and what it lacks; still a draft
 *   L1-2  the round's card line says "missing" while it stands so, which is what Rounds & formats and launch both read
 *   L2-1  published and gross, then made net: refused, naming the course; still gross
 *   L2-2  gross in the draft, made net, then published: never live and net with the match there
 *
 * CONTROLS, green today and after it: the same tournament with the match at its own course publishes, and goes net; a GROSS match at
 * the bare course publishes (it needs no card); a match already DECIDED at the bare course stops nothing (its result stands).
 *
 * THE SENTENCE has no ruling: the default is the launch check's own (`missingCardsRefusal`) and the move's (`movedCardRefusal`),
 * so the rows ask only for the course by name and "par and stroke index". Marked for Golf in the hard cases.
 *
 *   npx vitest run --config vitest.audit.config.ts a-net-match-is-never-left-at-a-course-with-no-card
 */
const prisma = new PrismaClient();
const MARK = "zz-lastbox-bare";
const EMAIL = `${MARK}-sec@example.invalid`;
const HOME = `${MARK} home links`;
const BARE = `${MARK} away meadow`;
const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const f = { org: "", user: "", home: "", white: "", bare: "" };
let made = 0;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}
beforeAll(async () => {
  await scrub();
  f.org = (await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club", country: "GB" } })).id;
  f.user = (await prisma.user.create({ data: { email: EMAIL, name: `${MARK} secretary`, password: "x", emailVerifiedAt: new Date() } })).id;
  await prisma.organizationMember.create({ data: { organizationId: f.org, userId: f.user, role: "owner" } });
  f.home = (
    await prisma.course.create({
      data: { organizationId: f.org, name: HOME, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(PARS.map(() => 380)), strokeIndex: JSON.stringify(PARS.map((_, i) => i + 1)) },
    })
  ).id;
  f.white = (await prisma.tee.create({ data: { courseId: f.home, name: "White", gender: "any", courseRating: 70.1, slopeRating: 125, par: 71, position: 0 } })).id;
  f.bare = (await prisma.course.create({ data: { organizationId: f.org, name: BARE, city: "", pars: "", yards: "", strokeIndex: "" } })).id;
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});
beforeEach(() => jar.clear());

/** A dated draft at the home links, one round of singles, one match drawn in it, the secretary signed in. */
async function singles(scoringBasis: "net" | "gross"): Promise<{ event: string; round: string; match: string }> {
  made += 1;
  const event = (
    await prisma.event.create({
      data: {
        organizationId: f.org, name: `${MARK} matches ${made}`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "14 May 2031", course: HOME, courseId: f.home, defaultTeeId: f.white, city: "", address: "", regDeadline: "", capacity: 0,
        shareToken: `${MARK}-${process.pid}-${made}`, registrationToken: `r-${MARK}-${process.pid}-${made}`,
      },
    })
  ).id;
  await prisma.eventCourse.create({ data: { eventId: event, courseId: f.home } });
  const round = (await prisma.stage.create({ data: { eventId: event, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis } })).id;
  const group = (await prisma.group.create({ data: { eventId: event, name: `${MARK} flight`, position: 0 } })).id;
  const players: string[] = [];
  for (const [i, name] of ["Pat", "Quin"].entries()) {
    players.push(
      (
        await prisma.player.create({
          data: { eventId: event, name: `${MARK} ${name}`, email: `${MARK}-${name.toLowerCase()}-${made}@example.invalid`, handicap: 10 + 8 * i, seed: i + 1, status: "confirmed", groupId: group },
        })
      ).id,
    );
  }
  const match = (
    await prisma.match.create({ data: { eventId: event, stageId: round, groupId: group, round: 1, playerAId: players[0], playerBId: players[1], holes: "[]" } })
  ).id;
  await prisma.account.create({ data: { eventId: event, email: EMAIL, name: `${MARK} secretary`, role: "admin" } });
  await createSession(f.user);
  await setActiveEvent(event);
  return { event, round, match };
}
const statusOf = async (event: string) => (await prisma.event.findUniqueOrThrow({ where: { id: event }, select: { status: true } })).status;
const basisOf = async (round: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: round }, select: { scoringBasis: true } })).scoringBasis;
const toTheBare = async (match: string) => expect(await setMatchCourse(match, f.bare), "fixture: the match is moved while nothing forbids it").toMatchObject({ ok: true });
/** Refused, naming the course and what it has not got. */
const namesTheCard = (error: string | undefined) => {
  expect(error ?? "", "the refusal does not name the course").toContain(BARE);
  expect(error ?? "", "the refusal does not say what is missing").toContain("par and stroke index");
};

describe("L1 moved in the draft, then published", () => {
  it("L1-1 a net match stands at the bare course: publishing is refused, naming it, and the tournament is still a draft", async () => {
    const t = await singles("net");
    await toTheBare(t.match);
    const said = await publishToPlayers(t.event);
    expect(await statusOf(t.event), "published: this match will be scored on the home links' card, which nobody in it played").toBe("draft");
    expect(said.ok).toBe(false);
    namesTheCard(said.error);
  });

  it("L1-2 the round's own line says its card is missing, so Rounds & formats says so before anybody presses Publish", async () => {
    const t = await singles("net");
    await toTheBare(t.match);
    expect((await roundCardLines(t.event)).map((l) => l.status)).toEqual(["missing"]);
  });

  it("CONTROLS the match at the home links publishes; so does a gross match at the bare course", async () => {
    const net = await singles("net");
    expect(await publishToPlayers(net.event)).toMatchObject({ ok: true });
    expect(await statusOf(net.event)).toBe("live");
    const gross = await singles("gross");
    await toTheBare(gross.match);
    expect(await publishToPlayers(gross.event), "a gross singles match needs no card anywhere").toMatchObject({ ok: true });
    expect(await statusOf(gross.event)).toBe("live");
  });

  it("CONTROL a match already decided at the bare course stops nothing: its result stands", async () => {
    const t = await singles("net");
    await toTheBare(t.match);
    await prisma.match.update({ where: { id: t.match }, data: { holes: JSON.stringify(new Array(18).fill("A")) } });
    await prisma.event.update({ where: { id: t.event }, data: { status: "live" } });
    expect((await roundCardLines(t.event)).map((l) => l.status)).not.toContain("missing");
  });
});

describe("L2 gross when the match was moved, then made net", () => {
  it("L2-1 published and gross, its match at the bare course: made net, it is refused, naming the course, and stays gross", async () => {
    const t = await singles("gross");
    await toTheBare(t.match);
    expect(await publishToPlayers(t.event), "fixture: a gross match needs no card").toMatchObject({ ok: true });
    const said = await setStageScoringBasis(t.round, "net");
    expect(await basisOf(t.round), "made net: this match's shots now fall by the home links' stroke index, a course it is not played at").toBe("gross");
    expect(said.ok).toBe(false);
    namesTheCard(said.error);
  });

  it("L2-2 gross in the draft, its match at the bare course, made net and then published: it never goes live net with the match there", async () => {
    const t = await singles("gross");
    await toTheBare(t.match);
    await setStageScoringBasis(t.round, "net");
    await publishToPlayers(t.event);
    const now = { status: await statusOf(t.event), basis: await basisOf(t.round) };
    expect(now, "live, and net, with a match at a course with no card").not.toEqual({ status: "live", basis: "net" });
  });

  it("CONTROL the same round with its match at the home links goes net once published", async () => {
    const t = await singles("gross");
    expect(await publishToPlayers(t.event)).toMatchObject({ ok: true });
    expect(await setStageScoringBasis(t.round, "net")).toMatchObject({ ok: true });
    expect(await basisOf(t.round)).toBe("net");
  });
});

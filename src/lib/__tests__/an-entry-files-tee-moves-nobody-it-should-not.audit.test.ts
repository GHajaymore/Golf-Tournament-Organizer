import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { BLUE, RED, SAID, WHITE, YELLOW, makeCourse, makeTournament, wordsIn, type StaffSession, type Tournament, type Venue } from "./entry-file-tees-fixture";

/**
 * AN ENTRY FILE'S TEE COLUMN MOVES NOBODY WHERE IT MAY NOT (E2; Golf Product Lead ruling, 22 Dec 2026, section 2).
 *
 * The Tee column is the organizer moving players one by one, through the one writer of a player's tees and its
 * refusals. So wherever that writer would refuse, or the file does not say one set, the player is entered and stays on
 * the tees they would play anyway, and the rest of the file comes in:
 *
 *   a set the course doesn't have ("Purple")        entered, with no tees of their own; the cell is kept as asked
 *   a set named on two of the tournament's courses  nobody is moved on that row
 *   policy "one", policy "flight"                   nobody is moved
 *   no course with tees yet (import, then course)   nobody is moved
 *   a player already in the field, set by hand      skipped as a duplicate; the hand-set tees stand
 *   a blank cell                                    nothing set, and nothing reached for on the member's record
 *
 * The words Check the list says for each are `the-entry-files-tee-is-kept.audit.test.ts`; this file holds only what
 * is stored, and what the resolver then plays, so that it is green before the ruling is built and every planted fault
 * against it (`qa-breaks-e2-p3.json`) has a green baseline to turn red.
 *
 * What a player plays is asked of the resolver (`handicapsForRound`, which calls `teeIdFor`), and each Course Handicap is
 * worked by hand: Rules of Handicapping 6.1a, Course Handicap = Index x (Slope / 113) + (Course Rating - Par), rounded
 * once; the card's par is 72.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const session: { current: StaffSession | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { importCsvSignups, previewCsvSignups } = await import("@/app/actions/tournament");
const { setPlayerTee } = await import("@/app/actions/courses");
const { handicapsForRound } = await import("@/lib/services/handicaps");

const prisma = new PrismaClient();
// Not a prefix of the other file's mark, nor it of this: each file's clean-up takes only its own rows.
const TAG = "zz-tee-file-stays";
const RUN = randomBytes(4).toString("hex");
const at = (who: string) => `${TAG}-${who}-${RUN}@example.invalid`;
const name = (who: string) => `${TAG} ${who} ${RUN}`;
const ids = { org: "" };

/** Every row the mark made: tournaments first (they name the sets), then the roster, then the clubs and their courses. */
async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
let links: Venue;
let own: Tournament;
let twoCourses: Tournament;
let one: Tournament;
let byFlight: Tournament;
let noCourse: Tournament;

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  ids.org = org.id;
  links = await makeCourse(prisma, org.id, `${TAG} links`, [WHITE, YELLOW, RED, BLUE]);
  own = await makeTournament(prisma, org.id, `${TAG} open`, TAG, { courses: [links], teePolicy: "own", defaultTeeId: links.tee.White });
  const north = await makeCourse(prisma, org.id, `${TAG} north`, [WHITE, YELLOW]);
  const south = await makeCourse(prisma, org.id, `${TAG} south`, [WHITE, RED]);
  twoCourses = await makeTournament(prisma, org.id, `${TAG} two-course open`, TAG, { courses: [north, south], teePolicy: "own", defaultTeeId: north.tee.White });
  one = await makeTournament(prisma, org.id, `${TAG} medal`, TAG, { courses: [links], teePolicy: "one", defaultTeeId: links.tee.White });
  byFlight = await makeTournament(prisma, org.id, `${TAG} championship`, TAG, { courses: [links], teePolicy: "flight", defaultTeeId: links.tee.White });
  noCourse = await makeTournament(prisma, org.id, `${TAG} spring outing`, TAG, { courses: [], teePolicy: "own", defaultTeeId: null });
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const as = (t: Tournament) => {
  session.current = t.secretary;
};
const entry = (who: string, t: Tournament) =>
  prisma.player.findFirstOrThrow({ where: { eventId: t.id, email: at(who) }, select: { id: true, preferredTee: true, teeId: true } });

async function bringIn(lines: string[]) {
  const res = await importCsvSignups(lines.join("\n"));
  expect(res.error ?? "", "the import was refused").toBe("");
  expect(res.imported, "the rest of the file did not come in").toBe(lines.length - 1);
  return res;
}

describe("where the Tee column moves nobody, the player is still entered", () => {
  it("a set the course doesn't have: entered with no tees of their own, the cell kept as asked, and the rest of the file comes in", async () => {
    as(own);
    await bringIn([
      "Name,Email,Phone,Handicap,Tee",
      `${name("Pat")},${at("pat")},07700 900161,11,Purple`,
      `${name("Quin")},${at("quin")},07700 900162,11,`,
    ]);
    expect(await entry("pat", own)).toMatchObject({ preferredTee: "Purple", teeId: null });
    expect(await entry("quin", own)).toMatchObject({ preferredTee: "", teeId: null });
  });

  it("a set named on two of the tournament's courses moves nobody on that row", async () => {
    as(twoCourses);
    await bringIn(["Name,Email,Phone,Handicap,Tee", `${name("Rex")},${at("rex")},07700 900163,11,White`]);
    expect(await entry("rex", twoCourses)).toMatchObject({ preferredTee: "White", teeId: null });
  });

  it("one set of tees for everyone: nobody is moved", async () => {
    as(one);
    await bringIn(["Name,Email,Phone,Handicap,Tee", `${name("Sid")},${at("sid")},07700 900164,11,Yellow`]);
    expect(await entry("sid", one)).toMatchObject({ preferredTee: "Yellow", teeId: null });
  });

  it("each flight off its own tees: nobody is moved", async () => {
    as(byFlight);
    await bringIn(["Name,Email,Phone,Handicap,Tee", `${name("Tom")},${at("tom")},07700 900165,11,Yellow`]);
    expect(await entry("tom", byFlight)).toMatchObject({ preferredTee: "Yellow", teeId: null });
  });

  it("no course with tees chosen yet: nobody is moved", async () => {
    as(noCourse);
    await bringIn(["Name,Email,Phone,Handicap,Tee", `${name("Uma")},${at("uma")},07700 900166,11,Yellow`]);
    expect(await entry("uma", noCourse)).toMatchObject({ preferredTee: "Yellow", teeId: null });
  });
});

describe("a file never beats a choice already made", () => {
  it("a player already in the field, whose tees the organizer set by hand, is skipped and keeps them", async () => {
    as(own);
    await bringIn(["Name,Email,Phone,Handicap,Tee", `${name("Ivy")},${at("ivy")},07700 900167,11,`]);
    const ivy = await entry("ivy", own);
    expect(ivy.teeId).toBeNull();
    // Moved by the organizer on Entries, through the Tees box's own action.
    expect(await setPlayerTee(ivy.id, links.tee.Blue)).toEqual({ ok: true });
    const res = await importCsvSignups(["Name,Email,Phone,Handicap,Tee", `${name("Ivy")},${at("ivy")},07700 900167,11,Yellow`].join("\n"));
    expect(res.error ?? "").toBe("");
    expect(res).toMatchObject({ imported: 0, skippedDuplicates: 1 });
    expect((await entry("ivy", own)).teeId).toBe(links.tee.Blue);
  });

  it("a blank cell reaches for nothing on the member's record: Blue on Members puts nobody on Blue", async () => {
    as(own);
    await prisma.member.create({
      data: { organizationId: ids.org, name: name("Gus"), email: at("gus"), phone: "07700 900168", handicap: 10, handicapType: "18", handicapSource: "manual", preferredTee: "Blue" },
    });
    await bringIn(["Name,Email,Phone,Handicap,Tee", `${name("Gus")},${at("gus")},07700 900168,10,`]);
    expect(await entry("gus", own)).toMatchObject({ preferredTee: "", teeId: null });
    const member = await prisma.member.findFirstOrThrow({ where: { organizationId: ids.org, email: at("gus") }, select: { preferredTee: true } });
    expect(member.preferredTee).toBe("Blue");
  });

  it("a blank leaves a woman on the ladies' set and a man on the tournament's, on the resolver", async () => {
    as(own);
    await bringIn([
      "Name,Email,Phone,Handicap,Gender,Tee",
      `${name("Bea")},${at("bea")},07700 900169,12.0,F,`,
      `${name("Max")},${at("max")},07700 900170,12.0,M,`,
    ]);
    const card = await handicapsForRound(own.id, 18, links.tee.White, { stage: null }, 100);
    const of = async (who: string) => {
      const id = (await entry(who, own)).id;
      return card.find((r) => r.playerId === id);
    };
    const bea = await of("bea");
    const max = await of("max");
    expect([bea?.teeName, max?.teeName]).toEqual(["Red", "White"]);
    // By hand, a 12.0: Red 12.0 x 127 / 113 = 13.487, + (72.9 - 72) = 14.387, so 14;
    // White 12.0 x 131 / 113 = 13.912, + (71.0 - 72) = 12.912, so 13.
    expect([bea?.courseHandicap, max?.courseHandicap]).toEqual([14, 13]);
  });

  it("CONTROL: a file with no Tee column says nothing about tees on Check the list", async () => {
    as(own);
    const res = await previewCsvSignups(["Name,Email,Phone,Handicap", `${name("Zoe")},${at("zoe")},07700 900171,9`].join("\n"));
    expect(res.ok).toBe(true);
    const said = wordsIn(res);
    expect(said).toContain(name("Zoe"));
    expect(said).not.toMatch(/Tee column|tees called|Their tees stay/);
    for (const words of [SAID.ownLine, SAID.policyOne, SAID.policyFlight, SAID.noCourse, SAID.duplicateKeeps]) expect(said).not.toContain(words);
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { BLUE, RED, SAID, WHITE, YELLOW, makeCourse, makeTournament, wordsIn, type StaffSession, type Tournament, type Venue } from "./entry-file-tees-fixture";

/**
 * THE ENTRY FILE'S TEE COLUMN PUTS EACH PLAYER ON THE TEES IT NAMES (E2; Golf Product Lead ruling, 22 Dec 2026).
 *
 * `csv.ts` knows a column headed "Tee" or "Preferred tee", and the roster import keeps it. The entry import recognised
 * the same header and dropped the cell without a word (12 Dec), and then kept it only as what was asked for
 * (`preferredTee`), which nothing on Entries shows: the secretary typed Yellow and the cards were priced off the
 * tournament's set. The ruling: a Tee column in a file the SECRETARY imports, shown row by row on Check the list before
 * Import is pressed, is the organizer moving those players one by one (level three of the three, `handicaps-and-tees.md`),
 * through the ONE writer of a player's tees, with its refusals in its words.
 *
 * These are the rows where the file MOVES somebody, and the words Check the list says, read in the preview's own answer
 * before anything is saved. Where the file must move nobody (a set the course doesn't have, two courses, policy "one"
 * or "flight", no course, a hand-set tee, a blank) is `an-entry-files-tee-moves-nobody-it-should-not.audit.test.ts`.
 *
 * What a player PLAYS is asked of the resolver (`handicapsForRound`, which calls `teeIdFor`), not only of the column,
 * and its Course Handicap is worked by hand: Rules of Handicapping 6.1a, Course Handicap = Index x (Slope / 113) +
 * (Course Rating - Par), rounded once; the card's par is 72.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const session: { current: StaffSession | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { importCsvSignups, previewCsvSignups } = await import("@/app/actions/tournament");
const { setPlayerTee } = await import("@/app/actions/courses");
const { handicapsForRound } = await import("@/lib/services/handicaps");
const { divisionHandicaps } = await import("@/lib/services/division-handicap");

const prisma = new PrismaClient();
const TAG = "zz-entry-file-tee";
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
/** Players choose nothing; the organizer may put a player on their own set ("own"), the tournament's set White. */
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
  session.current = own.secretary;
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
const entry = (who: string, t: Tournament = own) =>
  prisma.player.findFirstOrThrow({ where: { eventId: t.id, email: at(who) }, select: { id: true, preferredTee: true, teeId: true } });
const onMembers = async (who: string) =>
  (await prisma.member.findFirstOrThrow({ where: { organizationId: ids.org, email: at(who) }, select: { preferredTee: true } })).preferredTee;

async function bringIn(lines: string[]) {
  const res = await importCsvSignups(lines.join("\n"));
  expect(res.error ?? "", "the import was refused").toBe("");
  expect(res.imported).toBe(lines.length - 1);
  return res;
}
async function checkTheList(lines: string[]) {
  const res = await previewCsvSignups(lines.join("\n"));
  if (!res.ok) throw new Error(`Check the list was refused: ${res.error}`);
  return res;
}
const rowOf = (res: Awaited<ReturnType<typeof checkTheList>>, who: string) => {
  const r = res.rows.find((x) => x.name === name(who));
  if (!r) throw new Error(`Check the list has no row for ${who}`);
  return r;
};

describe("the entry list imported from a file with a Tee column", () => {
  it("puts each player on the tees the file names", async () => {
    as(own);
    await bringIn([
      "Name,Email,Phone,Handicap,Tee",
      `${name("Ada")},${at("ada")},07700 900141,12.4, White `,
      // CONTROL: an empty cell is nothing asked for, not a neighbour's answer.
      `${name("Ben")},${at("ben")},07700 900142,8,`,
    ]);
    expect(await entry("ada")).toMatchObject({ preferredTee: "White", teeId: links.tee.White });
    expect(await onMembers("ada")).toBe("White");
    expect(await entry("ben")).toMatchObject({ preferredTee: "", teeId: null });
    expect(await onMembers("ben")).toBe("");
  });

  it("fills a member's blank, never writes over what the club already holds, and the entry plays the file's tees", async () => {
    as(own);
    const held = { organizationId: ids.org, handicap: 10, handicapType: "18", handicapSource: "manual" };
    await prisma.member.create({ data: { ...held, name: name("Cat"), email: at("cat"), phone: "07700 900143", preferredTee: "Red" } });
    await prisma.member.create({ data: { ...held, name: name("Dan"), email: at("dan"), phone: "07700 900144" } });
    await prisma.member.create({ data: { ...held, name: name("Gus"), email: at("gus"), phone: "07700 900146", preferredTee: "Blue" } });
    await bringIn([
      "Name,Email,Phone,Handicap,Preferred tee",
      `${name("Cat")},${at("cat")},07700 900143,10,Yellow`,
      `${name("Dan")},${at("dan")},07700 900144,10,Yellow`,
      // A blank cell under the heading asks for nothing, so it takes nothing off the record and reaches for nothing on it.
      `${name("Gus")},${at("gus")},07700 900146,10,`,
    ]);
    // The entry says what this file said, and plays it; the club's own record stands (Cat: Red on Members, Yellow here).
    expect(await entry("cat")).toMatchObject({ preferredTee: "Yellow", teeId: links.tee.Yellow });
    expect(await entry("dan")).toMatchObject({ preferredTee: "Yellow", teeId: links.tee.Yellow });
    expect(await onMembers("cat")).toBe("Red");
    expect(await onMembers("dan")).toBe("Yellow");
    expect(await onMembers("gus")).toBe("Blue");
    // The control against the deleted `teeMatcherFor`: the roster's own Blue never puts anybody on tees.
    expect(await entry("gus")).toMatchObject({ preferredTee: "", teeId: null });
  });

  it("matches a set by its name whatever the case and the spaces round it, and by nothing looser", async () => {
    as(own);
    await bringIn(["Name,Email,Phone,Handicap,Tee", `${name("Hal")},${at("hal")},07700 900147,14, yellow `]);
    expect((await entry("hal")).teeId).toBe(links.tee.Yellow);
  });

  it("a woman who names Yellow plays Yellow, on the resolver as well as the column", async () => {
    as(own);
    await bringIn(["Name,Email,Phone,Handicap,Gender,Tee", `${name("Wyn")},${at("wyn")},07700 900148,12.0,F,Yellow`]);
    const wyn = await entry("wyn");
    expect(wyn.teeId).toBe(links.tee.Yellow);
    // Without the file's choice she would play the course's ladies' set (Red); the organizer's choice beats that default.
    const card = await handicapsForRound(own.id, 18, links.tee.White, { stage: null }, 100);
    const row = card.find((r) => r.playerId === wyn.id);
    expect(row?.teeName).toBe("Yellow");
    // By hand: 12.0 x 118 / 113 = 12.531; + (68.0 - 72) = 8.531; rounded once, 9. (Red would be 14, White 13.)
    expect(row?.courseHandicap).toBe(9);
  });

  it("a cell that says there is nothing in it asks for nothing: N/A is a blank at the check, at the import and on Members", async () => {
    as(own);
    const file = ["Name,Email,Phone,Handicap,Tee", `${name("Fin")},${at("fin")},07700 900149,9,N/A`, `${name("Joy")},${at("joy")},07700 900150,9,none`];
    const check = await checkTheList(file);
    expect(wordsIn(rowOf(check, "Fin"))).not.toMatch(/tees called/);
    expect(wordsIn(rowOf(check, "Joy"))).not.toMatch(/tees called/);
    const res = await bringIn(file);
    expect(res.teesNotSet, "named as a player whose tees could not be found").toBeUndefined();
    for (const who of ["fin", "joy"]) {
      expect(await entry(who)).toMatchObject({ preferredTee: "", teeId: null });
      expect(await onMembers(who)).toBe("");
    }
  });

  it("CONTROL: a file with no Tee column still comes in, with nothing said about tees", async () => {
    as(own);
    await bringIn(["Name,Email,Phone,Handicap", `${name("Eve")},${at("eve")},07700 900145,9`]);
    expect(await entry("eve")).toMatchObject({ preferredTee: "", teeId: null });
  });
});

/** The Tee column where it meets the rest of the tournament (joined 23 Dec): the flights' order, and a round already scored. */
describe("the file's tees, on a tournament with a round", () => {
  /** A draft on the links under "own", its tournament's set White, with one round of eighteen. */
  async function withARound(what: string): Promise<{ t: Tournament; stage: string }> {
    const t = await makeTournament(prisma, ids.org, `${TAG} ${what} ${RUN}`, TAG, { courses: [links], teePolicy: "own", defaultTeeId: links.tee.White });
    const stage = await prisma.stage.create({
      data: { eventId: t.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 95, playedOn: "2027-05-08", nine: "full" },
    });
    return { t, stage: stage.id };
  }

  it("the flights are ordered by the tees the file named, not by the tournament's set and not by the index", async () => {
    const { t } = await withARound("flights day");
    as(t);
    await bringIn([
      "Name,Email,Phone,Handicap,Tee",
      `${name("Zed")},${at("zed")},07700 900172,12.0,Yellow`,
      `${name("Una")},${at("una")},07700 900173,10.0,`,
    ]);
    const zed = (await entry("zed", t)).id;
    const una = (await entry("una", t)).id;
    const figures = await divisionHandicaps(t.id);
    // By hand (6.1a, unrounded): Zed on Yellow 12.0 x 118 / 113 = 12.531, + (68.0 - 72) = 8.531 (on White he would be 12.912);
    // Una, a blank cell, on the tournament's White 10.0 x 131 / 113 = 11.593, + (71.0 - 72) = 10.593.
    expect(figures.exact(zed)).toBeCloseTo(8.531, 2);
    expect(figures.exact(una)).toBeCloseTo(10.593, 2);
    // The higher index is the lower Course Handicap that day, so Zed is placed ahead of Una.
    expect(figures.exact(zed)!).toBeLessThan(figures.exact(una)!);
  });

  it("once a round has a card, the player is still entered, nobody is moved, and the result says why beside the name", async () => {
    const { t, stage } = await withARound("started early");
    as(t);
    await bringIn(["Name,Email,Phone,Handicap,Tee", `${name("Ola")},${at("ola")},07700 900174,14.0,`]);
    await prisma.scorecard.create({ data: { eventId: t.id, stageId: stage, playerId: (await entry("ola", t)).id, strokes: JSON.stringify(new Array(18).fill(5)), status: "entered" } });
    const res = await bringIn(["Name,Email,Phone,Handicap,Tee", `${name("Ned")},${at("ned")},07700 900175,14.0,Yellow`]);
    expect(await entry("ned", t)).toMatchObject({ preferredTee: "Yellow", teeId: null });
    expect(res.onFileTees ?? 0, "counted as on the file's tees when he is not").toBe(0);
    expect(res.teesNotSet?.map((r) => r.name)).toEqual([name("Ned")]);
    // The rounds rule's own words, from the one writer of a player's tees.
    expect(res.teesNotSet?.[0].why).toContain("handicaps were frozen off its tees at its first card");
  });
});

describe("Check the list says what the Tee column will do, before anything is saved", () => {
  it("shows each row's tees by the set's stored name, and the line above the rows", async () => {
    as(own);
    const res = await checkTheList([
      "Name,Email,Phone,Handicap,Tee",
      `${name("Kit")},${at("kit")},07700 900151,11,white`,
      `${name("Lou")},${at("lou")},07700 900152,11,`,
    ]);
    expect(await prisma.player.count({ where: { eventId: own.id, email: { in: [at("kit"), at("lou")] } } }), "looking entered somebody").toBe(0);
    expect(wordsIn(res)).toContain(SAID.ownLine);
    // "white" in the file, "White" on the row: the set it will be, not the cell as typed.
    expect(wordsIn(rowOf(res, "Kit"))).toContain("White");
    expect(wordsIn(rowOf(res, "Lou"))).not.toMatch(/No tees called|tees called/);
  });

  it("names a set the course doesn't have, beside its row", async () => {
    as(own);
    const res = await checkTheList([
      "Name,Email,Phone,Handicap,Tee",
      `${name("Pip")},${at("pip")},07700 900153,11,Purple`,
      // A starting tee from a tee-sheet export is not a set either.
      `${name("Ray")},${at("ray")},07700 900154,11,10`,
    ]);
    expect(wordsIn(rowOf(res, "Pip"))).toContain(SAID.unknown("Purple"));
    expect(wordsIn(rowOf(res, "Ray"))).toContain(SAID.unknown("10"));
  });

  it("names a set two of the tournament's courses have, beside its row", async () => {
    as(twoCourses);
    const res = await checkTheList(["Name,Email,Phone,Handicap,Tee", `${name("Rex")},${at("rex")},07700 900155,11,White`]);
    expect(wordsIn(rowOf(res, "Rex"))).toContain(SAID.twoCourses("White"));
  });

  it("says one set for everyone moves nobody", async () => {
    as(one);
    const res = await checkTheList(["Name,Email,Phone,Handicap,Tee", `${name("Sid")},${at("sid")},07700 900156,11,Yellow`]);
    expect(wordsIn(res)).toContain(SAID.policyOne);
    expect(wordsIn(res)).not.toContain(SAID.ownLine);
  });

  it("says each flight off its own tees moves nobody", async () => {
    as(byFlight);
    const res = await checkTheList(["Name,Email,Phone,Handicap,Tee", `${name("Tom")},${at("tom")},07700 900157,11,Yellow`]);
    expect(wordsIn(res)).toContain(SAID.policyFlight);
    expect(wordsIn(res)).not.toContain(SAID.ownLine);
  });

  it("says no course with tees is chosen yet, in the order the set-up journey imports", async () => {
    as(noCourse);
    const res = await checkTheList(["Name,Email,Phone,Handicap,Tee", `${name("Uma")},${at("uma")},07700 900158,11,Yellow`]);
    expect(wordsIn(res)).toContain(SAID.noCourse);
    expect(wordsIn(res)).not.toContain(SAID.ownLine);
  });

  /*
   * A file sent again after the first press was stopped (A1): everybody is in, and those the press never reached are on no tees of their
   * own. "Their tees stay as they are." called that whole. The row is skipped all the same: it says so, and where to set them.
   */
  it("a player already in the field on no tees yet: the row says so and where to set them, and only where a set of their own counts", async () => {
    as(own);
    const row = (who: string, phone: string, tee: string) => `${name(who)},${at(who.toLowerCase())},07700 ${phone},11,${tee}`;
    await bringIn(["Name,Email,Phone,Handicap,Tee", row("Nia", "900176", ""), row("Vic", "900177", "")]);
    const res = await checkTheList(["Name,Email,Phone,Handicap,Tee", row("Nia", "900176", "yellow"), row("Vic", "900177", "Purple")]);
    expect(rowOf(res, "Nia").skip).toBe("duplicate");
    expect(wordsIn(rowOf(res, "Nia"))).toContain(SAID.duplicateOnNone);
    expect(wordsIn(rowOf(res, "Nia")), "called whole when she is on no tees of her own").not.toContain(SAID.duplicateKeeps);
    // CONTROL: a cell that names no set of the course asks for nothing that could be set.
    expect(wordsIn(rowOf(res, "Vic"))).not.toContain(SAID.duplicateOnNone);
    expect(wordsIn(rowOf(res, "Vic"))).toContain(SAID.duplicateKeeps);
    // CONTROL: one set of tees for everyone. A set of his own would not count, so he is not sent to the Tees box for one.
    as(one);
    await bringIn(["Name,Email,Phone,Handicap,Tee", row("Sam", "900178", "")]);
    const there = await checkTheList(["Name,Email,Phone,Handicap,Tee", row("Sam", "900178", "Yellow")]);
    expect(rowOf(there, "Sam").skip).toBe("duplicate");
    expect(wordsIn(rowOf(there, "Sam"))).not.toContain(SAID.duplicateOnNone);
  });

  it("says a hand-set tee stays, on the row the file would skip", async () => {
    as(own);
    await bringIn(["Name,Email,Phone,Handicap,Tee", `${name("Ivy")},${at("ivy")},07700 900159,11,`]);
    const ivy = await entry("ivy");
    // Moved by the organizer on Entries, through the Tees box's own action.
    expect(await setPlayerTee(ivy.id, links.tee.Blue)).toEqual({ ok: true });
    const res = await checkTheList(["Name,Email,Phone,Handicap,Tee", `${name("Ivy")},${at("ivy")},07700 900159,11,Yellow`]);
    expect(rowOf(res, "Ivy").skip).toBe("duplicate");
    expect(wordsIn(rowOf(res, "Ivy"))).toContain(SAID.duplicateKeeps);
    expect((await entry("ivy")).teeId).toBe(links.tee.Blue);
  });
});

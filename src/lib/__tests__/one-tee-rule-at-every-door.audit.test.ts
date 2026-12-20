import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { readSource } from "./source";

/**
 * ONE TEE RULE AT EVERY DOOR THAT WRITES A TEE (S5 wiring, the Golf Pro's ruling of 8 Dec 2026).
 *
 * Rule 6.1a: Course Handicap = Index x Slope / 113 + (Course Rating - Par). The CR - Par term goes to
 * every player one for one, so a rating ten wrong is ten wrong strokes for the whole field. Before this:
 * `saveTee` had its own validator that refused ANY rating under 55 (every eighteen-hole par-3 course)
 * and passed any from there to 90, and the directory import wrote tees with no check at all. Now both, and
 * `nameMatchVenue`, ask `teeCheck` (src/lib/domain/venue.ts), against the par the round is scored from.
 *
 * Every expectation below is worked by hand from the ruling's lines, NOT by calling the code's helpers:
 *   d = CR - par;   refused when |d| > par / 4.5, or CR >= 90;   questioned (still saved) when
 *   d > par / 9 or d < -par / 7.2;   exactly on a line is the milder answer.
 * The par is the CARD's: the sum of its hole pars, a nine-hole card counted twice, because every rating the
 * app holds is for eighteen holes (a nine-hole round halves the rating and the par together).
 *
 * THE FENCE (Hard rule 1): one zz- club this file creates, invented names, @example.invalid, a session
 * that is a mock of `getSession`. Every row is deleted by the ids made here, in `afterAll`'s try, and the
 * catalogue rows in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/one-tee-rule-at-every-door.audit.test.ts
 */

const prisma = new PrismaClient();
const MARK = "zz-s5door";
const PID = process.pid;

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, renewSession: async () => false }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const actions = await import("@/app/actions/courses");

const made = { org: "", user: "" };
const courseOf: Record<string, string> = {};

// Cards, each summed by hand.
const NINE = [4, 4, 3, 5, 4, 4, 3, 5, 4]; // 4+4+3+5+4+4+3+5+4 = 36
const NINE_SI = [7, 1, 9, 5, 3, 2, 8, 6, 4];
const PAR72 = [...NINE, ...NINE]; // 36 + 36 = 72
const NINE35 = [4, 4, 3, 5, 4, 4, 3, 4, 4]; // 35
const PAR70 = [...NINE35, ...NINE35]; // 70
const PAR54 = new Array(18).fill(3); // 18 x 3 = 54
const NINE40 = [5, 4, 5, 4, 5, 4, 5, 4, 4]; // 4 x 5 + 5 x 4 = 40
const PAR80 = [...NINE40, ...NINE40]; // 80
const SI18 = [7, 1, 15, 5, 11, 3, 17, 9, 13, 8, 2, 16, 6, 12, 4, 18, 10, 14];

async function course(key: string, pars: number[] | null) {
  const c = await prisma.course.create({
    data: {
      organizationId: made.org,
      name: `${MARK} ${key} ${PID}`,
      pars: pars ? JSON.stringify(pars) : "",
      strokeIndex: pars ? JSON.stringify(pars.length === 9 ? NINE_SI : SI18) : "",
      yards: "",
    },
  });
  courseOf[key] = c.id;
}

beforeAll(async () => {
  const u = await prisma.user.create({
    data: { email: `${MARK}-sec-${PID}@example.invalid`, name: `${MARK} secretary`, emailVerifiedAt: new Date() },
  });
  made.user = u.id;
  const o = await prisma.organization.create({
    data: { name: `${MARK} club ${PID}`, kind: "club", members: { create: [{ userId: u.id, role: "owner" }] } },
  });
  made.org = o.id;
  // A club secretary with no tournament open: the courses screen's own session shape.
  session = { eventId: "", email: u.email, viewRole: "player", name: "zz", role: "player", userId: u.id, accountId: "" };
  await course("nine", NINE);
  await course("none", null);
  await course("par3", PAR54);
  await course("c72", PAR72);
  await course("c70", PAR70);
  await course("c80", PAR80);
});

afterAll(async () => {
  try {
    // By the MARK, so a run that died before this teardown is swept by the next one too.
    const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } })).map((o) => o.id);
    await prisma.tee.deleteMany({ where: { course: { organizationId: { in: orgs } } } });
    await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
    await prisma.organizationMember.deleteMany({ where: { organizationId: { in: orgs } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${MARK}-`, endsWith: "@example.invalid" } } });
  } finally {
    try {
      await prisma.courseCatalog.deleteMany({ where: { id: { startsWith: `${MARK}-` } } });
    } finally {
      await prisma.$disconnect();
    }
  }
});

const tee = (name: string, courseRating: number, slopeRating: number, par: number) => ({
  name: `${MARK} ${name}`,
  gender: "any",
  courseRating,
  slopeRating,
  par,
});

/** Saves a new set on `key`'s course; answers the result and the row it wrote (null when refused). */
async function saveNew(key: string, t: ReturnType<typeof tee>) {
  const r = await actions.saveTee(courseOf[key], t);
  const row = await prisma.tee.findFirst({ where: { courseId: courseOf[key], name: t.name } });
  return { r, row };
}

describe("(a) saveTee: the absolute floors are gone", () => {
  it("a nine-hole course: its eighteen-hole rating, 71.6, saves at par 72 (d = -0.4)", async () => {
    const { r, row } = await saveNew("nine", tee("Twice", 71.6, 113, 72));
    expect(r, JSON.stringify(r)).toEqual({ ok: true });
    expect(row).toMatchObject({ courseRating: 71.6, slopeRating: 113, par: 72 });
  });

  it.each(["nine", "none"])("a nine's own 35.8 (%s card) is refused with what to type: priced off 72 it takes 36 strokes from everybody", async (key) => {
    const { r, row } = await saveNew(key, tee("Nine", 35.8, 113, 36));
    expect(r.error).toBe(
      "A Course Rating of 35.8 looks like a nine-hole rating, and par 72 is for eighteen holes. Type the rating for eighteen: on a nine-hole course that is twice the nine's, with the same slope.",
    );
    expect(row).toBeNull();
  });

  it("an 18-hole par-3 course at 52.0 / par 54 saves (d = -2.0; refuse line 12, question line 7.5)", async () => {
    const { r, row } = await saveNew("par3", tee("Par3", 52.0, 95, 54));
    expect(r, JSON.stringify(r)).toEqual({ ok: true });
    expect(row).toMatchObject({ courseRating: 52, slopeRating: 95, par: 54 });
  });
});

describe("(b) saveTee refuses, in the ruling's words, only what no real tee can be", () => {
  it("55.9 at par 72 is refused (d = -16.1, past 72 / 4.5 = 16); nothing is written", async () => {
    const { r, row } = await saveNew("c72", tee("Low", 55.9, 120, 72));
    expect(r.ok).toBe(false);
    expect(r.error).toBe("A Course Rating of 55.9 and par 72 can't both be right for one set of tees. Check both on the scorecard.");
    expect(row).toBeNull();
  });

  it("56.0 at par 72 is exactly on the line (d = -16.0): not refused, saved", async () => {
    const { r, row } = await saveNew("c72", tee("OnLine", 56.0, 120, 72));
    expect(r, JSON.stringify(r)).toEqual({ ok: true });
    expect(row?.courseRating).toBe(56);
  });

  it("a nine-hole rating against an eighteen-hole card says so (35.2 is 0.8 from 36, within 72 / 9 = 8)", async () => {
    const { r, row } = await saveNew("c72", tee("NineOn18", 35.2, 128, 72));
    expect(r.error).toBe(
      "A Course Rating of 35.2 looks like a nine-hole rating, and par 72 is for eighteen holes. Type the rating for eighteen: on a nine-hole course that is twice the nine's, with the same slope.",
    );
    expect(row).toBeNull();
  });

  it.each([
    [54, false],
    [55, true],
    [155, true],
    [156, false],
  ])("slope %i with a 70.0 at par 72: saved %s (55-155)", async (slope, saves) => {
    const { r, row } = await saveNew("c72", tee(`Slope${slope}`, 70.0, slope, 72));
    if (saves) {
      expect(r, JSON.stringify(r)).toEqual({ ok: true });
    } else {
      expect(r.error).toBe("Slope Rating is between 55 and 155 (113 is standard). Leave it at 0 if you don't have it yet.");
      expect(row).toBeNull();
    }
  });

  it("a rating with slope 0 is refused, and a slope with rating 0", async () => {
    const a = await saveNew("c72", tee("NoSlope", 70.0, 0, 72));
    expect(a.r.error).toBe("A Course Rating without a Slope Rating can't be used. Enter both, or neither.");
    expect(a.row).toBeNull();
    const b = await saveNew("c72", tee("NoRating", 0, 120, 72));
    expect(b.r.error).toBe("A Slope Rating without a Course Rating can't be used. Enter both, or neither.");
    expect(b.row).toBeNull();
  });

  it("0 / 0 is 'not rated yet' and saves", async () => {
    const { r, row } = await saveNew("c72", tee("Unrated", 0, 0, 72));
    expect(r, JSON.stringify(r)).toEqual({ ok: true });
    expect(row).toMatchObject({ courseRating: 0, slopeRating: 0 });
  });

  it("CR 90.0 is refused at any par: on a par-80 card d = 10.0 is inside 80 / 4.5 = 17.8, and 89.9 saves", async () => {
    const at90 = await saveNew("c80", tee("Ninety", 90.0, 130, 80));
    expect(at90.r.error).toBe("A Course Rating of 90.0 and par 80 can't both be right for one set of tees. Check both on the scorecard.");
    expect(at90.row).toBeNull();
    // 89.9 - 80 = 9.9 is over 80 / 9 = 8.9: QUESTIONED, which is a warning and saves.
    const below = await saveNew("c80", tee("EightyNine", 89.9, 130, 80));
    expect(below.r, JSON.stringify(below.r)).toEqual({ ok: true });
  });
});

describe("(c) the par compared is the card's, never the typed box", () => {
  it("86.0 typed at par 72 on a par-70 card is REFUSED: d = 16.0 > 70 / 4.5 = 15.56 (against the typed 72, 14.0 would pass)", async () => {
    const { r, row } = await saveNew("c70", tee("Card70", 86.0, 130, 72));
    expect(r.error).toBe("A Course Rating of 86.0 and par 70 can't both be right for one set of tees. Check both on the scorecard.");
    expect(row).toBeNull();
  });

  it("86.0 typed at par 70 on a par-72 card SAVES: d = 14.0 inside 16 (against the typed 70 it would be refused)", async () => {
    const { r, row } = await saveNew("c72", tee("Card72", 86.0, 130, 70));
    expect(r, JSON.stringify(r)).toEqual({ ok: true });
    expect(row).toMatchObject({ courseRating: 86, par: 72 });
  });
});

describe("no stored rating is rewritten, and a rename never trips the rule (ruling 4)", () => {
  it("a set already stored at 86.0 / par 72 on the par-70 card renames and changes gender; a new rating is judged", async () => {
    const old = await prisma.tee.create({
      data: { courseId: courseOf.c70, name: `${MARK} Stored`, courseRating: 86.0, slopeRating: 130, par: 72 },
    });
    const renamed = await actions.saveTee(courseOf.c70, { ...tee("Renamed", 86.0, 130, 72), gender: "women" }, old.id);
    expect(renamed, JSON.stringify(renamed)).toEqual({ ok: true });
    expect(await prisma.tee.findUnique({ where: { id: old.id } })).toMatchObject({
      name: `${MARK} Renamed`,
      gender: "women",
      courseRating: 86,
      slopeRating: 130,
      par: 72,
    });
    const changed = await actions.saveTee(courseOf.c70, tee("Renamed", 86.1, 130, 72), old.id);
    expect(changed.ok).toBe(false);
    expect((await prisma.tee.findUnique({ where: { id: old.id } }))?.courseRating).toBe(86);
  });
});

describe("(d) the directory import: every tee passes the same rule, none is dropped", () => {
  async function catalogue(key: string, pars: number[], tees: object[]) {
    const id = `${MARK}-${key}-${PID}`;
    await prisma.courseCatalog.create({
      data: {
        id,
        name: `${MARK} Directory ${key} ${PID}`,
        city: "Nowhere",
        par: pars.reduce((a, b) => a + b, 0),
        pars: JSON.stringify(pars),
        yards: JSON.stringify(new Array(pars.length).fill(380)),
        strokeIndex: JSON.stringify(pars.length === 9 ? NINE_SI : SI18),
        tees: JSON.stringify(tees),
      },
    });
    expect(await prisma.courseCatalog.count({ where: { id } })).toBe(1);
    return id;
  }
  const dt = (name: string, gender: string, courseRating: number, slopeRating: number, par: number, yards = 6500) => ({
    name: `${MARK} ${name}`,
    gender,
    courseRating,
    slopeRating,
    par,
    yards,
  });

  it("on a par-72 card: fits kept, a refused tee saved UNRATED and named, a questioned tee saved and named", async () => {
    const id = await catalogue("i72", PAR72, [
      dt("Blue", "men", 72.4, 131, 72), // d = +0.4: fits
      dt("Nine", "any", 35.2, 128, 72), // d = -36.8: refused (a nine's rating on an eighteen)
      dt("Forward", "women", 61.9, 120, 72), // d = -10.1 < -72 / 7.2 = -10: questioned
      dt("NoSlope", "men", 70.1, 0, 72), // a rating without a slope: refused
      dt("Steep", "men", 70.0, 170, 72), // slope over 155: refused
      dt("Unrated", "any", 0, 0, 72), // not rated yet: fits
      dt("Long", "men", 74.0, 140, 72, 99999), // d = +2.0 fits; an absurd yardage is never a reason
    ]);
    const r = await actions.importCourseFromDirectory(id);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.teeCount).toBe(7);
    const rows = await prisma.tee.findMany({
      where: { courseId: r.courseId as string },
      orderBy: { position: "asc" },
      select: { name: true, gender: true, courseRating: true, slopeRating: true, par: true },
    });
    const n = (s: string) => `${MARK} ${s}`;
    expect(rows).toEqual([
      { name: n("Blue"), gender: "men", courseRating: 72.4, slopeRating: 131, par: 72 },
      { name: n("Nine"), gender: "any", courseRating: 0, slopeRating: 0, par: 72 },
      { name: n("Forward"), gender: "women", courseRating: 61.9, slopeRating: 120, par: 72 },
      { name: n("NoSlope"), gender: "men", courseRating: 0, slopeRating: 0, par: 72 },
      { name: n("Steep"), gender: "men", courseRating: 0, slopeRating: 0, par: 72 },
      { name: n("Unrated"), gender: "any", courseRating: 0, slopeRating: 0, par: 72 },
      { name: n("Long"), gender: "men", courseRating: 74, slopeRating: 140, par: 72 },
    ]);
    expect(r.teeFlags).toEqual([
      { name: n("Nine"), kind: "refused", flag: "Rating not used: 35.2 and slope 128 don't fit par 72. Type them from the scorecard." },
      { name: n("Forward"), kind: "questioned", flag: "Check the rating: 61.9 against par 72 is unusual." },
      { name: n("NoSlope"), kind: "refused", flag: "Rating not used: 70.1 and slope 0 don't fit par 72. Type them from the scorecard." },
      { name: n("Steep"), kind: "refused", flag: "Rating not used: 70.0 and slope 170 don't fit par 72. Type them from the scorecard." },
    ]);
  });

  it("on a nine-hole card: the eighteen-hole rating (71.6) fits, and a nine's own (35.8) comes in unrated and named", async () => {
    // Both are judged at the nine counted twice, 72: 71.6 is -0.4; 35.8 is -36.2, past 16.
    const id = await catalogue("i9", NINE, [dt("NineOwn", "any", 35.8, 113, 36), dt("NineDoubled", "any", 71.6, 113, 72)]);
    const r = await actions.importCourseFromDirectory(id);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const rows = await prisma.tee.findMany({
      where: { courseId: r.courseId as string },
      orderBy: { position: "asc" },
      select: { courseRating: true, slopeRating: true },
    });
    expect(rows).toEqual([
      { courseRating: 0, slopeRating: 0 },
      { courseRating: 71.6, slopeRating: 113 },
    ]);
    expect(r.teeFlags).toEqual([
      { name: `${MARK} NineOwn`, kind: "refused", flag: "Rating not used: 35.8 and slope 113 don't fit par 72. Type them from the scorecard." },
    ]);
  });
});

describe("every door asks the one rule (source)", () => {
  const body = (src: string, name: string) => src.slice(src.indexOf(`export async function ${name}(`)).split("\nexport ")[0];

  it("saveTee and nameMatchVenue ask `teeProblems`; the import asks `importedTee`; no private range is left", () => {
    const src = readSource("src/app/actions/courses.ts").replace(/\r\n/g, "\n");
    expect(body(src, "saveTee")).toContain("teeProblems(");
    expect(body(src, "nameMatchVenue")).toContain("teeProblems(");
    expect(body(src, "importCourseFromDirectory")).toContain("importedTee(");
    expect(src).not.toMatch(/function teeProblem\(/);
    expect(src).not.toMatch(/courseRating\s*<\s*55\b/);
    // CONTROL: the slices are the functions, not empty strings that contain nothing.
    expect(body(src, "saveTee").length).toBeGreaterThan(200);
    expect(body(src, "importCourseFromDirectory")).toContain("addCourseToLibrary(");
  });
});

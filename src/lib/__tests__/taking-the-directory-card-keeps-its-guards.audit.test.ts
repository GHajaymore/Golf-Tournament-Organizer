import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * D22-TAKE-AS-CHECKED, THE GUARDS THE BUILD MUST KEEP (hard cases, written before the build, 22 Dec 2026; moved here from
 * D19-IMPORT-ONLY by the Golf Product Lead's ruling of 22 Dec). GREEN on main ba8eab5c9, kept apart from the red cases in
 * `taking-the-directory-card-changes-only-the-card-judged.audit.test.ts` so the planted faults have a green file to turn red: a
 * take with nothing changed, a save landing INSIDE the take, a twin of one name and one listing, a card pasted under a name the
 * club already has, and (I9) a directory whose YARDS alone moved since the check, which the ruling says is still taken: nothing
 * scores off yardage. Rows marked `zz-card-copies-g` (not `-t`, as said below).
 *
 * D22-TAKE-AS-CHECKED: TAKING THE DIRECTORY'S CARD CHANGES ONLY THE CARD THAT WAS CHECKED.
 *
 * "Check source" shows the secretary how the directory's card differs from the club's, hole by hole (`checkCourseAgainstSource`).
 * "Take the directory's card" (`applySourceCard`) is the deliberate act of importing it, and lands the card as CHECKED by that
 * person, because they have just compared it. But the take is sent the course's id and nothing else: it reads the club's card
 * again and asks the directory again, so what it writes, and what it writes over, need not be what was compared.
 *   - another tab saves a new version of the club's card between the check and the take: the take writes over a card nobody compared;
 *   - the directory's answer changes between the two: the take imports a card nobody saw, and marks it checked;
 *   - the take is pressed on a twin of the same name: it changes a card the comparison was never about.
 * The guard that is there (`writeScoringCard` writes only over the card the TAKE read) covers a save landing inside the take,
 * not one landing between the comparison and the press.
 *
 * WHAT IS RIGHT: the take writes the directory's card only over the club's card the secretary compared, and only the
 * directory card they were shown; otherwise it is refused in words and nothing is written. A card is the Committee's
 * statement of par and stroke index (Committee Procedures 5A; the stroke index, Rules of Handicapping Appendix E), and
 * "checked" is a person's word that it is right, given for the figures in front of them.
 *
 * WHAT THE PRESS SENDS is the builder's to choose. Here it is the third argument of `applySourceCard`: the club's card and
 * the directory's card as the check showed them (`Judged`). Change only `take()` if the build sends it another way.
 *
 * THE CARDS, by hand (each passes `cardRefusal`):
 *   A, the club's     4 4 3 5 4 4 3 4 5 | 4 3 4 4 5 3 4 4 4   par 71, index 1 at hole 4, index 3 at hole 9
 *   D, directory      A's pars; holes 4 and 9 swap indexes 1 and 3          par 71, index 1 at hole 9   (2 holes differ)
 *   D2, directory     D with hole 11 a 4                                     par 72, index 1 at hole 9   (3 holes differ from A)
 *   B, the other tab  A with hole 7 a 4                                      par 72, index 1 at hole 4
 * ONE ABSOLUTE ROW: a take with nothing changed leaves the course on D, par 71, its one stroke at hole 9, marked checked.
 *
 * The directory is a mock (`fetchLiveDirectoryCourse`); nothing leaves the building. Rows marked `zz-card-copies-t`,
 * invented courses and names, `@example.invalid`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/taking-the-directory-card-changes-only-the-card-judged.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole: string; userId: string; accountId: string };
type Card = { pars: number[]; strokeIndex: number[] };
/** What the secretary had in front of them when they pressed: the club's card and the directory's, as the check compared them. */
type Judged = { club: Card; source: Card };

const PARS_A = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4, 5, 3, 4, 4, 4];
const SI_A = [9, 5, 17, 1, 11, 7, 15, 13, 3, 10, 18, 6, 12, 2, 16, 8, 14, 4];
const SI_D = SI_A.map((s, i) => (i === 3 ? 3 : i === 8 ? 1 : s));
const PARS_D2 = PARS_A.map((p, i) => (i === 10 ? 4 : p));
const PARS_B = PARS_A.map((p, i) => (i === 6 ? 4 : p));
const YARDS = new Array<number>(18).fill(355);
const A: Card = { pars: PARS_A, strokeIndex: SI_A };
const D: Card = { pars: PARS_A, strokeIndex: SI_D };
const D2: Card = { pars: PARS_D2, strokeIndex: SI_D };
const B: Card = { pars: PARS_B, strokeIndex: SI_A };

const session: { current: Session | null } = { current: null };
/** What the directory answers, and a press that lands while the take is asking it (after the take has read the club's card). */
const directory: { card: Card; yards: number[]; during: (() => Promise<void>) | null; landed: number; asked: number } = {
  card: D, yards: YARDS, during: null, landed: 0, asked: 0,
};
const DIRECTORY_ID = `zz-card-copies-g-${randomBytes(4).toString("hex")}`;

vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/course-directory", async (original) => ({
  ...(await original<typeof import("@/lib/services/course-directory")>()),
  fetchLiveDirectoryCourse: async (id: string) => {
    if (id !== DIRECTORY_ID) return null;
    directory.asked += 1;
    const press = directory.during;
    directory.during = null;
    if (press) {
      await press();
      directory.landed += 1;
    }
    const { pars, strokeIndex } = directory.card;
    return {
      id, name: "zz invented directory course", city: "", state: "", country: "", website: "", address: "", tees: [],
      card: { usable: true as const, pars, strokeIndex, yards: directory.yards },
    };
  },
}));

const { applySourceCard, checkCourseAgainstSource, importClubCourseCard, saveClubCourse } = await import("@/app/actions/courses");

const prisma = new PrismaClient();
const MARK = "zz-card-copies-g";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${MARK}-secretary-${RUN}@example.invalid`;
const SOURCE_URL = `https://api.opengolfapi.org/api/v1/courses/${DIRECTORY_ID}`;

const f = { org: "", user: "", desk: "" };

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

const total = (pars: readonly number[]) => pars.reduce((a, b) => a + b, 0);

/** A course the club took from the directory. Written as a row, so a twin of one name can exist as older libraries hold them. */
async function fromDirectory(name: string, card: Card = A): Promise<{ id: string; name: string }> {
  const c = await prisma.course.create({
    data: {
      organizationId: f.org, name: `${MARK} ${name}`, city: "Invented Strand", pars: JSON.stringify(card.pars), yards: JSON.stringify(YARDS),
      strokeIndex: JSON.stringify(card.strokeIndex), source: "imported", sourceUrl: SOURCE_URL,
    },
  });
  return { id: c.id, name: c.name };
}

/** The course as stored: its card, and whether somebody's word that it is right is on it. */
async function stored(id: string): Promise<Card & { checked: boolean }> {
  const c = await prisma.course.findUniqueOrThrow({ where: { id } });
  return { pars: JSON.parse(c.pars), strokeIndex: JSON.parse(c.strokeIndex), checked: c.verifiedAt !== null };
}

/** Check source, as the secretary presses it: the differences it showed, and what was compared. */
async function check(id: string): Promise<{ holes: string[]; judged: Judged }> {
  const club = await stored(id);
  const r = await checkCourseAgainstSource(id);
  expect({ ok: r.ok, error: r.error ?? "" }, "CONTROL: Check source itself was refused").toEqual({ ok: true, error: "" });
  return {
    holes: (r.differences ?? []).map((d) => `${d.hole} ${d.field} ${d.ours}>${d.theirs}`),
    judged: { club: { pars: club.pars, strokeIndex: club.strokeIndex }, source: { ...directory.card } },
  };
}

/** Take the directory's card, sending what was judged. ONE place to change if the build sends it another way. */
async function take(id: string, judged: Judged, played: "ask" | "keep-history" | "rescore" = "ask"): Promise<{ ok: boolean; error: string }> {
  const press = applySourceCard as unknown as (courseId: string, played: string, judged: Judged) => Promise<{ ok: boolean; error?: string }>;
  const r = await press(id, played, judged);
  return { ok: r.ok, error: r.error ?? "" };
}

/** Another tab of the same club saves the course's card. */
async function otherTabSaves(c: { id: string; name: string }, card: Card, played?: "keep-history" | "rescore") {
  const r = await saveClubCourse({ id: c.id, name: c.name, city: "Invented Strand", pars: card.pars, yards: YARDS, strokeIndex: card.strokeIndex, ...(played ? { played } : {}) });
  expect({ ok: r.ok, error: r.error ?? "" }, "CONTROL: the other tab's save was refused").toEqual({ ok: true, error: "" });
}

beforeAll(async () => {
  await cleanup();
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${MARK} secretary`, password: "x:unusable", emailVerifiedAt: new Date() } });
  f.user = user.id;
  f.org = (await prisma.organization.create({ data: { name: `${MARK} club ${RUN}`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  // The tournament the secretary has open while they look after the club's courses.
  f.desk = (await prisma.event.create({
    data: {
      organizationId: f.org, name: `${MARK} desk ${RUN}`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: `${MARK}-${RUN}-desk`,
    },
  })).id;
  await prisma.account.create({ data: { eventId: f.desk, email: EMAIL, name: `${MARK} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${MARK} secretary`, eventId: f.desk, role: "admin", viewRole: "admin", userId: f.user, accountId: "" };
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** Before each case: the directory says D and nothing is waiting to land. */
function directorySays(card: Card) {
  directory.card = card;
  directory.yards = YARDS;
  directory.during = null;
  directory.landed = 0;
}

describe("the cards, by hand", () => {
  it("CONTROL: par 71 / 71 / 72 / 72, and the index-1 hole of each", () => {
    expect([A, D, D2, B].map((c) => [total(c.pars), c.strokeIndex.indexOf(1) + 1])).toEqual([[71, 4], [71, 9], [72, 9], [72, 4]]);
  });
});

describe("a take with nothing changed since the check", () => {
  it("I4 GREEN (control): the check shows the two holes, the take puts the course on D and marks it checked", async () => {
    directorySays(D);
    const c = await fromDirectory(`Whinmoor Sands ${RUN}`);
    const seen = await check(c.id);
    expect(seen.holes, "Check source did not show the two holes, worked by hand").toEqual(["4 strokeIndex 1>3", "9 strokeIndex 3>1"]);
    expect(await take(c.id, seen.judged)).toEqual({ ok: true, error: "" });
    expect(await stored(c.id), "the course is not on the directory's card, checked").toEqual({ ...D, checked: true });
  });

  it("I9 GREEN (guard): the directory's YARDS alone change after the check: still taken, on D's pars and index, the new yards, checked", async () => {
    directorySays(D);
    const c = await fromDirectory(`Shearwater Neck ${RUN}`);
    const seen = await check(c.id);
    expect(seen.holes, "CONTROL: Check source did not show the two holes").toEqual(["4 strokeIndex 1>3", "9 strokeIndex 3>1"]);
    // Every hole twenty-five yards longer: 18 x 380 = 6,840 yards, where the check saw 18 x 355 = 6,390. Nothing scores off it.
    const longer = new Array<number>(18).fill(380);
    directory.yards = longer;
    expect(await take(c.id, seen.judged), "a take was refused because the yardage alone moved").toEqual({ ok: true, error: "" });
    expect(await stored(c.id), "the course is not on the directory's card, checked").toEqual({ ...D, checked: true });
    const yards = JSON.parse((await prisma.course.findUniqueOrThrow({ where: { id: c.id } })).yards) as number[];
    expect(yards.reduce((a, b) => a + b, 0), "the directory's new yardage was not taken").toBe(6840);
  });
});

describe("guards the build must keep", () => {
  it("I5 GREEN (guard): another tab's save lands INSIDE the take, while it asks the directory: refused in words, and the other tab's card stays", async () => {
    directorySays(D);
    const c = await fromDirectory(`Thrushgill ${RUN}`);
    const seen = await check(c.id);
    directory.during = () => otherTabSaves(c, B);
    const r = await take(c.id, seen.judged);
    expect(directory.landed, "CONTROL: the other tab's save did not land during the take").toBe(1);
    const after = await stored(c.id);
    expect({ pars: after.pars, strokeIndex: after.strokeIndex }, "the take wrote over a save that landed while it ran").toEqual(B);
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/changed/i) });
  });

  it("I6 GREEN (guard): two courses of one name and one listing, the same card: the take changes the one it was pressed on only", async () => {
    directorySays(D);
    const pressed = await fromDirectory(`Mallow Strand ${RUN}`);
    const twin = await prisma.course.create({
      data: {
        organizationId: f.org, name: pressed.name, city: "Invented Strand", pars: JSON.stringify(A.pars), yards: JSON.stringify(YARDS),
        strokeIndex: JSON.stringify(A.strokeIndex), source: "imported", sourceUrl: SOURCE_URL,
      },
    });
    const seen = await check(pressed.id);
    expect(await take(pressed.id, seen.judged)).toEqual({ ok: true, error: "" });
    expect(await stored(pressed.id), "CONTROL: the course pressed was not taken onto D").toEqual({ ...D, checked: true });
    expect(await stored(twin.id), "the take changed the other course of the same name").toEqual({ ...A, checked: false });
  });

  it("I7 GREEN (guard): a card pasted under a name the club already has is refused, names it, and changes neither card", async () => {
    const held = await fromDirectory(`Brindle Ness ${RUN}`);
    const before = await prisma.course.count({ where: { organizationId: f.org, name: held.name } });
    const r = await importClubCourseCard({ name: held.name, city: "", pars: B.pars.join(" "), strokeIndex: B.strokeIndex.join(" ") });
    expect({ ok: r.ok, error: r.error ?? "" }).toEqual({ ok: false, error: `${held.name} is already in your course library.` });
    expect(await prisma.course.count({ where: { organizationId: f.org, name: held.name } }), "a second course of the same name was made").toBe(before);
    expect(await stored(held.id), "pasting a card under its name changed the course already held").toEqual({ ...A, checked: false });
  });
});

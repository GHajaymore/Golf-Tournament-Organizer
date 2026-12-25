import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * D22-TAKE-AS-CHECKED: TAKING THE DIRECTORY'S CARD CHANGES ONLY THE CARD THAT WAS CHECKED (hard cases, written before the
 * build, 22 Dec 2026; the Golf Product Lead's ruling of 22 Dec, section 3, moved these rows here from D19-IMPORT-ONLY, which is
 * the score-card import). Every case after the hand control is RED on main ba8eab5c9, for the fault's reason; the build is done
 * when they pass. The cases a fix could break, green today, are in `taking-the-directory-card-keeps-its-guards.audit.test.ts`.
 *
 * THE RULING: the take is allowed only while BOTH sides are what was compared, the club's scoring card (compared FIRST, before
 * the directory is asked) and the directory's. Yardage alone moving does not refuse. Any refusal writes nothing at all: no card,
 * no "checked" mark, no keep-history, no re-score. Its words, shown where Take was pressed:
 *   the club's card changed   "The card of <Course> was changed on another screen. Check source again before taking the directory's
 *                              card." ("Two more, 23 Dec", 1: one sentence for both rulings, #1895)
 *   the directory's changed   "The directory's card has changed since you checked it, so nothing was taken. Check again to see
 *                              the new differences."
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
 * WHAT THE PRESS SENDS is the third argument of `applySourceCard`: the club's card (`saw`) and the directory's (`shown`), as the
 * check handed them back.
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
const directory: { card: Card; during: (() => Promise<void>) | null; landed: number; asked: number } = { card: D, during: null, landed: 0, asked: 0 };
const DIRECTORY_ID = `zz-card-copies-t-${randomBytes(4).toString("hex")}`;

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
      card: { usable: true as const, pars, strokeIndex, yards: YARDS },
    };
  },
}));

const { applySourceCard, checkCourseAgainstSource, saveClubCourse } = await import("@/app/actions/courses");

const prisma = new PrismaClient();
const MARK = "zz-card-copies-t";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${MARK}-secretary-${RUN}@example.invalid`;
const SOURCE_URL = `https://api.opengolfapi.org/api/v1/courses/${DIRECTORY_ID}`;

const clubCardChanged = (name: string) => `The card of ${name} was changed on another screen. Check source again before taking the directory's card.`;
const DIRECTORY_CARD_CHANGED = "The directory's card has changed since you checked it, so nothing was taken. Check source again to see the new differences.";

const f = { org: "", user: "", desk: "" };
let made = 0;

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
  made += 1;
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
  expect([r.compared, r.shown], "CONTROL: Check source did not hand back the two cards it compared").toEqual([{ pars: club.pars, strokeIndex: club.strokeIndex }, directory.card]);
  return {
    holes: (r.differences ?? []).map((d) => `${d.hole} ${d.field} ${d.ours}>${d.theirs}`),
    judged: { club: r.compared!, source: r.shown! },
  };
}

/** Take the directory's card, sending both cards the check compared, as the screen does. ONE place to change if it is sent another way. */
async function take(id: string, judged: Judged, played: "ask" | "keep-history" | "rescore" = "ask"): Promise<{ ok: boolean; error: string }> {
  const r = await applySourceCard(id, played, { saw: judged.club, shown: judged.source });
  return { ok: r.ok, error: r.error ?? "" };
}

/** Another tab of the same club saves the course's card. */
async function otherTabSaves(c: { id: string; name: string }, card: Card, played?: "keep-history" | "rescore") {
  const r = await saveClubCourse({ id: c.id, name: c.name, city: "Invented Strand", pars: card.pars, yards: YARDS, strokeIndex: card.strokeIndex, ...(played ? { played } : {}) });
  expect({ ok: r.ok, error: r.error ?? "" }, "CONTROL: the other tab's save was refused").toEqual({ ok: true, error: "" });
}

/** A medal played at the course: one round, two cards returned. */
async function playedAt(courseId: string, courseName: string): Promise<string> {
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${MARK} links medal ${made} ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
      dates: "", course: courseName, city: "", address: "", regDeadline: "", capacity: 40, shareToken: `${MARK}-${RUN}-m${made}`, courseId,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: "2026-05-16", nine: "full" },
  });
  for (const n of [1, 2]) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${MARK} golfer ${n}`, email: `${MARK}-g${n}-${made}-${RUN}@example.invalid`, seed: n, status: "confirmed", handicap: 9.8 + n },
    });
    await prisma.scorecard.create({ data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: JSON.stringify(new Array(18).fill(5)), status: "entered" } });
  }
  return event.id;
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
  directory.during = null;
  directory.landed = 0;
}

describe("the cards, by hand", () => {
  it("CONTROL: par 71 / 71 / 72 / 72, and the index-1 hole of each", () => {
    expect([A, D, D2, B].map((c) => [total(c.pars), c.strokeIndex.indexOf(1) + 1])).toEqual([[71, 4], [71, 9], [72, 9], [72, 4]]);
  });
});

describe("changed between the check and the take", () => {
  it("I1 RED: another tab saves a new version of the club's card: the take is refused and the other tab's card stays", async () => {
    directorySays(D);
    const c = await fromDirectory(`Corrie Point ${RUN}`);
    const seen = await check(c.id);
    await otherTabSaves(c, B);
    const r = await take(c.id, seen.judged);
    const after = await stored(c.id);
    expect({ pars: after.pars, strokeIndex: after.strokeIndex }, "the take wrote over a card nobody compared").toEqual(B);
    expect(r.ok, "a take of a card nobody compared was answered as done").toBe(false);
    expect(after.checked, "a card nobody compared is marked checked").toBe(false);
    expect(r.error, "the refusal does not say the club's card changed, in the ruling's words").toBe(clubCardChanged(c.name));
  });

  it("I2 RED: the directory's card changes after the check: the take imports nothing nobody saw", async () => {
    directorySays(D);
    const c = await fromDirectory(`Haggstone Burn ${RUN}`);
    const seen = await check(c.id);
    directory.card = D2;
    const r = await take(c.id, seen.judged);
    const after = await stored(c.id);
    expect({ pars: after.pars, strokeIndex: after.strokeIndex }, "the take imported a card the secretary was never shown, and marked it checked").toEqual(A);
    expect(r.ok, "a take of a card nobody was shown was answered as done").toBe(false);
    expect(after.checked, "a card the secretary was never shown is marked checked").toBe(false);
    expect(r.error, "the refusal does not say the directory's card changed, in the ruling's words").toBe(DIRECTORY_CARD_CHANGED);
  });

  it("I3 RED: rounds played on the course; the other tab re-scores them on B; 'Keep those results' on the take is refused, and the medal is not cut from its course", async () => {
    directorySays(D);
    const c = await fromDirectory(`Ellerholme ${RUN}`);
    const medal = await playedAt(c.id, c.name);
    const seen = await check(c.id);
    await otherTabSaves(c, B, "rescore");
    const r = await take(c.id, seen.judged, "keep-history");
    const after = await stored(c.id);
    const event = await prisma.event.findUniqueOrThrow({ where: { id: medal }, select: { courseId: true, customPars: true } });
    expect({ pars: after.pars, strokeIndex: after.strokeIndex }, "the take wrote over a card nobody compared").toEqual(B);
    expect(event, "the medal was given a kept card and cut from its course by a take that should not have happened").toEqual({ courseId: c.id, customPars: "" });
    expect(r.ok).toBe(false);
  });

  it("I8 RED: the take is pressed on a twin of the same name with the other's comparison: the twin's card is not changed", async () => {
    directorySays(D);
    const judgedOne = await fromDirectory(`Scaur Head ${RUN}`);
    // The twin: the same name and listing, another card (B). What a library held before the one door refused a second.
    const twin = await prisma.course.create({
      data: {
        organizationId: f.org, name: judgedOne.name, city: "Invented Strand", pars: JSON.stringify(B.pars), yards: JSON.stringify(YARDS),
        strokeIndex: JSON.stringify(B.strokeIndex), source: "imported", sourceUrl: SOURCE_URL,
      },
    });
    const seen = await check(judgedOne.id);
    const r = await take(twin.id, seen.judged);
    const after = await stored(twin.id);
    expect({ pars: after.pars, strokeIndex: after.strokeIndex }, "the take changed a card the comparison was never about").toEqual(B);
    expect(r.ok).toBe(false);
    expect(await stored(judgedOne.id), "CONTROL: the course compared changed").toEqual({ ...A, checked: false });
  });

  it("I10 RED: I1 with 'Keep those results' chosen on the take: nothing kept on the medal, nothing re-scored, no checked mark", async () => {
    directorySays(D);
    const c = await fromDirectory(`Kittiwake Stack ${RUN}`);
    const seen = await check(c.id);
    // Nothing is scored on the course yet, so the other tab's save asks nothing.
    await otherTabSaves(c, B);
    // Then the afternoon's cards come in, on B.
    const medal = await playedAt(c.id, c.name);
    const r = await take(c.id, seen.judged, "keep-history");
    const after = await stored(c.id);
    const event = await prisma.event.findUniqueOrThrow({ where: { id: medal }, select: { courseId: true, customPars: true, customStrokeIndex: true } });
    expect({ pars: after.pars, strokeIndex: after.strokeIndex }, "the take wrote over a card nobody compared").toEqual(B);
    expect(event, "a take that should not have happened kept a card on the medal and cut it from its course").toEqual({ courseId: c.id, customPars: "", customStrokeIndex: "" });
    expect(after.checked, "a card nobody compared is marked checked").toBe(false);
    expect(r).toEqual({ ok: false, error: clubCardChanged(c.name) });
  });
});

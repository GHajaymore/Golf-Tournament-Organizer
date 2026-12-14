import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A TOURNAMENT'S OWN COURSE IS ONE OF ITS VENUES.
 *
 * Every writer of a venue links it — `setStageCourse`, `setMatchCourse` and
 * `nameMatchVenue` all upsert an `EventCourse` row, each under a comment
 * saying why: "so the existing per-match course picker and every downstream
 * resolver accept it". `saveEvent` — the screen where a club picks the course
 * in the first place — wrote `Event.courseId` and stopped.
 *
 * So a tournament could hold two answers to "where is this played" that
 * disagreed, and the demo data does: `Event.courseId` names Blue Ash while
 * the only `EventCourse` row names Green Crest.
 *
 * IT IS NOT COSMETIC, because `teesForEvent` reads tees through the VENUE
 * join. On that tournament the "Played from" picker offered Green Crest's
 * three sets under a header reading Blue Ash — and `teeForPlay`, asked to
 * scope its fallback to `event.courseId`, found no tees at that course at all
 * and fell through to the first across every venue. A round at Blue Ash
 * priced off Green Crest's slope.
 *
 * Asserted against real rows because that is where it lives: the link table,
 * the action, and the tee reader are three pieces and the gap was between
 * them.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-EVENTVENUE";
const EMAIL = `${TAG}-owner@example.invalid`.toLowerCase();

const session = { email: EMAIL, name: `${TAG} owner`, eventId: "", role: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { saveEvent } = await import("@/app/actions/tournament");
const { teesForEvent } = await import("@/lib/services/handicaps");

let eventId = "";
let homeId = "";
let awayId = "";

const PARS = new Array(18).fill(4);

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

beforeAll(async () => {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${TAG} owner` } });
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  await prisma.organizationMember.create({
    data: { organizationId: org.id, userId: user.id, role: "owner" },
  });

  const card = {
    pars: JSON.stringify(PARS),
    yards: JSON.stringify(new Array(18).fill(400)),
    strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
  };
  const [home, away] = await Promise.all([
    prisma.course.create({ data: { organizationId: org.id, name: `${TAG} home`, city: "", ...card } }),
    prisma.course.create({ data: { organizationId: org.id, name: `${TAG} away`, city: "", ...card } }),
  ]);
  homeId = home.id;
  awayId = away.id;
  await Promise.all([
    prisma.tee.create({
      data: { courseId: home.id, name: `${TAG} home white`, courseRating: 71, slopeRating: 120, par: 72 },
    }),
    prisma.tee.create({
      data: { courseId: away.id, name: `${TAG} away white`, courseRating: 68, slopeRating: 105, par: 72 },
    }),
  ]);

  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} open`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
    },
  });
  eventId = event.id;
  session.eventId = eventId;
  await prisma.account.create({
    data: { eventId, email: EMAIL, name: `${TAG} owner`, role: "admin" },
  });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** The shape `saveEvent` takes, with only the venue varying. */
const details = (courseId: string, course: string) => ({
  name: `${TAG} open`,
  dates: "",
  format: "match",
  course,
  courseId,
  city: "",
  address: "",
  regDeadline: "",
  capacity: 0,
  playerCountMode: "registration",
  manualPlayerCount: 0,
  courseMode: "fixed",
  sideStyle: "individual",
});

describe("picking the tournament's course makes it a venue", () => {
  it("links it, so the tee reader can see its sets", async () => {
    /**
     * THE WHOLE BUG, AS ONE ASSERTION. Before this, `teesForEvent` came back
     * EMPTY for a tournament whose course had been chosen on Tournament
     * details — the tees exist, the course exists, and the join row that
     * connects them was never written. The picker on that same screen then
     * had nothing to offer, or worse, offered another venue's sets.
     */
    await saveEvent(details(homeId, `${TAG} home`));

    const links = await prisma.eventCourse.findMany({ where: { eventId }, select: { courseId: true } });
    expect(links.map((l) => l.courseId), "the chosen course is not a venue").toContain(homeId);

    const tees = await teesForEvent(eventId);
    expect(tees.map((t) => t.name), "its tees are invisible to the tee picker").toContain(
      `${TAG} home white`,
    );
  });

  it("adds a venue when the course changes, and retires nothing", async () => {
    /**
     * UPSERT, NEVER DELETE. A tournament may legitimately have several
     * venues, and a round or a match may already point at the old one —
     * removing it would orphan them, and `teeForPlay` would then step past a
     * tee that no longer resolves. Changing the event's course adds; the
     * Courses list is where a venue is retired deliberately.
     */
    await saveEvent(details(awayId, `${TAG} away`));

    const after = (
      await prisma.eventCourse.findMany({ where: { eventId }, select: { courseId: true } })
    ).map((l) => l.courseId);
    expect(after, "the new course was not linked").toContain(awayId);
    expect(after, "changing the course silently retired the old venue").toContain(homeId);
  });

  it("links nothing when the course was typed rather than picked", async () => {
    /**
     * A name with no id is a course this club does not have on file, which is
     * a real and supported answer — `saveEvent` stores the name and leaves
     * `courseId` null. There is nothing to link, and inventing a row would
     * be worse than the gap: it would put a course in the venue list that
     * has no card, no tees and no id to hang either on.
     */
    const before = await prisma.eventCourse.count({ where: { eventId } });
    await saveEvent(details("", "Somewhere the club has never played"));
    expect(await prisma.eventCourse.count({ where: { eventId } })).toBe(before);
  });
});

/**
 * THE PLAYERS ARRANGE THEIR OWN COURSE (13 Dec 2026). Choosing it blanks the event's course and leaves the venue it had, and the
 * screen read that one venue back as the event's course: the next change of name stored it, and no match asked where it was played.
 */
describe("an event whose players arrange their own course holds none", () => {
  it("whatever the screen sends with another change", async () => {
    const held = () => prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { name: true, course: true, courseId: true, courseMode: true } });
    // CONTROL: the same course, sent for an event on one course, is stored.
    expect((await saveEvent(details(homeId, `${TAG} home`))).ok).toBe(true);
    expect(await held()).toMatchObject({ course: `${TAG} home`, courseId: homeId, courseMode: "fixed" });

    expect((await saveEvent({ ...details(homeId, `${TAG} home`), courseMode: "open" })).ok).toBe(true);
    expect(await held(), "the old venue was written back as the event's course").toMatchObject({ course: "", courseId: null, courseMode: "open" });
    expect((await saveEvent({ ...details(homeId, `${TAG} home`), name: `${TAG} open renamed`, courseMode: "open" })).ok).toBe(true);
    expect(await held()).toEqual({ name: `${TAG} open renamed`, course: "", courseId: null, courseMode: "open" });
  });
});

describe("a tournament set up before the link existed still finds its tees", () => {
  /**
   * THE READ ANSWERS CORRECTLY, SO NOTHING HAS TO BE MIGRATED.
   *
   * `saveEvent` links the course now, but every tournament set up before it
   * did holds a course in `Event.courseId` that no `EventCourse` row names —
   * and nine reads asked the join alone. For those the tees at the course the
   * tournament is actually played on were invisible: the picker offered
   * another venue's sets, and `teeForPlay` scoping its fallback to
   * `event.courseId` found nothing there and fell through to the first across
   * every venue.
   *
   * A backfill would have had to write to every event in the database —
   * including the ones holding real people — to repair something the reader
   * can simply answer. `playedOnBy` asks for the venues OR the event's own
   * course, in one `where`, so a legacy tournament is right on its next page
   * load and nobody has to remember to run anything.
   *
   * The fixture is deliberately the BROKEN shape: a courseId and no link.
   */
  let legacyId = "";

  beforeAll(async () => {
    const org = await prisma.organization.findFirst({
      where: { name: `${TAG} club` },
      select: { id: true },
    });
    const legacy = await prisma.event.create({
      data: {
        organizationId: org!.id,
        name: `${TAG} legacy`,
        dates: "",
        course: `${TAG} home`,
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-legacy-${process.pid}`,
        // The course is set and NOTHING links it — exactly what `saveEvent`
        // used to leave behind.
        courseId: homeId,
      },
    });
    legacyId = legacy.id;
  });

  it("has no venue row at all — the fixture is the broken shape", async () => {
    // Without this the test below could pass on a tournament that happens to
    // be linked, proving nothing about the case it exists for.
    expect(await prisma.eventCourse.count({ where: { eventId: legacyId } })).toBe(0);
  });

  it("sees the tees at the course it is played on", async () => {
    const tees = await teesForEvent(legacyId);
    expect(tees.map((t) => t.name), "an unlinked course's tees are invisible").toContain(
      `${TAG} home white`,
    );
  });

  it("does not thereby see another course's", async () => {
    // The widening must reach the event's OWN course and stop. A scope that
    // picked up the whole club's library would price a round off a course the
    // tournament has nothing to do with.
    const tees = await teesForEvent(legacyId);
    expect(tees.map((t) => t.name), "the scope reached past this tournament").not.toContain(
      `${TAG} away white`,
    );
    expect(awayId).not.toBe(homeId);
  });
});

/**
 * THE TEES THE SCREEN OFFERS ARE THE TEES THE SAVE ACCEPTS (2026-10-10).
 *
 * `playedOnBy` was written to fix "nine reads" that asked the venue join
 * alone. Ten more places still asked it — and three of them are the SAVES
 * that check a chosen tee belongs to this tournament. So on a tournament
 * whose course is held in `Event.courseId` with no venue row, the picker
 * (which reads through `playedOnBy`) offered the course's tees, and every
 * save refused them: "Those tees aren't on this tournament's course."
 *
 * Found by the control crawler on the seeded club's scramble: choose Blue for
 * a player on Registration, and after a reload the box read the round's tees
 * again. The same narrow question was also asked by the loader's own tee
 * list, the side handicaps, net skins, the net import and the match-card
 * derivation — each of which then priced that tournament off no tees at all.
 */
describe("a tournament whose course has no venue row", () => {
  let legacyId = "";
  let teeId = "";
  let playerId = "";
  let flightId = "";

  beforeAll(async () => {
    const legacy = await prisma.event.findFirst({ where: { name: `${TAG} legacy` }, select: { id: true } });
    legacyId = legacy!.id;
    teeId = (await prisma.tee.findFirst({ where: { name: `${TAG} home white` }, select: { id: true } }))!.id;
    await prisma.account.create({ data: { eventId: legacyId, email: EMAIL, name: `${TAG} owner`, role: "admin" } });
    flightId = (await prisma.group.create({ data: { eventId: legacyId, name: "A", position: 0 } })).id;
    playerId = (
      await prisma.player.create({ data: { eventId: legacyId, groupId: flightId, name: `${TAG} player`, email: "", handicap: 10, seed: 1, status: "confirmed" } })
    ).id;
    session.eventId = legacyId;
  });

  it("CONTROL: still has no venue row, and the picker offers the tee", async () => {
    expect(await prisma.eventCourse.count({ where: { eventId: legacyId } })).toBe(0);
    expect((await teesForEvent(legacyId)).map((t) => t.id)).toContain(teeId);
  });

  it("accepts that tee for a player", async () => {
    const { setPlayerTee } = await import("@/app/actions/courses");
    const res = await setPlayerTee(playerId, teeId);
    expect(res.ok, res.ok ? "" : String(res.error)).toBe(true);
    expect((await prisma.player.findUnique({ where: { id: playerId }, select: { teeId: true } }))?.teeId).toBe(teeId);
  });

  it("accepts it for a flight", async () => {
    const { setFlightTee } = await import("@/app/actions/courses");
    const res = await setFlightTee(flightId, teeId);
    expect(res.ok, res.ok ? "" : String(res.error)).toBe(true);
  });

  it("accepts it as the tournament's own", async () => {
    const { setEventDefaultTee } = await import("@/app/actions/courses");
    const res = await setEventDefaultTee(teeId);
    expect(res.ok, res.ok ? "" : String(res.error)).toBe(true);
  });

  it("CONTROL: and still refuses another course's tee", async () => {
    const { setPlayerTee } = await import("@/app/actions/courses");
    const away = (await prisma.tee.findFirst({ where: { name: `${TAG} away white` }, select: { id: true } }))!.id;
    expect((await setPlayerTee(playerId, away)).ok).toBe(false);
  });

  it("no reader or save asks the venue join alone for a tee", async () => {
    // The class, not the three saves: every place that scopes a TEE to this
    // tournament goes through `playedOnBy`.
    const { readdirSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { readSource } = await import("./source");
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return name === "__tests__" ? [] : walk(full);
        return name.endsWith(".ts") || name.endsWith(".tsx") ? [full] : [];
      });
    const files = [...walk("src/app"), ...walk("src/lib"), ...walk("src/components")]
      .map((f) => f.split("\\").join("/"))
      // The one file that may spell it: where `playedOnBy` is defined.
      .filter((f) => f !== "src/lib/services/courses.ts");
    expect(files.length).toBeGreaterThan(400);
    // For a tee OR a course: sixteen more asked it of the course itself — the
    // loader's venue list, a round's own course, the local rules.
    const narrow = "events: { some: { eventId";
    const asking = files.filter((f) => readSource(f).includes(narrow));
    expect(asking).toEqual([]);
    // CONTROL: the sweep can see the phrase where it lives on purpose.
    expect(readSource("src/lib/services/courses.ts")).toContain(narrow);
  });
});

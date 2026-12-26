import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { saw, type Seen } from "./a-press-says-what-it-saw";

/**
 * A TEE PRESS IS JUDGED AGAINST THE SET ITS SCREEN SHOWED (slot 17 of the launch order; the Golf Product Lead's ruling of 23 Dec
 * 2026, "The tee doors and what the screen showed", section 2; QA's row 51). Hard cases written before the build, by the Test
 * Engineer, not the builder. Real rows.
 *
 * The four doors: the tournament's tees (`setEventDefaultTee`), a flight's (`setFlightTee`), a player's own (`setPlayerTee`) and a
 * course's standard tees (`setStandingTees`). None is told what the control showed, so the last press wins and nobody is told: the
 * captain puts Flight B on Red, the secretary's older page still shows no set and she chooses Yellow, and the flight is given its
 * strokes off a set the captain never chose. THE RULING, behind the lock:
 *
 *   T1  the club holds a set the control did not show: refused once, in the ruling's sentence, naming the set held; nothing saved
 *   T2  the same choice again, over the set the refusal named: stored
 *   T3  two people chose the same set: Saved, never refused
 *   T4  the set was taken off meanwhile: refused in the sentence for that
 *   T5  a third desk moved it after the refusal: refused again, naming the newest (a refusal is never a licence to force)
 *   T6  a phone lost its answer, then another set is chosen: her own lost choice is never refused as somebody else's
 *   T7  the set cleared on purpose is a choice too: refused over a set she never saw
 *
 * CONTROLS, green today and after the cure:
 *   C1  the control showed what the club holds: stored        C2  a press that says nothing of what it saw is taken as today
 *   C3  THE KEPT SET. The app kept White and nobody chose it: every screen draws "no choice" (`chosenEventTee`), so a press that
 *       saw none over a White held and marked as kept is TAKEN. Compared with `defaultTeeId` as stored it would be refused for ever
 *   C4  THE STANDARD SET THAT STOPPED BEING USABLE. The box draws "Not chosen yet" (`standardTeesFor`), so a press that saw none is
 *       TAKEN. Compared with `standingTeeId` as stored, the club could never choose its tees again
 *   C5  a card is in and another desk's set stands: the rounds rule's own words come first
 *
 * ROW 51 (R51): the desk before the lock and the desk behind it. The door reads the set, finds it is the one asked for, and so never
 * asks the rounds rule. Before it takes the lock, another desk changes the set and the round's first card lands, frozen off that
 * one. The press then writes its own set over it: the roster says Blue, the card was priced off White. THE CURE: whether anything
 * would change is asked of the set read UNDER the lock. By hand (Rules of Handicapping 6.1a), Dan 12.4, par 71:
 *   White 70.1 / 125: 12.4 x 125 / 113 = 13.717, - 0.9 = 12.817 -> 13      Blue 73.5 / 139: 15.253 + 2.5 = 17.753 -> 18
 *
 * A ROUND'S OWN SET CHOSEN WHILE THE TOURNAMENT'S WAITS (RK1 to RK5, 24 Dec 2026). The tournament's tees move to a set at zz Ardmore;
 * Round 2, at zz Hollow Links, keeps the Blue it had, written on the round as the press is saved. Before the press holds the lock,
 * another desk chooses Red for Round 2: Red stands, and the answer does not say Round 2 keeps Blue.
 *
 * NOT HERE: who may play other tees (`saveTournamentSettings`, the fourth door by QA's count) is cured on this head (#1895): judged
 * with what was seen, and asked again behind the lock.
 *
 *   npx vitest run --config vitest.audit.config.ts a-tee-press-is-judged-against-the-set-it-showed
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/** What another desk does after the press has read its rows and before it holds the Event lock. Armed for one press. */
const between = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/services/round-cards", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/round-cards")>();
  const { landsFreely } = await import("./lands-in-between");
  return {
    ...real,
    lockEventFirst: async (...args: Parameters<typeof real.lockEventFirst>) => {
      const run = between.run;
      if (run) {
        between.run = null;
        await landsFreely(run);
        between.ran += 1;
      }
      return real.lockEventFirst(...args);
    },
  };
});

const { setEventDefaultTee, setFlightTee, setPlayerTee } = await import("@/app/actions/courses");
const { setStandingTees } = await import("@/app/actions/standard-tees");
const { writeScorecard } = await import("@/lib/services/scorecard-write");
const { settingsOf } = await import("@/lib/services/tournament");

const prisma = new PrismaClient();
const MARK = "zz-lastbox-tees";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${MARK}-sec-${RUN}@example.invalid`;
const COURSE = `${MARK} Ardmore`;
const FLIGHT = `${MARK} Flight B`;
const DAN = `${MARK} Dan`;
const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
const OFF_WHITE = 13;
const FROZEN_WORDS = "Round 1’s handicaps were frozen off its tees at its first card. Clear Round 1’s scores on Score entry first.";

type SetName = "White" | "Yellow" | "Red" | "Blue";
interface Made {
  event: string;
  round: string;
  course: string;
  flight: string;
  dan: string;
  tee: Record<SetName, string>;
}
type Pressed = { ok: boolean; error?: string; said?: string; changed?: Record<string, unknown> };
let org = "";
let made = 0;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

/** A one-day medal at zz Ardmore, nobody's tees chosen at any level, Dan 12.4 in Flight B, no card yet. */
async function club(policy: "own" | "flight" | "one"): Promise<Made> {
  made += 1;
  // One tournament at a time: the last row's goes first, so "zz Ardmore" is always one course.
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: MARK } } });
  const course = await prisma.course.create({
    data: { organizationId: org, name: COURSE, city: "", pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(new Array(18).fill(380)) },
  });
  const tee = {} as Record<SetName, string>;
  const sets: [SetName, number, number][] = [["White", 70.1, 125], ["Yellow", 69.2, 121], ["Red", 68.4, 118], ["Blue", 73.5, 139]];
  for (const [position, [name, courseRating, slopeRating]] of sets.entries()) {
    tee[name] = (await prisma.tee.create({ data: { courseId: course.id, name, gender: "any", courseRating, slopeRating, par: 71, position } })).id;
  }
  const event = await prisma.event.create({
    data: {
      organizationId: org, name: `${MARK} medal ${made} ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"),
      courseId: course.id, teePolicy: policy,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  const round = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
  });
  const flight = await prisma.group.create({ data: { eventId: event.id, name: FLIGHT, position: 0 } });
  const dan = await prisma.player.create({
    data: { eventId: event.id, name: DAN, email: `${MARK}-dan-${made}-${RUN}@example.invalid`, seed: 1, status: "confirmed", handicap: 12.4, gender: "M", groupId: flight.id },
  });
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${MARK} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${MARK} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return { event: event.id, round: round.id, course: course.id, flight: flight.id, dan: dan.id, tee };
}

/**
 * HOW A TEE PRESS SAYS WHAT ITS CONTROL SHOWED: THE ADAPTER. The convention of every door with positional arguments
 * (`a-press-says-what-it-saw.ts`): one more trailing object, `{ saw: { teeId } }`, null for "no set", a list after a lost answer.
 * If the build names it otherwise, change it here and in `heldIn`, and no row changes.
 */
type Shown = string | null;
const showed = (...sets: Shown[]): unknown[] => {
  const records: Seen[] = sets.map((teeId) => ({ teeId }));
  return sets.length === 0 ? [] : [saw({}, (records.length === 1 ? records[0] : records) as Seen)];
};
/** The set a refusal hands back for the control to show; undefined when it hands back nothing. */
const heldIn = (said: Pressed): unknown => (said.changed ? Object.values(said.changed)[0] : undefined);
type AnyDoor = (...args: unknown[]) => Promise<Pressed>;

interface Door {
  name: string;
  policy: "own" | "flight" | "one";
  press: (t: Made, teeId: Shown, ...sets: Shown[]) => Promise<Pressed>;
  /** Another desk's choice, already stored. */
  holds: (t: Made, teeId: Shown) => Promise<unknown>;
  held: (t: Made) => Promise<Shown>;
  chose: (set: string) => string;
  /** Ruled for all four (23 Dec 2026 for a flight; 24 Dec, third sheet, section 3, for the others). A course's is worded apart. */
  tookOff: string;
}
const NOT_SAVED = "since this page was opened, so your choice was not saved. Choose again if";
const EVENT: Door = {
  name: "the tournament's tees",
  policy: "one",
  press: (t, teeId, ...sets) => (setEventDefaultTee as unknown as AnyDoor)(teeId, ...showed(...sets)),
  holds: (t, teeId) => prisma.event.update({ where: { id: t.event }, data: { defaultTeeId: teeId, defaultTeeKept: false } }),
  held: async (t) => (await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { defaultTeeId: true } })).defaultTeeId,
  chose: (set) => `Somebody chose ${set} for the tournament ${NOT_SAVED} ${set} is wrong.`,
  tookOff: `Somebody took the tees off the tournament ${NOT_SAVED} that is wrong.`,
};
const A_FLIGHT: Door = {
  name: "a flight's tees",
  policy: "flight",
  press: (t, teeId, ...sets) => (setFlightTee as unknown as AnyDoor)(t.flight, teeId, ...showed(...sets)),
  holds: (t, teeId) => prisma.group.update({ where: { id: t.flight }, data: { teeId } }),
  held: async (t) => (await prisma.group.findUniqueOrThrow({ where: { id: t.flight }, select: { teeId: true } })).teeId,
  chose: (set) => `Somebody chose ${set} for ${FLIGHT} ${NOT_SAVED} ${set} is wrong.`,
  tookOff: `Somebody took the tees off ${FLIGHT} ${NOT_SAVED} that is wrong.`,
};
const PLAYER: Door = {
  name: "a player's own tees",
  policy: "own",
  press: (t, teeId, ...sets) => (setPlayerTee as unknown as AnyDoor)(t.dan, teeId, ...showed(...sets)),
  holds: (t, teeId) => prisma.player.update({ where: { id: t.dan }, data: { teeId } }),
  held: async (t) => (await prisma.player.findUniqueOrThrow({ where: { id: t.dan }, select: { teeId: true } })).teeId,
  chose: (set) => `Somebody chose ${set} for ${DAN} ${NOT_SAVED} ${set} is wrong.`,
  tookOff: `Somebody took the tees off ${DAN} ${NOT_SAVED} that is wrong.`,
};
const STANDARD: Door = {
  name: "a course's standard tees",
  policy: "own",
  press: (t, teeId, ...sets) => (setStandingTees as unknown as AnyDoor)(t.course, teeId, ...showed(...sets)),
  holds: (t, teeId) => prisma.course.update({ where: { id: t.course }, data: { standingTeeId: teeId } }),
  held: async (t) => (await prisma.course.findUniqueOrThrow({ where: { id: t.course }, select: { standingTeeId: true } })).standingTeeId,
  chose: (set) => `Somebody chose ${set} as ${COURSE}'s standard tees ${NOT_SAVED} ${set} is wrong.`,
  // "Took the standard tees off zz Ardmore" reads as if a set of tees was deleted from the course: this is what the box then shows.
  tookOff: `Somebody set ${COURSE}'s standard tees back to Not chosen yet ${NOT_SAVED} that is wrong.`,
};

const firstCard = async (t: Made): Promise<unknown> => {
  const event = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
  return writeScorecard({ eventId: t.event, stageId: t.round, playerId: t.dan, strokes: PARS.map((p) => p + 1), settings: settingsOf(event), role: "admin", by: "zz desk" });
};
const frozen = async (t: Made) => (await prisma.roundHandicap.findUnique({ where: { stageId_playerId: { stageId: t.round, playerId: t.dan } }, select: { frozen: true } }))?.frozen ?? null;

beforeAll(async () => {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  org = (await prisma.organization.create({ data: { name: `${MARK} club ${RUN}`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});
beforeEach(() => {
  between.run = null;
  between.ran = 0;
});

for (const door of [EVENT, A_FLIGHT, PLAYER, STANDARD]) {
  describe(`${door.name}: the press says the set its control showed`, () => {
    it("T1, T2 another desk chose Red; the older page shows no set and chooses Yellow: refused, Red stands; Yellow again over Red: stored", async () => {
      const t = await club(door.policy);
      await door.holds(t, t.tee.Red);
      const said = await door.press(t, t.tee.Yellow, null);
      expect(await door.held(t), "Yellow was written over the Red this page never showed, and nobody was told").toBe(t.tee.Red);
      expect(said.ok).toBe(false);
      expect(said.error).toBe(door.chose("Red"));
      expect(heldIn(said), "the refusal does not hand back the set held, so the control goes on showing the old one").toBe(t.tee.Red);
      const again = await door.press(t, t.tee.Yellow, t.tee.Red);
      expect(again.ok, `chosen again over the set the refusal named, and refused: ${again.error ?? ""}`).toBe(true);
      expect(await door.held(t)).toBe(t.tee.Yellow);
    });

    it("T3 CONTROL two people chose the same set: Saved, and Red stands", async () => {
      const t = await club(door.policy);
      await door.holds(t, t.tee.Red);
      const said = await door.press(t, t.tee.Red, null);
      expect(said.ok, `the set asked for is the set held, and it was refused: ${said.error ?? ""}`).toBe(true);
      expect(await door.held(t)).toBe(t.tee.Red);
    });

    it("T4 the page shows Red; another desk took it off; Yellow is chosen: refused, and no set stands", async () => {
      const t = await club(door.policy);
      const said = await door.press(t, t.tee.Yellow, t.tee.Red);
      expect(await door.held(t), "Yellow was written where another desk had just taken the tees off").toBeNull();
      expect(said.ok).toBe(false);
      expect(said.error).toBe(door.tookOff);
    });

    it("T5 refused over Red, and a third desk makes it Blue before the second press: refused again, naming Blue", async () => {
      const t = await club(door.policy);
      await door.holds(t, t.tee.Blue);
      const said = await door.press(t, t.tee.Yellow, t.tee.Red);
      expect(await door.held(t)).toBe(t.tee.Blue);
      expect(said.error).toBe(door.chose("Blue"));
    });

    it("T6 her Yellow was sent and its answer lost, then Blue chosen: stored over her own Yellow, refused over another desk's Red", async () => {
      const t = await club(door.policy);
      await door.holds(t, t.tee.Yellow);
      const hers = await door.press(t, t.tee.Blue, t.tee.Yellow, null);
      expect(hers.ok, `her own lost choice was refused as somebody else's: ${hers.error ?? ""}`).toBe(true);
      expect(await door.held(t)).toBe(t.tee.Blue);
      await door.holds(t, t.tee.Red);
      const theirs = await door.press(t, t.tee.Blue, t.tee.Yellow, null);
      expect(await door.held(t), "Blue was written over another desk's Red").toBe(t.tee.Red);
      expect(theirs.error).toBe(door.chose("Red"));
    });

    it("T7 the page shows Red, the club holds Blue, and the set is cleared on purpose: refused, naming Blue", async () => {
      const t = await club(door.policy);
      await door.holds(t, t.tee.Blue);
      const said = await door.press(t, null, t.tee.Red);
      expect(await door.held(t), "the set another desk chose was cleared").toBe(t.tee.Blue);
      expect(said.error).toBe(door.chose("Blue"));
    });

    it("C1, C2 CONTROLS the control showed what the club holds, or the press says nothing of what it saw: stored, as today", async () => {
      const t = await club(door.policy);
      await door.holds(t, t.tee.Red);
      expect(await door.press(t, t.tee.Yellow, t.tee.Red)).toMatchObject({ ok: true });
      expect(await door.held(t)).toBe(t.tee.Yellow);
      expect(await door.press(t, t.tee.Blue), "a press from a page open across the release").toMatchObject({ ok: true });
      expect(await door.held(t)).toBe(t.tee.Blue);
      expect(await door.press(t, null, t.tee.Blue), "cleared on purpose, having seen the set held").toMatchObject({ ok: true });
      expect(await door.held(t)).toBeNull();
    });
  });
}

describe("what the screen shows is not always the column", () => {
  it("C3 CONTROL the app kept White and nobody chose it, so the box shows no choice: Yellow, having seen none, is taken", async () => {
    const t = await club("one");
    await prisma.event.update({ where: { id: t.event }, data: { defaultTeeId: t.tee.White, defaultTeeKept: true } });
    const said = await EVENT.press(t, t.tee.Yellow, null);
    expect(said.ok, `refused over a set nobody chose and no screen shows as chosen: ${said.error ?? ""}`).toBe(true);
    expect(await EVENT.held(t)).toBe(t.tee.Yellow);
  });

  it("C4 CONTROL the standard set lost its rating, so the box shows Not chosen yet: Yellow, having seen none, is taken", async () => {
    const t = await club("own");
    await STANDARD.holds(t, t.tee.Red);
    await prisma.tee.update({ where: { id: t.tee.Red }, data: { courseRating: 0, slopeRating: 0 } });
    const said = await STANDARD.press(t, t.tee.Yellow, null);
    expect(said.ok, `refused over a set the box does not show: ${said.error ?? ""}`).toBe(true);
    expect(await STANDARD.held(t)).toBe(t.tee.Yellow);
  });

  for (const door of [A_FLIGHT, PLAYER]) {
    it(`C5 CONTROL ${door.name}: Red stands, a card is in, and the older page chooses Yellow: the rounds rule's own words come first`, async () => {
      const t = await club(door.policy);
      await door.holds(t, t.tee.Red);
      expect(await firstCard(t), "fixture: the first card is saved").toMatchObject({ ok: true });
      const said = await door.press(t, t.tee.Yellow, null);
      expect(said).toMatchObject({ ok: false, error: FROZEN_WORDS });
      expect(await door.held(t)).toBe(t.tee.Red);
    });
  }
});

describe("R51 whether anything would change is asked of the set read under the lock", () => {
  /** Dan's whole field is on Blue when the press reads; before it holds the lock another desk makes it White and the first card lands. */
  const pressed = async (door: Door): Promise<{ t: Made; said: Pressed }> => {
    const t = await club(door.policy);
    await door.holds(t, t.tee.Blue);
    between.run = async () => {
      await door.holds(t, t.tee.White);
      expect(await firstCard(t), "STAGING: the first card did not land").toMatchObject({ ok: true });
    };
    const said = await door.press(t, t.tee.Blue);
    expect(between.ran, "STAGING: the press never took the Event lock").toBe(1);
    expect(await frozen(t), "STAGING: Round 1 is not frozen off White").toBe(OFF_WHITE);
    return { t, said };
  };

  for (const door of [A_FLIGHT, PLAYER]) {
    it(`R51 ${door.name}: White and a first card land before the lock; Blue is refused in the rounds rule's words, and White stands`, async () => {
      const { t, said } = await pressed(door);
      expect(await door.held(t), "Blue was written over a round frozen off White: the roster and the card disagree").toBe(t.tee.White);
      expect(said).toMatchObject({ ok: false, error: FROZEN_WORDS });
    });
  }

  it("R51 the tournament's tees: refused in the rule's words, or Saved with Round 1 keeping White; never Blue over a round frozen off White", async () => {
    const { t, said } = await pressed(EVENT);
    const keeps = (await prisma.stage.findUniqueOrThrow({ where: { id: t.round }, select: { teeId: true } })).teeId;
    if (said.ok) expect(keeps, "told Saved on Blue, and nothing keeps Round 1 on the White it was frozen off").toBe(t.tee.White);
    else {
      expect(said.error).toBe(FROZEN_WORDS);
      expect(await EVENT.held(t)).toBe(t.tee.White);
    }
  });
});

describe("a round keeps the set it had only where nobody has given it another meanwhile", () => {
  const HOLLOW = `${MARK} Hollow Links`;
  const KEEPS_BLUE = `Round 2 keeps Blue, because it is played at ${HOLLOW}.`;
  /** The tournament is on Hollow Links' Blue; Round 1 is at Ardmore, Round 2 at Hollow Links with no tees of its own, nobody has started. */
  const twoCourses = async () => {
    const t = await club("one");
    const hollow = await prisma.course.create({
      data: { organizationId: org, name: HOLLOW, city: "", pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(new Array(18).fill(380)) },
    });
    const set = async (name: string, position: number, courseRating: number, slopeRating: number): Promise<string> =>
      (await prisma.tee.create({ data: { courseId: hollow.id, name, gender: "any", courseRating, slopeRating, par: 71, position } })).id;
    const at = { White: await set("White", 0, 70.6, 127), Blue: await set("Blue", 1, 73.1, 137), Red: await set("Red", 2, 68.8, 119) };
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: hollow.id } });
    const two = (
      await prisma.stage.create({
        data: { eventId: t.event, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, courseId: hollow.id },
      })
    ).id;
    await EVENT.holds(t, at.Blue);
    /** Round 2's own tees, chosen at another desk. */
    const gives = (teeId: string | null) => prisma.stage.update({ where: { id: two }, data: { teeId } });
    const own = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: two }, select: { teeId: true } })).teeId;
    return { t, at, gives, own, press: () => EVENT.press(t, t.tee.Yellow, at.Blue) };
  };

  it("RK1 CONTROL nobody else about: Yellow is the tournament's, and Round 2 is written the Blue it had, and said", async () => {
    const { t, at, own, press } = await twoCourses();
    const said = await press();
    expect(said).toMatchObject({ ok: true, said: `Saved: Yellow from Round 1. ${KEEPS_BLUE}` });
    expect(await EVENT.held(t)).toBe(t.tee.Yellow);
    expect(await own()).toBe(at.Blue);
  });

  it("RK2 another desk chooses Red for Round 2 before the lock: Red stands, Yellow is saved, and nothing says Round 2 keeps Blue", async () => {
    const { t, at, gives, own, press } = await twoCourses();
    between.run = () => gives(at.Red);
    const said = await press();
    expect(between.ran, "STAGING: the press never took the Event lock").toBe(1);
    expect(await own(), "the Red somebody just chose was written over with the Blue the round had before").toBe(at.Red);
    expect(said.ok, said.error ?? "").toBe(true);
    expect(await EVENT.held(t)).toBe(t.tee.Yellow);
    expect(said.said ?? "", "the answer names a set Round 2 was not left on").not.toContain("keeps Blue");
  });

  it("RK3 Round 2's own Red is taken off before the lock: it is written the Blue it would now be played off, and that is said", async () => {
    const { at, gives, own, press } = await twoCourses();
    await gives(at.Red);
    between.run = () => gives(null);
    const said = await press();
    expect(between.ran, "STAGING: the press never took the Event lock").toBe(1);
    expect(await own(), "left with none of its own, Round 2 moves to the first set of its course").toBe(at.Blue);
    expect(said.said ?? "").toContain(KEEPS_BLUE);
  });

  it("RK4 CONTROL another desk saves the same Yellow before the lock: Saved, and the Blue that desk left Round 2 on is said", async () => {
    const { t, at, own, press } = await twoCourses();
    between.run = async () => expect(await press(), "STAGING: the other desk's Yellow did not land").toMatchObject({ ok: true });
    const said = await press();
    expect(between.ran, "STAGING: the press never took the Event lock").toBe(1);
    expect(said.ok, said.error ?? "").toBe(true);
    expect(await EVENT.held(t)).toBe(t.tee.Yellow);
    expect(await own()).toBe(at.Blue);
    expect(said.said ?? "").toContain(KEEPS_BLUE);
  });

  it("RK5 the same, and Round 2 is given Red after it: Saved, and nothing says Round 2 keeps Blue", async () => {
    const { t, at, gives, own, press } = await twoCourses();
    between.run = async () => {
      expect(await press(), "STAGING: the other desk's Yellow did not land").toMatchObject({ ok: true });
      await gives(at.Red);
    };
    const said = await press();
    expect(between.ran, "STAGING: the press never took the Event lock").toBe(1);
    expect(said.ok, said.error ?? "").toBe(true);
    expect(await EVENT.held(t)).toBe(t.tee.Yellow);
    expect(await own()).toBe(at.Red);
    expect(said.said ?? "", "the answer names a set Round 2 does not hold").not.toContain("keeps Blue");
  });
});

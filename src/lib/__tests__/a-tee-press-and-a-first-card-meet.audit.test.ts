import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * HARD CASES, WRITTEN BEFORE THE BUILD (F-R6, the Principal Engineer's review of the F-R2 build, item 2, 23 Dec 2026): a medal's
 * FIRST CARD lands while a secretary changes the tees, on real rows, through the three tee doors of `actions/courses.ts`: a
 * player's own tees (`setPlayerTee`), a flight's (`setFlightTee`) and the tournament's (`setEventDefaultTee`).
 *
 * Each door asks the rounds rule (`acrossRoundsRefusal(eventId, { kind: "field-tees" })`: refused once a scored round of cards
 * would be reached, because its handicaps were frozen off its tees at its first card, option C, 8 Nov) BEFORE it takes the Event
 * lock and writes. The card save takes no Event lock of its own (`writeScorecard`: the card on its own connection, then
 * `freezeRoundHandicaps` on another, which locks nothing for a medal); a FIRST card's INSERT only waits, through its foreign key,
 * for a press that already holds the Event row. So a card and its freeze that land after the door's rounds check and before its
 * lock are never seen: the door writes Blue and says Saved, and Round 1 is frozen off White. The roster says one set and the
 * card is priced off another, which is the state the rule exists to refuse.
 *
 * Only these answers are honest, and the rows accept any of them:
 *   (a) the press is refused in the rounds rule's own words, and nothing moves (the set, Round 1, its frozen figure);
 *   (b) the press is Saved, and Round 1's frozen figure is the one off the set saved (the card waited for the press);
 *   (c) the tournament's tees only (N6f, the Golf Product Lead, 22 Dec): Saved, Round 1 has started, so it keeps White, written
 *       on the round, and is frozen off White.
 * Never: Saved on Blue, with Round 1 frozen off White and nothing keeping it there.
 *
 * WHERE THE CARD LANDS, three ways, staged from the app's own readers so the rows do not depend on what the builder names a
 * new helper ("Read before the lock" faults, STANDARDS):
 *   after the check  `acrossRoundsRefusal` is wrapped: once it has answered (the door's FIRST ask, the one outside the lock that
 *                    `round-changes-ask-the-rounds-rule.test.ts` pins), the card is saved whole and frozen, then the door goes on.
 *                    The window as the review names it.
 *   at the lock      `lockEventFirst` is wrapped: the card is saved whole INSIDE the door's transaction, after every ask outside
 *                    it and before the lock statement. Only a rounds ask made behind the lock sees it: a second ask outside the
 *                    transaction, or one inside it before the lock, does not.
 *   under the lock   the door takes the lock, THEN the card is pressed; the door goes on once the card is seen waiting behind
 *                    it (`pg_locks`, keyed on the door's backend pid), as the F-R2 rows do. The other order: honest today.
 * A landing that does neither within 5 s fails in words as the staging's own fault, never as a finding.
 *
 * BY HAND, Rules of Handicapping 6.1a (Course Handicap = Index x Slope / 113 + (Course Rating - Par)), par 71, 100%, Dan 12.4:
 *   off White 70.1 / 125: 12.4 x 125 = 1550.0; / 113 = 13.717; + (70.1 - 71 = -0.9) = 12.817  ->  13
 *   off Blue  73.5 / 139: 12.4 x 139 = 1723.6; / 113 = 15.253; + (73.5 - 71 = +2.5) = 17.753  ->  18
 *
 * THE FOURTH DOOR (Main, 23 Dec: one family, one PR): the tournament's tee POLICY in `saveTournamentSettings` (settings.ts)
 * asks the same rule the same way, outside the lock, then writes through `changeWithinLimit`, which takes the Event lock only
 * where the club has a plan limit to ask. Dan holds a set of his own, Blue, that one set for everyone steps past; the press
 * turns the policy from "one" (White for everyone) to "own", which puts him on Blue.
 *
 * A SIDE'S CARD IS A ROUND STARTED TOO: a `TeamScorecard` row is a result (`roundsWithResultsFrom` reads side cards beside
 * cards, in the batch and under the lock), and a side's returned card freezes the whole field (`writeTeamCard`). R1-team is the
 * player's door with Dan's Foursomes side returning the round's first card.
 *
 * RED UNTIL THE BUILD: R1, R1L (a player), R2, R2L (a flight), R3, R3L (the tournament: R3L because that path takes no lock at
 * all), R4, R4L (the policy: R4L because, for a club with no plan limit, that path takes no lock at all) and R1-team.
 * CONTROLS, green today and after it: R1H, and the "card first" and "no card" rows of each door, and R1-team's "side card
 * first". Rows are this file's, under `zz-tee-press-meets-a-card`, deleted by the mark in a `finally`.
 *
 * ADDED FROM THE PRINCIPAL ENGINEER'S REVIEW OF THE BUILD (23 Dec 2026):
 *   R3-two   a two-round medal: Round 1 carded before the press (excused, it keeps White, N6f) and Round 2's first card landing at
 *            the lock. The one row with a round excused AND another started in the window, so an ask behind the lock that waves
 *            everything through whenever something is excused is seen. Green on the build.
 *   R3-gone  the set is removed by another desk (`deleteTee`) after the press's checks and before its lock (F3). Answered in the
 *            door's own words for a set that is not there, nothing written, never a raw throw (P2003, the tournament written
 *            onto a set that is gone). RED until the press asks for the set again behind the lock.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-tee-press-and-a-first-card-meet.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/** Where the staged first card lands (the header). */
type LandsAt = "after-the-check" | "at-the-lock" | "under-the-lock";

/**
 * THE FIRST CARD, STAGED. `card` is armed for one press and taken by the first hook that matches; `answer` is the card save's
 * answer (or what it threw); `ran` counts landings; `waited`: under the lock, the card was seen waiting behind the press.
 */
const lands = vi.hoisted(() => {
  const LANDS_WITHIN = 5_000;
  const state = {
    card: null as null | { eventId: string; at: LandsAt; press: () => Promise<unknown> },
    answer: null as null | Promise<unknown>,
    ran: 0,
    waited: false,
    failed: "",
    /** An answer or what was thrown, never a rejection. */
    settle(p: Promise<unknown>): Promise<unknown> {
      return p.then(
        (a) => a,
        (e: unknown) => ({ thrown: e instanceof Error ? e.message : String(e) }),
      );
    },
    /** Saved whole before the door goes on. It waits for nothing the door holds, so it takes milliseconds. */
    async whole(press: () => Promise<unknown>): Promise<void> {
      const answer = state.settle(press());
      state.answer = answer;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<boolean>((done) => {
        timer = setTimeout(() => done(false), LANDS_WITHIN);
      });
      const inTime = await Promise.race([answer.then(() => true), late]);
      clearTimeout(timer);
      if (!inTime) {
        state.failed = "STAGING: the first card did not land within 5 s, so it is waiting for the press it was staged in. No desk can do that.";
        return;
      }
      state.ran += 1;
    },
  };
  return state;
});

vi.mock("@/lib/services/round-change", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/round-change")>();
  return {
    ...real,
    acrossRoundsRefusal: async (...args: Parameters<typeof real.acrossRoundsRefusal>) => {
      const said = await real.acrossRoundsRefusal(...args);
      const card = lands.card;
      if (card && card.at === "after-the-check" && card.eventId === args[0]) {
        lands.card = null;
        await lands.whole(card.press);
      }
      return said;
    },
  };
});

vi.mock("@/lib/services/round-cards", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/round-cards")>();
  return {
    ...real,
    lockEventFirst: async (...args: Parameters<typeof real.lockEventFirst>) => {
      const [tx, eventId] = args;
      const card = lands.card;
      if (!card || card.at === "after-the-check" || card.eventId !== eventId) return real.lockEventFirst(...args);
      lands.card = null;
      if (card.at === "at-the-lock") {
        await lands.whole(card.press);
        return real.lockEventFirst(...args);
      }
      await real.lockEventFirst(...args);
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      let settled = false;
      const answer = lands.settle(card.press());
      lands.answer = answer;
      void answer.then(() => {
        settled = true;
      });
      // `pg_locks`, never `pg_stat_activity`: that is read once a transaction, so a connection opened since is not in it.
      for (let i = 0; i < 200 && !settled && !lands.waited; i += 1) {
        await new Promise((done) => setTimeout(done, 25));
        const [{ n }] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND ${pid}::int = ANY(pg_blocking_pids(pid))`;
        lands.waited = n > 0;
      }
      if (!settled && !lands.waited) {
        lands.failed = "STAGING: the first card neither landed nor was seen waiting behind the press within 5 s.";
        return;
      }
      lands.ran += 1;
    },
  };
});

const { deleteTee, setEventDefaultTee, setFlightTee, setPlayerTee } = await import("@/app/actions/courses");
const { saveTournamentSettings } = await import("@/app/actions/settings");
const { writeScorecard } = await import("@/lib/services/scorecard-write");
const { writeTeamCard } = await import("@/lib/services/team-card-write");
const { loadEventState, settingsOf } = await import("@/lib/services/tournament");

const prisma = new PrismaClient();
const TAG = "zz-tee-press-meets-a-card";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

/** Rules of Handicapping 6.1a in whole tenths, rounded half up once: a route the app does not take. */
const byTheRule = (indexTenths: number, ratingTenths: number, slope: number, par: number) =>
  Math.floor((2 * (indexTenths * slope + (ratingTenths - par * 10) * 113) + 1130) / 2260);

const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
const CARD_PAR = PARS.reduce((a, b) => a + b, 0);
const OFF_WHITE = byTheRule(124, 701, 125, CARD_PAR);
const OFF_BLUE = byTheRule(124, 735, 139, CARD_PAR);
/** Dan's card: a bogey on every hole, 89. A whole card, so it is a returned card and freezes the round. */
const DANS_CARD = PARS.map((p) => p + 1);
/** The rounds rule's own words for a scored round of cards (`teesFrozenWords`, option C), as the screen says them. */
const FROZEN_WORDS = "Round 1’s handicaps were frozen off its tees at its first card. Clear Round 1’s scores on Score entry first.";
/** The same words for Round 2 of a two-round medal (R3-two). */
const ROUND_2_FROZEN_WORDS = "Round 2’s handicaps were frozen off its tees at its first card. Clear Round 2’s scores on Score entry first.";
/** The tee doors' own words for a set that is not at the tournament's course (R3-gone): what a set removed meanwhile is told. */
const NOT_ON_THIS_COURSE = "Those tees aren't on this tournament's course.";

type Policy = "own" | "flight" | "one";
type Answer = { ok: boolean; error: string; said: string };
type Pressed = { ok: boolean; error?: string; said?: string };

const f = { org: "" };
let made = 0;

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

interface Made {
  event: string;
  round: string;
  /** Round 2 of a two-round medal ("" in a one-day medal). */
  round2: string;
  dan: string;
  /** Dan's flight ("" where the tournament has none). */
  flight: string;
  white: string;
  blue: string;
  /** Dan's side in a round of sides ("" in a medal of single balls). */
  side: string;
}

/**
 * A live one-day medal at one course, the tournament's tees White, no card yet. White and Blue; Dan 12.4 is the field, on no set of
 * his own and, under "flight", in a flight that claims none. So before any press Dan is off White, and Round 1 would freeze him at 13.
 * `format` is Round 1's (a Stroke Play Round either way, so its results are cards, never matches). `rounds` 2 adds Round 2, a
 * second Stroke Play Round on the same course and terms, with no tees of its own and no card.
 */
async function medal(policy: Policy, format = "Stroke Play", rounds = 1): Promise<Made> {
  made += 1;
  const course = await prisma.course.create({
    data: {
      organizationId: f.org, name: `${TAG} links ${made}`, city: "",
      pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(new Array(18).fill(380)),
    },
  });
  const set = (name: string, courseRating: number, slopeRating: number, position: number) =>
    prisma.tee.create({ data: { courseId: course.id, name, gender: "any", courseRating, slopeRating, par: CARD_PAR, position } });
  const white = await set("White", 70.1, 125, 0);
  const blue = await set("Blue", 73.5, 139, 1);
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} winter medal ${made} ${RUN}`, status: "live", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), courseId: course.id, teePolicy: policy, defaultTeeId: white.id,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  const round = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format, holes: 18, scoringBasis: "net", handicapAllowance: 100 },
  });
  const round2 =
    rounds > 1
      ? (await prisma.stage.create({
          data: { eventId: event.id, position: 1, type: "Stroke Play Round", format, holes: 18, scoringBasis: "net", handicapAllowance: 100 },
        })).id
      : "";
  const flight = policy === "flight" ? (await prisma.group.create({ data: { eventId: event.id, name: `${TAG} Flight A`, position: 0 } })).id : "";
  const dan = await prisma.player.create({
    data: {
      eventId: event.id, name: `${TAG} Dan`, email: `${TAG}-dan-${made}-${RUN}@example.invalid`, seed: 1, status: "confirmed", handicap: 12.4, gender: "M",
      ...(flight ? { groupId: flight } : {}),
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return { event: event.id, round: round.id, round2, dan: dan.id, flight, white: white.id, blue: blue.id, side: "" };
}

/** Dan's first card in a round (Round 1 unless told), through the sink every card door writes through: the card, then the round's freeze (`writeScorecard`). */
async function firstCard(t: Made, stageId: string = t.round): Promise<unknown> {
  const event = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
  return writeScorecard({ eventId: t.event, stageId, playerId: t.dan, strokes: DANS_CARD, settings: settingsOf(event), role: "admin", by: "zz desk" });
}

/**
 * The same medal played as Foursomes under "own": Dan and Pat (20.0, on no set of his own) one side, returning ONE card (a
 * `TeamScorecard`, `matchId` "", `playerId` ""). No Scorecard row is ever written in it.
 */
async function foursomes(): Promise<Made> {
  const t = await medal("own", "Foursomes");
  const pat = await prisma.player.create({
    data: { eventId: t.event, name: `${TAG} Pat`, email: `${TAG}-pat-${made}-${RUN}@example.invalid`, seed: 2, status: "confirmed", handicap: 20.0, gender: "M" },
  });
  const side = await prisma.team.create({
    data: { eventId: t.event, name: `${TAG} side`, members: { create: [{ playerId: t.dan, position: 0 }, { playerId: pat.id, position: 1 }] } },
  });
  return { ...t, side: side.id };
}

/** The side's first card, through the sink every side-card door writes through: the card, then the round's freeze (`writeTeamCard`). */
async function firstSideCard(t: Made): Promise<unknown> {
  return writeTeamCard({ eventId: t.event, round: { id: t.round, format: "Foursomes" }, matchId: "", teamId: t.side, playerId: "", strokes: DANS_CARD, holes: 18, firstHole: 1, over: null, byPlayer: false });
}

const answered = (r: Pressed): Answer => ({ ok: r.ok, error: r.error ?? "", said: r.said ?? "" });
/** What a round (Round 1 unless told) froze Dan at: his Course Handicap off the tees he was on at its first card. Null before any card. */
const frozenOf = async (t: Made, stageId: string = t.round) =>
  (await prisma.roundHandicap.findUnique({ where: { stageId_playerId: { stageId, playerId: t.dan } }, select: { frozen: true } }))?.frozen ?? null;
/** The set written on the round itself (Round 1 unless told; a round that keeps its tees, N6f). */
const roundKeeps = async (t: Made, stageId: string = t.round) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeId: true } })).teeId;
const strokes = async (t: Made, stageId: string = t.round) => (await loadEventState(t.event))!.strokeHandicapFor(t.dan, stageId);

/** One of the three doors: who presses it, the level it writes, and what that level held before. */
interface Door {
  name: string;
  policy: Policy;
  press: (t: Made) => Promise<Pressed>;
  setOn: (t: Made) => Promise<string | null>;
  was: (t: Made) => string | null;
  /** The tournament's tees only: a started round keeps the set it started on (N6f). Nothing keeps a flight's or a player's. */
  keepsAStartedRound: boolean;
}

const PLAYER: Door = {
  name: "Dan's own tees",
  policy: "own",
  press: (t) => setPlayerTee(t.dan, t.blue),
  setOn: async (t) => (await prisma.player.findUniqueOrThrow({ where: { id: t.dan }, select: { teeId: true } })).teeId,
  was: () => null,
  keepsAStartedRound: false,
};
const FLIGHT: Door = {
  name: "Flight A's tees",
  policy: "flight",
  press: (t) => setFlightTee(t.flight, t.blue),
  setOn: async (t) => (await prisma.group.findUniqueOrThrow({ where: { id: t.flight }, select: { teeId: true } })).teeId,
  was: () => null,
  keepsAStartedRound: false,
};
const TOURNAMENT: Door = {
  name: "the tournament's tees",
  policy: "one",
  press: (t) => setEventDefaultTee(t.blue),
  setOn: async (t) => (await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { defaultTeeId: true } })).defaultTeeId,
  was: (t) => t.white,
  keepsAStartedRound: true,
};
/**
 * The fourth door: the tournament's tee POLICY, "one" to "own" (`saveTournamentSettings`). What it moves is the set Dan plays off
 * by the stored policy, worked here by hand for these two (the organizer decides the tees: under one set for everyone a player
 * may not differ; under own tees his own set counts), never read through the app's resolver. A refused press leaves him off the tournament's White.
 */
const POLICY: Door = {
  name: "Dan's tees by the stored policy",
  policy: "one",
  press: () => saveTournamentSettings({ teePolicy: "own" }),
  setOn: async (t) => {
    const e = await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { teePolicy: true, defaultTeeId: true } });
    const own = (await prisma.player.findUniqueOrThrow({ where: { id: t.dan }, select: { teeId: true } })).teeId;
    return e.teePolicy === "own" ? (own ?? e.defaultTeeId) : e.defaultTeeId;
  },
  was: (t) => t.white,
  keepsAStartedRound: false,
};

/** The medal under one set for everyone (White), with Dan's own Blue stored and stepped past until the policy is "own". */
async function policyMedal(): Promise<Made> {
  const t = await medal(POLICY.policy);
  await prisma.player.update({ where: { id: t.dan }, data: { teeId: t.blue } });
  return t;
}
const policyOf = async (t: Made) => (await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { teePolicy: true } })).teePolicy;

const LANDED: Record<LandsAt, string> = {
  "after-the-check": "fixture: the first card landed after the press's rounds check",
  "at-the-lock": "the first card landed as the press took the Event lock, after its rounds check (0: the press wrote without taking the lock)",
  "under-the-lock": "fixture: the first card was pressed while the press held the Event lock",
};

/** Press `door` with Round 1's first card (Dan's, unless `card` says the side's) landing `at`: the press's answer, once the card has answered too. */
async function pressAsTheCardLands(door: Door, t: Made, at: LandsAt, card: (t: Made) => Promise<unknown> = firstCard): Promise<Answer> {
  lands.ran = 0;
  lands.waited = false;
  lands.failed = "";
  lands.answer = null;
  lands.card = { eventId: t.event, at, press: () => card(t) };
  let res: Answer;
  try {
    res = answered(await door.press(t));
  } finally {
    lands.card = null;
  }
  expect(lands.failed, "the staging's own fault, no finding").toBe("");
  expect(lands.ran, LANDED[at]).toBe(1);
  expect(await lands.answer, "Dan's first card is saved").toMatchObject({ ok: true });
  return res;
}

/**
 * The honest answers (the header), and never Saved on Blue with Round 1 frozen off White. `board`: the board's strokes are the
 * frozen figure; false for a round of sides, where a player's strokes are his side's share, not his Course Handicap.
 */
async function honest(door: Door, t: Made, res: Answer, board = true): Promise<void> {
  const on = await door.setOn(t);
  const kept = await roundKeeps(t);
  const frozen = await frozenOf(t);
  if (!res.ok) {
    // (a) Refused: in the rule's words, and nothing moved.
    expect(res.error, "refused, and in the rounds rule's own words").toBe(FROZEN_WORDS);
    expect(on, `a refused press moves nothing: ${door.name}`).toBe(door.was(t));
    expect(kept, "a refused press writes nothing on Round 1").toBeNull();
    expect(frozen, `Round 1 stays frozen off White (${OFF_WHITE})`).toBe(OFF_WHITE);
  } else {
    expect(on, `told Saved, and ${door.name} are not Blue`).toBe(t.blue);
    if (kept !== null) {
      // (c) The tournament's tees: Round 1 had started, so it keeps White, written on it, and stays frozen off White.
      expect(door.keepsAStartedRound, `${door.name} wrote a set on Round 1: nothing keeps them for a started round`).toBe(true);
      expect(kept, "Round 1 keeps the set it started on").toBe(t.white);
      expect(frozen, `Round 1 keeps White and is frozen off it (${OFF_WHITE})`).toBe(OFF_WHITE);
    } else {
      // (b) Saved, and the card waited for it: Round 1 is frozen off Blue.
      expect(frozen, `told Saved on Blue (${OFF_BLUE}), and Round 1 was frozen off White (${OFF_WHITE}) at its first card: ${door.name} and the card disagree`).toBe(OFF_BLUE);
    }
  }
  if (board) expect(await strokes(t), "the board prices Dan as Round 1 was frozen").toBe(frozen);
}

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the figures, worked by hand", () => {
  it("Dan 12.4 is 13 off White and 18 off Blue, on a par-71 card", () => {
    expect(CARD_PAR).toBe(71);
    expect([OFF_WHITE, OFF_BLUE]).toEqual([13, 18]);
    expect(Math.abs((12.4 * 125) / 113 + (70.1 - 71) - 12.817)).toBeLessThan(0.001);
    expect(Math.abs((12.4 * 139) / 113 + (73.5 - 71) - 17.753)).toBeLessThan(0.001);
    expect(DANS_CARD.reduce((a, b) => a + b, 0)).toBe(89);
  });
});

describe("F-R6: a player's own tees while the medal's first card lands", () => {
  it("R1: the first card lands after the press's rounds check: refused in the rule's words, or Round 1 frozen off what was saved", async () => {
    const t = await medal(PLAYER.policy);
    expect(await strokes(t), "fixture: Dan is off White before either press").toBe(OFF_WHITE);
    await honest(PLAYER, t, await pressAsTheCardLands(PLAYER, t, "after-the-check"));
  });

  it("R1L: the first card lands as the press takes the Event lock: only a rounds ask behind the lock sees it", async () => {
    const t = await medal(PLAYER.policy);
    await honest(PLAYER, t, await pressAsTheCardLands(PLAYER, t, "at-the-lock"));
  });

  it("R1H CONTROL: the first card is pressed while the press holds the lock: it waits, and Round 1 is frozen off Blue", async () => {
    const t = await medal(PLAYER.policy);
    const res = await pressAsTheCardLands(PLAYER, t, "under-the-lock");
    await honest(PLAYER, t, res);
    expect(res, "nothing was scored when the press asked, so it is saved").toEqual({ ok: true, error: "", said: "" });
  });

  it("R1 CONTROL, card first: the press after Round 1's first card is refused in the rule's words, and nothing moves", async () => {
    const t = await medal(PLAYER.policy);
    expect(await firstCard(t)).toMatchObject({ ok: true });
    expect(await frozenOf(t), `fixture: Round 1 froze Dan off White (${OFF_WHITE})`).toBe(OFF_WHITE);
    expect(answered(await PLAYER.press(t))).toEqual({ ok: false, error: FROZEN_WORDS, said: "" });
    await honest(PLAYER, t, { ok: false, error: FROZEN_WORDS, said: "" });
  });

  it("R1 CONTROL, no card: the press saves, and the first card then freezes Dan off Blue", async () => {
    const t = await medal(PLAYER.policy);
    expect(answered(await PLAYER.press(t))).toEqual({ ok: true, error: "", said: "" });
    expect(await strokes(t), `Dan off Blue (${OFF_BLUE}) before any card`).toBe(OFF_BLUE);
    expect(await firstCard(t)).toMatchObject({ ok: true });
    await honest(PLAYER, t, { ok: true, error: "", said: "" });
  });
});

describe("F-R6: a flight's tees while the medal's first card lands", () => {
  it("R2: the first card lands after the press's rounds check: refused in the rule's words, or Round 1 frozen off what was saved", async () => {
    const t = await medal(FLIGHT.policy);
    expect(await strokes(t), "fixture: Dan, in Flight A, is off White before either press").toBe(OFF_WHITE);
    await honest(FLIGHT, t, await pressAsTheCardLands(FLIGHT, t, "after-the-check"));
  });

  it("R2L: the first card lands as the press takes the Event lock: only a rounds ask behind the lock sees it", async () => {
    const t = await medal(FLIGHT.policy);
    await honest(FLIGHT, t, await pressAsTheCardLands(FLIGHT, t, "at-the-lock"));
  });

  it("R2 CONTROL, card first: the press after Round 1's first card is refused in the rule's words, and nothing moves", async () => {
    const t = await medal(FLIGHT.policy);
    expect(await firstCard(t)).toMatchObject({ ok: true });
    expect(await frozenOf(t), `fixture: Round 1 froze Dan off White (${OFF_WHITE})`).toBe(OFF_WHITE);
    expect(answered(await FLIGHT.press(t))).toEqual({ ok: false, error: FROZEN_WORDS, said: "" });
    await honest(FLIGHT, t, { ok: false, error: FROZEN_WORDS, said: "" });
  });

  it("R2 CONTROL, no card: the press saves, and the first card then freezes Dan off Blue", async () => {
    const t = await medal(FLIGHT.policy);
    expect(answered(await FLIGHT.press(t))).toEqual({ ok: true, error: "", said: "" });
    expect(await strokes(t), `Dan off Flight A's Blue (${OFF_BLUE}) before any card`).toBe(OFF_BLUE);
    expect(await firstCard(t)).toMatchObject({ ok: true });
    await honest(FLIGHT, t, { ok: true, error: "", said: "" });
  });
});

describe("F-R6: the tournament's tees while the medal's first card lands", () => {
  it("R3: the first card lands after the press's rounds check: refused, Round 1 kept on White, or Round 1 frozen off Blue", async () => {
    const t = await medal(TOURNAMENT.policy);
    expect(await strokes(t), "fixture: Dan is off the tournament's White before either press").toBe(OFF_WHITE);
    await honest(TOURNAMENT, t, await pressAsTheCardLands(TOURNAMENT, t, "after-the-check"));
  });

  it("R3L: the first card lands as the press takes the Event lock: only a rounds ask behind the lock sees it", async () => {
    const t = await medal(TOURNAMENT.policy);
    await honest(TOURNAMENT, t, await pressAsTheCardLands(TOURNAMENT, t, "at-the-lock"));
  });

  it("R3 CONTROL, card first: saved for the rounds to come, and Round 1, started, keeps White and its frozen figure (N6f)", async () => {
    const t = await medal(TOURNAMENT.policy);
    expect(await firstCard(t)).toMatchObject({ ok: true });
    expect(await frozenOf(t), `fixture: Round 1 froze Dan off White (${OFF_WHITE})`).toBe(OFF_WHITE);
    const res = answered(await TOURNAMENT.press(t));
    expect(res.ok, res.error).toBe(true);
    expect(res.said, "said where the press was").toContain("Round 1 keeps White, because it has started.");
    expect(await roundKeeps(t), "Round 1 keeps White, written on it").toBe(t.white);
    await honest(TOURNAMENT, t, res);
  });

  it("R3-two: Round 1, carded first, is excused; Round 2's first card lands as the press takes the lock: refused naming Round 2, and nothing moves", async () => {
    const t = await medal(TOURNAMENT.policy, "Stroke Play", 2);
    expect(await firstCard(t)).toMatchObject({ ok: true });
    expect(await frozenOf(t), `fixture: Round 1 froze Dan off White (${OFF_WHITE})`).toBe(OFF_WHITE);
    expect(await frozenOf(t, t.round2), "fixture: Round 2 has no card yet, so nothing is frozen there").toBeNull();
    const res = await pressAsTheCardLands(TOURNAMENT, t, "at-the-lock", (m) => firstCard(m, m.round2));
    // Round 1 is excused (it keeps White); Round 2 is not, and its first card landed after the ask outside the lock.
    expect(res.ok, `told Saved (${res.said}): Round 2's first card landed before the lock, and the tournament's tees were written over it`).toBe(false);
    expect(res, "refused in the rounds rule's own words, naming Round 2, never Round 1 (excused)").toEqual({ ok: false, error: ROUND_2_FROZEN_WORDS, said: "" });
    expect(await TOURNAMENT.setOn(t), "a refused press moves nothing: the tournament is still on White").toBe(t.white);
    expect(await roundKeeps(t), "a refused press writes nothing on Round 1").toBeNull();
    expect(await roundKeeps(t, t.round2), "a refused press writes nothing on Round 2").toBeNull();
    expect(await frozenOf(t), `Round 1 stays frozen off White (${OFF_WHITE})`).toBe(OFF_WHITE);
    expect(await frozenOf(t, t.round2), `Round 2 was frozen off White (${OFF_WHITE}) at its first card`).toBe(OFF_WHITE);
    expect(await strokes(t), "the board prices Round 1 as it was frozen").toBe(OFF_WHITE);
    expect(await strokes(t, t.round2), "the board prices Round 2 as it was frozen").toBe(OFF_WHITE);
  });

  it("R3-gone: Blue is removed after the press's checks and before its lock: told those tees aren't on the course, nothing written, never a raw throw", async () => {
    const t = await medal(TOURNAMENT.policy);
    lands.ran = 0;
    lands.waited = false;
    lands.failed = "";
    lands.answer = null;
    // Another desk removes Blue through the app's own door: nothing names it and nobody scored off it, so it goes.
    lands.card = { eventId: t.event, at: "at-the-lock", press: () => deleteTee(t.blue) };
    let res: Answer = { ok: true, error: "", said: "" };
    let thrown = "";
    try {
      res = answered(await TOURNAMENT.press(t));
    } catch (e) {
      thrown = (e instanceof Error ? e.message : String(e)).slice(0, 400);
    } finally {
      lands.card = null;
    }
    expect(lands.failed, "the staging's own fault, no finding").toBe("");
    expect(lands.ran, "fixture: Blue was removed as the press took the Event lock, after its checks").toBe(1);
    expect(await lands.answer, "fixture: the other desk removed Blue").toEqual({ ok: true });
    expect(await prisma.tee.count({ where: { id: t.blue } }), "fixture: Blue is gone").toBe(0);
    expect(thrown, "answered in words, never a raw throw (P2003: the tournament written onto a set that is gone)").toBe("");
    expect(res, "told those tees aren't on the tournament's course").toEqual({ ok: false, error: NOT_ON_THIS_COURSE, said: "" });
    expect(await TOURNAMENT.setOn(t), "nothing written: the tournament is still on White").toBe(t.white);
    expect(await roundKeeps(t), "nothing written on Round 1").toBeNull();
    expect(await strokes(t), `Dan is still off White (${OFF_WHITE})`).toBe(OFF_WHITE);
  });

  it("R3 CONTROL, no card: the press saves, and the first card then freezes Dan off Blue", async () => {
    const t = await medal(TOURNAMENT.policy);
    const res = answered(await TOURNAMENT.press(t));
    expect(res.ok, res.error).toBe(true);
    expect(await roundKeeps(t), "a round not started keeps nothing").toBeNull();
    expect(await strokes(t), `Dan off Blue (${OFF_BLUE}) before any card`).toBe(OFF_BLUE);
    expect(await firstCard(t)).toMatchObject({ ok: true });
    await honest(TOURNAMENT, t, res);
  });
});

describe("F-R6: the tournament's tee policy while the medal's first card lands (the fourth door)", () => {
  it("R4: the first card lands after the press's rounds check: refused in the rule's words, or Round 1 frozen off what was saved", async () => {
    const t = await policyMedal();
    expect(await strokes(t), "fixture: under one set for everyone Dan's own Blue does not count, so he is off White").toBe(OFF_WHITE);
    await honest(POLICY, t, await pressAsTheCardLands(POLICY, t, "after-the-check"));
  });

  it("R4L: the first card lands as the press takes the Event lock: only a rounds ask behind the lock sees it", async () => {
    // Today, for a club with no plan limit, `changeWithinLimit` writes in a transaction that takes no lock: red at the staging line.
    const t = await policyMedal();
    await honest(POLICY, t, await pressAsTheCardLands(POLICY, t, "at-the-lock"));
  });

  it("R4 CONTROL, card first: the policy press after Round 1's first card is refused in the rule's words, and nothing moves", async () => {
    const t = await policyMedal();
    expect(await firstCard(t)).toMatchObject({ ok: true });
    expect(await frozenOf(t), `fixture: Round 1 froze Dan off White (${OFF_WHITE})`).toBe(OFF_WHITE);
    expect(answered(await POLICY.press(t))).toEqual({ ok: false, error: FROZEN_WORDS, said: "" });
    expect(await policyOf(t), "the policy is still one set for everyone").toBe("one");
    await honest(POLICY, t, { ok: false, error: FROZEN_WORDS, said: "" });
  });

  it("R4 CONTROL, no card: the press saves, Dan's own Blue now counts, and the first card then freezes him off it", async () => {
    const t = await policyMedal();
    expect(answered(await POLICY.press(t))).toEqual({ ok: true, error: "", said: "" });
    expect(await policyOf(t), "the policy is own tees").toBe("own");
    expect(await strokes(t), `Dan off his own Blue (${OFF_BLUE}) before any card`).toBe(OFF_BLUE);
    expect(await firstCard(t)).toMatchObject({ ok: true });
    await honest(POLICY, t, { ok: true, error: "", said: "" });
  });
});

describe("F-R6: a side's first card is a round started, as a medal's is", () => {
  it("R1-team: the side's first card lands after the press's rounds check: refused in the rule's words, or Round 1 frozen off what was saved", async () => {
    const t = await foursomes();
    await honest(PLAYER, t, await pressAsTheCardLands(PLAYER, t, "after-the-check", firstSideCard), false);
  });

  it("R1-team CONTROL, side card first: the side's card alone starts Round 1, and Dan's own tees are refused in the rule's words", async () => {
    const t = await foursomes();
    expect(await firstSideCard(t)).toMatchObject({ ok: true });
    expect(await prisma.scorecard.count({ where: { stageId: t.round } }), "fixture: Round 1 holds no single ball's card, only the side's").toBe(0);
    expect(await frozenOf(t), `fixture: the side's card froze Dan off White (${OFF_WHITE})`).toBe(OFF_WHITE);
    expect(answered(await PLAYER.press(t))).toEqual({ ok: false, error: FROZEN_WORDS, said: "" });
    await honest(PLAYER, t, { ok: false, error: FROZEN_WORDS, said: "" }, false);
  });
});

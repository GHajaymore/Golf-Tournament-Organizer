import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A CORRECTED CARD LEAVES WHAT WAS PLAYED, on real rows (20 Dec 2026). `kept-results-keep-their-card.audit.test.ts` holds the first
 * cases. Here is the rest: what lands while the results are being kept, a tournament scored with no card, the rounds still to play, what
 * a casual round paid, and (the last part) a completed or archived tournament when the live ones are scored again.
 *
 * Every figure is worked by hand beside its row, and each row reads the round as a person does before the press and after it.
 *
 * The rows are this file's own, under `zz-leaves`: a club for each test, deleted in its `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-corrected-card-leaves-what-was-played.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/** The card the stand-in directory hands back, set by the row that takes it. */
const { directory, DIRECTORY_ID } = vi.hoisted(() => ({
  DIRECTORY_ID: "zz-leaves-directory",
  directory: { card: null as null | { pars: number[]; index: number[] } },
}));
vi.mock("@/lib/services/course-directory", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/course-directory")>();
  return {
    ...real,
    fetchLiveDirectoryCourse: async (id: string) =>
      id === DIRECTORY_ID && directory.card
        ? {
            id, name: "zz directory course", city: "", state: "", country: "", website: "", address: "",
            card: { usable: true as const, pars: directory.card.pars, strokeIndex: directory.card.index, yards: directory.card.pars.map(() => 380) },
            tees: [],
          }
        : null,
  };
});

/** What else happens during the one transaction that keeps the results and writes the card. */
const during = vi.hoisted(() => ({
  /** Once, as the first tournament is being kept: every one is locked by then. Started and not waited for, as another phone's press is. */
  keeping: null as null | (() => void),
  /** The card's own write finds another card there. */
  cardMoved: false,
}));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const client = new Client();
  type Model = Record<string, (args: unknown) => Promise<unknown>>;
  const watched = (model: Model, method: string, instead: (real: (args: unknown) => Promise<unknown>, args: unknown) => Promise<unknown>) =>
    new Proxy(model, {
      get: (target, key) => (key === method ? (args: unknown) => instead((a) => target[method](a), args) : Reflect.get(target, key)),
    });
  const inside = (tx: object) =>
    new Proxy(tx, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (key === "event" && during.keeping) {
          return watched(value as Model, "update", (real, args) => {
            const run = during.keeping;
            during.keeping = null;
            run?.();
            return real(args);
          });
        }
        if (key === "course" && during.cardMoved) return watched(value as Model, "updateMany", async () => ({ count: 0 }));
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  const open = client.$transaction.bind(client) as unknown as (work: unknown, how?: unknown) => Promise<unknown>;
  const opened = (work: unknown, how?: unknown) =>
    open(typeof work === "function" ? (tx: object) => (work as (t: object) => Promise<unknown>)(inside(tx)) : work, how);
  return {
    prisma: new Proxy(client, {
      get(target, key) {
        if (key === "$transaction") return opened;
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
  };
});

const { applySourceCard, saveClubCourse } = await import("@/app/actions/courses");
const { saveMatchScorecard, saveScorecard } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { freezeRoundHandicaps } = await import("../services/round-handicap");
const { moneyFor } = await import("../services/expenses");
const { THE_POT } = await import("../domain/pot-in-hand");
const { CARD_CHANGED } = await import("../services/corrected-card");
const { afterKeepWords, cannotKeepWords, leftAsTheyWereWords, staysWords } = await import("../domain/card-corrected-words");

const prisma = new PrismaClient();
const TAG = "zz-leaves";
const RUN = randomBytes(4).toString("hex");

interface Card {
  pars: number[];
  index: number[];
}
const sum = (v: readonly number[]) => v.reduce((a, b) => a + b, 0);
const changed = (v: readonly number[], holes: Record<number, number>) => v.map((x, i) => holes[i + 1] ?? x);
const ONE_TO_18 = Array.from({ length: 18 }, (_, i) => i + 1);
const ZEROS = new Array<number>(18).fill(0);
const FOURS = new Array<number>(18).fill(4);

/** Par 72, par 73 and par 71: a card typed for one tournament, what a course held, and its correction. */
const TYPED: Card = { pars: [4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5], index: [7, 3, 15, 1, 9, 11, 17, 5, 13, 8, 2, 16, 4, 12, 10, 18, 6, 14] };
const OLD: Card = { pars: [5, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 4, 3, 4, 5], index: [9, 3, 15, 1, 11, 5, 17, 7, 13, 10, 4, 16, 2, 12, 6, 18, 8, 14] };
const NEW: Card = { pars: [4, 4, 3, 4, 4, 5, 3, 4, 4, 4, 5, 3, 4, 4, 4, 3, 4, 5], index: [8, 2, 16, 4, 12, 10, 18, 6, 14, 7, 1, 15, 3, 9, 11, 17, 5, 13] };

const stored = (card: Card | null) => ({
  pars: card ? JSON.stringify(card.pars) : "",
  yards: card ? JSON.stringify(card.pars.map(() => 380)) : "",
  strokeIndex: card ? JSON.stringify(card.index) : "",
});

let made = 0;
const f = {} as { org: string; casual: string; email: string; club: string; desk: string };

const at = (eventId: string) => {
  session.current = { email: f.email, name: `${TAG} secretary`, eventId, role: "admin", viewRole: "admin" };
};

/** A course of the club's, with a set of White tees at 70.1 / 125; or with none, so that each is given the figure they are entered with. */
async function course(name: string, card: Card | null, tees: "White" | "no tees" = "White"): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} ${name}`, city: "", sourceUrl: `https://api.opengolfapi.org/api/v1/courses/${DIRECTORY_ID}`, ...stored(card) },
  });
  if (tees === "White") await prisma.tee.create({ data: { courseId: id, name: `${TAG} White`, courseRating: 70.1, slopeRating: 125, par: card ? sum(card.pars) : 72 } });
  return id;
}

async function cleanup(club = TAG) {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: club } }, select: { id: true } })).map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
}

/** One test in a club of its own, gone afterwards whatever happened in it. The secretary has a tournament open that is at no course. */
const inAClub = (name: string, body: () => Promise<void>) =>
  it(name, async () => {
    made += 1;
    f.club = `${TAG} club ${made} ${RUN}`;
    f.email = `${TAG}-sec-${made}-${RUN}@example.invalid`;
    try {
      f.org = (await prisma.organization.create({ data: { name: f.club, kind: "club" } })).id;
      f.casual = (await prisma.organization.create({ data: { name: `${f.club} player`, kind: "personal" } })).id;
      const user = await prisma.user.create({ data: { email: f.email, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
      await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
      f.desk = (await tournament("desk", { players: [], rounds: [] })).event;
      at(f.desk);
      await body();
    } finally {
      session.current = null;
      directory.card = null;
      during.keeping = null;
      during.cardMoved = false;
      await cleanup(f.club);
      await prisma.user.deleteMany({ where: { email: f.email } });
    }
  });

interface Made {
  event: string;
  name: string;
  rounds: string[];
  players: string[];
  emails: string[];
}
interface Wanted {
  /** The tournament's own course. */
  course?: string;
  /** The courses ticked on it, where they are not its own alone. */
  venues?: string[];
  typed?: Card;
  event?: Record<string, unknown>;
  /** Each player's handicap, or index where the tournament is played off tees. */
  players?: number[];
  /** A round's own columns, and the cards returned in it, one for each player. */
  rounds?: { more?: Record<string, unknown>; cards?: number[][] }[];
  casual?: boolean;
}

async function tournament(called: string, want: Wanted): Promise<Made> {
  const name = `${TAG} ${called} ${made} ${RUN}`;
  const typed = stored(want.typed ?? null);
  const { id: event } = await prisma.event.create({
    data: {
      organizationId: want.casual ? f.casual : f.org, name, status: "live", shape: want.casual ? "match" : "single", format: "stroke", formationRule: "balanced",
      expiresAt: want.casual ? new Date(Date.now() + 86_400_000) : null, moneyMode: "split",
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"),
      courseId: want.course ?? null, customPars: typed.pars, customYards: typed.yards, customStrokeIndex: typed.strokeIndex, ...want.event,
    },
  });
  for (const courseId of want.venues ?? (want.course ? [want.course] : [])) await prisma.eventCourse.create({ data: { eventId: event, courseId } });
  await prisma.account.create({ data: { eventId: event, email: f.email, name: `${TAG} secretary`, role: "admin" } });
  const [players, emails]: [string[], string[]] = [[], []];
  for (const [i, handicap] of (want.players ?? [5, 0]).entries()) {
    const email = `${TAG}-g${i + 1}-${randomBytes(4).toString("hex")}-${RUN}@example.invalid`;
    players.push((await prisma.player.create({ data: { eventId: event, name: `${TAG} golfer ${i + 1}`, email, seed: i + 1, status: "confirmed", handicap } })).id);
    emails.push(email);
  }
  const rounds: string[] = [];
  for (const [position, { more, cards = [] }] of (want.rounds ?? [{}]).entries()) {
    const { id } = await prisma.stage.create({
      data: {
        eventId: event, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, nine: "full", scoringBasis: "net", handicapAllowance: 100,
        description: `Round ${position + 1}`, ...more,
      },
    });
    rounds.push(id);
    await returned({ event, rounds, players }, position + 1, cards);
  }
  return { event, name, rounds, players, emails };
}

/** The cards of a round, one for each player, and the handicaps stored with it as the app stores them with its first card. */
async function returned(t: Pick<Made, "event" | "rounds" | "players">, round: number, cards: number[][]) {
  for (const [i, strokes] of cards.entries()) {
    await prisma.scorecard.create({ data: { eventId: t.event, stageId: t.rounds[round - 1], playerId: t.players[i], status: "approved", strokes: JSON.stringify(strokes) } });
  }
  if (cards.length > 0) await freezeRoundHandicaps(t.event, t.rounds[round - 1]);
}

/** The first two players against each other in a round, at `holes`. */
async function match(t: Made, holes: string[] = []): Promise<string> {
  const group = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
  const row = { eventId: t.event, stageId: t.rounds[0], groupId: group.id, round: 1, playerAId: t.players[0], playerBId: t.players[1] };
  return (await prisma.match.create({ data: { ...row, holes: JSON.stringify(holes), scoredAt: holes.length > 0 ? new Date() : null } })).id;
}

type Game = "birdies" | "net skins";
/** Everybody in at 10 each (or `cents`), the stakes all in. */
async function playedFor(t: Made, games: readonly Game[], cents = 1000) {
  const row = { eventId: t.event, stageId: t.rounds[0], buyInCents: cents };
  for (const game of games) {
    if (game === "birdies") {
      const { id } = await prisma.sideGame.create({ data: { ...row, kind: "birdies", entryMode: "opt-in" } });
      await prisma.sideGameEntry.createMany({ data: t.players.map((playerId) => ({ sideGameId: id, playerId, confirmed: true })) });
    } else {
      const { id } = await prisma.skinsPot.create({ data: { ...row, net: true } });
      await prisma.skinsEntry.createMany({ data: t.players.map((playerId) => ({ potId: id, playerId, confirmed: true })) });
    }
  }
}
/** These players have paid that one, in cash, and it is marked. */
async function paid(t: Made, from: number[], to: number, cents: number[]) {
  for (const [i, who] of from.entries()) {
    await prisma.settlement.create({ data: { eventId: t.event, fromPlayerId: t.players[who - 1], toPlayerId: t.players[to - 1], cents: cents[i] } });
  }
}

type Answer = "keep-history" | "rescore";
type Door = "the editor" | "the directory";
const DOORS: Door[] = ["the editor", "the directory"];
/** The course given this card, by either of the two ways there are, with the tournament open that is at no course. */
async function correct(courseId: string, card: Card, played?: Answer, door: Door = "the editor") {
  at(f.desk);
  if (door === "the directory") {
    directory.card = card;
    // What Check source compared, as the screen sends it: the card the course holds at this press, and the directory's.
    const held = await prisma.course.findUniqueOrThrow({ where: { id: courseId }, select: { pars: true, strokeIndex: true } });
    const saw = { pars: JSON.parse(held.pars || "[]") as number[], strokeIndex: JSON.parse(held.strokeIndex || "[]") as number[] };
    return applySourceCard(courseId, played ?? "ask", { saw, shown: { pars: card.pars, strokeIndex: card.index } });
  }
  const { name } = await prisma.course.findUniqueOrThrow({ where: { id: courseId }, select: { name: true } });
  return saveClubCourse({ id: courseId, name, city: "", pars: card.pars, yards: card.pars.map(() => 380), strokeIndex: card.index, played });
}
const parsOf = async (courseId: string) => (await prisma.course.findUniqueOrThrow({ where: { id: courseId } })).pars;

/** A round as it is scored: its par, its stroke index and what each player is given. */
async function reads(t: Made, round = 1): Promise<{ par: number; index: number[]; strokes: number[] }> {
  const state = (await loadEventState(t.event))!;
  const id = t.rounds[round - 1];
  const card = state.strokeCourseFor(id);
  return { par: sum(card.pars), index: card.holeDifficulty, strokes: t.players.map((p) => state.strokeHandicapFor(p, id)) };
}
/** The board, player by player. Adding nought turns a minus nought into nought. */
async function board(t: Made) {
  const { strokeStandings } = (await loadEventState(t.event))!;
  return t.players.map((id) => {
    const { gross, net, toParShown, points, rank } = strokeStandings.find((s) => s.player.id === id)!;
    return { gross, net, toPar: toParShown + 0, points, rank };
  });
}
const toPars = async (t: Made) => (await board(t)).map((r) => r.toPar);
const money = (t: Made) => Promise.all(t.emails.map((email) => moneyFor(t.event, email)));
const won = async (t: Made) => (await money(t)).map((m) => m.gamesCents + 0);
/** What each is up or down once what was paid is counted. */
const owed = async (t: Made) => (await money(t)).map((m) => m.netCents + 0);

/** The card and the course a tournament holds itself. */
const holds = (t: Made) =>
  prisma.event.findUniqueOrThrow({
    where: { id: t.event },
    select: { courseId: true, course: true, customPars: true, customYards: true, customStrokeIndex: true, defaultTeeId: true, stages: { orderBy: { position: "asc" }, select: { courseId: true, teeId: true } } },
  });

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

it("CONTROL: the cards are 72, 73 and 71, each with every index once", () => {
  expect([TYPED, OLD, NEW].map((c) => sum(c.pars))).toEqual([72, 73, 71]);
  for (const c of [TYPED, OLD, NEW]) expect([...c.index].sort((a, b) => a - b)).toEqual(ONE_TO_18);
});

/**
 * Two players off 20.6, White at 70.1 / 125. Rules of Handicapping 6.1a: 20.6 x 125 / 113 = 22.79, and 70.1 less the par:
 * par 73 gives 19.89, 20. Par 71 gives 21.89, 22.
 */
describe("what lands while the results are being kept", () => {
  const twoRounds = async () => {
    const links = await course("links", OLD);
    const t = await tournament("medal", { course: links, players: [20.6, 20.6], rounds: [{ cards: [FOURS, FOURS] }, {}] });
    expect(await reads(t), "CONTROL: scored on the old card").toEqual({ par: 73, index: OLD.index, strokes: [20, 20] });
    return { links, t };
  };

  inAClub("the first score of Round 2 is saved while Round 1 is being kept: Round 2 is on the corrected card, and its handicaps with it", async () => {
    const { links, t } = await twoRounds();
    const landed: { saved: Promise<unknown> | null } = { saved: null };
    during.keeping = () => {
      at(t.event);
      landed.saved = saveScorecard(t.rounds[1], t.players[0], FOURS);
    };
    expect(await correct(links, NEW, "keep-history")).toMatchObject({ ok: true, stillToPlay: true });
    expect(landed.saved, "fixture: the score was saved during the press").not.toBeNull();
    expect(await landed.saved, "fixture: and it was taken").toMatchObject({ ok: true });
    expect.soft(await reads(t, 1)).toEqual({ par: 73, index: OLD.index, strokes: [20, 20] });
    expect.soft(await reads(t, 2)).toEqual({ par: 71, index: NEW.index, strokes: [22, 22] });
    const given = await prisma.roundHandicap.findMany({ where: { stageId: t.rounds[1] }, select: { frozen: true } });
    expect.soft(given.map((h) => h.frozen), "stored with the round").toEqual([22, 22]);
  });

  inAClub("the card's own write finds another card there: nobody's results are touched, for keeping them and writing the card are one", async () => {
    const { links, t } = await twoRounds();
    const before = await holds(t);
    during.cardMoved = true;
    expect(await correct(links, NEW, "keep-history")).toEqual({ ok: false, error: CARD_CHANGED });
    during.cardMoved = false;
    expect(await holds(t), "STORED: kept, beside a card that was never saved").toEqual(before);
    expect(await parsOf(links)).toBe(JSON.stringify(OLD.pars));
    expect(await reads(t)).toEqual({ par: 73, index: OLD.index, strokes: [20, 20] });
  });

  inAClub("a net match scored from its cards keeps its holes and its prize, and nothing is left to be worked again", async () => {
    // Off 1 and 0 the one stroke is on the hole of index 1: the 4th on the old card and the 11th on the new one. All fours: the 4th is won.
    const links = await course("links", OLD, "no tees");
    const t = await tournament("singles", { course: links, players: [1, 0], rounds: [{ more: { type: "Round Robin", format: "Match Play" } }] });
    const m = await match(t);
    at(t.event);
    for (const side of ["A", "B"] as const) expect(await saveMatchScorecard(m, side, FOURS), "fixture: a card is taken").toMatchObject({ ok: true });
    await prisma.prize.create({ data: { eventId: t.event, category: "Winner", winnerId: t.players[0] } });
    const was = await prisma.match.findUniqueOrThrow({ where: { id: m } });
    const theFourth = changedTo("H", { 4: "A" });
    expect(JSON.parse(was.holes), "CONTROL: won with the stroke at the 4th").toEqual(theFourth);

    expect(await correct(links, NEW, "keep-history")).toMatchObject({ ok: true });
    expect.soft(await prisma.match.findUniqueOrThrow({ where: { id: m } })).toEqual(was);
    expect.soft((await prisma.prize.findFirstOrThrow({ where: { eventId: t.event } })).winnerId).toBe(t.players[0]);
    expect.soft(await prisma.auditLog.count({ where: { eventId: t.event, action: "card-correction-owed" } })).toBe(0);
    expect.soft((await reads(t)).index).toEqual(OLD.index);
  });

  inAClub("twenty tournaments at one course are all kept in one press, inside its fifteen seconds", async () => {
    const links = await course("links", OLD);
    const all: Made[] = [];
    for (let i = 1; i <= 20; i++) all.push(await tournament(`medal ${i}`, { course: links, rounds: [{ cards: [FOURS, FOURS] }, {}] }));
    const from = performance.now();
    expect(await correct(links, NEW, "keep-history")).toMatchObject({ ok: true });
    const took = performance.now() - from;
    expect(took, `it took ${Math.round(took)} ms`).toBeLessThan(15_000);
    const now = await prisma.event.findMany({ where: { id: { in: all.map((t) => t.event) } }, select: { courseId: true, customPars: true, stages: { orderBy: { position: "asc" }, select: { courseId: true } } } });
    const each = { courseId: null, customPars: JSON.stringify(OLD.pars), stages: [{ courseId: null }, { courseId: links }] };
    expect(now).toEqual(all.map(() => each));
  });
});

/** Eighteen holes of one answer, with these changed. */
function changedTo(every: string, holes: Record<number, string>): string[] {
  return Array.from({ length: 18 }, (_, i) => holes[i + 1] ?? every);
}

describe("scored with no course card", () => {
  inAClub("a medal at a course by name only: Keep is not offered, is refused if it is sent, and the true reason is said", async () => {
    const links = await course("links", null);
    const t = await tournament("medal", { course: links, rounds: [{ cards: [FOURS, FOURS] }] });
    const before = await holds(t);
    expect(await correct(links, NEW)).toMatchObject({ ok: false, needsConfirm: true, events: [t.name], cannotKeep: { away: [], noCard: [t.name] }, rescores: [t.name] });
    const sent = await correct(links, NEW, "keep-history");
    expect(sent).toEqual({ ok: false, error: cannotKeepWords({ away: [], noCard: [t.name] }, true) });
    expect(sent.error).not.toMatch(/\baway\b/);
    expect([await holds(t), await parsOf(links)]).toEqual([before, ""]);
  });

  inAClub("one of each reason in one question: each tournament is named under its own", async () => {
    const [links, home] = [await course("links", null), await course("home", OLD)];
    const bare = await tournament("bare medal", { course: links, rounds: [{ cards: [FOURS, FOURS] }] });
    const cup = await tournament("cup", { course: home, venues: [home, links], rounds: [{ more: { courseId: links }, cards: [FOURS, FOURS] }] });
    const cannotKeep = { away: [cup.name], noCard: [bare.name] };
    expect(await correct(links, NEW)).toMatchObject({ ok: false, needsConfirm: true, cannotKeep });
    expect(await correct(links, NEW, "keep-history")).toEqual({ ok: false, error: cannotKeepWords(cannotKeep, true) });
  });

  inAClub("CONTROL: pars with no stroke index, as the directory gives them, are a card to a gross round: Keep is offered, and it keeps them", async () => {
    const links = await course("links", { pars: OLD.pars, index: ZEROS });
    const t = await tournament("gross medal", { course: links, rounds: [{ more: { scoringBasis: "gross" }, cards: [FOURS, FOURS] }] });
    expect(await toPars(t), "CONTROL: 72 strokes on par 73").toEqual([-1, -1]);
    expect(await correct(links, NEW)).toMatchObject({ needsConfirm: true, cannotKeep: { away: [], noCard: [] } });
    expect(await correct(links, NEW, "keep-history")).toMatchObject({ ok: true });
    expect(await toPars(t)).toEqual([-1, -1]);
    expect(await holds(t)).toMatchObject({ courseId: null, customPars: JSON.stringify(OLD.pars), customStrokeIndex: JSON.stringify(ZEROS) });
  });

  describe("gross singles there beside a medal on a typed card", () => {
    const both = async () => {
      const links = await course("links", null);
      const medal = await tournament("medal", { course: links, typed: TYPED, rounds: [{ cards: [FOURS, FOURS] }] });
      const singles = await tournament("singles", { course: links, rounds: [{ more: { type: "Round Robin", format: "Match Play", scoringBasis: "gross" } }] });
      const m = await match(singles, changedTo("H", { 1: "A", 2: "A" }));
      return { links, medal, singles, m };
    };

    inAClub("who won each hole needs no card: Keep is offered, and they are still 2 up", async () => {
      const { links, medal, singles, m } = await both();
      const before = [await holds(singles), await prisma.match.findUniqueOrThrow({ where: { id: m } })];
      expect(await correct(links, NEW)).toMatchObject({ events: [medal.name, singles.name], cannotKeep: { away: [], noCard: [] }, rescores: [medal.name] });
      expect(await correct(links, NEW, "keep-history")).toMatchObject({ ok: true });
      expect([await holds(singles), await prisma.match.findUniqueOrThrow({ where: { id: m } })]).toEqual(before);
      expect(await reads(medal)).toMatchObject({ par: 72, index: TYPED.index });
    });

    inAClub("with a birdie pot on them the pot needs one: Keep is not offered, and the words name the singles", async () => {
      const { links, singles } = await both();
      await playedFor(singles, ["birdies"]);
      expect(await correct(links, NEW)).toMatchObject({ needsConfirm: true, cannotKeep: { away: [], noCard: [singles.name] } });
    });
  });
});

/**
 * Ann off 12.4, White at 70.1 / 125, 85 each day. 12.4 x 125 / 113 = 13.72, and 70.1 less the par: par 72 gives 11.82, 12; par 71
 * gives 12.82, 13. Day one 85 - 12 = 73, day two 85 - 13 = 72: 145, and 143 is par for the two.
 */
describe("the rounds still to play", () => {
  const EIGHTY_FIVE = FOURS.map((s, i) => (i < 13 ? s + 1 : s));
  const twoDays = async () => {
    const links = await course("links", null);
    const { id: white } = await prisma.tee.findFirstOrThrow({ where: { courseId: links } });
    const t = await tournament("medal", { course: links, typed: TYPED, players: [12.4], event: { defaultTeeId: white }, rounds: [{ cards: [EIGHTY_FIVE] }, {}] });
    expect(await board(t), "CONTROL: 73 on par 72").toMatchObject([{ gross: 85, net: 73, toPar: 1 }]);
    return { links, t };
  };

  inAClub("day one stays on the typed card and day two is played on the corrected one: 73 off 12, then 72 off 13, 145 and two over", async () => {
    const { links, t } = await twoDays();
    const answer = await correct(links, NEW, "keep-history");
    expect(afterKeepWords(answer)).toBe("Every round with a score in it keeps the card it was scored on. Rounds still to play use the corrected card.");
    await returned(t, 2, [EIGHTY_FIVE]);
    expect.soft([await reads(t, 1), await reads(t, 2)]).toEqual([{ par: 72, index: TYPED.index, strokes: [12] }, { par: 71, index: NEW.index, strokes: [13] }]);
    expect.soft(await board(t)).toMatchObject([{ gross: 170, net: 145, toPar: 2 }]);
    expect.soft(await holds(t)).toMatchObject({ courseId: null, customPars: JSON.stringify(TYPED.pars), customStrokeIndex: JSON.stringify(TYPED.index) });
  });

  /** Golf ruling, 24 Dec 2026, batch b, row 1. The name makes it a press that writes, so it is not answered as one the club held already. */
  inAClub("another desk has just re-scored them on this very card: Keep, sent with a new name, is saved, and no round is said to be kept", async () => {
    const links = await course("links", OLD);
    const t = await tournament("medal", { course: links, rounds: [{ cards: [FOURS, FOURS] }] });
    expect(await correct(links, NEW), "FIXTURE: this desk is asked").toMatchObject({ ok: false, needsConfirm: true });
    expect(await correct(links, NEW, "rescore"), "FIXTURE: the other desk re-scores").toMatchObject({ ok: true });
    const again = { id: links, name: `${TAG} links again`, city: "", pars: NEW.pars, yards: NEW.pars.map(() => 380), strokeIndex: NEW.index };
    const answer = await saveClubCourse({ ...again, played: "keep-history" });
    expect(answer).toMatchObject({ ok: true });
    expect([answer.already, answer.kept, afterKeepWords(answer)]).toEqual([undefined, undefined, ""]);
    expect((await reads(t)).par, "it is on the corrected card").toBe(sum(NEW.pars));
  });

  inAClub("the corrected card has no stroke index: day two is played on the typed card as well, and nothing is said of another", async () => {
    const { links, t } = await twoDays();
    const answer = await correct(links, { pars: NEW.pars, index: ZEROS }, "keep-history");
    expect(answer).toMatchObject({ ok: true });
    expect(afterKeepWords(answer)).toBe("Every round with a score in it keeps the card it was scored on.");
    await returned(t, 2, [EIGHTY_FIVE]);
    expect(await reads(t, 2)).toEqual({ par: 72, index: TYPED.index, strokes: [12] });
  });

  for (const [how, cards, par] of [
    ["one tie has strokes in: its later ties stay on the typed card", [FOURS, FOURS], 72],
    ["nothing of it is decided: it is played on the corrected one", [], 71],
  ] as const) {
    inAClub(`a knockout after a medal on a typed card, and ${how}`, async () => {
      const links = await course("links", null);
      const t = await tournament("cup", { course: links, typed: TYPED, rounds: [{ cards: [FOURS, FOURS] }, { more: { type: "Bracket Stage", format: "Match Play" }, cards: [...cards] }] });
      expect((await reads(t, 2)).par, "CONTROL: on the typed card").toBe(72);
      expect(await correct(links, NEW, "keep-history")).toMatchObject({ ok: true });
      expect([(await reads(t, 1)).par, (await reads(t, 2)).par]).toEqual([72, par]);
    });
  }
});

/**
 * Four players at 5 each. The only birdie is Ann's 3 on the 7th, a par 4: she is 15 up, each of the others paid her 5, and it is marked.
 * The 7th corrected to a par 3 makes it a par, and there would be no birdie at all.
 *
 * The skins game goes by the stroke index alone. Ann has one stroke, on the 7th (index 1), where all four took 4: hers is the only skin,
 * and 15 up again. She took 5 on the 14th. With the two holes' indexes changed over the stroke only halves the 14th, and nobody wins.
 */
describe("a casual round on the club's course, and what it paid", () => {
  const CARD: Card = { pars: [4, 4, 3, 5, 4, 4, 4, 4, 4, 4, 4, 3, 5, 4, 4, 4, 4, 4], index: [5, 9, 17, 3, 11, 7, 1, 13, 15, 10, 6, 18, 4, 2, 12, 8, 16, 14] };
  const FOUR_BALL: Record<Game, { ann: number[]; corrected: Card }> = {
    birdies: { ann: changed(CARD.pars, { 7: 3 }), corrected: { pars: changed(CARD.pars, { 7: 3 }), index: CARD.index } },
    "net skins": { ann: changed(CARD.pars, { 14: 5 }), corrected: { pars: CARD.pars, index: changed(CARD.index, { 7: 2, 14: 1 }) } },
  };
  const SHE_WON = [1500, -500, -500, -500];
  const SQUARE = [0, 0, 0, 0];

  const casual = async (links: string, game: Game, want: Wanted = {}) => {
    const others = [CARD.pars, CARD.pars, CARD.pars];
    const t = await tournament("casual", {
      casual: true, venues: [links], players: [1, 0, 0, 0], rounds: [{ more: { courseId: links }, cards: [FOUR_BALL[game].ann, ...others] }], ...want,
    });
    await playedFor(t, [game], 500);
    await paid(t, [2, 3, 4], 1, [500, 500, 500]);
    expect([await won(t), await owed(t)], "CONTROL: 15 up, and everybody has paid").toEqual([SHE_WON, SQUARE]);
    return t;
  };
  const stays = async (t: Made, game: Game) => {
    expect.soft(await won(t), "what the game paid moved").toEqual(SHE_WON);
    expect.soft(await owed(t), "somebody owes again").toEqual(SQUARE);
    expect.soft(await reads(t)).toMatchObject({ par: sum(CARD.pars), index: CARD.index });
    expect.soft(await prisma.settlement.count({ where: { eventId: t.event } }), `${game}: a payment was written`).toBe(3);
  };

  for (const game of ["birdies", "net skins"] as const) {
    for (const door of DOORS) {
      for (const answer of ["keep-history", "rescore"] as const) {
        inAClub(`${game}, through ${door}, where the club's own results there are ${answer === "rescore" ? "scored again" : "kept"}: she stays 15 up, and settled`, async () => {
          const links = await course("links", CARD, "no tees");
          const club = await tournament("medal", { course: links, rounds: [{ cards: [CARD.pars, CARD.pars] }] });
          const t = await casual(links, game);
          const { corrected } = FOUR_BALL[game];
          expect(await correct(links, corrected, undefined, door), "the question is about the club's").toMatchObject({ events: [club.name], cards: 2 });
          expect(await correct(links, corrected, answer, door)).toMatchObject({ ok: true });
          expect((await reads(club)).par + (await reads(club)).index[6], "CONTROL: the club's own does as the button says").toBe(
            answer === "rescore" ? sum(corrected.pars) + corrected.index[6] : sum(CARD.pars) + CARD.index[6],
          );
          await stays(t, game);
        });
      }
    }
    inAClub(`${game}, where nothing of the club's was scored there and nobody is asked: she stays 15 up, and settled`, async () => {
      const links = await course("links", CARD, "no tees");
      const t = await casual(links, game);
      expect(await correct(links, FOUR_BALL[game].corrected)).toMatchObject({ ok: true });
      await stays(t, game);
    });
  }

  inAClub("the round's own course is not its tournament's: it keeps the card it was scored on, and not the other course's", async () => {
    const [links, home] = [await course("links", CARD, "no tees"), await course("home", OLD, "no tees")];
    const t = await casual(links, "birdies", { course: home, venues: [home, links] });
    expect(await correct(links, FOUR_BALL.birdies.corrected)).toMatchObject({ ok: true });
    await stays(t, "birdies");
    expect(await holds(t)).toMatchObject({ courseId: null, course: `${TAG} links`, customPars: JSON.stringify(CARD.pars), stages: [{ courseId: null }] });
  });

  inAClub("a birdie pot needs the pars and no stroke index: played on a directory's card that had none, she stays 15 up", async () => {
    const links = await course("links", { pars: CARD.pars, index: ZEROS }, "no tees");
    const gross = { more: { courseId: links, scoringBasis: "gross" }, cards: [FOUR_BALL.birdies.ann, CARD.pars, CARD.pars, CARD.pars] };
    const t = await casual(links, "birdies", { players: [0, 0, 0, 0], rounds: [gross] });
    expect(await correct(links, FOUR_BALL.birdies.corrected)).toMatchObject({ ok: true });
    expect([await won(t), await owed(t)]).toEqual([SHE_WON, SQUARE]);
  });
});

/**
 * Eighteen par 4s, 10 each in a birdie pot and 10 each in net skins. Ann off 0 takes a 3 on the 10th and fours: 71. Ben off 9 takes a 5 on
 * 1, 3, 5, 7, 10, 11, 13, 15 and 17: 81, net 72. Cal off 0 takes fours: 72.
 *
 * As played. Ann's 3 is the only birdie: 30, so +20, -10, -10. Ben has a stroke on the 9th (index 9) and none on the 10th (index 10): his
 * net 3 takes the 9th and the eight halved before it, Ann's 3 the 10th. Ben 27 and Ann 3, so -7, +17, -10. Together +13, +7, -20.
 *
 * Corrected: the 4th is a par 5, and the 9th and the 10th change indexes. Three more birdies on the 4th: Ann has two of the four and 15,
 * the others 7.50. Ben's 5 on the 10th is now net 4 and his 4 on the 9th no better than theirs, so Ann's 3 is the only skin, and 30.
 * Together +25, -12.50, -12.50.
 */
describe("a completed or archived tournament, where the results there are scored again", () => {
  const PLAYED: Card = { pars: FOURS, index: [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14] };
  const FIXED: Card = { pars: changed(FOURS, { 4: 5 }), index: changed(PLAYED.index, { 9: 10, 10: 9 }) };
  const ROUND = {
    more: { closedAt: new Date() },
    cards: [changed(FOURS, { 10: 3 }), FOURS.map((s, i) => ([1, 3, 5, 7, 10, 11, 13, 15, 17].includes(i + 1) ? 5 : s)), FOURS],
  };
  const AS_PLAYED = { toPars: [-1, 0, 0], won: [1300, 700, -2000] };
  const CORRECTED = { toPars: [-2, -1, -1], won: [2500, -1250, -1250] };
  const stands = async (t: Made) => ({ toPars: await toPars(t), won: await won(t) });

  const medal = async (called: string, links: string, want: Wanted = {}) => {
    const t = await tournament(called, { course: links, players: [0, 9, 0], rounds: [ROUND], ...want });
    await playedFor(t, ["birdies", "net skins"]);
    expect(await stands(t), "CONTROL: as played").toEqual(AS_PLAYED);
    return t;
  };
  const completed = (t: Made) => prisma.event.update({ where: { id: t.event }, data: { status: "completed", completedAt: new Date() } });
  const archived = (t: Made) => prisma.event.update({ where: { id: t.event }, data: { archivedAt: new Date() } });
  const reopened = (t: Made) => prisma.event.update({ where: { id: t.event }, data: { status: "live", completedAt: null } });

  it("CONTROL: both cards have every index once, and only the 4th, the 9th and the 10th differ", () => {
    for (const c of [PLAYED, FIXED]) expect([...c.index].sort((a, b) => a - b)).toEqual(ONE_TO_18);
    const differ = ONE_TO_18.filter((_, i) => PLAYED.pars[i] !== FIXED.pars[i] || PLAYED.index[i] !== FIXED.index[i]);
    expect(differ).toEqual([4, 9, 10]);
  });

  describe.each(DOORS)("through %s", (door) => {
    for (const [why, over] of [["completed", completed], ["archived", archived]] as const) {
      inAClub(`${why}: its totals, its places, its birdie pot and its net skins stay, and the live medal beside it moves`, async () => {
        const links = await course("links", PLAYED, "no tees");
        const [old, live] = [await medal("spring", links), await medal("autumn", links)];
        await over(old);
        const before = await board(old);
        const stays = [{ name: old.name, why, moves: false as const }];

        const asked = await correct(links, FIXED, undefined, door);
        expect(asked).toMatchObject({ ok: false, needsConfirm: true, cards: 6, rescores: [live.name], stays, cannotKeep: { away: [], noCard: [] } });
        expect(staysWords(asked.stays)).toEqual([
          `${old.name} is ${why}, so its results, prizes, side games and season points stay as they are${
            why === "completed" ? ", on the card it was played on. If that card was wrong on the day, reopen the tournament first." : "."
          }`,
        ]);

        const answer = await correct(links, FIXED, "rescore", door);
        expect(answer).toMatchObject({ ok: true, leftAsTheyWere: stays });
        expect(leftAsTheyWereWords(answer)).toBe(`Nothing changed in ${old.name}: it is ${why}.`);
        expect(await stands(live), "CONTROL: the live one moves").toEqual(CORRECTED);
        expect.soft(await stands(old), "what it paid, or its totals, moved").toEqual(AS_PLAYED);
        expect.soft(await board(old)).toEqual(before);
        expect.soft(await reads(old)).toEqual({ par: 72, index: PLAYED.index, strokes: [0, 9, 0] });
      });
    }

    inAClub("reopened before the press: it is scored again with the rest, and nothing is said to have stayed", async () => {
      const links = await course("links", PLAYED, "no tees");
      const t = await medal("spring", links);
      await completed(t);
      await reopened(t);
      expect(await correct(links, FIXED, undefined, door)).toMatchObject({ needsConfirm: true, rescores: [t.name], stays: [] });
      const answer = await correct(links, FIXED, "rescore", door);
      expect(answer).toMatchObject({ ok: true });
      expect(answer.leftAsTheyWere).toBeUndefined();
      expect(await stands(t)).toEqual(CORRECTED);
    });

    inAClub("completed and settled up: every payment marked is as it was, and nobody owes again", async () => {
      const links = await course("links", PLAYED, "no tees");
      const t = await medal("spring", links);
      // Every stake is ticked as paid in, so the organizer holds the 60 and pays the winners from the pot: 33 to Ann, 27 to Ben (12 Dec 2026).
      for (const [to, cents] of [[1, 3300], [2, 2700]]) {
        await prisma.settlement.create({ data: { eventId: t.event, fromPlayerId: THE_POT, toPlayerId: t.players[to - 1], cents } });
      }
      await completed(t);
      const marks = () => prisma.settlement.findMany({ where: { eventId: t.event }, orderBy: { id: "asc" } });
      const before = await marks();
      expect([before.length, await owed(t)], "CONTROL: two payments, and all square").toEqual([2, [0, 0, 0]]);
      expect(await correct(links, FIXED, "rescore", door)).toMatchObject({ ok: true });
      expect.soft(await marks()).toEqual(before);
      expect.soft(await owed(t), "somebody owes again").toEqual([0, 0, 0]);
    });

    inAClub("completed, and played there away from its own course: it cannot be kept, and both sentences say what moves", async () => {
      const [links, home] = [await course("links", PLAYED, "no tees"), await course("home", OLD, "no tees")];
      const cup = await medal("autumn cup", links, { course: home, venues: [home, links], rounds: [{ ...ROUND, more: { ...ROUND.more, courseId: links } }] });
      await completed(cup);
      const stays = [{ name: cup.name, why: "completed", moves: "away" }];
      const asked = await correct(links, FIXED, undefined, door);
      expect(asked).toMatchObject({ needsConfirm: true, rescores: [], stays });
      expect(staysWords(asked.stays)).toEqual([
        `${cup.name} is completed, but it was played on this course away from its own course. Its match results stay. Its other results, prizes and side games are worked out again on the new card. To leave them as they are, add this card as a new course instead.`,
      ]);
      const answer = await correct(links, FIXED, "rescore", door);
      expect(answer).toMatchObject({ ok: true, leftAsTheyWere: stays });
      expect(leftAsTheyWereWords(answer)).toBe(
        `${cup.name} is completed. Its match results stay as they were. Its other results, prizes and side games are now worked out on the new card.`,
      );
      expect(await stands(cup), "and so they are").toEqual(CORRECTED);
    });

    inAClub("reopened after the press: it stays on the card it was played on, and the next correction does not ask about it", async () => {
      const links = await course("links", PLAYED, "no tees");
      const t = await medal("spring", links);
      await completed(t);
      expect(await correct(links, FIXED, "rescore", door)).toMatchObject({ ok: true });
      await reopened(t);
      expect(await stands(t)).toEqual(AS_PLAYED);
      const answer = await correct(links, NEW, undefined, door);
      expect(answer, "asked about a tournament that is not scored on it").toMatchObject({ ok: true });
      expect(await parsOf(links), "CONTROL: the second correction is saved").toBe(JSON.stringify(NEW.pars));
      expect(await stands(t)).toEqual(AS_PLAYED);
    });

    inAClub("completed, at a course by name only and on a card typed for it: it keeps the typed one", async () => {
      const links = await course("links", null, "no tees");
      const t = await medal("spring", links, { typed: PLAYED });
      await completed(t);
      expect(await correct(links, FIXED, "rescore", door)).toMatchObject({ ok: true, leftAsTheyWere: [{ name: t.name, why: "completed", moves: false }] });
      expect.soft(await stands(t)).toEqual(AS_PLAYED);
      expect.soft(await holds(t)).toMatchObject({ courseId: null, customPars: JSON.stringify(PLAYED.pars), customStrokeIndex: JSON.stringify(PLAYED.index) });
    });
  });
});

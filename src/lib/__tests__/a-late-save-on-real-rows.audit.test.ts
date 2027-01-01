import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { cardAnswered, cardSent, cardToSend, clubHolds, type ClubCard } from "@/lib/domain/club-card";
import type { KeptCell } from "@/lib/domain/kept-typing";
import { openPage, pressesOnACard, type OpenPage } from "@/lib/domain/page-presses";
import type { SaveFrom } from "@/lib/domain/save-order";
import type { HoleResult } from "@/lib/domain/types";
import { cardAsShown } from "./card-as-shown";
import { answeredAs } from "./answered-as";
import { asShown } from "./as-shown";
import { parkedRows } from "./parked-rows";

/**
 * NO SCORE IS LOST BETWEEN TWO SAVES, ON THE ROWS THEMSELVES (the hard cases of 20 Dec 2026, "R").
 *
 * Written from the list and not from the code, by somebody who is not building the cure. The number in a name is the
 * list's. RED: wrong until the cure is built. STAY: right before it, and must stay right. NEW: not known until shown.
 * LIMIT: a known limit, pinned as it is. The rows a screen decides are in `a-persons-last-word-stands`,
 * `two-people-on-one-hole` and `a-result-and-the-holes-beneath-it`.
 *
 * A phone here is what its screen shows and what it knows the club has, which is the app's own rule (`club-card.ts`):
 * what a save names as read comes from there, as on every screen, and is never written by hand. `sent()` is one save
 * leaving it, handed to a door now, later, or twice. WHATEVER A SAVE COMES TO CARRY (the page's name, its number, what
 * each hole was a press of) is added in `sent()` and read in the doors below it, and nowhere else in this file.
 *
 * Since 24 Dec 2026 a page that was told the club's number says the order of its presses, by the app's own maker of it
 * (`pressesOnACard`). A phone here is such a page where it is given that number, and a page from before it where it is not.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-late-save-on-real-rows.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-LATESAVE";

const at = vi.hoisted(() => ({ worksThatFail: 0, landsBeforeTheWork: null as null | (() => Promise<unknown>) }));
let signedIn: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
let code: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => signedIn, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => code, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
/** Working a match from its cards, made to fail when a row asks for it (case 37), or to wait while another phone's save lands whole. Otherwise the app's own. */
vi.mock("@/lib/services/match-from-cards", async (original) => {
  const real = await original<typeof import("@/lib/services/match-from-cards")>();
  const { landsFreely } = await import("./lands-in-between");
  /** The card is stored by now, and nothing is held. */
  const letItLand = async () => {
    const run = at.landsBeforeTheWork;
    at.landsBeforeTheWork = null;
    if (run) await landsFreely(run);
  };
  const perhapsFail = () => {
    if (at.worksThatFail === 0) return;
    at.worksThatFail -= 1;
    throw new Error("zz the database went away");
  };
  return {
    ...real,
    deriveMatchFromItsCards: async (...args: Parameters<typeof real.deriveMatchFromItsCards>) => {
      perhapsFail();
      await letItLand();
      return real.deriveMatchFromItsCards(...args);
    },
    recomputeTeamMatch: async (...args: Parameters<typeof real.recomputeTeamMatch>) => {
      perhapsFail();
      await letItLand();
      return real.recomputeTeamMatch(...args);
    },
  };
});

const desk = await import("@/app/actions/tournament");
const { clearAsShown } = await import("./clear-as-shown");
const play = await import("@/app/actions/play");
const { marginToHoles } = await import("@/lib/domain/match");
const { readResultOnly } = await import("@/lib/domain/result-only");
const { cardsReturned } = await import("@/lib/domain/cards-returned");
const { roundHasReturnedCard } = await import("@/lib/services/round-handicap");
const { loadEventState } = await import("@/lib/services/tournament");

type Score = number | null;
const FOURS: Score[] = new Array<Score>(18).fill(4);
const NO_CARD: Score[] = new Array<Score>(18).fill(null);
const NO_HOLES: HoleResult[] = new Array<HoleResult>(18).fill(null);
/** Ann, Ben, Ann, halved. */
const FOUR_HOLES: HoleResult[] = ["A", "B", "A", "H", ...new Array<HoleResult>(14).fill(null)];
const ANN_3_AND_2 = marginToHoles("A", "3&2", 18);
const ANN_2_AND_1 = marginToHoles("A", "2&1", 18);
const given = <T,>(card: readonly T[], hole: number, value: T): T[] => card.map((v, i) => (i === hole - 1 ? value : v));
/** Scores on the first holes, the rest blank. */
const firstHoles = (...scores: number[]): Score[] => NO_CARD.map((_, i) => scores[i] ?? null);

/* ── a phone ─────────────────────────────────────────────────────────── */

interface Sent<T> {
  cells: T[];
  /** What the save names as read (`cardToSend`). */
  heard: T[];
  page: string;
  press: number;
  /** Which press on each hole is the last. None from a page that was never told the club's number. */
  from?: SaveFrom;
  /** The same for a Final result: one press on the whole match, numbered as it is made. */
  whole?: SaveFrom;
}
interface Answer<T> {
  ok: boolean;
  club?: T[];
  /** Taken, but for these holes by number: a later press of the same page is in. */
  notIn?: number[];
  /** Of those, the holes where what stands is that page's own later stroke score: its screen says nothing of them. */
  own?: number[];
  /** The match's number after a stroke score, where the door says it. */
  matchNo?: number;
  /** The card's own number, and the holes a refusal is about, by number: what a page of today hears with its answer (`saveHeard`). */
  writeNo?: number;
  disputed?: number[];
}
type Door<T> = (sent: Sent<T>) => Promise<Answer<T>>;
let pages = 0;
/** The card as nobody has written it yet: every arena is put back to this before its row. */
const AS_DRAWN = { writeNo: 0 };
/** `order`: the club's number for the card as this page drew it, and the page itself where one page keeps two cards. */
function aPhone<T extends KeptCell | null>(holds: readonly T[], order?: { writeNo: number; page?: OpenPage }) {
  let screen = [...holds];
  let club: ClubCard<KeptCell> = clubHolds<KeptCell>(holds);
  let press = 0;
  pages += 1;
  const page = `zz-page-${pages}`;
  const presses = pressesOnACard<KeptCell>({ holes: holds.length, writeNo: order?.writeNo, same: Object.is, page: order?.page ?? openPage() });
  const sent = (): Sent<T> => {
    press += 1;
    const read = cardToSend<KeptCell>(screen, club).read;
    club = cardSent<KeptCell>(club, { sent: screen, read, n: press });
    return { cells: [...screen], heard: read as T[], page, press, from: presses.orderOf(screen), whole: presses.whole() };
  };
  return {
    sent,
    enter(hole: number, value: T) {
      screen = given(screen, hole, value);
      presses.pressed(hole - 1, value);
    },
    /** Asked which score is right, the person says the club's. That is no press on the hole. */
    usesTheirs(hole: number, value: T) {
      screen = given(screen, hole, value);
    },
    /** The club's number for this card, heard with another card's answer: a stroke score at Score entry comes back with its match's. */
    isTold(writeNo: number | undefined) {
      presses.answered(undefined, answeredAs(false, writeNo));
    },
    /** Clear, pressed on this phone: one press on the whole match. */
    clears: () => presses.whole(),
    wipe(blank: readonly T[]) {
      screen = [...blank];
    },
    /** The answer to the last save that left, heard. */
    hears(answer: Answer<T>) {
      if (!answer.ok) club = cardAnswered<KeptCell>(club, press, { is: "refused" });
      if (!answer.ok || !answer.club) return;
      club = cardAnswered<KeptCell>(club, press, { is: "taken", stored: answer.club });
      screen = [...answer.club];
    },
    /** Saved, and the club's answer heard. */
    async save(door: Door<T>): Promise<Answer<T>> {
      const answer = await door(sent());
      this.hears(answer);
      return answer;
    },
    /**
     * The same, with all a page of today hears (`useClubCard`): the club's number, and which holes it disputes. Its presses are then answered
     * for. `save` tells the presses nothing, so a page there stands on the number it was drawn with.
     */
    async saveHeard(door: Door<T>): Promise<Answer<T>> {
      const one = sent();
      const answer = await door(one);
      const { ok: taken, writeNo, disputed } = answer;
      const asRead = (hole: number) => (one.heard[hole] ?? null) === (answer.club?.[hole] ?? null);
      presses.answered(one.from, answeredAs(taken, writeNo, disputed?.map((hole) => hole - 1), asRead));
      this.hears(answer);
      return answer;
    },
    /** Saved and stored, and only the answer lost. */
    async unheard(door: Door<T>): Promise<Sent<T>> {
      const one = sent();
      expect((await door(one)).ok, "CONTROL: the club stored the save whose answer is lost").toBe(true);
      club = cardAnswered<KeptCell>(club, one.press, { is: "lost" });
      return one;
    },
  };
}

/* ── the club ────────────────────────────────────────────────────────── */

let organizationId = "";
interface Medal {
  eventId: string;
  stageId: string;
  ids: string[];
}
interface Arena {
  eventId: string;
  stageId: string;
  matchId: string;
  /** Who holds the phone, on side A. */
  me: string;
  /** Somebody on side B, with a phone of their own. */
  them: string;
  /** Each side's own id: a player's in singles, a team's otherwise. */
  sideA: string;
  sideB: string;
  kind: "singles" | "one ball" | "own balls";
}
let medal: Medal;
let singles: Arena;
let oneBall: Arena;
let ownBalls: Arena;

const email = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const staffOf = (eventId: string) => {
  signedIn = { eventId, email: email("desk"), viewRole: "admin", name: `${TAG} desk`, role: "admin" };
};
const phoneOf = (where: { eventId: string; stageId: string }, playerId: string) => {
  code = { eventId: where.eventId, stageId: where.stageId, playerId, playerName: "Ann", roundLabel: "Round 1" };
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
async function aTournament(name: string) {
  const event = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${name}`, status: "live", launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      format: "stroke", dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${name}-${process.pid}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email: email("desk"), name: `${TAG} desk`, role: "admin" } });
  const group = await prisma.group.create({ data: { eventId: event.id, name: "Flight 1", position: 0 } });
  const ids: string[] = [];
  for (const [i, who] of ["ann", "ben", "cal", "dee"].entries()) {
    ids.push((await prisma.player.create({ data: { eventId: event.id, groupId: group.id, name: `${TAG} ${who}`, email: email(who), handicap: 0, seed: i + 1, status: "confirmed" } })).id);
  }
  return { eventId: event.id, groupId: group.id, ids };
}
async function aSideMatch(name: string, format: "Foursomes" | "Four-Ball", kind: Arena["kind"]): Promise<Arena> {
  const { eventId, groupId, ids } = await aTournament(name);
  const stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Team Session", format, holes: 18, scoringBasis: "gross", lineupPublished: true } })).id;
  const carrier = await prisma.group.create({ data: { eventId, name: format, position: 1, stageId, isCarrier: true } });
  const side = async (title: string, members: string[]) =>
    (await prisma.team.create({ data: { eventId, stageId, name: `${TAG} ${title}`, clubGroupId: groupId, members: { create: members.map((playerId, position) => ({ playerId, position })) } } })).id;
  const sideA = await side("blues", [ids[0], ids[2]]);
  const sideB = await side("whites", [ids[1], ids[3]]);
  const match = await prisma.match.create({
    data: { eventId, stageId, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: sideA, teamBId: sideB, holes: JSON.stringify(NO_HOLES) },
  });
  return { eventId, stageId, matchId: match.id, me: ids[0], them: ids[1], sideA, sideB, kind };
}

parkedRows("a-late-save-on-real-rows.audit.test.ts");
beforeAll(async () => {
  await cleanup();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  const day = await aTournament("medal");
  const round = await prisma.stage.create({
    data: { eventId: day.eventId, position: 0, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "stableford", holes: 18 },
  });
  medal = { eventId: day.eventId, stageId: round.id, ids: day.ids };

  const pair = await aTournament("singles");
  const stageId = (await prisma.stage.create({ data: { eventId: pair.eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross" } })).id;
  const match = await prisma.match.create({
    data: { eventId: pair.eventId, stageId, groupId: pair.groupId, round: 1, playerAId: pair.ids[0], playerBId: pair.ids[1], holes: JSON.stringify(NO_HOLES) },
  });
  singles = { eventId: pair.eventId, stageId, matchId: match.id, me: pair.ids[0], them: pair.ids[1], sideA: pair.ids[0], sideB: pair.ids[1], kind: "singles" };
  oneBall = await aSideMatch("foursomes", "Foursomes", "one ball");
  ownBalls = await aSideMatch("four-ball", "Four-Ball", "own balls");
}, 120_000);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});
beforeEach(() => {
  at.worksThatFail = 0;
  at.landsBeforeTheWork = null;
});

/* ── the medal's doors and rows ──────────────────────────────────────── */

const ann = () => medal.ids[0];
/** The round-code stroke card: Ann's own. */
const annsCard: Door<Score> = async (sent) => {
  phoneOf(medal, ann());
  const res = await play.savePlayCard(sent.cells, { read: sent.heard, from: sent.from });
  return { ok: res.ok, club: res.card };
};
/** The same door, with the card's number and the holes in dispute in its answer. */
const annsCardNumbered: Door<Score> = async (sent) => {
  phoneOf(medal, ann());
  const res = await play.savePlayCard(sent.cells, { read: sent.heard, from: sent.from });
  return { ok: res.ok, club: res.card, writeNo: res.writeNo, disputed: res.disputed };
};
const rowOf = (playerId: string) => prisma.scorecard.findUnique({ where: { stageId_playerId: { stageId: medal.stageId, playerId } } });
const cardOf = async (playerId: string): Promise<Score[]> => {
  const row = await rowOf(playerId);
  const strokes = row ? (JSON.parse(row.strokes) as Score[]) : [];
  return NO_CARD.map((_, i) => strokes[i] ?? null);
};
/** The desk gives Ann another card, having read the one the club holds. */
async function deskGives(card: Score[]) {
  staffOf(medal.eventId);
  const res = await desk.saveScorecard(medal.stageId, ann(), card, undefined, await cardOf(ann()));
  expect(res.ok, "CONTROL: the desk's own save went in").toBe(true);
}
/** The medal as it stands: each player's card, or none. */
async function holding(cards: Array<Score[] | null>) {
  await prisma.event.update({ where: { id: medal.eventId }, data: { status: "live", completedAt: null } });
  await prisma.scorecard.deleteMany({ where: { eventId: medal.eventId } });
  await prisma.prize.deleteMany({ where: { eventId: medal.eventId } });
  await prisma.stage.update({ where: { id: medal.stageId }, data: { cleared: "" } });
  for (const [i, card] of cards.entries()) {
    if (card) await prisma.scorecard.create({ data: { eventId: medal.eventId, stageId: medal.stageId, playerId: medal.ids[i], strokes: JSON.stringify(card) } });
  }
}

/* ── a match's doors and rows ────────────────────────────────────────── */

type Winner = "A" | "B" | "H";
type Nines = { front?: unknown; back?: unknown } | null;
type ResultDoor = (arena: Arena, winner: Winner, margin: string, nines?: Nines) => Door<HoleResult>;
const tap = (arena: Arena, who = arena.me): Door<HoleResult> => async (sent) => {
  phoneOf(arena, who);
  const res = await play.savePlayMatchHoles(arena.matchId, sent.cells, { readHoles: sent.heard, from: sent.from });
  return { ok: res.ok, club: res.holes, notIn: res.notIn, own: res.own };
};
const strokeCard = (arena: Arena, who = arena.me): Door<Score> => async (sent) => {
  phoneOf(arena, who);
  const res = await play.savePlayMatchCard(arena.matchId, sent.cells, { read: sent.heard, from: sent.from });
  return { ok: res.ok, club: res.card };
};
const codeResult: ResultDoor = (arena, winner, margin, nines = null) => async (sent) => {
  phoneOf(arena, arena.me);
  return { ok: (await play.savePlayMatchResult(arena.matchId, winner, margin, { readHoles: sent.heard, from: sent.whole }, nines)).ok };
};
/** The same result from a signed-in player's own page. */
const appResult: ResultDoor = (arena, winner, margin, nines = null) => async (sent) => {
  signedIn = { eventId: arena.eventId, email: email("ann"), viewRole: "player", name: "Ann", role: "player" };
  return { ok: (await desk.keepMyMatchResult(arena.matchId, winner, margin, nines, [sent.heard], undefined, undefined, undefined, undefined, sent.whole)).ok };
};

/** The match as it stands, with each side's card where there is one. In a four-ball the partners have none. */
async function standing(arena: Arena, holes: HoleResult[], cards?: { mine: Score[]; theirs: Score[] }) {
  await prisma.prize.deleteMany({ where: { eventId: arena.eventId } });
  await prisma.matchScorecard.deleteMany({ where: { matchId: arena.matchId } });
  await prisma.teamScorecard.deleteMany({ where: { matchId: arena.matchId } });
  await prisma.stage.update({ where: { id: arena.stageId }, data: { cleared: "" } });
  await prisma.match.update({
    where: { id: arena.matchId },
    data: { holes: JSON.stringify(holes), resultOnly: "", under: "", forfeitedBy: "", attestedBy: "[]", scoreStatus: "pending", confirmedById: null, confirmedBy: "", enteredBy: "", enteredById: "", scoredAt: null, writeNo: 0, sends: "" },
  });
  if (!cards) return;
  for (const slot of ["A", "B"]) {
    const strokes = JSON.stringify(slot === "A" ? cards.mine : cards.theirs);
    if (arena.kind === "singles") {
      await prisma.matchScorecard.create({ data: { eventId: arena.eventId, matchId: arena.matchId, slot, strokes } });
    } else {
      const teamId = slot === "A" ? arena.sideA : arena.sideB;
      const first = await prisma.teamMember.findFirstOrThrow({ where: { teamId }, orderBy: { position: "asc" } });
      await prisma.teamScorecard.create({
        data: { eventId: arena.eventId, stageId: arena.stageId, matchId: arena.matchId, teamId, playerId: arena.kind === "one ball" ? "" : first.playerId, strokes },
      });
    }
  }
}
const matchRow = (arena: Arena) => prisma.match.findUniqueOrThrow({ where: { id: arena.matchId } });
const holesOf = async (arena: Arena) => JSON.parse((await matchRow(arena)).holes) as HoleResult[];
async function myCard(arena: Arena): Promise<Score[]> {
  const row =
    arena.kind === "singles"
      ? await prisma.matchScorecard.findFirst({ where: { matchId: arena.matchId, slot: "A" } })
      : await prisma.teamScorecard.findFirst({ where: { matchId: arena.matchId, teamId: arena.sideA } });
  return row ? (JSON.parse(row.strokes) as Score[]) : NO_CARD;
}
/** Side B's stroke card in a singles match. */
async function theirCard(arena: Arena): Promise<Score[]> {
  const row = await prisma.matchScorecard.findFirst({ where: { matchId: arena.matchId, slot: "B" } });
  return row ? (JSON.parse(row.strokes) as Score[]) : NO_CARD;
}
/** Score entry's three doors. One page there keeps the holes, both sides' strokes and the Final result, all in one count of presses. */
const deskHoles = (arena: Arena): Door<HoleResult> => async (sent) => {
  staffOf(arena.eventId);
  const res = await desk.saveMatchHoles(arena.matchId, sent.cells, [sent.heard], undefined, undefined, undefined, sent.from);
  return res.ok ? { ok: true, notIn: res.notIn } : { ok: false };
};
const deskCard = (arena: Arena, slot: "A" | "B" = "A"): Door<Score> => async (sent) => {
  staffOf(arena.eventId);
  const res = await desk.saveMatchScorecard(arena.matchId, slot, sent.cells, sent.heard, undefined, [await holesOf(arena)], undefined, undefined, sent.from);
  return res.ok ? { ok: true, club: res.card, matchNo: res.match?.writeNo } : { ok: false };
};
const deskResult: ResultDoor = (arena, winner, margin, nines = null) => async (sent) => {
  staffOf(arena.eventId);
  return { ok: (await desk.applyMatchResult(arena.matchId, winner, margin, nines, [sent.heard], undefined, undefined, undefined, sent.whole)).ok };
};

/** A page opened now: it draws the match, and its number, as the club has them. */
async function openedNow(arena: Arena) {
  const { holes, writeNo } = await matchRow(arena);
  return aPhone<HoleResult>(JSON.parse(holes) as HoleResult[], { writeNo });
}
/** A stroke score is saved, and `other` happens whole once the score is stored and before the match is worked from it. */
async function beforeTheWork(save: () => Promise<Answer<Score>>, other: () => Promise<void>): Promise<Answer<Score>> {
  let landed = 0;
  at.landsBeforeTheWork = async () => {
    await other();
    landed += 1;
  };
  const answer = await save();
  expect(landed, "CONTROL: it happened between the score and the match worked from it").toBe(1);
  return answer;
}
/** The match is cleared by a screen that shows it as it stands: a Clear names what it takes off. `from`: whose press it is, where it is a phone's here. */
async function cleared(arena: Arena, from?: SaveFrom) {
  staffOf(arena.eventId);
  if ((await prisma.teamScorecard.count({ where: { matchId: arena.matchId } })) > 0) {
    // Between sides, once a card is in, that is the organizer's Clear scores: set-up, so back to draft for the press (as case 23c).
    await prisma.event.update({ where: { id: arena.eventId }, data: { status: "draft", launchedAt: null } });
    const wiped = await clearAsShown(arena.stageId);
    await prisma.event.update({ where: { id: arena.eventId }, data: { status: "live", launchedAt: new Date() } });
    expect(wiped, "CONTROL: the round was cleared").toMatchObject({ ok: true });
  } else {
    const cardsOn = async (slot: "A" | "B") => (await prisma.matchScorecard.findMany({ where: { matchId: arena.matchId, slot } })).map((c) => JSON.parse(c.strokes) as Score[]);
    const shown = { A: await cardsOn("A"), B: await cardsOn("B") };
    expect(await desk.clearMatch(arena.matchId, undefined, [await holesOf(arena)], "", shown, undefined, from), "CONTROL: the match was cleared").toMatchObject({ ok: true });
  }
  expect(await holesOf(arena), "CONTROL: nothing is left on it").toEqual(NO_HOLES);
}
async function aPrizeFor(eventId: string, winnerId: string) {
  return (await prisma.prize.create({ data: { eventId, category: "Winner", winnerId } })).id;
}
const winnerOf = async (prizeId: string) => (await prisma.prize.findUniqueOrThrow({ where: { id: prizeId } })).winnerId;

/** A match of one player a side, and one of two a side. The arenas are made in `beforeAll`, so each is asked for. */
const SINGLES_AND_SIDES: Array<[string, () => Arena]> = [
  ["singles", () => singles],
  ["sides", () => oneBall],
];
const EVERY_KIND: Array<[string, () => Arena]> = [
  ["singles", () => singles],
  ["a side's one ball", () => oneBall],
  ["a side's own balls", () => ownBalls],
];

/* ── 5.1: one phone and its own saves ────────────────────────────────── */

describe("one phone and its own saves", () => {
  it("case 7 (Part 1) RED: four cards saved at once, one refused and one answer lost; pressed twice, each is the last typed", async () => {
    await holding([FOURS, FOURS, FOURS, FOURS]);
    const cards = medal.ids.map(() => aPhone<Score>(FOURS));
    const together = async (): Promise<Array<Answer<Score>>> => {
      const sent = cards.map((c) => c.sent());
      staffOf(medal.eventId);
      const answers = await desk.saveScorecards(
        medal.stageId,
        sent.map((s, i) => ({ playerId: medal.ids[i], strokes: s.cells, read: s.heard })),
      );
      return medal.ids.map((id) => {
        const a = answers.find((x) => x.playerId === id);
        return { ok: a?.ok === true, club: a?.stored };
      });
    };
    for (const c of cards) c.enter(1, 5);
    // Another phone's 6 on Ben's first hole, since this screen was opened.
    await prisma.scorecard.updateMany({ where: { stageId: medal.stageId, playerId: medal.ids[1] }, data: { strokes: JSON.stringify(given<Score>(FOURS, 1, 6)) } });
    const first = await together();
    expect(first.map((a) => a.ok), "CONTROL: only Ben's is refused").toEqual([true, false, true, true]);
    // Ann's and Dee's answers are heard. Cal's is lost.
    cards[0].hears(first[0]);
    cards[3].hears(first[3]);
    cards[2].enter(1, 4);
    cards[3].enter(1, 3);
    const [once, again] = await Promise.all([together(), together()]);
    const onHoleOne: Score[] = [];
    for (const id of medal.ids) onHoleOne.push((await cardOf(id))[0]);
    expect(onHoleOne).toEqual([5, 6, 4, 3]);
    expect([once[1].ok, again[1].ok], "Ben's is asked about, both times").toEqual([false, false]);
  });

  describe("no card yet, a 5 sent and then taken off", () => {
    const whatIsSaid = async () => {
      const players = await prisma.player.findMany({ where: { eventId: medal.eventId }, select: { id: true, name: true } });
      const rows = await prisma.scorecard.findMany({ where: { stageId: medal.stageId } });
      const lists = cardsReturned(players, rows, new Set<string>());
      const state = await loadEventState(medal.eventId);
      if (!state) throw new Error("CONTROL: the board was not read");
      return {
        card: await cardOf(ann()),
        aCardIsIn: await roundHasReturnedCard(medal.eventId, medal.stageId),
        begun: lists.notReturned.filter((l) => l.state !== "none").length + lists.returned.length,
        onTheBoard: state.strokeStandings.filter((s) => s.thru > 0).length,
      };
    };
    const itIsApproved = async () => {
      staffOf(medal.eventId);
      return desk.approveScorecard(medal.stageId, ann(), await cardAsShown(prisma, medal.stageId, ann())).then(
        (a) => a.ok,
        () => false,
      );
    };
    const NOBODY = { card: NO_CARD, aCardIsIn: false, begun: 0, onTheBoard: 0 };
    const theFiveArrivesLast = async () => {
      await holding([null, null, null, null]);
      const phone = aPhone<Score>(NO_CARD, AS_DRAWN);
      phone.enter(1, 5);
      const five = phone.sent();
      phone.enter(1, null);
      expect((await annsCard(phone.sent())).ok).toBe(true);
      await annsCard(five);
    };
    const bothAreHeard = async () => {
      await holding([null, null, null, null]);
      const phone = aPhone<Score>(NO_CARD, AS_DRAWN);
      phone.enter(1, 5);
      expect((await phone.save(annsCard)).ok).toBe(true);
      phone.enter(1, null);
      expect((await phone.save(annsCard)).ok).toBe(true);
    };
    /** The card and what is counted of it. Approve is asked in the two rows after these, which wait for a cure of their own. */
    it.each<[string, () => Promise<void>]>([
      ["the 5 arrives last", theFiveArrivesLast],
      ["the 5 heard, then taken off and heard", bothAreHeard],
    ])("case 14, the card (Part 2): %s: blank, and the board and the count say nobody has returned one", async (_what, happens) => {
      await happens();
      expect(await whatIsSaid()).toEqual(NOBODY);
    });

    it("case 14 (Part 2) NEW: the 5 arrives last: blank, and the board, the count and Approve say nobody has returned one", async () => {
      await theFiveArrivesLast();
      expect({ ...(await whatIsSaid()), approved: await itIsApproved() }).toEqual({ ...NOBODY, approved: false });
    });
    it("case 14 (Part 2) NEW: the 5 heard, then taken off and heard: the same is said", async () => {
      await bothAreHeard();
      expect({ ...(await whatIsSaid()), approved: await itIsApproved() }).toEqual({ ...NOBODY, approved: false });
    });
  });

  describe("a hole holed, then picked up, and the other way round", () => {
    /** One page's first and second press on hole 1, made while it had heard nothing since it was drawn. */
    const press = (no: 1 | 2): SaveFrom => ({ p: "zzonephonefifteen", seen: 0, n: [no] });
    /** Ann's card with what she said of hole 1. The screen heard a 4, with nothing said of it. */
    const says = async (figure: number, pickedUp: boolean, no: 1 | 2) => {
      phoneOf(medal, ann());
      return play.savePlayCard(given<Score>(FOURS, 1, figure), {
        read: FOURS,
        pickUps: NO_CARD.map((_, i) => (i === 0 ? pickedUp : null)),
        readPickUps: NO_CARD.map(() => null),
        from: press(no),
      });
    };
    const holeOne = async () => {
      const row = await prisma.scorecard.findFirstOrThrow({ where: { stageId: medal.stageId, playerId: ann() } });
      const marks = JSON.parse(row.pickUpMarks ?? "[]") as Array<boolean | null>;
      return { figure: (JSON.parse(row.strokes) as Score[])[0], pickedUp: marks[0] === true };
    };
    it.each<[string, boolean, boolean]>([
      ["a 5 holed, its answer lost, then a 5 picked up", false, true],
      ["a 5 picked up, its answer lost, then a 5 holed", true, false],
    ])("case 15 (Part 2) RED: %s", async (_what, first, last) => {
      await holding([FOURS, null, null, null]);
      expect((await says(5, first, 1)).ok).toBe(true);
      expect(await holeOne(), "CONTROL: the first one is stored").toEqual({ figure: 5, pickedUp: first });
      const answer = await says(5, last, 2);
      expect({ asked: !answer.ok, ...(await holeOne()) }).toEqual({ asked: false, figure: 5, pickedUp: last });
    });
    it.each<[string, number | "P", number | "P"]>([
      ["a 5 holed, its answer lost, then picked up", 5, "P"],
      ["picked up, its answer lost, then a 5 holed", "P", 5],
    ])("case 15 (Part 2) RED: a side's own ball: %s", async (_what, first, last) => {
      await standing(ownBalls, NO_HOLES, { mine: FOURS, theirs: FOURS });
      const ball = async (cell: number | "P", no: 1 | 2) => {
        phoneOf(ownBalls, ownBalls.me);
        return play.savePlayMatchCard(ownBalls.matchId, FOURS.map((v, i) => (i === 0 ? cell : v)), { read: FOURS, from: press(no) });
      };
      const stored = async () => {
        const row = await prisma.teamScorecard.findFirstOrThrow({ where: { matchId: ownBalls.matchId, teamId: ownBalls.sideA } });
        if ((JSON.parse(row.pickedUp) as boolean[])[0] === true) return "P";
        return (JSON.parse(row.strokes) as Score[])[0];
      };
      expect((await ball(first, 1)).ok).toBe(true);
      expect(await stored(), "CONTROL: the first one is stored").toBe(first);
      const answer = await ball(last, 2);
      expect({ asked: !answer.ok, hole: await stored() }).toEqual({ asked: false, hole: last });
    });
  });

  it("case 61 (Part 2) RED: two stroke cards: a 5 unheard and the match worked from it, then 4", async () => {
    // Ben's 4 on hole 1 halves Ann's 4 and wins against her 5.
    await standing(singles, given<HoleResult>(NO_HOLES, 1, "H"), { mine: firstHoles(4), theirs: firstHoles(4) });
    const phone = aPhone<Score>(firstHoles(4));
    phone.enter(1, 5);
    await phone.unheard(strokeCard(singles));
    expect((await holesOf(singles))[0], "CONTROL: the match is worked from the 5").toBe("B");
    phone.enter(1, 4);
    const answer = await phone.save(strokeCard(singles));
    expect({ asked: !answer.ok, card: (await myCard(singles))[0], match: (await holesOf(singles))[0] }).toEqual({ asked: false, card: 4, match: "H" });
  });

  describe("Clear pressed here, its answer lost, then a hole", () => {
    /** The desk's own phone keeping the match by tapping. */
    const deskTaps: Door<HoleResult> = async (sent) => {
      staffOf(singles.eventId);
      const res = await desk.keepMyMatchHoles(singles.matchId, sent.cells, sent.heard, undefined, undefined, sent.from);
      return { ok: res.ok, club: res.holes };
    };
    it("case 63 (Part 2) NEW: hole 1 given to Ben: his, the rest blank, and not asked", async () => {
      await standing(singles, FOUR_HOLES);
      const phone = aPhone<HoleResult>(FOUR_HOLES, AS_DRAWN);
      await cleared(singles, phone.clears());
      phone.wipe(NO_HOLES);
      phone.enter(1, "B");
      const answer = await phone.save(deskTaps);
      expect({ asked: !answer.ok, holes: await holesOf(singles) }).toEqual({ asked: false, holes: given<HoleResult>(NO_HOLES, 1, "B") });
    });
    it("case 63's twin (Part 2) NEW: another phone halved hole 1 in between: asked", async () => {
      await standing(singles, FOUR_HOLES);
      const phone = aPhone<HoleResult>(FOUR_HOLES);
      await cleared(singles);
      const there = aPhone<HoleResult>(NO_HOLES);
      there.enter(1, "H");
      expect((await there.save(tap(singles))).ok).toBe(true);
      phone.wipe(NO_HOLES);
      phone.enter(1, "B");
      const answer = await phone.save(deskTaps);
      expect({ asked: !answer.ok, holes: await holesOf(singles) }).toEqual({ asked: true, holes: given<HoleResult>(NO_HOLES, 1, "H") });
    });
  });
});

/* ── 5.2: two phones, results and Clears ─────────────────────────────── */

describe.each(SINGLES_AND_SIDES)("the last thing entered stands: %s", (_kind, arena) => {
  it("case 19a (Part 2) STAY: a tap held up, then a result: the tap arrives and the result stands", async () => {
    await standing(arena(), FOUR_HOLES);
    const phone = aPhone<HoleResult>(FOUR_HOLES, AS_DRAWN);
    phone.enter(1, "B");
    const late = phone.sent();
    expect((await codeResult(arena(), "A", "3&2")(phone.sent())).ok).toBe(true);
    expect(await holesOf(arena()), "CONTROL: the result is in").toEqual(ANN_3_AND_2);
    await tap(arena())(late);
    expect(await holesOf(arena())).toEqual(ANN_3_AND_2);
  });
  it("case 19a with a Clear (Part 2) RED: the result cleared by another phone, then the tap arrives: still clear", async () => {
    await standing(arena(), NO_HOLES);
    const phone = aPhone<HoleResult>(NO_HOLES, AS_DRAWN);
    phone.enter(5, "A");
    const late = phone.sent();
    expect((await codeResult(arena(), "A", "3&2")(phone.sent())).ok).toBe(true);
    await cleared(arena());
    await tap(arena())(late);
    expect(await holesOf(arena())).toEqual(NO_HOLES);
  });
  it("case 19b (Part 2) STAY: a result held up, then a hole: the result arrives and the hole stands", async () => {
    await standing(arena(), FOUR_HOLES);
    const phone = aPhone<HoleResult>(FOUR_HOLES, AS_DRAWN);
    const late = phone.sent();
    phone.enter(5, "A");
    expect((await phone.save(tap(arena()))).ok).toBe(true);
    await codeResult(arena(), "A", "3&2")(late);
    expect(await holesOf(arena())).toEqual(given<HoleResult>(FOUR_HOLES, 5, "A"));
  });
  it("case 19b with a Clear (Part 2) RED: the hole cleared by another phone, then the result arrives: still clear", async () => {
    await standing(arena(), NO_HOLES);
    const phone = aPhone<HoleResult>(NO_HOLES, AS_DRAWN);
    const late = phone.sent();
    phone.enter(5, "A");
    expect((await phone.save(tap(arena()))).ok).toBe(true);
    await cleared(arena());
    await codeResult(arena(), "A", "3&2")(late);
    expect(await holesOf(arena())).toEqual(NO_HOLES);
  });
  it("case 19c (Part 2) RED: a tap held up, then a stroke score on the same hole: the tap arrives and the score stands", async () => {
    // Ann 4 4 4 4 against 5 3 5 4: Ann, Ben, Ann, halved.
    await standing(arena(), FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4) });
    const onePage = { ...AS_DRAWN, page: openPage() };
    const taps = aPhone<HoleResult>(FOUR_HOLES, onePage);
    taps.enter(1, "B");
    const late = taps.sent();
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), onePage);
    strokes.enter(1, 3);
    expect((await strokes.save(strokeCard(arena()))).ok).toBe(true);
    expect(await holesOf(arena()), "CONTROL: a 3 against a 5 is Ann's hole").toEqual(FOUR_HOLES);
    const { notIn } = await tap(arena())(late);
    expect({ holes: await holesOf(arena()), card: (await myCard(arena()))[0], notIn }, "her older tap gave the hole to Ben over her own later score, and she was not told").toEqual({ holes: FOUR_HOLES, card: 3, notIn: [1] });
  });
  // The card's presses are laid beside the match to judge a tap and are never stored on it: stored, the page's own later score is no
  // longer told from the match's, and a person whose own score stands is told somebody else changed it.
  it("CONTROL case 19c, and a tap on hole 7 in between: the tap held up is still named as under the page's own later score", async () => {
    await standing(arena(), FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4) });
    const onePage = { ...AS_DRAWN, page: openPage() };
    const taps = aPhone<HoleResult>(FOUR_HOLES, onePage);
    taps.enter(1, "B");
    const late = taps.sent();
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), onePage);
    strokes.enter(1, 3);
    expect((await strokes.save(strokeCard(arena()))).ok).toBe(true);
    taps.enter(7, "A");
    expect((await tap(arena())(taps.sent())).ok, "CONTROL: hole 7 is in").toBe(true);
    const { notIn, own } = await tap(arena())(late);
    expect({ holes: await holesOf(arena()), card: (await myCard(arena()))[0], notIn, own }).toEqual({ holes: given<HoleResult>(FOUR_HOLES, 7, "A"), card: 3, notIn: [1], own: [1] });
  });
  it("case 19c with a Clear (Part 2) RED: the score cleared by another phone, then the tap arrives: still clear", async () => {
    await standing(arena(), NO_HOLES, { mine: NO_CARD, theirs: firstHoles(5) });
    const onePage = { ...AS_DRAWN, page: openPage() };
    const taps = aPhone<HoleResult>(NO_HOLES, onePage);
    taps.enter(1, "B");
    const late = taps.sent();
    const strokes = aPhone<Score>(NO_CARD, onePage);
    strokes.enter(1, 4);
    expect((await strokes.save(strokeCard(arena()))).ok).toBe(true);
    await cleared(arena());
    await tap(arena())(late);
    expect(await holesOf(arena())).toEqual(NO_HOLES);
  });
  it("case 34 (Part 2) STAY: hole 5 tapped and never arrived, then a stroke score on it; the tap is sent again: the score stands", async () => {
    await standing(arena(), FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4, 4) });
    const onePage = { ...AS_DRAWN, page: openPage() };
    const taps = aPhone<HoleResult>(FOUR_HOLES, onePage);
    taps.enter(5, "A");
    const late = taps.sent();
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), onePage);
    strokes.enter(5, 5);
    expect((await strokes.save(strokeCard(arena()))).ok).toBe(true);
    await tap(arena())(late);
    expect(await holesOf(arena())).toEqual(given<HoleResult>(FOUR_HOLES, 5, "B"));
  });
  it("case 34 with a Clear (Part 2) RED: the score cleared by another phone, then the tap is sent again: still clear", async () => {
    await standing(arena(), FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4, 4) });
    const onePage = { ...AS_DRAWN, page: openPage() };
    const taps = aPhone<HoleResult>(FOUR_HOLES, onePage);
    taps.enter(5, "A");
    const late = taps.sent();
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), onePage);
    strokes.enter(5, 5);
    expect((await strokes.save(strokeCard(arena()))).ok).toBe(true);
    await cleared(arena());
    await tap(arena())(late);
    expect(await holesOf(arena())).toEqual(NO_HOLES);
  });

  /* A stroke score moves a hole of the match, and says so on it: what another phone read before that is asked about. */
  it("a stroke score and another phone (Part 2) RED: their tap on the hole is held up and arrives after the score: they are asked, and the score stands", async () => {
    await standing(arena(), FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4) });
    const there = aPhone<HoleResult>(FOUR_HOLES, AS_DRAWN);
    there.enter(1, "B");
    const late = there.sent();
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), AS_DRAWN);
    strokes.enter(1, 3);
    expect((await strokes.save(strokeCard(arena()))).ok).toBe(true);
    const answer = await tap(arena(), arena().them)(late);
    expect({ asked: !answer.ok, holes: await holesOf(arena()), card: (await myCard(arena()))[0] }, "their tap from before the score took the hole off Ann, and nobody was asked").toEqual({ asked: true, holes: FOUR_HOLES, card: 3 });
  });
  it("a stroke score and another phone (Part 2) RED: their tap lands once the score is stored and before the match is worked from it: they are asked, and the score stands", async () => {
    await standing(arena(), FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4) });
    const there = aPhone<HoleResult>(FOUR_HOLES, AS_DRAWN);
    there.enter(1, "B");
    const late = there.sent();
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), AS_DRAWN);
    strokes.enter(1, 3);
    const asked: boolean[] = [];
    const saved = await beforeTheWork(
      () => strokes.save(strokeCard(arena())),
      async () => {
        asked.push(!(await tap(arena(), arena().them)(late)).ok);
        phoneOf(arena(), arena().me);
      },
    );
    expect({ asked, taken: saved.ok, holes: await holesOf(arena()), card: (await myCard(arena()))[0] }, "their tap was taken over a score the club already had").toEqual({ asked: [true], taken: true, holes: FOUR_HOLES, card: 3 });
  });
  it("CONTROL: a tap on hole 7 held up, then a stroke score on hole 5 of the same page: both are in, and nobody is asked", async () => {
    await standing(arena(), FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4, 4) });
    const onePage = { ...AS_DRAWN, page: openPage() };
    const taps = aPhone<HoleResult>(FOUR_HOLES, onePage);
    taps.enter(7, "A");
    const late = taps.sent();
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), onePage);
    strokes.enter(5, 5);
    expect((await strokes.save(strokeCard(arena()))).ok).toBe(true);
    const answer = await tap(arena())(late);
    expect({ asked: !answer.ok, holes: await holesOf(arena()) }).toEqual({ asked: false, holes: given<HoleResult>(given<HoleResult>(FOUR_HOLES, 5, "B"), 7, "A") });
  });
  it("CONTROL: another phone, opened after a stroke score, taps the hole once the same card has reached the club again: written, and nobody is asked", async () => {
    await standing(arena(), FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4) });
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), AS_DRAWN);
    strokes.enter(1, 3);
    const three = await strokes.unheard(strokeCard(arena()));
    const there = await openedNow(arena());
    expect((await strokeCard(arena())(three)).ok, "CONTROL: the same card again").toBe(true);
    there.enter(1, "B");
    const answer = await there.save(tap(arena(), arena().them));
    expect({ asked: !answer.ok, holes: await holesOf(arena()) }).toEqual({ asked: false, holes: given<HoleResult>(FOUR_HOLES, 1, "B") });
  });
  it("CONTROL: another phone, opened after a stroke score, taps the hole: written, and nobody is asked", async () => {
    await standing(arena(), FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4) });
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), AS_DRAWN);
    strokes.enter(1, 3);
    expect((await strokes.save(strokeCard(arena()))).ok).toBe(true);
    const there = await openedNow(arena());
    there.enter(1, "B");
    const answer = await there.save(tap(arena(), arena().them));
    expect({ asked: !answer.ok, holes: await holesOf(arena()) }).toEqual({ asked: false, holes: given<HoleResult>(FOUR_HOLES, 1, "B") });
  });
  it("CONTROL: another phone, opened once a stroke score is stored and before the match is worked from it, taps the hole: written, and nobody is asked", async () => {
    await standing(arena(), FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4) });
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), AS_DRAWN);
    // A score before it, so the match says already that its holes are the cards', and the next one has nothing else to write on it.
    strokes.enter(3, 3);
    expect((await strokes.save(strokeCard(arena()))).ok).toBe(true);
    strokes.enter(1, 3);
    const opened: Array<Awaited<ReturnType<typeof openedNow>>> = [];
    const saved = await beforeTheWork(
      () => strokes.save(strokeCard(arena())),
      async () => {
        opened.push(await openedNow(arena()));
      },
    );
    expect(saved.ok).toBe(true);
    const [there] = opened;
    there.enter(1, "B");
    const answer = await there.save(tap(arena(), arena().them));
    expect({ asked: !answer.ok, holes: await holesOf(arena()) }).toEqual({ asked: false, holes: given<HoleResult>(FOUR_HOLES, 1, "B") });
  });
});

describe("one page of Score entry keeps a match by holes and by strokes", () => {
  const FOUR_CARDS = { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4) };
  const onePage = () => ({ ...AS_DRAWN, page: openPage() });

  it("case 19c at Score entry (Part 2) RED: a tap held up, then a stroke score on the same hole: the tap arrives and the score stands", async () => {
    await standing(singles, FOUR_HOLES, FOUR_CARDS);
    const page = onePage();
    const taps = aPhone<HoleResult>(FOUR_HOLES, page);
    taps.enter(1, "B");
    const late = taps.sent();
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), page);
    strokes.enter(1, 3);
    expect((await strokes.save(deskCard(singles))).ok).toBe(true);
    expect(await holesOf(singles), "CONTROL: a 3 against a 5 is Ann's hole").toEqual(FOUR_HOLES);
    const { notIn } = await deskHoles(singles)(late);
    expect({ holes: await holesOf(singles), card: (await myCard(singles))[0], notIn }, "the older tap gave the hole to Ben over the later score, and the scorer was not told").toEqual({ holes: FOUR_HOLES, card: 3, notIn: [1] });
  });
  it("CONTROL: a stroke score, its answer heard, then a tap on that hole: the tap is written, and nobody is asked", async () => {
    await standing(singles, FOUR_HOLES, FOUR_CARDS);
    const page = onePage();
    const taps = aPhone<HoleResult>(FOUR_HOLES, page);
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), page);
    strokes.enter(1, 3);
    const saved = await strokes.save(deskCard(singles));
    expect(saved.ok).toBe(true);
    expect(saved.matchNo, "CONTROL: the match's number comes back with the score").toBe((await matchRow(singles)).writeNo);
    taps.isTold(saved.matchNo);
    taps.enter(1, "B");
    const answer = await taps.save(deskHoles(singles));
    expect({ asked: !answer.ok, notIn: answer.notIn, holes: await holesOf(singles) }).toEqual({ asked: false, notIn: undefined, holes: given<HoleResult>(FOUR_HOLES, 1, "B") });
  });
  it("CONTROL: Ben's first score is held up behind Ann's on the same hole, and a tap on another: his arrives last and is in", async () => {
    await standing(singles, NO_HOLES);
    const page = onePage();
    const bens = aPhone<Score>(NO_CARD, page);
    bens.enter(1, 5);
    const late = bens.sent();
    const anns = aPhone<Score>(NO_CARD, page);
    anns.enter(1, 4);
    expect((await anns.save(deskCard(singles))).ok).toBe(true);
    const taps = aPhone<HoleResult>(NO_HOLES, page);
    taps.enter(7, "A");
    expect((await taps.save(deskHoles(singles))).ok).toBe(true);
    const answer = await deskCard(singles, "B")(late);
    expect({ asked: !answer.ok, card: (await theirCard(singles))[0] }, "Ben's score was taken for an older press of Ann's").toEqual({ asked: false, card: 5 });
  });
  it("CONTROL: the whole of Ann's card, then the first score of Ben's: it is in, and nobody is asked", async () => {
    await standing(singles, NO_HOLES);
    const page = onePage();
    const [anns, bens] = [aPhone<Score>(NO_CARD, page), aPhone<Score>(NO_CARD, page)];
    for (let hole = 1; hole <= 18; hole += 1) anns.enter(hole, 4);
    expect((await anns.save(deskCard(singles))).ok).toBe(true);
    bens.enter(1, 5);
    const answer = await bens.save(deskCard(singles, "B"));
    expect({ asked: !answer.ok, card: (await theirCard(singles))[0], hole: (await holesOf(singles))[0] }, "eighteen holes with no winner yet were taken for a Clear").toEqual({ asked: false, card: 5, hole: "A" });
  });
});

it("CONTROL: a match is cleared, and two phones opened after it give their first score on hole 1: both are in, and nobody is asked", async () => {
  await standing(singles, FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4) });
  await cleared(singles);
  const { writeNo } = await matchRow(singles);
  const [anns, bens] = [aPhone<Score>(NO_CARD, { writeNo }), aPhone<Score>(NO_CARD, { writeNo })];
  anns.enter(1, 4);
  bens.enter(1, 5);
  const first = await anns.save(strokeCard(singles));
  const second = await bens.save(strokeCard(singles, singles.them));
  expect({ asked: [!first.ok, !second.ok], cards: [(await myCard(singles))[0], (await theirCard(singles))[0]], hole: (await holesOf(singles))[0] }).toEqual({ asked: [false, false], cards: [4, 5], hole: "A" });
});

/** The page's one count runs over the match and its cards, so a Final result pressed before a stroke score is the older of the two. */
describe.each<[string, ResultDoor, (arena: Arena) => Door<Score>]>([
  ["the round code", codeResult, (arena) => strokeCard(arena)],
  ["Score entry", deskResult, (arena) => deskCard(arena)],
])("a final result held up behind a stroke score at %s", (_door, enter, strokesAt) => {
  it("case 19c with a result (Part 2) RED: the result arrives after the later score: the holes and the score stand, and the person is not asked", async () => {
    await standing(singles, FOUR_HOLES, { mine: firstHoles(4, 4, 4, 4), theirs: firstHoles(5, 3, 5, 4) });
    const onePage = { ...AS_DRAWN, page: openPage() };
    const late = aPhone<HoleResult>(FOUR_HOLES, onePage).sent();
    const strokes = aPhone<Score>(firstHoles(4, 4, 4, 4), onePage);
    strokes.enter(1, 3);
    expect((await strokes.save(strokesAt(singles))).ok).toBe(true);
    const answer = await enter(singles, "A", "3&2")(late);
    expect({ asked: !answer.ok, holes: await holesOf(singles), card: (await myCard(singles))[0] }, "the older result went over the holes, and over the score given after it").toEqual({ asked: false, holes: FOUR_HOLES, card: 3 });
  });
});

describe.each<[string, ResultDoor]>([
  ["the round code", codeResult],
  ["the player app", appResult],
])("a final result put right at %s", (_door, enter) => {
  it.each<[string, Winner, string]>([
    ["2&1", "A", "2&1"],
    ["halved", "H", ""],
  ])("case 21 (Part 2) RED: 3&2, its answer lost, then %s: not asked", async (_what, winner, margin) => {
    await standing(singles, FOUR_HOLES);
    const phone = aPhone<HoleResult>(FOUR_HOLES, AS_DRAWN);
    await phone.unheard(enter(singles, "A", "3&2"));
    const answer = await enter(singles, winner, margin)(phone.sent());
    expect({ asked: !answer.ok, holes: await holesOf(singles) }).toEqual({ asked: false, holes: winner === "H" ? new Array(18).fill("H") : ANN_2_AND_1 });
  });
  it("case 21, the nines (Part 2) RED: 3&2 with the back nine Ann's, its answer lost, then the front nine hers: not asked", async () => {
    await standing(singles, FOUR_HOLES);
    const phone = aPhone<HoleResult>(FOUR_HOLES, AS_DRAWN);
    await phone.unheard(enter(singles, "A", "3&2", { front: "H", back: "A" }));
    const answer = await enter(singles, "A", "3&2", { front: "A", back: "H" })(phone.sent());
    expect({ asked: !answer.ok, nines: readResultOnly(await matchRow(singles)) }).toMatchObject({ asked: false, nines: { front: "A", back: "H" } });
  });
  it("case 21's twin (Part 2) RED: the match cleared there in between: asked, and nothing written", async () => {
    await standing(singles, FOUR_HOLES);
    const phone = aPhone<HoleResult>(FOUR_HOLES, AS_DRAWN);
    await phone.unheard(enter(singles, "A", "3&2"));
    await cleared(singles);
    const answer = await enter(singles, "A", "2&1")(phone.sent());
    expect({ asked: !answer.ok, holes: await holesOf(singles) }).toEqual({ asked: true, holes: NO_HOLES });
  });
  it("case 60 (Part 2) NEW: 2&1, its answer lost; a concession recorded at the desk; then 3&2: asked, and the concession stands", async () => {
    await standing(singles, FOUR_HOLES);
    const phone = aPhone<HoleResult>(FOUR_HOLES);
    await phone.unheard(enter(singles, "A", "2&1"));
    staffOf(singles.eventId);
    expect(await desk.forfeitMatch(singles.matchId, singles.sideB), "CONTROL: the concession is in").toMatchObject({ ok: true });
    const answer = await enter(singles, "A", "3&2")(phone.sent());
    expect({ asked: !answer.ok, conceded: (await matchRow(singles)).forfeitedBy, holes: await holesOf(singles) }).toEqual({ asked: true, conceded: singles.sideB, holes: ANN_2_AND_1 });
  });
});

describe("two phones on one hole", () => {
  it("case 22 (Part 2) NEW: hole 3 tapped Ann's and unheard; stroke cards give it her too; tapped halved here: asked", async () => {
    const two: HoleResult[] = ["A", "B", ...new Array<HoleResult>(16).fill(null)];
    await standing(singles, two, { mine: firstHoles(4, 4, 4), theirs: firstHoles(5, 3) });
    const phone = aPhone<HoleResult>(two, AS_DRAWN);
    phone.enter(3, "A");
    await phone.unheard(tap(singles));
    // Ben's own phone gives his 5 on hole 3, and the match is worked from the two cards.
    phoneOf(singles, singles.sideB);
    expect((await play.savePlayMatchCard(singles.matchId, firstHoles(5, 3, 5), { read: firstHoles(5, 3) })).ok).toBe(true);
    expect((await holesOf(singles))[2], "CONTROL: the cards give Ann hole 3").toBe("A");
    phone.enter(3, "H");
    const answer = await phone.save(tap(singles));
    expect({ asked: !answer.ok, hole: (await holesOf(singles))[2] }, "the hole two stroke cards had made was halved, and nobody was asked").toEqual({ asked: true, hole: "A" });
  });

  it("case 55 (Part 2) RED: 5 unheard, the desk puts back 4, then 6 here: asked", async () => {
    await holding([FOURS, null, null, null]);
    const phone = aPhone<Score>(FOURS, AS_DRAWN);
    phone.enter(1, 5);
    await phone.unheard(annsCard);
    await deskGives(FOURS);
    phone.enter(1, 6);
    const answer = await phone.save(annsCard);
    expect({ asked: !answer.ok, hole: (await cardOf(ann()))[0] }).toEqual({ asked: true, hole: 4 });
  });
  it("case 55's twin (Part 2) STAY: 5 unheard, the desk takes the hole off, then 6 here: asked", async () => {
    await holding([FOURS, null, null, null]);
    const phone = aPhone<Score>(FOURS);
    phone.enter(1, 5);
    await phone.unheard(annsCard);
    await deskGives(given<Score>(FOURS, 1, null));
    phone.enter(1, 6);
    const answer = await phone.save(annsCard);
    expect({ asked: !answer.ok, hole: (await cardOf(ann()))[0] }).toEqual({ asked: true, hole: null });
  });
  it("case 55, a tapped match (Part 2) RED: hole 1 Ben's and unheard, put back to Ann there, then halved here: asked", async () => {
    await standing(singles, FOUR_HOLES);
    const phone = aPhone<HoleResult>(FOUR_HOLES, AS_DRAWN);
    phone.enter(1, "B");
    await phone.unheard(tap(singles));
    staffOf(singles.eventId);
    expect(await desk.saveMatchHoles(singles.matchId, FOUR_HOLES, [given<HoleResult>(FOUR_HOLES, 1, "B")])).toMatchObject({ ok: true });
    phone.enter(1, "H");
    const answer = await phone.save(tap(singles));
    expect({ asked: !answer.ok, hole: (await holesOf(singles))[0] }).toEqual({ asked: true, hole: "A" });
  });

  /** The club goes on remembering eight pages of one person, so the first is forgotten here and is asked (QA, 20 Dec): waiting, and not lost. */
  it("case 68 (Part 2): 5 unheard, the desk puts back 4, twelve page loads on four phones, then hole 2 here: asked, hole 1 stays 4, and hole 2 is in once theirs is used", async () => {
    const started = firstHoles(4);
    await holding([started, null, null, null]);
    const phone = aPhone<Score>(started, AS_DRAWN);
    phone.enter(1, 5);
    await phone.unheard(annsCard);
    await deskGives(started);
    // Each load is a page of its own that gives the next hole, from hole 3 on.
    for (let load = 0; load < 12; load += 1) {
      const page = aPhone<Score>(await cardOf(ann()), { writeNo: (await rowOf(ann()))?.writeNo ?? 0 });
      page.enter(3 + load, 4);
      expect((await page.save(annsCard)).ok, `page ${load + 1}`).toBe(true);
    }
    phone.enter(2, 3);
    const answer = await phone.save(annsCard);
    expect({ asked: !answer.ok, holes: (await cardOf(ann())).slice(0, 2) }).toEqual({ asked: true, holes: [4, null] });
    phone.usesTheirs(1, 4);
    expect((await phone.save(annsCard)).ok).toBe(true);
    expect((await cardOf(ann())).slice(0, 2)).toEqual([4, 3]);
  });

  it("case 70 (Part 2) LIMIT: another phone's first score, made before the Clear, arrives after it: written", async () => {
    await standing(singles, FOUR_HOLES);
    const there = aPhone<HoleResult>(FOUR_HOLES);
    there.enter(5, "A");
    const late = there.sent();
    await cleared(singles);
    expect((await tap(singles)(late)).ok).toBe(true);
    expect(await holesOf(singles)).toEqual(given<HoleResult>(NO_HOLES, 5, "A"));
  });
});

/* ── 5.1 and 5.4: the same figure, from a page or a file ──────────────── */

describe("the figure the club holds came from somewhere else since", () => {
  /** Ann's 5, stored, its answer lost. */
  const aFiveUnheard = async (order?: { writeNo: number }) => {
    await holding([FOURS, null, null, null]);
    const phone = aPhone<Score>(FOURS, order);
    phone.enter(1, 5);
    await phone.unheard(annsCard);
    return phone;
  };
  /** A page from before saves were named, so it says only what it read. */
  const anOlderPage = async (figure: number, read: number) => {
    phoneOf(medal, ann());
    expect((await play.savePlayCard(given<Score>(FOURS, 1, figure), { read: given<Score>(FOURS, 1, read) })).ok).toBe(true);
  };
  const aFileGives = async (card: Score[]) => {
    staffOf(medal.eventId);
    expect(await desk.importScores(medal.stageId, "strokes", [{ playerId: ann(), strokes: card }]), "CONTROL: the file went in").toMatchObject({ ok: true, written: 1 });
  };
  it("case 13 (Part 2) LIMIT, red until then: 5 unheard, an older page writes 5 again, then 4 here: 4, not asked", async () => {
    const phone = await aFiveUnheard();
    await anOlderPage(5, 4);
    phone.enter(1, 4);
    const answer = await phone.save(annsCard);
    expect({ asked: !answer.ok, hole: (await cardOf(ann()))[0] }).toEqual({ asked: false, hole: 4 });
  });
  it("case 13's twin (Part 2) NEW: the older page writes 6: asked", async () => {
    const phone = await aFiveUnheard();
    await anOlderPage(6, 5);
    phone.enter(1, 4);
    const answer = await phone.save(annsCard);
    expect({ asked: !answer.ok, hole: (await cardOf(ann()))[0] }).toEqual({ asked: true, hole: 6 });
  });
  it("case 44 (Part 2) NEW: 5 unheard, a file writes 5, then 4 here: asked", async () => {
    const phone = await aFiveUnheard(AS_DRAWN);
    await aFileGives(given<Score>(FOURS, 1, 5));
    phone.enter(1, 4);
    const answer = await phone.save(annsCard);
    expect({ asked: !answer.ok, hole: (await cardOf(ann()))[0] }).toEqual({ asked: true, hole: 5 });
  });
  /** Case 44's file returns a whole card, which certifies it, and no save changes a certified card. With a hole missing it certifies nothing. */
  // Golf's ruling, 27 Dec 2026, in place of an older note: a file that repeats the figure on the card changed no score, so it asks nobody.
  it("case 44b (Part 2) NEW: the same, on a card and a file with the 18th still missing: 4, not asked", async () => {
    const seventeen = given<Score>(FOURS, 18, null);
    await holding([seventeen, null, null, null]);
    const phone = aPhone<Score>(seventeen, AS_DRAWN);
    phone.enter(1, 5);
    await phone.unheard(annsCard);
    await aFileGives(given<Score>(seventeen, 1, 5));
    phone.enter(1, 4);
    const answer = await phone.save(annsCard);
    expect({ asked: !answer.ok, hole: (await cardOf(ann()))[0] }).toEqual({ asked: false, hole: 4 });
  });
  it("case 23b (Part 2) LIMIT: a 5 held up while a file writes 6: asked, and the 6 stands", async () => {
    await holding([FOURS, null, null, null]);
    const phone = aPhone<Score>(FOURS);
    phone.enter(1, 5);
    const late = phone.sent();
    await aFileGives(given<Score>(FOURS, 1, 6));
    const answer = await annsCard(late);
    expect({ asked: !answer.ok, hole: (await cardOf(ann()))[0] }).toEqual({ asked: true, hole: 6 });
  });
  it("case 23c (Part 2) LIMIT: a 5 held up while the round's scores are cleared: judged as new, so written", async () => {
    await holding([null, FOURS, null, null]);
    const phone = aPhone<Score>(NO_CARD);
    phone.enter(1, 5);
    const late = phone.sent();
    // Clearing a round is set-up, which a started tournament locks: put back to draft for the press, then started again.
    await prisma.event.update({ where: { id: medal.eventId }, data: { status: "draft", launchedAt: null } });
    staffOf(medal.eventId);
    const wiped = await clearAsShown(medal.stageId);
    await prisma.event.update({ where: { id: medal.eventId }, data: { status: "live", launchedAt: new Date() } });
    expect(wiped, "CONTROL: the round was cleared").toMatchObject({ ok: true });
    expect(await prisma.scorecard.count({ where: { stageId: medal.stageId } })).toBe(0);
    expect((await annsCard(late)).ok).toBe(true);
    expect(await cardOf(ann())).toEqual(firstHoles(5));
  });
});

/* ── 5.4: a signed card, and a save the club already has ──────────────── */

describe("a signed card, and a save the club already has", () => {
  /**
   * CASE 46 BY THE ROADS A PHONE CAN TAKE (26 Dec 2026). A signature is a press on every hole, so the club's number moves on it. Certify saves
   * the card first, and signs nothing until that save has been answered (`saveNow`): the page that signs has heard its own 5. A page that has
   * not heard the signature is asked about the next hole, which it scored without knowing of it (the ruling, point 4), and the hole goes in
   * once it is said again. The phone itself is on the same roads in `a-certificate-is-a-press-on-every-hole.test`.
   */
  const aFiveUnheard = async () => {
    await holding([FOURS, null, null, null]);
    const phone = aPhone<Score>(FOURS, AS_DRAWN);
    phone.enter(1, 5);
    return { phone, five: await phone.unheard(annsCard) };
  };
  const isSigned = async (): Promise<number | undefined> => {
    phoneOf(medal, ann());
    const signed = await play.certifyPlayCard();
    expect(signed, "CONTROL: signed").toMatchObject({ ok: true, writeNo: expect.any(Number) });
    return signed.writeNo;
  };
  /** The desk takes the signature off and puts the 4 back, and then the 5 comes again. */
  const reopenedOnTheFour = async (five: Sent<Score>) => {
    staffOf(medal.eventId);
    expect(await desk.reopenScorecard(medal.stageId, ann())).toMatchObject({ ok: true });
    await deskGives(FOURS);
    expect((await annsCard(five)).ok, "an older press, and nobody is asked about it").toBe(true);
    expect((await cardOf(ann())).slice(0, 2)).toEqual([4, 4]);
  };

  it("case 46 (Part 2) RED: 5 unheard, Certify saves it again and signs, reopened and put back to 4; sent again, then hole 2 is 3: hole 1 stays 4, and hole 2 goes in unasked", async () => {
    const { phone, five } = await aFiveUnheard();
    expect((await phone.saveHeard(annsCardNumbered)).ok, "CONTROL: the save before the signature").toBe(true);
    phone.isTold(await isSigned());
    await reopenedOnTheFour(five);
    phone.enter(2, 3);
    const answer = await phone.saveHeard(annsCardNumbered);
    expect({ asked: !answer.ok, holes: (await cardOf(ann())).slice(0, 2) }).toEqual({ asked: false, holes: [4, 3] });
  });

  it.each([
    // Certify's own save was heard, and the signature was not. The phone knows the club's 4 for its own there, and says the 3 again by itself.
    { how: "Certify's answer is lost", savesFirst: true },
    { how: "it is signed on another page of hers", savesFirst: false },
  ])("case 46's twin (26 Dec 2026): the same, and $how: asked about hole 2 and not hole 1, nothing is written over, and said again hole 2 is in", async ({ savesFirst }) => {
    const { phone, five } = await aFiveUnheard();
    if (savesFirst) expect((await phone.saveHeard(annsCardNumbered)).ok, "CONTROL: the save before the signature").toBe(true);
    await isSigned();
    await reopenedOnTheFour(five);
    phone.enter(2, 3);
    const answer = await phone.saveHeard(annsCardNumbered);
    expect({ asked: !answer.ok, about: answer.disputed, holes: (await cardOf(ann())).slice(0, 2) }).toEqual({ asked: true, about: [2], holes: [4, 4] });
    phone.enter(2, 3);
    expect((await phone.saveHeard(annsCardNumbered)).ok, "asked once, and no more").toBe(true);
    expect((await cardOf(ann())).slice(0, 2)).toEqual([4, 3]);
  });

  describe("a 5 arrives after the 4 was signed for", () => {
    /** 5 held up, 4 put back and heard. */
    const theFiveIsLate = async () => {
      await holding([FOURS, null, null, null]);
      const phone = aPhone<Score>(FOURS, AS_DRAWN);
      phone.enter(1, 5);
      const late = phone.sent();
      phone.enter(1, 4);
      expect((await phone.save(annsCard)).ok).toBe(true);
      return late;
    };
    it("case 16 (Part 2) STAY: after Certify: nothing changes and the signature stays", async () => {
      const late = await theFiveIsLate();
      phoneOf(medal, ann());
      expect(await play.certifyPlayCard(), "CONTROL: signed").toMatchObject({ ok: true });
      const signed = await rowOf(ann());
      expect(signed?.status, "CONTROL: certified").toBe("certified");
      await annsCard(late);
      expect(await rowOf(ann())).toEqual(signed);
    });
    it("case 16 (Part 2) STAY: after approval: nothing changes", async () => {
      const late = await theFiveIsLate();
      staffOf(medal.eventId);
      expect(await desk.approveScorecard(medal.stageId, ann(), await cardAsShown(prisma, medal.stageId, ann()))).toMatchObject({ ok: true });
      const approved = await rowOf(ann());
      await annsCard(late);
      expect(await rowOf(ann())).toEqual(approved);
    });
    it("case 16 (Part 2) STAY: after the match is confirmed: nothing changes", async () => {
      await standing(singles, ANN_3_AND_2);
      const phone = aPhone<HoleResult>(ANN_3_AND_2);
      phone.enter(1, "H");
      const late = phone.sent();
      phone.enter(1, ANN_3_AND_2[0]);
      expect((await phone.save(tap(singles))).ok).toBe(true);
      staffOf(singles.eventId);
      expect(await desk.confirmMatch(singles.matchId, await asShown(singles.matchId)), "CONTROL: confirmed").toMatchObject({ ok: true });
      const confirmed = await matchRow(singles);
      expect(confirmed.scoreStatus, "CONTROL: confirmed").toBe("confirmed");
      await tap(singles)(late);
      expect(await matchRow(singles)).toEqual(confirmed);
    });
  });

  it.each<[string, () => Promise<unknown>]>([
    ["the tournament completed since", async () => prisma.event.update({ where: { id: medal.eventId }, data: { status: "completed", completedAt: new Date() } })],
    [
      "the card approved since",
      async () => prisma.scorecard.updateMany({ where: { stageId: medal.stageId, playerId: ann() }, data: { status: "approved", approvedBy: email("desk"), approvedAt: new Date() } }),
    ],
  ])("case 62 (Part 2) NEW: a save the club has is sent again, %s: answered as taken, and no column moves", async (_since, happens) => {
    await holding([FOURS, null, null, null]);
    const phone = aPhone<Score>(FOURS, AS_DRAWN);
    phone.enter(1, 5);
    const five = await phone.unheard(annsCard);
    await happens();
    const before = await rowOf(ann());
    const answer = await annsCard(five);
    expect({ taken: answer.ok, row: await rowOf(ann()) }).toEqual({ taken: true, row: before });
  });
});

/* ── 5.4: the server failing half way ────────────────────────────────── */

describe.each(EVERY_KIND)("the server fails after a stroke card is stored: %s", (_kind, arena) => {
  /** Hole 1 holds 4 against their 4 and is given 5: theirs, so the match moves from halved to side B. */
  const aFive = async (order?: { writeNo: number }) => {
    await standing(arena(), given<HoleResult>(NO_HOLES, 1, "H"), { mine: firstHoles(4), theirs: firstHoles(4) });
    const phone = aPhone<Score>(firstHoles(4), order);
    phone.enter(1, 5);
    return phone.sent();
  };
  const asItStands = async () => {
    const m = await matchRow(arena());
    return { holes: JSON.parse(m.holes) as HoleResult[], attestedBy: m.attestedBy, scoreStatus: m.scoreStatus, card: await myCard(arena()) };
  };

  it.each<[string, boolean]>([
    ["no prize given", false],
    ["a prize given on the old result, and it is taken back", true],
  ])("case 37 (Part 2) NEW: working the match fails, and the same save comes again: worked from the cards; %s", async (_what, prized) => {
    const five = await aFive();
    const prize = prized ? await aPrizeFor(arena().eventId, arena().me) : "";
    at.worksThatFail = 1;
    expect((await strokeCard(arena())(five)).ok, "CONTROL: the first save failed").toBe(false);
    expect([(await myCard(arena()))[0], (await holesOf(arena()))[0]], "CONTROL: after the card was stored").toEqual([5, "H"]);
    expect((await strokeCard(arena())(five)).ok).toBe(true);
    expect({ hole: (await holesOf(arena()))[0], prize: prized ? await winnerOf(prize) : null }).toEqual({ hole: "B", prize: null });
  });

  it.each<[string, boolean]>([
    ["no prize given", false],
    ["a prize given since, and it stands", true],
  ])("case 40 (Part 2) NEW: stored, the connection drops, and the same save comes again: written once; %s", async (_what, prized) => {
    const five = await aFive(AS_DRAWN);
    expect((await strokeCard(arena())(five)).ok).toBe(true);
    // The other side signs the result, and the committee gives a prize on it.
    await prisma.match.update({ where: { id: arena().matchId }, data: { attestedBy: JSON.stringify([arena().sideB]) } });
    const prize = prized ? await aPrizeFor(arena().eventId, arena().me) : "";
    const before = await asItStands();
    expect((await strokeCard(arena())(five)).ok).toBe(true);
    if (prized) expect(await winnerOf(prize)).toBe(arena().me);
    expect(await asItStands()).toEqual(before);
  });

  it("case 41 (Part 2) NEW: the same save twice at once: written once, the same answer to both", async () => {
    const five = await aFive();
    const both = await Promise.all([strokeCard(arena())(five), strokeCard(arena())(five)]);
    expect(both).toEqual([{ ok: true, club: firstHoles(5) }, { ok: true, club: firstHoles(5) }]);
    expect([(await myCard(arena()))[0], (await holesOf(arena()))[0]]).toEqual([5, "B"]);
  });
});

describe("the same save again, at the other two doors", () => {
  it("case 40 (Part 2) NEW: a medal card, a signature and a prize since: nothing moves", async () => {
    await holding([FOURS, null, null, null]);
    const phone = aPhone<Score>(FOURS);
    phone.enter(1, 5);
    const five = await phone.unheard(annsCard);
    phoneOf(medal, ann());
    expect(await play.certifyPlayCard(), "CONTROL: signed").toMatchObject({ ok: true });
    const prize = await aPrizeFor(medal.eventId, ann());
    const before = await rowOf(ann());
    expect((await annsCard(five)).ok).toBe(true);
    expect(await rowOf(ann())).toEqual(before);
    expect(await winnerOf(prize)).toBe(ann());
  });
  it("case 40 (Part 2) NEW: a tapped match, a signature since: it stands", async () => {
    await standing(singles, FOUR_HOLES);
    const phone = aPhone<HoleResult>(FOUR_HOLES);
    phone.enter(1, "B");
    const late = await phone.unheard(tap(singles));
    await prisma.match.update({ where: { id: singles.matchId }, data: { attestedBy: JSON.stringify([singles.sideB]) } });
    const before = await matchRow(singles);
    expect((await tap(singles)(late)).ok).toBe(true);
    expect(await matchRow(singles)).toEqual(before);
  });
  it("case 41 (Part 2) NEW: a medal card, twice at once: written once, the same answer to both", async () => {
    await holding([null, null, null, null]);
    const phone = aPhone<Score>(NO_CARD);
    phone.enter(1, 5);
    const five = phone.sent();
    expect(await Promise.all([annsCard(five), annsCard(five)])).toEqual([{ ok: true, club: firstHoles(5) }, { ok: true, club: firstHoles(5) }]);
    expect(await cardOf(ann())).toEqual(firstHoles(5));
  });
  it("case 41 (Part 2) NEW: a tapped match, twice at once: written once, the same answer to both", async () => {
    await standing(singles, FOUR_HOLES);
    const phone = aPhone<HoleResult>(FOUR_HOLES);
    phone.enter(5, "A");
    const five = phone.sent();
    const holes = given<HoleResult>(FOUR_HOLES, 5, "A");
    expect(await Promise.all([tap(singles)(five), tap(singles)(five)])).toEqual([{ ok: true, club: holes }, { ok: true, club: holes }]);
    expect(await holesOf(singles)).toEqual(holes);
  });
});

/* ── 5.2: the match drawn again under an open screen ─────────────────── */

describe("the screen shows one match and the same row now holds another", () => {
  let eventId = "";
  let matchId = "";
  beforeAll(async () => {
    const day = await aTournament("redrawn");
    eventId = day.eventId;
    const qualifier = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
    const final = (
      await prisma.stage.create({
        data: { eventId, position: 1, type: "Single Match Stage", format: "Match Play", holes: 18, scoringBasis: "gross", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) },
      })
    ).id;
    /** Fours, with one shot more on each of the first `over` holes. */
    const put = (i: number, over: number) => {
      const strokes = JSON.stringify(FOURS.map((_, h) => (h < over ? 5 : 4)));
      return prisma.scorecard.upsert({
        where: { stageId_playerId: { stageId: qualifier, playerId: day.ids[i] } },
        create: { eventId, stageId: qualifier, playerId: day.ids[i], strokes, status: "approved" },
        update: { strokes, status: "approved" },
      });
    };
    const pair = () => prisma.match.findFirstOrThrow({ where: { stageId: final }, select: { playerAId: true, playerBId: true } });
    // 72, 73, 80 and 81: Ann v Ben.
    for (const [i, over] of [0, 1, 8, 9].entries()) await put(i, over);
    staffOf(eventId);
    expect(await desk.setRoundClosed(qualifier, true)).toEqual({ ok: true });
    expect(await desk.createSingleMatch(final)).toEqual({ ok: true });
    expect(await pair(), "CONTROL: Ann v Ben").toEqual({ playerAId: day.ids[0], playerBId: day.ids[1] });
    // Ann's and Ben's cards corrected to 82 and 83: Cal and Dee are first and second.
    expect(await desk.setRoundClosed(qualifier, false)).toEqual({ ok: true });
    await put(0, 10);
    await put(1, 11);
    expect(await desk.setRoundClosed(qualifier, true)).toEqual({ ok: true });
    expect(await desk.createSingleMatch(final, true)).toEqual({ ok: true });
    expect(await pair(), "CONTROL: drawn again as Cal v Dee").toEqual({ playerAId: day.ids[2], playerBId: day.ids[3] });
    matchId = (await prisma.match.findFirstOrThrow({ where: { stageId: final } })).id;
  }, 120_000);

  it.each<[string, () => Promise<{ ok: boolean; error?: string }>]>([
    ["hole by hole", () => desk.saveMatchHoles(matchId, given<HoleResult>(NO_HOLES, 1, "A"), [NO_HOLES])],
    ["a final result", () => desk.applyMatchResult(matchId, "A", "3&2", null, [NO_HOLES])],
    ["a side's stroke card", () => desk.saveMatchScorecard(matchId, "A", firstHoles(4), NO_CARD)],
  ])("case 51 (round E) RED: Ann v Ben saved from the old screen, %s: refused in words, nothing on Cal v Dee", async (_how, save) => {
    await prisma.matchScorecard.deleteMany({ where: { matchId } });
    await prisma.match.update({ where: { id: matchId }, data: { holes: JSON.stringify(NO_HOLES), resultOnly: "" } });
    staffOf(eventId);
    const said = await save().then(
      (r) => (r.ok ? "" : (r.error ?? "")),
      (e: unknown) => (e instanceof Error ? e.message : ""),
    );
    const row = await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true } });
    const cards = await prisma.matchScorecard.count({ where: { matchId } });
    // Off the parked list since a save names its pair (n13): the desk is told the draw moved, and not any other failure.
    expect(said, "refused for another reason than the new draw").toMatch(/^This final was drawn again since this page was opened: it is now /);
    expect({ refusedInWords: said !== "", holes: JSON.parse(row.holes) as HoleResult[], cards }).toEqual({ refusedInWords: true, holes: NO_HOLES, cards: 0 });
  });
});

import "dotenv/config";
import { afterAll, beforeAll, beforeEach, expect, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { changedElsewhereWords } from "@/lib/domain/card-write";
import type { HoleResult } from "@/lib/domain";
import { openPage, pressesOnACard } from "@/lib/domain/page-presses";
import type { SavedCell } from "@/lib/domain/save-order";
import { answeredAs } from "./answered-as";
import { endCorrectionOn, openCorrectionOn } from "./correction-fixture";

/**
 * THE CLUB, zz-ANN'S PHONE AND THE DESK'S TWO CLEARS, for the rows of serious row 49 (24 Dec 2026): a save that landed and was never
 * heard of, sent again after the club cleared it. The rows are in `a-cleared-card-stays-clear-when-the-save-is-sent-again.audit.test.ts`
 * (a match cleared, and what is remembered of a round's Clear) and `a-cleared-round-stays-clear-when-the-save-is-sent-again.audit.test.ts`
 * (a round cleared, the first score of a card). Read here by both, so the two walk one phone and one club. The rows of section 8 of the
 * design "a cleared round stays clear" (24 Dec 2026) read it too: `a-cleared-round-marks-only-the-cards-it-took`,
 * `a-cleared-round-and-the-scores-after-it`, `a-cleared-round-gives-back-the-cards-of-a-cut`, `a-save-lands-while-a-round-is-cleared` and
 * `a-page-drawn-after-a-clear-is-told-its-number`.
 *
 * The phone's order (`from`) is made by the phones' own maker (`page-presses.ts`), and the resend is the SAME copy. Each page starts
 * from the number its screen is drawn with: the card's, and for a card nobody has begun its match's, or 0 where it is in no match.
 *
 * Importing this file makes the invented club before the rows and removes it after them.
 */
export const prisma = new PrismaClient();
const MARK = "zz-cleared-sent-again";
const EMAIL = `${MARK}.desk@example.invalid`;
export const session = { email: EMAIL, name: `${MARK} desk`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", async (original) => ({ ...(await original<object>()), getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { clearMatch, saveTeamScorecard } = await import("@/app/actions/tournament");
const { savePlayCard, savePlayMatchCard, savePlayMatchHoles } = await import("@/app/actions/play");
const { clearAsShown } = await import("./clear-as-shown");

export const HOLES = 18;
const NAMES = { a: "zz-Ann", b: "zz-Ben" };
export const ids = {
  event: "", ann: "", ben: "", cal: "", dee: "", medal: "", singles: "", match: "", sides: "", sideMatch: "", blues: "", whites: "", scramble: "", pair: "", balls: "", duo: "",
};

type Strokes = (number | null)[];
export const BLANK: Strokes = new Array<number | null>(HOLES).fill(null);
const NO_HOLES: HoleResult[] = new Array<HoleResult>(HOLES).fill(null);
/** A card with one hole on it, by the number on the card. */
export const only = (hole: number, strokes: number): Strokes => BLANK.map((v, i) => (i === hole - 1 ? strokes : v));

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  if (orgs.length === 0) return;
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} Winter Cup`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${MARK}-${process.pid}-${Date.now()}`, format: "stroke", status: "live", launchedAt: new Date(),
      scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: JSON.stringify(new Array(HOLES).fill(4)), customYards: JSON.stringify(new Array(HOLES).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: HOLES }, (_, i) => i + 1)),
    },
  });
  ids.event = session.eventId = event.id;
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${MARK} desk`, role: "admin" } });
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const player = async (who: string, seed: number) =>
    (await prisma.player.create({ data: { eventId: event.id, groupId: group.id, name: `${MARK} ${who}`, email: `${MARK}.${who.toLowerCase()}@example.invalid`, handicap: 0, seed, status: "confirmed" } })).id;
  ids.ann = await player("Ann", 1);
  ids.ben = await player("Ben", 2);
  const [cal, dee] = [await player("Cal", 3), await player("Dee", 4)];
  Object.assign(ids, { cal, dee });
  ids.medal = (
    await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: HOLES, scoringBasis: "gross" } })
  ).id;
  // Kept either way, as its players like: by tapping who won each hole, or on a stroke card each.
  ids.singles = (await prisma.stage.create({ data: { eventId: event.id, position: 1, type: "Round Robin", format: "Match Play", holes: HOLES, scoringBasis: "gross" } })).id;
  ids.match = (
    await prisma.match.create({ data: { eventId: event.id, stageId: ids.singles, groupId: group.id, round: 1, playerAId: ids.ann, playerBId: ids.ben, holes: JSON.stringify(NO_HOLES) } })
  ).id;
  // Foursomes: a side plays one ball, so it keeps one card, and 4 against 5 is the hole.
  ids.sides = (
    await prisma.stage.create({ data: { eventId: event.id, position: 2, type: "Team Session", format: "Foursomes", holes: HOLES, scoringBasis: "gross", lineupPublished: true } })
  ).id;
  const carrier = await prisma.group.create({ data: { eventId: event.id, name: "Foursomes", position: 1, stageId: ids.sides, isCarrier: true } });
  const side = async (stageId: string, name: string, members: string[]) =>
    (
      await prisma.team.create({
        data: { eventId: event.id, stageId, name: `${MARK} ${name}`, clubGroupId: group.id, members: { create: members.map((playerId, position) => ({ playerId, position })) } },
      })
    ).id;
  ids.blues = await side(ids.sides, "blues", [ids.ann, cal]);
  ids.whites = await side(ids.sides, "whites", [ids.ben, dee]);
  ids.sideMatch = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: ids.sides, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: ids.blues, teamBId: ids.whites, holes: JSON.stringify(NO_HOLES) },
    })
  ).id;
  // And a scramble medal: a side's one card, in no match.
  ids.scramble = (
    await prisma.stage.create({ data: { eventId: event.id, position: 3, type: "Stroke Play Round", format: "Scramble", holes: HOLES, scoringBasis: "gross" } })
  ).id;
  ids.pair = await side(ids.scramble, "reds", [ids.ann, cal]);
  // And a four-ball medal: each partner's own ball has a card of its own, in no match either.
  ids.balls = (
    await prisma.stage.create({ data: { eventId: event.id, position: 4, type: "Stroke Play Round", format: "Four-Ball", holes: HOLES, scoringBasis: "gross" } })
  ).id;
  ids.duo = await side(ids.balls, "greens", [ids.ann, cal]);
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/**
 * THE NUMBER A CLEARED CARD LEAVES ON ITS ROUND, as it is stored (`Stage.cleared`: the card's key, and a number). Asked of the row whole
 * and by no name the client knows, because the column is the cure's own: null while the table has none. A stroke card's key is
 * `p:<player>`; a side's card in no match `t:<side>:<player>`, the player "" where the side keeps one card.
 */
export async function marksOn(stageId: string): Promise<Record<string, number> | null> {
  const rows = await prisma.$queryRaw<{ cleared: string | null }[]>`SELECT to_jsonb(s) ->> 'cleared' AS cleared FROM "Stage" s WHERE s.id = ${stageId}`;
  const cleared = rows[0]?.cleared ?? null;
  if (cleared === null) return null;
  return cleared === "" ? {} : (JSON.parse(cleared) as Record<string, number>);
}
/** The same, for a row that is about the numbers themselves: it fails in words while there is nowhere to keep one. */
export async function numbersLeftOn(stageId: string): Promise<Record<string, number>> {
  const marks = await marksOn(stageId);
  expect(marks, "Stage has no column `cleared` yet (design section 6, A082): a cleared card leaves its number nowhere").not.toBeNull();
  return marks ?? {};
}
/** The number a page drawn NOW is told for a card nobody has begun: what its Clear left, or 0. */
export const toldNow = async (stageId: string, key: string): Promise<number> => (await marksOn(stageId))?.[key] ?? 0;

/** Every row begins with rounds nobody has scored, and none ever cleared. */
beforeEach(async () => {
  if ((await marksOn(ids.medal)) !== null) await prisma.$executeRaw`UPDATE "Stage" SET "cleared" = '' WHERE "eventId" = ${ids.event}`;
  await prisma.scorecard.deleteMany({ where: { eventId: ids.event } });
  await prisma.matchScorecard.deleteMany({ where: { eventId: ids.event } });
  await prisma.teamScorecard.deleteMany({ where: { eventId: ids.event } });
  await prisma.match.updateMany({
    where: { eventId: ids.event },
    data: {
      holes: JSON.stringify(NO_HOLES), resultOnly: "", under: "", forfeitedBy: "", attestedBy: "[]", scoreStatus: "pending", confirmedById: null, confirmedBy: "",
      enteredBy: "", enteredById: "", scoredAt: null, sends: "",
    },
  });
});

/* ── What the club holds, and what a phone is told ──────────────────────────────────────────────────────────────────── */

/** One round as the club holds it: a line for each card row ("A 5:4", side A, a 4 on hole 5), and its match a letter a hole. */
export interface Held {
  cards: string[];
  holes: string;
}
const cardLine = (side: string, json: string): string =>
  [side, ...(JSON.parse(json) as Strokes).flatMap((v, i) => (v === null ? [] : [`${i + 1}:${v}`]))].join(" ");
const matchLine = async (id: string): Promise<string> => {
  const { holes } = await prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true } });
  return (JSON.parse(holes) as HoleResult[]).map((h) => h ?? "-").join("");
};
const NO_HOLE = "-".repeat(HOLES);
const ANN_WON_THE_5TH = `----A${"-".repeat(HOLES - 5)}`;

export interface Answer {
  ok: boolean;
  /** What the phone says of it, in words: the club's own refusal, or the phone's sentence for a hole the club names as not in. "": nothing. */
  says: string;
  writeNo: number | undefined;
  /** All of it, as the door gave it. */
  whole: unknown;
}
/** `notIn` is the holes by number, and the phone draws its sentence from them (`useClubCard`, `MatchKeeper`). */
function heardAs(res: { ok: boolean; error?: string; notIn?: number[]; writeNo?: number }, mine: HoleResult | number, tapped: boolean): Answer {
  const over = (res.notIn ?? []).map((hole) => ({ index: hole - 1, mine, now: null }));
  return { ok: res.ok, says: res.ok ? changedElsewhereWords(over, 1, tapped ? NAMES : null) : (res.error ?? ""), writeNo: res.writeNo, whole: res };
}

/* ── zz-Ann's phone ─────────────────────────────────────────────────────────────────────────────────────────────────── */

export type Door<C> = (cells: (C | null)[], read: (C | null)[], from: unknown) => Promise<Answer>;
/** A save as the phone made it: sent now, or again, it is the same each time. */
export interface Save {
  send: () => Promise<Answer>;
}
export interface Phone<C> {
  /** That hole is pressed. null: it is cleared. */
  press: (hole: number, value: C | null) => Save;
  /** That save's answer reached the phone. */
  hears: (answer: Answer) => void;
}
/** A page just opened, drawn with the club's number for the card, and blank unless it is given what it drew. */
export function aPhone<C extends SavedCell>(writeNo: number, door: Door<C>, drawn?: readonly (C | null)[]): Phone<C> {
  let screen: (C | null)[] = drawn ? [...drawn] : new Array<C | null>(HOLES).fill(null);
  let club: (C | null)[] = [...screen];
  const presses = pressesOnACard<C>({ holes: HOLES, writeNo, same: (a, b) => a === b, page: openPage() });
  let last: ReturnType<typeof presses.orderOf>;
  return {
    press: (hole, value) => {
      presses.pressed(hole - 1, value);
      screen = screen.map((v, i) => (i === hole - 1 ? value : v));
      const [cells, read, from] = [[...screen], [...club], presses.orderOf(screen)];
      expect(from, "CONTROL: the phone says its order").toBeDefined();
      last = from;
      return { send: () => door(cells, read, from) };
    },
    hears: (answer) => {
      presses.answered(last, answeredAs(answer.ok, answer.writeNo));
      club = [...screen];
    },
  };
}
const numberOf = async (matchId: string) => (await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { writeNo: true } })).writeNo;
/** Whose phone is at the round's code: zz-Ann's, unless it is said. */
export const atTheCodeOf = (stageId: string, playerId: string = ids.ann) => {
  play = { eventId: ids.event, stageId, playerId, playerName: playerId === ids.ann ? NAMES.a : NAMES.b, roundLabel: "Round" };
};

/* ── The desk's two Clears ──────────────────────────────────────────────────────────────────────────────────────────── */

/** Clear on one match at Score entry: it names what is on the screen, and says its own order, as the desk does. */
export async function clearTheMatch(matchId: string) {
  const { holes, writeNo } = await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true, writeNo: true } });
  const cards = await prisma.matchScorecard.findMany({ where: { matchId }, select: { slot: true, strokes: true } });
  const shown = { A: [] as Strokes[], B: [] as Strokes[] };
  for (const card of cards) shown[card.slot === "B" ? "B" : "A"].push(JSON.parse(card.strokes) as Strokes);
  const press = pressesOnACard<string>({ holes: HOLES, writeNo, same: (a, b) => a === b, page: openPage() }).whole();
  return clearMatch(matchId, undefined, [JSON.parse(holes) as HoleResult[]], "", shown, undefined, press);
}
/** Clear scores by the organizer, on the whole round or on the players ticked: on a live tournament that is a committee correction. */
export async function clearTheRound(stageId: string, playerIds: string[] = []) {
  await openCorrectionOn(prisma, ids.event, "rounds");
  try {
    return await clearAsShown(stageId, playerIds);
  } finally {
    await endCorrectionOn(prisma, ids.event);
  }
}

/* ── The four writers ───────────────────────────────────────────────────────────────────────────────────────────────── */

export interface Writer {
  name: string;
  /** The round it is played in. */
  stage: () => string;
  /** Hole 5 entered on Ann's phone, on a card nobody has begun: the save, ready to send. */
  aSave: () => Promise<Save>;
  held: () => Promise<Held>;
  /** What the club holds once that save is in, by hand. */
  landed: Held;
  clearRound: () => Promise<{ ok: boolean; error?: string }>;
}

export const strokeDoorFor =
  (playerId: () => string): Door<number> =>
  async (cells, read, from) => {
    atTheCodeOf(ids.medal, playerId());
    return heardAs(await savePlayCard(cells, { read, from }), 4, false);
  };
const matchCardDoor =
  (stageId: () => string, matchId: () => string): Door<number> =>
  async (cells, read, from) => {
    atTheCodeOf(stageId());
    return heardAs(await savePlayMatchCard(matchId(), cells, { read, from }), 4, false);
  };
/** A side's card in no match has no round code page: it goes by Score entry's door, here with the desk signed in. */
export const sideDoorFor =
  (teamId: () => string, playerId: () => string): Door<number> =>
  async (cells, read, from) =>
    heardAs(await saveTeamScorecard(teamId(), playerId(), "", cells, undefined, read, undefined, from), 4, false);

export const TAPPED: Writer = {
  name: "tapped holes (writeTappedHoles)",
  stage: () => ids.singles,
  aSave: async () =>
    aPhone<"A" | "B" | "H">(await numberOf(ids.match), async (cells, read, from) => {
      atTheCodeOf(ids.singles);
      return heardAs(await savePlayMatchHoles(ids.match, cells, { readHoles: read, from }), "A", true);
    }).press(5, "A"),
  held: async () => ({ cards: [], holes: await matchLine(ids.match) }),
  landed: { cards: [], holes: ANN_WON_THE_5TH },
  clearRound: () => clearTheRound(ids.singles),
};

export const CARD_IN_A_MATCH: Writer = {
  name: "a player's stroke card in a match (writeMatchSideCard)",
  stage: () => ids.singles,
  aSave: async () => {
    // zz-Ben's 5 is in already, so Ann's 4 wins her the hole.
    await prisma.matchScorecard.create({ data: { eventId: ids.event, matchId: ids.match, slot: "B", strokes: JSON.stringify(only(5, 5)) } });
    return aPhone<number>(await numberOf(ids.match), matchCardDoor(() => ids.singles, () => ids.match)).press(5, 4);
  },
  held: async () => {
    const rows = await prisma.matchScorecard.findMany({ where: { matchId: ids.match }, select: { slot: true, strokes: true } });
    return { cards: rows.map((r) => cardLine(r.slot, r.strokes)).sort(), holes: await matchLine(ids.match) };
  },
  landed: { cards: ["A 5:4", "B 5:5"], holes: ANN_WON_THE_5TH },
  clearRound: () => clearTheRound(ids.singles),
};

export const SIDE_IN_A_MATCH: Writer = {
  name: "a side's card in a match (writeTeamCard)",
  stage: () => ids.sides,
  aSave: async () => {
    await prisma.teamScorecard.create({
      data: { eventId: ids.event, stageId: ids.sides, matchId: ids.sideMatch, teamId: ids.whites, playerId: "", strokes: JSON.stringify(only(5, 5)) },
    });
    return aPhone<number>(await numberOf(ids.sideMatch), matchCardDoor(() => ids.sides, () => ids.sideMatch)).press(5, 4);
  },
  held: async () => {
    const rows = await prisma.teamScorecard.findMany({ where: { matchId: ids.sideMatch }, select: { teamId: true, strokes: true } });
    return { cards: rows.map((r) => cardLine(r.teamId === ids.blues ? "A" : "B", r.strokes)).sort(), holes: await matchLine(ids.sideMatch) };
  },
  landed: { cards: ["A 5:4", "B 5:5"], holes: ANN_WON_THE_5TH },
  clearRound: () => clearTheRound(ids.sides),
};

/** A card in no match, and the save a phone makes on it once it has heard the club take an earlier hole. */
export interface MedalWriter extends Writer {
  /** The card's key on its round, once a Clear has taken it. */
  key: () => string;
  door: Door<number>;
  /** A page opened on that card, told this number and drawn with this card (blank where none is said). */
  phone: (writeNo: number, drawn?: readonly (number | null)[]) => Phone<number>;
  /** Hole 4 is in and heard. The save is hole 5's, on the same page. */
  aLaterSave: () => Promise<Save>;
}
const later = async (phone: Phone<number>): Promise<Save> => {
  const fourth = await phone.press(4, 4).send();
  expect(fourth.ok, "CONTROL: hole 4 is in").toBe(true);
  phone.hears(fourth);
  return phone.press(5, 4);
};

/** The three cards in no match, each made of its door and of what the club holds of it. */
function medalWriter(card: Pick<MedalWriter, "name" | "stage" | "key" | "door"> & { cards: () => Promise<string[]> }): MedalWriter {
  const { name, stage, key, door, cards } = card;
  const phone = (writeNo: number, drawn?: readonly (number | null)[]) => aPhone<number>(writeNo, door, drawn);
  return {
    name, stage, key, door, phone,
    aSave: async () => phone(0).press(5, 4),
    aLaterSave: () => later(phone(0)),
    held: async () => ({ cards: (await cards()).sort(), holes: "" }),
    landed: { cards: ["A 5:4"], holes: "" },
    clearRound: () => clearTheRound(stage()),
  };
}

export const SIDE_IN_A_MEDAL = medalWriter({
  name: "a side's card in a medal (writeTeamCard)",
  stage: () => ids.scramble,
  key: () => `t:${ids.pair}:`,
  door: sideDoorFor(() => ids.pair, () => ""),
  cards: async () => (await prisma.teamScorecard.findMany({ where: { stageId: ids.scramble }, select: { strokes: true } })).map((r) => cardLine("A", r.strokes)),
});

/** zz-Ann's own ball in a four-ball medal: "A", and anybody else's card in that round "B". */
export const OWN_BALL = medalWriter({
  name: "a partner's own ball in a medal (writeTeamCard)",
  stage: () => ids.balls,
  key: () => `t:${ids.duo}:${ids.ann}`,
  door: sideDoorFor(() => ids.duo, () => ids.ann),
  cards: async () =>
    (await prisma.teamScorecard.findMany({ where: { stageId: ids.balls }, select: { playerId: true, strokes: true } })).map((r) => cardLine(r.playerId === ids.ann ? "A" : "B", r.strokes)),
});

export const STROKE_CARD = medalWriter({
  name: "a stroke card (writeScorecard)",
  stage: () => ids.medal,
  key: () => `p:${ids.ann}`,
  door: strokeDoorFor(() => ids.ann),
  cards: async () =>
    (await prisma.scorecard.findMany({ where: { stageId: ids.medal }, select: { playerId: true, strokes: true } })).map((r) => cardLine(r.playerId === ids.ann ? "A" : "B", r.strokes)),
});

/* ── The two steps every row is made of ─────────────────────────────────────────────────────────────────────────────── */

/** The save is in at the club, and its answer never reached the phone. */
export async function landsUnheard(writer: Writer, save: Save, landed: Held = writer.landed): Promise<void> {
  expect((await save.send()).ok, "CONTROL: the club took the save whose answer is lost").toBe(true);
  expect(await writer.held(), "CONTROL: and holds it").toEqual(landed);
}

/** The desk clears; the very same save goes again; the club still holds nothing, and the phone says which hole is not on the card. */
export async function clearedThenSentAgain(
  writer: Writer,
  save: Save,
  clear: () => Promise<{ ok: boolean; error?: string }>,
  /** No card and no hole, unless the round gives its players a blank card back. */
  nothing: Held = { cards: [], holes: writer.landed.holes === "" ? "" : NO_HOLE },
): Promise<void> {
  expect(await clear(), "CONTROL: it was cleared").toMatchObject({ ok: true });
  expect(await writer.held(), "CONTROL: nothing is left").toEqual(nothing);
  const again = await save.send();
  expect(await writer.held(), "a score the committee cleared came back by itself").toEqual(nothing);
  expect(again.says, "the phone says nothing of hole 5, so the player reads Sent over a score the club does not hold").toMatch(/\bholes? (?:\d+(?:,| and) )*5\b/i);
}

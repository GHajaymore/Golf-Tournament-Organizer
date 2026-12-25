import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { HoleResult } from "@/lib/domain";

/**
 * LOST SCORES, PART 2: THE HARD CASES, ON REAL ROWS (Test Engineer, 22 Dec 2026). Written before the build, by
 * somebody who is not the builder (STANDARDS t). Three faults on the launch list, each SERIOUS:
 *
 *   D19-LATE-SAVE     a delayed save never lands on top of a newer one
 *   D19-TAP-IN-SAVE   a tap made while a hole is saving is kept
 *   D19-AFTER-CLEAR   the tap after a lost Clear does not send the old card
 *
 * WHAT SHOULD HAPPEN is the design's, not this file's ("No score lost between saves", Part 2, rule 4.3): the club keeps
 * the person's NEWEST press on each hole. An older press arriving later writes nothing (line b2); a press of this page
 * that the club holds may be replaced by a later press of the same page (d1); a hole put back to what the club holds is
 * still that person's press and is sent (line B). After a Clear the club holds nothing, and a tap gives one hole (QA's
 * case 63: "his, the rest blank, and not asked").
 *
 * THE TABLE these rows are (Principal Engineer, 23 Dec 2026, "One score rule at the club", section 4), each at every door:
 *   row 1  a 5 is held on the way; the hole is put back to 4 and hole 10 played; that lands, then the 5       4
 *   row 2  the 5 lands and its answer is lost; the 4 is pressed again and sent                               4
 *   row 3  (n19) hole 3 is blank. Ann 5 with no signal; Ben 6, then clears it; Ann's 5 arrives          blank, and Ann is asked
 *   row 4  holes 1 to 3 are in; Clear lands and its answer is lost; hole 4 is tapped                    hole 4 alone
 *   row 5  the 5 lands and its answer is lost; the committee puts 4; the 5 is sent again                4, and hole 1 is named
 *   rows 6 to 9 are controls: 1 in order; a newer 6; the same send twice; row 3 with Ben on another hole.
 *
 * HOW THE SAVES ARE SENT. Each save goes through the club's own writer, exactly as the screen sends it today:
 *   Score entry's stroke card   saveScorecard(round, player, card, undefined, read)       (StrokePlayEntry)
 *   the round code's card       savePlayCard(card, { read })                              (PlayCardStep)
 *   a player's own card, and a  saveScorecard(round, player, card, revision)              (PlayerCard, GroupScoring)
 *     groupmate's, signed in      the whole card, compared by its content and not hole by hole
 *   a card in a match           saveMatchScorecard(match, slot, card, read)               (ScoreEntryClient)
 *                               savePlayMatchCard(match, card, { read })                  (PlayMatchStep)
 *   a side's card in a match    saveTeamScorecard(team, player, match, card, , read)      (TeamEntryClient)
 *   a tap card                  saveMatchHoles(match, holes, undefined, read)             (MatchKeeper's writer)
 *   Score entry's tapped match  saveMatchHoles(match, holes, startedFrom), clearMatch(match)   (ScoreEntryClient)
 *
 * WHAT THE RULE WILL BE TOLD. Main's saves carry no press number; the rule's do. Every save below therefore already says
 * which page made it, that page's last press on each hole, and how much of the card's writing the page had taken in
 * (`From`), counted by hand. Since 24 Dec 2026 the doors take it: it is handed on (`posted`) inside the doors' own `send`,
 * `other` and `clear`, the only places a save leaves this file; the steps and the right answers did not change. A row whose save is one
 * the rule's phone sends and main's does not ("the hole put back is still sent", line B) says so in its comment.
 *
 * "Two saves arriving out of order" is two calls in the order the club receives them; the one sent first is called
 * last. Nothing here waits on a clock.
 *
 * Row titles: RED = wrong on main today, for the reason the title gives; CONTROL and STAYS = right on main, and must stay
 * right (STAYS: a row of the table that this door already answers, because it compares the whole card).
 * Not run on this machine (STANDARDS q): every expectation is the design's, read by hand. Fixtures: one invented club
 * and tournament marked `zz-lost-scores-2`, invented players, `@example.invalid`, removed in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/lost-scores-part-2.audit.test.ts
 */

const prisma = new PrismaClient();
/** Not a prefix of the browser spec's mark (`zz-lost-scores-2-walk`), so neither clean-up can take the other's rows. */
const MARK = "zz-lost-scores-2-rows";
const EMAIL = `${MARK}.desk@example.invalid`;
const session = { email: EMAIL, name: `${MARK} desk`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({
  getPlaySession: async () => play,
  createPlaySession: async () => {},
  destroyPlaySession: async () => {},
}));

const { saveScorecard, saveMatchHoles, saveMatchScorecard, saveTeamScorecard, clearMatch } = await import("@/app/actions/tournament");
const { savePlayCard, savePlayMatchCard } = await import("@/app/actions/play");
const { cardRevision } = await import("@/lib/domain/pending-card");

type Card = (number | null)[];
const FOURS: Card = new Array(18).fill(4);
/** The front nine walked: fours, nothing after. Hole 1 is index 0, hole 10 is index 9. */
const FRONT: Card = FOURS.map((v, i) => (i < 9 ? v : null));
const withHole = (card: Card, index: number, value: number | null): Card => card.map((v, i) => (i === index ? value : v));

/** The front nine walked but for the 3rd, which nobody has scored: hole 3 is index 2. */
const HOLE_3_BLANK: Card = withHole(FRONT, 2, null);

/** What a save says of itself, beside the card (the design's `from`). */
interface From {
  /** The page that made it: one name for one open page. */
  page: string;
  /** That page's own presses, counted from 1 as they were made: the LAST one on each hole, by hole number. */
  presses: Record<number, number>;
  /** How many writes of this card, since the row laid it out, the page had taken in when it sent. */
  heard: number;
}
const by = (page: string, presses: Record<number, number>, heard = 0): From => ({ page, presses, heard });

/** One row's pages are its own: the tapped match is one database row for the whole file, and remembers the pages it has heard. */
let row = 0;
/** The tapped match's write number as the row laid it out: read at the row's first `givenHoles`, for the later ones are the committee's. */
let laidAt: number | null = null;
beforeEach(() => {
  row += 1;
  laidAt = null;
});
/**
 * `From` as a phone posts it (`domain/save-order.ts`). `writeNo` is the card's number now and `laid` the one it was laid out with: a
 * page has taken in the writes it heard and never a number the card has not had. (The committee's write here is one to the row
 * itself, which moves no number.)
 */
const posted = (from: From, holes: number, writeNo: number, laid: number) => ({
  p: `${from.page.toLowerCase().replace(/[^a-z0-9]/g, "")}x${String(row).padStart(4, "0")}`,
  seen: Math.min(laid + from.heard, writeNo),
  n: Array.from({ length: holes }, (_, i) => from.presses[i + 1] ?? null),
});
/** For a card: `given` lays out a new row each time, so it starts at 0. */
const cardSays = async (from: From, held: Promise<{ writeNo: number } | null>) => posted(from, 18, (await held)?.writeNo ?? 0, 0);

/** What a door answers, read one way: taken or not, the club's card where it was not, and the holes it names (`notIn`). */
interface Answer {
  ok: boolean;
  club: Card | undefined;
  notIn: readonly number[] | undefined;
}
const notInOf = (res: object) => (res as { notIn?: readonly number[] }).notIn;

const ids = {
  org: "", event: "", stroke: "", taps: "", ann: "", ben: "", match: "",
  cards: "", cardMatch: "", sides: "", sideMatch: "", annsSide: "",
};
/** The tapped round's length, read from the row the fixture made. */
let tapHoles = 0;

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  if (orgs.length === 0) return;
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} Winter Medal`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${MARK}-${process.pid}-${Date.now()}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during",
      playerAccess: "code",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = event.id;
  session.eventId = event.id;
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${MARK} desk`, role: "admin" } });
  ids.stroke = (
    await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })
  ).id;
  // Kept by tapping who won each hole (no `scoreInput`: a gross match round's own answer is hole results).
  const taps = await prisma.stage.create({ data: { eventId: event.id, position: 1, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 9 } });
  ids.taps = taps.id;
  tapHoles = taps.holes;
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${MARK} flight`, position: 0 } });
  const player = (who: string, seed: number) =>
    prisma.player.create({ data: { eventId: event.id, groupId: group.id, name: `${MARK} ${who}`, email: `${MARK}.${who.toLowerCase()}@example.invalid`, handicap: 0, seed, status: "confirmed" } });
  ids.ann = (await player("Ann", 1)).id;
  ids.ben = (await player("Ben", 2)).id;
  ids.match = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: taps.id, groupId: group.id, round: 1, playerAId: ids.ann, playerBId: ids.ben, holes: JSON.stringify(new Array(tapHoles).fill(null)) },
    })
  ).id;
  // The same two in a match kept on stroke cards: one card each, and the app works out who won each hole.
  ids.cards = (
    await prisma.stage.create({
      data: { eventId: event.id, position: 2, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", scoreInput: "gross-cards", lineupPublished: true },
    })
  ).id;
  ids.cardMatch = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: ids.cards, groupId: group.id, round: 1, playerAId: ids.ann, playerBId: ids.ben, holes: JSON.stringify(new Array(18).fill(null)) },
    })
  ).id;
  // And a four-ball, each partner keeping their own ball on a card.
  ids.sides = (
    await prisma.stage.create({
      data: { eventId: event.id, position: 3, type: "Team Session", format: "Four-Ball", holes: 18, scoringBasis: "gross", matchKeptBy: "cards", lineupPublished: true },
    })
  ).id;
  const carrier = await prisma.group.create({ data: { eventId: event.id, name: "Four-Ball", position: 1, stageId: ids.sides, isCarrier: true } });
  const side = async (name: string, members: string[]) =>
    (
      await prisma.team.create({
        data: { eventId: event.id, stageId: ids.sides, name: `${MARK} ${name}`, clubGroupId: group.id, members: { create: members.map((playerId, position) => ({ playerId, position })) } },
      })
    ).id;
  ids.annsSide = await side("blues", [ids.ann, (await player("Cal", 3)).id]);
  const whites = await side("whites", [ids.ben, (await player("Dee", 4)).id]);
  ids.sideMatch = (
    await prisma.match.create({
      data: {
        eventId: event.id, stageId: ids.sides, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: ids.annsSide, teamBId: whites,
        holes: JSON.stringify(new Array(18).fill(null)),
      },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/* ── A card of scores, at every door that stores one ──────────────────────────────────────────────────────────────── */

const asDesk = () => {
  session.role = session.viewRole = "admin";
};
const asAnnsPhone = (stageId: string) => {
  play = { eventId: ids.event, stageId, playerId: ids.ann, playerName: `${MARK} Ann`, roundLabel: "Round 1" };
};

interface CardDoor {
  name: string;
  /** Who holds the phone at this door. */
  who: string;
  /**
   * The door is told a revision and not a read: it compares the WHOLE card by its content, and refuses it over any hole.
   * A phone refused over a hole it never touched takes the club's card in and sends its own holes again (`sendOn`).
   */
  whole: boolean;
  /** Ann's card as the club holds it, set to `card`. */
  given: (card: Card) => Promise<void>;
  held: () => Promise<Card>;
  /** The committee at its desk: a write to the row, which is all another door is to these writers. */
  committee: (card: Card) => Promise<unknown>;
  /** One save as this door's screen sends it: the card it holds, the card it read, and what it says of itself. */
  send: (card: Card, read: Card, from: From) => Promise<Answer>;
  /** The same card from Ben's phone, or the desk: somebody else's page, naming what IT read. */
  other: (card: Card, read: Card, from: From) => Promise<Answer>;
}

const strokeRow = {
  given: async (card: Card) => {
    await prisma.scorecard.deleteMany({ where: { stageId: ids.stroke, playerId: ids.ann } });
    await prisma.scorecard.create({ data: { eventId: ids.event, stageId: ids.stroke, playerId: ids.ann, strokes: JSON.stringify(card), status: "entered" } });
  },
  held: async () => JSON.parse((await prisma.scorecard.findFirstOrThrow({ where: { stageId: ids.stroke, playerId: ids.ann } })).strokes) as Card,
  committee: (card: Card) => prisma.scorecard.updateMany({ where: { stageId: ids.stroke, playerId: ids.ann }, data: { strokes: JSON.stringify(card) } }),
};
const strokeSays = (from: From) =>
  cardSays(from, prisma.scorecard.findUnique({ where: { stageId_playerId: { stageId: ids.stroke, playerId: ids.ann } }, select: { writeNo: true } }));
const deskStroke = async (card: Card, read: Card, from: From): Promise<Answer> => {
  asDesk();
  const res = await saveScorecard(ids.stroke, ids.ann, card, undefined, read, { from: await strokeSays(from) });
  return { ok: res.ok, club: res.ok ? undefined : res.conflict.strokes, notIn: notInOf(res) };
};

const matchCardRow = {
  given: async (card: Card) => {
    await prisma.matchScorecard.deleteMany({ where: { matchId: ids.cardMatch } });
    await prisma.matchScorecard.create({ data: { eventId: ids.event, matchId: ids.cardMatch, slot: "A", strokes: JSON.stringify(card) } });
  },
  held: async () => JSON.parse((await prisma.matchScorecard.findUniqueOrThrow({ where: { matchId_slot: { matchId: ids.cardMatch, slot: "A" } } })).strokes) as Card,
  committee: (card: Card) => prisma.matchScorecard.updateMany({ where: { matchId: ids.cardMatch, slot: "A" }, data: { strokes: JSON.stringify(card) } }),
};
const matchCardSays = (from: From) =>
  cardSays(from, prisma.matchScorecard.findUnique({ where: { matchId_slot: { matchId: ids.cardMatch, slot: "A" } }, select: { writeNo: true } }));
/** The last row of this file sends no order: it asks what the door does without one. */
const deskMatchCard = async (card: Card, read: Card, from?: From): Promise<Answer> => {
  asDesk();
  const res = await saveMatchScorecard(ids.cardMatch, "A", card, read, undefined, undefined, undefined, undefined, from && (await matchCardSays(from)));
  return { ok: res.ok, club: !res.ok && "theirs" in res ? res.theirs : undefined, notIn: notInOf(res) };
};

const sideCardRow = {
  given: async (card: Card) => {
    await prisma.teamScorecard.deleteMany({ where: { matchId: ids.sideMatch } });
    await prisma.teamScorecard.create({
      data: { eventId: ids.event, stageId: ids.sides, matchId: ids.sideMatch, teamId: ids.annsSide, playerId: ids.ann, strokes: JSON.stringify(card), pickedUp: "[]" },
    });
  },
  held: async () => JSON.parse((await prisma.teamScorecard.findFirstOrThrow({ where: { matchId: ids.sideMatch, playerId: ids.ann } })).strokes) as Card,
  committee: (card: Card) => prisma.teamScorecard.updateMany({ where: { matchId: ids.sideMatch, playerId: ids.ann }, data: { strokes: JSON.stringify(card) } }),
};
const deskSideCard = async (card: Card, read: Card, from: From): Promise<Answer> => {
  asDesk();
  const says = await cardSays(from, prisma.teamScorecard.findFirst({ where: { matchId: ids.sideMatch, playerId: ids.ann }, select: { writeNo: true } }));
  const res = await saveTeamScorecard(ids.annsSide, ids.ann, ids.sideMatch, card, undefined, read, undefined, says);
  return { ok: res.ok, club: res.theirs?.map((c) => (typeof c === "number" ? c : null)), notIn: notInOf(res) };
};

const CARD_DOORS: CardDoor[] = [
  { name: "Score entry's stroke card (a helper at the desk)", who: "the helper", whole: false, ...strokeRow, send: deskStroke, other: deskStroke },
  {
    name: "the round code's own card (Ann's phone)",
    who: "Ann",
    whole: false,
    ...strokeRow,
    send: async (card, read, from) => {
      asAnnsPhone(ids.stroke);
      const res = await savePlayCard(card, { read, from: await strokeSays(from) });
      return { ok: res.ok, club: res.ok ? undefined : res.card, notIn: notInOf(res) };
    },
    other: deskStroke,
  },
  {
    // Signed in as staff: who may write whose card is asked before the card is judged, and is tested where it is asked.
    name: "a player's own card, signed in (the whole card and its revision)",
    who: "Ann",
    whole: true,
    ...strokeRow,
    send: async (card, read, from) => {
      asDesk();
      const res = await saveScorecard(ids.stroke, ids.ann, card, cardRevision(read), undefined, { from: await strokeSays(from) });
      return { ok: res.ok, club: res.ok ? undefined : res.conflict.strokes, notIn: notInOf(res) };
    },
    other: deskStroke,
  },
  { name: "Score entry's card in a match (a helper at the desk)", who: "the helper", whole: false, ...matchCardRow, send: deskMatchCard, other: deskMatchCard },
  {
    name: "the round code's card in a match (Ann's phone)",
    who: "Ann",
    whole: false,
    ...matchCardRow,
    send: async (card, read, from) => {
      asAnnsPhone(ids.cards);
      const res = await savePlayMatchCard(ids.cardMatch, card, { read, from: await matchCardSays(from) });
      return { ok: res.ok, club: res.ok ? undefined : res.card, notIn: notInOf(res) };
    },
    other: deskMatchCard,
  },
  { name: "Score entry's card for a side in a four-ball match", who: "the helper", whole: false, ...sideCardRow, send: deskSideCard, other: deskSideCard },
];

/**
 * A save nobody disputes a hole of. A door that compares the whole card may refuse it over a hole this page never touched:
 * the phone then takes the club's card in and sends its own holes on top of it, by itself (`useClubCard`). Nobody is asked.
 */
async function sendOn(door: CardDoor, card: Card, read: Card, from: From): Promise<Answer> {
  const first = await door.send(card, read, from);
  if (first.ok || !door.whole || !first.club) return first;
  const club = first.club;
  const mine = card.map((v, i) => (v === read[i] ? (club[i] ?? null) : v));
  return door.send(mine, club, { ...from, heard: from.heard + 1 });
}

const FIVE_ON_1 = withHole(FRONT, 0, 5);
const SIX_ON_1 = withHole(FRONT, 0, 6);
/** Hole 1 put back to 4, and a 5 on hole 10. */
const PUT_BACK_AND_10 = withHole(FRONT, 9, 5);
const FIVE_ON_1_AND_10 = withHole(FIVE_ON_1, 9, 5);
/** Hole 3, which was blank: Ann's 5, and Ben's 6. */
const FIVE_ON_3 = withHole(HOLE_3_BLANK, 2, 5);
const SIX_ON_3 = withHole(HOLE_3_BLANK, 2, 6);

for (const door of CARD_DOORS) {
  describe(`D19-LATE-SAVE at ${door.name}: a delayed save never lands on top of a newer one`, () => {
    it(`${door.whole ? "STAYS" : "RED"}: a 5 on hole 1 is held on the way; ${door.who} puts it back to 4 and plays hole 10; that save lands first, then the 5: hole 1 is 4`, async () => {
      await door.given(FRONT);
      // Sent first, from FRONT: the 5. Held on the way.
      // Sent second, from FRONT as well (the 5 was never answered): hole 1 back to 4, and hole 10.
      const newer = await door.send(PUT_BACK_AND_10, FRONT, by("page 1", { 1: 2, 10: 3 }));
      expect(newer.ok, "CONTROL: the newer save is taken").toBe(true);
      expect((await door.held())[9], "CONTROL: the newer save's hole 10 is at the club").toBe(5);
      // The 5 arrives now. It is older than the 4 on the same hole.
      await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }));
      const card = await door.held();
      expect(card[0], `the delayed 5 landed on top of ${door.who}'s newer 4`).toBe(4);
      expect(card[9], "the newer save's hole 10 was lost").toBe(5);
    });

    it(`RED: a 5 on hole 1 is held on the way; ${door.who} puts it back to 4 and touches nothing else; that press lands first, then the 5: hole 1 is 4`, async () => {
      await door.given(FRONT);
      // The put-back is the rule's own save (line B): it says what the club already holds, and it is a press all the same.
      expect((await door.send(FRONT, FRONT, by("page 1", { 1: 2 }))).ok, "CONTROL: the newer press is taken").toBe(true);
      await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }));
      expect((await door.held())[0], `the delayed 5 landed on top of ${door.who}'s newer 4`).toBe(4);
    });

    it("CONTROL: the same two saves arriving in the order they were sent, the first answered: the last word, 4, stands", async () => {
      await door.given(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }))).ok).toBe(true);
      // Answered, so the next save read the 5.
      expect((await door.send(PUT_BACK_AND_10, FIVE_ON_1, by("page 1", { 1: 2, 10: 3 }, 1))).ok).toBe(true);
      expect(await door.held()).toEqual(PUT_BACK_AND_10);
    });

    it("CONTROL: a delayed 5 arrives after a newer 6 sent from the same card: the 6 stands", async () => {
      await door.given(FRONT);
      expect((await door.send(SIX_ON_1, FRONT, by("page 1", { 1: 2 }))).ok, "CONTROL: the 6 is taken").toBe(true);
      await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }));
      expect((await door.held())[0], "the delayed 5 went over the newer 6").toBe(6);
    });

    it("CONTROL: the same save arrives twice: taken both times, and the card is as it was after the first", async () => {
      await door.given(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }))).ok).toBe(true);
      expect((await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }))).ok, "the same save sent again was refused").toBe(true);
      expect(await door.held()).toEqual(FIVE_ON_1);
    });

    it(`RED: ${door.who}'s 5 reached the club and its answer was lost; the committee put hole 1 back to 4; the 5 is sent again: the committee's 4 stands`, async () => {
      await door.given(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }))).ok, "CONTROL: the 5 reached the club").toBe(true);
      // Its answer never reached the phone. The committee, later, corrects hole 1.
      await door.committee(FRONT);
      // The same press, sent again because no answer came (the phone still reads FRONT).
      const again = await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }));
      expect((await door.held())[0], "a copy of an older press went over the committee's newer correction").toBe(4);
      // The Golf ruling's Q1 (22 Dec): the answer names the hole whose press here is not what the club holds, so the phone can
      // say "Your 5 is not on the card". Named as the hole NUMBER, as the ruling's sentences and the server's log name it.
      expect(again.notIn ?? [], `the answer does not name hole 1, so ${door.who}'s phone cannot say the 5 is not on the card`).toContain(1);
    });

    it("CONTROL, signal fine: the 5 answered, the committee put it back to 4, the next hole leaves hole 1 at 4", async () => {
      await door.given(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }))).ok).toBe(true);
      await door.committee(FRONT);
      // The phone heard the 5, so it reads it; hole 10 is the only change.
      expect((await sendOn(door, FIVE_ON_1_AND_10, FIVE_ON_1, by("page 1", { 1: 1, 10: 2 }, 1))).ok).toBe(true);
      const card = await door.held();
      expect(card[0], "the next hole undid the committee's correction").toBe(4);
      expect(card[9]).toBe(5);
    });
  });

  describe(`D19-TAP-IN-SAVE at ${door.name}: a tap made while a hole is saving is kept`, () => {
    it(`RED: a 5 on hole 1 reaches the club and its answer is lost; while it saves ${door.who} puts hole 1 back to 4, and that press is sent: hole 1 is 4`, async () => {
      await door.given(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }))).ok, "CONTROL: the 5 reached the club").toBe(true);
      // The answer is lost, so the phone still reads FRONT. The press back to 4 is Part 2's (line B: a hole put back to
      // what the club last said is still sent, with its mark). Main's phone sends nothing here at all: the same loss.
      await door.send(FRONT, FRONT, by("page 1", { 1: 2 }));
      expect((await door.held())[0], `the 4 ${door.who} pressed while the 5 was saving is not at the club`).toBe(4);
    });

    it("CONTROL: the 5 is answered, then hole 1 is put back to 4: hole 1 is 4", async () => {
      await door.given(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }))).ok).toBe(true);
      expect((await door.send(FRONT, FIVE_ON_1, by("page 1", { 1: 2 }, 1))).ok).toBe(true);
      expect((await door.held())[0]).toBe(4);
    });

    it("CONTROL: a tap on ANOTHER hole while the 5 saves with its answer lost: both are at the club", async () => {
      await door.given(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT, by("page 1", { 1: 1 }))).ok).toBe(true);
      await sendOn(door, FIVE_ON_1_AND_10, FRONT, by("page 1", { 1: 1, 10: 2 }));
      expect(await door.held()).toEqual(FIVE_ON_1_AND_10);
    });
  });

  describe(`n19 at ${door.name}: a hole somebody else has scored and cleared is not the blank this phone read`, () => {
    it(`RED: hole 3 is blank; ${door.who} enters 5 with no signal; Ben enters 6 and clears it; the 5 arrives: hole 3 is blank, and ${door.who} is asked`, async () => {
      await door.given(HOLE_3_BLANK);
      // The 5 is pressed on the blank card and cannot leave the phone.
      // Ben, on another page that read the same blank card: 6, answered, and then that hole cleared.
      expect((await door.other(SIX_ON_3, HOLE_3_BLANK, by("Ben's page", { 3: 1 }))).ok, "CONTROL: Ben's 6 is taken").toBe(true);
      expect((await door.held())[2], "CONTROL: Ben's 6 is at the club").toBe(6);
      expect((await door.other(HOLE_3_BLANK, SIX_ON_3, by("Ben's page", { 3: 2 }, 1))).ok, "CONTROL: Ben's clearing is taken").toBe(true);
      expect((await door.held())[2], "CONTROL: Ben cleared hole 3").toBeNull();
      // The signal is back. The phone read a blank and the club holds a blank, and they are not the same blank.
      const late = await door.send(FIVE_ON_3, HOLE_3_BLANK, by("page 1", { 3: 1 }));
      expect((await door.held())[2], `${door.who}'s earlier 5 went over the hole Ben had cleared since`).toBeNull();
      expect(late.ok, `${door.who} was told the 5 is in, and was not asked`).toBe(false);
      expect(late.club, "the answer does not carry the club's card, so there is nothing to ask with").toEqual(HOLE_3_BLANK);
    });

    it(`CONTROL: the same, and Ben scores another hole only: ${door.who}'s 5 is written, and Ben's hole stands`, async () => {
      await door.given(HOLE_3_BLANK);
      expect((await door.other(withHole(HOLE_3_BLANK, 11, 4), HOLE_3_BLANK, by("Ben's page", { 12: 1 }))).ok, "CONTROL: Ben's hole 12 is taken").toBe(true);
      expect((await sendOn(door, FIVE_ON_3, HOLE_3_BLANK, by("page 1", { 3: 1 }))).ok, "a 5 nobody disputes was put to a person").toBe(true);
      expect(await door.held()).toEqual(withHole(FIVE_ON_3, 11, 4));
    });
  });
}

/* ── A match kept by tapping who won each hole ────────────────────────────────────────────────────────────────────── */

const blank = (): HoleResult[] => new Array<HoleResult>(tapHoles).fill(null);
/** `blank()` with the first holes set, in order: card("A", "B") is hole 1 to Ann, hole 2 to Ben. */
const card = (...first: HoleResult[]): HoleResult[] => first.concat(blank()).slice(0, tapHoles);
/** The match as the club holds it, a letter a hole and "-" for a blank: "AB-------". */
const clubHoles = async () => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { holes: true } });
  return (JSON.parse(m.holes) as HoleResult[]).map((h) => h ?? "-").join("");
};
const holesAre = (s: string) => s.padEnd(tapHoles, "-");
async function givenHoles(holes: HoleResult[]) {
  const laid = await prisma.match.update({
    where: { id: ids.match },
    data: { holes: JSON.stringify(holes), resultOnly: "", forfeitedBy: "", scoredAt: null, scoreStatus: "pending", confirmedById: null, confirmedBy: "" },
  });
  laidAt ??= laid.writeNo;
}
const tapsSay = async (from: From) => {
  const { writeNo } = await prisma.match.findUniqueOrThrow({ where: { id: ids.match }, select: { writeNo: true } });
  return posted(from, tapHoles, writeNo, laidAt ?? writeNo);
};
/** What a tapped door answers: taken or not, and the holes it names (`notIn`). */
type TapAnswer = { ok: boolean; notIn: readonly number[] | undefined };

interface TapDoor {
  name: string;
  /**
   * One save as this door's screen sends it: the holes it holds, and the cards the club may have held when it was made. The
   * first is the last one the club answered, then each one sent since with no answer, and the card just before this tap.
   */
  send: (holes: HoleResult[], starts: HoleResult[][], from: From) => Promise<TapAnswer>;
}
/** A tap card's save, as `MatchKeeper` sends it: the holes it holds and the holes it last heard the club hold. */
const tapCard: TapDoor = {
  name: "the tap card (a match kept by tapping, a player's phone)",
  send: async (holes, starts, from) => {
    const res = await saveMatchHoles(ids.match, holes, undefined, starts[0], undefined, undefined, await tapsSay(from));
    return { ok: res.ok, notIn: notInOf(res) };
  },
};
/** Score entry's tapped match names every card it may have STARTED FROM (`startingCards`, ScoreEntryClient). */
const deskTapCard: TapDoor = {
  name: "Score entry's tapped match (the desk)",
  send: async (holes, starts, from) => {
    const res = await saveMatchHoles(ids.match, holes, starts, undefined, undefined, undefined, await tapsSay(from));
    return { ok: res.ok, notIn: notInOf(res) };
  },
};

describe("the tap card (a match kept by tapping): the same rule", () => {
  beforeEach(asDesk);

  it("D19-LATE-SAVE RED: hole 1 to Ben is held on the way; it is put back to Ann and hole 2 is tapped; that lands first, then the old one: hole 1 is Ann's", async () => {
    await givenHoles(card("A"));
    const newer = await tapCard.send(card("A", "A"), [card("A")], by("page 1", { 1: 2, 2: 3 }));
    expect(newer.ok, "CONTROL: the newer save is taken").toBe(true);
    await tapCard.send(card("B"), [card("A")], by("page 1", { 1: 1 }));
    expect(await clubHoles(), "the delayed tap took hole 1 from the side that won it last").toBe(holesAre("AA"));
  });

  it("D19-LATE-SAVE CONTROL: the same two saves in the order sent, the first answered: hole 1 is Ann's", async () => {
    await givenHoles(card("A"));
    expect((await tapCard.send(card("B"), [card("A")], by("page 1", { 1: 1 }))).ok).toBe(true);
    expect((await tapCard.send(card("A", "A"), [card("B")], by("page 1", { 1: 2, 2: 3 }, 1))).ok).toBe(true);
    expect(await clubHoles()).toBe(holesAre("AA"));
  });

  it("D19-TAP-IN-SAVE RED: hole 1 is Ben's; a tap giving it to Ann reaches the club, its answer lost; while it saves it is given back to Ben, and that press is sent: Ben's", async () => {
    await givenHoles(card("B"));
    expect((await tapCard.send(card("A"), [card("B")], by("page 1", { 1: 1 }))).ok, "CONTROL: the tap reached the club").toBe(true);
    // Part 2's phone sends the press back (line B); main's sends nothing new. Either way the club must end with Ben's.
    await tapCard.send(card("B"), [card("B")], by("page 1", { 1: 2 }));
    expect(await clubHoles(), "the tap made while hole 1 was saving is lost").toBe(holesAre("B"));
  });

  it("D19-TAP-IN-SAVE CONTROL: the tap to Ann is answered, then hole 1 is given back to Ben: Ben's", async () => {
    await givenHoles(card("B"));
    expect((await tapCard.send(card("A"), [card("B")], by("page 1", { 1: 1 }))).ok).toBe(true);
    expect((await tapCard.send(card("B"), [card("A")], by("page 1", { 1: 2 }, 1))).ok).toBe(true);
    expect(await clubHoles()).toBe(holesAre("B"));
  });
});

describe("Score entry's tapped match: the tap made while a hole is saving", () => {
  beforeEach(asDesk);

  it("D19-TAP-IN-SAVE STAYS: hole 1 is Ben's; a tap giving it to Ann reaches the club, its answer lost; it is given back to Ben: Ben's", async () => {
    await givenHoles(card("B"));
    expect((await deskTapCard.send(card("A"), [card("B")], by("page 1", { 1: 1 }))).ok, "CONTROL: the tap reached the club").toBe(true);
    // The desk names the unanswered card among those it may have started from, so its own later tap goes over it.
    expect((await deskTapCard.send(card("B"), [card("B"), card("A"), card("A")], by("page 1", { 1: 2 }))).ok).toBe(true);
    expect(await clubHoles()).toBe(holesAre("B"));
  });
});

for (const door of [tapCard, deskTapCard]) {
  describe(`one score rule at ${door.name}`, () => {
    beforeEach(asDesk);

    it("D19-LATE-SAVE RED: hole 1 to Ben is held on the way; it is put back to Ann and nothing else is tapped; that press lands first, then the old one: Ann's", async () => {
      await givenHoles(card("A"));
      // The put-back is the rule's own save (line B): it says what the club already holds, and it is a press all the same.
      expect((await door.send(card("A"), [card("A"), card("B"), card("B")], by("page 1", { 1: 2 }))).ok, "CONTROL: the newer press is taken").toBe(true);
      await door.send(card("B"), [card("A")], by("page 1", { 1: 1 }));
      expect(await clubHoles(), "the delayed tap took hole 1 from the side that won it last").toBe(holesAre("A"));
    });

    it("D19-LATE-SAVE RED: a tap giving hole 1 to Ben reaches the club, its answer lost; the committee puts it back to Ann; the tap is sent again: Ann's, and hole 1 is named", async () => {
      await givenHoles(card("A"));
      expect((await door.send(card("B"), [card("A")], by("page 1", { 1: 1 }))).ok, "CONTROL: the tap reached the club").toBe(true);
      await givenHoles(card("A"));
      const again = await door.send(card("B"), [card("A")], by("page 1", { 1: 1 }));
      expect(await clubHoles(), "a copy of an older tap went over the committee's newer correction").toBe(holesAre("A"));
      expect(again.notIn ?? [], "the answer does not name hole 1, so nobody is told the tap is not on the card").toContain(1);
    });

    it("n19 RED: hole 3 is blank; it is tapped to Ann with no signal; Ben's phone gives it to Ben and clears it; the first tap arrives: hole 3 is blank, and the first scorer is asked", async () => {
      const blank3 = card("A", "B");
      await givenHoles(blank3);
      expect((await tapCard.send(card("A", "B", "B"), [blank3], by("Ben's page", { 3: 1 }))).ok, "CONTROL: Ben's tap is taken").toBe(true);
      expect(await clubHoles(), "CONTROL: Ben's tap is at the club").toBe(holesAre("ABB"));
      expect((await tapCard.send(blank3, [card("A", "B", "B")], by("Ben's page", { 3: 2 }, 1))).ok, "CONTROL: Ben's clearing is taken").toBe(true);
      expect(await clubHoles(), "CONTROL: Ben cleared hole 3").toBe(holesAre("AB"));
      const late = await door.send(card("A", "B", "A"), [blank3], by("page 1", { 3: 1 }));
      expect(await clubHoles(), "the earlier tap went over the hole Ben had cleared since").toBe(holesAre("AB"));
      expect(late.ok, "the first scorer was told the tap is in, and was not asked").toBe(false);
    });

    it("n19 CONTROL: the same, and Ben gives another hole only: Ben's hole stands, and nothing is called in that is not", async () => {
      const blank3 = card("A", "B");
      await givenHoles(blank3);
      expect((await tapCard.send(card("A", "B", null, "B"), [blank3], by("Ben's page", { 4: 1 }))).ok, "CONTROL: Ben's tap on hole 4 is taken").toBe(true);
      const late = await door.send(card("A", "B", "A"), [blank3], by("page 1", { 3: 1 }));
      // The tap card writes hole 3 beside Ben's. Score entry compares the whole match today and is refused in words: either keeps Ben's.
      if (door === tapCard) expect(late.ok, "a tap nobody disputes was put to a person").toBe(true);
      expect(await clubHoles()).toBe(holesAre(late.ok ? "ABAB" : "AB-B"));
    });
  });
}

/* ── Score entry's tapped match, and its Clear ────────────────────────────────────────────────────────────────────── */

/**
 * The desk presses Clear, and the club runs it. It names what is on the match (`unnamedByClear`), as Score entry's does, and says
 * which page pressed it and when: "page 1", its first press, on every hole.
 */
const clear = async (matchId: string) => {
  const { holes, writeNo } = await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true, writeNo: true } });
  const onIt = await prisma.matchScorecard.findMany({ where: { matchId }, select: { slot: true, strokes: true } });
  const shown = JSON.parse(holes) as HoleResult[];
  const strokes = { A: [] as Card[], B: [] as Card[] };
  for (const one of onIt) strokes[one.slot === "B" ? "B" : "A"].push(JSON.parse(one.strokes) as Card);
  const first = Object.fromEntries(shown.map((_, i) => [i + 1, 1]));
  const { ok, error } = await clearMatch(matchId, undefined, [shown], "", strokes, undefined, posted(by("page 1", first), shown.length, writeNo, writeNo));
  return ok ? { ok } : { ok, error };
};

/**
 * The cards the desk names (`deskTapCard`) after Clear with its answer lost: the blank card is "unknown"
 * (`settle(id, seq, empty, "unknown")` in `doClear`) and the screen still shows the old holes, because Clear is not shown
 * before its answer.
 */
describe("D19-AFTER-CLEAR at Score entry's tapped match: the tap after a lost Clear does not send the old card", () => {
  beforeEach(asDesk);

  it("RED: holes 1 to 3 are in; Clear is pressed, the club clears the match and the answer is lost; hole 4 is tapped to Ann: holes 1 to 3 blank, hole 4 hers, nobody asked", async () => {
    const old = card("A", "B", "H");
    await givenHoles(old);
    expect(await clear(ids.match), "CONTROL: the club ran the Clear").toEqual({ ok: true });
    expect(await clubHoles(), "CONTROL: the club holds no hole").toBe(holesAre(""));
    // The screen never heard: it still shows the old holes, and the tap adds hole 4 to them.
    const res = await deskTapCard.send(card("A", "B", "H", "A"), [old, blank(), old], by("page 1", { 4: 2 }));
    expect(await clubHoles(), "the tap after the lost Clear sent the old card back: holes 1 to 3 returned").toBe(holesAre("---A"));
    expect(res.ok, "the person was asked about a match only he had changed").toBe(true);
  });

  it("CONTROL: the Clear is answered; hole 4 is tapped to Ann: hole 4 alone", async () => {
    await givenHoles(card("A", "B", "H"));
    expect(await clear(ids.match)).toEqual({ ok: true });
    expect((await deskTapCard.send(card(null, null, null, "A"), [blank()], by("page 1", { 4: 2 }, 1))).ok).toBe(true);
    expect(await clubHoles()).toBe(holesAre("---A"));
  });

  it("CONTROL: the Clear never reached the club; hole 4 is tapped: the match the club still holds, and hole 4", async () => {
    const old = card("A", "B", "H");
    await givenHoles(old);
    // Nothing is cleared here: it was lost on the way there. The screen counts it unknown all the same.
    expect((await deskTapCard.send(card("A", "B", "H", "A"), [old, blank(), old], by("page 1", { 4: 2 }))).ok).toBe(true);
    expect(await clubHoles()).toBe(holesAre("ABHA"));
  });

  it("CONTROL, the other phone: the lost Clear landed, Ben's phone then gave hole 1 to Ben; the desk's tap on hole 4 does not undo Ben's hole", async () => {
    const old = card("A", "B", "H");
    await givenHoles(old);
    expect(await clear(ids.match)).toEqual({ ok: true });
    // Ben's tap card, which heard the Clear (a blank match), gives hole 1 to Ben.
    expect((await tapCard.send(card("B"), [blank()], by("Ben's page", { 1: 1 }, 1))).ok, "CONTROL: Ben's tap is taken").toBe(true);
    const res = await deskTapCard.send(card("A", "B", "H", "A"), [old, blank(), old], by("page 1", { 4: 2 }));
    const holes = await clubHoles();
    expect(holes[0], "the desk's tap took Ben's hole 1 away").toBe("B");
    expect(holes.slice(1, 3), "the desk's tap brought cleared holes back").toBe("--");
    // Today this save is refused whole ("changed elsewhere"); Part 2 may write hole 4 and keep Ben's: either keeps Ben's.
    if (res.ok) expect(holes[3], "said to be taken, and hole 4 is not there").toBe("A");
  });
});

describe("D19-AFTER-CLEAR at Score entry's card in a match (kept on stroke cards)", () => {
  // The writer is told what the screen read, so the holes not touched since stay as the Clear left them.
  it("STAYS: holes 1 to 3 are on the card; Clear lands and its answer is lost; hole 4 is typed: hole 4 alone, nobody asked", async () => {
    const old: Card = new Array<number | null>(18).fill(null).map((_, i) => (i < 3 ? 4 : null));
    await matchCardRow.given(old);
    asDesk();
    expect(await clear(ids.cardMatch), "CONTROL: the club ran the Clear").toEqual({ ok: true });
    expect(await prisma.matchScorecard.count({ where: { matchId: ids.cardMatch } }), "CONTROL: the Clear took the card").toBe(0);
    const res = await deskMatchCard(withHole(old, 3, 5), old);
    expect(res.ok, "the person was asked about a match only they had changed").toBe(true);
    expect(await matchCardRow.held(), "the score after the lost Clear sent the old card back").toEqual(withHole(new Array<number | null>(18).fill(null), 3, 5));
  });
});

/** A singles card's row is in `a-press-on-the-whole-match-in-its-order.audit.test.ts`. */
describe("D19-AFTER-CLEAR at a side's card in a four-ball match", () => {
  it("a stroke from before the Clear arrives after it: it is named as not in, and no blank card is made for it", async () => {
    const none = new Array<number | null>(18).fill(null);
    await prisma.teamScorecard.deleteMany({ where: { matchId: ids.sideMatch } });
    asDesk();
    expect(await clear(ids.sideMatch), "CONTROL: the club ran the Clear").toEqual({ ok: true });
    const late = await deskSideCard(withHole(none, 0, 4), none, by("page 1", { 1: 1 }));
    expect([late.ok, late.notIn]).toEqual([true, [1]]);
    expect(await prisma.teamScorecard.count({ where: { matchId: ids.sideMatch } }), "a card nobody has a score on").toBe(0);
  });
});

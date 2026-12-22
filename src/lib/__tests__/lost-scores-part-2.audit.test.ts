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
 * HOW THE SAVES ARE SENT. Each save goes through the club's own writer, exactly as the screen sends it today:
 *   Score entry's stroke card   saveScorecard(round, player, card, undefined, read)       (StrokePlayEntry)
 *   the round code's card       savePlayCard(card, { read })                              (PlayCardStep)
 *   a tap card                  saveMatchHoles(match, holes, undefined, read)             (MatchKeeper's writer)
 *   Score entry's tapped match  saveMatchHoles(match, holes, startedFrom), clearMatch(match)   (ScoreEntryClient)
 * Main's saves carry no press number. Part 2 adds one to every save (`SaveFrom`), so the builder adds it to `send`
 * below, the ONE place a save leaves this file; the steps and the right answers do not change. A row whose save is
 * one Part 2's phone sends and main's does not ("the hole put back is still sent", line B) says so in its comment.
 *
 * "Two saves arriving out of order" is two calls in the order the club receives them; the one sent first is called
 * last. Nothing here waits on a clock.
 *
 * Row titles: RED = wrong on main today, for the reason the title gives; CONTROL = right on main, and must stay right.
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

const { saveScorecard, saveMatchHoles, clearMatch } = await import("@/app/actions/tournament");
const { savePlayCard } = await import("@/app/actions/play");

type Card = (number | null)[];
const FOURS: Card = new Array(18).fill(4);
/** The front nine walked: fours, nothing after. Hole 1 is index 0, hole 10 is index 9. */
const FRONT: Card = FOURS.map((v, i) => (i < 9 ? v : null));
const withHole = (card: Card, index: number, value: number | null): Card => card.map((v, i) => (i === index ? value : v));

const ids = { org: "", event: "", stroke: "", taps: "", ann: "", ben: "", match: "" };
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
}, 120_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/* ── The stroke card, at two doors ─────────────────────────────────────────────────────────────────────────────── */

/** Ann's card as the club holds it, set to `card`. */
async function givenCard(card: Card) {
  await prisma.scorecard.deleteMany({ where: { stageId: ids.stroke, playerId: ids.ann } });
  await prisma.scorecard.create({ data: { eventId: ids.event, stageId: ids.stroke, playerId: ids.ann, strokes: JSON.stringify(card), status: "entered" } });
}
const clubCard = async () => JSON.parse((await prisma.scorecard.findFirstOrThrow({ where: { stageId: ids.stroke, playerId: ids.ann } })).strokes) as Card;
/** The committee at its desk: a write to the row, which is all another door is to these writers. */
const committeeWrites = (card: Card) => prisma.scorecard.updateMany({ where: { stageId: ids.stroke, playerId: ids.ann }, data: { strokes: JSON.stringify(card) } });

interface StrokeDoor {
  name: string;
  /** Who holds the phone at this door. */
  who: string;
  /** One save as this door's screen sends it: the card it holds and the card it read. */
  send: (card: Card, read: Card) => Promise<{ ok: boolean }>;
}

const STROKE_DOORS: StrokeDoor[] = [
  {
    name: "Score entry's stroke card (a helper at the desk)",
    who: "the helper",
    send: async (card, read) => {
      session.role = session.viewRole = "admin";
      return saveScorecard(ids.stroke, ids.ann, card, undefined, read);
    },
  },
  {
    name: "the round code's own card (Ann's phone)",
    who: "Ann",
    send: async (card, read) => {
      play = { eventId: ids.event, stageId: ids.stroke, playerId: ids.ann, playerName: `${MARK} Ann`, roundLabel: "Round 1" };
      return savePlayCard(card, { read });
    },
  },
];

const FIVE_ON_1 = withHole(FRONT, 0, 5);
const SIX_ON_1 = withHole(FRONT, 0, 6);
/** Hole 1 put back to 4, and a 5 on hole 10. */
const PUT_BACK_AND_10 = withHole(FRONT, 9, 5);
const FIVE_ON_1_AND_10 = withHole(FIVE_ON_1, 9, 5);

for (const door of STROKE_DOORS) {
  describe(`D19-LATE-SAVE at ${door.name}: a delayed save never lands on top of a newer one`, () => {
    it(`RED: a 5 on hole 1 is held on the way; ${door.who} puts it back to 4 and plays hole 10; that save lands first, then the 5: hole 1 is 4`, async () => {
      await givenCard(FRONT);
      // Sent first, from FRONT: the 5. Held on the way.
      // Sent second, from FRONT as well (the 5 was never answered): hole 1 back to 4, and hole 10.
      const newer = await door.send(PUT_BACK_AND_10, FRONT);
      expect(newer.ok, "CONTROL: the newer save is taken").toBe(true);
      expect((await clubCard())[9], "CONTROL: the newer save's hole 10 is at the club").toBe(5);
      // The 5 arrives now. It is older than the 4 on the same hole.
      await door.send(FIVE_ON_1, FRONT);
      const card = await clubCard();
      expect(card[0], `the delayed 5 landed on top of ${door.who}'s newer 4`).toBe(4);
      expect(card[9], "the newer save's hole 10 was lost").toBe(5);
    });

    it("CONTROL: the same two saves arriving in the order they were sent, the first answered: the last word, 4, stands", async () => {
      await givenCard(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT)).ok).toBe(true);
      // Answered, so the next save read the 5.
      expect((await door.send(PUT_BACK_AND_10, FIVE_ON_1)).ok).toBe(true);
      expect(await clubCard()).toEqual(PUT_BACK_AND_10);
    });

    it("CONTROL: a delayed 5 arrives after a newer 6 sent from the same card: the 6 stands", async () => {
      await givenCard(FRONT);
      expect((await door.send(SIX_ON_1, FRONT)).ok, "CONTROL: the 6 is taken").toBe(true);
      await door.send(FIVE_ON_1, FRONT);
      expect((await clubCard())[0], "the delayed 5 went over the newer 6").toBe(6);
    });

    it(`RED: ${door.who}'s 5 reached the club and its answer was lost; the committee put hole 1 back to 4; the 5 is sent again: the committee's 4 stands`, async () => {
      await givenCard(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT)).ok, "CONTROL: the 5 reached the club").toBe(true);
      // Its answer never reached the phone. The committee, later, corrects hole 1.
      await committeeWrites(FRONT);
      // The same press, sent again because no answer came (the phone still reads FRONT).
      const again: { ok: boolean; notIn?: readonly number[] } = await door.send(FIVE_ON_1, FRONT);
      expect((await clubCard())[0], "a copy of an older press went over the committee's newer correction").toBe(4);
      // The Golf ruling's Q1 (22 Dec): the answer names the hole whose press here is not what the club holds, so the phone can
      // say "Your 5 is not on the card". Named as the hole NUMBER, as the ruling's sentences and the server's log name it.
      expect(again.notIn ?? [], `the answer does not name hole 1, so ${door.who}'s phone cannot say the 5 is not on the card`).toContain(1);
    });

    it("CONTROL, signal fine: the 5 answered, the committee put it back to 4, the next hole leaves hole 1 at 4", async () => {
      await givenCard(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT)).ok).toBe(true);
      await committeeWrites(FRONT);
      // The phone heard the 5, so it reads it; hole 10 is the only change.
      expect((await door.send(FIVE_ON_1_AND_10, FIVE_ON_1)).ok).toBe(true);
      const card = await clubCard();
      expect(card[0], "the next hole undid the committee's correction").toBe(4);
      expect(card[9]).toBe(5);
    });
  });

  describe(`D19-TAP-IN-SAVE at ${door.name}: a tap made while a hole is saving is kept`, () => {
    it(`RED: a 5 on hole 1 reaches the club and its answer is lost; while it saves ${door.who} puts hole 1 back to 4, and that press is sent: hole 1 is 4`, async () => {
      await givenCard(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT)).ok, "CONTROL: the 5 reached the club").toBe(true);
      // The answer is lost, so the phone still reads FRONT. The press back to 4 is Part 2's (line B: a hole put back to
      // what the club last said is still sent, with its mark). Main's phone sends nothing here at all: the same loss.
      await door.send(FRONT, FRONT);
      expect((await clubCard())[0], `the 4 ${door.who} pressed while the 5 was saving is not at the club`).toBe(4);
    });

    it("CONTROL: the 5 is answered, then hole 1 is put back to 4: hole 1 is 4", async () => {
      await givenCard(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT)).ok).toBe(true);
      expect((await door.send(FRONT, FIVE_ON_1)).ok).toBe(true);
      expect((await clubCard())[0]).toBe(4);
    });

    it("CONTROL: a tap on ANOTHER hole while the 5 saves with its answer lost: both are at the club", async () => {
      await givenCard(FRONT);
      expect((await door.send(FIVE_ON_1, FRONT)).ok).toBe(true);
      await door.send(FIVE_ON_1_AND_10, FRONT);
      expect(await clubCard()).toEqual(FIVE_ON_1_AND_10);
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
  await prisma.match.update({
    where: { id: ids.match },
    data: { holes: JSON.stringify(holes), resultOnly: "", forfeitedBy: "", scoredAt: null, scoreStatus: "pending", confirmedById: null, confirmedBy: "" },
  });
}
/** A tap card's save, as `MatchKeeper` sends it: the holes it holds and the holes it last heard the club hold. */
const tapCardSends = (holes: HoleResult[], read: HoleResult[]) => saveMatchHoles(ids.match, holes, undefined, read);

describe("the tap card (a match kept by tapping): the same rule", () => {
  beforeEach(() => {
    session.role = session.viewRole = "admin";
  });

  it("D19-LATE-SAVE RED: hole 1 to Ben is held on the way; it is put back to Ann and hole 2 is tapped; that lands first, then the old one: hole 1 is Ann's", async () => {
    await givenHoles(card("A"));
    const newer = await tapCardSends(card("A", "A"), card("A"));
    expect(newer.ok, "CONTROL: the newer save is taken").toBe(true);
    await tapCardSends(card("B"), card("A"));
    expect(await clubHoles(), "the delayed tap took hole 1 from the side that won it last").toBe(holesAre("AA"));
  });

  it("D19-LATE-SAVE CONTROL: the same two saves in the order sent, the first answered: hole 1 is Ann's", async () => {
    await givenHoles(card("A"));
    expect((await tapCardSends(card("B"), card("A"))).ok).toBe(true);
    expect((await tapCardSends(card("A", "A"), card("B"))).ok).toBe(true);
    expect(await clubHoles()).toBe(holesAre("AA"));
  });

  it("D19-TAP-IN-SAVE RED: hole 1 is Ben's; a tap giving it to Ann reaches the club, its answer lost; while it saves it is given back to Ben, and that press is sent: Ben's", async () => {
    await givenHoles(card("B"));
    expect((await tapCardSends(card("A"), card("B"))).ok, "CONTROL: the tap reached the club").toBe(true);
    // Part 2's phone sends the press back (line B); main's sends nothing new. Either way the club must end with Ben's.
    await tapCardSends(card("B"), card("B"));
    expect(await clubHoles(), "the tap made while hole 1 was saving is lost").toBe(holesAre("B"));
  });

  it("D19-TAP-IN-SAVE CONTROL: the tap to Ann is answered, then hole 1 is given back to Ben: Ben's", async () => {
    await givenHoles(card("B"));
    expect((await tapCardSends(card("A"), card("B"))).ok).toBe(true);
    expect((await tapCardSends(card("B"), card("A"))).ok).toBe(true);
    expect(await clubHoles()).toBe(holesAre("B"));
  });
});

/* ── Score entry's tapped match, and its Clear ────────────────────────────────────────────────────────────────────── */

/**
 * The cards Score entry's tapped match says a save may have STARTED FROM (`startingCards`, ScoreEntryClient): the
 * last one the club answered, each one sent since with no answer, and the card just before this tap. After Clear
 * with its answer lost, the blank card is "unknown" (`settle(id, seq, empty, "unknown")` in `doClear`) and the
 * screen still shows the old holes, because Clear is not shown before its answer.
 */
const deskTaps = (holes: HoleResult[], startedFrom: HoleResult[][]) => saveMatchHoles(ids.match, holes, startedFrom);

describe("D19-AFTER-CLEAR at Score entry's tapped match: the tap after a lost Clear does not send the old card", () => {
  beforeEach(() => {
    session.role = session.viewRole = "admin";
  });

  it("RED: holes 1 to 3 are in; Clear is pressed, the club clears the match and the answer is lost; hole 4 is tapped to Ann: holes 1 to 3 blank, hole 4 hers, nobody asked", async () => {
    const old = card("A", "B", "H");
    await givenHoles(old);
    expect(await clearMatch(ids.match), "CONTROL: the club ran the Clear").toEqual({ ok: true });
    expect(await clubHoles(), "CONTROL: the club holds no hole").toBe(holesAre(""));
    // The screen never heard: it still shows the old holes, and the tap adds hole 4 to them.
    const res = await deskTaps(card("A", "B", "H", "A"), [old, blank(), old]);
    expect(await clubHoles(), "the tap after the lost Clear sent the old card back: holes 1 to 3 returned").toBe(holesAre("---A"));
    expect(res.ok, "the person was asked about a match only he had changed").toBe(true);
  });

  it("CONTROL: the Clear is answered; hole 4 is tapped to Ann: hole 4 alone", async () => {
    await givenHoles(card("A", "B", "H"));
    expect(await clearMatch(ids.match)).toEqual({ ok: true });
    expect((await deskTaps(card(null, null, null, "A"), [blank()])).ok).toBe(true);
    expect(await clubHoles()).toBe(holesAre("---A"));
  });

  it("CONTROL: the Clear never reached the club; hole 4 is tapped: the match the club still holds, and hole 4", async () => {
    const old = card("A", "B", "H");
    await givenHoles(old);
    // No clearMatch: it was lost on the way there. The screen counts it unknown all the same.
    expect((await deskTaps(card("A", "B", "H", "A"), [old, blank(), old])).ok).toBe(true);
    expect(await clubHoles()).toBe(holesAre("ABHA"));
  });

  it("CONTROL, the other phone: the lost Clear landed, Ben's phone then gave hole 1 to Ben; the desk's tap on hole 4 does not undo Ben's hole", async () => {
    const old = card("A", "B", "H");
    await givenHoles(old);
    expect(await clearMatch(ids.match)).toEqual({ ok: true });
    // Ben's tap card, which heard the Clear (a blank match), gives hole 1 to Ben.
    expect((await tapCardSends(card("B"), blank())).ok, "CONTROL: Ben's tap is taken").toBe(true);
    const res = await deskTaps(card("A", "B", "H", "A"), [old, blank(), old]);
    const holes = await clubHoles();
    expect(holes[0], "the desk's tap took Ben's hole 1 away").toBe("B");
    expect(holes.slice(1, 3), "the desk's tap brought cleared holes back").toBe("--");
    // Today this save is refused whole ("changed elsewhere"); Part 2 may write hole 4 and keep Ben's: either keeps Ben's.
    if (res.ok) expect(holes[3], "said to be taken, and hole 4 is not there").toBe("A");
  });
});

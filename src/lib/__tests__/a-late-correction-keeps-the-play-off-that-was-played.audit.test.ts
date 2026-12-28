import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A SEASON CARD CORRECTED AFTER THE PLAY-OFF WAS DRAWN, AGAINST REAL ROWS.
 *
 * A league's play-off bracket is seeded from the season table each time it is read (`leaguePlayoffs`), and the table is
 * worked from the cards each time it is read. So a card corrected in a season week, after the final was drawn or played,
 * can change which two clubs the bracket says are in the final. These rows ask what the club then sees.
 *
 * Four clubs, two season weeks, a final between the top two. Holes won only, gross, so every figure is on the cards:
 * a side that wins every hole closes its match out 10&8 and takes 10; a side that wins one hole and halves seventeen
 * takes 1 + 8.5 = 9.5 and the other 8.5 (Rule 3.2a(3): the holes count up to the one the match was won on).
 *
 *   week 1   club 0 (4s) beat club 3 (6s) 10-0        club 1 (4s) beat club 2 (5s) 10-0
 *   week 2   club 0 (4s) beat club 2 (6s) 10-0        club 1 beat club 3 by the 1st hole, 9.5-8.5
 *   table    club 0 20, club 1 19.5, club 3 8.5, club 2 0        final: club 0 v club 1, and club 1 wins it
 *
 * The two corrections, each to week 1:
 *   the top two change    club 2's card becomes 3s: it beat club 1 10-0. Club 0 20, club 2 10, club 1 9.5, club 3 8.5.
 *   seeds 1 and 2 swap    club 0's cards become 6s with a 7 on the 1st: club 3 won that hole, 9.5-8.5.
 *                         Club 1 19.5, club 0 18.5, club 3 18, club 2 0. The same two clubs, the other way up.
 *
 * Rows 1 to 4: the season and the final are entered as card rows, as `league-playoff.audit.test.ts` enters them; pairs
 * are named and weeks drawn through the real actions.
 *
 * Rows 5: A SECOND LEAGUE, THE SAME SEASON, EVERY CARD THROUGH THE DESK'S OWN DOOR (`saveTeamScorecard`), as staff, both
 * partners' cards, each sent with the card its screen showed. A card the desk writes belongs to its match (the card's key
 * holds the match, `team-card-write.ts`), and rows 1 to 4's card rows name none: a correction sent through the door to
 * those made a second card beside the first and the table read the old one, which is a limit of that fixture and not what
 * a secretary has. So the door is asked on cards the door wrote. The page's own order of presses (`from`) is not sent: the
 * door takes a save without one, as `the-club-puts-an-entry-back.audit.test.ts` sends it. The week is closed by a row.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-late-correction-keeps-the-play-off-that-was-played.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-late-correction";

const session = {
  email: `${TAG}@example.invalid`,
  name: `${TAG} organizer`,
  eventId: "",
  role: "admin",
  viewRole: "admin",
};
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { drawLeagueWeek, nominatePair } = await import("@/app/actions/league");
const { saveTeamScorecard } = await import("@/app/actions/tournament");
const { leagueTable, leaguePlayoffs, leagueSeason } = await import("@/lib/services/league");

type Card = number[];
const flat = (s: number): Card => new Array<number>(18).fill(s);
/** The same card with one hole changed: `but(flat(5), 1, 4)` is 5s with a 4 on the 1st. */
const but = (card: Card, hole: number, s: number): Card => card.map((x, i) => (i === hole - 1 ? s : x));

/** What each club's two partners shoot, by week: the season as it was first entered, and the final. */
const SEASON: Card[][] = [
  [flat(4), flat(4), flat(5), flat(6)],
  [flat(4), but(flat(5), 1, 4), flat(6), flat(5)],
];
const FINAL: Card[] = [flat(6), flat(4), flat(6), flat(6)];
/** Week 1, club 2: it beat club 1 after all. The top two become clubs 0 and 2. */
const TOP_TWO_CHANGE = { week: 0, club: 2, card: flat(3) };
/** Week 1, club 0: it lost the 1st to club 3 and halved the rest. Clubs 0 and 1 change places and nobody else moves. */
const SEEDS_SWAP = { week: 0, club: 0, card: but(flat(6), 1, 7) };

const club: string[] = [];
const roster: string[][] = [];
const week: string[] = [];

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function nominate(w: number) {
  for (const c of [0, 1, 2, 3]) {
    expect(await nominatePair(week[w], club[c], roster[c]), `fixture: week ${w + 1}, club ${c} could not name its pair`).toEqual({ ok: true });
  }
}

/** Enter every card of a week's matches as rows: each partner of a club's pair shoots that club's card. */
async function score(w: number, cards: Card[]) {
  const matches = await prisma.match.findMany({ where: { eventId: session.eventId, stageId: week[w] }, select: { teamAId: true, teamBId: true } });
  for (const m of matches) {
    for (const teamId of [m.teamAId, m.teamBId]) {
      const side = await prisma.team.findUniqueOrThrow({ where: { id: teamId! }, select: { clubGroupId: true, members: { select: { playerId: true } } } });
      for (const { playerId } of side.members) {
        await prisma.teamScorecard.create({
          data: { eventId: session.eventId, stageId: week[w], teamId: teamId!, playerId, strokes: JSON.stringify(cards[club.indexOf(side.clubGroupId!)]) },
        });
      }
    }
  }
}

/** A club's pair in a week. */
const sideOf = (w: number, c: number) => prisma.team.findFirstOrThrow({ where: { eventId: session.eventId, stageId: week[w], clubGroupId: club[c] }, select: { id: true } });

/** Both partners' cards of a club's pair in a week become this card, as rows. */
async function setCards(change: { week: number; club: number; card: Card }) {
  const side = await sideOf(change.week, change.club);
  await prisma.teamScorecard.updateMany({ where: { stageId: week[change.week], teamId: side.id }, data: { strokes: JSON.stringify(change.card) } });
}
/** The cards go back to what the season was first entered with. */
const putBack = (change: { week: number; club: number }) => setCards({ ...change, card: SEASON[change.week][change.club] });

/** The clubs meeting in a week, from its stored matches, as sorted "i-j" labels. */
async function drawnIn(w: number): Promise<string[]> {
  const matches = await prisma.match.findMany({ where: { eventId: session.eventId, stageId: week[w] }, select: { teamAId: true, teamBId: true } });
  const labels: string[] = [];
  for (const m of matches) {
    const sides = await prisma.team.findMany({ where: { id: { in: [m.teamAId!, m.teamBId!] } }, select: { clubGroupId: true } });
    labels.push(sides.map((s) => club.indexOf(s.clubGroupId!)).sort().join("-"));
  }
  return labels.sort();
}

/** The season table as "club points", in the order it is printed. */
async function table(): Promise<string> {
  return (await leagueTable(session.eventId, "holes")).rows.map((r) => `${club.indexOf(r.clubId)}: ${r.points}`).join(", ");
}

/** What the bracket says: the two clubs of its final as a sorted "i-j" label, and the champion as a club number or null. */
async function bracket(): Promise<{ final: string | null; champion: number | null }> {
  const b = await leaguePlayoffs(session.eventId, "holes");
  const final = b?.rounds.at(-1)?.meetings[0] ?? null;
  return {
    final: final ? [club.indexOf(final.clubA), club.indexOf(final.clubB)].sort().join("-") : null,
    champion: b?.champion ? club.indexOf(b.champion) : null,
  };
}

const AS_ENTERED = "0: 20, 1: 19.5, 3: 8.5, 2: 0";
const AFTER_TOP_TWO_CHANGE = "0: 20, 2: 10, 1: 9.5, 3: 8.5";
const AFTER_SEEDS_SWAP = "1: 19.5, 0: 18.5, 3: 18, 2: 0";

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} league`,
      status: "live",
      shape: "series",
      format: "stroke",
      formationRule: "balanced",
      leaguePoints: "holes",
      leaguePlayoffClubs: 2,
      dates: "", course: "Home", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"),
      registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  session.eventId = event.id;

  for (let c = 0; c < 4; c += 1) {
    const g = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} club ${c}`, position: c }, select: { id: true } });
    club.push(g.id);
    const players: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const p = await prisma.player.create({
        data: { eventId: event.id, name: `${TAG} c${c}p${i}`, email: `${TAG}-c${c}p${i}@example.invalid`, handicap: 0, seed: 1, status: "confirmed", groupId: g.id },
        select: { id: true },
      });
      players.push(p.id);
    }
    roster.push(players);
  }

  for (let w = 0; w < 3; w += 1) {
    const s = await prisma.stage.create({
      data: { eventId: event.id, position: w, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", handicapAllowance: 100 },
      select: { id: true },
    });
    week.push(s.id);
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the season is played and the final is drawn", () => {
  it("CONTROL: two season weeks and a final; the table is the cards', and the final is drawn between the top two", async () => {
    expect(await leagueSeason(session.eventId)).toEqual({ season: [week[0], week[1]], playoffs: [week[2]], size: 2 });

    await nominate(0);
    expect(await drawLeagueWeek(week[0])).toMatchObject({ ok: true, matches: 2 });
    expect(await drawnIn(0), "fixture: week 1's rotation is not the one the cards were written for").toEqual(["0-3", "1-2"]);
    await score(0, SEASON[0]);

    await nominate(1);
    expect(await drawLeagueWeek(week[1])).toMatchObject({ ok: true, matches: 2 });
    expect(await drawnIn(1), "fixture: week 2's rotation is not the one the cards were written for").toEqual(["0-2", "1-3"]);
    await score(1, SEASON[1]);

    expect(await table(), "the season table is not the cards added up by hand").toBe(AS_ENTERED);

    await nominate(2);
    expect(await drawLeagueWeek(week[2])).toMatchObject({ ok: true, matches: 1 });
    expect(await drawnIn(2), "the final was not drawn between the top two clubs").toEqual(["0-1"]);
    expect(await bracket(), "drawn and not played: the bracket's final is the drawn one, and nobody is champion yet").toEqual({ final: "0-1", champion: null });
  });
});

describe("3. a season card corrected after the final is drawn, before a ball is struck", () => {
  it("the bracket and the drawn week name the same two clubs", async () => {
    await setCards(TOP_TWO_CHANGE);
    try {
      expect(await table(), "the correction did not move the season table as worked by hand").toBe(AFTER_TOP_TWO_CHANGE);
      const said = await bracket();
      expect(
        { bracketFinal: said.final },
        `the final's four-ball on the tee sheet is ${(await drawnIn(2)).join(", ")} (clubs 0 and 1), but the play-offs card now names clubs ${said.final} as the final, ` +
          "and nothing the bracket returns says the drawn week is no longer the final it shows",
      ).toEqual({ bracketFinal: (await drawnIn(2))[0] });
    } finally {
      await putBack(TOP_TWO_CHANGE);
    }
    expect(await table(), "fixture: the card was not put back").toBe(AS_ENTERED);
  });
});

describe("the final is played", () => {
  it("1. CONTROL: club 1 wins the final 10-0 and is the champion, and the season table has not moved", async () => {
    await score(2, FINAL);
    expect(await bracket()).toEqual({ final: "0-1", champion: 1 });
    expect(await table(), "a final moved the season table").toBe(AS_ENTERED);
  });
});

describe("2. a season card corrected after the final was played, so that the top two change", () => {
  it("the final that was played is still read, and there is a champion", async () => {
    await setCards(TOP_TWO_CHANGE);
    try {
      expect(await table(), "the correction did not move the season table as worked by hand").toBe(AFTER_TOP_TWO_CHANGE);
      expect(await drawnIn(2), "fixture: the played final's matches are gone").toEqual(["0-1"]);
      expect(
        await bracket(),
        "clubs 0 and 1 played the final and club 1 won it 10-0; after a week-1 card was corrected the play-offs card shows a final between two clubs " +
          "that never played it, still to be played, and no champion. The four-ball that was played is read by nothing",
      ).toEqual({ final: "0-1", champion: 1 });
    } finally {
      await putBack(TOP_TWO_CHANGE);
    }
    expect(await bracket(), "fixture: the card was put back and the champion did not come back").toEqual({ final: "0-1", champion: 1 });
  });
});

describe("4. a correction that only swaps seeds 1 and 2", () => {
  it("the same final, and the champion is kept", async () => {
    await setCards(SEEDS_SWAP);
    try {
      expect(await table(), "the correction did not swap the top two as worked by hand").toBe(AFTER_SEEDS_SWAP);
      expect(await bracket(), "the same two clubs are the top two, the other way up, and the club that won their final is no longer the champion").toEqual({
        final: "0-1",
        champion: 1,
      });
    } finally {
      await putBack(SEEDS_SWAP);
    }
    expect(await table(), "fixture: the cards were not put back").toBe(AS_ENTERED);
  });
});

/* ------------------------------------------------- rows 5: the same season, every card through the desk's door */

type League = { eventId: string; club: string[]; roster: string[][]; week: string[] };
type Said = { ok: boolean; error?: string; said?: string };
type Change = { week: number; club: number; card: Card };
const NO_PICKS: boolean[] = new Array<boolean>(18).fill(false);
const BLANK: (number | null)[] = new Array<number | null>(18).fill(null);
const PLAY_OFF_WORDS = /play-?off|final|champion/i;

/** A second league of the same shape, for the desk's door alone. */
async function makeLeague(name: string): Promise<League> {
  const org = await prisma.organization.findFirstOrThrow({ where: { name: `${TAG} club` }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${name}`,
      status: "live",
      shape: "series",
      format: "stroke",
      formationRule: "balanced",
      leaguePoints: "holes",
      leaguePlayoffClubs: 2,
      dates: "", course: "Home", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"),
      registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  const made: League = { eventId: event.id, club: [], roster: [], week: [] };
  for (let c = 0; c < 4; c += 1) {
    const g = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} ${name} club ${c}`, position: c }, select: { id: true } });
    made.club.push(g.id);
    const players: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const p = await prisma.player.create({
        data: { eventId: event.id, name: `${TAG} ${name} c${c}p${i}`, email: `${TAG}-${name}-c${c}p${i}@example.invalid`, handicap: 0, seed: 1, status: "confirmed", groupId: g.id },
        select: { id: true },
      });
      players.push(p.id);
    }
    made.roster.push(players);
  }
  for (let w = 0; w < 3; w += 1) {
    const s = await prisma.stage.create({
      data: { eventId: event.id, position: w, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", handicapAllowance: 100 },
      select: { id: true },
    });
    made.week.push(s.id);
  }
  return made;
}

/** One press on the desk's door, its refusal as words whether it was answered or thrown. */
async function press(teamId: string, playerId: string, matchId: string, card: Card, read: (number | null)[]): Promise<Said> {
  try {
    const answer = await saveTeamScorecard(teamId, playerId, matchId, card, NO_PICKS, read);
    return { ok: answer.ok, error: answer.error, said: answer.said };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The matches of a week with each side's club number and its two partners. */
async function fourBallsOf(l: League, w: number) {
  const matches = await prisma.match.findMany({ where: { eventId: l.eventId, stageId: l.week[w] }, select: { id: true, teamAId: true, teamBId: true } });
  const out: { matchId: string; sides: { teamId: string; clubNo: number; players: string[] }[] }[] = [];
  for (const m of matches) {
    const sides: { teamId: string; clubNo: number; players: string[] }[] = [];
    for (const teamId of [m.teamAId!, m.teamBId!]) {
      const side = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { clubGroupId: true, members: { select: { playerId: true } } } });
      sides.push({ teamId, clubNo: l.club.indexOf(side.clubGroupId!), players: side.members.map((x) => x.playerId) });
    }
    out.push({ matchId: m.id, sides });
  }
  return out;
}

async function nominateIn(l: League, w: number) {
  for (const c of [0, 1, 2, 3]) {
    expect(await nominatePair(l.week[w], l.club[c], l.roster[c]), `fixture: week ${w + 1}, club ${c} could not name its pair`).toEqual({ ok: true });
  }
}

/** A week's cards typed at the desk: every partner's card, from a blank card. */
async function deskEnters(l: League, w: number, cards: Card[]) {
  for (const { matchId, sides } of await fourBallsOf(l, w)) {
    for (const side of sides) {
      for (const playerId of side.players) {
        const answer = await press(side.teamId, playerId, matchId, cards[side.clubNo], BLANK);
        expect(answer.ok, `fixture: the desk could not enter week ${w + 1}'s card for club ${side.clubNo}: "${answer.error ?? ""}"`).toBe(true);
      }
    }
  }
}

/** Both partners' cards of one club's pair changed at the desk, each sent with the card the screen showed. */
async function deskChanges(l: League, change: Change, shown: Card): Promise<Said[]> {
  const answers: Said[] = [];
  for (const { matchId, sides } of await fourBallsOf(l, change.week)) {
    for (const side of sides.filter((s) => s.clubNo === change.club)) {
      for (const playerId of side.players) answers.push(await press(side.teamId, playerId, matchId, change.card, shown));
    }
  }
  return answers;
}

const wordsOf = (answers: readonly Said[]): string => answers.map((a) => `${a.error ?? ""} ${a.said ?? ""}`.trim()).filter(Boolean).join(" | ");

async function drawnInOf(l: League, w: number): Promise<string[]> {
  return (await fourBallsOf(l, w)).map((m) => m.sides.map((s) => s.clubNo).sort().join("-")).sort();
}

async function tableOf(l: League): Promise<string> {
  return (await leagueTable(l.eventId, "holes")).rows.map((r) => `${l.club.indexOf(r.clubId)}: ${r.points}`).join(", ");
}

async function bracketOf(l: League): Promise<{ final: string | null; champion: number | null }> {
  const b = await leaguePlayoffs(l.eventId, "holes");
  const final = b?.rounds.at(-1)?.meetings[0] ?? null;
  return {
    final: final ? [l.club.indexOf(final.clubA), l.club.indexOf(final.clubB)].sort().join("-") : null,
    champion: b?.champion ? l.club.indexOf(b.champion) : null,
  };
}

describe("5. the desk's own door, on cards the desk entered", () => {
  let desk: League = { eventId: "", club: [], roster: [], week: [] };

  beforeAll(async () => {
    desk = await makeLeague("desk");
    session.eventId = desk.eventId;
  }, 120_000);

  it("CONTROL: the same season and final typed at the desk give the same table, the same final and the same champion", async () => {
    await nominateIn(desk, 0);
    expect(await drawLeagueWeek(desk.week[0])).toMatchObject({ ok: true, matches: 2 });
    expect(await drawnInOf(desk, 0), "fixture: week 1's rotation is not the one the cards were written for").toEqual(["0-3", "1-2"]);
    await deskEnters(desk, 0, SEASON[0]);

    await nominateIn(desk, 1);
    expect(await drawLeagueWeek(desk.week[1])).toMatchObject({ ok: true, matches: 2 });
    expect(await drawnInOf(desk, 1), "fixture: week 2's rotation is not the one the cards were written for").toEqual(["0-2", "1-3"]);
    await deskEnters(desk, 1, SEASON[1]);
    expect(await tableOf(desk), "the cards typed at the desk do not add up to the table worked by hand").toBe(AS_ENTERED);

    await nominateIn(desk, 2);
    expect(await drawLeagueWeek(desk.week[2])).toMatchObject({ ok: true, matches: 1 });
    await deskEnters(desk, 2, FINAL);
    expect(await bracketOf(desk), "the final typed at the desk has no champion").toEqual({ final: "0-1", champion: 1 });
  });

  it("5a. the season week still open: the correction that changes the top two is stopped, or the secretary is told of the play-off", async () => {
    const answers = await deskChanges(desk, TOP_TWO_CHANGE, SEASON[TOP_TWO_CHANGE.week][TOP_TWO_CHANGE.club]);
    try {
      const taken = answers.every((a) => a.ok);
      const words = wordsOf(answers);
      if (taken) expect(await tableOf(desk), `the desk answered saved to both partners' cards ("${words}") and the season table did not move`).toBe(AFTER_TOP_TWO_CHANGE);
      expect(
        { stoppedOrToldOfThePlayOff: PLAY_OFF_WORDS.test(words) },
        taken
          ? `the secretary corrected both partners' week-1 cards at the desk after the final was played; each save answered ok, said "${words}", and nothing of the play-off, ` +
              `which now reads ${JSON.stringify(await bracketOf(desk))}: a final between clubs that never played it, and no champion`
          : `the desk did not take the correction: "${words}". Unless these words are about the play-off, another door stops her first and this row has not asked its question`,
      ).toEqual({ stoppedOrToldOfThePlayOff: true });
    } finally {
      // Put back at the desk, with the card its screen would now show. Unanswered: the next row says if it did not go back.
      await deskChanges(desk, { ...TOP_TWO_CHANGE, card: SEASON[TOP_TWO_CHANGE.week][TOP_TWO_CHANGE.club] }, TOP_TWO_CHANGE.card);
    }
  });

  it("5b. the season week closed: the same, and whether the desk has to open the week again first", async () => {
    expect(await tableOf(desk), "fixture: row 5a's cards were not put back").toBe(AS_ENTERED);
    await prisma.stage.update({ where: { id: desk.week[TOP_TWO_CHANGE.week] }, data: { closedAt: new Date() } });
    const answers = await deskChanges(desk, TOP_TWO_CHANGE, SEASON[TOP_TWO_CHANGE.week][TOP_TWO_CHANGE.club]);
    try {
      const taken = answers.every((a) => a.ok);
      const words = wordsOf(answers);
      if (taken) expect(await tableOf(desk), `week 1 is closed; the desk answered saved to both cards ("${words}") and the season table did not move`).toBe(AFTER_TOP_TWO_CHANGE);
      expect(
        { stoppedOrToldOfThePlayOff: PLAY_OFF_WORDS.test(words) },
        taken
          ? `week 1 is closed and the final was played; the desk corrected both partners' cards without opening the week again, each save answered ok, said "${words}", ` +
              `and nothing of the play-off, which now reads ${JSON.stringify(await bracketOf(desk))}`
          : `week 1 is closed and the desk did not take the correction: "${words}". Unless these words are about the play-off, the week has to be opened again first ` +
              "and this row has not asked what the secretary is told then",
      ).toEqual({ stoppedOrToldOfThePlayOff: true });
    } finally {
      await deskChanges(desk, { ...TOP_TWO_CHANGE, card: SEASON[TOP_TWO_CHANGE.week][TOP_TWO_CHANGE.club] }, TOP_TWO_CHANGE.card);
      await prisma.stage.update({ where: { id: desk.week[TOP_TWO_CHANGE.week] }, data: { closedAt: null } });
    }
  });
});

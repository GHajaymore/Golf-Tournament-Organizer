import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { courseHandicapExact, roundPlayingHandicap, NO_PAR_STROKES } from "@/lib/domain/handicap";
import { effectiveAllowance } from "@/lib/round-allowance";
import { potCents } from "@/lib/domain/money";
import { LEAGUE_POINTS_LABEL } from "@/lib/domain/league-meeting";
import { absentPairChanged, absentPairNow } from "@/lib/domain/absent-pair";
import {
  DRAWN, FRIDAY_FOUR, INDEX, LARCH_FOUR, NOTHING_THERE, TEE, drawn, gameNamed, gameUnder, held, larchFourGame, larchFourHeld, leagueWeek, lines, makeClub,
  people, potAt, potUnder, presses, scrubClub, skinsNamed, stakeSeen, teeSheetOf, tournamentIs, type Club,
} from "./money-settings-fixture-untouched-box";

/**
 * PIECE D OF D19-UNTOUCHED-BOX: THE FIVE MONEY AND SETTINGS DOORS, AT THE CLUB (the Principal Engineer's design, section 7; the Golf
 * Product Lead's ruling of 22 Dec 2026, rules 1, 2 and 4, Q1 to Q3; Fable's second read, section 4, N6 and N1c). Hard cases written
 * before the build, by the Test Engineer, not the builder. Real rows.
 *
 * Two organizers, two tabs, one round. The second (B) saves first; the first (A) presses from a screen drawn before B's save.
 *
 *   rule 1  a fact A never touched is never sent, and the club never changes a fact a press did not send: A's press of one box
 *           keeps B's newer figure in the other (CU-R1, CU-R1b, LG-R1)
 *   rule 2  a stake, a buy-in, the allowance, how the cup is decided and how the league's results become points each decide money,
 *           a handicap or a result: a figure A typed over one the club no longer holds is refused, naming the held figure, and
 *           NOTHING of the press is stored (SG-R2, SK-R2, CU-R2, CU-R3, LG-R2, LG-R3, AL-R2), a Clear left empty included (SG-R4)
 *           and a press that forces past "cards are in" included (AL-R3: `force` answers the cards question only, design section 7)
 *   N6      the refusal is not a force: refused naming X, a third tab stores Y, pressed again over X: refused naming Y (SG-N6, AL-N6)
 *   N1c     a lost answer resent after another tab's newer figure is refused, never stored over it (SG-N1c)
 *
 * Each money row also prices what the club ends on, worked by hand from the Rules and NOT by the app's route, so a stored figure that
 * looks right but pays wrong is caught: a pot is the stake times the people who put it in (three here), and a playing handicap is
 * Index x Slope / 113 + (Course Rating - Par), times the allowance, rounded once, .5 up (Rules of Handicapping 6.1b, 6.2, Appendix C).
 * Off 12.4, slope 131, rating 71.2, par 71: 12.4 x 131 / 113 = 14.3752, + 0.2 = 14.5752. At 100% plays off 15; at 90%, 13.1177,
 * plays off 13; at 85%, 12.3889, plays off 12; at 75%, 10.9314, plays off 11.
 *
 * The words: the rows written before the Golf Product Lead's ruling of 23 Dec ("Piece D, Fable") hold a refusal only to name the figure
 * the club holds and to say it changed "on another screen"; the ruling keeps those two asserts. The rows that ruling added hold its
 * exact sentence, money in the club's own format ("$15" or "$15.00"):
 *
 *   ruling 1  the stake and its note are ONE fact: a note over an unseen stake, a stake over an unseen note, refused (SG-NT1, SG-NT2);
 *             a Save that sends no note keeps the note (SK-NT1); the start form over a game standing under that name (SB-1, SB-1b)
 *   ruling 2  another nine is another pot, a create with the buy-in on screen: refused where that pot already stands (SK-S3), and
 *             never started at $0 (SK-S4)
 *   ruling 6  pairs, play-offs and a pair that does not turn up, each refused, nothing written or judged again (LG-R4 to LG-R6)
 *   ruling 7  Back to 95% over a newer figure, refused like a Clear (AL-B1), and refused first when the cards were asked (AL-B4)
 *
 * Every press of a stake or a buy-in says what its person saw of the stake AND its note (`stakeSeen`); another nine on the skins card
 * saw nothing there (`NOTHING_THERE`, a `saw`).
 *
 * THE START FORM (`SideBetStart`), from the rulings since: Golf's "Stake on Money", "Gaps decided", "Piece D: consent and wording" and
 * "Piece D: four more" (23 Dec), and the Principal Engineer's "one press" design with its Amendment. A start is ONE press carrying the
 * people ticked (`{ start: { playerIds } }`, the fixture's `starting`), written all or nothing. At these two doors:
 *
 *   (b)       a start over a standing game of that kind and name is refused, nothing written, in ONE sentence true whoever started it:
 *             `Larch four already has a Birdie pot at $15 a player. Change it on <room>.`, the room a link to where this person has
 *             the box (a player and other staff: Side games; a tournament's staff with Winners & money shown: Winners & money, under
 *             Groups' side games; a casual round: Side games). SB-1, 1b, 1c, 1c', 1d, 1h, 1j, 1Z, 2, and 1f's second half
 *   rule 4    the same stake, note and SET of people again is Started and nothing is written (SB-1f, 1f-s, 1i, 1q, 2f, 2f-s)
 *   names     an outsider is told the name, never the game (SB-1e); a group's name is the group's (SB-1g); a name other people's
 *             skins hold is theirs (SB-1p)
 *   people    an id not in this round makes no game (SB-1k); a player's start has him in it (SB-1n, 1r) and names only people
 *             already under that name IN THAT STORE (SB-1m, 1o-x; the control SB-1o); a made-up id is answered first (SB-1s); a STAFF
 *             start may name nobody, and makes each door's game with nobody in it (SB-1r-s)
 *   (c)       on a completed tournament the lock comes first, whatever stands and whoever presses (SB-K1 to K5; K1c reopened)
 *   (d)       a press that says neither is refused in its own words, nothing written (SB-N1 to N4)
 *   removed   a stake typed over a game removed meanwhile: `Removed on another screen. ...`; typed again, started (SG-RM1, RM2)
 *
 * Pots are worked by hand: a pot is the stake times the people IN it (confirmed), so $20 with one in is $20, with two $40.
 *
 * RED on main, every row, and the first failing line is the fault: a door that cannot take a press of one fact (refused, so the screen
 * has to post the figure it was drawn with, which is how the old figure goes over the new), or a figure typed over one nobody showed
 * the person stored without a word. The CONTROLS (nobody else changed anything; the person saw what the club holds; B's figure was
 * already showing when A typed; the same figure sent twice, rule 4) are `...-controls.audit.test.ts`, green on main.
 *
 *   npx vitest run --config vitest.audit.config.ts a-money-or-settings-press-keeps
 */

const prisma = new PrismaClient();
const MARK = "zz-untouched-d-audit";
const RUN = `${process.pid}`;
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
/**
 * The page the press came from: its query is what says whether the redesigned screens (Winners & money) are shown to this person, as
 * the door asks it (`screensShownForAction`). Empty is nothing shown, what every row but SB-1c and SB-1d sends.
 */
const request = vi.hoisted(() => ({ search: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-search": request.search }),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
/** The redesigned screens shown, as a build preview shows them (`a-round-added-without-a-day-takes-the-proposed-one.audit.test.ts`). */
const SWITCH_ON = "?stepper=1&build=1";

const { saveSideGame } = await import("@/app/actions/side-games");
const { saveSkinsPot } = await import("@/app/actions/skins");
const { setCupSettings } = await import("@/app/actions/cup");
const { setLeagueSettings } = await import("@/app/actions/league");
const { setStageAllowance } = await import("@/app/actions/teams");

let club: Club;
let press: ReturnType<typeof presses>;
const now = () => held(prisma, club);
const ANOTHER = /on another screen/;
/** A whole-dollar amount as the club says it, with or without the cents. */
const dollars = (n: number) => new RegExp(`\\$${n}(\\.00)?(?![0-9])`);
/** What one of the three players plays off, at the allowance the club holds (the app's own arithmetic, judged by the hand-worked figure). */
const playsOff = async () => {
  const h = await now();
  return roundPlayingHandicap(courseHandicapExact(INDEX, TEE), effectiveAllowance(h.round.format, h.allowance, h.round.type), NO_PAR_STROKES);
};

beforeAll(async () => {
  club = await makeClub(prisma, MARK, RUN);
  press = presses(club, { saveSideGame, saveSkinsPot, setCupSettings, setLeagueSettings, setStageAllowance });
});

afterAll(async () => {
  try {
    await scrubClub(prisma, MARK);
  } finally {
    await prisma.$disconnect();
  }
});

beforeEach(async () => {
  session = club.session;
  request.search = "";
  await drawn(prisma, club);
});

/** Player n of the three: p0 Perpetua Hollowell (in Larch four's games), p1 Ambrose Quennell (likewise), p2 Lettice Varrow (in none). */
const p = (n: 0 | 1 | 2) => club.players[n];
/**
 * A RULED SENTENCE, EXACTLY: money in the club's own format (`$15` or `$15.00`), an apostrophe straight or curled (the screens draw
 * `&rsquo;`). Nothing else may differ, so a sentence that still says "started on another screen" or "Money" is not the ruling's.
 */
const sentence = (words: string) =>
  new RegExp(
    `^${words
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\\\$(\d+)/g, (_m, n: string) => `\\$${n}(\\.00)?`)
      .replace(/'/g, "['’]")}$`,
  );
/** The (d) sentence (Golf, "Gaps decided" (d)). */
const UNCLEAR = sentence("That was not a clear start or change. Reload the page and try again.");
/** The consent rule's sentence at the players door, word for word, for one person (Golf, "Piece D: consent and wording" 1). */
const NOT_ASKED = sentence("One of those players hasn't asked to join this game. They can put their own name down, then you can tick them in.");
/** An id not in this round (Golf, ibid.: confirmed, SB-1k). */
const NOT_IN_ROUND = sentence("Somebody you picked isn't in this game's group.");
/** A player's start whose list lacks him (Golf, ibid.; the design's `START_NEEDS_YOU`). */
const NEEDS_YOU = sentence("A game you start has you in it. Reload the page and try again.");
/** The money lock's words to anybody but the Organizer, with the start's verb (the design, section 3; Golf, "Gaps decided" (c), confirmed). */
const LOCKED_START = (what: "start a side game" | "start a skins game") =>
  sentence(`Locked because the tournament is completed. Ask the Organizer to reopen it on the dashboard to ${what}.`);
/** Nothing an outsider may learn of a game he is not shown: its stake, its note, who is in it (Golf, "Stake on Money" 1). */
const SECRETS = ["$", "15", "pint", "Perpetua", "Hollowell", "Ambrose", "Quennell"];
/** This round's games on Side games: where a player, other staff and a casual round are sent. */
const sideGamesHref = (round: string) => `/group-games?round=${round}`;

describe("a side game's stake (Money, the stake box): money, rule 2", () => {
  it("SG-R2 A typed $20 in the Birdie pot having seen $10; B had made it $15: refused naming $15, and the pot stays three at $15", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const said = await press.stake("birdies", 2000, stakeSeen(DRAWN.birdies));
    expect((await now()).birdies, "$20, typed over the $10 A saw, was stored over B's $15 without a word").toBe(1500);
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal does not name the $15 the club holds").toMatch(dollars(15));
    expect(said.error ?? "").toMatch(ANOTHER);
    const h = await now();
    // Three players at $15 is $45 (not $60 at A's $20, not $30 at the $10 A saw).
    expect(potCents(h.birdies, h.birdieEntrants), "the Birdie pot is not three players at B's $15").toBe(4500);
  });

  it("SG-R3 the $10 A's box was drawn with, sent though nobody typed it, over B's $15: refused naming $15, never $10 over $15", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const said = await press.stake("birdies", DRAWN.birdies, stakeSeen(DRAWN.birdies));
    expect((await now()).birdies, "the $10 nobody typed was stored over B's $15").toBe(1500);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(dollars(15));
  });

  it("SG-R4 A cleared the Birdie pot (no stake: the game off) having seen $10; B had made it $15: refused, B's $15 kept", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const said = await press.stake("birdies", 0, stakeSeen(DRAWN.birdies));
    expect((await now()).birdies, "a Clear left empty over B's $15, which A never saw, switched the game off without a word").toBe(1500);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(dollars(15));
  });

  it("SG-N6 refused naming $15; a third tab stores $12; A presses $20 again over the $15 it was shown: refused naming $12; again over $12: saved", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const first = await press.stake("birdies", 2000, stakeSeen(DRAWN.birdies));
    expect(first.ok, "the first press, over a $15 A never saw, was stored").toBe(false);
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1200 } });
    const second = await press.stake("birdies", 2000, stakeSeen(1500));
    expect((await now()).birdies, "the second press went through because the first was refused: $20 over a $12 nobody showed A").toBe(1200);
    expect(second.ok).toBe(false);
    expect(second.error ?? "", "the second refusal does not name the $12 now held").toMatch(dollars(12));
    const third = await press.stake("birdies", 2000, stakeSeen(1200));
    expect(third.ok, `pressed over the $12 the refusal named, it was refused: ${third.error ?? ""}`).toBe(true);
    expect((await now()).birdies).toBe(2000);
  });

  it("SG-N1c A's $20 (seen $10) reached the club, its answer lost; B then stored $15; A's screen sends the $20 again: refused naming $15", async () => {
    expect((await press.stake("birdies", 2000, stakeSeen(DRAWN.birdies))).ok).toBe(true);
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const resent = await press.stake("birdies", 2000, stakeSeen(DRAWN.birdies));
    expect((await now()).birdies, "the resend of a lost answer put $20 over B's newer $15").toBe(1500);
    expect(resent.ok).toBe(false);
    expect(resent.error ?? "").toMatch(dollars(15));
  });

  // Golf, 23 Dec, piece D 1: the stake and its note are ONE fact, "what it is played for", under rule 2.
  it("SG-NT1 A chose Something else, for a pint, having seen $10; B had made it $15: refused, $15 kept, and the pot stays three at $15", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const said = await press.note("birdies", "a pint", stakeSeen(DRAWN.birdies));
    const h = await now();
    expect({ stake: h.birdies, note: h.birdieNote }, "a note over B's $15, which A never saw, took the money off the game without a word").toEqual({ stake: 1500, note: "" });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal does not name the $15 the club holds").toMatch(dollars(15));
    expect(said.error ?? "").toMatch(ANOTHER);
    // Three players at $15 is $45; the pint is no money at all.
    expect(potCents(h.birdies, h.birdieEntrants)).toBe(4500);
  });

  it("SG-NT2 A typed $20 having seen $10; B had made the Birdie pot for a pint: refused naming the pint, and the note is kept", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 0, stakeNote: "a pint" } });
    const said = await press.stake("birdies", 2000, stakeSeen(DRAWN.birdies));
    const h = await now();
    expect({ stake: h.birdies, note: h.birdieNote }, "$20 replaced B's pint, which A never saw, with money").toEqual({ stake: 0, note: "a pint" });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal does not name what B made it, in the ruling's words").toContain('Changed to "a pint" on another screen.');
  });
});

describe("the start form (`SideBetStart`): a game already standing under that name was not seen, so the start is refused (Golf, Gaps (b))", () => {
  beforeEach(() => {
    session = club.playerSession;
  });

  it("SB-1 Larch four's Birdie pot at $15 (p0, p1) stands; p0, in it, starts Larch four's Birdie pot at $20: refused naming $15, sent to Side games, nothing written", async () => {
    await larchFourGame(prisma, club, "birdies", 1500);
    const said = await press.start("birdies", 2000, "", [p(0)]);
    expect(await larchFourHeld(prisma, club, "birdies"), "the start re-priced the game another screen had started, which A never saw").toEqual({ buyInCents: 1500, stakeNote: "", entrants: 2 });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "not the ruling's sentence (no 'started on another screen'; a player's room is Side games, never 'Money')").toMatch(
      sentence("Larch four already has a Birdie pot at $15 a player. Change it on Side games."),
    );
    expect(said.where?.href, "the room's name is not a link to this round's games, a player's only way there from his own Money").toBe(sideGamesHref(club.stage));
  });

  it("SB-1b Larch four's Birdie pot played for a pint stands; p0 starts one at $20: refused naming the pint, the note kept", async () => {
    await larchFourGame(prisma, club, "birdies", 0, "a pint");
    const said = await press.start("birdies", 2000, "", [p(0)]);
    expect(await larchFourHeld(prisma, club, "birdies"), "the start put money over the pint another screen had agreed").toEqual({ buyInCents: 0, stakeNote: "a pint", entrants: 2 });
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(sentence("Larch four already has a Birdie pot played for a pint. Change it on Side games."));
  });

  it("SB-1c the secretary, Winners & money shown, starts Larch four's Birdie pot at $20 over the $15 standing: sent to Winners & money, under Groups' side games", async () => {
    session = club.session;
    request.search = SWITCH_ON;
    await larchFourGame(prisma, club, "birdies", 1500);
    const said = await press.start("birdies", 2000, "", [p(0), p(1)]);
    expect(await larchFourHeld(prisma, club, "birdies"), "a staff start re-priced a game standing under that name").toEqual({ buyInCents: 1500, stakeNote: "", entrants: 2 });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "a tournament's staff with Winners & money shown keep the box there, not on Side games").toMatch(
      sentence("Larch four already has a Birdie pot at $15 a player. Change it on Winners & money, under Groups' side games."),
    );
    expect(said.where?.href ?? "", "the link is not this round's groups' games on Winners & money").toMatch(new RegExp(`^/money\\?(.*&)?round=${club.stage}(&.*)?#groups$`));
  });

  it("SB-1c' the same secretary and press with nothing redesigned shown: sent to Side games", async () => {
    session = club.session;
    await larchFourGame(prisma, club, "birdies", 1500);
    const said = await press.start("birdies", 2000, "", [p(0), p(1)]);
    expect(await larchFourHeld(prisma, club, "birdies")).toEqual({ buyInCents: 1500, stakeNote: "", entrants: 2 });
    expect(said.error ?? "").toMatch(sentence("Larch four already has a Birdie pot at $15 a player. Change it on Side games."));
    expect(said.where?.href).toBe(sideGamesHref(club.stage));
  });

  it("SB-1d a casual round's organizer, the build preview on, starts its Larch four's Birdie pot at $20 over the $15 standing: Side games, never Winners & money", async () => {
    session = club.casual.session;
    request.search = SWITCH_ON;
    const at = { event: club.casual.event, round: club.casual.stage };
    await gameNamed(prisma, club, { kind: "birdies", cents: 1500, people: club.casual.players }, at);
    const said = await press.start("birdies", 2000, "", club.casual.players, at);
    expect(await gameUnder(prisma, club, "birdies", at), "the casual round's game was re-priced").toMatchObject({ buyInCents: 1500, stakeNote: "", in: people(club.casual.players) });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "a casual round has no Winners & money").toMatch(sentence("Larch four already has a Birdie pot at $15 a player. Change it on Side games."));
    expect(said.where?.href).toBe(sideGamesHref(club.casual.stage));
  });

  it("SB-1e p2, in no game, starts a Birdie pot called zz Friday four, which p0 and p1 run at $15 (and its twin, for a pint): the name sentence, nothing of their game", async () => {
    for (const [cents, note] of [[1500, ""], [0, "a pint"]] as const) {
      await drawn(prisma, club);
      await gameNamed(prisma, club, { kind: "birdies", cents, note, people: [p(0), p(1)] }, { name: FRIDAY_FOUR });
      session = club.outsiderSession;
      const said = await press.start("birdies", 2000, "", [p(2)], { name: FRIDAY_FOUR });
      expect(said.ok, `${note || "$15"}: an outsider's start went through`).toBe(false);
      expect(said.error ?? "", `${note || "$15"}: not the screen's own name sentence (and never "Only somebody in this game can change it")`).toMatch(
        sentence("There is already a birdie pot game called that on this round. Give this one its own name."),
      );
      for (const secret of SECRETS) expect(said.error ?? "", `the refusal tells an outsider "${secret}" of a game he is not shown`).not.toContain(secret);
      expect(said.where, "an outsider is given a link to a game he is not shown").toBeUndefined();
      expect(await gameUnder(prisma, club, "birdies", { name: FRIDAY_FOUR }), "their game was touched").toMatchObject({ buyInCents: cents, stakeNote: note, in: people([p(0), p(1)]), asked: [] });
    }
  });

  it("SB-1g p2 starts a Birdie pot called Larch four, a group on the round's tee sheet she is not in: the group sentence, no game made", async () => {
    await teeSheetOf(prisma, club, [{ name: LARCH_FOUR, playerIds: [p(0), p(1)] }, { name: `${MARK} Rowan four`, playerIds: [p(2)] }]);
    session = club.outsiderSession;
    const said = await press.start("birdies", 2000, "", [p(2)]);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(sentence("Larch four is a group out on the course, and that game is theirs to run. Give yours its own name."));
    expect(await gameUnder(prisma, club, "birdies"), "a game was made under a fourball's name by somebody outside it").toBeNull();
  });

  it("SB-1h the secretary starts Larch four's Birdie pot at the same $15 ticking p2 only, over the $15 game of p0 and p1: refused, still exactly p0 and p1", async () => {
    session = club.session;
    await larchFourGame(prisma, club, "birdies", 1500);
    const said = await press.start("birdies", 1500, "", [p(2)]);
    expect(said.ok, "a same-figure start with other people was Saved, and could rewrite who is in it").toBe(false);
    expect(said.error ?? "").toMatch(sentence("Larch four already has a Birdie pot at $15 a player. Change it on Side games."));
    expect(await gameUnder(prisma, club, "birdies"), "a start rewrote who is in a standing game").toMatchObject({ buyInCents: 1500, in: people([p(0), p(1)]), asked: [] });
  });

  it("SB-1i p0 sends the same stake and note with the people p1, p0, p0 over the $15 game of p0 and p1: Started, nothing written", async () => {
    await larchFourGame(prisma, club, "birdies", 1500);
    const before = await gameUnder(prisma, club, "birdies");
    const logged = { save: await lines(prisma, club.event, "sidegame.save"), entrants: await lines(prisma, club.event, "sidegame.entrants") };
    const said = await press.start("birdies", 1500, "", [p(1), p(0), p(0)]);
    expect(said.ok, `the same start, the people in another order with a repeat, was refused: ${said.error ?? ""}`).toBe(true);
    expect(said.id, "Started, but not answered with the game that stands").toBe(before?.id);
    expect(await gameUnder(prisma, club, "birdies"), "rule 4: something was written (the stake, the people, createdBy or the row's time)").toEqual(before);
    expect(
      { save: await lines(prisma, club.event, "sidegame.save"), entrants: await lines(prisma, club.event, "sidegame.entrants") },
      "rule 4: an audit line was written for a press that changed nothing",
    ).toEqual(logged);
  });

  it("SB-1j the secretary starts Larch four's Birdie pot at the $15 standing with NOBODY named, naming p0 and p1: refused, still nobody named", async () => {
    session = club.session;
    await gameNamed(prisma, club, { kind: "birdies", cents: 1500, people: [] });
    const said = await press.start("birdies", 1500, "", [p(0), p(1)]);
    expect(said.ok, "a game with nobody named is not 'the same people' as a start naming two").toBe(false);
    expect(said.error ?? "").toMatch(sentence("Larch four already has a Birdie pot at $15 a player. Change it on Side games."));
    expect(await gameUnder(prisma, club, "birdies")).toMatchObject({ buyInCents: 1500, in: [], asked: [] });
  });

  it("SB-1k the secretary starts Larch four's Birdie pot at $20 naming p0 and a player of another tournament: refused, NO game made", async () => {
    session = club.session;
    const said = await press.start("birdies", 2000, "", [p(0), club.casual.players[0]]);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(NOT_IN_ROUND);
    expect(await gameUnder(prisma, club, "birdies"), "half a start: a priced game was made though one person could not be named").toBeNull();
  });

  it("SB-1m p0 starts Larch four's Birdie pot at $20 naming herself and p2, who holds no row under that name: refused, NO game made", async () => {
    const said = await press.start("birdies", 2000, "", [p(0), p(2)]);
    expect(said.ok, "a player staked somebody who never asked").toBe(false);
    expect(said.error ?? "").toMatch(NOT_ASKED);
    expect(await gameUnder(prisma, club, "birdies")).toBeNull();
  });

  it("SB-1n p0 starts Larch four's Birdie pot naming p1 only (p1 is in its Low net game): refused, a start has her in it; no game", async () => {
    await larchFourGame(prisma, club, "low-net", 500);
    const said = await press.start("birdies", 2000, "", [p(1)]);
    expect(said.ok, "a player started a game she is not in").toBe(false);
    expect(said.error ?? "").toMatch(NEEDS_YOU);
    expect(await gameUnder(prisma, club, "birdies")).toBeNull();
    expect(await gameUnder(prisma, club, "low-net"), "the Low net game was touched").toMatchObject({ buyInCents: 500, in: people([p(0), p(1)]) });
  });

  it("SB-1o a Birdie pot at $15 stands under Larch four with p0 and p1; p0 starts its Eagles at $15 naming both: started with both, in one press", async () => {
    await larchFourGame(prisma, club, "birdies", 1500);
    const logged = await lines(prisma, club.event, "sidegame.save");
    const said = await press.start("eagles", 1500, "", [p(0), p(1)]);
    expect(said.ok, `a start naming people already in a side game under that name was refused: ${said.error ?? ""}`).toBe(true);
    const eagles = await gameUnder(prisma, club, "eagles");
    expect(eagles, "the people the press carried are not who is in it").toMatchObject({ buyInCents: 1500, stakeNote: "", in: people([p(0), p(1)]), asked: [] });
    // $15 x the two in it: a $30 pot.
    expect(potCents(eagles?.buyInCents ?? 0, eagles?.in.length ?? 0)).toBe(3000);
    expect(await lines(prisma, club.event, "sidegame.save"), "a start is not ONE audit line").toBe(logged + 1);
    expect(await gameUnder(prisma, club, "birdies")).toMatchObject({ buyInCents: 1500, in: people([p(0), p(1)]) });
  });

  it("SB-1o-x only a skins game stands under Larch four (p0, p1); p0 starts its Birdie pot naming both: refused, a row on skins is a word about skins; no game", async () => {
    await skinsNamed(prisma, club, { cents: 800, people: [p(0), p(1)] });
    const said = await press.start("birdies", 2000, "", [p(0), p(1)]);
    expect(said.ok, "a skins stake was taken as consent to a side game").toBe(false);
    expect(said.error ?? "").toMatch(NOT_ASKED);
    expect(await gameUnder(prisma, club, "birdies")).toBeNull();
    expect((await potUnder(prisma, club)).pot).toMatchObject({ buyInCents: 800, in: people([p(0), p(1)]) });
  });

  it("SB-1p p0 and p1's skins stand under zz Friday four; p2 starts its Birdie pot: the name is taken, nothing of theirs said, nothing made", async () => {
    await skinsNamed(prisma, club, { cents: 800, people: [p(0), p(1)] }, { name: FRIDAY_FOUR });
    session = club.outsiderSession;
    const said = await press.start("birdies", 2000, "", [p(2)], { name: FRIDAY_FOUR });
    expect(said.ok, "an outsider started a game under the name other people's money is kept under").toBe(false);
    expect(said.error ?? "").toMatch(sentence("That name is taken by another game on this round. Give this one its own name."));
    for (const secret of [...SECRETS, "8"]) expect(said.error ?? "", `the refusal tells an outsider "${secret}"`).not.toContain(secret);
    expect(await gameUnder(prisma, club, "birdies", { name: FRIDAY_FOUR })).toBeNull();
    expect((await potUnder(prisma, club, { name: FRIDAY_FOUR })).pot).toMatchObject({ buyInCents: 800, in: people([p(0), p(1)]) });
  });

  it("SB-1q the secretary's same start (Larch four, Birdie pot, $20, p0 and p1) lands twice at once: one game, both answered Started", async () => {
    session = club.session;
    const logged = await lines(prisma, club.event, "sidegame.save");
    const [a, b] = await Promise.all([press.start("birdies", 2000, "", [p(0), p(1)]), press.start("birdies", 2000, "", [p(0), p(1)])]);
    expect([a.ok, b.ok], `two identical starts at once were not both Started: ${a.error ?? ""} ${b.error ?? ""}`).toEqual([true, true]);
    const game = await gameUnder(prisma, club, "birdies");
    expect(game).toMatchObject({ buyInCents: 2000, stakeNote: "", in: people([p(0), p(1)]) });
    expect([a.id, b.id], "the two answers do not name the one game").toEqual([game?.id, game?.id]);
    expect(await lines(prisma, club.event, "sidegame.save"), "the second start, finding the first, wrote again").toBe(logged + 1);
  });

  it("SB-1r p0 starts Larch four's Birdie pot with an EMPTY list: refused, a start has her in it; no game", async () => {
    const said = await press.start("birdies", 2000, "", []);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(NEEDS_YOU);
    expect(await gameUnder(prisma, club, "birdies")).toBeNull();
  });

  // The Principal Engineer's review of the piece D build, F3: a staff start naming nobody is a nested create of NO people. The door
  // allows it (staff may start a game and tick people in later), so the game is made, and made empty, at both doors.
  it("SB-1r-s the secretary starts Larch four's Birdie pot at $20, and its skins at $8, naming NOBODY: each started, saved, with nobody in it", async () => {
    session = club.session;
    const logged = { side: await lines(prisma, club.event, "sidegame.save"), skins: await lines(prisma, club.event, "skins.pot") };
    const side = await press.start("birdies", 2000, "", []);
    expect(side.ok, `a staff start naming nobody was refused at the side game door: ${side.error ?? ""}`).toBe(true);
    const game = await gameUnder(prisma, club, "birdies");
    expect(game, "the side game a staff start naming nobody made is not stored, or not empty").toMatchObject({ id: side.id, buyInCents: 2000, stakeNote: "", in: [], asked: [] });
    // $20 x nobody in it: nothing in the pot yet.
    expect(potCents(game?.buyInCents ?? 0, game?.in.length ?? 0)).toBe(0);
    const skins = await press.startSkins(800, "", []);
    expect(skins.ok, `a staff start naming nobody was refused at the skins door: ${skins.error ?? ""}`).toBe(true);
    const after = await potUnder(prisma, club);
    expect(after.pot, "the skins pot a staff start naming nobody made is not stored, or not empty").toMatchObject({ id: skins.id, buyInCents: 800, stakeNote: "", in: [] });
    expect(after.pots, "not one Larch four skins pot").toBe(1);
    expect(
      { side: await lines(prisma, club.event, "sidegame.save"), skins: await lines(prisma, club.event, "skins.pot") },
      "each start is not ONE audit line",
    ).toEqual({ side: logged.side + 1, skins: logged.skins + 1 });
  });

  it("SB-1s p0's list holds p1 and a made-up id, and not herself: answered as an id not in this round, never as 'has you in it'", async () => {
    const said = await press.start("birdies", 2000, "", [p(1), "zz-not-a-player"]);
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the made-up id was not answered first").toMatch(NOT_IN_ROUND);
    expect(await gameUnder(prisma, club, "birdies")).toBeNull();
  });

  it("SB-1Z Larch four's Birdie pot stands with no stake and no note; p0 starts it at $20: refused, 'with no stake', never '$0 a player'", async () => {
    await larchFourGame(prisma, club, "birdies", 0);
    const said = await press.start("birdies", 2000, "", [p(0)]);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(sentence("Larch four already has a Birdie pot with no stake. Change it on Side games."));
    expect(await gameUnder(prisma, club, "birdies")).toMatchObject({ buyInCents: 0, stakeNote: "", in: people([p(0), p(1)]) });
  });

  it("SB-2 Larch four's net skins over all 18 at $8 (p0, p1) stands; p0 starts Larch four's skins at $5 from the start form: refused naming $8, one pot, unchanged", async () => {
    await skinsNamed(prisma, club, { cents: 800, people: [p(0), p(1)] });
    const said = await press.startSkins(500, "", [p(0)]);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(sentence("Larch four already has a net skins game at $8 a player. Change it on Side games."));
    const after = await potUnder(prisma, club);
    expect(after.pot, "the start re-priced the skins another screen had started").toMatchObject({ buyInCents: 800, stakeNote: "", in: people([p(0), p(1)]) });
    expect(after.pots, "a second Larch four skins pot was made beside the one refused").toBe(1);
  });
});

describe("a start sent again after its answer was lost (rule 4: the same stake, note and people) is Started; a different one is refused", () => {
  const twice = async (start: () => Promise<{ ok: boolean; id?: string; error?: string }>) => {
    const first = await start();
    expect(first.ok, `the first start was refused: ${first.error ?? ""}`).toBe(true);
    // Its answer is lost: the form, never told, sends the very same press again.
    const again = await start();
    expect(again.ok, `the same start sent again was refused: ${again.error ?? ""}`).toBe(true);
    expect(again.error ?? "").not.toMatch(/already has/);
    expect(again.id, "the resend is not answered with the game the first press made").toBe(first.id);
    return first.id;
  };

  it("SB-1f p0 alone starts Larch four's Birdie pot at $20; the same press again: one game, $20, exactly p0, one audit line; then $25 is refused naming $20", async () => {
    session = club.playerSession;
    const logged = await lines(prisma, club.event, "sidegame.save");
    const id = await twice(() => press.start("birdies", 2000, "", [p(0)]));
    const game = await gameUnder(prisma, club, "birdies");
    expect(game, "not one Birdie pot at $20, no note, with exactly the presser in it").toMatchObject({ id, buyInCents: 2000, stakeNote: "", in: [p(0)], asked: [] });
    // $20 x the one in it: a $20 pot.
    expect(potCents(game?.buyInCents ?? 0, game?.in.length ?? 0)).toBe(2000);
    expect(await lines(prisma, club.event, "sidegame.save"), "a start and its resend are not ONE audit line").toBe(logged + 1);
    const dearer = await press.start("birdies", 2500, "", [p(0)]);
    expect(dearer.ok, "a start never re-prices, his own game included").toBe(false);
    expect(dearer.error ?? "").toMatch(sentence("Larch four already has a Birdie pot at $20 a player. Change it on Side games."));
    expect((await gameUnder(prisma, club, "birdies"))?.buyInCents).toBe(2000);
  });

  it("SB-1f-s the secretary starts Larch four's Birdie pot at $20 naming p0 and p1; the same press again: one game, exactly the two, one audit line; $25 refused", async () => {
    session = club.session;
    const logged = await lines(prisma, club.event, "sidegame.save");
    await twice(() => press.start("birdies", 2000, "", [p(0), p(1)]));
    const game = await gameUnder(prisma, club, "birdies");
    expect(game, "the people the press carried are not who is in it").toMatchObject({ buyInCents: 2000, stakeNote: "", in: people([p(0), p(1)]), asked: [] });
    // $20 x the two in it: a $40 pot.
    expect(potCents(game?.buyInCents ?? 0, game?.in.length ?? 0)).toBe(4000);
    expect(await lines(prisma, club.event, "sidegame.save")).toBe(logged + 1);
    const dearer = await press.start("birdies", 2500, "", [p(0), p(1)]);
    expect(dearer.ok).toBe(false);
    expect(dearer.error ?? "").toMatch(sentence("Larch four already has a Birdie pot at $20 a player. Change it on Side games."));
    expect((await gameUnder(prisma, club, "birdies"))?.buyInCents).toBe(2000);
  });

  it("SB-2f p0 alone starts Larch four's skins at $8; the same press again: one pot, exactly p0, one audit line; then $5 is refused naming $8", async () => {
    session = club.playerSession;
    const logged = await lines(prisma, club.event, "skins.pot");
    const id = await twice(() => press.startSkins(800, "", [p(0)]));
    const after = await potUnder(prisma, club);
    expect(after.pot, "not one skins pot at $8 with exactly the presser in it").toMatchObject({ id, buyInCents: 800, stakeNote: "", in: [p(0)] });
    expect(after.pots).toBe(1);
    expect(await lines(prisma, club.event, "skins.pot")).toBe(logged + 1);
    const cheaper = await press.startSkins(500, "", [p(0)]);
    expect(cheaper.ok).toBe(false);
    expect(cheaper.error ?? "").toMatch(sentence("Larch four already has a net skins game at $8 a player. Change it on Side games."));
    expect((await potUnder(prisma, club)).pot?.buyInCents).toBe(800);
  });

  it("SB-2f-s the secretary starts Larch four's skins at $8 naming p0 and p1; the same press again: one pot, exactly the two; $5 refused naming $8", async () => {
    session = club.session;
    await twice(() => press.startSkins(800, "", [p(0), p(1)]));
    const after = await potUnder(prisma, club);
    expect(after.pot).toMatchObject({ buyInCents: 800, in: people([p(0), p(1)]) });
    // $8 x the two in it: a $16 pot.
    expect(potCents(after.pot?.buyInCents ?? 0, after.pot?.in.length ?? 0)).toBe(1600);
    const cheaper = await press.startSkins(500, "", [p(0), p(1)]);
    expect(cheaper.ok).toBe(false);
    expect(cheaper.error ?? "").toMatch(sentence("Larch four already has a net skins game at $8 a player. Change it on Side games."));
  });
});

describe("a completed tournament: the lock comes first, whatever stands and whoever presses (Golf, Gaps (c))", () => {
  beforeEach(() => {
    session = club.playerSession;
  });

  it("SB-K1 Larch four's Birdie pot at $15 stands; completed; p0, in it, starts it at $20: the lock, never 'already has'; nothing written", async () => {
    await larchFourGame(prisma, club, "birdies", 1500);
    await tournamentIs(prisma, club, "completed");
    const said = await press.start("birdies", 2000, "", [p(0)]);
    expect(said.ok).toBe(false);
    expect(said.lock, "the refusal does not come from the money lock").toMatchObject({ scope: "money", by: "completed" });
    expect(said.error ?? "").toMatch(LOCKED_START("start a side game"));
    expect(await gameUnder(prisma, club, "birdies")).toMatchObject({ buyInCents: 1500, in: people([p(0), p(1)]) });
  });

  it("SB-K1c the same, reopened: the same press gets the (b) sentence again", async () => {
    await larchFourGame(prisma, club, "birdies", 1500);
    await tournamentIs(prisma, club, "completed");
    await tournamentIs(prisma, club, "live");
    const said = await press.start("birdies", 2000, "", [p(0)]);
    expect(said.lock, "reopened, still locked").toBeUndefined();
    expect(said.error ?? "").toMatch(sentence("Larch four already has a Birdie pot at $15 a player. Change it on Side games."));
  });

  it("SB-K2 completed, nothing standing; p0 starts Larch four's Birdie pot at $20: the lock, no game made", async () => {
    await tournamentIs(prisma, club, "completed");
    const said = await press.start("birdies", 2000, "", [p(0)]);
    expect(said.lock).toMatchObject({ scope: "money", by: "completed" });
    expect(said.error ?? "").toMatch(LOCKED_START("start a side game"));
    expect(await gameUnder(prisma, club, "birdies"), "a game was started on a completed tournament").toBeNull();
  });

  it("SB-K3 completed; p2, the outsider of SB-1e, starts a Birdie pot called zz Friday four: the lock, not the name sentence", async () => {
    await gameNamed(prisma, club, { kind: "birdies", cents: 1500, people: [p(0), p(1)] }, { name: FRIDAY_FOUR });
    await tournamentIs(prisma, club, "completed");
    session = club.outsiderSession;
    const said = await press.start("birdies", 2000, "", [p(2)], { name: FRIDAY_FOUR });
    expect(said.lock, "the outsider was answered about the game before the lock").toMatchObject({ scope: "money", by: "completed" });
    expect(said.error ?? "").toMatch(LOCKED_START("start a side game"));
    expect(await gameUnder(prisma, club, "birdies", { name: FRIDAY_FOUR })).toMatchObject({ buyInCents: 1500, in: people([p(0), p(1)]) });
  });

  it("SB-K4 p0's start (Larch four, Birdie pot, $20, herself) was made while live; completed; the resend after its lost answer: the lock, not Started; nothing written", async () => {
    expect((await press.start("birdies", 2000, "", [p(0)])).ok).toBe(true);
    const before = await gameUnder(prisma, club, "birdies");
    const logged = await lines(prisma, club.event, "sidegame.save");
    await tournamentIs(prisma, club, "completed");
    const said = await press.start("birdies", 2000, "", [p(0)]);
    expect(said.ok, "a completed tournament answered a start Started").toBe(false);
    expect(said.lock).toMatchObject({ scope: "money", by: "completed" });
    expect(await gameUnder(prisma, club, "birdies")).toEqual(before);
    expect(await lines(prisma, club.event, "sidegame.save")).toBe(logged);
  });

  it("SB-K5 Larch four's skins at $8 stands; completed; p0 starts its skins at $10: the lock, with 'start a skins game'; nothing written", async () => {
    await skinsNamed(prisma, club, { cents: 800, people: [p(0), p(1)] });
    await tournamentIs(prisma, club, "completed");
    const said = await press.startSkins(1000, "", [p(0)]);
    expect(said.lock).toMatchObject({ scope: "money", by: "completed" });
    expect(said.error ?? "").toMatch(LOCKED_START("start a skins game"));
    expect((await potUnder(prisma, club)).pot).toMatchObject({ buyInCents: 800, in: people([p(0), p(1)]) });
  });
});

describe("a press that says neither what it saw nor that it starts is refused, nothing written (Golf, Gaps (d))", () => {
  /** What an old page open across a release sends in the sixth place: nothing at all, an empty object, or both words at once. */
  const NEITHER: Array<{ what: string; extra: unknown[]; skins: object }> = [
    { what: "nothing sent", extra: [], skins: {} },
    { what: "an empty press", extra: [{}], skins: {} },
    { what: "both words at once", extra: [{ saw: stakeSeen(1500), start: { playerIds: [] } }], skins: { saw: stakeSeen(800), start: { playerIds: [] } } },
  ];

  it("SB-N1 over Larch four's Birdie pot at $15: the (d) sentence, the game unchanged", async () => {
    for (const n of NEITHER) {
      await drawn(prisma, club);
      await larchFourGame(prisma, club, "birdies", 1500);
      const said = await press.neither("birdies", 2000, n.extra);
      expect(said.ok, `${n.what}: stored`).toBe(false);
      expect(said.error ?? "", `${n.what}: not the (d) sentence`).toMatch(UNCLEAR);
      expect(await gameUnder(prisma, club, "birdies"), n.what).toMatchObject({ buyInCents: 1500, in: people([p(0), p(1)]) });
    }
  });

  it("SB-N2 with nothing standing under Larch four: the (d) sentence, no game made", async () => {
    for (const n of NEITHER) {
      await drawn(prisma, club);
      const said = await press.neither("birdies", 2000, n.extra);
      expect(said.error ?? "", `${n.what}: not the (d) sentence`).toMatch(UNCLEAR);
      expect(await gameUnder(prisma, club, "birdies"), `${n.what}: a game was made by a press that said neither`).toBeNull();
    }
  });

  it("SB-N3 the skins door, over Larch four's skins at $8 and with nothing standing: the (d) sentence, nothing written", async () => {
    for (const n of NEITHER) {
      await drawn(prisma, club);
      await skinsNamed(prisma, club, { cents: 800, people: [p(0), p(1)] });
      const over = await press.neitherSkins(500, n.skins);
      expect(over.error ?? "", `${n.what}: over a pot, not the (d) sentence`).toMatch(UNCLEAR);
      expect((await potUnder(prisma, club)).pot, n.what).toMatchObject({ buyInCents: 800, in: people([p(0), p(1)]) });
      await drawn(prisma, club);
      const none = await press.neitherSkins(500, n.skins);
      expect(none.error ?? "", `${n.what}: over nothing, not the (d) sentence`).toMatch(UNCLEAR);
      expect((await potUnder(prisma, club)).pots, `${n.what}: a pot was made by a press that said neither`).toBe(0);
    }
  });

  it("SB-N4 on a completed tournament the same press gets the lock, not the (d) sentence", async () => {
    await larchFourGame(prisma, club, "birdies", 1500);
    await tournamentIs(prisma, club, "completed");
    const said = await press.neither("birdies", 2000);
    expect(said.lock, "the (d) sentence was said before the lock").toMatchObject({ scope: "money", by: "completed" });
    expect(said.error ?? "").not.toMatch(UNCLEAR);
    expect(said.error ?? "", "a press that is no start keeps the verb 'change'").toContain("to change a side game.");
  });
});

describe("a stake typed over a game removed meanwhile (Golf, Piece D: consent and wording, 2.5)", () => {
  it("SG-RM1 A typed $20 in Larch four's Birdie box having seen $10; B had removed the game: refused, 'Removed on another screen', no game made", async () => {
    await gameNamed(prisma, club, { kind: "birdies", cents: 1000, people: [p(0), p(1)] });
    await prisma.sideGame.deleteMany({ where: { stageId: club.stage, kind: "birdies", groupKey: LARCH_FOUR } });
    const said = await press.groupStake("birdies", 2000, stakeSeen(1000));
    expect(said.ok, "a stake typed over a removed game started it again without a word").toBe(false);
    expect(said.error ?? "").toMatch(sentence("Removed on another screen. You typed $20: type it again to start it again."));
    expect(await gameUnder(prisma, club, "birdies")).toBeNull();
  });

  it("SG-RM2 refused as removed, A types $20 again, having seen nothing there: started at $20", async () => {
    await gameNamed(prisma, club, { kind: "birdies", cents: 1000, people: [p(0), p(1)] });
    await prisma.sideGame.deleteMany({ where: { stageId: club.stage, kind: "birdies", groupKey: LARCH_FOUR } });
    expect((await press.groupStake("birdies", 2000, stakeSeen(1000))).ok).toBe(false);
    const again = await press.groupStake("birdies", 2000, NOTHING_THERE);
    expect(again.ok, `typed again over the nothing the refusal named, it was refused: ${again.error ?? ""}`).toBe(true);
    expect(await gameUnder(prisma, club, "birdies")).toMatchObject({ buyInCents: 2000, stakeNote: "" });
  });
});

describe("the skins pot's buy-in (Money, the skins card's Save): money, rule 2", () => {
  it("SK-R2 A typed $8 having seen $5; B had made it $10: refused naming $10, and the pot stays three at $10", async () => {
    await prisma.skinsPot.update({ where: { id: club.pot }, data: { buyInCents: 1000 } });
    const said = await press.buyIn(800, stakeSeen(DRAWN.skins));
    expect((await now()).skins, "$8, typed over the $5 A saw, was stored over B's $10 without a word").toBe(1000);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(dollars(10));
    expect(said.error ?? "").toMatch(ANOTHER);
    const h = await now();
    // Three players at $10 is a $30 pot (not $24 at A's $8).
    expect(potCents(h.skins, h.potEntrants)).toBe(3000);
  });

  it("SK-R3 Save pressed with the buy-in box untouched at the $5 it was drawn with, over B's $10: refused, never $5 over $10", async () => {
    await prisma.skinsPot.update({ where: { id: club.pot }, data: { buyInCents: 1000 } });
    const said = await press.buyIn(DRAWN.skins, stakeSeen(DRAWN.skins));
    expect((await now()).skins, "the $5 nobody typed was stored over B's $10").toBe(1000);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(dollars(10));
  });

  it("SK-R4 A cleared the buy-in (no stake) having seen $5; B had made it $10: refused, B's $10 kept", async () => {
    await prisma.skinsPot.update({ where: { id: club.pot }, data: { buyInCents: 1000 } });
    const said = await press.buyIn(0, stakeSeen(DRAWN.skins));
    expect((await now()).skins, "a Clear over B's $10, which A never saw, took the money off the pot without a word").toBe(1000);
    expect(said.ok).toBe(false);
  });

  it("SK-NT1 the pot is played for a pint; the skins card's Save sends the buy-in it shows ($0) and no note: the pint is kept", async () => {
    await prisma.skinsPot.update({ where: { id: club.pot }, data: { buyInCents: 0, stakeNote: "a pint" } });
    // As the card presses today: the buy-in box, and no note at all (the card has no note box).
    const said = await press.buyIn(0, stakeSeen(0, "a pint"));
    const h = await now();
    expect({ stake: h.skins, note: h.skinsNote }, "a press that sent no note read the missing note as none and wiped the pint").toEqual({ stake: 0, note: "a pint" });
    expect(said.ok, `a Save that changed nothing was refused: ${said.error ?? ""}`).toBe(true);
  });
});

describe("the skins card's Holes: another nine is ANOTHER pot (Golf, 23 Dec, piece D 2)", () => {
  it("SK-S3 a net Front 9 pot at $8 already stands; A's card, showing All 18 at $5, chooses Front 9 and saves: refused naming $8, both pots as they were", async () => {
    await prisma.skinsPot.create({ data: { eventId: club.event, stageId: club.stage, net: true, scope: "front", buyInCents: 800 } });
    const said = await press.buyIn(DRAWN.skins, NOTHING_THERE, "front");
    expect(await potAt(prisma, club, "front"), "the Front 9 pot another screen set, never shown on this card, was re-priced at $5").toMatchObject({ buyInCents: 800 });
    expect(await potAt(prisma, club, "full")).toEqual({ buyInCents: DRAWN.skins, stakeNote: "", entrants: 3 });
    expect(said.ok).toBe(false);
    // Golf, "Piece D: consent and wording" 2.3: the clause "set on another screen" goes, by Gaps (b); the $8 stays.
    expect(said.error ?? "", "not the ruling's sentence").toMatch(sentence("There is already a Front 9 net skins game at $8 a player. Change it on its own card."));
  });

  it("SK-S4 Front 9 chosen with nothing on the card's buy-in ($0): refused, and no pot is started", async () => {
    const said = await press.buyIn(0, NOTHING_THERE, "front");
    expect(await potAt(prisma, club, "front"), "a Front 9 pot was started with no buy-in").toBeNull();
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toBe("Enter a buy-in per player to start a Front 9 game.");
  });
});

describe("the cup: points to win and the holder are two facts, and each decides who wins the cup", () => {
  it("CU-R1 B made Rowan the holder; A's press of the points to win alone (15) keeps Rowan", async () => {
    await prisma.event.update({ where: { id: club.event }, data: { cupHolderGroupId: club.rowan } });
    const said = await press.cup({ pointsToWin: 15 }, { pointsToWin: DRAWN.cupPoints });
    expect((await now()).cup.holder, "a press of the points to win took off the holder B chose, which it never sent").toBe(club.rowan);
    expect(said.ok, `a press of the points alone was refused: ${said.error ?? ""}`).toBe(true);
    expect((await now()).cup).toEqual({ points: 15, holder: club.rowan });
  });

  it("CU-R1b B made it 16 points to win; A's press of the holder alone (Larch) keeps 16", async () => {
    await prisma.event.update({ where: { id: club.event }, data: { cupPointsToWin: 16 } });
    const said = await press.cup({ holderGroupId: club.larch }, { holderGroupId: DRAWN.holder });
    expect(said.ok, `a press of the holder alone was refused, so the tile must post the points it was drawn with: ${said.error ?? ""}`).toBe(true);
    expect((await now()).cup, "a press of the holder changed the points to win it did not send").toEqual({ points: 16, holder: club.larch });
  });

  it("CU-R2 A chose Larch as holder having seen nobody; B had made Rowan the holder: refused naming Rowan; A's 15 on the same press not half-saved", async () => {
    await prisma.event.update({ where: { id: club.event }, data: { cupHolderGroupId: club.rowan } });
    const said = await press.cup({ pointsToWin: 15, holderGroupId: club.larch }, { pointsToWin: DRAWN.cupPoints, holderGroupId: DRAWN.holder });
    expect((await now()).cup, "Larch, chosen over a holder A never saw, was stored, or the 15 of the same press was").toEqual({ points: DRAWN.cupPoints, holder: club.rowan });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal does not name Rowan, the holder the club has").toContain(`${MARK} Rowan`);
    expect(said.error ?? "").toMatch(ANOTHER);
  });

  it("CU-R3 A typed 15 points to win having seen 14½; B had made it 16: refused naming 16", async () => {
    await prisma.event.update({ where: { id: club.event }, data: { cupPointsToWin: 16 } });
    const said = await press.cup({ pointsToWin: 15 }, { pointsToWin: DRAWN.cupPoints });
    expect((await now()).cup.points, "15, typed over the 14½ A saw, was stored over B's 16").toBe(16);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(/\b16\b/);
  });
});

describe("the league: how results become points", () => {
  beforeEach(() => {
    session = club.leagueSession;
  });

  it("LG-R1 B made the match bonus 3 and the play-offs 4 clubs; A's press of the pairs alone (6) keeps both", async () => {
    await prisma.event.update({ where: { id: club.league }, data: { leagueMatchBonus: 3, leaguePlayoffClubs: 4 } });
    const said = await press.league({ pairs: 6 }, { pairs: DRAWN.league.pairs });
    expect(said.ok, `a press of the pairs alone was refused, so the form must post every setting it was drawn with: ${said.error ?? ""}`).toBe(true);
    expect((await now()).league, "a press of the pairs changed a setting it did not send").toEqual({ points: DRAWN.league.points, matchBonus: 3, pairs: 6, playoffs: 4 });
  });

  it("LG-R2 A typed a bonus of 1 having seen 2, with 6 pairs on the same press; B had made the bonus 3: refused naming 3, nothing stored", async () => {
    await prisma.event.update({ where: { id: club.league }, data: { leagueMatchBonus: 3 } });
    const said = await press.league(
      { points: DRAWN.league.points, matchBonus: 1, pairs: 6, playoffs: 0 },
      { points: DRAWN.league.points, matchBonus: DRAWN.league.matchBonus, pairs: DRAWN.league.pairs, playoffs: DRAWN.league.playoffs },
    );
    expect((await now()).league, "a bonus typed over one A never saw was stored, or the pairs of the same press were").toEqual({ ...DRAWN.league, matchBonus: 3 });
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(/\b3\b/);
    expect(said.error ?? "").toMatch(ANOTHER);
  });

  it("LG-R3 A chose holes only having seen holes and match; B had chosen match only: refused naming match only", async () => {
    await prisma.event.update({ where: { id: club.league }, data: { leaguePoints: "match" } });
    // The whole form, as the screen posts it today: the other three are as the club holds them, so only the system can be judged.
    const said = await press.league({ points: "holes", matchBonus: DRAWN.league.matchBonus, pairs: DRAWN.league.pairs, playoffs: DRAWN.league.playoffs }, { points: DRAWN.league.points });
    expect((await now()).league.points, "a scoring system chosen over one A never saw was stored without a word").toBe("match");
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal does not name the system the club holds, in its own label").toContain(LEAGUE_POINTS_LABEL.match);
  });

  // Golf, 23 Dec, piece D 6: all five settings are rule 2, five separate facts; one refusal refuses the whole press, nothing written.
  // The whole form, as the screen posts it today, the other settings as the club holds them, so only the one fact can be judged.
  it("LG-R4 A typed 5 pairs per club having seen 4; B had made it 6: refused naming 6 pairs, nothing written", async () => {
    await prisma.event.update({ where: { id: club.league }, data: { leaguePairs: 6 } });
    const said = await press.league({ ...DRAWN.league, pairs: 5 }, { ...DRAWN.league });
    expect((await now()).league, "5 pairs, typed over the 4 A saw, were stored over B's 6").toEqual({ ...DRAWN.league, pairs: 6 });
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toBe("Changed to 6 pairs on another screen. You typed 5: type it again to replace it.");
  });

  it("LG-R5 A chose play-offs for 8 clubs having seen none; B had made it play-offs for 4: refused naming 4 clubs, nothing written", async () => {
    await prisma.event.update({ where: { id: club.league }, data: { leaguePlayoffClubs: 4 } });
    const said = await press.league({ ...DRAWN.league, playoffs: 8 }, { ...DRAWN.league });
    expect((await now()).league, "play-offs for 8, chosen over the none A saw, were stored over B's 4").toEqual({ ...DRAWN.league, playoffs: 4 });
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toBe("Changed to play-offs for 4 clubs on another screen. You chose 8 clubs: choose it again to replace it.");
  });

  it("LG-R6 A chose Loses the match having seen Play it later; B had made it The match is halved: refused, no marked match judged again, no prize taken back", async () => {
    // B's own save, as the league's door writes it: the answer now halved, and the week's marked match written halved.
    const week = await leagueWeek(prisma, club, MARK, "halve");
    await prisma.event.update({ where: { id: club.league }, data: { leagueAbsentPair: absentPairChanged("", "halve", []) } });
    const before = await prisma.match.findUniqueOrThrow({ where: { id: week.match }, select: { holes: true, forfeitedBy: true, absentSide: true, resultOnly: true } });
    const said = await press.league({ ...DRAWN.league, absentPair: "loses" }, { ...DRAWN.league, absentPair: "later" });
    const stored = await prisma.event.findUniqueOrThrow({ where: { id: club.league }, select: { leagueAbsentPair: true } });
    expect(absentPairNow(stored.leagueAbsentPair), "Loses the match, chosen over the halved match A never saw, was stored").toBe("halve");
    expect(
      await prisma.match.findUniqueOrThrow({ where: { id: week.match }, select: { holes: true, forfeitedBy: true, absentSide: true, resultOnly: true } }),
      "a refused press judged the marked match again: the halved match was rewritten",
    ).toEqual(before);
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: week.prize }, select: { winnerId: true } })).winnerId, "a refused press took a prize back").not.toBeNull();
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "not the ruling's sentence").toMatch(
      /^Changed to The match is halved on another screen\. You chose Loses the match( · standard)?: choose it again to replace it\.$/,
    );
  });
});

describe("the round's handicap allowance (the allowance line's Change and Save): a handicap, rule 2", () => {
  it("AL-R2 A typed 75% having seen 100%; B had made it 90%: refused naming 90%, and the field still plays off 13", async () => {
    await prisma.stage.update({ where: { id: club.stage }, data: { handicapAllowance: 90 } });
    const said = await press.allowance(75, false, { allowance: DRAWN.allowance });
    expect((await now()).allowance, "75%, typed over the 100% A saw, was stored over B's 90% without a word").toBe(90);
    expect(said.needsConfirm ?? false, "A was asked about re-scoring cards for a figure the club will not take").toBe(false);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(/\b90 ?%/);
    expect(said.error ?? "").toMatch(ANOTHER);
    // 14.5752 x 90% = 13.1177: plays off 13 (at A's 75% it would be 11).
    expect(await playsOff(), "the player does not play off the 13 B's 90% gives").toBe(13);
  });

  it("AL-R3 the same press made with force (the answer to 'cards are in'): still refused, B's 90% kept", async () => {
    await prisma.stage.update({ where: { id: club.stage }, data: { handicapAllowance: 90 } });
    const said = await press.allowance(75, true, { allowance: DRAWN.allowance });
    expect((await now()).allowance, "a forced press went over B's 90%: the force answered the stale figure, not only the cards").toBe(90);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(/\b90 ?%/);
  });

  it("AL-R4 Save pressed with the box untouched at the 100% it was opened with, over B's 90%: refused, never 100% over 90%", async () => {
    await prisma.stage.update({ where: { id: club.stage }, data: { handicapAllowance: 90 } });
    const said = await press.allowance(DRAWN.allowance, false, { allowance: DRAWN.allowance });
    expect((await now()).allowance, "the 100% nobody typed was stored over B's 90%: the field plays off 15, not 13").toBe(90);
    expect(said.ok).toBe(false);
  });

  it("AL-N6 refused naming 90%; a third tab stores 85%; A presses 75% again over the 90% it was shown: refused naming 85%; again over 85%: saved, plays off 11", async () => {
    await prisma.stage.update({ where: { id: club.stage }, data: { handicapAllowance: 90 } });
    expect((await press.allowance(75, false, { allowance: DRAWN.allowance })).ok, "the first press, over a 90% A never saw, was stored").toBe(false);
    await prisma.stage.update({ where: { id: club.stage }, data: { handicapAllowance: 85 } });
    const second = await press.allowance(75, false, { allowance: 90 });
    expect((await now()).allowance, "the second press went through because the first was refused: 75% over an 85% nobody showed A").toBe(85);
    expect(second.ok).toBe(false);
    expect(second.error ?? "").toMatch(/\b85 ?%/);
    // 14.5752 x 85% = 12.3889: plays off 12 while the 85% stands.
    expect(await playsOff()).toBe(12);
    const third = await press.allowance(75, false, { allowance: 85 });
    expect(third.ok, `pressed over the 85% the refusal named, it was refused: ${third.error ?? ""}`).toBe(true);
    expect((await now()).allowance).toBe(75);
    // 14.5752 x 75% = 10.9314: plays off 11.
    expect(await playsOff()).toBe(11);
  });

  /*
   * "BACK TO 95%" (Golf, 23 Dec, piece D 7a): over a newer committee figure the person did not see, it is refused like a Clear. The
   * round's own recommendation is the door's: individual stroke play, `recommendedAllowance("Stroke Play", "Stroke Play Round")`, the
   * format's 95% (Rules of Handicapping, Appendix C: individual stroke play 95%). The press sends 0, "the recommendation" (the line's
   * own `setStageAllowance(stageId, 0, force)`); AL-C0b in the controls holds this round's recommendation to 95%.
   * 14.5752 x 95% = 13.8464: plays off 14; at B's 90%, 13.1177: plays off 13.
   */
  it("AL-B1 A saw 100%; B made it 90%; A presses Back to 95%: refused naming 90%, and the field still plays off 13", async () => {
    await prisma.stage.update({ where: { id: club.stage }, data: { handicapAllowance: 90 } });
    const said = await press.allowance(0, false, { allowance: DRAWN.allowance });
    expect((await now()).allowance, "Back to 95% took B's 90% off, which A never saw: the field plays off 14, not 13").toBe(90);
    expect(said.needsConfirm ?? false, "A was asked about re-scoring cards for a press the club will not take").toBe(false);
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "not the ruling's sentence").toBe("Changed to 90% on another screen. You pressed Back to 95%: press it again to replace it.");
    expect(await playsOff(), "the player does not play off the 13 B's 90% gives").toBe(13);
  });

  it("AL-B4 cards are in; A (saw 100%) presses Back to 95% and is asked; B makes it 90%; A says yes: refused naming 90%, no card re-scored", async () => {
    await prisma.scorecard.create({ data: { eventId: club.event, stageId: club.stage, playerId: club.players[0], strokes: JSON.stringify(Array(18).fill(5)), status: "entered" } });
    const asked = await press.allowance(0, false, { allowance: DRAWN.allowance });
    expect(asked.needsConfirm, `STAGING: with a card in, Back to 95% over the 100% A saw was not asked about the cards, so this proves nothing: ${asked.error ?? ""}`).toBe(true);
    await prisma.stage.update({ where: { id: club.stage }, data: { handicapAllowance: 90 } });
    const yes = await press.allowance(0, true, { allowance: DRAWN.allowance });
    expect((await now()).allowance, "A's yes to the cards question went over B's 90%, which A never saw").toBe(90);
    expect(await prisma.auditLog.count({ where: { eventId: club.event, action: "round.recomputed" } }), "the round's cards were re-scored for a press the club refused").toBe(0);
    expect(yes.ok).toBe(false);
    expect(yes.error ?? "").toBe("Changed to 90% on another screen. You pressed Back to 95%: press it again to replace it.");
    expect(await playsOff()).toBe(13);
  });
});

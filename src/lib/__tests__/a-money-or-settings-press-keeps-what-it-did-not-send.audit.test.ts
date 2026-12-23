import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { courseHandicapExact, roundPlayingHandicap, NO_PAR_STROKES } from "@/lib/domain/handicap";
import { effectiveAllowance } from "@/lib/round-allowance";
import { potCents } from "@/lib/domain/money";
import { LEAGUE_POINTS_LABEL } from "@/lib/domain/league-meeting";
import { DRAWN, INDEX, TEE, drawn, held, makeClub, presses, scrubClub, type Club } from "./money-settings-fixture-untouched-box";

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
 * The words: no ruling yet gives these five doors their sentences (questions for Golf, `hard-cases-untouched-box-d-2026-12-23.md`), so
 * a refusal is held only to name the figure the club holds and to say it changed "on another screen". Whatever the sentence becomes,
 * those two stay.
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
  await drawn(prisma, club);
});

describe("a side game's stake (Money, the stake box): money, rule 2", () => {
  it("SG-R2 A typed $20 in the Birdie pot having seen $10; B had made it $15: refused naming $15, and the pot stays three at $15", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const said = await press.stake("birdies", 2000, { buyInCents: DRAWN.birdies });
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
    const said = await press.stake("birdies", DRAWN.birdies, { buyInCents: DRAWN.birdies });
    expect((await now()).birdies, "the $10 nobody typed was stored over B's $15").toBe(1500);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(dollars(15));
  });

  it("SG-R4 A cleared the Birdie pot (no stake: the game off) having seen $10; B had made it $15: refused, B's $15 kept", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const said = await press.stake("birdies", 0, { buyInCents: DRAWN.birdies });
    expect((await now()).birdies, "a Clear left empty over B's $15, which A never saw, switched the game off without a word").toBe(1500);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(dollars(15));
  });

  it("SG-N6 refused naming $15; a third tab stores $12; A presses $20 again over the $15 it was shown: refused naming $12; again over $12: saved", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const first = await press.stake("birdies", 2000, { buyInCents: DRAWN.birdies });
    expect(first.ok, "the first press, over a $15 A never saw, was stored").toBe(false);
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1200 } });
    const second = await press.stake("birdies", 2000, { buyInCents: 1500 });
    expect((await now()).birdies, "the second press went through because the first was refused: $20 over a $12 nobody showed A").toBe(1200);
    expect(second.ok).toBe(false);
    expect(second.error ?? "", "the second refusal does not name the $12 now held").toMatch(dollars(12));
    const third = await press.stake("birdies", 2000, { buyInCents: 1200 });
    expect(third.ok, `pressed over the $12 the refusal named, it was refused: ${third.error ?? ""}`).toBe(true);
    expect((await now()).birdies).toBe(2000);
  });

  it("SG-N1c A's $20 (seen $10) reached the club, its answer lost; B then stored $15; A's screen sends the $20 again: refused naming $15", async () => {
    expect((await press.stake("birdies", 2000, { buyInCents: DRAWN.birdies })).ok).toBe(true);
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const resent = await press.stake("birdies", 2000, { buyInCents: DRAWN.birdies });
    expect((await now()).birdies, "the resend of a lost answer put $20 over B's newer $15").toBe(1500);
    expect(resent.ok).toBe(false);
    expect(resent.error ?? "").toMatch(dollars(15));
  });
});

describe("the skins pot's buy-in (Money, the skins card's Save): money, rule 2", () => {
  it("SK-R2 A typed $8 having seen $5; B had made it $10: refused naming $10, and the pot stays three at $10", async () => {
    await prisma.skinsPot.update({ where: { id: club.pot }, data: { buyInCents: 1000 } });
    const said = await press.buyIn(800, { buyInCents: DRAWN.skins });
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
    const said = await press.buyIn(DRAWN.skins, { buyInCents: DRAWN.skins });
    expect((await now()).skins, "the $5 nobody typed was stored over B's $10").toBe(1000);
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(dollars(10));
  });

  it("SK-R4 A cleared the buy-in (no stake) having seen $5; B had made it $10: refused, B's $10 kept", async () => {
    await prisma.skinsPot.update({ where: { id: club.pot }, data: { buyInCents: 1000 } });
    const said = await press.buyIn(0, { buyInCents: DRAWN.skins });
    expect((await now()).skins, "a Clear over B's $10, which A never saw, took the money off the pot without a word").toBe(1000);
    expect(said.ok).toBe(false);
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
});

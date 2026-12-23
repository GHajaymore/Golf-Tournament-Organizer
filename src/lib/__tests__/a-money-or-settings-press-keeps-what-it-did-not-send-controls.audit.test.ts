import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { courseHandicapExact, roundPlayingHandicap, NO_PAR_STROKES } from "@/lib/domain/handicap";
import { effectiveAllowance } from "@/lib/round-allowance";
import { potCents } from "@/lib/domain/money";
import { DRAWN, INDEX, TEE, drawn, held, makeClub, presses, scrubClub, type Club } from "./money-settings-fixture-untouched-box";

/**
 * THE CONTROLS FOR PIECE D OF D19-UNTOUCHED-BOX, AT THE CLUB: what the cure must NOT refuse. GREEN on main, every row, and green after
 * the cure. The red rows are `a-money-or-settings-press-keeps-what-it-did-not-send.audit.test.ts`; its head says what is held.
 *
 *   typed wins   the box A did type is stored, when nobody else changed anything (A saw what the club holds)          *-C1
 *   already seen B's figure was showing when A began typing, so A's figure goes over it: a plain edit (ruling, Q2 "a")  *-C2
 *   rule 4       the same figure sent twice is Saved, never refused: a resend after a lost answer carries the figure A
 *                saw BEFORE the first send, and meets its own figure at the club                                          *-C3
 *   N5           B moved it and moved it back before A typed: what A saw is what the club holds, so A's figure is saved SG-C5
 *   other rows   B's stake on one game, A's on another: neither touches the other (the door half of SG-R1; the screen
 *                half, a box nobody typed in sending its old figure, is `an-untouched-money-or-settings-box-sends-nothing`) SG-C4
 *
 * And the figures the club ends on, worked by hand from the Rules and judged against the app's own arithmetic on the stored rows
 * (pot = stake x the three who put it in; Index x Slope / 113 + (Course Rating - Par), x allowance, rounded once, .5 up: Rules of
 * Handicapping 6.1b, 6.2, Appendix C). Off 12.4 / 131 / 71.2 / par 71 the course handicap is 14.5752: at 100% plays off 15 (14.5752,
 * .5 up), at 75% off 11 (10.9314), at 80% off 12 (11.6602). These rows are also where the planted faults land
 * (`qa-breaks-untouched-box-d.json`): a door that stores a different figure from the one typed turns them red.
 *
 *   npx vitest run --config vitest.audit.config.ts a-money-or-settings-press-keeps-what-it-did-not-send-controls
 */

const prisma = new PrismaClient();
const MARK = "zz-untouched-d-ctl-audit";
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

describe("a side game's stake: the box A typed in is stored", () => {
  it("SG-C1 A typed $20 in the Birdie pot having seen $10, nobody else changed it: stored, and the pot is three at $20, $60", async () => {
    const said = await press.stake("birdies", 2000, { buyInCents: DRAWN.birdies });
    expect(said.ok, said.error).toBe(true);
    const h = await now();
    expect(h.birdies).toBe(2000);
    expect(potCents(h.birdies, h.birdieEntrants), "three players at $20 is not a $60 pot").toBe(6000);
  });

  it("SG-C2 B's $15 was already showing when A typed $20 over it: stored", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const said = await press.stake("birdies", 2000, { buyInCents: 1500 });
    expect(said.ok, said.error).toBe(true);
    expect((await now()).birdies).toBe(2000);
  });

  it("SG-C3 rule 4: A's $20 (seen $10) reached the club and its answer was lost; the same press again is Saved, and $20 stands", async () => {
    expect((await press.stake("birdies", 2000, { buyInCents: DRAWN.birdies })).ok).toBe(true);
    const again = await press.stake("birdies", 2000, { buyInCents: DRAWN.birdies });
    expect(again.ok, `the same figure sent twice was refused: ${again.error ?? ""}`).toBe(true);
    expect((await now()).birdies).toBe(2000);
  });

  it("SG-C4 B made the Birdie pot $15; A's Low net stake of $7 is stored and B's $15 is untouched", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    const said = await press.stake("low-net", 700, { buyInCents: DRAWN.lowNet });
    expect(said.ok, said.error).toBe(true);
    const h = await now();
    expect({ birdies: h.birdies, lowNet: h.lowNet }).toEqual({ birdies: 1500, lowNet: 700 });
  });

  it("SG-C5 N5: B made it $15 and back to $10 before A typed $20 having seen $10: stored", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 1500 } });
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: DRAWN.birdies } });
    const said = await press.stake("birdies", 2000, { buyInCents: DRAWN.birdies });
    expect(said.ok, said.error).toBe(true);
    expect((await now()).birdies).toBe(2000);
  });
});

describe("the skins pot's buy-in: the box A typed in is stored", () => {
  it("SK-C1 A typed $8 having seen $5, nobody else changed it: stored, three at $8 is a $24 pot", async () => {
    const said = await press.buyIn(800, { buyInCents: DRAWN.skins });
    expect(said.ok, said.error).toBe(true);
    const h = await now();
    expect(h.skins).toBe(800);
    expect(potCents(h.skins, h.potEntrants)).toBe(2400);
  });

  it("SK-C2 B's $10 was already showing when A typed $8 over it: stored", async () => {
    await prisma.skinsPot.update({ where: { id: club.pot }, data: { buyInCents: 1000 } });
    const said = await press.buyIn(800, { buyInCents: 1000 });
    expect(said.ok, said.error).toBe(true);
    expect((await now()).skins).toBe(800);
  });

  it("SK-C3 rule 4: the same $8 (seen $5) sent twice is Saved", async () => {
    expect((await press.buyIn(800, { buyInCents: DRAWN.skins })).ok).toBe(true);
    const again = await press.buyIn(800, { buyInCents: DRAWN.skins });
    expect(again.ok, `the same buy-in sent twice was refused: ${again.error ?? ""}`).toBe(true);
    expect((await now()).skins).toBe(800);
  });
});

describe("the cup: what A chose is stored", () => {
  it("CU-C1 A typed 15 points to win and chose Larch, having seen 14½ and nobody: both stored", async () => {
    const said = await press.cup({ pointsToWin: 15, holderGroupId: club.larch }, { pointsToWin: DRAWN.cupPoints, holderGroupId: DRAWN.holder });
    expect(said.ok, said.error).toBe(true);
    expect((await now()).cup).toEqual({ points: 15, holder: club.larch });
  });

  it("CU-C2 B's Rowan was already showing when A chose Larch over it (points as held): stored", async () => {
    await prisma.event.update({ where: { id: club.event }, data: { cupHolderGroupId: club.rowan } });
    const said = await press.cup({ pointsToWin: DRAWN.cupPoints, holderGroupId: club.larch }, { pointsToWin: DRAWN.cupPoints, holderGroupId: club.rowan });
    expect(said.ok, said.error).toBe(true);
    expect((await now()).cup).toEqual({ points: DRAWN.cupPoints, holder: club.larch });
  });

  it("CU-C3 rule 4: the same 15 and Larch sent twice is Saved", async () => {
    const seen = { pointsToWin: DRAWN.cupPoints, holderGroupId: DRAWN.holder };
    expect((await press.cup({ pointsToWin: 15, holderGroupId: club.larch }, seen)).ok).toBe(true);
    const again = await press.cup({ pointsToWin: 15, holderGroupId: club.larch }, seen);
    expect(again.ok, `the same cup settings sent twice were refused: ${again.error ?? ""}`).toBe(true);
    expect((await now()).cup).toEqual({ points: 15, holder: club.larch });
  });
});

describe("the league: what A typed is stored", () => {
  beforeEach(() => {
    session = club.leagueSession;
  });
  const whole = (over: Partial<{ points: string; matchBonus: number; pairs: number; playoffs: number }>) => ({ ...DRAWN.league, ...over });

  it("LG-C1 A typed a bonus of 3 and 6 pairs, having seen 2 and 4, nobody else changed anything: both stored", async () => {
    const said = await press.league(whole({ matchBonus: 3, pairs: 6 }), { ...DRAWN.league });
    expect(said.ok, said.error).toBe(true);
    expect((await now()).league).toEqual(whole({ matchBonus: 3, pairs: 6 }));
  });

  it("LG-C2 B's bonus of 3 was already showing when A typed 1 over it: stored", async () => {
    await prisma.event.update({ where: { id: club.league }, data: { leagueMatchBonus: 3 } });
    const said = await press.league(whole({ matchBonus: 1 }), { ...DRAWN.league, matchBonus: 3 });
    expect(said.ok, said.error).toBe(true);
    expect((await now()).league).toEqual(whole({ matchBonus: 1 }));
  });

  it("LG-C3 rule 4: the same settings sent twice are Saved", async () => {
    expect((await press.league(whole({ matchBonus: 3 }), { ...DRAWN.league })).ok).toBe(true);
    const again = await press.league(whole({ matchBonus: 3 }), { ...DRAWN.league });
    expect(again.ok, `the same settings sent twice were refused: ${again.error ?? ""}`).toBe(true);
    expect((await now()).league).toEqual(whole({ matchBonus: 3 }));
  });
});

describe("the round's allowance: what A typed is stored, and the field plays off it", () => {
  it("AL-C0 as drawn, 100%: the player plays off 15 (14.5752, .5 up)", async () => {
    expect(await playsOff()).toBe(15);
  });

  it("AL-C1 A typed 75% having seen 100%, nobody else changed it: stored, and the player plays off 11", async () => {
    const said = await press.allowance(75, false, { allowance: DRAWN.allowance });
    expect(said.ok, said.error).toBe(true);
    expect((await now()).allowance).toBe(75);
    expect(await playsOff(), "at 75% of 14.5752 (10.9314) the player does not play off 11").toBe(11);
  });

  it("AL-C2 B's 90% was already showing when A typed 80% over it: stored, plays off 12", async () => {
    await prisma.stage.update({ where: { id: club.stage }, data: { handicapAllowance: 90 } });
    const said = await press.allowance(80, false, { allowance: 90 });
    expect(said.ok, said.error).toBe(true);
    expect((await now()).allowance).toBe(80);
    expect(await playsOff(), "at 80% of 14.5752 (11.6602) the player does not play off 12").toBe(12);
  });

  it("AL-C3 rule 4: the same 75% (seen 100%) sent twice is Saved, never asked or refused", async () => {
    expect((await press.allowance(75, false, { allowance: DRAWN.allowance })).ok).toBe(true);
    const again = await press.allowance(75, false, { allowance: DRAWN.allowance });
    expect(again.ok, `the same allowance sent twice was refused: ${again.error ?? ""}`).toBe(true);
    expect(again.needsConfirm ?? false).toBe(false);
    expect((await now()).allowance).toBe(75);
  });
});

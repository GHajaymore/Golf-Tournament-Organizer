import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { courseHandicapExact, roundPlayingHandicap, NO_PAR_STROKES } from "@/lib/domain/handicap";
import { effectiveAllowance } from "@/lib/round-allowance";
import { potCents } from "@/lib/domain/money";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import type { Seen } from "./a-press-says-what-it-saw";
import { DRAWN, INDEX, TEE, drawn, held, makeClub, presses, scrubClub, stakeSeen, type Club } from "./money-settings-fixture-untouched-box";

/**
 * A PHONE THAT LOST ITS ANSWER, THEN A DIFFERENT FIGURE: THE FIVE MONEY AND SETTINGS DOORS (slot 17 of the launch order; the Golf
 * Product Lead's ruling of 23 Dec 2026, R1 to R4). Hard cases written before the build, by the Test Engineer, not the builder.
 *
 * The secretary types a figure, the phone loses the answer, and she types another. She has now seen TWO figures: the one the box
 * opened on and the one she sent, which the club may or may not hold. So the press carries a LIST of what was seen, newest first
 * (`Saw`, `domain/seen-figure.ts`), and:
 *
 *   -LA1  the club holding either of them is her own doing, so the new figure is stored
 *   -LA2  the club holding a third figure, another organizer's, is refused once, and that figure stands
 *   -LA3  the resend: the figure sent again, whether or not the first one landed, is Saved
 *   SG-LA4  a box CLEARED on purpose is a figure typed ($0): stored over her own, refused over another organizer's
 *   SG-LA5  the same for what a game is played for when it is a note ("for a pint"), which is one fact with the stake
 *
 * BY HAND. Stakes: three players in each pot, so $25 is a $75 pot and the skins at $10 is $30. Allowance (Rules of Handicapping
 * 6.1b, 6.2, Appendix C), index 12.4 off 71.2 / 131, par 71: 12.4 x 131 / 113 + 0.2 = 14.5752; at 80% 11.6602, plays off 12; at
 * 90% 13.1177, plays off 13.
 *
 * TODAY: every -LA1 and -LA3 row is GREEN (a blind door stores anything), and they are the controls the cure must keep. Every -LA2
 * row is RED, and so is SG-LA4's second half. THE TRAP FOR THE JOIN: the money doors as built on piece D read ONE record only
 * (`gamePressOf`, `domain/game-press.ts`), so a list is answered "That was not a clear start or change. Reload the page and try
 * again." for ever: SG-LA1, SK-LA1 and the rest of the money rows go red there until the reader takes a list.
 *
 *   npx vitest run --config vitest.audit.config.ts a-money-or-settings-press-after-a-lost-answer
 */
const prisma = new PrismaClient();
const MARK = "zz-lastbox-lost";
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

/** Every record a press saw, the newest first, as one `saw`. THE ADAPTER: the shape a list takes on the way is written here only. */
const sawAll = (...records: Seen[]): Seen => records as unknown as Seen;

let club: Club;
let press: ReturnType<typeof presses>;
const now = () => held(prisma, club);
const playsOff = async (): Promise<number> => {
  const h = await now();
  return roundPlayingHandicap(courseHandicapExact(INDEX, TEE), effectiveAllowance(h.round.format, h.allowance, h.round.type), NO_PAR_STROKES);
};
/** Refused as something another screen changed, naming the figure the club holds. */
const refusedNaming = (said: { ok: boolean; error?: string }, figure: string) => {
  expect(said.ok, "stored over a figure this person never saw").toBe(false);
  expect(said.error ?? "", `the refusal does not name ${figure}, the figure the club holds`).toContain(figure);
  expect(saysChangedElsewhere(said.error), `not said as a change on another screen: ${said.error ?? ""}`).toBe(true);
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
  await drawn(prisma, club);
  session = club.session;
});

describe("a side game's stake: opened on $10, $20 sent and its answer lost, $25 typed", () => {
  const SAW = sawAll(stakeSeen(2000), stakeSeen(DRAWN.birdies));
  const holds = (cents: number) => prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: cents } });

  for (const cents of [1000, 2000]) {
    it(`SG-LA1 the club holds $${cents / 100}, a figure this press saw: $25 is stored and the pot is three at $25, $75`, async () => {
      await holds(cents);
      const said = await press.stake("birdies", 2500, SAW);
      expect(said.ok, `her own figure was refused as somebody else's: ${said.error ?? ""}`).toBe(true);
      const h = await now();
      expect(potCents(h.birdies, h.birdieEntrants)).toBe(7500);
    });
  }

  it("SG-LA2 another organizer made it $15 meanwhile: refused once, naming $15, and $15 stands", async () => {
    await holds(1500);
    const said = await press.stake("birdies", 2500, SAW);
    expect((await now()).birdies, "$25 was stored over the $15 nobody showed her").toBe(1500);
    refusedNaming(said, "$15");
  });

  it("SG-LA3 the same $20 sent again: Saved, whether the first landed or not", async () => {
    for (const cents of [1000, 2000]) {
      await holds(cents);
      const said = await press.stake("birdies", 2000, SAW);
      expect(said.ok, said.error ?? "").toBe(true);
      expect((await now()).birdies).toBe(2000);
    }
  });

  it("SG-LA4 the box cleared on purpose: $0 over her own $20 is stored; over another organizer's $15 it is refused and $15 stands", async () => {
    await holds(2000);
    expect((await press.stake("birdies", 0, SAW)).ok).toBe(true);
    expect((await now()).birdies).toBe(0);
    await holds(1500);
    const said = await press.stake("birdies", 0, SAW);
    expect((await now()).birdies, "a cleared box took the $15 off a game nobody showed her").toBe(1500);
    refusedNaming(said, "$15");
  });

  it("SG-LA5 \"for a round\" sent over $10 and lost, though it landed; \"for a pint\" typed: stored", async () => {
    await prisma.sideGame.update({ where: { id: club.birdies }, data: { buyInCents: 0, stakeNote: "for a round" } });
    const said = await press.note("birdies", "for a pint", sawAll(stakeSeen(0, "for a round"), stakeSeen(DRAWN.birdies)));
    expect(said.ok, said.error ?? "").toBe(true);
    const h = await now();
    expect({ cents: h.birdies, note: h.birdieNote }).toEqual({ cents: 0, note: "for a pint" });
  });
});

describe("the skins buy-in: opened on $5, $8 sent and its answer lost, $10 typed", () => {
  const SAW = sawAll(stakeSeen(800), stakeSeen(DRAWN.skins));
  const holds = (cents: number) => prisma.skinsPot.update({ where: { id: club.pot }, data: { buyInCents: cents } });

  for (const cents of [500, 800]) {
    it(`SK-LA1 the club holds $${cents / 100}, a figure this press saw: $10 is stored and the pot is $30`, async () => {
      await holds(cents);
      const said = await press.buyIn(1000, SAW);
      expect(said.ok, said.error ?? "").toBe(true);
      const h = await now();
      expect(potCents(h.skins, h.potEntrants)).toBe(3000);
    });
  }

  it("SK-LA2 another organizer made it $6 meanwhile: refused once, naming $6, and $6 stands", async () => {
    await holds(600);
    const said = await press.buyIn(1000, SAW);
    expect((await now()).skins, "$10 was stored over the $6 nobody showed her").toBe(600);
    refusedNaming(said, "$6");
  });
});

describe("the cup's points to win: opened on 14.5, 15 sent and its answer lost, 16 typed", () => {
  const SAW = sawAll({ pointsToWin: 15 }, { pointsToWin: DRAWN.cupPoints });
  const holds = (points: number) => prisma.event.update({ where: { id: club.event }, data: { cupPointsToWin: points } });

  for (const points of [14.5, 15]) {
    it(`CU-LA1 the club holds ${points}, a figure this press saw: 16 is stored, and the holder nobody chose is left alone`, async () => {
      await holds(points);
      await prisma.event.update({ where: { id: club.event }, data: { cupHolderGroupId: club.rowan } });
      // The holder goes with the points, as the tile must send it today; on the build it is left out (rule 1). The rows of the
      // untouched holder are `a-money-or-settings-press-keeps-what-it-did-not-send`; this one judges the points only.
      const said = await press.cup({ pointsToWin: 16, holderGroupId: club.rowan }, SAW);
      expect(said.ok, said.error ?? "").toBe(true);
      expect((await now()).cup).toEqual({ points: 16, holder: club.rowan });
    });
  }

  it("CU-LA2 another organizer made it 13 meanwhile: refused once, naming 13, and 13 stands", async () => {
    await holds(13);
    const said = await press.cup({ pointsToWin: 16, holderGroupId: "" }, SAW);
    expect((await now()).cup.points, "16 was stored over the 13 nobody showed her: the cup is decided on another score").toBe(13);
    refusedNaming(said, "13");
  });
});

describe("the league's points for the match: opened on 2, 3 sent and its answer lost, 1 typed", () => {
  const SAW = sawAll({ matchBonus: 3 }, { matchBonus: DRAWN.league.matchBonus });
  /** The whole form, as the door takes it today; every setting but the bonus is what the club holds, so only the bonus can move. */
  const typed = (matchBonus: number) => ({ ...DRAWN.league, matchBonus });
  const holds = (bonus: number) => prisma.event.update({ where: { id: club.league }, data: { leagueMatchBonus: bonus } });
  beforeEach(() => {
    session = club.leagueSession;
  });

  for (const bonus of [2, 3]) {
    it(`LG-LA1 the club holds ${bonus}, a figure this press saw: 1 is stored`, async () => {
      await holds(bonus);
      const said = await press.league(typed(1), SAW);
      expect(said.ok, said.error ?? "").toBe(true);
      expect((await now()).league.matchBonus).toBe(1);
    });
  }

  it("LG-LA2 another organizer made it 4 meanwhile: refused once, naming 4, and 4 stands", async () => {
    await holds(4);
    const said = await press.league(typed(1), SAW);
    expect((await now()).league.matchBonus, "1 was stored over the 4 nobody showed her: every table line moves").toBe(4);
    refusedNaming(said, "4");
  });
});

describe("a round's allowance: opened on 100%, 75% sent and its answer lost, 80% typed", () => {
  const SAW = sawAll({ allowance: 75 }, { allowance: DRAWN.allowance });
  const holds = (percent: number) => prisma.stage.update({ where: { id: club.stage }, data: { handicapAllowance: percent } });

  for (const percent of [100, 75]) {
    it(`AL-LA1 the club holds ${percent}%, a figure this press saw: 80% is stored, and 12.4 plays off 12`, async () => {
      await holds(percent);
      const said = await press.allowance(80, false, SAW);
      expect(said.ok, said.error ?? "").toBe(true);
      expect((await now()).allowance).toBe(80);
      expect(await playsOff()).toBe(12);
    });
  }

  it("AL-LA2 another organizer made it 90% meanwhile: refused once, naming 90%, and 12.4 still plays off 13", async () => {
    await holds(90);
    const said = await press.allowance(80, false, SAW);
    expect(await playsOff(), "80% was stored over the 90% nobody showed her: a stroke each for a field").toBe(13);
    refusedNaming(said, "90%");
  });
});

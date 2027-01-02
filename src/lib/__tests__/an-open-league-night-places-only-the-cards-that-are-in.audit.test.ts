import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";

import { weekViewFor } from "@/lib/services/week-view";
import { BOARD_RULES_FROM } from "@/lib/domain/rule-dates";

/**
 * A LEAGUE NIGHT STILL BEING PLAYED PLACES ONLY THE CARDS THAT ARE IN. A card
 * still in play is listed beneath them with no place (old draft #1493; QA's
 * gate, sections 101.1 and 102.2, 2 Jan 2027).
 *
 * Rules of Golf, Rule 3.3a: the winner of stroke play is the player who
 * completes the round in the fewest total strokes. Nobody six holes in has a
 * total for the round. In stroke play the raw total only goes UP as a player
 * goes round, so a sheet that places every card on its raw total puts the
 * fewest holes played "1st": six holes in 25 above a finished 72. A place
 * among the finished cards is true (the leader in the clubhouse); a card in
 * play holding no place is not a wrong figure. Rule 3.3c: a round with a hole
 * not holed out is not completed, which is the same answer once the night is
 * closed or the event completed.
 *
 * Standard Stableford is different and is left as it was: a hole not played
 * scores no points and the card counts (Rule 21.1b(1)), so a short card is
 * placed on the points it holds. Modified Stableford is not in the Rules and
 * its table has no floor (par 0, bogey -1), so a hole not played would beat a
 * bogey: only a full card is placed.
 *
 * EVERY EXPECTED FIGURE IS WORKED BY HAND in the comment above its row, from
 * the cards, on par 4 at every hole, stroke index 1 to 18 in hole order, on a
 * course with no rating at a 100% allowance (so a course handicap is the index
 * and the playing handicap is the same whole number). None is read from the
 * app. Each row prints the sheet as a member reads it, so a red names what was
 * printed.
 *
 * Invented names throughout.
 *
 *   npx vitest run --config vitest.audit.config.ts an-open-league-night-places-only-the-cards-that-are-in
 */

const prisma = new PrismaClient();
const TAG = "zz-open-night-places";
const PARS: number[] = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

type Card = (number | null)[];
type Basis = "gross" | "net" | "stableford";
type Figure = "gross" | "net" | "points";

/** Eighteen holes, every one in `each` strokes but the first `extra` holes, which take one more. */
const round = (each: number, extra = 0): Card => PARS.map((_, i) => each + (i < extra ? 1 : 0));
/** The first holes only, as given; the rest not yet played. */
const firstHoles = (first: number[]): Card => PARS.map((_, i) => (i < first.length ? first[i] : null));

let orgId = "";
let courseId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

interface Night {
  eventId: string;
  stageId: string;
}

interface NightSpec {
  format: "Stroke Play" | "Stableford" | "Modified Stableford";
  scoringBasis: "gross" | "net";
  /** The committee has closed the night. */
  closed?: boolean;
  /** The event is completed, on this day. */
  completedAt?: Date;
}

/** One league night of its own: a league, one week, the people named and their cards. */
async function night(name: string, spec: NightSpec, field: Array<{ who: string; handicap: number; card: Card }>): Promise<Night> {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${name}`,
      shape: "series",
      format: "stroke",
      status: spec.completedAt ? "completed" : "live",
      completedAt: spec.completedAt ?? null,
      dates: "",
      course: `${TAG} links`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name.replace(/\W/g, "")}-${Date.now()}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
      customYards: JSON.stringify(new Array(18).fill(380)),
      courseId,
    },
    select: { id: true },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      description: "Week 1",
      type: "Stroke Play Round",
      format: spec.format,
      holes: 18,
      nine: "full",
      scoringBasis: spec.scoringBasis,
      handicapAllowance: 100,
      courseId,
      closedAt: spec.closed ? new Date() : null,
    },
    select: { id: true },
  });
  for (const [i, f] of field.entries()) {
    const player = await prisma.player.create({
      data: {
        eventId: event.id,
        name: `${TAG} ${f.who}`,
        email: `${TAG}-${event.id.slice(-6)}-${f.who}@example.invalid`.toLowerCase(),
        seed: i + 1,
        status: "confirmed",
        handicap: f.handicap,
        handicapType: "18",
      },
      select: { id: true },
    });
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: stage.id, playerId: player.id, strokes: JSON.stringify(f.card) },
    });
  }
  return { eventId: event.id, stageId: stage.id };
}

/**
 * This week, as a member reads it: "name place, figure thru holes", in the
 * sheet's own order, on the figure the night is ranked on. Without a `figure`
 * the row is "name place, thru holes".
 */
async function printed(n: Night, basis: Basis, figure?: Figure): Promise<string[]> {
  const view = await weekViewFor(n.eventId, n.stageId);
  expect(view, "the week sheet did not build").toBeTruthy();
  expect(view!.stageId, "the sheet opened a different round").toBe(n.stageId);
  expect(view!.basis, "the night is ranked on another figure than the one this row set").toBe(basis);
  return view!.results.map(
    (r) =>
      `${r.name.replace(`${TAG} `, "")} ${r.position === null ? "no place" : `place ${r.position}`}, ${figure ? `${r[figure]} ` : ""}thru ${r.thru}`,
  );
}

let openGross: Night;
let pairGross: Night;
let openNet: Night;
let nobodyIn: Night;
let openModified: Night;
let openStableford: Night;
let closedGross: Night;
let completedNeverClosed: Night;
let publishedModified: Night;
let publishedOpenGross: Night;

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
  courseId = (
    await prisma.course.create({
      data: {
        organizationId: orgId,
        name: `${TAG} links`,
        city: "",
        pars: JSON.stringify(PARS),
        yards: JSON.stringify(new Array(18).fill(380)),
        strokeIndex: JSON.stringify(SI),
      },
      select: { id: true },
    })
  ).id;

  const medal = { format: "Stroke Play", scoringBasis: "gross" } as const;
  // Ann is round in eighteen 4s. Bea has played six: five 4s and a 5.
  const annIn72 = { who: "Ann", handicap: 0, card: round(4) };
  const beaSixIn25 = { who: "Bea", handicap: 0, card: firstHoles([4, 4, 4, 4, 4, 5]) };
  // Cal is round in two 5s and sixteen 4s.
  const calIn74 = { who: "Cal", handicap: 0, card: round(4, 2) };

  openGross = await night("open gross", medal, [annIn72, beaSixIn25]);
  // Bea six 4s and no more yet: level with par for her six holes, as Ann is for her eighteen.
  pairGross = await night("pair gross", medal, [annIn72, { who: "Bea", handicap: 0, card: firstHoles([4, 4, 4, 4, 4, 4]) }, calIn74]);
  // On net Ann plays off 18 and is round in eighteen 5s; Bea plays off scratch, the same six holes.
  openNet = await night("open net", { format: "Stroke Play", scoringBasis: "net" }, [{ who: "Ann", handicap: 18, card: round(5) }, beaSixIn25]);
  // Nobody is in: Bea six holes, Dee nine 4s.
  nobodyIn = await night("nobody in", medal, [beaSixIn25, { who: "Dee", handicap: 0, card: firstHoles(new Array(9).fill(4)) }]);
  // Modified Stableford, everybody off scratch: Ann eighteen pars, Cal two bogeys and sixteen pars, Bea five pars and a birdie thru six.
  const beaSixWithABirdie = { who: "Bea", handicap: 0, card: firstHoles([4, 4, 4, 4, 4, 3]) };
  openModified = await night("open modified", { format: "Modified Stableford", scoringBasis: "net" }, [annIn72, calIn74, beaSixWithABirdie]);
  // Standard Stableford, off scratch: Ann eighteen pars, Bea five pars and a bogey thru six.
  openStableford = await night("open stableford", { format: "Stableford", scoringBasis: "net" }, [annIn72, beaSixIn25]);
  closedGross = await night("closed gross", { ...medal, closed: true }, [annIn72, beaSixIn25]);
  completedNeverClosed = await night("completed never closed", { ...medal, completedAt: new Date() }, [annIn72, beaSixIn25]);
  // A Modified Stableford league completed the day before the boards' rules were corrected, its night closed. Bea six bogeys thru six.
  publishedModified = await night(
    "published modified",
    { format: "Modified Stableford", scoringBasis: "net", closed: true, completedAt: new Date(BOARD_RULES_FROM.getTime() - 86_400_000) },
    [annIn72, calIn74, { who: "Bea", handicap: 0, card: firstHoles([5, 5, 5, 5, 5, 5]) }],
  );
  // And a medal league completed that same day, its night never closed.
  publishedOpenGross = await night(
    "published open gross",
    { ...medal, completedAt: new Date(BOARD_RULES_FROM.getTime() - 86_400_000) },
    [annIn72, beaSixIn25],
  );
}, 180_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a gross league night still open", () => {
  /**
   * BY HAND.
   *   Ann  18 holes x 4 = 72 strokes, all eighteen holed out: her round is completed in 72.
   *   Bea  4+4+4+4+4+5 = 25 strokes over 6 holes; twelve holes still to play: no total for the round.
   * Ann is the only card in: first. Bea is listed beneath with her 25 thru 6 and no place.
   * The raw totals say 25 before 72, which was the fault: six holes "1st" over a finished round.
   */
  it("the 72 that is in is 1st, and 25 thru 6 is listed beneath it with no place", async () => {
    expect(
      await printed(openGross, "gross", "gross"),
      "the open night's places, as printed on the week sheet (Ann is in with 72; Bea is six holes round)",
    ).toEqual(["Ann place 1, 72 thru 18", "Bea no place, 25 thru 6"]);
  });

  /**
   * BY HAND.
   *   Ann  72 strokes, in.
   *   Cal  5+5 and sixteen 4s = 10 + 64 = 74 strokes, in.
   *   Bea  6 x 4 = 24 strokes over 6 holes, still out.
   * Of the two cards in, 72 beats 74: Ann first, Cal second. Nothing is shared: Bea is level with par for her
   * six holes but holds no place, so she takes none from Cal and Cal is 2nd, not 3rd. Bea is listed last.
   * On raw totals Bea's 24 was "1st", Ann "2nd" and Cal "3rd".
   */
  it("two cards in are 1st and 2nd, and a card level thru 6 shares nothing with them", async () => {
    expect(
      await printed(pairGross, "gross", "gross"),
      "the open night's places, as printed (Ann 72 and Cal 74 are in; Bea is six holes round in 24)",
    ).toEqual(["Ann place 1, 72 thru 18", "Cal place 2, 74 thru 18", "Bea no place, 24 thru 6"]);
  });

  /**
   * BY HAND.
   *   Bea  4+4+4+4+4+5 = 25 strokes over 6 holes, still out.
   *   Dee  9 x 4 = 36 strokes over 9 holes, still out.
   * Nobody has completed the round, so nobody holds a place: no "1st" is printed for anybody. Both are listed.
   * (Which of two unplaced cards is listed first is not a rule of golf: read by name.)
   */
  it("with nobody in yet, both cards are listed and neither has a place", async () => {
    expect(
      [...(await printed(nobodyIn, "gross", "gross"))].sort(),
      "the open night's places, as printed (Bea is six holes round, Dee nine: no card is in)",
    ).toEqual(["Bea no place, 25 thru 6", "Dee no place, 36 thru 9"]);
  });
});

describe("a net league night still open", () => {
  /**
   * BY HAND. Stroke index 1 to 18, so a playing handicap of 18 is one stroke at every hole.
   *   Ann  off 18: 18 holes x 5 = 90 gross, less 18 strokes = net 72, in.
   *   Bea  off scratch: 4+4+4+4+4+5 = 25 gross over 6 holes, no strokes = net 25, still out.
   * Ann is the only card in: first on net 72. Bea is listed beneath, net 25 thru 6, with no place.
   * Raw net totals say 25 before 72: the fault.
   */
  it("the net 72 that is in is 1st, and net 25 thru 6 has no place", async () => {
    expect(
      await printed(openNet, "net", "net"),
      "the open net night's places, as printed (Ann is in with net 72; Bea is six holes round)",
    ).toEqual(["Ann place 1, 72 thru 18", "Bea no place, 25 thru 6"]);
  });
});

describe("a Modified Stableford league night still open", () => {
  /**
   * BY HAND, on the Modified table (birdie 2, par 0, bogey -1), everybody off scratch so a net score is the gross.
   *   Ann  eighteen pars: 18 x 0 = 0 points, in.
   *   Cal  two bogeys and sixteen pars: 2 x -1 + 16 x 0 = -2 points, in.
   *   Bea  five pars and a birdie thru six: 5 x 0 + 2 = 2 points, twelve holes still to play.
   * The most points wins. Of the two cards in, 0 beats -2: Ann first, Cal second. Bea's 2 is the most on the
   * sheet and is not a score for the round: the table has no floor, so her twelve holes may yet cost her.
   * She is listed beneath with no place. Placed on the raw figure she was "1st".
   */
  it("places the two cards that are in, and the 2 points thru 6 has no place", async () => {
    expect(
      await printed(openModified, "stableford", "points"),
      "the open Modified Stableford night's places, as printed (Ann 0 and Cal -2 are in; Bea has 2 thru 6)",
    ).toEqual(["Ann place 1, 0 thru 18", "Cal place 2, -2 thru 18", "Bea no place, 2 thru 6"]);
  });
});

describe("THE CONTROL: a Standard Stableford league night still open is unchanged", () => {
  /**
   * BY HAND, Rule 21.1b (par 2 points, bogey 1), off scratch.
   *   Ann  eighteen pars: 18 x 2 = 36 points.
   *   Bea  five pars and a bogey thru six: 5 x 2 + 1 = 11 points.
   * A hole not played scores no points and the card counts (Rule 21.1b(1)): Bea's card is placed on the points
   * it holds, second behind 36. Right before this change and right after it.
   */
  it("a short card is placed on the points it holds: 36 is 1st and 11 thru 6 is 2nd", async () => {
    expect(
      await printed(openStableford, "stableford", "points"),
      "the open Stableford night's places, as printed (Ann 36 points; Bea 11 thru 6 still holds a place)",
    ).toEqual(["Ann place 1, 36 thru 18", "Bea place 2, 11 thru 6"]);
  });
});

describe("THE CONTROL: the same gross night once the committee has closed it", () => {
  /**
   * BY HAND. Nobody is still out. Rule 3.3c: a round with a hole not holed out is not completed, and holds no
   * place. Ann completed it in 72 and is first; Bea's six holes in 25 are listed beneath without a place.
   * Right before this change and right after it: open or closed, the sheet now reads the same.
   */
  it("is unchanged: the 72 is first and the six holes are listed beneath without a place", async () => {
    expect(
      await printed(closedGross, "gross", "gross"),
      "the closed night's places, as printed (only Ann completed the round)",
    ).toEqual(["Ann place 1, 72 thru 18", "Bea no place, 25 thru 6"]);
  });
});

describe("an event completed with its night never closed", () => {
  /**
   * BY HAND. The event is completed, so no card is still in play, whether or not anybody pressed Close on the
   * night. Ann completed the round in 72: first. Bea's 25 is six holes of a round she did not complete (Rule
   * 3.3c): listed, no place. While only a CLOSED night asked for every hole, this sheet read "Bea 1st".
   */
  it("places the 72 and gives the six holes no place", async () => {
    expect(
      await printed(completedNeverClosed, "gross", "gross"),
      "the completed event's open night, as printed (Ann 72 is in; Bea's six holes are not a round)",
    ).toEqual(["Ann place 1, 72 thru 18", "Bea no place, 25 thru 6"]);
  });
});

describe("a medal league completed before the boards' rules were corrected, its night never closed", () => {
  /**
   * NOT GOLF, BUT WHAT WAS PUBLISHED (the golf lead, 2 Jan 2027). The sheet placed an open night on the raw total:
   * Bea's 25 over six holes, then Ann's 72. Members have read those places, and a finished league keeps them.
   */
  it("keeps the places it was published on: 25 thru 6 is still listed 1st", async () => {
    expect(
      await printed(publishedOpenGross, "gross", "gross"),
      "the old medal league's places, as printed (published on the raw totals)",
    ).toEqual(["Bea place 1, 25 thru 6", "Ann place 2, 72 thru 18"]);
  });
});

describe("a Modified Stableford league completed before the boards' rules were corrected", () => {
  /**
   * BY HAND. Completed the day before `BOARD_RULES_FROM`, when only a round of STROKES owed every hole: its
   * places are the ones it was published on (ruling 1, 12 Dec 2026), so a short Modified card keeps its place.
   *   Ann  eighteen pars: 0 points.
   *   Cal  two bogeys and sixteen pars: -2 points.
   *   Bea  six bogeys thru six: 6 x -1 = -6 points for the holes she played. What her twelve blank holes are
   *        worth after the close is another rule's to say (0 each, or the table's worst, -3 each: -6 or -42),
   *        and she is last on either, below -2. So the row prints her place and holes, not her figure.
   * Ann first, Cal second, Bea THIRD, with a place.
   */
  it("keeps the places it was published on: the six holes are 3rd, not unplaced", async () => {
    expect(
      await printed(publishedModified, "stableford"),
      "the old league's places, as printed (Bea's short card was placed when it was published)",
    ).toEqual(["Ann place 1, thru 18", "Cal place 2, thru 18", "Bea place 3, thru 6"]);
  });
});

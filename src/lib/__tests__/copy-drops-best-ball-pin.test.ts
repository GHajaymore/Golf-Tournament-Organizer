import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { courseHandicapExact, roundPlayingHandicap, NO_PAR_STROKES } from "../domain/handicap";
import { bestBallSideAllowances, roundKeepsTheFigureItBeganAt, teamAllowanceWords } from "../round-allowance";
import {
  BEST_BALL_COPIED,
  bestBallChangeNotice,
  bestBallCopiedNotice,
  bestBallCopiedNotices,
  copiedBestBallTerms,
  useTheCopiedFigure,
  usedTheCopiedFigureSaid,
  type BestBallRoundAtChange,
} from "../domain/best-ball-at-change";

/**
 * COPY LAST EVENT DROPS THE PINNED BEST BALL FIGURE (Golf Product Lead ruling 7, 9 Dec 2026).
 *
 * Migration A060 wrote 85 (90 in a match) as the committee figure of every played Best Ball round with no frozen
 * row. Copied as it stood, a new round would be priced flat at 85 under "set by the committee". The copy takes the
 * Appendix C figure instead, and the copied round says so once, offering the old figure in one press.
 *
 * Worked BY HAND, from decimal indexes, by a route the code does not take. Tee: Slope 131, Course Rating 72.4,
 * par 72, so the exact Course Handicap is index x 131 / 113 + 0.4; the allowance is taken of the EXACT figure and
 * rounded once, a half up. One side of four, best 1 of 4, stroke play: Appendix C 75%; the pin, 85%.
 *
 *   index   exact CH        x 0.85            x 0.75
 *    1.1    1.6752        1.424 ->  1       1.256 ->  1
 *   11.8   14.0796       11.968 -> 12      10.560 -> 11
 *   19.4   22.8903       19.457 -> 19      17.168 -> 17
 *   27.3   32.0487       27.241 -> 27      24.037 -> 24
 */

const TEE = { courseRating: 72.4, slopeRating: 131, par: 72 };
const INDEXES = [1.1, 11.8, 19.4, 27.3];
const AT_85 = [1, 12, 19, 27];
const AT_75 = [1, 11, 17, 24];
const SIDE = [["zz-p1", "zz-p2", "zz-p3", "zz-p4"].map((playerId) => ({ playerId, withdrawn: false }))];

/** A source round of last year's event. */
const source = (over: Partial<{ format: string; type: string; handicapAllowance: number }> = {}) => ({
  format: "Best Ball",
  type: "Stroke Play Round",
  handicapAllowance: 85,
  ...over,
});

/** The round as the copy writes it: the carried terms, then what `copiedBestBallTerms` writes over them. */
function copied(src: ReturnType<typeof source>, played: boolean) {
  return { ...src, countBest: 1, allowanceWeights: [] as number[], bestBallAtChange: "", ...copiedBestBallTerms(src, played) };
}

/** Each player's playing handicap in a round, as the ball is priced: the committee's figure flat, else the side's. */
function playingHandicaps(round: ReturnType<typeof copied>): number[] {
  const perSide = bestBallSideAllowances(round, SIDE, roundKeepsTheFigureItBeganAt(round.bestBallAtChange, []));
  return SIDE[0].map(({ playerId }, i) => {
    const pct = round.handicapAllowance > 0 ? round.handicapAllowance : perSide.get(playerId)!;
    return roundPlayingHandicap(courseHandicapExact(INDEXES[i], TEE), pct, NO_PAR_STROKES);
  });
}

const atChange = (over: Partial<BestBallRoundAtChange> = {}): BestBallRoundAtChange => ({
  id: "zz-r1",
  label: "Round 1",
  type: "Stroke Play Round",
  countBest: 1,
  handicapAllowance: 0,
  atChange: BEST_BALL_COPIED,
  played: false,
  sizes: [4],
  ...over,
});

describe("Copy last event: a played Best Ball round's pinned figure does not copy", () => {
  it("acceptance 1: a four at best 1 pinned at 85 copies with no committee figure and prices at 75 (worked by hand)", () => {
    // The hand table, against the code's own arithmetic, before anything is copied.
    expect(INDEXES.map((x) => roundPlayingHandicap(courseHandicapExact(x, TEE), 85, NO_PAR_STROKES))).toEqual(AT_85);

    const round = copied(source(), true);
    expect(round.handicapAllowance).toBe(0);
    expect(round.bestBallAtChange).toBe(BEST_BALL_COPIED);
    expect(playingHandicaps(round)).toEqual(AT_75);
  });

  it("acceptance 2: the copied round's sheet says the Rules' figure, never 'set by the committee'", () => {
    const facts = { sizes: [4], countBest: 1, pinned: false };
    const words = teamAllowanceWords(copied(source(), true), facts);
    expect(words).toBe("Of each player's handicap. Sides of 4: 75%, the Rules' figure.");
    expect(words).not.toMatch(/committee/);
  });

  it("a match round's pin is 90: dropped too; 85 on a match round is not the pin and is kept", () => {
    expect(copiedBestBallTerms(source({ type: "Round Robin", handicapAllowance: 90 }), true)).toEqual({ handicapAllowance: 0, bestBallAtChange: BEST_BALL_COPIED });
    expect(copiedBestBallTerms(source({ type: "Round Robin", handicapAllowance: 85 }), true)).toBeNull();
    // And 90 at stroke play is not the stroke-play pin.
    expect(copiedBestBallTerms(source({ handicapAllowance: 90 }), true)).toBeNull();
  });

  it("acceptance 4: a figure the committee chose (80), an unplayed round's 85, and every other format copy as they stand", () => {
    const keptAt80 = copied(source({ handicapAllowance: 80 }), true);
    expect(keptAt80.handicapAllowance).toBe(80);
    expect(keptAt80.bestBallAtChange).toBe("");
    // A060 pinned only played rounds: 85 on a round nobody played was typed by somebody.
    expect(copiedBestBallTerms(source(), false)).toBeNull();
    for (const format of ["Stroke Play", "Scramble", "Foursomes", "Stableford"]) {
      expect(copiedBestBallTerms(source({ format }), true), format).toBeNull();
    }
    // The terms touch the figure and the mark and nothing else: the count and the split travel as carried.
    expect(Object.keys(copiedBestBallTerms(source(), true)!).sort()).toEqual(["bestBallAtChange", "handicapAllowance"]);
  });
});

describe("the copied round's notice and its one press (acceptance 3, not yet on a screen)", () => {
  it("says the Rules' figure and the old one, in the ruling's words, offering the old figure", () => {
    expect(bestBallCopiedNotice(atChange())).toEqual({
      kind: "copied",
      roundId: "zz-r1",
      title: "Best Ball handicaps now follow the Rules",
      text: "Best Ball handicaps now follow the Rules: 75% for sides of 4 with 1 ball counting. This round was played at 85% last time.",
      press: "Use 85%",
      figure: 85,
    });
  });

  it("says nothing where the figure would not differ, before the draw, once played, or with the committee's own figure", () => {
    // A four counting two at stroke play is 85 either way.
    expect(bestBallCopiedNotice(atChange({ countBest: 2 }))).toBeNull();
    // A pair in a match is 90 either way.
    expect(bestBallCopiedNotice(atChange({ type: "Round Robin", sizes: [2] }))).toBeNull();
    expect(bestBallCopiedNotice(atChange({ sizes: [] }))).toBeNull();
    expect(bestBallCopiedNotice(atChange({ played: true }))).toBeNull();
    expect(bestBallCopiedNotice(atChange({ handicapAllowance: 80 }))).toBeNull();
    expect(bestBallCopiedNotice(atChange({ atChange: "" }))).toBeNull();
  });

  it("shows once on each copied round, and the event-under-way notice (ruling 9) never speaks for one", () => {
    const rounds = [atChange(), atChange({ id: "zz-r2", label: "Round 2", countBest: 2 }), atChange({ id: "zz-r3", label: "Round 3", type: "Round Robin", sizes: [2], countBest: 2 })];
    expect(bestBallCopiedNotices(rounds).map((n) => [n.roundId, n.press])).toEqual([
      ["zz-r1", "Use 85%"],
      ["zz-r3", "Use 90%"],
    ]);
    // A pair counting both balls in a match has no Appendix C row: the words do not call 100% the Rules'.
    expect(bestBallCopiedNotices(rounds)[1].text).toBe(
      "Best Ball handicaps are now set for each side: 100% for sides of 2 with 2 balls counting. This round was played at 90% last time.",
    );
    expect(bestBallChangeNotice(rounds, false)).toBeNull();
  });

  it("the press writes the old figure as the committee's and clears the mark, so the notice goes; refused once played", () => {
    const r = atChange();
    const written = useTheCopiedFigure(r);
    expect(written).toEqual({ handicapAllowance: 85, bestBallAtChange: "" });
    expect(usedTheCopiedFigureSaid(r)).toBe("Round 1 plays at 85%, the figure you set.");
    expect(bestBallCopiedNotice({ ...r, ...written!, atChange: written!.bestBallAtChange })).toBeNull();
    expect(useTheCopiedFigure({ ...r, played: true })).toBeNull();
    expect(useTheCopiedFigure({ ...r, atChange: "" })).toBeNull();
    expect(useTheCopiedFigure(atChange({ type: "Round Robin" }))?.handicapAllowance).toBe(90);
  });
});

describe("cloneEvent asks it of every copied round (proved on real rows by copy-drops-best-ball-pin.audit.test.ts)", () => {
  it("writes the terms over the carried round, last, with the source's played rounds", () => {
    const action = readSource("src", "app", "actions", "tournament.ts");
    const m = /export async function cloneEvent[\s\S]*?\r?\n\}\r?\n/.exec(action);
    expect(m, "cloneEvent not found").not.toBeNull();
    const create = /prisma\.stage\.create\(\{\s*data:\s*\{([\s\S]*?)\n\s*\},\s*\}\);/.exec(m![0]);
    expect(create, "the copied round's create not found").not.toBeNull();
    const data = create![1];
    // After `...round`, so the dropped figure wins over the carried one.
    expect(data.indexOf("...round")).toBeGreaterThanOrEqual(0);
    expect(data.indexOf("...copiedBestBallTerms(s, playedSource.has(s.id))")).toBeGreaterThan(data.indexOf("...round"));
    expect(m![0]).toMatch(/const playedSource = await playedRounds\(source\.id, source\.stages\.map\(\(s\) => s\.id\)\)/);
  });
});

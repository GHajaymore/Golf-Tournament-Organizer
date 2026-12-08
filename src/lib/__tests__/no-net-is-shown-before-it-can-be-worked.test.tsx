import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PlayerCard } from "@/components/PlayerCard";
import { ScorecardTable } from "@/components/ScorecardTable";

/**
 * NO NET IS SHOWN BEFORE IT CAN BE WORKED (P44-B1, gate 1 re-gate F7).
 *
 * Part-way through a round, a played hole with no stroke index on the round's
 * card leaves the strokes received so far unknown (Rules of Handicapping 6.2,
 * Appendix E: strokes go by index). The figures say so (`netKnown` false) and
 * the working says "No net yet"; the screens must then print "–", never a net
 * the working disowns. Once the round is finished the strokes are the
 * whole playing handicap wherever they fall, and the net is shown.
 *
 * Worked by hand: an 18-hole card with pars of 4, an index on the front nine
 * (1 to 9) and none on the back, off 10: one stroke on each front-nine hole,
 * the tenth on a back-nine hole nobody can name. Twelve holes of 5 in: no net
 * (holes 10 to 12 cannot be priced). All eighteen in, gross 90: the round's
 * strokes are its playing handicap, net 90 − 10 = 80.
 */

const PARS = new Array(18).fill(4);
const HALF_INDEX = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const TWELVE_IN = [...new Array(12).fill(5), ...new Array(6).fill(null)] as (number | null)[];
const ALL_IN = new Array(18).fill(5) as (number | null)[];
// The dots the screens draw: one on each indexed hole, none where the index is 0.
const DOTS = [1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0];

/** The text of the figure labelled `label` (the next number or dash after it). */
function figureAfter(html: string, label: string): string {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const at = text.indexOf(` ${label} `);
  expect(at, `no "${label}" on the screen`).toBeGreaterThanOrEqual(0);
  const m = text.slice(at + label.length + 2).match(/^\s*([–—]|-?\d+)/);
  expect(m, `no figure after "${label}"`).not.toBeNull();
  return m![1];
}

describe("the full card's Net total (ScorecardTable)", () => {
  const props = { holes: 18, pars: PARS, strokeIndex: HALF_INDEX, shotsPerHole: DOTS, playingHandicap: 10 };

  it("is a dash part-way round with a hole that has no index", () => {
    expect(figureAfter(renderToStaticMarkup(<ScorecardTable roundOver={false} {...props} strokes={TWELVE_IN} />), "Net")).toMatch(/^[–—]$/);
  });

  it("is the gross less the playing handicap once the round is finished (control)", () => {
    expect(figureAfter(renderToStaticMarkup(<ScorecardTable roundOver={false} {...props} strokes={ALL_IN} />), "Net")).toBe("80");
  });
});

describe("the player's card Net figure (PlayerCard)", () => {
  const render = (strokes: (number | null)[]) =>
    renderToStaticMarkup(
      <PlayerCard roundOver={false}
        stageId="s1"
        playerId="p1"
        playerName="N. Calloway"
        roundLabel="Round 1"
        courseName="zz Course"
        holes={18}
        pars={PARS}
        yards={new Array(18).fill(400)}
        strokeIndex={HALF_INDEX}
        shotsPerHole={DOTS}
        playingHandicap={10}
        status="entered"
        initialStrokes={strokes}
      />,
    );

  it("is a dash part-way round with a hole that has no index", () => {
    expect(figureAfter(render(TWELVE_IN), "Net")).toMatch(/^[–—]$/);
  });

  it("is the gross less the playing handicap once the round is finished (control)", () => {
    expect(figureAfter(render(ALL_IN), "Net")).toBe("80");
  });
});

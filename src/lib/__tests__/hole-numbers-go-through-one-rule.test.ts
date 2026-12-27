import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { roundCodeName } from "@/lib/domain/round-label";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * EVERY HOLE NUMBER ON A CARD GOES THROUGH `holeNumber` (2026-09-29).
 *
 * A back-nine round is holes 10-18, stored at indexes 0-8, and every screen
 * printed `index + 1` — "Hole 1" on the 10th tee. #707 fixed eleven screens and
 * missed the Round Code screen's match grid, found by a sweep an hour later. A
 * hand list is how that happens, so this reads every component that draws a
 * card and refuses a hole printed as `i + 1` / `hole + 1`.
 *
 * A COMPONENT DRAWS A CARD when it renders par beside a hole — the signature
 * every scorecard-shaped screen shares. Controls: the sweep finds the known
 * card components, and it catches the raw spelling when it is there.
 */

const RAW_HOLE = [
  // JSX: {i + 1}. Not `${i + 1}` inside a template — "Match ${i + 1}" numbers
  // matches, and a hole in a template is caught by the next pattern.
  /(?<!\$)\{\s*(i|hole|c\.i|idx|h)\s*\+\s*1\s*\}/,
  /[Hh]ole \$\{\s*(i|hole|c\.i|idx|h)\s*\+\s*1\s*\}/, // template: `Hole ${i + 1}`
  /\bn:\s*(i|hole|idx|h)\s*\+\s*1\b/, // a tile's number: { n: i + 1 } — Today's hole strip
];

/**
 * Pages too, not only components: Today builds its own hole tiles inline and
 * printed `n: i + 1` there, which a components-only sweep never read (found
 * the day after #710).
 */
function components(dir = "src/components", out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) components(rel, out);
    else if (e.name.endsWith(".tsx")) out.push(rel);
  }
  return out;
}

/** Every source under a folder, and no test. */
function sources(dir = "src", out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== "__tests__") sources(rel, out);
    } else if (/\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}
/** A first hole taken off a hole's number: how two readers of the club's answers found the place on the card (24 Dec 2026). */
const TAKEN_OFF = /-\s*\(?(?:\w+\.)*firstHole\b/;

/** The first hole worked out on the spot from which nine a round is on, either way round and whatever holds the nine. */
const FIRST_HOLE_INLINE = /["']back["']\s*\)?\s*\?\s*(?:(?:9|10)\s*:\s*[01]|[01]\s*:\s*(?:9|10))\b/;

/** Draws a card: prints a par against a hole index. */
const drawsACard = (src: string) => /pars\[(i|hole|c\.i)\]/.test(src);

describe("hole numbers on a card go through one rule", () => {
  const cards = [...components(), ...components("src/app")].filter((f) => drawsACard(readSource(f)));

  it("CONTROL: finds the components that draw a card", () => {
    // HoleResultCard is the Round Code screen's match card since 2026-10-07 —
    // the grid #707 missed — so PlayClient no longer draws one of its own.
    for (const known of ["ScorecardTable.tsx", "HoleByHoleCard.tsx", "TeeSheetPrint.tsx", "HoleResultCard.tsx", "CardConflict.tsx", "(player)/me/page.tsx"]) {
      expect(cards.some((f) => f.endsWith(known)), `${known} not recognised as drawing a card`).toBe(true);
    }
  });

  it("CONTROL: the raw spelling is caught when it is there", () => {
    expect(RAW_HOLE.some((re) => re.test("<th>{i + 1}</th>"))).toBe(true);
    expect(RAW_HOLE.some((re) => re.test("aria-label={`Hole ${hole + 1}`}"))).toBe(true);
    expect(RAW_HOLE.some((re) => re.test("tiles={s.map((x, i) => ({ n: i + 1 }))}"))).toBe(true);
    expect(RAW_HOLE.some((re) => re.test("{holeNumber(i, firstHole)}"))).toBe(false);
    expect(RAW_HOLE.some((re) => re.test("`Match ${i + 1} — `"))).toBe(false);
  });

  it("no card prints a hole as its index plus one", () => {
    const offenders = cards.filter((f) => RAW_HOLE.some((re) => re.test(readSource(f))));
    expect(offenders, "print it with holeNumber(i, firstHole) so a back nine reads 10-18").toEqual([]);
  });

  /**
   * AND BACK AGAIN. The club names a hole by its round's nine; the card may be drawn by another (a match arranged on the other nine),
   * so taking the page's first hole off gives no hole at all, and what the club said of it was dropped without a word.
   */
  it("a hole the club names is put on the card by its place, never by taking a first hole off", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(sources().filter((f) => TAKEN_OFF.test(readSource(f))), "ask `holesNamed` (domain/hole-number.ts)").toEqual([]);
    for (const reader of ["src/lib/domain/match-card-base.ts", "src/components/useClubCard.ts", "src/lib/domain/match-presses.ts", "src/components/StrokePlayEntry.tsx", "src/components/TeamEntryClient.tsx"]) {
      expect(readSource(reader), `${reader} reads the club's hole numbers some other way`).toMatch(/\bholesNamed\(/);
    }
    for (const copy of ["hole - firstHole", "n - props.firstHole", "h - (firstHole"]) expect(copy, "CONTROL").toMatch(TAKEN_OFF);
    for (const other of ["firstHole - 1", "startHole - 1 + firstHole", "index + firstHole"]) expect(other, "CONTROL").not.toMatch(TAKEN_OFF);
  });

  /**
   * AND WHERE IT STARTS IS ASKED OF THE ROUND, ITS LENGTH AND ITS NINE TOGETHER (24 Dec 2026). A back-nine round made eighteen
   * keeps `nine: "back"`, so twelve places that asked the nine alone named its 3rd the 12th, and the phone marked and asked
   * about a hole nobody touched. `an-eighteen-made-from-a-back-nine.audit.test.ts` presses the doors on real rows.
   */
  it("a round's first hole is asked of `firstHoleForRound`, never worked out where it is needed", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const [rule, stamp] = ["src/lib/domain/hole-number.ts", "src/lib/services/course-resolution.ts"];
    // The rule itself, which is the control on a real file, and `applyNine`, which stamps the card it has just cut to nine holes.
    expect(sources().filter((f) => FIRST_HOLE_INLINE.test(readSource(f))).sort(), "ask `firstHoleForRound` (domain/hole-number.ts)").toEqual([rule, stamp]);
    expect(readSource(stamp).split(FIRST_HOLE_INLINE).length - 1, "course-resolution.ts has a second one").toBe(1);
    for (const copy of ['stage?.nine === "back" ? 10 : 1', 'const first = (nine == "back") ? 10 : 1', "nine !== 'back' ? 0 : 9", 'r.nine === "back"\n ? 9\n : 0']) expect(copy, "CONTROL").toMatch(FIRST_HOLE_INLINE);
    // A code's round names its holes too, and the type check refuses one read without its length or its nine.
    const round = { id: "s", type: "Round Robin", format: "Match Play" };
    expect(roundCodeName([round], { ...round, holes: 9, nine: "back" })).toMatch(/ · holes 10–18$/);
    expect(roundCodeName([round], { ...round, holes: 18, nine: "back" })).not.toContain("holes");
    // @ts-expect-error no nine
    roundCodeName([round], { ...round, holes: 9 });
    // @ts-expect-error no length
    roundCodeName([round], { ...round, nine: "back" });
    for (const other of ['nine === "back" ? "back nine" : "front nine"', 'scope === "back" ? " back 9" : ""', 'nine === "back" ? [9, 18] : [0, 9]']) expect(other, "CONTROL").not.toMatch(FIRST_HOLE_INLINE);
  });
});

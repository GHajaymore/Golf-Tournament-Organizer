import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BLANK_CARD_WRITES } from "./blank-card-writes";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * "WAS THIS HOLE PICKED UP" IS ASKED IN ONE PLACE (A063, 11 Dec 2026).
 *
 * The card records a Stableford pick-up as a number, and six readers each decided from that number, so a hole HOLED
 * in exactly that figure was taken for a pick-up: the skin went to another player and the club handicap came out
 * high. `holePickedUp` (`domain/pick-up-mark.ts`) is the one answer. Three sweeps, each with a control, and a fourth:
 *
 *   1. nobody else compares a hole with the pick-up figure (`stablefordPickUp(` / `netDoubleBogey(`);
 *   2. the stored marks are read only in the files named here, every one through `storedPickUpMarks`;
 *   3. every statement that writes a stroke card's strokes writes the marks beside them, or is listed with its reason;
 *   4. only skins and the club handicap record read a hole nothing was said about from its figure (`pickedUpHoles`).
 *      Whatever shows or ranks a gross total asks `saidPickedUp`: a real score is never hidden for being that figure.
 */

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? e.name === "__tests__" ? [] : files(`${dir}/${e.name}`)
      : /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
  );

/** A hole's score compared with the pick-up figure, either way round. */
const COMPARED = /[=!]==?\s*(?:stablefordPickUp|netDoubleBogey)\(|(?:stablefordPickUp|netDoubleBogey)\((?:[^()]|\([^()]*\))*\)\s*[=!]==?/;


/** Who touches the stored marks, and why. */
const READS_MARKS: Record<string, string> = {
  "src/app/actions/tournament.ts": "the import, through marksAfterWrite",
  "src/lib/services/scorecard-write.ts": "the one card writer",
  "src/lib/services/round-cards.ts": "hands the column on with the strokes",
  "src/lib/services/skins-pot.ts": "the skins pot",
  "src/lib/services/event-report-sections.ts": "the report's highlights",
  "src/lib/services/expenses.ts": "who holed out for the low gross and low net pots",
  "src/lib/services/handicap-record.ts": "the club handicap record",
  "src/lib/services/tournament.ts": "the board, through parseStrokeCards, and who has a gross total for a gross prize in a Stableford event",
  "src/lib/services/tournament-result.ts": "hands the column on with the strokes, to parseStrokeCards",
  "src/lib/services/points-standings.ts": "the Modified Stableford round's board",
  "src/lib/services/me.ts": "the player's own card",
  "src/lib/services/group-cards.ts": "the partners' cards beside it",
  "src/lib/services/confirm-again.ts": "a round's holes before and after a correction, compared under an award",
  "src/lib/services/scores-not-taken.ts": "what the card has, said on the club's line beside the scores a phone sent for a player it keeps no card for",
  "src/lib/services/scores-shown.ts": "hands the column on with the strokes, into the fingerprint Clear scores compares: what a mark says is never read",
  "src/lib/services/regroup.ts": "hands the column on with the strokes, to nobodyWroteOn: is a card about to be dealt again as it was given out",
  "src/lib/services/save-order.ts": "hands the column on with the strokes, to pressesAlone: did only a press come to the card since it was read; what a mark says is never read",
  "src/lib/services/stroke-cut.ts": "hands the column on with the strokes, to nobodyWroteOn: is a card the cut takes away as it was given out",
  "src/app/play/page.tsx": "the round code's card",
  "src/app/(app)/entry/page.tsx": "the console's Score entry",
};

/** The text of a call's arguments: from the `(` at `open` to its matching `)`. */
function argsAt(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "(") depth += 1;
    else if (src[i] === ")" && (depth -= 1) === 0) return src.slice(open + 1, i);
  }
  return src.slice(open + 1);
}

/** Every write of `Scorecard.strokes` in `src` that leaves the marks behind. */
function writesWithoutMarks(file: string, src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\b(\w+)\.scorecard\.(create|createMany|upsert|update|updateMany)\(/g)) {
    const args = argsAt(src, m.index! + m[0].length - 1);
    // An upsert writes twice; each of its halves must carry them.
    const halves = m[2] === "upsert" ? args.split(/\bcreate:/) : [args];
    if (halves.some((h) => /\bstrokes\s*[:,}]/.test(h) && !/\bpickUpMarks\b/.test(h))) out.push(`${file}: ${m[1]}.scorecard.${m[2]}`);
  }
  return out;
}

/**
 * A blank card is made with no marks: the column is NULL, "not said", and a blank hole carries no mark
 * (`marksAfterWrite`). That each of these does write a blank card is asserted in `a-side-begins-in-one-place.test.ts`.
 */
const WRITES_AN_EMPTY_CARD = BLANK_CARD_WRITES;

describe("a pick-up is read from its mark", () => {
  it("control: the sweeps see what they are for", () => {
    expect(COMPARED.test("return v === stablefordPickUp(hole.par, holeStrokesReceived(h, hole.strokeIndex, alloc));")).toBe(true);
    expect(COMPARED.test("const up = netDoubleBogey(par, shots(i)) === v;")).toBe(true);
    expect(COMPARED.test("const figure = stablefordPickUp(par, shots);")).toBe(false);
    expect(writesWithoutMarks("x.ts", "await db.scorecard.updateMany({ where: { id }, data: { strokes: s } });")).toEqual(["x.ts: db.scorecard.updateMany"]);
    expect(writesWithoutMarks("x.ts", "await db.scorecard.upsert({ where: w, update: { strokes: s, pickUpMarks }, create: { strokes: s } });")).toEqual(["x.ts: db.scorecard.upsert"]);
    expect(writesWithoutMarks("x.ts", "await db.scorecard.upsert({ where: w, update: { strokes: s, pickUpMarks }, create: { strokes: s, pickUpMarks } });")).toEqual([]);
    expect(writesWithoutMarks("x.ts", 'await db.scorecard.update({ where: { id }, data: { status: "approved" } });')).toEqual([]);
  });

  it("nobody else compares a hole with the pick-up figure", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(files("src").filter((f) => COMPARED.test(readSource(f))).sort(), "ask saidPickedUp (cardPickUps on a screen)").toEqual([]);
  });

  it("the stored marks are read only in the files named, and only through storedPickUpMarks", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const readers = files("src").filter((f) => /\bpickUpMarks\b/.test(readSource(f))).sort();
    expect(readers).toEqual(Object.keys(READS_MARKS).sort());
    for (const f of readers) {
      expect(readSource(f), `${f} reads the column for itself`).not.toMatch(/JSON\.parse\([^;\n]*pickUpMarks/);
      if (!READS_MARKS[f].startsWith("hands the column on")) expect(readSource(f), f).toMatch(/\bstoredPickUpMarks\(/);
    }
  });

  it("an unsaid figure is read as a pick-up by skins and the handicap record only", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const asks = (word: RegExp) => files("src").filter((f) => word.test(readSource(f)) && f !== "src/lib/domain/card-points.ts").sort();
    expect(asks(/\bpickedUpHoles\(/), "a gross total asks saidPickedUp").toEqual(["src/lib/services/handicap-record.ts", "src/lib/services/skins-pot.ts"]);
    expect(asks(/\bpickUpsOf\(/)).toEqual(["src/lib/domain/pick-up-mark.ts"]);
    // CONTROL: the board, the report and the pots are found asking the other.
    expect(asks(/\bsaidPickedUp\(/)).toEqual(["src/lib/services/event-report-sections.ts", "src/lib/services/expenses.ts", "src/lib/services/tournament.ts"]);
  });

  it("strokes are never written without the marks that go with them", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const bare = files("src").flatMap((f) => writesWithoutMarks(f, readSource(f)));
    expect([...new Set(bare)].sort()).toEqual(Object.keys(WRITES_AN_EMPTY_CARD).sort());
  });
});

/**
 * THE CARD WRITES THAT GIVE OUT A BLANK CARD, by name, each with its reason: the one list the two card sweeps let past
 * (`a-side-begins-in-one-place.test.ts`: a blank card begins no side; `a-pick-up-is-read-from-its-mark.test.ts`: it
 * carries no mark, and NULL is "not said"). `notABlankCard` keeps the reason true: a write added to one of these files
 * that copies strokes, or fills them with anything but null, is named, so a file on the list is never a blanket pass.
 */
export const BLANK_CARD_WRITES: Record<string, string> = {
  "src/app/actions/tournament.ts: tx.scorecard.createMany":
    "clearing a round a cut was made into: whoever held a card gets one back, blank (the card is who made the cut)",
  "src/lib/services/regroup.ts: tx.scorecard.createMany": "the next round's blank card for each survivor of a cut",
  "src/lib/services/stroke-cut.ts: tx.scorecard.createMany": "the next round's blank card for each survivor of a cut",
};

/**
 * Each `tx.scorecard.createMany(` in `src` whose strokes are not a list of nulls, or that says a mark:
 * `file: tx.scorecard.createMany`. The strokes must be a name whose nearest definition above the write is
 * `const <name> = JSON.stringify(new Array(…).fill(null))`.
 */
export function notABlankCard(file: string, src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\btx\.scorecard\.createMany\(/g)) {
    const args = src.slice(m.index!, src.indexOf(";", m.index!));
    const name = /\bstrokes: (\w+)\s*[,}]/.exec(args)?.[1];
    const made = name ? [...src.slice(0, m.index!).matchAll(new RegExp(`\\bconst ${name} = ([^;]+);`, "g"))].at(-1)?.[1] : undefined;
    const blank = made !== undefined && /^JSON\.stringify\(new Array\(.+\)\.fill\(null\)\)$/.test(made);
    if (!blank || /\bpickUpMarks\b/.test(args)) out.push(`${file}: tx.scorecard.createMany`);
  }
  return out;
}

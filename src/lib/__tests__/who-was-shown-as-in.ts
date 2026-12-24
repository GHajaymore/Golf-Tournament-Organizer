/**
 * HOW A PRESS SAYS WHO ITS PAGE SHOWED AS IN A POT, AND WHO IS IN AFTER IT (row 58, slot 13b; the Golf Product Lead's ruling of 24 Dec 2026,
 * third sheet, 1a). Shared by the doors' rows and the screens' rows,
 * so the shape of a press is written in ONE place. No database and no server here: the club itself is `who-is-in-fixture.ts`.
 *
 * THE RULING: a save changes only the names this person ticked or unticked. A name she touched is one that differs between what she
 * sent and ANY list her page showed her as in. Everybody else stays as the club holds them. Nothing is refused, no sentence.
 */

/** Ten dollars, or ten of whatever the club plays in: every stake here. */
export const STAKE = 1000;
export type Names = readonly string[];

// ── THE ADAPTER. How a press says who its page showed as in. The builder changes these four to the shape chosen, never a row. ──

/**
 * One more trailing argument: `{ saw: { playerIds } }`; after a lost answer a list of them, the newest first (the shape every other
 * press that says what it saw has: `saw`, a record or a list of records). An EMPTY list is a page that showed nobody as in, which is
 * not the same as a press that says nothing.
 */
export const showed = (...lists: readonly Names[]): unknown => {
  const records = lists.map((ids) => ({ playerIds: [...ids] }));
  return { saw: records.length === 1 ? records[0] : records };
};
/** The lists a press said its page showed as in, the newest first; null when it says nothing of it, as every press does today. */
export function shownIn(args: readonly unknown[]): string[][] | null {
  for (const a of args) {
    if (!a || typeof a !== "object" || !("saw" in a)) continue;
    const saw = (a as { saw: unknown }).saw;
    const lists = (Array.isArray(saw) ? saw : [saw]).map((r) => (r as { playerIds?: unknown } | null)?.playerIds).filter((l): l is string[] => Array.isArray(l));
    if (lists.length > 0) return lists;
  }
  return null;
}
/** The names a press sent: the first list of ids among its arguments, at all three doors. */
export const sentIn = (args: readonly unknown[]): string[] => {
  const ids = args.find((a): a is string[] => Array.isArray(a) && a.every((x) => typeof x === "string"));
  if (!ids) throw new Error("the press sent no list of names");
  return ids;
};

/**
 * Somebody whose stake is in a pot and who is not in the list the pot is ticked from (fourth sheet, 1b): she has left the tournament
 * (`left`), or a redraw put her in another group. A card is told of them beside the pot: a skins view, a contest or a side game.
 * What the real pages hand their cards is `a-leaver-has-a-box-in-every-pot.audit.test.ts`, which knows nothing of this shape.
 */
export interface StakeKept {
  id: string;
  name: string;
  left: boolean;
}
export const withStakesKept = <V extends object>(view: V, stakesKept: readonly StakeKept[]): V => ({ ...view, stakesKept });

// ── The words, exactly as the Golf Product Lead gave them (24 Dec 2026, fourth sheet, 1b) ──
export const LEFT_STAKE_KEPT = (name: string) => `${name} — left, stake kept`;
export const ELSEWHERE_STAKE_KEPT = (name: string) => `${name} — not in this group now, stake kept`;
export const ONLY_IF_GIVEN_BACK = "Untick somebody who has left only if you gave the stake back.";
/** The question before a leaver's chip takes her out, and before the chip of a payer in another group now (24 Dec 2026, sixth sheet). */
export const TAKE_OUT = "Take out of the pot";
export const KEEP = "Keep";
export const NO_WAY_BACK = (name: string) => `Take ${name} out only if you gave the stake back. This cannot be undone here.`;
/** After those two sentences, where her win goes with her: a contest set to `Players opt in`. */
export const WIN_GOES_TOO = (name: string) => `${name} is named the winner, and that is taken off too.`;
export const WHAT_THE_PRESS_DOES = "The list starts from whoever has a card. Everyone with a card adds them and takes nobody out.";
export const GUIDE_WHO_PAID =
  "Mark who has paid in: press [[Change]], tick the names, then [[Save who paid in]]. [[Everyone with a card]] ticks everybody with a card and takes nobody out. Somebody who left keeps the stake in until you untick them.";

/**
 * WHO IS IN AFTER A PRESS, worked name by name from the ruling and not from the app: for the screens' tests, which have no club behind
 * them. A press that says nothing of what its page showed is stored as it always was: the whole list, over whoever was in.
 */
export function afterThePress(held: Names, args: readonly unknown[]): string[] {
  const sent = sentIn(args);
  const lists = shownIn(args);
  if (!lists) return [...sent].sort();
  const everybody = [...new Set([...held, ...sent, ...lists.flat()])];
  return everybody
    .filter((name) => {
      const touched = lists.some((shown) => shown.includes(name) !== sent.includes(name));
      return touched ? sent.includes(name) : held.includes(name);
    })
    .sort();
}

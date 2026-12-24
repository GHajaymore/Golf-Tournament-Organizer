/**
 * HOW A PRESS SAYS WHO ITS PAGE SHOWED AS THE WINNER OF A CONTEST, WHAT THE CLUB SAYS WHEN THE PAGE IS BEHIND, AND WHO HAS WON AFTER IT
 * (slot 17; the Golf Product Lead's ruling of 24 Dec 2026, third sheet, 1b). Shared by the doors' rows and the card's rows, so the shape
 * of a press is written in ONE place. No database and no server here: the club itself is `contest-winner-fixture.ts`.
 *
 * THE RULING: refused once, in words, and the winner the club holds is then shown. NEVER merged: two names is a tie and the pot splits,
 * so merging Ambrose from one desk with Lettice from another invents a tie nobody measured. Who is IN a pot is the other way about
 * (1a: a tick changes only the name ticked), and is slot 13b's: `a-tick-in-a-pot-changes-only-who-was-ticked` on its branch.
 */
export type Names = readonly string[];

// ── THE ADAPTER. The builder changes these four to the shape chosen, never a row. ─────────────────────────────────────────────

/**
 * One more trailing argument: `{ saw: { winnerIds } }`; after a lost answer a list of them, the newest first (the shape of every other
 * press that says what it saw). An EMPTY list is a page that showed no winner, which is not a press that says nothing.
 */
export const showedWinners = (...lists: readonly Names[]): unknown => {
  const records = lists.map((ids) => ({ winnerIds: [...ids] }));
  return { saw: records.length === 1 ? records[0] : records };
};
/** A name ticked in or out of the POT says who its page showed as in (slot 13b's word, `playerIds`), and as the winner beside it. */
export const showedPot = (playerIds: Names, winnerIds: Names): unknown => ({ saw: { playerIds: [...playerIds], winnerIds: [...winnerIds] } });
/** The lists a press said its page showed as the winners, the newest first; null when it says nothing of it, as every press does today. */
export function shownAsWinners(args: readonly unknown[]): string[][] | null {
  for (const a of args) {
    if (!a || typeof a !== "object" || !("saw" in a)) continue;
    const saw = (a as { saw: unknown }).saw;
    const lists = (Array.isArray(saw) ? saw : [saw]).map((r) => (r as { winnerIds?: unknown } | null)?.winnerIds).filter((l): l is string[] => Array.isArray(l));
    if (lists.length > 0) return lists;
  }
  return null;
}
/** The winners a refusal hands back for the page to show; undefined when it hands back none. */
export const handedBack = (said: { changed?: Record<string, unknown> }): string[] | undefined => {
  const ids = said.changed?.winnerIds;
  return Array.isArray(ids) ? ids.map(String) : undefined;
};

// ── The words, exactly as ruled ───────────────────────────────────────────────────────────────────────────────────────────────

const NOT_SAVED = "since this page was opened, so your choice was not saved. Choose again if that is wrong.";
/** One name, or two: the ruling writes no sentence for three. */
export const somebodyNamed = (first: string, second?: string): string =>
  second === undefined ? `Somebody named ${first} the winner ${NOT_SAVED}` : `Somebody named ${first} and ${second} the winners ${NOT_SAVED}`;
export const TOOK_THE_WINNER_OFF = `Somebody took the winner off ${NOT_SAVED}`;
export const stillInThePot = (name: string): string =>
  `Somebody named ${name} the winner since this page was opened, so ${name} is still in the pot. Take the winner off first if that is wrong.`;

// ── Who has won after a press ─────────────────────────────────────────────────────────────────────────────────────────────────

const inOrder = (ids: Names): string[] => [...new Set(ids)].sort();
const same = (a: Names, b: Names): boolean => inOrder(a).join("|") === inOrder(b).join("|");

/**
 * WHO HAS WON AFTER A PRESS, worked from the ruling and not from the app: for the card's tests, which have no club behind them. Taken
 * when the club holds a list the page showed, or what is asked for already; else refused, and what the club holds stands. A press that
 * says nothing of what its page showed is stored as it always was, over whoever was named.
 */
export function afterNaming(held: Names, args: readonly unknown[]): { taken: boolean; winners: string[] } {
  const sent = args.find((a): a is string[] => Array.isArray(a) && a.every((x) => typeof x === "string"));
  if (!sent) throw new Error("the press sent no list of winners");
  const lists = shownAsWinners(args);
  const taken = lists === null || same(sent, held) || lists.some((shown) => same(shown, held));
  return { taken, winners: inOrder(taken ? sent : held) };
}

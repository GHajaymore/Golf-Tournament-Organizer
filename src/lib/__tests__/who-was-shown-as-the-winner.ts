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

// ── THE ADAPTER. The builder changes these six to the shape chosen, never a row. ─────────────────────────────────────────────

/**
 * One more trailing argument: `{ saw: { winnerIds } }`; after a lost answer a list of them, the newest first (the shape of every other
 * press that says what it saw). An EMPTY list is a page that showed no winner, which is not a press that says nothing.
 *
 * THE LAST OF THE LISTS IS THE ONE THE PAGE DREW; any before it are her own presses whose answers were lost (seventh sheet, 3). For the
 * refusal both count as shown; for the record's line only the drawn one does. If the order is not certain in the build, name it here.
 */
export const showedWinners = (...lists: readonly Names[]): unknown => {
  const records = lists.map((ids) => ({ winnerIds: [...ids] }));
  return { saw: records.length === 1 ? records[0] : records };
};
/**
 * The winner's chip as the card really sends it: who each drawing showed as in the pot, beside who it showed as the winner (the ninth
 * sheet, 1). The newest first, and the last is the one the page drew, as above.
 */
export const showedCard = (...drawings: readonly { winners: Names; isIn: Names }[]): unknown => {
  const records = drawings.map(({ winners, isIn }) => ({ winnerIds: [...winners], playerIds: [...isIn] }));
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
/** Who each of those drawings showed as IN the pot, in the same order; a drawing that says nothing of it is null. */
export function shownAsInBeside(args: readonly unknown[]): (string[] | null)[] {
  const press = args.find((a): a is { saw: unknown } => typeof a === "object" && a !== null && "saw" in a);
  const drawings = press ? (Array.isArray(press.saw) ? press.saw : [press.saw]) : [];
  return drawings.map((r) => (r as { playerIds?: string[] } | null)?.playerIds ?? null);
}
/** Of those lists, the one the page had drawn when the press was made; null when the press says nothing. */
export const drawnAsWinners = (args: readonly unknown[]): string[] | null => shownAsWinners(args)?.at(-1) ?? null;
/** The winners a refusal hands back for the page to show; undefined when it hands back none. */
export const handedBack = (said: { changed?: Record<string, unknown> }): string[] | undefined => {
  const ids = said.changed?.winnerIds;
  return Array.isArray(ids) ? ids.map(String) : undefined;
};
/**
 * How a contest's card is told of somebody who has LEFT the tournament and has a stake in it or its prize (fifth sheet, 3.2): beside
 * slot 13b's `stakesKept`, which is the pot's chip and holds only those whose stake is in. What the real page hands its card is
 * `a-leaver-can-still-be-named-the-winner.audit.test.ts`, which knows nothing of this shape.
 */
export const withLeavers = <V extends { entrantIds: string[] }>(view: V, leavers: readonly { id: string; name: string }[]): V => ({
  ...view,
  stakesKept: leavers.filter((p) => view.entrantIds.includes(p.id)).map((p) => ({ ...p, left: true })),
  left: leavers.map((p) => ({ ...p })),
});

// ── The words, exactly as ruled ───────────────────────────────────────────────────────────────────────────────────────────────

const NOT_SAVED = "since this page was opened, so your choice was not saved. Choose again if that is wrong.";
/** The winners the club holds, in the field's order: up to three by name; four or more, the first three and how many more (fifth sheet, 3.4). */
export const somebodyNamed = (...names: string[]): string => {
  const [a, b, c] = names;
  if (names.length === 1) return `Somebody named ${a} the winner ${NOT_SAVED}`;
  if (names.length === 2) return `Somebody named ${a} and ${b} the winners ${NOT_SAVED}`;
  if (names.length === 3) return `Somebody named ${a}, ${b} and ${c} the winners ${NOT_SAVED}`;
  return `Somebody named ${a}, ${b}, ${c} and ${names.length - 3} more the winners ${NOT_SAVED}`;
};
export const TOOK_THE_WINNER_OFF = `Somebody took the winner off ${NOT_SAVED}`;
/** The winner's chip of somebody who has left; one who was disqualified keeps the chip he has. */
export const leftChip = (name: string): string => `${name} — left`;
export const disqualifiedChip = (name: string): string => `${name} · DQ`;
export const stillInThePot = (name: string): string =>
  `Somebody named ${name} the winner since this page was opened, so ${name} is still in the pot. Take the winner off first if that is wrong.`;

/** Pressed as the winner from a page that drew them in the pot, and out of it since (the ninth sheet, 1): still in the field, and not. */
export const cameOutOfThePot = (name: string): string =>
  `${name} has come out of the pot since this page was opened, so your choice was not saved. Put ${name} back in the pot first if that is wrong.`;
export const noStakeAndLeft = (name: string): string => `${name} is no longer in the field and has no stake in this pot, so your choice was not saved.`;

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

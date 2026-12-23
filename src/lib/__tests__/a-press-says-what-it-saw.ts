/**
 * HOW A PRESS SAYS WHAT ITS PERSON SAW (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling of 22 Dec 2026, rule 2).
 *
 * The ruling: a typed figure that decides a result, a handicap, money or the card is sent WITH the figure the person saw when they
 * began typing, and the club refuses it once, in words naming the new figure, when what it holds is no longer that one. The same
 * figure sent twice is Saved, never refused (rule 4). WHAT is ruled; the shape "what they saw" takes on the way to the club is the
 * Principal Engineer's (HOW): CHOSEN 22 Dec 2026 (design section 0, built in `domain/seen-figure.ts` and `services/seen-press.ts`), and
 * it is the shape below. A door whose facts arrive in one object reads `saw` off that object (`updatePrize(id, { amount, saw })`); a
 * door with positional arguments takes it as one more trailing object (`setBracketResult(key, result, winner, { saw: { result } })`).
 *
 * So the hard cases written against the ruling build their presses with `saw` and read them with `seenIn`, and nothing else in those
 * files knows the shape. The builder changes THESE TWO FUNCTIONS to the shape chosen, and no row changes. Until then the figures seen
 * ride beside the facts as `saw: { <fact>: <figure> }` (an entry's index already says it as `expectedFrom`, `setPlayerIndex`). A door
 * that does not read it stores the press as it always did, which is exactly what the red rows catch.
 */
export type Seen = Record<string, unknown>;

/** A press of these facts, made by a person who saw these figures when they began typing. */
export function saw<T extends object>(press: T, seen: Seen): T {
  return { ...press, saw: seen };
}

/**
 * The figure the person saw for `fact`, from a call's arguments as a screen made it; undefined when the press says nothing of what
 * they saw (a plain overwrite, as every screen sends today). A press that saw only one figure may name it under any word.
 */
export function seenIn(args: readonly unknown[], fact: string): unknown {
  for (const a of args) {
    if (!a || typeof a !== "object" || !("saw" in a)) continue;
    const seen = (a as { saw: unknown }).saw;
    if (!seen || typeof seen !== "object") continue;
    const figures = seen as Seen;
    if (fact in figures) return figures[fact];
    const all = Object.values(figures);
    if (all.length === 1) return all[0];
  }
  return undefined;
}

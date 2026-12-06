/**
 * Which holes of a card have no par.
 *
 * Par is printed on every card, so a hole without one is a card nobody
 * finished typing. It is refused, naming the hole; it is never stored as 0 and
 * never filled in with a 4 (foundation fix S2). One answer, used by the card
 * validator and by the read-only count of stored cards.
 */

/** The 1-based holes, out of `holes`, whose par is missing or not a positive number. */
export function blankParHoles(pars: readonly unknown[], holes: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < holes; i++) {
    const p = pars[i];
    if (typeof p !== "number" || !Number.isFinite(p) || p <= 0) out.push(i + 1);
  }
  return out;
}

/**
 * Whether a STORED par row (the JSON text in `Course.pars` / `Tee.pars`) holds
 * a blank: an empty row, or any hole that is not a positive number. A value
 * that is not readable as a list is not counted here (it is another fault).
 */
export function storedParsAreBlank(stored: string): boolean {
  const text = stored.trim();
  if (text === "") return true;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!Array.isArray(parsed)) return false;
  if (parsed.length === 0) return true;
  return blankParHoles(parsed, parsed.length).length > 0;
}

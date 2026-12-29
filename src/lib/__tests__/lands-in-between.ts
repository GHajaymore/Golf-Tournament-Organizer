/**
 * THE OTHER PHONE'S WRITE, MADE TO LAND BETWEEN A SAVE'S READ AND ITS WRITE (20 Dec 2026), for the audit tests that stage it.
 *
 * They run it from a hook on the app's own match write. A card's save first holds the match's row and writes what it keeps of
 * the match, in one transaction, and works the match from its cards after that has committed. A landing staged inside that
 * transaction waits for the row the save holds, while the save waits for the hook: neither moves until the transaction's
 * 20 seconds are up, and the save answers "busy". No two phones can do that. The save waits for nothing the other phone has,
 * and the other phone waits only until the card is stored. So the staging passes that write over, and lands before the next.
 */

/** Every column a card's own save writes on the match while it holds the row, its write number included, unless it puts the entry back. */
const KEPT_WITH_THE_CARD = ["under", "resultOnly", "writeNo", "sends"];
export const keptWithTheCard = (data: object): boolean => Object.keys(data).every((column) => KEPT_WITH_THE_CARD.includes(column));

/**
 * Whether a query of the app's client is the tournament's own row lock (`lockEventFirst`): the moment to land a write that is to
 * be there when the app looks, and was not when it began. Nothing is locked yet, so what lands is not kept waiting.
 */
export function takesTheEventLock(operation: string, args: unknown): boolean {
  if (!operation.startsWith("$queryRaw")) return false;
  const sql = (Array.isArray(args) ? { strings: args[0] as unknown } : (args ?? {})) as { strings?: unknown; sql?: unknown };
  const text = Array.isArray(sql.strings) ? sql.strings.join("?") : typeof sql.sql === "string" ? sql.sql : "";
  return /\bFROM\s+"Event"/i.test(text) && /\bFOR\s+UPDATE\b/i.test(text);
}

/**
 * Whether a query of the app's client is a course's row being held for a save that is about to point at it (`courseGoneSince`): the
 * moment to land a card save on a course the tournament does NOT have yet. Such a save never waits for the tournament (it locks only
 * the tournaments that already have the course), so the course row is the one thing that puts the two presses in order.
 */
export function holdsTheCourse(operation: string, args: unknown): boolean {
  if (!operation.startsWith("$queryRaw")) return false;
  const sql = (Array.isArray(args) ? { strings: args[0] as unknown } : (args ?? {})) as { strings?: unknown; sql?: unknown };
  const text = Array.isArray(sql.strings) ? sql.strings.join("?") : typeof sql.sql === "string" ? sql.sql : "";
  return /\bFROM\s+"Course"/i.test(text) && /\bFOR\s+KEY\s+SHARE\b/i.test(text);
}

/** What a landing is given. On its own it takes milliseconds. */
const LANDS_WITHIN = 5_000;
/** Runs the other phone's write, and fails in words if it is waiting for the very save it is staged in. */
export async function landsFreely(run: () => Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error("STAGING: the other phone's write is waiting for the save it was staged in, which no phone can do. Land it before another write.")), LANDS_WITHIN);
  });
  try {
    await Promise.race([run(), waited]);
  } finally {
    clearTimeout(timer);
  }
}

import type { NextJob } from "./event-next";
import type { NeedsYouItem } from "./needs-you-now";
import type { ReviewQueue } from "./review-queue";

/**
 * WHAT ELSE WAITS ON HOME, UNDER THE JOB (K7 piece H4; block E of the Home design of 27 Dec 2026, and its section 3.5).
 *
 * The lines are `needsYouNow`'s own, word for word: this decides only which of them stand under the job, and in what shape.
 *
 *   the job itself is never said twice    a dispute that IS the job ("1 disputed result to settle", the Dock's "Settle it") is not
 *                                         also a row; nor is the cup's lineup the job already names
 *   results wait to be signed off         the job is to make the results final and it is held (the job is refused, or the machine
 *                                         refuses its move): the sentence above says how many, and the rows say WHICH, one for
 *                                         each kind that is not zero. They replace the lines that count the same results another
 *                                         way, so nothing is said twice, and their figures are the review queue's own
 *   many                                  four rows, then the rest behind "and 3 more"
 *
 * A row is one line and one link word. Never a button, never filled: the one filled press on Home is the Dock's.
 * Pure: no clock, no I/O. Where each row leads is asked of the one rule for a moved door, by whoever draws it.
 */
export interface AlsoRow {
  /** The line it came from: its door follows that line's room (`movedDoor`). */
  key: NeedsYouItem["key"];
  says: string;
  /** The link word at the right. */
  action: string;
  href: string;
  roundId?: string;
  /** A dispute: marked with an icon beside its words, never by colour alone. */
  warn: boolean;
}

export interface HomeAlso {
  /** The rows drawn at once. */
  rows: AlsoRow[];
  /** The rest, behind "and n more". */
  more: AlsoRow[];
}

/** The block's heading: the design's one new name here. */
export const HOME_ALSO = "Also waiting";
/** How many rows stand before the rest fold (the design's 3.1, "Many"). */
export const ALSO_SHOWN = 4;
/** "and 3 more": what opens the rest. */
export const alsoMoreSays = (n: number) => `and ${n} more`;

/** The kinds of result waiting to be signed off, in the order they are settled: a dispute first, as `needsYouNow` puts it. */
const KINDS: readonly { count: (q: ReviewQueue) => number; label: string; from: NeedsYouItem["key"] }[] = [
  { count: (q) => q.disputed, label: "Disputed results", from: "disputed" },
  { count: (q) => q.cards, label: "Cards to approve", from: "review" },
  { count: (q) => q.matches, label: "Match results to approve", from: "review" },
  { count: (q) => q.knockouts, label: "Knockout results reported", from: "knockouts" },
];
const COUNTED: ReadonlySet<NeedsYouItem["key"]> = new Set(KINDS.map((k) => k.from));

const rowOf = (i: NeedsYouItem): AlsoRow => ({ key: i.key, says: i.text, action: i.action, href: i.href, ...(i.roundId ? { roundId: i.roundId } : {}), warn: i.key === "disputed" });

/** The line says what the job already says. */
const isTheJob = (i: NeedsYouItem, job: Pick<NextJob, "key" | "roundId">): boolean =>
  (i.key === "disputed" && job.key === "settle") || (i.key === "lineup" && job.key === "lineup" && (i.roundId ?? null) === job.roundId);

export function homeAlso(x: {
  /** `needsYouNow(...)`, as the page already works it. */
  items: readonly NeedsYouItem[];
  job: Pick<NextJob, "key" | "roundId">;
  /** The review queue the items were worked from, so a kind's figure is the one its line counted. */
  reviewing: ReviewQueue;
  /** Making the results final is the job and it is held: refused itself (`jobRefused`), or by the machine (`finalHeld`). */
  finalHeld: boolean;
}): HomeAlso | null {
  const signOff = x.finalHeld && x.job.key === "final";
  const kinds: AlsoRow[] = signOff
    ? KINDS.flatMap((k) => {
        const n = k.count(x.reviewing);
        // The door, the link word and the round are the counted line's own: a kind leads where its line led.
        const from = x.items.find((i) => i.key === k.from);
        return n > 0 && from ? [{ ...rowOf(from), says: `${k.label} · ${n}` }] : [];
      })
    : [];
  // With the kinds drawn, the lines that count the same results are left out; without them (nothing counted), every line stays.
  const rest = x.items.filter((i) => !isTheJob(i, x.job) && !(kinds.length > 0 && COUNTED.has(i.key))).map(rowOf);
  const all = [...kinds, ...rest];
  if (all.length === 0) return null;
  return { rows: all.slice(0, ALSO_SHOWN), more: all.slice(ALSO_SHOWN) };
}

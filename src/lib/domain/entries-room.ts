import type { FieldRowView, FieldStatus } from "./field-rows";

/**
 * WHAT THE ENTRIES ROOM SAYS ABOUT THE WHOLE FIELD (K7; the UI/UX Lead's page 80, 1 Jan 2027): its four figures, what a row that was
 * answered says in its own place, and the question before several are removed. Pure: no clock, no database.
 */

/** The figure over the list: "38 of 60", "38 · unlimited field", "62 of 60 · 2 over". */
export function confirmedFigure(confirmed: number, capacity: number): string {
  if (capacity <= 0) return `${confirmed} · unlimited field`;
  return `${confirmed} of ${capacity}${confirmed > capacity ? ` · ${confirmed - capacity} over` : ""}`;
}

/** The four figures, each a press that shows its own rows. */
export function entriesFigures(rows: readonly FieldRowView[], capacity: number) {
  const of = (status: FieldStatus) => rows.filter((r) => r.player.status === status).length;
  const owing = rows.filter((r) => r.lit).length;
  return [
    { filter: "confirmed", label: "Confirmed", figure: confirmedFigure(of("confirmed"), capacity), count: of("confirmed") },
    { filter: "waitlisted", label: "Waitlist", figure: String(of("waitlisted")), count: of("waitlisted") },
    { filter: "pending", label: "Pending approval", figure: String(of("pending")), count: of("pending") },
    { filter: "no-handicap", label: "No handicap", figure: String(owing), count: owing },
  ] as const;
}

/** How a row was answered while the page was open. Its words stay in its place, so the next row never comes up under the same finger. */
export type RowAnswer = "accepted" | "declined" | "removed" | "withdrawn";
const ANSWERED: Record<RowAnswer, string> = { accepted: "Accepted", declined: "Declined", removed: "Removed", withdrawn: "Withdrawn" };
/** Where an accepted entry landed is read from the club's own answer: a full field sends it to the waitlist. */
export function answeredWords(answer: RowAnswer, status: FieldStatus): string {
  if (answer !== "accepted" || status === "pending") return ANSWERED[answer];
  return status === "waitlisted" ? "Accepted, on the waitlist" : "Accepted, in the field";
}

/** What stands where a cured notice stood: it keeps its place and says so. */
export const NOTICE_DONE = "Done";
export const REMOVE_SEVERAL = "Remove several";
export const removeButton = (n: number): string => (n === 0 ? "Remove players" : `Remove ${n} ${n === 1 ? "player" : "players"}`);

/**
 * WHO MOVES IN, SAID FIRST (Golf, 22 Dec 2026, Q1): the waiting list moves once, after the removals, and the server does it; the
 * question says so before the press. Places freed are the confirmed entries removed, against the limit.
 */
export function removeQuestion({ names, freeing, confirmed, waiting, capacity }: { names: readonly string[]; freeing: number; confirmed: number; waiting: number; capacity: number }): string {
  const places = capacity <= 0 ? freeing : Math.max(0, Math.min(freeing, capacity - (confirmed - freeing)));
  const moving = Math.min(places, waiting);
  const free = places === 1 ? "1 place will be free" : `${places} places will be free`;
  const whoMoves = moving === 0 ? "" : `${free}, so ${moving === 1 ? "the first on the waiting list moves in and is emailed" : `the first ${moving} on the waiting list move in and are emailed`}.`;
  return `Remove ${names.length === 1 ? names[0] : `${names.length} players`}${whoMoves ? `? ${whoMoves}` : " from this tournament?"}\n\nAnyone who has already played is withdrawn instead, so their results stay.`;
}

/** And what it did, which may be more than was asked: somebody moved in, somebody was withdrawn and not deleted. */
export function removedSaid(r: { deleted: number; withdrawn: number; movedIn?: readonly string[] }): string {
  const removed = r.deleted + r.withdrawn;
  return [
    removed ? `${removed} removed.` : "",
    r.movedIn?.length ? `Moved in from the waiting list: ${r.movedIn.join(", ")}.` : "",
    r.withdrawn
      ? `${r.withdrawn} ${r.withdrawn === 1 ? "player has" : "players have"} played, so ${r.withdrawn === 1 ? "that entry was" : "those entries were"} withdrawn rather than deleted — their results are kept.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

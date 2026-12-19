/**
 * THE ONE TABLE OF `one-answer.ts`: words to a job. Pure (no Playwright), so a unit test can read it too.
 *
 * COUPLING: it must hold every line the machine (`eventNext`) says in the cells of the state sweep. Held by
 * `src/lib/__tests__/one-answer-table-knows-the-lines.test.ts`: a line reworded there without this table fails that test, not the walk.
 */
export type JobKey = "entries" | "strokes" | "settle" | "guests" | "lineup" | "draw" | "publish" | "day" | "wait" | "score" | "close" | "final" | "award" | "none";

/**
 * Most specific first. Every surface goes through this table and no other.
 *
 * A REFUSED FINISH IS STILL THE FINISH. While something holds Make results final, the track's Now line is the machine's refusal and not the
 * job's name, and the card draws the button with the same refusal under it. The refusal names the ROOM that puts it right ("on Score entry"),
 * which is its way out, so it is matched here, ahead of `score`: read by the room it names, one job reads as two (the cup, #1832).
 */
export const JOBS: Array<{ key: JobKey; re: RegExp }> = [
  { key: "final", re: /Make results final|results not released|waiting to be signed off|no result to complete|make the cut again/i },
  { key: "award", re: /Award prizes|Winners (&|and) money|\bprizes? to award\b/i },
  { key: "close", re: /Close (Round|Week|Session) \d+|Close the round|\ball \d+ (cards|sides) in\b|every match is finished|is not closed yet/i }, // `ACT_WORDS.closeRound(label)`: the machine's own label, so a league reads Week, a cup Session
  { key: "score", re: /score entry|Enter scores|\d+ of \d+ (cards|sides) in|has no scores in yet/i },
  { key: "publish", re: /Publish to players|Launch/i },
  { key: "draw", re: /tee sheet|tee times|no pairings|\bdraw\b/i }, // "Round 1 has no pairings.": a round robin before its matches are made
  { key: "strokes", re: /Give strokes|needs? strokes/i },
  { key: "settle", re: /Settle it|disputed/i },
  { key: "guests", re: /Check in guests/i },
  { key: "lineup", re: /lineup/i },
  { key: "entries", re: /entries|registration/i },
  { key: "day", re: /\bhas no (date|day)\b/i },
  { key: "wait", re: /tees off|Upcoming|nothing to do until|nothing is waiting|is being played|is part played|Play is suspended/i },
];

export function jobOf(text: string): JobKey | null {
  for (const j of JOBS) if (j.re.test(text)) return j.key;
  return null;
}

/**
 * THE STATUS CARD IS ON HOME. A final event's job is "none", and a card that is not drawn at all also reads as "none", so the judge would
 * call a missing card an agreement. Asked where the expected job is none (and at the prize before it). `cardText` is "" when no card is
 * found or it cannot be read; a card found begins with its kicker, "Tournament status". PURE.
 */
export function statusCardThere(r: { cardText: string }, state: string): string[] {
  return /Tournament status/i.test(r.cardText) ? [] : [`${state}: the status card is not on Home (what was read: "${r.cardText.slice(0, 140)}")`];
}

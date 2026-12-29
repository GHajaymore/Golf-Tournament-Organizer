/**
 * THE ONE TABLE OF `one-answer.ts`: words to a job. Pure (no Playwright), so a unit test can read it too.
 *
 * COUPLING: it must hold every line the machine (`eventNext`) says in the cells of the state sweep. Held by
 * `src/lib/__tests__/one-answer-table-knows-the-lines.test.ts`: a line reworded there without this table fails that test, not the walk.
 */
export type JobKey = "resume" | "entries" | "strokes" | "settle" | "guests" | "lineup" | "draw" | "publish" | "day" | "wait" | "score" | "close" | "final" | "award" | "none";

/**
 * Most specific first. Every surface goes through this table and no other.
 *
 * A REFUSED FINISH IS STILL THE FINISH. While something holds Make results final, the track's Now line is the machine's refusal and not the
 * job's name, and the card draws the button with the same refusal under it. The refusal names the ROOM that puts it right ("on Score entry"),
 * which is its way out, so it is matched here, ahead of `score`: read by the room it names, one job reads as two (the cup, #1832).
 */
export const JOBS: Array<{ key: JobKey; re: RegExp }> = [
  // Play is suspended: the button above every screen, and the job's own line ("Play is suspended in Round 1. Resume play when ...").
  { key: "resume", re: /Resume play/i },
  { key: "final", re: /Make results final|results not released|waiting to be signed off|no result to complete|make the cut again/i },
  { key: "award", re: /Award prizes|Winners (&|and) money|\bprizes? to award\b/i },
  // A league held on a round with every match over (`heldRoundWords`): its one press closes it. Before "score", whose words it shares.
  { key: "close", re: /(all \d+ matches|the match is) finished\. .+ opens on /i },
  // A league held on a round by a match still out (`heldRoundWords`, `ACT_WORDS.openRoundScores`). Before the general "close": its sentence ends "or when you close Round 1".
  { key: "score", re: /Open (Round|Week|Session) \d+ scores|matches finished\. .+ opens (when|on) /i },
  { key: "close", re: /Close (Round|Week|Session) \d+|Close the round|\ball \d+ (cards|sides) in\b|every match is finished|is not closed yet/i }, // `ACT_WORDS.closeRound(label)`: the machine's own label, so a league reads Week, a cup Session
  { key: "score", re: /score entry|Enter scores|\d+ of \d+ (cards|sides) in|has no scores in yet/i },
  { key: "publish", re: /Publish to players|Launch/i },
  { key: "draw", re: /tee sheet|tee times|\bdraw\b/i },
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

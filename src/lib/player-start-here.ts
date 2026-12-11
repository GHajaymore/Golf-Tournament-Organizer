/**
 * "START HERE" ON THE PLAYER'S HELP (help audit 8 Dec 2026, fix 6; GPL slate item 5): the four jobs a player has on the
 * first tee, each pointing at the topic in `player-help.ts` that holds the how. The page prints the JOB (a name for what the
 * player wants to do) and nothing else: no topic text is retyped here, so the answer cannot drift from the help.
 * `player-start-here.test.ts` holds each topic id to a topic that exists.
 */
export interface StartJob {
  /** What the player is trying to do, in their words. */
  job: string;
  /** The `player-help.ts` topic that answers it. */
  topic: string;
}

export const START_JOBS: readonly StartJob[] = [
  { job: "Find your tee time", topic: "tee-time" },
  { job: "Open your card", topic: "card" },
  { job: "Enter a score", topic: "card" },
  { job: "See the board", topic: "board" },
];

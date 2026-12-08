/**
 * THE LAUNCH DIALOG'S THREE LISTS, ONE READER (R10b; Q2, the Tournament Director). NO DIRECTIVE: pure.
 *
 * It lives beside `launch-check.ts`, not in it, and that is measured: `tournament-status.ts` imports `launch-check.ts`, so a
 * value import of `locksFor` into `launch-check.ts` made a cycle that failed ten suites at load ("Cannot access
 * 'SETUP_ORDER' before initialization"). This file imports both and is imported by neither.
 *
 * Each list is built from the machine, never from a second opinion of it:
 *
 *   1. WHAT BECOMES FIXED asks `locksFor` twice, once as the tournament stands and once as it will stand live, and names the
 *      scopes that go from open to locked (`SCOPE_WORDS`). A scope the machine does not lock at launch (money; a casual
 *      round's) is not listed, and one it does is, so the list cannot drift. Rounds carries the Rounds banner's own lines
 *      (`ROUNDS_UNDER_WAY`): a round's format, tees and day stay open until it has scores.
 *   2. WHAT PLAYERS SEE is the board's visibility (`LEADERBOARD_VISIBILITY_LABEL`, which Launch does not change), the tee
 *      times (published, or "not published yet" where a tee sheet is the question at all), and the message line:
 *      `launchNow` sends none, and says so.
 *   3. NOT DONE YET is `launchRows(check.warnings)`, the one reader of the warnings, never a second filter of them.
 */
import { launchRows, type LaunchCheck } from "./launch-check";
import { LOCK_SCOPES, SCOPE_WORDS, locksFor, tournamentFamily, type Family, type LockFacts, type LockScope, type RoundFacts } from "./tournament-status";
import { ROUNDS_UNDER_WAY } from "./round-change";
import { LEADERBOARD_VISIBILITY_LABEL, type LeaderboardVisibility } from "../tournament-settings";

/** The three headings, once: the dialog draws them and the specs find each list by them. */
export const LAUNCH_LIST_HEADINGS = {
  fixed: "What becomes fixed",
  players: "What players see the moment you launch",
  open: "Not done yet, and not stopping you",
} as const;

/** What the launch dialog says about messages, because `launchNow` sends none (`launch-lists.test.ts` reads its body). */
export const LAUNCH_SENDS_NOTHING = "No message goes out when you launch.";

/** What the second list says when a tee sheet is the question and none has been shown to players (the TD's list 2, #1339). */
export const TEE_TIMES_NOT_PUBLISHED = "Tee times are not published yet.";

/** The facts, beyond the locks and the warnings, that the second list reads. */
export interface LaunchListSettings {
  /** `settings.leaderboardVisibility`: who can see the board. Launching does not change it. */
  leaderboardVisibility: LeaderboardVisibility;
  /** Some round's saved tee sheet has been shown to players (`RoundFacts.teeSheetPublished`). */
  teeSheetPublished: boolean;
  /**
   * Some round is one the field turns up for together, so a tee sheet is its question (`RoundFacts.teeSheetSaved` is not
   * null). A league whose players arrange their own matches has none, and is told nothing about tee times.
   */
  teeSheetAsked: boolean;
}

/** The two tee-time facts of the second list, read from the machine's rounds: the one way every caller asks them. */
export function teeTimesFactsOf(rounds: readonly Pick<RoundFacts, "teeSheetSaved" | "teeSheetPublished">[]): Pick<LaunchListSettings, "teeSheetPublished" | "teeSheetAsked"> {
  return { teeSheetPublished: rounds.some((r) => r.teeSheetPublished), teeSheetAsked: rounds.some((r) => r.teeSheetSaved !== null) };
}

/** One scope that becomes fixed at launch, as its banner will name it. */
export interface FixedAtLaunch {
  scope: LockScope;
  /** `SCOPE_WORDS`: "Details", "The field", "Flights". */
  label: string;
  /** What stays open under it, where the scope's own rule says so (Rounds); "" otherwise. */
  says: string;
}

/** One line of what players see the moment Launch is pressed. */
export interface PlayersSee {
  key: "board" | "teeTimes" | "message";
  text: string;
}

export interface LaunchLists {
  /** 1. What becomes fixed. */
  fixed: FixedAtLaunch[];
  /** 2. What players see the moment it is pressed. */
  players: PlayersSee[];
  /** 3. Not done yet, and not stopping you: `launchRows`. Null when nothing is open. */
  open: ReturnType<typeof launchRows> | null;
}

/**
 * THE SCOPES THE MACHINE LISTS AS LOCKED BY LAUNCH THAT THEIR OWN ASKERS READ AT COMPLETION ONLY, per family. A live league is
 * drawn every week, so its sides are asked completion-only (B115, B115b; `completionLockOf`, docs/claude/lock-scopes.md): the
 * blanket still says "locked" over them, the actions never refuse on it until the season is completed, and a dialog that
 * promised they become fixed at launch would be false. One row, so a family added later is one line.
 */
export const READ_AT_COMPLETION_ONLY: Readonly<Partial<Record<Family, readonly LockScope[]>>> = { league: ["sides"] };

export function launchListsOf(check: Pick<LaunchCheck, "warnings">, before: LockFacts, settings: LaunchListSettings): LaunchLists {
  const now = locksFor(before);
  const live = locksFor({ ...before, status: "live" });
  const later = READ_AT_COMPLETION_ONLY[tournamentFamily(before)] ?? [];
  const fixed = LOCK_SCOPES.filter((s) => live[s].locked && !now[s].locked && !later.includes(s)).map((scope) => ({
    scope,
    label: SCOPE_WORDS[scope],
    says: scope === "rounds" ? ROUNDS_UNDER_WAY.join(" ") : "",
  }));
  const players: PlayersSee[] = [
    {
      key: "board",
      text: `The leaderboard is seen by: ${LEADERBOARD_VISIBILITY_LABEL[settings.leaderboardVisibility]}. Launching does not change this.`,
    },
  ];
  if (settings.teeSheetPublished) players.push({ key: "teeTimes", text: "Tee times are published." });
  else if (settings.teeSheetAsked) players.push({ key: "teeTimes", text: TEE_TIMES_NOT_PUBLISHED });
  players.push({ key: "message", text: LAUNCH_SENDS_NOTHING });
  return { fixed, players, open: check.warnings.length > 0 ? launchRows(check.warnings) : null };
}

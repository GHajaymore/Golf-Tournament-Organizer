import type { ScreenKey } from "./console-merges";
import type { NextAction, TournamentStatus } from "./tournament-status";

/**
 * NO DIRECTIVE: pure, so the layout, the dashboard and the tests ask the same function.
 *
 * WHETHER THE SHELL DRAWS LAUNCH (R10b), the one answer. While Home is shown, Launch is pressed from the stepper's area on every
 * set-up screen and the dashboard's status card draws none; while it is not, the card draws it and the shell none. Both read
 * THIS, so a page holds exactly one (`launch-is-mounted-once.test.tsx`). Only the Organizer launches, only while setting up, and
 * never on a read-only archive; a casual round has no Launch at all (the machine gives it no next action).
 */
export function launchBelongsToShell(a: {
  shown: ReadonlySet<ScreenKey>;
  step: TournamentStatus["step"] | null;
  nextAction: Pick<NextAction, "kind"> | null;
  archived: boolean;
}): boolean {
  return a.shown.has("home") && a.step === "setting-up" && a.nextAction?.kind === "launch" && !a.archived;
}

/**
 * AND WHO IS OFFERED IT: only the Organizer. The stepper asks `launchBelongsToShell` (no role), so that while Home is shown it
 * offers NOBODY its own quiet "Launch tournament" link, an assistant included: an assistant is never offered Launch.
 */
export function launchInShell(a: {
  shown: ReadonlySet<ScreenKey>;
  viewRole: string;
  step: TournamentStatus["step"] | null;
  nextAction: Pick<NextAction, "kind"> | null;
  archived: boolean;
}): boolean {
  return a.viewRole === "admin" && launchBelongsToShell(a);
}


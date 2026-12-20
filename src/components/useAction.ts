"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { focusScopeLockBanner } from "./scope-lock-focus";
import { inWords } from "@/lib/press-in-words";

/**
 * Call a server action, keep the screen disabled while it runs, and say so if
 * it is refused.
 *
 * EIGHT COMPONENTS WROTE THIS, and the copies had drifted in three ways that
 * a person would notice:
 *
 *   component            clears error   refusal with no message   refreshes
 *   ContestsClient       inside         "Couldn't save that."     no
 *   HandicapSetup        before         "Couldn't save that."     YES
 *   MoneySetup           inside         "Couldn't save that."     no
 *   RoundTeamScoring     before         NOTHING AT ALL            no
 *   SeriesClient         before         NOTHING AT ALL            no
 *   SkinsPotClient       before         NOTHING AT ALL            no
 *   TeamsClient          before         NOTHING AT ALL            no
 *   ThirdPlaceControl    inside         "Couldn't do that."       no
 *
 * THE MIDDLE COLUMN IS THE ONE THAT MATTERS. Four of them wrote
 * `if (!res.ok && res.error) setError(res.error)`, so a refusal carrying no
 * message set nothing: the control does not work, the screen says nothing, and
 * the person clicks it again. Nothing reaches those four in that shape today —
 * every refusal they can receive carries text — but `error` is OPTIONAL in the
 * signature, so it is one new action away, and the failure is silent by
 * construction rather than by accident.
 *
 * So a refusal always says something here. "Couldn't save that." is the
 * majority wording; `ThirdPlaceControl`'s "Couldn't do that." goes with it,
 * because one wording is the point.
 *
 * CLEARED INSIDE THE TRANSITION, which is what three of the eight did. The
 * other five cleared before it, so the old message vanished on click and the
 * new one arrived a moment later — a blink that reads as the error having been
 * fixed and come back. Inside, React has both updates in one pass.
 *
 * `refresh` stays an option because it is a real difference rather than a
 * drift: `HandicapSetup` changes what the server will render next and the
 * others do not.
 */
/**
 * A PRESS REFUSED BY A SCOPED LOCK CATCHES THE SCREEN UP (state machine PR 5b;
 * the 5a engineer's idea). Every structural action returns `{ ok: false, error,
 * lock }` when its scope is locked (`refuseIfLocked`): the screen was drawn
 * before the lock — the tournament launched in another tab — so its controls
 * were live. The refusal is said like any other, and the screen is drawn again,
 * so the banner arrives and the controls shut rather than inviting a second
 * refused press. One place, so no component forgets: `run` below does it, and
 * a component with a body of its own wraps its result in `caughtUp`.
 */
export function useCaughtUp() {
  const router = useRouter();
  return <T extends { ok: boolean; lock?: unknown }>(res: T): T => {
    if (!res.ok && res.lock) {
      router.refresh();
      // And the press ends at the way out (state machine PR 9b, design §4f): the banner, with its button.
      focusScopeLockBanner();
    }
    return res;
  };
}

/**
 * A press's answer, in words beside it where the action threw (no signal, signed out, the event gone), rather than the app's error
 * page over everything the person had typed. The rule lives in `src/lib/press-in-words.ts`; `run` below goes through it.
 */
export { inWords };

export function useAction({ refresh = false }: { refresh?: boolean } = {}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  /** Which press the refusal answers, on a screen with more than one place to press; "" where the screen does not say. */
  const [at, setAt] = useState("");
  const router = useRouter();
  const caughtUp = useCaughtUp();

  /**
   * `after` runs only when the action succeeded — closing an editor, clearing
   * a field, posting a note. Four of the twelve copies had it, and every one
   * of them returned early on a refusal so it could not run. That is the
   * behaviour, not a detail: an editor that closes on a rejected save has
   * thrown away what the person typed.
   *
   * `where` names the place pressed (a form, a row, a foot), so the refusal can be drawn there: `refusedAt(where)`.
   */
  const run = (
    fn: () => Promise<{ ok: boolean; error?: string; lock?: unknown }>,
    after?: () => void,
    where = "",
  ) =>
    startTransition(async () => {
      setAt(where);
      setError("");
      const res = caughtUp(await inWords(fn));
      if (!res.ok) {
        setError(res.error ?? "Couldn't save that.");
        return;
      }
      after?.();
      if (refresh) router.refresh();
    });

  /** A refusal the screen finds for itself, said at the place pressed. */
  const refuse = (where: string, words: string) => {
    setAt(where);
    setError(words);
  };
  /** The words to draw at this place (`RefusalLine`), or "" when the refusal belongs to another press. */
  const refusedAt = (where: string) => (at === where ? error : "");

  /**
   * `setError` is returned because some screens report their own failures too,
   * and `startTransition` because a few actions do not fit `run`.
   *
   * `TeamsClient` (`autoDrawTeams`) and `TeamMatchesControl` (`generateTeamMatches`) are the cases: both can
   * come back `needsConfirm`, which is neither success nor refusal — it is the
   * server asking a question — so those two keep their own bodies. Each shares
   * this hook's transition rather than opening a second one, which is what
   * keeps `pending` meaning "this component is busy" instead of "one half of
   * it is".
   */
  return { pending, error, setError, run, refuse, refusedAt, startTransition };
}

/**
 * WHERE A SIGN-OUT LANDS, AND WHAT IT TELLS THE PERSON (B47 finding F1, 2026-12-05).
 *
 * Signing out forgets this person's phones' alerts, tried twice. When both tries
 * are refused the sign-out still completes (a person pressing it is never kept
 * signed in), and until now nobody was told that alerts might still reach a phone.
 * The answer must be honest about both halves: they ARE signed out, and alerts
 * could NOT be stopped on every phone.
 *
 * The session is gone by then, so the press cannot be answered on /account; the
 * person lands on `/signed-out`, which says it. Nothing personal travels in the
 * address: two fixed words.
 */

import { SIGNINS_CLOSED_NOTICE, type LaunchState } from "@/lib/go-live";

export type SignOutKind = "here" | "everywhere";

/** Where a finished sign-out goes: the front door when alerts were stopped, the notice when not. */
export function signedOutPath(alertsStopped: boolean, kind: SignOutKind): string {
  return alertsStopped ? "/" : `/signed-out?alerts=left&from=${kind}`;
}

/** What `/signed-out` says. Unknown or missing words say only that they are signed out. */
export function signedOutWords(alerts: unknown, from: unknown, launch: LaunchState): { title: string; body: string; hint: string | null } {
  const everywhere = from === "everywhere";
  const title = everywhere ? "You are signed out everywhere" : "You are signed out";
  if (alerts !== "left") {
    // Held, nobody but the owners can sign back in, so "whenever you like" would be untrue.
    const body = launch === "held" ? `${SIGNINS_CLOSED_NOTICE.lead} ${SIGNINS_CLOSED_NOTICE.body}` : "Sign back in whenever you like.";
    return { title, body, hint: null };
  }
  if (launch === "held") {
    // Held, only owners can sign in, so the live hint ("Sign in and turn alerts off") would send people to a door that is shut to them.
    return {
      title,
      body: "We could not stop alerts on every phone, so some of them may still reach one of yours.",
      hint: `${SIGNINS_CLOSED_NOTICE.lead} ${SIGNINS_CLOSED_NOTICE.body} To stop alerts on a phone, turn them off in that phone's settings.`,
    };
  }
  return {
    title,
    body: "We could not stop alerts on every phone, so some of them may still reach one of yours.",
    hint: "Sign in and turn alerts off on that phone, or sign out again to have us try once more.",
  };
}

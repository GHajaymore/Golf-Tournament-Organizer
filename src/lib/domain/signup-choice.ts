import { isOrgKind, type OrgKind } from "./org-profile";
import { safeNextPath } from "./safe-next";

/**
 * THE SIGN-UP QUESTION'S ANSWERS, AND WHAT "I PLAY" MEANS (19 Dec 2026).
 *
 * The question was "What are you organizing golf for?" with three answers, and
 * each of them made a club. A golfer who only wanted to play had to claim one,
 * and then landed on a form for creating a tournament.
 *
 * "I play, I don't run a club or league" is a fourth answer to the same
 * question. It is NOT an `OrgKind`: it describes a person and makes no club, so
 * it never reaches an `Organization` row. Nothing is kept about it afterwards,
 * so nobody is held to it: their first tournament makes a club, as it always did.
 */
export const SIGNUP_PLAYER = "player";

export type SignUpAnswer = OrgKind | typeof SIGNUP_PLAYER;

export const SIGNUP_PLAYER_WORDS = {
  label: "I play, I don't run a club or league",
  help: "Enter tournaments and keep your own scores. No club is made.",
} as const;

/** Asked on the server of whatever was sent: a `"use server"` export is a public endpoint. */
export function isSignUpAnswer(v: unknown): v is SignUpAnswer {
  return v === SIGNUP_PLAYER || (typeof v === "string" && isOrgKind(v));
}

/** The player app, and nothing that merely starts with the same letters (`/menu`). */
function inPlayerApp(next: string | null | undefined): boolean {
  const path = safeNextPath(next)?.split(/[?#]/)[0] ?? "";
  return path === "/me" || path.startsWith("/me/");
}

/**
 * Where a sign-up heads once the code is typed back. A player goes to the player
 * app (or the screen of it they were sent a link to); anybody else, and anybody
 * whose answer is not known, goes where they were already heading.
 */
export function nextAfterSignUp(answer: string | null | undefined, next: string | null | undefined): string | null {
  if (answer !== SIGNUP_PLAYER) return next ?? null;
  return inPlayerApp(next) ? (next as string) : "/me";
}

/**
 * `/choose`, for somebody who is in no tournament and runs no club, and is on
 * their way to the player app: their Events, instead of the form for creating a
 * tournament. Null means `/choose` itself is the answer.
 *
 * Null too when they asked to stay (`?stay=1`), and when `/choose` has something
 * to tell them: the tournament they had open has gone.
 *
 * `/me/events` is the one player screen that needs no tournament and never sends
 * anybody back here, so this cannot go round in a circle.
 */
export function playerLanding(f: {
  next: string | null | undefined;
  tournaments: number;
  runsAClub: boolean;
  stay: boolean;
  somethingToTell: boolean;
}): string | null {
  if (f.tournaments > 0 || f.runsAClub || f.stay || f.somethingToTell) return null;
  return inPlayerApp(f.next) ? "/me/events" : null;
}

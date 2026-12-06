import { isFinished } from "./lifecycle-state";
import type { PlanKey } from "@/lib/plans";

/**
 * "KNOW ANOTHER CLUB?" (Ajay, 2026-12-06): one calm card, once, after an event is completed.
 *
 * The code is for people who do not use TourneyHQ yet, so the one moment an organizer is asked to pass it
 * on is when their own event has just finished well. It is never shown on a player or public screen, never
 * on an Albatross (white label) club, and once the person presses Dismiss it NEVER comes back, on any event
 * or any device: the dismissal is a column on the PERSON (`User.knowAnotherClubDismissedAt`).
 *
 * "Completed" is `isFinished(status)`, the lifecycle's one answer; nothing here re-derives it.
 */
export interface KnowAnotherClubFacts {
  /** The event's `status`. */
  status: string;
  /** The club's plan key (`Subscription.plan`, or the default). Required: the card hides on Albatross. */
  plan: PlanKey;
  /** Staff of this event (admin or assistant). A player or a guest never sees it. */
  isStaff: boolean;
  /** `User.knowAnotherClubDismissedAt`, null when never dismissed. */
  dismissedAt: Date | null;
}

/** Albatross is the white-label plan: the club's own identity stands alone, with nothing of ours to pass on. */
export const NO_CARD_ON_PLAN: PlanKey = "enterprise";

export function showsKnowAnotherClub(f: KnowAnotherClubFacts): boolean {
  if (!f.isStaff) return false;
  if (f.plan === NO_CARD_ON_PLAN) return false;
  if (f.dismissedAt) return false;
  return isFinished(f.status);
}

/** The words (drafts for the UX Writer). Calm; never pushy. */
export const KNOW_ANOTHER_CLUB_WORDS = {
  title: "Know another club?",
  body: "Show them this code.",
  dismiss: "Dismiss",
} as const;

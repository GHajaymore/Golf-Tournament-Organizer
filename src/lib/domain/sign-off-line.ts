/**
 * THE "SIGNED OFF BY" LINE ON A MATCH CARD, BETWEEN AN ANSWER AND THE REFRESHED PAGE (B182, 2026-12-05).
 *
 * Score entry draws who signed a result off from the page it was served (`confirmedBy`), and
 * everything else Reopen changes from its own state when the answer comes back. Measured on a
 * phone (run 46939593607): Reopen's answer painted "Pending confirmation" and "Saved" at once,
 * while the card went on saying "Signed off by …" for ~300 ms until the revalidated page landed.
 * Then the line went, the card shrank 30 px, and the Clear button the organizer was reaching for
 * moved out from under the finger.
 *
 * So Reopen's answer TAKES BACK the line in the same update as its "Saved" (one render), and the
 * screen remembers which name it took back. Remembered by NAME, not as a flag: once the refreshed
 * page no longer serves that name the memory is dropped (`settleTakenBack`), so a later sign-off —
 * even by the same person — is shown as soon as the page carrying it lands.
 */

/** Match id → the name its "Signed off by" line was showing when Reopen's answer arrived. */
export type SignOffsTakenBack = Readonly<Record<string, string>>;

export const NONE_TAKEN_BACK: SignOffsTakenBack = {};

/**
 * The name the card's "Signed off by" line shows, or "" for no line.
 *
 * `served` is the page's `confirmedBy`; `takenBack` is what Reopen took back for this match, if
 * anything. A line is hidden only while the page still serves the very name that was taken back.
 */
export function signedOffBy(
  served: string | undefined | null,
  takenBack: string | undefined,
  givenNow?: string | undefined,
): string {
  // Confirm's own answer names the signer before the page does (the mirror of Reopen).
  if (givenNow) return givenNow;
  if (!served) return "";
  return takenBack === served ? "" : served;
}

/** Match id → the name Confirm's answer said signed it off, before the refreshed page could. */
export type SignOffsGiven = Readonly<Record<string, string>>;

export const NONE_GIVEN: SignOffsGiven = {};

/**
 * Confirm's answer has arrived and the result IS confirmed: the signer's name goes onto the card
 * in the same synchronous block as the status and the "Saved" (one render), the mirror of
 * `takeBackSignOff`. Without it the line arrived ~300 ms after "Saved", when the revalidated page
 * landed. A result still waiting on other signatures names nobody (`name` empty: nothing given).
 */
export function giveSignOff(prev: SignOffsGiven, matchId: string, name: string | undefined | null): SignOffsGiven {
  if (!name) return prev;
  return { ...prev, [matchId]: name };
}

/** Reopen (or anything that undoes the sign-off) takes what Confirm gave back as well. */
export function forgetGiven(prev: SignOffsGiven, matchIds: readonly string[]): SignOffsGiven {
  if (!matchIds.some((id) => id in prev)) return prev;
  const next: Record<string, string> = { ...prev };
  for (const id of matchIds) delete next[id];
  return next;
}

/** The served page now carries a signer for the match: it has caught up, so the memory is dropped. */
export function settleGiven(
  prev: SignOffsGiven,
  served: readonly { id: string; confirmedBy?: string | null }[],
): SignOffsGiven {
  const ids = Object.keys(prev);
  if (ids.length === 0) return prev;
  const byId = new Map(served.map((m) => [m.id, m.confirmedBy ?? ""]));
  const caughtUp = ids.filter((id) => byId.get(id));
  return caughtUp.length === 0 ? prev : forgetGiven(prev, caughtUp);
}

/**
 * Reopen's answer has arrived: the sign-off the card was showing goes with it. Called in the same
 * synchronous block as the status and the "Saved", so React draws all three in one render.
 */
export function takeBackSignOff(
  prev: SignOffsTakenBack,
  matchId: string,
  served: string | undefined | null,
): SignOffsTakenBack {
  if (!served) return prev;
  return { ...prev, [matchId]: served };
}

/**
 * A result has been signed off again on this screen (Confirm, or Approve shown): whatever was
 * taken back for these matches no longer applies, so the line the next page serves is shown.
 */
export function forgetTakenBack(prev: SignOffsTakenBack, matchIds: readonly string[]): SignOffsTakenBack {
  if (!matchIds.some((id) => id in prev)) return prev;
  const next: Record<string, string> = { ...prev };
  for (const id of matchIds) delete next[id];
  return next;
}

/**
 * The page has been served again. A match whose page no longer carries the name that was taken
 * back has caught up (the refresh landed, or somebody else signed it off since): forget it.
 * Returns `prev` itself when nothing changed, so a state update with it is a no-op.
 */
export function settleTakenBack(
  prev: SignOffsTakenBack,
  served: readonly { id: string; confirmedBy?: string | null }[],
): SignOffsTakenBack {
  const ids = Object.keys(prev);
  if (ids.length === 0) return prev;
  const byId = new Map(served.map((m) => [m.id, m.confirmedBy ?? ""]));
  const caughtUp = ids.filter((id) => byId.get(id) !== prev[id]);
  return caughtUp.length === 0 ? prev : forgetTakenBack(prev, caughtUp);
}

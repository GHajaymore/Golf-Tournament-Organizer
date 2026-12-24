import { describe, it, expect } from "vitest";
import * as pending from "../pending-card";

/**
 * P2, THE PHONE'S HALF OF "A SCORE THAT REACHES A ROUND THE SWEEP ALREADY DELETED" (the Golf Product Lead's ruling,
 * 22 Dec 2026, question 3). HARD CASE WRITTEN BEFORE THE CURE: expected RED on main (ba8eab5c9).
 *
 * The club does not bring the round back and keeps nothing; the PHONE keeps the score, shown, until the person
 * presses Done, and the answer is final: no retry, no "Saved", no general error. So once the server has answered
 * "this round was deleted", the entry the card queue holds must stop retrying and stop the card's clock, and its
 * holes stay for the screen until Done.
 *
 * Kept in its own file beside `pending-card.test.ts` (three open pull requests edit that one). Read through the
 * module's namespace so this file compiles before the cure names anything:
 *   - the score pad's words are exported from `pending-card` (found by VALUE, whatever the cure calls them);
 *   - `gone` is this row's name for the state "the server said the round was deleted"; the cure may name it
 *     otherwise and rename it here in the same change, never drop the two checks.
 * The browser half (the words on the pad, the score still shown after a reload, no second request, Done clears it)
 * is `e2e/a-casual-round-scored-late-keeps-its-day.spec.ts`; the server half is R4 in
 * `a-casual-round-is-kept-while-it-is-scored.audit.test.ts`.
 */

const HEADING = "This round was deleted.";
const LINE =
  "Nobody had scored on it for a day, so it was removed before this score arrived. Nothing was saved. Your scores stay on this phone until you press Done.";

type RetryInput = Parameters<typeof pending.shouldRetry>[0];
type PollInput = Parameters<typeof pending.shouldPoll>[0];

describe("P2: a 'round deleted' answer ends the entry's retries and keeps its holes (expected red on main)", () => {
  it("the score pad's heading and line are the card queue's own words, each said once", () => {
    const said = Object.values(pending).filter((v): v is string => typeof v === "string");
    expect(said.filter((s) => s === HEADING), `"${HEADING}" is not one of pending-card's words`).toHaveLength(1);
    expect(said.filter((s) => s === LINE), "the pad's line for a deleted round is not one of pending-card's words").toHaveLength(1);
  });

  it("an entry answered 'round deleted' is never sent again, however long it waits with signal", () => {
    const waiting = { queued: true, sending: false, online: true, sinceLastAttemptMs: pending.RETRY_EVERY_MS * 40 };
    // CONTROL: the same entry, not answered so, is retried — so the row below is about the answer and nothing else.
    expect(pending.shouldRetry(waiting), "CONTROL: a queued entry with signal is not retried at all").toBe(true);
    expect(pending.shouldRetry({ ...waiting, gone: true } as RetryInput), "a score for a deleted round is sent again and again").toBe(false);
  });

  it("and the card's clock stops: nothing on it can change by waiting", () => {
    expect(pending.shouldPoll({ queued: true }), "CONTROL: a queued card runs no clock").toBe(true);
    expect(pending.shouldPoll({ queued: true, gone: true } as PollInput), "a card the club has said is deleted keeps its clock running").toBe(false);
  });

  it("its holes stay on the card, never called Sent, until Done", () => {
    // The phone holds 4 and 5; the club holds nothing (the round is gone). Nothing the server said makes them Sent.
    const holes = pending.holeSyncs({ onPhone: [4, 5, null], onServer: null, refused: true, stopped: false, holes: 3 });
    expect(holes, "a hole the club never took is called Sent").toEqual(["refused", "refused", "none"]);
    expect(pending.unsentHoles(holes), "the holes on the phone are not counted as kept there").toBe(2);
  });
});

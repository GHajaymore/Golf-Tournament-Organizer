import { describe, it, expect } from "vitest";
import { readSource } from "../../__tests__/source";
import {
  cardRevision,
  combineHoleSyncs,
  HOLE_SYNC_WORDS,
  holeSyncs,
  isLongWait,
  LONG_WAIT_HOLES,
  LONG_WAIT_MS,
  refusalWords,
  serverHoldsAfter,
  unsentHoles,
  type HoleSync,
  keptCardChanged,
  keptCardsLine,
  matchIsSettledAtClub,
  RECOVERED_MATCH_SETTLED,
  RECOVERED_MATCH_SUPERSEDED,
  recordUnknownCard,
  noSignal,
  SYNC_WORDS,
  type SyncStatus,
  mayStartSend,
  SEND_PATIENCE_MS,
  NO_CARD_REVISION,
  NAG_AFTER_MS,
  overwritesUnseen,
  overwritesUnseenFromAll,
  recoveredMatchCard,
  unanchoredMatchSave,
  pendingKey,
  pendingKeyPrefix,
  playersKeptOn,
  RETRY_EVERY_MS,
  shouldPoll,
  shouldRetry,
  staleAgainst,
  syncStatus,
  type PendingState,
} from "../pending-card";

/**
 * What a scorer is told about holes that have not reached the server.
 *
 * Every case is the same person: someone standing on a tee, in patchy signal,
 * deciding whether it is safe to put the phone away and play their shot. Get
 * the wording wrong in one direction and they stand there waving it about; get
 * it wrong in the other and they walk off believing holes are safe that are
 * only on a device.
 */

const base: PendingState = {
  queued: false,
  sending: false,
  online: true,
  waitingMs: 0,
  refused: false,
  held: false,
  holding: false,
};
const at = (over: Partial<PendingState>) => syncStatus({ ...base, ...over });

describe("what the scorer is told", () => {
  it("says sent, and means it, when nothing is waiting", () => {
    // "Sent", the same word each hole uses (`HOLE_SYNC_WORDS`) — one state, one word.
    const s = at({});
    expect(s.label).toBe("Sent");
    expect(s.label).toBe(HOLE_SYNC_WORDS.sent);
    expect(s.safeToLeave).toBe(true);
  });

  it("does not call an offline queue a failure", () => {
    /**
     * THE CASE THIS FILE EXISTS FOR. Nothing has failed — the holes are on the
     * phone and will go when signal returns. "Failed" would send a scorer
     * hunting for a bar of signal instead of playing golf.
     */
    const s = at({ queued: true, online: false });
    expect(s.tone).toBe("queued");
    expect(s.label).toMatch(/no signal/i);
    expect(s.label).toMatch(/saved on this phone/i);
  });

  it("tells them it is safe to walk away while offline", () => {
    // The single most important bit on the screen. Their holes are somewhere
    // other than volatile memory, so they can pocket the phone and play.
    expect(at({ queued: true, online: false }).safeToLeave).toBe(true);
  });

  it("does NOT say it is safe while a request is still in flight", () => {
    expect(at({ queued: true, sending: true }).safeToLeave).toBe(false);
  });

  it("stops being reassuring once online and stuck", () => {
    // Online, not sending, still waiting: the problem is not the golf course.
    // A spinner forever is worse than saying so.
    const s = at({ queued: true, waitingMs: NAG_AFTER_MS });
    expect(s.tone).toBe("warn");
    expect(s.label).toMatch(/still trying/i);
    // Still safe to leave — the holes are kept.
    expect(s.safeToLeave).toBe(true);
  });

  it("is patient before then, because a slow send is normal", () => {
    expect(at({ queued: true, waitingMs: NAG_AFTER_MS - 1 }).tone).toBe("working");
  });

  it("treats a refusal as a different thing from an outage", () => {
    /**
     * The server understood and said no — a locked card, a closed round.
     * Retrying cannot fix that, so the wording must not promise it will, and
     * it must not tell them to walk away.
     */
    const s = at({ queued: true, refused: true });
    expect(s.tone).toBe("warn");
    expect(s.label).toMatch(/committee/i);
    expect(s.safeToLeave).toBe(false);
    expect(s.label).not.toMatch(/no signal|will send/i);
  });

  it("reports a refusal even while offline, because it is not about the signal", () => {
    expect(at({ queued: true, refused: true, online: false }).tone).toBe("warn");
  });

  /**
   * A tournament that takes the whole card at the end.
   *
   * The player is nine holes into a `scoreEntryWindow: "after"` round. Their
   * holes are on the phone and there is nothing to send yet — by design, not by
   * failure. Every other branch here describes something going wrong, and this
   * one describes the arrangement working.
   */
  it("does not call a card it is holding on purpose a failure", () => {
    const s = at({ queued: true, holding: true });
    expect(s.tone).toBe("queued");
    expect(s.label).not.toMatch(/wouldn't save|committee|still trying/i);
    expect(s.label).toMatch(/whole card/i);
  });

  it("tells them it is safe to walk away, because the holes are on the phone", () => {
    // The one line that matters most on this screen, and the reason the old
    // behaviour was worse than cosmetic: the refusal branch says
    // safeToLeave: false, so from the first hole of the round a player was
    // being told their card was not safe to leave. A warning that is always on
    // is one nobody reads — including on the round where it is true.
    expect(at({ queued: true, holding: true }).safeToLeave).toBe(true);
  });

  it("still lets a real conflict and a real refusal speak over it", () => {
    // Both need a person; being mid-round does not make either wait. A held
    // card is somebody else's edit, and a refusal after the card was completed
    // and sent is a locked card or a closed round.
    expect(at({ queued: true, holding: true, held: true }).label).toMatch(/choose which to keep/i);
    expect(at({ queued: true, holding: true, refused: true }).label).toMatch(/committee/i);
  });

  it("does not say 'no signal' to somebody whose card was never going to send", () => {
    // Offline is irrelevant while nothing is being attempted, and "will send
    // when it returns" would be a promise the signal cannot keep.
    const s = at({ queued: true, holding: true, online: false });
    expect(s.label).not.toMatch(/no signal/i);
    expect(s.safeToLeave).toBe(true);
  });
});

describe("when to try again", () => {
  const r = (over: Partial<Parameters<typeof shouldRetry>[0]>) =>
    shouldRetry({ queued: true, sending: false, online: true, sinceLastAttemptMs: RETRY_EVERY_MS, ...over });

  it("retries once the interval has passed", () => {
    expect(r({})).toBe(true);
  });

  it("never retries while offline", () => {
    // An offline attempt fails instantly and costs battery for nothing. The
    // `online` event wakes this up; a timer grinding away in a pocket does not.
    expect(r({ online: false })).toBe(false);
  });

  it("never doubles up on a request already in flight", () => {
    expect(r({ sending: true })).toBe(false);
  });

  it("never retries a card that is being held until it is whole", () => {
    // The server refuses a part-filled card in this mode, deliberately and
    // every time. Retrying is fifteen seconds of nothing, repeated for the
    // length of a round — and each failure re-arms the warning on screen.
    expect(r({ holding: true })).toBe(false);
    // And the moment the card is complete, the hold lifts and the same queued
    // card goes. Nothing else has to change for it to send.
    expect(r({ holding: false })).toBe(true);
  });

  it("does nothing when there is nothing queued", () => {
    expect(r({ queued: false })).toBe(false);
  });

  it("waits out the interval rather than hammering", () => {
    expect(r({ sinceLastAttemptMs: RETRY_EVERY_MS - 1 })).toBe(false);
  });
});

describe("noticing that a replay would overwrite somebody", () => {
  it("is not stale when nobody else has touched the card", () => {
    expect(staleAgainst("rev-1", "rev-1")).toBe(false);
  });

  it("is stale when the server has moved on", () => {
    // A card typed twenty minutes ago is written WHOLE, so replaying it
    // replaces an organizer's correction made in the meantime. This only
    // detects that — resolving it is a human's job, not a silent winner.
    expect(staleAgainst("rev-1", "rev-2")).toBe(true);
  });

  it("says nothing when either side is unknown", () => {
    // A missing revision is not evidence of a conflict, and treating it as one
    // would put a scary prompt in front of every scorer on a fresh card.
    expect(staleAgainst("", "rev-2")).toBe(false);
    expect(staleAgainst("rev-1", "")).toBe(false);
  });
});

describe("the one conflict rule for a card written whole (overwritesUnseen)", () => {
  // A match's tap card, hashed like a stroke card.
  const blanks = cardRevision([null, null, null]);
  const holeOne = cardRevision(["A", null, null]);
  const fiveAndFour = cardRevision(["A", "A", null]);

  it("refuses a write started from an older card than the one stored", () => {
    // G571-4: the hole-1 save replayed after the committee's 5&4 was signed off.
    expect(overwritesUnseen(blanks, fiveAndFour, holeOne)).toBe(true);
  });

  it("takes a write started from the card stored", () => {
    expect(overwritesUnseen(holeOne, holeOne, fiveAndFour)).toBe(false);
  });

  it("takes the same card sent twice: it overwrites nothing", () => {
    expect(overwritesUnseen(blanks, holeOne, holeOne)).toBe(false);
  });

  it("no starting card is the old unconditional write", () => {
    expect(overwritesUnseen(undefined, fiveAndFour, holeOne)).toBe(false);
    expect(overwritesUnseen("", fiveAndFour, holeOne)).toBe(false);
  });

  it("a hole result and a stroke never hash alike", () => {
    expect(cardRevision(["A"])).not.toBe(cardRevision([1]));
  });

  it("asked of several starting cards: taken when ANY of them is the card stored", () => {
    // A save with no signal (hole one never stored), then a tap: the list names both.
    expect(overwritesUnseenFromAll([blanks, holeOne], blanks, fiveAndFour)).toBe(false);
    expect(overwritesUnseenFromAll([blanks, holeOne], holeOne, fiveAndFour)).toBe(false);
  });

  it("asked of several starting cards: refused when NONE of them is (the G571-4 replay)", () => {
    expect(overwritesUnseenFromAll([blanks, holeOne], fiveAndFour, cardRevision(["A", "B", null]))).toBe(true);
    // ... and the same card twice is still not a conflict.
    expect(overwritesUnseenFromAll([blanks], holeOne, holeOne)).toBe(false);
    // An empty list names no starting point: the unconditional write, as no list at all.
    expect(overwritesUnseenFromAll([], fiveAndFour, holeOne)).toBe(false);
  });
});

describe("a match save that names no starting card (unanchoredMatchSave)", () => {
  const holeOne = cardRevision(["A", null, null]);
  const fiveAndFour = cardRevision(["A", "A", null]);

  it("may not change a signed-off result — the tap card's hole-1 save sent again after the committee confirmed 5&4", () => {
    expect(unanchoredMatchSave("confirmed", fiveAndFour, holeOne)).toBe("refuse");
  });

  it("the same card over a signed-off result is taken without a write, so the sign-off stands", () => {
    expect(unanchoredMatchSave("confirmed", fiveAndFour, fiveAndFour)).toBe("same");
  });

  it("over a result not signed off it is the old write — a scorer tapping on, a pending or disputed match", () => {
    for (const status of ["pending", "disputed", ""]) {
      expect(unanchoredMatchSave(status, holeOne, fiveAndFour), status).toBe("write");
      expect(unanchoredMatchSave(status, holeOne, holeOne), status).toBe("write");
    }
  });
});

describe("a tap card left on the phone, met again when the card is drawn (recoveredMatchCard)", () => {
  const n = null;

  it("is forgotten when the server already holds every hole of it — its save landed and the answer was lost", () => {
    expect(recoveredMatchCard(["A", n, n], ["A", n, n], 3)).toBe("drop");
  });

  it("is forgotten when the server has moved on and holds all of it and more — the committee's 5&4 over the phone's hole 1", () => {
    expect(recoveredMatchCard(["A", n, n, n, n], ["A", "A", "A", "A", "A"], 5)).toBe("drop");
  });

  it("is sent when it only adds holes the server has not got — holes kept with no signal", () => {
    expect(recoveredMatchCard(["A", "B", "H"], [n, n, n], 3)).toBe("send");
    expect(recoveredMatchCard(["A", "B", "H"], ["A", n, n], 3)).toBe("send");
  });

  it("is a conflict when it adds holes AND would change one the server has", () => {
    expect(recoveredMatchCard(["A", "A", n], ["B", n, n], 3)).toBe("conflict");
    expect(recoveredMatchCard(["A", "A", n], [n, n, "H"], 3)).toBe("conflict");
  });

  it("a hole cleared on the phone and never sent is the server's: the copy is forgotten", () => {
    expect(recoveredMatchCard([n, n, n], ["A", n, n], 3)).toBe("drop");
  });

  it("reads the round's holes only, and a short copy as blanks", () => {
    expect(recoveredMatchCard(["A"], ["A", n, n], 3)).toBe("drop");
    expect(recoveredMatchCard(["A", n, n, "B"], ["A", n, n], 3)).toBe("drop");
  });
});

describe("where a pending card is kept", () => {
  it("is one key per card, not per player", () => {
    // A phone can hold Saturday's card and Sunday's. Keying on the player
    // alone would let one overwrite the other the moment both were unsent.
    expect(pendingKey("sat", "p1")).not.toBe(pendingKey("sun", "p1"));
    expect(pendingKey("sat", "p1")).not.toBe(pendingKey("sat", "p2"));
  });

  it("is stable, because it is read back on the next load", () => {
    expect(pendingKey("s", "p")).toBe(pendingKey("s", "p"));
  });
});

describe("a card's revision, derived from what is on it", () => {
  it("is the same for the same card", () => {
    expect(cardRevision([4, 5, null])).toBe(cardRevision([4, 5, null]));
  });

  it("changes when any hole changes", () => {
    expect(cardRevision([4, 5, null])).not.toBe(cardRevision([4, 6, null]));
    expect(cardRevision([4, 5, null])).not.toBe(cardRevision([4, 5, 3]));
  });

  it("distinguishes a hole not played from a hole played in zero", () => {
    // They are different claims, and a scorecard that cannot tell them apart
    // is one that can silently turn a no-return into a score.
    expect(cardRevision([null])).not.toBe(cardRevision([0]));
  });

  it("distinguishes the same numbers on different holes", () => {
    expect(cardRevision([4, 5])).not.toBe(cardRevision([5, 4]));
  });

  it("treats a missing card as an empty one rather than throwing", () => {
    expect(() => cardRevision(undefined as unknown as number[])).not.toThrow();
    expect(cardRevision(undefined as unknown as number[])).toBe(cardRevision([]));
  });

  it("does not report a conflict when the same scores are saved twice", () => {
    /**
     * WHY THIS IS CONTENT AND NOT A CLOCK. A retry that already succeeded, or
     * two people typing the same number, produces no disagreement to put in
     * front of anybody — but a timestamp would call it a conflict and make
     * somebody choose between two identical cards.
     */
    const before = cardRevision([4, 5, 3]);
    const afterRewrite = cardRevision([4, 5, 3]);
    expect(staleAgainst(before, afterRewrite)).toBe(false);
  });

  it("reports a conflict when somebody else changed a hole", () => {
    const mine = cardRevision([4, 5, 3]);
    const theirs = cardRevision([4, 7, 3]);
    expect(staleAgainst(mine, theirs)).toBe(true);
  });
});

/**
 * A card the server answered and did not take.
 *
 * The third outcome. `send` could resolve or throw, so a conflict — where the
 * server is reached and deliberately refuses the write — resolved, and the
 * queue read that as success: it deleted the device copy, set `queued` false so
 * nothing would ever retry, and showed "Saved" while the chooser was still on
 * screen. The scorer's holes were then in React state and nowhere else, and
 * locking the phone lost them for good.
 */
describe("a card held back by a conflict", () => {
  const held = (over: Partial<PendingState> = {}) =>
    syncStatus({ ...base, queued: true, held: true, ...over });

  it("never reads as saved", () => {
    expect(held().label).not.toMatch(/^Saved/i);
    expect(held().tone).not.toBe("idle");
  });

  it("says it is not safe to walk away", () => {
    // The single thing the status line exists to answer. Getting it wrong here
    // is what puts the phone in a pocket.
    expect(held().safeToLeave).toBe(false);
  });

  it("says the holes are still on the phone", () => {
    expect(held().label).toMatch(/on this phone/i);
  });

  it("outranks every other state, including a clean queue", () => {
    // It is checked first because each of these would otherwise describe the
    // card as fine, or as merely slow.
    expect(held({ queued: false }).safeToLeave).toBe(false);
    expect(held({ online: false }).safeToLeave).toBe(false);
    expect(held({ sending: true }).safeToLeave).toBe(false);
    expect(held({ waitingMs: NAG_AFTER_MS * 2 }).safeToLeave).toBe(false);
  });

  it("is not the same thing as a refusal", () => {
    // `refused` is the server saying no for a reason nobody on this screen can
    // act on — a locked card, a closed round. A conflict has an answer, and it
    // is a person's to give.
    const refused = syncStatus({ ...base, queued: true, refused: true });
    expect(held().label).not.toBe(refused.label);
  });
});

describe("retrying a held card", () => {
  const args = {
    queued: true,
    sending: false,
    online: true,
    sinceLastAttemptMs: RETRY_EVERY_MS * 4,
  };

  it("does not happen — the same write would conflict again", () => {
    expect(shouldRetry({ ...args, held: true })).toBe(false);
  });

  it("still happens for an ordinary queued card", () => {
    expect(shouldRetry({ ...args, held: false })).toBe(true);
    expect(shouldRetry(args)).toBe(true);
  });
});

describe("whether the screen's clock is worth running", () => {
  /**
   * THE TIMER RAN EVERY FIVE SECONDS FOR THE LIFE OF THE PAGE.
   *
   * It does two jobs — retry a send, and re-render so the label ages — and in
   * the states a card SITS in, neither applies. `shouldRetry` already refuses
   * `held`, `holding` and `!queued`; and `syncStatus` reads the clock in
   * exactly one branch, so everywhere else a tick produces the identical
   * string at the cost of re-rendering the whole scoring screen.
   *
   * The visible cost is the card chooser. It is on screen asking a person
   * which card to keep, and the subtree holding it was re-rendering under
   * their finger. CLAUDE.md records `offline.spec.ts:245` as intermittent on
   * all three viewports, with the signature "element is not stable … element
   * was detached from the DOM, retrying", and says the thing to look for is
   * what re-renders the chooser after it opens rather than where the nav sits.
   */
  it("does not run while a conflict waits on a person", () => {
    expect(shouldPoll({ queued: true, held: true })).toBe(false);
  });

  it("does not run through a whole-card round", () => {
    /**
     * `shouldRetry`'s own note on `holding` says the timer must not "fire every
     * fifteen seconds for the length of a round". That was true of the retry
     * and not of the re-render, which is the half a phone in a pocket pays for.
     */
    expect(shouldPoll({ queued: true, holding: true })).toBe(false);
  });

  it("does not run when there is nothing outstanding", () => {
    // The commonest state of all: everything saved, the label a constant
    // "Saved", and a timer waking the page up for ever to say so again.
    expect(shouldPoll({ queued: false })).toBe(false);
  });

  it("DOES run for an ordinary queued card", () => {
    /**
     * The half that must not be lost. This is the one state where the label
     * genuinely ages — `waitingMs >= NAG_AFTER_MS` turns "Saving…" into "Still
     * trying to send your holes" — and where a retry is due. Stopping the
     * timer here would leave a spinner up for ever.
     */
    expect(shouldPoll({ queued: true })).toBe(true);
    expect(shouldPoll({ queued: true, held: false, holding: false })).toBe(true);
  });

  it("agrees with the label it exists to age", () => {
    /**
     * Measured against `syncStatus` rather than asserted twice. For each state
     * this refuses to poll, the label must be the SAME before and after the nag
     * threshold — which is the property that makes the tick pointless there. If
     * a future label starts reading the clock in one of these states this goes
     * red, which is exactly when the timer would be needed again.
     */
    const base: PendingState = {
      queued: true,
      sending: false,
      online: true,
      waitingMs: 0,
      refused: false,
      held: false,
      holding: false,
    };
    for (const state of [
      { ...base, held: true },
      { ...base, holding: true },
      { ...base, queued: false },
    ]) {
      expect(shouldPoll(state), "polls a state this loop assumes it skips").toBe(false);
      const young = syncStatus({ ...state, waitingMs: 0 });
      const old = syncStatus({ ...state, waitingMs: NAG_AFTER_MS * 3 });
      expect(old, `the label ages in a state the timer no longer runs in`).toEqual(young);
    }

    // And the control: the state it DOES poll is the state where the label
    // changes, or none of the above means anything.
    expect(shouldPoll(base)).toBe(true);
    expect(syncStatus({ ...base, waitingMs: NAG_AFTER_MS * 3 })).not.toEqual(
      syncStatus({ ...base, waitingMs: 0 }),
    );
  });
});

/**
 * A CARD KEPT FOR A PLAYING PARTNER IS SENT WHEN IT HAS CHANGED — NOT WHEN IT
 * IS OPENED (2026-10-11).
 *
 * The Group view keeps each partner's card on the phone and sends it when it
 * differs from "the server's". It measured that against the revision the
 * server gave — and for a partner with no card yet the server says
 * `NO_CARD_REVISION`, the revision of nothing, which by design matches no card
 * of any length. The phone holds eighteen blanks. They never matched, so
 * opening the Group view sent a blank card for every partner who had not
 * started: a card row nobody entered, under the marker's name, on a round the
 * partner had not played a hole of.
 *
 * Found by the control crawl as a member: on the league's card screen, choosing
 * "Group" — a view — was followed by a save.
 *
 * What a kept card is measured against is what THIS PHONE last knew it to be.
 */
describe("a card kept for a partner", () => {
  const blank = (holes: number) => new Array<number | null>(holes).fill(null);

  it("is not sent for a partner with no card, just for being opened", () => {
    for (const holes of [9, 18]) {
      const asLoaded = blank(holes);
      expect(keptCardChanged(asLoaded, cardRevision(asLoaded)), `${holes} holes`).toBe(false);
    }
  });

  it("CONTROL: measured against the server's 'no card', the same blank card looks changed — the defect", () => {
    // Why the comparison had to move, pinned so nobody moves it back.
    expect(keptCardChanged(blank(18), NO_CARD_REVISION)).toBe(true);
  });

  it("is sent once a score is on it", () => {
    const asLoaded = blank(18);
    const afterOneHole = [5, ...blank(17)];
    expect(keptCardChanged(afterOneHole, cardRevision(asLoaded))).toBe(true);
  });

  it("is not sent again once what was sent is what is held", () => {
    const sent = [5, 4, ...blank(16)];
    expect(keptCardChanged(sent, cardRevision(sent))).toBe(false);
  });

  it("is sent when a score is taken back off it", () => {
    // Clearing a hole is a change too, and the partner's card must lose it.
    const had = [5, ...blank(17)];
    expect(keptCardChanged(blank(18), cardRevision(had))).toBe(true);
  });

  it("is not sent when there is no card in hand at all", () => {
    expect(keptCardChanged(undefined, NO_CARD_REVISION)).toBe(false);
  });

  it("the Group view measures against what the phone last knew, in one place", () => {
    const src = readSource("src", "components", "GroupScoring.tsx");
    expect(src).toMatch(/keptCardChanged\(strokes, known\.current\)/);
    // Not against the revision the server gave, which is the conflict
    // protocol's and says "no card" for a partner who has not started.
    expect(src).not.toMatch(/cardRevision\(strokes\) !== revision\.current/);
  });
});

/**
 * ONE CARD ON ITS WAY AT A TIME.
 *
 * A card is sent with the revision the phone last heard, and hears the next
 * one only when the send comes back. A second card sent beside the first
 * carries a revision the first is about to make stale, and is answered as a
 * conflict with the phone's own hole — "this card changed while you were out
 * of signal", to a player who had only entered two holes quickly on a slow
 * connection (measured 2026-10-13: asked at 0.9s and 1.5s between holes on a
 * two-second save, not at 2.5s). `e2e/slow-signal-scoring.spec.ts` is that
 * measurement, kept. This is the rule the queue asks before it sends.
 */
describe("whether a card may be sent now", () => {
  it("goes when nothing is out", () => {
    expect(mayStartSend({ out: false, outForMs: 0 })).toBe(true);
  });

  it("waits while one is out — a slow save is not a lost one", () => {
    for (const outForMs of [0, 600, 2_000, 5_000, SEND_PATIENCE_MS - 1]) {
      expect(mayStartSend({ out: true, outForMs }), `${outForMs}ms`).toBe(false);
    }
  });

  it("stops waiting for one that has been out past patience: one at a time must not become none", () => {
    expect(mayStartSend({ out: true, outForMs: SEND_PATIENCE_MS })).toBe(true);
    expect(mayStartSend({ out: true, outForMs: SEND_PATIENCE_MS * 10 })).toBe(true);
  });

  it("is patient for longer than the retry timer, so the timer cannot start a second beside a slow first", () => {
    expect(SEND_PATIENCE_MS).toBeGreaterThan(RETRY_EVERY_MS);
  });

  it("the queue asks it before every send, marks only its own send as landed, and sends the newest card next", () => {
    const hook = readSource("src", "components", "usePendingCard.ts");
    expect(hook).toContain("if (!mayStartSend({ out: inFlight.current !== null, outForMs: Date.now() - lastAttempt.current })) return;");
    expect(hook).toContain("if (inFlight.current === done) {");
    expect(hook).toContain("if (value.current !== null && value.current !== sent) {");
    expect(hook).toContain("if (goAgain) void latestAttempt.current();");
    // And signing a card waits for a hole that is still on its way.
    const card = readSource("src", "components", "PlayerCard.tsx");
    const at = card.indexOf("await card.landed();");
    expect(at, "signing does not wait for a save that is out").toBeGreaterThan(0);
    expect(card.indexOf("const res = await saveScorecard(stageId, playerId, sent, revision.current);", at), "the wait is not before the save it protects").toBeGreaterThan(at);
  });
});

/**
 * THE HONEST CARD (2026-10-25): where each hole's score is.
 *
 * Worked out from the sender's own two values — the card it holds to send, and
 * what the last answered send read back from the server — and nothing else.
 * The property that matters, asserted over every combination below: a hole is
 * "Sent" only when the server holds exactly what the phone holds for it.
 */
describe("where each hole is", () => {
  const sync = (onPhone: (number | null)[], onServer: (number | null)[] | null, refused = false) =>
    holeSyncs({ onPhone, onServer, refused, holes: onPhone.length });

  it("calls a hole Sent only where the server holds what the phone holds", () => {
    expect(sync([4, 5, 3], [4, 5, 3])).toEqual(["sent", "sent", "sent"]);
    expect(sync([4, 5, 3], [4, 5, null])).toEqual(["sent", "sent", "phone"]);
    expect(sync([4, 5, 3], null)).toEqual(["phone", "phone", "phone"]);
  });

  it("says nothing about a hole that is empty in both places", () => {
    expect(sync([null, 4], [null, 4])).toEqual(["none", "sent"]);
    expect(sync([null], null)).toEqual(["none"]);
  });

  it("calls a score the server holds and the phone has changed 'On your phone', not Sent", () => {
    // The server still holds the 5; the 4 has not gone. "Sent" would be about the wrong number.
    expect(sync([4], [5])).toEqual(["phone"]);
  });

  it("calls a hole cleared on the phone and not on the server 'On your phone'", () => {
    // The server still has the old score, and that is the honest thing to say about it.
    expect(sync([null], [5])).toEqual(["phone"]);
  });

  it("calls every hole the server would not take 'Not sent', and only those", () => {
    expect(sync([4, 5, 3], [4, null, null], true)).toEqual(["sent", "refused", "refused"]);
  });

  it("PROPERTY: over every phone/server pair of values, Sent means equal and non-empty", () => {
    const values = [null, 1, 3, 4, 9];
    for (const p of values)
      for (const s of values)
        for (const refused of [false, true]) {
          const [h] = sync([p], [s], refused);
          if (h === "sent") expect(p, `sent with phone ${p} and server ${s}`).toBe(s);
          if (h === "sent") expect(p).not.toBeNull();
          if (p !== s) expect(h, `phone ${p}, server ${s}`).toBe(refused ? "refused" : "phone");
        }
  });

  it("works for a match's holes as well as a card's strokes", () => {
    expect(holeSyncs({ onPhone: ["A", "H", null], onServer: ["A", null, null], refused: false, holes: 3 })).toEqual(["sent", "phone", "none"]);
  });

  it("counts the holes that are not on the server", () => {
    const holes: HoleSync[] = ["sent", "phone", "refused", "none", "phone"];
    expect(unsentHoles(holes)).toBe(3);
  });

  it("gives the group's hole the worst of its cards: Sent only when every card on it is", () => {
    const mine: HoleSync[] = ["sent", "sent", "sent", "none"];
    const partner: HoleSync[] = ["sent", "phone", "refused", "sent"];
    expect(combineHoleSyncs([mine, partner], 4)).toEqual(["sent", "phone", "refused", "sent"]);
    expect(combineHoleSyncs([], 2)).toEqual(["none", "none"]);
  });

  it("takes what the server READ BACK over what was sent, and a held card as nothing heard", () => {
    expect(serverHoldsAfter({ serverHolds: [4, 5] }, [4, 6])).toEqual([4, 5]);
    expect(serverHoldsAfter("sent", [4, 6])).toEqual([4, 6]);
    expect(serverHoldsAfter("held", [4, 6])).toBeNull();
  });

  it("has three words, and they are the ones on the screen", () => {
    expect(HOLE_SYNC_WORDS).toEqual({ phone: "On your phone", sent: "Sent", refused: "Not sent" });
  });
});

describe("what the card says when the server says no, or the signal is gone a long time", () => {
  it("says the server's own sentence, and what to do", () => {
    const s = at({ queued: true, refused: true, refusal: "The committee has closed this round, so no more scores can be entered for it." });
    expect(s.label).toMatch(/^Not sent: The committee has closed this round/);
    expect(s.label).toMatch(/kept on this phone/);
    expect(s.label).toMatch(/committee/);
    expect(s.tone).toBe("warn");
    expect(s.safeToLeave).toBe(false);
  });

  it("keeps a plain sentence when the server gave none", () => {
    expect(at({ queued: true, refused: true }).label).toMatch(/^Not sent\. This card wouldn't save\./);
  });

  it("drops the framework's sentence for one a golfer can act on", () => {
    expect(refusalWords("An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.")).toBe("");
    expect(refusalWords("Failed to fetch")).toBe("");
    expect(refusalWords("  ")).toBe("");
    expect(refusalWords("That card has been approved.")).toBe("That card has been approved.");
  });

  it("does not warn about one or two holes in a dead spot, however long", () => {
    for (const unsent of [1, 2]) {
      const s = at({ queued: true, online: false, unsent, waitingMs: 20 * 60_000 });
      expect(s.label, `${unsent} hole(s)`).toMatch(/no signal/i);
      expect(s.tone).toBe("queued");
    }
  });

  it("does not warn about three holes typed in one breath — a player catching up", () => {
    const s = at({ queued: true, online: false, unsent: LONG_WAIT_HOLES, waitingMs: 5_000 });
    expect(s.label).toMatch(/no signal/i);
    expect(isLongWait(LONG_WAIT_HOLES, NAG_AFTER_MS - 1)).toBe(false);
  });

  it("warns at three holes left on the phone for longer than a slow save, and says what to do", () => {
    const s = at({ queued: true, online: false, unsent: LONG_WAIT_HOLES, waitingMs: NAG_AFTER_MS });
    expect(s.tone).toBe("warn");
    expect(s.label).toMatch(/^3 holes are only on this phone/);
    expect(s.label).toMatch(/send by themselves/);
    expect(s.label).toMatch(/show this card to the committee/i);
    // Read on a tee: no sentence of twelve words (`e2e/player-words.spec.ts`).
    for (const sentence of s.label.split(/(?<=[.!?])\s+/)) {
      expect(sentence.split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length, sentence).toBeLessThan(12);
    }
    // Still kept, so still safe to play on.
    expect(s.safeToLeave).toBe(true);
  });

  it("warns about a single hole only after half an hour", () => {
    expect(at({ queued: true, online: false, unsent: 1, waitingMs: LONG_WAIT_MS - 1 }).label).toMatch(/no signal/i);
    expect(at({ queued: true, online: false, unsent: 1, waitingMs: LONG_WAIT_MS }).label).toMatch(/^1 hole is only on this phone/);
  });

  it("warns over a send that is out, rather than hiding behind Saving…", () => {
    expect(at({ queued: true, sending: true, unsent: 4, waitingMs: NAG_AFTER_MS }).label).toMatch(/^4 holes are only on this phone/);
  });

  it("never warns about a card held back on purpose, or one with nothing waiting", () => {
    expect(at({ queued: true, holding: true, unsent: 9, waitingMs: LONG_WAIT_MS }).label).toMatch(/whole card/);
    expect(at({ queued: false, unsent: 0, waitingMs: LONG_WAIT_MS }).label).toBe("Sent");
  });

  it("says when the phone would not keep the holes, so 'kept' is never a lie", () => {
    const s = at({ queued: true, online: false, unkept: true });
    expect(s.tone).toBe("warn");
    expect(s.label).toMatch(/won’t keep your holes/);
    expect(s.label).not.toMatch(/saved on this phone/i);
    expect(s.safeToLeave).toBe(false);
  });
});

/**
 * ONE RULE, ONE PLACE: the marks come from the sender.
 *
 * The screen must not be able to say "Sent" for a hole the queue still holds,
 * which is only true while there is ONE comparison and every card draws it.
 */
describe("the marks on every card come from the queue that sends it", () => {
  it("the queue works the holes out from what it holds to send and what the server read back", () => {
    const hook = readSource("src", "components", "usePendingCard.ts");
    expect(hook).toContain("const holes = holeSyncs({");
    expect(hook).toContain("onPhone: phoneCells,");
    expect(hook).toContain("onServer: serverCells,");
    // What it holds to send is set where the device copy is written, before any request.
    const push = hook.slice(hook.indexOf("const push = useCallback"));
    expect(push.indexOf("setOnPhone(next)")).toBeGreaterThan(push.indexOf("localStorage.setItem"));
    expect(push.indexOf("setOnPhone(next)")).toBeLessThan(push.indexOf("setTimeout(attempt"));
    // A read-back that disagrees with what was sent is not a landing.
    expect(hook).toContain("!sameCells(cellsOf.current(holds), cellsOf.current(sent))");
  });

  it("every card that keeps a queue draws its marks from it", () => {
    for (const file of ["PlayerCard.tsx", "PlayClient.tsx", "MatchKeeper.tsx", "MatchStrokeKeeper.tsx"]) {
      const src = readSource("src", "components", file);
      expect(src, file).toMatch(/usePendingCard</);
      expect(src, `${file} keeps a queue and draws no marks from it`).toMatch(/sync=\{(card|cardQueue|matchQueue|queue)\.holes\}/);
    }
    // The group card: the holder's own queue's marks, and each partner's from their own queue.
    const group = readSource("src", "components", "GroupScoring.tsx");
    expect(group).toMatch(/sync=\{groupSync\}/);
    expect(group).toMatch(/combineHoleSyncs\(\[mySync,/);
    expect(readSource("src", "components", "PlayerCard.tsx")).toMatch(/mySync=\{card\.holes\}/);
  });

  it("no screen spells the words itself", () => {
    // CONTROL: the sweep can see the words where they are meant to be.
    expect(readSource("src", "lib", "domain", "pending-card.ts")).toContain('"On your phone"');
    for (const file of ["HoleSync.tsx", "HoleByHoleCard.tsx", "HoleResultCard.tsx", "ScorecardTable.tsx", "PlayerCard.tsx", "PlayClient.tsx", "MatchKeeper.tsx", "MatchStrokeKeeper.tsx", "GroupScoring.tsx"]) {
      expect(readSource("src", "components", file), file).not.toContain('"On your phone"');
    }
  });
});

/**
 * THE STAFF CARD'S VOICE (the staff card keeps scores on the phone, 8 Dec 2026).
 *
 * Staff keeping cards read the same states in other words: "these scores", never "show it to the
 * committee" (they are the committee), and the settled line says "Saved." The one thing that must
 * never differ is who may say it: only a card with nothing waiting reads as saved or sent.
 */
describe("the staff voice of syncStatus", () => {
  const base: PendingState = { queued: true, sending: false, online: true, waitingMs: 0, refused: false, held: false, holding: false };
  /** Every state a queue can be in, as the inputs that make it. */
  const states: Array<[string, PendingState]> = [
    ["held", { ...base, held: true }],
    ["refused with words", { ...base, refused: true, refusal: "Hole 3: 99 is not a score" }],
    ["refused without words", { ...base, refused: true }],
    ["unkept", { ...base, unkept: true }],
    ["holding", { ...base, holding: true }],
    ["a long wait", { ...base, unsent: 4, waitingMs: NAG_AFTER_MS }],
    ["sending", { ...base, sending: true }],
    ["no signal", { ...base, online: false }],
    ["still trying", { ...base, waitingMs: NAG_AFTER_MS }],
    ["just typed", base],
  ];

  for (const [name, state] of states) {
    it(`staff: ${name} never says Saved or Sent while the card is queued`, () => {
      expect(syncStatus({ ...state, voice: "staff" }).label).not.toMatch(/\b(Saved|Sent)\b/);
    });
  }

  it("staff: nothing waiting reads Saved., and only that state does", () => {
    expect(syncStatus({ ...base, queued: false, voice: "staff" }).label).toBe("Saved.");
    expect(syncStatus({ ...base, queued: false }).label).toBe(HOLE_SYNC_WORDS.sent);
    for (const [, state] of states) expect(syncStatus({ ...state, voice: "staff" }).label).not.toBe("Saved.");
  });

  it("staff: no signal says the scores are kept on this phone and will send, with no word of Saved", () => {
    const s = syncStatus({ ...base, online: false, voice: "staff" });
    expect(s.label).toMatch(/kept on this phone/);
    expect(s.label).toMatch(/will send when it returns/);
    expect(s.label).not.toMatch(/Saved/);
    expect(s.tone).toBe("queued");
  });

  it("staff: the words are theirs — no committee to show it to, and never 'your holes'", () => {
    for (const [name, state] of states) {
      const label = syncStatus({ ...state, voice: "staff" }).label;
      expect(label, name).not.toMatch(/committee|[Yy]our holes/);
    }
  });

  it("the player's words are untouched by the staff voice existing", () => {
    expect(syncStatus({ ...base, online: false }).label).toBe("No signal — your holes are saved on this phone and will send when it returns.");
    expect(syncStatus({ ...base, refused: true }).label).toBe("Not sent. This card wouldn't save. Your holes are kept on this phone. Show it to the committee before you sign.");
  });
});

describe("whose cards this phone is holding for a round", () => {
  it("reads the player's id off each key of THIS round, and nothing else", () => {
    const keys = [
      pendingKey("stage-a", "p1"),
      pendingKey("stage-a", "p2"),
      pendingKey("stage-b", "p3"),
      "tourneyhq:something-else:stage-a:p4",
      "tourneyhq:pending-card:stage-a:",
    ];
    expect(playersKeptOn("stage-a", keys)).toEqual(["p1", "p2"]);
    expect(playersKeptOn("stage-c", keys)).toEqual([]);
  });

  it("is the key's own prefix, so the key format is written in one place", () => {
    expect(pendingKey("s", "p").startsWith(pendingKeyPrefix("s"))).toBe(true);
    expect(playersKeptOn("s", [pendingKey("s", "p-1_x")])).toEqual(["p-1_x"]);
  });
});

describe("was it the signal, or did the server say no (`noSignal`)", () => {
  it("a fetch that never came back, or a phone that knows it is offline, is no signal: kept and tried again", () => {
    expect(noSignal(new TypeError("Failed to fetch"), true)).toBe(true);
    expect(noSignal(new Error("Locked because the round is closed."), false)).toBe(true);
  });
  it("a sentence from the server with the phone online is a refusal: retrying cannot help", () => {
    expect(noSignal(new Error("Locked because the round is closed."), true)).toBe(false);
    expect(noSignal("not an error", true)).toBe(false);
  });
});

describe("the line under a staff card (`keptCardsLine`): the stroke card and the match card", () => {
  const idle: SyncStatus = syncStatus({ ...base, queued: false, voice: "staff" });
  const offline: SyncStatus = syncStatus({ ...base, queued: true, online: false, voice: "staff" });
  const saving: SyncStatus = syncStatus({ ...base, queued: true, sending: true, voice: "staff" });

  it("CONTROL: the three states it is read with are what they say", () => {
    expect(idle.tone).toBe("idle");
    expect(offline.tone).toBe("queued");
    expect(saving.tone).toBe("working");
  });

  it("nothing handed over says nothing", () => {
    expect(keptCardsLine([])).toEqual({ text: "", unsent: false, onlyOnPhone: false });
  });

  it("every card landed and still on screen as handed: the settled word, and nothing unsent", () => {
    const line = keptCardsLine([{ name: "Zz Ann", status: idle, asHanded: true }, { name: "Zz Bea", status: idle, asHanded: true }]);
    expect(line).toEqual({ text: SYNC_WORDS.staff.settled, unsent: false, onlyOnPhone: false });
  });

  it("one card still on the phone: every card is said by name, the line is unsent and in the warning colour, and not Saved. alone", () => {
    const line = keptCardsLine([{ name: "Zz Ann", status: idle, asHanded: true }, { name: "Zz Bea", status: offline, asHanded: true }]);
    expect(line.text).toBe(`Zz Ann: ${idle.label} Zz Bea: ${offline.label}`);
    expect(line.unsent).toBe(true);
    expect(line.onlyOnPhone).toBe(true);
    expect(line.text).toMatch(/kept on this phone/);
  });

  it("a card on screen that is not what was handed over (put back by a refusal, typed over) is never Saved.", () => {
    expect(keptCardsLine([{ name: "", status: idle, asHanded: false }]).text).toBe("");
    expect(keptCardsLine([{ name: "a", status: idle, asHanded: true }, { name: "b", status: idle, asHanded: false }]).text).toBe("");
  });

  it("a card the queue has not yet been given reads Saving…, is unsent, and is a moment, not the warning", () => {
    const line = keptCardsLine([{ name: "", status: null, asHanded: true }]);
    expect(line).toEqual({ text: "Saving…", unsent: true, onlyOnPhone: false });
    expect(keptCardsLine([{ name: "", status: saving, asHanded: true }]).onlyOnPhone).toBe(false);
  });

  it("the one card on screen is said without a name", () => {
    expect(keptCardsLine([{ name: "", status: offline, asHanded: true }]).text).toBe(offline.label);
  });
});

describe("the cards a match save may have left on the server, recorded once each (`recordUnknownCard`, QA gate #1554)", () => {
  const X = ["A", "H", null] as const;
  const Y = ["A", "H", "B"] as const;
  const CAP = 18;

  it("a card that landed with its reply lost stays on the list through any number of retries of the next one", () => {
    let list = recordUnknownCard<(string | null)[]>([], { seq: 1, card: [...X] }, CAP);
    // A weak signal: the next card is retried every 15 seconds for ten minutes.
    for (let seq = 2; seq <= 42; seq += 1) list = recordUnknownCard(list, { seq, card: [...Y] }, CAP);
    expect(list.map((u) => u.card), "the card the server may hold fell off the list").toContainEqual([...X]);
    expect(list.filter((u) => JSON.stringify(u.card) === JSON.stringify(Y)), "a retried card is kept once").toHaveLength(1);
    // Under its newest send, so a later answer to that send is matched to it.
    expect(list.find((u) => JSON.stringify(u.card) === JSON.stringify(Y))?.seq).toBe(42);
  });

  it("CONTROL: distinct cards still stop at the cap, newest kept", () => {
    let list: Array<{ seq: number; card: number[] }> = [];
    for (let seq = 1; seq <= 30; seq += 1) list = recordUnknownCard(list, { seq, card: [seq] }, CAP);
    expect(list).toHaveLength(CAP);
    expect(list[0].seq).toBe(13);
    expect(list[CAP - 1].seq).toBe(30);
  });
});

describe("a kept match card over a result the club has signed off or conceded (QA gate #1554)", () => {
  const drawn = ["A", "B", null, null];
  const kept = ["A", "B", "A", null];

  it("CONTROL: over an open result, holes that only add to the club's card are sent", () => {
    expect(recoveredMatchCard(kept, drawn, 4)).toBe("send");
    expect(recoveredMatchCard(kept, drawn, 4, false)).toBe("send");
  });

  it("over a signed-off or conceded result they are never sent by themselves: the club's copy stays, and it is said", () => {
    expect(recoveredMatchCard(kept, drawn, 4, true)).toBe("conflict");
  });

  it("a kept card that holds nothing new is still simply dropped", () => {
    expect(recoveredMatchCard(drawn, drawn, 4, true)).toBe("drop");
  });

  /**
   * EVERY STATE A MATCH CAN BE IN, and only two of them take a kept card by itself (QA gate #1554-2, 7 Dec 2026).
   * Worked from what each state MEANS, not from the function: a match still being played (nothing yet, or holes in
   * and the match alive) may take holes a phone kept; any state a person put it in — signed off, disputed, conceded
   * — or a card already decided is the club's, and a phone may not undo it with nobody pressing anything.
   */
  const N = 9;
  const pad = (...first: Array<"A" | "B" | "H">) => Array.from({ length: N }, (_, i) => first[i] ?? null);
  const open = pad();
  const inPlay = pad("A", "B", "H");
  // Four holes won and two halved: 4 up with 3 to play after six holes, so won 4&3 and decided.
  const closedOut = pad("A", "A", "A", "A", "H", "H");
  const allPlayed = pad("A", "B", "A", "B", "A", "B", "A", "B", "H");

  it.each([
    ["open: pending, no holes, nobody conceded", "pending", "", open],
    ["in play: pending, holes in, the match alive", "pending", "", inPlay],
    ["in play, with a null concession", "pending", null, inPlay],
  ] as const)("%s — NOT settled: a kept card may add holes by itself", (_label, status, forfeitedBy, holes) => {
    expect(matchIsSettledAtClub(status, forfeitedBy, holes, N)).toBe(false);
  });

  it.each([
    ["signed off by a person", "confirmed", "", inPlay],
    ["signed off after 24 hours", "auto-confirmed", "", allPlayed],
    ["DISPUTED, mid-round", "disputed", "", inPlay],
    ["disputed, before a hole is in", "disputed", null, open],
    ["conceded, no holes", "pending", "player-1", open],
    ["conceded mid-round", "pending", "player-1", inPlay],
    ["finished by a closeout, awaiting approval", "pending", "", closedOut],
    ["finished on the last hole, awaiting approval", "pending", "", allPlayed],
    ["a status this rule was never told about", "abandoned", "", inPlay],
    ["an empty status", "", "", open],
  ] as const)("%s — settled: never overwritten by an automatic resend", (_label, status, forfeitedBy, holes) => {
    expect(matchIsSettledAtClub(status, forfeitedBy, holes, N)).toBe(true);
  });

  it("over a DISPUTE, a kept card that only adds holes is held and the dispute stays (the gate's case)", () => {
    const drawnDisputed = pad("A", "B");
    const keptMore = pad("A", "B", "A");
    // CONTROL: the same card into the same holes while the match is pending is sent.
    expect(recoveredMatchCard(keptMore, drawnDisputed, N, matchIsSettledAtClub("pending", "", drawnDisputed, N))).toBe("send");
    expect(recoveredMatchCard(keptMore, drawnDisputed, N, matchIsSettledAtClub("disputed", "", drawnDisputed, N))).toBe("conflict");
  });

  it("the note for a held card says the club's copy is settled, in words a secretary reads", () => {
    expect(RECOVERED_MATCH_SETTLED).toMatch(/not sent/);
    expect(RECOVERED_MATCH_SETTLED).toMatch(/disputed/);
    expect(RECOVERED_MATCH_SETTLED).not.toBe(RECOVERED_MATCH_SUPERSEDED);
  });
});

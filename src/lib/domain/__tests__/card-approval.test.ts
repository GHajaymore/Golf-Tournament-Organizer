import { describe, it, expect } from "vitest";
import {
  reviewCards,
  approvalSummary,
  needsAttention,
  filledHoles,
  isCardLocked,
  CERTIFIED_LINE,
  CHANGE_MY_CARD_MS,
  cardOpensAsDrawn,
  certificateAfter,
  certificateSays,
  certifiedByAFile,
  certifiedCardOpens,
  itOpens,
  otherThanCertifiedWords,
  takenOffWords,
  type CardForReview,
  type CardOpens,
  type CertificateAfter,
  type CertificateSays,
} from "../card-approval";

/**
 * The blanket approval must never be a rubber stamp.
 *
 * Every test here is really the same test asked a different way: given a card
 * a committee would want to look at, does the one-tap action leave it alone?
 * If any of these ever pass a bad card into `ready`, the certification step
 * has become decoration.
 */

const card = (over: Partial<CardForReview> = {}): CardForReview => ({
  id: "c1",
  playerId: "p1",
  playerName: "N. Calloway",
  status: "certified",
  strokes: new Array(18).fill(4),
  holes: 18,
  ...over,
});

describe("filledHoles", () => {
  it("counts only within the round's length", () => {
    // An 18-length array on a 9-hole round must not report 18 played.
    const s = new Array(18).fill(4);
    expect(filledHoles(s, 9)).toBe(9);
  });

  it("ignores gaps", () => {
    const s: (number | null)[] = new Array(18).fill(4);
    s[3] = null;
    s[11] = null;
    expect(filledHoles(s, 18)).toBe(16);
  });
});

describe("what a blanket approval may take", () => {
  it("takes a complete, certified card", () => {
    const { ready, exceptions } = reviewCards([card()]);
    expect(ready).toHaveLength(1);
    expect(exceptions).toHaveLength(0);
  });

  it("refuses a card with a hole missing", () => {
    const s: (number | null)[] = new Array(18).fill(4);
    s[7] = null;
    const { ready, exceptions } = reviewCards([card({ strokes: s })]);
    expect(ready).toHaveLength(0);
    expect(exceptions[0].reason).toBe("incomplete");
    // The count is reported so the committee can see how short it is.
    expect(exceptions[0].filled).toBe(17);
    expect(exceptions[0].holes).toBe(18);
  });

  it("refuses a card nobody has certified", () => {
    const { ready, exceptions } = reviewCards([card({ status: "entered" })]);
    expect(ready).toHaveLength(0);
    expect(exceptions[0].reason).toBe("not-certified");
  });

  it("refuses a disputed card", () => {
    const { ready, exceptions } = reviewCards([card({ status: "disputed" })]);
    expect(ready).toHaveLength(0);
    expect(exceptions[0].reason).toBe("disputed");
  });

  it("reports a disputed card as disputed even when it is also short", () => {
    // The dispute is the thing to resolve; calling it "incomplete" would send
    // the committee to fix the wrong problem.
    const s: (number | null)[] = new Array(18).fill(4);
    s[0] = null;
    const { exceptions } = reviewCards([card({ status: "disputed", strokes: s })]);
    expect(exceptions[0].reason).toBe("disputed");
  });

  it("does not re-approve an approved card", () => {
    const { ready, exceptions } = reviewCards([card({ status: "approved" })]);
    expect(ready).toHaveLength(0);
    expect(exceptions[0].reason).toBe("already-approved");
  });

  it("judges a 9-hole round against nine holes, not eighteen", () => {
    const s: (number | null)[] = new Array(18).fill(null);
    for (let i = 0; i < 9; i += 1) s[i] = 4;
    const { ready } = reviewCards([card({ strokes: s, holes: 9 })]);
    expect(ready, "a complete nine must be approvable").toHaveLength(1);
  });

  it("separates a mixed field without losing anyone", () => {
    const short: (number | null)[] = new Array(18).fill(4);
    short[2] = null;
    const cards = [
      card({ id: "a", playerId: "1", playerName: "One" }),
      card({ id: "b", playerId: "2", playerName: "Two", status: "entered" }),
      card({ id: "c", playerId: "3", playerName: "Three", strokes: short }),
      card({ id: "d", playerId: "4", playerName: "Four", status: "disputed" }),
      card({ id: "e", playerId: "5", playerName: "Five" }),
    ];
    const { ready, exceptions } = reviewCards(cards);
    expect(ready.map((c) => c.id)).toEqual(["a", "e"]);
    expect(exceptions.map((e) => e.reason)).toEqual(["not-certified", "incomplete", "disputed"]);
    // Nobody may be dropped: every card is in exactly one bucket.
    expect(ready.length + exceptions.length).toBe(cards.length);
  });
});

describe("what a stored card may be written out of", () => {
  // S2/S3 in the 2026-08-12 audit. `certifyScorecard` asked this question and
  // the two actions that change what the card SAYS did not, so an approved 82
  // could be saved over with a 76, or flipped to disputed by anyone in the
  // field, under a row that still named the committee member who accepted it.
  it("locks an approved card and nothing else", () => {
    expect(isCardLocked("approved")).toBe(true);
    for (const status of ["entered", "certified", "disputed", "", "APPROVED", "unknown"]) {
      expect(isCardLocked(status), status).toBe(false);
    }
  });

  /**
   * WHAT A SAVE DOES TO THE CERTIFICATE, the whole table (Rule 3.3b(2), ruled 26 Dec 2026). A save that changed a certified card
   * used to take the certificate off and write; now no save changes one. Written out from the ruling, row by row: who sends it (a
   * player, or staff, an organizer who plays among them), what it says, whether anything would change, and whether the player may
   * still open the card.
   */
  type Row = [who: "player" | "staff", says: CertificateSays | null, changed: boolean, opens: CardOpens, is: CertificateAfter];
  const RULED: Row[] = [
    // Nothing would change: a group save of every card, or the queue sending the card again after it was signed.
    ["player", null, false, "approval", "stands"],
    ["staff", null, false, "passed", "stands"],
    ["staff", "change", false, "approval", "stands"],
    // A figure would, and nobody asked for it.
    ["player", null, true, "approval", "refused"],
    ["player", null, true, "minutes", "refused"],
    ["staff", null, true, "approval", "refused"],
    ["staff", null, true, "passed", "refused"],
    // The desk's yes is the committee's, whatever the minutes: never a player's.
    ["staff", "change", true, "approval", "off"],
    ["staff", "change", true, "passed", "off"],
    ["staff", "change", true, "file", "off"],
    ["player", "change", true, "approval", "refused"],
    ["player", "change", true, "minutes", "refused"],
    // Change my card: by the minutes, and not by who pressed. It moves no figure, whatever it is sent with.
    ["player", "open", false, "approval", "off"],
    ["player", "open", true, "minutes", "off"],
    ["player", "open", false, "passed", "refused"],
    ["player", "open", false, "file", "refused"],
    ["staff", "open", false, "minutes", "off"],
    ["staff", "open", false, "passed", "refused"],
    ["staff", "open", false, "file", "refused"],
  ];
  it.each(RULED)("RED: certified, %s says %s, changes something: %s, may be opened: %s: %s", (who, says, changed, opens, is) => {
    expect(certificateAfter({ status: "certified", signs: true, changed, says, staff: who === "staff", opens })).toBe(is);
  });

  it("CONTROL: a card that is not certified has nothing to take off, and a flag stays across any edit", () => {
    // A dispute says this card is wrong and must never silently become approved: clearing it on an edit would hand the flag's own
    // subject the way to remove it.
    for (const status of ["disputed", "entered", "", "approved"]) {
      for (const says of [null, "open", "change"] as const) {
        expect(certificateAfter({ status, signs: true, changed: true, says, staff: true, opens: "approval" }), `${status} ${says}`).toBe("stands");
      }
    }
  });

  it("CONTROL: a round where nobody certifies refuses nobody over a certificate left from before", () => {
    const left = { status: "certified", signs: false, staff: false, opens: "passed" as const };
    expect(certificateAfter({ ...left, changed: true, says: null })).toBe("off");
    expect(certificateAfter({ ...left, changed: false, says: null })).toBe("stands");
    expect(certificateAfter({ ...left, changed: false, says: "open" })).toBe("off");
  });

  it("only the two words a screen may say are read out of a save", () => {
    expect([certificateSays("open"), certificateSays("change")]).toEqual(["open", "change"]);
    for (const v of [undefined, null, "", "OPEN", true, ["open"], { open: true }]) expect(certificateSays(v), JSON.stringify(v)).toBeNull();
  });
});

describe("may the player still open it (Golf's decision, 26 Dec 2026)", () => {
  /** Certified at ten o'clock by the club's clock. */
  const TEN = new Date("2026-06-06T10:00:00.000Z");
  const after = (ms: number) => new Date(TEN.getTime() + ms);
  const MINUTE = 60_000;
  const asked = (more: Partial<Parameters<typeof certifiedCardOpens>[0]>) =>
    certifiedCardOpens({ certifiedBy: "Zed Zed", certifiedAt: TEN, staffApproves: false, roundClosed: false, now: after(0), ...more });

  it("RED: nobody approves: for 15 minutes after it was certified, and not at the fifteenth", () => {
    expect(CHANGE_MY_CARD_MS).toBe(15 * MINUTE);
    expect(asked({ now: after(14 * MINUTE) })).toBe("minutes");
    expect(asked({ now: after(15 * MINUTE - 1) })).toBe("minutes");
    expect(asked({ now: after(15 * MINUTE) })).toBe("passed");
    expect(asked({ now: after(24 * 60 * MINUTE) })).toBe("passed");
    // A row that does not say when is not inside anything.
    expect(asked({ certifiedAt: null })).toBe("passed");
  });

  it("RED: certified again starts another 15 minutes (case 29)", () => {
    const again = after(20 * MINUTE);
    expect(asked({ certifiedAt: again, now: after(34 * MINUTE) })).toBe("minutes");
    expect(asked({ certifiedAt: again, now: after(36 * MINUTE) })).toBe("passed");
  });

  it("RED: staff approve: until they have, however long ago it was certified (case 28)", () => {
    expect(asked({ staffApproves: true, now: after(24 * 60 * MINUTE) })).toBe("approval");
  });

  it("RED: never once the round is closed, and never a card a file returned, whoever approves", () => {
    for (const staffApproves of [true, false]) {
      expect(asked({ staffApproves, roundClosed: true })).toBe("closed");
      expect(asked({ staffApproves, certifiedBy: certifiedByAFile("Zed Zed") })).toBe("file");
      expect(asked({ staffApproves, certifiedBy: certifiedByAFile("") })).toBe("file");
    }
  });

  it("the button is there for the first two, and each says what the player can do or who to ask", () => {
    const every = Object.keys(CERTIFIED_LINE) as CardOpens[];
    expect(every.filter(itOpens).sort()).toEqual(["approval", "minutes"]);
    for (const opens of every) {
      const says = CERTIFIED_LINE[opens];
      if (itOpens(opens)) expect(says, opens).toMatch(/press Change my card\. You will have to certify it again\.$/);
      else expect(says, opens).toMatch(/Ask the committee if a score is wrong\.$/);
      // The rule's word, never the player's.
      expect(says, opens).not.toMatch(/return/i);
    }
    // Where nobody approves, nobody is promised that the committee will.
    expect(CERTIFIED_LINE.minutes).not.toMatch(/committee|approve/i);
  });

  it("the page asks it of a certified card alone, and says approved of an approved one", () => {
    const round = { staffApproves: true, roundClosed: false, now: after(0) };
    const row = (status: string) => ({ status, certifiedBy: "Zed Zed", certifiedAt: TEN });
    expect(["entered", "disputed", "certified", "approved"].map((status) => cardOpensAsDrawn(row(status), round))).toEqual([undefined, undefined, "approval", "approved"]);
    expect(cardOpensAsDrawn(null, round)).toBeUndefined();
  });
});

describe("what a certified card says of another score", () => {
  it("names the hole and both scores, and the committee where the player may not change it (cases 7 and 32)", () => {
    const hole = { number: 7, certified: "4", phone: "5" };
    expect(otherThanCertifiedWords(hole, true)).toBe("This phone has another score for hole 7 than the card you certified. Certified card: 4. This phone: 5.");
    expect(otherThanCertifiedWords(hole, false)).toBe(
      "This phone has another score for hole 7 than the card you certified. Certified card: 4. This phone: 5. The 4 stands. Ask the committee if it is wrong.",
    );
  });

  it("the club took it off: the holes it changed, where there are any", () => {
    expect(takenOffWords([7])).toBe("Your card is not certified now: the club changed hole 7. Check it, then certify it again.");
    expect(takenOffWords([7, 8])).toMatch(/^Your card is not certified now: the club changed holes 7 and 8\./);
    expect(takenOffWords([])).toBe("Your card is not certified now. Check it, then certify it again.");
  });
});

describe("the summary states both halves", () => {
  it("names what is left behind, so approving is a decision", () => {
    const short: (number | null)[] = new Array(18).fill(4);
    short[0] = null;
    const review = reviewCards([card({ id: "a" }), card({ id: "b", strokes: short })]);
    expect(approvalSummary(review)).toBe("Approve 1 card, leaving 1 that needs attention.");
  });

  it("does not offer to approve when nothing is ready", () => {
    const review = reviewCards([card({ status: "entered" })]);
    expect(approvalSummary(review)).toContain("Nothing ready to approve");
  });

  it("says so plainly when the round is clean", () => {
    const review = reviewCards([card({ id: "a" }), card({ id: "b" })]);
    expect(approvalSummary(review)).toBe("Approve 2 cards.");
  });

  it("handles an empty round", () => {
    expect(approvalSummary(reviewCards([]))).toBe("No cards returned yet.");
  });

  /**
   * DONE IS NOT ATTENTION (2026-10-09). 117 approved cards and two real
   * problems read "119 cards need attention", the 117 listed under NEEDS
   * ATTENTION with the dispute buried among them.
   */
  it("does not count an approved card as needing attention", () => {
    const approved = [card({ id: "a", status: "approved" }), card({ id: "b", status: "approved" })];
    const review = reviewCards([...approved, card({ id: "c", status: "disputed" })]);
    expect(approvalSummary(review)).toBe("Nothing ready to approve — 1 card needs attention.");
    expect(needsAttention(review).map((e) => e.reason)).toEqual(["disputed"]);
  });

  it("says a round is all approved when it is", () => {
    const review = reviewCards([card({ id: "a", status: "approved" }), card({ id: "b", status: "approved" })]);
    expect(approvalSummary(review)).toBe("Every card returned is approved (2).");
    expect(needsAttention(review)).toEqual([]);
  });
});

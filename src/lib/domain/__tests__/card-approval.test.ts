import { describe, it, expect } from "vitest";
import { CARD_NOT_REACHED_WORDS, CERTIFIED_LINE, CHANGE_MY_CARD_MS, cardOpensAsDrawn, certificateAfter, certificateSays, certificateStands, certifiedByAFile, certifiedCardOpens, filledHoles, flaggedLine, FOLLOWER_CERTIFIED_LINE, isCardLocked, itOpens, KEPT_COPY_CERTIFIED_WORDS, opensSince, otherThanCertifiedWords, signerOf, stillSpeaks, takenOffWords, underAFlag, type CardOpens, type CertificateAfter, type CertificateSays } from "../card-approval";
import { reviewCards, approvalSummary, needsAttention, type CardForReview } from "../card-review";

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
    expect(certificateAfter({ status: "certified", signed: true, signs: true, changed, says, staff: who === "staff", opens })).toBe(is);
  });

  /**
   * FLAGGED WITH THE CERTIFICATE UNDER IT ("A flag never opens a certified card", ruled 26 Dec 2026). To its player it is the certified
   * card it was: the flag is a question to the committee and not a key. The committee puts the score right as it always has, and the
   * flag stays on through it.
   */
  const FLAGGED: Row[] = [
    ["player", null, true, "minutes", "refused"],
    ["player", null, true, "approval", "refused"],
    ["player", "change", true, "approval", "refused"],
    ["player", null, false, "approval", "stands"],
    ["player", "open", false, "minutes", "off"],
    ["player", "open", false, "approval", "off"],
    ["player", "open", false, "passed", "refused"],
    ["player", "open", false, "file", "refused"],
    // Changed: the certificate stays under the flag and keeps the card shut, and does not speak for the new figure (case 57).
    ["staff", null, true, "passed", "changed"],
    ["staff", "change", true, "approval", "changed"],
    // Sent again as it is, by a save of the whole group: it still speaks for it.
    ["staff", null, false, "passed", "stands"],
    ["staff", "change", false, "approval", "stands"],
    // An organizer who plays, on their own card: the button is the player's, by the minutes.
    ["staff", "open", false, "passed", "refused"],
    ["staff", "open", false, "minutes", "off"],
  ];
  it.each(FLAGGED)("RED: flagged after it was certified, %s says %s, changes something: %s, may be opened: %s: %s (cases 34 to 37, 40, 44)", (who, says, changed, opens, is) => {
    expect(certificateAfter({ status: "disputed", signed: true, signs: true, changed, says, staff: who === "staff", opens })).toBe(is);
  });

  it("RED: a casual round's flagged card stops nobody, a certificate from before under it or not (case 51)", () => {
    for (const signed of [true, false]) {
      for (const says of [null, "open"] as const) {
        expect(certificateAfter({ status: "disputed", signed, signs: false, changed: true, says, staff: false, opens: "passed" }), `${signed} ${says}`).toBe("stands");
      }
    }
  });

  it("whether a certificate stands: a certified card, and a flagged one that was certified first", () => {
    const asked = (["entered", "certified", "disputed", "approved"] as const).map((status) => [status, certificateStands(status, false), certificateStands(status, true)]);
    expect(asked).toEqual([
      ["entered", false, false],
      ["certified", true, true],
      ["disputed", false, true],
      ["approved", false, false],
    ]);
  });

  it("CONTROL: a card that was never certified has nothing to take off, and a flag stays across any edit (case 47)", () => {
    // A dispute says this card is wrong and must never silently become approved: clearing it on an edit would hand the flag's own
    // subject the way to remove it.
    for (const status of ["disputed", "entered", "", "approved"]) {
      for (const says of [null, "open", "change"] as const) {
        for (const staff of [true, false]) {
          expect(certificateAfter({ status, signed: false, signs: true, changed: true, says, staff, opens: "approval" }), `${status} ${says} ${staff}`).toBe("stands");
        }
      }
    }
  });

  it("CONTROL: a round where nobody certifies refuses nobody over a certificate left from before", () => {
    const left = { status: "certified", signed: true, signs: false, staff: false, opens: "passed" as const };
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

  it("the page asks it of a card with a certificate on it, flagged since or not, and says approved of an approved one", () => {
    const round = { staffApproves: true, roundClosed: false, now: after(0) };
    const row = (status: string) => ({ status, certifiedBy: "Zed Zed", certifiedAt: TEN });
    expect(["entered", "disputed", "certified", "approved"].map((status) => cardOpensAsDrawn(row(status), round))).toEqual([undefined, "approval", "approval", "approved"]);
    expect(cardOpensAsDrawn(null, round)).toBeUndefined();
    // Flagged, and nobody ever certified it: its pad is open, as it was.
    expect(cardOpensAsDrawn({ status: "disputed", certifiedBy: "", certifiedAt: null }, round)).toBeUndefined();
    // The flag starts no new 15 minutes and stops none.
    const nobodyApproves = { staffApproves: false, roundClosed: false };
    expect(cardOpensAsDrawn(row("disputed"), { ...nobodyApproves, now: after(14 * MINUTE) })).toBe("minutes");
    expect(cardOpensAsDrawn(row("disputed"), { ...nobodyApproves, now: after(16 * MINUTE) })).toBe("passed");
  });

  it("a phone keeps what it was told for as long as the certificate stands, through a flag and back (cases 38 and 39)", () => {
    // Flagged, and certified again: what the page was told, and never a new 15 minutes.
    expect(opensSince("passed", "disputed", undefined, "minutes")).toBe("passed");
    expect(opensSince("passed", "certified", undefined, "minutes")).toBe("passed");
    // Certified on this phone a moment ago.
    expect(opensSince(null, "certified", undefined, "minutes")).toBe("minutes");
    // The club's own answer comes first: refused as passed, and just opened.
    expect(opensSince("minutes", "certified", "passed", "minutes")).toBe("passed");
    expect(opensSince("minutes", "entered", null, "minutes")).toBeNull();
    // And in the answer to Certify: a card changed under its flag has a new certificate, and its own 15 minutes (case 57). Where staff
    // came to approve cards since the page was drawn, the club's word is that one, and not the page's own.
    expect(opensSince("passed", "certified", "minutes", "approval")).toBe("minutes");
    expect(opensSince("minutes", "certified", "approval", "minutes")).toBe("approval");
    // Approved, whatever was said before; reopened by an organizer and flagged, there is no certificate (case 46).
    expect(opensSince("minutes", "approved", undefined, "minutes")).toBe("approved");
    expect(opensSince("approved", "disputed", undefined, "minutes")).toBeNull();
    // CONTROL: a card nobody certified, flagged or not.
    expect([opensSince(null, "disputed", undefined, "minutes"), opensSince(null, "entered", undefined, "minutes")]).toEqual([null, null]);
  });
});

describe("a certificate under a flag speaks for the figures it was given for (Rule 3.3b(2), ruled 26 Dec 2026)", () => {
  const SIGNERS = ["zz Ann", "zz.ann@example.invalid", "", certifiedByAFile("zz Desk"), certifiedByAFile("")];

  it("RED: the flag marks it, and who signed is read as it was", () => {
    for (const signer of SIGNERS) {
      expect([stillSpeaks(signer), stillSpeaks(underAFlag(signer)), signerOf(underAFlag(signer)), signerOf(signer)], signer).toEqual([false, true, signer, signer]);
    }
  });

  it("RED: marked once, however often: a second mark would be left in the name", () => {
    for (const signer of SIGNERS) {
      expect(underAFlag(underAFlag(signer)), signer).toBe(underAFlag(signer));
      expect(stillSpeaks(signerOf(underAFlag(underAFlag(signer)))), signer).toBe(false);
    }
  });

  it("RED: a name that begins with the mark is no mark once it is a signer: neither a player's nor an importer's", () => {
    const named = underAFlag("zz Ann");
    // As Certify and a file's card write it.
    expect(stillSpeaks(signerOf(named))).toBe(false);
    expect(certifiedByAFile(named)).toBe(certifiedByAFile("zz Ann"));
    expect(certifiedByAFile(underAFlag(""))).toBe(certifiedByAFile(""));
    for (const again of [underAFlag(named), `${named} ${named}`]) expect(stillSpeaks(signerOf(again)), again).toBe(false);
  });

  it("RED: a file's certificate is still a file's with the mark on it, so its player never opens that card", () => {
    const now = new Date("2026-06-06T10:01:00.000Z");
    const asked = (certifiedBy: string) => certifiedCardOpens({ certifiedBy, certifiedAt: new Date("2026-06-06T10:00:00.000Z"), staffApproves: false, roundClosed: false, now });
    expect(asked(underAFlag(certifiedByAFile("zz Desk")))).toBe("file");
    expect(asked(underAFlag("zz Ann")), "CONTROL: her own opens for its 15 minutes").toBe("minutes");
  });
});

describe("what a flagged card with its certificate under it says", () => {
  const every: CardOpens[] = ["approval", "minutes", "passed", "file", "closed", "approved"];
  it("RED: names the buttons that are there, and nobody but the committee where neither is", () => {
    for (const opens of every.filter(itOpens)) {
      expect(flaggedLine(opens, true), opens).toBe(
        "Flagged as wrong. It stays off the leaderboard until this is settled. Press Change my card to put a score right. If it was right after all, press Certify my card.",
      );
    }
    for (const opens of ["passed", "file", "closed"] as const) {
      expect(flaggedLine(opens, true), opens).toBe(
        "Flagged as wrong. It stays off the leaderboard until the committee settles it. If it was right after all, press Certify my card.",
      );
    }
  });

  it("RED: a hole is missing: nobody is told to certify it, and the committee is named only where Change my card is not there (cases 55 and 56)", () => {
    for (const opens of every) {
      expect(flaggedLine(opens, false), opens).toBe(
        opens === "approval" || opens === "minutes"
          ? "Flagged as wrong. It stays off the leaderboard until this is settled. Press Change my card to put a score right."
          : "Flagged as wrong. It stays off the leaderboard until the committee settles it.",
      );
    }
  });

  it("a certified card a phone may not open sends them to the committee, and names no button that phone does not draw (case 52)", () => {
    expect(FOLLOWER_CERTIFIED_LINE).toBe("You've confirmed your card. Ask the committee if a score is wrong.");
    expect(KEPT_COPY_CERTIFIED_WORDS).toBe("This card is certified, so nothing was saved. Ask the committee if a score is wrong.");
    for (const words of [FOLLOWER_CERTIFIED_LINE, KEPT_COPY_CERTIFIED_WORDS]) expect(words).not.toMatch(/Change my card/);
  });

  it("Change my card with no answer says it may already be open, and what to do (cases 53 and 54)", () => {
    expect(CARD_NOT_REACHED_WORDS).toBe("The club did not answer, so your card may already be open. No score was changed. Press Change my card again when you have signal.");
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

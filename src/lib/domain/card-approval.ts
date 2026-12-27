/**
 * A CARD'S STANDING, AND WHAT ITS CERTIFICATE ALLOWS: what a player's own card asks and says, on both phones and at the club.
 *
 * The committee's side of a card (which cards one action may accept, and what the desk is told) is `card-review.ts`. Apart since
 * 26 Dec 2026: every screen that takes one name from a file carries the whole of what any screen takes from it, and a player's
 * card was carrying the committee's list.
 *
 * Pure: no Prisma, no dates from the environment.
 */

import { holesListed } from "./card-write";

export type CardStatus = "entered" | "certified" | "approved" | "disputed";

/**
 * The one state a stored card may not be written out of.
 *
 * Approval is the committee accepting the card as a result, and from that
 * point the row is theirs. `certifyScorecard` has refused to touch an approved
 * card since it was written — but the two paths that change what the card
 * *says* did not ask: `saveScorecard` writes strokes and never reads status,
 * and `disputeScorecard` flipped an accepted card to disputed at player level.
 * So an approved 82 could become a 76, or stop being a result at all, under a
 * row that still read `approvedBy: committee@club`.
 *
 * There is exactly one way out of approved and it is `reopenScorecard`:
 * organizer-only, and it deliberately keeps approvedBy/approvedAt so "who
 * signed this off" survives the card changing.
 *
 * Here rather than in each action so all three ask the same question and the
 * player is told the same thing, whichever door they came through.
 */
export function isCardLocked(status: string): boolean {
  return status === "approved";
}

/**
 * A PARTNER'S CARD THAT IS NO LONGER THE MARKER'S TO CHANGE (2026-10-09):
 * certified by its player, flagged by them, or approved. Wider than
 * `isCardLocked`, which is about the committee: a player may still open their
 * OWN card (`certifiedCardOpens`), but a returned card is not their marker's to
 * alter (Rule 3.3b). Walked: a partner stepped a signed 72 to a 73 and the
 * card silently lost its signature.
 */
export function isPartnerCardSigned(status: string | undefined): boolean {
  return !!status && status !== "entered";
}

export const SIGNED_PARTNER_REFUSAL = (name: string) =>
  `${name} has already signed or flagged this card, so nothing was saved. If it is wrong, tell them or the committee.`;

export const LOCKED_CARD_REFUSAL =
  "That card has been approved. An organizer has to reopen it before it can be changed.";

/** What a screen says when it opens a certified card to be changed, or changes one over its certificate (`certificateAfter`). */
export type CertificateSays = "open" | "change";
/** The same out of a save, which is anybody's payload: anything else says nothing. */
export const certificateSays = (v: unknown): CertificateSays | null => (v === "open" || v === "change" ? v : null);

/** How long a player may open a card nobody else has to accept, from when they certified it (Committee Procedures 5A(5), ruled 26 Dec 2026). */
export const CHANGE_MY_CARD_MS = 15 * 60_000;

/**
 * A CERTIFICATE SPEAKS FOR THE FIGURES IT WAS GIVEN FOR (Rule 3.3b(2), ruled 26 Dec 2026). A card's certificate stands under a flag,
 * and Certify gives it back as it was only while it still speaks for the card. The flag says so, with this mark in front of the
 * signer (`flagCard`), and every write of another figure or pick-up on that card takes it off in the same statement. No mark is
 * always safe: the player then certifies the card anew, in their own name and at that time.
 *
 * In front, so that a file's certificate still ends as one (`FROM_A_FILE`). It is not part of the name: who signed is read through
 * `signerOf` wherever it is said, and every new certificate is written through it, so no name is ever taken for the mark.
 */
const STILL_SPEAKS = "as certified: ";
export const stillSpeaks = (certifiedBy: string): boolean => certifiedBy.startsWith(STILL_SPEAKS);
/** Who certified the card, without the mark. */
export const signerOf = (certifiedBy: string): string => {
  let signer = certifiedBy;
  while (signer.startsWith(STILL_SPEAKS)) signer = signer.slice(STILL_SPEAKS.length);
  return signer;
};
/** That certificate under a flag, speaking for the figures on the card. Marked once, however often it is asked. */
export const underAFlag = (certifiedBy: string): string => `${STILL_SPEAKS}${signerOf(certifiedBy)}`;

/** Who returned a card that came in a file, as `certifiedBy` holds it. Such a card is the committee's: its player never opens it. */
const FROM_A_FILE = " (from a file)";
export const certifiedByAFile = (importer: string): string => `${signerOf(importer) || "The committee"}${FROM_A_FILE}`;

/**
 * MAY THE PLAYER STILL OPEN THEIR CERTIFIED CARD: until the committee approves it where staff approve, for 15 minutes where nobody
 * does, and never once the round is closed or where a file returned it. Asked with the CLUB'S clock, at the club and by the page as
 * it is drawn: the phone is told the answer and never works it out.
 *   approval, minutes                 it opens, and which of the two is said beside the button
 *   passed, file, closed, approved    it does not, and why
 */
export type CardOpens = "approval" | "minutes" | "passed" | "file" | "closed" | "approved";
export function certifiedCardOpens(card: { certifiedBy: string; certifiedAt: Date | null; staffApproves: boolean; roundClosed: boolean; now: Date }): CardOpens {
  if (card.roundClosed) return "closed";
  if (card.certifiedBy.endsWith(FROM_A_FILE)) return "file";
  if (card.staffApproves) return "approval";
  return card.certifiedAt !== null && card.now.getTime() - card.certifiedAt.getTime() < CHANGE_MY_CARD_MS ? "minutes" : "passed";
}
export const itOpens = (opens: CardOpens): boolean => opens === "approval" || opens === "minutes";

/**
 * A CERTIFICATE STANDS ON THIS CARD: THE ONE PLACE IT IS ASKED, at the club and on both phones (ruled 26 Dec 2026).
 *
 * A flag is a question to the committee and not a key: saying "this is wrong" does not un-return a card. So a card flagged after
 * it was certified is shut to its player as a certified one is, and opens exactly when a certified one would. A card flagged that
 * was not certified has none: both flag doors take an old one off it (`flagCard`).
 *
 *   signed   there is a certificate on the row. The club reads `certifiedAt`; a phone was told whether the card still opens.
 */
export const certificateStands = (status: string, signed: boolean): boolean => status === "certified" || (status === "disputed" && signed);

/** The same as `certifiedCardOpens`, for a page being drawn from the card's row. Undefined: no certificate stands on it, and there is nothing to open. */
export function cardOpensAsDrawn(
  row: { status: string; certifiedBy: string; certifiedAt: Date | null } | null,
  round: { staffApproves: boolean; roundClosed: boolean; now: Date },
): CardOpens | undefined {
  if (row?.status === "approved") return "approved";
  return row && certificateStands(row.status, row.certifiedAt !== null) ? certifiedCardOpens({ certifiedBy: row.certifiedBy, certifiedAt: row.certifiedAt, ...round }) : undefined;
}

/**
 * The same on a phone, after what the club has said of the card since the page was drawn. Null: no certificate stands on it. The page
 * keeps what it was told for as long as the certificate does, a flag over it included: a flag taken back starts no new 15 minutes.
 * The club's answer to Certify says it, for only the club knows whether a card that was flagged has its first certificate or a new one.
 *
 *   now      what the card is, in the club's word
 *   said     whether it still opens, where the club said that too: null where it was just opened
 *   mine     what a card certified on this phone a moment ago says
 */
export function opensSince(was: CardOpens | null, now: string, said: CardOpens | null | undefined, mine: CardOpens): CardOpens | null {
  if (now === "approved") return "approved";
  if (said !== undefined) return said;
  const kept = was === "approved" ? null : was;
  if (now === "certified") return kept ?? mine;
  return now === "disputed" ? kept : null;
}

/**
 * WHAT A SAVE DOES TO THE CERTIFICATE ON THE CARD: THE ONE PLACE IT IS DECIDED (Rule 3.3b(2), ruled 26 Dec 2026).
 *
 * A certified card is returned, and no save changes it. "open" is the player's own [[Change my card]]: the certificate comes off
 * and no figure moves. "change" is the committee at the desk, once it has been asked; it is honoured for staff only. Nothing here
 * asks the role of anybody else: an organizer who plays is a player on their own card.
 *
 *   changed   the save would change a figure, or whether a hole was picked up
 *   signs     false on a casual round (`signsCards`): a certificate left on one from before 7 Oct 2026 stops nobody
 *   signed    there is a certificate on the row (`certificateStands`)
 *
 * A FLAGGED card with its certificate under it is judged as a certified one for its player. The committee puts its score right as
 * it always has: that is not asked about, and the flag stays, because an edit must never clear it. So does a flag on a card with no
 * certificate, whoever saves it. Where the committee's save changes something the certificate stays there and keeps the card shut,
 * and no longer speaks for it ("changed", `stillSpeaks`).
 */
export type CertificateAfter = "stands" | "changed" | "off" | "refused";
export function certificateAfter(save: {
  status: string;
  signed: boolean;
  signs: boolean;
  changed: boolean;
  says: CertificateSays | null;
  staff: boolean;
  opens: CardOpens;
}): CertificateAfter {
  if (!certificateStands(save.status, save.signed)) return "stands";
  // Flagged: a casual card is never shut, and the committee's own correction leaves the flag where it is.
  if (save.status === "disputed" && !save.signs) return "stands";
  if (save.status === "disputed" && save.staff && save.says !== "open") return save.changed ? "changed" : "stands";
  if (save.says === "open") return !save.signs || itOpens(save.opens) ? "off" : "refused";
  if (!save.changed) return "stands";
  return !save.signs || (save.says === "change" && save.staff) ? "off" : "refused";
}

/** What a save over a certified card is told. A page with the button asks its own question; these are for one drawn before it, and a kept copy. */
export const CERTIFIED_CARD_REFUSAL =
  "This card is certified, so nothing was saved. Press Change my card first. If you do not see that button, load this page again.";
export const CERTIFIED_CARD_REFUSAL_STAFF = "This card is certified. Load this page again to change it.";
/** What [[Change my card]] is told where the card does not open any more. A closed round is refused before this, in its own words. */
export const NOT_OPENED_WORDS: Record<"passed" | "file", string> = {
  passed: "The 15 minutes for changing this card have passed, so it was not opened. Ask the committee if a score is wrong.",
  file: "The committee certified this card, so it was not opened. Ask the committee if a score is wrong.",
};

/** What a player's own certified card says of itself, on both phones: beside [[Change my card]] where it opens. The Golf Pro's words, 26 Dec 2026. */
export const CERTIFIED_LINE: Record<CardOpens, string> = {
  approval: "Certified. Until the committee approves it you can change a score: press Change my card. You will have to certify it again.",
  minutes: "Certified. For 15 minutes you can still change a score: press Change my card. You will have to certify it again.",
  passed: "Certified. The 15 minutes for changing it have passed. Ask the committee if a score is wrong.",
  file: "Certified by the committee. Ask the committee if a score is wrong.",
  closed: "Certified. This round is closed. Ask the committee if a score is wrong.",
  approved: "Approved by the committee. Ask the committee if a score is wrong.",
};
/**
 * What a player's own card says once they have flagged it, its certificate under it (`certificateStands`): beside [[Change my card]]
 * where it opens, and [[Certify my card]] where every hole is on it. The committee may have cleared one: it cannot be certified as it is,
 * so nobody is told to, and where it does not open either only the committee settles it (cases 55 and 56).
 */
const FLAGGED = "Flagged as wrong. It stays off the leaderboard until";
const PUT_IT_RIGHT = "this is settled. Press Change my card to put a score right.";
const RIGHT_AFTER_ALL = "If it was right after all, press Certify my card.";
export const flaggedLine = (opens: CardOpens, complete: boolean): string => {
  if (!complete) return itOpens(opens) ? `${FLAGGED} ${PUT_IT_RIGHT}` : `${FLAGGED} the committee settles it.`;
  return itOpens(opens)
    ? `${FLAGGED} ${PUT_IT_RIGHT} ${RIGHT_AFTER_ALL}`
    : `${FLAGGED} the committee settles it. ${RIGHT_AFTER_ALL}`;
};
/** Under the card of somebody whose group keeps it on another phone, once they have certified it: this phone has no [[Change my card]]. */
export const FOLLOWER_CERTIFIED_LINE = "You've confirmed your card. Ask the committee if a score is wrong.";
/** A kept copy sent from the list, where the card at the club is certified: that list draws no [[Change my card]] to name. */
export const KEPT_COPY_CERTIFIED_WORDS = "This card is certified, so nothing was saved. Ask the committee if a score is wrong.";
/** After [[Change my card]]: the club opened it, or nobody can say whether it did. Pressed again, it is right either way. */
export const CARD_OPENED_WORDS = "Your card is open again and is not certified. Change it, then certify it.";
export const CARD_NOT_REACHED_WORDS = "The club did not answer, so your card may already be open. No score was changed. Press Change my card again when you have signal.";

/** One hole of a phone that has another score than the card its player certified. `opens`: they may still change it. */
export const otherThanCertifiedWords = (hole: { number: number; certified: string; phone: string }, opens: boolean): string =>
  `This phone has another score for hole ${hole.number} than the card you certified. Certified card: ${hole.certified}. This phone: ${hole.phone}.${
    opens ? "" : ` The ${hole.certified} stands. Ask the committee if it is wrong.`
  }`;

/** The club took the certificate off since this phone last showed it. `holes`: the ones it changed, by the number on the card, where there are any. */
export const takenOffWords = (holes: readonly number[]): string =>
  `Your card is not certified now${holes.length > 0 ? `: the club changed hole${holes.length === 1 ? "" : "s"} ${holesListed(holes)}` : ""}. Check it, then certify it again.`;

/** The card at the club is not the one that was on the signer's screen. A phone that keeps the card brings the club's in and says what changed. */
export const CARD_CHANGED_BEFORE_SIGNING = "This card was changed while you were signing it, so it is not signed. Reload it, check it and sign again.";

export function filledHoles(strokes: (number | null)[], holes: number): number {
  let n = 0;
  for (let i = 0; i < holes; i += 1) if (strokes[i] != null) n += 1;
  return n;
}

/**
 * Every hole of the round has a score — a stored card (its JSON) the player
 * has finished, whatever its status. Unreadable or absent reads as not.
 */
export function cardIsFinished(strokes: string | null | undefined, holes: number): boolean {
  if (!strokes || holes <= 0) return false;
  try {
    const parsed = JSON.parse(strokes) as unknown;
    return Array.isArray(parsed) && filledHoles(parsed as (number | null)[], holes) >= holes;
  } catch {
    return false;
  }
}

/**
 * WHAT A PLAYER'S OWN CARD SAYS IS HAPPENING TO IT.
 *
 * Three screens told a player their signed card was "with the committee": the
 * status line on /me, the note after signing on /me/card, and the sentence
 * under Certify on /play. All three were hard-coded, and all three are false
 * for a round the club has set to player confirmation — most of all a casual
 * round, where `createMatch` chooses that setting and says why in its own
 * words: "there is no committee to approve a card that both players just
 * agreed on standing on the 18th green."
 *
 * And a card really does STOP at certified there. `certifyCard` writes
 * "certified" whatever the setting says, and the only two paths to "approved"
 * are staff actions — `allowsAutoConfirm` governs MATCH confirmation, not
 * scorecards, so nothing ever moves it on. So two people on a Sunday were not
 * told to wait for a committee once; they were told it on their home screen,
 * in a colour meaning unfinished, for as long as the round existed.
 *
 * `staffApproves` is read from the round's own `scoreApproval` setting rather
 * than from anything about how the round was created, so a club that changes
 * its mind mid-season is followed — and so is the club that runs player
 * confirmation for an ordinary tournament, which has exactly the same absence
 * of a reviewer and was being told the same untruth.
 */
export type CardTone = "done" | "waiting" | "problem";

export interface CardStanding {
  label: string;
  tone: CardTone;
  /** "" hides the button entirely. */
  action: string;
}

export function cardStanding(
  status: string,
  staffApproves: boolean,
  complete = false,
  /** False on a casual round, whose cards are never signed — `signsCards`. */
  signs = true,
): CardStanding {
  /**
   * A CASUAL CARD IS DONE WHEN ITS HOLES ARE (Ajay, 2026-10-07: "no
   * certification for casual card"). Asked before the status, because a card
   * signed before that decision still holds "certified" and is no different.
   */
  if (!signs) {
    return complete
      ? { label: "Every hole in — that's your card", tone: "done", action: "See my card" }
      : { label: "Not every hole in yet", tone: "waiting", action: "Finish my card" };
  }
  if (status === "approved") return { label: "Approved", tone: "done", action: "" };
  // Someone says this card is wrong. It is the player's to look at, and it is
  // emphatically not "finish" — every hole may already be on it.
  if (status === "disputed") return { label: "Disputed", tone: "problem", action: "See my card" };
  if (status === "certified") {
    return staffApproves
      ? { label: "Certified — with the committee", tone: "waiting", action: "See my card" }
      : /**
         * Done, and coloured done. This is the end of the road for a card in a
         * round with no reviewer, and the old screen offered "Finish my card"
         * next to it — a call to action, on a complete card, that had already
         * been signed. There is nothing left to finish.
         */
        { label: "Certified — that's your card", tone: "done", action: "See my card" };
  }
  /**
   * EVERY HOLE IN, NOT YET SIGNED — which is not "finish".
   *
   * Walked 2026-09-28: a casual nine, all nine holes on the card, and Today
   * read "YOUR CARD · FINAL" over a button saying "Finish my card". There was
   * nothing left to finish; the one step left is the signature, and the card
   * screen's own button for it says "Certify my card". So this says that.
   */
  if (complete) {
    return { label: "Every hole in — not yet certified", tone: "waiting", action: "Certify my card" };
  }
  return { label: "Entered, not yet certified", tone: "waiting", action: "Finish my card" };
}

/**
 * The sentence under the Certify button — one copy, for both cards.
 *
 * There are two screens a player can sign on: `/me/card` for somebody with an
 * account and `/play` for somebody holding a Round Code, and they had the
 * sentence written out separately. #280 corrected the one on `/play` and left
 * the other saying the old thing, which is the drift `certifyCard`'s own
 * comment was written about — "the doors into this row cannot drift apart
 * again". A shared string is how that stops happening a fourth time.
 */
export function certifyPrompt(complete: boolean, holes: number, staffApproves: boolean): string {
  if (!complete) return `Certify once all ${holes} holes are in.`;
  return staffApproves
    ? "Certifying says these hole scores are correct. The committee accepts it after that."
    : "Certifying says these hole scores are correct. That is the card — nobody else has to accept it.";
}

/**
 * Which cards a committee can accept in one action, and which it must look at.
 *
 * The two-step shape comes from Rule 3.3b: the marker and the player certify
 * the hole scores, then the committee accepts the card. Match play has always
 * had this; stroke play did not, so a card went from a text box to the
 * leaderboard with nothing in between.
 *
 * The hazard in adding it is the rubber stamp. If one button approves
 * everything, the certification step becomes theatre and the app has bought
 * the ceremony without the safety. So a blanket approval here is not "approve
 * all" — it is "approve everything that is clean, and tell me what isn't".
 * Anything incomplete, disputed, or uncertified is excluded and named. The
 * point of the exception list is that it cannot be swept.
 *
 * Pure: no Prisma, no dates from the environment. The caller supplies the
 * rows and decides what to do with the verdict.
 */

import { holesListed } from "./card-write";
import { cardRevision } from "./pending-card";
import { plural } from "../format";

export type CardStatus = "entered" | "certified" | "approved" | "disputed";

export interface CardForReview {
  id: string;
  playerId: string;
  playerName: string;
  status: string;
  /** Per-hole gross strokes; null is a hole with no score. */
  strokes: (number | null)[];
  /** The round's length, so a 9-hole round is not judged against 18. */
  holes: number;
}

export type ExceptionReason =
  | "incomplete"
  | "not-certified"
  | "disputed"
  | "already-approved";

export interface CardVerdict {
  id: string;
  playerId: string;
  playerName: string;
  reason: ExceptionReason;
  /** Filled holes, for "14 of 18" in the UI. */
  filled: number;
  holes: number;
}

export interface ApprovalReview {
  /** Safe to approve in one action. */
  ready: CardForReview[];
  /** Must be dealt with individually. Never approved by the blanket action. */
  exceptions: CardVerdict[];
}

export const EXCEPTION_LABEL: Record<ExceptionReason, string> = {
  incomplete: "Holes missing",
  "not-certified": "Not certified yet",
  disputed: "Disputed",
  "already-approved": "Already approved",
};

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

/** Who returned a card that came in a file, as `certifiedBy` holds it. Such a card is the committee's: its player never opens it. */
const FROM_A_FILE = " (from a file)";
export const certifiedByAFile = (importer: string): string => `${importer || "The committee"}${FROM_A_FILE}`;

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
/** The same, for a page being drawn from the card's row. Undefined: the card is not certified, and there is nothing to open. */
export function cardOpensAsDrawn(
  row: { status: string; certifiedBy: string; certifiedAt: Date | null } | null,
  round: { staffApproves: boolean; roundClosed: boolean; now: Date },
): CardOpens | undefined {
  if (row?.status === "approved") return "approved";
  return row?.status === "certified" ? certifiedCardOpens({ certifiedBy: row.certifiedBy, certifiedAt: row.certifiedAt, ...round }) : undefined;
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
 *
 * A DISPUTED card is not certified, so this says "stands" and the flag stays: an edit must never clear it.
 */
export type CertificateAfter = "stands" | "off" | "refused";
export function certificateAfter(save: {
  status: string;
  signs: boolean;
  changed: boolean;
  says: CertificateSays | null;
  staff: boolean;
  opens: CardOpens;
}): CertificateAfter {
  if (save.status !== "certified") return "stands";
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
/** After [[Change my card]]: the club opened it, or nobody can say that it did. */
export const CARD_OPENED_WORDS = "Your card is open again and is not certified. Change it, then certify it.";
export const CARD_NOT_REACHED_WORDS = "Couldn't reach the club. Your card is still certified and nothing was changed.";

/** One hole of a phone that has another score than the card its player certified. `opens`: they may still change it. */
export const otherThanCertifiedWords = (hole: { number: number; certified: string; phone: string }, opens: boolean): string =>
  `This phone has another score for hole ${hole.number} than the card you certified. Certified card: ${hole.certified}. This phone: ${hole.phone}.${
    opens ? "" : ` The ${hole.certified} stands. Ask the committee if it is wrong.`
  }`;

/** The club took the certificate off since this phone last showed it. `holes`: the ones it changed, by the number on the card, where there are any. */
export const takenOffWords = (holes: readonly number[]): string =>
  `Your card is not certified now${holes.length > 0 ? `: the club changed hole${holes.length === 1 ? "" : "s"} ${holesListed(holes)}` : ""}. Check it, then certify it again.`;

/** The desk's question before it changes a certified card, and what it is told of one certified since it was read. */
export const DESK_CHANGES_CERTIFIED = "This card is certified. Changing it takes the certificate off. Change it?";
export const DESK_CERTIFIED_SINCE = "This card was certified after you opened it. Nothing was saved. Look at it again.";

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
 * Split a round's cards into the ones a blanket approval may take and the ones
 * it may not.
 *
 * Order matters: a disputed card is reported as disputed even if it is also
 * short a hole, because that is the thing the committee has to resolve.
 */
export function reviewCards(cards: CardForReview[]): ApprovalReview {
  const ready: CardForReview[] = [];
  const exceptions: CardVerdict[] = [];

  for (const c of cards) {
    const filled = filledHoles(c.strokes, c.holes);
    const flag = (reason: ExceptionReason) =>
      exceptions.push({
        id: c.id,
        playerId: c.playerId,
        playerName: c.playerName,
        reason,
        filled,
        holes: c.holes,
      });

    if (c.status === "disputed") {
      flag("disputed");
      continue;
    }
    if (c.status === "approved") {
      flag("already-approved");
      continue;
    }
    if (filled < c.holes) {
      // A short card is not a small problem. A missing hole silently becomes a
      // better score than the player made, and the leaderboard cannot tell.
      flag("incomplete");
      continue;
    }
    if (c.status !== "certified") {
      flag("not-certified");
      continue;
    }
    ready.push(c);
  }

  return { ready, exceptions };
}

/**
 * One line stating what a blanket approval is about to do.
 *
 * Written so approving is a decision rather than a reflex: the count that is
 * about to change, and the count that will be left behind, in the same breath.
 */
/**
 * THE EXCEPTIONS A COMMITTEE STILL HAS TO DECIDE (2026-10-09). An approved card
 * is an exception to the blanket action — it cannot be approved twice — but it
 * is DONE, not waiting. Counted together, a 120-player round with 117 cards
 * approved read "Nothing ready to approve — 119 cards need attention" and
 * listed the 117 under NEEDS ATTENTION, burying the one dispute and the one
 * card with holes missing among them.
 */
export function needsAttention(review: ApprovalReview): CardVerdict[] {
  /**
   * THE DECISIONS FIRST (2026-10-10). The list came out in whatever order the
   * cards were loaded, so on a second 120-player championship the one disputed
   * card and the one with holes missing sat among 114 imported cards waiting
   * only for a signature — and a committee working down the list approving the
   * routine ones reached the dispute without ever having been shown it apart.
   * A dispute is a ruling, a short card is a score that may be better than the
   * golf; an unsigned card is a formality.
   */
  const order: Record<ExceptionReason, number> = {
    disputed: 0,
    incomplete: 1,
    "not-certified": 2,
    "already-approved": 3,
  };
  return review.exceptions
    .filter((e) => e.reason !== "already-approved")
    .sort((a, b) => order[a.reason] - order[b.reason] || a.playerName.localeCompare(b.playerName));
}

export function approvalSummary(review: ApprovalReview): string {
  const r = review.ready.length;
  const e = needsAttention(review).length;
  const done = review.exceptions.length - e;
  if (r === 0 && e === 0) return done > 0 ? `Every card returned is approved (${done}).` : "No cards returned yet.";
  if (r === 0) return `Nothing ready to approve — ${e} ${e === 1 ? "card needs" : "cards need"} attention.`;
  const head = `Approve ${r} ${r === 1 ? "card" : "cards"}`;
  return e === 0 ? `${head}.` : `${head}, leaving ${e} that ${e === 1 ? "needs" : "need"} attention.`;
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

/**
 * THE CARDS A COMMITTEE REVIEWS: the field's, and nobody else's (2026-10-09).
 *
 * A disqualified or withdrawn player's card stays on the record, but no result
 * is waiting on it. Walked on a 120-player championship: a player DQ'd for not
 * holing out left twelve holes here as "Unknown player — Holes missing", the
 * one card the panel said needed attention, while the cut it seemed to be
 * holding up (`strokeCutJudged`) had already stopped counting it.
 */
export function cardsForReview(
  cardsByPlayer: Record<string, (number | null)[]>,
  status: Record<string, string>,
  field: ReadonlyArray<{ id: string; name: string }>,
  holes: number,
): CardForReview[] {
  const names = new Map(field.map((p) => [p.id, p.name]));
  return Object.entries(cardsByPlayer).flatMap(([playerId, strokes]) => {
    const playerName = names.get(playerId);
    if (playerName === undefined) return [];
    return [{ id: playerId, playerId, playerName, status: status[playerId] ?? "entered", strokes, holes }];
  });
}

/**
 * A PRESS WRITES ONLY THE CARD IT JUDGED (D19-IMPORT-ONLY, the Golf Product Lead's ruling of 22 Dec 2026; #1593 rebuilt on
 * main). Rules of Golf 3.3b: the player returns the card and the Committee accepts it, so a Committee's act is on the card in
 * front of it. A file of cards, Reopen, Approve anyway and Approve N clean cards each write only over the card they read; a
 * card that moved in between is left as it is and named. The words are here, once.
 */

/** The import's problems list, for a card (a player's or a side's) that changed while the file came in. REQUIRED: whose. */
export function cardChangedDuringImportWords(whose: string): string {
  return `${whose}'s card changed while the file was being imported, so it was left as it is. Import the file again to replace it.`;
}

/** Approve anyway, when the card moved between the press's read and its write: nothing is approved. */
export const CARD_CHANGED_WHILE_APPROVING = "This card changed while you were approving it, so it was not approved. Look at it again.";

/** Reopen, when the card moved between its read and its write: nothing is sent back. */
export const CARD_CHANGED_WHILE_REOPENING = "This card changed while you were reopening it, so nothing was changed. Look at it again.";

/**
 * THE CARD AS A SCREEN SHOWED IT: what [[Approve anyway]] sends with its press, as a save sends the card it read. The
 * strokes' `cardRevision` and the status; the server approves only that card.
 */
export interface ShownCard {
  revision: string;
  status: string;
}

/** The card a screen shows, from the strokes and status it was handed. One rule for the screen and the server. */
export function shownCard(strokes: ReadonlyArray<number | null>, status: string): ShownCard {
  return { revision: cardRevision(strokes), status };
}

/**
 * A stored card's strokes as the Score entry page hands them to the approval panel: the column parsed, and an unreadable
 * one as no strokes, so the server's revision of a card is the screen's.
 */
export function strokesAsShown(json: string): (number | null)[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? (parsed as (number | null)[]) : [];
  } catch {
    return [];
  }
}

/** Whether what arrived from a caller is a `ShownCard` at all: a `"use server"` argument is anybody's payload. */
export function isShownCard(v: unknown): v is ShownCard {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as ShownCard).revision === "string" &&
    (v as ShownCard).revision.length <= 32 &&
    typeof (v as ShownCard).status === "string" &&
    (v as ShownCard).status.length <= 32
  );
}

const STATUS_WORDS: Record<string, string> = {
  entered: "not certified yet",
  certified: "certified",
  disputed: "disputed",
  approved: "approved",
};

/**
 * Said when [[Approve anyway]] was pressed on a card that changed after the screen showed it. Nothing is approved, and the
 * card is said as it is NOW (its holes, its total and where it stands), so the committee sees what it would be accepting.
 */
export function changedSinceShownWords(strokes: ReadonlyArray<number | null>, status: string): string {
  const holes = strokes.map((s) => (typeof s === "number" ? String(s) : "–")).join(" ");
  const total = strokes.reduce<number>((sum, s) => sum + (typeof s === "number" ? s : 0), 0);
  const where = STATUS_WORDS[status] ?? status;
  const reads = holes ? `It now reads ${holes} (total ${total}), ${where}.` : `It now has no holes, ${where}.`;
  return `This card changed after your screen showed it, so it was not approved. ${reads} Look at it again, then approve it if it is right.`;
}

/**
 * What [[Approve N clean cards]] says it did. A card judged clean that changed before its approval was written and is
 * STILL clean is neither approved nor an exception, so it is named here, never left out of the count in silence.
 * `attention` is the cards still waiting on a decision (`needsAttention`), never every exception: an approved card is done.
 */
export function approveRoundNote(r: { approved: number; attention: number; changed: ReadonlyArray<{ playerName: string }> }): string {
  const parts = [`Approved ${r.approved}.`];
  const n = r.changed.length;
  if (n) {
    const names = r.changed.map((c) => c.playerName).join(", ");
    parts.push(`${plural(n, "card")} changed while you were approving (${names}), so ${n === 1 ? "it was" : "they were"} left for you to look at again.`);
  }
  if (r.attention) parts.push(`${plural(r.attention, "card")} still ${r.attention === 1 ? "needs" : "need"} attention.`);
  return parts.join(" ");
}

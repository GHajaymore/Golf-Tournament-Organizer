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

import { filledHoles } from "./card-approval";
import { byNameShown } from "./by-name-shown";
import type { PointsTable } from "./card-points";
import { cardRevision } from "./pending-card";
import { MODIFIED_STABLEFORD_WORST } from "./stroke";
import { plural } from "../format";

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
  /**
   * The holes of the round with no score, as places on the card (0-based, as scores are stored), in card order: what
   * `filled` counts the rest of. The screen prints each through `holeNumber`, so a back nine's reads 10 to 18, and says
   * what they cost (`shortCardCost`). REQUIRED, on an approved card too: approving a short card does not make it whole.
   */
  missing: number[];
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
    // The same test `filledHoles` counts by, so "17 of 18" and the hole named beside it cannot disagree.
    const missing = Array.from({ length: c.holes }, (_, i) => i).filter((i) => c.strokes[i] == null);
    const flag = (reason: ExceptionReason) =>
      exceptions.push({
        id: c.id,
        playerId: c.playerId,
        playerName: c.playerName,
        reason,
        filled,
        holes: c.holes,
        missing,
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
    .sort((a, b) => order[a.reason] - order[b.reason] || byNameShown(a.playerName, b.playerName));
}

/**
 * THE CARDS ALREADY APPROVED, A TO Z AS SHOWN (ruling 5 of sheet h, 28 Dec 2026: "the same in the Check cards list, inside
 * each group"). The folded list where Reopen lives; it came out in the order the cards were loaded, which nobody at the
 * desk knows. `needsAttention` is the other group, by what is to be decided and then by the same order of names.
 */
export function approvedCards(review: ApprovalReview): CardVerdict[] {
  return review.exceptions.filter((e) => e.reason === "already-approved").sort((a, b) => byNameShown(a.playerName, b.playerName));
}

/**
 * WHAT A BLANK HOLE COSTS A CARD IN ITS ROUND: points on the round's Stableford table, the card's "total" in stroke
 * play, or null where there is nothing to lose (skins, a Nassau: a blank there is an ordinary pick-up). Asked of the
 * round by `blankHoleCostOf` (`domain/blank-hole-cost.ts`), said by `shortCardCost`.
 */
export type BlankHoleCost = PointsTable | "total" | null;

/**
 * WHAT A HOLE WITH NO SCORE COSTS, said under the player's name on the approval row, on an approved row too (ruling 1 of
 * sheet h, 28 Dec 2026; the UX Writer's signed words, section 3). Approving says "this is the card he returned", not "it
 * is complete", so the row says what the blank costs before anybody closes the round over it: in stroke play the card
 * has no total (Rule 3.3c), in Stableford the hole counts 0 points (Rule 21.1). Every sentence of it is here.
 *
 * MODIFIED STABLEFORD IS NOT 0 (the code review's M1; Golf, sheet n, no. 5 and no. 6): a hole not holed out gets the worst
 * result the table gives, 3 points OFF, once no more holes are coming (`blankHolePoints`). So the row says the figure and
 * when it is taken: "once the round is closed" while it is open, and nothing after the figure in a round already over,
 * where the board has taken it. The figure is the table's own (`MODIFIED_STABLEFORD_WORST`), with the true minus sign, as
 * the working of a total prints it (`blanksCharged`).
 *
 * `missing`: the holes' NUMBERS as the card on that screen heads them (`holeNumber`), in card order. One, two or three
 * are named; four or more are counted, as cards are, and the card itself shows which. None: "".
 * `costs`: what a blank hole costs in this round (`blankHoleCostOf`); null says nothing.
 * `over`: no more holes are coming, the round is closed or the tournament completed (`skinsRoundClosed`).
 * Every argument REQUIRED.
 */
export function shortCardCost(missing: readonly number[], costs: BlankHoleCost, over: boolean): string {
  const n = missing.length;
  if (n === 0 || costs === null) return "";
  const which =
    n === 1 ? `Hole ${missing[0]} has` : n <= 3 ? `Holes ${missing.slice(0, -1).join(", ")} and ${missing[n - 1]} have` : `${n} holes have`;
  if (costs === "total") return `${which} no score, so this card has no total.`;
  const each = n === 1 ? "it" : "each";
  if (costs === "standard") return `${which} no score, so ${each} counts 0 points.`;
  return `${which} no score, so ${each} counts −${-MODIFIED_STABLEFORD_WORST} points${over ? "" : " once the round is closed"}.`;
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

/** Said before an approved card is reopened, wherever it is reopened from. */
export const reopenCardQuestion = (name: string) => `Reopen ${name}'s card? Prizes already given on these scores are taken back, and so is the champion. Award them again after.`;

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

/** The desk's question before it changes a certified card, and what it is told of one certified since it was read. */
export const DESK_CHANGES_CERTIFIED = "This card is certified. Changing it takes the certificate off. Change it?";
export const DESK_CERTIFIED_SINCE = "This card was certified after you opened it. Nothing was saved. Look at it again.";

import "server-only";
import { prisma } from "@/lib/db";
import { cardRevision, overwritesUnseen, NO_CARD_REVISION } from "@/lib/domain/pending-card";
import { cleanStrokes, strokeFault } from "@/lib/domain/score-payload";
import { CARD_CHANGED_BEFORE_SIGNING, isCardLocked, statusAfterEdit, LOCKED_CARD_REFUSAL } from "@/lib/domain/card-approval";
import { mayReportPartialCard, type TournamentSettings } from "@/lib/tournament-settings";
import { freezeRoundHandicaps, handicapsFollowAgain } from "@/lib/services/round-handicap";
import { scoreWrite } from "@/lib/services/side-in-round";
import { logAudit, roundWordsFor } from "@/lib/services/action-shared";
import { refuseScoreWriteIfCompleted } from "@/lib/services/tournament-status";
import { courseNotChosenRefusal } from "@/lib/services/course-not-chosen";
import { isReturnedCard } from "@/lib/domain/round-handicap";
import { scoreReader } from "@/lib/domain/round-without-a-course";
import { holesPlayed } from "../domain/handicap";
import { cardConflictWords, clearedByTheClubWords, type CardCell } from "../domain/card-write";
import { cardKey, judgeSave, readSends, type Page, type SavedCell } from "../domain/save-order";
import {
  clearedByTheClub,
  ClearedSince,
  firstCardOf,
  namedDisputed,
  namedNotIn,
  numberAfter,
  orderOfANewCard,
  pageOf,
  stampsOf,
  stampsOfTheFirst,
  stampsOfTheWhole,
  type CardInOrder,
  type SaidOrder,
} from "./save-order";
import {
  cardCells,
  cleanPickUpMarks,
  marksAfterWrite,
  pickUpMarksColumn,
  pickUpWithoutAFigure,
  storedPickUpMarks,
  writeMarkedCard,
  type PickUpMark,
  type Said,
} from "../domain/pick-up-mark";
import { offersPickUp } from "../domain/card-points";
import { ScoreRefused } from "../domain/score-refusal";
import { firstHoleForRound, holeNumber } from "../domain/hole-number";
import { signsCards, NO_SIGNING_REFUSAL } from "../tournament-shape";

/**
 * Writing one player's stroke card — everything except who is allowed to.
 *
 * Lifted out of `saveScorecard` unchanged. That action holds a hundred lines
 * of rules that are nothing to do with authorization: what counts as a valid
 * card, whether a partial one may be reported, the revision conflict that
 * stops one phone overwriting another, when a save retracts a certification,
 * and the moment a round's handicaps stop moving. Every one of those has a
 * reason recorded beside it and several were bugs.
 *
 * A SECOND WAY IN NEEDED ALL OF IT. The Round Code surface can score a match
 * and cannot score a card, so a medal round with code access — which is what
 * the charity-day template sets up — hands the field a code that leads to
 * "no match for you". Giving that surface its own copy of these rules is how
 * two writers of one card come to disagree about which of them de-certifies
 * it; this file is the alternative.
 *
 * WHAT STAYS WITH THE CALLER is the authorization, deliberately. The console
 * asks `requireScoreEntry` and three `assert*` scoping checks; the play
 * surface asks its own session and `canEnterScores`. Those questions have
 * genuinely different answers and must not be answered here, where a single
 * permissive default would open both doors at once.
 *
 * It still THROWS on a bad payload, a partial card that is not allowed and a
 * locked card, exactly as it did inside the action — this is a lift, not a
 * redesign, and the console's behaviour is asserted by tests that predate it.
 * A caller that would rather report than throw catches.
 */

/**
 * The card as saved, or the conflict that stopped it.
 *
 * A save that would land on top of somebody else's comes back as a CONFLICT
 * carrying both sides. Choosing between them is a person's job — this app does
 * not get to decide whose scorecard was right.
 */
export type SaveCardResult =
  | {
      ok: true;
      revision: string;
      /** The card's number now (`OrderAnswer`, `domain/save-order.ts`): what a page that says its order has seen from here on. */
      writeNo?: number;
      /**
       * The status the card now holds — REPORTED, not left to the caller to
       * work out.
       *
       * A save retracts a certification only when the numbers changed, which
       * is a rule with real subtlety in it (see `changed` below) and used to
       * have a second, cruder copy on the phone: the player's card assumed
       * every successful save de-certified. So a queued replay landing after
       * the player had signed — the ordinary end of a round entered with
       * patchy signal — turned the badge back to "entered" while the card on
       * the server stayed certified, and the screen contradicted the record it
       * was reporting.
       */
      status: string;
      /**
       * THE CARD AS THE ROW NOW HOLDS IT, read back from what the database
       * returned for the write — not the card that was sent (2026-10-25, the
       * honest card). A phone says a hole is "Sent" only where this says what
       * the phone says, so the word cannot be true of a send and false of the
       * record. Fitted to the round, as everything this file hashes is.
       */
      stored: (number | null)[];
      /** What the correction did to a knockout's draw, for staff alone: "" where it was asked and has no words, absent where it was not (`drawForStaff`). */
      said?: string;
      /** The marks the row now holds beside those strokes, per hole (`domain/pick-up-mark.ts`). */
      storedPickUps: PickUpMark[];
      /** The holes, by number, whose press here is an older one than what the card holds (`domain/save-order.ts`). Absent where there is none. */
      notIn?: number[];
    }
  | {
      ok: false;
      /**
       * Set where there is nothing to choose between, and these are the words: the card was drawn for another round
       * (`drawnForAnother`), nobody has chosen this round's course, or that course has no card to score it on (`courseNotChosenRefusal`).
       */
      refused?: string;
      /** With `refused`: the club has every figure of it on its record, so the phone may forget its copy (`scoresNotTaken`). */
      forGood?: true;
      /** With `refused`: only for now. The tee sheet is hidden, and the same card is taken once it is shown again. */
      waits?: true;
      /** The card's number now, and the holes in dispute, by number, where the save said its order (`OrderAnswer`). */
      writeNo?: number;
      disputed?: number[];
      /** Every hole in dispute was cleared by the club with the round: `conflict.words` are the ruled ones (`clearedByTheClubWords`). */
      clearedByTheClub?: true;
      conflict: {
        strokes: (number | null)[];
        /** What the stored card says of each of those holes: a chooser shows a pick-up as one, and Use theirs keeps it. */
        pickUps: PickUpMark[];
        revision: string;
        /** Set when the caller said what it READ: the holes in dispute, in words. */
        words?: string;
      };
    };

/** A stored card's strokes, fitted to the round — what was written, read back. */
export function storedCard(json: string, holes: number): (number | null)[] {
  let raw: unknown = [];
  try {
    raw = JSON.parse(json);
  } catch {
    raw = [];
  }
  const list = Array.isArray(raw) ? raw : [];
  return Array.from({ length: holes }, (_, i) => (typeof list[i] === "number" ? (list[i] as number) : null));
}

/** A payload of marks that is not one. Not told to reload: reloading discards the card just typed. */
const PICK_UPS_REFUSAL = "The picked-up holes didn't arrive as a list for this round, so nothing was saved. Your scores are still on this screen: press Save again.";

/** A hole marked picked up on a round whose card offers no pick-up (`offersPickUp`). */
export const NO_PICK_UP_HERE_REFUSAL = "Picking up is for a Stableford round.";

/** The strokes that were posted, as a card of this round, or the refusal that names the hole and the number (`strokeFault`). */
export function strokesSent(strokes: unknown, holes: number): (number | null)[] {
  const clean = cleanStrokes(strokes, holes);
  if (!clean) throw new ScoreRefused(strokeFault(strokes, holes));
  return clean;
}

/** What was said of each of those holes, or null where nothing was: a payload too, and it moves money and a handicap: refused, never repaired. */
export function marksSent(pickUps: unknown, clean: readonly (number | null)[], holes: number, firstHole: number): PickUpMark[] | null {
  if (pickUps === undefined) return null;
  const marks = cleanPickUpMarks(pickUps, holes);
  if (!marks) throw new ScoreRefused(PICK_UPS_REFUSAL);
  const bare = marks.includes(true) ? pickUpWithoutAFigure(clean, marks) : null;
  if (bare !== null) throw new ScoreRefused(`Hole ${holeNumber(bare, firstHole)} is marked picked up and has no score recorded for it. Press Picked up on that hole again.`);
  return marks;
}

/**
 * A NEW pick-up only where the round's card offers one. One already on the row comes back with every save of the card, so a round
 * whose scoring was changed after play began still takes the next hole.
 */
export function refuseANewPickUp(
  stage: { scoringBasis: string; format: string } | null,
  sent: { clean: readonly (number | null)[]; marks: readonly PickUpMark[] | null },
  stored: { strokes: readonly (number | null)[] | null; marks: readonly PickUpMark[] },
): void {
  const isNew = sent.marks?.some((m, i) => m === true && !(stored.marks[i] === true && stored.strokes?.[i] === sent.clean[i]));
  if (isNew && !offersPickUp(stage?.scoringBasis, stage?.format)) throw new ScoreRefused(NO_PICK_UP_HERE_REFUSAL);
}

/** A save whose row moved while it was judged is judged again; more than this is a row that will not settle. */
const TRIES = 8;
/** Every hole as the order of a save compares it: a pick-up with its figure, so one pressed again at a new figure is another press. */
const orderCells = (strokes: readonly (number | null)[], marks: readonly PickUpMark[]): SavedCell[] =>
  strokes.map((v, i) => (v == null ? null : marks[i] === true ? `P${v}` : v));

interface ScorecardToWrite {
  eventId: string;
  stageId: string;
  playerId: string;
  /** Unvalidated on purpose — see `cleanStrokes` below. */
  strokes: (number | null)[];
  settings: TournamentSettings;
  /** The caller's role, for `mayReportPartialCard` and nothing else. */
  role: "admin" | "assistant" | "player";
  /** Who saves it, by name: for the record, where the save takes a player's signature off the card. */
  by: string;
  /** The revision this caller last read. Omitted is an unconditional write. */
  expectedRevision?: string;
  /**
   * The card this caller READ before it changed anything. When given, only the
   * holes that differ from it are written, and only where the stored hole is
   * still the one it read (`writeWhatChanged`); a hole somebody else saved
   * since survives, and a hole both changed is refused with the newer value.
   * Omitted keeps the older rules above.
   */
  readCard?: (number | null)[];
  /**
   * What the caller SAYS of each hole it sends: `true` picked up, `false` holed out, `null` not said (A063,
   * `domain/pick-up-mark.ts`). Unvalidated, like `strokes`. Omitted says nothing: a hole whose figure this write
   * changes is then "not said", and every other hole keeps the mark it had.
   */
  pickUps?: unknown;
  /** The marks that went with `readCard`. Omitted when the caller was never told them. */
  readPickUps?: unknown;
  /** This door's numbers are holed scores (a typed card): a hole whose figure it changes was holed out. */
  figuresAre?: "holed";
  /** Which page sends it, and which press on each hole is its last (`domain/save-order.ts`). Omitted, or not one: judged by the rules above. */
  order?: SaidOrder;
}

/** `triesLeft` is this function's own: a row that moved between the read and the write is read, and the save judged, again. */
export async function writeScorecard(input: ScorecardToWrite, triesLeft = TRIES): Promise<SaveCardResult> {
  const { eventId, stageId, playerId, strokes, settings, role, by, expectedRevision, readCard, pickUps, readPickUps, figuresAre } = input;
  /**
   * A COMPLETED TOURNAMENT TAKES NO CARD, NEW OR EDITED (WA-7, Golf Pro ruling on Rule 20.2e): its result is final, and
   * Reopen is the way out. Asked HERE, at the sink, so no door (the console, the Round Code surface, a later one) can forget
   * it. The `rounds` scope read COMPLETION-ONLY, so a live event is never refused by this. Thrown, as the other refusals
   * in this file are, in the machine's own words (`lockRefusalWords`).
   */
  const completed = await refuseScoreWriteIfCompleted(eventId);
  if (completed) throw new ScoreRefused(completed);
  // Nor where nobody has chosen the round's course, nor its first where that course has no card to score it on. Answered and not
  // thrown, so the words survive a production build: the card stays on the phone that sent it.
  const noCourse = await courseNotChosenRefusal(stageId, null, scoreReader(role), "strokes");
  // The card itself. The guards above answer "may this person write here";
  // this answers "is this a scorecard at all". The (number | null)[] on the
  // signature is erased at runtime, and these strokes are summed straight into
  // gross, net and Stableford totals — so an out-of-range value does not sit
  // in a column, it lands on the leaderboard.
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { holes: true, nine: true, format: true, scoringBasis: true } });
  // The round and the player this card is for, as the one wrap of a card write asks them (A062).
  const round = { id: stageId, format: stage?.format ?? "" };
  const roundHoles = holesPlayed(stage?.holes);
  if (noCourse) {
    const row = await prisma.scorecard.findFirst({ where: { eventId, stageId, playerId }, select: { strokes: true, pickUpMarks: true } });
    const held = storedCard(row?.strokes ?? "[]", roundHoles);
    const heldMarks = storedPickUpMarks(row?.pickUpMarks ?? null, roundHoles);
    return { ok: false, refused: noCourse, conflict: { strokes: held, pickUps: heldMarks, revision: cardRevision(cardCells(held, heldMarks)) } };
  }
  // Names the hole and the number. "Reload the round and try again" was the
  // whole of it, and reloading DISCARDS the card — the advice was worse than
  // no advice on the one screen where a person has just typed eighteen
  // numbers. See `strokeFault`.
  let clean = strokesSent(strokes, roundHoles);
  // What the caller read is a payload like any other: validated at the boundary.
  const read = readCard === undefined ? null : cleanStrokes(readCard, roundHoles);
  if (readCard !== undefined && !read) throw new ScoreRefused(strokeFault(readCard, roundHoles));
  const firstHole = firstHoleForRound(stage);
  const readMarks = readPickUps === undefined ? null : cleanPickUpMarks(readPickUps, roundHoles);
  if (readPickUps !== undefined && !readMarks) throw new ScoreRefused(PICK_UPS_REFUSAL);
  const marks = marksSent(pickUps, clean, roundHoles, firstHole);
  const said: Said = marks ? { kind: "marks", marks } : figuresAre === "holed" ? { kind: "holed" } : { kind: "not-said" };

  if (!mayReportPartialCard(settings, role)) {
    const filled = clean.filter((s) => typeof s === "number" && s > 0).length;
    if (filled < clean.length) throw new ScoreRefused("Enter the full round, then submit it.");
  }

  // The card as already stored, which decides whether this write is allowed at
  // all. Scoped on eventId as well as the pair for the same reason the upsert
  // below needed assertEventStage/assertEventPlayer: the (stageId, playerId)
  // key is caller-supplied.
  //
  // Without this an approved card could be rewritten by the very person it
  // belongs to — a player in a self-scoring event overwriting an approved 82
  // with a 76, the row still reading `approvedBy: committee@club`, so the
  // approval vouched for numbers the committee never saw. Staff could do it
  // for anyone, `assertOwnCard` being a no-op for them. Correcting an approved
  // card goes back through `reopenScorecard`, which is organizer-only.
  const existing = await prisma.scorecard.findFirst({
    where: { eventId, stageId, playerId },
    select: { id: true, status: true, certifiedBy: true, strokes: true, pickUpMarks: true, writeNo: true, sends: true },
  });

  /**
   * HAS SOMEBODY ELSE WRITTEN THIS CARD SINCE THE CALLER READ IT?
   *
   * Only asked when the caller says what it was working from. A queued card
   * from a phone that was out of signal is the case this exists for; the
   * console's entry screen has the card in front of it and passes nothing.
   *
   * Refused rather than merged. Two people can disagree about a hole and
   * only one of them was standing there — picking a winner by timestamp is
   * how a scorer's correction disappears without anybody noticing.
   */
  /**
   * The stored card, fitted to the round before it is hashed.
   *
   * Every other producer of a revision hashes a ROUND-SIZED array — `me.ts`
   * says so explicitly ("sized the same way the client holds them, so the two
   * sides hash the same array rather than two shapes of it"), and the revision
   * returned below is computed from `clean`, which is fitted. This one read the
   * raw stored array, so any card written short — `importScores` slices to 18
   * without padding, so an organizer uploading the front nine at the turn
   * leaves nine elements — hashed a different shape from the one the phone
   * hashed. The next save from that phone came back as a conflict on a card
   * nobody had touched, naming a hole the committee never edited.
   */
  const storedStrokes = existing
    ? Array.from({ length: roundHoles }, (_, i) => {
        const raw = JSON.parse(existing.strokes) as (number | null)[];
        return raw[i] ?? null;
      })
    : null;
  const storedMarks = storedPickUpMarks(existing?.pickUpMarks ?? null, roundHoles);
  refuseANewPickUp(stage, { clean, marks }, { strokes: storedStrokes, marks: storedMarks });
  // Hashed as CELLS, so a pick-up and a score holed in the same figure are two cards. A card nobody marked a
  // pick-up on hashes as its strokes alone, exactly as every phone has always hashed it.
  const stored = storedStrokes ? cardRevision(cardCells(storedStrokes, storedMarks)) : "";

  /**
   * An empty revision is "there was no card when I loaded", NOT "no opinion".
   *
   * Normalised HERE rather than trusted from the caller, because the two
   * meanings are opposite and the falsy one silently selected the dangerous
   * behaviour. Omitting the argument gives `undefined` and still means an
   * unconditional write — that is the console, which has the card on screen.
   * An empty STRING can only come from a screen that loaded without one, and
   * that screen has everything to lose from an unconditional write.
   *
   * The player's card page now sends `NO_CARD_REVISION` explicitly, so this
   * covers a client that has not reloaded and any caller written later. A rule
   * enforced where the write happens cannot be forgotten by a caller.
   */
  const expected = expectedRevision === "" ? NO_CARD_REVISION : expectedRevision;

  /**
   * ONLY WHAT THIS CALLER CHANGED, ONLY IF STILL AS IT READ IT (6 Dec 2026).
   * See `writeWhatChanged`. Holes the caller did not touch keep their stored
   * value, so a phone's hole 5 survives a console save that read the card
   * before it landed.
   */
  let compareAndSwap = false;
  const base = storedStrokes ?? new Array<number | null>(roundHoles).fill(null);
  let cleanMarks: PickUpMark[];
  /**
   * A SAVE THAT SAYS ITS ORDER (`domain/save-order.ts`) is judged by that, hole by hole, in place of the two questions
   * above: a card named whole by its revision was read as it is stored, or it was another card.
   */
  const page = pageOf(input.order, roundHoles, stageId);
  // A card nobody has begun starts from what its last Clear left on the round (A082). Asked here, now that the card is known to
  // be missing: asked before it was looked for, a round scored and cleared in between would be judged as one nobody cleared.
  const onItsRound = { stageId, key: cardKey({ playerId }) };
  const begins = existing ? { writeNo: existing.writeNo, sends: readSends(existing.sends, roundHoles) } : await orderOfANewCard(prisma, onItsRound, roundHoles);
  const order: CardInOrder = { ...begins, before: orderCells(base, storedMarks) };
  let took: number[] = [];
  let named: { notIn?: number[] } = {};
  if (page) {
    const typed = clean;
    // A figure nothing is said of is the hole as it is stored, where the figure is the same.
    const asStored = (figure: number | null, i: number): SavedCell => (figure === base[i] ? order.before[i] : figure);
    const wasRead = read
      ? (readMarks ? orderCells(read, readMarks) : read.map(asStored))
      : expected === undefined || expected === (existing ? stored : NO_CARD_REVISION) ? order.before : null;
    const sentCells = typed.map((v, i) => (marks && marks[i] !== null ? orderCells([v], [marks[i]])[0] : asStored(v, i)));
    const verdict = judgeSave({ page, writeNo: order.writeNo, sends: order.sends, sent: sentCells, stored: order.before, read: wasRead });
    if (!verdict.ok) {
      const shown = (cell: SavedCell): CardCell => (typeof cell === "string" ? "P" : cell);
      const conflicts = verdict.disputed.map((index) => ({ index, read: null, theirs: shown(order.before[index]), mine: shown(sentCells[index]) }));
      // A hole the club cleared with the round is said as that, never as one "changed elsewhere" (Golf's ruling, 24 Dec 2026).
      const byAClear = await clearedByTheClub(prisma, onItsRound, order, verdict.disputed);
      const words = byAClear ? clearedByTheClubWords(conflicts.map(({ index, mine }) => ({ index, mine, now: null })), firstHole) : cardConflictWords(conflicts, firstHole);
      return { ok: false, writeNo: order.writeNo, ...namedDisputed(verdict.disputed, firstHole), ...(byAClear ? { clearedByTheClub: true as const } : {}), conflict: { strokes: base, pickUps: storedMarks, revision: stored, words } };
    }
    named = namedNotIn(stageId, verdict.notIn, firstHole);
    // Every press here is an old one, or there is none: nothing is written, so nothing about the card is asked.
    if (verdict.took.length === 0) {
      return { ok: true, revision: cardRevision(cardCells(base, storedMarks)), status: existing?.status ?? "entered", stored: base, storedPickUps: storedMarks, writeNo: order.writeNo, ...named };
    }
    clean = base.map((v, i) => (verdict.write.includes(i) ? typed[i] : v));
    const saidHere: Said = said.kind === "marks" ? { kind: "marks", marks: said.marks.map((m, i) => (verdict.took.includes(i) ? m : null)) } : said;
    cleanMarks = marksAfterWrite({ storedStrokes: base, storedMarks, written: clean, said: saidHere });
    took = verdict.took;
    compareAndSwap = true;
  } else if (read) {
    const verdict = writeMarkedCard({ read, readMarks, sent: clean, said, stored: base, storedMarks });
    if (!verdict.ok) {
      return {
        ok: false,
        writeNo: order.writeNo,
        conflict: {
          strokes: base,
          pickUps: storedMarks,
          revision: stored,
          words: cardConflictWords(verdict.conflicts, firstHole),
        },
      };
    }
    clean = verdict.card;
    cleanMarks = verdict.marks;
    compareAndSwap = true;
  } else {
    cleanMarks = marksAfterWrite({ storedStrokes: base, storedMarks, written: clean, said });
  }
  const revision = cardRevision(cardCells(clean, cleanMarks));

  if (!page && expected && existing && storedStrokes) {
    /**
     * A CARD THAT SAYS WHAT IS ALREADY STORED OVERWRITES NOTHING (2026-10-13).
     *
     * A conflict is there to stop one card replacing another unseen. When the
     * card arriving IS the card stored, there is nothing to replace and
     * nothing to choose between — yet it was refused all the same whenever
     * the phone's revision was behind, which it is after its own previous
     * send: the same card sent twice (signal returning as the pause after a
     * tap ran out), or signed a moment after its last hole went up. The
     * player was shown two identical cards and asked which was right.
     *
     * The paragraph further down already says it — "saving the SAME strokes
     * twice is not a conflict" — and this is where that is made true.
     */
    if (overwritesUnseen(expected, stored, revision)) {
      return { ok: false, writeNo: order.writeNo, conflict: { strokes: storedStrokes, pickUps: storedMarks, revision: stored } };
    }
  }
  if (existing && isCardLocked(existing.status)) throw new ScoreRefused(LOCKED_CARD_REFUSAL);

  /**
   * Only a card whose NUMBERS changed retracts its certification.
   *
   * This applied `statusAfterEdit` to every write, so rewriting a card with
   * the identical eighteen numbers set it back from certified to entered and
   * blanked the signature. Two ways that happened for real: the console's
   * group save loops over every player in the tee group with any score and
   * re-saves each unchanged card, silently de-certifying somebody who signed
   * on their phone twenty minutes earlier; and the retry queue could replay a
   * card up to fifteen seconds after `certifyScorecard` had already signed it,
   * while the screen still read "Certified. It's with the committee now."
   *
   * The rest of the file already treats an identical write as no change —
   * `cardRevision` is content-derived precisely so that "saving the SAME
   * strokes twice is not a conflict". The two mechanisms disagreed about
   * whether an identical write was a change; now they do not.
   *
   * A MARK IS PART OF WHAT WAS SIGNED (A063): whether a 6 was holed or picked up moves a skin and the club handicap
   * record, so a change to the marks alone retracts a signature too.
   */
  const changed =
    !existing ||
    revision !== stored ||
    // A pick-up's cell is "P" whatever its figure, so the figures are asked for themselves.
    clean.some((v, i) => (v ?? null) !== (storedStrokes?.[i] ?? null)) ||
    cleanMarks.some((m, i) => m !== storedMarks[i]);
  const reset = existing && changed ? statusAfterEdit(existing.status) : null;

  /**
   * EVERY CARD GOES THROUGH `swapCard`: conditional on the row still being the one
   * compared above, so a save landing in between makes the update match nothing and
   * the caller is told, never overwritten. The revision alone used to be compared and
   * the card then upserted over whatever had landed since: two phones saving at once
   * lost one of them, and both read "Sent" (H9 F8, 13 Dec 2026).
   *
   * A caller that names no card it was built on writes it WHOLE, over whatever is
   * there: that is what it asks for. It was the one upsert left, and it wiped what is
   * kept of a press taken a moment before it, so an older press still on its way then
   * landed (24 Dec 2026). It swaps too, and goes again where the row has moved.
   */
  const swapped = await swapCard({ eventId, round, playerId, by, existing, clean, cleanMarks, reset, roundHoles, order, page, took, mayAskAgain: triesLeft > 1, whole: !compareAndSwap && !expected });
  if (swapped === "again") return writeScorecard(input, triesLeft - 1);
  return swapped.ok ? { ...swapped, ...named } : swapped;
}

/**
 * The compare-and-swap write of a card (see `writeWhatChanged`): updates the row
 * only while it still holds the strokes AND the marks that were compared, and creates a first
 * card only where nobody has made one (the unique key refuses a second). When the
 * row moved, answers a conflict carrying the card as it is now; otherwise freezes
 * the round's handicaps and answers as the upsert path does.
 */
async function swapCard(input: {
  eventId: string;
  round: { id: string; format: string };
  playerId: string;
  by: string;
  existing: { id: string; status: string; certifiedBy: string; strokes: string; pickUpMarks: string | null; sends: string } | null;
  clean: (number | null)[];
  cleanMarks: PickUpMark[];
  reset: string | null;
  roundHoles: number;
  order: CardInOrder;
  page: Page | null;
  took: number[];
  mayAskAgain: boolean;
  /** The caller names no card it was built on: its own goes over whatever is there, so a row that moved is only read again. */
  whole: boolean;
}): Promise<SaveCardResult | "again"> {
  const { eventId, round, playerId, by, existing, clean, cleanMarks, reset, roundHoles, order, page, took, mayAskAgain, whole } = input;
  const after = orderCells(clean, cleanMarks);
  const stageId = round.id;
  const pickUpMarks = pickUpMarksColumn(cleanMarks);
  // The strokes compared: the swap lands only while the row still holds them, so they are exactly what it replaced.
  const before = async () => (existing ? storedCard(existing.strokes, roundHoles) : null);
  // A first card whose round was cleared between its judging and its write is not made (`firstCardOf`): it is judged again.
  const clearedSince = (e: unknown): false => {
    if (e instanceof ClearedSince) return false;
    throw e;
  };
  const landed = await scoreWrite(eventId, round, { teamId: null, playerIds: [playerId], card: clean, before }, async (db) => {
    if (existing) {
      const won = await db.scorecard.updateMany({
        // Its status too: a signature or an approval landing in the gap was given for the card it was given for.
        // And what is kept of its presses, so an older press never lands over one taken a moment ago.
        where: { id: existing.id, strokes: existing.strokes, pickUpMarks: existing.pickUpMarks, status: existing.status, sends: existing.sends },
        data: {
          strokes: JSON.stringify(clean),
          pickUpMarks,
          ...stampsOf(order, after, page, took),
          // New strokes retract a certification given for the old ones — the same
          // rule the match path applies, where any score edit drops the result back
          // to pending. certifyScorecard re-signs it a moment later on the one
          // screen that saves and certifies together, so the marker's own flow is
          // unaffected.
          ...(reset ? { status: reset, certifiedBy: "", certifiedAt: null } : {}),
        },
      });
      return { landed: won.count > 0, result: won.count > 0 };
    }
    // A first card the unique key refuses did not land. Skipped rather than caught, so a refusal inside
    // `scoreWrite`'s transaction (Best Ball) never aborts it.
    // On the transaction `firstCardOf` hands back: this write's own, or one opened for the insert and the second look.
    const made = await firstCardOf(db, { stageId, key: cardKey({ playerId }) }, order.writeNo, (db) =>
      db.scorecard.createMany({ data: [{ eventId, stageId, playerId, strokes: JSON.stringify(clean), pickUpMarks, ...stampsOfTheFirst(order, after, page, took) }], skipDuplicates: true }),
    );
    return { landed: made, result: made };
  }).catch(clearedSince);
  if (!landed) {
    const now = await prisma.scorecard.findFirst({ where: { eventId, stageId, playerId }, select: { strokes: true, pickUpMarks: true, status: true, writeNo: true, sends: true } });
    // A save that says its order is judged on the card as it is now. So is any other where nothing moved but what is kept of the presses.
    const onlyAPress = !!now && !!existing && now.strokes === existing.strokes && now.pickUpMarks === existing.pickUpMarks && now.status === existing.status && now.sends !== existing.sends;
    if (mayAskAgain && (page !== null || whole || onlyAPress)) return "again";
    const theirs = storedCard(now?.strokes ?? "[]", roundHoles);
    const theirMarks = storedPickUpMarks(now?.pickUpMarks ?? null, roundHoles);
    // The same card from two phones is no disagreement: it is in.
    if (now && cardRevision(theirs) === cardRevision(clean) && theirMarks.every((m, i) => m === cleanMarks[i])) {
      return { ok: true, revision: cardRevision(cardCells(theirs, theirMarks)), status: now.status, stored: theirs, storedPickUps: theirMarks, writeNo: now.writeNo };
    }
    return {
      ok: false,
      writeNo: now?.writeNo ?? order.writeNo,
      conflict: {
        strokes: theirs,
        pickUps: theirMarks,
        revision: cardRevision(cardCells(theirs, theirMarks)),
        words: "This card was changed elsewhere while you were saving. Nothing was overwritten.",
      },
    };
  }
  // The round is now being scored, so what it is scored against stops moving.
  // After the write, never before: a card that failed validation above did not
  // start a round. An empty save does not either — see isReturnedCard.
  if (isReturnedCard(clean)) await freezeRoundHandicaps(eventId, stageId);
  else await handicapsFollowAgain(eventId, stageId);
  // The write above blanked whose signature it was, so the record says it: whose card, which round, who had signed.
  if (existing && reset) {
    // Never an address: a signature made signed in is kept under one, and the record is read on screen.
    const signedAs = existing.certifiedBy || "Somebody";
    const signer = signedAs.includes("@") ? "Somebody signed in" : signedAs;
    await logAudit(eventId, "card.open", `${playerId}'s ${await roundWordsFor(eventId, stageId)} card changed after it was certified, so it is not certified now. ${signer} had certified it.`, { actor: by });
  }
  // What the row holds: this landed only while the row still said `existing.status`, and wrote the rest.
  const status = reset ?? existing?.status ?? "entered";
  const writeNo = existing ? numberAfter(order, after) : order.writeNo + 1;
  return { ok: true, revision: cardRevision(cardCells(clean, cleanMarks)), status, stored: clean, storedPickUps: cleanMarks, writeNo };
}

/**
 * A ROUND THE COMMITTEE HAS CLOSED TAKES NO MORE CARDS FROM PLAYERS
 * (2026-10-08). "This round is finished" tells the board the round is over and
 * shows anybody without a card without a place; a player saving one afterwards
 * put themselves back on it, undoing the close without anybody deciding to.
 * Players only — the console's `assertMayKeepCard` and the Round Code surface
 * call it; staff are exempt, as with the cut: the committee corrects, or
 * reopens the round.
 */
export async function assertRoundOpen(eventId: string, stageId: string): Promise<void> {
  const refused = await roundClosedRefusal(eventId, stageId);
  if (refused) throw new ScoreRefused(refused);
}

/** The ONE sentence a closed round gives a player (B128). */
export const ROUND_CLOSED_REFUSAL = "The committee has closed this round, so nothing was saved. If a score is missing or wrong, tell the committee.";

/** `ROUND_CLOSED_REFUSAL` while the round is closed, else null: the answer `assertRoundOpen` throws and `mayWriteMatch` returns. */
export async function roundClosedRefusal(eventId: string, stageId: string): Promise<string | null> {
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { closedAt: true } });
  return stage?.closedAt ? ROUND_CLOSED_REFUSAL : null;
}

/**
 * Refuses a signature or a dispute on a round whose cards are not signed — a
 * casual round, see `signsCards`. Every door into either act comes through
 * here: `certifyCard` for the console, the player card and the Round Code,
 * and `disputeScorecard` for the one way to say a card is wrong.
 */
export async function assertSignsCards(eventId: string): Promise<void> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { shape: true } });
  if (event && !signsCards(event.shape)) throw new ScoreRefused(NO_SIGNING_REFUSAL);
}

/**
 * Signing a card — Rule 3.3b, and the same three lines wherever it is done.
 *
 * Lifted out of `certifyScorecard` for the reason that action already states:
 * "the three doors into this row cannot drift apart again". There is a fourth
 * now — the Round Code surface, which had no way to sign at all, so every card
 * a charity day's field submitted arrived at the committee reading "Not
 * certified yet" and had to be waved through with "Approve anyway". The screen
 * cited Rule 3.3b while the app gave the field no way to satisfy it.
 *
 * WHO may sign is NOT decided here, deliberately, for the same reason
 * `writeScorecard` leaves authorization to its callers: the console asks
 * `requireScoreEntry` and `assertOwnCard`, the play surface asks its own
 * session, and a single answer would let one of them through the other's door.
 *
 * `by` is whatever identifies the signer to a person reading the card later —
 * an email from the console, a player's name from a round code. It is a record
 * of who said the scores were right, not a credential.
 *
 * A SIGNATURE IS FOR THE CARD THAT WAS READ (26 Dec 2026). A phone saves its card and then signs it, and a hole from a marker, a
 * correction from the desk or a file may land between the two: it was signed unseen, under the player's name. So the phone sends
 * the revision of the card on its screen (`shown`), and where the club holds another card nothing is signed. The revision and not
 * the card's number: a file changes a card and leaves its number. A page from before this sends none and signs what the club holds.
 *
 * AND IT IS A PRESS ON EVERY HOLE (`stampsOfTheWhole`), so the card's number moves: it is answered, for the page to say it has seen.
 */
export async function certifyCard(input: {
  eventId: string;
  stageId: string;
  playerId: string;
  by: string;
  /** Posted, so unvalidated: anything but a string is a page that says none. */
  shown?: unknown;
}): Promise<{ writeNo: number }> {
  await assertSignsCards(input.eventId);
  // Scoped on eventId as well as the pair: the (stageId, playerId) unique key
  // is caller-supplied, and without the event in the filter it would name a
  // row in any tournament. Same hole that saveScorecard had.
  const asRead = { id: true, status: true, strokes: true, pickUpMarks: true, writeNo: true, sends: true } as const;
  const [card, stage] = await Promise.all([
    prisma.scorecard.findFirst({ where: { eventId: input.eventId, stageId: input.stageId, playerId: input.playerId }, select: asRead }),
    prisma.stage.findUnique({ where: { id: input.stageId }, select: { holes: true } }),
  ]);
  if (!card) throw new ScoreRefused("There's no card to certify yet.");
  // An approved card is the committee's, not the marker's, to change. Shared
  // with the write above and with `disputeScorecard` so the doors into this
  // row cannot drift apart.
  if (isCardLocked(card.status)) throw new ScoreRefused(LOCKED_CARD_REFUSAL);

  const holes = holesPlayed(stage?.holes);
  const strokes = storedCard(card.strokes, holes);
  const marks = storedPickUpMarks(card.pickUpMarks, holes);
  if (typeof input.shown === "string" && input.shown !== cardRevision(cardCells(strokes, marks))) throw new ScoreRefused(CARD_CHANGED_BEFORE_SIGNING);

  // Signed only while it is the card just read: an approval or a score landing in between is not signed over. What is kept of its
  // presses is named too, so none is written over; where nothing else moved, it is the same card, and is signed over them as they are.
  let now = card;
  const before = orderCells(strokes, marks);
  for (let triesLeft = TRIES; ; triesLeft -= 1) {
    const asItWasRead = { id: card.id, status: card.status, strokes: card.strokes, pickUpMarks: card.pickUpMarks, sends: now.sends };
    const signed = await prisma.scorecard.updateMany({
      where: asItWasRead,
      data: { status: "certified", certifiedBy: input.by, certifiedAt: new Date(), ...stampsOfTheWhole({ writeNo: now.writeNo, sends: readSends(now.sends, holes), before }) },
    });
    if (signed.count > 0) break;
    const moved = await prisma.scorecard.findUnique({ where: { id: card.id }, select: asRead });
    if (moved && isCardLocked(moved.status)) throw new ScoreRefused(LOCKED_CARD_REFUSAL);
    const sameFigures = moved !== null && moved.strokes === card.strokes && moved.pickUpMarks === card.pickUpMarks;
    if (sameFigures && moved.status === card.status && triesLeft > 1) {
      now = moved;
      continue;
    }
    // The same press arriving twice: it is signed, as it stands.
    if (sameFigures && moved.status === "certified") return { writeNo: moved.writeNo };
    throw new ScoreRefused(CARD_CHANGED_BEFORE_SIGNING);
  }
  // A card that was in dispute counts again.
  if (card.status === "disputed") {
    const { drawAgainIfClosed } = await import("./knockout-result");
    await drawAgainIfClosed(input.eventId, input.stageId);
  }
  return { writeNo: now.writeNo + 1 };
}

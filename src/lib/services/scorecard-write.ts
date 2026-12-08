import "server-only";
import { prisma } from "@/lib/db";
import { cardRevision, overwritesUnseen, NO_CARD_REVISION } from "@/lib/domain/pending-card";
import { cleanStrokes, strokeFault } from "@/lib/domain/score-payload";
import { isCardLocked, statusAfterEdit, LOCKED_CARD_REFUSAL } from "@/lib/domain/card-approval";
import { mayReportPartialCard, type TournamentSettings } from "@/lib/tournament-settings";
import { freezeRoundHandicaps } from "@/lib/services/round-handicap";
import { refuseScoreWriteIfCompleted } from "@/lib/services/tournament-status";
import { isReturnedCard } from "@/lib/domain/round-handicap";
import { holesPlayed } from "../domain/handicap";
import { writeWhatChanged, cardConflictWords } from "../domain/card-write";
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
    }
  | {
      ok: false;
      conflict: {
        strokes: (number | null)[];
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

/**
 * How many times a save is tried from a fresh read when the card's STATUS moved between the read and the write (a
 * signature or a dispute landing in those milliseconds; FA4). An approval never goes round again: it is refused. Three
 * misses in a row is a card being changed faster than it can be read, and that is said rather than looped on.
 */
const CARD_WRITE_ATTEMPTS = 3;

/** Said when a write found the card changed under it and wrote nothing (the compare-and-swap, and FA4's last try). */
const CHANGED_WHILE_SAVING = "This card was changed elsewhere while you were saving. Nothing was overwritten.";

/** A conditional write that matched nothing because the card's status moved (not its strokes): read again and retry. */
const STATUS_MOVED = Symbol("the card's status moved between the read and the write");

/**
 * The card as it is NOW, after a conditional write matched nothing — and the locked-card refusal if the committee
 * approved it meanwhile (FA4). Asked of the row, never of the read the write was conditional on: that read is exactly
 * what went stale.
 */
async function cardSinceTheRead(eventId: string, stageId: string, playerId: string) {
  const now = await prisma.scorecard.findFirst({ where: { eventId, stageId, playerId }, select: { status: true, strokes: true } });
  if (now && isCardLocked(now.status)) throw new Error(LOCKED_CARD_REFUSAL);
  return now;
}

export async function writeScorecard(input: {
  eventId: string;
  stageId: string;
  playerId: string;
  /** Unvalidated on purpose — see `cleanStrokes` below. */
  strokes: (number | null)[];
  settings: TournamentSettings;
  /** The caller's role, for `mayReportPartialCard` and nothing else. */
  role: "admin" | "assistant" | "player";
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
},
/** Internal: which try this is after the status moved under a write (`CARD_WRITE_ATTEMPTS`). Callers pass nothing. */
attempt = 1): Promise<SaveCardResult> {
  const { eventId, stageId, playerId, strokes, settings, role, expectedRevision, readCard } = input;
  /**
   * A COMPLETED TOURNAMENT TAKES NO CARD, NEW OR EDITED (WA-7, Golf Pro ruling on Rule 20.2e): its result is final, and
   * Reopen is the way out. Asked HERE, at the sink, so no door (the console, the Round Code surface, a later one) can forget
   * it. The `rounds` scope read COMPLETION-ONLY, so a live event is never refused by this. Thrown, as the other refusals
   * in this file are, in the machine's own words (`lockRefusalWords`).
   */
  const completed = await refuseScoreWriteIfCompleted(eventId);
  if (completed) throw new Error(completed);
  // The card itself. The guards above answer "may this person write here";
  // this answers "is this a scorecard at all". The (number | null)[] on the
  // signature is erased at runtime, and these strokes are summed straight into
  // gross, net and Stableford totals — so an out-of-range value does not sit
  // in a column, it lands on the leaderboard.
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { holes: true, nine: true } });
  const roundHoles = holesPlayed(stage?.holes);
  let clean = cleanStrokes(strokes, roundHoles);
  // Names the hole and the number. "Reload the round and try again" was the
  // whole of it, and reloading DISCARDS the card — the advice was worse than
  // no advice on the one screen where a person has just typed eighteen
  // numbers. See `strokeFault`.
  if (!clean) throw new Error(strokeFault(strokes, roundHoles));
  // What the caller read is a payload like any other: validated at the boundary.
  const read = readCard === undefined ? null : cleanStrokes(readCard, roundHoles);
  if (readCard !== undefined && !read) throw new Error(strokeFault(readCard, roundHoles));

  if (!mayReportPartialCard(settings, role)) {
    const filled = clean.filter((s) => typeof s === "number" && s > 0).length;
    if (filled < clean.length) throw new Error("Enter the full round, then submit it.");
  }

  // The card as already stored, which decides whether this write is allowed at
  // all. Scoped on eventId as well as the pair for the same reason the write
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
    select: { id: true, status: true, strokes: true },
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
  const stored = storedStrokes ? cardRevision(storedStrokes) : "";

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
  if (read) {
    const base = storedStrokes ?? new Array<number | null>(roundHoles).fill(null);
    const verdict = writeWhatChanged({ read, sent: clean, stored: base });
    if (!verdict.ok) {
      return {
        ok: false,
        conflict: {
          strokes: base,
          revision: stored,
          words: cardConflictWords(verdict.conflicts, stage?.nine === "back" ? 10 : 1),
        },
      };
    }
    clean = verdict.card;
    compareAndSwap = true;
  }

  if (expected && existing && storedStrokes) {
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
    if (overwritesUnseen(expected, stored, cardRevision(clean))) {
      return { ok: false, conflict: { strokes: storedStrokes, revision: stored } };
    }
  }
  if (existing && isCardLocked(existing.status)) throw new Error(LOCKED_CARD_REFUSAL);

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
   */
  const changed = !existing || cardRevision(clean) !== stored;
  const reset = existing && changed ? statusAfterEdit(existing.status) : null;

  /**
   * A caller that said what it READ writes through `swapCard`: conditional on
   * the row still being the one compared above, so a save landing in between
   * makes the update match nothing and the caller is told, never overwritten.
   * The plain write below is every other caller's.
   */
  /**
   * THE LOCK ABOVE HOLDS ONLY IF THE WRITE ASKS IT AGAIN (FA4, 8 Dec 2026). The status was checked on a READ, and an
   * approval landing between that read and the write used to be written over: the strokes replaced under
   * `approvedBy`, and `reset` worked out from the stale status (a signature given meanwhile kept vouching for numbers
   * its player never saw). So both writes below are conditional on the status this read saw — the update's WHERE
   * names it, and a first card is a create the unique key refuses a second of. When the row moved, the write matches
   * nothing: an approval is refused in the locked-card words (thrown, so a phone keeps its holes on the device, see
   * `usePendingCard`), and any other move is tried again from a fresh read.
   */
  const raced = async (): Promise<SaveCardResult> => {
    await cardSinceTheRead(eventId, stageId, playerId);
    if (attempt >= CARD_WRITE_ATTEMPTS) throw new Error(CHANGED_WHILE_SAVING);
    return writeScorecard(input, attempt + 1);
  };

  if (compareAndSwap) {
    const swapped = await swapCard({ eventId, stageId, playerId, existing, clean, reset, roundHoles });
    return swapped === STATUS_MOVED ? raced() : swapped;
  }

  let saved: { status: string; strokes: string };
  try {
    saved = existing
      ? await prisma.scorecard.update({
          where: { id: existing.id, status: existing.status },
          // New strokes retract a certification given for the old ones — the same
          // rule the match path applies, where any score edit drops the result back
          // to pending. certifyScorecard re-signs it a moment later on the one
          // screen that saves and certifies together, so the marker's own flow is
          // unaffected.
          data: {
            strokes: JSON.stringify(clean),
            ...(reset ? { status: reset, certifiedBy: "", certifiedAt: null } : {}),
          },
        })
      : await prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: JSON.stringify(clean) } });
  } catch (e) {
    // P2025: the row no longer holds the status read (or is gone). P2002: somebody made the first card meanwhile.
    const code = (e as { code?: string })?.code;
    if (code !== "P2025" && code !== "P2002") throw e;
    return raced();
  }
  // The round is now being scored, so what it is scored against stops moving.
  // After the write, never before: a card that failed validation above did not
  // start a round. An empty save does not either — see isReturnedCard.
  if (isReturnedCard(clean)) await freezeRoundHandicaps(eventId, stageId);

  // The revision this write produced, so the caller can keep working from
  // it rather than having to re-read the card to save again.
  // Derived from what was just written, so the caller can keep saving from it
  // without re-reading the card.
  //
  // The status comes off the ROW the write returned, not from re-applying
  // `reset` here. Re-deriving it would be a third copy of the same rule, and
  // the second copy is what this is fixing.
  return { ok: true, revision: cardRevision(clean), status: saved.status, stored: storedCard(saved.strokes, roundHoles) };
}

/**
 * The compare-and-swap write of a card (see `writeWhatChanged`): updates the row
 * only while it still holds the strokes that were compared, and creates a first
 * card only where nobody has made one (the unique key refuses a second). When the
 * row moved, answers a conflict carrying the card as it is now; otherwise freezes
 * the round's handicaps and answers as the plain path does. Answers `STATUS_MOVED` when only the status moved.
 */
async function swapCard(input: {
  eventId: string;
  stageId: string;
  playerId: string;
  existing: { id: string; status: string; strokes: string } | null;
  clean: (number | null)[];
  reset: string | null;
  roundHoles: number;
}): Promise<SaveCardResult | typeof STATUS_MOVED> {
  const { eventId, stageId, playerId, existing, clean, reset, roundHoles } = input;
  let landed = true;
  if (existing) {
    // The status read too, not only the strokes (FA4): an approval landing in between matches nothing.
    const won = await prisma.scorecard.updateMany({
      where: { id: existing.id, strokes: existing.strokes, status: existing.status },
      data: {
        strokes: JSON.stringify(clean),
        ...(reset ? { status: reset, certifiedBy: "", certifiedAt: null } : {}),
      },
    });
    landed = won.count > 0;
  } else {
    try {
      await prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: JSON.stringify(clean) } });
    } catch (e) {
      if ((e as { code?: string })?.code !== "P2002") throw e;
      landed = false;
    }
  }
  if (!landed) {
    // Approved meanwhile: refused in the locked-card words (thrown by `cardSinceTheRead`).
    const now = await cardSinceTheRead(eventId, stageId, playerId);
    // Only the status moved (a signature, a dispute): the holes compared still stand, so the caller reads again.
    if (existing && now && now.strokes === existing.strokes) return STATUS_MOVED;
    const theirs = storedCard(now?.strokes ?? "[]", roundHoles);
    return {
      ok: false,
      conflict: {
        strokes: theirs,
        revision: cardRevision(theirs),
        words: CHANGED_WHILE_SAVING,
      },
    };
  }
  // The round is now being scored (see `isReturnedCard`), as after the plain write above.
  if (isReturnedCard(clean)) await freezeRoundHandicaps(eventId, stageId);
  const status = reset ?? existing?.status ?? "entered";
  return { ok: true, revision: cardRevision(clean), status, stored: clean };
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
  if (refused) throw new Error(refused);
}

/** The ONE sentence a closed round gives a player (B128). */
export const ROUND_CLOSED_REFUSAL = "The committee has closed this round, so no more scores can be entered for it.";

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
  if (event && !signsCards(event.shape)) throw new Error(NO_SIGNING_REFUSAL);
}

/**
 * Said when a flag found the card's status moving under it on every try and flagged nothing (FA4b). One copy for both
 * doors that flag a stroke card: the committee's `disputeScorecard` and the player's round-code `disputePlayCard`.
 */
export const CHANGED_WHILE_DISPUTING = "This card was changed elsewhere while you were flagging it. Nothing was overwritten.";

/** How many times a flag is tried from a fresh read when the card's status moved under it (as `CARD_WRITE_ATTEMPTS`). */
export const DISPUTE_ATTEMPTS = CARD_WRITE_ATTEMPTS;

/** Said when a signature found the card changed under it on every try and signed nothing (FA4b). */
const CHANGED_WHILE_SIGNING = "This card was changed elsewhere while you were signing it. Nothing was overwritten.";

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
 */
export async function certifyCard(input: {
  eventId: string;
  stageId: string;
  playerId: string;
  by: string;
}): Promise<void> {
  await assertSignsCards(input.eventId);
  /**
   * THE SIGNATURE IS CONDITIONAL ON THE STATUS ITS LOCK CHECK READ (FA4b, 8 Dec 2026), as `writeScorecard`'s write is
   * (FA4). The update used to be keyed on the id alone, so a committee approval landing between the read and the
   * write was written over: "approved" became "certified" again and the card dropped out of the results with
   * `approvedBy` still on it. Now a moved row matches nothing and is read again: approved meanwhile is refused in the
   * locked-card words, any other move (a dispute, a save) is signed from the fresh read, at most
   * `CARD_WRITE_ATTEMPTS` times.
   */
  for (let attempt = 1; ; attempt++) {
    // Scoped on eventId as well as the pair: the (stageId, playerId) unique key
    // is caller-supplied, and without the event in the filter it would name a
    // row in any tournament. Same hole that saveScorecard had.
    const card = await prisma.scorecard.findFirst({
      where: { eventId: input.eventId, stageId: input.stageId, playerId: input.playerId },
      select: { id: true, status: true },
    });
    if (!card) throw new Error("There's no card to certify yet.");
    // An approved card is the committee's, not the marker's, to change. Shared
    // with the write above and with `disputeScorecard` so the doors into this
    // row cannot drift apart.
    if (isCardLocked(card.status)) throw new Error(LOCKED_CARD_REFUSAL);

    const signed = await prisma.scorecard.updateMany({
      where: { id: card.id, status: card.status },
      data: { status: "certified", certifiedBy: input.by, certifiedAt: new Date() },
    });
    if (signed.count === 1) return;
    if (attempt >= CARD_WRITE_ATTEMPTS) throw new Error(CHANGED_WHILE_SIGNING);
  }
}

/**
 * A COMMITTEE'S "APPROVE ALL CLEAN" APPROVES ONLY THE CARDS AS IT JUDGED THEM (FA4b, 8 Dec 2026).
 *
 * `approveRound` reads the round's cards, splits them with `reviewCards`, and approves the clean ones. The approval
 * was an `updateMany` on the ids alone, so a card that changed between the read and the write was approved as it is
 * NOW, not as it was judged: a dispute landing in between was swept into the results (the rubber stamp the split
 * exists to prevent), new numbers nobody had signed were accepted, and an approval given meanwhile by someone else
 * had its `approvedBy` written over.
 *
 * So the write names, per card, the status and the strokes it was judged on — one statement, so the database checks
 * each row as it writes it. A card that moved matches nothing and is NOT approved by this press; it is read again
 * and, when it is now an exception (disputed, short, unsigned, approved), reported as one. A card that moved and is
 * still clean is left for the committee's next press, which sees it as it is now. Answers which ids were approved.
 */
export async function approveJudgedCards(input: {
  judged: { id: string; status: string; strokes: string }[];
  by: string;
}): Promise<{ approved: string[] }> {
  if (!input.judged.length) return { approved: [] };
  // The rows THIS statement wrote, returned by it: never worked out afterwards from a count or a re-read.
  const won = await prisma.scorecard.updateManyAndReturn({
    where: { OR: input.judged.map((c) => ({ id: c.id, status: c.status, strokes: c.strokes })) },
    data: { status: "approved", approvedBy: input.by, approvedAt: new Date() },
    select: { id: true },
  });
  return { approved: won.map((c) => c.id) };
}

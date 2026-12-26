import "server-only";
import { prisma } from "@/lib/db";
import { matchStartsFor } from "@/lib/services/match-start";
import { markScoreDay } from "@/lib/services/score-day";
import { tapConflictWords, writeWhatChanged } from "@/lib/domain/card-write";
import type { Pressing } from "@/lib/domain/concession-stands";
import { asDrawn, STAMPED, stillThisDraw, type Sides } from "@/lib/domain/drawn-as-seen";
import { keptUnder } from "@/lib/domain/entry-under";
import { matchIsOver } from "@/lib/domain/match";
import { MATCH_CHANGED_ELSEWHERE, SIGNED_OFF_MATCH_REFUSAL } from "@/lib/domain/pending-card";
import { hasTypedResultMark, readResultOnly } from "@/lib/domain/result-only";
import { judgeSave, ownLaterScore, readSends, sendsAfter, sendsColumn, wholeIsOwn, withTheCardsPresses, type Page, type Sends } from "@/lib/domain/save-order";
import { cleanHoleResults } from "@/lib/domain/score-payload";
import { overTheConcession, recordConcession, type ConcessionTerms } from "@/lib/services/concession-kept";
import { pressesOnTheCards } from "@/lib/services/match-started-from";
import { keepThePress, namedDisputed, namedNotIn, namedOwn, pageOf, type SaidOrder } from "@/lib/services/save-order";
import { isResultWrittenOut } from "@/lib/domain/typed-result";
import type { HoleResult } from "@/lib/domain/types";

/**
 * WHO WON EACH HOLE, TAPPED ON A PHONE: ONLY THE HOLES THIS PHONE CHANGED ARE WRITTEN (C2, 12 Dec 2026).
 *
 * Anybody in a match may tap its card, so two phones hold it at once. Each sent every hole it had, and the older phone's
 * blanks wiped what the other had tapped since, with nobody told. The round code (`savePlayMatchHoles`) and the player
 * app (`keepMyMatchHoles`) both come here now, saying the card they READ; the rule is every card's (`writeWhatChanged`).
 * A hole two phones gave different results is for the two sides to agree (Rule 3.2d), so nothing is written and the match
 * as it stands goes back to be asked about.
 *
 * A FINAL RESULT IS NOT HOLES (QS2): a row that came in as a winner and a margin holds that margin written out, so a phone
 * that had not read it is refused and shown nothing to merge: taking those holes onto its card would make a card nobody
 * played. A phone that HAD read it starts from a blank card, and its first tap replaces the result whole.
 *
 * AND A RESULT THE PHONE READ MAY BE GONE (19 Dec 2026). Another phone has put holes over it, and this one's blanks, set against
 * the result written out, read as holes taken off: its first tap wiped every hole the club held as the result had it, and
 * could open a finished match again. Nothing is written. The match as it stands goes back as `replaced`, which a page from
 * before this does not know, so it says the words and keeps the tap rather than putting the two together the old way.
 *
 * A HOLE IS NOT A RESULT (the results train, 13 Dec 2026). A concession leaves the holes as they were, so a tap waiting on a phone
 * with no signal still fitted the card, and took off a concession the committee had recorded since, the match reading Live
 * again with nobody told. A concession ends the match (Rule 3.2b(1)): a hole is kept on the card, and no tap on a phone sets the
 * concession aside, not even a card it wins (`domain/concession-kept.ts`, which every door that saves a hole or a stroke asks).
 *
 * The write lands only while the row still holds the card it was worked from; one that moved is worked again. A result the
 * committee has signed off is never changed here. Who may write the match is the caller's to ask first.
 *
 * A SAVE THAT SAYS ITS ORDER (`order`, `domain/save-order.ts`, 24 Dec 2026) is judged by that in place of the compare: a hole nobody
 * pressed is never written, an older press arriving late is named and not written, and a press that says what the club holds is kept.
 * Over a Final result its card starts blank, as the phone's does: only a page that had read the result, or entered it, goes over it.
 *
 * AND ONLY WHILE IT IS STILL THE MATCH THE PHONE DREW (`seen`, n13): drawn again meanwhile, nothing is written and nothing
 * of the new match goes back. `redrawn` hands it to the door, whose own question has the words (`drawn-again.ts`).
 */
export type TappedWrite =
  | { ok: true; holes: HoleResult[]; /** The match's number now, and the holes whose press here is an older one than what the club holds; `own`: of those, where what stands is that page's own later stroke score. */ writeNo: number; notIn?: number[]; own?: number[] }
  | { ok: false; error: string; /** The match's number now, and the holes in dispute (`OrderAnswer`). */ writeNo?: number; disputed?: number[]; holes?: HoleResult[]; replaced?: HoleResult[]; redrawn?: true; /** This event holds the match no more: the door has the words. */ gone?: true; /** Other saves kept landing first. Nothing is wrong with this one: it is taken when it is sent again. */ wait?: "moment" };

/** Said to a phone holding holes of a match that has since been entered as a final result. */
export const FINAL_RESULT_ELSEWHERE = "This match was entered as a final result. Nothing was overwritten. Reload to see it.";

/**
 * A tapped match whose save says its order, judged (`judgeSave`): the card to write and the holes on it that move, or the
 * refusal. The phones' and the desk's (`saveMatchHoles`).
 *
 * JUDGED BESIDE THE MATCH'S STROKE CARDS (`cards`, required; the late tap, 25 Dec 2026): that page's later press on any card of
 * the match makes this tap the older one (`withTheCardsPresses`). The record so made is for judging only: what the caller stores
 * is worked from the match's own `sends`. `own`: the holes not written where what stands is that page's own later score.
 */
export function tapsInOrder(input: {
  page: Page;
  writeNo: number;
  sends: Sends;
  /** Null where the page read another match than this one, and cannot say which hole. */
  read: HoleResult[] | null;
  sent: HoleResult[];
  stored: HoleResult[];
  /** The match holds a Final result: no hole of it was played, so its card is blank. */
  result: boolean;
  firstHole: number;
  /** What each stroke card of the match keeps of its presses (`pressesOnTheCards`): none where it has no card. */
  cards: readonly Sends[];
}): { ok: true; card: HoleResult[]; wrote: number[]; took: number[]; notIn: number[]; own: number[] } | { ok: false; error: string; writeNo: number; disputed?: number[]; holes?: HoleResult[]; replaced?: HoleResult[] } {
  const { page, writeNo, sends, read, sent, stored, result, firstHole, cards } = input;
  const readsAsStored = read !== null && stored.every((h, n) => h === read[n]);
  // Entered from this very page: its card is blank whatever it has heard since.
  const ownResult = result && wholeIsOwn({ page, sends, stored });
  const under = result ? stored.map((): HoleResult => null) : stored;
  // A page that read a result shows a blank card, and has read none of the holes that have replaced it since.
  const pageRead = result ? (ownResult || readsAsStored ? under : null) : read !== null && isResultWrittenOut(read) && !readsAsStored ? null : read;
  const judged = judgeSave({ page: ownResult ? { ...page, seen: writeNo } : page, writeNo, sends: withTheCardsPresses(sends, cards, page), sent, stored: under, read: pageRead });
  if (judged.ok) {
    // A press on a result's blank card that puts nothing on it says nothing about the result, so none of it is kept.
    const took = result && judged.write.length === 0 ? [] : judged.took;
    return { ok: true, card: under.map((h, n) => (judged.write.includes(n) ? sent[n] : h)), wrote: judged.write, took, notIn: judged.notIn, own: judged.notIn.filter((hole) => ownLaterScore(sends, cards, page, hole)) };
  }
  if (result) return { ok: false, error: FINAL_RESULT_ELSEWHERE, writeNo };
  if (pageRead === null) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, writeNo, replaced: stored };
  return { ok: false, error: tapConflictWords(judged.disputed.map((index) => ({ index })), firstHole), writeNo, ...namedDisputed(judged.disputed, firstHole), holes: stored };
}

/** Every other phone in the match can land between one read and its write once; more than this is a row that will not settle. */
const TRIES = 8;

export async function writeTappedHoles(input: {
  eventId: string;
  matchId: string;
  /** The round's length, and the course's number for its first hole. */
  holes: number;
  firstHole: number;
  /** What the phone last heard the club hold. Validated here: anything else is refused. */
  read: unknown;
  /** The card as the phone has it now, already cleaned to the round's length. */
  sent: HoleResult[];
  /** The two sides the phone's page drew; null where it said none (`cleanSeen`). */
  seen: Sides | null;
  /** May a match not yet over be saved (a tournament that takes whole cards says no). */
  mayBePartial: boolean;
  enteredBy: { name: string; playerId: string };
  /** What a concession on this match is judged by (`concessionTerms`). */
  terms: ConcessionTerms;
  /** Whose phone it is. A tapped card says nothing of what its page drew, so no tap sets a concession aside (`concessionStands`). */
  by: Pressing;
  /** Which page sends it, and which press on each hole is its last. */
  order?: SaidOrder;
}): Promise<TappedWrite> {
  const { eventId, matchId, holes } = input;
  const read = cleanHoleResults(input.read, holes);
  if (!read) return { ok: false, error: "Those scores aren't valid. Reload the round and try again." };
  const startOf = await matchStartsFor(eventId);
  const page = pageOf(input.order, holes, matchId);
  for (let i = 0; i < TRIES; i += 1) {
    const row = await prisma.match.findFirst({ where: { id: matchId, eventId }, select: { holes: true, resultOnly: true, forfeitedBy: true, absentSide: true, scoreStatus: true, scoredAt: true, under: true, writeNo: true, sends: true, stageId: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, drawnFrom: true } });
    if (!row) return { ok: false, error: "Match not found.", gone: true };
    if (!stillThisDraw(row, input.seen)) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, redrawn: true };
    const stored = storedHoles(row.holes, holes);
    const { writeNo } = row;
    const kept = readSends(row.sends, holes);
    // Beside the match's stroke cards, read here with the row and only for a save that says its order.
    const cards = page ? await pressesOnTheCards({ id: matchId, eventId }, holes) : [];
    const inOrder = page ? tapsInOrder({ page, writeNo, sends: kept, read, sent: input.sent, stored, result: readResultOnly(row) !== null, firstHole: input.firstHole, cards }) : null;
    if (inOrder && !inOrder.ok) return inOrder;
    const named = inOrder ? { ...namedNotIn(matchId, inOrder.notIn, input.firstHole), ...namedOwn(inOrder.own, input.firstHole) } : {};
    if (inOrder && inOrder.wrote.length === 0) {
      // Nothing to write. A press that says what the match holds is kept (`keepThePress`), and judged again where the match has moved.
      const pressed = sendsColumn(sendsAfter({ sends: kept, no: row.writeNo, before: stored, after: stored, page, took: inOrder.took, whole: false }));
      if (inOrder.took.length > 0 && !(await keepThePress({ ...row, id: matchId, eventId }, input.seen, pressed))) continue;
      return { ok: true, holes: stored, writeNo, ...named };
    }
    if (!inOrder && readResultOnly(row) && stored.some((h, n) => h !== read[n])) return { ok: false, error: FINAL_RESULT_ELSEWHERE, writeNo };
    const holdsOtherThan = (card: HoleResult[]) => stored.some((h, n) => h !== card[n]);
    // The same card as is stored is this phone's own, landed with its answer lost: taken below, with nothing written.
    if (!inOrder && isResultWrittenOut(read) && holdsOtherThan(read) && holdsOtherThan(input.sent)) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, writeNo, replaced: stored };
    // A Final result has no hole to take off, so a card with none on it says nothing about it.
    if (!inOrder && readResultOnly(row) && input.sent.every((h) => h === null)) return { ok: true, holes: stored, writeNo };
    const verdict = inOrder ?? writeWhatChanged<HoleResult>({ read, sent: input.sent, stored });
    if (!verdict.ok) return { ok: false, error: tapConflictWords(verdict.conflicts, input.firstHole), writeNo, holes: stored };
    // The club already holds every hole this phone changed: nothing to write, and no sign-off or signature to undo.
    if (verdict.wrote.length === 0) return { ok: true, holes: stored, writeNo };
    if (row.scoreStatus === "confirmed") return { ok: false, error: SIGNED_OFF_MATCH_REFUSAL, writeNo };
    const { startHole } = startOf(row, verdict.card);
    if (!matchIsOver(verdict.card, startHole) && !input.mayBePartial) return { ok: false, error: "Enter the full round, then submit it.", writeNo };
    // A hole tapped on a phone is the newest entry: what was kept under scores ends (domain/entry-under.ts), and a concession does not.
    const wrote = { holes: JSON.stringify(verdict.card), ...overTheConcession(input.terms, { row, holes: verdict.card, startHole, entryUnder: "", by: input.by, drew: "" }) };
    const won = await prisma.match.updateMany({
      // A concession recorded or taken back since the read leaves the holes as they were, so it is asked for by name.
      where: { id: matchId, eventId, ...asDrawn(input.seen, row), holes: row.holes, forfeitedBy: row.forfeitedBy, under: row.under, sends: row.sends, scoreStatus: { not: "confirmed" } },
      data: {
        ...STAMPED,
        sends: sendsColumn(sendsAfter({ sends: kept, no: row.writeNo + 1, before: stored, after: verdict.card, page, took: inOrder?.took ?? [], whole: false })),
        ...wrote,
        scoreStatus: "pending",
        confirmedById: null,
        // Who wrote it, by name and by player id (the author never signs their own result: `services/attestation.ts`), and
        // a clean slate of signatures: they attested another scoreline.
        enteredBy: input.enteredBy.name,
        enteredById: input.enteredBy.playerId,
        attestedBy: "[]",
      },
    });
    if (won.count > 0) {
      // A hole won, lost or halved is a day of play (`markScoreDay`); a hole only cleared is not. Both doors come through here.
      if (verdict.wrote.some((n) => verdict.card[n] !== null)) await markScoreDay(eventId, row.stageId);
      await recordConcession(eventId, { ...row, id: matchId }, wrote, input.enteredBy.name);
      return { ok: true, holes: verdict.card, writeNo: writeNo + 1, ...named };
    }
  }
  return { ok: false, error: "This match is being changed on another phone. Try again in a moment.", wait: "moment" };
}

/**
 * A card from a page that does not say what it READ, blank on a hole the club holds, in a match whose Final result has since
 * been replaced by holes (19 Dec 2026). That page may still be showing the result, where its card is blank and nobody took
 * the hole off: so nothing is written, and it is told to reload.
 */
export function blanksOverAReplacedResult(row: { holes: string; resultOnly?: string | null; under: string }, sent: readonly HoleResult[]): boolean {
  if (readResultOnly(row)) return false;
  // Holes the stroke cards made carry their own mark, and the typed one is on the entry kept under them (`domain/entry-under.ts`).
  const typed = hasTypedResultMark(row) || hasTypedResultMark(keptUnder(row)?.entry ?? {});
  if (!typed) return false;
  return storedHoles(row.holes, sent.length).some((h, n) => h !== null && sent[n] === null);
}

/** A row's holes, fitted to the round; anything that is not a result reads as blank. */
export function storedHoles(json: string, holes: number): HoleResult[] {
  let raw: unknown = [];
  try {
    raw = JSON.parse(json);
  } catch {
    raw = [];
  }
  return Array.from({ length: holes }, (_, i) => {
    const h: unknown = Array.isArray(raw) ? raw[i] : null;
    return h === "A" || h === "B" || h === "H" ? h : null;
  });
}

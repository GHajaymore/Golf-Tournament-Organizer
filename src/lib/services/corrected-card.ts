import "server-only";
import { unstable_rethrow } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { isWholeCard, parseHoleArray } from "../courses";
import { SCORE_CORRECTED } from "../domain/confirm-again";
import type { CourseResult, PlayedCardChoice } from "../domain/course-payload";
import { NO_LONGER_IN_DISPUTE } from "../domain/course-put-right";
import { logAudit } from "./action-shared";
import { boardChanged } from "./board-refresh";
import { keepOnRecord, roundsToWork, takeOffRecord } from "./card-correction";
import { archiveRefusalFor } from "./club-archive";
import { takeBackAwardsIfChanged } from "./confirm-again";
import { canKeepHistory, playedOnCourse, type PlayedOnCourse } from "./course-played";
import { drawAgainIfClosed } from "./knockout-result";
import { workAgainOnTheNewCard } from "./match-from-cards";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "./round-cards";
import { addVenue, keepTheSetInUse } from "./round-venue";
import { roundsToPlayOn, tournamentsRead } from "./tournament-read";
import { refuseScoreWriteIfCompleted } from "./tournament-status";
import { holdEveryTournamentAt } from "./tournaments-at-a-course";

/**
 * A CARD OF THE CLUB'S CORRECTED AFTER RESULTS WERE SCORED ON IT: the question about those results, keeping them on the old card, and
 * the one write of the new one. Both ways to overwrite a card (`saveClubCourse`, `applySourceCard`) have checked who is asking and
 * that the card is a fit one before they come here.
 */

/** A card corrected by somebody else between this save's reading of it and its writing. */
export const CARD_CHANGED = "This card was changed by somebody else while you were saving it, so yours was not saved. Open the course again and check its card.";

/** The half of a card that scores a round. */
interface ScoringCard {
  pars: string;
  strokeIndex: string;
}

/**
 * What stops a card being written over one these results were scored on, or null: the question nobody has answered yet, or an answer
 * that would leave them nothing to be scored against. Asked before the press does anything, and again with every tournament locked.
 */
function playedCardQuestion(old: ScoringCard, next: ScoringCard, scoredOn: readonly PlayedOnCourse[], mode: PlayedCardChoice): CourseResult | null {
  if (scoredOn.length === 0) return null;
  /**
   * "Rescore" applies the new card to every round already scored, so it may not TAKE AWAY what those
   * rounds were scored with: a course left with no pars, or no stroke index, resolves to no card at
   * all and finished results would read against nothing. Only "keep-history" (the old card is copied
   * onto those events first) may proceed.
   */
  if (mode === "rescore") {
    const hadPars = parseHoleArray(old.pars) !== null;
    const hadIndex = parseHoleArray(old.strokeIndex) !== null;
    if ((hadPars && parseHoleArray(next.pars) === null) || (hadIndex && parseHoleArray(next.strokeIndex) === null)) {
      return {
        ok: false,
        error:
          "Rounds have already been scored on this course, and this save would take away its pars or stroke index, which would leave those results with nothing to be scored against. Keep the old card for those results, or fill in every hole.",
      };
    }
  }
  if (mode !== "ask") return null;
  return {
    ok: false,
    needsConfirm: true,
    cards: scoredOn.reduce((n, e) => n + e.cards, 0),
    events: scoredOn.map((e) => e.name),
    cannotKeep: scoredOn.some((e) => !canKeepHistory(e)),
  };
}

/**
 * Deal with the rounds already scored on a card that is about to change.
 *
 * Returns a refusal to hand straight back on the first attempt, or null
 * once the organizer has chosen — having snapshotted the old card onto the
 * played events when they chose to keep those results.
 *
 * Shared, because the club library has TWO ways to overwrite a card —
 * editing it by hand and taking the directory's — and a rule enforced in
 * one of them is a rule with a second door beside it.
 *
 * `kept` are the tournaments whose results were put on the old card, for `writeScoringCard`, which asks once more under the lock.
 */
export async function settlePlayedCards(
  course: { id: string; pars: string; yards: string; strokeIndex: string },
  organizationId: string,
  mode: PlayedCardChoice,
  /** What the course will hold after this save. */
  next: ScoringCard,
): Promise<{ refused: CourseResult } | { kept: string[] }> {
  // EVERY way a round or match can reach this course (`playedOnCourse`), not
  // only the tournament's own: the question and "keep history" ask the same one.
  const scoredOn = await playedOnCourse(course.id, organizationId);
  if (scoredOn.length === 0) return { kept: [] };
  const cannotKeep = scoredOn.filter((e) => !canKeepHistory(e));
  const asked = playedCardQuestion(course, next, scoredOn, mode);
  if (asked) return { refused: asked };

  if (mode === "keep-history" && cannotKeep.length > 0) {
    /**
     * A round or a match carries no card of its own, so the old card cannot be
     * copied onto it, and cutting its course would score it on another one.
     * Refused whole, writing nothing: keeping SOME results and re-scoring the
     * rest is the silent half-answer this exists to stop.
     */
    const error = `Some rounds or matches were played on this course away from the tournament's own course (${cannotKeep.map((e) => e.name).join(", ")}), and they cannot keep the old card. Re-score them on the new card, or leave this course as it is and add the corrected card as a new course.`;
    return { refused: { ok: false, error } };
  }

  if (mode === "keep-history") {
    /**
     * The OLD card onto the played events, and the link cut with it —
     * `resolveCourse` reads `courseRef` FIRST, so a snapshot left beside a
     * live reference would change nothing at all.
     *
     * An event that ALSO holds a card of its own is scored on the course's, because
     * the link is read first; so the course's card replaces that custom card, which
     * was never the one in use.
     *
     * AND ITS TEES, kept before the link is cut: with a second course on the tournament, a round not yet played had no course
     * to find them at and fell to the first set in the list (21 strokes for 22, 19 Dec).
     *
     * ONE TRANSACTION, every tournament locked before anything is read or written: tees chosen on Event details between the keeping
     * and the cut were written over, and a press that stopped half way left a tournament with its tees kept and its course still on.
     * Locked in the order of their ids, so two cards corrected at once cannot each wait for the other.
     *
     * A ROUND STILL TO PLAY IS PLAYED ON THE CORRECTED CARD (20 Dec 2026), so it is given the course by name (`roundsToPlayOn`). It
     * named none, and read the old card from the tournament with the rounds that were played on it. Not where either card is not a
     * whole one: the old card would not answer for those results, or the new one for this round.
     */
    const bothWhole = isWholeCard(course.pars, course.strokeIndex) && isWholeCard(next.pars, next.strokeIndex);
    const ids = scoredOn.map((e) => e.id).sort();
    const refused = await refusedIfBusy(
      () =>
        prisma.$transaction(
          async (tx) => {
            for (const id of ids) await lockEventFirst(tx, id);
            // The card we read is the one these results were worked on. Corrected by somebody else since: copy nothing.
            const still = await tx.course.count({ where: { id: course.id, pars: course.pars, strokeIndex: course.strokeIndex } });
            if (still === 0) return { ok: false as const, error: CARD_CHANGED };
            const read = bothWhole ? await tournamentsRead(tx, { id: { in: ids } }) : [];
            for (const id of ids) await keepTheSetInUse(tx, id, course.id);
            await tx.event.updateMany({
              where: { id: { in: ids } },
              data: {
                customPars: course.pars,
                customYards: course.yards,
                customStrokeIndex: course.strokeIndex,
                courseId: null,
              },
            });
            for (const t of read) {
              const toPlay = roundsToPlayOn(t, course.id);
              if (toPlay.length === 0) continue;
              if (!t.said.venues.includes(course.id)) await addVenue(tx, t.id, course.id, null);
              await tx.stage.updateMany({ where: { id: { in: toPlay } }, data: { courseId: course.id } });
            }
            return null;
          },
          { maxWait: 5_000, timeout: 15_000 },
        ),
      EVENT_BUSY_REFUSAL,
    );
    if (refused) return { refused };
    return { kept: ids };
  }
  return { kept: [] };
}

/**
 * THE ONE WRITE OF A CARD THAT SCORES ROUNDS (H13-2, 18 Dec 2026): both ways to overwrite a card come through here, once
 * `settlePlayedCards` has its answer.
 *
 * A medal is added up as it is read, so the new card re-scored it. A match is stored hole by hole, so "Re-score" left it as
 * the old stroke index gave it: the stroke had moved and the winner of the hole had not. Each match whose result came from
 * its cards is worked again, as when the course it was played on is corrected (`putMatchAt`): prizes given on the old result
 * are taken back and a closed round's draw is asked again. Results kept on the old card no longer point here.
 *
 * IT CAN STOP PART WAY, so what is to be worked is on record before the card is written (`card-correction.ts`). Each round is
 * finished on its own: a match that fails stops neither the others nor their prizes and draw. What was not finished is
 * answered by name and stays on record, and the next save of this course finishes it, whether or not the card changes again.
 *
 * THE CARD IS WRITTEN ONLY OVER THE ONE THE LIST WAS MADE FROM. A second correction saved in between worked the matches on
 * its own card; written over it, this one would look for results that are no longer there and leave them on the other's card.
 *
 * A SCORE THAT LANDED MEANWHILE WAS MADE ON THE OLD CARD (20 Dec 2026), and nobody has said what to do with it: the first scores of a
 * round, saved while its course's card was being corrected, were read off the new one. So with every tournament at the course locked
 * the question is asked again, and the card is not written until it has its answer.
 *
 * A COMPLETED tournament is not touched (`refuseScoreWriteIfCompleted`), as by every other writer of a score, and is named.
 * Nor is one in a lapsed club's ARCHIVE (`archiveRefusalFor`), which is read-only whether or not it was finished.
 */
export async function writeScoringCard(
  /** The course as this save read it. */
  old: { id: string; pars: string; strokeIndex: string },
  organizationId: string,
  data: Prisma.CourseUncheckedUpdateManyInput & ScoringCard,
  /** What was answered for the rounds scored on it, or null where this save changes nothing they are scored with. */
  answer: { mode: PlayedCardChoice; kept: readonly string[] } | null,
): Promise<CourseResult> {
  const courseId = old.id;
  const { rounds, completed } = await roundsToWork(courseId, organizationId, answer !== null);
  for (const round of rounds) await keepOnRecord(courseId, round);

  const onto = { where: { id: courseId, pars: old.pars, strokeIndex: old.strokeIndex }, data };
  const write = async (tx: Prisma.TransactionClient): Promise<CourseResult | null> => {
    if (answer) {
      if ((await holdEveryTournamentAt(tx, courseId)) === null) return { ok: false, error: EVENT_BUSY_REFUSAL };
      const now = await playedOnCourse(courseId, organizationId, tx);
      const keeping = answer.mode === "keep-history";
      // The results just kept are answered for. A round of theirs given the course by name is not, once it has a score.
      const unanswered = keeping ? now.filter((e) => !answer.kept.includes(e.id) || !canKeepHistory(e)) : now;
      const no = playedCardQuestion(old, data, unanswered, keeping ? "ask" : answer.mode);
      if (no) return no;
    }
    const { count } = await tx.course.updateMany(onto);
    return count === 0 ? { ok: false, error: CARD_CHANGED } : null;
  };
  const refused = await refusedIfBusy(() => prisma.$transaction(write, { maxWait: 5_000, timeout: 15_000 }), EVENT_BUSY_REFUSAL);
  if (refused) {
    // Nothing is owed for a card that was not saved. What an earlier save left is still owed.
    for (const round of rounds) if (!round.resumed) await takeOffRecord(round);
    return refused;
  }

  const leftAsTheyWere = new Set(completed);
  const notFinished: string[] = [];
  const couldNot = (what: string, e: unknown) => {
    unstable_rethrow(e);
    console.error(`[courses] a corrected card did not finish: ${e instanceof Error ? e.message : "unknown"}`);
    notFinished.push(what);
  };
  for (const round of rounds) {
    const { eventId, stageId } = round;
    const failed: typeof round.matches = [];
    try {
      // Completed since it was put on record: its results are final now, and Reopen is the way back. Read fresh, not from this request's first look.
      if (await refuseScoreWriteIfCompleted(eventId, "correct a card", prisma)) {
        leftAsTheyWere.add(round.tournament);
        await takeOffRecord(round);
        continue;
      }
      // In a lapsed club's archive: read-only. It stays on record, and a save after the club renews finishes it.
      if (await archiveRefusalFor(eventId)) {
        leftAsTheyWere.add(round.tournament);
        continue;
      }
      let moved = round.resumed;
      for (const m of round.matches) {
        try {
          const worked = await workAgainOnTheNewCard({ eventId, stageId, ...m });
          if (!worked) continue;
          moved = true;
          const said = "The course card was corrected; result worked again from the cards";
          await logAudit(eventId, "score", worked.disputeEnded ? `${said}. ${NO_LONGER_IN_DISPUTE}` : said, { matchId: m.matchId });
        } catch (e) {
          couldNot(`${round.words}: ${round.names.get(m.matchId) ?? "a match"}`, e);
          failed.push(m);
        }
      }
      if (moved) {
        boardChanged(eventId);
        await takeBackAwardsIfChanged(eventId, stageId, round.stood, SCORE_CORRECTED);
        await drawAgainIfClosed(eventId, stageId);
      }
      if (failed.length === 0) await takeOffRecord(round);
      // The prizes are settled for what moved. They may be given again before the rest is worked, so they are read afresh then.
      else await keepOnRecord(courseId, { ...round, stood: null, matches: failed });
    } catch (e) {
      couldNot(`${round.words}: its prizes and draw`, e);
    }
  }
  return {
    ok: true,
    ...(notFinished.length > 0 ? { notFinished } : {}),
    ...(leftAsTheyWere.size > 0 ? { leftAsTheyWere: [...leftAsTheyWere] } : {}),
  };
}

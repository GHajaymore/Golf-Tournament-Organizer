import "server-only";
import { unstable_rethrow } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { isWholeCard, parseHoleArray } from "../courses";
import { COURSE_CARD_CORRECTED } from "../domain/confirm-again";
import { cannotKeepWords, sideGamesMovedOnRecord, sideGamesMovedWords, type CannotKeep, type TournamentLeft } from "../domain/card-corrected-words";
import type { CourseResult, PlayedCardChoice } from "../domain/course-payload";
import { NO_LONGER_IN_DISPUTE, type CardDoor } from "../domain/course-put-right";
import { logAudit } from "./action-shared";
import { boardChanged } from "./board-refresh";
import { keepOnRecord, roundsToWork, takeOffRecord, type RoundToWork } from "./card-correction";
import { grossRoundsOffNoIndex, howACasualRoundIsKept, howItIsKept, keepACasualRoundsCard, keepItsCard, roundsWithNoCard, type Keeping, type OldCard } from "./card-kept";
import { archiveRefusalFor } from "./club-archive";
import { resultsUnderAwards, takeBackAwardsIfChanged } from "./confirm-again";
import { cardStillNeeded, CourseNotSaved, takenFromTheCard, toPlayOnTheCard, type ToPlayAsItWas } from "./course-after-scores";
import { canKeepHistory, playedOnCourse, scoringCardOf } from "./course-played";
import { gamesOffTheCard } from "./games-off-the-card";
import { settledGamesOf } from "./expenses";
import { drawAgainIfClosed } from "./knockout-result";
import { workAgainOnTheNewCard } from "./match-from-cards";
import { EVENT_BUSY_REFUSAL, refusedIfBusy } from "./round-cards";
import { addVenue, keepTheSetInUse } from "./round-venue";
import { roundsWithNetSkins, type LockDb } from "./tournament-facts";
import { roundsToPlayOn, tournamentsRead, type TournamentRead } from "./tournament-read";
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

/** A club tournament scored on the course, as it is stored, and how its results can be kept on the old card. */
interface ScoredThere {
  t: TournamentRead;
  cards: number;
  keeping: Keeping;
}

/**
 * Every tournament of the CLUB'S with something scored on this course (`playedOnCourse`), which is what the question names and Keep keeps.
 *
 * A casual round is a player's own and nobody at the club is asked about it (`keepACasualRoundsCard`). Nor is a knockout decided only on
 * the Bracket: nothing in it was read off a card. `read` are the tournaments where the caller has them already.
 */
async function scoredThere(db: LockDb, courseId: string, organizationId: string, read?: readonly TournamentRead[]): Promise<ScoredThere[]> {
  const played = await playedOnCourse(courseId, organizationId, db);
  if (played.length === 0) return [];
  const all = read ?? (await tournamentsRead(db, { id: { in: played.map((p) => p.id) } }));
  const found: ScoredThere[] = [];
  for (const p of played) {
    const t = all.find((x) => x.id === p.id);
    if (!t || t.casual) continue;
    if (!t.rounds.some((r) => r.scoredOffItsCard || r.matches.some((m) => m.scored))) continue;
    const games = await gamesOffTheCard(db, t.id, roundsWithNoCard(t));
    const netSkins = await roundsWithNetSkins(db, grossRoundsOffNoIndex(t));
    found.push({ t, cards: p.cards, keeping: howItIsKept(t, courseId, !canKeepHistory(p), games, netSkins) });
  }
  return found;
}

/** What Re-score does in a tournament that is completed or in a lapsed club's archive, or null for a live one. One that is both is
 * archived: nobody can reopen it there, so the words that say to reopen it first are not for it. */
function staysAsItIs({ t, keeping }: ScoredThere): TournamentLeft | null {
  if (!t.completed && !t.archived) return null;
  const why = t.archived ? "archived" : "completed";
  // Kept whole on the card it was scored on. Where that cannot be, its match results are final and stay, and what is added up from its
  // cards as it is read follows the new card. Net skins that waited for the index are told as a round that did.
  if (keeping.how !== "cannot") return { name: t.name, why, moves: false };
  return { name: t.name, why, moves: keeping.why === "net-skins" ? "no-index" : keeping.why };
}

/** The tournaments whose old card cannot be kept, by why. */
function cannotBeKept(scoredOn: readonly ScoredThere[]): CannotKeep {
  const names = (why: "away" | "no-card" | "no-index" | "net-skins") => scoredOn.flatMap(({ t, keeping }) => (keeping.how === "cannot" && keeping.why === why ? [t.name] : []));
  const [noIndex, netSkins] = [names("no-index"), names("net-skins")];
  return {
    away: names("away"),
    noCard: names("no-card"),
    ...(noIndex.length > 0 ? { noIndex } : {}),
    ...(netSkins.length > 0 ? { netSkins } : {}),
  };
}

/** The question, whole: every tournament and every card, whichever of them made it be asked. */
function theQuestion(scoredOn: readonly ScoredThere[]): CourseResult {
  return {
    ok: false,
    needsConfirm: true,
    cards: scoredOn.reduce((n, e) => n + e.cards, 0),
    events: scoredOn.map((e) => e.t.name),
    cannotKeep: cannotBeKept(scoredOn),
    // A gross match with no card is decided without one, so a new card moves nothing in it.
    rescores: scoredOn.filter((e) => staysAsItIs(e) === null && e.keeping.how !== "nothing").map((e) => e.t.name),
    stays: scoredOn.flatMap((e) => staysAsItIs(e) ?? []),
  };
}

/**
 * What stops a card being written over one these results were scored on, or null: the question nobody has answered yet, or an answer
 * that would leave them nothing to be scored against. Asked before the press does anything, and again with every tournament locked.
 */
function playedCardQuestion(old: ScoringCard, next: ScoringCard, scoredOn: readonly ScoredThere[], mode: PlayedCardChoice): CourseResult | null {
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
  return mode === "ask" ? theQuestion(scoredOn) : null;
}

/**
 * Deal with the rounds already scored on a card that is about to change.
 *
 * ASKS AND REFUSES, AND WRITES NOTHING: a refusal to hand straight back on the first attempt, or the tournaments the question was about
 * once the organizer has answered it. `writeScoringCard` keeps their results and writes the card in one go, and is told them so that one
 * scored since is asked about and never kept unasked.
 *
 * Shared, because the club library has TWO ways to overwrite a card —
 * editing it by hand and taking the directory's — and a rule enforced in
 * one of them is a rule with a second door beside it.
 */
export async function settlePlayedCards(
  course: { id: string } & ScoringCard,
  organizationId: string,
  mode: PlayedCardChoice,
  /** What the course will hold after this save. */
  next: ScoringCard,
): Promise<{ refused: CourseResult } | { asked: string[] }> {
  // EVERY way a round or match can reach this course (`playedOnCourse`), not
  // only the tournament's own: the question and "keep history" ask the same one.
  const scoredOn = await scoredThere(prisma, course.id, organizationId);
  const refused = playedCardQuestion(course, next, scoredOn, mode);
  if (refused) return { refused };
  const cannot = cannotBeKept(scoredOn);
  /**
   * A round or a match carries no card of its own, so the old card cannot be
   * copied onto it, and cutting its course would score it on another one; and where
   * there was no card there is none to copy. Refused whole, writing nothing: keeping
   * SOME results and re-scoring the rest is the silent half-answer this exists to stop.
   */
  if (mode === "keep-history" && scoredOn.some((e) => e.keeping.how === "cannot")) return { refused: { ok: false, error: cannotKeepWords(cannot, true) } };
  return { asked: scoredOn.map((e) => e.t.id) };
}

/** The card moved under this save, after it had begun to write. Thrown, so that what it wrote goes back with it, and caught where it is thrown. */
class CardMoved extends Error {}

/** What the one transaction did: nothing, and why; or the card, with these tournaments kept on the old one. */
type Written =
  | { refused: CourseResult }
  | {
      /** Kept on the card they were scored on, whichever was answered, and every casual round: no match of theirs is worked again. */
      kept: ReadonlySet<string>;
      /** The completed and archived ones, by id, where the results were to be scored again. */
      stays: ReadonlyMap<string, TournamentLeft>;
      /** Keep was answered, and a tournament of the club's was kept on the old card by it. */
      keptOnTheOld: boolean;
      stillToPlay: boolean;
    };

/**
 * THE ONE WRITE OF A CARD THAT SCORES ROUNDS (H13-2, 18 Dec 2026): both ways to overwrite a card come through here, once
 * `settlePlayedCards` has its answer.
 *
 * A medal is added up as it is read, so the new card re-scored it. A match is stored hole by hole, so "Re-score" left it as
 * the old stroke index gave it: the stroke had moved and the winner of the hole had not. Each match whose result came from
 * its cards is worked again, as when the course it was played on is corrected (`putMatchAt`): prizes given on the old result
 * are taken back and a closed round's draw is asked again. Results kept on the old card are in no list: they are not worked again.
 *
 * AND A ROUND WITH NO MATCH IN IT (row N6, 27 Dec 2026). The medal's board moved with the card, and the prize stayed with
 * whoever had led on the old one, because only a match worked again asked the prizes. Every scored round the new card reaches
 * is asked now, a match moved or not: its card is part of what its prizes stand on (`resultsUnderAwards`), so they go back to
 * be confirmed even where the same player still leads (golf ruling of 27 Dec 2026, no. 4), and its draw is asked again. A round
 * whose own card is the same after the save (played away, or on the nine the correction did not touch) is not reached.
 *
 * WHAT THE PRIZES STOOD ON IS READ AGAIN WITH EVERY TOURNAMENT LOCKED, before the card is written. An award is made behind
 * the same lock, so one given while this save was reading is seen here and taken back; one given after stands on the new card.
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
 * KEEPING THE RESULTS AND WRITING THE CARD ARE ONE TRANSACTION, every tournament locked first. They were two, and a score between them
 * left a tournament cut from its course beside a card that was never saved. A round still to play that named no course read the old card
 * from the tournament, so it is given the course by name, and plays the corrected one, wherever the new card is a whole one.
 *
 * A COMPLETED tournament is not scored again, and nor is one in a lapsed club's ARCHIVE, finished or not: under "Re-score" each is kept
 * on the card it was scored on, as Keep keeps the rest, and named. One that waited for a stroke index has nothing worked on the old card
 * to keep, so the new one works it, with no Reopen (golf ruling, 24 Dec 2026). Their matches are asked about as well (`refuseScoreWriteIfCompleted`,
 * `archiveRefusalFor`), for one completed or archived since, and for one whose card cannot be kept.
 */
/** What the settled side games of a tournament paid, or null where it could not be read: the card is saved all the same, and nothing is said. */
async function settledGamesAsRead(eventId: string): Promise<Map<string, string> | null> {
  try {
    return await settledGamesOf(eventId);
  } catch (e) {
    unstable_rethrow(e);
    console.error(`[courses] the side games of a corrected card could not be read: ${e instanceof Error ? e.message : "unknown"}`);
    return null;
  }
}

export async function writeScoringCard(
  /** The course as this save read it. */
  old: OldCard,
  organizationId: string,
  /** Only what this press writes. Nothing in it: the card is left as it is, and what an earlier save left is still finished. */
  data: Prisma.CourseUncheckedUpdateManyInput,
  /** What the course will hold of its scoring half once this is saved: what was sent, and the half as it was read where it was not. */
  next: ScoringCard,
  /**
   * What was answered, the tournaments it was answered for, and the door it was pressed at, whose words a refusal is said in; or null
   * where this save changes nothing they are scored with.
   */
  answer: { mode: PlayedCardChoice; asked: readonly string[]; door: CardDoor } | null,
): Promise<CourseResult> {
  const courseId = old.id;
  const keeping = answer?.mode === "keep-history";
  const listed = await roundsToWork(courseId, organizationId, answer !== null && !keeping);
  for (const round of listed) await keepOnRecord(courseId, round);
  const onRecord = new Map(listed.map((round) => [round, round.stood]));
  // What each settled side game paid on the card as it is, read before anything is written and under no lock: it is said, never paid from.
  const gamesBefore = new Map<string, Map<string, string>>();
  for (const eventId of new Set(listed.map((round) => round.eventId))) {
    const paid = await settledGamesAsRead(eventId);
    if (paid && paid.size > 0) gamesBefore.set(eventId, paid);
  }

  const theCardRead = { id: courseId, pars: old.pars, strokeIndex: old.strokeIndex };
  let written: Written;
  try {
    const done = await refusedIfBusy(
      () =>
        prisma.$transaction(
          async (tx: Prisma.TransactionClient): Promise<Written> => {
            const kept = new Set<string>();
            const stays = new Map<string, TournamentLeft>();
            let keptOnTheOld = false;
            let stillToPlay = false;
            let needTheCard: ToPlayAsItWas[] = [];
            if (answer) {
              const held = await holdEveryTournamentAt(tx, courseId);
              if (held === null) return { refused: { ok: false, error: EVENT_BUSY_REFUSAL } };
              // The card we read is the one these results were worked on. Corrected by somebody else since: ask nothing and copy nothing.
              const still = await tx.course.count({ where: theCardRead });
              if (still === 0) return { refused: { ok: false, error: CARD_CHANGED } };
              const read = await tournamentsRead(tx, { id: { in: held } });
              const scoredOn = await scoredThere(tx, courseId, organizationId, read);
              // Keep answers for the tournaments it was asked about. One scored since, or that cannot be kept now, is asked about with them all.
              const unanswered = scoredOn.some((e) => !answer.asked.includes(e.t.id) || e.keeping.how === "cannot");
              const again = keeping ? (unanswered ? theQuestion(scoredOn) : null) : playedCardQuestion(old, next, scoredOn, answer.mode);
              if (again) return { refused: again };
              // What each listed round's prizes stand on, behind the lock an award is written under. An earlier save's record keeps its own.
              for (const round of listed) {
                if (round.resumed) continue;
                round.stood = await resultsUnderAwards(round.eventId, round.stageId, tx);
                round.card = await scoringCardOf(round.eventId, round.stageId, tx);
              }
              // Its scores are answered for. The published rounds still to play are read as they stand now, before anything is written.
              needTheCard = await toPlayOnTheCard(tx, read, organizationId, old, next);

              // Under Keep, everyone. Under Re-score, whoever is over or archived: the new card would move results that are final.
              const toKeep: { t: TournamentRead; keeping: Keeping }[] = [];
              for (const e of scoredOn) {
                const over = staysAsItIs(e);
                if (!keeping && over) stays.set(e.t.id, over);
                if (keeping || over) toKeep.push(e);
              }
              for (const t of read) {
                if (!t.casual) continue;
                kept.add(t.id);
                toKeep.push({ t, keeping: howACasualRoundIsKept(t, courseId) });
              }
              const newIsWhole = isWholeCard(next.pars, next.strokeIndex);
              for (const { t, keeping: how } of toKeep) {
                if (how.how !== "copy" && how.how !== "typed") continue;
                // Its tees first: once the link is cut, a round not yet played has no course to find them at.
                if (t.said.courseId === courseId && !t.said.venues.includes(courseId)) await addVenue(tx, t.id, courseId, null);
                // With another course on the tournament, a course with no set keeps none (D19-29-FOR-21), so no round reads the other's.
                const others = await tx.eventCourse.count({ where: { eventId: t.id, courseId: { not: courseId } } });
                await keepTheSetInUse(tx, t.id, courseId, others > 0);
                if (t.casual) {
                  await keepACasualRoundsCard(tx, t, old, how);
                  continue;
                }
                await keepItsCard(tx, t, old, how, newIsWhole);
                kept.add(t.id);
                if (keeping) keptOnTheOld = true;
                const toPlay = newIsWhole ? roundsToPlayOn(t, courseId) : [];
                if (toPlay.length === 0) continue;
                await tx.stage.updateMany({ where: { id: { in: toPlay } }, data: { courseId } });
                stillToPlay = true;
              }
            }
            // A press that writes nothing (rule 4) still finishes what an earlier save left, on the card as it was read. Asked by a count:
            // Prisma answers an updateMany with nothing in `data` with a count of 0, which would read as a card somebody else changed.
            const count = Object.keys(data).length === 0 ? await tx.course.count({ where: theCardRead }) : (await tx.course.updateMany({ where: theCardRead, data })).count;
            if (count === 0) throw new CardMoved();
            // Asked of what is now written, and thrown, so that the card and every tournament kept on it go back together.
            const stillNeeded = answer && (await cardStillNeeded(tx, needTheCard, takenFromTheCard(old, next), answer.door));
            if (stillNeeded) throw new CourseNotSaved(stillNeeded);
            return { kept, stays, keptOnTheOld, stillToPlay };
          },
          { maxWait: 5_000, timeout: 15_000 },
        ),
      EVENT_BUSY_REFUSAL,
    );
    written = "ok" in done ? { refused: done } : done;
  } catch (e) {
    if (e instanceof CourseNotSaved) written = { refused: { ok: false, error: e.message } };
    else if (e instanceof CardMoved) written = { refused: { ok: false, error: CARD_CHANGED } };
    else throw e;
  }
  if ("refused" in written) {
    // Nothing is owed for a card that was not saved. What an earlier save left is still owed.
    for (const round of listed) if (!round.resumed) await takeOffRecord(round);
    return written.refused;
  }

  const { kept, stays, keptOnTheOld, stillToPlay } = written;
  // On record as it was read behind the lock, for a save that stops part way from here on.
  for (const round of listed) if (!round.resumed && round.stood !== onRecord.get(round)) await keepOnRecord(courseId, round);
  // On the card they were scored on: nothing in them is worked again, so this save owes them nothing. What an earlier one left is finished.
  const rounds: RoundToWork[] = [];
  for (const round of listed) {
    if (round.resumed || !kept.has(round.eventId)) rounds.push(round);
    else await takeOffRecord(round);
  }
  const left = new Map(stays);
  /** Over, or archived, since the question: its matches stay, and the rest of it is read off the new card unless its own was kept. */
  const leaves = (round: RoundToWork, why: TournamentLeft["why"]) => {
    if (!left.has(round.eventId)) left.set(round.eventId, { name: round.tournament, why, moves: kept.has(round.eventId) ? false : "no-card" });
  };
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
      // In a lapsed club's archive: read-only. It stays on record, and a save after the club renews finishes it.
      if (await archiveRefusalFor(eventId)) {
        leaves(round, "archived");
        continue;
      }
      // Completed since it was put on record: its results are final now, and Reopen is the way back. Read fresh, not from this request's first look.
      if (await refuseScoreWriteIfCompleted(eventId, "correct a card", prisma)) {
        leaves(round, "completed");
        await takeOffRecord(round);
        continue;
      }
      let moved = round.resumed;
      let movedNow = false;
      let over = false;
      for (const m of round.matches) {
        try {
          const worked = await workAgainOnTheNewCard({ eventId, stageId, ...m });
          // Completed between the look above and this match: the rest of its matches stay too, and what did not move has no prize to answer for.
          if (worked && "completed" in worked) {
            leaves(round, "completed");
            over = true;
            if (!movedNow) moved = false;
            failed.length = 0;
            break;
          }
          if (!worked) continue;
          movedNow = true;
          moved = true;
          const said = "The course card was corrected; result worked again from the cards";
          await logAudit(eventId, "score", worked.disputeEnded ? `${said}. ${NO_LONGER_IN_DISPUTE}` : said, { matchId: m.matchId });
        } catch (e) {
          couldNot(`${round.words}: ${round.names.get(m.matchId) ?? "a match"}`, e);
          failed.push(m);
        }
      }
      // A match moved, an earlier save left it, or the card this round is scored on is another one now.
      const reached = moved || (!over && round.card !== (await scoringCardOf(eventId, stageId)));
      if (reached) {
        boardChanged(eventId);
        await takeBackAwardsIfChanged(eventId, stageId, round.stood, COURSE_CARD_CORRECTED);
        await drawAgainIfClosed(eventId, stageId);
      }
      if (failed.length === 0) await takeOffRecord(round);
      // The prizes are settled for what moved. They may be given again before the rest is worked, so they are read afresh then.
      else await keepOnRecord(courseId, { ...round, stood: null, matches: failed });
    } catch (e) {
      couldNot(`${round.words}: its prizes and draw`, e);
    }
  }
  // After the last round is worked, and outside every transaction: the same games, read again.
  const gamesMoved: string[] = [];
  for (const [eventId, before] of gamesBefore) {
    const after = await settledGamesAsRead(eventId);
    const count = after ? [...before].filter(([gameId, paid]) => after.has(gameId) && after.get(gameId) !== paid).length : 0;
    if (count === 0) continue;
    gamesMoved.push(sideGamesMovedWords(listed.find((round) => round.eventId === eventId)?.tournament ?? "a tournament", count));
    try {
      await logAudit(eventId, "score", sideGamesMovedOnRecord(count));
    } catch (e) {
      unstable_rethrow(e);
    }
  }
  return {
    ok: true,
    ...(gamesMoved.length > 0 ? { gamesMoved } : {}),
    ...(notFinished.length > 0 ? { notFinished } : {}),
    ...(left.size > 0 ? { leftAsTheyWere: [...left.values()] } : {}),
    ...(keptOnTheOld ? { kept: true } : {}),
    ...(stillToPlay ? { stillToPlay } : {}),
  };
}

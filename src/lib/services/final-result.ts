import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/services/action-shared";
import { matchSideNames } from "@/lib/services/side-names";
import { nassauStagesIn } from "@/lib/services/expenses";
import { ROW_HELD, heldAs, type HeldMatch } from "@/lib/domain/entry-under";
import { marginRefusal, marginToHoles, resolveMatch, sideThatConceded } from "@/lib/domain/match";
import { holesIn } from "@/lib/domain/match-started-from";
import { isLeaguePointsSystem } from "@/lib/domain/league-meeting";
import {
  NO_NINES,
  asksForNines,
  nineFrom,
  ninesRefusal,
  ninesToKeep,
  resultOnlyColumn,
  type NineResult,
  type ResultOnly,
} from "@/lib/domain/result-only";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";
import { clubHasEveryFigure, stoppedKept } from "@/lib/domain/card-write";
import { refusedOver, resultOver, type ResultSaved } from "@/lib/domain/result-over-holes";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A FINAL RESULT, WRITTEN THE ONE WAY (QS2, the Golf Pro's ruling of 8 Dec 2026).
 *
 * Every door that takes a winner and a margin — the round-code card
 * (`savePlayMatchResult`), the desk and the player app (`applyMatchResult`) —
 * writes what this returns: the card `marginToHoles` builds, which every margin
 * reader reads exactly as before, AND the mark that says it is a result and
 * not a card (`Match.resultOnly`), with the winner of each nine where the
 * caller gave them. Before the mark, a phoned-in "2 UP" was sixteen halves and
 * two wins on the 17th and 18th, and a Nassau paid the back nine and halved the
 * front on holes nobody reported.
 *
 * The nines never block the save (a secretary taking a call at the bar must be
 * able to record "2 UP" when the caller does not know them): an absent nine
 * waits. Only three results that cannot all be true are refused, in words,
 * and then nothing is saved (`ninesRefusal`).
 */
export async function finalResultWrite(input: {
  match: { eventId: string; stageId: string; holes: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string };
  winner: NineResult;
  margin: string;
  /** The round's length, from the stored card. */
  total: number;
  /** As sent: "A", "B", "H", or anything else for "not given". */
  nines?: { front?: unknown; back?: unknown } | null;
}): Promise<{ ok: true; holes: HoleResult[]; resultOnly: string; nines: ResultOnly } | { ok: false; error: string }> {
  const { match, winner, margin, total } = input;
  // Its callers ask first; the one writer asks again, so a door added later
  // cannot turn a margin no match finishes on into a card.
  const refusal = marginRefusal(winner, margin, total);
  if (refusal) return { ok: false, error: refusal };
  const holes = marginToHoles(winner, margin, total);
  const sent: ResultOnly = { front: nineFrom(input.nines?.front), back: nineFrom(input.nines?.back) };
  /**
   * ONLY THE NINES THE FORM ASKED FOR (Security SHOULD 1 on #1659, 9 Dec 2026).
   * The forms send them only where a Nassau reads the match, but a "use server"
   * door is called with whatever the caller likes: nines stored on a match no
   * Nassau reads would sit unread until somebody added a Nassau to the round,
   * and then pay as given. So the server asks the same question the form does
   * (`ninesAskedFor`) and stores none where it is not asked.
   */
  const asked = (sent.front !== null || sent.back !== null) && (await ninesAskedFor(match));
  const nines = ninesToKeep(winner, total, asked ? sent : NO_NINES);
  if (nines.front !== null && nines.back !== null) {
    const names = await matchSideNames(match);
    const refused = ninesRefusal(winner, nines, names);
    if (refused) return { ok: false, error: refused };
  }
  return { ok: true, holes, resultOnly: resultOnlyColumn(holes, nines), nines };
}

/** A result whose write changed nothing: `match` where the answer carries it, and `gone` where the event holds it no more. */
type Landed = ResultSaved & { gone?: true; match?: HeldMatch };

/**
 * A result whose write found the row changed since it was read: what another phone put there meanwhile, to be asked about,
 * or the same result already stored. Null where the row is as it was read, so it was the sign-off that stopped it. `gone`:
 * the event holds the match no more, whatever the page said it started from.
 *
 * THE CONCESSION IS ASKED ABOUT FIRST (24 Dec 2026), and of every page, the ones that do not say what they started from too.
 * It leaves the holes as they were, so by the holes alone it was taken for a sign-off. One recorded since the read stands
 * (`concededMeanwhile`); one taken back since is a match changed elsewhere, unless this same result is there already.
 *
 * WHAT STANDS IS THE LAST WORD ON THE PHONE'S COPY (24 Dec 2026, sheet s, 1d). A phone keeps a refused result in its queue and
 * sends it again after about 15 seconds. That send read the concession as one already there, and took it off with nobody
 * pressing anything. So a refusal over a concession, or over a pair that did not turn up, says that no other try can change it:
 * `clubHasEveryFigure` where the club has the player's result on its record, `stoppedKept` where it has none of it. Every other
 * refusal here may go again: the write asks for the row, so what stands refuses the second send as it did the first.
 */
export async function landedMeanwhile(input: {
  /** The match as the door read it. */
  match: { id: string; eventId: string; forfeitedBy: string; absentSide: string };
  total: number;
  writing: { holes: HoleResult[]; resultOnly: string };
  startedFrom: unknown;
  /** This door's save takes a concession off (`clearsConcession`), so its write asked for the one it read. Never in a cup. */
  clears: boolean;
  /** The player whose phone sent it, by name. Null: the Committee's own press, at the desk or on a phone. */
  phoneOf: string | null;
}): Promise<Landed | null> {
  const { match, total, writing, startedFrom, clears, phoneOf } = input;
  const { id: matchId, eventId } = match;
  const row = await prisma.match.findFirst({
    where: { id: matchId, eventId },
    select: { ...ROW_HELD, eventId: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true },
  });
  if (!row) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, gone: true };
  const moved = clears && (row.forfeitedBy !== match.forfeitedBy || row.absentSide !== match.absentSide);
  const elsewhere = (): Landed => ({ ok: false, error: MATCH_CHANGED_ELSEWHERE, match: heldAs(row) });
  if (moved && (row.forfeitedBy !== "" || row.absentSide !== "")) {
    const names = await matchSideNames(row);
    const told = concededMeanwhile({ row, names, writing, phoneOf });
    // A league's pair that did not turn up, and nobody conceded: its match has changed. The club is told nothing of the result.
    if (!told) return { ...elsewhere(), ...stoppedKept(MATCH_CHANGED_ELSEWHERE, new Date()) };
    if (told.line === null) return { ...told.answer, match: heldAs(row) };
    // Only once the line is there may the phone forget its copy. Never thrown: a phone with no answer would send it again.
    const recorded = await logAudit(eventId, "match.result-not-taken", told.line, { matchId, actor: phoneOf ?? undefined }).then(
      () => true,
      () => false,
    );
    return { ...(recorded ? clubHasEveryFigure(told.answer) : stoppedKept(told.answer.error, new Date())), match: heldAs(row) };
  }
  if (startedFrom === undefined) return moved ? elsewhere() : null;
  const over = resultOver({ row, total, writing, startedFrom, undoesConcession: clears && row.forfeitedBy !== "" });
  if (over === "already") return { ok: true };
  if (over !== "write") return refusedOver(over);
  return moved ? elsewhere() : null;
}

/**
 * A CONCESSION RECORDED WHILE A TYPED RESULT WAS ON ITS WAY STANDS (Golf Product Lead, 24 Dec 2026). It ended the match when it
 * was made and cannot be withdrawn (Rule 3.2b), so a result sent by somebody whose screen never showed it is no result of that
 * match. Nothing is written. Only a press that saw the concession takes it off, which is how a wrong one is put right.
 *
 * A PLAYER is told who conceded and who won, and is never asked whether to replace it: so no `changed`, which is what makes a
 * phone ask. `line` is for the Committee, in Recent changes. THE COMMITTEE is told the same at its own press, and may replace
 * it: `changed` says over a result, never over so many holes.
 */
function concededMeanwhile(input: {
  row: { holes: string; forfeitedBy: string; absentSide: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string };
  names: { a: string; b: string };
  writing: { holes: HoleResult[] };
  phoneOf: string | null;
}): { answer: ResultSaved & { ok: false; error: string }; line: string | null } | null {
  const { row, names, writing, phoneOf } = input;
  const side = row.absentSide === "" ? sideThatConceded(row) : null;
  if (side === null) return null;
  const [gave, won] = side === "A" ? [names.a, names.b] : [names.b, names.a];
  if (phoneOf === null) {
    const error = `Not saved. This match has been entered somewhere else since you opened it: ${gave} conceded. Reload to see it. If that is wrong, enter the result again.`;
    return { answer: { ok: false, error, changed: { holes: holesIn(row.holes), result: true, conceded: true } }, line: null };
  }
  const result = typedInWords(writing.holes, names);
  return {
    answer: {
      ok: false,
      error: `Not saved. The organizer recorded that ${gave} conceded this match while you were saving, so ${won} is the winner. Reload to see it. If that is wrong, tell the organizer.`,
    },
    line: `${names.a} v ${names.b}: a result sent from ${phoneOf}'s phone (${result}) was not taken, because the match had been conceded.`,
  };
}

/** A typed result as Recent changes says it: "Ann won 2&1". */
function typedInWords(holes: HoleResult[], names: { a: string; b: string }): string {
  // A typed result is laid out from the 1st, whatever tee they went off, and is read from there.
  const typed = resolveMatch(holes, 1);
  return typed.winner === "A" || typed.winner === "B" ? `${typed.winner === "A" ? names.a : names.b} won ${typed.resultText}` : "halved";
}

/** Recent changes, once: the Committee was asked, and put a typed result in place of the concession `match` was read with. */
export async function concessionReplaced(
  match: { id: string; eventId: string; forfeitedBy: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string },
  holes: HoleResult[],
  by: string,
): Promise<void> {
  const side = sideThatConceded(match);
  if (side === null) return;
  const names = await matchSideNames(match);
  const line = `${names.a} v ${names.b}: ${side === "A" ? names.a : names.b}'s concession was replaced by ${typedInWords(holes, names)}, entered by ${by}.`;
  await logAudit(match.eventId, "match.forfeit.undo", line, { matchId: match.id, actor: by });
}

/**
 * Whether the Final result form asks who won each nine: a Nassau reads this
 * match — a Nassau side game on its round with a stake, or the tournament's
 * match points counted in Nassau — and it is played over eighteen holes. Every
 * other form is unchanged.
 */
export async function ninesAskedFor(match: { eventId: string; stageId: string; holes: string }): Promise<boolean> {
  return (await ninesAskedOnRound(match.eventId, match.stageId))(match.holes);
}

/** The same question for every match of one round, asked of the database once. */
export async function ninesAskedOnRound(eventId: string, stageId: string): Promise<(holesJson: string) => boolean> {
  const [games, event] = await Promise.all([
    prisma.sideGame.findMany({
      where: { eventId, stageId, kind: "nassau" },
      select: { kind: true, stageId: true, buyInCents: true, stakeNote: true },
    }),
    prisma.event.findUnique({ where: { id: eventId }, select: { leaguePoints: true } }),
  ]);
  const leagueNassau = isLeaguePointsSystem(event?.leaguePoints) && event?.leaguePoints === "nassau";
  const nassauReadsIt = nassauStagesIn(games).has(stageId) || leagueNassau;
  return (holesJson) => {
    let holeCount = 18;
    try {
      const parsed = JSON.parse(holesJson) as unknown[];
      if (Array.isArray(parsed) && parsed.length > 0) holeCount = parsed.length;
    } catch {
      // The round's usual length.
    }
    return asksForNines({ holeCount, nassauReadsIt });
  };
}

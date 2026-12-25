import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/services/action-shared";
import { concessionBeneath } from "@/lib/services/concession-kept";
import { matchSideNames } from "@/lib/services/side-names";
import { nassauStagesIn } from "@/lib/services/expenses";
import { ROW_HELD, concessionUnder, heldAs, type HeldMatch } from "@/lib/domain/entry-under";
import { concessionStands, lostByAbsence, type Pressing, type Standing } from "@/lib/domain/concession-stands";
import { absenceOf } from "@/lib/domain/absent-pair";
import { sidesOf } from "@/lib/domain/drawn-as-seen";
import { marginRefusal, marginToHoles, resolveMatch, sideThatConceded } from "@/lib/domain/match";
import { holesIn } from "@/lib/domain/match-started-from";
import { isLeaguePointsSystem } from "@/lib/domain/league-meeting";
import {
  NO_NINES,
  asksForNines,
  nineFrom,
  ninesRefusal,
  ninesToKeep,
  readResultOnly,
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
/** A match as its row holds it, with its two sides: what a typed result met. */
type RowMet = Parameters<typeof heldAs>[0] & { id: string; eventId: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string; scoredAt: Date | null };
/** A typed result as it is stored. */
type Writing = { holes: HoleResult[]; resultOnly: string };

/**
 * A result whose write found the row changed since it was read: what another phone put there meanwhile, to be asked about,
 * or the same result already stored. Null where the row is as it was read, so it was the sign-off that stopped it. `gone`:
 * the event holds the match no more, whatever the page said it started from.
 *
 * THE CONCESSION IS ASKED ABOUT FIRST (24 Dec 2026), and of every page, the ones that do not say what they started from too.
 * It leaves the holes as they were, so by the holes alone it was taken for a sign-off. The door asked `concessionStands` of the
 * row it read; this asks it of the row as it is now, with the same press and the same page, and says what it says in the same
 * words (`overConcession`). One taken back since is a match changed elsewhere, unless this same result is there already.
 *
 * Any refusal but those may go again: the write asks for the row, so what stands refuses the second send as it did the first.
 */
export async function landedMeanwhile(input: {
  /** The match as the door read it. */
  match: { id: string; eventId: string; forfeitedBy: string; absentSide: string };
  total: number;
  writing: Writing;
  startedFrom: unknown;
  /** Somebody pressed it (`resultOver`): one that nobody pressed is never written over a match blank by now. */
  pressed: boolean;
  /** The press and its page, as the door asked `concessionStands` of them. Not a cup: its write asked for the concession it read. */
  by: Pressing;
  drew: unknown;
  cup: boolean;
  /** The player whose phone sent it, by name. Null: the Committee's own press, at the desk or on a phone. */
  phoneOf: string | null;
}): Promise<Landed | null> {
  const { match, total, writing, startedFrom, pressed, by, drew, cup, phoneOf } = input;
  const { id: matchId, eventId } = match;
  const row = await prisma.match.findFirst({
    where: { id: matchId, eventId },
    select: { ...ROW_HELD, id: true, eventId: true, scoredAt: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true },
  });
  if (!row) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, gone: true };
  const standing = concessionStands({ row, by, drew, cup, beneath: await concessionBeneath(matchId, row) });
  if (standing === "stands" || standing === "beneath") return overConcession({ standing, row, writing, phoneOf });
  const moved = !cup && (row.forfeitedBy !== match.forfeitedBy || row.absentSide !== match.absentSide);
  const elsewhere = (): Landed => ({ ok: false, error: MATCH_CHANGED_ELSEWHERE, match: heldAs(row) });
  // Who was not there, with no loser written: it is the organizer's record all the same, and no other send is taken over it.
  // But not where the match is to be played later: this may be it, so a person's press goes again, over the row as it is by then,
  // and one that nobody pressed is answered below, over a blank match (`resultOver`).
  const [teamAId, teamBId] = sidesOf(row);
  const absence = absenceOf({ ...row, teamAId, teamBId });
  const later = absence !== null && absence.who !== "both" && absence.answer === "later";
  if (moved && row.absentSide !== "" && !later) return { ...elsewhere(), ...stoppedKept(MATCH_CHANGED_ELSEWHERE, new Date()) };
  const over = resultOver({ row, total, writing, startedFrom, undoesConcession: standing === "may-go", pressed });
  if (over === "already") return { ok: true };
  if (standing === "gone") return overConcession({ standing, row, writing, phoneOf });
  if (over !== "write") return refusedOver(over);
  return moved ? elsewhere() : null;
}

/**
 * WHAT A TYPED RESULT IS ANSWERED OVER A CONCESSION IT MAY NOT TAKE OFF (`concessionStands`), at every door and whenever the
 * concession came: hours before the press, or between the door's read and its write. Nothing is written over the match.
 *
 * IT IS THE LAST WORD ON THE PHONE'S COPY (sheet s, 1d). A phone keeps a refused result in its queue and sends it again after
 * about 15 seconds, at once where a hole was tapped meanwhile, and again where the answer was lost. A copy never
 * says it drew a concession, so no other try can be taken, and every one of them is answered the same: `clubHasEveryFigure` where the club
 * has the player's result on its record, `stoppedKept` where it has none of it.
 */
export async function overConcession(input: { standing: Extract<Standing, "stands" | "beneath" | "gone">; row: RowMet; writing: Writing; phoneOf: string | null }): Promise<Landed> {
  const { standing, row, writing, phoneOf } = input;
  const told = standing === "gone" ? null : whatStands({ row, names: await matchSideNames(row), writing, phoneOf });
  if (!told) return { ...stoppedKept(MATCH_CHANGED_ELSEWHERE, new Date()), match: heldAs(row) };
  if (told.line === null) return { ...told.answer, match: heldAs(row) };
  // Only once the line is there may the phone forget its copy. Never thrown: a phone with no answer would send it again.
  const recorded = await onTheRecordOnce(row, told.line, phoneOf).then(
    () => true,
    () => false,
  );
  return { ...(recorded ? clubHasEveryFigure(told.answer) : stoppedKept(told.answer.error, new Date())), match: heldAs(row) };
}

/** The Committee's line of a result not taken: one for each result of a match since it was conceded, however often the phone sent it. */
async function onTheRecordOnce(row: RowMet, line: string, phoneOf: string | null): Promise<void> {
  const action = "match.result-not-taken";
  const there = await prisma.auditLog.findFirst({
    where: { eventId: row.eventId, matchId: row.id, action, detail: line, ...(row.scoredAt ? { createdAt: { gte: row.scoredAt } } : {}) },
    select: { id: true },
  });
  if (!there) await logAudit(row.eventId, action, line, { matchId: row.id, actor: phoneOf ?? undefined });
}

/**
 * WHAT STANDS, IN WORDS (Golf Product Lead, 24 Dec 2026, sheet s, 1c). A concession ended the match when it was made and cannot
 * be withdrawn (Rule 3.2b), so a result sent over it is no result of that match.
 *
 * A PLAYER is told who conceded and who won, and is never asked whether to replace it: so no `changed`, which is what makes a
 * phone ask. `line` is for the Committee, in Recent changes. THE COMMITTEE is told the same at its own press, and may replace
 * it: `changed` says over a result, never over so many holes. A PAIR THAT DID NOT TURN UP conceded nothing: a player is told of
 * that, with no line, so the phone keeps the card; and for the Committee (null) it is a match changed elsewhere.
 *
 * KEPT BENEATH THE SCORES THE ORGANIZER ENTERED (hard case 2): the scores decide, and a player's result ends neither them nor the
 * concession. He is told both. The Committee's own result over one is taken, so it never comes here.
 */
function whatStands(input: {
  row: RowMet;
  names: { a: string; b: string };
  writing: Writing;
  phoneOf: string | null;
}): { answer: ResultSaved & { ok: false; error: string }; line: string | null } | null {
  const { row, names, writing, phoneOf } = input;
  const beneath = concessionUnder(row);
  const side = sideThatConceded({ ...row, forfeitedBy: beneath || row.forfeitedBy });
  if (side === null) return null;
  const [gave, won] = side === "A" ? [names.a, names.b] : [names.b, names.a];
  if (lostByAbsence(row)) {
    if (phoneOf === null) return null;
    const error = `Not saved. The organizer recorded that ${gave} did not turn up for this match. Reload to see it. If that is wrong, tell the organizer.`;
    return { answer: stoppedKept(error, new Date()), line: null };
  }
  if (phoneOf === null) {
    const error = `Not saved. This match has been entered somewhere else since you opened it: ${gave} conceded. Reload to see it. If that is wrong, enter the result again.`;
    return { answer: { ok: false, error, changed: { holes: holesIn(row.holes), result: true, conceded: true } }, line: null };
  }
  const result = typedInWords(writing, names);
  return {
    answer: {
      ok: false,
      error: beneath
        ? `Not saved. ${gave} conceded this match, and the scores entered by the organizer now decide it. If the result is wrong, tell the organizer.`
        : `Not saved. The organizer recorded that ${gave} conceded this match, so ${won} is the winner. Reload to see it. If that is wrong, tell the organizer.`,
    },
    line: `${names.a} v ${names.b}: a result sent from ${phoneOf}'s phone (${result}) was not taken, because the match had been conceded.`,
  };
}

/**
 * A typed result as Recent changes says it: "Ann won 2&1", and each nine a Nassau was given with it: "; front nine Ann, back nine
 * halved". A phone that is told its result was not taken forgets it, so what was typed is on that line or nowhere.
 */
function typedInWords(writing: Writing, names: { a: string; b: string }): string {
  const { holes } = writing;
  // A typed result is laid out from the 1st, whatever tee they went off, and is read from there.
  const typed = resolveMatch(holes, 1);
  const won = typed.winner === "A" || typed.winner === "B" ? `${typed.winner === "A" ? names.a : names.b} won ${typed.resultText}` : "halved";
  const given = readResultOnly(writing) ?? NO_NINES;
  const nine = (which: "front" | "back") => {
    const by = given[which];
    return by === null ? [] : [`${which} nine ${by === "H" ? "halved" : by === "A" ? names.a : names.b}`];
  };
  const nines = [...nine("front"), ...nine("back")];
  return nines.length === 0 ? won : `${won}; ${nines.join(", ")}`;
}

/**
 * Recent changes, once: the Committee put a typed result in place of the concession `match` was read with, asked or not. Never of
 * a pair that did not turn up. NEVER THROWN: the result is stored by then, and the day, the prizes and the draw still follow it.
 */
export async function concessionReplaced(match: Omit<RowMet, "scoredAt">, writing: Writing, by: string): Promise<void> {
  const side = sideThatConceded(match);
  if (side === null || lostByAbsence(match)) return;
  try {
    const names = await matchSideNames(match);
    const line = `${names.a} v ${names.b}: ${side === "A" ? names.a : names.b}'s concession was replaced by ${typedInWords(writing, names)}, entered by ${by}.`;
    await logAudit(match.eventId, "match.forfeit.undo", line, { matchId: match.id, actor: by });
  } catch (err) {
    console.error("a concession was replaced and Recent changes has no line of it", err);
  }
}

/** What a file says of a row it left alone, over a match somebody conceded (on the row, or beneath the scores that decide it) or did not turn up for: in the import's own list. */
export async function leftAsConceded(match: { eventId: string; holes: string; under: string; forfeitedBy: string; absentSide: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string }): Promise<string> {
  const names = await matchSideNames(match);
  const gave = sideThatConceded({ ...match, forfeitedBy: match.forfeitedBy || concessionUnder(match) }) === "B" ? names.b : names.a;
  return `${names.a} v ${names.b}: left as it was, because ${gave} ${lostByAbsence(match) ? "did not turn up for this match. If the file is right, clear the match" : "conceded this match. If the file is right, undo the concession"} and import again.`;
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

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { halvedByAbsence } from "@/lib/domain/absent-pair";
import {
  MATCH_STANDS,
  enteredByHand,
  namesTheMatch,
  holesWithScores,
  notClearedWords,
  notJudgedWords,
  resultInWords,
  sawThisResult,
  scoresNotClearedWords,
  standingInWords,
  standsKey,
  strokesNotSavedWords,
  unnamedByClear,
  type CardHeld,
  type CardsUnder,
  type LeftOut,
  type MatchStands,
  type SeenByClear,
} from "@/lib/domain/match-started-from";
import type { MatchOfTheSheet } from "@/lib/domain/match-start";
import { matchStartsFor } from "@/lib/services/match-start";
import { matchSideNames } from "@/lib/services/side-names";
import { effectiveScoreStatus, settingsOf } from "@/lib/services/tournament";
import { allowsAutoConfirm } from "@/lib/tournament-settings";

/**
 * THE MATCH A SAVE STARTED FROM, ASKED OF THE DATABASE. The rule, and why, is in `domain/match-started-from.ts`; here are the
 * cards it needs, and the questions the writers ask: strokes, a Clear, a press that judges a result, and a result worked again
 * from its cards.
 */
type Db = Prisma.TransactionClient;
/** The match as the caller read it: its sides, and how it stood. */
export type StandingMatch = MatchOfTheSheet &
  MatchStands & { id: string; eventId: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string; absentSide: string };

const list = (json: string): unknown[] => {
  try {
    const raw: unknown = JSON.parse(json);
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
};

/** Where each side has a score, from the cards as they are stored now. A pick-up is a score: it may lose or halve a hole. */
export async function cardsUnder(match: { id: string; teamAId: string; teamBId: string }, total: number, db: Db = prisma): Promise<CardsUnder> {
  const scored = (strokes: string, pickedUp = "[]"): boolean[] => {
    const [s, p] = [list(strokes), list(pickedUp)];
    return Array.from({ length: total }, (_, i) => (typeof s[i] === "number" && s[i] > 0) || p[i] === true);
  };
  const either = (cards: boolean[][]): boolean[] => Array.from({ length: total }, (_, i) => cards.some((c) => c[i]));
  if (match.teamAId && match.teamBId) {
    const cards = await db.teamScorecard.findMany({ where: { matchId: match.id }, select: { teamId: true, strokes: true, pickedUp: true } });
    const of = (teamId: string) => either(cards.filter((c) => c.teamId === teamId).map((c) => scored(c.strokes, c.pickedUp)));
    return { between: "sides", a: of(match.teamAId), b: of(match.teamBId) };
  }
  const cards = await db.matchScorecard.findMany({ where: { matchId: match.id }, select: { slot: true, strokes: true } });
  const of = (slot: "A" | "B") => either(cards.filter((c) => c.slot === slot).map((c) => scored(c.strokes)));
  return { between: "players", a: of("A"), b: of("B") };
}

/** The result somebody entered that this save does not name, in words; or null, and the save may go. */
async function unnamedResult(match: StandingMatch, total: number, startedFrom: unknown, db: Db): Promise<string | null> {
  // Asked of the row alone first: most saves are of a match with no result, or name the one they were drawn from.
  if (list(match.holes).every((h) => h === null) || namesTheMatch(startedFrom, match.holes, total)) return null;
  const { startHole } = (await matchStartsFor(match.eventId, db))(match);
  if (!enteredByHand(match, await cardsUnder(match, total, db), startHole)) return null;
  return resultInWords(match.holes, startHole, await matchSideNames(match, db));
}

/**
 * MAY THESE STROKES BE SAVED? Asked before the card is written, so a refused card is not kept either.
 *
 * `already`: the club holds every stroke this save brings, so it is the same save sent again after its answer was lost. It
 * succeeds, writes nothing, and the result entered since stands.
 *
 * Over a match halved because a pair did not turn up they may: that is the league's answer, and here the pair is playing.
 */
export type StrokesOver<C> = { may: "write"; over: string } | { may: "already"; held: C } | { may: "no"; error: string };
export async function strokesOverTheMatch<C>(input: {
  match: StandingMatch;
  total: number;
  startedFrom: unknown;
  /** The stored card, where the one sent changes nothing on it. */
  held: () => Promise<C | null>;
}): Promise<StrokesOver<C>> {
  const { match, total, startedFrom, held } = input;
  const standing = halvedByAbsence(match) ? null : await unnamedResult(match, total, startedFrom, prisma);
  if (standing === null) return { may: "write", over: standsKey(match) };
  const already = await held();
  return already !== null ? { may: "already", held: already } : { may: "no", error: strokesNotSavedWords(standing, match.teamAId && match.teamBId ? "sides" : "players") };
}

/** What stands for this match now, in words, or null where it has no result. */
const standingOf = async (match: StandingMatch, db: Db = prisma): Promise<string | null> =>
  standingInWords(match, (await matchStartsFor(match.eventId, db))(match).startHole, await matchSideNames(match, db));

/** Every stroke card this match has, players' and sides', as a Clear reads them before it takes them off. */
type CardOnIt = CardHeld & { id: string };
export async function cardsOnTheMatch(match: { id: string; eventId: string }, db: Db): Promise<{ players: CardOnIt[]; sides: CardOnIt[] }> {
  const where = { eventId: match.eventId, matchId: match.id };
  const players = await db.matchScorecard.findMany({ where, select: { id: true, slot: true, strokes: true } });
  const sides = await db.teamScorecard.findMany({ where, select: { id: true, strokes: true, pickedUp: true } });
  return { players: players.map((c) => ({ ...c, pickedUp: "[]" })), sides: sides.map((c) => ({ ...c, slot: "" })) };
}

/**
 * Why a Clear is refused, or null. Asked inside its own transaction, of the row and the cards it is about to empty. What it did
 * not name is said: who won, where the match has a result; how many holes have scores, where it has none yet.
 */
export async function whyNotCleared(match: StandingMatch, total: number, cards: readonly CardHeld[], seen: SeenByClear, db: Db): Promise<string | null> {
  const unnamed = unnamedByClear(match, cards, seen, total);
  if (unnamed === null) return null;
  // The concession was on the screen, so the holes are what it has not seen.
  const standing = unnamed === "strokes" ? null : await standingOf(unnamed === "holes" ? { ...match, forfeitedBy: "" } : match, db);
  return standing !== null ? notClearedWords(standing) : scoresNotClearedWords(holesWithScores(match.holes, cards), match.teamAId && match.teamBId ? "sides" : "players");
}

/** A card changed between a Clear's read of it and its delete. Thrown, so that nothing of the Clear is kept. */
export class CardChangedMeanwhile extends Error {}
/** Takes those cards off, each only while it is as it was read. One begun since was never on the match this Clear judged, and stays. */
export async function takeCardsOff({ players, sides }: { players: readonly CardOnIt[]; sides: readonly CardOnIt[] }, db: Db): Promise<void> {
  for (const { id, strokes } of players) {
    if ((await db.matchScorecard.deleteMany({ where: { id, strokes } })).count === 0) throw new CardChangedMeanwhile();
  }
  for (const { id, strokes, pickedUp } of sides) {
    if ((await db.teamScorecard.deleteMany({ where: { id, strokes, pickedUp } })).count === 0) throw new CardChangedMeanwhile();
  }
}

/** Why a Confirm or a Dispute is refused, or null: the result it was shown (`seen`, whatever was posted) is not the one that stands. */
export async function whyNotJudged(match: StandingMatch, seen: unknown, done: "confirmed" | "disputed"): Promise<string | null> {
  return sawThisResult(seen, match) ? null : notJudgedWords(await standingOf(match), done);
}

/**
 * Why each of these was left out of an approval, asked of the club as it stands after it. A result that confirmed itself, where
 * players approve, is signed off here as it is on every screen, though its row still says it waits.
 */
export async function whyLeftOut(eventId: string, ids: readonly string[], shown: ReadonlyMap<string, unknown>): Promise<LeftOut[]> {
  if (ids.length === 0) return [];
  const [event, rows] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId } }),
    prisma.match.findMany({ where: { id: { in: [...ids] }, eventId } }),
  ]);
  const confirmsItself = event !== null && allowsAutoConfirm(settingsOf(event));
  const left: LeftOut[] = [];
  for (const id of ids) {
    const row = rows.find((r) => r.id === id);
    const status = row ? effectiveScoreStatus(row, confirmsItself) : "pending";
    if (!row) left.push({ id, is: "not-here", standing: null });
    else if (!sawThisResult(shown.get(id), row)) left.push({ id, is: "changed", standing: await standingOf(row) });
    else if (status === "disputed") left.push({ id, is: "disputed", standing: null });
    else if (status === "confirmed" || status === "auto-confirmed") left.push({ id, is: "signed-off", standing: null });
    else left.push({ id, is: "changed", standing: await standingOf(row) });
  }
  return left;
}

/**
 * MAY A RESULT WORKED FROM THE CARDS BE STORED OVER THIS ROW? Yes over the match the save was let write on, and over what it
 * stored itself (`judged`); yes over one other cards made, and over a match halved by absence, as the save was let write on.
 * A result entered, signed off or disputed since stands.
 */
export async function mayBeWorkedAgain(
  match: { id: string; teamAId: string; teamBId: string },
  row: MatchStands & { absentSide: string },
  judged: ReadonlySet<string>,
  total: number,
  startHole: number,
): Promise<boolean> {
  if (judged.has(standsKey(row))) return true;
  if (row.scoreStatus === "confirmed" || row.scoreStatus === "disputed") return false;
  if (halvedByAbsence({ ...row, teamAId: match.teamAId, teamBId: match.teamBId })) return true;
  return !enteredByHand(row, await cardsUnder(match, total), startHole);
}

/** A sign-off, dispute or reopening whose row had moved: true where somebody else had already done the same to the same result. */
export async function judgedMeanwhile(match: MatchStands & { id: string; eventId: string }, status: string): Promise<boolean> {
  const now = await prisma.match.findFirst({ where: { id: match.id, eventId: match.eventId }, select: MATCH_STANDS });
  return now !== null && now.scoreStatus === status && now.holes === match.holes && now.resultOnly === match.resultOnly && now.forfeitedBy === match.forfeitedBy;
}

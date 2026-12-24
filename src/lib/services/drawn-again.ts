import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  A_PHONE_AT_THE_CODE,
  clubHasEveryFigure,
  drawnAgainWords,
  fileCardsNotTakenWords,
  fileRowNotTakenWords,
  lineHolds,
  LINES_FROM_PHONES_AT_THE_CODE,
  matchAsItIs,
  noLongerListedWords,
  outOfDateWords,
  sentForAnOldPairWords,
  stoppedKept,
  type CardCell,
  type DrawnAgainReader,
  type HoleWon,
  type PairNames,
  type SentForAnOldPair,
  type SentPress,
} from "@/lib/domain/card-write";
import { lineupHidden } from "@/lib/domain/cup-lineup";
import { cleanMadeIn, cleanSeen, drawnAsSeen, madeHere, readDrawnFrom, sidesOf, type Sides } from "@/lib/domain/drawn-as-seen";
import { firstHoleForRound, holeNumber } from "@/lib/domain/hole-number";
import { marginRefusal } from "@/lib/domain/match";
import { roundScoring } from "@/lib/domain/round-scoring";
import { cleanMargin, isStroke } from "@/lib/domain/score-payload";
import { matchCalledOf } from "@/lib/domain/title-match";
import { logAudit } from "@/lib/services/action-shared";
import { mayWriteMatch, playerRoundRefusal } from "@/lib/services/match-membership";
import { myPlayerIds } from "@/lib/services/me";
import { refuseScoreWriteIfCompleted } from "@/lib/services/tournament-status";

/**
 * A SAVE FOR A PAIR NO LONGER IN THE MATCH IS REFUSED, AND THE CLUB IS TOLD (n13, 23 Dec 2026). The one door-side verdict.
 *
 * Draw again keeps a match's row and gives it other players, so a tap from a page opened before names a match that still
 * exists and is somebody else's. Every match door asks here, with the pair its page drew (`seen`, `cleanSeen`): after its
 * entry gates, before it asks whose match it is, and again wherever its write matched no row. The round-code doors ask
 * `refuseIfDrawnAgain` with the row they hold; the signed-in ones ask `forThisDraw`, which finds it. Null: the save is for
 * the match as it is, or this is not the question that refuses it, and the door carries on.
 *
 *   on a phone, in the match now, or in a pair it had before   told, and one line on the club's record holding every figure;
 *   at the desk                                                told, and no line: the desk is the club;
 *   a pair this match never had, or one the door cannot read   the page is out of date: no line, and no name repeated.
 *
 * AT THE ROUND CODE A NAME IS CHOSEN, NEVER PROVED (Golf, 23 Dec, sections 3a, 4 and 5). A tapped match opens there as its first
 * player whoever holds the phone, so nobody is "you" and the line names nobody, unless the phone was asked: its own stroke
 * card, or the one phone that keeps the group. And a phone opened as somebody in neither pair may hold the only word that two
 * players played a match the draw no longer has: the club is told, where the copy says it was made at this round's code for a
 * pair this match really had. No line of it changes a score. A match takes a fixed number of lines from phones at the round code:
 * past them nothing is written, the club is not said to have been told, and the phone keeps its card.
 *
 * THE LINE IS WRITTEN BEFORE THE ANSWER. `forGood` lets the phone forget its copy, so it is said only once the club holds
 * the figures. A line that cannot be written is `ClubNotTold`, thrown past every door's own catch: the phone tries again.
 */

/** What the verdict reads of the match, from the row the door has already found in its own event. */
export const DRAWN_ROW = {
  id: true,
  stageId: true,
  round: true,
  drawnFrom: true,
  playerAId: true,
  playerBId: true,
  teamAId: true,
  teamBId: true,
} as const satisfies Prisma.MatchSelect;
export type DrawnRow = Prisma.MatchGetPayload<{ select: typeof DRAWN_ROW }>;

/** Who is pressing. `playerIds` is asked only once a save is being refused. */
export type DrawnAgainActor =
  | { at: "desk" }
  /**
   * `staff`: an organizer keeping a match on their own phone. In neither pair, they are the desk. `code`: a holder of the round's
   * code, with where the copy says it was made, as it came.
   */
  | { at: "phone"; staff: boolean; playerIds: () => Promise<Iterable<string>>; epoch?: number; code?: { madeIn: unknown } };

/** What the save held, as it came: nothing here is trusted, and only what reads as a hole or a stroke is repeated. */
export type HeldPress =
  | { kind: "holes"; sent: unknown; read: unknown }
  /** `ball`: a phone's own card is `null`; a scorer's names the player; the console's saver names the slot, of the pair sent with it. */
  | { kind: "strokes"; sent: unknown; read: unknown; ball: { playerId: string } | { slot: "A" | "B" } | null }
  | { kind: "result"; winner: unknown; margin: unknown }
  /** Who conceded, or "" where a concession is being taken back. */
  | { kind: "concession"; by: string }
  | { kind: "clear" };

export interface DrawnAgainRefusal {
  ok: false;
  error: string;
  /** The club holds every figure of it: the phone may forget its copy, and must not send it again. */
  forGood?: true;
  /** No other try can change it and the club holds nothing of it: the phone keeps the card, says so, and stops sending it (`stoppedKept`). */
  stopped?: "kept";
  /** The club's instant, beside that mark. */
  at?: string;
  /** The match as it is now, by name ("zz-Cat v zz-Ann"), for a person who has it to go to: the press beside the words opens it. */
  open?: string;
}

/** The club's line for a refused save, and the press that says the notice has been read. */
export const OLD_PAIR_SENT = "old-pair.sent";
export const OLD_PAIR_READ = "old-pair.read";

/** The club's line could not be written, so nothing may say it was: thrown to the phone, which keeps its copy. */
export class ClubNotTold extends Error {}

/** A pair the door cannot read, or one no page of this match can have shown. */
export const outOfDate = (): DrawnAgainRefusal => ({ ok: false, error: outOfDateWords("match") });

const named = (sides: Sides, names: ReadonlyMap<string, string>): PairNames => ({ a: names.get(sides[0]) ?? "a player", b: names.get(sides[1]) ?? "a player" });

const isWon = (v: unknown): v is HoleWon => v === "A" || v === "B" || v === "H";
const LONGEST_CARD = 18;
/**
 * A RESULT AS THE CLUB'S LINE MAY SAY IT, or null where no door would take it. The margin is judged by the doors' own rule
 * (`marginRefusal`), at the longest round so never more strictly than the door that asks next. One it takes is said as it came,
 * so "3  &  2" is not lost; one it does not is free text, and none of that goes on the club's record. Then nothing is told and
 * nothing forgotten: the door refuses it in its own words ("isn't a margin"), as it refuses it for any match.
 */
function resultSent(winner: unknown, margin: unknown): SentPress | null {
  if (!isWon(winner)) return null;
  // Halved carries no margin: whatever is left in the box is not read.
  if (winner === "H") return { kind: "result", winner, margin: "" };
  const typed = cleanMargin(margin).replace(/\s+/g, " ").trim();
  return marginRefusal(winner, typed, LONGEST_CARD) === null ? { kind: "result", winner, margin: typed } : null;
}

export async function refuseIfDrawnAgain(input: {
  eventId: string;
  row: DrawnRow;
  actor: DrawnAgainActor;
  seen: Sides | null;
  sent: HeldPress;
  /** Why this door takes no score at all, or null: for a door that has not asked yet. A lineup not announced is answered before it. */
  shut?: () => Promise<string | null>;
}): Promise<DrawnAgainRefusal | null> {
  const { eventId, row, actor, seen } = input;
  const now = sidesOf(row);
  if (drawnAsSeen({ now, seen, slotted: true, drawnAgain: !!row.drawnFrom })) return null;

  const stage = await prisma.stage.findFirst({ where: { id: row.stageId, eventId }, select: { type: true, singleMatchRule: true, holes: true, nine: true, scoreKeeping: true, endCheck: true, lineupPublished: true } });
  // A cup lineup not announced yet is not shown: the door says so in its own sentence (`LINEUP_HIDDEN`), to everybody but staff.
  if (actor.at === "phone" && !actor.staff && stage && lineupHidden(stage)) return null;
  const shut = await input.shut?.();
  if (shut) return { ok: false, error: shut };

  const before = readDrawnFrom(row.drawnFrom);
  // Drawn again before the pairs were kept, so who was in it then is not known.
  const unknown = !!row.drawnFrom && (before.length === 0 || before.some((p) => !p.a || !p.b));
  // A pair this match never had is one no page of it can have shown.
  if (seen && !unknown && !before.some((p) => p.a === seen[0] && p.b === seen[1])) return outOfDate();

  const mine = actor.at === "phone" ? [...(await actor.playerIds())].filter(Boolean) : [];
  const players = await prisma.player.findMany({ where: { eventId, id: { in: [...now, ...(seen ?? []), ...mine] } }, select: { id: true, name: true } });
  const names = new Map(players.map((p) => [p.id, p.name]));
  // Where the match's own record holds the pair, that is the proof, and somebody whose entry was deleted since is still in it:
  // the copy is answered, not told "out of date" for ever. Asked only where the record cannot say.
  if (seen && unknown && !seen.every((id) => names.has(id))) return outOfDate();

  const nowNamed = named(now, names);
  const match = matchCalledOf(row, stage);
  const was = seen ? named(seen, names) : null;
  const inItNow = mine.find((id) => now.includes(id));
  const inItBefore = mine.find((id) => before.some((p) => p.a === id || p.b === id));
  let who = inItNow ?? inItBefore;
  const sender = names.get(who ?? mine[0] ?? "") ?? null;
  const said = asSaid(input.sent, { seen, names, mine, sender, firstHole: firstHoleForRound(stage) });
  if (!said) return null;
  const { sent, own } = said;
  const answer = (reader: DrawnAgainReader): DrawnAgainRefusal => ({
    ok: false,
    error: drawnAgainWords({ reader, sent, was, now: nowNamed, match, own }),
    ...(reader === "desk" || reader === "in-it" || (reader === "a-phone" && inItNow) ? { open: matchAsItIs(nowNamed) } : {}),
  });
  if (actor.at === "desk") return answer("desk");
  const { code } = actor;
  /** No line was written, so nothing is forgotten: the card stays on the phone, and is not sent again. */
  const untold = () => stoppedKept(answer("a-phone-untold").error, new Date());
  /** The phone was asked its name, or its player signed in. */
  let asked = !code || (sent.kind === "strokes" && (own || !seen)) || (stage !== null && roundScoring(stage).scoreKeeping === "group");

  if (!who) {
    if (actor.staff) return answer("desk");
    // One scorer keeping a group's cards is in neither pair, and holds the card all the same.
    const scorer = mine.length > 0 && (await mayWriteMatch({ eventId, match: row, actorIds: mine, epoch: actor.epoch })).ok;
    if (scorer) {
      who = mine[0];
    } else if (code && seen && !unknown && madeHere(cleanMadeIn(code.madeIn), { eventId, stageId: row.stageId })) {
      asked = false;
    } else {
      if (code && (!seen || unknown)) return untold();
      return unknown && mine.length > 0 ? stoppedKept(answer("not-in-it").error, new Date()) : null;
    }
  }
  const whose = asked ? (names.get(who ?? "") ?? "A player") : null;
  const send: SentForAnOldPair = { sent, was, now: nowNamed, match };
  const told = await tellTheClub({ eventId, matchId: row.id, who: whose ?? A_PHONE_AT_THE_CODE, detail: sentForAnOldPairWords({ who: whose, ...send }), atTheCode: code ? send : null });
  if (!told) return untold();
  if (!asked) return clubHasEveryFigure(answer("a-phone"));
  return clubHasEveryFigure(answer(inItBefore && !inItNow ? "out-of-it" : "in-it"));
}

/**
 * A MATCH THE DOOR CANNOT FIND, for a player's own card (n13): the one answer of the six doors that take one. Worked from what
 * the door already holds, and it asks for nothing more. `plain` is the door's own sentence.
 */
export function noSuchMatchAnswer(input: { madeIn: unknown; here: { eventId: string; stageId?: string }; plain: string; now: Date }): DrawnAgainRefusal {
  return madeHere(cleanMadeIn(input.madeIn), input.here) ? stoppedKept(noLongerListedWords(), input.now) : { ok: false, error: input.plain };
}

/**
 * THE SAME QUESTION AT A SIGNED-IN DOOR (the player's match page, Score entry), which has not found the match yet. Answers
 * the pair to hold in the write's WHERE (`asDrawn`), or the refusal. A match this event does not hold is the door's own to
 * answer. Its entry gates are asked here only where a save is being refused, so asking costs an ordinary save one small read
 * (two on My match: its doors ask, and so does the saver each of them hands the card to).
 */
export async function forThisDraw(input: {
  eventId: string;
  session: { role: string; email: string };
  matchId: string;
  seen: unknown;
  sent: HeldPress;
  /** Pressed at the desk (Score entry, a draw's own row), or on the card somebody keeps on their phone. A player is never at the desk. */
  from: "desk" | "phone";
}): Promise<{ ok: true; seen: Sides | null } | DrawnAgainRefusal> {
  const { eventId, session } = input;
  const seen = cleanSeen(input.seen);
  if (seen === "bad") return outOfDate();
  const row = await prisma.match.findFirst({ where: { id: String(input.matchId), eventId }, select: DRAWN_ROW });
  if (!row || drawnAsSeen({ now: sidesOf(row), seen, slotted: true, drawnAgain: !!row.drawnFrom })) return { ok: true, seen };
  const player = session.role === "player";
  const shut = async () => (player ? await playerRoundRefusal(eventId, row.stageId) : null) ?? (await refuseScoreWriteIfCompleted(eventId));
  const actor: DrawnAgainActor =
    !player && input.from === "desk" ? { at: "desk" } : { at: "phone", staff: !player, playerIds: () => myPlayerIds(eventId, session.email) };
  return (await refuseIfDrawnAgain({ eventId, row, actor, seen, sent: input.sent, shut })) ?? { ok: true, seen };
}

/**
 * A ROW OF A RESULTS FILE WHOSE MATCH WAS DRAWN AGAIN WHILE THE FILE CAME IN, in words with both pairs; null where it was
 * not, and the file says its own. `seen` is the pair the row was read for. The secretary is reading them: no line is kept.
 */
export async function fileRowDrawnAgain(input: { eventId: string; matchId: string; seen: Sides }): Promise<string | null> {
  const { eventId, matchId, seen } = input;
  const row = await prisma.match.findFirst({ where: { id: matchId, eventId }, select: DRAWN_ROW });
  if (!row || drawnAsSeen({ now: sidesOf(row), seen, slotted: true, drawnAgain: false })) return null;
  const now = sidesOf(row);
  const players = await prisma.player.findMany({ where: { eventId, id: { in: [...now, ...seen] } }, select: { id: true, name: true } });
  const names = new Map(players.map((p) => [p.id, p.name]));
  return fileRowNotTakenWords({ was: named(seen, names), now: named(now, names) });
}

/**
 * A FILE OF CARDS NAMES PLAYERS, NEVER A PAIR (n13), so one made for the pair a match had before says so only by holding a
 * card of somebody who is not in it now. None of that match's cards is taken then: Ann's, in both pairs, was made against
 * Bea. Answers the problem line for each such match, and the pair it names: a card of one of those two who is in no match now
 * is this line's, and is not said a second time. A match drawn again before its pairs were kept says nothing here.
 */
export async function fileCardsForAnOldPair(input: {
  eventId: string;
  /** The file's own round. */
  stage: { type: string; singleMatchRule: string };
  matches: readonly DrawnRow[];
  /** Everybody the file holds a card for. */
  cardsOf: ReadonlySet<string>;
}): Promise<Map<string, { line: string; was: Sides }>> {
  const { eventId, matches, cardsOf } = input;
  const old = matches.flatMap((row) => {
    const now = sidesOf(row);
    const was = readDrawnFrom(row.drawnFrom)
      .filter((p) => p.a && p.b && [p.a, p.b].some((id) => cardsOf.has(id) && !now.includes(id)))
      .at(-1);
    return was ? [{ id: row.id, now, was: [was.a, was.b] as const, match: matchCalledOf(row, input.stage) }] : [];
  });
  if (old.length === 0) return new Map();
  const players = await prisma.player.findMany({ where: { eventId, id: { in: old.flatMap((m) => [...m.now, ...m.was]) } }, select: { id: true, name: true } });
  const names = new Map(players.map((p) => [p.id, p.name]));
  return new Map(old.map((m) => [m.id, { line: fileCardsNotTakenWords({ was: named(m.was, names), now: named(m.now, names), match: m.match }), was: m.was }]));
}

/**
 * ONE line for one refused save, however many times the phone sends it: the same match, the same figures. Answers whether the
 * club has it.
 *
 * AT THE ROUND CODE (`atTheCode`: the send itself) one copy can go under the name asked for and then under nobody's, so its line is
 * found by what it holds, whoever it names. Signed in, two names are two people, and each has a line. And a match takes a fixed
 * number of lines from there (`LINES_FROM_PHONES_AT_THE_CODE`): a line's id is its place, so two phones at the same moment never
 * have the same one. No place left: nothing is written.
 */
async function tellTheClub(line: { eventId: string; matchId: string; who: string; detail: string; atTheCode: SentForAnOldPair | null }): Promise<boolean> {
  const { eventId, matchId, who, detail, atTheCode } = line;
  try {
    if (!atTheCode) {
      const already = await prisma.auditLog.findFirst({ where: { eventId, matchId, action: OLD_PAIR_SENT, detail }, select: { id: true } });
      if (!already) await logAudit(eventId, OLD_PAIR_SENT, detail, { matchId, actor: who });
      return true;
    }
    const places = Array.from({ length: LINES_FROM_PHONES_AT_THE_CODE }, (_, i) => `${OLD_PAIR_SENT}:${matchId}:${i + 1}`);
    // Read again each time another phone took the place first, which can happen no more often than there are places.
    for (let tries = 0; tries <= places.length; tries += 1) {
      const lines = await prisma.auditLog.findMany({ where: { eventId, matchId, action: OLD_PAIR_SENT }, select: { id: true, detail: true } });
      if (lines.some((l) => lineHolds(l.detail, atTheCode))) return true;
      const place = places.find((id) => !lines.some((l) => l.id === id));
      if (!place) return false;
      try {
        await logAudit(eventId, OLD_PAIR_SENT, detail, { matchId, actor: who, id: place });
        return true;
      } catch (e) {
        if ((e as { code?: string } | null)?.code !== "P2002") throw e;
      }
    }
    return false;
  } catch (cause) {
    throw new ClubNotTold("The club could not be told just now. Nothing was saved. Try again in a moment.", { cause });
  }
}

/** What the save held, ready to be said: the holes it CHANGED against the card it read, or every hole of it where it read none. */
function asSaid(
  press: HeldPress,
  on: { seen: Sides | null; names: ReadonlyMap<string, string>; mine: readonly string[]; sender: string | null; firstHole: number },
): { sent: SentPress; own: boolean } | null {
  const { seen, names, mine } = on;
  if (press.kind === "clear") return { own: false, sent: { kind: "clear" } };
  if (press.kind === "concession") return { own: false, sent: { kind: "concession", by: press.by ? (seen?.includes(press.by) ? (names.get(press.by) ?? "a player") : "a player") : "" } };
  if (press.kind === "result") {
    const sent = resultSent(press.winner, press.margin);
    return sent && { own: false, sent };
  }
  if (press.kind === "holes") {
    return { own: false, sent: { kind: "holes", changed: changed(press.sent, press.read, (v) => (isWon(v) ? v : null)).map(([i, won]) => ({ hole: holeNumber(i, on.firstHole), won })) } };
  }
  const { ball } = press;
  // A name is said only where the pair that came holds it: slot A today is not the page's slot A. With no pair, only the sender's own.
  const whoseId = !seen ? undefined : ball === null ? seen.find((id) => mine.includes(id)) : "slot" in ball ? seen[ball.slot === "A" ? 0 : 1] : seen.find((id) => id === ball.playerId);
  const own = ball === null || ("playerId" in ball ? mine.includes(ball.playerId) : whoseId !== undefined && mine.includes(whoseId));
  return {
    own,
    sent: {
      kind: "strokes",
      whose: whoseId ? (names.get(whoseId) ?? null) : !seen && own ? on.sender : null,
      changed: changed<CardCell>(press.sent, press.read, (v) => (v === "P" || isStroke(v) ? v : null)).map(([i, strokes]) => ({ hole: holeNumber(i, on.firstHole), strokes })),
    },
  };
}

function changed<C>(sent: unknown, read: unknown, cell: (v: unknown) => C | null): [number, C | null][] {
  const card = (v: unknown): (C | null)[] => (Array.isArray(v) ? v.slice(0, LONGEST_CARD).map(cell) : []);
  const now = card(sent);
  const was = card(read);
  const held = now.flatMap((c, i): [number, C | null][] => (c === null ? [] : [[i, c]]));
  if (!Array.isArray(read)) return held;
  const moved = now.flatMap((c, i): [number, C | null][] => (c === (was[i] ?? null) ? [] : [[i, c]]));
  return moved.length > 0 ? moved : held;
}

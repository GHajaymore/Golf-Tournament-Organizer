import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  holesOfACopy,
  sameHole,
  saysBeforeTheClear,
  scoresNotTakenWords,
  sentOnTheLine,
  sheetHiddenWords,
  toDoAbout,
  withTheNewSend,
  type CardCell,
  type NotTakenWhy,
} from "@/lib/domain/card-write";
import { publishedFoursomes } from "@/lib/domain/group-entry";
import { holesPlayed } from "@/lib/domain/handicap";
import { firstHoleForRound, holeNumber } from "@/lib/domain/hole-number";
import { hasLeftTheField } from "@/lib/domain/left-the-field";
import { cardRevision } from "@/lib/domain/pending-card";
import { cardCells, cleanPickUpMarks, storedPickUpMarks, type PickUpMark } from "@/lib/domain/pick-up-mark";
import { cardKey, fromBeforeAClear, lastPresses } from "@/lib/domain/save-order";
import { cleanStrokes } from "@/lib/domain/score-payload";
import { parseTeeSheet, type TeeSheet } from "@/lib/domain/tee-sheet";
import { onceDrawnTogether, onceOnTheSheet } from "@/lib/domain/who-was-drawn-together";
import { ClubNotTold } from "@/lib/services/drawn-again";
import { entriesOf, type Entry } from "@/lib/services/left-the-field";
import type { Who } from "@/lib/services/me";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { marksSent, refuseANewPickUp, storedCard, strokesSent, type SaveCardResult } from "@/lib/services/scorecard-write";

/**
 * SCORES A PHONE SENDS FOR A PLAYER ITS KEEPER WAS ONCE DRAWN WITH (Golf Product Lead, 23 Dec 2026). The one door-side verdict.
 *
 * Ann keeps her group's card with no signal. The desk moves Bea, withdraws her or approves her card, and then Ann's phone sends what
 * it holds. The app cannot know whose scores those now are, so it writes none of them: THE CLUB TAKES THE FIGURES, one line on its
 * record with each of them and what the card has, and a person puts them on. The phone is answered in a sentence, for good.
 *
 * Every door a player saves a stroke card by asks here BEFORE its own rule of whose card it is, and before `keeperGate`, which claims
 * a group as it answers. NULL: this is not that, and the door goes on to its own rule and its own words. So a player the club never
 * showed together with this one is answered as before, and leaves nothing: a line is written only for a player the sender was once
 * drawn with. That is asked of the club's own record (`onceDrawnTogether`), and every name is read from the club's rows.
 *
 * THE LINE IS WRITTEN BEFORE THE ANSWER. `forGood` lets the phone forget its copy, so it is said only once the club holds the figures.
 * A line that cannot be written is `ClubNotTold`, thrown past the door: the phone tries again.
 *
 * THE ANSWER IS WORDS AND A MARK. Where the card has every hole that was sent, it is the card as it was sent.
 *
 * A LINE AND "GOT IT" ARE WRITTEN ONE AT A TIME, with the Event held. A line that comes in while staff press Got it waits for the press
 * and is put to them after it: it can never fall between what the press looked at and the mark it leaves.
 */

/** The club's line, and the press that says its notice has been read. */
export const SCORES_NOT_TAKEN = "scores-not-taken";
export const SCORES_NOT_TAKEN_READ = "scores-not-taken.read";

/** The most lines one sender has for one player's card of one round. More sends go on in the last of them. */
const LINES_FOR_ONE_CARD = 5;
/** The most lines of one round the notice draws, and one Got it puts away: the oldest. What is behind them is shown next. */
export const LINES_AT_ONCE = 50;
/** How long a line, or Got it, may wait its turn behind the Event lock. */
const IN_TURN = { maxWait: 5_000, timeout: 15_000 } as const;

/** The ids of the two, by round. A line goes on with the sender, the player and its number. */
const lineOf = (stageId: string): string => `${SCORES_NOT_TAKEN}:${stageId}:`;
const readOf = (stageId: string): string => `${SCORES_NOT_TAKEN_READ}:${stageId}:`;

type Round = { teeSheet: string; teeSheetPublished: boolean; teeGroupsWas: string };

/** The two share a group on the sheet as it is shown: the same answer the doors' own rule is given (`publishedFoursomes`). */
const inOneGroup = (stage: Round, sheet: TeeSheet | null, a: Entry, b: Entry): boolean =>
  publishedFoursomes(sheet, stage.teeSheetPublished, new Set([a.id, b.id])).some((group) => group.includes(a.id) && group.includes(b.id));

type Card = { strokes: (number | null)[]; marks: PickUpMark[] };

export type NotTaken =
  /** `told`: the club has every figure of it. `waits`: the sheet is only hidden. */
  | { is: "told" | "waits"; words: string }
  /** The card holds every hole that was sent. `sent`: the card as it came. `status`: of the player's own card, and "entered" of anybody else's. */
  | { is: "there"; sent: Card; status: string };

/** What was posted, as it came: nothing in it is trusted. */
export type SentCard = { strokes: unknown; pickUps?: unknown; read?: unknown; readPickUps?: unknown; from?: unknown };

export async function scoresNotTaken(input: {
  eventId: string;
  stageId: string;
  /** Whose card it is. */
  playerId: string;
  /** Who is sending. A round code opens for a player in the field; a signed-in person is found by their own entries, whatever became of them. */
  by: { door: "signed-in"; who: Who } | { door: "code"; playerId: string };
  sent: SentCard;
}): Promise<NotTaken | null> {
  const { eventId, stageId, playerId, by, sent } = input;
  const select = { id: true, name: true, status: true } as const;
  // One wait for the four, side by side: every save of a partner's card asks this first, and most of them only to be told no.
  const [target, mine, stage, row] = await Promise.all([
    prisma.player.findFirst({ where: { id: playerId, eventId }, select }),
    by.door === "code" ? prisma.player.findMany({ where: { id: by.playerId, eventId }, select }) : entriesOf(by.who, eventId),
    prisma.stage.findFirst({
      where: { id: stageId, eventId },
      select: { holes: true, nine: true, format: true, scoringBasis: true, scoreKeeping: true, teeSheet: true, teeSheetPublished: true, teeGroupsWas: true, cleared: true },
    }),
    prisma.scorecard.findFirst({ where: { eventId, stageId, playerId }, select: { strokes: true, pickUpMarks: true, status: true } }),
  ]);
  if (!target || !stage) return null;
  const own = mine.find((p) => p.id === target.id);
  // The sender's own card, and they are in the field: the ordinary save.
  if (own && !hasLeftTheField(own.status)) return null;
  // Their own, of a round they have neither a card nor a place on the sheet of, now or before: the door's own rule answers.
  if (own && !row && !onceOnTheSheet(stage, own.id)) return null;
  // A round each player keeps for themselves takes a player's own card by its code, and nobody else's: moved or not.
  if (!own && by.door === "code" && stage.scoreKeeping !== "group") return null;
  const sheet = parseTeeSheet(stage.teeSheet);
  const sender = own ?? senderOf(mine, target, stage, sheet);
  if (!sender) return null;

  const holes = holesPlayed(stage.holes);
  const card: Card = { strokes: storedCard(row?.strokes ?? "[]", holes), marks: storedPickUpMarks(row?.pickUpMarks ?? null, holes) };
  const why = whyNot({ sender, target, stage, sheet, approved: row?.status === "approved" });
  if (!why) return null;

  // Judged as the player's own card is, in the same words: what is not a score never reaches the club's record.
  const firstHole = firstHoleForRound(stage);
  const clean = strokesSent(sent.strokes, holes);
  const marks = marksSent(sent.pickUps, clean, holes, firstHole);
  refuseANewPickUp(stage, { clean, marks }, card);
  const has = cardCells(card.strokes, card.marks);
  const held = holesOfACopy({ cells: cardCells(clean, marks ?? []), read: readBy(sent, holes), pressed: lastPresses(sent.from, holes) });
  // It holds no hole, so there is nothing to compare and nothing to tell: the door's own rule answers.
  if (held.length === 0) return null;
  // The club has exactly those scores, so there is nothing to tell and nothing to wait for.
  if (held.every(({ index, cell }) => sameHole(cell, has[index]))) {
    return { is: "there", sent: { strokes: clean, marks: marks ?? clean.map((): PickUpMark => null) }, status: own ? (row?.status ?? "entered") : "entered" };
  }
  // A hole its keeper cleared is told with the rest, blank on the card or not: a Clear is a press.
  const missing = held.filter(({ index, cell }) => cell === null || !sameHole(cell, has[index]));
  if (why === "waits") return { is: "waits", words: sheetHiddenWords(target.name) };

  const about = { sender: sender.name, player: target.name, own: !!own, why };
  const named = missing.map(({ index, cell }) => ({ hole: holeNumber(index, firstHole), cell, card: has[index] ?? null }));
  // The club may have cleared the card since that page was opened, on purpose: then nobody is told simply to enter these.
  const beforeAClear = fromBeforeAClear(sent.from, holes, stage.cleared, cardKey({ playerId }));
  const cardHas = new Map(has.map((cell, index): [number, CardCell] => [holeNumber(index, firstHole), cell]));
  await tellTheClub({
    eventId,
    actor: sender.name,
    stageId,
    line: `${lineOf(stageId)}${sender.id}:${target.id}:`,
    sent: named,
    beforeAClear,
    says: (all, mayBeFromBefore) =>
      scoresNotTakenWords({ ...about, beforeAClear: mayBeFromBefore, holes: [...all].map(([hole, cells]) => ({ hole, sent: cells, card: cardHas.get(hole) ?? null })) }).club,
  });
  return { is: "told", words: scoresNotTakenWords({ ...about, holes: named.map(({ hole, cell, card: now }) => ({ hole, sent: cell, card: now })) }).phone };
}

/** Which of this person's entries was once drawn with that player: one still in the field before one that has left. */
function senderOf(mine: readonly Entry[], target: Entry, stage: Round, sheet: TeeSheet | null): Entry | null {
  const drawn = mine.filter((p) => (p.status === "confirmed" || hasLeftTheField(p.status)) && onceDrawnTogether(stage, p.id, target.id));
  const playing = drawn.filter((p) => p.status === "confirmed");
  return playing.find((p) => inOneGroup(stage, sheet, p, target)) ?? playing[0] ?? drawn[0] ?? null;
}

/** Why a player once drawn with the sender is not theirs to keep score for now; null where they still are, or where it is another question. */
function whyNot(input: { sender: Entry; target: Entry; stage: Round; sheet: TeeSheet | null; approved: boolean }): NotTakenWhy | "waits" | null {
  const { sender, target, stage, sheet, approved } = input;
  if (hasLeftTheField(target.status)) return { is: target.status === "disqualified" ? "disqualified" : "withdrawn" };
  if (target.status !== "confirmed") return null;
  if (hasLeftTheField(sender.status)) return { is: "sender gone", how: sender.status === "disqualified" ? "disqualified" : "withdrawn" };
  if (approved) return { is: "approved" };
  if (!stage.teeSheetPublished) return "waits";
  if (inOneGroup(stage, sheet, sender, target)) return null;
  const at = sheet?.groups.findIndex((g) => g.playerIds.includes(target.id)) ?? -1;
  return at < 0 ? { is: "no group" } : { is: "another group", group: sheet?.groups[at].name.trim() || `Group ${at + 1}` };
}

/** The card the page had read, where it says one that can be read; blank otherwise. */
function readBy(sent: SentCard, holes: number): CardCell[] {
  const read = sent.read === undefined ? null : cleanStrokes(sent.read, holes);
  return read ? cardCells(read, (sent.readPickUps === undefined ? null : cleanPickUpMarks(sent.readPickUps, holes)) ?? []) : [];
}

/**
 * THE ONE CLOCK of a line and of the mark that says it was read: now, and always after everything the round had before it (`before`).
 * Both are written with the Event held, so their order is the order they were written in, whatever any machine's clock says.
 */
const after = (before: Date | undefined): Date => new Date(Math.max(Date.now(), (before?.getTime() ?? 0) + 1));

/**
 * ONE LINE FOR A ROUND, A SENDER AND A PLAYER, found by its id. Another send ADDS to it, and nothing sent before goes. Once staff have
 * read it, new figures are a new line, so the notice shows again; the same ones are not put to them twice. After `LINES_FOR_ONE_CARD`
 * the last line goes on, and is put to them again. Read and written with the Event held: of two sends at one moment, the second goes
 * on from the first's line.
 */
async function tellTheClub(input: {
  eventId: string;
  stageId: string;
  /** The sender's name: on the line's row as well as in its words, which are read back by it (`sentOnTheLine`). */
  actor: string;
  /** Its id, but for the number. */
  line: string;
  sent: readonly { hole: number; cell: CardCell }[];
  /** This send is from a page older than a Clear of the card. Once a line says so it goes on saying so, whatever is added to it. */
  beforeAClear: boolean;
  says: (all: ReadonlyMap<number, readonly CardCell[]>, beforeAClear: boolean) => string;
}): Promise<void> {
  const { eventId, stageId, actor, line, sent, beforeAClear, says } = input;
  const ids = Array.from({ length: LINES_FOR_ONE_CARD }, (_, i) => `${line}${i + 1}`);
  const aLine = { startsWith: lineOf(stageId) };
  const aMark = { startsWith: readOf(stageId) };
  try {
    await prisma.$transaction(async (tx): Promise<void> => {
      await lockEventFirst(tx, eventId);
      const lines = await tx.auditLog.findMany({ where: { eventId, id: { in: ids } }, orderBy: { id: "asc" }, select: { id: true, actor: true, detail: true, createdAt: true } });
      const read = await tx.auditLog.findFirst({ where: { eventId, id: aMark }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
      const newest = await tx.auditLog.findFirst({ where: { eventId, OR: [{ id: aLine }, { id: aMark }] }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
      const last = lines[lines.length - 1];
      const had = last ? sentOnTheLine(last.detail, last.actor) : new Map<number, CardCell[]>();
      const adds = sent.some(({ hole, cell }) => !had.get(hole)?.includes(cell));
      const wasRead = !!last && !!read && read.createdAt >= last.createdAt;
      if (last && wasRead && !adds) return;
      const saidSo = !!last && saysBeforeTheClear(last.detail, last.actor);
      const detail = says(withTheNewSend(had, sent), beforeAClear || saidSo);
      if (!last || (wasRead && lines.length < LINES_FOR_ONE_CARD)) {
        await tx.auditLog.create({ data: { id: ids[lines.length], eventId, matchId: null, actor, action: SCORES_NOT_TAKEN, detail, createdAt: after(newest?.createdAt) } });
      } else if (detail !== last.detail) {
        await tx.auditLog.update({ where: { id: last.id }, data: { detail, actor, ...(wasRead ? { createdAt: after(newest?.createdAt) } : {}) } });
      }
    }, IN_TURN);
  } catch (cause) {
    throw new ClubNotTold("The club could not be told just now. Nothing was saved. Try again in a moment.", { cause });
  }
}

/** A line nobody has said they have read. `actor`: its sender, by the name its words have. */
type Unread = { stageId: string; id: string; actor: string; detail: string; createdAt: Date };

/**
 * Each round's lines since staff last said Got it there, oldest first and at most `LINES_AT_ONCE` of a round. The database leaves out
 * the rest, so a long tournament's old lines are never sent to the page. An id says its round: `<kind>:<round>:...`, a line's and a mark's.
 */
async function unreadLines(db: Prisma.TransactionClient, eventId: string): Promise<Unread[]> {
  return db.$queryRaw<Unread[]>`
    SELECT "stageId", "id", "actor", "detail", "createdAt" FROM (
      SELECT "line"."id", "line"."actor", "line"."detail", "line"."createdAt", split_part("line"."id", ':', 2) AS "stageId",
             row_number() OVER (PARTITION BY split_part("line"."id", ':', 2) ORDER BY "line"."createdAt", "line"."id") AS "place"
      FROM "AuditLog" AS "line"
      WHERE "line"."eventId" = ${eventId} AND "line"."action" = ${SCORES_NOT_TAKEN}
        AND NOT EXISTS (
          SELECT 1 FROM "AuditLog" AS "mark"
          WHERE "mark"."eventId" = "line"."eventId" AND "mark"."action" = ${SCORES_NOT_TAKEN_READ}
            AND split_part("mark"."id", ':', 2) = split_part("line"."id", ':', 2) AND "mark"."createdAt" >= "line"."createdAt"
        )
    ) AS "unread"
    WHERE "place" <= ${LINES_AT_ONCE}
    ORDER BY "createdAt", "id"`;
}

/** What the notice on Score entry shows: the lines about one player, oldest first, and what is said once under the last of them. */
export type ScoresNotTaken = { playerId: string; name: string; lines: string[]; tail: string; opens: boolean };

/** Each round's lines since staff last said Got it there, by player: one read, and a second only where there are some. */
export async function scoresNotTakenFor(eventId: string): Promise<Record<string, ScoresNotTaken[]>> {
  // Whose card it is, by the id: `<kind>:<round>:<sender>:<player>:<n>`.
  const lines = (await unreadLines(prisma, eventId)).map((l) => ({ ...l, playerId: l.id.split(":")[3] ?? "" }));
  if (lines.length === 0) return {};
  const names = new Map((await prisma.player.findMany({ where: { eventId, id: { in: [...new Set(lines.map((l) => l.playerId))] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  const out: Record<string, ScoresNotTaken[]> = {};
  /** Whose lines say, so far, that their scores may be from before a Clear: `<round>:<player>`. */
  const beforeAClear = new Set<string>();
  for (const { stageId, playerId, actor, detail } of lines) {
    const ofRound = (out[stageId] ??= []);
    const already = ofRound.find((p) => p.playerId === playerId);
    const name = names.get(playerId);
    const whose = `${stageId}:${playerId}`;
    if (saysBeforeTheClear(detail, actor)) beforeAClear.add(whose);
    const { tail, opens } = toDoAbout(detail, actor, name ?? "the player", beforeAClear.has(whose));
    // What is to be done is said once, by the newest line.
    if (already) Object.assign(already, { lines: [...already.lines, detail], tail, opens: opens && name !== undefined });
    else ofRound.push({ playerId, name: name ?? "", lines: [detail], tail, opens: opens && name !== undefined });
  }
  return out;
}

const MORE_CAME_IN = "More scores came in while you were reading. They are shown now. Read them, then press Got it.";
type ReadAnswer = { ok: true } | { ok: false; error: string };

/**
 * Staff have read them. `shown`: the lines that were on the screen. Another that came in since, or more in one of them, has not been
 * read, so the notice stays and shows it. What is looked at and the mark are one step, with the Event held (see the top).
 */
export async function scoresNotTakenRead(eventId: string, stageId: string, shown?: readonly string[]): Promise<ReadAnswer> {
  const actor = (await getSession())?.name || "system";
  return refusedIfBusy(
    () =>
      prisma.$transaction(async (tx): Promise<ReadAnswer> => {
        await lockEventFirst(tx, eventId);
        const lines = (await unreadLines(tx, eventId)).filter((l) => l.stageId === stageId);
        const last = lines[lines.length - 1];
        if (!last) return { ok: true };
        if (shown && lines.some(({ detail }) => !shown.includes(detail))) return { ok: false, error: MORE_CAME_IN };
        // A full notice may have more behind it, so its mark goes as far as the last line it drew and no further.
        const createdAt = lines.length < LINES_AT_ONCE ? after(last.createdAt) : last.createdAt;
        await tx.auditLog.create({
          data: { id: `${readOf(stageId)}${randomUUID()}`, eventId, matchId: null, actor, action: SCORES_NOT_TAKEN_READ, detail: "Read the scores a phone sent for a player it no longer keeps score for", createdAt },
        });
        return { ok: true };
      }, IN_TURN),
    EVENT_BUSY_REFUSAL,
  );
}

/** That verdict as the signed-in doors answer (`SaveCardResult`): returned and never thrown, so the words and the mark reach the phone. */
export function asCardAnswer(no: NotTaken): SaveCardResult {
  if (no.is === "there") {
    const { strokes, marks } = no.sent;
    return { ok: true, revision: cardRevision(cardCells(strokes, marks)), status: no.status, stored: strokes, storedPickUps: marks };
  }
  // A refusal has a card beside it by its type. There is nothing to choose between here, so this one is blank.
  return { ok: false, refused: no.words, ...(no.is === "told" ? { forGood: true as const } : { waits: true as const }), conflict: { strokes: [], pickUps: [], revision: "" } };
}

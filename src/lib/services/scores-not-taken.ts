import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import {
  holesOfACopy,
  sameHole,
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
import { cleanSaveFrom } from "@/lib/domain/save-order";
import { cleanStrokes } from "@/lib/domain/score-payload";
import { parseTeeSheet, type TeeSheet } from "@/lib/domain/tee-sheet";
import { onceDrawnTogether } from "@/lib/domain/tee-sheet-change";
import { logAudit } from "@/lib/services/action-shared";
import { ClubNotTold } from "@/lib/services/drawn-again";
import { entriesOf, type Entry } from "@/lib/services/left-the-field";
import type { Who } from "@/lib/services/me";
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
 */

/** The club's line, and the press that says its notice has been read. */
export const SCORES_NOT_TAKEN = "scores-not-taken";
export const SCORES_NOT_TAKEN_READ = "scores-not-taken.read";

/** The most lines one sender has for one player's card of one round. More sends go on in the last of them. */
const LINES_FOR_ONE_CARD = 5;
/** Two sends at one moment write one line: the second reads the first's and goes on from it. */
const TRIES = 8;

/** The ids of the two, by round. A line goes on with the sender, the player and its number. */
const lineOf = (stageId: string): string => `${SCORES_NOT_TAKEN}:${stageId}:`;
const readOf = (stageId: string): string => `${SCORES_NOT_TAKEN_READ}:${stageId}:`;

type Round = { teeSheet: string; teeSheetPublished: boolean; teeGroupsWas: string };

/** The two share a group on the sheet as it is shown: the same answer the doors' own rule is given (`publishedFoursomes`). */
const inOneGroup = (stage: Round, sheet: TeeSheet | null, a: Entry, b: Entry): boolean =>
  publishedFoursomes(sheet, stage.teeSheetPublished, new Set([a.id, b.id])).some((group) => group.includes(a.id) && group.includes(b.id));

type Card = { strokes: (number | null)[]; marks: PickUpMark[]; status: string; writeNo?: number };

export type NotTaken = {
  /** `told`: the club has every figure of it. `waits`: the sheet is only hidden. `there`: the card holds every hole that was sent. */
  is: "told" | "waits" | "there";
  words: string;
  card: Card;
};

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
  const [target, mine] = await Promise.all([
    prisma.player.findFirst({ where: { id: playerId, eventId }, select }),
    by.door === "code" ? prisma.player.findMany({ where: { id: by.playerId, eventId }, select }) : entriesOf(by.who, eventId),
  ]);
  if (!target) return null;
  const own = mine.find((p) => p.id === target.id);
  // The sender's own card, and they are in the field: the ordinary save.
  if (own && !hasLeftTheField(own.status)) return null;

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { holes: true, nine: true, format: true, scoringBasis: true, scoreKeeping: true, teeSheet: true, teeSheetPublished: true, teeGroupsWas: true },
  });
  if (!stage) return null;
  // A round each player keeps for themselves takes a player's own card by its code, and nobody else's: moved or not.
  if (!own && by.door === "code" && stage.scoreKeeping !== "group") return null;
  const sheet = parseTeeSheet(stage.teeSheet);
  const sender = own ?? senderOf(mine, target, stage, sheet);
  if (!sender) return null;

  const holes = holesPlayed(stage.holes);
  const row = await prisma.scorecard.findFirst({ where: { eventId, stageId, playerId: target.id }, select: { strokes: true, pickUpMarks: true, status: true, writeNo: true } });
  const card: Card = { strokes: storedCard(row?.strokes ?? "[]", holes), marks: storedPickUpMarks(row?.pickUpMarks ?? null, holes), status: row?.status ?? "entered", writeNo: row?.writeNo ?? 0 };
  const why = whyNot({ sender, target, stage, sheet, approved: card.status === "approved" });
  if (!why) return null;

  // Judged as the player's own card is, in the same words: what is not a score never reaches the club's record.
  const firstHole = firstHoleForRound(stage);
  const clean = strokesSent(sent.strokes, holes);
  const marks = marksSent(sent.pickUps, clean, holes, firstHole);
  refuseANewPickUp(stage, { clean, marks }, card);
  const has = cardCells(card.strokes, card.marks);
  const held = holesOfACopy({ cells: cardCells(clean, marks ?? []), read: readBy(sent, holes), pressed: pressedOn(sent.from, holes) });
  // The club has exactly those scores, so there is nothing to tell and nothing to wait for.
  if (held.every(({ index, cell }) => sameHole(cell, has[index]))) return { is: "there", words: "", card };
  // A hole its keeper cleared is told with the rest, blank on the card or not: a Clear is a press.
  const missing = held.filter(({ index, cell }) => cell === null || !sameHole(cell, has[index]));
  if (why === "waits") return { is: "waits", words: sheetHiddenWords(target.name), card };

  const about = { sender: sender.name, player: target.name, own: !!own, why };
  const named = missing.map(({ index, cell }) => ({ hole: holeNumber(index, firstHole), cell, card: has[index] ?? null }));
  const cardHas = new Map(has.map((cell, index): [number, CardCell] => [holeNumber(index, firstHole), cell]));
  await tellTheClub({
    eventId,
    actor: sender.name,
    stageId,
    line: `${lineOf(stageId)}${sender.id}:${target.id}:`,
    sent: named,
    says: (all) => scoresNotTakenWords({ ...about, holes: [...all].map(([hole, cells]) => ({ hole, sent: cells, card: cardHas.get(hole) ?? null })) }).club,
  });
  return { is: "told", words: scoresNotTakenWords({ ...about, holes: named.map(({ hole, cell, card: now }) => ({ hole, sent: cell, card: now })) }).phone, card };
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

/** The number of each hole's last press, where the save says its order; null where it says none. */
function pressedOn(from: unknown, holes: number): readonly (number | null)[] | null {
  const order = cleanSaveFrom(from, holes);
  return typeof order === "string" ? null : order.n;
}

/** When staff last said they had read this round's notice; null for never. */
async function lastRead(eventId: string, stageId: string): Promise<Date | null> {
  const read = await prisma.auditLog.findFirst({ where: { eventId, action: SCORES_NOT_TAKEN_READ, id: { startsWith: readOf(stageId) } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  return read?.createdAt ?? null;
}

/**
 * ONE LINE FOR A ROUND, A SENDER AND A PLAYER, found by its id. Another send ADDS to it, and nothing sent before goes. Once staff have
 * read it, new figures are a new line, so the notice shows again; the same ones are not put to them twice. After `LINES_FOR_ONE_CARD`
 * the last line goes on, and is put to them again.
 */
async function tellTheClub(input: {
  eventId: string;
  stageId: string;
  actor: string;
  /** Its id, but for the number. */
  line: string;
  sent: readonly { hole: number; cell: CardCell }[];
  says: (all: ReadonlyMap<number, readonly CardCell[]>) => string;
}): Promise<void> {
  const { eventId, stageId, actor, line, sent, says } = input;
  const ids = Array.from({ length: LINES_FOR_ONE_CARD }, (_, i) => `${line}${i + 1}`);
  try {
    for (let i = 0; i < TRIES; i += 1) {
      const [lines, read] = await Promise.all([
        prisma.auditLog.findMany({ where: { eventId, id: { in: ids } }, orderBy: { id: "asc" }, select: { id: true, detail: true, createdAt: true } }),
        lastRead(eventId, stageId),
      ]);
      const last = lines[lines.length - 1];
      const had = last ? sentOnTheLine(last.detail) : new Map<number, CardCell[]>();
      const adds = sent.some(({ hole, cell }) => !had.get(hole)?.includes(cell));
      const wasRead = !!last && !!read && read >= last.createdAt;
      if (last && wasRead && !adds) return;
      const detail = says(withTheNewSend(had, sent));
      if (!last || (wasRead && lines.length < LINES_FOR_ONE_CARD)) {
        try {
          await logAudit(eventId, SCORES_NOT_TAKEN, detail, { actor, id: ids[lines.length] });
          return;
        } catch (e) {
          // Another send of this phone's took the place a moment ago: go on from its line.
          if ((e as { code?: string } | null)?.code !== "P2002") throw e;
          continue;
        }
      }
      if (detail === last.detail) return;
      const written = await prisma.auditLog.updateMany({ where: { id: last.id, eventId, detail: last.detail }, data: { detail, ...(wasRead ? { createdAt: new Date() } : {}) } });
      if (written.count === 1) return;
    }
    throw new Error("the line for these scores kept changing");
  } catch (cause) {
    throw new ClubNotTold("The club could not be told just now. Nothing was saved. Try again in a moment.", { cause });
  }
}

/** What the notice on Score entry shows: the lines about one player, oldest first, and what is said once under the last of them. */
export type ScoresNotTaken = { playerId: string; name: string; lines: string[]; tail: string; opens: boolean };

/** Each round's lines since staff last said Got it there, by player: one read, and a second only where there are some. */
export async function scoresNotTakenFor(eventId: string): Promise<Record<string, ScoresNotTaken[]>> {
  const told = await prisma.auditLog.findMany({
    where: { eventId, action: { in: [SCORES_NOT_TAKEN, SCORES_NOT_TAKEN_READ] } },
    orderBy: { createdAt: "asc" },
    select: { id: true, action: true, detail: true, createdAt: true },
  });
  // The id says which round and whose card: `<kind>:<round>:<sender>:<player>:<n>`.
  const rows = told.map((l) => {
    const [, stageId = "", , playerId = ""] = l.id.split(":");
    return { ...l, stageId, playerId };
  });
  const read = new Map(rows.filter((l) => l.action === SCORES_NOT_TAKEN_READ).map((l) => [l.stageId, l.createdAt]));
  const lines = rows.filter((l) => l.action === SCORES_NOT_TAKEN && !(l.createdAt <= (read.get(l.stageId) ?? new Date(0))));
  if (lines.length === 0) return {};
  const names = new Map((await prisma.player.findMany({ where: { eventId, id: { in: [...new Set(lines.map((l) => l.playerId))] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  const out: Record<string, ScoresNotTaken[]> = {};
  for (const { stageId, playerId, detail } of lines) {
    const ofRound = (out[stageId] ??= []);
    const already = ofRound.find((p) => p.playerId === playerId);
    const name = names.get(playerId);
    const { tail, opens } = toDoAbout(detail, name ?? "the player");
    // What is to be done is said once, by the newest line.
    if (already) Object.assign(already, { lines: [...already.lines, detail], tail, opens: opens && name !== undefined });
    else ofRound.push({ playerId, name: name ?? "", lines: [detail], tail, opens: opens && name !== undefined });
  }
  return out;
}

/**
 * Staff have read them. `shown`: the lines that were on the screen. Another that came in since, or more in one of them, has not been
 * read, so the notice stays and shows it: false.
 */
export async function scoresNotTakenRead(eventId: string, stageId: string, shown?: readonly string[]): Promise<boolean> {
  const now = ((await scoresNotTakenFor(eventId))[stageId] ?? []).flatMap((p) => p.lines);
  if (now.length === 0) return true;
  if (shown && now.some((line) => !shown.includes(line))) return false;
  await logAudit(eventId, SCORES_NOT_TAKEN_READ, "Read the scores a phone sent for a player it no longer keeps score for", { id: `${readOf(stageId)}${randomUUID()}` });
  return true;
}

/** That verdict as the signed-in doors answer (`SaveCardResult`): returned and never thrown, so the words and the mark reach the phone. */
export function asCardAnswer({ is, words, card }: NotTaken): SaveCardResult {
  const revision = cardRevision(cardCells(card.strokes, card.marks));
  if (is === "there") return { ok: true, revision, status: card.status, stored: card.strokes, storedPickUps: card.marks, writeNo: card.writeNo };
  return { ok: false, refused: words, ...(is === "told" ? { forGood: true as const } : { waits: true as const }), conflict: { strokes: card.strokes, pickUps: card.marks, revision } };
}

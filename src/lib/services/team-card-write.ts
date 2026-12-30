import "server-only";
import { prisma } from "@/lib/db";
import { cleanStrokes } from "@/lib/domain/score-payload";
import { writeWhatChanged, cardConflictWords, clearedByTheClubWords, type CardCell } from "@/lib/domain/card-write";
import { sideCardKey } from "@/lib/domain/entry-under";
import { cardKey, judgeSave, readSends, sendsColumn } from "@/lib/domain/save-order";
import { leagueCardRefusal } from "@/lib/services/league-side-card";
import { ruleOnTheCard, type MatchThen, type OverAMatch, type RuledOnACard } from "@/lib/services/match-started-from";
import {
  clearedByTheClub,
  ClearedSince,
  firstCardOf,
  namedDisputed,
  namedNotIn,
  numberAfter,
  orderOfANewCard,
  pageOf,
  stampsOf,
  stampsOfTheFirst,
  type CardInOrder,
  type NewCardOf,
  type SaidOrder,
} from "@/lib/services/save-order";
import { storedCard } from "@/lib/services/scorecard-write";
import { cardOfRow, scoreWrite, type ScoreDb } from "@/lib/services/side-in-round";
import { EVENT_BUSY_REFUSAL, goOnIfBusy, refusedIfBusy } from "@/lib/services/round-cards";
import { freezeRoundHandicaps, handicapsFollowAgain } from "@/lib/services/round-handicap";
import { isReturnedCard } from "@/lib/domain/round-handicap";

/**
 * WRITING ONE CARD OF A SIDE (`TeamScorecard`): a partner's own ball in a four-ball, or the side's one card (N-F1b,
 * 12 Dec 2026). The console and the signed-in player (`saveTeamScorecard`) and the round code (`savePlayMatchCard`) both
 * come here; the twin of `writeMatchSideCard`.
 *
 * The console used to write the card whole, so a screen opened before a player saved the 10th put its blank 10th back over
 * it. With a `readCard` the rule is every card's (`writeWhatChanged`): only the holes this caller changed are written, only
 * where the stored hole is still the one it read, and a hole both changed writes nothing and comes back to be asked about.
 * The write lands only while the row still holds what was compared. Without one the card is written whole, as before.
 *
 * A HOLE IS ONE CELL: its strokes, or "P" where the ball was picked up there, on a card that takes pick-ups
 * (`sideTakesPickUps`, asked by `saveTeamScorecard` before it comes here; the round code's card is always in a match). So a
 * pick-up pressed or taken back is a change like any other. A caller whose card shows no pick-ups sends no `pickedUp`:
 * a hole it did not touch keeps its pick-up, and a score it types on a hole picked up elsewhere is a conflict.
 *
 * A save that says its ORDER (`domain/save-order.ts`) is judged by that instead, hole by hole, and a card begun in a match starts
 * from the match's last Clear. A card begun in no match starts from what its last Clear left on the round (A082), and its first
 * write is made only while the round still says that number (`firstCardOf`).
 *
 * It also FREEZES the round's handicaps once a returned card is stored (`audit-guards.test.ts`).
 */
export type TeamCardWrite =
  /** `then`: what the save did to its match (`ruleOnTheCard`), and `over`, the match it was let write over. "leave" where there is none. */
  | { ok: true; stored: CardCell[]; then: MatchThen; over: string; /** The card's number now, and the holes whose press here is an older one than what the card holds (`OrderAnswer`). */ writeNo: number; notIn?: number[] }
  | { ok: false; words: string; /** The card's number now, and the holes in dispute (`OrderAnswer`). */ writeNo?: number; disputed?: number[]; /** Each was cleared by the club with the round, and `words` say so. */ clearedByTheClub?: true; theirs?: CardCell[]; /** Another save landed between this one's read and its write, or the tournament was busy (`SideCardWrite`). */ wait?: "moment" };

/** A save whose row moved while it was judged is judged again; more than this is a row that will not settle. */
const TRIES = 8;
const CHANGED_WHILE_SAVING = "This card was changed elsewhere while you were saving. Nothing was overwritten.";

/** The strokes of a row's cells, as `strokes` stores them: a picked-up hole has none. */
export function strokesOfCells(cells: readonly CardCell[]): (number | null)[] {
  return cells.map((c) => (typeof c === "number" ? c : null));
}

/** A card of no match leaves none to work. */
const NO_MATCH: RuledOnACard = { may: "yes", then: "leave", over: "", finish: async () => undefined };
const picksOf = (cells: readonly CardCell[]) => (cells.some((c) => c === "P") ? cells.map((c) => c === "P") : []);

/** A row's card as cells, fitted to the round. A pick-up beside a stroke (an older write) reads as picked up, as the match reads it. */
export function cellsOfRow(row: { strokes: string; pickedUp: string } | null, holes: number): CardCell[] {
  if (!row) return new Array<CardCell>(holes).fill(null);
  let picks: unknown = [];
  try {
    picks = JSON.parse(row.pickedUp);
  } catch {
    picks = [];
  }
  return storedCard(row.strokes, holes).map((s, i) => (Array.isArray(picks) && picks[i] === true ? "P" : s));
}

/** A side's card as a phone sends it, "P" where the ball was picked up: the strokes, and where it was. */
export function sentCells(sent: unknown): { strokes: unknown; pickedUp?: boolean[] } {
  if (!Array.isArray(sent) || !sent.includes("P")) return { strokes: sent };
  return { strokes: sent.map((c: unknown) => (c === "P" ? null : c)), pickedUp: sent.map((c: unknown) => c === "P") };
}

/** The card a caller says it read: a scorecard, where a hole may also be "P". Null: it is not one. */
function cleanRead(raw: unknown, holes: number): CardCell[] | null {
  if (!Array.isArray(raw)) return null;
  const strokes = cleanStrokes(raw.map((c: unknown) => (c === "P" ? null : c)), holes);
  return strokes && strokes.map((s, i) => (raw[i] === "P" ? "P" : s));
}

export interface TeamCardToWrite {
  eventId: string;
  round: { id: string; format: string };
  matchId: string;
  teamId: string;
  /** Whose ball; "" where the side returns one card. */
  playerId: string;
  /** Already cleaned and fitted to the round (`cleanStrokes`). */
  strokes: (number | null)[];
  /** Per hole, picked up, as the caller's card shows it. Left out by a card that shows none. */
  pickedUp?: boolean[];
  /** The card as this caller READ it, "P" where it showed a pick-up. */
  readCard?: unknown;
  holes: number;
  firstHole: number;
  /** The match as the caller read it, and what its screen names. Null for a side's card in a round of no matches. */
  over: OverAMatch | null;
  /** A player saves it, not staff: a refusal tells him who can put it right. */
  byPlayer: boolean;
  /** Which page sends it, and which press on each hole is its last. */
  order?: SaidOrder;
}

/** `triesLeft` is this function's own: a row that moved between the read and the write is read, and the save judged, again. */
export async function writeTeamCard(input: TeamCardToWrite, triesLeft = TRIES): Promise<TeamCardWrite> {
  const { eventId, round, matchId, teamId, playerId, pickedUp, readCard, holes, firstHole, over } = input;
  const key = { stageId_matchId_teamId_playerId: { stageId: round.id, matchId, teamId, playerId } };
  const who = { teamId, playerIds: playerId ? [playerId] : [], overAMatch: over !== null };
  const rule = async (db: ScoreDb, now: (stored: readonly CardCell[]) => CardCell[]): Promise<RuledOnACard> => {
    const ruled = over === null ? NO_MATCH : await ruleOnTheCard(db, over, sideCardKey(teamId, playerId), now, holes);
    const words = ruled.may === "no" ? null : await leagueCardRefusal(db, input);
    return words === null ? ruled : { may: "no", words };
  };
  const sent: CardCell[] = pickedUp ? input.strokes.map((s, i) => (pickedUp[i] ? "P" : s)) : input.strokes;
  const row = (cells: readonly CardCell[]) => ({ strokes: JSON.stringify(strokesOfCells(cells)), pickedUp: JSON.stringify(picksOf(cells)) });
  const held = { id: true, strokes: true, pickedUp: true, writeNo: true, sends: true } as const;
  const page = pageOf(input.order, holes, matchId || round.id);
  /** In no match, the card's place on its round: where its last Clear left its number. Null: it is its match's. */
  const onItsRound = matchId ? null : { stageId: round.id, key: cardKey({ teamId, playerId }) };
  const newCardOf: NewCardOf = onItsRound ?? { matchId };
  /** The card in the order of its writes: a row's own, or what one nobody has begun starts from, asked once it is known to be missing. */
  const inOrder = async (db: ScoreDb | typeof prisma, found: { strokes: string; pickedUp: string; writeNo: number; sends: string } | null): Promise<CardInOrder> => ({
    ...(found ? { writeNo: found.writeNo, sends: readSends(found.sends, holes) } : await orderOfANewCard(db, newCardOf, holes)),
    before: cellsOfRow(found, holes),
  });
  /** A first card: in a match as it always was; in no match only while its round still says the number it was judged from. */
  const first = (db: ScoreDb, from: number, make: (db: ScoreDb) => Promise<{ count: number }>): Promise<boolean> =>
    onItsRound ? firstCardOf(db, onItsRound, from, make) : make(db).then((made) => made.count > 0);
  /** Its round was cleared between the judging and the write: nothing landed, and the save is judged again. */
  const clearedSince = (e: unknown): null => {
    if (e instanceof ClearedSince) return null;
    throw e;
  };

  let wrote: TeamCardWrite;
  if (readCard === undefined && !page) {
    const card = strokesOfCells(sent);
    // What the row held, read inside the write's transaction (Best Ball only): the same card sent again starts no side.
    const before = async (db: ScoreDb) => cardOfRow(await db.teamScorecard.findUnique({ where: key, select: { strokes: true } }));
    // Sent with no pick-ups shown, the stored ones stay as they are (below), so they are no change.
    const whole = (stored: readonly CardCell[]): CardCell[] => sent.map((s, i) => (!pickedUp && stored[i] === "P" ? "P" : s));
    const save = () => scoreWrite(eventId, round, { ...who, card, before }, async (db): Promise<{ landed: boolean; result: TeamCardWrite | null }> => {
      const ruled = await rule(db, whole);
      if (ruled.may === "no") return { landed: false, result: { ok: false, words: ruled.words } };
      const found = await db.teamScorecard.findUnique({ where: key, select: held });
      const was = await inOrder(db, found);
      const after = whole(was.before as CardCell[]);
      // Over the presses it was read with, so one taken a moment ago is never wiped from what is kept: it is read, and written, again.
      const put = found
        ? // `pickedUp` only when the caller sent it: a save from a screen that knows
          // nothing about picking up must not wipe the marks another one recorded.
          await db.teamScorecard.updateMany({ where: { id: found.id, sends: found.sends }, data: { ...(pickedUp ? row(sent) : { strokes: row(sent).strokes }), ...stampsOf(was, after, null, []) } })
        : // On the transaction `first` hands back: this write's own, or one opened for the insert and the second look at the round.
          { count: (await first(db, was.writeNo, (db) => db.teamScorecard.createMany({ data: [{ eventId, stageId: round.id, matchId, teamId, playerId, ...row(sent), ...stampsOfTheFirst(was, after, null, []) }], skipDuplicates: true }))) ? 1 : 0 };
      if (put.count === 0) return { landed: false, result: null };
      const stored = await db.teamScorecard.findUnique({ where: key, select: held });
      await ruled.finish();
      return { landed: true, result: { ok: true, stored: cellsOfRow(stored, holes), then: ruled.then, over: ruled.over, writeNo: stored?.writeNo ?? was.writeNo } };
    });
    const now = await refusedIfBusy(() => save().catch(clearedSince), EVENT_BUSY_REFUSAL);
    // Somebody is changing the draw or the sides: nothing was stored, and he is told to send it again.
    if (now !== null && "error" in now) return { ok: false, words: now.error, wait: "moment" };
    if (now === null) return triesLeft > 1 ? writeTeamCard(input, triesLeft - 1) : { ok: false, words: CHANGED_WHILE_SAVING, wait: "moment" };
    wrote = now;
  } else {
    const read = readCard === undefined ? null : cleanRead(readCard, holes);
    if (readCard !== undefined && !read) return { ok: false, words: "The card you started from is not a scorecard. Reload the page and try again." };
    const existing = await prisma.teamScorecard.findUnique({ where: key, select: held });
    const base = cellsOfRow(existing, holes);
    const was = await inOrder(prisma, existing);
    // A card that shows no pick-ups says nothing of one it never saw.
    const said = pickedUp ? sent : sent.map((s, i) => (s === null && base[i] === "P" ? "P" : s));
    const judged = page ? judgeSave({ page, writeNo: was.writeNo, sends: was.sends, sent: said, stored: base, read: read ?? base }) : null;
    if (judged && !judged.ok) {
      const conflicts = judged.disputed.map((index) => ({ index, read: null, theirs: base[index], mine: said[index] }));
      // A hole the club cleared with the round is said as that, never as one "changed elsewhere" (Golf's ruling, 24 Dec 2026).
      const byAClear = onItsRound !== null && (await clearedByTheClub(prisma, onItsRound, was, judged.disputed));
      const words = byAClear ? clearedByTheClubWords(conflicts.map(({ index, mine }) => ({ index, mine, now: null })), firstHole) : cardConflictWords(conflicts, firstHole);
      return { ok: false, words, theirs: base, writeNo: was.writeNo, ...namedDisputed(judged.disputed, firstHole), ...(byAClear ? { clearedByTheClub: true as const } : {}) };
    }
    const took = judged ? judged.took : [];
    const named = judged ? namedNotIn(matchId || round.id, judged.notIn, firstHole) : {};
    // Every press here is an old one, and a Clear took the card away: no blank card is made for them.
    if (judged && !existing && took.length === 0) return { ok: true, stored: base, then: "leave", over: "", writeNo: was.writeNo, ...named };
    const verdict = judged ? { ok: true as const, card: base.map((c, i) => (judged.write.includes(i) ? said[i] : c)) } : writeWhatChanged<CardCell>({ read: read ?? base, sent, stored: base });
    if (!verdict.ok) return { ok: false, words: cardConflictWords(verdict.conflicts, firstHole), theirs: base, writeNo: was.writeNo };
    const card = strokesOfCells(verdict.card);
    // The strokes compared: the swap lands only while the row still holds them.
    const before = async () => (existing ? cardOfRow(existing) : null);
    const save = () => scoreWrite(eventId, round, { ...who, card, before }, async (db): Promise<{ landed: boolean; result: TeamCardWrite | null }> => {
      const ruled = await rule(db, () => verdict.card);
      if (ruled.may === "no") return { landed: false, result: { ok: false, words: ruled.words, writeNo: was.writeNo } };
      const saved: TeamCardWrite = { ok: true, stored: verdict.card, then: ruled.then, over: ruled.over, writeNo: existing ? numberAfter(was, verdict.card) : was.writeNo + 1, ...named };
      if (existing) {
        const won = await db.teamScorecard.updateMany({
          where: { id: existing.id, strokes: existing.strokes, pickedUp: existing.pickedUp, sends: existing.sends },
          data: { strokes: JSON.stringify(card), pickedUp: JSON.stringify(picksOf(verdict.card)), ...stampsOf(was, verdict.card, page, took) },
        });
        if (won.count > 0) await ruled.finish();
        return { landed: won.count > 0, result: won.count > 0 ? saved : null };
      }
      // The match is held by now, so what the card starts from can be asked once more: a Clear that landed since is judged first.
      if (sendsColumn((await inOrder(db, null)).sends) !== sendsColumn(was.sends)) return { landed: false, result: null };
      // A first card the unique key refuses did not land: skipped rather than caught, so it never
      // aborts `scoreWrite`'s transaction (Best Ball).
      const made = await first(db, was.writeNo, (db) =>
        db.teamScorecard.createMany({
          data: [{ eventId, stageId: round.id, matchId, teamId, playerId, strokes: JSON.stringify(card), pickedUp: JSON.stringify(picksOf(verdict.card)), ...stampsOfTheFirst(was, verdict.card, page, took) }],
          skipDuplicates: true,
        }),
      );
      if (made) await ruled.finish();
      return { landed: made, result: made ? saved : null };
    });
    const swapped = await refusedIfBusy(() => save().catch(clearedSince), EVENT_BUSY_REFUSAL);
    if (swapped !== null && "error" in swapped) return { ok: false, words: swapped.error, wait: "moment" };
    if (swapped === null) {
      const now = await prisma.teamScorecard.findUnique({ where: key, select: held });
      // A save that says its order is judged on the card as it is now. So is any other where nothing moved but what is kept of the presses.
      const onlyAPress = now && existing ? now.strokes === existing.strokes && now.pickedUp === existing.pickedUp && now.sends !== existing.sends : !now && !existing;
      if (triesLeft > 1 && (page !== null || onlyAPress)) return writeTeamCard(input, triesLeft - 1);
      return { ok: false, words: CHANGED_WHILE_SAVING, theirs: cellsOfRow(now, holes), writeNo: now?.writeNo ?? was.writeNo, wait: "moment" };
    }
    wrote = swapped;
  }
  // A side's card is aggregated net of each partner's handicap, so a team round freezes on its first card like any other.
  await goOnIfBusy(async () => {
    if (wrote.ok && isReturnedCard(strokesOfCells(wrote.stored))) await freezeRoundHandicaps(eventId, round.id);
    else if (wrote.ok) await handicapsFollowAgain(eventId, round.id);
  });
  return wrote;
}

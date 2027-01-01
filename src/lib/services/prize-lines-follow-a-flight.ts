import "server-only";
import { prisma } from "@/lib/db";
import { flightNames, parseFlightPlan, type FlightPlan } from "@/lib/domain/bracket-flights";
import { isCupSession } from "@/lib/domain/cup-lineup";
import { flightLabel } from "@/lib/domain/flight-label";
import { flightName } from "@/lib/domain/grouping";
import { PRIZE_CATEGORY_MAX } from "@/lib/domain/prize-amount";
import {
  linesWhenMadeAgain,
  linesWhenRenamed,
  prizeLineGoesWithFlight,
  prizeLineOf,
  prizeLinesGoneSaid,
  prizeRemovedWords,
  prizesRenamedRecorded,
  prizesRenamedSaid,
  wonLinesOf,
  type PrizeLinesMoved,
  type PrizeLinesRenamed,
  type PrizeRow,
} from "@/lib/domain/prize-line";
import { WHOLE_FIELD_WORDS } from "@/lib/domain/prize-names";
import { nameKey } from "@/lib/domain/tournament-name";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { refuseIfCompleted, refuseIfLocked, type LockRefusal } from "@/lib/services/tournament-status";
import type { LockDb } from "@/lib/services/tournament-facts";

/** A flight of the field (a `Group`), which in a cup is one of its two teams, or a flight of the knockout's own draw, by its place in it. */
export type RenamedFlight = { groupId: string } | { draw: number };

const same = (a: string) => (b: string) => nameKey(a) === nameKey(b);

/** The draw's names and then the field's. A name they share is the draw's, so it is listed once. */
const allOf = (ofTheDraw: readonly string[], ofTheField: readonly string[]): string[] => [...ofTheDraw, ...ofTheField.filter((l) => !ofTheDraw.some(same(l)))];

/** Every flight as it is now, in its place, by the name the boards print: the field's, and the knockout's own draw. */
async function flightsNow(db: LockDb, eventId: string) {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { bracketMode: true, bracketDraw: true } });
  const groups = await db.group.findMany({ where: { eventId, isCarrier: false }, orderBy: { position: "asc" }, select: { id: true, name: true } });
  const plan = event?.bracketMode === "flights" ? parseFlightPlan(event.bracketDraw) : null;
  const ofTheField = groups.map((g, i) => flightLabel(g.name, i));
  const ofTheDraw = plan?.brackets.map((b) => b.name) ?? [];
  return { groups, plan, ofTheField, ofTheDraw, labels: allOf(ofTheDraw, ofTheField) };
}

const prizeRows = (db: LockDb, eventId: string): Promise<PrizeRow[]> =>
  db.prize.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, category: true, winnerId: true } });

const NOTHING: PrizeLinesRenamed = { lines: [], elsewhere: [], left: [], equal: [] };

/**
 * THE PRIZE LINES THAT TAKE A FLIGHT'S NEW NAME WITH IT (H12-2, 18 Dec 2026).
 *
 * A prize line is tied to its flight by the flight's name and by nothing else, so "Flight C — Winner" was nobody's prize once
 * Flight C was called "Seniors": its winner list opened on the winner of the tournament. Renaming a flight renames its lines,
 * whichever kind of flight it is, and a cup's team is one. A line that cannot go is named (`linesWhenRenamed`). Read on the
 * client the caller gives, which is its transaction's own when it writes them.
 *
 * NOT WHERE TWO FLIGHTS GO BY ONE NAME on the way: to swap A and B a committee calls A "B" first, and lines that followed it
 * could not be told from B's own a press later. The lines stay as they were typed, and are right again when the swap is done. One
 * that somebody has already WON is named, for its winner is the one thing the swap could leave under the wrong flight.
 *
 * A NAME THE FIELD AND THE DRAW SHARE IS THE DRAW'S, as `prizeFieldFor` reads it: renaming the field's flight leaves the lines
 * with the draw, and they go with the draw's flight when that is renamed, to the field's new name if that is what it is given.
 */
async function linesOfTheRename(db: LockDb, eventId: string, flight: RenamedFlight, name: string): Promise<{ was: string; now: string; inACup: boolean; done: PrizeLinesRenamed }> {
  const { groups, plan, ofTheField, ofTheDraw, labels } = await flightsNow(db, eventId);
  const inTheDraw = "draw" in flight;
  const own = inTheDraw ? ofTheDraw : ofTheField;
  const at = inTheDraw ? flight.draw : groups.findIndex((g) => g.id === flight.groupId);
  const was = own[at] ?? "";
  const now = inTheDraw ? name.trim() : flightLabel(name, at);
  if (!was || was === now || (!inTheDraw && ofTheDraw.some((d) => same(d)(was) || same(d)(now)))) return { was, now, inACup: false, done: NOTHING };

  const inACup = !inTheDraw && (await db.stage.findMany({ where: { eventId }, select: { type: true } })).some(isCupSession);
  const prizes = await prizeRows(db, eventId);
  const others = own.filter((_, i) => i !== at);
  if (others.some((o) => same(o)(was) || same(o)(now))) return { was, now, inACup, done: wonLinesOf(prizes, was, labels) };

  // Whoever has won one of them and is in ANOTHER flight now; somebody who has withdrawn is in none.
  const winners = prizes.flatMap((p) => (p.winnerId ? [p.winnerId] : []));
  const placed = inTheDraw || winners.length === 0 ? [] : await db.player.findMany({ where: { eventId, id: { in: winners } }, select: { id: true, groupId: true } });
  const inAnother = (playerId: string): boolean => {
    if (inTheDraw) return (plan?.brackets ?? []).some((b, i) => i !== at && b.playerIds.includes(playerId));
    const its = placed.find((p) => p.id === playerId)?.groupId;
    return groups.some((g) => g.id === its && g.id !== flight.groupId);
  };
  const renamed = own.map((l, i) => (i === at ? now : l));
  const after = inTheDraw ? allOf(renamed, ofTheField) : allOf(ofTheDraw, renamed);
  return { was, now, inACup, done: linesWhenRenamed(prizes, { was, now, before: labels, after, max: PRIZE_CATEGORY_MAX, inAnother }) };
}

/** `said` is for beside the press, `moved` for the record, to stand after the two names. */
export type FlightRenamed = { ok: true; was: string; now: string; moved: string; said?: string } | { ok: false; error?: string; lock?: ScopeLock };

/** Keeps the flight's own name, on the transaction that rewords its prize lines, or says why not. */
type KeepsTheName = (tx: LockDb) => Promise<{ ok: boolean; error?: string; lock?: ScopeLock }>;

/**
 * GIVE A FLIGHT A NEW NAME, AND ITS PRIZE LINES WITH IT (H12-2): the one way, for a flight of the field, one of the draw and a cup's
 * team (20 Dec 2026: a team renamed on Team cup left its prizes behind).
 *
 * What is on offer is money's, whatever lock the flight itself is under, so the money lock is asked as well, but only where a line
 * would be reworded: a name that touches no prize is no business of it. It is asked again on the transaction, and the lines are
 * read there, under the event's lock: the tournament may be completed, or a line typed, while this waits. `write` keeps the
 * flight's own name on that transaction, and may still refuse. A prize already won takes the new name too, its winner and amount
 * as they were. NOT AN ACTION: each door asks who is pressing, and the flight's own lock, before it calls this.
 */
export async function renameFlightAndPrizes(
  eventId: string,
  flight: RenamedFlight,
  name: string,
  write: KeepsTheName,
): Promise<FlightRenamed> {
  const what = "rename a flight that has prizes";
  if ((await linesOfTheRename(prisma, eventId, flight, name)).done.lines.length > 0) {
    const money = await refuseIfLocked(eventId, "money", what);
    if (money) return money;
  }
  return refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx): Promise<FlightRenamed> => {
          await lockEventFirst(tx, eventId);
          const { was, now, inACup, done } = await linesOfTheRename(tx, eventId, flight, name);
          if (done.lines.length > 0) {
            const completed = await refuseIfCompleted(eventId, "money", what, tx);
            if (completed) return completed;
          }
          const kept = await write(tx);
          if (!kept.ok) return { ...kept, ok: false };
          for (const l of done.lines) await tx.prize.updateMany({ where: { id: l.id, eventId, category: l.from }, data: { category: l.to } });
          const said = prizesRenamedSaid(done, inACup);
          return { ok: true, was, now, moved: prizesRenamedRecorded(done, inACup), ...(said ? { said } : {}) };
        },
        { maxWait: 5_000, timeout: 10_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
}

/** Flights made again: `made` of the field's, beside the rows that stay as they are, or the knockout's, by the division that takes its place. */
export type FlightsMadeAgain = { made: number; staying: readonly string[] } | { draw: FlightPlan | null };

/**
 * THE PRIZE LINES WHEN THE FLIGHTS ARE MADE AGAIN (19 Dec 2026), on the transaction that makes them and before it writes.
 *
 * Making the flights again gives each its plain name back, so a flight the club called "Seniors" is Flight C once more, and
 * "Seniors — Winner" was nobody's prize: its winner list opened on the whole field. Each line follows its flight by the flight's
 * place, which is how the flights themselves are kept, and all of them at once, so two that changed names cannot be mixed up.
 * A place that is not made again gives its line its plain name too, and the line is right if that flight ever comes back. Not where
 * the flight was called by a word for the whole field, as "Team" (QA ruling Q15, 20 Dec 2026): "Team — Winner" is the field's
 * prize once that flight is gone, so it keeps its words.
 *
 * A LINE SOMEBODY HAS WON IS LEFT: it was won in the flight it names, and the caller says so (`prizeLinesSaid`). SO IS A LINE THE
 * RENAME WILL NOT WRITE OVER: "Seniors Gold medal" is read as the Seniors' prize, and its words are the club's own, so it stays as
 * typed and is named in `left` (`linesWhenMadeAgain`).
 *
 * Two flights of one name, and a name the draw shares, are decided as the rename above decides them. Refused, and nothing written,
 * where the tournament was completed while this waited its turn. The caller holds the event's lock.
 */
export async function carryPrizeLines(tx: LockDb, eventId: string, made: FlightsMadeAgain, what: string): Promise<PrizeLinesMoved | LockRefusal> {
  const now = await flightsNow(tx, eventId);
  const inTheDraw = "draw" in made;
  const before = inTheDraw ? now.ofTheDraw : now.ofTheField;
  const after = inTheDraw
    ? await namesInTheNextDraw(tx, eventId, now, made.draw)
    : now.groups.map((g, i) => (made.staying.includes(g.id) ? before[i] : flightLabel(flightName(i), i)));
  const theDraws = inTheDraw ? [] : now.ofTheDraw;
  const its = (names: readonly string[], i: number): boolean => !names.some((n, j) => j !== i && same(names[i])(n));
  // A name the draw has as well is the draw's, so its lines stay where they are.
  const changed = before.flatMap((was, i) => (was === after[i] || theDraws.some(same(was)) || theDraws.some(same(after[i])) ? [] : [{ was, to: after[i], alone: its(before, i) && its(after, i) }]));
  if (changed.length === 0) return { lines: [], awarded: [], left: [] };
  // The flights there will be: a name none of them has is the name of a place that is not made again.
  const drawn = inTheDraw && made.draw && made.draw.brackets.length > 1 ? made.draw.brackets.map((b) => b.name) : [];
  const stays = inTheDraw
    ? [...drawn, ...(now.plan?.criterion === "flights" ? now.ofTheField : [])]
    : after.filter((_, i) => i < made.made || made.staying.includes(now.groups[i].id));

  const moved = linesWhenMadeAgain(await prizeRows(tx, eventId), {
    changes: changed.filter((c) => c.alone).map((c) => ({ was: c.was, to: c.to, gone: !stays.some(same(c.to)) })),
    shared: changed.filter((c) => !c.alone).map((c) => c.was),
    before: now.labels,
    after: inTheDraw ? allOf(after, now.ofTheField) : allOf(theDraws, after),
    max: PRIZE_CATEGORY_MAX,
    whole: WHOLE_FIELD_WORDS,
  });
  if (moved.lines.length > 0) {
    const completed = await refuseIfCompleted(eventId, "money", what, tx);
    if (completed) return completed;
  }
  for (const l of moved.lines) await tx.prize.updateMany({ where: { id: l.id, eventId, category: l.from, winnerId: null }, data: { category: l.to } });
  return moved;
}

/**
 * A FLIGHT OF THE KNOCKOUT HAS GONE, AND THE PRIZE LINES NOBODY HAS WON GO WITH IT (Golf, 24 Dec 2026): its last player was moved out,
 * or left before the draw was published. Left on the list, such a line opened its winner list on the whole tournament. Asked by the
 * write that leaves the flight out of the division, on its own transaction and BEFORE it writes, so never at the withdrawal itself:
 * that player may be put back before the draw is out. Answers what to say after the press, and the record says each line taken off.
 *
 * A prize somebody HAS won stays, with its winner and its amount. So does every line where the tournament's own flights hold one of that
 * name: from now it is read as that flight's (`prizeFieldFor`), and which was meant is not the app's to guess. So does a line in the
 * club's own words (`prizeLineGoesWithFlight`), and one given other words since it was read here: Prizes saves a line without waiting
 * for this lock (`updatePrize`). Completed while this waited its turn, the list is left as it was.
 */
export async function takeOffLinesOfFlightsGone(tx: LockDb, eventId: string, before: FlightPlan, next: FlightPlan, actor: string): Promise<string> {
  const gone = before.brackets.flatMap((b, i) => (b.playerIds.length > 0 && next.brackets[i]?.playerIds.length === 0 ? [b.name] : []));
  // One flight alone is the whole field, with no line of its own; and a name another flight still drawn goes by is that flight's.
  const names = gone.filter((name) => before.brackets.length > 1 && !next.brackets.some((b) => b.playerIds.length > 0 && same(name)(b.name)));
  if (names.length === 0) return "";
  const { labels, ofTheField } = await flightsNow(tx, eventId);
  const prizes = await tx.prize.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, category: true, amount: true, winnerId: true } });
  const found = names.map((flight) => {
    const its = prizes.filter((p) => same(flight)(prizeLineOf(p.category, labels, []).flight ?? ""));
    const open = its.filter((p) => p.winnerId === null);
    const theFields = ofTheField.length > 1 && ofTheField.some(same(flight));
    const mayGo = (p: { category: string }) => !theFields && prizeLineGoesWithFlight(p.category, labels, flight);
    return { flight, given: its.filter((p) => p.winnerId !== null), going: open.filter(mayGo), staying: open.filter((p) => !mayGo(p)), theFields };
  });
  const mayAllGo = found.flatMap((f) => f.going);
  if (mayAllGo.length > 0 && (await refuseIfCompleted(eventId, "money", "change the flights", tx))) return "";
  const going: typeof mayAllGo = [];
  for (const p of mayAllGo) {
    const { count } = await tx.prize.deleteMany({ where: { eventId, id: p.id, category: p.category, winnerId: null } });
    if (count > 0) going.push(p);
  }
  if (going.length > 0) await tx.auditLog.createMany({ data: going.map((p) => ({ eventId, actor, action: "prize.remove", detail: prizeRemovedWords(p.category, p.amount) })) });
  const typed = (lines: ReadonlyArray<{ category: string }>) => lines.map((p) => p.category);
  return found
    .map((f) => prizeLinesGoneSaid({ flight: f.flight, gone: typed(f.going.filter((p) => going.includes(p))), given: typed(f.given), ownFlights: f.theFields ? typed(f.staying) : [], left: f.theFields ? [] : typed(f.staying) }))
    .filter(Boolean)
    .join(" ");
}

/**
 * What each flight of the draw is called next: by the new division, or by its place where there is none. A draw divided by the
 * tournament's own flights was named after them, so undone it goes back to the flight most of its players are in.
 */
async function namesInTheNextDraw(db: LockDb, eventId: string, now: Awaited<ReturnType<typeof flightsNow>>, next: FlightPlan | null): Promise<string[]> {
  const brackets = now.plan?.brackets ?? [];
  const plain = flightNames(Math.max(brackets.length, 2));
  if (next && next.brackets.length > 1) return brackets.map((_, i) => next.brackets[i]?.name ?? plain[i]);
  if (now.plan?.criterion !== "flights") return brackets.map((_, i) => plain[i]);
  const players = await db.player.findMany({ where: { eventId, groupId: { not: null } }, select: { id: true, groupId: true } });
  return brackets.map((b) => {
    const inEach = now.groups.map((g) => players.filter((p) => p.groupId === g.id && b.playerIds.includes(p.id)).length);
    const most = Math.max(0, ...inEach);
    return most > 0 ? now.ofTheField[inEach.indexOf(most)] : b.name;
  });
}

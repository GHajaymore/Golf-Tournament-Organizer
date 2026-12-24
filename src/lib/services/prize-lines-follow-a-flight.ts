import "server-only";
import { flightNames, parseFlightPlan, type FlightPlan } from "@/lib/domain/bracket-flights";
import { flightLabel } from "@/lib/domain/flight-label";
import { flightName } from "@/lib/domain/grouping";
import { PRIZE_CATEGORY_MAX } from "@/lib/domain/prize-amount";
import { prizeLineOf, prizeLineRenamed, prizeLinesGoneSaid, prizeRemovedWords, type PrizeLineRenamed, type PrizeLinesMoved } from "@/lib/domain/prize-line";
import { refuseIfCompleted, type LockRefusal } from "@/lib/services/tournament-status";
import type { LockDb } from "@/lib/services/tournament-facts";

/** A flight of the field (a `Group`), or a flight of the knockout's own draw, by its place in the draw. */
export type RenamedFlight = { groupId: string } | { draw: number };

const same = (a: string) => (b: string) => a.toLowerCase() === b.toLowerCase();

/** Every flight as it is now, in its place, by the name the boards print: the field's, and the knockout's own draw. */
async function flightsNow(db: LockDb, eventId: string) {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { bracketMode: true, bracketDraw: true } });
  const groups = await db.group.findMany({ where: { eventId, isCarrier: false }, orderBy: { position: "asc" }, select: { id: true, name: true } });
  const plan = event?.bracketMode === "flights" ? parseFlightPlan(event.bracketDraw) : null;
  const ofTheField = groups.map((g, i) => flightLabel(g.name, i));
  const ofTheDraw = plan?.brackets.map((b) => b.name) ?? [];
  // A name they share is the draw's, so it is listed once.
  return { groups, plan, ofTheField, ofTheDraw, labels: [...ofTheDraw, ...ofTheField.filter((l) => !ofTheDraw.some(same(l)))] };
}

/**
 * THE PRIZE LINES THAT TAKE A FLIGHT'S NEW NAME WITH IT (H12-2, 18 Dec 2026).
 *
 * A prize line is tied to its flight by the flight's name and by nothing else, so "Flight C — Winner" was nobody's prize once
 * Flight C was called "Seniors": its winner list opened on the winner of the tournament. Renaming a flight renames its lines,
 * whichever kind of flight it is. Read on the client the caller gives, which is its transaction's own when it writes them.
 *
 * NOT WHERE TWO FLIGHTS GO BY ONE NAME on the way: to swap A and B a committee calls A "B" first, and lines that followed it
 * could not be told from B's own a press later. The lines stay as they were typed, and are right again when the swap is done.
 *
 * A NAME THE FIELD AND THE DRAW SHARE IS THE DRAW'S, as `prizeFieldFor` reads it: renaming the field's flight leaves the lines
 * with the draw, and they go with the draw's flight when that is renamed, to the field's new name if that is what it is given.
 * One flight alone is the whole field, with no line of its own to carry.
 *
 * A LINE SOMEBODY HAS WON FOLLOWS TOO, and carries `won`, so the caller can say it (`wonPrizesRenamedSaid`): it is the same flight
 * with the same players. Making the flights again can change the players, so `carryPrizeLines` leaves a won line as it is.
 */
export async function prizeLinesToRename(
  db: LockDb,
  eventId: string,
  flight: RenamedFlight,
  name: string,
): Promise<{ was: string; now: string; lines: ({ id: string } & PrizeLineRenamed)[] }> {
  const { groups, ofTheField, ofTheDraw, labels } = await flightsNow(db, eventId);
  const inTheDraw = "draw" in flight;
  const own = inTheDraw ? ofTheDraw : ofTheField;
  const at = inTheDraw ? flight.draw : groups.findIndex((g) => g.id === flight.groupId);
  const was = own[at] ?? "";
  const now = inTheDraw ? name.trim() : flightLabel(name, at);
  const others = own.filter((_, i) => i !== at);
  const notItsOwn = inTheDraw ? others : [...others, ...ofTheDraw];
  if (!was || was === now || own.length < 2 || notItsOwn.some(same(was)) || notItsOwn.some(same(now))) return { was, now, lines: [] };
  const prizes = await db.prize.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, category: true, winnerId: true } });
  return {
    was,
    now,
    lines: prizes.flatMap((p) => {
      const to = prizeLineRenamed(p.category, labels, was, now, PRIZE_CATEGORY_MAX);
      return to === null ? [] : [{ id: p.id, from: p.category, to, won: Boolean(p.winnerId) }];
    }),
  };
}

/** Flights made again: the field's, except the rows that stay as they are, or the knockout's, by the division that takes its place. */
export type FlightsMadeAgain = { staying: readonly string[] } | { draw: FlightPlan | null };

/**
 * THE PRIZE LINES WHEN THE FLIGHTS ARE MADE AGAIN (19 Dec 2026), on the transaction that makes them and before it writes.
 *
 * Making the flights again gives each its plain name back, so a flight the club called "Seniors" is Flight C once more, and
 * "Seniors — Winner" was nobody's prize: its winner list opened on the whole field. Each line follows its flight by the flight's
 * place, which is how the flights themselves are kept, and all of them at once, so two that changed names cannot be mixed up.
 * A place that is not made again gives its line its plain name too, and the line is right if that flight ever comes back.
 *
 * A LINE SOMEBODY HAS WON IS LEFT: it was won in the flight it names, and the caller says so (`prizeLinesSaid`). SO IS A LINE THE
 * RENAME WILL NOT WRITE OVER: "Seniors best net" is read as the Seniors' prize, and its words are the club's own, so it stays as
 * typed and is named in `left`. Which flight a line is for is asked of `prizeLineOf`, never of whether it could be reworded.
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
  const changes = before.flatMap((was, i) => {
    const to = after[i];
    const its = (names: readonly string[], name: string) => !names.some((n, j) => j !== i && same(name)(n)) && !theDraws.some(same(name));
    return was !== to && its(before, was) && its(after, to) ? [{ was, to }] : [];
  });
  // One flight alone is the whole field, with no line of its own to carry.
  if (before.length < 2 || changes.length === 0) return { lines: [], awarded: [], left: [] };

  const prizes = await tx.prize.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, category: true, winnerId: true } });
  const named = prizes.flatMap((p) => {
    const its = prizeLineOf(p.category, now.labels, []).flight;
    const change = changes.find((c) => c.was === its);
    if (!change) return [];
    const to = prizeLineRenamed(p.category, now.labels, change.was, change.to, PRIZE_CATEGORY_MAX);
    return [{ id: p.id, from: p.category, to, won: p.winnerId !== null }];
  });
  const lines = named.flatMap(({ id, from, to, won }) => (won || to === null ? [] : [{ id, from, to }]));
  if (lines.length > 0) {
    const completed = await refuseIfCompleted(eventId, "money", what, tx);
    if (completed) return completed;
  }
  for (const l of lines) await tx.prize.updateMany({ where: { id: l.id, eventId, category: l.from, winnerId: null }, data: { category: l.to } });
  const left = named.filter((l) => !l.won && l.to === null);
  return { lines, awarded: named.filter((l) => l.won).map((l) => l.from), left: left.map((l) => l.from) };
}

/**
 * A FLIGHT OF THE KNOCKOUT HAS GONE, AND THE PRIZE LINES NOBODY HAS WON GO WITH IT (Golf, 24 Dec 2026): its last player was moved out,
 * or left before the draw was published. Left on the list, such a line opened its winner list on the whole tournament. Asked by the
 * write that leaves the flight out of the division, on its own transaction and BEFORE it writes, so never at the withdrawal itself:
 * that player may be put back before the draw is out. Answers what to say after the press, and the record says each line taken off.
 *
 * A prize somebody HAS won stays, with its winner and its amount. So does every line where the tournament's own flights hold one of that
 * name: from now it is read as that flight's (`prizeFieldFor`), and which was meant is not the app's to guess. So does a line in the
 * club's own words, as when a flight is renamed, and one given other words since it was read here: Prizes saves a line without waiting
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
    const mayGo = (p: { category: string }) => !theFields && prizeLineRenamed(p.category, labels, flight, flight, PRIZE_CATEGORY_MAX) !== null;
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

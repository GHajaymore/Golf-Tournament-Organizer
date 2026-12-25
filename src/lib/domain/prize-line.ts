import { flightInWords, flightInWordsFirst } from "./flight-of-one";
import { placesByValue } from "./flight-places";

/**
 * WHO A PRIZE LINE IS FOR, read from the words the committee typed (H12-2, 18 Dec 2026).
 *
 * A prize is a line of text: "Flight C — Winner", "Best nett", "Round 1 best gross". Its name is the only thing that says
 * whose prize it is, and the winner list opened on somebody else whenever the name was not spelt exactly as the app's own
 * structures spell it: "Flight C - Winner" offered the winner of the tournament, "Flight C — Best gross" the best gross in the
 * whole field, "Best nett" the leader on gross, and a round's own prize the total of every round.
 *
 * One reader of the name (`prizeLineOf`) and one order for it (`prizeOrder`). What is not recognised opens on the finishing
 * order, as it always did. Nobody is ever left out of a list: the committee may know something the name does not say.
 */
export interface PrizePerson {
  id: string;
  name: string;
  place?: number | null;
}

export interface PrizeScoreOrders {
  gross: PrizePerson[] | null;
  net: PrizePerson[] | null;
}

/** One round's own result, by the name the event gives its rounds ("Round 2", "Week 3"). */
export interface PrizeRound {
  label: string;
  players: PrizePerson[];
  byScore: PrizeScoreOrders;
  waits?: PrizeWaits;
}

/** Why a list gives nobody a place although play is over, in words, or null (`PrizeField.waits`). */
export interface PrizeWaits {
  /** The finishing order: the course has no stroke index on its card. */
  nobody: string | null;
  /** The order by net, for a prize named for the best net: the same card, whatever the round is ranked on. */
  net: string | null;
}

export interface PrizeOrders {
  players: PrizePerson[];
  flights: ReadonlyArray<{ label: string; players: PrizePerson[] }>;
  byScore?: PrizeScoreOrders;
  rounds?: readonly PrizeRound[];
  waits?: PrizeWaits;
}

export interface PrizeLine {
  /** The label of the flight it is for, as it was given, or null. */
  flight: string | null;
  /** The label of the round it is for, as it was given, or null. */
  round: string | null;
  basis: "gross" | "net" | null;
}

const isWordCharacter = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** Every place `label` stands in `text` as whole words, whatever its letters' case: "Flight 1" is not in "Flight 10". */
function wholeWordsAt(text: string, label: string): number[] {
  const inText = text.toLowerCase();
  const wanted = label.trim().toLowerCase();
  const found: number[] = [];
  if (!wanted) return found;
  for (let at = inText.indexOf(wanted); at >= 0; at = inText.indexOf(wanted, at + 1)) {
    if (!isWordCharacter(inText[at - 1]) && !isWordCharacter(inText[at + wanted.length])) found.push(at);
  }
  return found;
}

/**
 * Where a flight is NAMED in a prize's name, or -1. "Flight C" is a flight wherever it stands. A flight the club named itself
 * may be an ordinary word ("Championship"), so it counts at the start of the name or after a mark that sets it apart
 * ("Best net — Seniors", "Best net (Seniors)"), and "Club Championship" is not the Championship flight's.
 */
function flightNamedAt(category: string, label: string): number {
  return wholeWordsAt(category, label).find((i) => setApartBefore(category, i, label)) ?? -1;
}

function setApartBefore(category: string, at: number, label: string): boolean {
  const before = category.slice(0, at).trimEnd();
  return /^flight\s/i.test(label.trim()) || before === "" || /[—–:,(/·]$/.test(before) || before.endsWith(" -");
}

/**
 * Where the name may be WRITTEN OVER, or -1: stricter than reading it. Opening a list on the wrong people is put right by
 * looking down it; a line reworded is the club's own words lost, and "Gold medal" is a medal whatever the Gold flight is called.
 * So a club's own word must be set apart on both sides ("Gold — Winner", "Best net (Gold)") or be followed by the word flight.
 * A name that has the word flight in it can mean nothing else.
 */
function flightToRenameAt(category: string, label: string): number {
  const saysFlight = /^flight\s|\sflight$/i.test(label.trim());
  const at = wholeWordsAt(category, label).find((i) => {
    const after = category.slice(i + label.trim().length);
    return setApartBefore(category, i, label) && (saysFlight || /^(\s*($|[—–:,)/·])|\s+-|\s+flight(\s|$))/i.test(after));
  });
  return at ?? -1;
}

/** The longest label a finder knows in the name: "Senior Ladies" before "Senior". */
function longestNamed(labels: readonly string[], isNamed: (label: string) => boolean): string | null {
  return [...labels].sort((a, b) => b.trim().length - a.trim().length).find(isNamed) ?? null;
}

/** What a prize's name says of whose it is. `flights` and `rounds` are the event's own labels, as its boards print them. */
export function prizeLineOf(category: string, flights: readonly string[], rounds: readonly string[]): PrizeLine {
  return {
    flight: longestNamed(flights, (l) => flightNamedAt(category, l) >= 0),
    round: longestNamed(rounds, (l) => wholeWordsAt(category, l).length > 0),
    basis: /\bgross\b/i.test(category) ? "gross" : /\bnett?\b/i.test(category) ? "net" : null,
  };
}

/** The words that say 1st, and the words that may stand beside them and still say nothing else. */
const SAYS_FIRST = new Set(["winner", "winners", "1st", "first", "champion", "champions"]);
const SAYS_NO_MORE = new Set(["overall", "place", "prize", "the", "of", "for", "in", "tournament", "event", "flight", "club"]);

/**
 * The prize for 1ST PLACE itself (Golf, 24 Dec 2026): the tournament's ("Winner", `flight` null) or one flight's ("Flight B — Winner").
 * Null for every other line. The flight's own name comes out first, because it may be one of the words ("First flight", "Championship").
 *
 * A WORD THAT IS NOT ON THE LIST MEANS "LEAVE IT". The one caller takes the prize from whoever holds it, and a club writes what it likes:
 * "Ladies winner", "Nearest the line winner", the winner of a flight that has gone. A list of the words that say something else is
 * never finished, and each one missing takes a prize from its winner. One left too long is seen on Prizes, and a person puts it right.
 * So "Cup winner" is left, and so is a line that says flight without naming one of ours ("Flight winners"): it does not say whose.
 * "Champion of champions" reads as 1st, because every word of it is on the list: accepted (Golf, 24 Dec 2026).
 */
export function firstPlaceLineOf(category: string, flights: readonly string[]): { flight: string | null } | null {
  const { flight } = prizeLineOf(category, flights, []);
  const at = flight === null ? -1 : flightNamedAt(category, flight);
  const words = flight === null ? category : `${category.slice(0, at)} ${category.slice(at + flight.trim().length)}`;
  const each: string[] = words.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  if (flight === null && each.includes("flight")) return null;
  const saysNothingElse = each.every((w) => SAYS_FIRST.has(w) || SAYS_NO_MORE.has(w));
  return saysNothingElse && each.some((w) => SAYS_FIRST.has(w)) ? { flight } : null;
}

/** These players first, then everybody else with no place, so the list never loses a name. */
function thenTheRest(first: readonly PrizePerson[], everybody: readonly PrizePerson[]): PrizePerson[] {
  const listed = new Set(first.map((p) => p.id));
  return [...first, ...everybody.filter((p) => !listed.has(p.id)).map((p) => ({ ...p, place: null }))];
}

/** One flight's players in an order of the whole field, numbered from 1 among themselves. Two who share a place still do. */
function amongTheFlight(order: readonly PrizePerson[], inFlight: ReadonlySet<string>): PrizePerson[] {
  const own = order.filter((p) => inFlight.has(p.id));
  const places = placesByValue(own, (p) => p.place ?? 0, (p) => p.place != null);
  return own.map((p, i) => ({ ...p, place: places[i] }));
}

/** What a prize's name asks for, among the event's own lists: its flight, its round, and the round's or the event's order on its score. */
function listsFor(category: string, orders: PrizeOrders) {
  const line = prizeLineOf(category, orders.flights.map((f) => f.label), (orders.rounds ?? []).map((r) => r.label));
  const round = orders.rounds?.find((r) => r.label === line.round);
  const flight = orders.flights.find((f) => f.label === line.flight);
  const scores = round ? round.byScore : orders.byScore;
  return { line, round, flight, onScore: line.basis ? (scores?.[line.basis] ?? null) : null };
}

/** Why the list this prize opens on gives nobody a place, or null. A list by gross never waits: a gross total needs no stroke index. */
export function prizeWaitsWords(category: string, orders: PrizeOrders): string | null {
  const { line, round, onScore } = listsFor(category, orders);
  const waits = round ? round.waits : orders.waits;
  if (!onScore) return waits?.nobody ?? null;
  return line.basis === "net" ? (waits?.net ?? null) : null;
}

/** The winner list for one prize: in the order its own name asks for, the whole field in it. */
export function prizeOrder(category: string, orders: PrizeOrders): PrizePerson[] {
  const { round, flight, onScore } = listsFor(category, orders);
  const ofField = onScore ?? round?.players ?? null;
  if (!flight) return !ofField ? orders.players : round ? thenTheRest(ofField, orders.players) : ofField;
  const ids = new Set(flight.players.map((p) => p.id));
  // With no round and no score named, the flight's own places: its final, or its play-off, is in them.
  return thenTheRest(ofField ? amongTheFlight(ofField, ids) : flight.players, orders.players);
}

/**
 * The same prize after its flight is given another name ("Flight C — Winner" is now "Seniors — Winner"), or null where the
 * line is not that flight's, or only opens with the same word ("Gold medal", `flightToRenameAt`). `flights` holds every flight's
 * label as it was before. Null as well where the new name would not fit.
 */
export function prizeLineRenamed(category: string, flights: readonly string[], was: string, now: string, max: number): string | null {
  if (prizeLineOf(category, flights, []).flight !== was) return null;
  const at = flightToRenameAt(category, was);
  if (at < 0) return null;
  const renamed = category.slice(0, at) + now + category.slice(at + was.trim().length);
  return renamed.length > max ? null : renamed;
}

/**
 * What happened to the prize lines when the flights were made again: the lines reworded, the ones somebody has already won, and the
 * ones nobody has won that name a flight in words `prizeLineRenamed` will not write over ("Seniors best net").
 */
export interface PrizeLinesMoved {
  lines: ReadonlyArray<{ id: string; from: string; to: string }>;
  awarded: readonly string[];
  left: readonly string[];
}

const PRIZE_LINES = (n: number) => `${n} prize ${n === 1 ? "line" : "lines"}`;

/** Said beside the press that made the flights again, or "" when no prize line was touched or left behind. */
export function prizeLinesSaid({ lines, awarded, left }: PrizeLinesMoved): string {
  const moved =
    lines.length === 0 ? "" : lines.length === 1 ? `The prize “${lines[0].from}” is now “${lines[0].to}”.` : `${PRIZE_LINES(lines.length)} now carry the new flight names. Check them on Prizes.`;
  const won =
    awarded.length === 0
      ? ""
      : awarded.length === 1
        ? `The prize “${awarded[0]}” already has a winner, so it keeps its name.`
        : `${PRIZE_LINES(awarded.length)} named after a flight already have a winner, so they keep their names.`;
  const asTyped =
    left.length === 0
      ? ""
      : left.length === 1
        ? `The prize “${left[0]}” was left as typed. Check its name on Prizes.`
        : `${PRIZE_LINES(left.length)} named after a flight were left as typed. Check their names on Prizes.`;
  return [moved, won, asTyped].filter(Boolean).join(" ");
}

/** The same for the tournament's record, to stand after what the press did, or "". */
export function prizeLinesRecorded({ lines, awarded, left }: PrizeLinesMoved): string {
  const moved = lines.length === 0 ? "" : `, with ${PRIZE_LINES(lines.length)} reworded`;
  const won = awarded.length === 0 ? "" : `, and ${PRIZE_LINES(awarded.length)} already won left as typed`;
  return moved + won + (left.length === 0 ? "" : `, and ${PRIZE_LINES(left.length)} not won left as typed`);
}

/** The record's line of a prize taken off the list, by the committee or with its flight. */
export const prizeRemovedWords = (category: string, amount: number): string => `Removed ${category}${amount > 0 ? ` — ${amount}` : ""}`;

/**
 * THE PRIZE LINES OF A FLIGHT THAT HAS GONE (Golf, 24 Dec 2026): `gone` were taken off with it, `given` have a winner already and stay,
 * `ownFlights` stay because the tournament has a flight of its own by that name, and `left` are in the club's own words.
 */
export interface PrizeLinesOfAFlightGone {
  flight: string;
  gone: readonly string[];
  given: readonly string[];
  ownFlights: readonly string[];
  left: readonly string[];
}

/** Said after the press that left the flight out, or "" where no prize line named it. */
export function prizeLinesGoneSaid({ flight, gone, given, ownFlights, left }: PrizeLinesOfAFlightGone): string {
  const went =
    gone.length === 0
      ? ""
      : gone.length === 1
        ? `${flightInWordsFirst(flight)} has gone, and its prize with it: “${gone[0]}”.`
        : `${flightInWordsFirst(flight)} has gone, and its ${PRIZE_LINES(gone.length)} with it. Recent changes lists them.`;
  const won =
    given.length === 0
      ? ""
      : given.length === 1
        ? `The prize “${given[0]}” already has a winner, so it stays on Prizes.`
        : `${PRIZE_LINES(given.length)} of ${flightInWords(flight)} already have a winner, so they stay on Prizes.`;
  const itsOwn = `the tournament has its own ${flight.trim()}`;
  const shared =
    ownFlights.length === 0
      ? ""
      : ownFlights.length === 1
        ? `The prize “${ownFlights[0]}” stays: ${itsOwn}. Check it on Prizes.`
        : `${PRIZE_LINES(ownFlights.length)} named for ${flightInWords(flight)} stay: ${itsOwn}. Check them on Prizes.`;
  return [went, won, shared, prizeLinesSaid({ lines: [], awarded: [], left })].filter(Boolean).join(" ");
}

/** A prize line that took its flight's new name, and whether somebody has already won it. */
export interface PrizeLineRenamed {
  from: string;
  to: string;
  won: boolean;
}

const nowCalled = (lines: readonly PrizeLineRenamed[]) => lines.map((l) => `“${l.from}” is now “${l.to}”`).join(", ");

/**
 * Said beside the press that RENAMED a flight where a prize somebody has won took the new name with it, or "". The flight and its
 * players are the same, so the words follow it; but a prize already announced has changed its name, and nobody else would say so.
 */
export function wonPrizesRenamedSaid(lines: readonly PrizeLineRenamed[]): string {
  const won = lines.filter((l) => l.won);
  if (won.length === 0) return "";
  if (won.length === 1) return `The prize ${nowCalled(won)}. Its winner and amount have not changed.`;
  return `${won.length} prizes already won have new names: ${nowCalled(won)}. Their winners and amounts have not changed.`;
}

/** The same for the tournament's record: how many lines went with the flight, and the old and new words of each one already won. */
export function prizesRenamedRecorded(lines: readonly PrizeLineRenamed[]): string {
  const won = lines.filter((l) => l.won);
  const moved = lines.length === 0 ? "" : `, with ${PRIZE_LINES(lines.length)}`;
  return moved + (won.length === 0 ? "" : ` reworded (already won: ${nowCalled(won)})`);
}

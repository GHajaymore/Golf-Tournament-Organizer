import { flightLabel } from "./flight-label";
import { flightInWords, flightInWordsFirst } from "./flight-of-one";
import { placesByValue } from "./flight-places";
import { looksLikeSkillPrize } from "./skill-prize";
import { nameKey } from "./tournament-name";

/**
 * WHO A PRIZE LINE IS FOR, read from the words the committee typed (H12-2, 18 Dec 2026).
 *
 * A prize is a line of text: "Flight C — Winner", "Best nett", "Round 1 best gross". Its name is the only thing that says
 * whose prize it is, and the winner list opened on somebody else whenever the name was not spelt exactly as the app's own
 * structures spell it: "Flight C - Winner" offered the winner of the tournament, "Flight C — Best gross" the best gross in the
 * whole field, "Best nett" the leader on gross, and a round's own prize the total of every round.
 *
 * One reader of the name (`prizeLineOf`), one of gross or net (`prizeBasis`), one of a name the event does not have
 * (`nameNotHere`) and one order for it (`prizeOrder`). Nobody is put first where the name says that the field's order cannot: a
 * flight there is not, some of the players, a part of the play, a game such as skins. The words that say so are listed once, below.
 * Any other name, a sponsor's above all, opens on the finishing order as it always did, and the page says whose the prize is.
 * Nobody is ever left out of a list: the committee may know something the name does not say.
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

/** Every name the event has, read once by `prizeNamesOf` for the prize pages and the prize actions. */
export interface PrizeNames {
  /** Every flight's label, the knockout's own as well, even where there is only one. */
  flights: readonly string[];
  /** Every playing round's label, and a knockout's names for its rounds. */
  rounds: readonly string[];
  /** The sides of a round and the sessions of a cup. */
  others: readonly string[];
  /** The whole field by another word: "Overall", "Team", "Stableford". */
  whole: readonly string[];
  tournament: string;
  /** In a cup the flights are the two teams, and one letter is not a flight's name. */
  isCup: boolean;
}

/** An event whose names nobody has read. */
export const NO_NAMES: PrizeNames = { flights: [], rounds: [], others: [], whole: [], tournament: "", isCup: false };

export interface PrizeOrders {
  players: PrizePerson[];
  flights: ReadonlyArray<{ label: string; players: PrizePerson[] }>;
  byScore?: PrizeScoreOrders;
  rounds?: readonly PrizeRound[];
  waits?: PrizeWaits;
  /** The event's own names. Without them a name the event does not have opens on the finishing order. */
  names?: PrizeNames | null;
}

export interface PrizeLine {
  /** The label of the flight it is for, as it was given, or null. */
  flight: string | null;
  /** The label of the round it is for, as it was given, or null. */
  round: string | null;
  basis: "gross" | "net" | null;
}

const isWordCharacter = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const sameName = (a: string, b: string): boolean => nameKey(a) === nameKey(b);

/** Where a name stands in a line, and how many of the line's own characters it takes: two spaces for one are still the name. */
interface Span {
  at: number;
  length: number;
}

/** Every place `label` stands in `text` as whole words, whatever its capitals and spaces: "Flight 1" is not in "Flight 10". */
function wordsAt(text: string, label: string): Span[] {
  const found: Span[] = [];
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return found;
  const wanted = new RegExp(words.map((w) => w.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")).join("\\s+"), "gi");
  for (let m = wanted.exec(text); m; m = wanted.exec(text)) {
    const length = m[0].length;
    if (!isWordCharacter(text[m.index - 1]) && !isWordCharacter(text[m.index + length])) found.push({ at: m.index, length });
    wanted.lastIndex = m.index + 1;
  }
  return found;
}

/** The line with a name taken out of it and everything else where it was. */
const without = (line: string, { at, length }: Span): string => line.slice(0, at) + " ".repeat(length) + line.slice(at + length);
const withoutAll = (line: string, spans: ReadonlyArray<Span | undefined>): string => spans.reduce<string>((rest, span) => (span ? without(rest, span) : rest), line);

const PLACES = "first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\\d+(?:st|nd|rd|th)";
const A_PLACE = new RegExp(`^(?:${PLACES})$`, "i");
/**
 * THE WORDS A PRIZE IS MADE OF (QA ruling, 20 Dec 2026). A line that is a name and these says nothing else, so it may take the
 * name's new words; a line with any other word is the club's own ("Gold medal").
 */
const PRIZE_WORD = new RegExp(`^(?:best|lowest|low|nett?|gross|winner|champion|runner-up|place|score|pair|${PLACES})$`, "i");
/** The marks that set one part of a line apart from another; a hyphen only with a space before it. */
const MARKS = /[—–:,()/·]|\s-/;

/** A part's words, "runner up" as one of them. */
const wordsOf = (part: string): string[] => part.replace(/\brunner[\s-]+up\b/gi, "runner-up").split(/\s+/).filter(Boolean);
const onlyPrizeWords = (part: string): boolean => wordsOf(part).every((w) => PRIZE_WORD.test(w));
/** The same of a whole text, where a round or a week may be named as well: "Flight 1 best gross round 10". */
const onlyAPrize = (text: string): boolean => text.replace(/\b(?:round|week)\s+\d+\b/gi, " ").split(MARKS).every(onlyPrizeWords);

/** Whether a name standing here is at the start of the line, or after a mark that sets it apart. */
function setApartBefore(line: string, at: number): boolean {
  const before = line.slice(0, at).trimEnd();
  return before === "" || /[—–:,(/·]$/.test(before) || before.endsWith(" -");
}
/** Where one of the tournament's own names stands as a name: set apart before it, or with only a prize's words there ("Best net Eagles"). */
const asAName = (line: string, name: string): Span | undefined => wordsAt(line, name).find((s) => setApartBefore(line, s.at) || onlyAPrize(line.slice(0, s.at)));
const setApartAfter = (rest: string): boolean => /^(\s*($|[—–:,)/·])|\s+-)/.test(rest);

/** The word flight straight after a name, with the space before it. */
const THEN_FLIGHT = /^\s+flight(?![\p{L}\p{N}])/iu;
const saysFlight = (label: string): boolean => /(^|\s)flight(\s|$)/i.test(label);

/** The "C" of Flight C, or null: one or two letters and numbers, which the boards print with the word flight (`flightLabel`). */
function shortOf(label: string): string | null {
  const short = /^(?:flight\s+)?([a-z0-9]{1,2})$/i.exec(label.trim())?.[1];
  return short && /[a-z]/i.test(short) ? short : null;
}

/** The name as a line has to say it: a flight of the draw called just "2" is Flight 2. A name that is not there stays empty. */
const inFull = (label: string): string => (label.trim() ? flightLabel(label, 0) : "");

/**
 * Whether a flight's full name, standing here, NAMES the flight. "Flight C" is a flight wherever it stands. A flight the club
 * named itself may be an ordinary word ("Championship"), so it counts at the start of the name or after a mark that sets it apart
 * ("Best net — Seniors", "Best net (Seniors)"), and "Club Championship" is not the Championship flight's. A name that ends in the
 * word flight counts after a prize's words too ("Best net First flight").
 */
function countsAt(line: string, at: number, full: string): boolean {
  return /^flight\s/i.test(full) || setApartBefore(line, at) || (/\sflight$/i.test(full) && onlyAPrize(line.slice(0, at)));
}

/**
 * The SHORT name standing as a flight's (Golf ruling, 20 Dec 2026): "C — Winner", "C: Winner", "Winner (C)", "C Flight — Winner".
 * Set apart on both sides, so never "C best net", "C) Winner", "A/B — Winner" or "A prize for the youngest"; and never a bare
 * number (`shortOf`), which is a list being counted ("1 — Winner").
 */
function shortNameAt(line: string, short: string): Span | null {
  for (const span of wordsAt(line, short)) {
    const before = line.slice(0, span.at).trimEnd();
    const rest = line.slice(span.at + span.length);
    if (before !== "" && !/[—–:(]$/.test(before) && !before.endsWith(" -")) continue;
    const flight = THEN_FLIGHT.exec(rest);
    if (flight) return { at: span.at, length: span.length + flight[0].length };
    const inBrackets = /^\s*\)/.test(rest) && before.endsWith("(") && before.slice(0, -1).trim() !== "";
    if (inBrackets || /^(\s*[—–:]|\s+-)/.test(rest) || (before !== "" && rest.trim() === "")) return span;
  }
  return null;
}

interface FlightNamed {
  label: string;
  span: Span;
  /** Known by its short name only. */
  short: boolean;
}

/**
 * The flight a line names, and where: a full name first, the longest of them ("Senior Ladies" before "Senior"), then a short one,
 * so "B — Best net (Flight C)" is Flight C's.
 */
function flightNamed(line: string, flights: readonly string[]): FlightNamed | null {
  const known = flights.map((label) => ({ label, full: inFull(label) })).sort((a, b) => b.full.length - a.full.length);
  for (const { label, full } of known) {
    const span = wordsAt(line, full).find((s) => countsAt(line, s.at, full));
    if (span) return { label, span, short: false };
  }
  for (const { label } of known) {
    const short = shortOf(label);
    const span = short ? shortNameAt(line, short) : null;
    if (span) return { label, span, short: true };
  }
  return null;
}

type NamesToTakeOut = Pick<PrizeNames, "flights" | "rounds"> & Partial<PrizeNames>;

/** Where each flight, round and side of the tournament is named in a line. */
const namedIn = (category: string, names: NamesToTakeOut): (Span | undefined)[] => [
  ...names.flights.map((label) => flightNamed(category, [label])?.span),
  ...names.rounds.map((label) => wordsAt(category, label)[0]),
  ...(names.others ?? []).map((label) => wordsAt(category, label).find((s) => setApartBefore(category, s.at))),
];

/**
 * GROSS OR NET, AS THE PRIZE SAYS IT (QA ruling, 20 Dec 2026). The names of the flights, rounds and teams are taken out of the line
 * first, so "Gross division — Best net" is a net prize and "Gross division — Winner" is neither. Both words, or no word, is
 * neither. The one reader of it: the winner list, the gross prizes given first and what the refusal says all ask here.
 */
export function prizeBasis(category: string, names: NamesToTakeOut): "gross" | "net" | null {
  const rest = withoutAll(category, namedIn(category, names));
  const gross = /\bgross\b/i.test(rest);
  if (gross === /\bnett?\b/i.test(rest)) return null;
  return gross ? "gross" : "net";
}

/** What a prize's name says of whose it is. `flights` and `rounds` are the event's own labels, as its boards print them. */
export function prizeLineOf(category: string, flights: readonly string[], rounds: readonly string[]): PrizeLine {
  return {
    flight: flightNamed(category, flights)?.label ?? null,
    round: [...rounds].sort((a, b) => b.trim().length - a.trim().length).find((l) => wordsAt(category, l).length > 0) ?? null,
    basis: prizeBasis(category, { flights, rounds }),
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
  const named = flightNamed(category, flights);
  // A flight known by its letter alone ("B — Winner") is left, as it was before a letter was read as a flight: the words do not say flight.
  if (named?.short) return null;
  const flight = named?.label ?? null;
  const words = named ? without(category, named.span) : category;
  const each: string[] = words.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  if (flight === null && each.includes("flight")) return null;
  const saysNothingElse = each.every((w) => SAYS_FIRST.has(w) || SAYS_NO_MORE.has(w));
  return saysNothingElse && each.some((w) => SAYS_FIRST.has(w)) ? { flight } : null;
}

/**
 * What a line is named for that nothing in the event answers to, in the line's own words: a flight that is not there; a game the order
 * of the field does not decide; or a name the app does not know, with whether it says `some` of the players or a part of the play.
 */
export type NameNotHere = { flight: string } | { game: string } | { name: string; some: boolean };

/** Whether the list puts nobody first. A name that says nothing of who may win, a sponsor's above all, is the whole field's. */
const putsNobodyFirst = (not: NameNotHere): boolean => !("name" in not) || not.some;

/** Never a flight's letters, nor part of a name the app would ask about. */
const ORDINARY_WORD = /^(?:the|a|an|of|for|to|and|in|on|at|by|or|is|no|with|from|per|each|every|any|all|own|prizes?|troph(?:y|ies)|medals?)$/i;

/**
 * THE WORDS THAT SAY A PRIZE IS NOT DECIDED BY THE ORDER OF THE FIELD (QA rulings, 20 Dec 2026), here and nowhere else. They are
 * compared word for word with the capitals, the accents, the apostrophe and its s taken off ("SÉNIORS", "Men’s"), never by their
 * letters: Manning, Menés and Skinner are sponsors. The list is English.
 *
 * FIRST, SOME OF THE PLAYERS: one kind of player, with or without an s.
 */
const ONE_KIND = ["senior", "veteran", "vet", "junior", "youth", "boy", "girl", "gent", "male", "female", "member", "guest", "visitor", "novice", "beginner", "handicapper"];
const ONE_KIND_IN_FULL = ["man", "men", "mens", "woman", "women", "womens", "gentleman", "gentlemen", "lady", "ladies", "mixed"];
/** What a field is parted into, whatever else the name says: "Quillmere Division 2". */
const PARTED_INTO = ["division", "section", "category", "class"];
const SOME_OF_THE_PLAYERS = new Set([...ONE_KIND, ...ONE_KIND.map((w) => `${w}s`), ...ONE_KIND_IN_FULL, ...PARTED_INTO]);
/** "Under 18s", "Over-50s", "U18". Never "over 36 holes". */
const AN_AGE = /(?:^| )(?:(?:under|over) ?\d{1,2}|[uo] ?\d\d)s?(?= |$)(?! (?:hole|round|day|week)s?(?: |$))/;
/** A company may be called a group, so that word needs a number or a letter after it ("Group 4"), or a place or one of these before it. */
const BEFORE_A_GROUP = ["morning", "afternoon", "early", "late", "age", "handicap"];
/** SECOND, A PART OF THE PLAY: a round, week or day by its number, a nine, or a day of the week and nothing more. */
const PART_OF_THE_PLAY = /(?:^| )(?:(?:round|week|day) \d+|(?:front|back) (?:nine|9))(?= |$)|^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/;
/** THIRD, A GAME: these wherever they stand. "Birdies" and "eagles" only as the last word of a name, for "Spread Eagle" is a sponsor. */
const A_GAME = /(?:^|[^\p{L}\p{N}])(skins?|nassau|(?:birdie|eagle)s?[\s-]+pot)(?![\p{L}\p{N}])/iu;
const A_GAME_IF_LAST = /^(?:birdies|eagles)$/i;

/** What a prize may be called after whoever it is for: "Ladies' Trophy". */
const THE_PRIZE = /^(?:prizes?|troph(?:y|ies)|medals?|cups?)$/i;
const isOfThePrize = (word: string): boolean => PRIZE_WORD.test(word) || THE_PRIZE.test(word);

/** The words of a name as the list has them. */
const asListed = (name: string): string[] =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[‘’ʼ]/g, "'")
    .split(/[^\p{L}\p{N}']+/u)
    .map((word) => word.replace(/'s?$/, ""))
    .filter(Boolean);
const isAPart = (word: string | undefined): boolean => word !== undefined && [...PARTED_INTO, "group"].includes(asListed(word)[0]);

function saysSomeOfThePlayers(words: readonly string[]): boolean {
  if (AN_AGE.test(words.join(" "))) return true;
  return words.some((word, i) => {
    if (word !== "group") return SOME_OF_THE_PLAYERS.has(word);
    return /^(?:\d+|[a-z])$/.test(words[i + 1] ?? "") || BEFORE_A_GROUP.includes(words[i - 1]) || A_PLACE.test(words[i - 1] ?? "");
  });
}

/** "Flight" with a letter or a number, as "Flight D", or null: never "Flight of the day", "Flight winners dinner" or "In flight meal". */
function flightSaidIn(category: string): string | null {
  const said = /(?:^|[^\p{L}\p{N}])flight\s+([a-z0-9]{1,2})(?![\p{L}\p{N}])/giu;
  for (let m = said.exec(category); m; m = said.exec(category)) {
    const sure = /^[A-Z0-9]+$/.test(m[1]) || setApartAfter(category.slice(m.index + m[0].length));
    if (sure && !(m[1].length > 1 && ORDINARY_WORD.test(m[1]))) return flightLabel(m[1].toUpperCase(), 0);
  }
  return null;
}

/** "Second flight" in "Second flight — Winner" or "Best net Second flight": a flight by its own words, and the rest a prize's. */
function flightByItsWords(category: string): string | null {
  const parts = category.split(MARKS);
  const at = parts.findIndex((p) => /\S\s+flight(?![\p{L}\p{N}])/iu.test(p));
  if (at < 0 || !parts.every((p, i) => i === at || onlyAPrize(p))) return null;
  const words = wordsOf(parts[at]);
  const flight = words.findIndex((w, i) => i > 0 && /^flight$/i.test(w));
  if (flight < 0 || !onlyAPrize(words.slice(flight + 1).join(" "))) return null;
  let from = 0;
  while (from < flight - 1 && PRIZE_WORD.test(words[from])) from += 1;
  const name = words.slice(from, flight);
  if (name.length === 1 && /^([a-z]|\d{1,2})$/i.test(name[0])) return flightLabel(name[0].toUpperCase(), 0);
  if (name.some((w) => ORDINARY_WORD.test(w) || (PRIZE_WORD.test(w) && !A_PLACE.test(w)))) return null;
  return words.slice(from, flight + 1).join(" ");
}

/** "C" in "C — Winner", as "Flight C": one capital set apart, where the event plays in flights that have none of that name. */
function flightByItsLetter(category: string): string | null {
  const letter = (category.match(/[A-Z]/g) ?? []).find((l) => {
    const span = shortNameAt(category, l);
    return span !== null && category[span.at] === l;
  });
  return letter ? flightLabel(letter, 0) : null;
}

/** Whether a name is made only of words for the whole field, one or more: "Team Stableford", "stroke-play". */
function isTheWholeField(name: string, whole: readonly string[]): boolean {
  const words = (text: string): string[] => text.toLowerCase().split(/[\s-]+/).filter(Boolean);
  const said = words(name);
  const phrases = whole.map(words).filter((p) => p.length > 0);
  const madeFrom = (at: number): boolean => at === said.length || phrases.some((p) => p.every((w, i) => said[at + i] === w) && madeFrom(at + p.length));
  return madeFrom(0);
}

/**
 * The game a line is for, or null. The tournament's own names are taken out first, so a flight called Eagles is no game; and what is
 * left is asked before any flight, round or score is: "Net skins" is not the best net's, nor "Flight A Skins" the best of Flight A's.
 */
function gameIn(category: string, names: PrizeNames): string | null {
  if (looksLikeSkillPrize(category)) return null;
  const itsOwn = [names.tournament, ...names.others, ...names.flights.map(inFull)].map((n) => asAName(category, n));
  const rest = withoutAll(category, [...namedIn(category, names), ...itsOwn]);
  const game = A_GAME.exec(rest)?.[1];
  if (game) return game;
  const last = rest.split(MARKS).map((part) => wordsOf(part).filter((w) => !PRIZE_WORD.test(w)).slice(-1)[0] ?? "");
  return last.find((word) => A_GAME_IF_LAST.test(word)) ?? null;
}

/**
 * The name that says a line is for some of the players or a part of the play, as it was typed, or null. A prize's words may stand on
 * either side of it, and what the prize is called after it ("Best net Seniors", "Ladies' Trophy"). A place, gross or net straight
 * before a division belongs to the name: "Best net Second division" is the Second division's. Only "Best gross Division 2" has said
 * with "best" whose word the gross is.
 */
function partOfTheFieldIn(parts: readonly string[]): string | null {
  const named = parts.filter((p) => !wordsOf(p).every(isOfThePrize));
  if (named.length !== 1) return null;
  const words = wordsOf(named[0]);
  const aScore = (at: number): boolean => /^(?:gross|nett?)$/i.test(words[at]) && !/^(?:best|lowest|low)$/i.test(words[at - 1] ?? "");
  const ofTheName = (at: number): boolean => isAPart(words[at + 1]) && (A_PLACE.test(words[at]) || aScore(at));
  let from = 0;
  while (isOfThePrize(words[from]) && !ofTheName(from)) from += 1;
  let to = words.length;
  while (isOfThePrize(words[to - 1])) to -= 1;
  const name = words.slice(from, to);
  // A name and nothing else says nothing of a prize, so it opens as it always did.
  if (name.length === words.length && parts.every((p) => p === named[0] || p.trim() === "")) return null;
  // The A of "Group A" is its letter, not a word of the club's own sentence.
  const itsLetter = (at: number): boolean => isAPart(words[at - 1]) && /^[a-z]$/i.test(words[at]);
  if (name.some((w, i) => (ORDINARY_WORD.test(w) && !itsLetter(from + i)) || (PRIZE_WORD.test(w) && !ofTheName(from + i)))) return null;
  const listed = asListed(name.join(" "));
  return saysSomeOfThePlayers(listed) || PART_OF_THE_PLAY.test(listed.join(" ")) ? name.join(" ") : null;
}

/**
 * A name no flight, team or round has, in a line that is otherwise only a prize's words, or null: "Seniors" in "Seniors — Winner", and
 * a sponsor's. Whether it is only `some` of the players' is for the list of words to say; without one of them it is the field's.
 */
function unknownNameIn(category: string, names: PrizeNames): { name: string; some: boolean } | null {
  if (looksLikeSkillPrize(category)) return null;
  if ([names.tournament, ...names.others, ...names.flights.map(inFull)].some((n) => asAName(category, n))) return null;
  // "Chapman / Pinehurst" has a mark of its own, so it goes before the line is taken apart.
  const gone = [...names.rounds, ...names.whole.filter((w) => MARKS.test(w))].flatMap((n) => wordsAt(category, n));
  const parts = withoutAll(category, gone).split(MARKS);
  const part = partOfTheFieldIn(parts);
  if (part !== null) return { name: part, some: true };
  const unknown = parts.filter((p) => !onlyPrizeWords(p));
  if (unknown.length !== 1 || !category.split(MARKS).flatMap(wordsOf).some((w) => PRIZE_WORD.test(w))) return null;
  const words = wordsOf(unknown[0]);
  while (PRIZE_WORD.test(words[words.length - 1])) words.pop();
  const name = words.join(" ");
  if (name.length < 3 || /^\d+$/.test(name) || isTheWholeField(name, names.whole)) return null;
  return words.some((w) => PRIZE_WORD.test(w) || ORDINARY_WORD.test(w)) ? null : { name, some: false };
}

/**
 * A NAME THE EVENT DOES NOT HAVE, or null (QA rulings, 20 Dec 2026): "Flight D — Winner" with no Flight D, "Seniors — Winner" with
 * no Seniors, "Quillmere — Winner" for a sponsor. The first two opened on the best of the whole field, who may never have played for
 * them. The sponsor's is the whole field's and still does, with a note that says so.
 *
 * A game is asked first, then a flight, which is missing whatever else the line says. Any other word is asked about only where all the
 * rest is a prize's words and the event knows none of it. IN DOUBT, NULL: the list opens as it always did, with no note.
 */
export function nameNotHere(category: string, names: PrizeNames): NameNotHere | null {
  const game = gameIn(category, names);
  if (game) return { game };
  const known = flightNamed(category, names.flights);
  if (known && !known.short) return null;
  const inWords = flightSaidIn(category);
  if (inWords) return { flight: inWords };
  if (known) return null;
  const flight = flightByItsWords(category) ?? (names.flights.length > 1 && !names.isCup ? flightByItsLetter(category) : null);
  if (flight) return { flight };
  return unknownNameIn(category, names);
}

/**
 * The note beside the winner list of such a line, or null: why nobody is put first, or that the prize is the whole field's. `advise`
 * adds what to do about the name, and only where the name may be wrong: never for a game, nor for a sponsor. It is false where that
 * would be wrong as well: the tournament is completed, so its prizes are locked; or the prize waits for its winner to be confirmed
 * again, and removing it would lose who had it.
 */
export function nameNotHereSaid(category: string, names: PrizeNames, advise: boolean): string | null {
  const not = nameNotHere(category, names);
  if (!not) return null;
  const nobodyFirst = "so nobody is put first. Choose the winner from everyone.";
  if ("game" in not) return `The order of the field does not decide “${not.game}”, ${nobodyFirst}`;
  const what = "flight" in not ? `There is no ${not.flight} in this tournament` : `“${not.name}” is not a flight, team or round in this tournament`;
  if (!putsNobodyFirst(not)) return `${what}, so this prize is offered to the whole field.`;
  const note = `${what}, ${nobodyFirst}`;
  return advise ? `${note} If the name is wrong, remove this prize on Prizes and add it again with the right name.` : note;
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

/** Whether the name itself puts nobody first: a flight that is not there, some of the players, a part of the play or a game. */
const nobodyFirstFor = (category: string, names: PrizeNames | null | undefined): boolean => {
  const not = names ? nameNotHere(category, names) : null;
  return not !== null && putsNobodyFirst(not);
};

/** What a prize's name asks for, among the event's own lists: its flight, its round, and the round's or the event's order on its score. */
function listsFor(category: string, orders: PrizeOrders) {
  const { names } = orders;
  const line = prizeLineOf(category, names?.flights ?? orders.flights.map((f) => f.label), (orders.rounds ?? []).map((r) => r.label));
  const basis = names ? prizeBasis(category, names) : line.basis;
  const round = orders.rounds?.find((r) => r.label === line.round);
  const named = line.flight;
  const flight = named === null ? undefined : orders.flights.find((f) => sameName(f.label, named));
  const scores = round ? round.byScore : orders.byScore;
  return { basis, round, flight, onScore: basis ? (scores?.[basis] ?? null) : null };
}

/**
 * Why the list this prize opens on gives nobody a place, or null. A list by gross never waits: a gross total needs no stroke index.
 * Null as well where the name itself puts nobody first: the note beside the picker says why (`nameNotHereSaid`), and the card is not it.
 */
export function prizeWaitsWords(category: string, orders: PrizeOrders): string | null {
  if (nobodyFirstFor(category, orders.names)) return null;
  const { basis, round, onScore } = listsFor(category, orders);
  const waits = round ? round.waits : orders.waits;
  if (!onScore) return waits?.nobody ?? null;
  return basis === "net" ? (waits?.net ?? null) : null;
}

/** The winner list for one prize: in the order its own name asks for, the whole field in it. */
export function prizeOrder(category: string, orders: PrizeOrders): PrizePerson[] {
  // Nobody is put first for a flight that is not there, some of the players, a part of the play or a game: the best of the field may not be who won it.
  if (nobodyFirstFor(category, orders.names)) return orders.players.map((p) => ({ ...p, place: null })).sort((a, b) => a.name.localeCompare(b.name));
  const { round, flight, onScore } = listsFor(category, orders);
  const ofField = onScore ?? round?.players ?? null;
  if (!flight) return !ofField ? orders.players : round ? thenTheRest(ofField, orders.players) : ofField;
  const ids = new Set(flight.players.map((p) => p.id));
  // With no round and no score named, the flight's own places: its final, or its play-off, is in them.
  return thenTheRest(ofField ? amongTheFlight(ofField, ids) : flight.players, orders.players);
}

/**
 * The same prize after its flight is given another name ("Flight C — Winner" is now "Seniors — Winner"), or null where the line is
 * not that flight's, or where it may not be WRITTEN OVER. `flights` holds every flight's label as it was, `after` as it will be.
 *
 * That is stricter than reading it. Opening a list on the wrong people is put right by looking down it; a line reworded is the club's own
 * words lost. So the name has to be set apart after itself ("Gold — Winner", "Best net (Gold)"), or have only a prize's words after
 * it ("Seniors best net"): "Flight C Gold medal" is left. And the new line has to fit, and to be read back as the same flight's:
 * "Best net Flight C" is left when Flight C is called Seniors, for "Best net Seniors" would be nobody's.
 */
export function prizeLineRenamed(
  category: string,
  flights: readonly string[],
  was: string,
  now: string,
  max: number,
  after: readonly string[] = flights.map((f) => (sameName(f, was) ? now : f)),
): string | null {
  const named = flightNamed(category, flights);
  if (!named || !sameName(named.label, was)) return null;
  const full = inFull(was);
  const called = inFull(now);
  const spans = named.short ? [named.span] : wordsAt(category, full).filter((s) => countsAt(category, s.at, full));
  for (const span of spans) {
    const follows = category.slice(span.at + span.length);
    // "Seniors flight — Winner" is "Masters flight — Winner", and never "Flight C flight — Winner".
    const flight = THEN_FLIGHT.exec(follows)?.[0] ?? "";
    const rest = follows.slice(flight.length);
    if (!setApartAfter(rest) && !onlyAPrize(rest)) continue;
    const renamed = category.slice(0, span.at) + called + (saysFlight(full) || saysFlight(called) ? "" : flight) + rest;
    const readBack = flightNamed(renamed, after)?.label;
    if (renamed.length <= max && readBack !== undefined && sameName(readBack, now)) return renamed;
  }
  return null;
}

/**
 * Whether a line nobody has won is TAKEN OFF with its flight when the flight has gone (Golf, 24 Dec 2026). Stricter than renaming it: a
 * line reworded is still on the list for the club to read, and a line taken off is not. So the flight's name in full, and after it a
 * mark that sets it apart, the word flight, or nothing; or a name that says flight, which can mean nothing else. "Seniors — Winner" goes
 * with the Seniors. "Seniors best net" is left as typed, and so is a flight known by its letter alone ("C — Winner").
 */
export function prizeLineGoesWithFlight(category: string, flights: readonly string[], flight: string): boolean {
  const named = flightNamed(category, flights);
  if (!named || named.short || !sameName(named.label, flight)) return false;
  const full = inFull(flight);
  if (saysFlight(full)) return true;
  return wordsAt(category, full)
    .filter((s) => countsAt(category, s.at, full))
    .some((s) => {
      const follows = category.slice(s.at + s.length);
      return THEN_FLIGHT.test(follows) || setApartAfter(follows);
    });
}

/** Whether a line has its flight's name with nothing after it to set it apart ("Seniors best net"): its new words are shown to the club. */
function hasNoDash(category: string, flights: readonly string[]): boolean {
  const named = flightNamed(category, flights);
  return named !== null && !setApartAfter(category.slice(named.span.at + named.span.length).replace(THEN_FLIGHT, ""));
}

/** A prize as the presses that rename a flight read it. */
export interface PrizeRow {
  id: string;
  category: string;
  winnerId: string | null;
}

/** A prize line that took its flight's new name, and whether somebody has already won it. */
export interface PrizeLineRenamed {
  from: string;
  to: string;
  won: boolean;
  /** Typed with no dash after the name, so its new words are shown to whoever typed it. */
  noDash?: boolean;
}

/** Prizes that had different names before a press and have one after it. */
export interface PrizesMadeEqual {
  name: string;
  count: number;
  won: boolean;
}

/** What one press that renames a flight, or a cup team, does to the prize lines. */
export interface PrizeLinesRenamed {
  lines: ({ id: string } & PrizeLineRenamed)[];
  /** Won by somebody who is in another flight now, so it keeps its name. */
  elsewhere: string[];
  /** Named beside the press and not changed: the app will not write over the club's own words. */
  left: string[];
  equal: PrizesMadeEqual[];
}

/** A line that opens with the flight's short name in the same capitals: "C best net", "A/B — Winner". */
function opensWithShort(category: string, label: string): boolean {
  const short = shortOf(label);
  const line = category.replace(/^\s*\(?\s*/, "");
  return short !== null && line.startsWith(short) && !isWordCharacter(line[short.length]);
}

/** Each name that two prizes or more have once the lines have moved, where they did not all have it before, as the moved line has it. */
function madeEqual(prizes: readonly PrizeRow[], lines: ReadonlyArray<{ id: string; to: string }>): PrizesMadeEqual[] {
  const to = new Map(lines.map((l) => [l.id, l.to]));
  const keys = [...new Set(lines.map((l) => nameKey(l.to)))];
  return keys.flatMap((key) => {
    const its = prizes.filter((p) => nameKey(to.get(p.id) ?? p.category) === key);
    if (its.length < 2 || new Set(its.map((p) => nameKey(p.category))).size < 2) return [];
    const name = lines.find((l) => nameKey(l.to) === key)?.to ?? "";
    return [{ name, count: its.length, won: its.some((p) => p.winnerId !== null) }];
  });
}

/**
 * THE PRIZE LINES WHEN ONE FLIGHT IS RENAMED (QA and Golf rulings, 20 Dec 2026). Every line that names it goes with it or is named
 * beside the press, never neither. A line somebody has won goes too, for it is the same flight with the same players, unless its
 * winner is in ANOTHER flight now. A line that says a flight there is not ("Flight 7 Gold medal") is named as well while nobody has
 * won it: this press is the one moment somebody is thinking of what the flights are called.
 */
export function linesWhenRenamed(
  prizes: readonly PrizeRow[],
  flight: { was: string; now: string; before: readonly string[]; after: readonly string[]; max: number; inAnother: (playerId: string) => boolean },
): PrizeLinesRenamed {
  const { was, now, before, after, max, inAnother } = flight;
  const done: PrizeLinesRenamed = { lines: [], elsewhere: [], left: [], equal: [] };
  for (const { id, category, winnerId } of prizes) {
    const named = flightNamed(category, before);
    if (named && sameName(named.label, was)) {
      const to = prizeLineRenamed(category, before, was, now, max, after);
      if (winnerId !== null && inAnother(winnerId)) done.elsewhere.push(category);
      else if (to === null) done.left.push(category);
      else if (to !== category) done.lines.push({ id, from: category, to, won: winnerId !== null, noDash: hasNoDash(to, after) });
    } else if (!named) {
      const says = winnerId === null ? flightSaidIn(category) : null;
      const noSuchFlight = says !== null && ![...before, ...after].some((l) => sameName(inFull(l), says));
      if (noSuchFlight || opensWithShort(category, was)) done.left.push(category);
    }
  }
  return { ...done, equal: madeEqual(prizes, done.lines) };
}

/**
 * The lines of a flight that goes by another flight's name on the way to changing over. None of them moves: they could not be told
 * from the other flight's a press later, and they are right again when the change is done. One somebody has WON is named.
 */
export function wonLinesOf(prizes: readonly PrizeRow[], was: string, before: readonly string[]): PrizeLinesRenamed {
  const its = prizes.filter((p) => p.winnerId !== null && sameName(flightNamed(p.category, before)?.label ?? "", was));
  return { lines: [], elsewhere: [], left: its.map((p) => p.category), equal: [] };
}

/**
 * What happened to the prize lines when the flights were made again: the lines reworded, the ones somebody has already won, and the
 * ones nobody has won that name a flight in words the app will not write over ("Seniors Gold medal").
 */
export interface PrizeLinesMoved {
  lines: ReadonlyArray<{ id: string; from: string; to: string; noDash?: boolean }>;
  awarded: readonly string[];
  left: readonly string[];
  equal?: readonly PrizesMadeEqual[];
}

/**
 * THE PRIZE LINES WHEN THE FLIGHTS ARE MADE AGAIN. `changes` are the flights that get another name; `shared` the old names that two
 * flights went by, whose lines are nobody's own. A line somebody has won keeps its name whichever it is, and is named.
 * A flight that is `gone`, for its place is not made again, and was called by a word for the `whole` field ("Team") leaves its line to
 * the field: the line keeps its words.
 */
export function linesWhenMadeAgain(
  prizes: readonly PrizeRow[],
  flights: {
    changes: ReadonlyArray<{ was: string; to: string; gone: boolean }>;
    shared: readonly string[];
    before: readonly string[];
    after: readonly string[];
    max: number;
    whole: readonly string[];
  },
): PrizeLinesMoved {
  const { changes, shared, before, after, max, whole } = flights;
  const lines: { id: string; from: string; to: string; noDash?: boolean }[] = [];
  const awarded: string[] = [];
  const left: string[] = [];
  for (const { id, category, winnerId } of prizes) {
    const named = flightNamed(category, before)?.label;
    const change = changes.find((c) => (named === undefined ? opensWithShort(category, c.was) : sameName(c.was, named)));
    if (winnerId !== null) {
      if (change || (named !== undefined && shared.some((s) => sameName(s, named)))) awarded.push(category);
      continue;
    }
    if (!change || (change.gone && isTheWholeField(change.was, whole))) continue;
    const to = prizeLineRenamed(category, before, change.was, change.to, max, after);
    if (to === null) left.push(category);
    else if (to !== category) lines.push({ id, from: category, to, ...(hasNoDash(to, after) ? { noDash: true } : {}) });
  }
  // Only what there is: `noDash` and `equal` are left out where there is nothing to say of them.
  const equal = madeEqual(prizes, lines);
  return { lines, awarded, left, ...(equal.length > 0 ? { equal } : {}) };
}

type Moved = ReadonlyArray<{ from: string; to: string }>;
const PRIZE_LINES = (n: number) => `${n} prize ${n === 1 ? "line" : "lines"}`;
const quoted = (categories: readonly string[]) => categories.map((c) => `“${c}”`).join(", ");
const nowCalled = (lines: Moved) => lines.map((l) => `“${l.from}” is now “${l.to}”`).join(", ");

/** One for each line typed with no dash: its name has changed, and whoever typed it has to see what it reads now. */
const noDashSaid = (lines: Moved) => lines.map((l) => `The prize ${nowCalled([l])}.`);
const noDashRecorded = (lines: Moved) => (lines.length === 0 ? "" : `; typed with no dash: ${nowCalled(lines)}`);

function leftSaid(left: readonly string[]): string {
  if (left.length === 0) return "";
  if (left.length === 1) return `The prize “${left[0]}” was left as typed. Check its name on Prizes.`;
  return `${left.length} prizes were left as typed: ${quoted(left)}. Check their names on Prizes.`;
}
const leftRecorded = (left: readonly string[]) => (left.length === 0 ? "" : `, and ${PRIZE_LINES(left.length)} left as typed: ${quoted(left)}`);

/** Never "remove it" where one of them is won: removing a prize removes its award. */
const equalSaid = (equal: readonly PrizesMadeEqual[], inACup: boolean) =>
  equal.map(({ name, count, won }) => {
    const are = `${count === 2 ? "Two" : count} prizes are now called “${name}”.`;
    if (won) return `${are} Each keeps its own amount and winner.`;
    return `${are} Each keeps its own amount. If one is not for this ${inACup ? "team" : "flight"}, remove it on Prizes and add it again under another name.`;
  });
const equalRecorded = (equal: readonly PrizesMadeEqual[]) => equal.map((e) => `, and ${e.count} prizes now called “${e.name}”`).join("");

/** Said beside the press that made the flights again, or "" when no prize line was touched or left behind. */
export function prizeLinesSaid({ lines, awarded, left, equal = [] }: PrizeLinesMoved): string {
  const moved =
    lines.length === 0 ? "" : lines.length === 1 ? noDashSaid(lines)[0] : `${PRIZE_LINES(lines.length)} now carry the new flight names. Check them on Prizes.`;
  const won =
    awarded.length === 0
      ? ""
      : awarded.length === 1
        ? `The prize “${awarded[0]}” already has a winner, so it keeps its name.`
        : `${PRIZE_LINES(awarded.length)} named after a flight already have a winner, so they keep their names.`;
  const typed = lines.length > 1 ? noDashSaid(lines.filter((l) => l.noDash)) : [];
  return [moved, ...typed, won, leftSaid(left), ...equalSaid(equal, false)].filter(Boolean).join(" ");
}

/** The same for the tournament's record, to stand after what the press did, or "". */
export function prizeLinesRecorded({ lines, awarded, left, equal = [] }: PrizeLinesMoved): string {
  const moved = lines.length === 0 ? "" : `, with ${PRIZE_LINES(lines.length)} reworded`;
  const won = awarded.length === 0 ? "" : `, and ${PRIZE_LINES(awarded.length)} already won left as typed`;
  return moved + noDashRecorded(lines.filter((l) => l.noDash)) + won + leftRecorded(left) + equalRecorded(equal);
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

/**
 * Where prizes somebody has won took the new name with them, or "". The flight and its players are the same, so the words follow it;
 * but a prize already announced has changed its name, and nobody else would say so.
 */
function wonSaid(lines: readonly PrizeLineRenamed[]): string {
  const won = lines.filter((l) => l.won);
  if (won.length === 0) return "";
  if (won.length === 1) return `The prize ${nowCalled(won)}. Its winner and amount have not changed.`;
  return `${won.length} prizes already won have new names: ${nowCalled(won)}. Their winners and amounts have not changed.`;
}

/**
 * Said beside the press that RENAMED a flight, or a cup team, or "". A line nobody has won that was typed with a dash goes without a
 * word: it reads as the app would have written it.
 */
export function prizesRenamedSaid({ lines, elsewhere, left, equal }: PrizeLinesRenamed, inACup: boolean): string {
  const where = inACup ? "the other team" : "another flight";
  const kept =
    elsewhere.length === 0
      ? ""
      : elsewhere.length === 1
        ? `The prize “${elsewhere[0]}” was won by somebody in ${where}, so it keeps its name.`
        : `${elsewhere.length} prizes were won by somebody in ${where}, so they keep their names: ${quoted(elsewhere)}.`;
  const typed = noDashSaid(lines.filter((l) => l.noDash && !l.won));
  return [wonSaid(lines), ...typed, kept, leftSaid(left), ...equalSaid(equal, inACup)].filter(Boolean).join(" ");
}

/** The same for the tournament's record: how many lines went with the flight, and the words of every one that was named. */
export function prizesRenamedRecorded({ lines, elsewhere, left, equal }: PrizeLinesRenamed, inACup: boolean): string {
  const won = lines.filter((l) => l.won);
  const moved = lines.length === 0 ? "" : `, with ${PRIZE_LINES(lines.length)}`;
  const named = won.length === 0 ? "" : ` reworded (already won: ${nowCalled(won)})`;
  const where = inACup ? "by the other team" : "in another flight";
  const kept = elsewhere.length === 0 ? "" : `, and ${elsewhere.length} ${elsewhere.length === 1 ? "prize" : "prizes"} won ${where} left as typed`;
  return moved + named + noDashRecorded(lines.filter((l) => l.noDash && !l.won)) + kept + leftRecorded(left) + equalRecorded(equal);
}

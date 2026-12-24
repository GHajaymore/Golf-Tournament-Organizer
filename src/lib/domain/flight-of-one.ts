import { lonePlayerIn, playersInDraw, type BracketMode, type BracketView } from "./bracket";

/**
 * A FLIGHT THAT HOLDS ONE PLAYER, IN WORDS (the Golf Product Lead's rulings of 24 Dec 2026; the one home of every sentence).
 *
 * The app never MAKES a flight of one (`planFlights`), but a cut made again, players who leave and Two flights by number can
 * leave one. She has no match to play. The app never makes her the winner; the Committee may move her to another flight, record
 * her as the winner of her own, or leave the flight with no winner. The places are `bracketFinishOrderAll`'s, who she is
 * `lonePlayerIn`'s, and both are in `bracket.ts`.
 *
 * No sentence here is the app's own: each is the ruling's, so a screen that needs one asks for it here.
 */

/** "The" goes before a name that ends in "flight" (the Championship flight): none before "Flight B" or a name the club chose. */
const takesThe = (name: string): boolean => /\bflight$/i.test(name) && !/^the\s/i.test(name);

/** A flight's name inside a sentence. */
export function flightInWords(name: string): string {
  const clean = name.trim();
  return takesThe(clean) ? `the ${clean}` : clean;
}

/** The same, at the start of a sentence. */
export function flightInWordsFirst(name: string): string {
  const clean = name.trim();
  return takesThe(clean) ? `The ${clean}` : clean;
}

/** What the committee may do about her: before any result, after one, or where the flights are made by number and nobody is moved. */
export type LoneChoices = "move" | "record" | "one-bracket";
/** Which of them, for the arrangement: the first result fixes who is in which flight, and from then nobody is moved. */
export const loneChoices = (mode: BracketMode, fixed: boolean): LoneChoices => (fixed ? "record" : mode === "split" ? "one-bracket" : "move");

/** The staff's sentence, on the flights panel, on the Bracket and after the close that left her alone. */
export function loneFlightWords(flight: string, player: string, choices: LoneChoices): string {
  const now = `${flightInWordsFirst(flight)} has one player, ${player}, so there is no match to play.`;
  const herWin = `${player} as the winner of ${flightInWords(flight)}`;
  if (choices === "move") return `${now} Move ${player} to another flight, or record ${herWin}.`;
  if (choices === "one-bracket") return `${now} Choose one bracket for everybody, or record ${herWin}.`;
  return `${now} Record ${herWin}, or leave the flight with no winner.`;
}

/** The press, and what it says before it is pressed again. */
export const recordPress = (player: string): string => `Record ${player} as the winner`;
export const recordNote = (flight: string, player: string): string =>
  `${player} wins ${flightInWords(flight)} without a match. The flights cannot be changed after this, unless you take it back.`;

export const takeBackPress = (player: string): string => `Take back ${player}'s win`;
export const takeBackNote = (flight: string): string =>
  `${flightInWordsFirst(flight)} has no winner again. If no other result is in, the flights can be changed.`;

/** The record's lines; the first is the finish report's too, and what the draw says of her from then on. */
export const wonWithoutAMatch = (flight: string, player: string): string => `${player} won ${flightInWords(flight)} without a match.`;
export const winTakenBack = (flight: string, player: string): string => `${player}'s win of ${flightInWords(flight)} without a match was taken back.`;
/** The finish report, for a flight nobody is recorded for. A heading and not a sentence, so its name takes no "the" (24 Dec 2026). */
export const noWinnerRecorded = (flight: string): string => `${flight}: no winner recorded.`;

/** The draw and the printed sheet, where they would otherwise show nothing. */
const loneDrawWords = (flight: string, player: string): string => `${player} is the only player in ${flightInWords(flight)}. No match to play.`;
/** Her own line, and her card. */
export const loneOwnWords = (flight: string): string =>
  `You are the only player in ${flightInWords(flight)}, so you have no match to play. The club will tell you what happens next.`;

/** The same once the Committee has recorded her (Golf, 24 Dec 2026): never "Champion", which would say she beat a flight. */
export const loneWonOwnWords = (flight: string): string => `You won ${flightInWords(flight)} without a match.`;

/** She has left the tournament since: what the staff read on the panel and the draw, and what the players read. */
export const loneHasLeftWords = (flight: string, player: string): string =>
  `${player} was the only player in ${flightInWords(flight)} and has left the tournament. ${flightInWordsFirst(flight)} has no winner.`;
const loneHasLeftForPlayers = (flight: string): string => `No match to play in ${flightInWords(flight)}.`;
export const loneHasLeftRefusal = (flight: string, player: string): string =>
  `${player} has left the tournament, so ${player} cannot be recorded as the winner of ${flightInWords(flight)}.`;

/** A flight whose last player has gone from it. */
export const flightHasGone = (flight: string): string =>
  `${flightInWordsFirst(flight)} has nobody in it any more. Choose another flight, or make the flights again.`;

/** The arrangements whose draws are flights: a plate is not one, and neither is the only bracket. */
export const inFlights = (mode: BracketMode): boolean => mode === "flights" || mode === "split";

/** Whether a knockout's draws hold flights to speak of: one player in the whole of it is in no flight, and has nobody to be moved to. */
export const holdFlights = (draws: ReadonlyArray<{ view: BracketView }>): boolean => draws.reduce((n, d) => n + playersInDraw(d.view), 0) >= 2;

/** What a drawing is told where its draw is a flight: who has left the tournament, and whether the reader is staff. */
export interface FlightDrawn {
  hasLeft: readonly string[];
  staff: boolean;
}

/** The only players of a flight who are no longer in the tournament: one whose entry was deleted is not listed in it at all. */
export function whoHasLeft(draws: ReadonlyArray<{ view: BracketView }>, players: ReadonlyArray<{ id: string; status: string }>): string[] {
  return draws.flatMap(({ view }) => {
    const lone = lonePlayerIn(view);
    return lone && players.find((p) => p.id === lone.playerId)?.status !== "confirmed" ? [lone.playerId] : [];
  });
}

/** A flight of one, as every screen reads it. */
export interface LoneFlight {
  flight: string;
  /** The tie she stands in alone: what her record is filed under. */
  key: string;
  playerId: string;
  player: string;
  /** The Committee has recorded her as the winner. */
  recorded: boolean;
  /** She has left the tournament and the flight has no winner. One recorded before she withdrew has: only a disqualification takes it. */
  left: boolean;
}

/**
 * The flight of one a draw is, or null. The caller asks it only of FLIGHTS (`mode` "flights", or Two flights by number), never of
 * a plate or the only bracket. `hasLeft` is everybody no longer in the tournament.
 */
export function loneFlightIn(draw: { label: string; view: BracketView }, hasLeft: readonly string[]): LoneFlight | null {
  const lone = lonePlayerIn(draw.view);
  if (!lone || !draw.label) return null;
  const { key, playerId, name, recorded } = lone;
  const left = hasLeft.includes(playerId) && (!recorded || !!draw.view.titleVacant);
  return { flight: draw.label, key, playerId, player: name, recorded, left };
}

/** What a flight's draw says in place of its ties, in the words for whoever is reading; "" where it has ties to draw. */
export function emptyFlightWords(draw: { label: string; view: BracketView }, reader: FlightDrawn): string {
  const lone = loneFlightIn(draw, reader.hasLeft);
  if (!lone) return "";
  if (!lone.left) return (lone.recorded ? wonWithoutAMatch : loneDrawWords)(lone.flight, lone.player);
  return reader.staff ? loneHasLeftWords(lone.flight, lone.player) : loneHasLeftForPlayers(lone.flight);
}

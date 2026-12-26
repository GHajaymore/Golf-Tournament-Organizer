import { isStroke } from "./score-payload";
import { joiningWords, namesAHole, notAScore, onTheHole, readScoreToken, stopOf, transcriptTokens, wordsAsHeard, type SpokenStop } from "./spoken-figures";

/**
 * The two quick ways a player gets numbers onto a card without tapping every
 * hole: TYPING the whole card in one line, and SAYING one hole's scores for
 * the group. Pure, so every reading is tested without a phone or a microphone.
 *
 * Neither saves anything. Each returns the numbers it read and the caller
 * puts them on the card the same way a tap would — through the card's own
 * offline queue — so there is exactly one path by which a score is written.
 *
 * `parseTypedCard` WAS HERE AND IS DELETED, because nothing reached it any
 * more and `domain-is-reachable` said so in its own words: "written and
 * reachable from nothing — finish it, call it, or delete it."
 *
 * It read a whole card out of one line — "4 5 3 4 …" — for a text box on the
 * player's full card. That box existed because `ScorecardTable`'s score cells
 * did not advance, so typing a round meant tapping eighteen of them. They
 * advance now, which makes the card itself the place to type and left this
 * parsing a notation nobody was offered.
 *
 * Its one durable idea is kept where the live rule is, in `expandDigitRuns`:
 * a run of figures is split per hole, and an AMBIGUOUS run is refused rather
 * than repaired, because "a card is not the place to guess" and a wrong guess
 * shifts every score after it.
 */

export interface SpokenPlayer {
  id: string;
  /** The name as the card shows it. The first word is what people say. */
  name: string;
  /** True for the person holding the phone — answers to "me" and "I". */
  isMe?: boolean;
}

/**
 * One hole's scores for the group, said out loud.
 *
 * Two ways people actually say it, and both work:
 *
 *   - IN ORDER: "four five three four" — one score per player, in the order
 *     the card lists them;
 *   - BY NAME: "Marcus five, me four, Síle par" — a first name (or "me")
 *     followed by that player's score. Names may come in any order and any
 *     subset.
 *
 * Mixed is fine: a named score goes to that player, an unnamed one to the
 * next player in card order who has not had one yet.
 *
 * NAMES RESOLVE AGAINST THE PLAYERS PASSED IN AND NOTHING WIDER — the rule
 * `domain/attest.ts` states for exactly this path: dictation is free text
 * straight into a score, and a name matched against the whole field would let
 * anyone write anyone's card.
 *
 * IN A GROUP IT STOPS AT THE FIRST WORD IT CANNOT READ (26 Dec 2026), as the
 * whole-card reader does. The word was passed over: "four to three" (four, two,
 * three) gave the third player's 3 to the second, and "Tom three", for somebody
 * not in this group, gave Tom's 3 to the next player here. Two players of the
 * name said stop it too: the 5 of "Sam five" went to the first of them. One
 * player's card has no next player, so there a word that is no score is still
 * passed over. A hole named, and a number that is no score, stop both.
 *
 * "SEVEN, PICKED UP" IS NOT A 7 (Golf Product Lead, 26 Dec 2026). It is how a golfer says it, and picked up and holed in 7 are two
 * answers. On one player's hole nothing goes in; where everybody in a group has a score by then, the scores stay and it is said.
 *
 * Returns only what was heard. A player nobody mentioned is absent, not null,
 * so a partial dictation never blanks a score already on the card.
 */
export function parseHoleTranscript(
  transcript: string,
  players: readonly SpokenPlayer[],
  par: number,
  /** The course's own number of the hole, for "five on the 7th". */
  hole = 0,
): Record<string, number> {
  return readTheHole(transcript, players, par, hole).scores;
}

/** Where the reader above stopped, for `holeStoppedWords`: null where it read everything, or had a score for everybody and nobody picked up. */
export function holeStop(transcript: string, players: readonly SpokenPlayer[], par: number, hole: number): SpokenStop | null {
  return readTheHole(transcript, players, par, hole).stop;
}

function readTheHole(
  transcript: string,
  players: readonly SpokenPlayer[],
  par: number,
  hole: number,
): { scores: Record<string, number>; stop: SpokenStop | null } {
  const heard = wordsAsHeard(transcript);
  const tokens = transcriptTokens(transcript);
  const out: Record<string, number> = {};
  const alone = players.length === 1;

  const byFirstName = new Map<string, SpokenPlayer | null>();
  for (const p of players) {
    const first = firstWord(p.name);
    // Two players with the same first name cannot be told apart by it; saying
    // it then names nobody rather than guessing between them.
    if (first) byFirstName.set(first, byFirstName.has(first) ? null : p);
  }
  const me = players.find((p) => p.isMe)?.id;

  let target: string | null = null;
  let j = 0;
  /** Where the reading stood just after a score. */
  let scored = -1;
  /** The rest of the name just said: "Marcus Webb five" is one person. */
  let surname: string[] = [];
  while (j < tokens.length) {
    const t = tokens[j];
    if (surname.includes(t)) {
      j += 1;
      continue;
    }
    surname = [];
    if (scored === j && onTheHole(tokens, j, hole)) {
      j += 3;
      continue;
    }
    if ((t === "me" || t === "i" || t === "myself") && me) {
      target = me;
      j += 1;
      continue;
    }
    const named = byFirstName.get(t);
    if (named) {
      target = named.id;
      surname = transcriptTokens(named.name).slice(1);
      j += 1;
      continue;
    }
    const no = notAScore(tokens, j);
    const read = no ? null : readScoreToken(tokens, j, par);
    // Two figures run together are two players' ("45"), and whose is whose is not known.
    if (read && (alone || (isStroke(read.value) && read.value <= 12))) {
      const who = target ?? players.find((p) => out[p.id] === undefined)?.id ?? null;
      if (who && isStroke(read.value)) out[who] = read.value;
      target = null;
      scored = j = read.next;
      continue;
    }
    const joins = no ? 0 : joiningWords(tokens, j);
    const twins = named === null;
    if (no || twins || namesAHole(tokens, j) || (joins === 0 && !alone)) {
      // Nothing after it is anybody's. It is read on for two things: a hole named anywhere means nothing of the sentence goes in,
      // and "picked up" is somebody's hole that no score here answers.
      const at = tokens.findIndex((_, k) => k >= j && namesAHole(tokens, k));
      if (at >= 0) return { scores: {}, stop: { at: heard[at], why: "hole-named" } };
      const up = tokens.findIndex((_, k) => k >= j && notAScore(tokens, k)?.why === "picked-up");
      const pickedUp = up >= 0 ? stopOf(notAScore(tokens, up), heard, tokens, up) : null;
      if (alone && pickedUp) return { scores: {}, stop: pickedUp };
      if (players.some((p) => out[p.id] === undefined)) return { scores: out, stop: stopOf(twins ? { words: 1, why: "two-of-that-name" } : no, heard, tokens, j) };
      return { scores: out, stop: pickedUp && { ...pickedUp, why: "picked-up-last" } };
    }
    j += joins || 1;
  }
  return { scores: out, stop: null };
}

/** Lower-cased first word of a name, accents kept — "Síle" is said "Síle". */
function firstWord(name: string): string {
  // A name in two parts is said as two words ("Sang-woo"), and the reader hears a hyphen as a space.
  return name.trim().split(/[\s-]+/)[0]?.toLowerCase().replace(/[.,]/g, "") ?? "";
}

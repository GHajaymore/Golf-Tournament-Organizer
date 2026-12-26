import { isStroke } from "./score-payload";
import { joiningWords, readScoreToken, stoppedAtWords, transcriptTokens, unreadAt } from "./stroke";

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
 * not in this group, gave Tom's 3 to the next player here. One player's card has
 * no next player, so there a word that is no score is still passed over.
 *
 * Returns only what was heard. A player nobody mentioned is absent, not null,
 * so a partial dictation never blanks a score already on the card.
 */
export function parseHoleTranscript(
  transcript: string,
  players: readonly SpokenPlayer[],
  par: number,
): Record<string, number> {
  return readTheHole(transcript, players, par).scores;
}

/** Where the reader above stopped, for the scorer: "" where it read everything, or had a score for everybody by then. */
export function holeStoppedWords(transcript: string, players: readonly SpokenPlayer[], par: number): string {
  return stoppedAtWords(transcript, readTheHole(transcript, players, par).stoppedAt);
}

function readTheHole(
  transcript: string,
  players: readonly SpokenPlayer[],
  par: number,
): { scores: Record<string, number>; stoppedAt: string } {
  const tokens = transcriptTokens(transcript);
  const out: Record<string, number> = {};

  const byFirstName = new Map<string, string>();
  for (const p of players) {
    const first = firstWord(p.name);
    // Two players with the same first name cannot be told apart by it; saying
    // it then names nobody rather than guessing between them.
    if (first) byFirstName.set(first, byFirstName.has(first) ? "" : p.id);
  }
  const me = players.find((p) => p.isMe)?.id;

  let target: string | null = null;
  let j = 0;
  /** The rest of the name just said: "Marcus Webb five" is one person. */
  let surname: string[] = [];
  while (j < tokens.length) {
    const t = tokens[j];
    if (surname.includes(t)) {
      j += 1;
      continue;
    }
    surname = [];
    if ((t === "me" || t === "i" || t === "myself") && me) {
      target = me;
      j += 1;
      continue;
    }
    const named = byFirstName.get(t);
    if (named !== undefined) {
      target = named || null;
      surname = transcriptTokens(players.find((p) => p.id === named)?.name ?? "").slice(1);
      j += 1;
      continue;
    }
    const read = readScoreToken(tokens, j, par);
    if (read && (isStroke(read.value) || players.length === 1)) {
      const who = target ?? players.find((p) => out[p.id] === undefined)?.id ?? null;
      if (who && isStroke(read.value)) out[who] = read.value;
      target = null;
      j = read.next;
      continue;
    }
    const joins = joiningWords(tokens, j);
    if (joins === 0 && players.length > 1) {
      return { scores: out, stoppedAt: players.every((p) => out[p.id] !== undefined) ? "" : unreadAt(tokens, j) };
    }
    j += joins || 1;
  }
  return { scores: out, stoppedAt: "" };
}

/** Lower-cased first word of a name, accents kept — "Síle" is said "Síle". */
function firstWord(name: string): string {
  // A name in two parts is said as two words ("Sang-woo"), and the reader hears a hyphen as a space.
  return name.trim().split(/[\s-]+/)[0]?.toLowerCase().replace(/[.,]/g, "") ?? "";
}

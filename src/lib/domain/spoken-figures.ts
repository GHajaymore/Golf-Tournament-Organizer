import { holeNumber } from "./hole-number";

/**
 * THE READER OF SPOKEN SCORES (out of `stroke.ts`, 26 Dec 2026), in a file of its own for the screens that have a microphone: a page
 * that only prints a stroke card loads `stroke.ts` too, and carried all of this with it.
 */

/** Each word at its own number. */
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** Each word at its score against par, three places on: an albatross is three under and first, a triple bogey three over and last. */
const AGAINST_PAR = ["albatross", "eagle", "birdie", "par", "bogey", "double", "triple"];

/** Why a spoken reading stopped. `at`: the words as the microphone wrote them. `why` "word": one it does not know, which may be a score misheard. */
export type SpokenStop = { at: string; why: "word" | "picked-up" | "picked-up-last" | "no-score" | "hole-named" | "two-of-that-name" };

/** What is said at one place and is no score, by how many words of it. */
export type NoScore = { words: number; why: SpokenStop["why"] };

/**
 * Parse a spoken sequence of hole scores — digits, number words ("four"),
 * or par/birdie/eagle/bogey/double/triple relative to each hole's par — into
 * gross strokes, starting at `startIndex` and advancing one hole per
 * recognized token. IT STOPS AT THE FIRST WORD IT CANNOT READ (26 Dec 2026):
 * see `readACard`. What came before is on its own hole and stays.
 * `firstHole`: the course's own number of the first, for "on the 11th".
 */
export function parseStrokesTranscript(transcript: string, pars: number[], startIndex: number, firstHole = 1): number[] {
  return readACard(transcript, pars, startIndex, firstHole).figures;
}

/** Where the reader above stopped, for `cardStoppedWords`: null where it read everything, or where there was no score to be heard in it. */
export function strokesStop(transcript: string, pars: number[], startIndex: number, firstHole: number): SpokenStop | null {
  return readACard(transcript, pars, startIndex, firstHole).stop;
}

/** Stopped at word `j`, said back as it was heard. A word that is no score, with no score anywhere in the sentence, is a sentence that held none. */
export function stopOf(no: NoScore | null, heard: readonly string[], words: readonly string[], j: number): SpokenStop | null {
  if (no) return { at: heard.slice(j, j + no.words).join(" "), why: no.why };
  return words.some((_, k) => readScoreToken(words, k, 4)) ? { at: heard[j], why: "word" } : null;
}

/**
 * THE WORDS PASSED OVER, AND THERE ARE NO OTHERS (Golf Product Lead, 26 Dec 2026): "and", "then", "had", "got" and "made a", each with
 * or without "I". "To", "too", "for", "on" and "a" by themselves are not here, for a microphone writes them for two, four, one and eight.
 */
const JOINING = /^(?:and|then|(?:i )?(?:(?:had|got)(?: an?)?|made an?))(?= |$)/;
/** How many words of a join are said at `j`; 0 where the word there is not one. */
export function joiningWords(words: readonly string[], j: number): number {
  const said = JOINING.exec(words.slice(j, j + 3).join(" "));
  return said ? said[0].split(" ").length : 0;
}

const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth".split(" ");
/** The hole a word names, 1st to 18th in figures or words; 0 for any other. */
const holeNamedBy = (word: string): number => {
  const inFigures = /^(\d+)(?:st|nd|rd|th)$/.exec(word);
  const hole = inFigures ? Number(inFigures[1]) : ORDINALS.indexOf(word) + 1;
  return hole <= 18 ? hole : 0;
};
/** "On the 7th", straight after the score that went on the 7th, says nothing new. */
export const onTheHole = (words: readonly string[], j: number, hole: number): boolean => words[j] === "on" && words[j + 1] === "the" && holeNamedBy(words[j + 2]) === hole;
const holeInOne = (words: readonly string[], j: number): boolean => words[j] === "hole" && words[j + 1] === "in" && /^(?:1|one)$/.test(words[j + 2]);
/** The microphone takes scores, never a hole: "five six on the 8th" from the 2nd is somebody counting from elsewhere. "Hole in one" is a score. */
export const namesAHole = (words: readonly string[], j: number): boolean => (/^holes?$/.test(words[j]) && !holeInOne(words, j)) || holeNamedBy(words[j]) > 0;

const NUMBER = `(?:\\d+|${NUMBER_WORDS.join("|")})`;
const NOT_A_SCORE = new RegExp(`^(?:(?:pick|picked) up|double eagle|(?:plus|minus) ${NUMBER}|[+-]\\d+|${NUMBER} (?:over|under|up|down|putts?))(?= |$)`);
/**
 * WHAT HAS A NUMBER IN IT AND IS NO SCORE: "one over" may be the hole or the round so far, "two putts" is neither, "double eagle" is an
 * albatross to some and two scores to others. The reading stops before it, in every reader.
 */
export function notAScore(words: readonly string[], j: number): NoScore | null {
  const said = NOT_A_SCORE.exec(words.slice(j, j + 2).join(" "));
  if (said) return { words: said[0].split(" ").length, why: said[0].startsWith("pick") ? "picked-up" : "no-score" };
  return words[j] !== undefined && expandDigitRuns([words[j]]).length === 0 ? { words: 1, why: "no-score" } : null;
}

/**
 * AN UNREAD WORD MAY BE A SCORE, so nothing after it can be put on a hole. It used to be passed over: "five to six" (five, two, six)
 * put the 6 on the hole the "to" was said for, and every later score one hole early, on a card somebody certifies. A hole named that is
 * not the one just scored puts nothing in, for then the scores before it are on the wrong holes too.
 */
function readACard(transcript: string, pars: number[], startIndex: number, firstHole: number): { figures: number[]; stop: SpokenStop | null } {
  const heard = wordsAsHeard(transcript);
  const words = transcriptTokens(transcript);
  const figures: number[] = [];
  let stop: SpokenStop | null = null;
  /** Where the reading stood just after a score. */
  let scored = -1;
  let j = 0;
  while (j < words.length) {
    const hole = startIndex + figures.length;
    if (scored === j && onTheHole(words, j, holeNumber(hole - 1, firstHole))) {
      j += 3;
      continue;
    }
    if (namesAHole(words, j)) return { figures: [], stop: { at: heard[j], why: "hole-named" } };
    // Read on, after a stop or past the last hole, only for a hole named: figures there are nobody's.
    if (stop || hole >= pars.length) {
      j += 1;
      continue;
    }
    const no = notAScore(words, j);
    const run = no ? [] : expandDigitRuns([words[j]]);
    // On a hole with no par, "bogey" is no number: a par of 4 is never made up for it.
    const read = no ? null : readScoreToken(words, j, pars[hole] || NaN);
    const joins = no ? 0 : joiningWords(words, j);
    if (run.length > 1) {
      figures.push(...run.slice(0, pars.length - hole).map(Number));
      scored = j += 1;
    } else if (read && read.value >= 1) {
      // Under 1 is no score: "zero", or an albatross heard on a par 3.
      figures.push(read.value);
      scored = j = read.next;
    } else if (joins > 0) j += joins;
    else {
      stop = stopOf(no, heard, words, j);
      // Nothing after it is read, whether or not it is said.
      if (!stop) return { figures, stop };
      j += 1;
    }
  }
  return { figures, stop };
}

/**
 * "4536" IS FOUR HOLES, NOT A SCORE OF FOUR THOUSAND.
 *
 * Speech recognition returns digits the way they were said. Read a card at
 * speed — "four five three six" — and the recogniser hands back the single
 * token `4536`, which `readScoreToken` matched with `/^\d+$/` and turned into
 * ONE hole scored 4536. A player reading their card straight off got one
 * absurd number and seventeen empty holes.
 *
 * Reported from the player app on 2026-09-21: dictation has to advance a hole
 * per figure the way typing "4 5 3 6" already does.
 *
 * TEN, ELEVEN AND TWELVE SURVIVE WHOLE, which is the only interesting part.
 * They are real scores on a hole — `NUMBER_WORDS` goes up to twelve for that
 * reason — so splitting them would turn a 10 into a 1 and a 0, and 0 is not a
 * score at all. Everything longer, or any other pair, is a run of single-figure
 * holes.
 *
 * A 13 or worse is not read at all (26 Dec 2026): it was two holes, and "4 13 5"
 * then put the 5 a hole late on a player's own card, which saves as it fills.
 *
 * Only the whole-card reader uses this. The one-hole, whole-group dictation in
 * `score-entry-input.ts` shares `readScoreToken` but not this: there a pair of
 * figures is two PLAYERS on one hole, and splitting would be right for the
 * wrong reason.
 */
export function expandDigitRuns(tokens: readonly string[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    if (/^\d{2,}$/.test(t) && !["10", "11", "12"].includes(t)) {
      /**
       * A RUN CONTAINING A ZERO, OR A ONE, IS DROPPED WHOLE, not silently
       * repaired: "13" is a 13 as likely as a 1 and a 3.
       *
       * 0 is not a score, so "405" is not four, nothing, five — it is a run
       * this cannot read. A first version pushed the 4 and the 5 and skipped
       * the 0, which guesses, and a wrong guess here does not lose one hole:
       * every score after it moves up one.
       *
       * That rule is `parseTypedCard`'s, in its own words — "'4510' could be
       * 4,5,10 or 4,5,1,0; a card is not the place to guess" — and it is the
       * house rule rather than a new one. The readers stop where the run was
       * said (`notAScore`), so no score after it is put on a hole.
       */
      if (/[01]/.test(t)) continue;
      for (const d of t) out.push(d);
      continue;
    }
    out.push(t);
  }
  return out;
}

/** A spoken transcript as the words it is said back in. A hyphen joins two words ("double-bogey"); before a figure, on its own, it is a minus. */
export function wordsAsHeard(transcript: string): string[] {
  return transcript.replace(/([^\s,.])-/g, "$1 ").replace(/-(?!\d)/g, " ").split(/[\s,.]+/).filter(Boolean);
}

/** The same in lower case, as the readers walk it. */
export function transcriptTokens(transcript: string): string[] {
  return wordsAsHeard(transcript).map((word) => word.toLowerCase());
}

/**
 * One score read off the words at `j`, or null when they are not a score.
 *
 * The single reading of "double bogey", "par", "four", "5" — shared by the
 * whole-card dictation above and the one-hole, whole-group dictation in
 * `score-entry-input.ts`, so the two cannot come to disagree about what a
 * word means. `next` is where reading resumes: two words for "double bogey".
 */
export function readScoreToken(tokens: readonly string[], j: number, par: number): { value: number; next: number } | null {
  const t = tokens[j];
  const against = AGAINST_PAR.indexOf(t);
  if (against >= 0) return { value: par + against - 3, next: against > 4 && tokens[j + 1] === "bogey" ? j + 2 : j + 1 };
  if (holeInOne(tokens, j)) return { value: 1, next: j + 3 };
  const value = /^\d+$/.test(t) ? Number(t) : NUMBER_WORDS.indexOf(t);
  return value < 0 ? null : { value, next: j + 1 };
}

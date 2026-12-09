/**
 * ONE MATCHING RULE FOR BOTH HELP SEARCHES (row 11, 9 Dec 2026).
 *
 * A golfer types a question the way they speak. The player's Help used to need EVERY typed word, so "how do I
 * withdraw scores" found nothing while "how do i withdraw" found the topic; the organizer's guide ranks another way.
 * This is the one rule both will read (the wiring is a later row; neither search calls it yet):
 *
 *  - words that carry no topic ("how", "do", "I", "the", "my", "is", "where" ...) are ignored;
 *  - a topic that holds ANY meaningful word is a result, ranked by the words it holds: a rarer word weighs more, a
 *    word in the topic's question weighs double, the whole phrase together weighs more again, and a topic holding
 *    every word comes first;
 *  - a hit found only through another way of saying it (a synonym row) ranks below one found on the query's own words,
 *    unless the row is `equalRank` (the pairs a search already treated as one);
 *  - a query of nothing but filler words, or under two characters, returns nothing, and so does one no topic holds.
 *
 * A word matches where a word of the text STARTS with it: "draw" is not found inside "withdrawals".
 */

/** What is searched in one topic: the question a person would ask, and everything else it says. */
export interface HelpMatchText {
  question: string;
  body: string;
}

/** One way of saying a thing: what is typed, and what is also searched for. Same shape as `SynonymRow`. */
export interface HelpSaid {
  readonly said: string;
  readonly means: string;
  readonly equalRank?: boolean;
}

/** Words that say nothing about WHICH topic is meant. Never "no", "not", "play" or "score": those are golf. */
export const HELP_FILLER_WORDS: ReadonlySet<string> = new Set([
  "how", "do", "does", "did", "i", "we", "you", "me", "my", "our", "your", "the", "a", "an", "is", "are", "was", "were",
  "be", "am", "where", "what", "when", "why", "who", "which", "can", "could", "should", "would", "will", "to", "of", "for",
  "in", "on", "at", "it", "its", "this", "that", "there", "and", "or", "get", "got", "have", "has", "about", "with", "if",
  "please", "tell", "show", "find",
]);

/** The words of a phrase, lower case, split on anything that is not a letter or digit, one-letter scraps dropped. */
function wordsOf(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1);
}

function meaningful(words: string[]): string[] {
  return [...new Set(words.filter((w) => !HELP_FILLER_WORDS.has(w)))];
}

function startsAWord(hay: string, w: string): boolean {
  return new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(hay);
}

/** The query as typed, then with each known phrase swapped for what it means. The first is always the query itself. */
function variantsOf(query: string, said: readonly HelpSaid[]): { text: string; own: boolean }[] {
  const q = wordsOf(query).join(" ");
  const out = [{ text: q, own: true }];
  for (const row of said) {
    const a = wordsOf(row.said).join(" ");
    if (a && ` ${q} `.includes(` ${a} `)) {
      const swapped = ` ${q} `.replace(` ${a} `, ` ${wordsOf(row.means).join(" ")} `).trim();
      if (!out.some((v) => v.text === swapped)) out.push({ text: swapped, own: row.equalRank === true });
    }
  }
  return out;
}

/**
 * The topics worth showing for a typed question, best first. `said` is the table of other ways of saying a thing
 * (`guide-synonyms.ts`, the player Help's own pairs); pass `[]` for none. It is REQUIRED so a caller decides.
 */
export function matchHelp<T>(
  topics: readonly T[],
  query: string,
  read: (topic: T) => HelpMatchText,
  said: readonly HelpSaid[],
): T[] {
  if (query.replace(/\s+/g, "").length < 2) return [];
  const variants = variantsOf(query, said)
    .map((v) => ({ ...v, words: meaningful(v.text.split(" ")) }))
    .filter((v) => v.words.length > 0);
  if (variants.length === 0) return [];

  const texts = topics.map((t) => {
    const r = read(t);
    return { question: r.question.toLowerCase(), all: `${r.question} ${r.body}`.toLowerCase() };
  });
  // A word held by few topics says more about which one is meant than a word held by most.
  const weight = (w: string) => {
    const held = texts.filter((x) => startsAWord(x.all, w)).length;
    return held === 0 ? 0 : Math.log(1 + texts.length / held);
  };

  const scored = texts.map((x, i) => {
    let best = { score: 0, whole: false, own: true };
    for (const v of variants) {
      let score = 0;
      let held = 0;
      for (const w of v.words) {
        if (!startsAWord(x.all, w)) continue;
        held += 1;
        score += weight(w) * (startsAWord(x.question, w) ? 2 : 1);
      }
      if (held === 0) continue;
      const phrase = v.words.length > 1 && startsAWord(x.all, v.words.join(" "));
      if (phrase) score *= 1.5;
      const whole = held === v.words.length;
      // A hit through a synonym row ranks below the same hit on the query's own words.
      const adjusted = v.own ? score : score * 0.8;
      if (whole && !best.whole ? true : whole === best.whole && adjusted > best.score) {
        best = { score: adjusted, whole, own: v.own };
      }
    }
    return { i, ...best };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => Number(b.whole) - Number(a.whole) || b.score - a.score || a.i - b.i)
    .map((s) => topics[s.i]);
}

/**
 * THE WORDS OF A PAGE DRAWN IN A TEST, tags aside. React writes every "<" and ">" of a text or an attribute as "&lt;" and
 * "&gt;", so a tag ends at the first ">" after its "<". Walked and not matched: a pattern that takes tags out of a string is
 * what the code scan refuses, and a check that is always red hides the next real one.
 */
export function drawnWords(html: string): string {
  const [before, ...tags] = html.split("<");
  return before + tags.map((t) => t.slice(t.indexOf(">") + 1)).join("");
}

/**
 * REACT'S COMMENT THAT BEGINS AT `at`, walked to its "-->" as the words below are: what it holds, and where the page goes on. Null: no
 * comment begins there, or it never ends. For a reader that keeps the comments (`pressable.ts`), so that none matches one by a pattern.
 */
export function commentAt(html: string, at: number): { holds: string; ends: number } | null {
  if (!html.startsWith("<!--", at)) return null;
  const end = html.indexOf("-->", at + 4);
  return end < 0 ? null : { holds: html.slice(at + 4, end), ends: end + 3 };
}

/** The five characters React writes another way, in a text and in an attribute. */
const WRITTEN: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'" };

/**
 * THE SAME PAGE AS A PERSON READS IT: a space where a tag stood, so that two words in two boxes stay two words; nothing where React's
 * own comment stood, which parts one sentence and not two; the five characters read back; a run of spaces read as one.
 *
 * Walked from one "<" to its end, a comment to its "-->" and a tag to its ">", so nothing is left of either for a second look to find.
 * The characters are read back once, after the tags have gone and all in one pass: "&amp;lt;" is the text "&lt;", never a "<".
 * A tag that never ends is no page React drew, and is thrown: leaving out the rest would pass every "does not say" after it.
 */
export function wordsOnThePage(html: string): string {
  let words = "";
  let at = 0;
  for (let open = html.indexOf("<"); open >= 0; open = html.indexOf("<", at)) {
    const comment = html.startsWith("<!--", open);
    const last = comment ? "-->" : ">";
    const end = html.indexOf(last, open + (comment ? 4 : 1));
    if (end < 0) throw new Error(`a tag that never ends: ${html.slice(open, open + 40)}`);
    words += html.slice(at, open) + (comment ? "" : " ");
    at = end + last.length;
  }
  words += html.slice(at);
  return words.replace(/&(amp|lt|gt|quot|#x27);/g, (_, name: string) => WRITTEN[name]).replace(/\s+/g, " ");
}

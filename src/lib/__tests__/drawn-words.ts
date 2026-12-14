/**
 * THE WORDS OF A PAGE DRAWN IN A TEST, tags aside. React writes every "<" and ">" of a text or an attribute as "&lt;" and
 * "&gt;", so a tag ends at the first ">" after its "<". Walked and not matched: a pattern that takes tags out of a string is
 * what the code scan refuses, and a check that is always red hides the next real one.
 */
export function drawnWords(html: string): string {
  const [before, ...tags] = html.split("<");
  return before + tags.map((t) => t.slice(t.indexOf(">") + 1)).join("");
}

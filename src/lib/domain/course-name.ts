/**
 * WHAT A COURSE IS CALLED, WITH THE NOISE TAKEN OUT: the one reader of whether two names are one course. Its own file because a
 * scorecard's heading asks it on a phone, and `venue.ts` is the tees, the ratings and the matching a phone has no use for.
 */

/** Course-name noise: the suffixes every club name carries, and punctuation. */
const SUFFIXES: Array<[RegExp, string]> = [
  [/\bcountry club\b/g, "cc"],
  [/\bgolf (?:and|&) country club\b/g, "cc"],
  [/\bgolf club\b/g, "gc"],
  [/\bgolf course\b/g, "gc"],
  [/\bgolf links\b/g, "gc"],
  [/\bgolf centre\b/g, "gc"],
  [/\bgolf center\b/g, "gc"],
  [/\bg\.?c\.?\b/g, "gc"],
  [/\bc\.?c\.?\b/g, "cc"],
];

/** Words that carry no identity — dropped so "The Links at X" matches "X". */
const STOPWORDS = new Set(["the", "at", "of", "on", "a", "an", "club", "course", "links"]);

export function normalizeCourseName(raw: string): string {
  let s = raw.toLowerCase().trim();
  // Punctuation first, so "St. Andrew's" and "St Andrews" converge.
  s = s.replace(/[.'`’]/g, "").replace(/[^a-z0-9&\s]/g, " ");
  for (const [re, to] of SUFFIXES) s = s.replace(re, to);
  const words = s.split(/\s+/).filter((w) => w && !STOPWORDS.has(w));
  return words.join(" ").trim();
}

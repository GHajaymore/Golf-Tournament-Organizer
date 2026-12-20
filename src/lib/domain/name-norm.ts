/**
 * A NAME AS IT IS COMPARED: no accents, capitals or extra spaces. Find a player (`find-a-player.ts`) and the member import
 * (`who-is-who.ts`) both ask here, so a name found by one is the same name to the other. Never for a name that is shown.
 *
 * Only the accents of the Latin, Greek and Cyrillic alphabets (U+0300 to U+036F) are dropped. A Hindi vowel sign or a
 * Japanese voiced mark makes another letter, so dropping those made one name of two people's.
 */
export function norm(s: string): string {
  return s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

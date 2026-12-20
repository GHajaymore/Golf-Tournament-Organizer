/**
 * A NAME AS IT IS COMPARED: no accents, capitals or extra spaces. Find a player (`find-a-player.ts`) and the member import
 * (`who-is-who.ts`) both ask here, so a name found by one is the same name to the other. Never for a name that is shown.
 */
export function norm(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

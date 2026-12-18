/**
 * IS A SIDE NAMED AFTER ITS PLAYERS? (2026-10-06)
 *
 * A side nobody named is called by its players — "Ann Doyle / Bob Ellery",
 * the way `actions/league.ts` builds one — and every board printed that name
 * and then the same two names again underneath as its members. On a phone
 * that was the side's row twice over; on the team board it was most of a 230px
 * row, a 72-side board seventeen screens long.
 *
 * So the members line is printed only where it says something the name does
 * not: a side with a name of its own ("The Bandits"), or with nobody in it.
 * One reader, so the boards cannot drift into four different answers.
 */
export function namedAfterPlayers(name: string, members: string[]): boolean {
  return members.length > 0 && members.join(" / ") === name;
}

/**
 * A SIDE AS A WINNER IS WRITTEN (ruling on F5, 14 Dec 2026): "Kit Rowan & Sam Oake", or "Eagles (Kit Rowan & Sam Oake)"
 * where the side has a name of its own. What the honours board keeps, and what the report knows its champion by.
 */
export function sideTitle(name: string, members: string[]): string {
  if (members.length === 0) return name;
  const players = members.join(" & ");
  return namedAfterPlayers(name, members) ? players : `${name} (${players})`;
}

/** "Kit Rowan and Sam Oake", "Ann, Bea and Cat". A comma before "and" where a name is a side's: each is already "A & B". */
export function joinedNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  const comma = names.some((n) => n.includes(" & ")) ? "," : "";
  return `${names.slice(0, -1).join(", ")}${comma} and ${names[names.length - 1]}`;
}

/** Sides that share a title, on one line. */
export const sideTitles = (sides: ReadonlyArray<{ name: string; members: string[] }>): string => joinedNames(sides.map((s) => sideTitle(s.name, s.members)));

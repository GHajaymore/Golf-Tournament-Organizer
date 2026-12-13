/**
 * WHICH OF A PLAYER'S MATCHES `/me/match` OPENS, AND THAT IT STAYS OPEN (H9 F3, 13 Dec 2026).
 *
 * The one asked for; otherwise the first still being played; otherwise the last. "The first still being played" is an
 * answer for the moment the page is OPENED. Asked again when a save draws the page again, it changed as the match was
 * won: the next opponent's name came up over the match just played, and a correction went to him. So a match chosen for
 * the player is put in the address (`pin`), and the page drawn again is that match until they press another.
 */
export function matchToOpen<M extends { id: string }>(input: {
  /** The player's own matches, in the order they are played. */
  mine: readonly M[];
  /** `?m=`, as it came. */
  asked: string | undefined;
  isOver: (match: M) => boolean;
}): { match: M | null; pin: boolean } {
  const { mine, asked, isOver } = input;
  const named = mine.find((m) => m.id === asked);
  if (named) return { match: named, pin: false };
  const match = mine.find((m) => !isOver(m)) ?? mine[mine.length - 1] ?? null;
  return { match, pin: match !== null };
}

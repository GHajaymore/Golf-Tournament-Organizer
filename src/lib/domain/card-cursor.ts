/**
 * WHOSE SCORE IS NEXT, ON A CARD KEPT FOR SEVERAL (C2b, 11 Dec 2026).
 *
 * One answer for everything `HoleByHoleCard` asks about the order of scoring:
 * who is lit when a hole opens, who is lit after a press, when the group moves
 * on, and whether a hole is finished (the mark on the strip). `done` is a score
 * OR a pick-up, so a match hole a player picked up on is finished.
 *
 * A signed card is the committee's (Rule 3.3b): it is never lit, and a hole it
 * lacks holds nobody up.
 */
export interface CardCursor {
  /** Card ids, in card order. */
  players: readonly string[];
  signed: (player: string) => boolean;
  /** Has a score or a pick-up on this hole (0-based). */
  done: (player: string, hole: number) => boolean;
  holes: number;
}

const open = (c: CardCursor) => c.players.filter((p) => !c.signed(p));

/** Everybody this phone can score on the hole is in; on a card all signed, everybody. */
export function holeComplete(c: CardCursor, hole: number): boolean {
  const ours = open(c);
  return (ours.length > 0 ? ours : c.players).every((p) => c.done(p, hole));
}

/** Who a hole opens on: the first with nothing on it, or the first when all are in. Null when every card is signed. */
export function firstToScore(c: CardCursor, hole: number): string | null {
  const ours = open(c);
  return ours.find((p) => !c.done(p, hole)) ?? ours[0] ?? null;
}

/**
 * Where the card goes once a press is on it. Asked AFTER the score is in.
 *
 *   one player      the next hole, always: a correction returns by itself.
 *   several         the next player with nothing on the hole, in card order and
 *                   wrapping round once; when nobody is left, everybody to the
 *                   next hole.
 *   `wasComplete`   the hole was already finished when this place was opened, so
 *                   somebody is putting a score right: nothing moves.
 *   the last hole   stays, on the player just scored.
 */
export function nextPlace(
  c: CardCursor & { hole: number; player: string; wasComplete: boolean },
): { hole: number; player: string | null } {
  const { players, hole, player, wasComplete } = c;
  const here = { hole, player };
  if (players.length > 1) {
    if (wasComplete) return here;
    const at = players.indexOf(player);
    const left = [...players.slice(at + 1), ...players.slice(0, at + 1)].find((p) => !c.signed(p) && !c.done(p, hole));
    if (left !== undefined) return { hole, player: left };
  }
  return hole + 1 < c.holes ? { hole: hole + 1, player: firstToScore(c, hole + 1) } : here;
}

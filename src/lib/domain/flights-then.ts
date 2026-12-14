/**
 * THE FLIGHTS A ROUND WAS PLAYED IN, when a later draw has changed them (hunt H7, F3 and F10, 13 Dec 2026).
 *
 * A player's flight is one column on the player, and drawing the round after a cut can rewrite it: with one left in a
 * group, or a cut taken across the whole field, the survivors are put into new flights and everybody else into none. So
 * the column says who is in which flight TODAY. Two things asked it about a round already played:
 *
 *   the cut     "top 1 of each flight", drawn a second time with nothing changed, read the new flights, where both group
 *               winners stand together: one was thrown out and two beaten players were in
 *   the boards  round one could no longer be shown by flight, the players left out having none. A medal's standings ask for
 *               their own round; a round robin's ask for the round being played, whichever is picked
 *
 * The round's own matches still say: each is filed under the flight it was drawn in. A player with no match in the round
 * (a late entry) keeps the flight on the player.
 */
type PlayedMatch = { stageId: string; groupId: string | null; playerAId: string | null; playerBId: string | null };

/** Each player's flight in `stageId`, off its matches. `flightIds`: the flights; a match can also be filed under a row that only carries it. */
export function flightsPlayedIn(matches: readonly PlayedMatch[], stageId: string, flightIds: ReadonlySet<string>): Map<string, string> {
  const flights = new Map<string, string>();
  for (const m of matches) {
    if (m.stageId !== stageId || !m.groupId || !flightIds.has(m.groupId)) continue;
    for (const id of [m.playerAId, m.playerBId]) if (id && !flights.has(id)) flights.set(id, m.groupId);
  }
  return flights;
}

/**
 * The flights as they stood at the round in `position`, or an empty map where the players' own column still says it: no
 * round robin after it has been drawn from a cut. From the last round robin drawn by then; before any, from the first
 * one, which is drawn on the flights the field was entered in.
 */
export function flightsAsOf(
  /** The round robins, in playing order. */
  roundRobins: readonly { id: string; position: number; cutEnabled: boolean }[],
  matches: readonly PlayedMatch[],
  flightIds: ReadonlySet<string>,
  position: number,
): Map<string, string> {
  const drawn = roundRobins.filter((s) => matches.some((m) => m.stageId === s.id && (m.playerAId || m.playerBId)));
  if (!drawn.some((s) => s.position > position && s.cutEnabled)) return new Map();
  const then = drawn.filter((s) => s.position <= position).pop() ?? drawn[0];
  return flightsPlayedIn(matches, then.id, flightIds);
}

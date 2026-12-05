/**
 * WHAT THE FLIGHTS PANEL SAYS ABOUT A STORED DIVISION THAT NO LONGER MATCHES THE FIELD (B150-G8 (e), the Golf Pro, 5 Dec 2026).
 * NO DIRECTIVE: pure, so `BracketFlights` draws it and a unit test reads it.
 *
 * A division stored before the field was known (made while qualifying was still played, before G8 refused that) is held against
 * today's qualifiers. Three kinds of mismatch, each said as what is true:
 *
 *   withdrawn or disqualified, still in a flight   they stay in the draw and the opponent goes through by walkover (as before)
 *   still entered, but did NOT qualify             they should not be in the draw at all: Start again and divide the qualifiers
 *   qualified, in no flight                        in a knockout after qualifying: they qualified (they did not "enter since")
 *
 * The walkover sentence was printed for a player who never qualified, and "entered since the field was divided" for one who
 * qualified on the card he handed in before it was divided. Both were false.
 */

const isAre = (n: number) => (n === 1 ? "is" : "are");

/** Still entered, in a flight, but not a qualifier. `canChange`: the flights can still be changed (no result, not completed). */
export function didNotQualifyWords(names: readonly string[], canChange: boolean): string {
  if (names.length === 0) return "";
  const who = names.join(", ");
  return canChange
    ? `${who} did not qualify and ${isAre(names.length)} still in a flight. Press Start again and divide the field of qualifiers.`
    : `${who} did not qualify and ${isAre(names.length)} in the draw.`;
}

/**
 * In the field and in no flight. `qualified`: the knockout follows a qualifying round, so they QUALIFIED; in a straight knockout
 * the field is every entrant, so they entered after the division.
 */
export function inNoFlightWords(names: readonly string[], qualified: boolean, canChange: boolean): string {
  if (names.length === 0) return "";
  const tail = canChange ? " — put them in one below." : ".";
  if (qualified) {
    return names.length === 1 ? `${names[0]} qualified and is in no flight${tail}` : `${names.length} players qualified and are in no flight${tail}`;
  }
  return `${names.length === 1 ? `${names[0]} has` : `${names.length} players have`} entered since the field was divided and ${isAre(names.length)} in no flight${tail}`;
}

import { isKnockoutRound } from "../stage-types";
import { flightKind } from "./bracket";

/**
 * WHO MAY BE DRAWN INTO THE KNOCKOUT: THE ONE ANSWER (the Golf Professional's rulings of 20 Dec 2026, section 2, and of
 * 22 Dec 2026, G2 to G4).
 *
 * Only a player who made EVERY cut that was made before the knockout. The cut as it now stands decides: a cut set and never
 * made puts nobody out, and a cut made again after a correction is read as it is now. The draw never works out a cut for
 * itself, and is never the place to bring back somebody who was cut: a Committee that wants him back makes the cut larger.
 *
 * Until 22 Dec 2026 the order the knockout was drawn from left out only players cut into a round of ITS OWN table (a medal
 * after a medal). A cut into a round scored by hand, or into the round after a round robin, was asked by nobody, so a cut by
 * flight or one withdrawal was enough to draw somebody who had been cut while somebody who made it stayed out.
 *
 * `field` is the players still in it, in the order they are to be read: the caller's, because a draw already published keeps
 * a player who has withdrawn since (he is beaten by walkover) and never keeps one the cut left out. `rounds` is every round
 * of the tournament, any order; the ones that count are those before the first knockout round. `cutMadeInto` is
 * `cutField(id, "made")`: who is in a round a cut was made into, or null where no cut decides it.
 */
export function whoMayBeDrawn(
  field: readonly string[],
  rounds: ReadonlyArray<{ id: string; position: number; type: string }>,
  cutMadeInto: (roundId: string) => ReadonlySet<string> | null,
): Set<string> {
  const inOrder = [...rounds].sort((a, b) => a.position - b.position);
  const at = inOrder.findIndex((r) => isKnockoutRound(r.type));
  const made = (at < 0 ? [] : inOrder.slice(0, at)).map((r) => cutMadeInto(r.id)).filter((f): f is ReadonlySet<string> => f !== null);
  return new Set(field.filter((id) => made.every((f) => f.has(id))));
}

/**
 * Whether any cut before the knockout has been made: the short-draw words and the words for a player in no flight are
 * said only then. The same rounds, asked the same way, as `whoMayBeDrawn`.
 */
export function aCutWasMadeBeforeTheKnockout(
  rounds: ReadonlyArray<{ id: string; position: number; type: string }>,
  cutMadeInto: (roundId: string) => ReadonlySet<string> | null,
): boolean {
  const inOrder = [...rounds].sort((a, b) => a.position - b.position);
  const at = inOrder.findIndex((r) => isKnockoutRound(r.type));
  return at > 0 && inOrder.slice(0, at).some((r) => cutMadeInto(r.id) !== null);
}

/**
 * EACH FLIGHT OF A DIVISION AS THE CUT NOW STANDS (G4, 22 Dec 2026): its players less anybody a cut, made again since the
 * field was divided, now leaves out. He never qualified, so he is out at once, whether the draw is published or not, and
 * nobody has a walkover against him; a player who withdrew keeps his place, as he always has. A flight with a tie that has a
 * result stands as it is. Who comes in is the organizer's ("Divide again", or a place by hand), never this.
 * `resultKeys` are the keys of the ties with a result; flight `i`'s are `flightKind(i)`'s.
 */
export function flightsAsTheCutStands(
  brackets: ReadonlyArray<{ playerIds: readonly string[] }>,
  resultKeys: readonly string[],
  rounds: ReadonlyArray<{ id: string; position: number; type: string }>,
  cutMadeInto: (roundId: string) => ReadonlySet<string> | null,
): string[][] {
  return brackets.map((b, i) => {
    if (resultKeys.some((k) => k.startsWith(`${flightKind(i)}-`))) return [...b.playerIds];
    const made = whoMayBeDrawn(b.playerIds, rounds, cutMadeInto);
    return b.playerIds.filter((id) => made.has(id));
  });
}

/** One line of the knockout: the overall one (`flight` null) or one flight's, how many it takes, and how many can be drawn. */
export interface DrawLine {
  flight: string | null;
  places: number;
  left: number;
}

/**
 * THE DRAW IS SHORTER THAN THE NUMBER, IN THE GOLF PROFESSIONAL'S WORDS (20 Dec 2026, section 2; "can still be drawn" from
 * 22 Dec, G2, since a player who made the cut and returned no card in a closed medal is in the field and still not drawn).
 * Staff only, on the Bracket and after the press that changes the number, and only where a cut was made: the number is
 * never made up with players who were cut, so the Committee is told why the draw holds fewer. A short flight is never
 * filled from another, so each flight says its own.
 */
export function drawIsShortWords(lines: readonly DrawLine[]): string[] {
  return lines
    .filter((l) => l.left < l.places)
    .map(({ flight, places, left }) => {
      if (flight === null) {
        if (left === 0) return `Nobody who made the cut can still be drawn, so the draw has nobody in it and not ${places}.`;
        return `Only ${left} ${left === 1 ? "player" : "players"} who made the cut can still be drawn, so the draw has ${left} and not ${places}.`;
      }
      if (left === 0) return `${flight}: nobody who made the cut can still be drawn, so nobody goes through from it.`;
      return `${flight}: only ${left} ${left === 1 ? "player" : "players"} who made the cut can still be drawn, so ${left} ${left === 1 ? "goes" : "go"} through from it and not ${places}.`;
    });
}

const listed = (names: readonly string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * WHO IS IN NO FLIGHT, AND WHY (G4, 22 Dec 2026). After a cut has been made, somebody in no flight made the cut as it now
 * stands: the cut was made again after the field was divided. Only the organizer seeds him, because the flights may hold
 * moves made by hand, so the words say how. With no cut, he entered after the division, as the screen has always said.
 */
export function inNoFlightWords(names: readonly string[], o: { madeTheCut: boolean; canChange: boolean }): string {
  if (names.length === 0) return "";
  const one = names.length === 1;
  if (o.madeTheCut) {
    const how = o.canChange ? ` Divide the field again so the flights follow the qualifying scores, or put ${one ? names[0] : "them"} in one below.` : "";
    return `${listed(names)} made the cut as it now stands and ${one ? "is" : "are"} in no flight yet.${how}`;
  }
  return `${one ? `${names[0]} has` : `${names.length} players have`} entered since the field was divided and ${one ? "is" : "are"} in no flight${o.canChange ? " — put them in one below." : "."}`;
}

/** The draw is not published while somebody who made the cut is in no flight (G4): said where the press that would publish it was. */
export function inNoFlightRefusal(names: readonly string[]): string {
  const one = names.length === 1;
  return `${listed(names)} made the cut and ${one ? "is" : "are"} in no flight. Put ${one ? names[0] : "them"} in one, or divide the field again, before the draw is published.`;
}

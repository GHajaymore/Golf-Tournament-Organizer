import { isKnockoutRound } from "../stage-types";
import { flightKind } from "./bracket";
import type { DividedAgain } from "./bracket-flights";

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

/** Whether a tie of one draw is among those played. `kind` is the draw's own word (`flightKind`), which every key of it opens with. */
export function aTieIsPlayedIn(kind: string, playedKeys: readonly string[]): boolean {
  return playedKeys.some((k) => k.startsWith(`${kind}-`));
}

/**
 * EACH FLIGHT OF A DIVISION AS THE CUT NOW STANDS (G4, 22 Dec 2026): its players less anybody a cut, made again since the
 * field was divided, now leaves out. He never qualified, so he is out at once, whether the draw is published or not, and
 * nobody has a walkover against him; a player who withdrew keeps his place, as he always has. A flight with a tie that has
 * been played stands as it is. Who comes in is the organizer's ("Divide again", or a place by hand), never this.
 * `playedKeys` are the keys of the ties played: with a result, or with a report waiting, because the players say they have
 * played it (the Golf Product Lead's Q3, 23 Dec 2026, one rule with `knockoutHasBeenPlayed`). Flight `i`'s are `flightKind(i)`'s.
 */
export function flightsAsTheCutStands(
  brackets: ReadonlyArray<{ playerIds: readonly string[] }>,
  playedKeys: readonly string[],
  rounds: ReadonlyArray<{ id: string; position: number; type: string }>,
  cutMadeInto: (roundId: string) => ReadonlySet<string> | null,
): string[][] {
  return brackets.map((b, i) => {
    if (aTieIsPlayedIn(flightKind(i), playedKeys)) return [...b.playerIds];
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
 * moves made by hand, so the words say how, and name the press that is there and works (`dividedAgainAs`). With no cut, he
 * entered after the division, as the screen has always said.
 */
export function inNoFlightWords(names: readonly string[], o: { madeTheCut: boolean; canChange: boolean; again: DividedAgain }): string {
  if (names.length === 0) return "";
  const one = names.length === 1;
  if (o.madeTheCut) {
    const them = one ? names[0] : "them";
    const how = {
      divide: `Divide the field again ${o.again.criterion === "handicap" ? "as the cut now stands" : "so the flights follow the qualifying scores"}, or put ${them} in one below.`,
      draw: `Press Draw again, or put ${them} in one below.`,
      start: `Put ${them} in one below, or press Start again and divide the field again.`,
    }[o.again.press];
    return `${listed(names)} made the cut as it now stands and ${one ? "is" : "are"} in no flight yet.${o.canChange ? ` ${how}` : ""}`;
  }
  return `${one ? `${names[0]} has` : `${names.length} players have`} entered since the field was divided and ${one ? "is" : "are"} in no flight${o.canChange ? " — put them in one below." : "."}`;
}

/** Who a cut made again took out of one flight: the flight as the panel names it, and their names. */
export interface CutOutOfAFlight {
  flight: string;
  names: string[];
}

/**
 * THE CUT MADE AGAIN, IN THE GOLF PROFESSIONAL'S WORDS (G4, 22 Dec 2026). Staff only, on the flights panel.
 *
 * Before the draw is out, each flight a corrected cut took somebody out of says so: he never qualified, so he is simply no
 * longer in that draw, and nobody has a walkover against him. Who comes in is said by `inNoFlightWords`.
 *
 * Once the draw has been published (no tie of the flight played: after one, the flight stands and takes nobody out), one
 * sentence says both halves and what to do: the players have already seen a draw, and the corrected one reaches them when the
 * field is divided again. Ruled: "divide the field again and publish the draw again". In this app a division IS the published
 * draw (`serializeFlightPlan`): there is no second press, so the words name the one there is, which is not Divide again where the
 * flights were drawn at random or cannot be made again as they were (`dividedAgainAs`).
 */
export function cutMadeAgainWords(o: { out: readonly CutOutOfAFlight[]; comeIn: readonly string[]; published: boolean; canChange: boolean; again: DividedAgain }): string[] {
  const outNames = o.out.flatMap((f) => f.names);
  if (o.published) {
    if (outNames.length === 0 && o.comeIn.length === 0) return [];
    const halves = [
      outNames.length > 0 && `${listed(outNames)} ${outNames.length === 1 ? "is" : "are"} out`,
      o.comeIn.length > 0 && `${listed(o.comeIn)} ${o.comeIn.length === 1 ? "is" : "are"} in`,
    ].filter(Boolean);
    const place = o.comeIn.length > 0 ? `put ${o.comeIn.length === 1 ? o.comeIn[0] : "them"} in a flight below, or ` : "";
    const press = { divide: "divide the field again", draw: "press Draw again", start: `${place}press Start again and divide the field again` }[o.again.press];
    const what = o.canChange ? `: ${press}, so the players see the corrected draw.` : ".";
    return [`The cut was made again after the draw was published. ${halves.join(" and ")}${what}`];
  }
  return o.out
    .filter((f) => f.names.length > 0)
    .map((f) => {
      const one = f.names.length === 1;
      return `${listed(f.names)} missed the cut as it now stands, so ${one ? f.names[0] : "they"} ${one ? "is" : "are"} no longer in ${f.flight}'s draw.`;
    });
}

/**
 * LEVEL FOR THE KNOCKOUT'S LAST PLACE AFTER COMING THROUGH ONE PLAY-OFF AT THE CUT (G1, 22 Dec 2026). A play-off at the cut
 * settles only who makes the cut, so two who both came through it are level for the knockout's last place: a new tie, which
 * the draw waits for. Staff are told so, because "they won the play-off" reads as an order between them. True where every one
 * of `level` went through on the same recorded play-off (`Stage.cutTieDecisions`, on a round whose ties are settled by
 * play-off); a draw by lot or a countback is not a play-off, and is not said.
 */
export function throughOnePlayOff(
  level: readonly string[],
  rounds: ReadonlyArray<{ cutTies: string | null; decisions: ReadonlyArray<{ through: readonly string[] }> }>,
): boolean {
  if (level.length < 2) return false;
  return rounds.some((r) => r.cutTies === "playoff" && r.decisions.some((d) => level.every((id) => d.through.includes(id))));
}

/** The staff sentence for `throughOnePlayOff` (G1). */
export function throughOnePlayOffWords(names: readonly string[]): string {
  return `${listed(names)} ${names.length === 2 ? "both" : "all"} came through the play-off at the cut; it did not decide between them.`;
}

/** The draw is not published while somebody who made the cut is in no flight (G4): said where the press that would publish it was. */
export function inNoFlightRefusal(names: readonly string[], again: DividedAgain): string {
  const one = names.length === 1;
  const press = { divide: "divide the field again", draw: "press Draw again", start: "press Start again and divide the field again" }[again.press];
  return `${listed(names)} made the cut and ${one ? "is" : "are"} in no flight. Put ${one ? names[0] : "them"} in one, or ${press}, before the draw is published.`;
}

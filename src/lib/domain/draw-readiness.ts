/**
 * Whether pairings can be drawn, and if not, what to do about it.
 *
 * The refusal at the POINT OF CONSEQUENCE. `orgSetupState` deliberately does
 * not gate anything — an organizer creates the tournament the day the date is
 * confirmed and loads the roster over the following fortnight, so blocking
 * that turns a normal sequence into a blocked one. The honest other half of not
 * gating is that where an empty step genuinely cannot work, the control that
 * cannot work says so, at the moment it is reached, and links to the fix.
 *
 * What this replaces is worse than a gate: the draw button was
 * `disabled={pending || players.length === 0 || locked}` and said NOTHING. A
 * disabled control with no reason is the exact complaint that was raised about
 * Rounds & formats — the organizer sees a dead button and cannot tell whether
 * the app is broken, whether they lack permission, or what they are supposed to
 * do next.
 *
 * A `title` tooltip is not the fix either. It never appears on a touch device,
 * it is not announced, and it cannot hold a link. The reason has to be on the
 * page.
 *
 * Modelled on `resolveThirdPlace` and `resolveSingleMatch`: resolve, or explain
 * in words why not, and never guess.
 */

export interface DrawBlock {
  /** What is stopping the draw, in words an organizer would use. */
  problem: string;
  /**
   * Where to go and fix it, or "" when the remedy is on this screen.
   *
   * Empty for the week-field case only, following `sideDrawReadiness`: the
   * control that puts a player back in the week is right above this sentence,
   * and a link pointing anywhere else would be sending somebody away from it.
   */
  href: string;
  /** The link's text, which must read as the thing to do. "" with no href. */
  linkLabel: string;
}

export interface DrawReadinessInput {
  /** Confirmed players in the field. Not the club roster — see below. */
  fieldSize: number;
  /** Setup is frozen because the tournament is live or completed. */
  locked: boolean;
  /**
   * The whole confirmed roster, when `fieldSize` has been narrowed to a week.
   *
   * A league tee sheet is drawn from the players who are IN for the round, not
   * from the season's roster, so `fieldSize` reaching zero has two completely
   * different causes and one of them was being reported as the other. Twenty
   * confirmed members and nobody signed up for Tuesday produced "nobody is
   * entered yet — add players to the field", over a full registration list,
   * with a link to the one screen that could not help. Under `captains` mode,
   * where every player defaults to OUT and staff record the list, that was the
   * permanent state of the screen.
   *
   * Omit it wherever the field is not narrowed — the flights screen draws from
   * the roster itself, so there the two zeros are the same zero.
   */
  rosterSize?: number;
}

/**
 * Null when the draw can go ahead, otherwise the one thing to fix first.
 *
 * ONE reason at a time, the most fundamental first. An organizer told three
 * things at once fixes none of them, and a locked tournament cannot act on
 * "add some players" anyway — the unlock has to come first or the next click
 * refuses again for a new reason.
 *
 * The empty-field link goes to Entries rather than to the club
 * roster, and the difference matters. The roster is who belongs to the club;
 * the FIELD is who is playing this tournament, and it is the field a draw is
 * made from. Sending somebody to the roster to fix an empty field is sending
 * them one screen short of the thing they need to do — though the roster is
 * where they will pull the names from, which is why the wording says so.
 */
export function drawReadiness(input: DrawReadinessInput): DrawBlock | null {
  if (input.locked) {
    return {
      problem:
        "The flights are locked because this tournament has started. A committee correction to the flights lets you redraw — any scores already entered stay as they are.",
      href: "/dashboard",
      linkLabel: "Make a committee correction",
    };
  }
  if (input.fieldSize <= 0) {
    // Entered, but not in for this round. A different problem with a different
    // remedy, and saying the other one sends an organizer to a screen where
    // everything is already correct.
    if ((input.rosterSize ?? 0) > 0) {
      return {
        problem: `Nobody is in for this round yet, so there is nobody to pair — ${input.rosterSize} are in the field for the season. Mark who is playing in the list above.`,
        href: "",
        linkLabel: "",
      };
    }
    return {
      problem: "Pairings cannot be drawn from an empty field — nobody is entered yet.",
      href: "/registration",
      linkLabel: "Add players to the field",
    };
  }
  return null;
}

/**
 * The same refusal for team matches, where the remedy is on the screen itself.
 *
 * `drawReadiness` always has somewhere to send people, so it carries an href.
 * This one does not and must not invent one: both ways out of "only one side"
 * — add another team, or draw the sides automatically — are controls on the
 * Teams & pairs screen already. So it names them by the exact words on them
 * rather than pointing anywhere.
 *
 * It names them rather than saying "the button above", because a position is a
 * claim about layout that nothing checks and a re-arrangement makes false —
 * which is how `RoundDeadlineControl` came to tell organizers that a deadline
 * four sections away was "above".
 *
 * Was `title={teams.length < 2 ? "Draw at least two sides first" : undefined}`,
 * flagged in the 2026-08-18 session record as the last surviving instance of
 * the tooltip-only refusal and left for whoever was next in the file.
 */
/**
 * Why a player cannot be added to THIS side, or null when one can.
 *
 * "Add player" was `disabled={pending || t.members.length >= format.max ||
 * unassigned.length === 0}` and said nothing — three reasons, one dead button,
 * and an organizer looking at a full four-ball could not tell whether the side
 * was full or the field was exhausted.
 *
 * ONE reason at a time and the most fundamental first, as everywhere else here.
 * "Everyone is already on a side" comes before "this side is full", because it
 * is true of every card on the screen: somebody told their four-ball is full
 * goes to remove a player and re-add them, which achieves nothing when the
 * problem is that there is nobody spare in the first place.
 */
export function sideAddBlock(input: {
  /** Players already on this side. */
  sideSize: number;
  /** The most this format allows a side. */
  max: number;
  /** Players in the field who are on no side at all. */
  unassignedCount: number;
  /** For naming the rule rather than just asserting it. */
  formatName: string;
}): { problem: string } | null {
  if (input.unassignedCount <= 0) {
    return { problem: "Everyone in the field is already on a side." };
  }
  if (input.sideSize >= input.max) {
    return {
      problem: `This side is full — ${input.formatName || "this format"} plays ${input.max} a side.`,
    };
  }
  return null;
}

export function sideDrawReadiness(input: { sideCount: number }): { problem: string } | null {
  if (input.sideCount >= 2) return null;
  return {
    problem:
      input.sideCount === 1
        ? "A match is between two sides and there is only one so far. Add another team, or use “Draw sides automatically”."
        : "No sides yet — a match is between two of them. Add a team, or use “Draw sides automatically”.",
  };
}

/**
 * WHAT MAKING THE FLIGHTS AGAIN WOULD DO, asked before it is done (review of #1780, item 4): how many drawn matches go,
 * which rounds are not drawn again by this press (a round that waits for its cut), and what happens to scores already in,
 * which stay. A round with a result in its matches never gets this far: it is refused (`redrawRefusal`).
 */
export function flightsAgainWords(drawn: number, drawnLater: readonly string[], scored: boolean): string {
  const said: string[] = [];
  if (drawn > 0) {
    said.push(
      `${drawn === 1 ? "1 match already drawn is" : `${drawn} matches already drawn are`} removed, and the round robin is drawn again for the new flights.`,
    );
  }
  if (drawnLater.length > 0) {
    const which = drawnLater.length === 1 ? drawnLater[0] : `${drawnLater.slice(0, -1).join(", ")} and ${drawnLater[drawnLater.length - 1]}`;
    said.push(`${which} ${drawnLater.length === 1 ? "waits for its cut, so draw it" : "wait for a cut, so draw them"} again on Tee times & draw.`);
  }
  if (scored) said.push("Scores are already in. They stay, but anything decided flight by flight is then read by the new flights.");
  return said.join(" ");
}

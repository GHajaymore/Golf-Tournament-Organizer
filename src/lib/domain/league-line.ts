import { bracketSeeds } from "./league-playoff";

/**
 * THE CLUBS' PLAY-OFF LINE: WHO IS CERTAIN, AND WHAT THE COMMITTEE OWES.
 *
 * Golf Pro, RULING FB2 (8 Dec 2026). The Rules leave a league's ties to the
 * Terms of the Competition (Committee Procedures 5A(6), "How Ties Will Be
 * Decided"), and league terms end their chain the same way: a play-off
 * between the clubs, or "the Committee will decide, by lot if necessary".
 * No league orders clubs by name. So when clubs are level on points AND on
 * every step of the chain (`placeClubs` gives them one shared place) and the
 * play-off line falls inside that group, the app does not pick: it says the
 * decision is OWED and the play-offs wait for the committee's record of who
 * goes through and how ("by a play-off" or "drawn by lot"). The same shape as
 * a tie at a player cut's line (`cutLineOutcome`, `CutTieDecision`).
 *
 * A shared place wholly ABOVE the line is owed too when its order changes who
 * plays whom: level for seeds 1 and 2 of a 4-club play-off, seed 1 meets 4 and
 * seed 2 meets 3, so which club is which seed is a real decision (normally by
 * lot). Where the order changes no pairing, because the two meet each other in
 * the first round, nothing is owed. A shared place wholly BELOW the line is
 * nobody's business at the line.
 *
 * Pure: the chain's places and the play-off's size in, an answer out. Nothing
 * here reads a name, so no answer can depend on one.
 */

/** How the committee settled a level group: a play-off between them, or a draw by lot. */
export type ClubLineDecisionBy = "playoff" | "lot";

/**
 * The committee's record. Keyed by WHO was level, so a corrected result that
 * changes the group leaves it standing for nobody (`lineDecisionStands`).
 * `through` is in seeding order. What the service stores may carry more (who
 * decided, when); this is what the rule reads.
 */
export interface ClubLineDecision {
  tied: readonly string[];
  through: readonly string[];
  by: ClubLineDecisionBy;
}

/** One decision the committee owes before the play-offs can be drawn. */
export interface OwedClubDecision {
  /**
   * "line": the group straddles the play-off line, so who goes through is open.
   * "seeding": the group is wholly above the line and its order changes a pairing.
   */
  why: "line" | "seeding";
  /** The clubs level on points and on the whole chain, in the table's order. */
  level: string[];
  /** The seeds (1-based) the group's clubs will fill, in order. */
  seeds: number[];
  /** How many of the level group go through: `seeds.length`. */
  places: number;
}

/** A club whose seed the chain alone settles. */
export interface SeatedClub {
  clubId: string;
  seed: number;
}

export type ClubLineOutcome =
  /** The chain settled every seed: the play-off clubs in seeding order. */
  | { owed: false; seeded: string[] }
  /** Clubs certain of their seed, in seeding order, and what is owed for the rest. */
  | { owed: true; certain: SeatedClub[]; decisions: OwedClubDecision[] };

/** A placed row of the table, as `placeClubs` returns it. */
export interface PlacedClubId {
  row: { clubId: string };
  place: number;
}

/**
 * Whether the order of a level group over these seeds changes who plays whom.
 *
 * One club: no order. Two clubs that meet each other in the first round: the
 * meeting is the same whichever is which seed, and its winner goes on to the
 * same slot. Any other two, or three or more (at least two of them are then in
 * different first-round meetings, and swapping those two changes both
 * meetings): it matters.
 */
function orderChangesAPairing(seeds: readonly number[], size: number): boolean {
  if (seeds.length <= 1) return false;
  if (seeds.length > 2) return true;
  const [a, b] = seeds;
  return !bracketSeeds(size).some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

/**
 * The play-off line, read off the chain's places.
 *
 * `placed` is the whole table in order with its places (`placeClubs`), and
 * `size` the play-off's (2, 4 or 8; 0 is none). With no play-offs, or fewer
 * clubs than the bracket needs (`playoffBracket` draws nothing then either),
 * there is nothing to seed and nothing owed.
 */
export function clubLineOutcome(placed: readonly PlacedClubId[], size: number): ClubLineOutcome {
  if (size <= 0 || placed.length < size) return { owed: false, seeded: [] };

  // Rows sharing a place are one group: `placeByPointsThenSteps` keeps them together.
  const groups: string[][] = [];
  let lastPlace: number | null = null;
  for (const p of placed) {
    if (p.place === lastPlace) groups[groups.length - 1].push(p.row.clubId);
    else groups.push([p.row.clubId]);
    lastPlace = p.place;
  }

  const certain: SeatedClub[] = [];
  const decisions: OwedClubDecision[] = [];
  let start = 0;
  for (const group of groups) {
    if (start >= size) break; // wholly below the line
    const seeds = Array.from({ length: Math.min(group.length, size - start) }, (_, i) => start + i + 1);
    if (group.length > seeds.length) {
      decisions.push({ why: "line", level: [...group], seeds, places: seeds.length });
    } else if (orderChangesAPairing(seeds, size)) {
      decisions.push({ why: "seeding", level: [...group], seeds, places: seeds.length });
    } else {
      // One club, or two who meet each other in round one: the table's order seats them.
      group.forEach((clubId, i) => certain.push({ clubId, seed: seeds[i] }));
    }
    start += group.length;
  }

  if (decisions.length === 0) return { owed: false, seeded: certain.map((c) => c.clubId) };
  return { owed: true, certain, decisions };
}

/**
 * Whether a recorded decision settles this owed group.
 *
 * Only while `tied` is EXACTLY the level group (a corrected result that moves
 * a club in or out makes the decision owed again), `through` names as many
 * distinct clubs of that group as there are places, and `by` is one of the two
 * ways a committee settles it. A stored record is read from JSON, so every
 * part is checked rather than trusted.
 */
export function lineDecisionStands(decision: ClubLineDecision, group: OwedClubDecision): boolean {
  if (decision.by !== "playoff" && decision.by !== "lot") return false;
  const tied = new Set(decision.tied);
  if (tied.size !== decision.tied.length || tied.size !== group.level.length) return false;
  if (!group.level.every((id) => tied.has(id))) return false;
  const through = new Set(decision.through);
  if (through.size !== decision.through.length || through.size !== group.places) return false;
  return decision.through.every((id) => tied.has(id));
}

/**
 * The play-off seeds once the committee's records are applied: a club id per
 * seed, or null for a seed still owed, and the groups still owed.
 *
 * This is what the draw reads: it may draw only when `undecided` is empty, and
 * a seed that is null is shown as "To be decided by the committee", never a name.
 */
export function playoffSeeds(
  outcome: ClubLineOutcome,
  size: number,
  decisions: readonly ClubLineDecision[],
): { seeded: (string | null)[]; undecided: OwedClubDecision[] } {
  if (!outcome.owed) return { seeded: [...outcome.seeded], undecided: [] };
  const seeded: (string | null)[] = Array.from({ length: size }, () => null);
  for (const c of outcome.certain) seeded[c.seed - 1] = c.clubId;
  const undecided: OwedClubDecision[] = [];
  for (const owed of outcome.decisions) {
    const record = decisions.find((d) => lineDecisionStands(d, owed));
    if (!record) {
      undecided.push(owed);
      continue;
    }
    owed.seeds.forEach((seed, i) => (seeded[seed - 1] = record.through[i]));
  }
  return { seeded, undecided };
}

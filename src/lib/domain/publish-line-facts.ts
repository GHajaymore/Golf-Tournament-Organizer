/**
 * WHAT THE PUBLISH BOX'S LINES ARE HANDED, GATHERED ONCE (K7, H2 step 2). NO DIRECTIVE: pure.
 *
 * `publishLines` (`publish-lines.ts`) writes no answer of its own: each is handed in as its own screen says it. This is where they
 * are read, by the same functions those screens ask, so the box cannot say a second thing:
 *
 *   Round       `roundAnswer`, the round's own line on Rounds & formats, of the first round the field plays;
 *   Allowance   the card's one Allowance row: `allowanceFace` of every round that has it, joined by `acrossRounds` as the card joins
 *               them ("95% of course handicap", "Standard for each round", "Differs by round"). Never the first round's alone: its
 *               Change opens that one row, and the two would disagree where rounds differ (T4 of the second read);
 *   Ties        the card's Ties row (`strokeTiesFace`, joined the same way). A card with no such row (a knockout's level match, a
 *               cup's) has no line here;
 *   Times       the saved sheet's groups of the first round the field plays, where a tee sheet is that round's question; and, where the
 *               press leaves that sheet as it is, its own words for it (`held`), passed on whole;
 *   Tees        ONLY while the machine says a round's tees are still to be chosen (`teesOwedFact`): then the place they are chosen
 *               reads "Not chosen yet", and so does the line, naming the rounds where the tees are each round's own. With nothing owed the line is LEFT OUT: what Event details' Tees row
 *               then reads (a set's name, the women's set beside it, the only set on the card, a set at one course of several) is
 *               worked on that screen from the club's courses and standing sets, and is not read here. A missing line is safe; a
 *               set named in other words than its own row's is not.
 *
 * It asks no clock and reads no row. The server gathers the rounds (`services/publish-lines.ts`).
 */
import type { Stop } from "./event-next";
import { teesOwedRounds, type TeesOwed } from "./phase-gate";
import type { PublishLineFacts } from "./publish-lines";
import { acrossRounds, allowanceFace, roundAnswer, strokeTiesFace, type AllowanceRound, type CardRound, type Face } from "./rounds-rows";
import type { TeeSheetGroup } from "./tee-sheet";

/** A round, with as much of it as the three lines read. */
export type PublishRound = AllowanceRound & Pick<CardRound, "id" | "label" | "holes">;

/** What the place a round's tees are chosen reads while none is: Event details' Tees row and a round's own, in their words. */
export const TEES_OWED_SAYS = "Not chosen yet";

/** The Tees line while tees are owed: the event's own tees in those words; a round's own with the rounds named, as Times names its round ("Round 2: not chosen yet"). */
export function teesOwedSays(owed: TeesOwed): string {
  if (owed.on === "round") {
    const rounds = teesOwedRounds(owed);
    return `${rounds.charAt(0).toUpperCase()}${rounds.slice(1)}: ${TEES_OWED_SAYS.charAt(0).toLowerCase()}${TEES_OWED_SAYS.slice(1)}`;
  }
  return TEES_OWED_SAYS;
}

export function publishLineFacts(x: {
  /** The event's stops (`eventNext(...).stops`). */
  stops: readonly Pick<Stop, "key" | "href">[];
  /** Confirmed entries, as Entries counts them. */
  confirmed: number;
  /** Every round, in play order, as Rounds & formats reads them. */
  rounds: readonly PublishRound[];
  /** A league: a week says the game alone. */
  weekly: boolean;
  /** "Round", "Week" or "Session" (`roundWordFor`). */
  unit: string;
  /** The first round the field plays, else the first round; null while the event has none. */
  firstId: string | null;
  /**
   * That round's tee sheet as the press leaves it ([] while none is saved), where a sheet is its question; null where it is not (a
   * knockout). `held`: why the press does not publish it, in the press's own words (`heldSays`); null where it does.
   */
  sheet: { groups: readonly TeeSheetGroup[]; held: string | null } | null;
  /** The rounds whose tees nobody chose (`teesOwedFact`). */
  teesOwed: TeesOwed | null;
  /** The machine's answer to Publish (`nextAction`). */
  launch: PublishLineFacts["launch"];
}): PublishLineFacts {
  const first = x.rounds.find((r) => r.id === x.firstId) ?? null;
  // One condition, one line, as the card joins it: every round that has the row, and how many rounds there are.
  const across = (faceOf: (r: PublishRound) => Face | null): string | null => {
    const of = x.rounds.flatMap((r) => {
      const face = faceOf(r);
      return face ? [{ label: r.label, face }] : [];
    });
    return of.length > 0 ? acrossRounds(of, { total: x.rounds.length, unit: x.unit }).answer : null;
  };
  return {
    stops: x.stops,
    confirmed: x.confirmed,
    times: first && x.sheet ? { round: first.label, groups: x.sheet.groups, held: x.sheet.held } : null,
    round: first ? { id: first.id, says: roundAnswer(first, x.weekly) } : null,
    tees: x.teesOwed ? teesOwedSays(x.teesOwed) : null,
    allowance: across(allowanceFace),
    ties: across(strokeTiesFace),
    teesOwed: x.teesOwed,
    launch: x.launch,
  };
}

import {
  CHANGING_TAKES_THE_CONFIRMATION_OFF,
  CONFIRMATION_OFF_ACTION,
  confirmationOffWords,
  confirmedSinceWords,
  sawTheConfirmation,
  type ConfirmedUnseen,
} from "@/lib/domain/confirmation-seen";
import { holesIn, standingInWords } from "@/lib/domain/match-started-from";
import { logAudit } from "@/lib/services/action-shared";
import { matchStartsFor } from "@/lib/services/match-start";
import { matchSideNames } from "@/lib/services/side-names";

/** A match as a desk's save read it, with who confirmed it. */
export interface ConfirmedRow {
  id: string;
  eventId: string;
  stageId: string;
  holes: string;
  forfeitedBy: string;
  scoreStatus: string;
  confirmedBy: string;
  playerAId: string;
  playerBId: string;
  teamAId: string;
  teamBId: string;
}

/** What the lines of the question are made from: the sides by name, what stands in words, and the hole the match went off. */
export interface ConfirmedAs {
  names: { a: string; b: string };
  standing: string | null;
  startHole: number;
}

/**
 * WHAT A DESK IS ASKED BEFORE ITS SAVE GOES OVER THIS MATCH, or null (`domain/confirmation-seen.ts` has the rule): the match is
 * confirmed by somebody's press, and the save names no such confirmation. `says` is whatever was posted. A save that says nothing
 * at all (`undefined`) comes from a door that cannot ask, and is not asked here: the two doors of Score entry always say.
 * `changes`: one line for each thing the save would change.
 */
export async function confirmedUnseen(
  row: ConfirmedRow,
  says: unknown,
  changes: (as: ConfirmedAs) => string[],
): Promise<{ error: string; confirmed: ConfirmedUnseen } | null> {
  if (says === undefined || row.scoreStatus !== "confirmed" || sawTheConfirmation(says, row)) return null;
  const names = await matchSideNames(row);
  const { startHole } = (await matchStartsFor(row.eventId))(row);
  const standing = standingInWords(row, startHole, names);
  const first = confirmedSinceWords(row.confirmedBy, standing);
  return {
    error: first,
    confirmed: {
      by: row.confirmedBy,
      seen: { card: holesIn(row.holes), forfeitedBy: row.forfeitedBy },
      said: [first, ...changes({ names, standing, startHole }), CHANGING_TAKES_THE_CONFIRMATION_OFF],
    },
  };
}

/**
 * THE LINE IN RECENT CHANGES for a desk's change that took a confirmation off, whether its page had shown it or its person said
 * yes. `row` is the match as it was before the write, which the caller has seen go in. One that was not confirmed leaves no line.
 */
export async function recordConfirmationOff(row: ConfirmedRow, what: string, who: string): Promise<void> {
  if (row.scoreStatus !== "confirmed") return;
  const names = await matchSideNames(row);
  await logAudit(row.eventId, CONFIRMATION_OFF_ACTION, confirmationOffWords({ match: `${names.a} v ${names.b}`, what, who, by: row.confirmedBy }), { matchId: row.id });
}

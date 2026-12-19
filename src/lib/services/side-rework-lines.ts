import "server-only";
import { prisma } from "../db";
import { reworkRowLine, type SideReworkLine } from "../domain/best-ball-side-rework";
import { sideReworksOn } from "./round-handicap";
import { roundRefusal } from "./round-change";
import { completionLockFor } from "./tournament-status";

/**
 * THE TEAM ROW'S LINE FOR EVERY SIDE OF A ROUND THAT KEEPS ANOTHER FIGURE (Golf Pro check of 10 Dec 2026, owed items
 * 1 and 2; F-1515-2): the figure the side keeps, its shape's, and — only where the press would be taken — the way
 * out and the button. The line stays until the two figures agree, so it is gone once the press is made.
 *
 * Offered only to staff (`staff`: the Organizer or an assistant, who may change the allowance), on a round neither
 * finished nor refused by the rounds rule (a round of matches with a result, a cut made out of it), in a tournament
 * not completed: the questions `reworkSideAllowance` asks before it writes, read from the same places, so the button
 * is never drawn over a press that refuses (Golf Pro, 4.4). Elsewhere the line states the two figures and stops.
 *
 * Keyed by team id; a side with nothing to say is absent.
 */
export async function sideReworkLinesFor(eventId: string, stageId: string, staff: boolean): Promise<Record<string, SideReworkLine>> {
  const facts = await sideReworksOn(prisma, eventId, stageId);
  const out: Record<string, SideReworkLine> = {};
  if (!facts || !facts.sides.some((s) => s.plan !== null)) return out;
  const offered =
    staff &&
    !facts.round.finished &&
    (await completionLockFor(eventId, "rounds")) === null &&
    (await roundRefusal(eventId, stageId, { kind: "allowance" })) === null;
  for (const s of facts.sides) if (s.plan) out[s.id] = { line: reworkRowLine(s.plan, offered), offered };
  return out;
}

import "server-only";
import { prisma } from "../db";
import { cutFeederOf, cutHasBeenMade, cutOutOfStep, hasAnyStroke, type CutOutOfStep } from "../domain/cut-ready";
import type { CutLineKind, CutOutcome } from "../domain/cut";
import { roundKicker, roundLabel } from "../domain/round-label";
import { roundRobinCutOf } from "./regroup";
import { listOf, strokeCutOutcomeOf } from "./stroke-cut";

/** A cut already made that the scores no longer support, in names, for the card that says so. */
export interface CutNow {
  /** Who comes in, who goes out and who is level, by name, to follow "On the scores as they stand now,". */
  says: string;
  /** The last place is tied, and the committee settles it before the cut can be made. */
  tied: boolean;
  kind: CutLineKind;
  feederId: string;
  feederName: string;
  nextId: string;
  nextName: string;
  /** Nothing scored in the round yet, so the cards of a table's cut can be given out again. */
  nextUnplayed: boolean;
}

/** "Bea goes through and has no Round 2 card, and Cy no longer goes through." */
export function cutNowWords(step: CutOutOfStep, name: (id: string) => string, nextName: string): string {
  const who = (ids: string[]) => listOf(ids.map(name));
  const one = (ids: string[], singular: string, plural: string) => (ids.length === 1 ? singular : plural);
  const { comeIn, goOut, stay, level } = step;
  const parts = [
    comeIn.length > 0 ? `${who(comeIn)} ${one(comeIn, "goes", "go")} through and ${one(comeIn, "has", "have")} no ${nextName} card` : "",
    goOut.length > 0 ? `${who(goOut)} ${one(goOut, "does", "do")} not` : "",
    level.length > 0 ? `${who(level)} are level for the last place` : "",
  ].filter(Boolean);
  const played =
    stay.length > 0
      ? ` ${who(stay)} ${one(stay, "is", "are")} outside it too, but ${one(stay, "has", "have")} already played in ${nextName}, so ${one(stay, "that card stays", "those cards stay")}.`
      : "";
  return `${parts.join(", and ")}.${played}`;
}

/**
 * THE CUT AS MADE, HELD AGAINST THE SCORES AS THEY STAND (hunt H3, F7). A card corrected after the cut (Rule 20.2d) can
 * put a player inside the line who was left out, and the round went on with the old field and no word. It is not made
 * again by itself, because a player told they are in it may be on the way to the tee: the committee is told, by name,
 * and presses. The first such round still to be finished, or null. The cut is worked out by the very functions that
 * make it (`strokeCutOutcomeOf`, `roundRobinCutOf`), so what is said is what the press then does.
 */
export async function cutNowOf(eventId: string): Promise<CutNow | null> {
  const stages = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" } });
  for (const next of stages) {
    if (next.closedAt || !cutHasBeenMade(stages, next.id)) continue;
    const line = cutFeederOf(stages, next.id);
    if (!line || line.kind === "card") continue;
    const made: { outcome: CutOutcome; names: Map<string, string> } | null =
      line.kind === "card" ? await strokeCutOutcomeOf(eventId, line.feeder.id) : await roundRobinCutOf(eventId, next.id);
    if (!made) continue;
    const cards = await prisma.scorecard.findMany({ where: { eventId, stageId: next.id }, select: { playerId: true, strokes: true } });
    const name = (id: string) => made.names.get(id) ?? "A player";
    const step = cutOutOfStep(made.outcome, cards);
    if (!step) continue;
    const nextName = roundKicker(next.description, roundLabel(stages, next.id) || "the next round");
    return {
      says: cutNowWords(step, name, nextName),
      tied: step.level.length > 0,
      kind: line.kind,
      feederId: line.feeder.id,
      feederName: roundKicker(line.feeder.description, roundLabel(stages, line.feeder.id) || "The round before"),
      nextId: next.id,
      nextName,
      nextUnplayed: !cards.some((c) => hasAnyStroke(c.strokes)),
    };
  }
  return null;
}

import "server-only";
import { prisma } from "../db";
import { parseTeeSheet } from "../domain/tee-sheet";
import { publishedFoursomes, partnersOf } from "../domain/group-entry";
import { cardRevision, NO_CARD_REVISION } from "../domain/pending-card";
import { answersOf, keptCard, type KeptHole } from "../domain/phone-card";
import { storedPickUpMarks } from "../domain/pick-up-mark";
import { isCardLocked } from "../domain/card-approval";
import { toldCutField } from "./stroke-cut";
import { cardKey, numberOfANewCard } from "../domain/save-order";

/** A partner's card as the marker's phone needs it. */
export interface PartnerCard {
  id: string;
  name: string;
  /** Each hole's figure with what was said of it, as the phone holds it. */
  strokes: KeptHole[];
  /** The stored card's revision, so a stale write comes back as a conflict. */
  revision: string;
  /** The card's write number, 0 where there is none yet: what a save of this page says it has seen (`domain/save-order.ts`). */
  writeNo: number;
  status: string;
}

/**
 * The cards a player may keep for their group on this round, beside their own.
 *
 * The SAME rule `saveScorecard` enforces — `publishedFoursomes` over the
 * round's own sheet and the confirmed field — so the screen never offers a
 * card the action would refuse. A partner whose card is already approved is
 * left out: it is locked, and a row of numbers nobody can change is not
 * something to keep score on.
 */
export async function partnerCardsFor(input: {
  eventId: string;
  stage: { id: string; teeSheet: string; teeSheetPublished: boolean };
  playerId: string;
  holes: number;
  confirmed: readonly { id: string; name: string }[];
  /** What the round's cleared cards left on it (`EventState.clearedByRound`), "" for none: what a partner's card nobody has begun starts from. */
  cleared: string;
}): Promise<PartnerCard[]> {
  // Nobody who missed the cut into the round is a partner in it: they have no card here to keep (`toldCutField`, H7 F4).
  const told = await toldCutField(input.eventId, input.stage.id);
  const byId = new Map(input.confirmed.filter((p) => !told || told.has(p.id)).map((p) => [p.id, p.name]));
  const foursomes = publishedFoursomes(
    parseTeeSheet(input.stage.teeSheet),
    input.stage.teeSheetPublished,
    new Set(byId.keys()),
  );
  const ids = partnersOf(input.playerId, foursomes);
  if (ids.length === 0) return [];

  const rows = await prisma.scorecard.findMany({
    where: { eventId: input.eventId, stageId: input.stage.id, playerId: { in: ids } },
    select: { playerId: true, strokes: true, pickUpMarks: true, status: true, writeNo: true },
  });
  const rowOf = new Map(rows.map((r) => [r.playerId, r]));
  // A partner with no card yet starts from the number a Clear of this round left for it: handed in, never a read of its own.
  const { cleared } = input;

  return ids.flatMap((id) => {
    const row = rowOf.get(id);
    if (row && isCardLocked(row.status)) return [];
    let raw: (number | null)[] = [];
    try {
      raw = row ? (JSON.parse(row.strokes) as (number | null)[]) : [];
    } catch {
      raw = [];
    }
    // Sized to the round the same way `meFor` sizes the player's own card, so
    // the revision hashes the same array the phone will hold.
    const strokes = keptCard(raw, storedPickUpMarks(row?.pickUpMarks, input.holes), input.holes);
    return [
      {
        id,
        name: byId.get(id) ?? "",
        strokes,
        // No card yet is NO_CARD_REVISION, not "" — the empty string means
        // "write unconditionally" to the server (see the card page).
        revision: row ? cardRevision(answersOf(strokes)) : NO_CARD_REVISION,
        writeNo: row?.writeNo ?? numberOfANewCard(cleared, cardKey({ playerId: id })),
        status: row?.status ?? "entered",
      },
    ];
  });
}

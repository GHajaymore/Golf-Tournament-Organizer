import { concessionLineHolds } from "@/lib/domain/concession-kept";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A CONCESSION IS KEPT BENEATH A WON CARD, said beside the score on both sides' cards and at the desk (Golf's ruling, 20 Dec 2026).
 * The words are the server's (`concessionLine`), and name a winner and a margin; `holes` are the ones on this screen, which a tap
 * changes before the club has them. Whether the line is still true of them is one question, asked here for all four screens.
 */
export function ConcessionBeneath({ match, holes, above = 0 }: {
  match: { holes: HoleResult[]; startHole?: number; concededLine?: string };
  holes: readonly HoleResult[];
  above?: number;
}) {
  if (!match.concededLine || !concessionLineHolds(match, holes)) return null;
  return (
    <p role="status" style={{ margin: `${above}px 0 0`, fontSize: 15, lineHeight: 1.5, overflowWrap: "anywhere" }}>
      {match.concededLine}
    </p>
  );
}

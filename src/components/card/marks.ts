import { scoreKind, type ScoreKind } from "@/lib/domain/score-payload";

/**
 * The card's mark classes, as a projection of `scoreKind`: the ONE answer to
 * "what is this score" (`score-payload.ts`). A threshold is never written
 * here. Circle = under par, double circle = eagle or better, square = bogey,
 * double square = double bogey or worse, nothing for par or no score.
 */
export function markClassFor(kind: ScoreKind | null): string {
  switch (kind) {
    case "albatross":
    case "eagle":
      return "ea";
    case "birdie":
      return "bi";
    case "bogey":
      return "bo";
    case "double":
    case "worse":
      return "db";
    default:
      return "";
  }
}

/** The mark class for one hole's strokes against par. */
export function markFor(strokes: number | null | undefined, par: number | null | undefined): string {
  return markClassFor(scoreKind(strokes, par));
}

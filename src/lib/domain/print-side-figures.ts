/**
 * THE STROKES A SIGN OR THE STARTING SHEET PRINTS (S3, H2 fault 6, 12 Dec 2026).
 *
 * In a one-ball format (foursomes, a scramble such as Texas) only the SIDE has a handicap and strokes (Rules of Handicapping 6.2a
 * and Appendix C): there is one ball and one card. The cart signs and the starting sheet printed each partner's own figures
 * instead, so a Texas side that plays off 5 read "PH 2" and "PH 5", and a foursomes side on 13 read "PH 3" and "PH 10" with no
 * line saying 13, while the scorecard in the same pack was right and a side that followed the sign could take a wrong net.
 *
 * ONE function says whose figures a printed row carries: the side's when the ball is shared and the player is on a side, the
 * player's own otherwise (a four-ball or a shamble has a ball each). It does no golf arithmetic: the side's figure is the one the
 * kit already priced for the scorecard (`PrintSide`).
 */
export interface PrintedFigures {
  playingHandicap: number;
  shots: number[];
  /** True when these are the side's, so the row can say so. */
  side: boolean;
}

export function printedFigures(
  own: { playingHandicap: number; shots: number[]; sideName: string },
  sides: ReadonlyArray<{ name: string; playingHandicap: number; shots: number[] }>,
  sharedBall: boolean,
): PrintedFigures {
  const side = sharedBall && own.sideName ? sides.find((s) => s.name === own.sideName) : undefined;
  return side
    ? { playingHandicap: side.playingHandicap, shots: side.shots, side: true }
    : { playingHandicap: own.playingHandicap, shots: own.shots, side: false };
}

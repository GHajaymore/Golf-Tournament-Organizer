/**
 * LEAGUE POINTS A PERSON TYPES (foundation audit D7): ONE rule, asked at the "use server" boundary of `saveScoring`.
 * A typed figure is a public endpoint's input: NaN, a negative, or a tie worth more than a win would be stored as sent
 * and re-rank every table. Returns the words to show where the press was, or null when the figures are sound.
 * Every argument is required. `maxPerMatch` 0 means no cap and is allowed.
 */
export type LeaguePointsInput = {
  winPts: number;
  tiePts: number;
  lossPts: number;
  holeRatioPts: number;
  bonusPts: number;
  maxPerMatch: number;
};

const LABELS: ReadonlyArray<readonly [keyof LeaguePointsInput, string]> = [
  ["winPts", "Points for a win"],
  ["tiePts", "Points for a halved match"],
  ["lossPts", "Points for a loss"],
  ["holeRatioPts", "Points per hole won"],
  ["bonusPts", "Bonus points"],
  ["maxPerMatch", "The most points a match can give"],
];

export function pointsProblem(p: LeaguePointsInput): string | null {
  for (const [key, label] of LABELS) {
    const v = p[key];
    if (typeof v !== "number" || !Number.isFinite(v)) return `${label} must be a number.`;
    if (v < 0) return `${label} can't be less than 0.`;
  }
  // The screen's word is Halve (ScoringClient's Win, Halve, Loss boxes), so the refusals say "halved" (D7).
  if (p.tiePts > p.winPts) return "A halved match can't be worth more than a win. Lower Halve or raise Win.";
  if (p.lossPts > p.tiePts) return "A loss can't be worth more than a halved match. Lower Loss or raise Halve.";
  return null;
}

/**
 * ONE COMPETITION OR A SEASON (B152-c, QA ruling of 30 Nov 2026): the Committee's own answer, stored on the event
 * (`Event.standingsOver`), never the kind word and never read back from round dates.
 *
 * Whether three Thursdays are one 54-hole competition or three competitions with a season table is not in the Rules of
 * play; it is the Terms of the Competition, which the Committee sets before play. The app asks it where the rounds are
 * made. The cadence only PREFILLS the control the secretary sees (`standingsOverFor`): what is stored is what was shown.
 *
 * "" is "never asked" (every event made before the column): the board keeps what it always did.
 */
import { isHeadToHead } from "@/lib/stage-types";
import { matchesAndCards, type AskedRound } from "./overall-rounds";
import { isStablefordFormat, isStablefordRound } from "./week-basis";

export type StandingsOver = "" | "competition" | "season";

/** The two answers a person gives; "" is only ever the absence of one. */
export const STANDINGS_OVER_CHOICES = ["competition", "season"] as const;

export function isStandingsOverChoice(v: unknown): v is "competition" | "season" {
  return v === "competition" || v === "season";
}

/** What a gap of this many days between rounds suggests: a week or more is a season; the same or next day is one competition. */
export const SEASON_GAP_DAYS = 7;

/**
 * THE PREFILL: the days between one round and the next (the "Then" control of the add-rounds form: 7 is every week, 14
 * every fortnight, 1 the next day, 0 the same day). Pure and total: a gap that is not a number is one competition, the
 * answer the Rules of Golf give where the Committee has said nothing. It is a SUGGESTION the secretary sees.
 */
export function standingsOverFor(everyDays: number): "competition" | "season" {
  return Number.isFinite(everyDays) && everyDays >= SEASON_GAP_DAYS ? "season" : "competition";
}

/**
 * A round added SINGLY has no "every": the gap is from the round before it. Both days must be known to suggest anything,
 * so a round with no date asks nothing of the cadence and returns null (the caller leaves the event unasked).
 */
export function standingsOverForGap(previousDay: string, nextDay: string): "competition" | "season" | null {
  const d = (s: string): number | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000 : null;
  };
  const a = d(previousDay);
  const b = d(nextDay);
  if (a === null || b === null) return null;
  return standingsOverFor(Math.abs(b - a));
}

/**
 * WHETHER THE ANSWER CHANGES ANYTHING, so whether it is shown: an event of several rounds that holds Stableford, where a
 * missed round costs the place or does not, or matches and cards, where it says which of them wins (`matchesAndCards`).
 */
export const standingsOverMatters = (rounds: readonly AskedRound[]): boolean =>
  rounds.length > 1 && (rounds.some((s) => isStablefordRound(s.scoringBasis, s.format)) || matchesAndCards(rounds));

/**
 * Whether ADDING these rounds is when to ask it: the form that adds them and the action that saves them, so what is shown is
 * what is stored. The rounds being added are Stableford, or with those there already they make matches and cards together.
 */
export const standingsOverAsked = (already: readonly AskedRound[], added: readonly AskedRound[]): boolean => {
  const all = [...already, ...added];
  return all.length > 1 && (added.some((s) => !isHeadToHead(s.type) && isStablefordFormat(s.format)) || matchesAndCards(all));
};

/** The words of the choice, once, for the form, the Rounds screen and the help (Golf Pro and UX Writer). */
export const STANDINGS_OVER_WORDS = {
  heading: "Overall result",
  competition: {
    label: "One competition",
    says: "One competition: every round counts. A player who misses a round has no overall place.",
  },
  season: {
    label: "A season",
    says: "A season: each round stands alone. A player who misses a round stays in the table.",
  },
  /** Added where the rounds are matches and cards together, which is where the answer says who wins. */
  matchesAndCards:
    "You have matches and cards. In one competition, the last of them to be played decides who wins. In a season, the way most of the rounds are scored decides it.",
} as const;

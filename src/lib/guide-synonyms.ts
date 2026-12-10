import { GOLF_TERMS, type GolfTerm } from "./domain/golf-terms";

/**
 * A GOLFER'S OTHER WORD (help audit fix 7, 8 Dec 2026). A secretary types the word the club says; the guide
 * says another. One table, here, of what a query word is also searched as. Read by `guide-search.ts`, which
 * ranks a hit on the query's OWN words above any hit found only through this table.
 *
 * Each row is ONE WAY: `said` is what is typed, `means` is what the guide is also searched for. Most rows
 * are one way on purpose: "scratch" (a golfer withdrawing) may find withdrawals, but "withdraw" must not
 * fill up with scratch (gross) play, and "draw" must not be widened to every tee sheet. A pair that really
 * reads both ways is written with `both`.
 *
 * The Golf Pro and the UX Writer read every row before it ships: a row that is not the same job is struck.
 * Where `golf-terms.ts` already holds a word for a country, the rows are DERIVED from it, not typed twice.
 */
export interface SynonymRow {
  readonly said: string;
  readonly means: string;
  /** An older pair the guide already searched as an equal (before this table): its hits keep their old rank. New rows rank BELOW the query's own words. */
  readonly equalRank?: boolean;
}

function both(a: string, b: string, equalRank = false): SynonymRow[] {
  return [
    { said: a, means: b, equalRank },
    { said: b, means: a, equalRank },
  ];
}

/** The words a club says for ONE golf term, across the countries, as pairs. A word inside another of them is dropped ("stroke" in "stroke play"). */
function acrossCountries(term: GolfTerm): SynonymRow[] {
  const words = [...new Set(Object.values(GOLF_TERMS[term]).map((w) => w.toLowerCase()))];
  const whole = words.filter((w) => !words.some((o) => o !== w && o.includes(w)));
  return whole.flatMap((a) => whole.filter((b) => b !== a).map((b) => ({ said: a, means: b })));
}

/** Typed by hand: the guide's own spelling against what a secretary says. Each said word is whole-word matched. */
export const SYNONYM_ROWS: readonly SynonymRow[] = [
  // What the guide and the screens already treated as one name.
  ...both("waiting list", "waitlist", true),
  ...both("tee times", "tee sheet", true),
  ...both("tee time", "tee sheet", true),
  ...both("sign off", "approve", true),
  ...both("scorecard", "card", true),
  ...both("payout", "prizes", true),
  ...both("play-off", "tie", true),
  ...both("playoff", "tie", true),
  ...both("offline", "no signal", true),
  ...both("dead phone", "battery", true),
  ...both("rain", "suspend", true),
  ...both("mistake", "wrong", true),
  ...both("ranking", "leaderboard", true),
  ...both("side game", "pot", true),
  ...both("tee times", "draw", true),
  ...both("pairings", "groups", true),
  ...both("no show", "no-show", true),
  // The cut.
  ...both("qualify", "cut", true),
  // "qualifier" is NOT here: in UK, Irish, Australian, NZ and South African golf it is a round that counts for the handicap.
  // Flights.
  ...both("division", "flight", true),
  // Leaving the field. "scratch" the verb only: it never widens a search for withdrawals.
  { said: "pull out", means: "withdraw", equalRank: true },
  { said: "drop out", means: "withdraw", equalRank: true },
  // The US / Canadian meaning ("scratch from the field"). In UK and Australian golf "scratch" is also a handicap; that reading ranks first (exact hits), this one below.
  { said: "scratch", means: "withdraw" },
  { said: "wd", means: "withdraw" },
  // The tee sheet, by the other names clubs give it.
  { said: "pairings", means: "tee sheet" },
  { said: "start sheet", means: "tee sheet" },
  // Tied players.
  { said: "tie-break", means: "countback" },
  { said: "tiebreak", means: "countback" },
  { said: "card play-off", means: "countback" },
  { said: "card playoff", means: "countback" },
  // The allowance.
  // A bare "percentage" is not here: it is as often a prize split.
  { said: "handicap %", means: "allowance" },
  // Knockouts.
  ...both("bracket", "knockout"),
  { said: "matchplay draw", means: "knockout" },
  { said: "match play draw", means: "knockout" },
  // Money, scoring and carts, by the word a club uses.
  { said: "sweepstake", means: "prizes" },
  { said: "sweep", means: "prizes" },
  { said: "buy-in", means: "entry fee" },
  { said: "marker", means: "scorer" },
  // Derived from the club's own words (`golf-terms.ts`): league / society, medal / stroke play, outing / golf day.
  ...acrossCountries("community"),
  ...acrossCountries("strokeCompetition"),
  ...acrossCountries("outing"),
  ...acrossCountries("cart"),
  ...acrossCountries("carts"),
];

import { balances, combinedBalances, shareOf, paymentsOf, type Expense, type Net } from "@/lib/domain/expenses";
import { splitExactly, settle } from "@/lib/domain/money";
import { matchBetNets, nassauNets } from "@/lib/domain/derived-games";
import type { MatchEnding } from "@/lib/domain/match-ending";
import type { HoleResult } from "@/lib/domain/types";

/**
 * Which generation of the money rules produced a number.
 *
 * TourneyHQ records money. A player is told they owe £23.50, hands it over,
 * and the payment is written down — but the £23.50 itself is worked out LIVE,
 * every time the screen is opened, from the expenses, the skins and the side
 * games as they stand at that moment. So when a rule is later corrected, and
 * they are (the combination sweep in matrix.test.ts exists because they were),
 * the same ledger quietly starts answering a different number. The payment on
 * file then looks like an underpayment against a total nobody remembers being
 * told, and there is nothing anywhere that says which set of rules produced
 * the figure the money was actually handed over against.
 *
 * WHY THIS IS NOT A CONSTANT SOMEBODY BUMPS. The obvious shape is
 * `const RULES_VERSION = 3`, incremented by hand when the rules change. That
 * is precisely the thing this codebase has learned not to build: a guard you
 * must remember to invoke is a guard that will be forgotten, and the one time
 * it is forgotten is the one time it mattered — a rule changed, the version
 * did not, and two generations of results now claim to be the same one.
 *
 * So the version IS THE ANSWER THE RULES GIVE. A fixed, deliberately awkward
 * ledger is run through the real functions and the outcome is hashed. Change
 * how a share is apportioned, how a remainder is allocated, how debts are
 * netted or who pays whom, and the hash moves on its own. Leave the behaviour
 * alone — rename things, add comments, refactor the internals — and it does
 * not. That is the correct sensitivity: it tracks what the rules DO, which is
 * the only thing a recorded payment cares about.
 *
 * `moneyRulesVersion` is checked against a recorded value in its test, so a
 * behaviour change cannot land silently: the suite fails and somebody has to
 * write down what moved and why.
 */

/** FNV-1a, the same digest `cardRevision` uses. Short, stable, not a secret. */
function digest(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(36);
}

/**
 * A ledger chosen to be awkward in every way the rules can be wrong.
 *
 * Not a tidy four-ball with round numbers — that agrees with almost any
 * implementation. Every row here exists to pin down one decision:
 *
 *  - `buggies` is 4001p over three people, so it cannot divide evenly and the
 *    remainder has to land SOMEWHERE. Which player gets the odd penny is a
 *    rule, and a silent change to it is exactly this file's reason to exist.
 *  - `caddie` carries weights 3:1, so a change from even-split to weighted
 *    (or a change in how weight zero is treated) shows up.
 *  - `dinner` is paid by two people via `payments`, not one `paidBy`, which is
 *    a different code path and a common source of sign errors.
 *  - `refund` is negative, pinning the decision that a refund is the magnitude
 *    split and then negated.
 *  - `lodging` names a player in `shares` who paid nothing, so the debt has a
 *    direction to get backwards.
 */
const LEDGER: Expense[] = [
  {
    id: "e1",
    description: "buggies",
    amountCents: 4001,
    paidBy: "ana",
    shares: [
      { playerId: "ana", weight: 1 },
      { playerId: "bo", weight: 1 },
      { playerId: "cy", weight: 1 },
    ],
  },
  {
    id: "e2",
    description: "caddie",
    amountCents: 9000,
    paidBy: "bo",
    shares: [
      { playerId: "ana", weight: 3 },
      { playerId: "bo", weight: 1 },
    ],
  },
  {
    id: "e3",
    description: "dinner",
    amountCents: 12345,
    paidBy: "cy",
    payments: [
      { playerId: "cy", amountCents: 8000 },
      { playerId: "dee", amountCents: 4345 },
    ],
    shares: [
      { playerId: "ana", weight: 1 },
      { playerId: "bo", weight: 1 },
      { playerId: "cy", weight: 1 },
      { playerId: "dee", weight: 1 },
    ],
  },
  {
    id: "e4",
    description: "refund",
    amountCents: -2500,
    paidBy: "ana",
    shares: [
      { playerId: "ana", weight: 1 },
      { playerId: "dee", weight: 1 },
    ],
  },
  {
    id: "e5",
    description: "lodging",
    amountCents: 30000,
    paidBy: "dee",
    shares: [
      { playerId: "ana", weight: 2 },
      { playerId: "bo", weight: 2 },
      { playerId: "cy", weight: 1 },
      { playerId: "dee", weight: 0 },
    ],
  },
];

/** Winnings and losses from the games, which net against the ledger. */
const GAME_NETS: Net[] = [
  { playerId: "ana", netCents: -1500 },
  { playerId: "bo", netCents: 2500 },
  { playerId: "cy", netCents: -3000 },
  { playerId: "dee", netCents: 2000 },
];

const FIELD = ["ana", "bo", "cy", "dee"];

/**
 * Every money rule, exercised, flattened to a string.
 *
 * The per-expense maps are included as well as the final transfers: two
 * different apportionments can coincidentally net to the same transfers on one
 * fixture, and a version that missed that would be claiming a rule had not
 * changed when it had.
 */
function fingerprint(): string {
  const parts: string[] = [];

  for (const e of LEDGER) {
    parts.push(`share:${e.id}:${[...shareOf(e)].sort().map(([p, c]) => `${p}=${c}`).join(",")}`);
    parts.push(`paid:${e.id}:${[...paymentsOf(e)].sort().map(([p, c]) => `${p}=${c}`).join(",")}`);
  }

  const expenseNets = balances(LEDGER, FIELD);
  parts.push(`net:${expenseNets.map((n) => `${n.playerId}=${n.netCents}`).join(",")}`);

  const combined = combinedBalances(expenseNets, GAME_NETS);
  parts.push(`combined:${combined.map((n) => `${n.playerId}=${n.netCents}`).join(",")}`);

  parts.push(
    `transfers:${settle(combined).map((t) => `${t.fromPlayerId}>${t.toPlayerId}=${t.cents}`).join(",")}`,
  );

  // Remainder allocation, pinned directly rather than only through the ledger:
  // it is the rule most likely to change by one penny and least likely to show
  // up in a net that rounds back to the same place.
  parts.push(`split:${splitExactly(1000, [1, 1, 1]).join(",")}`);
  parts.push(`split:${splitExactly(4001, [3, 2, 1]).join(",")}`);
  parts.push(`split:${splitExactly(7, [1, 1, 1, 1, 1]).join(",")}`);
  // Equal remainders that floating point once told apart (2026-11-09): a $5
  // skins game of three, skins 1 / 1 / 7, every remainder exactly two-thirds.
  parts.push(`split:${splitExactly(1500, [1, 1, 7]).join(",")}`);

  // A side game between UNEVEN sides at an odd stake (8 Nov 2026): who takes
  // the odd cent when two share what one put in is a rule of its own, and the
  // ledger above never reaches it. Both directions, so the winning pair and the
  // losing pair are each pinned, and one Nassau, which pays per segment.
  const allA: HoleResult[] = Array(18).fill("A");
  const allB: HoleResult[] = Array(18).fill("B");
  // Every field of how a match ended, as it is where the match simply finished on its card.
  const asPlayed: MatchEnding = { concededBy: null, absent: false, levelPlaysOn: false, roundClosed: false, cardStands: false, playOff: null };
  const sides = (n: Net[]) => n.map((x) => `${x.playerId}=${x.netCents}`).join(",");
  parts.push(`sides:${sides(matchBetNets({ matchId: "m1", sideA: ["bo", "ana"], sideB: ["cy"], holes: allA, startHole: 1, ending: asPlayed, stakeCents: 1001 }))}`);
  parts.push(`sides:${sides(matchBetNets({ matchId: "m2", sideA: ["ana", "bo", "cy"], sideB: ["dee", "ed"], holes: allB, startHole: 1, ending: asPlayed, stakeCents: 7 }))}`);
  parts.push(`sides:${sides(nassauNets({ matchId: "n1", sideA: ["cy"], sideB: ["bo", "ana"], holes: allB, startHole: 1, ending: asPlayed, stakeCents: 333 }))}`);
  // A match off the 10th (12 Dec 2026), 5 up on the 5th green with 6 to 9 still to play: it pays, where the same card
  // read from the 1st is still being played. Both, so the order a match is read in is pinned.
  const offTheTenth: HoleResult[] = [..."HHHHH....AAAAAHHHH"].map((h) => (h === "." ? null : (h as HoleResult)));
  for (const startHole of [10, 1]) {
    parts.push(`sides:${sides(matchBetNets({ matchId: "m3", sideA: ["ana"], sideB: ["bo"], holes: offTheTenth, startHole, ending: asPlayed, stakeCents: 1000 }))}`);
  }

  // Ana 3 up on the 12th when bo concedes (12 Dec 2026): the match, and the Nassau's undecided back nine and eighteen.
  const conceded = { matchId: "m4", sideA: ["ana"], sideB: ["bo"], holes: [...allA.slice(0, 3), ...Array(8).fill("H"), ...Array(7).fill(null)] as HoleResult[], startHole: 1, ending: { ...asPlayed, concededBy: "B" as const }, stakeCents: 1000 };
  parts.push(`sides:${sides(matchBetNets(conceded))};${sides(nassauNets(conceded))}`);
  // The same match once a phone has sent bo the 12th to the 18th (25 Dec 2026): his card wins it, and the concession still decides.
  const sentLate = { ...conceded, matchId: "m5", holes: [...conceded.holes.slice(0, 11), ...Array(7).fill("B")] as HoleResult[] };
  parts.push(`sides:${sides(matchBetNets(sentLate))};${sides(nassauNets(sentLate))}`);
  // A LEVEL CARD, AND A PAIR THAT WAS NOT THERE (the Golf Pro's cases 1, 2, 4 and 11, 25 Dec 2026). Ana 2 up after sixteen when bo
  // concedes, and his 17 and 18 arrive late: where a level match plays on, and where it stays level. Then the same two level after
  // eighteen with nobody conceding, and a play-off Ana won. Last, bo's side does not turn up and five holes of theirs arrive.
  const level: HoleResult[] = [..."AHHHHHHHHAHHHHHHBB"].map((h) => h as HoleResult);
  const fiveLate = [...allB.slice(0, 5), ...Array(13).fill(null)] as HoleResult[];
  const endings: Array<[string, HoleResult[], MatchEnding]> = [
    ["m6", level, { ...asPlayed, concededBy: "B", levelPlaysOn: true, playOff: "to-come" }],
    ["m7", level, { ...asPlayed, concededBy: "B" }],
    ["m8", level, { ...asPlayed, levelPlaysOn: true, playOff: "A" }],
    ["m9", fiveLate, { ...asPlayed, concededBy: "B", absent: true }],
  ];
  for (const [matchId, holes, ending] of endings) {
    const bet = { matchId, sideA: ["ana"], sideB: ["bo"], holes, startHole: 1, ending, stakeCents: 1000 };
    parts.push(`sides:${sides(matchBetNets(bet))};${sides(nassauNets(bet))}`);
  }

  return parts.join("|");
}

/**
 * The current generation of the money rules, as a short stable token.
 *
 * Stamped onto anything that records a computed money figure, so a row can
 * always answer "which rules said this?".
 */
export function moneyRulesVersion(): string {
  return `m${digest(fingerprint())}`;
}

/** The fingerprint itself, for a test that needs to say WHAT moved. */
export function moneyRulesFingerprint(): string {
  return fingerprint();
}

import { isStablefordFormat, isStablefordRound, weekBasis } from "./domain/week-basis";
import { findFormat, needsTeams } from "./formats";
import type { CountbackRounds, NetCountbackMethod } from "./domain/stroke-countback";
import { tiebreakerLabel, type TiebreakerKey } from "@/lib/domain/types";
import { levelMatchIs, type MatchTiebreakKey } from "@/lib/domain/match-tiebreak";
import { levelMatchLine } from "@/lib/domain/tie-words";
import { isHeadToHead, roundIsStroke, lookupStageType } from "@/lib/stage-types";
import { cutRuleWords, type CutTieRule } from "@/lib/domain/cut-ready";
import { cutTieRuleWords, type CutRule, type CutLineKind } from "@/lib/domain/cut";
import { individualAllowanceFor, isSinglesMatchRound, singlesMatchAllowance, teamAllowanceWords } from "@/lib/round-allowance";

/**
 * The rules a competition actually runs under, in the three tiers a golfer
 * meets them.
 *
 * This mirrors the real hierarchy, which is not one document but three, applied
 * in order of increasing specificity:
 *
 *   1. THE RULES OF GOLF — how the game is played. Published by the USGA and
 *      The R&A jointly. (Not the PGA: that is an association of professionals,
 *      and a "PGA hard card" is a tier-2 document, not a rules book. Getting
 *      this wrong in front of a committee is the fastest way to lose them.)
 *      The Rules of Handicapping sit here too — separately published again, and
 *      the source of course handicap and format allowances.
 *
 *   2. THE TERMS OF THE COMPETITION — what this tournament has decided within
 *      those rules: format, allowance, how ties break, where the cut falls.
 *      DERIVED, not typed. The app already holds every one of these as
 *      configuration, so it can state them rather than ask an organizer to
 *      write them out and keep them in step. This is the tier nobody else
 *      generates, and it is the one a committee is obliged to publish.
 *
 *   3. LOCAL RULES — the club's own, for its course. Optional, free text,
 *      because they are about ground under repair and internal out of bounds
 *      and no schema will ever anticipate them.
 *
 * Tier 1 is cited and linked, never reproduced: the Rules are © USGA and R&A,
 * and copying them in would also go stale silently as they are revised.
 */

export type RuleTier = "rules-of-golf" | "tournament" | "local";

export type RuleSource = "rules-of-golf" | "committee-procedures" | "handicapping";

export interface RuleRef {
  key: string;
  /** As the publisher numbers it, e.g. "3.3b". */
  number: string;
  /** The publisher's heading, not our paraphrase. */
  title: string;
  source: RuleSource;
  url: string;
  /** One line, in our words, on why this app cites it. */
  why: string;
  /** ISO date a human last verified the reference. */
  reviewed: string;
}

export const RULE_SOURCE_LABEL: Record<RuleSource, string> = {
  "rules-of-golf": "Rules of Golf",
  "committee-procedures": "Committee Procedures",
  handicapping: "Rules of Handicapping",
};

export const TIER_LABEL: Record<RuleTier, string> = {
  "rules-of-golf": "Rules of Golf",
  tournament: "Tournament rules",
  local: "Course rules",
};

/** Tier 1 — cited, curated by hand, never generated. */
export const RULES: Record<string, RuleRef> = {
  scorecardCertification: {
    key: "scorecardCertification",
    number: "3.3b",
    title: "Scoring in Stroke Play",
    source: "rules-of-golf",
    url: "https://www.usga.org/rules/rules-and-decisions.html#!rule-03",
    why:
      "The marker certifies the hole scores and the player certifies their own card before it is returned. It is why approval here is two steps and not one.",
    reviewed: "2026-08-11",
  },
  decidingTies: {
    key: "decidingTies",
    number: "5A(6)",
    title: "How Ties Will Be Decided",
    source: "committee-procedures",
    url: "https://www.usga.org/rules/rules-and-decisions.html#!ruletype=co",
    why:
      "The method for breaking a tie has to be set before play, not chosen once there is a tie to break.",
    reviewed: "2026-08-11",
  },
  fourBall: {
    key: "fourBall",
    number: "23",
    title: "Four-Ball",
    source: "rules-of-golf",
    url: "https://www.usga.org/rules/rules-and-decisions.html#!rule-23",
    why: "Each partner plays their own ball and the side's score is the better of the two.",
    reviewed: "2026-08-11",
  },
  foursomes: {
    key: "foursomes",
    number: "22",
    title: "Foursomes (Alternate Shot)",
    source: "rules-of-golf",
    url: "https://www.usga.org/rules/rules-and-decisions.html#!rule-22",
    why: "Partners alternate strokes, and which of them tees off is fixed by hole, not by choice.",
    reviewed: "2026-08-11",
  },
  stableford: {
    key: "stableford",
    number: "21.1",
    title: "Stableford",
    source: "rules-of-golf",
    url: "https://www.usga.org/rules/rules-and-decisions.html#!rule-21",
    why: "Points are awarded against a fixed target per hole, and a hole not completed scores zero.",
    reviewed: "2026-08-11",
  },
  matchPlay: {
    key: "matchPlay",
    number: "3.2",
    title: "Match Play",
    source: "rules-of-golf",
    url: "https://www.usga.org/rules/rules-and-decisions.html#!rule-03",
    why: "A match is won by holes, and is over once a side leads by more holes than remain.",
    reviewed: "2026-08-11",
  },
  handicapAllowance: {
    key: "handicapAllowance",
    number: "Appendix C",
    title: "Handicap Allowances",
    source: "handicapping",
    url: "https://www.usga.org/handicapping/roh/2020-rules-of-handicapping.html",
    why:
      "The percentage applied to a course handicap depends on the format — 95% for individual stroke play, 85% for a four-ball at stroke play, 50% of the pair for foursomes — and is taken before the course handicap is rounded. Handicapping, not the Rules of Golf.",
    reviewed: "2026-08-11",
  },
  courseHandicap: {
    key: "courseHandicap",
    number: "Rule 6",
    title: "Course Handicap and Playing Handicap",
    source: "handicapping",
    url: "https://www.usga.org/handicapping/roh/2020-rules-of-handicapping.html",
    why: "Converts a Handicap Index to strokes at the tees actually played, which is what the card allocates.",
    reviewed: "2026-08-11",
  },
};

export function ruleFor(key: string): RuleRef | null {
  return RULES[key] ?? null;
}

/**
 * THE RULES THIS TOURNAMENT ACTUALLY PLAYS UNDER, AND THE REST.
 *
 * The player's screen listed all eight, so a stroke-play medal offered Four-
 * Ball, Foursomes and Match Play — three rules that cannot apply to the round
 * in the player's hand — in a list the two that do were buried in.
 *
 * "Relevant" is not a judgement made here: it is the rules the tournament's
 * own published terms CITE, which `tournamentTerms` derives from the
 * configuration. So a four-ball round lists Four-Ball because its format line
 * points at it, and nothing has to be kept in step by hand.
 *
 * The rest are still on the screen, behind a disclosure — a player looking up
 * Foursomes because next month's outing is one should find it, and a rule the
 * app has decided not to show is a rule a player cannot reach.
 */
export function rulesInPlay(citedKeys: readonly (string | undefined)[]): {
  inPlay: RuleRef[];
  rest: RuleRef[];
} {
  const cited = new Set(citedKeys.filter((k): k is string => !!k && k in RULES));
  const all = Object.values(RULES);
  return {
    inPlay: all.filter((r) => cited.has(r.key)),
    rest: all.filter((r) => !cited.has(r.key)),
  };
}

/* ── Tier 2: the terms of this competition, derived ────────────────────────
   Read off the configuration rather than typed by an organizer, so the
   published terms and the way the app actually scores cannot disagree. That
   divergence is the entire failure mode of a hand-written hard card. */

export interface TermItem {
  label: string;
  value: string;
  /** The tier-1 rule this term is exercising a choice under, if there is one. */
  rule?: string;
}

export interface TermsInput {
  format: string;
  type: string;
  holes: number;
  /** `Stage.nine`: which nine a nine-hole round is played on, so extra holes are said to start where they do. */
  nine: string;
  scoringBasis: string;
  handicapAllowance: number;
  /** The committee's own split for a team round (`Stage.allowanceWeights`), none when empty. */
  allowanceWeights?: number[];
  countBest: number;
  /**
   * A Best Ball round's sides as drawn, for the allowance line (S7): `bestBallSheetFacts`. Absent or null
   * before the sides are drawn, and for any other round: the sheet then says the figure for a pair.
   */
  bestBall?: { sizes: readonly number[]; countBest: number; pinned: boolean } | null;
  /** The club's steps for players level in a TABLE (`Event.tiebreakers`): a round robin's only. */
  tiebreakers: TiebreakerKey[];
  /**
   * The club's answer for a round-robin MATCH all square (`parseMatchTiebreakers(event.matchTiebreakers)`), none for "stays
   * halved". Required, so the sheet cannot leave out how a level match is settled.
   */
  matchTie: readonly MatchTiebreakKey[];
  /** The team that holds the cup and keeps it level (`Event.cupHolderGroupId`), "" where none is named. */
  cupHolder: string;
  /** The cut made after this round (`cutAfterRound`), or null for none. */
  cutAfter: { rule: CutRule; ties: boolean; tieRule?: CutTieRule | null; decidedOn?: CutLineKind | null; into?: string | null } | null;
  /** The points this round hands the next (`carryAfterRound`), or null for none: never the round's own setting, which is what came IN. */
  carryAfter: { pct: number; into: string | null } | null;
  /**
   * How a net stroke round is counted back in THIS event and format: `netCountbackMethodOn(event, format)`.
   * Required, so the sheet cannot state the fractions for an event the board counts back hole by hole.
   */
  netCountback: NetCountbackMethod;
  /**
   * Whether the board sums several stroke rounds, and so counts back on the better LAST ROUND first —
   * `EventState.countbackRounds`, the board's own answer (9 Dec 2026, #1653).
   * Required, so the sheet cannot state the one-round ladder for a 36-hole event the board decides on round 2.
   */
  countbackRounds: CountbackRounds;
}

/** Which tier-1 rule a format is played under, where one names it directly. */
export function ruleForFormat(format: string): string | undefined {
  const f = format.toLowerCase();
  if (f.includes("four-ball") || f.includes("fourball")) return "fourBall";
  if (f.includes("foursome") || f.includes("greensome")) return "foursomes";
  if (f.includes("match")) return "matchPlay";
  return undefined;
}

/**
 * The competition's own terms, in the order a committee would post them.
 *
 * Only states what has actually been decided: a term left at its default is
 * omitted rather than asserted, because publishing "handicap allowance 0%"
 * when nobody set one reads as a decision and is not.
 */
export function tournamentTerms(input: TermsInput): TermItem[] {
  const out: TermItem[] = [];

  /**
   * The round's TYPE follows the format only where it says something the format
   * does not: "Match Play · Round Robin" and "Match Play · Bracket Stage" are
   * different competitions. After a stroke round it says nothing — the member's
   * rules sheet read "Stroke Play · Stroke Play Round" — and after a points
   * format it reads as a contradiction ("Stableford · Stroke Play Round").
   *
   * And in the words the app shows a person — "Round robin", "Bracket" — not
   * the stored key ("Bracket Stage"), which is how it read on the knockout.
   */
  const typeSaysMore = !!input.type && input.type !== input.format && input.type !== "Stroke Play Round";
  const typeName = lookupStageType(input.type)?.label ?? input.type;
  out.push({
    label: "Format",
    value: `${input.format}${typeSaysMore ? ` · ${typeName}` : ""}`,
    rule: ruleForFormat(input.format),
  });

  out.push({ label: "Holes", value: String(input.holes) });

  if (input.scoringBasis) {
    /**
     * THE FORMAT AND THE BASIS SAY DIFFERENT THINGS, and this line has to
     * carry both.
     *
     * A Stableford competition is decided on POINTS, and gross/net only says
     * whether handicap strokes are applied while computing them. Reading the
     * basis alone, this told a member of the seeded club's Thursday league —
     * `format: "Stableford"`, `scoringBasis: "net"` — that the round was
     * scored on "Net", on the one screen in the app whose entire job is to
     * tell them the terms they are playing under. It also withheld the
     * Stableford RULE reference from every such round.
     *
     * "Stableford (net)" rather than either alone, because a player needs both
     * halves: what wins, and whether they get their shots.
     */
    const stableford = isStablefordRound(input.scoringBasis, input.format);
    // A Stableford FORMAT is always played off handicap (2026-09-28) — a row
    // stored "gross" before `basisFor` existed was scored net all along.
    const allocation = isStablefordFormat(input.format)
      ? "net"
      : input.scoringBasis === "gross" ? "gross" : input.scoringBasis === "both" ? "gross and net" : "net";
    out.push({
      label: "Scoring",
      value: stableford
        ? `Stableford (${allocation})`
        : input.scoringBasis === "net"
          ? "Net"
          : input.scoringBasis === "both"
            ? "Gross and net"
            : "Gross",
      rule: stableford ? "stableford" : undefined,
    });
  }

  /**
   * AN INDIVIDUAL NET ROUND ALWAYS SAYS ITS ALLOWANCE, the committee's or the
   * Rules' own. This line was printed only when a committee had set a figure,
   * so a medal at the usual 95% told its players how it was scored and how ties
   * were settled and never that their playing handicap was 95% of their course
   * handicap — the one figure a player works out for themselves on the tee.
   *
   * AND SO DOES A NET ROUND OF SINGLES MATCHES (ruling 2 of RD-08, 14 Dec 2026), in a sentence of its own: the share is
   * taken of both, and only the higher handicap is given strokes. Asked first: a knockout still stored on Stroke Play is
   * played in matches. A gross match gives none and has no line.
   */
  const match = singlesMatchAllowance(input);
  const individual = isSinglesMatchRound(input) ? null : individualAllowanceFor(input);
  const teamSaid = teamAllowanceWords({ ...input, allowanceWeights: input.allowanceWeights ?? [] }, input.bestBall ?? null);
  if (match) {
    out.push({
      label: "Handicap allowance",
      value: `${match.allowance}% of course handicap${match.overridden ? ", set by the committee" : ""}. The higher handicap gets the difference.`,
      rule: "handicapAllowance",
    });
  } else if (individual) {
    out.push({
      label: "Handicap allowance",
      value: `${individual.allowance}% of course handicap${individual.overridden ? ", set by the committee" : ""}`,
      rule: "handicapAllowance",
    });
  } else if (teamSaid) {
    // A TEAM round always says what it plays off, and whose figure it is (J21).
    out.push({ label: "Handicap allowance", value: teamSaid, rule: "handicapAllowance" });
  } else if (input.handicapAllowance > 0 && !isSinglesMatchRound(input)) {
    out.push({
      label: "Handicap allowance",
      value: `${input.handicapAllowance}% of course handicap`,
      rule: "handicapAllowance",
    });
  }

  if (input.countBest > 0) {
    out.push({
      label: "Balls counting",
      value: `Best ${input.countBest} of the side's scores on each hole`,
    });
  }

  /**
   * TIES ARE BROKEN DIFFERENTLY ON A CARD AND IN A MATCH, and this printed the
   * match chain for both.
   *
   * `tiebreakers` is the EVENT's configured chain and every key in it is a
   * match-play concept — head-to-head, most wins, holes-won ratio, fewest
   * holes lost. `computeStandings` is the only thing that applies them. A
   * STROKE round is separated by `stroke-countback.ts` instead, which is not
   * configurable and does not consult that list at all.
   *
   * So on a medal this was stating rules the app does not use, and could not:
   * "head-to-head result" between two players who are not playing each other
   * is not a tiebreak, it is a category error. Read off `/me/rules` on the
   * Demo Cup on 2026-09-12, on a Stroke Play Round:
   *
   *     Ties  Head-to-head result, then Hole differential (won − lost),
   *           then Fewest holes lost, then Lower handicap, …
   *
   * This is the sheet a club publishes and the screen a player checks before
   * signing. Both rules screens build it from here, so deciding it here is
   * what stops them disagreeing.
   *
   * The countback ladder is quoted from `stroke-countback.ts` rather than
   * invented: last nine, last six, last three, final hole — starting at the
   * last six for a nine-hole round, because a "last nine" of a nine is the
   * number that was already equal.
   *
   * AND A MATCH THAT IS NOT IN A TABLE HAS NO CHAIN EITHER (ruling 1 of RD-08,
   * 14 Dec 2026). A knockout, a single match and a cup session printed the
   * round robin's steps, "head-to-head result" between two players who meet
   * once. Asked by the round's TYPE and first of all: what becomes of a level
   * match is `levelMatchIs`, the function that settles it, and its words are
   * `levelMatchLine`'s.
   */
  const gross = input.scoringBasis.trim().toLowerCase() === "gross";
  const sides = needsTeams(input.format);
  const level = levelMatchLine({ type: input.type, holes: input.holes, nine: input.nine, gross, sides }, input.matchTie);
  if (isHeadToHead(input.type) && levelMatchIs(input.type) !== "countback") {
    out.push({ ...level, rule: "matchPlay" });
    if (input.type === "Team Session" && input.cupHolder) {
      out.push({ label: "If the cup is level", value: `${input.cupHolder} hold the cup and keep it.`, rule: "decidingTies" });
    }
  } else if (roundIsStroke(input.type, input.format)) {
    /**
     * And on NET scores, what comes off each step (2026-11-09): an individual
     * net medal counts back by fractions of the playing handicap (Committee
     * Procedures 5A(6)) — ½, ⅓, ⅙ and 1/18 over eighteen; ⅔, ⅓ and 1/9 over
     * nine. So does a side playing one ball (12 Dec 2026). Where each partner
     * plays a ball the net is read hole by hole (the strokes as the stroke
     * index applied them, which the guidance keeps for four-ball stroke play),
     * Stableford counts back on points, and an event created before the change
     * keeps hole by hole (`netCountbackMethodFor`).
     */
    const byFractions =
      input.netCountback === "fractions" &&
      weekBasis(input.scoringBasis, input.format) === "net" &&
      (!needsTeams(input.format) || findFormat(input.format).ball === "single");
    out.push({
      label: "Ties",
      value:
        // Short enough to read on a phone (2026-10-06); the ladder is the one
        // `stroke-countback.ts` applies. Over several rounds the better last
        // round comes first (9 Dec 2026), its own sentence so none reaches 12 words.
        (input.countbackRounds === "several rounds"
          ? `Countback: the better last round first. Then its last ${input.holes === 9 ? "6" : "9, 6"}, 3 and final hole.`
          : input.holes === 9
            ? "Countback: last 6 and 3 holes, then the final hole."
            : "Countback: last 9, 6 and 3 holes, then the final hole.") +
        " A tie after that is shared.",
      rule: "decidingTies",
    });
    /**
     * The fractions are their OWN line, not a second sentence of "Ties": the
     * two together were 31 words in one block, past the player screens' limit
     * (no sentence of 12 words, no block of 25 — `player-words.spec.ts`,
     * round G584-1, 2026-11-10).
     */
    if (byFractions) {
      out.push({
        label: "Net countback",
        // Over several rounds the last round's step comes first, with all of the handicap off (9 Dec 2026).
        value:
          input.countbackRounds === "several rounds"
            ? `Handicap off: all of it on the round. Then ${input.holes === 9 ? "⅔, ⅓ and 1/9" : "½, ⅓, ⅙ and 1/18"}.`
            : input.holes === 9
              ? "With ⅔, ⅓ and 1/9 of the playing handicap off."
              : "With ½, ⅓, ⅙ and 1/18 of the playing handicap off.",
        rule: "decidingTies",
      });
    }
  } else if (input.tiebreakers.length) {
    out.push({
      label: "Ties",
      value: input.tiebreakers.map((t) => tiebreakerLabel(t)).join(", then "),
      rule: "decidingTies",
    });
  } else {
    // No tie-breakers is an answer, and a player level with somebody is owed
    // it as much as any other: the sheet used to print nothing here.
    out.push({
      label: "Ties",
      value: "Not broken — players level on points share the place.",
      rule: "decidingTies",
    });
  }

  // A round robin of matches has two ties to settle: level in its table (above), and one match all square.
  if (input.type === "Round Robin" && (sides || isSinglesMatchRound(input))) out.push({ ...level, rule: "matchPlay" });

  /**
   * The cut made after THIS round, as the engine will make it, and no other.
   *
   * A bracket's field is the event's qualifiers, so a cut set on one changes
   * nothing — but it was still printed here, and this is the sheet a club
   * publishes to its players. It read "Top 8 advance to the next round" while
   * the draw seeded two per flight. The players are entitled to a rules sheet
   * that describes the competition they are in.
   *
   * And it is the NEXT round's cut (2026-10-14). This read the round being
   * played's own setting, which is the cut INTO it: nothing was printed while
   * round 1 was played, and once round 2 began the sheet promised a cut that
   * had already been made. It also left out "in each flight" and "and ties",
   * so a ninth player level on the line read as going home. See `cutAfterRound`.
   */
  if (input.cutAfter) {
    out.push({
      label: "Cut",
      // And how a tie for the last place is settled, where it is not "and
      // ties" — the committee's published method (2026-10-23).
      // To the round it feeds by name where that is not the next one: a medal
      // between a round robin and its cut does not decide it (`cutAfterRound`).
      value: `${cutRuleWords(input.cutAfter.rule, input.cutAfter.ties)} advance to ${input.cutAfter.into || "the next round"}${
        input.cutAfter.tieRule && input.cutAfter.tieRule !== "ties"
          ? `. ${cutTieRuleWords(input.cutAfter.tieRule, input.cutAfter.decidedOn ?? "card")}`
          : ""
      }`,
    });
  }

  if (input.carryAfter) {
    out.push({
      label: "Carry forward",
      value: `${input.carryAfter.pct}% of this round's points carry into ${input.carryAfter.into ?? "the next round"}`,
    });
  }

  out.push({
    label: "Scorecards",
    value: "Signed by marker and player, then approved by the committee",
    rule: "scorecardCertification",
  });

  return out;
}

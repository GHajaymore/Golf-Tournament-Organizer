// Golf format catalog for the Round builder. Extensible — add entries here and
// they appear everywhere the format picker is used.
//
// Each entry carries enough structure for the rest of the app to work out what
// a format actually *needs*, rather than special-casing names all over the
// codebase. Two properties do most of that work:
//
//   sideSize — 1 is an individual format; anything more needs teams.
//   ball     — "individual" means every player keeps their own card and the
//              side's score is derived per hole (best ball, four-ball).
//              "single" means the side plays one ball and there is exactly one
//              card for the whole side (foursomes, scramble).
//
// That second distinction is the one that decides the scorecard shape, so it
// is worth getting right before any UI is built on top of it.

import { SCRAMBLE_WEIGHTS_2, SCRAMBLE_WEIGHTS_3, SCRAMBLE_WEIGHTS_4 } from "./domain/team";
import type { MatchEntryMode } from "./domain/match-entry";

export type ScoringFamily = "match" | "stroke" | "points" | "team";

/** Whether each player keeps a card, or the side shares one. */
export type BallFormat = "individual" | "single";

/** Which scoring engine resolves a round of this format. */
export type ScoringEngine =
  | "match"
  | "stroke"
  | "stableford"
  | "modified-stableford"
  | "skins"
  | "nassau"
  | "team-aggregate"
  | "team-single";

export interface GolfFormat {
  name: string;
  desc: string;
  /** Broad scoring family, for engines/UI hints. */
  family: ScoringFamily;
  /**
   * Players per side, and the size the automatic draw AIMS FOR.
   *
   * 1 is an individual format and needs no team. This is the DEFAULT, not the
   * floor: a scramble is drawn into fours because that is how a charity day is
   * run, and is still a legal scramble with three.
   */
  sideSize: number;
  /**
   * Lower bound where the format allows a range. Defaults to `sideSize`.
   *
   * SEPARATE FROM `sideSize` BECAUSE THE TWO GENUINELY DIFFER, and conflating
   * them made the app contradict its own draw. `sideSizeRange` returned
   * `min: sideSize`, so a scramble's minimum was 4 — while `snakeDraw`, given
   * an ordinary field, produces sides of 3 and 2:
   *
   *     14 players -> [3, 3, 4, 4], and `teamProblems` called two of them
   *                   "has 3 of 4 players"
   *      5 players -> [3, 2], both reported broken
   *
   * The organizer had no remedy: the app had drawn the field itself and then
   * declared its own answer faulty. And `weightsBySideSize` on both scramble
   * entries already carried allowances for sides of 2, 3 and 4, so the scoring
   * engine was ready for exactly the sides the validator rejected.
   */
  minSideSize?: number;
  /** Upper bound where the format allows a range — a scramble is 2 to 4. */
  maxSideSize?: number;
  ball: BallFormat;
  engine: ScoringEngine;
  /**
   * Recommended handicap allowance as a percentage of course handicap.
   *
   * These follow the published WHS/USGA recommendations where they exist, and
   * they are recommendations — a committee may set its own, so every one of
   * these is a default the organizer can override, never a rule the app
   * enforces. Formats with no published allowance (the scramble family) carry
   * the common local convention and are marked below.
   */
  allowance: number;
  /** True where `allowance` is local convention rather than a published WHS
   *  recommendation — the UI says so rather than implying a standard. */
  allowanceIsConvention?: boolean;
  /**
   * Per-player allowance shares, best player first, keyed by how many are
   * actually on the side.
   *
   * Some shared-ball formats don't take a flat percentage of the combined
   * handicaps: greensomes is 60% of the lower plus 40% of the higher, and a
   * scramble uses a descending table. Both are the *shape* of the allowance,
   * not a number, so `allowance` alone cannot express them.
   *
   * Keyed by side size because a scramble is playable 2 to 4 and the table
   * differs. Absent means the flat `allowance` against the combined
   * handicaps, which is how foursomes' 50% is meant to work.
   */
  weightsBySideSize?: Record<number, number[]>;
  /**
   * A real scoring engine computes this format's result.
   *
   * Necessary but *not* sufficient for an organizer to run it — see `playable`.
   * The distinction matters because these two were once the same flag, and a
   * picker reading "an engine exists" as "you can run this tournament" hands
   * someone a format they can set up, brief their field on, and then discover
   * on the first tee has nowhere to enter a card.
   */
  scored: boolean;
  /**
   * Usable end to end: engine, score entry, and a leaderboard.
   *
   * This is what the round-format picker offers. Everything else is shown but
   * not selectable, so the catalog stays honest about where the app is rather
   * than quietly advertising a dead end.
   */
  playable: boolean;
  /** Why a scored format isn't playable yet. Shown in the picker. */
  pendingReason?: string;
  /**
   * What a round of this format asks to be RECORDED, best answer first.
   *
   * **The default is a real card.** Every player writes down hole-by-hole gross
   * strokes and the app derives the result from how the tournament is set up —
   * net or gross, pairs, teams, tiebreakers. A gross card is the raw fact and
   * everything else is a reading of it, so the app should never ask for a
   * number it can compute. Absent therefore means `["gross-cards"]`, and most
   * formats say nothing here.
   *
   * A format may OPT OUT, not opt in. Reduced input is a named capability of
   * the formats that genuinely produce no card — match play, where a player
   * writes down who won the hole and nobody records a 6 on a hole they have
   * already lost — and never something an organizer assembles by accident.
   *
   * The FIRST entry is the format's natural input and the one a round gets
   * without anybody choosing; the rest are what the organizer may switch it to.
   * `gross-cards` is always available (`inputChoices` puts it back if a format
   * ever leaves it out), because a club is entitled to ask its field for cards
   * whatever the format — under WHS a match-play score counts for handicapping
   * when a full card is returned, which is the difference between a round
   * counting and not.
   *
   * Declared here beside `sideSize` and `allowance` rather than being a free
   * per-round setting, so the default is right more often and setup asks fewer
   * questions.
   */
  inputs?: MatchEntryMode[];
  /**
   * The app holds this round but does not score it.
   *
   * The one honest way to support the formats clubs invent. Everything
   * organisational still works — field, tee sheet, announcements, prizes —
   * and every screen that would otherwise rank the round says who is working
   * out the result instead of showing a number it made up.
   *
   * Checked BEFORE `engine` everywhere it matters, so a manual round can
   * never fall through to a scoring engine.
   */
  manual?: boolean;
}

/**
 * `STABLEFORD_VIA_BASIS` WAS HERE, AND IT WAS THE PRE-RULING MODEL.
 *
 * It read: "Stableford is already playable — as a scoring *basis* on a Stroke
 * Play round … Offering it as a format too would give an organizer two doors to
 * the same room, one of which doesn't open." That was a coherent position while
 * `scoringBasis` carried the UNIT.
 *
 * Ajay's ruling of 2026-09-20 moved the unit to the FORMAT: *the round is
 * decided on points, and gross/net only says whether handicap strokes are
 * applied when computing them* — format gives the unit, basis gives the
 * allocation. `weekBasis` implements it and reads the format FIRST. So the
 * argument survived the thing it was about: the format door is now the one that
 * opens, and the basis is the vestigial one.
 *
 * Stableford was the ONLY `playable: false` entry in this table, 1 of 16, which
 * is what a stale one-off looks like rather than a deliberate "not yet" list.
 * And it was never unproven: `FORMAT_NAMES` includes every entry here, so
 * `matrix.test.ts` has been sweeping Stableford on every stage type at every
 * field size all along, and the seeded club's Thursday league has seven weeks of
 * `format: "Stableford"` that score, rank on points and render.
 */

export const GOLF_FORMATS: GolfFormat[] = [
  /* ── Individual ────────────────────────────────────────────────────── */
  {
    name: "Match Play",
    family: "match",
    desc: "Head-to-head, hole-by-hole; the player who wins the most holes wins the match.",
    sideSize: 1,
    ball: "individual",
    engine: "match",
    allowance: 100,
    // The one format that genuinely produces no card. A player tracks who won
    // the hole and stops counting once it is lost, so hole results are what
    // actually exists at the end of the round; the full card is available for
    // the club that wants one for the handicap record, and the bare result for
    // the match phoned in from the green.
    inputs: ["hole-results", "gross-cards", "match-result"],
    scored: true,
    playable: true,
  },
  {
    name: "Stroke Play",
    family: "stroke",
    desc: "Count total strokes; lowest score wins. Gross or net.",
    sideSize: 1,
    ball: "individual",
    engine: "stroke",
    allowance: 95,
    scored: true,
    playable: true,
  },
  {
    name: "Stableford",
    family: "points",
    desc: "Points per hole against a fixed target; highest points wins. A blow-up hole costs you that hole, not your round.",
    sideSize: 1,
    ball: "individual",
    engine: "stableford",
    allowance: 95,
    scored: true,
    // Selectable, like `Modified Stableford` beside it and for the same reasons:
    // the engine exists, the boards read it, and the matrix has always swept it.
    playable: true,
  },
  {
    name: "Modified Stableford",
    family: "points",
    desc: "Stableford with the rewards pushed out: eagles and birdies worth more, bogeys and worse actively penalised.",
    sideSize: 1,
    ball: "individual",
    engine: "modified-stableford",
    allowance: 95,
    scored: true,
    playable: true,
  },
  {
    name: "Skins",
    family: "points",
    desc: "Each hole is a skin. Win it outright to claim it; tie and it carries into the next hole.",
    sideSize: 1,
    ball: "individual",
    engine: "skins",
    allowance: 100,
    scored: true,
    playable: true,
  },
  {
    name: "Nassau",
    family: "match",
    desc: "Three matches on one card: front nine, back nine, and the full eighteen.",
    sideSize: 1,
    ball: "individual",
    engine: "nassau",
    allowance: 100,
    // Three bets sliced from one match, and `playNassau` slices the HOLE
    // RESULTS — so hole-by-hole is its natural input and a full card works
    // because the holes derive from it. A bare final result deliberately does
    // not: "3&2" says nothing about who took the front nine, and two of the
    // three bets would be invented.
    inputs: ["hole-results", "gross-cards"],
    scored: true,
    playable: true,
  },

  /* ── Pairs, each playing their own ball ────────────────────────────── */
  {
    name: "Four-Ball",
    family: "team",
    desc: "Two against two, everyone plays their own ball; the better score of each pair counts on every hole.",
    sideSize: 2,
    ball: "individual",
    engine: "team-aggregate",
    allowance: 90,
    scored: true,
    playable: true,
  },
  {
    name: "Best Ball",
    family: "team",
    desc: "A team plays as partners; the best score on each hole becomes the team's score for that hole.",
    sideSize: 2,
    maxSideSize: 4,
    ball: "individual",
    engine: "team-aggregate",
    allowance: 85,
    scored: true,
    playable: true,
  },
  {
    name: "Shamble",
    family: "team",
    desc: "Everyone drives, the team takes the best tee shot, then each plays their own ball in from there.",
    sideSize: 2,
    maxSideSize: 4,
    ball: "individual",
    engine: "team-aggregate",
    allowance: 85,
    allowanceIsConvention: true,
    scored: true,
    playable: true,
  },

  /* ── Sides sharing one ball ────────────────────────────────────────── */
  {
    name: "Foursomes",
    family: "team",
    desc: "Partners play one ball, alternating shots, and alternating who tees off.",
    sideSize: 2,
    ball: "single",
    engine: "team-single",
    // 50% of the pair's combined course handicaps.
    allowance: 50,
    scored: true,
    playable: true,
  },
  {
    name: "Alternate Shot",
    family: "team",
    desc: "Partners take turns hitting the same ball. Foursomes by another name, without the tee-order rule.",
    sideSize: 2,
    ball: "single",
    engine: "team-single",
    allowance: 50,
    scored: true,
    playable: true,
  },
  {
    name: "Chapman / Pinehurst",
    family: "team",
    desc: "Both drive, swap balls for the second shot, pick one, then alternate to the hole.",
    sideSize: 2,
    ball: "single",
    engine: "team-single",
    /**
     * 60% OF THE LOW HANDICAP PLUS 40% OF THE HIGH — the published USGA
     * recommendation, and the same shape as greensomes below rather than
     * foursomes' flat 50% of the combined.
     *
     * This said `allowance: 50, allowanceIsConvention: true`, which was wrong
     * twice. The 50% is the figure from the PRE-WHS USGA Handicap System,
     * superseded when WHS came in; and `allowanceIsConvention` means, in this
     * file's own words, "local convention rather than a published WHS
     * recommendation" — so the round screen told an organizer "the common club
     * convention for this format, not a published standard" about a format
     * that has one.
     *
     * WHAT IT COST, and why it was invisible. A flat 50% of the combined and a
     * 60/40 split agree exactly when the partners are equal, and diverge with
     * the gap between them:
     *
     *     10 and 20   50% of 30 = 15   ·   60/40 = 6 + 8 = 14     one shot
     *      5 and 25   50% of 30 = 15   ·   60/40 = 3 + 10 = 13    two shots
     *     15 and 15   50% of 30 = 15   ·   60/40 = 9 + 6 = 15     agree
     *
     * So it was correct on the evenly-matched pairs anybody would check it
     * with, and wrong precisely on the mismatched ones the allowance exists
     * for — always in the same direction, handing the weaker pairing shots it
     * had not earned.
     *
     * `allowance: 100` mirrors greensomes: for a format carrying
     * `weightsBySideSize`, the split is what `sidePlayingHandicap` applies and
     * this number is never used in the arithmetic.
     */
    allowance: 100,
    weightsBySideSize: { 2: [60, 40] },
    scored: true,
    playable: true,
  },
  {
    name: "Greensomes",
    family: "team",
    desc: "Both partners drive, the side plays on with the better drive, then alternates shots to the hole.",
    sideSize: 2,
    ball: "single",
    engine: "team-single",
    // 60% of the lower handicap plus 40% of the higher — the standard
    // greensomes split, and deliberately *not* foursomes' flat 50% of the
    // combined: picking the better of two drives is an advantage, so the
    // side gets fewer shots than an alternate-shot pair of the same pair.
    allowance: 100,
    weightsBySideSize: { 2: [60, 40] },
    scored: true,
    playable: true,
  },
  {
    name: "Scramble",
    family: "team",
    desc: "Everyone plays, the team picks the best shot, and everyone plays again from there. The kindest format for mixed ability.",
    // Drawn into fours, legal from two — which is what the allowance table
    // below has always said, and what the field note on `minSideSize` says the
    // app used to contradict.
    sideSize: 4,
    minSideSize: 2,
    maxSideSize: 4,
    ball: "single",
    engine: "team-single",
    // Published: Appendix C carries a scramble of four, three and two (see
    // `SCRAMBLE_WEIGHTS_4` in domain/team.ts). This said "no published WHS
    // allowance" and was marked a club convention, which it was until the
    // appendix carried it.
    allowance: 25,
    // The descending table the scoring ACTUALLY applies.
    //
    // It was only reachable through a regex on the format's NAME inside
    // `sidePlayingHandicap`, so the Rounds screen read `weightsBySideSize`,
    // found nothing, and showed the organizer a flat 25% of the combined
    // handicaps while the scorer used 25/20/15/10 of each. For a side off
    // 6/14/22/31 that is 18 shots against 11 — one round, priced two ways on
    // two screens, and neither says the other exists.
    //
    // Declared here so both readers see the same thing, and so a club adding
    // a scramble variant declares its shares rather than hoping its name
    // contains the word.
    weightsBySideSize: {
      2: SCRAMBLE_WEIGHTS_2,
      3: SCRAMBLE_WEIGHTS_3,
      4: SCRAMBLE_WEIGHTS_4,
    },
    scored: true,
    playable: true,
  },
  {
    name: "Texas Scramble",
    family: "team",
    desc: "A scramble with a minimum number of drives that must be used from each player, so nobody is a passenger.",
    // Same range as a plain scramble, for the same reason — and note the
    // minimum-drives rule makes a short side MORE likely to be wanted, not
    // less: a side of two owes four drives each rather than two.
    sideSize: 4,
    minSideSize: 2,
    maxSideSize: 4,
    ball: "single",
    engine: "team-single",
    allowance: 25,
    // Same table as a plain scramble — see the note on that entry. It survived
    // the first pass of this fix because its allowance carried no comment and
    // the edit matched on one; the sweep in `shares-agree.test.ts` is what
    // found it, which is the argument for the sweep.
    weightsBySideSize: {
      2: SCRAMBLE_WEIGHTS_2,
      3: SCRAMBLE_WEIGHTS_3,
      4: SCRAMBLE_WEIGHTS_4,
    },
    scored: true,
    playable: true,
  },

  /* ── The escape hatch ──────────────────────────────────────────────── */
  {
    // Clubs invent formats. Somebody runs a Flag day, a Bingo Bango Bongo, a
    // six-six-six, or a local thing with a name only their members use, and
    // the honest answer is that this app cannot score it.
    //
    // The dishonest answers are worse. Making them pick Stroke Play produces
    // a leaderboard that is confidently wrong, and offering a "custom scoring"
    // builder promises an engine that would have to be written for every
    // invention anybody has. So this format says plainly: the app will hold
    // your round, your field, your tee sheet and your announcements, and the
    // committee works out the result.
    name: "Other (scored by hand)",
    family: "stroke",
    desc: "A format this app doesn't score — a club invention, a Flag day, anything unusual. The round, the field and the tee sheet are kept here; the committee works out the result and posts it.",
    sideSize: 1,
    ball: "individual",
    // Never consulted: isManualFormat is checked before any engine runs. A
    // value is required by the type, and "stroke" is the least surprising
    // thing for anything that reads it without checking.
    engine: "stroke",
    allowance: 100,
    // False, and it means it: no engine computes this. That is the point.
    scored: false,
    // Selectable all the same — an organizer genuinely needs this round to
    // exist. `playable` means "the app can run the round", and it can: it
    // just cannot rank it.
    playable: true,
    manual: true,
  },
];

export const FORMAT_NAMES = GOLF_FORMATS.map((f) => f.name);

/**
 * Names the catalog used to carry, mapped to what they are now.
 *
 * "Individual Match Play" and "Individual Stroke Play" were duplicates of the
 * plain entries — every format here is individual unless sideSize says
 * otherwise, so the qualifier said nothing. Rounds created under the old names
 * still resolve to the identical format rather than silently falling back to
 * whatever happens to be first in the list.
 */
const FORMAT_ALIASES: Record<string, string> = {
  "Individual Match Play": "Match Play",
  "Individual Stroke Play": "Stroke Play",
};

/**
 * Look up a format, or undefined if the name isn't one we know.
 *
 * Callers that must distinguish "unknown" from "the first entry" use this;
 * `findFormat` is the forgiving version for display. Matching is
 * case-insensitive because format names reach here from stored rows and
 * imports, not only from the picker.
 */
export function lookupFormat(name: string): GolfFormat | undefined {
  const canonical = FORMAT_ALIASES[name] ?? name;
  const key = canonical.trim().toLowerCase();
  return GOLF_FORMATS.find((f) => f.name.toLowerCase() === key);
}

/**
 * A format in one line — the first sentence of its description (Ajay,
 * 2026-09-28: "keep most of it in the information button"). Shown under the
 * Format select so a newcomer knows what they picked; the full description
 * stays behind the ⓘ.
 */
export function formatTagline(desc: string): string {
  const first = desc.split(/(?<=[.!?])\s/)[0] ?? "";
  return first.trim();
}

/** True when this name resolves to a real format rather than the fallback. */
export function isKnownFormat(name: string): boolean {
  return lookupFormat(name) !== undefined;
}

/**
 * WHAT ONE MATCH OF A PAIRS FORMAT IS CALLED, singular and plural: a Four-Ball
 * round has "four-balls", a Foursomes round (and Alternate Shot, its alias)
 * has "foursomes matches", anything else is just "match" / "matches". The
 * ONE place that names a pairing format's match, so a league week's "drawn"
 * line cannot say four-ball of a foursomes week.
 */
export function pairMatchWord(formatName: string): { one: string; many: string } {
  const name = lookupFormat(formatName)?.name ?? "";
  switch (SAME_GAME_AS[name] ?? name) {
    case "Four-Ball":
      return { one: "four-ball", many: "four-balls" };
    case "Foursomes":
      return { one: "foursomes match", many: "foursomes matches" };
    default:
      return { one: "match", many: "matches" };
  }
}

/**
 * Resolve a format for display, falling back rather than throwing.
 *
 * The fallback is a convenience for rendering, and callers deciding anything
 * consequential must not lean on it — an unknown name resolving to Match Play
 * once made needsCourseData answer "no course required" for a format it had
 * never heard of, which is the unsafe direction. Use `lookupFormat` there.
 */
export function findFormat(name: string): GolfFormat {
  return lookupFormat(name) ?? GOLF_FORMATS[0];
}

/**
 * `effectiveAllowance(format, override)` WAS HERE. It answered from the format
 * alone, and the allowance a round plays at depends on the ROUND as well: a
 * four-ball is 85% at stroke play and 90% at match play (Appendix C). It is in
 * `round-allowance.ts`, which asks for the round's type and will not compile
 * without it.
 */

/**
 * Formats with a real scoring engine behind them.
 *
 * This used to be a hand-maintained list of two, because the catalog was a
 * wish-list of names with nothing behind most of them. It is now derived, so a
 * format cannot advertise itself in the picker without an engine that scores
 * it — the failure mode that list existed to prevent.
 */
export const SCORED_FORMAT_NAMES = GOLF_FORMATS.filter((f) => f.scored).map((f) => f.name);

/**
 * Names the picker offers that are the same GAME as another entry (name -> the
 * entry it repeats). "Alternate Shot" is Foursomes by another name (its own
 * description says so); counting it would say the app scores a game it does
 * not. A new alias goes here, and `distinctScoredGames` follows.
 */
export const SAME_GAME_AS: Readonly<Record<string, string>> = {
  "Alternate Shot": "Foursomes",
};

/**
 * The games the app scores by itself, one entry each: scored, and not an alias
 * of another. The hand-scored "Other" is not one. This is the ONE source of
 * every "N formats" the landing page, the FAQ, the guide and the features list
 * print, so the number cannot drift from the table (CLAUDE.md "One rule, one place").
 */
export const distinctScoredGames: string[] = GOLF_FORMATS
  .filter((f) => f.scored && !(f.name in SAME_GAME_AS))
  .map((f) => f.name);

/**
 * The games as a person reads them, one label each: a game that is also sold
 * under another name carries it in brackets ("Foursomes (Alternate Shot)", the
 * Rules' own heading, Rule 22), so a reader who knows either name finds it.
 * The FAQ pills and the guide's tags both render THIS list.
 */
export const SCORED_GAME_LABELS: string[] = distinctScoredGames.map((g) => {
  const aliases = Object.entries(SAME_GAME_AS).filter(([, of]) => of === g).map(([alias]) => alias);
  return aliases.length ? `${g} (${aliases.join(", ")})` : g;
});

/** `distinctScoredGames.length` as a word-free figure for copy. */
export const SCORED_GAME_COUNT = distinctScoredGames.length;

/**
 * Formats an organizer can actually run today — the ones the picker offers.
 *
 * Deliberately narrower than SCORED_FORMAT_NAMES. An engine that computes a
 * result is not a tournament someone can run: the round also needs a way to
 * enter scores and somewhere to read them. Conflating the two is how a picker
 * ends up offering a format that can be chosen, briefed to a field, and then
 * found to have nowhere to record a card.
 */
export const PLAYABLE_FORMAT_NAMES = GOLF_FORMATS.filter((f) => f.playable).map((f) => f.name);

/** True when a round set to this format can be run end to end today. */
export function isPlayable(name: string): boolean {
  return lookupFormat(name)?.playable ?? false;
}

/** How scores are captured for a format. */
export type EntryMode = "match" | "stroke" | "team";

/**
 * Which entry screen a round needs.
 *
 * Several formats differ only in how their results are *read*, not how they
 * are recorded: skins and modified Stableford are both entered as an ordinary
 * stroke card, and a Nassau is entered as an ordinary match card — it is three
 * bets sliced from one result, not three sets of holes. Routing off the engine
 * rather than the event's match/stroke flag is what lets those formats reuse
 * screens that already exist instead of growing near-duplicates.
 */
export function entryModeFor(formatName: string): EntryMode {
  const f = lookupFormat(formatName);
  if (!f) return "match";
  if (f.sideSize > 1) return "team";
  switch (f.engine) {
    case "stroke":
    case "stableford":
    case "modified-stableford":
    case "skins":
      return "stroke";
    default:
      return "match";
  }
}

/**
 * The shape every round starts from: a real card.
 *
 * Named rather than repeated, because "the default is a card" is the whole
 * principle and it should be stated in one place.
 */
export const DEFAULT_INPUT: MatchEntryMode = "gross-cards";

/**
 * What this format may be recorded in, natural input first.
 *
 * A full card is always in the list, wherever it appears in the format's own
 * declaration. That is the "opt out, not opt in" rule made structural: a
 * format can say a reduced shape is its natural one, and cannot say that a
 * club may not return cards.
 */
export function inputChoices(formatName: string): MatchEntryMode[] {
  const declared = lookupFormat(formatName)?.inputs ?? [DEFAULT_INPUT];
  return declared.includes(DEFAULT_INPUT) ? declared : [...declared, DEFAULT_INPUT];
}

/** The input a round of this format gets when nobody has chosen one. */
export function declaredInput(formatName: string): MatchEntryMode {
  return inputChoices(formatName)[0];
}

/**
 * The input a round is actually recorded in: the format's, unless the
 * organizer has overruled it.
 *
 * An override the format does not offer is ignored rather than honoured. A
 * stored string is caller-supplied — a `"use server"` export is a public HTTP
 * endpoint, and TypeScript types are erased at runtime — so "final result
 * only" on a Stableford round has to resolve to something the engine can read
 * rather than to a shape it cannot. Making the wrong thing unrepresentable
 * beats documenting that callers must check.
 *
 * Empty means "no opinion", the same reading `handicapAllowance: 0` and
 * `allowanceWeights: []` already have on a round.
 */
export function resolveScoreInput(
  formatName: string,
  override?: string | null,
): MatchEntryMode {
  const choices = inputChoices(formatName);
  const wanted = (override ?? "").trim() as MatchEntryMode;
  return choices.includes(wanted) ? wanted : choices[0];
}

/** True when the organizer has asked for something the format does not offer. */
export function inputOverrideApplies(formatName: string, override?: string | null): boolean {
  const wanted = (override ?? "").trim();
  return wanted !== "" && inputChoices(formatName).includes(wanted as MatchEntryMode);
}

/** Formats played by teams rather than individuals. */
export const TEAM_FORMAT_NAMES = GOLF_FORMATS.filter((f) => f.sideSize > 1).map((f) => f.name);

/**
 * True when the app holds this round but does not rank it.
 *
 * Call this before reading `engine` on any path that produces a result. A
 * manual round reaching a scoring engine would produce a confident, wrong
 * leaderboard — the exact outcome this format exists to avoid.
 */
export function isManualFormat(formatName: string): boolean {
  return findFormat(formatName).manual === true;
}

/**
 * Whether this format's result is a SCORE off a card, rather than a match.
 *
 * The engines that count strokes or points and rank the field on them. Not
 * `entryModeFor`, which answers a different question and returns "team" for
 * anything played in pairs — a four-ball medal is still scored off cards.
 *
 * WHAT IT IS FOR: `roundIsStroke` reads it to settle a Round Robin set to
 * Stroke Play, which is head-to-head by TYPE and a medal in fact — the shape
 * the app had before `Stroke Play Round` existed, and still in the database.
 * Judging that round by its type alone called it match play and blanked every
 * score on the board.
 *
 * Skins and Nassau are deliberately absent. They are side bets rather than a
 * ranking, `boardKind` routes them away from the standard board entirely, and
 * a round whose format is one of them has no finishing order to print either
 * way.
 */
export function isStrokeScored(formatName: string): boolean {
  const engine = findFormat(formatName).engine;
  return engine === "stroke" || engine === "stableford" || engine === "modified-stableford";
}

/** True when this format needs teams to exist before a round can be scheduled. */
export function needsTeams(formatName: string): boolean {
  return findFormat(formatName).sideSize > 1;
}

/**
 * Which board a round belongs on.
 *
 * Every screen that shows results has to make this decision, and for a while
 * each of them made it separately — so they disagreed. The leaderboard had all
 * four branches; Reports had none of them and called `standingRows`
 * unconditionally, and `/live` branched only on teams. A team round therefore
 * appeared on Reports as the whole field at gross 0 through 0, and a *manual*
 * round printed a branded "Final standings snapshot" with an Advancing column
 * for a format the leaderboard explicitly refuses to score. Two screens in the
 * same product, contradicting each other, both looking authoritative.
 *
 * So the decision lives here once and every screen asks. The order matters and
 * is the leaderboard's: manual is checked FIRST, because a round the app does
 * not score must never reach a scoring path at all.
 */
export type BoardKind =
  | "manual"
  | "team"
  | "team-match"
  | "skins"
  | "nassau"
  | "modified-stableford"
  | "standard";

export function boardKind(formatName: string | null | undefined): BoardKind {
  if (!formatName) return "standard";
  if (isManualFormat(formatName)) return "manual";
  if (needsTeams(formatName)) return "team";
  const engine = findFormat(formatName).engine;
  if (engine === "skins") return "skins";
  if (engine === "nassau") return "nassau";
  if (engine === "modified-stableford") return "modified-stableford";
  return "standard";
}

/**
 * True when `standingRows` is the right thing to render for this round.
 *
 * The one-line form of the check above, for screens that only need to know
 * whether the ordinary board applies.
 */
export function usesStandardBoard(formatName: string | null | undefined): boolean {
  return boardKind(formatName) === "standard";
}

/**
 * Whether this round gives a player an individual POSITION at all.
 *
 * Wider than `usesStandardBoard`, and deliberately: a Modified Stableford round
 * is ranked, it is simply ranked on a different points table, so a player in
 * one has a position and should be told it.
 *
 * The rounds that have none are the four that no board in the product will
 * rank. A skins round pays holes, not places; a Nassau is three bets, not a
 * finishing order; a team round places SIDES; and a manual one the app does not
 * score at all. Every board already refuses these — and `/me` did not, so it
 * handed a skins player a stroke-play "Position T1" in forty-point type,
 * beside a leaderboard that would not print one. A number that large is not a
 * detail; it is what the player believes they finished.
 */
export function ranksIndividuals(formatName: string | null | undefined): boolean {
  const kind = boardKind(formatName);
  return kind === "standard" || kind === "modified-stableford";
}

/** True when the side shares a single scorecard rather than one card each. */
export function sharesOneCard(formatName: string): boolean {
  return findFormat(formatName).ball === "single";
}

/**
 * How many players a side may hold, as an inclusive range.
 *
 * Individual formats return 1..1, which is what lets the team builder be
 * driven entirely from the format rather than from a separate setting.
 */
export function sideSizeRange(formatName: string): { min: number; max: number } {
  const f = findFormat(formatName);
  // `sideSize` is the draw's TARGET, not the floor — see the field's own note.
  // This read `min: f.sideSize`, which made a scramble's minimum four and every
  // side of three the app itself drew a reported fault.
  return { min: f.minSideSize ?? f.sideSize, max: f.maxSideSize ?? f.sideSize };
}

/**
 * `playingHandicap(courseHandicap, formatName)` WAS HERE AND IS DELETED ON PURPOSE.
 *
 * Nothing called it. It was a third copy of the allowance arithmetic, taking a
 * rounded course handicap, and an allowance is taken of the UNROUNDED one
 * (Rule 6.2a). `playingHandicapFrom` in `domain/handicap.ts` is the one place
 * that is written; a caller with a format in hand passes `findFormat(name).allowance`.
 */

/**
 * The Stableford table a given ROUND is scored on.
 *
 * Modified Stableford is a different table, not a different presentation of
 * the same one: it has no floor at zero and pays a birdie double what a par is
 * worth relative to bogey. So the two order a field differently — six birdies
 * and three doubles beats one birdie and seventeen pars on the modified table
 * and loses to it on the standard one.
 *
 * `strokeStandings` accumulated points with the STANDARD table for every
 * round, then ranked on them whenever the unit said "modified Stableford
 * points". The leaderboard used the right table, so the board and the honours
 * board, the cut, the season table and the play-off seeding named different
 * winners for the same round.
 *
 * Takes a lookup by stage rather than a single flag because points accumulate
 * ACROSS rounds, and which table applies is a property of each round.
 */
export function stablefordTableFor(
  formatOfStage: (stageId: string) => string | null | undefined,
  standard: (strokes: number, par: number, holeStrokes: number) => number,
  modified: (strokes: number, par: number, holeStrokes: number) => number,
): (strokes: number, par: number, holeStrokes: number, stageId: string) => number {
  return (strokes, par, holeStrokes, stageId) =>
    boardKind(formatOfStage(stageId)) === "modified-stableford"
      ? modified(strokes, par, holeStrokes)
      : standard(strokes, par, holeStrokes);
}

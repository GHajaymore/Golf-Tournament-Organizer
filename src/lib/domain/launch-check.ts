/**
 * WHAT LAUNCH ASKS OF SETUP — built once, from the setup flow's own answers.
 *
 * The workflow review (2026-10-31, gap G3) found Launch ignoring setup: the rail
 * could say "4 of 5" over a scramble with no sides while Launch went through,
 * and the facts the gate reads were built three times — on the dashboard, in
 * `publishToPlayers`, and in `setupFlow` — each from its own queries. Three
 * builders are three answers waiting to disagree.
 *
 * So the facts are built HERE and nowhere else (`launch-facts-built-once.test.ts`
 * refuses a second builder), from the same `SetupFacts` the rail is drawn from.
 * The dashboard and the action ask `launchCheckFor` (services/setup-flow.ts),
 * which builds the flow and reads its `launch` — so the button, the action and
 * the rail cannot come to different verdicts about one tournament.
 *
 * THE PANEL'S RULING (tournament director, golf professional, UX Writer):
 * refuse only what would make a round unscorable or wrong — those are in
 * `launchRefusal`; warn, in the launch dialog, about everything else the setup
 * flow says is still open. A club may launch without a tee sheet or without
 * saying how money works; it may not launch a scramble nobody has been put in a
 * side for, because there is nothing to put a score against.
 *
 * Nothing here reads the tournament's status: draft, taking entries and ready
 * are about to become one "Setting up" step (G1), and launch asks the same of
 * all of them.
 */
import { launchRefusal, type CourseOwed, type LaunchFacts, type TeesOwed } from "./phase-gate";
import type { SetupFacts, SetupStep } from "./setup-flow";
import type { RoundWithoutCard } from "./round-card-status";
import { isRated, isRatedSet, ladiesTeeFor, ladiesTeeOn, teeIdFor } from "./handicap";
import { standingChoices } from "./standard-tees";
import { courseOfSets, defaultTeeFor, type TeeLike } from "./venue";
import { isManualFormat } from "@/lib/formats";
import { GIVE_STROKES, SINK_LIVE, needsFigureSaid, type NeedsStrokes } from "./committee-figure";

/**
 * The facts, with the two that `SetupFacts` leaves optional made REQUIRED: a
 * builder that forgets the course cards or the playing-round count fails to
 * compile rather than launching over them.
 */
export type LaunchSource = SetupFacts & {
  playingRounds: number;
  missingCards: readonly RoundWithoutCard[];
  /** Tees with no rating under a round that needs a handicap — `unratedTeesFact`; null when nothing is wrong. */
  unratedTees: UnratedTees | null;
  /** The rounds whose tees nobody chose — `teesOwedFact`; null when every player has a set. */
  teesOwed: TeesOwed | null;
  /** The rounds owed their course — `courseOwedFact`; null when none is. REQUIRED, so a builder cannot publish over it. */
  courseOwed: CourseOwed | null;
};

/** THE ONE BUILDER of `LaunchFacts`. */
export function launchFactsFrom(f: LaunchSource): LaunchFacts {
  return {
    playingRounds: f.playingRounds,
    confirmed: f.confirmed,
    dated: f.dated,
    missingCards: f.missingCards,
    // The stages step's own fact — the same rule (`roundShapeMismatch`).
    unscorable: f.rounds.filter((r) => !r.scorable).map((r) => r.label),
    // Which of those are pairs knockouts, so Publish names the reason (product ruling, 22 Dec 2026).
    pairsKnockouts: f.rounds.filter((r) => !r.scorable && r.pairsKnockout).map((r) => r.label),
    // The sides step's own fact. Not in a cup: a cup's pairs are its lineups.
    noSides: !!f.teams?.needed && !f.cup && f.teams.sides === 0,
    // The cup step's own fact: how many teams a cup has, when it is one.
    cupTeams: f.cup ? f.cup.flights : null,
    /**
     * The flights step's own test of a round's fixtures (`drawsPairings`, not
     * cut-fed, no matches) — and only where that step applies: a straight
     * knockout and a cup draw their fixtures elsewhere.
     */
    undrawn:
      f.straightKnockout || f.cup
        ? []
        : f.rounds.filter((r) => r.drawsPairings && !r.cutFed && r.matches === 0).map((r) => r.label),
    flightsMade: f.groups > 0,
    teesOwed: f.teesOwed,
    courseOwed: f.courseOwed,
  };
}

/** One round, as the tees rule reads it. */
export interface TeesRound {
  id: string;
  label: string;
  format: string;
  scoringBasis: string;
  /** A net skins pot or a low net is played for on it: a handicap is used even where the round itself is gross (GP-2). */
  netGame: boolean;
  /** The course the round names, or null for the event's. */
  courseId: string | null;
  /** The set the round names, or null for the event's. */
  teeId: string | null;
  /** It has a result or is closed: its handicaps were frozen at its first card, so its tees may not be asked for. */
  settled: boolean;
}

/**
 * WHOSE TEES NOBODY CHOSE — the one rule (RD-39, the Golf Pro's GP-2), for the Details step, the Publish press and
 * every server door behind it.
 *
 * An event created on the shortest path names its course and no tees, and `teeForPlay` then falls back to the first
 * rated set BY POSITION: real numbers off a set nobody named, frozen at the first card. Rule 6.1 of the Rules of
 * Handicapping works a Course Handicap from the tees PLAYED. So for each round scored off a handicap, every confirmed
 * player is put through `teeIdFor`, the one resolver, with the round's set being ONLY one somebody chose: the round's
 * own, else the event's, each only where it is on the course that round is played at. Anybody it gives no set owes one.
 *
 *   a gross round with no net side game, or a committee's own format   asks nothing: no handicap is used
 *   no course, or the players choose theirs   asks nothing here: there is nowhere to choose tees at
 *   a card typed onto the tournament, and     is owed until a set is chosen (19 Dec 2026): the card is the tournament's, and the
 *   sets at several courses                   first set in the list, of a course nobody named, was being played off
 *   no tees, or none rated, on the course     never blocks (ruling H16.6): nothing there can be chosen that would price
 *                                             anybody, and the unrated warning already says so
 *   one set on the card                       is the answer (RD-01), where it is also the set the round would be priced off
 *   a flight's tees, a player's own, the      resolve their player, where the event's policy lets them (`teeIdFor`)
 *   women's set on the card
 *   a round played or closed                  asks nothing: its tees can no longer be changed
 *
 * With nobody entered yet it is asked of one man, so Event details says it from the start; where flights play their own
 * tees it waits for the flights. Pure, and prices nobody: `teesInPlayFor` hands it the rows.
 */
export function teesOwedFact(input: {
  teePolicy: string;
  /**
   * The tournament keeps no set (`keepsNoSet`, `services/handicaps.ts`): it has no tournament's tees, so whatever tees are owed are
   * the round's own, chosen on Rounds & formats, never on Event details (the Golf Product Lead, 23 Dec 2026).
   */
  keepsNoSet: boolean;
  /** `Event.defaultTeeId`. */
  eventTeeId: string | null;
  /** The course the event is played at: its own, else its one venue; null when there is none. */
  eventCourseId: string | null;
  /** The tournament is scored on a card typed onto it (`courseAnswer`), so no course is named and its tees still have to be. */
  typedCard: boolean;
  /** The players arrange their own course. */
  open: boolean;
  /** The event's tees may no longer be changed (the rounds rule's "field-tees"). */
  eventShut: boolean;
  /** The rounds the field plays, in play order. */
  rounds: readonly TeesRound[];
  /** The confirmed players. */
  field: readonly { teeId: string | null; flightTeeId: string | null; gender: string | null }[];
  /** Every set on the event's courses. */
  sets: readonly TeeLike[];
}): TeesOwed | null {
  if (input.open) return null;
  if (input.field.length === 0 && input.teePolicy === "flight") return null;
  const field = input.field.length > 0 ? input.field : [{ teeId: null, flightTeeId: null, gender: null }];
  const setsAt = (courseId: string) => input.sets.filter((t) => t.courseId === courseId);
  const played = input.rounds.map((round) => {
    const typedAt = input.typedCard ? courseOfSets(input.sets, [round.teeId, input.eventTeeId]) : null;
    const courseId = round.courseId ?? input.eventCourseId ?? typedAt;
    return { round, courseId, here: courseId ? setsAt(courseId) : [] };
  });
  const owed = played.filter(({ round, courseId, here }) => {
    if (!roundAsksAHandicap(round)) return false;
    if (!courseId && input.typedCard) return input.sets.some(isRatedSet);
    const rated = here.filter(isRatedSet);
    if (!courseId || rated.length === 0) return false;
    const onThisCourse = (id: string) => here.some((t) => t.id === id);
    const chosen = [round.teeId, input.eventTeeId].find((id): id is string => !!id && onThisCourse(id)) ?? onlySetAt(courseId, here);
    const ladies = ladiesTeeOn(here.map((t) => [t.id, t] as const), courseId);
    return field.some((p) => teeIdFor(input.teePolicy, p.teeId, p.flightTeeId, chosen, onThisCourse, ladiesTeeFor(p.gender, ladies)) === "");
  });
  if (owed.length === 0) return null;
  // The event's own tees answer it while they are still free to choose: not shut, and not the answer at another round's course.
  const spoken = input.eventTeeId !== null && played.some(({ here }) => here.some((t) => t.id === input.eventTeeId));
  return {
    rounds: owed.map(({ round }) => ({ id: round.id, label: round.label })),
    // A tournament that keeps no set has no tournament's tees to answer it with: the round's own are asked for.
    on: input.keepsNoSet || input.eventShut || spoken ? "round" : "event",
  };
}

/**
 * DOES THIS ROUND USE A HANDICAP THAT IS STILL TO BE WORKED OUT — the one test, for the tees rule and the course rule alike. Not a
 * gross round with no net side game, not a committee's own format (no handicap is used), and not a round played or shut (its
 * handicaps were frozen at its first card).
 */
export function roundAsksAHandicap(round: TeesRound): boolean {
  return !((round.scoringBasis === "gross" && !round.netGame) || isManualFormat(round.format) || round.settled);
}

/**
 * WHICH ROUNDS ARE OWED THEIR COURSE — the one rule (the Golf Product Lead, 23 Dec 2026, "publish asks course"). A round is owed
 * its course when ALL of these hold:
 *
 *   the tournament keeps no set                 (`keepsNoSet`: a round naming no course is played where nothing is rated)
 *   neither it nor the round names a course     (`Event.courseId` AS STORED; a round at a course the tournament is not
 *                                               attached to was nulled by the builder, so it counts as naming none)
 *   the players do not choose their course
 *   the tournament is not completed
 *   it has at least one course, EVERY one rated (a course with no rated set would price the round off the index anyway,
 *                                               and the unrated warning already says so)
 *   the round uses a handicap and has not       (`roundAsksAHandicap`, the tees rule's own test)
 *   started
 *   the card refusal does not already name it   (`cardOwed`, by round id: one sentence per round)
 *
 * Asked with nobody entered too: a course does not wait for the field. The app never names the course itself. Pure: the
 * builder (`tournament-facts.ts`) hands it the rows, the same rounds `teesOwedFact` is handed.
 */
export function courseOwedFact(input: {
  /** `keepsNoSet(event)` (`services/handicaps.ts`), asked by the builder; never worked out again here. */
  keepsNoSet: boolean;
  /** `Event.courseId` AS STORED, never the one-venue fallback: the pricer reads the stored one (`courseIdPlayed`). */
  eventCourseId: string | null;
  /** The players arrange their own course. */
  open: boolean;
  /** The tournament is completed (`isFinished`). */
  finished: boolean;
  /** Every course on the tournament. */
  venues: readonly string[];
  /** Every set on those courses. */
  sets: readonly TeeLike[];
  /** The playing rounds, in play order: the rows `teesOwedFact` is handed. */
  rounds: readonly TeesRound[];
  /** The rounds the card refusal already names, by id. */
  cardOwed: ReadonlySet<string>;
}): CourseOwed | null {
  if (!input.keepsNoSet) return null;
  if (input.eventCourseId !== null) return null;
  if (input.open) return null;
  if (input.finished) return null;
  if (input.venues.length === 0) return null;
  if (input.venues.some((v) => !input.sets.some((t) => t.courseId === v && isRatedSet(t)))) return null;
  const owed = input.rounds.filter((round) => round.courseId === null && roundAsksAHandicap(round) && !input.cardOwed.has(round.id));
  return owed.length === 0 ? null : { rounds: owed.map((round) => ({ id: round.id, label: round.label })) };
}

/**
 * THE ONE SET A CARD OFFERS, or null where there is a choice. The sets a club may name (`standingChoices`: rated, and
 * not for women only), or, on a card that rates women's sets alone, those. And only where it is ALSO the set an unnamed
 * round is priced off (`defaultTeeFor`, the first rated set by position): with the women's set first on the card the
 * one men's set is not what anybody would be given, so it has to be said.
 */
export function onlySetAt(courseId: string, here: readonly TeeLike[]): string | null {
  const men = standingChoices({ id: courseId, tees: here });
  const usable = men.length > 0 ? men : here.filter(isRatedSet);
  const fallback = defaultTeeFor(courseId, [...here]);
  return usable.length === 1 && fallback?.id === usable[0].id ? usable[0].id : null;
}

/**
 * WHAT "NO SET NAMED" MEANS ON EVENT DETAILS, in the tees box's own blank line: the one set where each card offers one
 * (`onlySetAt`), and otherwise "Not chosen yet", as the create says it. It never names a set that nobody chose.
 */
export function teesBlankWords(sets: readonly TeeLike[]): string {
  const courses = [...new Set(sets.map((t) => t.courseId))];
  const only = courses.map((id) => onlySetAt(id, sets.filter((t) => t.courseId === id)));
  if (courses.length === 0 || only.some((id) => id === null)) return "Not chosen yet";
  return courses.length === 1 ? `${sets.find((t) => t.id === only[0])?.name ?? ""} (the only set on the card)` : "The only set at each course";
}

/**
 * ONE THING STILL OPEN that does not stop a launch. One plain sentence (`says`)
 * and one link (`fix`, to `href`, the screen named by the sidebar's own name).
 */
export interface LaunchWarning {
  says: string;
  /** The link's words — "Answer it on Prizes & payouts". */
  fix: string;
  href: string;
  /** The screen's name in the sidebar — the link's words when the row is folded. */
  screen: string;
  /**
   * Whether the fix can still be made once the tournament is live ("open"), or
   * needs a committee correction first because launching locks its scope
   * ("unlock", the code's name for it; state machine PR 5b retired the blanket
   * Unlock, and the words say "a committee correction") — flights, sides and the
   * name are structural; a round's day, the tee sheet and the money answer are not.
   */
  afterLaunch: "open" | "unlock";
}

/** The warning as one line of text — what a screen reader and a test both read. */
export function warningText(w: LaunchWarning): string {
  return `${w.says} ${w.fix}${w.afterLaunch === "unlock" ? " — after publishing, this needs a committee correction first." : " — you can still do this after publishing."}`;
}

/**
 * AT MOST THREE ROWS in the launch dialog. Up to three warnings are each a row;
 * past that, the first two are rows and the third row names the rest INLINE —
 * "Also open: Tee sheet · Prizes & payouts" — each its own link to its own
 * screen. Never a catch-all link: a screen that does not show the fix is a
 * closed door (QA, 2026-10-31).
 */
export function launchRows(warnings: readonly LaunchWarning[]): { rows: LaunchWarning[]; alsoOpen: LaunchWarning[] } {
  if (warnings.length <= 3) return { rows: [...warnings], alsoOpen: [] };
  return { rows: warnings.slice(0, 2), alsoOpen: warnings.slice(2) };
}

export interface LaunchCheck {
  /** Why it cannot go live — `launchRefusal` — or null. */
  refusal: string | null;
  /** What is still open but does not stop a launch. Shown in the launch dialog. */
  warnings: LaunchWarning[];
  /** The setup rail's own count — steps not done, of the steps this tournament has. */
  stepsOpen: number;
  steps: number;
}

/**
 * A warning for each setup step still open. The step's own `missing` line is
 * the fact; the sentence around it says what launching without it means. A
 * step whose open-ness `launchRefusal` already refuses never reaches the
 * dialog — the button is disabled first.
 */
function warningFor(step: SetupStep, f: LaunchSource): LaunchWarning | null {
  const at = (fix: string, afterLaunch: LaunchWarning["afterLaunch"]) => ({ fix: `${fix} on ${step.label}`, href: step.href, screen: step.label, afterLaunch });
  switch (step.key) {
    case "event":
      return f.named ? null : { says: "It still has no name of its own.", ...at("Give it one", "unlock") };
    case "stages":
      // `missing` is "Round 2 has no day and no deadline." and the like.
      return { says: `${step.missing} Players will not know when to play it.`, ...at("Add a day", "open") };
    case "teams":
      return f.teams && f.teams.sides > 0 && f.teams.unsided > 0
        ? { says: `${step.missing} They have no side to score for.`, ...at("Put them on one", "unlock") }
        : null;
    case "cup":
      return f.cup && f.cup.flights === 2 && f.cup.unplaced > 0
        ? { says: `${step.missing} They cannot be picked for a session.`, ...at("Put them on a team", "unlock") }
        : null;
    case "grouping":
      return f.groups === 0
        ? { says: "There are no flights, so the whole field plays as one division.", ...at("Make flights", "unlock") }
        : null;
    case "money":
      return { says: "Nobody has said how money works here, so the app is guessing.", ...at("Answer it", "open") };
    default:
      return null;
  }
}

const joined = (names: readonly string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/**
 * THE TEE SHEET — not a setup step (a league whose players arrange their own
 * matches has none), so a warning only, about the rounds the field turns up for
 * together, by name, that have no saved tee sheet. A saved sheet is no longer a
 * warning: Publish to players publishes every one (S4, `sheetsThePressPublishes`)
 * except one where a player has no group, which is named instead (`leftOffWarning`).
 */
function teeSheetWarning(f: LaunchSource, teeSheetLabel: string): LaunchWarning | null {
  const label = (r: { label: string }) => r.label || "A round";
  const bare = f.rounds.filter((r) => r.teeSheetSaved === false).map(label);
  if (bare.length === 0) return null;
  return {
    says: `${joined(bare)} ${bare.length === 1 ? "has" : "have"} no tee sheet saved, so nobody has a time to turn up for.`,
    fix: `Draw one on ${teeSheetLabel}`,
    href: "/foursomes",
    screen: teeSheetLabel,
    afterLaunch: "open",
  };
}

/**
 * THE TEES THAT CANNOT GIVE A COURSE HANDICAP, and the rounds that need one.
 * `null` when nothing is wrong: every round is gross (no handicap is used), or
 * every tee has its Course Rating and Slope.
 *
 * Pure, so the one reader that builds it (`tournament-facts.ts`) hands it the
 * rounds and the tees and the rule stays here. Any basis but "gross" uses a
 * handicap, Stableford included (`unratedWarning` explains why it is not
 * `isNetBasis`).
 */
export interface UnratedTees {
  /** Labels of the rounds that score off a handicap. */
  rounds: string[];
  /** Tees with no Slope: `courseHandicapExact` falls back to the raw Handicap Index. */
  noSlope: string[];
  /** Tees with a Slope but no Course Rating: scaled by Slope, without the Course Rating minus Par term. */
  noRating: string[];
  /** The course has no tees at all, so nothing can be rated. */
  noTees: boolean;
  /** No course is saved, but a card was typed in (par and stroke index on the event): there are no tees to rate. */
  typedCard?: boolean;
}

/**
 * WAS A CARD ACTUALLY TYPED IN? The event's own pars (`Event.customPars`), and
 * not merely a venue's name: a name with no card says nothing about tees.
 */
export function hasTypedCard(customPars: string): boolean {
  const v = customPars.trim();
  return v !== "" && v !== "[]";
}

export function unratedTeesFact(input: {
  rounds: readonly { label: string; scoringBasis: string }[];
  /** The tees the field actually plays (`teesInPlayFor`), not every set on the course. */
  tees: readonly { name: string; slopeRating: number; courseRating: number }[];
  /**
   * Whether there is a fixed course. Without one (players choose, or none is
   * named yet) "no tees are set up" would be false, so nothing is said.
   * Defaults to true: a caller that has a course says nothing extra.
   */
  fixedCourse?: boolean;
  /**
   * A card was typed in (the event's own pars, or a venue named) with no saved
   * course, and players are not choosing their own course. Only read when
   * `fixedCourse` is false. Players-choose-course and no-venue-yet leave it
   * false and stay silent.
   */
  typedCard?: boolean;
}): UnratedTees | null {
  const rounds = input.rounds.filter((r) => r.scoringBasis !== "gross").map((r) => r.label);
  if (rounds.length === 0) return null;
  if (input.tees.length === 0) {
    if (input.fixedCourse === false) {
      return input.typedCard ? { rounds, noSlope: [], noRating: [], noTees: false, typedCard: true } : null;
    }
    return { rounds, noSlope: [], noRating: [], noTees: true };
  }
  // The app's own test for a Slope (`isRated`), the one `courseHandicapExact` falls back on.
  const noSlope = input.tees.filter((t) => !isRated(t)).map((t) => t.name);
  const noRating = input.tees.filter((t) => isRated(t) && !(t.courseRating > 0)).map((t) => t.name);
  return noSlope.length === 0 && noRating.length === 0 ? null : { rounds, noSlope, noRating, noTees: false };
}

/**
 * WHICH FAULT, ONCE (J27). The launch warning and the rail's to-do both ask
 * this, so they cannot come to name different faults. Worst first: no tees at
 * all, a tee with no Slope (the raw Handicap Index is used), a Slope with no
 * Course Rating (scaled by Slope alone).
 */
export type UnratedTier = "typedCard" | "noTees" | "noSlope" | "noRating";
export function unratedTiers(u: UnratedTees | null | undefined): UnratedTier[] {
  if (!u) return [];
  if (u.typedCard) return ["typedCard"];
  if (u.noTees) return ["noTees"];
  const tiers: UnratedTier[] = [];
  if (u.noSlope.length > 0) tiers.push("noSlope");
  if (u.noRating.length > 0) tiers.push("noRating");
  return tiers;
}

/**
 * A WARNING, NEVER A REFUSAL (the panel's ruling stands: unrated tees never stop
 * a launch). Under the World Handicap System a Course Handicap is made from the
 * tee's Slope and Course Rating, so without them the app has only the raw
 * Handicap Index to score with.
 */
function unratedTeesWarning(u: UnratedTees | null | undefined, screen: string): LaunchWarning | null {
  const tiers = unratedTiers(u);
  if (!u || tiers.length === 0) return null;
  const rounds = joined(u.rounds);
  const rawIndex = "usually understates strokes on a hard course and overstates them on an easy one";
  const parts = tiers.map((tier) => {
    if (tier === "typedCard") {
      return "The card was typed in without tees, so players get strokes off their raw Handicap Index.";
    }
    if (tier === "noTees") {
      return `No tees are set up for the course, so there is no Slope or Course Rating to work out a Course Handicap for ${rounds}: players are scored on their raw Handicap Index, which ${rawIndex}.`;
    }
    if (tier === "noSlope") {
      const one = u.noSlope.length === 1;
      return `${joined(u.noSlope)} ${one ? "has" : "have"} no Slope, so ${rounds} score players on ${one ? "it" : "them"} off their raw Handicap Index, which ${rawIndex}.`;
    }
    const one = u.noRating.length === 1;
    return `${joined(u.noRating)} ${one ? "has" : "have"} a Slope but no Course Rating, so ${rounds} score players on ${one ? "it" : "them"} on the Slope alone, without the Course Rating minus Par adjustment, which can leave their strokes a little off.`;
  });
  return { says: parts.join(" "), fix: `Add the Course Rating and Slope on ${screen}`, href: "/event", screen, afterLaunch: "open" };
}

/** The rail's one line for each fault, in the same terms as the warning. */
const TODO_WORDS: Record<UnratedTier, string> = {
  typedCard: "Add the course with its tees, their Course Rating and Slope, or players get strokes off their raw Handicap Index.",
  noTees: "Add tees with their Course Rating and Slope, or players get strokes off their raw Handicap Index.",
  noSlope: "Add the Slope Rating to the tees, or players get strokes off their raw Handicap Index.",
  noRating: "Add the Course Rating to the tees, or players' strokes are a little off.",
};

/**
 * THE SETUP RAIL'S TO-DO FOR THE SAME FACT (J27): the worst fault, in one line.
 * Optional, never a hold: a scratch or gross-only event has nothing to add (the
 * fact is null for it).
 */
export function unratedTeesTodo(u: UnratedTees | null | undefined): string | null {
  const tier = unratedTiers(u)[0];
  return tier ? TODO_WORDS[tier] : null;
}

/**
 * PLAYERS WITH NO HANDICAP INDEX IN A ROUND SCORED NET (lane N, PR A). A WARNING, NEVER A REFUSAL: a
 * handicap often arrives on the morning, and unrated tees set the precedent. The sentence is the one
 * every door says (`needsFigureSaid`), to "you" — only staff see the launch dialog — and the fix opens
 * the band on Rounds & formats. Who needs strokes is `needsCommitteeFigure`, never worked out here.
 *
 * THE STATE MACHINE PUTS IT IN THE DIALOG (state machine PR 9a), not `launchCheck` below: the machine
 * passes today's warnings through filters keyed on a warning's screen — dropped while a step on that
 * screen HOLDS, dropped when the family draws no such step, a league's "/stages" row reworded as its
 * later weeks — and this row is about a PLAYER, not about the rounds that screen sets. Handed through
 * those filters it vanished whenever the rounds still lacked a course card (#1144's audit asked the
 * deleted `launchCheckFor`, which never filtered). So `tournamentStatus` asks this from its own fact,
 * first, past the filters; `launchCheck` does not build it, so there is one row and one place.
 */
export function needsStrokesWarning(n: NeedsStrokes | null | undefined, screen: string): LaunchWarning | null {
  if (!n || n.players === 0) return null;
  const { text } = needsFigureSaid({ count: n.players, rounds: n.rounds, sideGameRounds: n.sideGameRounds, canGive: true, sinkLive: SINK_LIVE });
  return { says: text, fix: `${GIVE_STROKES} on ${screen}`, href: "/stages", screen, afterLaunch: "open" };
}

export function launchCheck(
  f: LaunchSource,
  steps: readonly SetupStep[],
  labelFor: (href: string) => string,
): LaunchCheck {
  const warnings = steps
    .filter((s) => !s.done)
    .map((s) => warningFor(s, f))
    .filter((w): w is LaunchWarning => !!w);
  const tee = teeSheetWarning(f, labelFor("/foursomes"));
  if (tee) warnings.push(tee);
  const unrated = unratedTeesWarning(f.unratedTees, labelFor("/event"));
  if (unrated) warnings.push(unrated);
  // No handicap index in a net round: the machine's first row (`needsStrokesWarning`, above), never here.
  return {
    refusal: launchRefusal(launchFactsFrom(f)),
    warnings,
    stepsOpen: steps.filter((s) => !s.done).length,
    steps: steps.length,
  };
}

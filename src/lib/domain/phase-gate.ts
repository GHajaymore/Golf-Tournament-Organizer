/**
 * WHAT HAS TO BE TRUE BEFORE A TOURNAMENT MOVES TO ITS NEXT PHASE.
 *
 * Set up → launch → play → finish. The steps INSIDE setting up are guided and
 * deliberately not forced: `setup-flow.ts` says so in as many words — "IT
 * GUIDES; IT DOES NOT CAGE… an organizer setting up their ninth tournament of
 * the season knows exactly which screen they want and a wizard that will not
 * let them go there is worse than no wizard." Committees really do work out of
 * order: entries arrive before the format is settled, a late player is added on
 * the first tee, a field is flighted the morning of.
 *
 * THE TRANSITIONS BETWEEN PHASES ARE A DIFFERENT QUESTION, and they were not
 * guarded at all. `publishToPlayers` checked nothing: a tournament with no
 * rounds and nobody in it would go live, and go live LOCKED, because launching
 * locks it (setup is locked by launch). The organizer's next move is then to unlock the
 * thing they just locked in order to build the tournament they just published.
 *
 * So: guide within a phase, gate between them. That is the same line the rest
 * of this codebase draws — `setAccountRole` refuses to demote the only
 * Organizer rather than asking twice, because the damage lands on other people
 * and the remedy is cheap once named.
 *
 * EVERY REFUSAL NAMES ITS REMEDY. A gate that says no without saying what to do
 * is the app being the obstacle, which is the failure the course picker's "Use
 * «what you typed»" row exists to avoid. And every rule here is the MINIMUM
 * that makes the phase mean anything — not a checklist of good practice.
 * Flights are not required to launch, because a medal has none; a venue is not
 * required, because "no fixed course — players choose" is a real answer.
 */

// The one list of statuses that mean "not launched". Imported rather than
// repeated, for the reason lifecycle-state.ts gives beside it: launched means
// NOT on this list, and two copies of that is two answers.
import { PRE_LAUNCH_STATUSES } from "./lifecycle-state";
import { launchCardsRefusal, type RoundWithoutCard } from "./round-card-status";
import { isKnockoutRound, isPlayingRound } from "@/lib/stage-types";
import { roundNumber, type NumberedStage } from "./round-label";

export interface LaunchFacts {
  /** Rounds the field actually plays. */
  playingRounds: number;
  /** Entries in the field, confirmed. */
  confirmed: number;
  /**
   * Whether the tournament says when it is played — `Event.dates`, in the
   * organizer's own words.
   *
   * Required only to LAUNCH, which is the moment a field is told about it. A
   * draft with no date is somebody thinking, and this file's own rule is that
   * a gate states the minimum that makes the phase mean anything: a
   * tournament published to its members without a date cannot be planned
   * around, and "when is it?" is the first question every one of them asks.
   *
   * "Tentative" is a real answer — see `datesTentative` on the schema — so
   * this refuses an EMPTY date, never an unsettled one.
   */
  dated: boolean;
  /**
   * Playing rounds whose format scores against a course card that the round
   * does not have — see domain/round-card-status.ts. Required rather than
   * optional, so a caller that forgets it fails to compile instead of offering
   * a Launch button the action then refuses (Ajay, 2026-09-28).
   */
  missingCards: readonly RoundWithoutCard[];
  /**
   * Playing rounds whose type and format cannot produce a result together
   * (`roundShapeMismatch`, the stages step's own fact), by name. Required for the same reason as the
   * cards above: launch went live over a stroke round set to Match Play
   * (2026-10-16).
   */
  unscorable: readonly string[];
  /**
   * Which of `unscorable` are knockouts played by sides (`isPairsKnockout`), by name: Publish says why in the ruled
   * words rather than the general sentence (product ruling, 22 Dec 2026). Optional only because it is a subset of
   * `unscorable`, which is required: a builder that leaves it out still refuses, in the general words.
   */
  pairsKnockouts?: readonly string[];
  /**
   * A round is played in sides (a scramble, a four-ball) and no side has been
   * made (2026-10-31, gap G3). A team round with no sides has nothing to put a
   * score against — the golf professional's refusal. Built only by
   * `launchFactsFrom`, from the sides step's own fact.
   */
  noSides: boolean;
  /** A team cup's number of teams, or null when it is not a cup. A cup is two teams. */
  cupTeams: number | null;
  /**
   * Rounds whose matches the scheduler draws (a round robin) with none drawn,
   * by name. No fixtures is no result to record.
   */
  undrawn: readonly string[];
  /** Whether any flight exists — says which screen comes first for `undrawn`. */
  flightsMade: boolean;
  /**
   * The rounds scored off a handicap whose tees nobody has chosen (`teesOwedFact`), or null when none is.
   * Required, so a caller that forgets it fails to compile instead of publishing over a guess (RD-39).
   */
  teesOwed: TeesOwed | null;
  /**
   * The rounds owed their course (`courseOwedFact`, the Golf Product Lead, 23 Dec 2026): a tournament that keeps no set, a round
   * naming no course, every course on it rated. Asked after the card refusal and before the tees. Built only by `launchFactsFrom`,
   * whose `LaunchSource` holds it REQUIRED. Required here too, so a caller that forgets it fails to compile instead of publishing
   * over a guess.
   */
  courseOwed: CourseOwed | null;
}

/**
 * A ROUND OWED ITS COURSE (`courseOwedFact` in `launch-check.ts` is the one rule): the rounds, in play order. The app never names
 * the course itself: choosing it moves the round off the kept card onto that course's pars, stroke index and tees.
 */
export interface CourseOwed {
  rounds: readonly { id: string; label: string }[];
}

/** "Round 2", "Round 2 and Round 3", "Round 1, Round 2 and Round 3", or past three "Round 2 and 4 more". A blank label reads "A round". */
function courseRounds(owed: CourseOwed): { names: string; one: boolean } {
  const labels = owed.rounds.map((r) => r.label || "A round");
  const names = labels.length > 3 ? `${labels[0]} and ${labels.length - 1} more` : andList(labels);
  return { names, one: labels.length === 1 };
}

/**
 * PUBLISHING ASKS A ROUND NAMING NO COURSE FOR ITS COURSE (the Golf Product Lead, 23 Dec 2026). Once every course of the tournament
 * is rated, a round played "nowhere" gives its field the Handicap Index as it is (Rules of Handicapping 6.1 work a Course Handicap
 * from the tees played), and those strokes freeze at the first card. The words are the ruled ones, written here and nowhere else.
 */
export function courseRefusal(owed: CourseOwed | null): string | null {
  if (!owed || owed.rounds.length === 0) return null;
  const { names, one } = courseRounds(owed);
  return one
    ? `${names} has no course, so its players would get strokes off the Handicap Index as it is. Choose its course on Rounds & formats before publishing.`
    : `${names} have no course, so their players would get strokes off the Handicap Index as it is. Choose each one's course on Rounds & formats before publishing.`;
}

/** The round's own line under its **Course**, before and after publishing, while it is owed its course. */
export function courseOwedLine(label: string): string {
  return `No course chosen, so ${label || "the round"}'s players get strokes off the Handicap Index as it is.`;
}

/** The step bar's reason on Rounds & formats while the course is what the gate refuses on. */
export function courseStepWords(owed: CourseOwed): string {
  const { names, one } = courseRounds(owed);
  return `${names} ${one ? "has" : "have"} no course chosen.`;
}

/** The title of the notice on Rounds & formats while the course is what publishing waits for: the title that screen already uses for this job. */
export const COURSE_OWED_TITLE = "A round has no course chosen";

/**
 * THE TEES NOBODY CHOSE (RD-39; `teesOwedFact` in `launch-check.ts` is the one rule). The rounds that still need
 * them, in play order, and the one place that answers it: the event's own tees on Event details, or the round's own,
 * where the event's are chosen at another course (or may no longer be changed).
 */
export interface TeesOwed {
  rounds: readonly { id: string; label: string }[];
  on: "event" | "round";
}

/** Two or more names, said the way a person says them: "Round 1, Round 2 and Round 3". */
function andList(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The rounds whose tees are owed, in play order, by their own names: "Round 1 and Round 2". The refusal and the Publish box's Tees line say it. */
export function teesOwedRounds(owed: TeesOwed): string {
  return andList(owed.rounds.map((r) => r.label || "the round"));
}

/**
 * PUBLISHING WITH NO TEES CHOSEN IS REFUSED (RD-39; the Golf Pro's GP-2). A Course Handicap is worked from the Course
 * Rating, Slope and par OF THE TEES PLAYED (Rules of Handicapping, Rule 6.1), and a score goes live the moment an
 * event is published, so a set nobody named would be frozen into the first card. The words are the ruled ones.
 */
export function teesRefusal(owed: TeesOwed | null): string | null {
  if (!owed || owed.rounds.length === 0) return null;
  const which = owed.on === "round" ? ` for ${teesOwedRounds(owed)}` : "";
  return `Choose the tees${which} first. Handicaps are worked from the tees played.`;
}

/**
 * Why this tournament cannot go live, or null when it can.
 *
 * Two conditions, and each is the difference between a live tournament and an
 * empty one. Nothing about readiness, tee times or money: those are judgements
 * a committee makes, and refusing on them would be this file deciding how to
 * run a golf club.
 */
export function launchRefusal(facts: LaunchFacts): string | null {
  if (facts.playingRounds < 1) {
    return "There are no rounds yet, so there is nothing to play. Add a round on Rounds & formats, then publish.";
  }
  if (facts.confirmed < 1) {
    return "Nobody is entered yet, so there is nobody to publish it to. Add players, or approve the entries waiting, on Entries, then publish.";
  }
  if (!facts.dated) {
    // "Tournament details" is the screen's name in the sidebar. This said
    // "Tournament setup", which is no screen a newcomer can find.
    return "This tournament has no dates, so nobody can plan around it. Add them on Event details — mark them tentative if the committee hasn't fixed them yet — then publish.";
  }
  if (facts.unscorable.length > 0) {
    const pairs = facts.pairsKnockouts ?? [];
    if (pairs.length > 0) {
      // A pairs knockout: the draw seats single players, so partners could meet (product ruling, 22 Dec 2026).
      const one = pairs.length === 1;
      return `${andList(pairs)} (Bracket) — Pairs knockouts are not ready yet. Change ${one ? "it" : "them"} to Match Play on Rounds & formats, then publish.`;
    }
    const names = facts.unscorable.join(" and ");
    return `${names} cannot be scored in the format ${facts.unscorable.length === 1 ? "it is" : "they are"} set to. Choose another format on ${facts.unscorable.length === 1 ? "its card" : "their cards"} on Rounds & formats, then publish.`;
  }
  /**
   * SETUP THAT MAKES A ROUND UNSCORABLE (2026-10-31, gap G3 — the panel: tournament
   * director, golf professional, UX Writer). Refused because there is nothing to
   * score against, and because each remedy is locked once launched (sides and
   * draws are structural changes). Everything else the setup flow says is open —
   * no flights on a medal, no tee sheet, the money question — is a WARNING in the
   * launch dialog (`launchCheck`), never a refusal: a club may run those its way.
   */
  if (facts.noSides) {
    return "This tournament is played in sides and none are made yet, so its team rounds cannot be scored. Make the sides on Teams & pairs, then publish.";
  }
  if (facts.cupTeams !== null && facts.cupTeams !== 2) {
    return facts.cupTeams === 0
      ? "A team cup needs its two teams, and none are named yet, so no session can be scored. Name them on Team cup, then publish."
      : `A team cup is two teams, and this one has ${facts.cupTeams}, so no session can be scored. Make it two on Team cup, then publish.`;
  }
  if (facts.undrawn.length > 0) {
    const one = facts.undrawn.length === 1;
    const subject = `${andList(facts.undrawn)} ${one ? "has" : "have"} no pairings, so there are no matches to score.`;
    return facts.flightsMade
      ? `${subject} Generate them on Rounds & formats, then publish.`
      : `${subject} Make flights on Flights and generate the pairings on Rounds & formats, then publish.`;
  }
  /**
   * A round the format cannot score. Score entry already refused it — on the
   * first tee, which is the worst moment to find out. Only par and stroke
   * index decide this; an unchecked card, missing distances or unrated tees
   * are warnings elsewhere and never stop a launch.
   *
   * Then a round owed its course (23 Dec 2026), BEFORE the tees: the course decides which tees can be asked for. A round the
   * card refusal names is never named by the course one (`courseOwedFact` is handed them).
   */
  return launchCardsRefusal(facts.missingCards) ?? courseRefusal(facts.courseOwed) ?? teesRefusal(facts.teesOwed);
}

export interface PlayFacts {
  /** draft | registration | ready | live | completed. */
  status: string;
  /**
   * Whether ANY result exists anywhere in this tournament — a settled match or
   * a scorecard, the same two sources `resultsIn` counts.
   *
   * This is the whole of the migration story, so it is a fact rather than a
   * flag somebody sets. See below.
   */
  anyResult: boolean;
}

/**
 * Why a score cannot be entered yet, or null when it can.
 *
 * LAUNCH IS THE TRANSITION FROM SETTING UP TO PLAYING, and until now it gated
 * nothing: a tournament left in draft played a full round, and the only sign
 * was a banner on the organizer's dashboard saying so. This is the gate the
 * phase model at the top of this file always implied — "guide within a phase,
 * gate between them" — applied to the one transition that had no gate.
 *
 * THE EXEMPTION IS THE POINT, and without it this must not ship. A tournament
 * that is ALREADY UNDER WAY in draft is not locked retroactively. The reason
 * is specific rather than cautious: a player standing on the 14th green cannot
 * launch anything — only staff can — so refusing their card mid-round strands
 * them with a remedy that is not theirs to apply. The deferred register has
 * carried this item as "blocked on old data" precisely because turning the
 * gate on retroactively would lock live players out of rounds they are in the
 * middle of, and the seeded Demo Cup is one of those tournaments.
 *
 * So the rule is: you cannot START play without launching. A tournament that
 * already started keeps going, and the dashboard banner keeps saying its
 * status is out of date — which is a thing to tidy, not a thing to break.
 *
 * It self-clears. Every tournament begun after this has to launch before its
 * first score, so the exempt population only ever shrinks.
 */
export function playRefusal(facts: PlayFacts): string | null {
  if (!PRE_LAUNCH_STATUSES.includes(facts.status)) return null;
  // Already under way. Not ours to stop halfway through.
  if (facts.anyResult) return null;
  return "This tournament hasn’t been published to players yet, so play hasn’t started. An organizer can publish it from the dashboard.";
}

export interface FinishFacts {
  /** Cards complete but still waiting for somebody to sign them off. */
  pendingConfirmations: number;
  /**
   * Cards and match results somebody has said are wrong.
   *
   * Required rather than optional on purpose. This gate used to read the
   * review queue's total alone, and disputes are deliberately NOT in that
   * total — so a tournament could be finished, its standings published as
   * final, over a result still in dispute. A caller that forgets this field
   * now fails to compile instead of reopening that hole.
   */
  disputed: number;
}

/**
 * Why this tournament cannot be marked finished, or null when it can.
 *
 * ONE CONDITION, and it is about the RESULT rather than about tidiness.
 * Completing publishes the standings as final and starts the retention
 * countdown; doing it with cards still awaiting review declares a winner from
 * scores nobody has agreed. The remedy is on one screen and takes a minute.
 *
 * DELIBERATELY NOT REFUSED: a tournament with no scores at all. A club that
 * abandons a day to weather has to be able to close it, and a gate that traps
 * an abandoned event would be the app arguing with the weather.
 */
export function finishRefusal(facts: FinishFacts): string | null {
  // First, because it is the stronger reason and has a different remedy: a
  // dispute is settled on the card or the match, not approved from a list.
  // Rule 20.2b — the Committee decides, and the result is final only then.
  if (facts.disputed > 0) {
    const n = facts.disputed;
    return `${n} result${n === 1 ? " is" : "s are"} disputed, so the tournament can’t be finished yet. Open ${n === 1 ? "it" : "them"} on Score entry, settle the question, then finish.`;
  }
  if (facts.pendingConfirmations > 0) {
    const n = facts.pendingConfirmations;
    // "result", as the dispute line above says it: the count holds match
    // results as well as cards, and a match-play league read "540 cards are
    // still waiting" with not a card in it (2026-10-10).
    return `${n} result${n === 1 ? " is" : "s are"} still waiting to be signed off, so the result is not settled yet. Approve or correct ${n === 1 ? "it" : "them"} on Score entry, then finish.`;
  }
  return null;
}

/**
 * COMPLETING WITH ROUNDS NOBODY HAS PLAYED (2026-10-31, the panel: tournament director, golf
 * professional, UX Writer).
 *
 * Completing closes every round still open — so a two-day outing could close Round 2 as not
 * played with one confirm, by mistake. A committee may mean it (a round abandoned to the weather;
 * the result stands on the rounds played — the Committee's call under the Rules), so it is ASKED,
 * never refused. Only when NOTHING has been scored at all is it refused: there is no result.
 *
 * A round with any score is not "unplayed" (its partial scores stand, as before), and a round the
 * committee has already closed has had its question answered.
 */
export interface CompletingRound {
  number: number;
  hasResult: boolean;
  closed: boolean;
}

export const NOTHING_SCORED = "Nothing has been scored yet, so there is no result to complete.";

/** "Round 2", "Rounds 2 and 3", "Rounds 2, 3 and 4". */
export function roundsInWords(numbers: number[]): string {
  if (numbers.length === 1) return `Round ${numbers[0]}`;
  return `Rounds ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
}

/**
 * What completing has to say about the rounds first: a refusal (nothing scored), a question
 * (some rounds unplayed), or nothing. The words are the panel's, agreed 31 Oct.
 */
/**
 * The same check over a tournament's stages, so the action that refuses and the screen that asks
 * first read one list: its playing rounds, numbered as everywhere else, against the rounds that
 * have a result in any of the tables a result is filed in.
 */
export function completingCheckFor(
  stages: readonly (NumberedStage & { id: string; closedAt?: Date | string | null })[],
  roundsWithResults: ReadonlySet<string>,
  /** The knockout's draws, or null where the tournament has none. */
  knockout: { draws: readonly KnockoutDrawFact[] } | null,
): { refuse: string } | { ask: string } | null {
  const rounds = completingRoundsCheck(
    stages
      .filter((s) => isPlayingRound(s.type))
      .map((s) => ({ number: roundNumber(stages, s.id), hasResult: roundsWithResults.has(s.id), closed: s.closedAt != null })),
  );
  if (rounds) return rounds;
  const begun = stages.some((s) => isKnockoutRound(s.type) && roundsWithResults.has(s.id));
  const ask = knockout && begun ? unfinishedKnockoutAsk(knockout.draws) : null;
  return ask ? { ask } : null;
}

/** A draw as completing judges it: `DrawFacts`, which the state machine already reads. */
export interface KnockoutDrawFact {
  /** "", "Plate", "Flight 2": as the draw is named on screen. */
  label: string;
  /** Players in it; a draw of one has no tie to play. */
  entrants: number;
  /** Its Final has a winner. */
  finalDecided: boolean;
}

/**
 * COMPLETING A KNOCKOUT WHOSE FINAL HAS NOT BEEN PLAYED (12 Dec 2026). It was let
 * through without a word, and then the winner of the medal before it was named
 * champion and the season table filled in the medal's order. A committee may
 * abandon a knockout, so it is ASKED, and told what it gets: no champion and no
 * places (`finishingPositions` gives none). Null when every Final is decided.
 */
export function unfinishedKnockoutAsk(draws: readonly KnockoutDrawFact[]): string | null {
  const open = draws.filter((d) => d.entrants >= 2 && !d.finalDecided);
  if (open.length === 0) return null;
  const mainOpen = open.includes(draws[0]);
  const named = draws.length > 1 ? open.map((d) => d.label).filter(Boolean) : [];
  const what =
    named.length === 0
      ? "The knockout is not finished: its Final has no result."
      : named.length === 1
        ? `The knockout is not finished: the ${named[0]} Final has no result.`
        : `The knockout is not finished: the ${named.slice(0, -1).join(", ")} and ${named[named.length - 1]} Finals have no result.`;
  return `${what} Completing now names no champion${mainOpen ? " and gives nobody a place" : " there"}.`;
}

export function completingRoundsCheck(rounds: CompletingRound[]): { refuse: string } | { ask: string } | null {
  if (rounds.length === 0) return null;
  if (rounds.every((r) => !r.hasResult)) return { refuse: NOTHING_SCORED };
  const unplayed = rounds.filter((r) => !r.hasResult && !r.closed).map((r) => r.number);
  if (unplayed.length === 0) return null;
  const one = unplayed.length === 1;
  return {
    ask: `${roundsInWords(unplayed)} ${one ? "has" : "have"} no scores. Completing will close ${one ? "it" : "them"} as not played, and results will be decided on the rounds played.`,
  };
}

/**
 * COMPLETING OVER A CUT THAT IS WAITING TO BE MADE AGAIN (11 Dec 2026) is REFUSED, as a result nobody has settled is
 * (`finishRefusal`), and for the same reason: who made the cut decides who holds a place, and a pot.
 *
 * A round re-opened after its cut (`cutsToMakeAgain`) is made again by marking it finished. Completing closes every
 * open round and makes no cut (Ajay, 5 Oct 2026), so it closed them over the OLD one: players read "Missed the cut" who
 * had made it, on a card corrected since. Refused rather than made here, because marking the round finished IS
 * the committee approving the cut. A cut never made at all is not this: completing makes none, and nobody has missed it.
 *
 * The first such round only, in play order: the cut after a later one is drawn from the field this one settles.
 */
export function reopenedCutRefusal(rounds: readonly { label: string; cutToMakeAgain: boolean }[]): string | null {
  const round = rounds.find((r) => r.cutToMakeAgain)?.label;
  if (!round) return null;
  return `${round} was re-opened after its cut was made, so who made the cut isn’t settled. Tick “This round is finished” on ${round} on Rounds & formats to make the cut again, then finish.`;
}

/** Every status a tournament can hold, in the order it passes through them. */
export const EVENT_STATUSES = [...PRE_LAUNCH_STATUSES, "live", "completed"];

export type StatusMove =
  | { kind: "write" }
  /** Going live from setting up IS launching, and has to go through that gate. */
  | { kind: "launch" }
  | { kind: "refuse"; error: string };

/**
 * WHAT A REQUEST TO CHANGE A TOURNAMENT'S STATUS ACTUALLY IS.
 *
 * The status action took any string and wrote it. Three things followed, none
 * of them offered by any screen:
 *
 *   "live" on a draft      went live around the launch gate — no rounds, nobody
 *                          in the field, no launch time, setup left unlocked
 *   an unknown word        was read as "draft", so a typo took a tournament off
 *                          its members' screens
 *   "draft" on a live one  the same, deliberately
 *
 * A status is MOVED, and the moves are few. Before launch a committee can step
 * back and forth freely: nothing has been published. Going live is launching,
 * whichever door asks. Finishing has its own gate (`finishRefusal`). And once
 * a tournament has been launched it does not return to setting up — its
 * members are looking at it, and Unlock setup is the way to correct it without
 * taking it away from them.
 *
 * An unknown value is REFUSED. Coercing it to the safest-looking one is how a
 * mistake becomes an action.
 */
export function statusMove(from: string, to: string): StatusMove {
  if (!EVENT_STATUSES.includes(to)) return { kind: "refuse", error: "That is not a tournament status." };
  const launched = !PRE_LAUNCH_STATUSES.includes(from);
  if (launched && PRE_LAUNCH_STATUSES.includes(to)) {
    return {
      kind: "refuse",
      error: "This tournament has been published to players, so it can’t go back to setting up. Make a committee correction to change it — its players keep seeing it while you do.",
    };
  }
  /**
   * ONE SETTING-UP STEP (Ajay, 2026-10-31, gap G1). The old ladder's three
   * pre-launch words read as one, and since migration A045 (state machine PR 8)
   * one is all that is stored: the other two are not statuses at all, and the
   * first line refuses them. The action is a public endpoint, so a request to
   * "move" to setting up is REFUSED rather than written: a stored value nothing
   * reads differently is still a change nobody asked for.
   */
  if (PRE_LAUNCH_STATUSES.includes(to)) {
    return {
      kind: "refuse",
      error: "There is one Setting up step before publishing, so there is nothing to move it to. Publish it from the dashboard when setup is done.",
    };
  }
  if (to === "live" && !launched) return { kind: "launch" };
  return { kind: "write" };
}

/**
 * PUBLISH TO PLAYERS (S4, 9 Dec 2026): THE ONE RULE. NO DIRECTIVE: pure.
 *
 * One press joins two acts that already exist: the tournament goes live (scoring opens, set-up is fixed) and every
 * saved tee sheet not yet shown is published with it, so a player is never handed an open card with no tee time. This
 * function answers, for every caller, the three questions the press raises:
 *
 *   may it be pressed      the machine's launch refusal, passed through WORD FOR WORD (never recomputed here); then a
 *                          tournament already launched is refused in the machine's own words (`ALREADY_LAUNCHED`)
 *   which sheets go out    `sheetsThePressPublishes`, the ONE place that chooses them (below)
 *   what players are told  the lines the dialog shows under "What players see", so it can never promise a sheet the
 *                          press does not publish
 *
 *   who is left off        `leftOffWarning`: a sheet that goes out with an entered player on no group NAMES them
 *
 * Its caller does it: `publishToPlayersNow` (`services/publish-to-players.ts`), in one transaction. Nothing here reads a
 * database or a clock. Every argument is REQUIRED, so a caller written later cannot leave a fact out and get a default.
 */
import { isLaunched } from "./lifecycle-state";
import { ALREADY_LAUNCHED, type RoundFacts } from "./tournament-status";
import type { PlayersSee } from "./launch-lists";
import type { LaunchWarning } from "./launch-check";
import { listNames } from "../format";

/** One round, as the machine states it (`RoundFacts`): never a second reading of the stage row. */
export type PublishRound = Pick<RoundFacts, "id" | "label" | "teeSheetSaved" | "teeSheetPublished">;

export interface PublishFacts {
  /** `Event.status`. */
  status: string;
  /** `tournamentStatus(facts).refusals.launch`: the machine's answer, never recomputed here. */
  launchRefusal: string | null;
  /** The machine's rounds, in play order (`TournamentFacts.rounds`). */
  rounds: readonly PublishRound[];
}

export type PublishAnswer =
  | { ok: false; refusal: string }
  | {
      ok: true;
      /** The sheets the press publishes, in play order. */
      publishSheets: { id: string; label: string }[];
      /** Rounds whose tee sheet is the question and none is saved: their times wait. Labels, in play order. */
      noSheet: string[];
      /** What players see, for the dialog's second list (`PlayersSee`). */
      tells: PlayersSee[];
    };

/** Said when nothing goes out: no sheet is published by the press. */
export const PUBLISH_SENDS_NOTHING = "No message goes out when you publish.";

/** Said when sheets go out: the notice is the tee-time push that already exists, and it reaches only phones that allowed it. */
export const PUBLISH_SENDS_TEE_TIMES = "Each player on those sheets is sent their tee time. Those with notifications on get an alert; everyone sees it in TourneyHQ.";

/** Said when a tee sheet is the question and none is saved, so none can go out. */
export const PUBLISH_NO_SHEET_SAVED = "Tee times are not published yet: no tee sheet is saved.";

/** Said when every saved sheet was already published before the press. */
export const PUBLISH_SHEETS_ALREADY_OUT = "Tee times are already published.";

/**
 * WHICH SAVED SHEETS THE PRESS PUBLISHES: THE ONE PLACE THAT CHOOSES (the Principal Engineer's design, section 2).
 *
 * Every round whose sheet is SAVED and not yet shown. A round with no sheet question (`teeSheetSaved: null`, a league
 * whose players arrange their own matches) is never chosen; a round with no saved sheet is never chosen; one already
 * published is not chosen again (its players were told when it went out).
 *
 * NARROWING TO ROUND 1 ONLY (if the Golf Product Lead rules it) IS ONE LINE: `return rounds.slice(0, 1).filter(...)`.
 * The dialog, the service and the notices all read this list, so nothing else changes.
 */
export function sheetsThePressPublishes(rounds: readonly PublishRound[]): PublishRound[] {
  return rounds.filter((r) => r.teeSheetSaved === true && !r.teeSheetPublished);
}

/** "Round 1", "Round 1 and Round 2", "Round 1, Round 2 and Round 3"; "" where no round has a label. */
function listWords(labels: readonly string[]): string {
  const named = labels.filter(Boolean);
  if (named.length <= 1) return named[0] ?? "";
  return `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
}

/** The tee-times line of what players see. */
export function teeTimesTold(publish: readonly { label: string }[], noSheet: readonly string[], rounds: readonly PublishRound[]): string | null {
  if (publish.length > 0) {
    const which = listWords(publish.map((r) => r.label));
    const out = which ? `Tee times go out for ${which}.` : "Tee times go out.";
    const wait = listWords(noSheet);
    return wait ? `${out} ${wait} ${noSheet.length === 1 ? "has" : "have"} no tee sheet saved, so ${noSheet.length === 1 ? "its" : "their"} times wait.` : out;
  }
  if (rounds.some((r) => r.teeSheetPublished)) return PUBLISH_SHEETS_ALREADY_OUT;
  if (rounds.some((r) => r.teeSheetSaved !== null)) return PUBLISH_NO_SHEET_SAVED;
  return null;
}

/** One sheet the press publishes, and the entered players it gives no time. */
export interface LeftOff {
  /** The round's label; "" on a one-round tournament. */
  label: string;
  names: readonly string[];
}

/**
 * WHO THE SHEETS GOING OUT LEAVE WITH NO TEE TIME (the Golf Product Lead, 9 Dec, point 4): named in the dialog, as a warning
 * and never a refusal, so the secretary does not learn it from a player. Null where every entered player is drawn.
 */
export function leftOffWarning(leftOff: readonly LeftOff[], screen: string): LaunchWarning | null {
  const some = leftOff.filter((l) => l.names.length > 0);
  if (some.length === 0) return null;
  const says = some
    .map((l) => `${l.label ? `${l.label}'s tee sheet` : "The tee sheet"} leaves out ${listNames([...l.names])}, so ${l.names.length === 1 ? "that player has" : "they have"} no tee time.`)
    .join(" ");
  return { says, fix: `Place them on ${screen}`, href: "/foursomes", screen, afterLaunch: "open" };
}

/** WHAT THE SCREEN SAYS ONCE IT IS DONE, from what the press did and never from the dialog as it was read beforehand. */
export function publishedSaid(published: readonly { label: string }[], rounds: readonly PublishRound[]): string {
  if (published.length > 0) {
    const which = listWords(published.map((r) => r.label));
    return which ? `Published to players. Tee times are out for ${which}.` : "Published to players. Tee times are out.";
  }
  if (rounds.some((r) => r.teeSheetPublished)) return "Published to players. Tee times were already out.";
  if (rounds.some((r) => r.teeSheetSaved === false)) return "Published to players. No tee sheet is saved yet, so nobody has a tee time.";
  return "Published to players.";
}

/** MAY IT BE PRESSED, WHICH SHEETS GO OUT, AND WHAT PLAYERS ARE TOLD: the one answer (header). */
export function publishToPlayers(facts: PublishFacts): PublishAnswer {
  if (facts.launchRefusal) return { ok: false, refusal: facts.launchRefusal };
  if (isLaunched(facts.status)) return { ok: false, refusal: ALREADY_LAUNCHED };

  const publishSheets = sheetsThePressPublishes(facts.rounds).map((r) => ({ id: r.id, label: r.label }));
  const noSheet = facts.rounds.filter((r) => r.teeSheetSaved === false).map((r) => r.label);
  const tells: PlayersSee[] = [];
  const times = teeTimesTold(publishSheets, noSheet, facts.rounds);
  if (times) tells.push({ key: "teeTimes", text: times });
  tells.push({ key: "message", text: publishSheets.length > 0 ? PUBLISH_SENDS_TEE_TIMES : PUBLISH_SENDS_NOTHING });
  return { ok: true, publishSheets, noSheet, tells };
}

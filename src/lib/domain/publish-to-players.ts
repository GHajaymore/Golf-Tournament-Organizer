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
 *   what is held back      `sheetsNotPublished`: a saved sheet that gives somebody in the round's field no group is not shown to
 *                          players, however it was drawn (golf ruling 1, 28 Dec 2026). It never refuses the press: the tournament
 *                          goes live, the sheet stays as it is saved, and the dialog says so and NAMES them (`leftOffWarning`)
 *
 * Its caller does it: `publishToPlayersNow` (`services/publish-to-players.ts`), in one transaction. Nothing here reads a
 * database or a clock. Every argument is REQUIRED, so a caller written later cannot leave a fact out and get a default.
 */
import { isLaunched } from "./lifecycle-state";
import { ALREADY_LAUNCHED, type RoundFacts } from "./tournament-status";
import type { PlayersSee } from "./launch-lists";
import type { LaunchWarning } from "./launch-check";
import { noGroupWords, putInAGroup } from "./tee-sheet";

/** One round, as the machine states it (`RoundFacts`): never a second reading of the stage row. */
export type PublishRound = Pick<RoundFacts, "id" | "label" | "teeSheetSaved" | "teeSheetPublished" | "teeSheetUnplaced">;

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
 * Every round whose sheet is SAVED, not yet shown and gives everybody in its field a group. A round with no sheet question (`teeSheetSaved: null`, a league
 * whose players arrange their own matches) is never chosen; a round with no saved sheet is never chosen; one already
 * published is not chosen again (its players were told when it went out).
 *
 * NARROWING TO ROUND 1 ONLY (if the Golf Product Lead rules it) IS ONE LINE: `return rounds.slice(0, 1).filter(...)`.
 * The dialog, the service and the notices all read this list, so nothing else changes.
 */
export function sheetsThePressPublishes(rounds: readonly PublishRound[]): PublishRound[] {
  return rounds.filter((r) => r.teeSheetSaved === true && !r.teeSheetPublished && r.teeSheetUnplaced === 0);
}

/** The saved sheets the press leaves as they are: somebody in the round's field has no group on them. In play order. */
export function sheetsNotPublished(rounds: readonly PublishRound[]): PublishRound[] {
  return rounds.filter((r) => r.teeSheetSaved === true && !r.teeSheetPublished && r.teeSheetUnplaced > 0);
}

const timesOf = (label: string, the: string) => (label ? `${label}'s tee times` : `${the} tee times`);

/**
 * "Round 1's tee times are not published: 3 players have no group." THE ONE PLACE THESE WORDS ARE TYPED: the press says them before and
 * after it (`heldBack`), and the new Publish box's Times line is handed them (`services/publish-lines.ts`). `label` is the machine's
 * own (`RoundFacts.label`, "" where a round has none), never a screen's, which may be a round's type or hold a hard space.
 */
export function heldSays(label: string, n: number): string {
  return `${timesOf(label, "The")} are not published: ${noGroupWords(n)}`;
}

/** One sentence for each sheet held back: said before the press and after it. */
function heldBack(rounds: readonly PublishRound[]): string {
  return sheetsNotPublished(rounds).map((r) => heldSays(r.label, r.teeSheetUnplaced)).join(" ");
}

/** "Round 1", "Round 1 and Round 2", "Round 1, Round 2 and Round 3" (names the same way); "" where no round has a label. */
function listWords(labels: readonly string[]): string {
  const named = labels.filter(Boolean);
  if (named.length <= 1) return named[0] ?? "";
  return `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
}

/** The tee-times line of what players see. */
export function teeTimesTold(publish: readonly { label: string }[], noSheet: readonly string[], rounds: readonly PublishRound[]): string | null {
  const held = heldBack(rounds);
  if (publish.length > 0) {
    const which = listWords(publish.map((r) => r.label));
    const out = which ? `Tee times go out for ${which}.` : "Tee times go out.";
    const wait = listWords(noSheet);
    const unsaved = wait ? `${wait} ${noSheet.length === 1 ? "has" : "have"} no tee sheet saved, so ${noSheet.length === 1 ? "its" : "their"} times wait.` : "";
    return [out, held, unsaved].filter(Boolean).join(" ");
  }
  if (rounds.some((r) => r.teeSheetPublished)) return [PUBLISH_SHEETS_ALREADY_OUT, held].filter(Boolean).join(" ");
  if (held) return held;
  if (rounds.some((r) => r.teeSheetSaved !== null)) return PUBLISH_NO_SHEET_SAVED;
  return null;
}

/** One saved sheet the press does not publish, and the players in the round's field it gives no group. */
export interface LeftOff {
  /** The round's label; "" on a one-round tournament. */
  label: string;
  names: readonly string[];
}

/** How many players are named; the rest are counted. */
const NAMED = 5;

/**
 * WHO HAS NO GROUP ON A SAVED SHEET, AND WHAT TO DO (golf ruling 1, 28 Dec 2026): said in the dialog before the press, as a warning
 * and never a refusal, so the secretary does not learn it from a player. Null where everybody has a group.
 */
export function leftOffWarning(leftOff: readonly LeftOff[], screen: string): LaunchWarning | null {
  const some = leftOff.filter((l) => l.names.length > 0);
  if (some.length === 0) return null;
  const says = some
    .map(({ label, names }) => {
      const who = names.length > NAMED ? `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more` : listWords(names);
      return `${label ? `${label}: ` : ""}${who} ${names.length === 1 ? "has" : "have"} no group. ${putInAGroup(names.length)}, then publish ${timesOf(label, "the")}.`;
    })
    .join(" ");
  return { says, fix: `Place them on ${screen}`, href: "/foursomes", screen, afterLaunch: "open" };
}

/** WHAT THE SCREEN SAYS ONCE IT IS DONE, from what the press did and never from the dialog as it was read beforehand. */
export function publishedSaid(published: readonly { label: string }[], rounds: readonly PublishRound[]): string {
  const held = heldBack(rounds);
  const said = (...parts: string[]) => parts.filter(Boolean).join(" ");
  if (published.length > 0) {
    const which = listWords(published.map((r) => r.label));
    return said(which ? `Published to players. Tee times are out for ${which}.` : "Published to players. Tee times are out.", held);
  }
  if (rounds.some((r) => r.teeSheetPublished)) return said("Published to players. Tee times were already out.", held);
  if (held) return said("Published to players.", held);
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

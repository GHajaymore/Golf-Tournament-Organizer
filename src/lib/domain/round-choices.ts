import { GOLF_FORMATS, SAME_GAME_AS, boardKind, isPlayable, lookupFormat, needsTeams } from "@/lib/formats";
import { roundShapeMismatch } from "@/lib/domain/round-shape";
import { basisFor, isStablefordFormat, isStablefordRound } from "@/lib/domain/week-basis";

/**
 * WHAT A ROUND OF A GIVEN TYPE MAY BE PLAYED AS — the one list both pickers on
 * Rounds & formats offer, and the one the server accepts (2026-10-16).
 *
 * Walked as a new organizer that day: "Stroke play round", Format "Match Play",
 * Add — and the round was created, its card said "This round cannot be scored
 * as set", and the setup strip marked Rounds & formats DONE over the
 * tournament's only round. Every format was offered for every type, with Match
 * Play first. `roundShapeMismatch` already knew which pairs cannot produce a
 * result; nothing asked it before the round existed. So the list is built from
 * it here, and `addStage` / `setStageFormat` refuse what it leaves out.
 *
 * A round ALREADY holding a format the list leaves out (stored before this, or
 * the US name below) still shows it, so the picker never claims a value the
 * round does not have — the warning on the card says what is wrong with it.
 */

export interface FormatChoice {
  /** The stored format name — what is sent to the server. */
  name: string;
  /** What the picker shows: the name, with a few words where two look alike. */
  label: string;
  /** Played on your own, or as a side. */
  group: "own" | "side";
}

/**
 * The words that tell look-alikes apart, said in the picker rather than behind
 * an ⓘ. A golfer reading "Four-Ball" and "Best Ball" side by side cannot tell
 * which the club plays; the difference is how many make up a side and what
 * share of handicap they get.
 */
const HINTS: Record<string, string> = {
  "Four-Ball": "pairs, the better ball counts",
  "Best Ball": "sides of 2 to 4, the best ball counts",
  Shamble: "best drive, then own ball",
  // "(alternate shot)" so an American organizer, to whom a "foursome" is a group of
  // four, still finds the name they know (the golf professional on the review panel).
  Foursomes: "(alternate shot) — one ball, alternate shots",
  // "Choose one ball" is the defining step of both, and was missing (same reviewer).
  "Chapman / Pinehurst": "both drive, swap, choose one ball, then alternate",
  Greensomes: "both drive, choose one ball, then alternate",
  Scramble: "best shot every time",
  "Texas Scramble": "a scramble with a minimum of drives each (the Committee sets it)",
};

/**
 * Not offered for a new choice: the same game as another entry under another
 * name. Alternate Shot is foursomes (the catalogue says so — "Foursomes by
 * another name"), and listing both made a newcomer choose between two names
 * for one format. Kept in the catalogue, so a round set to it reads as before.
 */

/** The format a round of this type is played in at most clubs, chosen for the organizer. */
export function naturalFormatFor(type: string): string {
  switch (type) {
    case "Stroke Play Round":
      return "Stroke Play";
    case "Team Session":
      return "Four-Ball";
    default:
      // A round robin, a knockout and a single match are match play at a club.
      return "Match Play";
  }
}

/**
 * The format the round builder offers and sends for the kind of round chosen:
 * the one it already holds where that kind can be scored in it, otherwise the
 * kind's natural one. Asked each render rather than kept beside the kind, so a
 * chosen kind can never be without a format that fits it (CI run 41950657167:
 * the select read "" for 247 s after Round robin, Add, Bracket pressed fast).
 * Empty only while no kind is chosen.
 */
export function addFormatFor(type: string, held: string): string {
  if (!type) return "";
  return held && formatChoicesFor(type).some((c) => c.name === held) ? held : naturalFormatFor(type);
}

/** Played as a side when the catalogue's own family says so — not the screen's styling helper. */
function groupOf(format: string): "own" | "side" {
  return (lookupFormat(format)?.sideSize ?? 1) > 1 ? "side" : "own";
}

/** Whether a round of this type can be played in this format. */
export function formatFitsRound(type: string, format: string): boolean {
  return isPlayable(format) && roundShapeMismatch(type, format) === null;
}

/**
 * The formats to offer for a round of `type`, in the catalogue's order.
 * `current` is the round's own format, shown even where it would not be offered.
 */
export function formatChoicesFor(type: string, current = ""): FormatChoice[] {
  const out: FormatChoice[] = [];
  for (const f of GOLF_FORMATS) {
    const offered = formatFitsRound(type, f.name) && !SAME_GAME_AS[f.name];
    if (!offered && f.name !== current) continue;
    const hint = HINTS[f.name];
    // A hint opening with a bracket is another name for the game, so it joins with a space.
    const label = !hint ? f.name : hint.startsWith("(") ? `${f.name} ${hint}` : `${f.name} — ${hint}`;
    out.push({ name: f.name, label, group: groupOf(f.name) });
  }
  if (current && !out.some((c) => c.name === current)) {
    out.unshift({ name: current, label: current, group: groupOf(current) });
  }
  return out;
}


/**
 * HOW A NEW ROUND IS DECIDED: off handicap, as most club competitions are.
 *
 * Ajay, 2026-10-16: "made it default as the usual golf clubs play". A club's
 * medal, its Stableford and its knockout are played off handicap; a scratch
 * championship is the exception and says so with one tap on Gross. The round
 * was created on gross, so every new medal was a scratch medal unless somebody
 * opened Customize and found the choice. A Stableford round is net whatever is
 * asked (`basisFor`).
 */
export function newRoundBasis(format: string): string {
  return basisFor(format, "net");
}

/**
 * THE FORM OF PLAY A STORED ROUND IS CARRIED OVER WITH: Copy last event (`cloneEvent`), the next
 * round repeating the last (`addStage`) and an accepted described set-up (`applySetupProposal`, whose
 * parser still accepts the old "stableford" basis and shows it as a points round) all ask this, and
 * nothing else (second read of #1665, SHOULD 1, raised to MUST-FIX by QA, 9 Dec 2026).
 *
 * `basisFor` never writes a points UNIT into the allocation field again and answers net for one. On
 * its own that turned a copy of a legacy individual Stroke Play round stored `scoringBasis:
 * "stableford"` (or "modified-stableford") — a round every board ranks on POINTS (`isStablefordRound`)
 * — into a net medal, with no word to the secretary, and a multi-round event would have added points
 * rounds to stroke rounds. The form of play is what the field was told and scored on, so it is
 * carried as the FORMAT the boards score it on, off handicap: the same competition in today's
 * spelling.
 *
 * WHICH TABLE is the boards' own answer, not assumed from the spelling: they choose it from the
 * FORMAT (`boardKind`, as `stablefordTableFor` and the card do), and a Stroke Play format is the
 * standard table, so both legacy spellings were scored, and are carried, as standard Stableford.
 *
 * Only where that format fits the round's type; otherwise the format stands and the basis is
 * `basisFor`'s.
 *
 * A SIDE'S round on points (a four-ball Stableford) has no Stableford format to be carried as: the
 * stored unit is the only place it is said, and the team board ranks on it (`weekBasis`). It is
 * carried on points as it is, never as a net round (PE review of #1756, M1).
 *
 * Every other round is exactly `{ format, scoringBasis: basisFor(format, basis) }`.
 */
export function carriedForm(
  type: string,
  format: string,
  basis: string | null | undefined,
): { format: string; scoringBasis: string } {
  const onPoints = !isStablefordFormat(format) && isStablefordRound(basis, format);
  if (onPoints && lookupFormat(format)?.name === "Stroke Play") {
    const scoredAs = boardKind(format) === "modified-stableford" ? "Modified Stableford" : "Stableford";
    if (formatFitsRound(type, scoredAs)) return { format: scoredAs, scoringBasis: basisFor(scoredAs, basis) };
  }
  if (onPoints && needsTeams(format)) return { format, scoringBasis: "stableford" };
  return { format, scoringBasis: basisFor(format, basis) };
}

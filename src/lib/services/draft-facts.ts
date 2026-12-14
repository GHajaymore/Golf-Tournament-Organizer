import { boardIsStableford, decidedBy, loadEventState, matchPlaces, resultView, standingRows, type EventState } from "@/lib/services/tournament";
import { totalNoteOf } from "@/lib/services/side-finish";
import { standingsFactLines, matchPlayFactLine } from "@/lib/domain/standings-facts";
import { skinsSeasonFor } from "@/lib/services/skins-pot";
import { currencyForEvent } from "@/lib/services/organization";
import { money as formatMoney } from "@/lib/domain/money-format";

/**
 * The facts a drafted message is allowed to be built from.
 *
 * This is the whole safety design of the drafting feature. A language model
 * asked to "write a recap of the club championship" will happily produce one
 * out of nothing — plausible names, plausible margins, a thrilling back nine
 * that never happened. Asked to narrate a fact sheet, it has nothing to invent
 * FROM, and the one lie it might still tell (a name nobody has) is the thing
 * checkDraft looks for afterwards.
 *
 * So the model is never told the event's name and left to remember the rest.
 * It is handed the standings, and the standings are all it gets.
 */

export interface DraftFacts {
  /** Plain text handed to the model. Human-readable on purpose — an organizer
   *  can read it and see exactly what the draft was allowed to know. */
  text: string;
  /** Every name that legitimately appears. Anything else in a draft is invented. */
  names: string[];
  eventName: string;
  /** True when there is nothing to narrate yet. */
  empty: boolean;
  /** Rounds the field plays — what a reminder needs, where a recap needs results. */
  rounds: number;
}

/**
 * THE STANDINGS A DRAFT IS WRITTEN FROM, the commentary line's and the message's (14 Dec 2026): the table that decides the
 * event (`resultView`), on cards or on match points, each player with his place in it. The commentary line had a list of its
 * own, which was match points even where a medal after them decided. Where nobody is first (`decidedBy`) nobody is numbered:
 * a list that begins "1." names a winner.
 */
export function standingsToWriteFrom(state: EventState, limit = 10): { heading: string; lines: string[]; names: string[] } {
  const numbered = decidedBy(state) !== "nothing";
  if (state.boardIsStroke) {
    // The BOARD's rows, through the board's readers — see `standingsFactLines`.
    return standingsFactLines(standingRows(state), { isStableford: boardIsStableford(state), unit: state.strokeUnitLabel, numbered }, limit);
  }
  const places = matchPlaces(state);
  const placed = state.overall.flatMap((r) => (places.has(r.player.id) ? [{ ...r, rank: places.get(r.player.id)! }] : [])).slice(0, limit);
  return {
    heading: "Standings (match play points, best first):",
    lines: placed.map((r) => matchPlayFactLine(r, numbered)),
    names: placed.map((r) => r.player.name),
  };
}

/** Two decimal places without a floating-point tail. */
/* Amounts here go into a message a club SENDS to its members, so writing
   them in the wrong currency is wrong in front of the people it is about.
   Resolved per call from the club, below, rather than baked in. */

/**
 * Assemble what is true about an event right now.
 *
 * Deliberately capped. A 120-player field listed in full would crowd out the
 * result itself and cost more per draft, and no recap names everybody — the
 * leaders, the movers and the money are what a club writes about.
 */
export async function draftFactsFor(eventId: string): Promise<DraftFacts> {
  const currency = await currencyForEvent(eventId);
  const money = (cents: number) => formatMoney(cents, currency);
  const loaded = await loadEventState(eventId);
  if (!loaded) return { text: "", names: [], eventName: "", empty: true, rounds: 0 };
  // The table that decides the event, as the report has it: a message named the medal's winner where the matches after it decided.
  const state = resultView(loaded);

  const lines: string[] = [];
  const names = new Set<string>();
  const note = (s: string) => lines.push(s);

  note(`Event: ${state.event.name}`);
  note(`Field: ${state.confirmed.length} confirmed player${state.confirmed.length === 1 ? "" : "s"}`);

  const rounds = state.playRounds;
  if (rounds.length > 0) {
    note(
      `Rounds: ${rounds
        // The DATE where the round has one. A reminder about the next round
        // is written from this line, and without it the day is the one thing
        // a draft would have to make up — the kind of invention no check on
        // names can catch.
        .map((r, i) => `${i + 1}. ${r.format} (${r.holes} holes, ${r.scoringBasis}${r.playedOn ? `, played on ${r.playedOn}` : ", no date set"})`)
        .join("; ")}`,
    );
  }

  // Stroke and match tournaments rank on different things; say which, because
  // "leading by two" means strokes in one and holes in the other.
  const board = standingsToWriteFrom(state);
  if (board.lines.length > 0) {
    note("");
    note(board.heading);
    for (const line of board.lines) note(line);
    for (const n of board.names) names.add(n);
  }
  // Which rounds the table is the total of, or that nobody won the tournament.
  const total = names.size > 0 ? await totalNoteOf(state) : "";
  if (total) note(total);

  // Money is the part a club reads twice, so it goes in exactly as recorded
  // rather than being described.
  try {
    const skins = await skinsSeasonFor(eventId);
    // Season position is what a player is UP OR DOWN on the year, after the
    // stakes they put in. Passing it as "won" would be a lie by label, and the
    // model would repeat the label.
    const up = skins.filter((r) => r.netCents !== 0);
    if (up.length > 0) {
      note("");
      note("Skins, season to date (net of stakes paid in):");
      for (const r of up.slice(0, 10)) {
        names.add(r.name);
        const sign = r.netCents > 0 ? "up" : "down";
        note(
          `  ${r.name} — ${sign} ${money(Math.abs(r.netCents))} over ${r.weeksPlayed} week${r.weeksPlayed === 1 ? "" : "s"}`,
        );
      }
    }
  } catch {
    // A league without skins is the normal case, not an error worth surfacing.
  }

  const empty = names.size === 0;
  if (empty) {
    note("");
    note("No results have been entered yet.");
  }

  return {
    text: lines.join("\n"),
    names: [...names],
    eventName: state.event.name,
    empty,
    rounds: rounds.length,
  };
}

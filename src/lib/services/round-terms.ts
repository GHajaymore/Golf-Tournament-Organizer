import "server-only";
import type { Stage } from "@prisma/client";
import { cutAfterRound } from "@/lib/domain/cut-ready";
import { holesPlayed } from "@/lib/domain/handicap";
import { netCountbackMethodOn } from "@/lib/domain/side-card";
import { carryAfterRound } from "@/lib/format-chain";
import { findFormat, needsTeams } from "@/lib/formats";
import { effectiveCountBest } from "@/lib/round-allowance";
import { tournamentTerms, type TermItem } from "@/lib/rules";
import { parseMatchTiebreakers, scoringFrom, type EventState } from "./tournament";

/** A round's terms, with the one fact the card needs beside them. */
export interface RoundTerms {
  terms: TermItem[];
  /** The allowance in the same words if the committee had set nothing. "" where the round has none. */
  standardAllowance: string;
}

/**
 * ONE ROUND'S TERMS, GATHERED ONCE (RD-08). `tournamentTerms` is the one rule; this reads its inputs from the event as `/rules` and
 * `/me/rules` do, so the card a secretary sets them on and the sheet a player reads are the same terms.
 *
 * `countBest` is the number in force, not only one the committee typed: a Best Ball round always counts some number of balls, and
 * the card says which.
 */
export function termsFor(
  state: Pick<EventState, "event" | "groups" | "playRounds" | "countbackRounds">,
  stage: Stage,
  bestBall: { sizes: readonly number[]; countBest: number; pinned: boolean } | null,
): RoundTerms {
  const format = findFormat(stage.format);
  const input = {
    format: stage.format,
    type: stage.type,
    holes: holesPlayed(stage.holes),
    nine: stage.nine,
    scoringBasis: stage.scoringBasis,
    handicapAllowance: stage.handicapAllowance,
    allowanceWeights: stage.allowanceWeights,
    countBest: needsTeams(stage.format) && format.engine === "team-aggregate" ? effectiveCountBest(stage.format, stage.countBest) : stage.countBest,
    bestBall,
    tiebreakers: scoringFrom(state.event).tiebreakers,
    matchTie: parseMatchTiebreakers(state.event.matchTiebreakers),
    cupHolder: state.groups.find((g) => g.id === state.event.cupHolderGroupId)?.name ?? "",
    cutAfter: cutAfterRound(state.playRounds, stage.id),
    carryAfter: carryAfterRound(state.playRounds, stage.id),
    netCountback: netCountbackMethodOn(state.event, stage.format),
    countbackRounds: state.countbackRounds,
  };
  const allowanceIn = (terms: TermItem[]) => terms.find((t) => t.label === "Handicap allowance")?.value ?? "";
  return {
    terms: tournamentTerms(input),
    standardAllowance: allowanceIn(tournamentTerms({ ...input, handicapAllowance: 0, allowanceWeights: [] })),
  };
}

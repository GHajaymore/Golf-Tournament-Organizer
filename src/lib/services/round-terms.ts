import "server-only";
import type { Stage } from "@prisma/client";
import { cutAfterRound } from "@/lib/domain/cut-ready";
import { holesPlayed } from "@/lib/domain/handicap";
import { netCountbackMethodOn } from "@/lib/domain/side-card";
import { carryAfterRound } from "@/lib/format-chain";
import { findFormat, isManualFormat, needsTeams } from "@/lib/formats";
import { effectiveAllowance, effectiveCountBest } from "@/lib/round-allowance";
import { tournamentTerms, type TermItem } from "@/lib/rules";
import { isHeadToHead, roundIsStroke } from "@/lib/stage-types";
import { scoringFrom, type EventState } from "./tournament";

/** A round's terms, with the two facts the card needs beside them. */
export interface RoundTerms {
  terms: TermItem[];
  /** The allowance in the same words if the committee had set nothing. "" where the round has none. */
  standardAllowance: string;
  /** A net singles match: what it is priced at. The terms print no line for it yet. "" for any other round. */
  matchAllowance: string;
}

/**
 * ONE ROUND'S TERMS, GATHERED ONCE (RD-08). `tournamentTerms` is the one rule; this reads its inputs from the event as `/rules` and
 * `/me/rules` do, so the card a secretary sets them on and the sheet a player reads are the same terms.
 *
 * `countBest` is the number in force, not only one the committee typed: a Best Ball round always counts some number of balls, and
 * the card says which.
 */
export function termsFor(
  state: Pick<EventState, "event" | "playRounds" | "countbackRounds">,
  stage: Stage,
  bestBall: { sizes: readonly number[]; countBest: number; pinned: boolean } | null,
): RoundTerms {
  const format = findFormat(stage.format);
  const input = {
    format: stage.format,
    type: stage.type,
    holes: holesPlayed(stage.holes),
    scoringBasis: stage.scoringBasis,
    handicapAllowance: stage.handicapAllowance,
    allowanceWeights: stage.allowanceWeights,
    countBest: needsTeams(stage.format) && format.engine === "team-aggregate" ? effectiveCountBest(stage.format, stage.countBest) : stage.countBest,
    bestBall,
    tiebreakers: scoringFrom(state.event).tiebreakers,
    cutAfter: cutAfterRound(state.playRounds, stage.id),
    carryAfter: carryAfterRound(state.playRounds, stage.id),
    netCountback: netCountbackMethodOn(state.event, stage.format),
    countbackRounds: state.countbackRounds,
  };
  const allowanceIn = (terms: TermItem[]) => terms.find((t) => t.label === "Handicap allowance")?.value ?? "";
  const singles = isHeadToHead(stage.type) && !needsTeams(stage.format) && !roundIsStroke(stage.type, stage.format) && !isManualFormat(stage.format) && stage.scoringBasis !== "gross";
  return {
    terms: tournamentTerms(input),
    standardAllowance: allowanceIn(tournamentTerms({ ...input, handicapAllowance: 0, allowanceWeights: [] })),
    matchAllowance: singles ? `${effectiveAllowance(stage.format, stage.handicapAllowance, stage.type)}% of course handicap` : "",
  };
}

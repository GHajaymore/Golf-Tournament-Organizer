import { findFormat, needsTeams } from "./formats";

/**
 * WHETHER THE COMMITTEE SET A TEAM ROUND'S ALLOWANCE OR ITS SPLIT ITSELF, or null where a round has no side to price. Asked by
 * Rounds & formats (the card's Allowance line reads it as changed or standard) and by the Publish box's Allowance line, which says
 * what that line says. It works out no allowance: that is `round-allowance.ts`.
 */
export function teamAllowanceSet(s: { format: string; handicapAllowance: number; allowanceWeights: readonly number[] }): { allowanceOverridden: boolean; sharesOverridden: boolean } | null {
  if (!needsTeams(s.format)) return null;
  return { allowanceOverridden: s.handicapAllowance > 0, sharesOverridden: s.allowanceWeights.length === findFormat(s.format).sideSize };
}

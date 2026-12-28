import type { RoundsCardProps } from "@/components/rounds/RoundsCard";
import type { StageView } from "@/components/StagesClient";
import { held, type CardRound } from "../domain/rounds-rows";
import { DEFAULT_TIEBREAKERS } from "../domain/types";
import type { ScopeLock } from "../domain/tournament-status";
import { findFormat } from "../formats";
import { effectiveAllowance, effectiveCountBest, individualAllowanceFor, isSinglesMatchRound, recommendedAllowance } from "../round-allowance";
import { termsFor } from "../services/round-terms";

/**
 * Invented rounds for the tests of Rounds & formats in the new look: each is written once, and the two things the card is handed (the
 * round as every Rounds screen reads it, and the round with its terms) are made from it, the terms by the one reader the page asks.
 * A test that uses it mocks `@/lib/db`: nothing here reads a row.
 */
export interface Seed {
  id: string;
  label: string;
  type: string;
  format: string;
  holes: number;
  nine: string;
  basis: string;
  /** The committee's own percentage; 0 for none. */
  share: number;
  weights: number[];
  countBest: number;
  day: string;
  deadline: string;
  cards: number;
  closed: boolean;
  /** "" while every change is open; else the sentence the rounds rule refuses the scoring and the allowance with. */
  shut: string;
  cut: Partial<Pick<StageView, "cutEnabled" | "cutMode" | "cutCount" | "cutPercent" | "cutScope" | "cutTies">>;
  carry: Partial<Pick<StageView, "carryEnabled" | "carryPct" | "carryAsked">>;
  warnings: string[];
  dayOwed: boolean;
}

export const TODAY = "2026-12-02";
export const MEDAL: Seed = {
  id: "r1", label: "Round 1", type: "Stroke Play Round", format: "Stroke Play", holes: 18, nine: "full", basis: "net", share: 0, weights: [], countBest: 0,
  day: "2026-12-19", deadline: "", cards: 0, closed: false, shut: "", cut: {}, carry: {}, warnings: [], dayOwed: false,
};
/** Round `n`, like the medal but for what is given. Its name stays on one line, as `held` writes it. */
export const round = (n: number, over: Partial<Seed> = {}): Seed => ({ ...MEDAL, id: `r${n}`, label: `Round ${n}`, day: `2026-12-${18 + n}`, ...over });

const EVENT = { tiebreakers: JSON.stringify(DEFAULT_TIEBREAKERS), matchTiebreakers: "[]", cupHolderGroupId: null, createdAt: new Date("2026-12-01T00:00:00Z"), status: "draft", completedAt: null };

const doorsOf = (s: Seed): CardRound["doors"] => {
  const refused = s.cards > 0 ? `${s.label} has scores, so this stays as it was played.` : null;
  return { allowance: s.shut || null, "round-tees": refused, format: refused, holes: refused, delete: refused, day: null };
};

export const stagesOf = (seeds: readonly Seed[]): StageView[] =>
  seeds.map((s, position) => {
    const f = findFormat(s.format);
    const row = { format: s.format, type: s.type, scoringBasis: s.basis, handicapAllowance: s.share };
    return {
      id: s.id, position, type: s.type, description: "", format: s.format, closed: s.closed, holes: s.holes, playedOn: s.day, deadline: s.deadline, scoringBasis: s.basis,
      scoreInput: "", matchKeptBy: "", carryEnabled: false, carryPct: 0, carryAsked: false, cutEnabled: false, cutMode: "count", cutCount: 8, cutPercent: 50,
      cutScope: "overall", cutTies: "ties", deadlineOverride: null, optDeadline: "", attendance: null, matchCount: 0, courseId: null, nine: s.nine,
      allowance: individualAllowanceFor(row),
      teamScoring:
        f.sideSize < 2
          ? null
          : {
              entryChoices: ["side-only"], entryMode: "side-only", sideOnlyCost: null, fixedReason: null, name: f.name, allowance: effectiveAllowance(s.format, s.share, s.type),
              recommendedAllowance: recommendedAllowance(s.format, s.type), allowanceOverridden: s.share > 0, allowanceIsConvention: !!f.allowanceIsConvention, bestBall: null,
              recommendedShares: f.weightsBySideSize?.[f.sideSize] ?? null, shares: s.weights.length > 0 ? s.weights : null, sharesOverridden: s.weights.length > 0,
              countBest: f.engine === "team-aggregate" ? effectiveCountBest(s.format, s.countBest) : null, countBestOverridden: s.countBest > 0, maxSide: f.maxSideSize ?? f.sideSize,
            },
      handicaps: [],
      doors: doorsOf(s),
      ...s.cut,
      ...s.carry,
    } as unknown as StageView;
  });

/** The rounds as the card reads them. An event with several rounds of cards counts a tie back on all of them. */
export function cardsOf(seeds: readonly Seed[]): CardRound[] {
  const views = stagesOf(seeds);
  const stored = seeds.map((s, i) => ({
    ...views[i], scoringBasis: s.basis, handicapAllowance: s.share, allowanceWeights: s.weights, countBest: s.countBest,
    carryForwardEnabled: views[i].carryEnabled, carryForwardPct: views[i].carryPct,
  }));
  const several = seeds.filter((s) => s.type === "Stroke Play Round").length > 1;
  const state = { event: EVENT, groups: [], playRounds: stored, countbackRounds: several ? "several rounds" : "one round" };
  return seeds.map((s, i) => ({
    id: s.id, label: held(s.label), type: s.type, format: s.format, holes: s.holes, nine: s.nine, scoringBasis: s.basis, playedOn: s.day, deadline: s.deadline,
    closed: s.closed, hasResult: s.cards > 0, cards: s.cards,
    ...termsFor(state as never, stored[i] as never, null),
    allowance: isSinglesMatchRound(stored[i]) ? null : views[i].allowance, team: views[i].teamScoring, doors: views[i].doors ?? null, course: "", warnings: s.warnings, dayOwed: s.dayOwed,
  }));
}
export const card = (over: Partial<Seed> = {}): CardRound => cardsOf([{ ...MEDAL, ...over }])[0];

export const ROUNDS_LOCK: ScopeLock = { scope: "rounds", by: "launch", because: "Locked because the tournament is live.", wayOut: { says: "Make a committee correction", href: "/stages" }, correctable: true };
export const COMPLETED: ScopeLock = { scope: "rounds", by: "completed", because: "Locked because the tournament is completed.", wayOut: { says: "Reopen the tournament", href: "/dashboard" }, correctable: false };

export function roundsProps(seeds: readonly Seed[] = [MEDAL], over: Partial<RoundsCardProps> = {}): RoundsCardProps {
  const locks = over.lock?.locks ?? [];
  return {
    stages: stagesOf(seeds),
    cards: cardsOf(seeds),
    today: TODAY,
    rrMatchesPerPlayer: 0,
    scoring: { winPts: 2, tiePts: 1, lossPts: 0, holeRatioPts: 0, bonusPts: 0, maxPerMatch: 0 },
    tiebreakers: DEFAULT_TIEBREAKERS,
    matchTiebreakers: [],
    qual: { mode: "perFlight", perFlight: 2, overall: 8 },
    confirmedCount: 24,
    flightCount: 1,
    chainsRounds: true,
    activeStageId: null,
    roundsWithResults: seeds.filter((s) => s.cards > 0).map((s) => s.id),
    standingsOver: { rounds: seeds.map((s) => ({ type: s.type, format: s.format, scoringBasis: s.basis })), saved: "", seasonOnly: false, lastDay: "" },
    launched: false,
    locked: locks.length > 0,
    band: { kicker: "Set up · step 2 of 5", state: "Now" },
    dock: { line: { lead: "Next:", says: "take entries." }, press: { label: "Go to Entries", href: "/registration" } },
    weekly: false,
    unit: "Round",
    asked: null,
    closing: null,
    lock: { locks: [], correction: null, isAdmin: true },
    cardSettings: { scoreApproval: "staff", attestBy: "marker", signs: true },
    defaultDays: {},
    dayWords: "the event's first day",
    inheritedTees: {},
    eventScoring: { scoreEntryBy: "staff" },
    eventKeeping: { scoreKeeping: null, shape: null },
    teeTimesHere: true,
    scoreEntryHere: true,
    drawHref: {},
    cup: null,
    drawMadeOn: "Seeded from qualification.",
    drawDivided: false,
    playBy: null,
    flights: null,
    result: null,
    undated: 0,
    dated: "",
    notes: null,
    suits: "",
    describe: null,
    ...over,
  };
}

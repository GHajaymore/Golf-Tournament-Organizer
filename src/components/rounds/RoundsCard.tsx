"use client";
import { startTransition, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { setStageAllowance, setStageAllowanceWeights, setStageCountBest } from "@/app/actions/teams";
import { setCupSettings } from "@/app/actions/cup";
import { saveRound } from "@/app/actions/rounds";
import {
  addStage,
  saveTiebreakers,
  setBracketMode,
  setMatchTiebreakers,
  setQualifyMode,
  setQualifyPerGroup,
  setStageCarry,
  setStageCut,
  setStageCutScope,
  setStageCutTies,
  setStageFormat,
  setStageHoles,
  setStageScoringBasis,
  setStandingsOver,
} from "@/app/actions/tournament";
import { CORRECTION_BUTTON, CorrectionDialog, CorrectionOpenLine } from "@/components/CommitteeCorrection";
import { CUP_TARGET, readCupTarget } from "@/components/CupTile";
import { useFormatting } from "@/components/CurrencyProvider";
import { useGolfRegister } from "@/components/GolfTermsProvider";
import { NeedsStrokesBand } from "@/components/NeedsStrokesBand";
import Link from "@/components/RoomLink";
import { PointsControl, TableTiebreakControl, pointsInWords } from "@/components/ScoringClient";
import { SeasonDates } from "@/components/SeasonDates";
import type { StagesClient, StageView } from "@/components/StagesClient";
import { countIsTheAllowance } from "@/lib/domain/best-ball-count-change";
import { BRACKET_MODES } from "@/lib/domain/bracket";
import { cutAdvancesEveryone } from "@/lib/domain/cut";
import { cutRuleOf, cutTieRuleOf } from "@/lib/domain/cut-ready";
import { isSessionWord } from "@/lib/domain/round-label";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { drawControlsOf } from "@/lib/domain/draw-sections";
import { newEventDefaults } from "@/lib/domain/event-defaults";
import type { EventDock } from "@/lib/domain/event-rows";
import { MATCH_KEPT_BY, keptByScoreInput, matchKeptBy } from "@/lib/domain/match-kept-by";
import { matchesAndCards } from "@/lib/domain/overall-rounds";
import { leftByApply, rescoreWords } from "@/lib/domain/round-change";
import { newRoundBasis } from "@/lib/domain/round-choices";
import { shortDate } from "@/lib/domain/round-dates";
import { NO_ADD, addMissing, carrySent, cutSent, manyOf, roundChangeOf, roundDraftOf, standingsAsked, type CarryDraft, type CutDraft, type RoundDraft } from "@/lib/domain/round-draft";
import { SCORE_KEEPING, eventAnswerNow, isRoundException, keepingShown } from "@/lib/domain/round-scoring";
import { roundStanding } from "@/lib/domain/round-standing";
import { roundUnderWay } from "@/lib/domain/round-under-way";
import {
  CUSTOMISE_ROUNDS_OPENED,
  FOLDS_OVER,
  MORE_ROUND_ROWS,
  ROUND_WORDS,
  acrossRounds,
  allowanceFace,
  allowanceFrom,
  backAtOnce,
  ballsFace,
  cardsFace,
  carryFace,
  carryRounds,
  changedSaid,
  cupFace,
  cupTieFace,
  customiseHolds,
  customiseRoundsTitle,
  cutFace,
  cutRounds,
  drawFace,
  everyFace,
  extraHolesFace,
  held,
  levelMatchFace,
  playByFace,
  pointsFace,
  reachOf,
  reached,
  resultFace,
  roundFace,
  roundsLocks,
  roundsShown,
  rowNamed,
  scoringFace,
  staysWords,
  strokeTiesFace,
  tableFace,
  termPress,
  tieDetails,
  unplayedRounds,
  type CardRound,
  type CardSettings,
  type Face,
  type MoreRoundRow,
} from "@/lib/domain/rounds-rows";
import { pressFailure } from "@/lib/domain/shown-event";
import { typedAllowance } from "@/lib/domain/team";
import { tableTieInWords, toughestStepNote } from "@/lib/domain/tie-words";
import type { CorrectionFacts, ScopeLock } from "@/lib/domain/tournament-status";
import { DEFAULT_TIEBREAKERS } from "@/lib/domain/types";
import { individualTieBreak } from "@/lib/domain/week-basis";
import { carryForwardPrompt } from "@/lib/format-chain";
import { declaredInput, entryModeFor, inputChoices, isManualFormat } from "@/lib/formats";
import { isKnockoutRound, nextPlayingStage } from "@/lib/stage-types";
import { useDraft } from "../event/EventEditors";
import type { ChoiceOption } from "../room/Choice";
import { Customise } from "../room/Customise";
import { Dock, type DockPress } from "../room/Dock";
import { LinksOpenLines } from "../room/LinksOpenLines";
import { RoomCard, useRoom, type Room, type RowSave } from "../room/RoomCard";
import { RoomHeading, RoomPress } from "../room/RoomSection";
import { SetupRow, type RowPress } from "../room/SetupRow";

import { DrawRound } from "./DrawRound";
import { RemoveWarning } from "./RemoveWarning";
import { RoundAllowanceBlock } from "./RoundAllowanceBlock";
import { RoundDeadlineField } from "./RoundDeadlineField";
import { RoundDeleteButton } from "./RoundDeleteButton";
import { RoundHandicapsBlock } from "./RoundHandicapsBlock";
import { RoundMatchKeptBy } from "./RoundMatchKeptBy";
import { RoundOnTheDay } from "./RoundOnTheDay";
import { RoundScoreInput } from "./RoundScoreInput";
import { RoundScoringException } from "./RoundScoringException";
import { RoundSignUp } from "./RoundSignUp";
import { RoundSingleMatch } from "./RoundSingleMatch";
import { RoundTeamScoringBlock } from "./RoundTeamScoringBlock";
import { RoundThirdPlace } from "./RoundThirdPlace";
import { AddEditor, AllowanceEditor, CarryEditor, CutEditor, DrawEditor, EveryEditor, Note, ResultChoice, RoundEditor, ScoringEditor, ToWinEditor, Which, type DrawDraft } from "./RoundsEditors";
import { OneRound, RoundPart, type PartRound } from "./RoundsMore";
import { ScoringTile, type ScoringTileEvent } from "./ScoringTile";
import { Launched, MatchTiebreakControl, SCORE_WORDS, ServerToday, SetupLocked } from "./shared";
import type { RoundCardProps } from "./use-round-ctx";
import "../create/create.css";

/** A team cup's two teams, its points to win (0: more than half) and who holds it ("": nobody). */
export interface CupSettingsView {
  teams: [{ id: string; name: string }, { id: string; name: string }];
  pointsToWin: number;
  holder: string;
}

/** What the page reads for the card beside what today's screen is handed. Every word of it is the machine's or a rule's. */
export interface RoundsCardExtras {
  /** "Set up · step 2 of 5", and "Done", "Now" or null (`roundsBand`). */
  band: { kicker: string; state: string | null };
  dock: EventDock<string>;
  /** Every round, with its terms (`termsFor`) and its cards. */
  cards: CardRound[];
  /** A club league's rounds are weeks. */
  weekly: boolean;
  /** "Round", "Week" or "Session". */
  unit: string;
  /** The line another screen asked for: `?round=`, `?open=cut`, or null. */
  asked: string | null;
  /** The "rounds" lock holds: said by the page every time, never left to a default. */
  locked: boolean;
  lock: { locks: readonly ScopeLock[]; correction: CorrectionFacts | null; isAdmin: boolean };
  cardSettings: CardSettings;
  /** Each round's proposed day, and whose it is. */
  defaultDays: Record<string, string>;
  dayWords: string;
  /** "Round 1" where a round plays a course an earlier one plays. */
  inheritedTees: Record<string, string>;
  eventScoring: { scoreEntryBy: string };
  eventKeeping: ScoringTileEvent;
  /** A control that moves to Tee times & draw, or to Score entry, is here until that room is in the new look. */
  teeTimesHere: boolean;
  scoreEntryHere: boolean;
  /** Where each round's draw is made: "/stages" is here. */
  drawHref: Record<string, string>;
  cup: CupSettingsView | null;
  /** When each knockout round is played by (null before the draw), and the room it is set in. Null with no knockout. */
  playBy: { rounds: { label: string; iso: string }[] | null; href: string } | null;
  flights: { count: number; by: string } | null;
  /** The overall result is this event's question (`standingsOverMatters`): several rounds with Stableford among them, or matches and cards. */
  result: { seasonOnly: boolean; someClosed: boolean } | null;
  /** Rounds with no day, where there are several to date at once. */
  undated: number;
  /** "3 rounds are dated", after that form. */
  dated: string;
  /** What does not fit, in words, each with the way to it. */
  notes: ReactNode;
  /** What suits the number entered, while nothing is chosen. */
  suits: string;
  /** "Describe the tournament", for a club that has it. */
  describe: ReactNode;
}

export type RoundsCardProps = ComponentProps<typeof StagesClient> & RoundsCardExtras;

type Sent = { ok: boolean; error?: string; said?: string; needsConfirm?: boolean; matches?: number; says?: string; headline?: string; confirmLabel?: string };
type Across = { of: { label: string; face: Face; round: CardRound }[]; face: Face };
/** "Use the standard": what it sends, and what is said. */
type Way = { send: () => Promise<Sent>; words: string; reset: () => void } | null;

const HERE = "/stages";
const FINE: Sent = { ok: true };
const same = (values: readonly string[]): string => (values.length > 0 && values.every((v) => v === values[0]) ? values[0] : "");
const no = (answer: Sent): string => answer.error ?? answer.says ?? ROUND_WORDS.notSaved;

/** One change to several rounds, one at a time: the first that refuses is named, and what was kept before it is said. */
async function eachRound(rounds: readonly CardRound[], send: (r: CardRound) => Promise<Sent>): Promise<Sent> {
  const kept: string[] = [];
  for (const r of rounds) {
    const answer = await send(r);
    if (!answer.ok) return { ok: false, error: rounds.length === 1 ? no(answer) : `${r.label}: ${no(answer)}${kept.length > 0 ? ` ${kept.join(", ")} ${kept.length === 1 ? "was" : "were"} changed.` : ""}` };
    kept.push(r.label);
  }
  return FINE;
}

/** The steps of one line, in turn. A refusal stops them. */
async function inTurn(steps: readonly (false | (() => Promise<Sent>))[]): Promise<Sent> {
  const said: string[] = [];
  for (const step of steps) {
    if (!step) continue;
    const answer = await step();
    if (!answer.ok) return answer;
    if (answer.said) said.push(answer.said);
  }
  return said.length > 0 ? { ok: true, said: said.join(" ") } : FINE;
}

/** A line that is on the card only while it has something to ask, or while it is open. */
function WhileOpen({ row, also, children, otherwise = null }: { row: string; also: boolean; children: ReactNode; otherwise?: ReactNode }) {
  const { open } = useRoom();
  return <>{also || open === row ? children : otherwise}</>;
}

/** A line that only says. */
const plain = (answer: string, detail = ""): Face => ({ value: answer, answer, detail, dflt: null, standardSays: "", short: answer, standardShort: "" });

/**
 * ROUNDS & FORMATS, IN THE NEW LOOK (RD-08; behind the Rounds room's switch): the rounds, and under them the conditions of play on the
 * one card, each answered, with where the answer comes from and one Change.
 *
 * What each line says is `rounds-rows.ts`, read from the round's own terms; what is fixed, and why, is the machine's and the rounds
 * rule's. This holds only what is being chosen. One line is open at a time, and its Save keeps that line alone through the action the
 * old screen's control presses.
 */
export function RoundsCard(p: RoundsCardProps) {
  const { stages, cards, weekly, unit, today, scoring: pointsTable, tiebreakers, qual, confirmedCount } = p;
  const { locked, launched = false, chainsRounds = true, matchTiebreakers = [], flightCount = 1, venues = [], activeStageId = null, roundsWithResults = [], strokesBand = [], arrangement = null, toughestUnknown = {} } = p;
  const { isAdmin, locks } = p.lock;
  const asked = p.standingsOver ?? { rounds: [], saved: "", seasonOnly: false, lastDay: "" };
  const router = useRouter();
  const { locale } = useFormatting();
  const register = useGolfRegister();
  const [live, setLive] = useState(false);
  useEffect(() => setLive(true), []);
  const [saving, setSaving] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ row: string; says: string } | null>(null);
  /** A cup session whose lineup a new format would clear: how many matches were named, and the words to say yes with. */
  const [agree, setAgree] = useState<{ row: string; matches: number; label: string } | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [all, setAll] = useState(false);
  const askedRound = p.asked?.startsWith("round-") ? p.asked.slice("round-".length) : null;

  const completed = locks.some((l) => l.by === "completed");
  const stageOf = (id: string): StageView | undefined => stages.find((s) => s.id === id);
  const labelOf = (id: string): string => cards.find((r) => r.id === id)?.label ?? "";
  const total = cards.length;

  // ---- the conditions, each read from every round that has it
  const across = (faceOf: (r: CardRound) => Face | null): Across | null => {
    const of = cards.flatMap((round) => {
      const face = faceOf(round);
      return face ? [{ label: round.label, face, round }] : [];
    });
    return of.length > 0 ? { of, face: acrossRounds(of, { total, unit }) } : null;
  };
  const scoring = across(scoringFace);
  const allowance = across(allowanceFace);
  const balls = across(ballsFace);
  const ties = across(strokeTiesFace);
  const extraHoles = across(extraHolesFace);
  const cupTie = across(cupTieFace);
  const level = across((r) => levelMatchFace(r, matchTiebreakers, toughestStepNote(matchTiebreakers, toughestUnknown[r.id] ?? "")));
  const robins = cards.filter((r) => r.type === "Round Robin");
  const firstRobin = robins[0];
  const table =
    firstRobin && !isManualFormat(firstRobin.format)
      ? tableFace(tiebreakers, DEFAULT_TIEBREAKERS, {
          said: tableTieInWords(tiebreakers, firstRobin.format === "Match Play" || entryModeFor(firstRobin.format) === "team" ? "" : individualTieBreak(firstRobin.scoringBasis, firstRobin.format)),
          standardSays: tableTieInWords(DEFAULT_TIEBREAKERS),
          note: firstRobin.format === "Match Play" ? toughestStepNote(tiebreakers, toughestUnknown[firstRobin.id] ?? "") : "",
        })
      : null;
  const points = firstRobin ? pointsFace(pointsInWords(pointsTable)) : null;

  const cutInto = chainsRounds ? cutRounds(stages) : [];
  const cut = cutInto.length > 0 ? cutFace(cutInto.map((s) => ({ label: labelOf(s.id), round: s })), total) : null;
  const carries = (chainsRounds ? carryRounds(stages) : []).flatMap(({ from, into }) => {
    const prompt = carryForwardPrompt({ chainsRounds, hasNextRound: true, format: from.format, scoringBasis: from.scoringBasis, answered: into.carryAsked, locked });
    return prompt.inert ? [] : [{ into, detail: prompt.detail }];
  });
  const carryFaces = carries.map(({ into }) => ({ label: labelOf(into.id), face: carryFace({ into: labelOf(into.id), answered: into.carryAsked, enabled: into.carryEnabled, percent: into.carryPct }) }));
  const carry = carryFaces.length > 0 ? acrossRounds(carryFaces, { total: carryFaces.length, unit }) : null;
  const result = p.result ? resultFace(asked.saved) : null;
  const toWin = p.cup ? cupFace(p.cup) : null;
  const knockout = stages.find((s) => isKnockoutRound(s.type));
  const knockoutFirst = knockout !== undefined && stages[0]?.id === knockout.id;
  const draw =
    knockout && arrangement
      ? drawFace({ mode: arrangement.mode, label: BRACKET_MODES.find((m) => m.key === arrangement.mode)?.label ?? arrangement.mode, first: knockoutFirst, qualify: qual })
      : null;
  const playBy = p.playBy ? playByFace(p.playBy.rounds, locale) : null;
  const signed = (label: "Cards" | "Results") =>
    across((r) => {
      const said = cardsFace(r, p.cardSettings);
      return said && said.label === label ? said : null;
    });
  const cardsSigned = signed("Cards");
  const resultsSigned = signed("Results");

  // ---- one round's own controls, as they are on every screen
  const activeIndex = stages.findIndex((s) => s.id === activeStageId);
  const partOf = (s: StageView): PartRound => {
    const card: RoundCardProps = {
      stage: s,
      isFirst: stages[0]?.id === s.id,
      playChip: p.playChips?.[s.id] ?? null,
      standing: roundStanding({ isActive: activeStageId === s.id, index: stages.indexOf(s), activeIndex, hasResult: roundsWithResults.includes(s.id) }),
      nextStage: nextPlayingStage(stages, s.position),
      allStages: stages,
      rrMatchesPerPlayer: p.rrMatchesPerPlayer,
      scoring: pointsTable,
      tiebreakers,
      matchTiebreakers,
      qual,
      confirmedCount,
      flightCount,
      venues,
      homeVenue: p.homeVenue ?? "",
      toughestUnknown: toughestUnknown[s.id] ?? "",
      chainWarnings: [],
      chainsRounds,
      redesign: true,
      expanded: true,
      onToggle: () => undefined,
      singleMatch: p.singleMatches?.[s.id] ?? null,
      thirdPlace: p.thirdPlaces?.[s.id] ?? null,
      canSetVenue: p.canSetVenue ?? true,
      hasResult: roundsWithResults.includes(s.id),
      arrangement,
    };
    return { label: labelOf(s.id) || s.type, card };
  };
  const parts = (where: (s: StageView) => boolean): PartRound[] => stages.filter(where).map(partOf);

  // ---- under Customise: each line only where today's rule draws it
  const everyPart = parts(() => true);
  const keepers = parts((s) => !isKnockoutRound(s.type));
  const recorded = parts((s) => inputChoices(s.format).length > 1 || (s.teamScoring?.entryChoices.length ?? 0) > 1);
  const keptBy = parts((s) => matchKeptBy(s) !== null && !keptByScoreInput(s.format));
  const single = parts((s) => s.type === "Single Match Stage" && Boolean(p.singleMatches?.[s.id]));
  const signUps = parts((s) => s.attendance !== null);
  const thirds = parts((s) => isKnockoutRound(s.type) && Boolean(p.thirdPlaces?.[s.id]));
  const toDraw = parts((s) => drawControlsOf(s, { launched, isFirst: stages[0]?.id === s.id, completed }).nextRound && !s.leagueWeek);
  const drawnHere = toDraw.filter((r) => (p.drawHref[r.card.stage.id] ?? HERE) === HERE);
  const priced = parts((s) => s.handicaps.length > 0);
  const onTheDay = parts((s) => roundUnderWay({ hasResult: roundsWithResults.includes(s.id), closed: s.closed, launched, playedOn: s.playedOn, today, isActiveRound: activeStageId === s.id }));
  const moreRows: Record<MoreRoundRow, boolean> = {
    "who-scores": keepers.length > 0,
    records: recorded.length > 0,
    "kept-by": keptBy.length > 0,
    "single-match": single.length > 0,
    deadlines: total > 0,
    "sign-up": signUps.length > 0,
    third: thirds.length > 0,
    "next-draw": toDraw.length > 0,
    handicaps: !completed && (p.teeTimesHere ? priced.length > 0 : priced.some((r) => r.card.stage.handicaps.some((h) => h.override !== null))),
    "on-the-day": p.scoreEntryHere && onTheDay.length > 0 && !completed,
  };
  const inside = MORE_ROUND_ROWS.filter((row) => moreRows[row]);

  // ---- what is fixed, and why
  const scored = (scoring?.of ?? []).filter((o) => o.face.value !== "points").map((o) => o.round);
  const allowed = (allowance?.of ?? []).map((o) => o.round).filter((r) => r.allowance !== null || r.team !== null);
  const counted = (balls?.of ?? []).map((o) => o.round);
  const drawn: string[] = [
    ...cards.map((r) => `round-${r.id}`),
    ...(
      [
        ["scoring", scoring],
        ["allowance", allowance],
        ["balls", balls],
        ["cut", cut],
        ["points", points],
        ["level", level],
        ["table", table],
        ["carry", carry],
        ["result", result],
        ["to-win", toWin],
        ["draw", draw],
      ] as const
    ).flatMap(([row, has]) => (has ? [row] : [])),
    ...inside,
  ];
  const { notes, lockOf } = roundsLocks({
    locks,
    scoring: cards.filter((r) => scored.includes(r) || allowed.includes(r)),
    drawn,
    isAdmin,
    ballsFollowAllowance: counted.length > 0 && counted.every((r) => countIsTheAllowance(r.format)),
  });

  // ---- what is being chosen
  const [round, setRound] = useState<{ id: string; draft: RoundDraft } | null>(null);
  const add = useDraft(NO_ADD);
  const [term, setTerm] = useState<{ row: "scoring" | "allowance"; which: string; pick: string | null; typed: string } | null>(null);
  const [cutPick, setCutPick] = useState<CutDraft | null>(null);
  const [carryPick, setCarryPick] = useState<CarryDraft | null>(null);
  const over = useDraft(asked.saved);
  const shape = useDraft<DrawDraft>({ mode: arrangement?.mode ?? newEventDefaults().bracketMode, how: qual.mode === "overall" ? "overall" : "perFlight", perFlight: qual.perFlight, overall: String(qual.overall) });
  const cup = useDraft({ target: p.cup && p.cup.pointsToWin > 0 ? String(p.cup.pointsToWin) : "", holder: p.cup?.holder ?? "" });
  const unplayed = unplayedRounds(cards, { today, published: launched });
  // "" and 0 are "they differ": nothing is chosen for her, and what she does not choose is left as each round has it.
  const every = useDraft({ format: same(unplayed.map((r) => r.format)), holes: Number(same(unplayed.map((r) => String(r.holes))) || 0) });

  /** A new choice: the last refusal was about the one before it. */
  const choose =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      setRefused(null);
      setAgree(null);
      set(v);
    };

  // ---- saving
  /** Sends one line. What is refused stays chosen, its line stays open, and the screen is read again: what changed elsewhere shows. */
  const keep = async (row: string, room: Room, reset: () => void, send: () => Promise<Sent>, words: string) => {
    setSaving(row);
    setRefused(null);
    let answer: Sent;
    try {
      answer = await send();
    } catch (thrown) {
      setSaving(null);
      setRefused({ row, says: pressFailure(thrown, ROUND_WORDS.noAnswer) });
      return;
    }
    if (!answer.ok) {
      setSaving(null);
      setRefused({ row, says: [answer.headline, no(answer)].filter(Boolean).join(" ") });
      setAgree(answer.needsConfirm && answer.matches ? { row, matches: answer.matches, label: answer.confirmLabel ?? ROUND_WORDS.changeAnyway } : null);
      router.refresh();
      return;
    }
    // With the new answer, which the same press brought back: the line never shows the old one again on its way to closing.
    startTransition(() => {
      setSaving(null);
      setAgree(null);
      reset();
      room.saved([words, answer.said].filter(Boolean).join(" "));
    });
  };

  /** What the dock does while a line is open. `check` is what this line must hold before anything is sent. */
  const save = (row: string, label: string, draft: { dirty: boolean; reset: () => void }, send: () => Promise<Sent>, words: string, check?: () => string | null): RowSave => ({
    label,
    dirty: draft.dirty,
    busy: saving === row ? "Saving…" : null,
    problem: refused?.row === row ? refused.says : null,
    onSave: (room) => {
      const missing = check?.() ?? null;
      if (missing) setRefused({ row, says: missing });
      else void keep(row, room, draft.reset, send, words);
    },
    onCancel: () => {
      draft.reset();
      setRefused(null);
      setAgree(null);
    },
  });

  // ---- scoring and allowance: which rounds, and what the change does to cards already in
  const resetTerm = () => setTerm(null);
  /** Every round's share is one figure of its own: one box answers them. A side's is today's own control, with its split. */
  const singles = allowed.length > 0 && allowed.every((r) => r.allowance !== null);
  const aim = (row: "scoring" | "allowance", rounds: readonly CardRound[]) => {
    const options = reachOf(rounds, isAdmin);
    const own = term?.row === row ? term : null;
    const which = options.find((o) => o.value === own?.which)?.value ?? options[0]?.value ?? "";
    return { options, which, pick: own?.pick ?? null, typed: own?.typed ?? "", ...reached(rounds, which, isAdmin) };
  };
  const cardsIn = (rounds: readonly CardRound[]) => rounds.reduce((n, r) => n + r.cards, 0);
  const consequenceOf = (rounds: readonly CardRound[]) => (cardsIn(rounds) > 0 ? rescoreWords(rounds.map((r) => r.label), cardsIn(rounds)) : "");
  const labelled = (says: string, rounds: readonly CardRound[]) => (cardsIn(rounds) > 0 ? ROUND_WORDS.changeFor(cardsIn(rounds)) : says);

  const basisAim = aim("scoring", scored);
  const basis = basisAim.pick ?? same(basisAim.changes.map((r) => r.scoringBasis));
  const basisMoves = basis === "" ? [] : basisAim.changes.filter((r) => r.scoringBasis !== basis);

  const shareAim = aim("allowance", singles ? allowed : []);
  /** 0 is the recommendation, so the recommended figure set by hand is the standard and not a change. */
  const shareOf = (r: CardRound) => (r.allowance?.overridden && r.allowance.allowance !== r.allowance.recommended ? r.allowance.allowance : 0);
  const shareStored = same(shareAim.changes.map((r) => String(shareOf(r))));
  const recommended = Number(same(shareAim.changes.map((r) => String(r.allowance?.recommended ?? 0))) || 0);
  const sharePick = shareAim.pick ?? (shareStored === "" ? "" : shareStored === "0" ? "standard" : shareStored === "100" && recommended !== 100 ? "100" : "other");
  const shareTyped = shareAim.pick === null && sharePick === "other" ? shareStored : shareAim.typed;
  const shareRead = sharePick === "other" ? typedAllowance(shareTyped) : null;
  const share = sharePick === "standard" ? 0 : sharePick === "100" ? 100 : shareRead?.ok ? (shareRead.percent === recommended ? 0 : shareRead.percent) : null;
  const shareMoves = share === null ? [] : shareAim.changes.filter((r) => shareOf(r) !== share);
  const firstShare = shareAim.changes[0];
  const shareOptions: ChoiceOption[] = [
    recommended > 0 && firstShare
      ? { value: "standard", says: held(`${recommended}%`), note: allowanceFrom(firstShare).replace(/^./, (c) => c.toUpperCase()), standard: true }
      : { value: "standard", says: "Each round's own", note: "The recommended allowance for each", standard: true },
    ...(recommended === 100 ? [] : [{ value: "100", says: "100%", note: ROUND_WORDS.smallField }]),
    { value: "other", says: "Another figure" },
  ];

  const shortIn = (a: Across | null, r: CardRound) => a?.of.find((o) => o.round.id === r.id)?.face.short ?? "";
  const choosing = (row: "scoring" | "allowance", a: ReturnType<typeof aim>, from: Across | null) => (
    <Which
      name={`which-${row}`}
      options={a.options}
      value={a.which}
      onPick={choose((which: string) => setTerm({ row, which, pick: null, typed: "" }))}
      stays={staysWords(a.stays.filter((r) => r.cards > 0).map((r) => ({ label: r.label, short: shortIn(from, r) })))}
      then={row === "scoring" ? "The score that wins" : "The allowance"}
    />
  );

  // ---- the cut and carried points: one round's at a time
  const cutStored = (id: string): CutDraft => {
    const s = stageOf(id);
    return {
      into: id,
      how: s?.cutEnabled ? cutRuleOf(s).mode : "everyone",
      count: String(s?.cutCount ?? ""),
      percent: String(s?.cutPercent ?? ""),
      scope: s ? cutRuleOf(s).scope : "overall",
      ties: cutTieRuleOf(s?.cutTies ?? ""),
    };
  };
  const cutDraft = cutPick ?? cutStored(cutInto.find((s) => s.cutEnabled)?.id ?? cutInto[0]?.id ?? "");
  const cutWas = cutStored(cutDraft.into);
  const cutDirty = JSON.stringify(cutDraft) !== JSON.stringify(cutWas) && !(cutDraft.how === "everyone" && cutWas.how === "everyone");
  const cutFigure = cutSent(cutDraft);
  const inFlights = Math.max(1, flightCount);
  const cutsNobody =
    cutFigure.ok &&
    cutFigure.enabled &&
    confirmedCount > 0 &&
    cutAdvancesEveryone(
      { scope: cutDraft.scope === "perFlight" ? "perFlight" : "overall", mode: cutFigure.mode, count: cutFigure.mode === "count" ? cutFigure.figure : 0, percent: cutFigure.mode === "percent" ? cutFigure.figure : 0 },
      confirmedCount,
      Array.from({ length: inFlights }, () => Math.ceil(confirmedCount / inFlights)),
    );
  const sendCut = async (): Promise<Sent> => {
    if (!cutFigure.ok) return { ok: false, error: cutFigure.error };
    const s = stageOf(cutDraft.into);
    if (!s) return { ok: false, error: ROUND_WORDS.notSaved };
    const on = cutFigure.enabled;
    return inTurn([
      // How a tie is settled goes first: the cut itself may be owed at once, and it is made by these.
      on && cutDraft.ties !== cutWas.ties && (() => setStageCutTies(s.id, cutDraft.ties)),
      on && cutDraft.scope !== cutWas.scope && (() => setStageCutScope(s.id, cutDraft.scope)),
      () => setStageCut(s.id, on, on ? cutFigure.mode : s.cutMode, on && cutFigure.mode === "count" ? cutFigure.figure : s.cutCount, on && cutFigure.mode === "percent" ? cutFigure.figure : s.cutPercent),
    ]);
  };

  const carryStored = (id: string): CarryDraft => {
    const s = stageOf(id);
    const pct = s?.carryEnabled ? s.carryPct : 0;
    return { into: id, how: pct <= 0 ? "fresh" : pct >= 100 ? "all" : "part", percent: String(pct > 0 && pct < 100 ? pct : 50) };
  };
  const carryDraft = carryPick ?? carryStored(carries.find((c) => !c.into.carryAsked)?.into.id ?? carries[0]?.into.id ?? "");
  // Never asked, "starts fresh" is worth keeping: it is the answer, and the question is not put again.
  const carryDirty = JSON.stringify(carryDraft) !== JSON.stringify(carryStored(carryDraft.into)) || (carryPick !== null && stageOf(carryDraft.into)?.carryAsked === false);
  const carryFigure = carrySent(carryDraft);

  // ---- the draw, the cup, every round
  const overall = figureOr(readWhole(shape.draft.overall), 0);
  const sendDraw = (): Promise<Sent> => {
    const { mode, how, perFlight } = shape.draft;
    const who = how !== (qual.mode === "overall" ? "overall" : "perFlight") || (how === "overall" && overall !== qual.overall);
    return inTurn([
      isAdmin && mode !== arrangement?.mode && (() => setBracketMode(mode)),
      !knockoutFirst && who && (() => setQualifyMode(how, how === "overall" ? overall : qual.overall)),
      !knockoutFirst && how === "perFlight" && perFlight !== qual.perFlight && (() => setQualifyPerGroup(perFlight)),
    ]);
  };
  const target = readCupTarget(cup.draft.target);
  const sendEvery = async (): Promise<Sent> => {
    const left: string[] = [];
    // What a skins pot is played over now, said once however many rounds it is true of. A nine is one round's, so it says which.
    const also = new Set<string>();
    const { format, holes } = every.draft;
    for (const r of unplayed) {
      const formatLeft = format !== "" && r.format !== format ? leftByApply(await setStageFormat(r.id, format)) : null;
      const answer = holes > 0 && r.holes !== holes ? await setStageHoles(r.id, holes) : null;
      if (answer?.said) also.add(answer.nine ? `${r.label}: ${answer.said}` : answer.said);
      const holesLeft = leftByApply(answer);
      if (formatLeft !== null || holesLeft !== null) left.push(r.label);
    }
    if (left.length === 0) return also.size > 0 ? { ok: true, said: [...also].join(" ") } : FINE;
    const stayed = left.length === 1 ? `${left[0]} was not changed. Open its line to see why.` : `${left.join(", ")} were not changed. Open each line to see why.`;
    const says = [...also, stayed].join(" ");
    return left.length === unplayed.length ? { ok: false, error: says } : { ok: true, said: says };
  };

  // ---- a round to add
  const addAsks = standingsAsked(add.draft, asked);
  const adding = manyOf(add.draft);
  const sendAdd = async (): Promise<Sent> => {
    const { type, format, holes, day, every: gap } = add.draft;
    if (type === "") return { ok: false, error: ROUND_WORDS.notSaved };
    // What was shown is what is stored (B152-c); "" says nothing was asked.
    const made = await addStage(type, { count: adding, format, holes, startDate: day || undefined, intervalDays: gap, standingsOver: addAsks.asks ? addAsks.shown : "" });
    return made.error ? { ok: false, error: made.error } : FINE;
  };

  // ---- each line's Save
  const draftOf = (s: StageView): RoundDraft => (round?.id === s.id ? round.draft : roundDraftOf(s));
  const saves: Record<string, RowSave> = {
    "add-round": save("add-round", held(adding > 1 ? `Add ${adding} rounds` : `Add ${unit} ${total + 1}`), add, sendAdd, ROUND_WORDS.added(adding), () => addMissing(add.draft)),
    scoring: save(
      "scoring",
      labelled("Save scoring", basisMoves),
      { dirty: basisMoves.length > 0, reset: resetTerm },
      () => eachRound(basisMoves, (r) => setStageScoringBasis(r.id, basis, r.cards > 0)),
      ROUND_WORDS.scoringSaved,
      () => (basis === "" ? ROUND_WORDS.chooseWins : null),
    ),
    cut: save("cut", "Save the cut", { dirty: cutDirty, reset: () => setCutPick(null) }, sendCut, ROUND_WORDS.cutSaved, () => (cutFigure.ok ? null : cutFigure.error)),
    carry: save(
      "carry",
      "Save carried points",
      { dirty: carryDirty, reset: () => setCarryPick(null) },
      async () => (carryFigure.ok ? setStageCarry(carryDraft.into, carryFigure.enabled, carryFigure.pct) : carryFigure),
      ROUND_WORDS.carrySaved,
      () => (carryFigure.ok ? null : carryFigure.error),
    ),
    result: save("result", "Save the result", over, () => setStandingsOver(over.draft), ROUND_WORDS.resultSaved, () => (over.draft ? null : ROUND_WORDS.chooseResult)),
    draw: save("draw", "Save the draw", shape, sendDraw, ROUND_WORDS.drawSaved, () => (shape.draft.how === "overall" && !knockoutFirst && overall < 1 ? ROUND_WORDS.howMany : null)),
    "to-win": save("to-win", "Save the cup", cup, () => setCupSettings(target ?? 0, cup.draft.holder), ROUND_WORDS.cupSaved, () => (target === null ? CUP_TARGET : null)),
    every: save("every", weekly ? "Save every week" : "Save every round", every, sendEvery, ROUND_WORDS.everySaved(weekly)),
  };
  if (singles) {
    saves.allowance = save(
      "allowance",
      labelled("Save allowance", shareMoves),
      { dirty: shareAim.pick !== null && (share === null || shareMoves.length > 0), reset: resetTerm },
      () => eachRound(shareMoves, (r) => setStageAllowance(r.id, share ?? 0, r.cards > 0)),
      ROUND_WORDS.allowanceSaved,
      () => (sharePick === "" ? ROUND_WORDS.chooseShare : shareRead && !shareRead.ok ? shareRead.error : null),
    );
  }
  for (const s of stages) {
    const row = `round-${s.id}`;
    const change = roundChangeOf(s, draftOf(s));
    const yes = agree?.row === row ? agree : null;
    saves[row] = save(row, yes ? yes.label : `Save ${labelOf(s.id)}`, { dirty: Object.keys(change).length > 0, reset: () => setRound(null) }, () => saveRound(s.id, change, yes?.matches), ROUND_WORDS.daySaved(labelOf(s.id)));
  }

  // ---- the lines
  const line = (id: string, label: string, face: Face, x: { question?: string; editor: ReactNode; press?: RowPress; way?: Way; asks?: boolean }) => {
    const { way } = x;
    return (
      <SetupRow
        key={id}
        id={id}
        label={label}
        value={face.value}
        answer={face.answer}
        detail={face.detail}
        mark={null}
        dflt={face.dflt}
        asks={x.asks ?? false}
        question={x.question}
        locked={lockOf(id)}
        editor={x.editor}
        press={x.press}
        {...(way && face.standardSays ? { onUseStandard: (room: Room) => void keep(id, room, way.reset, way.send, way.words), standardSays: face.standardSays } : { onUseStandard: null })}
      />
    );
  };

  const roundLine = (r: CardRound) => {
    const s = stageOf(r.id);
    if (!s) return null;
    const dayOnly = r.dayOwed || (s.doors?.format != null && !isKnockoutRound(s.type));
    const from = p.inheritedTees[s.id];
    return line(`round-${r.id}`, r.label, roundFace(r, { locale, weekly }), {
      asks: r.dayOwed,
      question: dayOnly ? `Which day is ${r.label} played?` : `What is ${r.label}, and when?`,
      editor: (
        <RoundEditor
          stage={s}
          draft={draftOf(s)}
          onChange={choose((draft: RoundDraft) => setRound({ id: s.id, draft }))}
          doors={s.doors ?? null}
          venues={p.canSetVenue === false ? [] : venues}
          today={today}
          published={launched}
          proposed={{ day: p.defaultDays[s.id] ?? "", says: p.dayWords }}
          inherited={from ? `Same tees as ${from} at this course` : ""}
          foot={
            <RoundPart card={partOf(s).card}>
              {(ctx) => (
                <>
                  <RoundDeleteButton ctx={ctx} words />
                  <RemoveWarning ctx={ctx} />
                </>
              )}
            </RoundPart>
          }
        />
      ),
    });
  };

  const pressOf = (rounds: readonly CardRound[]): { on: boolean; press?: RowPress } => {
    const what = termPress(rounds, isAdmin);
    return { on: what !== null, press: what === "correct" ? { word: "Correct", opens: true } : undefined };
  };
  const basisPress = pressOf(scored);
  const sharePress = pressOf(allowed);
  const ballsPress = pressOf(counted);
  /** The rounds whose figure this person may change now: another's press would be refused. */
  const changeable = (rounds: readonly CardRound[]) => parts((s) => rounds.some((r) => r.id === s.id && (r.cards === 0 || isAdmin) && (r.doors?.allowance ?? null) === null));
  const basisBack = scoring && backAtOnce(scoring.of);
  const shareBack = allowance && backAtOnce(allowance.of);
  const ballsBack = balls && backAtOnce(balls.of);
  const cardsLine = (label: "Cards" | "Results", a: Across) =>
    line(label === "Cards" ? "cards" : "results", label, isAdmin ? a.face : { ...a.face, detail: [a.face.detail.replace(/\.$/, ""), ROUND_WORDS.onlyOrganizer].filter(Boolean).join(". ") }, {
      editor: null,
      press: isAdmin ? { word: "Change", href: "/event?open=scores" } : undefined,
    });
  const conditions: Face[] = [scoring?.face, allowance?.face, balls?.face, cut, level?.face, table, carry, toWin, draw].flatMap((f) => (f ? [f] : []));
  // Who plays the match, and the play-off for third: the choice is fixed from publishing and the press that makes the match is not.
  const why = locks[0] && !completed ? <Note>{locks[0].because}</Note> : null;

  // ---- Customise
  const keepingNow = (): Face => {
    const rounds = keepers.map(({ label, card }) => ({ label, scoreKeeping: card.stage.scoreKeeping ?? null, endCheck: card.stage.endCheck ?? null }));
    const answer = eventAnswerNow(p.eventKeeping, rounds);
    const players = p.eventScoring.scoreEntryBy === "players";
    const key = players ? answer : keepingShown(p.eventScoring, { scoreKeeping: null, endCheck: null });
    const apart = players ? rounds.filter((r) => isRoundException({ scoreKeeping: answer, shape: p.eventKeeping.shape }, r)) : [];
    return plain(SCORE_KEEPING.find((k) => k.key === key)?.label ?? "Each player", apart.length > 0 ? `${apart.map((r) => r.label).join(", ")} ${apart.length === 1 ? "differs" : "differ"}` : "");
  };
  /** What several rounds say, in one line: the one answer, or each round's. */
  const said = (rounds: readonly PartRound[], of: (s: StageView) => string): Face => {
    const each = rounds.map((r) => ({ label: r.label, says: of(r.card.stage) }));
    const one = same(each.map((e) => e.says));
    return one ? plain(one) : plain("Different by round", each.map((e) => `${e.label}: ${e.says.charAt(0).toLowerCase()}${e.says.slice(1)}`).join(". "));
  };
  const recordedAs = (s: StageView): string => {
    if (inputChoices(s.format).length > 1) return SCORE_WORDS[s.scoreInput || declaredInput(s.format)] ?? "As the format is played";
    return s.teamScoring?.entryMode === "per-player" ? "Each player's own card" : "One card for the side";
  };
  const deadlineOf = (s: StageView): string => (/^\d{4}-\d{2}-\d{2}$/.test(s.deadline) ? held(`By ${shortDate(s.deadline, locale)}`) : s.deadline || "None set");
  const more: Record<MoreRoundRow, () => ReactNode> = {
    "who-scores": () =>
      line("who-scores", "Who scores", keepingNow(), {
        question: "Who keeps score?",
        editor: (
          <OneRound
            rounds={keepers}
            start={activeStageId}
            above={
              <ScoringTile
                bare
                rounds={keepers.map(({ label, card }) => ({ id: card.stage.id, label, scoreKeeping: card.stage.scoreKeeping ?? null, endCheck: card.stage.endCheck ?? null, hasResult: card.hasResult }))}
                settings={p.eventScoring}
                event={p.eventKeeping}
                canChange={isAdmin && !completed}
              />
            }
          >
            {(ctx) => <RoundScoringException ctx={ctx} />}
          </OneRound>
        ),
      }),
    records: () =>
      line("records", "Entry", said(recorded, recordedAs), {
        question: "How do scores go in?",
        editor: (
          <OneRound rounds={recorded} start={activeStageId}>
            {(ctx) => (inputChoices(ctx.stage.format).length > 1 ? <RoundScoreInput ctx={ctx} /> : <RoundTeamScoringBlock ctx={ctx} />)}
          </OneRound>
        ),
      }),
    "kept-by": () =>
      line("kept-by", "Matches", said(keptBy, (s) => MATCH_KEPT_BY.find((m) => m.key === matchKeptBy(s))?.label ?? ""), {
        question: "How do players keep their matches?",
        editor: (
          <OneRound rounds={keptBy} start={activeStageId}>
            {(ctx) => <RoundMatchKeptBy ctx={ctx} />}
          </OneRound>
        ),
      }),
    "single-match": () =>
      line("single-match", "The match", said(single, (s) => p.singleMatches?.[s.id]?.ruleLabel || "Not chosen yet"), {
        question: "Who plays this match?",
        editor: (
          <OneRound rounds={single} start={activeStageId} above={why}>
            {(ctx) => <RoundSingleMatch ctx={ctx} />}
          </OneRound>
        ),
      }),
    deadlines: () =>
      line("deadlines", "Deadlines", said(everyPart, deadlineOf), {
        question: "When must scores be in?",
        editor: (
          <OneRound rounds={everyPart} start={activeStageId}>
            {(ctx) => <RoundDeadlineField ctx={ctx} />}
          </OneRound>
        ),
      }),
    "sign-up": () =>
      line("sign-up", "Sign-up", said(signUps, (s) => (s.attendance ? `${s.attendance.in} in, ${s.attendance.out} out` : "")), {
        question: "When does weekly sign-up close?",
        editor: (
          <OneRound rounds={signUps} start={activeStageId}>
            {(ctx) => <RoundSignUp ctx={ctx} />}
          </OneRound>
        ),
      }),
    third: () =>
      line("third", "Third place", said(thirds, (s) => (p.thirdPlaces?.[s.id]?.on ? "A play-off for third" : "No play-off")), {
        question: "Is there a play-off for third?",
        editor: (
          <OneRound rounds={thirds} start={activeStageId} above={why}>
            {(ctx) => <RoundThirdPlace ctx={ctx} />}
          </OneRound>
        ),
      }),
    "next-draw": () => {
      const face = said(toDraw, (s) => (s.matchCount > 0 ? held(`${s.matchCount} matches drawn`) : "Not drawn yet"));
      if (drawnHere.length === 0) return line("next-draw", "Next draw", face, { editor: null, press: { word: "Go to Tee times", href: p.drawHref[toDraw[0]?.card.stage.id ?? ""] ?? "/foursomes" } });
      return line("next-draw", "Next draw", face, {
        question: "Draw the next round",
        editor: drawnHere.map((r) => <DrawRound key={r.card.stage.id} stage={r.card.stage} label={r.label} />),
      });
    },
    handicaps: () => {
      const face = said(priced, (s) => {
        const set = s.handicaps.filter((h) => h.override !== null).length;
        return set === 0 ? "None changed" : held(`${set} set for the round`);
      });
      if (!p.teeTimesHere) return line("handicaps", "Handicaps", face, { editor: null, press: { word: "Go to Tee times", href: "/foursomes" } });
      return line("handicaps", "Handicaps", face, {
        question: "Whose handicap is set for one round?",
        editor: (
          <OneRound rounds={priced} start={activeStageId}>
            {(ctx) => <RoundHandicapsBlock ctx={ctx} />}
          </OneRound>
        ),
      });
    },
    "on-the-day": () =>
      line("on-the-day", "On the day", said(onTheDay, (s) => (s.closed ? "Finished" : "Open")), {
        question: "Is the round over?",
        editor: (
          <OneRound rounds={onTheDay} start={activeStageId}>
            {(ctx) => <RoundOnTheDay ctx={ctx} />}
          </OneRound>
        ),
      }),
  };

  // ---- which line another screen, or the dock, may open
  const everyShown = total > FOLDS_OVER && unplayed.length > 0 && !completed;
  const there = new Set<string>([...drawn, ...(everyShown ? ["every"] : []), ...(ties ? ["ties"] : []), ...(strokesBand.length > 0 ? ["strokes"] : []), ...(p.undated > 0 ? ["dates"] : [])]);
  /** The line, if it is on the card and can be opened by this person now. */
  const opens = (row: string | null): string | null => {
    if (row === null) return null;
    if (row === "add-round") return completed ? null : row;
    if (!there.has(row) || lockOf(row) !== null) return null;
    const shut: Readonly<Record<string, boolean>> = {
      scoring: !basisPress.on,
      allowance: !sharePress.on,
      balls: !ballsPress.on,
      draw: !isAdmin && knockoutFirst,
      "next-draw": drawnHere.length === 0,
      handicaps: !p.teeTimesHere,
    };
    return shut[row] ? null : row;
  };
  const openLine = (row: string, room: Room) => {
    if (row.startsWith("round-")) setAll(true);
    room.openRow(row);
  };
  const askedLine = opens(p.asked);
  const arriveOpen = askedLine ? { row: askedLine, focus: true } : total === 0 && !completed ? { row: "add-round", focus: false } : null;
  const { press: next } = p.dock;
  // A line that cannot open is never offered: the dock would turn into a Save with no question over it.
  const nextLine = next !== null && "row" in next ? opens(next.row) : null;
  const press: DockPress | null = next === null ? null : !("row" in next) ? next : nextLine === null ? null : { label: next.label, onPress: (room) => openLine(nextLine, room) };
  const shown = roundsShown(cards, { inHand: activeStageId, asked: askedRound, all });

  return (
    <ServerToday.Provider value={today}>
      <Launched.Provider value={launched}>
        <SetupLocked.Provider value={locked}>
          <div data-rounds-screen data-rounds-live={live ? "true" : "false"} style={{ minWidth: 0 }}>
            <RoomCard
              kicker={p.band.kicker}
              title="Rounds & formats"
              state={p.band.state}
              saves={saves}
              arriveOpen={arriveOpen}
              lockNotes={notes.map((n) => ({ id: n.id, says: n.says, wayOut: n.wayOut === "correction" ? { says: CORRECTION_BUTTON, onPress: () => setCorrecting(true) } : n.wayOut }))}
              dock={<Dock line={p.dock.line} press={press} refused={refused?.says ?? null} />}
            >
              <LinksOpenLines
                lineFor={(to) => {
                  const row = opens(rowNamed(to));
                  // A week that is folded away is drawn first, or its line would be open and nowhere on the card.
                  if (row?.startsWith("round-")) setAll(true);
                  return row;
                }}
              />
              {p.lock.correction && (
                <div className="cr-extra">
                  <CorrectionOpenLine correction={p.lock.correction} isAdmin={isAdmin} />
                </div>
              )}
              <WhileOpen row="strokes" also={strokesBand.length > 0}>
                {line("strokes", "Strokes", { ...plain("Everyone has a handicap"), value: strokesBand.length > 0 ? "" : "given" }, { asks: strokesBand.length > 0, question: ROUND_WORDS.whoNeedsStrokes, editor: <NeedsStrokesBand rounds={strokesBand} /> })}
              </WhileOpen>
              {p.dated && (
                <div className="cr-extra">
                  <p role="status">{p.dated}</p>
                </div>
              )}
              {p.undated > 0 &&
                line("dates", "Days", plain(held(`${p.undated} ${p.undated === 1 ? "round has" : "rounds have"} no day`)), {
                  question: "When are they played?",
                  editor: <SeasonDates undated={p.undated} suggestedStart={today} bare />,
                })}
              {everyShown &&
                line("every", `Every ${unit.toLowerCase()}`, everyFace(cards, { weekly }), {
                  question: weekly ? "What is played every week?" : "What is played in every round?",
                  editor: (
                    <EveryEditor
                      types={[...new Set(unplayed.map((r) => r.type))]}
                      draft={every.draft}
                      note={`This changes ${held(`${unplayed.length} ${weekly ? "weeks" : "rounds"}`)} not yet played. A ${unit.toLowerCase()} with scores stays as it is.`}
                      onChange={choose(every.set)}
                    />
                  ),
                })}
              {shown.map(roundLine)}
              {shown.length < total && <RoomPress onPress={() => setAll(true)}>{ROUND_WORDS.showAll(total, weekly)}</RoomPress>}
              {p.notes}
              {!completed && (
                <WhileOpen row="add-round" also={total === 0} otherwise={<RoomPress row="add-round">{isSessionWord(unit) ? ROUND_WORDS.addSession : ROUND_WORDS.addRound}</RoomPress>}>
                  <SetupRow
                    id="add-round"
                    label={total === 0 ? "Round 1" : "New round"}
                    value=""
                    mark={null}
                    dflt={null}
                    asks
                    question={ROUND_WORDS.whatIsPlayed}
                    editor={
                      <AddEditor
                        draft={add.draft}
                        onChange={choose(add.set)}
                        cup={p.cup !== null || isSessionWord(unit)}
                        today={today}
                        result={asked}
                        focused={total > 0 || p.asked === "add-round"}
                        plans={refused?.row === "add-round" && refused.says !== addMissing(add.draft)}
                      />
                    }
                    onUseStandard={null}
                  />
                </WhileOpen>
              )}
              {total === 0 && (
                <div className="cr-extra">
                  {p.suits && <p>{p.suits}</p>}
                  <Link className="r-press" href="/registration">
                    Take entries first
                  </Link>
                  {p.describe}
                </div>
              )}
              {total > 0 && <RoomHeading title={ROUND_WORDS.conditions} says={changedSaid(conditions)} />}
              {scoring &&
                line("scoring", "Scoring", scoring.face, {
                  question: "What wins?",
                  press: basisPress.press,
                  way: basisBack ? { send: () => eachRound(basisBack, (r) => setStageScoringBasis(r.id, newRoundBasis(r.format))), words: ROUND_WORDS.scoringSaved, reset: resetTerm } : null,
                  editor: basisPress.on ? (
                    <ScoringEditor value={basis} onPick={choose((pick: string) => setTerm({ row: "scoring", which: basisAim.which, pick, typed: "" }))} consequence={consequenceOf(basisMoves)} which={choosing("scoring", basisAim, scoring)} />
                  ) : null,
                })}
              {allowance &&
                line("allowance", "Allowance", allowance.face, {
                  question: "How much of the handicap counts?",
                  press: sharePress.press,
                  way: shareBack
                    ? { send: () => eachRound(shareBack, (r) => inTurn([() => setStageAllowance(r.id, 0), r.team?.sharesOverridden === true && (() => setStageAllowanceWeights(r.id, []))])), words: ROUND_WORDS.allowanceSaved, reset: resetTerm }
                    : null,
                  editor: !sharePress.on ? null : singles ? (
                    <AllowanceEditor
                      pick={sharePick}
                      typed={shareTyped}
                      options={shareOptions}
                      onPick={choose((pick: string) => setTerm({ row: "allowance", which: shareAim.which, pick, typed: shareTyped }))}
                      onType={choose((typed: string) => setTerm({ row: "allowance", which: shareAim.which, pick: "other", typed }))}
                      consequence={consequenceOf(shareMoves)}
                      which={choosing("allowance", shareAim, allowance)}
                    />
                  ) : (
                    <OneRound rounds={changeable(allowed)} start={activeStageId}>
                      {(ctx) => (ctx.stage.teamScoring ? <RoundTeamScoringBlock ctx={ctx} /> : <RoundAllowanceBlock ctx={ctx} />)}
                    </OneRound>
                  ),
                })}
              {balls &&
                line("balls", "Balls", balls.face, {
                  question: "How many balls count on each hole?",
                  press: ballsPress.press,
                  way: ballsBack ? { send: () => eachRound(ballsBack, (r) => setStageCountBest(r.id, 0)), words: ROUND_WORDS.ballsSaved, reset: resetTerm } : null,
                  editor: ballsPress.on ? (
                    <OneRound rounds={changeable(counted)} start={activeStageId}>
                      {(ctx) => <RoundTeamScoringBlock ctx={ctx} />}
                    </OneRound>
                  ) : null,
                })}
              {cut &&
                line("cut", "Cut", cut, {
                  question: "Is there a cut?",
                  way: cutInto.some((s) => s.cutEnabled)
                    ? { send: () => inTurn(cutInto.filter((s) => s.cutEnabled).map((s) => () => setStageCut(s.id, false, s.cutMode, s.cutCount, s.cutPercent))), words: ROUND_WORDS.cutSaved, reset: () => setCutPick(null) }
                    : null,
                  editor: (
                    <CutEditor
                      draft={cutDraft}
                      into={labelOf(cutDraft.into)}
                      rounds={cutInto.map((s) => ({ value: s.id, says: labelOf(s.id) }))}
                      flights={flightCount}
                      everyoneIn={cutsNobody}
                      onChange={choose((d: CutDraft) => setCutPick(d.into === cutDraft.into ? d : cutStored(d.into)))}
                    />
                  ),
                })}
              {points && line("points", "Points", points, { question: "What is a match worth?", editor: <PointsControl initial={pointsTable} locked={locked} /> })}
              {level &&
                line("level", "Level match", level.face, {
                  question: "What if a match is level?",
                  way: level.of.every((o) => o.round.cards === 0) ? { send: () => setMatchTiebreakers([]), words: ROUND_WORDS.tiesSaved, reset: resetTerm } : null,
                  editor: level.of.some((o) => o.round.format === "Match Play") ? <MatchTiebreakControl selected={matchTiebreakers} holes={firstRobin?.holes ?? 18} locked={locked} redesign /> : null,
                })}
              {table &&
                line("table", "Table ties", table, {
                  question: "What if players are level in the table?",
                  way: robins.every((r) => r.cards === 0) ? { send: () => saveTiebreakers([...DEFAULT_TIEBREAKERS]), words: ROUND_WORDS.tiesSaved, reset: resetTerm } : null,
                  editor: <TableTiebreakControl tiebreakers={tiebreakers} locked={locked} />,
                })}
              {ties &&
                line("ties", "Ties", ties.face, {
                  question: "How is a tie settled?",
                  press: { word: "Details", reads: true },
                  editor: ties.of
                    .filter((o, i) => ties.of.findIndex((x) => tieDetails(x.round).join() === tieDetails(o.round).join()) === i)
                    .map((o, _, kinds) => (
                      <div key={o.round.id} className="r-part">
                        {kinds.length > 1 && <h3>{o.label}</h3>}
                        {tieDetails(o.round).map((words) => (
                          <p key={words} className="cr-note">
                            {words}
                          </p>
                        ))}
                      </div>
                    )),
                })}
              {extraHoles && line("ties-extra", ties ? "Level match" : "Ties", extraHoles.face, { editor: null })}
              {cupTie && line("ties-cup", ties || extraHoles ? "Cup match" : "Ties", cupTie.face, { editor: null })}
              {carry &&
                line("carry", "Carried points", carry, {
                  question: "Do points carry forward?",
                  editor: (
                    <CarryEditor
                      draft={carryDraft}
                      into={labelOf(carryDraft.into)}
                      rounds={carries.map(({ into }) => ({ value: into.id, says: labelOf(into.id) }))}
                      detail={carries.find((c) => c.into.id === carryDraft.into)?.detail ?? ""}
                      onChange={choose((d: CarryDraft) => setCarryPick(d.into === carryDraft.into ? d : carryStored(d.into)))}
                    />
                  ),
                })}
              {result &&
                line("result", "Result", result, {
                  question: "How is the overall result decided?",
                  editor: (
                    <>
                      <ResultChoice value={over.draft} mixed={matchesAndCards(asked.rounds)} seasonOnly={p.result?.seasonOnly ?? false} onPick={choose(over.set)} />
                      {p.result?.someClosed && <Note>{ROUND_WORDS.resultReRanks}</Note>}
                    </>
                  ),
                })}
              {toWin &&
                p.cup &&
                line("to-win", "To win", toWin, {
                  question: "What wins the cup?",
                  way: p.cup.pointsToWin > 0 ? { send: () => setCupSettings(0, p.cup?.holder ?? ""), words: ROUND_WORDS.cupSaved, reset: cup.reset } : null,
                  editor: (
                    <ToWinEditor
                      teams={p.cup.teams}
                      target={cup.draft.target}
                      holder={cup.draft.holder}
                      onTarget={choose((v: string) => cup.set({ ...cup.draft, target: v }))}
                      onHolder={choose((v: string) => cup.set({ ...cup.draft, holder: v }))}
                    />
                  ),
                })}
              {draw &&
                line("draw", "Draw", draw, {
                  question: "How is the knockout drawn?",
                  editor:
                    isAdmin || !knockoutFirst ? (
                      <DrawEditor draft={shape.draft} onChange={choose(shape.set)} maySetShape={isAdmin} first={knockoutFirst} flightCount={flightCount} fieldSize={confirmedCount} overall={overall} />
                    ) : null,
                })}
              {playBy && line("play-by", "Play by", playBy, { editor: null, press: p.playBy?.rounds ? { word: "Change", href: p.playBy.href } : undefined })}
              {p.flights && line("flights", "Flights", plain(`${p.flights.count}${p.flights.by ? `, ${p.flights.by}` : ""}`), { editor: null, press: { word: "Go to Flights", href: "/grouping" } })}
              {cardsSigned && cardsLine("Cards", cardsSigned)}
              {resultsSigned && cardsLine("Results", resultsSigned)}
              {inside.length > 0 && (
                <Customise title={customiseRoundsTitle(register)} holds={customiseHolds(inside)} opened={CUSTOMISE_ROUNDS_OPENED} changed={0} rows={MORE_ROUND_ROWS}>
                  {inside.map((row) => more[row]())}
                </Customise>
              )}
            </RoomCard>
            <CorrectionDialog scopes={locks.filter((l) => l.correctable).map((l) => l.scope)} open={correcting} onClose={() => setCorrecting(false)} />
          </div>
        </SetupLocked.Provider>
      </Launched.Provider>
    </ServerToday.Provider>
  );
}


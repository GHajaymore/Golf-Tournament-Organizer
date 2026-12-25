import "server-only";
import type { EventState, FlightFinal, TitleMatch } from "./tournament";
import { playingStages } from "./tournament";
import type { LiveBoardView } from "./live-board";
import { finishingPositions } from "./finish-order";
import { completedBefore, FLIGHT_OF_ONE_FROM } from "../domain/rule-dates";
import { flightStandings } from "./me";
import { teamStandingsWithCards } from "./teams";
import { playedStageIds } from "./event-report-sections";
import { findFormat, needsTeams } from "../formats";
import { holesPlayed } from "../domain/handicap";
import { firstHoleForRound } from "../domain/hole-number";
import { roundLabel } from "../domain/round-label";
import { marginWords } from "../domain/my-tie";
import { holdsPosition, placeText, sharedRanks } from "../domain/shared-position";
import { missedTheCut } from "../domain/ranked-score";
import {
  countbackWords,
  leadFigure,
  leadPlaceWords,
  listWords,
  placeFigure,
  sideFigure,
  sideLeadFigure,
  type RankBasis,
} from "../domain/final-report";
import { SHARED_TITLE } from "../domain/honours";
import { namedAfterPlayers } from "../domain/side-name";
import { LOST_THE_PLAYOFF, playersIn, wonThePlayoff, type FirstPlace } from "../domain/first-place";
import { HALVED_THE_FINAL, LOST_THE_FINAL, wonTheFinal } from "../domain/title-match";
import { NAME_WITHHELD } from "../domain/report-settings";
import {
  holeStrip,
  ladderGraphic,
  pathGraphic,
  pointsGraphic,
  sideGraphic,
  weeksGraphic,
  type HeroGraphic,
  type HoleStripGraphic,
  type WeekRow,
} from "../domain/report-graphics";
import type { HighlightRound } from "../domain/report-highlights";
import type { MovementRound } from "../domain/report-movement";
import type { StandingRow } from "@/components/LeaderboardTable";

/**
 * THE RICH REPORT'S LEAD AND PICTURES (2026-10-23) — what a report opens with,
 * in the format's own words, and the one graphic chosen for the format.
 *
 * Read, never worked out again: the places and the order are the board's
 * (`board.rows`, the sides' `place`), a flight's are `flightStandings`', a
 * knockout's `finishingPositions`', the countback step is the board's own
 * (`state.countbackBetween`) and a side's card is the board's counting of it
 * (`teamStandingsWithCards`). See `domain/report-graphics.ts` for the rule
 * that each graphic is drawn from the same rows as the table beside it.
 */

export type ReportKind = "stroke" | "stableford" | "match" | "knockout" | "league" | "team" | "casual";

export interface LeadLine {
  /** "Winner", "Second", "Joint third", "Champion", "Leading". */
  place: string;
  names: string[];
  /** "71 gross / 66 net", "38 points", "won the final 2&1". */
  figure: string;
  /** "won on countback, back 9", or a committee's note on a play-off; "" for none. */
  how: string;
}

export interface LeadGroup {
  /** "Overall", a flight's name. */
  label: string;
  lines: LeadLine[];
}

export interface ReportSide {
  name: string;
  members: string[];
  memberIds: string[];
  gross: number;
  net: number;
  points: number;
  played: number;
  place: number | null;
}

type Basis3 = "stableford" | "gross" | "net";

export async function leadFor(input: {
  state: EventState;
  board: LiveBoardView;
  rows: StandingRow[];
  sides: ReportSide[];
  teamBasis: Basis3;
  basis: RankBasis;
  kind: ReportKind;
  over: boolean;
  completed: boolean;
  knockout: boolean;
  margins: Map<string, string>;
  rowById: Map<string, StandingRow>;
  nameOf: Map<string, string>;
  /** Each first place somebody was level for, with its play-off (`firstPlacesOf`): players', or the sides'. */
  firstPlaces: readonly FirstPlace[];
  /** The single match that decided first place, where one did: what the winner won is that, never his score before it. */
  theFinal: TitleMatch | null;
  /** Each flight's own final, by the flight's id. */
  finals: ReadonlyMap<string, FlightFinal>;
  confirmedNote: string;
  /** The champion the committee confirmed for the honours board — after a play-off, the one who won it. */
  confirmedChampion: string;
}): Promise<LeadGroup[]> {
  const { state, rows, basis, over } = input;
  const note = input.confirmedNote.trim();
  const firstOf = (groupId: string) => input.firstPlaces.find((p) => p.groupId === groupId);
  // The honours board's own note of the play-off is that play-off, said once.
  const besides = (won: boolean) => (won && /^won the play-off/i.test(note) ? "" : note);

  // ── A knockout: the champion, the final's margin, the runner-up ──────────
  if (input.kind === "knockout") {
    if (!over) return [];
    const places = finishingPositions(state);
    const at = (rank: number) => places.filter((p) => p.rank === rank).map((p) => p.name);
    const won = at(1);
    // Its winner holds no place any more: the player the committee gave the title to, who beat nobody in the final for it.
    const given = won.length === 0 ? input.confirmedChampion.trim() : "";
    const champion = given ? [given] : won;
    if (champion.length === 0) return [];
    const main = input.board.draws[0]?.view;
    const final = main?.rounds[main.rounds.length - 1]?.matches[0];
    const margin = final ? marginWords(input.margins.get(final.key)) : "";
    // Only a player of the champion's own draw lost its Final or its semi-final: with one or two in the first flight, 2nd and 3rd are held
    // by players of the flight below (24 Dec 2026). A report read out before that day keeps its lines.
    const inTheMainDraw = new Set((main?.rounds ?? []).flatMap((r) => r.matches.flatMap((m) => [m.a.playerId, m.b.playerId])));
    const keepsItsLines = completedBefore(state.event, FLIGHT_OF_ONE_FROM);
    const beaten = (rank: number) => places.filter((p) => p.rank === rank && (keepsItsLines || inTheMainDraw.has(p.playerId))).map((p) => p.name);
    const runnerUp = beaten(2).filter((n) => n !== given);
    const beatenInTheSemis = beaten(3).filter((n) => n !== given);
    const lines: LeadLine[] = [
      {
        place: "Champion",
        names: champion,
        figure: runnerUp.length && !given ? `beat ${listWords(runnerUp)} in the final${margin}` : "",
        how: note,
      },
      ...(runnerUp.length ? [{ place: "Runner-up", names: runnerUp, figure: "", how: "" }] : []),
      ...(beatenInTheSemis.length
        ? [
            {
              place: beatenInTheSemis.length > 1 ? "Semi-finalists" : "Semi-finalist",
              names: beatenInTheSemis,
              figure: "",
              how: "",
            },
          ]
        : []),
    ];
    return [
      {
        label: input.board.draws.length > 1 ? (input.board.draws[0]?.label ?? "Overall") : "Overall",
        lines,
      },
    ];
  }

  // ── Sides ─────────────────────────────────────────────────────────────────
  if (input.kind === "team") {
    const placed = input.sides.filter((s) => s.place !== null && s.place <= 3);
    const ranks = [...new Set(placed.map((s) => s.place as number))].sort((a, b) => a - b).slice(0, 3);
    // Named by the PLACE, never by the line's number: after two joint winners the next is third.
    const first = firstOf("");
    const idOf = (s: ReportSide) => first!.level.find((l) => playersIn(l.id).some((id) => s.memberIds.includes(id)))?.id;
    const lines = ranks.map((rank, i) => {
      const at = placed.filter((s) => s.place === rank);
      const playoff = first?.playoff ?? null;
      const won = !!playoff && at.some((s) => idOf(s) === playoff.winner.id);
      const lost = !!playoff && !won && at.some((s) => idOf(s));
      const figures = at.map((s) => sideLeadFigure(s, input.teamBasis));
      const ranked = at.map((s) => sideFigure(s, input.teamBasis));
      return {
        place: leadPlaceWords(rank, at.length > 1, over),
        names: at.map((s) =>
          s.members.length && !namedAfterPlayers(s.name, s.members) ? `${s.name} (${s.members.join(" & ")})` : s.name,
        ),
        figure: figures.every((f) => f === figures[0])
          ? figures[0]
          : ranked.every((f) => f === ranked[0])
            ? ranked[0]
            : "",
        // "Joint winners" is the shared title, said once. A note the committee wrote stays.
        how: [won ? wonThePlayoff(playoff!.endedAt) : lost ? LOST_THE_PLAYOFF : "", i === 0 && over && note !== SHARED_TITLE ? besides(won) : ""].filter(Boolean).join(". "),
      };
    });
    return lines.length ? [{ label: "Overall", lines }] : [];
  }

  // ── Every individual board: overall, then each flight ───────────────────
  const linesOf = (
    ordered: Array<{ row: StandingRow; rank: number }>,
    withNote: boolean,
    places: number,
    /** The first place these rows are placed for, where somebody was level for it. */
    first: FirstPlace | undefined,
    /** The single match that decided it, the tournament's or this flight's. */
    theFinal: TitleMatch | null,
  ): LeadLine[] => {
    const playoff = first?.playoff ?? null;
    // A flight is the rounds' alone, the two who went on to the final with the rest (`flightStandings`).
    const countedBack = withNote ? state : (state.beforeTheFinal ?? state);
    const playedOff = new Set(playoff ? first!.level.map((p) => p.id) : []);
    const all = [...new Set(ordered.filter((o) => o.rank > 0).map((o) => o.rank))].sort((a, b) => a - b);
    // Three places deep, not three lines: after three level at the top there is no second or third to list.
    const ranks = all.filter((rank) => rank <= places);
    const out: LeadLine[] = [];
    ranks.forEach((rank, i) => {
      const at = ordered.filter((o) => o.rank === rank);
      const finalist = at.find((o) => o.row.id === theFinal?.winnerId || o.row.id === theFinal?.loserId);
      const figures = at.map((o) => (o.row.cutScore ? missedTheCut(o.row.cutScore) : leadFigure(o.row, basis)));
      // Shared on the ranked figure and apart on the other one: say the ranked one.
      const ranked = at.map((o) => (o.row.cutScore ? missedTheCut(o.row.cutScore) : placeFigure(o.row, basis)));
      // Placed apart from the place below on the same figure: the board's countback did it, and says where.
      const nextRank = all[i + 1];
      const below = nextRank ? ordered.filter((o) => o.rank === nextRank) : [];
      // Never behind the winner of a play-off, whom no countback put there.
      const won = !!playoff && at.some((o) => o.row.id === playoff.winner.id);
      // Nor on a table of match points, whose players were never counted back on their cards.
      const step = basis.isStroke && !won && !finalist && at.length === 1 && below.length > 0 ? countedBack.countbackBetween(at[0].row.id, below[0].row.id) : null;
      out.push({
        place: leadPlaceWords(rank, at.length > 1, over),
        names: at.map((o) => o.row.name),
        figure: finalist
          ? ""
          : figures.every((f) => f === figures[0])
          ? figures[0]
          : ranked.every((f) => f === ranked[0])
            ? ranked[0]
            : "",
        how: [
          [
            // A play-off after a final that was halved is in how he won the final.
            finalist ? "" : won ? wonThePlayoff(playoff!.endedAt) : at.some((o) => playedOff.has(o.row.id)) ? LOST_THE_PLAYOFF : "",
            !finalist || !theFinal ? "" : theFinal.is === "halved" ? HALVED_THE_FINAL : finalist.row.id === theFinal.winnerId ? wonTheFinal(theFinal.how) : LOST_THE_FINAL,
            step
              ? countbackWords(
                  step,
                  rank,
                  basis,
                  over,
                  below.map((b) => b.row.name),
                )
              : "",
          ]
            .filter(Boolean)
            .join(", "),
          i === 0 && withNote ? besides(won) : "",
        ]
          .filter(Boolean)
          .join(". "),
      });
    });
    return out;
  };

  const overall = linesOf(
    rows.filter(holdsPosition).map((row) => ({ row, rank: row.rank })),
    true,
    3,
    firstOf(""),
    input.theFinal,
  );
  /**
   * A PLAY-OFF SAID ONLY ON THE HONOURS BOARD, as it was until 14 Dec 2026: the
   * board shares first, and the committee CONFIRMED a champion, the one who won
   * the play-off. Since then it is said where the results are made final and the
   * places above already hold it; a tournament completed before keeps these
   * words: the champion with the committee's note ("won the play-off at the
   * 2nd extra hole"), the others second on the same figure.
   */
  const champ = input.confirmedChampion.trim();
  if (over && champ && overall[0] && overall[0].names.length > 1 && overall[0].names.includes(champ)) {
    const shared = overall[0];
    const rest = shared.names.filter((n) => n !== champ);
    // Each side of the play-off on their own full figure: they were level on the ranked one.
    const figureOf = (names: string[]) => {
      const f = names.map((n) => rows.find((r) => r.name === n)).map((r) => (r ? leadFigure(r, basis) : ""));
      return f.every((x) => x === f[0]) && f[0] ? f[0] : shared.figure;
    };
    // After a halved final they went on, or the committee settled it, and the app was told only who has the title.
    const halved = input.theFinal?.is === "halved";
    overall.splice(
      0,
      1,
      { place: "Winner", names: [champ], figure: halved ? "" : figureOf([champ]), how: note || (halved ? "named by the committee after a halved final" : "won the play-off") },
      { place: rest.length > 1 ? "Joint second" : "Second", names: rest, figure: halved ? "" : figureOf(rest), how: halved ? HALVED_THE_FINAL : "lost the play-off" },
    );
  }
  const groups: LeadGroup[] = overall.length ? [{ label: "Overall", lines: overall }] : [];
  if (!input.knockout && state.groups.length > 1) {
    // A handful of flights each have a podium; thirty pools of four have a winner each.
    const places = state.groups.length > 4 ? 1 : 3;
    for (const f of flightStandings(state)) {
      const ordered = f.rows.flatMap((r) => {
        const row = input.rowById.get(r.id);
        return row && r.rank > 0 ? [{ row, rank: r.rank }] : [];
      });
      // The tournament's own play-off settled the flight too where its winner beat somebody of his own flight in it.
      const overallFirst = firstOf("")?.ofAFinal ? undefined : firstOf("");
      const beaten = new Set((overallFirst?.playoff ? overallFirst.level : []).map((p) => p.id));
      const same = ordered.some((o) => o.rank === 1 && o.row.id === overallFirst?.playoff?.winner.id) && ordered.filter((o) => beaten.has(o.row.id)).length > 1;
      const lines = linesOf(ordered, false, places, firstOf(f.groupId) ?? (same ? overallFirst : undefined), input.finals.get(f.groupId) ?? null);
      if (lines.length) groups.push({ label: f.label, lines });
    }
  }
  return groups;
}

/* ------------------------------------------------------------------------ */
/*  The pictures                                                            */
/* ------------------------------------------------------------------------ */

export async function picturesFor(input: {
  state: EventState;
  board: LiveBoardView;
  rows: StandingRow[];
  sides: ReportSide[];
  totals: unknown;
  teamBasis: Basis3;
  basis: RankBasis;
  kind: ReportKind;
  over: boolean;
  completed: boolean;
  cardRounds: HighlightRound[];
  stages: ReturnType<typeof playingStages>;
  shared: ReturnType<typeof sharedRanks>;
  margins: Map<string, string>;
  movedRounds: MovementRound[];
  /** The signed-out copy: names drawn here (not whole ones) honour "don't show my name". */
  publicCopy: boolean;
}): Promise<{ hero: HeroGraphic | null; holeStrip: HoleStripGraphic | null }> {
  const { state, board, rows, basis, kind, stages } = input;
  const played = stages.filter((s) => state.roundsWithResults.has(s.id));
  const label = (id: string) => roundLabel(state.stages, id) || "Round";
  const short = (l: string) => {
    const m = /^Round (\d+)$/.exec(l.trim());
    return m ? `R${m[1]}` : l;
  };

  // The hole strip, over one round's cards: the second picture where it applies.
  const oneRoundStrip = (): HoleStripGraphic | null => {
    if (played.length !== 1 || (kind !== "stroke" && kind !== "stableford")) return null;
    const round = input.cardRounds.find((r) => r.stageId === played[0].id && r.strokePlay);
    return round ? holeStrip(round) : null;
  };

  let hero: HeroGraphic | null = null;

  if (kind === "knockout") {
    const main = board.draws[0]?.view;
    const champ = main?.champion;
    if (main && champ?.playerId) {
      hero = pathGraphic({
        champion: { id: champ.playerId, name: champ.name, seed: champ.seed },
        rounds: main.rounds,
        margin: (key) => marginWords(input.margins.get(key)),
        // Seeds mean something only where a qualifying round made them.
        seeded: !board.straightKnockout,
      });
    }
  } else if (kind === "team") {
    hero = await sideHero(input);
  } else if (kind === "league") {
    const columns = played.map((s) => short(label(s.id)));
    const lastMove = input.movedRounds[input.movedRounds.length - 1];
    const playedIn = (playerId: string, stageId: string) => {
      const cards = input.cardRounds.find((r) => r.stageId === stageId);
      if (cards?.cards.some((c) => c.playerId === playerId && c.strokes.some((s) => typeof s === "number" && s >= 1)))
        return true;
      return state.matches.some((m) => {
        if (m.stageId !== stageId || (m.playerAId !== playerId && m.playerBId !== playerId)) return false;
        if (m.forfeitedBy) return true;
        try {
          return (JSON.parse(m.holes) as unknown[]).length > 0;
        } catch {
          return false;
        }
      });
    };
    const weekRows: WeekRow[] = rows
      .filter((r) => holdsPosition(r))
      .map((r) => {
        const weeks = played.map((s) => playedIn(r.id, s.id));
        const moved = lastMove?.rows.find((m) => m.playerId === r.id);
        return {
          place: placeText(r, input.shared),
          name: r.name,
          points: basis.isStroke ? String(r.points) : r.pts,
          played: weeks.filter(Boolean).length,
          weeks,
          move: moved && !moved.isNew ? moved.change : 0,
        };
      });
    hero = weeksGraphic({
      rows: weekRows,
      columns,
      unit: basis.isStroke ? "Points" : "Match points",
      completed: input.over,
    });
  } else if (kind === "stableford") {
    hero = pointsGraphic(
      rows
        // A bar for the points the event is decided on: nobody who missed the cut into it has any.
        .filter((r) => holdsPosition(r) && !r.cutScore)
        .map((r) => ({
          place: placeText(r, input.shared),
          name: r.name,
          points: r.points,
        })),
      input.over,
    );
  } else if (kind === "stroke" && played.length >= 2) {
    const cut = rows.find((r) => r.missedCut)?.missedCut ?? "";
    hero = ladderGraphic({
      rounds: input.movedRounds,
      final: rows
        .filter((r) => holdsPosition(r))
        .map((r) => ({
          id: r.id,
          name: r.name,
          place: placeText(r, input.shared),
        })),
      shortLabel: short,
      completed: input.completed,
      cutAfterRound: cut,
    });
  } else if (kind === "stroke") {
    hero = oneRoundStrip();
  }

  const strip = hero?.kind === "holes" ? null : oneRoundStrip();
  return { hero, holeStrip: strip };
}

/** The winning side's card in the last team round played, as the board counted it. */
async function sideHero(input: Parameters<typeof picturesFor>[0]): Promise<HeroGraphic | null> {
  const { state, stages, sides } = input;
  const played = await playedStageIds(state);
  const teamRounds = stages.filter((s) => needsTeams(s.format) && played.has(s.id));
  const stage = teamRounds[teamRounds.length - 1];
  const winners = sides.filter((s) => s.place === 1);
  if (!stage || winners.length !== 1) return null;
  const card = state.strokeCourseFor(stage.id);
  const rows = await teamStandingsWithCards(
    state.event.id,
    stage.id,
    stage.format,
    card.pars,
    card.holeDifficulty,
    stage.scoringBasis ?? "net",
    stage.handicapAllowance,
    stage.allowanceWeights,
    stage.countBest,
  );
  const side = rows.find((r) => r.name === winners[0].name);
  if (!side) return null;
  const holes = holesPlayed(stage.holes);
  // First names on the card; on the public copy a withheld player is withheld here too
  // (`withholdNames` matches whole names, and a first name alone is not one).
  const names = new Map(
    state.players.map((p) => [p.id, input.publicCopy && p.publicNameWithheld ? NAME_WITHHELD : p.name.split(/\s+/)[0] || p.name]),
  );
  // On a gross four-ball, a hole where two partners made the counted score is both of theirs.
  const own = input.cardRounds.find((r) => r.stageId === stage.id)?.cards.filter((c) => side.memberIds.includes(c.playerId)) ?? [];
  const level =
    input.teamBasis === "gross" && own.length > 1
      ? side.holes.slice(0, holes).map((h, i) => h.gross !== null && own.filter((c) => c.strokes[i] === h.gross).length > 1)
      : undefined;
  return sideGraphic({
    side: side.members.length ? side.members.join(" & ") : side.name,
    round: teamRounds.length > 1 ? roundLabel(state.stages, stage.id) || "" : "",
    basis: input.teamBasis,
    shared: findFormat(stage.format).ball === "single",
    firstHole: firstHoleForRound(stage),
    pars: card.pars,
    holes: side.holes.slice(0, holes),
    names,
    level,
  });
}

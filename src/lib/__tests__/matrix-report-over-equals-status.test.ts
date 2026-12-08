import { describe, it, expect } from "vitest";
import { buildBracket, drawBrackets, firstRoundLosers, flightKind } from "@/lib/domain/bracket";
import { bracketDraws, drawnDraws } from "@/lib/domain/my-tie";
import { storedMatchIsOver } from "@/lib/domain/match";
import { leadPlaceWords } from "@/lib/domain/final-report";
import { tournamentStatus, drawFacts } from "@/lib/domain/tournament-status";
import { FAMILY_FIXTURES, launched } from "@/lib/domain/__tests__/tournament-facts-fixtures";
import { finishingPositions } from "@/lib/services/finish-order";
import type { BracketView } from "@/lib/domain/bracket";
import type { Player } from "@/lib/domain/types";
import { readSource } from "./source";

/**
 * THE REPORT SAYS A KNOCKOUT IS OVER ONLY WHEN THE EVENT STATUS DOES
 * (QA accuracy sweep 2, 8 Dec: gap FV3; defects FB3 and FB6).
 *
 * Two readers answer "is this knockout over": the status machine
 * (`tournamentStatus`: play over when EVERY draw with a tie in it has its Final
 * decided, and the play-off for third too when it is on) and the event report
 * (`event-report.ts`: `knockout && finishingPositions(state).length > 0`).
 * They must agree, because the report names a champion only when it is "over"
 * and the status chip is what the secretary reads beside it.
 *
 * EXPECTED VALUES ARE WORKED BY HAND from the meaning of a knockout (Rule 3.2:
 * every tie puts one player out, so a draw is decided when its Final is played).
 * A knockout of several draws is not over while ANY draw's Final is unplayed,
 * and a play-off for third that is switched on and not played leaves it open.
 *
 * The status side is asserted against the hand-worked value in the plain `it`s.
 * The report side is asserted against the same value; where the report says
 * "over" too early today the cell is `it.fails` ("FINDING FB3"). When the fix
 * lands those cells turn red on purpose: delete the `.fails`.
 *
 * `finishingPositions` is the real function; the report's expression is not
 * exported, so `reportOver` is held to `event-report.ts` by the source pin at
 * the foot of the file (it goes red if the line is reworded).
 */

const field = (n: number): Player[] =>
  Array.from({ length: n }, (_, i) => ({ id: `zz-p${i + 1}`, name: `Zz Player ${i + 1}`, handicap: i, seed: i + 1 }));

const winnersIn = (kind: string, winners: Record<string, string>) => Object.keys(winners).filter((k) => k.startsWith(`${kind}-`)).length;

/** Decide ties in order (top seed through), leaving `stopShort` ties undecided. */
function playOut(kind: Parameters<typeof buildBracket>[0], players: Player[], winners: Record<string, string>, fieldComplete = true, stopShort = 0): BracketView {
  const total = Math.max(0, players.length - 1);
  for (let guard = 0; guard < 200 && winnersIn(kind, winners) < total - stopShort; guard++) {
    const view = buildBracket(kind, players, winners, fieldComplete);
    const tie = view.rounds.flatMap((r) => r.matches).find((m) => m.a.playerId && m.b.playerId && !m.winnerId);
    if (!tie) break;
    winners[tie.key] = tie.a.playerId!;
  }
  return buildBracket(kind, players, winners, fieldComplete);
}

type Mode = "single" | "split" | "plate" | "flights";
type Draw = { label: string; view: BracketView };

/** The mode's draws, each played out except the ones named in `short` (one tie left undecided). */
function drawsFor(mode: Mode, short: number[]): Draw[] {
  const left = (i: number) => (short.includes(i) ? 1 : 0);
  const winners: Record<string, string> = {};
  if (mode === "single") {
    const players = field(8);
    return [{ label: "", view: playOut("winners", players, winners, true, left(0)) }];
  }
  if (mode === "split") {
    const d = drawBrackets(field(8), "split"); // Flight A and Flight B, four each
    return [
      { label: d.mainLabel, view: playOut("winners", d.main, winners, true, left(0)) },
      { label: d.secondLabel, view: playOut("consolation", d.second, winners, true, left(1)) },
    ];
  }
  if (mode === "plate") {
    const players = field(8);
    const main = playOut("winners", players, winners, true, left(0));
    const losers = firstRoundLosers(main, new Map(players.map((p) => [p.id, p])));
    return [
      { label: "Main draw", view: main },
      { label: "Plate", view: playOut("consolation", losers, winners, false, left(1)) },
    ];
  }
  // Three flights of eight, each its own knockout, top flight first.
  const all = field(24);
  return [0, 1, 2].map((i) => ({
    label: `Flight ${i + 1}`,
    view: playOut(flightKind(i), all.slice(i * 8, (i + 1) * 8), winners, true, left(i)),
  }));
}

type Third = "off" | "on-not-played" | "on-decided";

/** The knockout's state as `loadEventState` hands it to the report: the draws and the stored play-off for third (round 0). */
function stateOf(mode: Mode, draws: Draw[], third: Third) {
  const matches =
    third === "off"
      ? []
      : [
          {
            round: 0,
            playerAId: "zz-p2",
            playerBId: "zz-p3",
            // "[]" is the padded card `createThirdPlaceMatch` stores: arranged, not happened.
            holes: "[]",
            forfeitedBy: third === "on-decided" ? "zz-p3" : null,
          },
        ];
  return {
    isStroke: false,
    matches,
    strokeStandings: [],
    overall: [],
    brackets: {
      winners: draws[0].view,
      consolation: draws[1]?.view ?? draws[0].view,
      mainLabel: draws[0].label,
      secondLabel: mode === "split" || mode === "plate" ? draws[1].label : "",
      draws: mode === "flights" ? draws : undefined,
    },
  };
}

/** The report's "over" for a knockout that is not yet completed: the expression at event-report.ts (pinned below). */
const reportOver = (state: ReturnType<typeof stateOf>): boolean =>
  finishingPositions(state as never).length > 0; // completed = false, knockout = true, casual = false

/** The status machine's step, fed the same draws and the same play-off for third the service feeds it (`tournament-facts.ts`). */
function statusStep(mode: Mode, draws: Draw[], state: ReturnType<typeof stateOf>, third: Third): string {
  const playoff = state.matches[0];
  return tournamentStatus({
    ...launched(FAMILY_FIXTURES[mode === "flights" ? "flightedKnockout" : "knockout"]()),
    bracketMode: mode,
    knockout: {
      draws: bracketDraws(state.brackets as never).map((d) => drawFacts({ label: d.label, view: d.view })),
      thirdPlace: { on: third !== "off", decided: !!playoff && storedMatchIsOver(playoff) },
    },
  }).step;
}

interface Cell {
  name: string;
  mode: Mode;
  short: number[];
  third: Third;
  /** Worked by hand: over only when every draw's Final and any play-off for third is decided. */
  over: boolean;
  /** The report is known to say "over" while the event is not (FB3). */
  fb3?: true;
}

const CELLS: Cell[] = [
  // One draw.
  { name: "single, final played", mode: "single", short: [], third: "off", over: true },
  { name: "single, final not played", mode: "single", short: [0], third: "off", over: false },
  { name: "single, play-off for third on and played", mode: "single", short: [], third: "on-decided", over: true },
  { name: "single, play-off for third on, final played, third not played", mode: "single", short: [], third: "on-not-played", over: false, fb3: true },
  // Split: Flight A and Flight B.
  { name: "split, both finals played", mode: "split", short: [], third: "off", over: true },
  { name: "split, Flight A one tie short", mode: "split", short: [0], third: "off", over: false },
  { name: "split, Flight B one tie short", mode: "split", short: [1], third: "off", over: false, fb3: true },
  { name: "split, third on and played", mode: "split", short: [], third: "on-decided", over: true },
  { name: "split, third on, not played", mode: "split", short: [], third: "on-not-played", over: false, fb3: true },
  // Plate.
  { name: "plate, both finals played", mode: "plate", short: [], third: "off", over: true },
  { name: "plate, main draw one tie short", mode: "plate", short: [0], third: "off", over: false },
  { name: "plate, plate one tie short", mode: "plate", short: [1], third: "off", over: false, fb3: true },
  { name: "plate, third on and played", mode: "plate", short: [], third: "on-decided", over: true },
  { name: "plate, third on, not played", mode: "plate", short: [], third: "on-not-played", over: false, fb3: true },
  // Three flights.
  { name: "three flights, all three finals played", mode: "flights", short: [], third: "off", over: true },
  { name: "three flights, top flight one tie short", mode: "flights", short: [0], third: "off", over: false },
  { name: "three flights, top flight's final played, flight 2 one tie short, flight 3 played", mode: "flights", short: [1], third: "off", over: false, fb3: true },
  { name: "three flights, top flight's final played, flight 3 one tie short", mode: "flights", short: [2], third: "off", over: false, fb3: true },
  { name: "three flights, top flight played, flights 2 and 3 one tie short", mode: "flights", short: [1, 2], third: "off", over: false, fb3: true },
];

describe("the report's 'over' equals the status machine's 'play over', knockout by knockout", () => {
  it("CONTROL: the cells cover every mode, played and unplayed, with and without the play-off for third", () => {
    expect(new Set(CELLS.map((c) => c.mode))).toEqual(new Set(["single", "split", "plate", "flights"]));
    expect(CELLS.some((c) => c.over)).toBe(true);
    expect(CELLS.some((c) => !c.over)).toBe(true);
    expect(new Set(CELLS.map((c) => c.third)).size).toBe(3);
    // Flights really are three draws of eight, each with a Final of its own to play.
    const three = drawsFor("flights", []);
    expect(three.length).toBe(3);
    expect(new Set(three.map((d) => d.view.kind)).size).toBe(3);
    expect(three.every((d) => !!d.view.champion?.playerId)).toBe(true);
    // And a short draw really has no champion (otherwise a "short" cell would be a played one).
    expect(drawsFor("flights", [1])[1].view.champion?.playerId ?? null).toBeNull();
  });

  for (const c of CELLS) {
    const draws = drawsFor(c.mode, c.short);
    const state = stateOf(c.mode, draws, c.third);

    it(`status: ${c.name}: play is ${c.over ? "over" : "not over"}`, () => {
      expect(statusStep(c.mode, draws, state, c.third)).toBe(c.over ? "play-over" : "live");
    });

    const body = () => expect(reportOver(state), `${c.name}: the report's "over" against the event's`).toBe(c.over);
    if (c.fb3) {
      // FINDING FB3 (QA sweep 2, 8 Dec): the report calls the knockout over as soon as the top draw's Final is played.
      it.fails(`report: ${c.name}: FINDING FB3 (QA sweep 2, 8 Dec) the report says over while the event is not`, body);
    } else {
      it(`report: ${c.name}: the report is ${c.over ? "over" : "not over"}`, body);
    }
  }

  it("stroke CONTROL: a stroke event is never 'over' by finishing positions, and the machine agrees while a round is open", () => {
    const empty = { winners: buildBracket("winners", [], {}, true), consolation: buildBracket("consolation", [], {}, true) };
    const ranked = { player: { id: "zz-p1", name: "Zz Player 1" }, rank: 1, ranked: true };
    const state = { isStroke: true, matches: [], overall: [], strokeStandings: [ranked], brackets: empty };
    // Positions exist (the stroke table ranks somebody) ...
    expect(finishingPositions(state as never).length).toBe(1);
    // ... but the report's expression is `knockout && ...`, where `knockout` is "this event has draws"
    // (event-report.ts: `board.draws.length > 0`, draws that hold somebody). Derived from the state, not typed in as false.
    const knockout = drawnDraws(state.brackets as never).length > 0;
    expect(knockout).toBe(false);
    expect(knockout && finishingPositions(state as never).length > 0).toBe(false);
    // The same derivation says true for a played knockout, so the line above can fail: give this stroke
    // state a played draw's brackets and `knockout` is true, `over` follows the positions.
    const played = CELLS.find((c) => c.over)!;
    const playedState = stateOf(played.mode, drawsFor(played.mode, played.short), played.third);
    expect(drawnDraws(playedState.brackets as never).length > 0).toBe(true);
    // The machine: a launched stroke event with a round still open is live.
    expect(tournamentStatus(launched(FAMILY_FIXTURES.stroke())).step).toBe("live");
  });

  it("pins the mirror: event-report.ts still computes `over` as `completed || (knockout && finishingPositions(state).length > 0) || (casual && board.allIn)`", () => {
    const src = readSource("src/lib/services/event-report.ts");
    expect(src).toContain("const over = completed || (knockout && finishingPositions(state).length > 0) || (casual && board.allIn);");
  });
});

describe("the lead place in words", () => {
  // FINDING FB6 (QA sweep 2, 8 Dec): two players level at the top mid-round read "Joint leading".
  // A leader is a person; "leading" is the verb. The completed case ("Joint winners") is already right.
  it("two level at the top of a finished event are 'Joint winners'", () => {
    expect(leadPlaceWords(1, true, true)).toBe("Joint winners");
  });
  it("one leader mid-round is 'Leading'", () => {
    expect(leadPlaceWords(1, false, false)).toBe("Leading");
  });
  it.fails("FINDING FB6 (QA sweep 2, 8 Dec): two level at the top mid-round are 'Joint leaders'", () => {
    expect(leadPlaceWords(1, true, false)).toBe("Joint leaders");
  });
});

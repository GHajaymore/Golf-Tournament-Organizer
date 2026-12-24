import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  cupFinishingPositions,
  cupMatchState,
  cupResultNote,
  cupResultOf,
  cupTally,
  cupVerdict,
  settleCup,
  settledMatchState,
  settledMatchWasPlayed,
  yourMatchLine,
  NO_CUP_RESULT,
  type CupMatchInput,
  type CupSessionPlay,
  type CupSide,
} from "../domain/cup";
import type { HoleResult } from "../domain/types";
import { tournamentStatus } from "../domain/tournament-status";
import { facts, round } from "../domain/__tests__/tournament-facts-fixtures";
import { CupDecidedOn, CupScoreboard, cupVerdictLine } from "@/components/CupScoreboard";
import type { CupBoard } from "@/lib/services/cup";

/**
 * A CUP CUT SHORT (N-CUPFIN; the Golf Product Lead's rulings of 11 and 12 Dec 2026, confirmed as the Golf Pro's facts).
 *
 * By hand, before the code:
 *   the Rules decide a match (Rule 3.2a(3): a lead greater than the holes left; 3.2b: a concession), so a lead with holes
 *   left is no point to anybody, however big. They do not decide a cup: that is the Committee's, and "Make results final" is
 *   the Committee deciding. The points played settle it; the team ahead wins; level is the holder's, or shared.
 *
 * THE INDEPENDENT ROUTE (`byHalving`): real cups halve a match that cannot be played. Give each side half of every point not
 * played and compare the two totals. It shares nothing with `settleCup`, which never counts an unplayed point, and must name
 * the same winner every time.
 */
const card = (s: string): HoleResult[] => [...s.padEnd(18, "-")].map((c) => (c === "-" ? null : (c as HoleResult)));
const WON_BY_A: CupMatchInput = { holes: card("AAAAAAAAAA"), startHole: 1, conceded: null };
const WON_BY_B: CupMatchInput = { holes: card("BBBBBBBBBB"), startHole: 1, conceded: null };
const HALVED: CupMatchInput = { holes: card("H".repeat(18)), startHole: 1, conceded: null };
/** 8 up after 8, ten to play: a huge lead and no result. */
const STOPPED: CupMatchInput = { holes: card("AAAAAAAA"), startHole: 1, conceded: null };
const UNPLAYED: CupMatchInput = { holes: card(""), startHole: 1, conceded: null };
const of = (n: number, m: CupMatchInput) => Array.from({ length: n }, () => m);
const TEAMS = ["Oaks", "Pines"] as const;

function byHalving(a: number, b: number, notPlayed: number, holder: CupSide | null) {
  const fa = a + notPlayed / 2;
  const fb = b + notPlayed / 2;
  if (fa > fb) return { kind: "won", by: "A" };
  if (fb > fa) return { kind: "won", by: "B" };
  return holder ? { kind: "retained", by: holder } : { kind: "tied" };
}

const session = (name: string, matches: CupMatchInput[], announced = true): CupSessionPlay => ({
  name,
  announced,
  matches: matches.length,
  decided: matches.filter((m) => cupMatchState(m).status === "final").length,
});

/** Friday foursomes played to `a`-`b`; what is left of the cup is as `rest` says. */
function cut(input: {
  friday: CupMatchInput[];
  saturday?: { matches: CupMatchInput[]; announced: boolean };
  typed?: number;
  holder?: CupSide | null;
  outside?: Array<{ label: string; side: CupSide | null; points: number }>;
}) {
  const sat = input.saturday;
  const outside = input.outside ?? [];
  const tally = cupTally([...input.friday, ...(sat?.announced ? sat.matches : [])], outside);
  const sessions = [session("Friday foursomes", input.friday)];
  if (sat) sessions.push(session("Saturday singles", sat.matches, sat.announced));
  const totalKnown = sessions.every((s) => s.announced && s.matches > 0);
  const args = { tally, typedTarget: input.typed ?? 0, holder: input.holder ?? null, totalKnown };
  return {
    live: cupVerdict(tally, args.typedTarget, args.holder, totalKnown),
    settled: settleCup({ ...args, teams: TEAMS, sessions, unawarded: outside.filter((o) => o.side === null).map((o) => o.label) }),
  };
}

describe("matrix: a cup cut short is settled on the points played", () => {
  // 12½–7½, the same the other way, and 10–10: 20 Friday matches, and a Saturday that never happened in three ways.
  const FRIDAY = [
    { a: 12.5, b: 7.5, list: [...of(12, WON_BY_A), ...of(7, WON_BY_B), HALVED] },
    { a: 7.5, b: 12.5, list: [...of(7, WON_BY_A), ...of(12, WON_BY_B), HALVED] },
    { a: 10, b: 10, list: [...of(9, WON_BY_A), ...of(9, WON_BY_B), HALVED, HALVED] },
    { a: 10.5, b: 9.5, list: [...of(10, WON_BY_A), ...of(9, WON_BY_B), HALVED] },
  ];
  const SATURDAY = [
    { name: "never lined up", sat: { matches: [], announced: false }, out: 8 },
    { name: "lined up and never announced", sat: { matches: of(8, UNPLAYED), announced: false }, out: 8 },
    { name: "announced and never played", sat: { matches: of(8, UNPLAYED), announced: true }, out: 8 },
    { name: "every match stopped part-way, A 8 up", sat: { matches: of(8, STOPPED), announced: true }, out: 8 },
  ];
  let cells = 0;
  for (const f of FRIDAY) {
    for (const s of SATURDAY) {
      for (const typed of [0, 14.5]) {
        for (const holder of ["A", "B", null] as const) {
          cells += 1;
          it(`${f.a}–${f.b}, Saturday ${s.name}, ${typed ? `typed ${typed}` : "no typed target"}, holder ${holder ?? "none"}`, () => {
            const r = cut({ friday: f.list, saturday: s.sat, typed, holder });
            // Nobody has the cup while Saturday can still be played (28 points: 14½ wins, and neither team has it).
            expect(r.live.kind, "live").toBe("open");
            expect(r.settled.verdict).toEqual(byHalving(f.a, f.b, s.out, holder));
            expect([r.settled.tally.a, r.settled.tally.b]).toEqual([f.a, f.b]);
            // Nothing is left out: no "need", no point still to be decided, and no points-to-win that decided it.
            expect([r.settled.tally.total, r.settled.tally.inPlay, r.settled.tally.notStarted, r.settled.target]).toEqual([20, 0, 0, 0]);
            expect(r.settled.refuse).toBeNull();
            expect(r.settled.decidedOn).toBe("Saturday singles was not played. The cup was decided on the points played.");
          });
        }
      }
    }
  }
  it("CONTROL: the grid reached every cell", () => expect(cells).toBe(4 * 4 * 2 * 3));

  it("a conceded match counts in full, however little of it was played (Rule 3.2b)", () => {
    const conceded: CupMatchInput = { holes: card("AA"), startHole: 1, conceded: "A" };
    // 1–1 finished, then one conceded by A, who was 2 up: B's, 2–1. The last match stopped with A 8 up is nobody's.
    const r = cut({ friday: [WON_BY_A, WON_BY_B, conceded, STOPPED] });
    expect([r.settled.tally.a, r.settled.tally.b, r.settled.tally.total]).toEqual([1, 2, 3]);
    expect(r.settled.verdict).toEqual({ kind: "won", by: "B" });
  });

  it("the cup won before it was cut short keeps the points to win it was won at", () => {
    // 28 points: A reached 14½ on Friday; Saturday's four were never played.
    const r = cut({ friday: [...of(14, WON_BY_A), ...of(9, WON_BY_B), HALVED], saturday: { matches: of(4, UNPLAYED), announced: true } });
    expect(r.live).toEqual({ kind: "won", by: "A" });
    expect([r.settled.verdict, r.settled.target]).toEqual([{ kind: "won", by: "A" }, 14.5]);
  });

  it("every match played: nothing is asked, nothing is said, and the verdict is the live one", () => {
    for (const f of FRIDAY) {
      for (const holder of ["A", "B", null] as const) {
        const r = cut({ friday: f.list, holder });
        expect(r.settled.verdict).toEqual(r.live);
        expect([r.settled.ask, r.settled.decidedOn, r.settled.refuse, r.settled.target]).toEqual([null, "", null, 10.5]);
      }
    }
  });

  it("every match played, the typed points to win reached by nobody: the team ahead wins, and the box says why", () => {
    const r = cut({ friday: FRIDAY[0].list, typed: 14.5 });
    expect(r.settled.verdict).toEqual({ kind: "won", by: "A" });
    expect(r.settled.ask).toBe(
      "The 14½ points to win were not reached. Making results final settles the cup on the points played: Oaks 12½, Pines 7½. Oaks win the cup.",
    );
  });
});

describe("the words in the box and under the result", () => {
  const friday = [...of(12, WON_BY_A), ...of(7, WON_BY_B), HALVED];
  const level = [...of(9, WON_BY_A), ...of(9, WON_BY_B), HALVED, HALVED];
  const never = { matches: [] as CupMatchInput[], announced: false };

  it("won, kept and shared, as ruled", () => {
    expect(cut({ friday, saturday: never }).settled.ask).toBe(
      "Saturday singles was never played. Making results final settles the cup on the points played: Oaks 12½, Pines 7½. Oaks win the cup.",
    );
    expect(cut({ friday: level, saturday: never, holder: "A" }).settled.ask).toContain("Oaks 10, Pines 10. Oaks hold the cup and keep it.");
    expect(cut({ friday: level, saturday: never }).settled.ask).toContain("Oaks 10, Pines 10. The cup is shared.");
    expect(cut({ friday, saturday: never, typed: 14.5 }).settled.ask).toMatch(
      /Oaks win the cup\. The 14½ points to win no longer apply, because not every match was played\.$/,
    );
  });

  it("names what was not played: a session, a count in a session, both, and a point nobody was given", () => {
    expect(cut({ friday: [...friday, UNPLAYED, STOPPED] }).settled.ask).toMatch(/^2 matches in Friday foursomes were never played\. /);
    expect(cut({ friday: [...friday, STOPPED] }).settled.decidedOn).toBe(
      "1 match in Friday foursomes was not played. The cup was decided on the points played.",
    );
    expect(cut({ friday: [...friday, STOPPED], saturday: never }).settled.ask).toMatch(
      /^1 match in Friday foursomes and Saturday singles were never played\. /,
    );
    expect(cut({ friday, outside: [{ label: "Team net total", side: null, points: 1 }] }).settled.decidedOn).toBe(
      "Team net total was not awarded. The cup was decided on the points played.",
    );
  });

  it("no point played: refused, with no verdict and no line", () => {
    const r = cut({ friday: [STOPPED, UNPLAYED], saturday: never }).settled;
    expect([r.nothing, r.refuse, r.ask, r.decidedOn, r.verdict.kind]).toEqual([true, NO_CUP_RESULT, null, "", "open"]);
  });

  it("results in a session that was never announced do not count, and are never called 'not played'", () => {
    const unseen = { matches: of(3, WON_BY_B), announced: false };
    expect(cut({ friday, saturday: unseen }).settled.ask).toMatch(/^Saturday singles has results but was never announced, so they do not count\. /);
    const only = cut({ friday: [UNPLAYED], saturday: unseen }).settled;
    expect(only.refuse).toContain("Announce the lineup on Team cup");
  });
});

describe("every reader of a cup cut short", () => {
  const side = (id: string, name: string) => ({ id: `zz-${id}`, name, players: [{ id: `zz-${id}1`, name: `zz ${name} 1` }, { id: `zz-${id}2`, name: `zz ${name} 2` }] });
  const result = (friday: CupMatchInput[], holder: CupSide | null) => {
    const { settled } = cut({ friday, saturday: { matches: [], announced: false }, holder });
    return cupResultOf({ teams: [side("o", "Oaks"), side("p", "Pines")], tally: settled.tally, verdict: settled.verdict, holder, settlement: settled });
  };
  const level = [WON_BY_A, WON_BY_B];

  it("the season: won places the winners first and the others after them; kept or shared, everybody first", () => {
    expect(cupFinishingPositions(result([WON_BY_A, WON_BY_A, WON_BY_B], "B")).map((p) => p.rank)).toEqual([1, 1, 3, 3]);
    for (const holder of ["B", null] as const) {
      const r = result(level, holder);
      expect([r.outcome, r.champion]).toEqual(["halved", null]);
      expect(cupFinishingPositions(r).map((p) => p.rank)).toEqual([1, 1, 1, 1]);
    }
  });

  it("the report sheet's note says the result, then what was not played", () => {
    expect(cupResultNote(result([WON_BY_A, WON_BY_A, WON_BY_B], null))).toBe(
      "Oaks won the cup 2–1. A point a match won, half a point a match halved. Saturday singles was not played. The cup was decided on the points played.",
    );
    expect(cupResultNote(result(level, "B"))).toMatch(/^The cup was halved, 1–1\. Pines keep the cup as holders\. Saturday singles was not played\./);
  });

  it("no point played: 'not played', nobody placed", () => {
    const r = result([STOPPED], null);
    expect(r.outcome).toBe("not-played");
    expect(cupFinishingPositions(r)).toEqual([]);
    expect(cupResultNote(r)).toBe("No match was played, so the cup has no result.");
  });

  it("a match stopped part-way favours nobody, on the board and on the player's own card", () => {
    const stopped = settledMatchState(cupMatchState(STOPPED));
    expect(stopped).toEqual({ points: [0, 0], status: "not-played", label: "Not finished", leader: null });
    expect([yourMatchLine(stopped, "A"), yourMatchLine(stopped, "B")]).toEqual(["Not finished", "Not finished"]);
    expect(yourMatchLine(settledMatchState(cupMatchState(UNPLAYED)), "A")).toBe("Not played");
    expect(settledMatchState(cupMatchState(WON_BY_A))).toEqual(cupMatchState(WON_BY_A));
    expect([STOPPED, UNPLAYED, WON_BY_A].map((m) => settledMatchWasPlayed(settledMatchState(cupMatchState(m))))).toEqual([true, false, true]);
  });

  it("the board: the usual line, then what was not played; nothing 'to win', 'need', 'to be decided' or 'on the course'", () => {
    const { settled } = cut({ friday: [WON_BY_A, WON_BY_A, WON_BY_B, STOPPED], saturday: { matches: [], announced: false }, typed: 14.5 });
    const row = (id: string, m: CupMatchInput) => ({
      id, a: [`zz A${id}`], b: [`zz B${id}`], playerIds: [], aIds: [], bIds: [], aSideId: "", bSideId: "", sides: ["", ""] as const, conceded: null, cards: null,
      state: settledMatchState(cupMatchState(m)),
    });
    const base = { kind: "Singles", sideSize: 1, holes: 18, nine: "", basis: "net", keptBy: "holes" as const };
    const board: CupBoard = {
      teams: [{ id: "zz-o", name: "Oaks", captain: "" }, { id: "zz-p", name: "Pines", captain: "" }],
      sessions: [
        { ...base, id: "s1", name: "Friday foursomes", published: true, matches: [row("1", WON_BY_A), row("2", STOPPED)] },
        { ...base, id: "s2", name: "Saturday singles", published: false, matches: [] },
      ],
      outside: [{ id: "x", label: "Team net total", points: 1, side: null }],
      tally: settled.tally,
      target: settled.target,
      verdict: settled.verdict,
      keeps: null,
      settled: true,
      settlement: settled,
      unplaced: [],
    };
    expect(cupVerdictLine(board)).toBe("Oaks win the cup.");
    const html = renderToStaticMarkup(createElement(CupScoreboard, { board }));
    expect(html).toContain("1 match in Friday foursomes and Saturday singles were not played. The cup was decided on the points played.");
    expect(html).toContain("Not finished");
    expect(html).toContain("Not awarded");
    for (const never of ["to win", "need", "To be decided", "on the course", "not announced yet", "UP thru"]) expect(html, never).not.toContain(never);
    // Reopened, the board is the live one again and the line goes.
    expect(renderToStaticMarkup(createElement(CupDecidedOn, { board: { ...board, settled: false } }))).toBe("");
    const none = settleCup({ tally: cupTally([STOPPED]), typedTarget: 0, holder: null, totalKnown: true, teams: TEAMS, sessions: [session("Singles", [STOPPED])], unawarded: [] });
    expect(cupVerdictLine({ ...board, tally: none.tally, verdict: none.verdict, settlement: none })).toBe("Not played.");
  });
});

describe("Make results final on a cup", () => {
  const live = (over: Parameters<typeof facts>[0]) =>
    tournamentStatus(
      facts({
        status: "live",
        cup: { flights: 2, unplaced: 0 },
        rounds: [
          round({ id: "s1", position: 0, type: "Team Session", hasResult: true }),
          round({ id: "s2", position: 1, type: "Team Session" }),
        ],
        cupDecided: false,
        ...over,
      }),
    );
  const ask = "Session 2 was never played. Making results final settles the cup on the points played: Oaks 2, Pines 1. Oaks win the cup.";

  it("asks in the cup's words, once, and not in the rounds' words too", () => {
    const st = live({ cupSettles: { ask, refuse: null } });
    expect([st.refusals.complete, st.asks.complete]).toEqual([null, ask]);
    // CONTROL: with no answer from the cup (its two teams are missing) the rounds' own question stands.
    expect(live({ cupSettles: null }).asks.complete).toMatch(/^Round 2 has no scores\./);
  });
  it("asks even when the committee had closed every session first", () => {
    const rounds = [0, 1].map((i) => round({ id: `s${i}`, position: i, type: "Team Session", hasResult: i === 0, closed: true }));
    expect(live({ rounds, cupSettles: { ask, refuse: null } }).asks.complete).toBe(ask);
  });
  it("refuses with no point played, unless another round of the event was played", () => {
    const refuse = { ask: null, refuse: NO_CUP_RESULT };
    expect(live({ cupSettles: refuse }).refusals.complete).toBe(NO_CUP_RESULT);
    const medal = [
      round({ id: "s1", position: 0, type: "Team Session", hasResult: true }),
      round({ id: "m", position: 1, hasResult: true }),
      round({ id: "m2", position: 2 }),
    ];
    const mixed = live({ rounds: medal, cupSettles: refuse });
    expect([mixed.refusals.complete, mixed.asks.complete]).toEqual([null, expect.stringMatching(/^Round 3 has no scores\./)]);
    // And a round of another kind not played is still asked about, beside the cup's own sentence.
    expect(live({ rounds: medal, cupSettles: { ask, refuse: null } }).asks.complete).toMatch(/^Round 3 has no scores\..*Oaks win the cup\.$/);
  });
  it("nothing to say: every match played completes as before", () => {
    const st = live({ cupSettles: { ask: null, refuse: null }, cupDecided: true });
    expect([st.refusals.complete, st.asks.complete]).toEqual([null, null]);
  });
});

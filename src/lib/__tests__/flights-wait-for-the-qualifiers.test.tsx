import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FLIGHT_DIVISION_WAITS, drawsSeeded, flightDivisionWaits } from "@/lib/domain/draw-seeding";
import { planFlights, planWithPlayerAdded, type FlightEntrant } from "@/lib/domain/bracket-flights";
import { buildBracket } from "@/lib/domain/bracket";
import { didNotQualifyWords, inNoFlightWords } from "@/lib/domain/flight-panel-words";
import { bracketFlightsPropsOf } from "@/lib/services/bracket-flights-props";
import { BracketFlights } from "@/components/BracketFlights";
import type { EventState } from "@/lib/services/tournament";
import { readSource } from "./source";

/**
 * A KNOCKOUT AFTER QUALIFYING IS DIVIDED INTO FLIGHTS ONLY ONCE THE QUALIFIERS ARE KNOWN (B150-G8), AND A FLIGHT DIVIDED BY
 * HANDICAP, BY THE CLUB'S FLIGHTS OR BY QUALIFYING IS SEEDED FROM THE MOMENT IT IS DIVIDED (B150-G7). The Golf Pro, 5 Dec 2026
 * (ruling-b150-g7-g8-5dec.md); Committee Procedures 5A(2), 5A(3) and 5G(1).
 *
 * The fault: the panel offered every criterion while qualifying was still being played, and the live list was stored as the
 * draw. A player who then failed to qualify stayed in a flight and was drawn; the panel called him "left the field" (walkover)
 * and a real qualifier "entered since". Worked BY HAND below by the Rules' route (decide who qualified from the cards, THEN
 * divide those players), not the code's (the live list, then the plan).
 *
 * The field of twelve, top 8 qualify. Indexes and net totals are the ruling's; there are no ties.
 */
const INDEX: Record<string, number> = { P1: 3.2, P2: 6.5, P3: 8.1, P4: 10.4, P5: 12.7, P6: 1.8, P7: 14.9, P8: 4.0, P9: 9.0, P10: 17.3, P11: 25.0, P12: 21.6 };
const NET: Record<string, number> = { P3: 70, P2: 71, P7: 72, P5: 73, P1: 74, P4: 75, P10: 76, P12: 77, P6: 78, P8: 79, P9: 80, P11: 81 };
/** By hand: the 8 lowest nets. P6, the lowest index in the field, is 9th on 78 and is NOT among them. */
const QUALIFIERS = ["P3", "P2", "P7", "P5", "P1", "P4", "P10", "P12"];

const entrant = (id: string): FlightEntrant => ({ id, name: id, handicapIndex: INDEX[id] });
const QUALIFIED_STAGES = [
  { id: "q", type: "Stroke Play Round" },
  { id: "ko", type: "Bracket Stage" },
];
const text = (html: string) => html.replace(/<!--[^>]*-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("G8: whether the field may be divided yet (flightDivisionWaits, the one rule)", () => {
  it("a knockout after qualifying waits until the qualifying is over; a straight knockout never waits", () => {
    expect(flightDivisionWaits({ straight: false, qualifyingSettled: false })).toBe(FLIGHT_DIVISION_WAITS);
    expect(flightDivisionWaits({ straight: false, qualifyingSettled: true })).toBe("");
    expect(flightDivisionWaits({ straight: true, qualifyingSettled: false })).toBe("");
    expect(flightDivisionWaits({ straight: true, qualifyingSettled: true })).toBe("");
  });

  it("the sentence is the ruling's house voice, word for word", () => {
    expect(FLIGHT_DIVISION_WAITS).toBe(
      "Qualifying is still being played, so nobody knows yet who is in the draw. You can divide the field once every qualifying round is finished.",
    );
  });

  it("Step 2 by hand: the 8 qualifiers divided by handicap into [4, 4]; P6, P8, P9, P11 are in no flight", () => {
    // Who qualified, from the cards: the 8 lowest nets.
    const byNet = Object.keys(NET).sort((a, b) => NET[a] - NET[b]);
    expect(byNet.slice(0, 8)).toEqual(QUALIFIERS);
    const res = planFlights(QUALIFIERS.map(entrant), "handicap", [4, 4]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.plan.brackets.map((b) => b.playerIds)).toEqual([
      ["P1", "P2", "P3", "P4"],
      ["P5", "P7", "P10", "P12"],
    ]);
    const placed = res.plan.brackets.flatMap((b) => b.playerIds);
    for (const out of ["P6", "P8", "P9", "P11"]) expect(placed).not.toContain(out);
  });
});

describe("G8: the panel asks the rule (bracketFlightsPropsOf, the one reader for the Bracket and Tee times & draw)", () => {
  /** A fake EventState: only what the panel reads. */
  const stateOf = (o: { qualifyingSettled: boolean; liveQualifiers: string[]; plan?: { ids: string[]; criterion: string }; status?: Record<string, string> }) => {
    const ids = Object.keys(INDEX);
    const players = ids.map((id) => ({ id, name: id, handicap: INDEX[id], handicapSource: "manual", handicapType: "18", groupId: null, status: o.status?.[id] ?? "confirmed" }));
    const qualifiers = o.liveQualifiers.map((id) => ({ id, name: id }));
    const flights = o.plan
      ? {
          plan: { criterion: o.plan.criterion, brackets: [{ name: "Championship", playerIds: o.plan.ids, size: 8, byes: 8 - o.plan.ids.length, rounds: 3 }] },
          unplaced: o.liveQualifiers.filter((id) => !o.plan!.ids.includes(id)).map((id) => ({ id, name: id })),
          departedIds: o.plan.ids.filter((id) => !o.liveQualifiers.includes(id)),
        }
      : null;
    return { stages: QUALIFIED_STAGES, qualifyingSettled: o.qualifyingSettled, players, qualifiers, groups: [], flights, event: { status: "in_progress" } } as unknown as EventState;
  };
  const admin = { isAdmin: true, drawLock: null };

  it("Step 1: five cards in, the round open: the reason, and no way and no shape to divide by", () => {
    const props = bracketFlightsPropsOf(stateOf({ qualifyingSettled: false, liveQualifiers: ["P3", "P2", "P6", "P8", "P11"] }), admin);
    expect(props.waits).toBe(FLIGHT_DIVISION_WAITS);
    expect(props.criteria).toEqual([]);
    expect(props.shapes).toEqual([]);
    const html = text(renderToStaticMarkup(<BracketFlights {...props} />));
    expect(html).toContain(FLIGHT_DIVISION_WAITS);
    expect(html).not.toContain("By handicap");
    expect(html).not.toContain("Divide the field of");
    expect(html).not.toMatch(/<button/);
    expect(renderToStaticMarkup(<BracketFlights {...props} />)).not.toMatch(/<button/);
  });

  it("CONTROL: qualifying over, the same panel offers the ways and the field of 8", () => {
    const props = bracketFlightsPropsOf(stateOf({ qualifyingSettled: true, liveQualifiers: QUALIFIERS }), admin);
    expect(props.waits).toBe("");
    expect(props.criteria.map((c) => c.key)).toContain("handicap");
    expect(props.shapes.length).toBeGreaterThan(0);
    const html = text(renderToStaticMarkup(<BracketFlights {...props} />));
    expect(html).toContain("Divide the field of 8");
    expect(html).toContain("By handicap");
    expect(html).not.toContain(FLIGHT_DIVISION_WAITS);
  });

  it("Step 3 (a plan stored before G8): the non-qualifiers are said to have not qualified, never walkover; the qualifiers in no flight QUALIFIED", () => {
    const props = bracketFlightsPropsOf(
      stateOf({ qualifyingSettled: true, liveQualifiers: QUALIFIERS, plan: { ids: ["P6", "P8", "P2", "P3", "P11"], criterion: "handicap" } }),
      admin,
    );
    expect(props.notQualified).toEqual(["P6", "P8", "P11"]);
    expect(props.departed).toEqual([]);
    const html = text(renderToStaticMarkup(<BracketFlights {...props} />));
    expect(html).toContain("P6, P8, P11 did not qualify and are still in a flight. Press Start again and divide the field of qualifiers.");
    expect(html).toContain("6 players qualified and are in no flight — put them in one below.");
    expect(html).not.toContain("walkover");
    expect(html).not.toContain("entered since");
  });

  it("CONTROL: a withdrawn player in a flight keeps the walkover sentence", () => {
    const props = bracketFlightsPropsOf(
      stateOf({ qualifyingSettled: true, liveQualifiers: QUALIFIERS.filter((id) => id !== "P4"), plan: { ids: QUALIFIERS, criterion: "handicap" }, status: { P4: "withdrawn" } }),
      admin,
    );
    expect(props.departed).toEqual(["P4"]);
    expect(props.notQualified).toEqual([]);
    expect(text(renderToStaticMarkup(<BracketFlights {...props} />))).toContain("P4 has left the field since the draw and stays in it: the opponent goes through by walkover.");
  });
});

describe("G8 (e): the words for a stored division that no longer matches the field", () => {
  it("did not qualify: open, then fixed; one and several", () => {
    expect(didNotQualifyWords([], true)).toBe("");
    expect(didNotQualifyWords(["P6"], true)).toBe("P6 did not qualify and is still in a flight. Press Start again and divide the field of qualifiers.");
    expect(didNotQualifyWords(["P6", "P8"], false)).toBe("P6, P8 did not qualify and are in the draw.");
  });
  it("in no flight: qualified after a qualifying round; entered since in a straight knockout (as before)", () => {
    expect(inNoFlightWords(["P7"], true, true)).toBe("P7 qualified and is in no flight — put them in one below.");
    expect(inNoFlightWords(["P7", "P5"], true, false)).toBe("2 players qualified and are in no flight.");
    expect(inNoFlightWords(["P13"], false, true)).toBe("P13 has entered since the field was divided and is in no flight — put them in one below.");
    expect(inNoFlightWords([], true, true)).toBe("");
  });
});

describe("G7: a flight divided by handicap, the club's flights or qualifying is seeded from the moment it is divided", () => {
  const draws = [{ view: { kind: "flight0" as const } }, { view: { kind: "flight1" as const } }];

  it("seeded with NO qualifying result in, for every criterion but random (the CONTROL)", () => {
    for (const criterion of ["handicap", "flights", "qualifying"]) {
      expect(drawsSeeded({ stages: QUALIFIED_STAGES, roundsWithResults: new Set(), mode: "flights", criterion, draws })).toEqual([true, true]);
    }
    expect(drawsSeeded({ stages: QUALIFIED_STAGES, roundsWithResults: new Set(), mode: "flights", criterion: "random", draws })).toEqual([false, false]);
  });

  it("invariant: one qualifying card in changes nothing", () => {
    const before = drawsSeeded({ stages: QUALIFIED_STAGES, roundsWithResults: new Set(), mode: "flights", criterion: "handicap", draws });
    const after = drawsSeeded({ stages: QUALIFIED_STAGES, roundsWithResults: new Set(["q"]), mode: "flights", criterion: "handicap", draws });
    expect(after).toEqual(before);
  });

  it("other modes are unchanged: a qualified single draw with nothing played is the entry order for now", () => {
    expect(drawsSeeded({ stages: QUALIFIED_STAGES, roundsWithResults: new Set(), mode: "single", criterion: null, draws: [{ view: { kind: "winners" } }] })).toEqual([false]);
  });

  it("by hand (5G(1): lowest index plays highest): each flight's seeds are 1 to n in its own order", () => {
    const res = planFlights(QUALIFIERS.map(entrant), "handicap", [4, 4]);
    if (!res.ok) throw new Error(res.error);
    const seedsOf = (ids: string[]) => {
      const view = buildBracket("flight0", ids.map((id, i) => ({ id, name: id, handicap: INDEX[id], seed: i + 1 })), {});
      return view.rounds[0].matches.map((m) => [`${m.a.name} ${m.a.seed}`, `${m.b.name} ${m.b.seed}`].sort().join(" v "));
    };
    // Championship: P1 v P4, P2 v P3; P3 led qualifying on 70 and reads 3, not 1.
    expect(seedsOf(res.plan.brackets[0].playerIds).sort()).toEqual(["P1 1 v P4 4", "P2 2 v P3 3"]);
    // First flight: P5 v P12, P7 v P10; P12 reads 4 and P5 reads 1 (never 5 or 8).
    expect(seedsOf(res.plan.brackets[1].playerIds).sort()).toEqual(["P10 3 v P7 2", "P12 4 v P5 1"]);
  });

  it("by hand, uneven: a late P13 put in at the foot of the First flight; three byes to P5, P7, P10; P12 4 v P13 5", () => {
    const res = planFlights(QUALIFIERS.map(entrant), "handicap", [4, 4]);
    if (!res.ok) throw new Error(res.error);
    const added = planWithPlayerAdded(res.plan, "P13", 1);
    if (!added.ok) throw new Error(added.error);
    const ids = added.plan.brackets[1].playerIds;
    expect(ids).toEqual(["P5", "P7", "P10", "P12", "P13"]);
    const view = buildBracket("flight1", ids.map((id, i) => ({ id, name: id, handicap: INDEX[id] ?? 24.0, seed: i + 1 })), {});
    const played = view.rounds[0].matches.filter((m) => m.a.playerId && m.b.playerId);
    expect(played.map((m) => [`${m.a.name} ${m.a.seed}`, `${m.b.name} ${m.b.seed}`].sort().join(" v "))).toEqual(["P12 4 v P13 5"]);
    const byes = view.rounds[0].matches.filter((m) => !m.a.playerId || !m.b.playerId).map((m) => (m.a.playerId ? `${m.a.name} ${m.a.seed}` : `${m.b.name} ${m.b.seed}`));
    expect(byes.sort()).toEqual(["P10 3", "P5 1", "P7 2"]);
  });

  it("a flight never shows the qualifying-place map: BracketView hands no seeds over in flights", () => {
    expect(readSource("src/components/boards/BracketView.tsx")).toMatch(/seeds=\{mode === "flights" \? undefined : view\.seeds\}/);
  });
});

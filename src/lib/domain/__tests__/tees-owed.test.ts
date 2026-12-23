import { describe, it, expect } from "vitest";
import { onlySetAt, teesBlankWords, teesOwedFact } from "../launch-check";
import { teesRefusal } from "../phase-gate";
import { roundTeesView } from "../round-tees-view";
import { tournamentStatus, type TournamentFacts } from "../tournament-status";
import { FAMILIES, FAMILY_FIXTURES, facts, launched, round } from "./tournament-facts-fixtures";

/**
 * AN EVENT IS NOT PUBLISHED ON TEES NOBODY CHOSE (RD-39; the Golf Pro's GP-2 and ruling H16.6). Each case is worked from
 * the rulings, with invented courses: Blue is first by position on every card that has a choice, so a rule that took the
 * first rated set would answer Blue and owe nothing.
 */
const set = (id: string, courseId: string, position: number, over: Partial<{ name: string; gender: string; courseRating: number; slopeRating: number }> = {}) => ({
  id,
  courseId,
  name: id,
  gender: "men",
  courseRating: 71,
  slopeRating: 128,
  par: 72,
  position,
  ...over,
});
const BLUE = set("blue", "home", 0, { name: "Blue", courseRating: 73.5, slopeRating: 135 });
const WHITE = set("white", "home", 1, { name: "White" });
const RED = set("red", "home", 2, { name: "Red", gender: "women", courseRating: 70.2, slopeRating: 121 });
const AWAY = [set("yellow", "away", 0, { name: "Yellow" }), set("black", "away", 1, { name: "Black" })];
const HOME = [BLUE, WHITE, RED];

const man = (over: Partial<{ teeId: string | null; flightTeeId: string | null }> = {}) => ({ teeId: null, flightTeeId: null, gender: "M", ...over });
const woman = () => ({ teeId: null, flightTeeId: null, gender: "F" });

type Input = Parameters<typeof teesOwedFact>[0];
const r1 = { id: "r1", label: "Round 1", format: "Stroke Play", scoringBasis: "net", netGame: false, courseId: null, teeId: null, settled: false };
const r2 = { ...r1, id: "r2", label: "Round 2" };
const owed = (over: Partial<Input> = {}) =>
  teesOwedFact({ teePolicy: "own", keepsNoSet: false, eventTeeId: null, eventCourseId: "home", typedCard: false, open: false, eventShut: false, rounds: [r1], field: [man(), man()], sets: HOME, ...over });
const onEvent = (...rounds: { id: string; label: string }[]) => ({ rounds: rounds.map(({ id, label }) => ({ id, label })), on: "event" });
const onRound = (...rounds: { id: string; label: string }[]) => ({ rounds: rounds.map(({ id, label }) => ({ id, label })), on: "round" });

describe("who owes tees", () => {
  it("a net round on a card with a choice, and nothing chosen: owed, on Event details", () => {
    expect(owed()).toEqual(onEvent(r1));
    expect(owed({ eventTeeId: "white" })).toBeNull();
    expect(owed({ rounds: [{ ...r1, teeId: "white" }] })).toBeNull();
  });

  it("every basis that uses a handicap asks; a gross round and a committee's own format never do", () => {
    for (const scoringBasis of ["net", "both"]) expect(owed({ rounds: [{ ...r1, scoringBasis }] }), scoringBasis).not.toBeNull();
    expect(owed({ rounds: [{ ...r1, format: "Stableford" }] })).not.toBeNull();
    expect(owed({ rounds: [{ ...r1, scoringBasis: "gross" }] })).toBeNull();
    expect(owed({ rounds: [{ ...r1, format: "Other (scored by hand)" }] })).toBeNull();
    // One net round among gross ones is the one named.
    expect(owed({ rounds: [{ ...r1, scoringBasis: "gross" }, r2] })).toEqual(onEvent(r2));
  });

  it("a gross round with a net side game uses a handicap, so it asks; its gross neighbour does not (GP-2)", () => {
    const gross = { ...r1, scoringBasis: "gross" };
    expect(owed({ rounds: [{ ...gross, netGame: true }] })).toEqual(onEvent(r1));
    expect(owed({ rounds: [{ ...gross, netGame: false }] })).toBeNull();
    expect(owed({ rounds: [gross, { ...r2, scoringBasis: "gross", netGame: true }] })).toEqual(onEvent(r2));
    // Answered, played or scored by hand, it is let through as a net round is.
    expect(owed({ rounds: [{ ...gross, netGame: true }], eventTeeId: "white" })).toBeNull();
    expect(owed({ rounds: [{ ...gross, netGame: true, settled: true }] })).toBeNull();
    expect(owed({ rounds: [{ ...gross, netGame: true, format: "Other (scored by hand)" }] })).toBeNull();
  });

  it("nowhere to choose at never blocks: no course, the players' own courses, no tees, none rated (H16.6)", () => {
    expect(owed({ eventCourseId: null })).toBeNull();
    expect(owed({ open: true })).toBeNull();
    expect(owed({ sets: [] })).toBeNull();
    expect(owed({ sets: HOME.map((t) => ({ ...t, courseRating: 0, slopeRating: 0 })) })).toBeNull();
    // A Slope with no Course Rating gives no Course Handicap either.
    expect(owed({ sets: HOME.map((t) => ({ ...t, courseRating: 0 })) })).toBeNull();
  });

  it("a card typed onto a tournament of two courses: nobody said whose tees, so they are owed (19 Dec 2026)", () => {
    const typed = { eventCourseId: null, typedCard: true, sets: [...HOME, ...AWAY] };
    expect(owed(typed)).toEqual(onEvent(r1));
    // Any set chosen is the answer, and says which course's sets are the round's.
    expect(owed({ ...typed, eventTeeId: "white" })).toBeNull();
    expect(owed({ ...typed, eventTeeId: "yellow" })).toBeNull();
    // A round that names its course is asked of that course alone.
    expect(owed({ ...typed, rounds: [{ ...r1, courseId: "away" }], eventTeeId: "white" })).not.toBeNull();
    // One course's sets are still that course's question, and no rated set anywhere stays nobody's (H16.6).
    expect(owed({ ...typed, sets: [WHITE] })).toBeNull();
    expect(owed({ ...typed, sets: [...HOME, ...AWAY].map((t) => ({ ...t, courseRating: 0 })) })).toBeNull();
    expect(owed({ ...typed, rounds: [{ ...r1, scoringBasis: "gross" }] })).toBeNull();
  });

  it("one set on the card is the answer, beside a women's set and unrated ones too", () => {
    expect(owed({ sets: [WHITE] })).toBeNull();
    expect(owed({ sets: [WHITE, RED] })).toBeNull();
    expect(owed({ sets: [{ ...BLUE, slopeRating: 0 }, WHITE, RED], field: [man(), woman()] })).toBeNull();
    // Under one set for everyone too: there is one to name.
    expect(owed({ sets: [WHITE, RED], teePolicy: "one", field: [man(), woman()] })).toBeNull();
  });

  it("with the women's set first on the card the men's one set is still what they are given (H13-13), so nothing is asked", () => {
    const redFirst = [{ ...RED, position: 0 }, { ...WHITE, position: 1 }];
    expect(onlySetAt("home", redFirst)).toBe("white");
    expect(owed({ sets: redFirst })).toBeNull();
    expect(owed({ sets: redFirst, eventTeeId: "white" })).toBeNull();
  });

  it("a card rated only for women, Red first: Red is what everybody is given, so nothing is asked; two rated for women are a choice", () => {
    // White is on the card but unrated, so it prices nobody; the course still prices off its women's set, never the bare index.
    const womenOnly = [{ ...RED, position: 0 }, { ...WHITE, position: 1, courseRating: 0, slopeRating: 0 }];
    expect(onlySetAt("home", womenOnly)).toBe("red");
    expect(owed({ sets: womenOnly })).toBeNull();
    expect(owed({ sets: womenOnly, field: [man(), woman()] })).toBeNull();
    // A second rated women's set is a choice nobody made: asked.
    const rose = set("rose", "home", 2, { name: "Rose", gender: "women", courseRating: 68.9, slopeRating: 117 });
    expect(onlySetAt("home", [...womenOnly, rose])).toBeNull();
    expect(owed({ sets: [...womenOnly, rose] })).toEqual(onEvent(r1));
  });

  it("flight tees and a player's own resolve their players, where the event's policy lets them", () => {
    expect(owed({ teePolicy: "flight", field: [man({ flightTeeId: "blue" }), man({ flightTeeId: "white" })] })).toBeNull();
    expect(owed({ teePolicy: "flight", field: [man({ flightTeeId: "blue" }), man()] })).toEqual(onEvent(r1));
    expect(owed({ field: [man({ teeId: "blue" }), man({ flightTeeId: "white" })] })).toBeNull();
    expect(owed({ field: [man({ teeId: "blue" }), man()] })).toEqual(onEvent(r1));
    // A player's own does not count by flight, and neither counts under one set for everyone.
    expect(owed({ teePolicy: "flight", field: [man({ teeId: "blue" })] })).toEqual(onEvent(r1));
    expect(owed({ teePolicy: "one", field: [man({ teeId: "blue", flightTeeId: "white" })] })).toEqual(onEvent(r1));
  });

  it("a woman plays the women's set on the card; under one set for everyone it is not read", () => {
    expect(owed({ field: [woman(), woman()] })).toBeNull();
    expect(owed({ field: [woman(), man()] })).toEqual(onEvent(r1));
    expect(owed({ teePolicy: "one", field: [woman()] })).toEqual(onEvent(r1));
  });

  it("a set at another course is no answer here: the round's own tees are asked for", () => {
    const away = { ...r2, courseId: "away" };
    const sets = [...HOME, ...AWAY];
    expect(owed({ sets, eventTeeId: "white", rounds: [r1, away] })).toEqual(onRound(away));
    expect(owed({ sets, eventTeeId: "white", rounds: [r1, { ...away, teeId: "black" }] })).toBeNull();
    // The round's own set is on the course it has since left: not an answer either.
    expect(owed({ sets, eventTeeId: "white", rounds: [r1, { ...away, teeId: "blue" }] })).toEqual(onRound(away));
    // A player's own set at home says nothing about what he plays away.
    expect(owed({ sets, rounds: [r1, away], field: [man({ teeId: "blue" })] })).toEqual(onEvent(away));
    // Nothing chosen anywhere: the event's first, for both.
    expect(owed({ sets, rounds: [r1, away] })).toEqual(onEvent(r1, away));
  });

  it("a round already played keeps its tees and is not asked; the next is, on itself once the event's are shut", () => {
    expect(owed({ rounds: [{ ...r1, settled: true }] })).toBeNull();
    expect(owed({ rounds: [{ ...r1, settled: true }, r2], eventShut: true })).toEqual(onRound(r2));
  });

  it("with nobody entered it is said from the start, except where the flights bring their own", () => {
    expect(owed({ field: [] })).toEqual(onEvent(r1));
    expect(owed({ field: [], teePolicy: "one" })).toEqual(onEvent(r1));
    expect(owed({ field: [], teePolicy: "flight" })).toBeNull();
    expect(owed({ field: [], eventTeeId: "white" })).toBeNull();
  });
});

describe("the press says what is missing, and the way to choose it", () => {
  const EVENT = { rounds: [{ id: "r1", label: "Round 1" }], on: "event" } as const;
  const ROUND = { rounds: [{ id: "r2", label: "Round 2" }], on: "round" } as const;
  const setUp = FAMILIES.filter((f) => f !== "casual");

  it.each(setUp)("%s: refused with the ruled words, and the way out is Event details", (family) => {
    const ready = FAMILY_FIXTURES[family]();
    expect(tournamentStatus(ready).refusals.launch, "the fixture is not ready to publish").toBeNull();
    const st = tournamentStatus({ ...ready, teesOwed: EVENT });
    expect(st.refusals.launch).toBe("Choose the tees first. Handicaps are worked from the tees played.");
    expect(st.nextAction).toMatchObject({ kind: "launch", enabled: false, disabledBecause: st.refusals.launch, wayOut: { says: "Choose tees on Event details", href: "/event#default-tee" } });
    expect(st.setup.steps.find((s) => s.key === "event")).toMatchObject({ done: false, holds: true, optional: false, missing: "Choose the tees it is played from." });
  });

  it("a round's own: the way out opens that round, and Event details is not blamed", () => {
    const f = facts({ rounds: [round({ id: "r1", position: 0 }), round({ id: "r2", position: 1 })], teesOwed: ROUND });
    const st = tournamentStatus(f);
    expect(st.refusals.launch).toBe("Choose the tees for Round 2 first. Handicaps are worked from the tees played.");
    expect(st.nextAction?.wayOut).toEqual({ says: "Choose Round 2’s tees on Rounds & formats", href: "/stages?round=r2" });
    expect(st.setup.steps.find((s) => s.key === "event")).toMatchObject({ done: true, holds: false });
    expect(st.setup.steps.find((s) => s.key === "stages")).toMatchObject({ done: false, holds: true, missing: "Round 2 has no tees chosen." });
  });

  it("an earlier refusal keeps its own words and its own way out", () => {
    const st = tournamentStatus(facts({ confirmed: 0, teesOwed: EVENT }));
    expect(st.refusals.launch).toMatch(/^Nobody is entered yet/);
    expect(st.nextAction?.wayOut?.href).toBe("/registration");
    // Event details still says what it owes, and holds nothing yet.
    expect(st.setup.steps.find((s) => s.key === "event")).toMatchObject({ holds: false, missing: "Choose the tees it is played from." });
  });

  it("an event already published keeps playing: nothing holds, and scores are taken", () => {
    const live = (over: Partial<TournamentFacts>) => tournamentStatus(launched(facts(over)));
    const st = live({ teesOwed: EVENT });
    expect(st.step).toBe("live");
    expect(st.refusals.play).toBeNull();
    expect(st.setup.steps.some((s) => s.holds)).toBe(false);
    expect(st.nextAction).toEqual(live({ teesOwed: null }).nextAction);
  });

  it("nothing owed says nothing", () => {
    expect(teesRefusal(null)).toBeNull();
    expect(teesRefusal({ rounds: [], on: "event" })).toBeNull();
  });
});

describe("what the tees boxes say when nothing is named", () => {
  it("Event details: 'Not chosen yet', or the one set the card offers", () => {
    expect(teesBlankWords(HOME)).toBe("Not chosen yet");
    expect(teesBlankWords([])).toBe("Not chosen yet");
    expect(teesBlankWords([WHITE, RED])).toBe("White (the only set on the card)");
    expect(teesBlankWords([WHITE, AWAY[0]])).toBe("The only set at each course");
    expect(teesBlankWords([WHITE, ...AWAY])).toBe("Not chosen yet");
  });

  const view = (over: Partial<Parameters<typeof roundTeesView>[0]> = {}) =>
    roundTeesView({
      round: { type: "Stroke Play Round", scoringBasis: "net", courseId: "away", teeId: null },
      event: { courseId: "home", teeId: "white" },
      sets: [...HOME, ...AWAY],
      owed: false,
      ...over,
    });

  it("Rounds & formats: a round at another course asks for its own, with that course's sets and no others", () => {
    expect(view()).toEqual({
      teeId: "",
      blank: "Not chosen yet",
      options: [{ id: "yellow", name: "Yellow — 71.0 / 128" }, { id: "black", name: "Black — 71.0 / 128" }],
      courseId: "away",
    });
    // At the event's own course the event's set is the answer, so nothing is asked; a round that holds its own keeps its box,
    // where the blank is the event's set and the save leaves the course the event's.
    const home = { type: "Bracket Stage", scoringBasis: "net", courseId: null, teeId: null };
    expect(view({ round: home })).toBeNull();
    expect(view({ round: { ...home, teeId: "blue" } })).toMatchObject({ teeId: "blue", blank: "Same as the event (White)", courseId: null });
    // A set at a course the round has left is not shown as its answer.
    expect(view({ round: { type: "Team Session", scoringBasis: "net", courseId: "away", teeId: "blue" } })?.teeId).toBe("");
  });

  it("asks nothing where the event's tees are the round's, at one course, unless publishing waits for it", () => {
    const home = { type: "Stroke Play Round", scoringBasis: "net", courseId: null, teeId: null };
    expect(view({ round: home, sets: HOME })).toBeNull();
    expect(view({ round: home, sets: HOME, event: { courseId: "home", teeId: null }, owed: true })).toMatchObject({ blank: "Not chosen yet", courseId: null });
    expect(view({ round: { ...home, courseId: "away" }, sets: [...HOME, AWAY[0]] })).toBeNull();
    // White for the men and Red for the women: White is the only set the round could name, so there is nothing to ask.
    const oneEach = [set("w2", "away", 0, { name: "White" }), set("r2", "away", 1, { name: "Red", gender: "women" })];
    expect(view({ round: { ...home, courseId: "away" }, sets: [...HOME, ...oneEach] })).toBeNull();
    // An event that names no course of its own: the save names the round's, or the set would be dropped.
    expect(view({ round: home, sets: HOME, event: { courseId: null, teeId: null }, owed: true })?.courseId).toBe("home");
  });

  it("a gross round has a box only while publishing waits for it, or while it holds a set of its own", () => {
    const gross = { type: "Stroke Play Round", scoringBasis: "gross", courseId: "away", teeId: null };
    expect(view({ round: gross })).toBeNull();
    // A net side game on it: the round the refusal names must be able to answer.
    expect(view({ round: gross, owed: true })).toMatchObject({ teeId: "", blank: "Not chosen yet", courseId: "away" });
    expect(view({ round: { ...gross, teeId: "black" } })?.teeId).toBe("black");
  });
});

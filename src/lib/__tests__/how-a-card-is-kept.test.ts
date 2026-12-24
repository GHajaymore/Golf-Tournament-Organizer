import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
const { howACasualRoundIsKept, howItIsKept, roundsWithNoCard } = await import("@/lib/services/card-kept");
const { roundsToPlayOn } = await import("@/lib/services/tournament-read");
type Read = Parameters<typeof howItIsKept>[0];
type Round = Read["rounds"][number];

/**
 * HOW A TOURNAMENT'S RESULTS ARE KEPT WHEN A COURSE'S CARD IS CORRECTED, state by state (20 Dec 2026).
 *
 * The course corrected is "links" in every row, and the other is "home". What a round reads is its own course, then the tournament's,
 * then the card typed on the tournament, then its only course, each only where it holds a WHOLE card: eighteen pars and a stroke index
 * row. A row of noughts is one, and an empty one is not. A round that gives strokes and was read off a row of noughts gave none: there is
 * no card of it to keep (golf ruling, 24 Dec 2026). A gross round read the pars alone, and keeps them.
 */
const PARS = JSON.stringify(new Array(18).fill(4));
const WHOLE = { pars: PARS, strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)) };
const NO_INDEX_GIVEN = { pars: PARS, strokeIndex: JSON.stringify(new Array(18).fill(0)) };
const NONE = { pars: "", strokeIndex: "" };
const TYPED = { customPars: JSON.stringify(new Array(18).fill(5)), customStrokeIndex: WHOLE.strokeIndex };

const round = (over: Partial<Round> = {}): Round => ({
  id: "r1", name: "Round 1", listed: "Round 1", knockout: false, closed: false, playing: true, courseId: null, teeId: null, scored: true, scoredOffItsCard: true, readsACard: true, givesStrokes: true, matches: [], ...over,
});
const toPlay = (over: Partial<Round> = {}) => round({ id: "r2", scored: false, scoredOffItsCard: false, ...over });
const tournament = (links: { pars: string; strokeIndex: string }, said: Partial<Read["said"]>, rounds: Round[], over: Partial<Read> = {}): Read => ({
  id: "e", name: "zz medal", organizationId: "o", createdAt: new Date(0), published: true, completed: false, publishedWithoutAnIndex: false, archived: false, casual: false, open: false,
  said: { courseId: "links", course: "", customPars: "", customStrokeIndex: "", venues: ["links"], ...said },
  defaultTeeId: null, defaultTeeKept: false, rounds, sets: [],
  cards: new Map([["links", { id: "links", name: "zz links", ...links }], ["home", { id: "home", name: "zz home", ...WHOLE }]]),
  ...over,
});
const kept = (t: Read, away = false, games: [string, string[]][] = []) => howItIsKept(t, "links", away, new Map(games));
const COPY = { how: "copy", card: WHOLE };
const GROSS_SINGLES = round({ readsACard: false, givesStrokes: false });
const GROSS_MEDAL = round({ givesStrokes: false });
const PARS_KEPT = { how: "copy", card: NO_INDEX_GIVEN };
const NO_INDEX = { how: "cannot", why: "no-index" };

describe("a tournament of the club's", () => {
  const rows: [string, Read, unknown][] = [
    ["scored on the course's card: it is copied", tournament(WHOLE, {}, [round()]), COPY],
    ["with a typed card it does not use beside it: the course's is copied", tournament(WHOLE, TYPED, [round()]), COPY],
    ["scored on its only course, named nowhere else", tournament(WHOLE, { courseId: null }, [round()]), COPY],
    ["a gross medal on a row of noughts for the stroke index keeps the pars it was scored on", tournament(NO_INDEX_GIVEN, {}, [GROSS_MEDAL]), PARS_KEPT],
    ["a round that gives strokes, on the same row", tournament(NO_INDEX_GIVEN, {}, [round()]), NO_INDEX],
    ["one of each, on the same row", tournament(NO_INDEX_GIVEN, {}, [GROSS_MEDAL, round({ id: "r2" })]), NO_INDEX],
    ["the round that gives strokes has no score in it", tournament(NO_INDEX_GIVEN, {}, [GROSS_MEDAL, toPlay()]), PARS_KEPT],
    ["on the same row, the tournament completed: it published nothing off that card", tournament(NO_INDEX_GIVEN, {}, [round()], { completed: true }), NO_INDEX],
    ["on the same row, the tournament archived", tournament(NO_INDEX_GIVEN, {}, [round()], { archived: true }), NO_INDEX],
    ["on the same row, completed before the day: what it published is kept", tournament(NO_INDEX_GIVEN, {}, [round()], { completed: true, publishedWithoutAnIndex: true }), PARS_KEPT],
    ["the course has no card and it plays a typed one: that stays", tournament(NONE, TYPED, [round()]), { how: "typed" }],
    ["no card anywhere", tournament(NONE, {}, [round()]), { how: "cannot", why: "no-card" }],
    ["a typed card with no stroke index is none", tournament(NONE, { customPars: TYPED.customPars }, [round()]), { how: "cannot", why: "no-card" }],
    ["gross match play with no card needs none", tournament(NONE, {}, [GROSS_SINGLES]), { how: "nothing" }],
    ["gross match play on the course's card keeps it", tournament(WHOLE, {}, [GROSS_SINGLES]), COPY],
    ["only a tie decided on the Bracket", tournament(WHOLE, {}, [round({ scoredOffItsCard: false, knockout: true })]), { how: "nothing" }],
  ];
  it.each(rows)("%s", (_, t, want) => expect(kept(t)).toEqual(want));

  it("a round or a match played there away from its own course cannot be, whatever card it has", () => {
    expect(kept(tournament(WHOLE, { courseId: "home", venues: ["home", "links"] }, [round({ courseId: "links" })]), true)).toEqual({ how: "cannot", why: "away" });
  });

  it("a game worked off the card needs one, in the round that holds it and no other", () => {
    const t = tournament(NONE, {}, [GROSS_SINGLES]);
    expect(roundsWithNoCard(t)).toEqual(["r1"]);
    expect(kept(t, false, [["r1", ["Birdie pot"]]])).toEqual({ how: "cannot", why: "no-card" });
    expect(kept(t, false, [["r2", ["Birdie pot"]]])).toEqual({ how: "nothing" });
    expect(roundsWithNoCard(tournament(WHOLE, {}, [GROSS_SINGLES])), "one with a card is not asked about its games").toEqual([]);
  });
});

describe("a casual round", () => {
  const casual = (links: typeof WHOLE, said: Partial<Read["said"]>, rounds: Round[]) =>
    howACasualRoundIsKept(tournament(links, { courseId: null, ...said }, rounds, { casual: true, organizationId: "somebody's own" }), "links");
  const away = { id: "m", courseId: "links", scored: true };

  it.each([
    ["scored there by the round's own course", casual(WHOLE, { courseId: "home", venues: ["home", "links"] }, [round({ courseId: "links" })]), COPY],
    ["by its only course", casual(WHOLE, {}, [round()]), COPY],
    ["a birdie pot on a card with no stroke index given", casual(NO_INDEX_GIVEN, {}, [round({ courseId: "links", readsACard: false })]), { how: "copy", card: NO_INDEX_GIVEN }],
    ["on a typed card, the course having none", casual(NONE, TYPED, [round({ courseId: "links" })]), { how: "typed" }],
    ["scored with no card", casual(NONE, {}, [round({ courseId: "links" })]), { how: "nothing" }],
    ["nobody has scored in it", casual(WHOLE, {}, [toPlay({ courseId: "links" })]), { how: "nothing" }],
    ["scored at another course of its own", casual(WHOLE, { courseId: "home", venues: ["home", "links"] }, [round()]), { how: "nothing" }],
    ["its match names the course, and nothing is read off the round's typed card", casual(WHOLE, TYPED, [round({ scoredOffItsCard: false, matches: [away] })]), { how: "nothing" }],
  ])("%s", (_, got, want) => expect(got).toEqual(want));
});

describe("the rounds still to play, given the course by name", () => {
  const given = (t: Read) => roundsToPlayOn(t, "links");
  it.each([
    ["read off the course's card", tournament(WHOLE, {}, [round(), toPlay()]), ["r2"]],
    ["read off the card typed for this course", tournament(NONE, TYPED, [round(), toPlay()]), ["r2"]],
    ["read off a card typed for another", tournament(NONE, { ...TYPED, courseId: "home", venues: ["home", "links"] }, [round(), toPlay()], { cards: new Map([["links", { id: "links", name: "zz links", ...NONE }], ["home", { id: "home", name: "zz home", ...NONE }]]) }), []],
    ["a tie in it decided, on the Bracket or with strokes", tournament(NONE, TYPED, [round(), toPlay({ knockout: true, scored: true })]), []],
    ["finished with nothing in it", tournament(WHOLE, {}, [round(), toPlay({ closed: true })]), []],
    ["at a course of its own", tournament(WHOLE, { venues: ["links", "home"] }, [round(), toPlay({ courseId: "home" })]), []],
    ["where players choose", tournament(WHOLE, {}, [round(), toPlay()], { open: true }), []],
    ["of a completed tournament", tournament(WHOLE, {}, [round(), toPlay()], { completed: true }), []],
    ["of an archived one", tournament(WHOLE, {}, [round(), toPlay()], { archived: true }), []],
  ])("%s", (_, t, want) => expect(given(t)).toEqual(want));
});

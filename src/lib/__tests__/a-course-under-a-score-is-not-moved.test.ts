import { describe, expect, it, vi } from "vitest";
import {
  flightHasOneSet,
  justScored,
  matchesPlayedOff,
  playersMatchClosedRound,
  roundsCourseClosedRound,
  roundsPlayedOff,
  THIS_MATCH,
  typedCardOnAnother,
  typedCardOnFinished,
} from "@/lib/domain/course-after-scores-words";
import { courseHandicapMap, type TeeRating } from "@/lib/domain/handicap";

vi.mock("@/lib/db", () => ({ prisma: {} }));
const { closedRoundGivenACard, flightTeeRefusal, matchCourseRefusal } = await import("@/lib/services/course-after-scores");
const { roundsToPlayOn } = await import("@/lib/services/tournament-read");
type TournamentRead = import("@/lib/services/tournament-read").TournamentRead;
type StoredCard = import("@/lib/services/tournament-read").StoredCard;

/**
 * A COURSE UNDER A SCORE IS NOT MOVED: the second golf ruling of 20 Dec 2026, where no database is needed. Which round a course, a card
 * or a flight's tees would change is asked of a tournament written out here, and the sentences are the ruling's, whole. The doors
 * themselves are pressed on real rows in `the-other-doors-that-give-a-scored-round-a-course` and `what-the-course-doors-leave-alone`.
 */
const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const INDEX = [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14];
const whole = (id: string): StoredCard => ({ id, name: `zz ${id} links`, pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(INDEX) });
const bare: StoredCard = { id: "bare", name: "zz bare links", pars: "", strokeIndex: "" };
const typedFor: StoredCard = { ...bare, pars: JSON.stringify(PARS), strokeIndex: JSON.stringify([...INDEX].reverse()) };
const cards = (...all: StoredCard[]) => new Map(all.map((c) => [c.id, c] as const));

type Round = TournamentRead["rounds"][number];
const round = (n: number, more: Partial<Round> = {}): Round => ({
  id: `r${n}`, name: `Round ${n}`, listed: `Round ${n}`, knockout: false, closed: false, playing: true, courseId: null, teeId: null, scored: false, scoredOffItsCard: false, readsACard: true, matches: [], ...more,
});
const NO_COURSE: TournamentRead["said"] = { courseId: null, course: "", customPars: "", customStrokeIndex: "", venues: [] };
const TYPED_ON_IT: TournamentRead["said"] = { ...NO_COURSE, course: "zz typed links", customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(INDEX) };
const tournament = (more: Partial<TournamentRead> = {}): TournamentRead => ({
  id: "t1", name: "zz Weekend", organizationId: "club", createdAt: new Date(Date.UTC(2031, 4, 1)), published: true, completed: false, archived: false,
  casual: false, open: false, said: NO_COURSE, defaultTeeId: null, rounds: [round(1)], cards: new Map(), sets: [], ...more,
});

describe("the words of the second ruling", () => {
  it("a set of tees in use: one round, several, a casual round, one match and several", () => {
    const rest = "Nothing was removed. You can rename the tees instead.";
    expect(roundsPlayedOff(1, { round: "Round 1", tournament: "zz Spring Medal" }, "Red")).toBe(`Round 1 of zz Spring Medal was played off Red, and its scores are worked out from this set. ${rest}`);
    expect(roundsPlayedOff(3, { round: "Round 1", tournament: "zz Spring Medal" }, "Red")).toBe(`3 rounds were played off Red, and their scores are worked out from this set. ${rest}`);
    expect(roundsPlayedOff(1, null, "Red")).toBe(`A casual round was played off Red, and its scores are worked out from this set. ${rest}`);
    expect(matchesPlayedOff(1, "zz Spring Medal", "Red")).toBe(`A match in zz Spring Medal was played off Red, and its result is worked out from this set. ${rest}`);
    expect(matchesPlayedOff(2, "zz Spring Medal", "Red")).toBe(`2 matches were played off Red, and their results are worked out from this set. ${rest}`);
  });

  it("a flight's set at a second course says where its tees are chosen there: one round, several, or none yet", () => {
    const has = { set: "Blue", course: "zz first links" };
    const asked = { set: "White", course: "zz second links" };
    const opening = "zz championship plays off Blue at zz first links, and a flight can have one set of tees. White at zz second links was not saved, and nothing has changed.";
    expect(flightHasOneSet("zz championship", has, asked, [])).toBe(opening);
    expect(flightHasOneSet("zz championship", has, asked, ["Round 2"])).toBe(`${opening} At zz second links the flight plays off the tees chosen for Round 2 on Score entry.`);
    expect(flightHasOneSet("zz championship", has, asked, ["Round 2", "Round 3"])).toBe(`${opening} At zz second links the flight plays off the tees chosen for each round there on Score entry.`);
  });

  it("scores that landed meanwhile: the last sentence is said only where the press held something else, and never where there was no course", () => {
    const at = { round: "Round 1", course: "zz first links", knockout: false, published: true };
    const last = " Put the course back as it was to save your other changes.";
    for (const assistant of [false, true]) {
      expect(justScored(at, assistant, false)).not.toContain("Put the course back");
      expect(justScored(at, assistant, true)).toBe(justScored(at, assistant, false) + last);
    }
    expect(justScored({ ...at, course: null }, false, true)).not.toContain("Put the course back");
  });

  it("a card typed over a scored round sends an Organizer to the courses, and everybody else to an Organizer", () => {
    expect(typedCardOnAnother("Round 1", "zz bare links", true)).toBe(
      "Round 1 was scored on another card at zz bare links, so the card you typed was not saved. Nothing has changed. Add its card in Event details → Courses instead.",
    );
    expect(typedCardOnAnother("Round 1", "zz bare links", false)).toMatch(/Nothing has changed\. Ask an Organizer to add its card in Event details → Courses\.$/);
    expect(typedCardOnFinished("Round 2 of zz Autumn", "zz bare links", true)).toBe(
      "Round 2 of zz Autumn is finished and was scored at zz bare links with no card, so the card you typed was not saved. Nothing has changed. Add its card in Event details → Courses instead.",
    );
  });
});

describe("a closed round scored with no course is given no card (closedRoundGivenACard)", () => {
  const closed = round(2, { closed: true, scored: true });
  const given = (venues: string[], rounds: Round[], more: Partial<TournamentRead> = {}) => closedRoundGivenACard(tournament({ rounds, ...more }), venues, [whole("first"), whole("second"), bare]);

  it("the only course answers for it: refused, and the first such round is named", () => {
    expect(given(["first"], [round(1), closed, round(3, { closed: true, scored: true })])).toBe("Round 2");
  });

  it.each<[string, string[], Round[], Partial<TournamentRead>]>([
    ["two courses, which answer for no round", ["first", "second"], [closed], {}],
    ["no course", [], [closed], {}],
    ["a course with no card", ["bare"], [closed], {}],
    ["a round that is open", ["first"], [round(2, { scored: true })], {}],
    ["a closed round nobody scored in", ["first"], [round(2, { closed: true })], {}],
    ["a round read off the tournament's typed card", ["first"], [closed], { said: TYPED_ON_IT }],
  ])("not asked about: %s", (_, venues, rounds, more) => {
    expect(given(venues, rounds, more)).toBeNull();
  });
});

describe("the rounds still to play are the ones given the corrected card (roundsToPlayOn)", () => {
  const own = { said: { ...NO_COURSE, courseId: "first", venues: ["first"] }, cards: cards(whole("first"), whole("second")) };

  it("every round still to play that names no course, and no other", () => {
    const rounds = [
      round(1, { scored: true }), round(2), round(3, { closed: true }), round(4, { courseId: "first" }), round(5, { playing: false }), round(6),
    ];
    expect(roundsToPlayOn(tournament({ ...own, rounds }), "first")).toEqual(["r2", "r6"]);
  });

  it.each<[string, Partial<TournamentRead>]>([
    ["where players choose the course", { open: true }],
    ["once the tournament is completed", { completed: true }],
    ["in a lapsed club's archive", { archived: true }],
    ["read off another course", { said: { ...NO_COURSE, courseId: "second", venues: ["first", "second"] } }],
  ])("none %s", (_, more) => {
    expect(roundsToPlayOn(tournament({ ...own, ...more }), "first")).toEqual([]);
  });
});

describe("a match is given a course (matchCourseRefusal)", () => {
  const PRESSED = "m1";
  const theirs = { id: "m2", courseId: "bare", scored: true };
  const asks = (own: TournamentRead, who: "organizer" | "assistant" | "player", others: TournamentRead[] | null = []) =>
    matchCourseRefusal(own, typedFor, PRESSED, who, others === null ? null : [own, ...others]);
  /** The course is on both lists, with only its name. */
  const atBare = { said: { ...TYPED_ON_IT, venues: ["bare", "first"] }, cards: cards(bare, whole("first")) };
  const untyped = { ...atBare, said: { ...NO_COURSE, venues: ["bare", "first"] } };
  const another = (more: Partial<TournamentRead> = {}) => tournament({ id: "t2", name: "zz Autumn", ...atBare, rounds: [round(1, { courseId: "bare", scored: true })], ...more });
  const own = tournament({ ...untyped, rounds: [round(1, { matches: [{ id: PRESSED, courseId: null, scored: false }] })] });

  it("its own tournament is named by its round, and the way out fits who is pressing", () => {
    const scoredHere = tournament({ ...atBare, rounds: [round(1), round(2, { courseId: "bare", scored: true })] });
    expect(asks(scoredHere, "organizer")).toBe(typedCardOnAnother("Round 2", bare.name, true));
    expect(asks(scoredHere, "assistant")).toBe(typedCardOnAnother("Round 2", bare.name, false));
    expect(asks(scoredHere, "player")).toBe(typedCardOnAnother("Round 2", bare.name, false));
  });

  it("another tournament of the club's is named with its round, and a member's own round is never named", () => {
    expect(asks(own, "organizer", [another()])).toBe(typedCardOnAnother("Round 1 of zz Autumn", bare.name, true));
    expect(asks(own, "organizer", [another({ casual: true })])).toBe(typedCardOnAnother("A casual round", bare.name, true));
    expect(asks(own, "organizer", [another({ organizationId: "a member's" })])).toBe(typedCardOnAnother("A casual round", bare.name, true));
  });

  it("a finished round that was scored there with no card is kept, whether it is closed or its tournament is completed; an open one takes the card", () => {
    const says = typedCardOnFinished("Round 1 of zz Autumn", bare.name, true);
    const scored = round(1, { courseId: "bare", scored: true });
    expect(asks(own, "organizer", [another({ ...untyped, rounds: [{ ...scored, closed: true }] })])).toBe(says);
    expect(asks(own, "organizer", [another({ ...untyped, completed: true, rounds: [scored] })])).toBe(says);
    expect(asks(own, "organizer", [another({ ...untyped, rounds: [scored] })])).toBeNull();
  });

  it("another match of a closed round was scored there: refused for that round, in the words for who is pressing", () => {
    const closed = tournament({ ...untyped, rounds: [round(1), round(2, { closed: true, matches: [theirs] })] });
    expect(asks(closed, "organizer")).toBe(roundsCourseClosedRound(THIS_MATCH, "Round 2"));
    expect(asks(closed, "player")).toBe(playersMatchClosedRound("Round 2"));
  });

  it("the match being pressed is what the card is typed for, so its own score does not stop it", () => {
    const mine = (id: string) => tournament({ ...atBare, rounds: [round(1, { matches: [{ ...theirs, id }] })] });
    expect(asks(mine(PRESSED), "player")).toBeNull();
    expect(asks(mine("m2"), "player")).toBe(typedCardOnAnother("Round 1", bare.name, false));
  });

  it("no card is typed: scores at the course are not asked about", () => {
    expect(asks(tournament({ ...atBare, rounds: [round(1, { courseId: "bare", scored: true })] }), "organizer", null)).toBeNull();
  });
});

describe("a flight's set of tees (flightTeeRefusal)", () => {
  const at = (courseId: string, name = "Blue") => ({ name, courseId, course: `zz ${courseId} links` });
  const two = (rounds: Round[]) => tournament({ said: { ...NO_COURSE, venues: ["first", "second"] }, cards: cards(whole("first"), whole("second")), rounds });
  const asks = (rounds: Round[], asked = at("second")) => flightTeeRefusal(two(rounds), "zz championship", at("first"), asked);

  it("a round is played at the first course: refused, and every round at the second is counted", () => {
    const says = (there: string[]) => flightHasOneSet("zz championship", { set: "Blue", course: "zz first links" }, { set: "Blue", course: "zz second links" }, there);
    const first = round(1, { courseId: "first" });
    expect(asks([first])).toBe(says([]));
    expect(asks([first, round(2, { courseId: "second" })])).toBe(says(["Round 2"]));
    expect(asks([first, round(2, { courseId: "second" }), round(3, { courseId: "second" })])).toBe(says(["Round 2", "Round 3"]));
  });

  it("another set at the same course is not a move, and neither is one where no round is played at the first", () => {
    expect(asks([round(1, { courseId: "first" })], at("first", "Red"))).toBeNull();
    expect(asks([round(1, { courseId: "second" })])).toBeNull();
    expect(asks([round(1, { courseId: "first", playing: false }), round(2, { courseId: "second" })])).toBeNull();
  });
});

describe("which set of tees a Course Handicap was worked from", () => {
  it("is the one the resolver used for each player, and none where nothing is rated", () => {
    const set = (gender: string): TeeRating & { courseId: string; gender: string } => ({ courseRating: 70, slopeRating: 120, par: 71, courseId: "first", gender });
    const sets = new Map([["white", set("any")], ["red", set("women")]]);
    const players = [{ id: "he", handicap: 10, flightTeeId: null }, { id: "she", handicap: 10, gender: "female", flightTeeId: null }];
    const worked = courseHandicapMap(players, sets, "white", 18, "player");
    expect([worked.tee("he"), worked.tee("she"), worked.tee("nobody")]).toEqual(["white", "red", null]);
    expect(courseHandicapMap(players, new Map(), null, 18, "player").tee("he")).toBeNull();
  });
});

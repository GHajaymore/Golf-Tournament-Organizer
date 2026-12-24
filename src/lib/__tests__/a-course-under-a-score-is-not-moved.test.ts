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
  type CardCorrector,
} from "@/lib/domain/course-after-scores-words";
import { courseHandicapMap, type TeeRating } from "@/lib/domain/handicap";

vi.mock("@/lib/db", () => ({ prisma: {} }));
const { closedRoundsGivenACard, flightTeeRefusal, matchCourseRefusal, whatTheCardWouldChange } = await import("@/lib/services/course-after-scores");
const { roundsToPlayOn } = await import("@/lib/services/tournament-read");
type TournamentRead = import("@/lib/services/tournament-read").TournamentRead;
type StoredCard = import("@/lib/services/tournament-read").StoredCard;
/** The database a question is asked on. Reading it at all fails the test: only a closed gross round has its side games read. */
type Db = Parameters<typeof matchCourseRefusal>[0];
const NOTHING_READ = {} as unknown as Db;
/** The games played off those rounds' cards, as `gamesOffTheCard` reads them: a $10 birdie pot in "r2" with `pot`, and no net skins. */
const gamesIn = (pot: boolean) =>
  ({
    stage: { findMany: async () => [{ id: "r2", holes: 18, teeSheet: "" }] },
    player: { findMany: async () => [{ id: "p1", status: "confirmed" }, { id: "p2", status: "confirmed" }] },
    sideGame: {
      findMany: async ({ where }: { where: { kind: string } }) =>
        pot && where.kind === "birdies" ? [{ stageId: "r2", groupKey: "", entryMode: "opt-out", entrants: [] }] : [],
    },
    skinsPot: { findMany: async () => [] },
  }) as unknown as Db;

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
  id: `r${n}`, name: `Round ${n}`, listed: `Round ${n}`, knockout: false, closed: false, playing: true, courseId: null, teeId: null, scored: false, scoredOffItsCard: false, readsACard: true, givesStrokes: true, matches: [], ...more,
});
const NO_COURSE: TournamentRead["said"] = { courseId: null, course: "", customPars: "", customStrokeIndex: "", venues: [] };
const TYPED_ON_IT: TournamentRead["said"] = { ...NO_COURSE, course: "zz typed links", customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(INDEX) };
const tournament = (more: Partial<TournamentRead> = {}): TournamentRead => ({
  id: "t1", name: "zz Weekend", organizationId: "club", createdAt: new Date(Date.UTC(2031, 4, 1)), published: true, completed: false, publishedWithoutAnIndex: false, archived: false,
  casual: false, open: false, said: NO_COURSE, defaultTeeId: null, defaultTeeKept: false, rounds: [round(1)], cards: new Map(), sets: [], ...more,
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
    expect(flightHasOneSet("zz championship", has, asked, [])).toBe(`${opening} Once a round is at zz second links, choose its tees for the whole round, on Score entry.`);
    for (const there of [["Round 2"], ["Round 2", "Round 3"]]) {
      expect(flightHasOneSet("zz championship", has, asked, there)).toBe(`${opening} At zz second links choose the tees for the whole round, on Score entry.`);
    }
  });

  it("scores that landed meanwhile: the last sentence is said only where the press held something else, and never where there was no course", () => {
    const at = { round: "Round 1", course: "zz first links", knockout: false, published: true };
    const last = " Put the course back as it was to save your other changes.";
    for (const assistant of [false, true]) {
      expect(justScored(at, assistant, false)).not.toContain("Put the course back");
      expect(justScored(at, assistant, true)).toBe(justScored(at, assistant, false) + last);
    }
  });

  it("with no course to put back, nothing of the press was saved: she chooses the course and makes her other changes again", () => {
    const opening = "Somebody has just entered scores in Round 1, so";
    const none = { round: "Round 1", course: null, knockout: false, published: true };
    expect(justScored(none, false, false)).toBe(`${opening} its course was not saved. Choose the course it was played on, at the top of Rounds & formats.`);
    expect(justScored(none, false, true)).toBe(
      `${opening} nothing was saved. Choose the course it was played on, at the top of Rounds & formats, then make your other changes again.`,
    );
  });

  it("only the tees or only the nine were changed: the refusal is about those and not about a course nobody touched", () => {
    const at = { round: "Round 1", course: "zz first links", knockout: false, published: true };
    const opening = "Somebody has just entered scores in Round 1, so";
    const clear = "clear Round 1's scores on Score entry first, then choose";
    const correction = " Clearing them needs a committee correction, because the tournament is published.";
    const tees = `${opening} its tees were not changed. If those tees are wrong, `;
    const nine = `${opening} its nine was not changed. If that nine is wrong, `;
    expect(justScored(at, false, false, "tees")).toBe(`${tees}${clear} them again.${correction}`);
    expect(justScored(at, false, true, "tees")).toBe(`${tees}${clear} them again.${correction} Put the tees back as they were to save your other changes.`);
    expect(justScored(at, false, false, "nine")).toBe(`${nine}${clear} it again.${correction}`);
    expect(justScored(at, false, true, "nine")).toBe(`${nine}${clear} it again.${correction} Put the nine back as it was to save your other changes.`);
    expect(justScored({ ...at, published: false }, false, false, "nine")).toBe(`${nine}${clear} it again.`);
    expect(justScored({ ...at, knockout: true }, false, false, "tees")).toBe(`${tees}clear Round 1's results on the Bracket first, then choose them again.`);
    expect(justScored(at, true, false, "tees")).toBe(`${tees}tell an Organizer before more scores go in.`);
    expect(justScored(at, false, false, null), "CONTROL: the course itself was changed").toContain("it stays at zz first links. If that course is wrong");
  });

  it("a typed card with no name is a card, not a course that is wrong", () => {
    const typed = { round: "Round 1", course: "a card typed by hand", knockout: false, published: false };
    expect(justScored(typed, false, false)).toBe(
      "Somebody has just entered scores in Round 1, so it stays on a card typed by hand. If that card is wrong, clear Round 1's scores on Score entry first, then choose its course again.",
    );
  });

  it.each<[CardCorrector, string]>([
    ["may-edit", "Add its card in Event details → Courses instead."],
    ["assistant", "Ask an Organizer to add its card in Event details → Courses."],
    ["outside-the-club", "Ask the club's Commissioner or an Admin to add its card."],
  ])("a card typed over a scored round: the way out is one the person pressing can take (%s)", (who, way) => {
    expect(typedCardOnAnother("Round 1", "zz bare links", who)).toBe(
      `Round 1 was scored on another card at zz bare links, so the card you typed was not saved. Nothing has changed. ${way}`,
    );
    expect(typedCardOnFinished("Round 2 of zz Autumn", "zz bare links", who)).toBe(
      `Round 2 of zz Autumn is finished and was scored at zz bare links with no card, so the card you typed was not saved. Nothing has changed. ${way}`,
    );
  });
});

describe("the closed rounds scored with no course that a card would reach (closedRoundsGivenACard)", () => {
  const closed = round(2, { closed: true, scored: true });
  const given = (venues: string[], rounds: Round[], more: Partial<TournamentRead> = {}) =>
    closedRoundsGivenACard(tournament({ rounds, ...more }), venues, [whole("first"), whole("second"), bare]).map((r) => r.name);

  it("the only course answers for them: every such round, in playing order", () => {
    expect(given(["first"], [round(1), closed, round(3, { closed: true, scored: true })])).toEqual(["Round 2", "Round 3"]);
  });

  it.each<[string, string[], Round[], Partial<TournamentRead>]>([
    ["two courses, which answer for no round", ["first", "second"], [closed], {}],
    ["no course", [], [closed], {}],
    ["a course with no card", ["bare"], [closed], {}],
    ["a round that is open", ["first"], [round(2, { scored: true })], {}],
    ["a closed round nobody scored in", ["first"], [round(2, { closed: true })], {}],
    ["a round read off the tournament's typed card", ["first"], [closed], { said: TYPED_ON_IT }],
  ])("not asked about: %s", (_, venues, rounds, more) => {
    expect(given(venues, rounds, more)).toEqual([]);
  });
});

describe("what a card would change in the closed rounds it reaches (whatTheCardWouldChange)", () => {
  const gross = round(2, { closed: true, scored: true, readsACard: false, givesStrokes: false });
  const net = round(3, { closed: true, scored: true });
  const asks = async (db: Db, ...rounds: Round[]) => {
    const changed = await whatTheCardWouldChange(db, "t1", rounds);
    return changed && [changed.round.name, changed.games];
  };

  it("a round worked out from its card comes first, wherever it stands, and no game is read for it", async () => {
    expect(await asks(NOTHING_READ)).toBeNull();
    expect(await asks(NOTHING_READ, net)).toEqual(["Round 3", null]);
    expect(await asks(NOTHING_READ, gross, net)).toEqual(["Round 3", null]);
  });

  it("gross match play keeps its results: only the money of a game worked off its card is in the way", async () => {
    expect(await asks(gamesIn(true), gross)).toEqual(["Round 2", ["Birdie pot"]]);
    expect(await asks(gamesIn(false), gross)).toBeNull();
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
  const asks = (own: TournamentRead, who: "organizer" | "assistant" | "player", others: TournamentRead[] | null = [], db: Db = NOTHING_READ) =>
    matchCourseRefusal(db, own, typedFor, PRESSED, who, others === null ? null : [own, ...others], who === "organizer" ? "may-edit" : "assistant");
  /** The course is on both lists, with only its name. */
  const atBare = { said: { ...TYPED_ON_IT, venues: ["bare", "first"] }, cards: cards(bare, whole("first")) };
  const untyped = { ...atBare, said: { ...NO_COURSE, venues: ["bare", "first"] } };
  const another = (more: Partial<TournamentRead> = {}) => tournament({ id: "t2", name: "zz Autumn", ...atBare, rounds: [round(1, { courseId: "bare", scored: true })], ...more });
  const own = tournament({ ...untyped, rounds: [round(1, { matches: [{ id: PRESSED, courseId: null, scored: false }] })] });

  it("its own tournament is named by its round, and the way out fits who is pressing", async () => {
    const scoredHere = tournament({ ...atBare, rounds: [round(1), round(2, { courseId: "bare", scored: true })] });
    expect(await asks(scoredHere, "organizer")).toBe(typedCardOnAnother("Round 2", bare.name, "may-edit"));
    expect(await asks(scoredHere, "assistant")).toBe(typedCardOnAnother("Round 2", bare.name, "assistant"));
    expect(await asks(scoredHere, "player")).toBe(typedCardOnAnother("Round 2", bare.name, "assistant"));
  });

  it("another tournament of the club's is named with its round, and a member's own round is never named", async () => {
    expect(await asks(own, "organizer", [another()])).toBe(typedCardOnAnother("Round 1 of zz Autumn", bare.name, "may-edit"));
    expect(await asks(own, "organizer", [another({ casual: true })])).toBe(typedCardOnAnother("A casual round", bare.name, "may-edit"));
    expect(await asks(own, "organizer", [another({ organizationId: "a member's" })])).toBe(typedCardOnAnother("A casual round", bare.name, "may-edit"));
  });

  it("a finished round that was scored there with no card is kept, whether it is closed or its tournament is completed; an open one takes the card", async () => {
    const says = typedCardOnFinished("Round 1 of zz Autumn", bare.name, "may-edit");
    const scored = round(1, { courseId: "bare", scored: true });
    expect(await asks(own, "organizer", [another({ ...untyped, rounds: [{ ...scored, closed: true }] })])).toBe(says);
    expect(await asks(own, "organizer", [another({ ...untyped, completed: true, rounds: [scored] })])).toBe(says);
    expect(await asks(own, "organizer", [another({ ...untyped, rounds: [scored] })])).toBeNull();
  });

  it("another match of a closed round was scored there: refused for that round, in the words for who is pressing", async () => {
    const closed = tournament({ ...untyped, rounds: [round(1), round(2, { closed: true, matches: [theirs] })] });
    expect(await asks(closed, "organizer")).toBe(roundsCourseClosedRound(THIS_MATCH, "Round 2"));
    expect(await asks(closed, "player")).toBe(playersMatchClosedRound("Round 2"));
  });

  it("the match being pressed is what the card is typed for, so its own score does not stop it", async () => {
    const mine = (id: string) => tournament({ ...atBare, rounds: [round(1, { matches: [{ ...theirs, id }] })] });
    expect(await asks(mine(PRESSED), "player")).toBeNull();
    expect(await asks(mine("m2"), "player")).toBe(typedCardOnAnother("Round 1", bare.name, "assistant"));
  });

  it("no card is typed: scores at the course are not asked about", async () => {
    expect(await asks(tournament({ ...atBare, rounds: [round(1, { courseId: "bare", scored: true })] }), "organizer", null)).toBeNull();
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

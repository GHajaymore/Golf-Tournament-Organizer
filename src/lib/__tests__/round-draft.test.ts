import { describe, expect, it } from "vitest";
import {
  CARRY_SHARE,
  CHOOSE_MANY,
  CHOOSE_MATCHES,
  CHOOSE_WHAT,
  CUT_COUNT,
  CUT_SHARE,
  NO_ADD,
  ROUND_FACTS,
  addMissing,
  atDrawnCourse,
  carrySent,
  cutSent,
  kindsFor,
  manyOf,
  roundAfter,
  roundChangeOf,
  roundDraftOf,
  roundFactsIn,
  roundFactsOf,
  roundFromFacts,
  standingsAsked,
  withKind,
  withType,
  type CutDraft,
  type RoundDraft,
  type RoundFact,
  type StoredRound,
} from "../domain/round-draft";

/** WHAT IS BEING CHOSEN ON ROUNDS & FORMATS (RD-08): only what she changed is sent, and what is missing is said before anything is. */

const stored: StoredRound = { format: "Stroke Play", holes: 18, nine: "full", playedOn: "2026-12-19", courseId: null, tees: { teeId: "white", courseId: "c1" } };
/** The change for a round the club is known to hold as `was` (what the screen was drawn with, unless it is said), with `owed` not known. */
const changeFrom = (r: StoredRound, over: Partial<RoundDraft>, was: RoundDraft = roundDraftOf(r), owed: readonly RoundFact[] = []) => roundChangeOf(r, { ...was, ...over }, { was, owed });
const change = (over: Partial<RoundDraft>) => changeFrom(stored, over);

describe("one round's line sends only what changed", () => {
  it("nothing, when nothing was", () => {
    expect(change({})).toEqual({});
  });

  it("the day alone leaves the format, the holes and the course out of it", () => {
    expect(change({ playedOn: "2026-12-26" })).toEqual({ playedOn: "2026-12-26" });
    expect(change({ format: "Stableford" })).toEqual({ format: "Stableford" });
  });

  it("tees go with the course they are on; a new course leaves the old one's tees behind", () => {
    expect(change({ teeId: "red" })).toEqual({ course: { courseId: "c1", teeId: "red" } });
    expect(change({ teeId: "" })).toEqual({ course: { courseId: "c1", teeId: null } });
    expect(change({ courseId: "c2", teeId: "red" })).toEqual({ course: { courseId: "c2" } });
  });

  it("nine holes say which nine, and eighteen do not; a nine alone says nothing of the course", () => {
    expect(change({ holes: 9, nine: "back" })).toEqual({ holes: 9, course: { nine: "back" } });
    const nineHoles: StoredRound = { ...stored, holes: 9, nine: "front", courseId: "c1" };
    expect(changeFrom(nineHoles, { nine: "back" })).toEqual({ course: { nine: "back" } });
    expect(changeFrom(nineHoles, { teeId: "red", nine: "back" }), "CONTROL: both, when both were").toEqual({ course: { courseId: "c1", teeId: "red", nine: "back" } });
    expect(change({ nine: "back" }), "a nine chosen for a round of eighteen").toEqual({});
  });
});

describe("what differs is asked of what the club is known to hold, never of the screen", () => {
  const drawn = roundDraftOf(stored);

  it("the drawn answer put back after another was saved is a change", () => {
    expect(changeFrom(stored, { playedOn: drawn.playedOn }, { ...drawn, playedOn: "2026-12-26" })).toEqual({ playedOn: "2026-12-19" });
    expect(changeFrom(stored, { format: drawn.format, holes: 18 }, { ...drawn, format: "Stableford", holes: 9 })).toEqual({ format: "Stroke Play", holes: 18 });
    expect(changeFrom(stored, {}, { ...drawn, playedOn: "2026-12-26" }), "CONTROL: what was saved, left as it is, is none").toEqual({});
  });

  it("the first course put back goes back with its tees, and its tees alone once it is there", () => {
    const moved = roundAfter(drawn, changeFrom(stored, { courseId: "c2" }));
    expect(moved).toEqual({ ...drawn, courseId: "c2", teeId: "" });
    expect(changeFrom(stored, { courseId: "c1", teeId: "white" }, moved)).toEqual({ course: { courseId: "c1", teeId: "white" } });
    expect(changeFrom(stored, { teeId: "red" }, { ...moved, courseId: "c1" })).toEqual({ course: { courseId: "c1", teeId: "red" } });
    expect(atDrawnCourse(stored, "c1")).toBe(true);
    expect(atDrawnCourse(stored, null), "the event's own course, as it was drawn").toBe(true);
    expect(atDrawnCourse(stored, "c2")).toBe(false);
  });

  it("what is not known to be held is sent though nothing differs, and nothing else with it", () => {
    expect(changeFrom(stored, {}, drawn, ["playedOn"])).toEqual({ playedOn: "2026-12-19" });
    expect(changeFrom(stored, {}, drawn, ["format", "holes"])).toEqual({ format: "Stroke Play", holes: 18 });
    // Where it is played is one thing to the club: all of it goes, the tees with the course they are on.
    expect(changeFrom(stored, {}, drawn, ["place"])).toEqual({ course: { courseId: "c1", teeId: "white", nine: "full" } });
  });

  it("each part is written as one text and read back the same, and a change says which parts it sends", () => {
    for (const d of [drawn, { ...drawn, holes: 9, nine: "back", playedOn: "", courseId: "c2", teeId: "" }]) expect(roundFromFacts(roundFactsOf(d))).toEqual(d);
    expect(roundFactsIn({})).toEqual([]);
    expect(roundFactsIn({ playedOn: "" }), "a day taken off is sent").toEqual(["playedOn"]);
    expect(roundFactsIn({ format: "Stableford", holes: 9, playedOn: "2026-12-26", course: { nine: "back" } })).toEqual([...ROUND_FACTS]);
  });

  it("the round after a change is what the club then holds: a course that stays keeps its tees", () => {
    expect(roundAfter(drawn, { course: { nine: "back" }, holes: 9 })).toEqual({ ...drawn, nine: "back", holes: 9 });
    expect(roundAfter(drawn, { course: { courseId: "c1", teeId: null } })).toEqual({ ...drawn, courseId: "c1", teeId: "" });
  });
});

describe("the cut and the carried points", () => {
  const cut = (over: Partial<CutDraft>): CutDraft => ({ into: "r2", how: "count", count: "16", percent: "50", scope: "overall", ties: "ties", ...over });

  it("is a whole number of players, or a share that leaves somebody out", () => {
    expect(cutSent(cut({}))).toEqual({ ok: true, enabled: true, mode: "count", figure: 16 });
    expect(cutSent(cut({ how: "percent" }))).toEqual({ ok: true, enabled: true, mode: "percent", figure: 50 });
    expect(cutSent(cut({ how: "everyone" }))).toMatchObject({ ok: true, enabled: false });
    for (const count of ["", "0", "x", "2.5"]) expect(cutSent(cut({ count })), count).toEqual({ ok: false, error: CUT_COUNT });
    for (const percent of ["", "0", "100"]) expect(cutSent(cut({ how: "percent", percent })), percent).toEqual({ ok: false, error: CUT_SHARE });
  });

  it("a share the app would round is asked about, never rounded unsaid", () => {
    expect(carrySent({ into: "r2", how: "part", percent: "35" })).toEqual({ ok: true, enabled: true, pct: 35 });
    for (const percent of ["33", "0", "100", ""]) expect(carrySent({ into: "r2", how: "part", percent }), percent).toEqual({ ok: false, error: CARRY_SHARE });
    expect(carrySent({ into: "r2", how: "all", percent: "" })).toEqual({ ok: true, enabled: true, pct: 100 });
    expect(carrySent({ into: "r2", how: "fresh", percent: "" })).toEqual({ ok: true, enabled: false, pct: 0 });
  });
});

describe("a round to add", () => {
  it("one press gives a club its medal: type, format and 18 holes", () => {
    expect(withKind(NO_ADD, "stroke")).toMatchObject({ type: "Stroke Play Round", format: "Stroke Play", holes: 18 });
    expect(addMissing(withKind(NO_ADD, "stroke"))).toBeNull();
  });

  it("nothing is chosen for her, and match play asks which matches", () => {
    expect(addMissing(NO_ADD)).toBe(CHOOSE_WHAT);
    const match = withKind(NO_ADD, "match");
    expect(addMissing(match)).toBe(CHOOSE_MATCHES);
    expect(addMissing(withType(match, "Bracket Stage"))).toBeNull();
    expect(withType(match, "Bracket Stage").format).toBe("Match Play");
    expect(withType(withKind(NO_ADD, "stroke"), "Bracket Stage").format, "a knockout of a medal").toBe("Match Play");
  });

  it("Stableford comes first outside the United States, and a cup's session first in a cup", () => {
    expect(kindsFor("us", false)).toEqual(["stroke", "stableford", "match", "other"]);
    expect(kindsFor("uk", false)).toEqual(["stableford", "stroke", "match", "other"]);
    expect(kindsFor("us", true)[0]).toBe("session");
  });

  it("several at once: 2 to 40", () => {
    const many = (n: string) => ({ ...withKind(NO_ADD, "stroke"), more: true, many: n });
    expect([manyOf(many("40")), manyOf(many("400")), manyOf({ ...many("9"), more: false })]).toEqual([40, 40, 1]);
    for (const n of ["1", "41", "", "x"]) expect(addMissing(many(n)), n).toBe(CHOOSE_MANY);
    expect(addMissing(many("10"))).toBeNull();
  });

  it("one competition or a season is asked of several Stableford rounds never answered", () => {
    const x = { saved: "", lastDay: "", rounds: [] };
    const points = { ...withKind(NO_ADD, "stableford"), more: true, many: "10", day: "2027-04-06", every: 7 };
    expect(standingsAsked(points, x)).toEqual({ asks: true, mixed: false, shown: "season" });
    expect(standingsAsked({ ...points, every: 1 }, x).shown).toBe("competition");
    expect(standingsAsked({ ...points, standings: "competition" }, x).shown, "her own answer was overruled").toBe("competition");
    expect(standingsAsked(points, { ...x, saved: "season" }).asks).toBe(false);
    expect(standingsAsked({ ...points, more: false }, x).asks).toBe(false);
    expect(standingsAsked({ ...withKind(NO_ADD, "stroke"), more: true, many: "10" }, x).asks).toBe(false);
  });

  it("and of the round that puts matches and cards in one event, as the save asks it: the answer says which of them wins", () => {
    const medal = { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" };
    const matches = { ...withType(withKind(NO_ADD, "match"), "Round Robin"), day: "2027-04-07" };
    const x = { saved: "", lastDay: "2027-04-06", rounds: [medal] };
    expect(standingsAsked(matches, x)).toEqual({ asks: true, mixed: true, shown: "competition" });
    // CONTROL: the same round where there are no cards, a second medal beside the first, and an event that has answered.
    expect(standingsAsked(matches, { ...x, rounds: [] }).asks).toBe(false);
    expect(standingsAsked({ ...withKind(NO_ADD, "stroke"), day: "2027-04-07" }, x).asks).toBe(false);
    expect(standingsAsked(matches, { ...x, saved: "season" })).toEqual({ asks: false, mixed: false, shown: "" });
    // And nothing chosen yet asks nothing.
    expect(standingsAsked(NO_ADD, x).asks).toBe(false);
  });
});

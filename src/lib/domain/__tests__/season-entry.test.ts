import { describe, it, expect } from "vitest";
import { seasonWindow } from "../club-season";
import {
  askBeforeCopy,
  copyCountsWords,
  copySeasonQuestion,
  homeSeasonWords,
  openingAnswer,
  seasonDayRefusal,
  seasonEntryRefusal,
  type CopySeason,
  type CopySeasonAsk,
} from "../season-entry";

/**
 * A COPY ASKS WHETHER IT COUNTS FOR A SEASON (journey decision 10a, 22 Dec 2026).
 *
 * "Copy last event" dropped the season on purpose and said nothing, so a medal copied in a running season counted for
 * nothing and no screen said so. The cases below were written before the build. The years are worked from a club's
 * fixture card by hand, never by calling `seasonOf`.
 */

const CALENDAR = seasonWindow("", "");
/** October to May: a winter society, whose January is in the season that opened the October before. */
const WINTER = seasonWindow("10-01", "05-31");

const season = (over: Partial<CopySeason> & { id: string }): CopySeason => ({
  name: over.id,
  status: "active",
  first: "2026-03-07",
  last: "2026-09-12",
  ...over,
});
const merit = season({ id: "merit", name: "Order of Merit 2026" });
const cup = season({ id: "cup", name: "Seniors Cup 2026" });
const over = season({ id: "over", name: "Order of Merit 2025", status: "complete", first: "2025-03-01", last: "2025-09-06" });
const empty = season({ id: "empty", name: "Order of Merit 2027", first: "", last: "" });
const asked = (seasons: CopySeason[], original = "", window = CALENDAR): CopySeasonAsk => ({ window, original, seasons });

const ids = (ask: CopySeasonAsk, day: string) => copySeasonQuestion(ask, day).seasons.map((s) => s.id);

describe("which seasons a copy may count for", () => {
  it("no season: nothing is asked and nothing is said", () => {
    expect(copySeasonQuestion(undefined, "2026-07-04")).toEqual({ seasons: [], offered: "", why: "" });
    expect(copySeasonQuestion(asked([]), "2026-07-04")).toEqual({ seasons: [], offered: "", why: "" });
  });

  it("one season, and two: each that holds the day is offered", () => {
    expect(ids(asked([merit]), "2026-07-04")).toEqual(["merit"]);
    expect(ids(asked([merit, cup]), "2026-07-04")).toEqual(["merit", "cup"]);
  });

  it("no day yet, or not a day: nothing is asked", () => {
    for (const day of ["", "2026-13-01", "soon", "2026-7-4"]) expect(ids(asked([merit, empty]), day), day).toEqual([]);
  });

  it("a finished season is never offered, even for a day in its own year", () => {
    expect(ids(asked([over]), "2025-07-05")).toEqual([]);
    expect(ids(asked([over, merit]), "2026-07-04")).toEqual(["merit"]);
  });

  it("the new day is in another season of the club's: not offered", () => {
    expect(ids(asked([merit]), "2027-01-01")).toEqual([]);
    expect(ids(asked([merit]), "2025-12-31")).toEqual([]);
    // Later in the same year than anything in it yet, and earlier: both are the same season.
    expect(ids(asked([merit]), "2026-12-31")).toEqual(["merit"]);
    expect(ids(asked([merit]), "2026-01-01")).toEqual(["merit"]);
  });

  it("a season with no dated tournament yet has no dates to miss: offered", () => {
    expect(ids(asked([merit, empty]), "2027-04-03")).toEqual(["empty"]);
  });

  it("a winter club's January is in the season that opened in October, by the club's own season", () => {
    const winter = season({ id: "winter", name: "Winter League", first: "2026-10-10", last: "2026-12-12" });
    expect(ids(asked([winter], "", WINTER), "2027-01-09")).toEqual(["winter"]);
    expect(ids(asked([winter], "", WINTER), "2027-10-09")).toEqual([]);
    // The same tournaments at a club whose season is the calendar year.
    expect(ids(asked([winter], "", CALENDAR), "2027-01-09")).toEqual([]);
    // A summer outing at the winter club still belongs to the season that opened last.
    expect(ids(asked([winter], "", WINTER), "2027-07-03")).toEqual(["winter"]);
  });

  it("a season that runs over two years holds every day between them", () => {
    const long = season({ id: "long", first: "2025-05-03", last: "2027-05-01" });
    for (const day of ["2025-01-04", "2026-08-01", "2027-12-04"]) expect(ids(asked([long]), day), day).toEqual(["long"]);
    for (const day of ["2024-12-28", "2028-01-01"]) expect(ids(asked([long]), day), day).toEqual([]);
  });
});

describe("the answer offered first is what the original did", () => {
  it("the original counted: its season", () => {
    expect(copySeasonQuestion(asked([cup, merit], "merit"), "2026-07-04")).toMatchObject({ offered: "merit", why: "" });
  });

  it("the original did not count: no season", () => {
    expect(copySeasonQuestion(asked([merit, cup]), "2026-07-04")).toMatchObject({ offered: "", why: "" });
  });

  it("the original's season is finished and another could take the copy: nothing is chosen for them", () => {
    const q = copySeasonQuestion(asked([over, merit], "over"), "2026-07-04");
    expect(q.offered).toBeNull();
    expect(q.why).toBe("The original counts for Order of Merit 2025, which is finished.");
  });

  it("the original's season is finished and no other could: no question, and it is said", () => {
    const q = copySeasonQuestion(asked([over], "over"), "2026-07-04");
    expect(q).toMatchObject({ seasons: [], offered: "" });
    expect(q.why).toBe(
      "The copy will count for no season. The original counts for Order of Merit 2025, which is finished.",
    );
  });

  it("the new day is in another year: no question, and the years are said", () => {
    expect(copySeasonQuestion(asked([merit], "merit"), "2027-04-03")).toEqual({
      seasons: [],
      offered: "",
      why: "The copy will count for no season. The original counts for Order of Merit 2026, whose tournaments are in 2026, and this day is in 2027. If it should count, add the copy on Seasons & honours.",
    });
  });

  it("the years are the club's own, spelt as its fixture card spells them", () => {
    const winter = season({ id: "winter", name: "Winter League", first: "2025-10-11", last: "2027-02-06" });
    expect(copySeasonQuestion(asked([winter], "winter", WINTER), "2027-11-06").why).toContain(
      "whose tournaments are in 2025–26 to 2026–27, and this day is in 2027–28.",
    );
  });

  it("no day yet: nothing is said about a season either", () => {
    expect(copySeasonQuestion(asked([over], "over"), "")).toEqual({ seasons: [], offered: "", why: "" });
  });
});

describe("the answer kept on the form", () => {
  const q = copySeasonQuestion(asked([merit, cup], "merit"), "2026-07-04");

  it("stands while it can be taken, and No is an answer like any other", () => {
    expect(openingAnswer(q, "cup")).toBe("cup");
    expect(openingAnswer(q, "")).toBe("");
  });

  it("falls back to the first one offered when the day moved out of it, or it was never given", () => {
    expect(openingAnswer(q, undefined)).toBe("merit");
    expect(openingAnswer(q, "gone")).toBe("merit");
    const next = copySeasonQuestion(asked([merit, empty], "merit"), "2027-04-03");
    expect(openingAnswer(next, "merit")).toBeNull();
  });

  it("what is still to answer is said by the season's name, or as a choice", () => {
    const one = copySeasonQuestion(asked([over, merit], "over"), "2026-07-04");
    expect(askBeforeCopy(one, null)).toBe("Say whether the copy counts for Order of Merit 2026.");
    const two = copySeasonQuestion(asked([over, merit, cup], "over"), "2026-07-04");
    expect(askBeforeCopy(two, null)).toBe("Say which season the copy counts for.");
    for (const answer of ["", "merit"]) expect(askBeforeCopy(one, answer)).toBe("");
  });

  it("says what the copy will do, before it is made", () => {
    const counted = asked([merit, cup], "merit");
    const words = (ask: CopySeasonAsk, answer: string | null) => copyCountsWords(ask, copySeasonQuestion(ask, "2026-07-04"), answer);
    expect(words(counted, "merit")).toBe("The copy will count for Order of Merit 2026, as the original does.");
    expect(words(counted, "cup")).toBe("The copy will count for Seniors Cup 2026. The original counts for Order of Merit 2026.");
    expect(words(counted, "")).toBe("The copy will count for no season. The original counts for Order of Merit 2026.");
    expect(words(asked([merit]), "merit")).toBe("The copy will count for Order of Merit 2026. The original counts for no season.");
    expect(words(asked([merit]), "")).toBe("The copy will count for no season, like the original.");
    // Nothing chosen yet, and no question at all: only why.
    expect(words(asked([over, merit], "over"), null)).toBe("The original counts for Order of Merit 2025, which is finished.");
    expect(words(asked([over], "over"), "")).toContain("The copy will count for no season.");
    expect(words(asked([]), "")).toBe("");
  });
});

describe("the refusals every door to a season asks", () => {
  it("a casual round, a season that is not there, a finished one", () => {
    expect(seasonEntryRefusal({ shape: "match", season: merit })).toBe(
      "A quick round isn't part of a season — it's one game, and it deletes itself.",
    );
    expect(seasonEntryRefusal({ shape: "single", season: null })).toBe("Season not found.");
    expect(seasonEntryRefusal({ shape: "single", season: over })).toBe(
      "Order of Merit 2025 is finished. Reopen it before adding rounds.",
    );
    expect(seasonEntryRefusal({ shape: "single", season: merit })).toBeNull();
  });

  it("a copy on a day the season does not hold is refused in words, and one with no day", () => {
    expect(seasonDayRefusal(merit, "2026-07-04", CALENDAR)).toBeNull();
    expect(seasonDayRefusal(empty, "2031-07-04", CALENDAR)).toBeNull();
    expect(seasonDayRefusal(merit, "2027-04-03", CALENDAR)).toBe(
      "This copy cannot count for Order of Merit 2026: its tournaments are in 2026, and this day is in 2027. Choose no season, or add the copy on Seasons & honours.",
    );
    expect(seasonDayRefusal(empty, "", CALENDAR)).toBe("Pick the day the copy is played before it counts for Order of Merit 2027.");
  });
});

describe("Home says it", () => {
  it("counts, and for what", () => {
    expect(homeSeasonWords(asked([merit], "merit"), "2026-07-04")).toBe("Counts for Order of Merit 2026.");
    // Still so when its season has finished, or its day has been moved: it is a fact, not an offer.
    expect(homeSeasonWords(asked([over], "over"), "2026-07-04")).toBe("Counts for Order of Merit 2025.");
  });

  it("counts for none while a season could take it", () => {
    expect(homeSeasonWords(asked([merit]), "2026-07-04")).toBe("Counts for no season.");
  });

  it("says nothing where there is nothing to count for", () => {
    expect(homeSeasonWords(undefined, "2026-07-04")).toBe("");
    expect(homeSeasonWords(asked([over]), "2026-07-04")).toBe("");
    expect(homeSeasonWords(asked([merit]), "2027-07-04")).toBe("");
    expect(homeSeasonWords(asked([merit]), "")).toBe("");
  });
});

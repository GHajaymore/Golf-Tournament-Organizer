import { describe, expect, it } from "vitest";
import {
  TEES_WORDS,
  closingDayFor,
  closingDayWithFirstDay,
  createAnswersRefusal,
  createCourse,
  createDraft,
  createTeesRefusal,
  startingName,
  teesForCreate,
  teesLine,
  type CreateAnswers,
} from "@/lib/domain/create-answers";
import { clubToday } from "@/lib/domain/club-clock";
import { formatDay } from "@/lib/domain/locale";
import { parseSetupAnswers } from "@/lib/domain/setup-questions";
import { createDaysRefusal, createRows, startingPoints, teesFace, type RowsContext } from "@/lib/domain/create-rows";
import { womensLine } from "@/lib/domain/standard-tees";
import { LEADERBOARD_VISIBILITY_LABEL } from "@/lib/tournament-settings";
import { TOURNAMENT_TEMPLATES, templateFor } from "@/lib/tournament-templates";
import { knownVerdict, deadlineProblems } from "../../../e2e/standard-setup-proof";

/**
 * WHAT THE CREATE STORES FOR THE THREE QUESTIONS (RD-05): the tees, the closing date, the format, the board.
 *
 * The tees cases are the Golf Pro's (GP-2, 8 Dec 2026) and the Golf Product Lead's table (14 Dec 2026, ruling 2): a standing answer is used and said, a club that never answered is
 * asked, and a set that is gone, unrated, the women's or another course's is asked about again, never replaced by the
 * first on the card (Blue here, which nobody plays). The days are worked by hand from a calendar.
 */
const tee = (id: string, name: string, gender: string, courseRating: number, slopeRating: number, courseId = "c1") => ({ id, courseId, name, gender, courseRating, slopeRating });
const BLUE = tee("blue", "Blue", "men", 73.5, 135);
const WHITE = tee("white", "White", "any", 71, 128);
const RED = tee("red", "Red", "women", 70.1, 121);
const GREEN = tee("green", "Green", "any", 0, 0);
const home = (standingTeeId: string | null, tees = [BLUE, WHITE, RED, GREEN]) => createCourse({ id: "c1", name: "Larchmere Links", standingTeeId, tees });

/** Wednesday 2 Dec 2026 at the club; the first Saturday is the 5th, so entries close on Friday the 4th. */
const TODAY = "2026-12-02";
const mk = (over: Partial<CreateAnswers> = {}): CreateAnswers => ({ kind: "tournament", firstDay: "2026-12-05", days: 1, where: "one", name: "A name", ...over });
/** What the screen's four rows say of an answer: the faces the create draws, read from the same draft the writer stores. */
const ctxFor = (at: ReturnType<typeof createCourse> | null, register: RowsContext["register"] = "uk"): RowsContext => ({ register, today: TODAY, locale: "en-US", home: at, courses: [] });
const faces = (over: Partial<CreateAnswers> = {}, at = home("white") as ReturnType<typeof createCourse> | null, register: RowsContext["register"] = "uk") => createRows(mk(over), ctxFor(at, register), false);
/** A source as it reads under its answer: its first letter is a capital. */
const under = (source: string | undefined) => (source ?? "").charAt(0).toUpperCase() + (source ?? "").slice(1);

describe("the tees a create stores", () => {
  it("are the club's standing set, with nothing sent: they reach the writer's own course answer, unticked", () => {
    const d = createDraft(mk(), "us", TODAY, home("white"));
    expect(d.tees).toMatchObject({ state: "set", source: "standard", tee: { id: "white" }, women: { id: "red" } });
    // `cardChecked` false: choosing tees is not somebody's word that the card matches the club's.
    expect(d.answers).toMatchObject({ courseId: "c1", teeId: "white", cardChecked: false, fixCard: true });
    expect(d.keep, "a standard event rewrote the standard").toBeNull();
    // The boundary every questionnaire goes through takes it as it stands.
    expect(parseSetupAnswers(d.answers, "us")).toMatchObject({ ok: true, answers: { courseId: "c1", teeId: "white", cardChecked: false } });
  });

  it.each([
    ["never said", home(null), "Which tees do your men play from?"],
    ["deleted since", home("gone"), "Those tees are no longer on this course. Choose the tees."],
    ["no longer rated", home("green"), "The Green tees have no course rating and slope, so no handicap can be worked from them. Choose the tees."],
    ["another course's", home("w2", [BLUE, WHITE, tee("w2", "White", "any", 70, 120, "c2")]), "The White tees are no longer on this course. Choose the tees."],
    ["no longer rated, with one other left", home("green", [WHITE, GREEN]), "The Green tees have no course rating and slope, so no handicap can be worked from them. Choose the tees."],
    ["never said, on a card with none for women", home(null, [BLUE, WHITE]), "Which tees do you play from?"],
    ["never said, on a card with no usable set", home(null, [GREEN]), "Add this course's tees, with their rating, on Courses"],
  ])("ask when the standing set is %s, and store none: never the first on the card", (_n, at, words) => {
    const d = createDraft(mk(), "us", TODAY, at);
    expect(d.tees).toMatchObject({ state: "ask", said: words });
    expect(d.answers.teeId).toBe("");
    // The row says it as the question, or as "Not chosen yet" over the reason where there is nothing to choose from.
    const row = teesFace(mk(), ctxFor(at, "us"), false);
    expect(row.mode === "nocard" ? { answer: row.answer, said: row.detail } : { answer: "Not chosen yet", said: row.question }).toEqual({ answer: "Not chosen yet", said: words });
  });

  it("the only usable set is filled in, said to be the only one, and not kept as the club's standard", () => {
    const d = createDraft(mk(), "uk", TODAY, home(null, [WHITE, GREEN]));
    expect(d).toMatchObject({ tees: { state: "set", source: "only" }, answers: { teeId: "white" }, keep: null });
    const only = faces({}, home(null, [WHITE, GREEN])).tees;
    expect([only.answer, under(only.dflt?.source)]).toEqual(["White for everyone", "The only men's or open tees on this card"]);
    const two = faces({}, home(null, [WHITE, RED])).tees;
    expect([two.answer, under(two.dflt?.source)]).toEqual(["White for men, Red for women", "The only men's or open tees on this card"]);
  });

  it("chosen for this event alone are this event's; the course's standard is kept only where that was said", () => {
    const once = createDraft(mk({ teeId: "blue" }), "us", TODAY, home("white"));
    expect(once.answers.teeId).toBe("blue");
    expect(once.keep, "one event off the Blues changed the club's standard").toBeNull();
    // The row reads it as a change from the standard, which says "Changed for this event" itself.
    const blue = faces({ teeId: "blue" }).tees;
    expect([blue.answer, blue.value, blue.dflt?.value]).toEqual(["Blue for men, Red for women", "blue", "white"]);

    const kept = createDraft(mk({ teeId: "blue", keepTees: true }), "us", TODAY, home("white"));
    expect(kept.keep).toEqual({ courseId: "c1", teeId: "blue" });
    const blueForGood = faces({ teeId: "blue", keepTees: true }).tees;
    expect([blueForGood.answer, blueForGood.detail]).toEqual(["Blue for men, Red for women", "Every new event at Larchmere Links"]);
  });

  it("are refused in words when they are another club's, the women's or unrated; a good one is not", () => {
    expect(createTeesRefusal(mk({ teeId: "theirs" }), home("white"))).toBe("Those tees are no longer on this course. Choose the tees.");
    expect(createTeesRefusal(mk({ teeId: "red" }), home("white"))).toMatch(/rated for women only/);
    expect(createTeesRefusal(mk({ teeId: "green" }), home("white"))).toMatch(/no course rating and slope/);
    expect(createTeesRefusal(mk({ teeId: "blue" }), null)).toBe("Choose the course first. Tees belong to a course.");
    expect(createTeesRefusal(mk({ teeId: "blue" }), home("white"))).toBeNull();
    expect(createTeesRefusal(mk(), null)).toBeNull();
    // And a draft made of them anyway holds no tees, rather than the ones refused.
    for (const teeId of ["theirs", "red", "green"]) expect(createDraft(mk({ teeId }), "us", TODAY, home("white")).answers.teeId, teeId).toBe("");
  });

  it("are nobody's question where there is no one course", () => {
    for (const where of ["several", "open", "unset"] as const) expect(teesForCreate(mk({ where }), home("white")), where).toBeNull();
    expect(teesForCreate(mk(), null)).toBeNull();
    expect(faces({ where: "several" }).tees).toMatchObject({ mode: "none", answer: "Chosen course by course", detail: "On Rounds & formats" });
    for (const where of ["open", "unset"] as const) expect(faces({ where }).tees, where).toMatchObject({ mode: "none", answer: "Chosen once there is a course", value: "" });
  });

  it("a set chosen for the women is not stored: the draft holds the one set and no other", () => {
    const d = createDraft(mk(), "uk", TODAY, home("white"));
    expect(JSON.stringify({ ...d, tees: null }), "the women's set is in what the writer stores").not.toContain("red");
  });

  it("one set for the whole field is said as that, whatever the card rates for women", () => {
    const tees = teesForCreate(mk(), home("white"))!;
    expect(teesLine(tees, "one", "Larchmere Links")).toEqual({ answer: "White for everyone", source: "One set for the whole field" });
    expect(teesLine(tees, "own", "Larchmere Links")).toEqual({ answer: "White for men, Red for women", source: "Your standard for this course" });
  });

  it("is said in the ruling's words", () => {
    const standard = faces().tees;
    expect([standard.answer, under(standard.dflt?.source)]).toEqual(["White for men, Red for women", "Your standard for this course"]);
    expect(womensLine({ id: "c1", tees: home("white").sets })).toBe("Women: Red, the women's tees on this card");
    expect([TEES_WORDS.change, TEES_WORDS.justThisEvent, TEES_WORDS.makeStandard, TEES_WORDS.everyEvent("Larchmere Links")]).toEqual([
      "Change", "Just this event", "Make this our standard for this course", "Use these for every new event at Larchmere Links",
    ]);
    const bare = faces({}, home("white", [BLUE, WHITE])).tees;
    expect([bare.answer, under(bare.dflt?.source)]).toEqual(["White for everyone", "This card has no women's rating"]);
  });
});

describe("the closing date for entries", () => {
  it("is the day before the first day, or the first day itself once that has gone by", () => {
    expect(closingDayFor("2026-12-05", TODAY)).toBe("2026-12-04");
    expect(closingDayFor("2026-12-03", TODAY), "an event tomorrow: entries close today").toBe("2026-12-02");
    expect(closingDayFor("2026-12-02", TODAY), "an event today").toBe("2026-12-02");
    expect(closingDayFor("2027-03-01", TODAY), "over a month end").toBe("2027-02-28");
  });

  it("is kept by the Save that gives an event its first day, when the create asked none (Q5), and by no other Save", () => {
    const bare = { startOn: "", regOpens: "", regDeadline: "", registrationOpen: false, launched: false };
    expect(closingDayWithFirstDay(bare, "2026-12-05", TODAY)).toBe("2026-12-04");
    expect(closingDayWithFirstDay(bare, TODAY, TODAY), "an event today").toBe(TODAY);
    expect(closingDayWithFirstDay({ ...bare, startOn: "2026-12-12" }, "2026-12-05", TODAY), "a day moved: the closing day is the organizer's").toBe("");
    expect(closingDayWithFirstDay({ ...bare, regDeadline: "2026-12-03" }, "2026-12-05", TODAY), "one is set already").toBe("");
    expect(closingDayWithFirstDay({ ...bare, registrationOpen: true }, "2026-12-05", TODAY), "entries were opened by hand").toBe("");
    expect(closingDayWithFirstDay({ ...bare, launched: true }, "2026-12-05", TODAY), "launched").toBe("");
    expect(closingDayWithFirstDay(bare, "", TODAY), "no day given").toBe("");
    expect(closingDayWithFirstDay(bare, "2026-12-01", TODAY), "a day already gone by would close entries at once").toBe("");
  });

  it("is never before the day entries open: the first day itself when they open that day, none when they open after it", () => {
    const opens = (regOpens: string) => ({ startOn: "", regOpens, regDeadline: "", registrationOpen: false, launched: false });
    const first = "2026-12-10";
    expect(closingDayWithFirstDay(opens("2026-12-10"), first, TODAY), "they open on the first day").toBe("2026-12-10");
    expect(closingDayWithFirstDay(opens("2026-12-09"), first, TODAY), "they open the day before: open for that one day").toBe("2026-12-09");
    expect(closingDayWithFirstDay(opens("2026-12-03"), first, TODAY), "they open a week before").toBe("2026-12-09");
    expect(closingDayWithFirstDay(opens("2026-12-11"), first, TODAY), "they open after the first day: the organizer is asked, not guessed for").toBe("");
    expect(closingDayWithFirstDay(opens("2026-11-20"), TODAY, TODAY), "they opened last month and the event is today").toBe(TODAY);
    // Every opening day and first day over three weeks round the club's today: a closing day lies inside the window it closes.
    const days = Array.from({ length: 21 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
    let filled = 0;
    for (const regOpens of ["", ...days]) {
      for (const firstDay of days) {
        const closes = closingDayWithFirstDay(opens(regOpens), firstDay, TODAY);
        if (!closes) continue;
        filled += 1;
        expect([closes >= regOpens, closes >= TODAY, closes <= firstDay], `opens ${regOpens}, first day ${firstDay}, closes ${closes}`).toEqual([true, true, true]);
      }
    }
    // By hand. 20 first days from the 2nd to the 21st: all 20 for no opening day, the 1st and the 2nd; then one fewer a day, 19 for the 3rd to 1 for the 21st.
    expect(filled, "a day that can be filled in was left empty").toBe(60 + 190);
  });

  it("is counted in the club's day: at one instant, two clubs either side of the server close on different days", () => {
    // 10:30 UTC on 4 Dec: 00:30 on the 5th on Kiritimati (UTC+14), 23:30 on the 3rd in Pago Pago (UTC-11).
    const at = new Date("2026-12-04T10:30:00Z");
    const [ahead, behind] = [clubToday("Pacific/Kiritimati", at), clubToday("Pacific/Pago_Pago", at)];
    expect([ahead, behind]).toEqual(["2026-12-05", "2026-12-03"]);
    // The event is on the 5th. Ahead, it is today: the day before has gone. Behind, there is still a day.
    expect(createDraft(mk(), "us", ahead, null).regDeadline).toBe("2026-12-05");
    expect(createDraft(mk(), "us", behind, null).regDeadline).toBe("2026-12-04");
  });

  it("is what the standard set-up proof's Q5 asks for, so the known finding goes when the writer stores it", () => {
    const { regDeadline } = createDraft(mk(), "us", TODAY, null);
    expect(deadlineProblems(regDeadline, "2026-12-05")).toEqual([]);
    expect(knownVerdict("Q5", deadlineProblems(regDeadline, "2026-12-05"), []).verdict).toBe("ok");
  });

  it("is said with the day it is, and that entries are not open", () => {
    expect(faces().when.detail).toBe(`Entries close ${formatDay("2026-12-04", "en-US")}`);
    // Not the next Saturday, so it says which day of the week it is.
    expect(faces({ firstDay: TODAY }).when.detail).toBe(`Wednesday. Entries close ${formatDay(TODAY, "en-US")}`);
  });
});

describe("what is played, printed from the draft", () => {
  it.each([
    ["us", "Stroke Play", "stroke play", "Organizers and players"],
    ["uk", "Stableford", "Stableford", "Anyone with the link"],
    ["au", "Stableford", "Stableford", "Anyone with the link"],
  ] as const)("one round in the country's own standard format, net, its board open to the players (%s)", (register, format, words, board) => {
    const { setup } = createDraft(mk(), register, TODAY, null);
    expect(setup.rounds).toMatchObject([{ type: "Stroke Play Round", format, scoringBasis: "net", holes: 18, playedOn: "2026-12-05" }]);
    const rows = createRows(mk(), ctxFor(null, register), false);
    expect([rows.what.answer, rows.when.answer]).toEqual([`One round of ${words}`, formatDay("2026-12-05", "en-US")]);
    expect(LEADERBOARD_VISIBILITY_LABEL[setup.settings.leaderboardVisibility]).toBe(board);
  });

  it("a knockout is one singles bracket, and is the very start the picker offers", () => {
    const a = mk({ shape: "knockout" });
    const { setup } = createDraft(a, "uk", TODAY, home("white"));
    const start = templateFor("knockout");
    expect(setup.shape).toBe("knockout");
    expect(setup.rounds.map(({ type, format, scoringBasis, holes }) => ({ type, format, scoringBasis, holes }))).toEqual(start.rounds);
    expect(setup.settings, "two knockout starts with different settings").toEqual(start.settings);
    const knockout = faces({ shape: "knockout" });
    expect([knockout.what.answer, knockout.when.answer]).toEqual(["A knockout, match play", `From ${formatDay("2026-12-05", "en-US")}`]);
    // The draw is not stored by a create, so the row says what happens until somebody chooses; one round says how it is played.
    expect(knockout.what.detail).toBe("The draw: by handicap, lowest first, unless you choose another way on Bracket before you publish");
    expect(faces().what.detail).toBe("Stableford, 18 holes. Net");
    expect(startingName(a, "uk", "match")).toBe("Match Play Knockout");
  });

  it("several rounds keep the country's own first choice, and the line says which", () => {
    const uk = createDraft(mk({ kind: "championship", days: 2 }), "uk", TODAY, null).setup;
    const us = createDraft(mk({ kind: "championship", days: 2 }), "us", TODAY, null).setup;
    expect(uk.rounds.map((r) => r.format)).toEqual(["Stableford", "Stableford"]);
    expect(us.rounds.map((r) => r.format)).toEqual(["Stroke Play", "Stroke Play"]);
    expect(faces({ kind: "championship", days: 2 }, home("white"), "uk").what.answer).toBe("2 rounds of Stableford");
  });
});

describe("the payload's new parts, at the boundary", () => {
  const ok = { kind: "tournament", firstDay: "2026-12-05", days: 1, where: "one" };
  it("takes good ones, and an empty set as no answer", () => {
    for (const more of [{ shape: "knockout" }, { teeId: "white" }, { teeId: "white", keepTees: true }, { teeId: "", keepTees: false }]) {
      expect(createAnswersRefusal({ ...ok, ...more }), JSON.stringify(more)).toBeNull();
    }
  });

  it.each([
    ["a shape that is not one", { shape: "ladder" }, /Say how it is played/],
    ["a knockout league", { shape: "knockout", kind: "league", days: 10 }, /one first day/],
    ["a knockout over two days", { shape: "knockout", days: 2 }, /one first day/],
    ["a set that is not an id", { teeId: 7 }, /could not be read/],
    ["an id nobody has", { teeId: "x".repeat(65) }, /could not be read/],
    ["tees with no one course", { teeId: "white", where: "unset" }, /Choose the course first/],
    ["a keep that is not yes or no", { teeId: "white", keepTees: "yes" }, /for every event/],
    ["nothing to keep", { keepTees: true }, /Choose the tees first/],
  ])("refuses %s, in words", (_n, more, words) => {
    expect(createAnswersRefusal({ ...ok, ...more })).toMatch(words);
  });
});

/** "Something else? Start from a template" (the Golf Product Lead, 27 Dec 2026): what it stores is the starting point's own golf, on the day, the course and the tees the card already says. */
describe("a starting point in place of the four answers", () => {
  const from = (template: string, over: Partial<CreateAnswers> = {}) => mk({ template, ...over });

  it("is any of the ones the old form offers, each once, and no other: no copy of an event is offered here", () => {
    const offered = startingPoints("club").flatMap((g) => g.options.map((o) => o.value));
    expect([...offered].sort()).toEqual(TOURNAMENT_TEMPLATES.map((t) => t.key).sort());
    expect(new Set(offered).size).toBe(offered.length);
    for (const key of offered) expect(createAnswersRefusal(from(key)), key).toBeNull();
  });

  it("stores its own rounds and settings, whichever it is, and leaves the day, the course and the tees as the card says them", () => {
    for (const t of TOURNAMENT_TEMPLATES) {
      const d = createDraft(from(t.key), "us", TODAY, home("white"));
      expect(d.setup.rounds.map(({ playedOn: _day, ...r }) => r), t.key).toEqual(t.rounds);
      expect(d.setup.settings, t.key).toEqual(t.settings);
      expect([d.setup.startOn, d.regDeadline, d.answers.courseId, d.answers.teeId], t.key).toEqual(["2026-12-05", "2026-12-04", "c1", "white"]);
    }
  });

  it("a team cup over two days: four-balls on the first, foursomes and singles on the second", () => {
    const d = createDraft(from("team-cup", { days: 2 }), "us", TODAY, home("white")).setup;
    expect([d.shape, d.startOn, d.endOn]).toEqual(["series", "2026-12-05", "2026-12-06"]);
    expect(d.rounds.map((r) => [r.description, r.playedOn])).toEqual([["Four-balls", "2026-12-05"], ["Foursomes", "2026-12-06"], ["Singles", "2026-12-06"]]);
    expect(createDraft(from("team-cup", { days: 3 }), "us", TODAY, null).setup.rounds.map((r) => r.playedOn)).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
  });

  it("is filed as the old form files it: one round is a single, a knockout is one, and its bracket has no day", () => {
    const shape = (key: string) => createDraft(from(key), "us", TODAY, null).setup.shape;
    expect([shape("scramble-day"), shape("four-ball"), shape("knockout"), shape("team-cup"), shape("custom")]).toEqual(["single", "single", "knockout", "series", "single"]);
    expect(createDraft(from("knockout"), "us", TODAY, null).setup.rounds.map((r) => r.playedOn)).toEqual([""]);
  });

  it("the What line names it, says how many rounds it has, and keeps the way back to the standard", () => {
    const cup = faces({ template: "team-cup", days: 2 }).what;
    expect(cup).toMatchObject({ answer: "Four-Ball, foursomes & singles — team cup", detail: "3 rounds", dflt: { source: "the standard one-day event" } });
    expect(cup.value).not.toBe(cup.dflt?.value);
    expect(faces({ template: "scramble-day" }).what).toMatchObject({ answer: "Scramble", detail: "" });
    expect(faces({ template: "custom" }).what).toMatchObject({ answer: "Set it up yourself", detail: "No rounds yet. Add them on Rounds & formats" });
    expect(faces({ template: "custom" }).when.answer, "an event with no rounds still has its day").toContain("5");
  });

  it("starts with a name of its own", () => {
    const name = (template: string) => startingName(from(template), "us", "stroke");
    expect([name("team-cup"), name("scramble-day"), name("foursomes"), name("custom")]).toEqual(["Team Cup", "Scramble", "Foursomes", "Tournament"]);
  });

  it("is refused in words at the boundary: one nobody offers, one beside another answer, and more days than there are", () => {
    for (const bad of ["copy:e1", "nonsense", "", 7, null, "toString"]) expect(createAnswersRefusal({ ...mk(), template: bad }), String(bad)).toBe("Choose one of the starting points.");
    expect(createAnswersRefusal({ ...from("knockout"), shape: "knockout" })).toBe("Choose one of the starting points.");
    expect(createAnswersRefusal({ ...from("team-cup"), kind: "league", days: 10 })).toBe("Choose one of the starting points.");
    expect(createAnswersRefusal(from("team-cup", { days: 9 }))).toMatch(/Between 1 and 3/);
    expect(createDaysRefusal(from("team-cup", { days: 2 }), ctxFor(home("white")), { plan: "free", termsApply: true }), "a weekend is inside the plan's week").toBeNull();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A CLUB CORRECTS A COURSE'S CARD, pressed as its secretary over a database in memory (H13-2, H13-3, H13-4, H13-8, 18 Dec 2026).
 *
 * "Re-score" promises the rounds played on the old card are worked on the new one. A medal was: it is added up as it is read.
 * A match is stored hole by hole, so the stroke moved to another hole and the winner of the hole did not.
 *
 * ON PAPER, the match. P's index is 1.2 and Q's 0, with no rating to convert by: P has one stroke, on stroke index 1.
 *   Q: 4 on every hole.   P: 4 on every hole but the 4th, a 6.
 *   Index 1 the 4th, as the card had it: P's 6 is a net 5 and loses the 4th, every other hole halved. Q wins.
 *   Index 1 the 1st, as corrected:       P's 4 there is a net 3 and wins the 1st; the 4th is lost, 6 to 4. All square.
 * Rule 6.1a, 12.4 off 70.1/125: 12.4 x 125/113 = 13.717, less 0.9 on par 71 is 12.817, 13; less 2.9 on par 73 is 10.817, 11.
 * Off 73.5/139 on par 71 it is 15.253 plus 2.5, 17.753, 18.
 */
const fake = await vi.hoisted(async () => (await import("./a-cup-in-memory")).cupDb());
const directory = vi.hoisted(() => ({ course: null as unknown }));
/** A match that cannot be worked just now. */
const broken = vi.hoisted(() => ({ match: "" }));
/** What somebody else does once the list of matches is made and before the card is written; `asking`, once the played rounds are found and before anything is kept. */
const meanwhile = vi.hoisted(() => ({ happens: () => {}, asking: () => {} }));
/** How often the screens were told to read again. */
const screens = vi.hoisted(() => ({ refreshed: 0 }));
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => void (screens.refreshed += 1), revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (o) => ({ ...(await o<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (o) => ({ ...(await o<object>()), sessionOnScreen: async () => session, sessionOrRefusal: async () => ({ session }) }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/org-access", async (o) => ({
  ...(await o<object>()),
  organizationAccessFor: async () => ({ canEdit: true, organizationId: "o" }),
  organizationAccess: async () => ({ canEdit: true, organizationId: "o" }),
}));
vi.mock("@/lib/services/course-directory", async (o) => ({ ...(await o<object>()), fetchLiveDirectoryCourse: async () => directory.course }));
vi.mock("@/lib/services/course-played", async (o) => {
  const real = await o<typeof import("@/lib/services/course-played")>();
  const playedOnCourse: typeof real.playedOnCourse = async (courseId, organizationId, db) => {
    const found = await real.playedOnCourse(courseId, organizationId, db);
    meanwhile.asking();
    return found;
  };
  return { ...real, playedOnCourse };
});
vi.mock("@/lib/services/match-from-cards", async (o) => {
  const real = await o<typeof import("@/lib/services/match-from-cards")>();
  const workAgainOnTheNewCard: typeof real.workAgainOnTheNewCard = async (was) => {
    if (was.matchId === broken.match) throw new Error("zz: not just now");
    return real.workAgainOnTheNewCard(was);
  };
  const scoredFromCardsOn: typeof real.scoredFromCardsOn = async (courseId, organizationId) => {
    const list = await real.scoredFromCardsOn(courseId, organizationId);
    meanwhile.happens();
    return list;
  };
  return { ...real, workAgainOnTheNewCard, scoredFromCardsOn };
});

const { PAR71, PAR73, SI, addCourse, addPlayer, addRound, addTee, card, setUpMedal } = await import("./a-course-in-memory");
const { applySourceCard, nameMatchVenue, saveClubCourse, saveTee } = await import("@/app/actions/courses");
const { saveCustomCourse } = await import("@/app/actions/tournament");
const { loadEventStateUncached } = await import("@/lib/services/tournament");
const { directorySourceUrl } = await import("@/lib/domain/course-directory");
const { afterKeepWords, cannotKeepWords, leftAsTheyWereWords, notFinishedWords, sideGamesMovedOnRecord, sideGamesMovedWords, staysWords } = await import("@/lib/domain/card-corrected-words");
const { recentChanges } = await import("@/lib/services/recent-changes");
const { saw } = await import("./a-press-says-what-it-saw");
const { noticeSaveShows } = await import("./the-notice-take-shows");

const strokes = (other: Record<number, number> = {}) => Array.from({ length: 18 }, (_, i) => other[i + 1] ?? 4);
const halvedBut = (won: Record<number, "A" | "B">) => JSON.stringify(strokes().map((_, i) => won[i + 1] ?? "H"));
/** The round `stage`: the par it is scored on, and what P plays off in it. */
async function round(stage: string) {
  const state = (await loadEventStateUncached("e"))!;
  return { par: state.strokeCourseFor(stage).pars.reduce((a, b) => a + b, 0), off: state.strokeHandicapFor("P", stage) };
}
const correct = (pars: number[], strokeIndex: number[], played?: "keep-history" | "rescore") =>
  saveClubCourse({ id: "home", name: "zz home", pars, yards: [], strokeIndex, ...(played ? { played } : {}) });

beforeEach(() => {
  broken.match = "";
  meanwhile.happens = () => {};
  meanwhile.asking = () => {};
  screens.refreshed = 0;
  fake.hooks.failing = "";
  setUpMedal(fake, { courseId: "home" });
});

describe("a card corrected from par 71 to par 73, between two medal rounds (H13-3)", () => {
  beforeEach(async () => {
    addCourse(fake, "home", card(PAR71));
    addTee(fake, "white", "home", { courseRating: 70.1, slopeRating: 125, par: 71 });
    addPlayer(fake, "P", { handicap: 12.4 });
    addRound(fake, "s2", { position: 1 });
    fake.add("Scorecard", { eventId: "e", stageId: "s", playerId: "P", strokes: JSON.stringify(strokes()) });
    expect(await round("s2")).toEqual({ par: 71, off: 13 });
    expect(await correct(PAR73, SI)).toMatchObject({ ok: false, needsConfirm: true });
  });

  // The old card is for the results scored on it. Day two is still to play, so it is played on the corrected one (ruling of 20 Dec 2026).
  it("the old card kept: day one stays on par 71 off 13, and day two, still to play, is par 73 off 11", async () => {
    expect(await correct(PAR73, SI, "keep-history")).toMatchObject({ ok: true });
    expect(await round("s")).toEqual({ par: 71, off: 13 });
    expect(await round("s2")).toEqual({ par: 73, off: 11 });
  });

  it("re-scored: day two is par 73 and played off 11", async () => {
    expect(await correct(PAR73, SI, "rescore")).toMatchObject({ ok: true });
    expect(await round("s2")).toEqual({ par: 73, off: 11 });
  });
});

describe("a set of tees saved at par 72, and the card typed at Score entry (H13-4)", () => {
  it.each([["after the tees", false], ["before them", true]])("the card typed %s: par 71, played off 13", async (_, cardFirst) => {
    addCourse(fake, "home", cardFirst ? card(PAR71) : {});
    expect(await saveTee("home", { name: "White", gender: "any", courseRating: 70.1, slopeRating: 125, par: 72 })).toMatchObject({ ok: true });
    expect(await saveCustomCourse("zz home", "", PAR71, [], SI)).toMatchObject({ ok: true });
    addPlayer(fake, "P", { handicap: 12.4 });
    expect(await round("s")).toEqual({ par: 71, off: 13 });
  });
});

describe("a stroke index corrected under matches scored from cards, and re-scored (H13-2)", () => {
  const FOURTH = halvedBut({ 4: "B" });
  const CORRECTED = halvedBut({ 1: "A", 4: "B" });
  // Index 1 moves from the 4th to the 1st, and the 1st's 7 to the 4th.
  const NEW = SI.map((v, i) => (i === 0 ? SI[3] : i === 3 ? SI[0] : v));
  /** What Check source compared on "home": the card `card(PAR71)` stores, and the directory's (Two more 1; D22). */
  const COMPARED = { saw: { pars: PAR71, strokeIndex: SI }, shown: { pars: PAR71, strokeIndex: NEW } };
  const addMatch = (id: string, other: Record<string, unknown> = {}) => {
    const eventId = (other.eventId as string) ?? "e";
    fake.add("Match", { id, eventId, stageId: "s", groupId: "", round: 1, playerAId: "P", playerBId: "Q", holes: FOURTH, scoreStatus: "confirmed", ...other });
    fake.add("MatchScorecard", { eventId, matchId: id, slot: "A", strokes: JSON.stringify(strokes({ 4: 6 })) });
    fake.add("MatchScorecard", { eventId, matchId: id, slot: "B", strokes: JSON.stringify(strokes()) });
  };
  const match = (id: string) => {
    const { holes, scoreStatus } = fake.db.Match.find((m) => m.id === id)!;
    return { holes, scoreStatus };
  };
  const prizes = () => fake.db.Prize.map((p) => p.winnerId);
  /** Another of the club's tournaments on the same course: the match "m2" of P2 and Q2, and a prize given to Q2. */
  const secondTournament = (event: Record<string, unknown> = {}) => {
    fake.add("Event", { ...fake.db.Event[0], id: "e2", name: "zz autumn", shareToken: "zz2", ...event });
    addRound(fake, "t", { eventId: "e2", position: 0, type: "Round Robin", format: "Match Play", scoreInput: "cards" });
    addPlayer(fake, "P2", { eventId: "e2", handicap: 1.2 });
    addPlayer(fake, "Q2", { eventId: "e2", handicap: 0 });
    addMatch("m2", { eventId: "e2", stageId: "t", playerAId: "P2", playerBId: "Q2" });
    fake.add("Prize", { eventId: "e2", position: 1, category: "Winner", winnerId: "Q2" });
  };
  /** What is still on record to be worked. */
  const owed = () => (fake.db.AuditLog ?? []).filter((l) => l.action === "card-correction-owed");

  beforeEach(() => {
    Object.assign(fake.db.Event[0], { format: "match" });
    Object.assign(fake.db.Stage[0], { type: "Round Robin", format: "Match Play", scoreInput: "cards" });
    addCourse(fake, "home", { ...card(PAR71), sourceUrl: directorySourceUrl("gca:1") });
    addPlayer(fake, "P", { handicap: 1.2 });
    addPlayer(fake, "Q", { handicap: 0 });
    addMatch("m");
    fake.add("Prize", { eventId: "e", position: 1, category: "Winner", winnerId: "Q" });
    fake.add("Prize", { eventId: "e", position: 2, category: "Nearest the pin", winnerId: "Q" });
  });

  it("corrected by hand: the 1st is won with the stroke, the match is to sign again, and the winner's prize is asked about again", async () => {
    expect(await correct(PAR71, NEW, "rescore")).toMatchObject({ ok: true });
    expect(match("m")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(prizes()).toEqual([null, "Q"]);
    expect((fake.db.AuditLog ?? []).filter((l) => l.action === "prize.confirm-again")).toHaveLength(1);
  });

  it("corrected from the directory: the same", async () => {
    directory.course = { id: "gca:1", name: "zz", card: { usable: true, pars: PAR71, strokeIndex: NEW, yards: [] }, tees: [] };
    expect(await applySourceCard("home", "rescore", COMPARED)).toMatchObject({ ok: true });
    expect(match("m")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(prizes()).toEqual([null, "Q"]);
  });

  // The press again that finishes it is "taken from the directory, one match fails part way", below.
  it("taken from the directory, and the match cannot be worked just then: the same press after the directory's card moved is refused, and still owes it", async () => {
    const says = (strokeIndex: number[]) => void (directory.course = { id: "gca:1", name: "zz", card: { usable: true, pars: PAR71, strokeIndex, yards: [] }, tees: [] });
    says(NEW);
    broken.match = "m";
    expect((await applySourceCard("home", "rescore", COMPARED)).notFinished, "CONTROL: the match was worked").toHaveLength(1);

    broken.match = "";
    says(SI);
    expect(await applySourceCard("home", "rescore", COMPARED), "a directory card nobody was shown was taken").toMatchObject({
      ok: false,
      checkAgain: true,
      error: "The directory's card has changed since you checked it, so nothing was taken. Check source again to see the new differences.",
    });
    expect(fake.db.Course[0].strokeIndex).toBe(JSON.stringify(NEW));
    expect(match("m").holes).toBe(FOURTH);
    expect(owed()).toHaveLength(1);
  });

  it("the old card kept: the result, its signature and the prize stand", async () => {
    expect(await correct(PAR71, NEW, "keep-history")).toMatchObject({ ok: true });
    expect(match("m")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(prizes()).toEqual(["Q", "Q"]);
  });

  it("a match played on another course, and one the committee scored otherwise than its cards, are left as they were", async () => {
    addCourse(fake, "away", card(PAR71));
    addMatch("elsewhere", { round: 2, courseId: "away" });
    const tapped = halvedBut({ 2: "A" });
    addMatch("tapped", { round: 3, holes: tapped });
    expect(await correct(PAR71, NEW, "rescore")).toMatchObject({ ok: true });
    expect(match("m").holes).toBe(CORRECTED);
    expect(match("elsewhere")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(match("tapped")).toEqual({ holes: tapped, scoreStatus: "confirmed" });
  });

  it("a match of another of the club's tournaments, played there, is worked again too", async () => {
    secondTournament();
    expect(await correct(PAR71, NEW, "rescore")).toEqual({ ok: true, courseId: "home" });
    expect(match("m2")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(prizes()).toEqual([null, "Q", null]);
    expect(owed()).toEqual([]);
  });

  it("one match fails part way: the other tournament is finished, the failure is named, and saving the same card again finishes it", async () => {
    secondTournament();
    broken.match = "m";
    expect(await correct(PAR71, NEW, "rescore")).toEqual({ ok: true, courseId: "home", notFinished: ["zz medal, zz s: zz P v zz Q"] });
    expect(match("m")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(match("m2")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(prizes()).toEqual(["Q", "Q", null]);
    // What is left is on record, and is nobody's change, so the tournament's list of changes does not show it.
    expect(owed()).toHaveLength(1);
    expect((await recentChanges("e")).filter((c) => c.what.includes("courseId"))).toEqual([]);

    // The card is the one already saved, so nothing about it changes and nothing is asked.
    broken.match = "";
    expect(await correct(PAR71, NEW)).toEqual({ ok: true, courseId: "home", already: true });
    expect(match("m")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(prizes()).toEqual([null, "Q", null]);
    expect(owed()).toEqual([]);
  });

  /**
   * The other way to overwrite a card, the same promise (H13-2; the Principal Engineer's review of the #1895 CI fix, 23 Dec, 1).
   * Taken from the directory, one match fails and stays on record; the press is sent again, its answer lost, when the club
   * already holds exactly the directory's card. That is rule 4's "Saved, nothing written", and it still finishes what is owed.
   */
  it("taken from the directory, one match fails part way; the same press sent again, the club already holding that card, finishes it", async () => {
    secondTournament();
    directory.course = { id: "gca:1", name: "zz", card: { usable: true, pars: PAR71, strokeIndex: NEW, yards: [] }, tees: [] };
    broken.match = "m";
    expect(await applySourceCard("home", "rescore", COMPARED)).toEqual({ ok: true, courseId: "home", notFinished: ["zz medal, zz s: zz P v zz Q"] });
    expect(match("m")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(match("m2")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(owed()).toHaveLength(1);

    // Sent again as it was first sent: what it saw is the card before its own write, and the club now holds the directory's.
    broken.match = "";
    expect(fake.db.Course[0].strokeIndex, "CONTROL: the club does not hold the directory's card, so this is not rule 4").toBe(JSON.stringify(NEW));
    expect(await applySourceCard("home", "rescore", COMPARED)).toEqual({ ok: true, courseId: "home", already: true });
    expect(match("m"), "the press said Saved and left the match the first one could not finish on the old card").toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(prizes()).toEqual([null, "Q", null]);
    expect(owed(), "what the first press left is still on record").toEqual([]);
  });

  it("the match moves and its prize cannot be taken back: the round is named, and saving again takes the prize back", async () => {
    fake.hooks.failing = "prize.updateMany";
    expect(await correct(PAR71, NEW, "rescore")).toEqual({ ok: true, courseId: "home", notFinished: ["zz medal, zz s: its prizes and draw"] });
    expect(match("m")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(prizes()).toEqual(["Q", "Q"]);

    fake.hooks.failing = "";
    expect(await correct(PAR71, NEW)).toEqual({ ok: true, courseId: "home", already: true });
    expect(prizes()).toEqual([null, "Q"]);
    expect(owed()).toEqual([]);
  });

  it("the save is cut off as the card is written: the next one still knows which results came from the cards", async () => {
    fake.hooks.failing = "course.updateMany";
    await expect(correct(PAR71, NEW, "rescore")).rejects.toThrow("course.updateMany failed");
    fake.hooks.failing = "";
    // As a request cut off just after the card: the new index is stored and no match has been worked.
    Object.assign(fake.db.Course[0], { strokeIndex: JSON.stringify(NEW) });
    expect(await correct(PAR71, NEW)).toEqual({ ok: true, courseId: "home", already: true });
    expect(match("m")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(prizes()).toEqual([null, "Q"]);
  });

  it("somebody else corrects the card during the save: theirs stands, this one is refused in words, and it owes nothing", async () => {
    const theirs = JSON.stringify([...SI].reverse());
    meanwhile.happens = () => Object.assign(fake.db.Course[0], { strokeIndex: theirs });
    expect(await correct(PAR71, NEW, "rescore")).toEqual({ ok: false, error: expect.stringContaining("changed by somebody else") });
    expect(fake.db.Course[0].strokeIndex).toBe(theirs);
    expect(match("m")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(prizes()).toEqual(["Q", "Q"]);
    expect(owed()).toEqual([]);
  });

  /**
   * The two ways to overwrite a card, each with the same corrected index, and how each is refused over somebody else's card: Save
   * course, sent here with nothing of what it saw, in its CARD_CHANGED words; Take the directory's card, which says what Check source
   * compared, in the Check source sentence with the card now held (Golf, "Two more, 23 Dec", 1).
   */
  const doors: [string, (played: "keep-history" | "rescore") => ReturnType<typeof applySourceCard>, Record<string, unknown>][] = [
    ["by hand", (played) => correct(PAR71, NEW, played), { ok: false, error: expect.stringContaining("changed by somebody else") }],
    ["from the directory", (played) => {
      directory.course = { id: "gca:1", name: "zz", card: { usable: true, pars: PAR71, strokeIndex: NEW, yards: [] }, tees: [] };
      return applySourceCard("home", played, COMPARED);
    }, {
      ok: false,
      error: "The card of zz home was changed on another screen. Check source again before taking the directory's card.",
      changed: { pars: PAR71, strokeIndex: [...SI].reverse() },
    }],
  ];

  it.each(doors)("refused over somebody else's card, corrected %s: the screen reads the course again, so it shows theirs", async (_, save, refused) => {
    meanwhile.happens = () => Object.assign(fake.db.Course[0], { strokeIndex: JSON.stringify([...SI].reverse()) });
    expect(await save("rescore")).toEqual(refused);
    expect(screens.refreshed).toBe(1);
  });

  it.each(doors)("the old card kept, corrected %s, and somebody else's card lands first: no tournament is given the old one, and the screen reads again", async (_, save, refused) => {
    const theirs = JSON.stringify([...SI].reverse());
    meanwhile.asking = () => Object.assign(fake.db.Course[0], { strokeIndex: theirs });
    expect(await save("keep-history")).toEqual(refused);
    // Its matches are worked on the card it points at. The old card on it would part the board from them.
    expect(fake.db.Event[0]).toMatchObject({ courseId: "home", customPars: "", customStrokeIndex: "" });
    expect(fake.db.Course[0].strokeIndex).toBe(theirs);
    expect(screens.refreshed).toBe(1);
  });

  // Two things land between her question and her press: another desk's correction of the card, and the first cards of zz autumn's
  // match there. Asked the question again, she would answer it, and her next press would read the other desk's card as the old one and
  // write hers over it without her ever being told it had changed. So the card having moved is said first, and nothing is asked.
  it.each(doors)("the old card kept, corrected %s, while somebody else's card and another tournament's first match land: told the card changed, not asked again", async (_, save, refused) => {
    secondTournament();
    const m2 = fake.db.Match.find((m) => m.id === "m2")!;
    const itsCards = fake.db.MatchScorecard.filter((c) => c.matchId === "m2");
    Object.assign(m2, { holes: "[]", scoreStatus: "pending" });
    fake.db.MatchScorecard = fake.db.MatchScorecard.filter((c) => c.matchId !== "m2");
    const theirs = JSON.stringify([...SI].reverse());
    let landed = false;
    meanwhile.asking = () => {
      if (landed) return;
      landed = true;
      Object.assign(fake.db.Course[0], { strokeIndex: theirs });
      Object.assign(m2, { holes: FOURTH, scoreStatus: "confirmed" });
      fake.db.MatchScorecard.push(...itsCards);
    };
    expect(await save("keep-history")).toEqual(refused);
    expect(landed, "fixture: both landed after the question's list was made").toBe(true);
    expect(fake.db.Course[0].strokeIndex).toBe(theirs);
    for (const id of ["e", "e2"]) expect(fake.db.Event.find((e) => e.id === id)).toMatchObject({ courseId: "home", customPars: "", customStrokeIndex: "" });
    expect(match("m2")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(screens.refreshed).toBe(1);
  });

  it("the round was deleted before an unfinished save was finished: its record goes, and no prize is taken back", async () => {
    fake.hooks.failing = "course.updateMany";
    await expect(correct(PAR71, NEW, "rescore")).rejects.toThrow("course.updateMany failed");
    fake.hooks.failing = "";
    expect(owed()).toHaveLength(1);
    Object.assign(fake.db.Course[0], { strokeIndex: JSON.stringify(NEW) });
    fake.db.Match = [];
    fake.db.MatchScorecard = [];
    fake.db.Stage = [];
    expect(await correct(PAR71, NEW)).toEqual({ ok: true, courseId: "home", already: true });
    expect(prizes()).toEqual(["Q", "Q"]);
    expect(owed()).toEqual([]);
  });

  it("a completed tournament's match, its signature and its prize stand, and it is named; the live one beside it moves", async () => {
    secondTournament({ status: "completed" });
    expect(await correct(PAR71, NEW, "rescore")).toEqual({ ok: true, courseId: "home", leftAsTheyWere: [{ name: "zz autumn", why: "completed", moves: false }] });
    expect(match("m")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(match("m2")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(prizes()).toEqual([null, "Q", "Q2"]);
    // Whole, on the card it was played on: the live one is still at the course, and the completed one holds the old card itself.
    const held = (id: string) => fake.db.Event.find((e) => e.id === id);
    expect(held("e")).toMatchObject({ courseId: "home", customPars: "" });
    expect(held("e2")).toMatchObject({ courseId: null, customPars: JSON.stringify(PAR71), customStrokeIndex: JSON.stringify(SI) });
    // A save that changes nothing a result stands on names nobody.
    expect(await correct(PAR71, NEW)).toEqual({ ok: true, courseId: "home", already: true });
  });

  it("completed and in a lapsed club's archive, both: it is said to be archived, for nobody can reopen it there", async () => {
    secondTournament({ status: "completed", archivedAt: new Date("2026-12-01T10:00:00Z") });
    const stays = [{ name: "zz autumn", why: "archived", moves: false }];
    expect(await correct(PAR71, NEW)).toMatchObject({ ok: false, needsConfirm: true, rescores: ["zz medal"], stays });
    expect(await correct(PAR71, NEW, "rescore")).toEqual({ ok: true, courseId: "home", leftAsTheyWere: stays });
    expect(match("m2")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(owed()).toEqual([]);
  });

  it("a tournament completed before its match could be finished: the match stands, it is named, and nothing more is owed", async () => {
    broken.match = "m";
    expect(await correct(PAR71, NEW, "rescore")).toMatchObject({ ok: true, notFinished: [expect.stringContaining("zz P v zz Q")] });
    broken.match = "";
    Object.assign(fake.db.Event[0], { status: "completed" });
    expect(await correct(PAR71, NEW)).toEqual({ ok: true, courseId: "home", already: true, leftAsTheyWere: [{ name: "zz medal", why: "completed", moves: "no-card" }] });
    expect(match("m")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(prizes()).toEqual(["Q", "Q"]);
    expect(owed()).toEqual([]);
  });

  it("a tournament in a lapsed club's archive stands as it was and is named, and it still does when the club has renewed", async () => {
    secondTournament({ archivedAt: new Date("2026-12-01T10:00:00Z") });
    expect(await correct(PAR71, NEW, "rescore")).toEqual({ ok: true, courseId: "home", leftAsTheyWere: [{ name: "zz autumn", why: "archived", moves: false }] });
    expect(match("m")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(match("m2")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(prizes()).toEqual([null, "Q", "Q2"]);
    // Kept on the card it was signed on, so nothing in it is left to be worked.
    expect(owed()).toEqual([]);

    Object.assign(fake.db.Event.find((e) => e.id === "e2")!, { archivedAt: null });
    expect(await correct(PAR71, NEW)).toEqual({ ok: true, courseId: "home", already: true });
    expect(match("m2")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(prizes()).toEqual([null, "Q", "Q2"]);
  });

  // The row above is archived BEFORE the press, so it is kept whole on the old card and none of its matches is ever on record. This one
  // was live when Re-score was answered for it, and one match could not be worked just then: the club lapses before the next save.
  // Read-only in the archive, so it stays as it is and is named; still owed, so the save after the club renews works it on the new card,
  // the stroke on the 1st (all square), and its winner's prize is asked about again.
  it("a live tournament's match could not be worked, and the club lapses before it is: it stands and is named, and the save after the renewal finishes it", async () => {
    secondTournament();
    broken.match = "m2";
    expect(await correct(PAR71, NEW, "rescore")).toEqual({ ok: true, courseId: "home", notFinished: [expect.stringContaining("zz P2 v zz Q2")] });
    expect([match("m"), match("m2")], "fixture: the live one moved, the other did not").toEqual([{ holes: CORRECTED, scoreStatus: "pending" }, { holes: FOURTH, scoreStatus: "confirmed" }]);
    expect(owed(), "fixture: what was not worked is on record").toHaveLength(1);
    broken.match = "";

    const autumn = fake.db.Event.find((e) => e.id === "e2")!;
    Object.assign(autumn, { archivedAt: new Date("2026-12-01T10:00:00Z") });
    expect(await correct(PAR71, NEW)).toEqual({ ok: true, courseId: "home", already: true, leftAsTheyWere: [{ name: "zz autumn", why: "archived", moves: "no-card" }] });
    expect(match("m2")).toEqual({ holes: FOURTH, scoreStatus: "confirmed" });
    expect(prizes()).toEqual([null, "Q", "Q2"]);
    expect(owed(), "still owed: nobody has worked it").toHaveLength(1);

    Object.assign(autumn, { archivedAt: null });
    expect(await correct(PAR71, NEW)).toEqual({ ok: true, courseId: "home", already: true });
    expect(match("m2")).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
    expect(prizes()).toEqual([null, "Q", null]);
    expect(owed()).toEqual([]);
  });

  /**
   * LB-K3, the twin of Take the directory's card's LB-S3b (the review of the join, 23 Dec, finding 1). Two desks correct the same
   * hole. A is asked about the scored rounds; B saves the same correction and answers Re-score; A answers Keep. The club holds
   * exactly what A sends, so the press is Saved and writes nothing (rule 4): it kept nothing, and B's re-scored rounds stand.
   */
  it("LB-K3 desk A answers Keep after desk B saved the same correction with Re-score: nothing written, and A is not told the scored rounds kept their card", async () => {
    // As the screen sends an edit of the stroke indexes alone, and the card both desks opened.
    const press = (played?: "keep-history" | "rescore") =>
      saveClubCourse(saw({ id: "home", name: "zz home", strokeIndex: NEW, ...(played ? { played } : {}) }, { pars: PAR71, strokeIndex: SI }));
    expect(await press(), "fixture: desk A is asked").toMatchObject({ ok: false, needsConfirm: true });
    const theirs = await press("rescore");
    expect(theirs, "a press that wrote the card answered as if the club already held it").toEqual({ ok: true, courseId: "home" });
    expect(match("m"), "fixture: desk B's Re-score moved the match").toEqual({ holes: CORRECTED, scoreStatus: "pending" });

    // Kept, then the same press sent once more.
    for (const time of ["answered", "sent again"]) {
      const said = await press("keep-history");
      expect(said, time).toEqual({ ok: true, courseId: "home", already: true });
      expect(match("m"), time).toEqual({ holes: CORRECTED, scoreStatus: "pending" });
      expect(fake.db.Event[0], time).toMatchObject({ courseId: "home", customPars: "", customStrokeIndex: "" });
      const notice = noticeSaveShows(said, "keep-history", "zz home");
      expect(notice, "the screen says the scored rounds keep their card, and desk B re-scored them").not.toContain(afterKeepWords({ kept: true }));
      expect(notice).toBe("zz home saved to the club library.");
    }
  });

  it("the old card kept: no match is listed, worked or left on record, and the tournament holds the card it was signed on", async () => {
    let listed = 0;
    meanwhile.happens = () => void (listed += 1);
    expect(await correct(PAR71, NEW, "keep-history")).toEqual({ ok: true, courseId: "home", kept: true });
    expect(listed).toBe(0);
    expect(owed()).toEqual([]);
    expect(fake.db.Event[0]).toMatchObject({ courseId: null, customPars: JSON.stringify(PAR71), customStrokeIndex: JSON.stringify(SI) });
  });

  it("the Courses screen says both in words, and neither when there is nothing to say", () => {
    expect(notFinishedWords({ notFinished: ["zz medal, zz s: zz P v zz Q"] }, "Save course")).toBe(
      "The card is saved, but this could not be worked again just now: zz medal, zz s: zz P v zz Q. Press Save course again to finish it.",
    );
    const over = (name: string, moves: false | "away" | "no-card", why: "completed" | "archived" = "completed") => ({ name, why, moves });
    const after = (...leftAsTheyWere: ReturnType<typeof over>[]) => leftAsTheyWereWords({ leftAsTheyWere });
    expect(after(over("zz Spring Medal", false))).toBe("Nothing changed in zz Spring Medal: it is completed.");
    expect(after(over("zz Spring Medal", false, "archived"))).toBe("Nothing changed in zz Spring Medal: it is archived.");
    expect(after(over("zz Spring Medal", false), over("zz Autumn Medal", false))).toBe("Nothing changed in zz Spring Medal and zz Autumn Medal: they are completed.");
    expect(after(over("zz Autumn Cup", "away"))).toBe(
      "zz Autumn Cup is completed. Its match results stay as they were. Its other results, prizes and side games are now worked out on the new card.",
    );
    expect(after(over("zz Autumn Cup", "no-card", "archived"))).toContain("zz Autumn Cup is archived. Its match results stay as they were.");
    expect([notFinishedWords({}, "Save course"), leftAsTheyWereWords({})]).toEqual(["", ""]);
  });

  it("settled side games that came out differently are counted and their tournament named, one game and several", () => {
    expect(sideGamesMovedWords("zz Spring Medal", 1)).toBe("1 side game in zz Spring Medal came out differently. Open its Winners & money to see what is left to pay.");
    expect(sideGamesMovedWords("zz Spring Medal", 2)).toBe("2 side games in zz Spring Medal came out differently. Open its Winners & money to see what is left to pay.");
    expect(sideGamesMovedOnRecord(1)).toBe("The course card was corrected; 1 side game was worked out again and came out differently");
    expect(sideGamesMovedOnRecord(3)).toBe("The course card was corrected; 3 side games were worked out again and came out differently");
  });

  it("the question says why a card cannot be kept, each tournament under its own reason", () => {
    const [away, noCard] = [
      "zz Autumn Cup was played on this course away from its own course, so it cannot keep the old card. Re-score it, or add the corrected card as a new course.",
      "zz Spring Medal was scored with no course card, so it has no old card to keep. Re-score gives it this card. To leave every result as it is, add this card as a new course instead.",
    ];
    expect(cannotKeepWords({ away: ["zz Autumn Cup"], noCard: [] })).toBe(away);
    expect(cannotKeepWords({ away: [], noCard: ["zz Spring Medal"] })).toBe(noCard);
    expect(cannotKeepWords({ away: ["zz Autumn Cup"], noCard: ["zz Spring Medal"] })).toBe(`${noCard} ${away}`);
    expect(cannotKeepWords({ away: [], noCard: ["zz Spring Medal", "zz Autumn Medal"] })).toBe(
      "zz Spring Medal and zz Autumn Medal were scored with no course card, so they have no old card to keep. Re-score gives them this card. To leave every result as it is, add this card as a new course instead.",
    );
    expect(cannotKeepWords({ away: [], noCard: ["zz Spring Medal"] }, true)).toContain("so it has no old card to keep. Nothing was saved. Re-score gives it this card.");
    expect(cannotKeepWords({ away: [], noCard: [] })).toBe("");
    // Golf's words for a card with pars and no stroke index (24 Dec 2026), of one, of several, and where Keep was sent all the same.
    const noIndex = "zz day was scored on a card with no stroke index, so it has no old card to keep. Re-score gives it this card. The scores entered stay as they are.";
    expect(cannotKeepWords({ away: [], noCard: [], noIndex: ["zz day"] })).toBe(noIndex);
    expect(cannotKeepWords({ away: [], noCard: [], noIndex: ["zz day", "zz cup"] })).toBe(
      "zz day and zz cup were scored on a card with no stroke index, so they have no old card to keep. Re-score gives them this card. The scores entered stay as they are.",
    );
    expect(cannotKeepWords({ away: [], noCard: [], noIndex: ["zz day"] }, true)).toBe(
      "zz day was scored on a card with no stroke index, so it has no old card to keep. Nothing was saved. Re-score gives it this card. The scores entered stay as they are.",
    );
    expect(cannotKeepWords({ away: ["zz Autumn Cup"], noCard: ["zz Spring Medal"], noIndex: ["zz day"] })).toBe(`${noIndex} ${noCard} ${away}`);
  });

  it("the question says what becomes of a tournament that is over, and after Keep which rounds are on which card", () => {
    expect(staysWords([{ name: "zz Spring Medal", why: "completed", moves: false }])).toEqual([
      "zz Spring Medal is completed, so its results, prizes, side games and season points stay as they are, on the card it was played on. If that card was wrong on the day, reopen the tournament first.",
    ]);
    expect(staysWords([{ name: "zz Spring Medal", why: "archived", moves: false }])).toEqual([
      "zz Spring Medal is archived, so its results, prizes, side games and season points stay as they are.",
    ]);
    expect(staysWords([{ name: "zz Autumn Cup", why: "completed", moves: "away" }, { name: "zz Winter Cup", why: "completed", moves: "no-card" }])).toEqual([
      "zz Autumn Cup is completed, but it was played on this course away from its own course. Its match results stay. Its other results, prizes and side games are worked out again on the new card. To leave them as they are, add this card as a new course instead.",
      "zz Winter Cup is completed. Its match results stay. Its other results, prizes and side games are worked out again on the new card. To leave them as they are, add this card as a new course instead.",
    ]);
    // It waited for a stroke index, so it has no result to be left as it is (golf ruling, 24 Dec 2026).
    expect(staysWords([{ name: "zz day", why: "completed", moves: "no-index" }])).toEqual([
      "zz day is completed. Its match results stay. Its other results, prizes and side games are worked out on the new card.",
    ]);
    expect(staysWords()).toEqual([]);
    expect(afterKeepWords({ kept: true, stillToPlay: true })).toBe("Every round with a score in it keeps the card it was scored on. Rounds still to play use the corrected card.");
    expect(afterKeepWords({ kept: true })).toBe("Every round with a score in it keeps the card it was scored on.");
    // Golf ruling, 24 Dec 2026, batch b, row 1: the first only where this press kept a round on its old card, and each alone where it is true.
    expect(afterKeepWords({ stillToPlay: true })).toBe("Rounds still to play use the corrected card.");
    expect(afterKeepWords({})).toBe("");
  });
});

describe("a set of tees added while a match's venue is named (H13-8)", () => {
  it("comes after the course's own sets, so the next round is still priced off Gold: 13, not 18", async () => {
    addCourse(fake, "home", card(PAR71));
    addTee(fake, "gold", "home", { name: "Gold", courseRating: 70.1, slopeRating: 125, position: 0 });
    addPlayer(fake, "P", { handicap: 12.4 });
    addPlayer(fake, "Q", { handicap: 0 });
    Object.assign(fake.db.Stage[0], { type: "Round Robin", format: "Match Play" });
    addRound(fake, "s2", { position: 1 });
    fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "P", playerBId: "Q" });
    expect(await round("s2")).toEqual({ par: 71, off: 13 });
    expect(await nameMatchVenue("m", { courseId: "home", tee: { name: "Back", courseRating: 73.5, slopeRating: 139 } })).toMatchObject({ ok: true });
    expect(fake.db.Tee.map((t) => [t.name, t.position])).toEqual([["Gold", 0], ["Back", 1]]);
    expect(await round("s2")).toEqual({ par: 71, off: 13 });
  });
});

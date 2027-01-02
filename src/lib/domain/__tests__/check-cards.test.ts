import { describe, it, expect } from "vitest";
import { CHANGED_WHILE_READING, agreedToClose, checkCards, closeAsks, type CheckCards, type CheckCardsFacts } from "../check-cards";
import { matchIsDone } from "../absent-pair";
import { cardsReturned, cardsReturnedLine, sidesReturned, type CardsReturned } from "../cards-returned";
import { closingWords, heldRoundWords, matchesState } from "../closing-words";
import { MARKED_OUT_WORDS } from "../missing-cards";
import { roundCloseCheck, type RoundCloseFacts } from "../tournament-status";
import { readSource } from "../../__tests__/source";

/**
 * CHECK CARDS & CLOSE: ONE PURE RULE (S8, C1). The rows are worked from the engineer's paper (its part A4 is the signature), the screen's
 * paper, the golf rulings and what the screens say today, and never from the rule's own file.
 *
 * `src/lib/domain/check-cards.ts` exports the types of A4 and four names, and nothing else a person or a screen reads:
 *
 *   checkCards(f: CheckCardsFacts): CheckCards                    a value for every state; it never answers null
 *   closeAsks(cutAsk: string, check: { refuse: string } | { ask: string } | null): string
 *   agreedToClose(agreed: unknown, asks: string): boolean
 *   CHANGED_WHILE_READING
 *
 *   CheckCardsFacts  round, kind, closeOffered, closed, locked, cards, inSides, matches, held, nextRound, makesCut, league, tickGoesWhenOpened
 *   CheckCards       state, title, band, stateLine, cardsIn, lines, dock, reopen, anyway, awayNote, whatClosingDoes
 *
 * WHICH RULE DECIDES WHAT, and who asks it. The page hands over answers already given; the rule works none of them out again:
 *   the page   `cards` is `cardsReturned(the round's field, its cards, who is marked out)`: the field has nobody who has withdrawn, and after a
 *              cut only the players through (`strokeCutField`). `matches[].done` is `matchIsDone(m, m.startHole)`, and `disputed` is the
 *              match's own status, a match over or not. `closeOffered` is
 *              `closingTickShown`, `kind` is `closingKind`, `held` is `heldRoundWords`, `locked` is `lockRefusalWords`
 *   the page   a casual round, one scored by hand and one not under way: nothing is drawn, so the rule is not asked
 *   the rule   the state, the order, the presses and every word; `cardsReturnedLine`, `notReturnedWords`, `matchesState`, `closingWords` and
 *              `MARKED_OUT_WORDS` stay the one place for their own words
 *   the server the question and every refusal: `closeAsks` joins it in one place, and `agreedToClose` says whether a yes answers it
 *   the screen which row is open, the sentence last sent, and typing on this device that is not saved
 *
 * A ROUND PLAYED IN SIDES (Golf's ruling 8, 1 Jan 2027, over the Open state of 28 Dec) hands over one line for each side, counted as Home
 * counts them: `sidesReturned` of the state's own `sidesOwed`. Nothing stored says a side's card is signed or disputed, so a side is
 * back when its card is whole, and such a round is Waiting, Ready or Closed and never To settle.
 */

const strokes = (n: number) => JSON.stringify([...Array(n).fill(4), ...Array(18 - n).fill(null)]);
const holes = (played: string) => JSON.stringify([...played.split(""), ...Array(18 - played.length).fill(null)]);

type Player = { id: string; name: string };
const player = (name: string): Player => ({ id: `zz-${name.toLowerCase()}`, name: `Zz ${name}` });
const [ANN, BO, CY, DI, EVE, FAY, GUS, HAL] = ["Ann", "Bo", "Cy", "Di", "Eve", "Fay", "Gus", "Hal"].map(player);
const FOUR = [ANN, BO, CY, DI];

const card = (p: Player, status: string, n = 18) => ({ playerId: p.id, status, strokes: strokes(n) });
const signed = (...who: Player[]) => who.map((p) => card(p, "certified"));
/** The cards as the page hands them over: the one rule's own answer, for this field. */
const cardsOf = (field: readonly Player[], cards: ReturnType<typeof card>[], markedOut: readonly Player[] = []): CardsReturned =>
  cardsReturned(field, cards, new Set(markedOut.map((p) => p.id)));

/** A medal of four, live, every card signed: each row changes what it is about. */
const medal = (over: Partial<CheckCardsFacts> = {}): CheckCardsFacts => ({
  round: "Round 1",
  kind: "stroke",
  closeOffered: true,
  closed: false,
  locked: "",
  cards: cardsOf(FOUR, signed(...FOUR)),
  inSides: false,
  matches: null,
  held: "",
  nextRound: "",
  makesCut: false,
  league: false,
  tickGoesWhenOpened: false,
  ...over,
});
/** One card of the four not back: Di has none. */
const oneOut = cardsOf(FOUR, signed(ANN, BO, CY));
const disputedDi = cardsOf(FOUR, [...signed(ANN, BO, CY), card(DI, "disputed")]);

const M = (id: string, label: string, done: boolean, disputed = false) => ({ id, label, done, disputed });
const matchRound = (matches: CheckCardsFacts["matches"], over: Partial<CheckCardsFacts> = {}) => medal({ kind: "match", cards: null, matches, ...over });
const TWO_DONE = [M("zz-m1", "Zz Ann v Zz Bo", true), M("zz-m2", "Zz Cy v Zz Di", true)];
/** The second result disputed: over, and somebody says it is wrong (`Match.scoreStatus` is "disputed"). */
const ONE_DISPUTED = [TWO_DONE[0], M("zz-m2", "Zz Cy v Zz Di", true, true)];
const ONE_OUT = [TWO_DONE[0], M("zz-m3", "Zz Eve v Zz Fay", false), TWO_DONE[1]];
/** A side as the loader counts it: how many holes are in, and whether its card is whole. */
const side = (name: string, holes: number, cardIn = holes === 18) => ({ teamId: `zz-${name}`, name: `Zz ${name}`, holes, cardIn });
const sides = (of: ReturnType<typeof side>[], over: Partial<CheckCardsFacts> = {}) => medal({ cards: sidesReturned(of), inSides: true, ...over });

const CLOSE = { label: "Close Round 1", act: "close" };
const WITHOUT = { label: "Close Round 1 without them", act: "close" };
const REOPEN = { label: "Reopen Round 1", act: "reopen" };

describe("the states of a round's cards, and what the dock offers in each", () => {
  it("waiting: how many are back and how many to come, a clock line, no filled press, and the way to close without them", () => {
    const a = checkCards(medal({ cards: oneOut }));
    expect(a).toMatchObject({ state: "waiting", title: "Check cards & close", band: "Waiting", stateLine: "3 of 4 cards returned. 1 to come." });
    expect(a.dock).toEqual({ says: "Waiting for 1 card.", waiting: true, filled: null, second: WITHOUT });
    expect(a.anyway, "the filled press of the server's question").toBe("Close Round 1 anyway");
    const two = checkCards(medal({ cards: cardsOf(FOUR, signed(ANN, BO)) }));
    expect(two.stateLine).toBe("2 of 4 cards returned. 2 to come.");
    expect(two.dock!.says).toBe("Waiting for 2 cards.");
    // Nobody has played a hole: the whole field is to come, and closing it is still hers to ask for (the server asks first).
    const nobody = checkCards(medal({ cards: cardsOf(FOUR, []) }));
    expect(nobody).toMatchObject({ state: "waiting", stateLine: "0 of 4 cards returned. 4 to come." });
    expect(nobody.dock!.second).toEqual(WITHOUT);
  });

  it("ready: every card returned, no list, and the one filled Close, named for the round", () => {
    const a = checkCards(medal());
    expect(a).toMatchObject({ state: "ready", band: "Ready", stateLine: "4 of 4 cards returned.", lines: [], reopen: null });
    expect(a.dock).toEqual({ says: "Next: close Round 1. The public board will then read Final.", waiting: false, filled: CLOSE, second: null });
  });

  it("to settle: the filled press opens the disputed card, and there is no way to close at all", () => {
    const a = checkCards(medal({ cards: disputedDi }));
    expect(a).toMatchObject({ state: "to-settle", band: "To settle", stateLine: "3 of 4 cards returned. 1 result is disputed." });
    expect(a.dock).toEqual({
      says: "Next: settle Zz Di’s card.",
      waiting: false,
      filled: { label: "Open Zz Di’s card", act: "open-card", id: "zz-di" },
      second: null,
    });
  });

  it("to settle, three of them: opens the first of 3, in the field's order", () => {
    const a = checkCards(medal({ cards: cardsOf(FOUR, [card(DI, "disputed"), card(BO, "disputed"), card(CY, "disputed"), ...signed(ANN)]) }));
    expect(a.stateLine).toBe("1 of 4 cards returned. 3 results are disputed.");
    expect(a.dock!.filled).toEqual({ label: "Open the first of 3", act: "open-card", id: "zz-bo" });
    expect(a.dock!.second).toBeNull();
  });

  it("closed: says so, lists nobody, and the only press is Reopen, a line of the card and not the dock's", () => {
    const a = checkCards(medal({ closed: true, cards: oneOut }));
    expect(a).toMatchObject({ state: "closed", band: "Closed", stateLine: "Round 1 is closed. The public board reads Final.", lines: [], dock: null });
    expect(a.reopen).toEqual(REOPEN);
    // CONTROL: open, there is nothing to reopen.
    expect(checkCards(medal({ cards: oneOut })).reopen).toBeNull();
  });
});

describe("the list", () => {
  it("is the disputed card first, then who has no card, then holes in and not signed, each kind in the field's order", () => {
    const field = [ANN, BO, CY, DI, EVE, FAY];
    const a = checkCards(medal({ cards: cardsOf(field, [card(ANN, "entered", 9), ...signed(FAY), card(DI, "disputed"), card(EVE, "entered", 1)]) }));
    expect(a, "a dispute leads however many are still to come").toMatchObject({ state: "to-settle", stateLine: "1 of 6 cards returned. 1 result is disputed." });
    expect(a.dock!.second).toBeNull();
    expect(a.lines).toEqual([
      { id: "zz-di", what: "card", name: "Zz Di", says: "Disputed: waits on a ruling", state: "disputed", opens: "card", warn: true },
      { id: "zz-bo", what: "card", name: "Zz Bo", says: "No card yet", state: "none", opens: "here", warn: false },
      { id: "zz-cy", what: "card", name: "Zz Cy", says: "No card yet", state: "none", opens: "here", warn: false },
      { id: "zz-ann", what: "card", name: "Zz Ann", says: "9 holes in, not signed or approved yet", state: "writing", opens: "card", warn: false },
      { id: "zz-eve", what: "card", name: "Zz Eve", says: "1 hole in, not signed or approved yet", state: "writing", opens: "card", warn: false },
    ]);
  });

  it("goes to the top when a card is flagged after it was signed, and is on no list while the signature stands", () => {
    const flagged = checkCards(medal({ cards: cardsOf(FOUR, [card(ANN, "entered", 3), card(BO, "disputed"), ...signed(CY, DI)]) }));
    expect(flagged.lines.map((l) => [l.name, l.state])).toEqual([["Zz Bo", "disputed"], ["Zz Ann", "writing"]]);
    expect(checkCards(medal()).lines).toEqual([]);
  });

  it("counts a signed card and one the committee has accepted alike: both are returned, and neither is on the list", () => {
    const a = checkCards(medal({ cards: cardsOf(FOUR, [card(ANN, "certified"), card(BO, "approved"), card(CY, "entered"), card(DI, "approved")]) }));
    expect(a.stateLine).toBe("3 of 4 cards returned. 1 to come.");
    expect(a.lines.map((l) => [l.name, l.state])).toEqual([["Zz Cy", "writing"]]);
  });

  it("hands over all of it, however long: the six drawn first are the screen's", () => {
    const field = Array.from({ length: 24 }, (_, i) => player(`P${i + 1}`));
    const a = checkCards(medal({ cards: cardsOf(field, signed(field[0], field[1])) }));
    expect(a.lines).toHaveLength(22);
    expect(a.stateLine).toBe("2 of 24 cards returned. 22 to come.");
  });
});

describe("one count, said one way: a card is returned, and never in", () => {
  it("says 6 of 8 cards returned over 6 signed, one with 18 holes typed and no signature, and one with nothing", () => {
    const field = [ANN, BO, CY, DI, EVE, FAY, GUS, HAL];
    const cards = cardsOf(field, [...signed(ANN, BO, CY, DI, EVE, FAY), card(GUS, "entered", 18)]);
    const a = checkCards(medal({ cards }));
    expect(a.cardsIn).toBe("6 of 8 cards returned");
    expect(a.cardsIn, "the one string Home's line has too").toBe(cardsReturnedLine(cards));
    expect(a).toMatchObject({ state: "waiting", stateLine: "6 of 8 cards returned. 2 to come." });
    expect(a.lines.map((l) => l.says)).toEqual(["No card yet", "18 holes in, not signed or approved yet"]);
  });

  it("begins the state line with that string while cards are counted, whatever the state, and says one card in the singular", () => {
    for (const cards of [oneOut, disputedDi, cardsOf(FOUR, signed(...FOUR))]) {
      const a = checkCards(medal({ cards }));
      expect(a.cardsIn).toBe(cardsReturnedLine(cards));
      expect(a.stateLine.startsWith(`${a.cardsIn}.`)).toBe(true);
    }
    expect(checkCards(medal({ cards: cardsOf([ANN], signed(ANN)) })).stateLine).toBe("1 of 1 card returned.");
    // A round of matches has its own count there; where nothing is counted there is no such string.
    expect(checkCards(matchRound(ONE_OUT)).cardsIn).toBe(matchesState(false, 2, 3, "Round 1"));
    expect(checkCards(matchRound([])).cardsIn).toBe("");
  });
});

describe("a player who has left, one away for the week, and a round with a cut", () => {
  it("a lost card found and a no-show marked Withdrew: 22 of 24, then 23 of 23 and ready, with the cut on the button", () => {
    const field = Array.from({ length: 24 }, (_, i) => player(`P${i + 1}`));
    const [casey, sam, ...rest] = field;
    const before = checkCards(medal({ cards: cardsOf(field, signed(...rest)), makesCut: true }));
    expect(before).toMatchObject({ state: "waiting", stateLine: "22 of 24 cards returned. 2 to come." });
    expect(before.dock!.second, "closing without them says nothing of the cut").toEqual(WITHOUT);
    const after = checkCards(medal({ cards: cardsOf(field.filter((p) => p !== casey), signed(sam, ...rest)), makesCut: true }));
    expect(after).toMatchObject({ state: "ready", stateLine: "23 of 23 cards returned." });
    expect(after.dock!.filled).toEqual({ label: "Close Round 1 and make the cut", act: "close" });
  });

  it("owes no card from a player marked out for the week, and in a league says once where the marking is", () => {
    const cards = cardsOf(FOUR, signed(ANN, BO), [DI]);
    const a = checkCards(medal({ round: "Week 3", league: true, cards }));
    expect(a.lines.map((l) => l.name)).toEqual(["Zz Cy"]);
    expect(a.stateLine).toBe("2 of 3 cards returned. 1 to come.");
    expect(a.awayNote).toBe(MARKED_OUT_WORDS);
    // CONTROL: not a league, nobody can be marked out for a week, and it is not said.
    expect(checkCards(medal({ cards })).awayNote).toBe("");
  });

  it("after a cut waits only for the players who came through, and is ready when both of theirs are back", () => {
    const through = [ANN, CY];
    expect(checkCards(medal({ round: "Round 2", cards: cardsOf(through, [...signed(ANN), card(CY, "entered", 0)]) })).lines.map((l) => [l.name, l.state])).toEqual([["Zz Cy", "none"]]);
    expect(checkCards(medal({ round: "Round 2", cards: cardsOf(through, signed(ANN, CY)) }))).toMatchObject({ state: "ready", stateLine: "2 of 2 cards returned." });
  });
});

describe("a round of matches says match, never card", () => {
  it("waiting: 2 of 3 matches finished, the one still out opens its match, and Close without them is there", () => {
    const a = checkCards(matchRound(ONE_OUT));
    expect(a).toMatchObject({ state: "waiting", title: "Check matches & close", band: "Waiting", stateLine: "2 of 3 matches finished." });
    expect(a.lines).toEqual([{ id: "zz-m3", what: "match", name: "Zz Eve v Zz Fay", says: "Not finished", state: "unfinished", opens: "match", warn: false }]);
    expect(a.dock).toEqual({ says: "Waiting for 1 match.", waiting: true, filled: null, second: WITHOUT });
    expect(checkCards(matchRound([ONE_OUT[1], M("zz-m4", "Zz Gus v Zz Hal", false)])).dock!.says).toBe("Waiting for 2 matches.");
  });

  it("ready: all of them finished, and the same filled Close", () => {
    const a = checkCards(matchRound(TWO_DONE));
    expect(a).toMatchObject({ state: "ready", stateLine: "All 2 matches finished.", lines: [] });
    expect(a.dock).toEqual({ says: "Next: close Round 1. The public board will then read Final.", waiting: false, filled: CLOSE, second: null });
    expect(checkCards(matchRound([TWO_DONE[0]])).stateLine).toBe("The match is finished.");
  });

  it("to settle: a disputed result leads though every match is over, its press opens the match, and there is no way to close", () => {
    const a = checkCards(matchRound(ONE_DISPUTED));
    expect(a).toMatchObject({ state: "to-settle", band: "To settle", stateLine: "All 2 matches finished. 1 result is disputed." });
    expect(a.lines).toEqual([{ id: "zz-m2", what: "match", name: "Zz Cy v Zz Di", says: "Disputed: waits on a ruling", state: "disputed", opens: "match", warn: true }]);
    expect(a.dock).toEqual({ says: "Next: settle Zz Cy v Zz Di.", waiting: false, filled: { label: "Open Zz Cy v Zz Di", act: "open-match", id: "zz-m2" }, second: null });
    // CONTROL: the ruling given, the same round is ready.
    expect(checkCards(matchRound(TWO_DONE)).state).toBe("ready");
  });

  it("to settle: disputed matches are put over the ones still out, two of them open the first of 2, and a held week has no Close now", () => {
    const a = checkCards(matchRound([ONE_OUT[1], ...ONE_DISPUTED, M("zz-m5", "Zz Gus v Zz Hal", false, true)]));
    expect(a.lines.map((l) => [l.id, l.state])).toEqual([["zz-m2", "disputed"], ["zz-m5", "disputed"], ["zz-m3", "unfinished"]]);
    expect(a.stateLine).toBe("2 of 4 matches finished. 2 results are disputed.");
    expect(a.dock!.filled).toEqual({ label: "Open the first of 2", act: "open-match", id: "zz-m2" });
    const held = checkCards(matchRound(ONE_DISPUTED, { held: "Round 2 opens on Thu 7 Jan." }));
    expect(held.state).toBe("to-settle");
    expect(held.dock!.second).toBeNull();
  });

  it("counts what the page was told is done: 3 and 2, conceded, neither pair there, 3 up off the 10th; and not one nobody has opened", () => {
    const none = { forfeitedBy: null, resultOnly: null, absentSide: null, startHole: 1 };
    const stored = [
      { id: "zz-won", ...none, holes: holes("AAA" + "H".repeat(13)) },
      { id: "zz-conceded", ...none, holes: holes(""), forfeitedBy: "zz-di" },
      { id: "zz-nobody", ...none, holes: holes(""), absentSide: "both" },
      { id: "zz-off-10", ...none, holes: JSON.stringify([..."HHHHHHH", null, null, ..."AAAHHHHHH"]), startHole: 10 },
      { id: "zz-unopened", ...none, holes: "[]" },
    ];
    const a = checkCards(matchRound(stored.map((m) => M(m.id, m.id, matchIsDone(m, m.startHole)))));
    expect(a).toMatchObject({ state: "waiting", stateLine: "4 of 5 matches finished." });
    expect(a.lines.map((l) => l.id)).toEqual(["zz-unopened"]);
  });

  it("is never ready with no match drawn: nothing left to play is not everything played", () => {
    const a = checkCards(matchRound([]));
    expect(matchesState(false, 0, 0, "Round 1"), "what the screen says of it today").toBe("Open");
    expect(a).toMatchObject({ state: "open", stateLine: "Round 1 is open." });
    expect(a.dock).toEqual({ says: "No match is drawn in Round 1 yet.", waiting: false, filled: null, second: CLOSE });
  });

  it("has no word card anywhere in it, in any state", () => {
    const every = [ONE_OUT, TWO_DONE, ONE_DISPUTED].flatMap((m) => [{}, { closed: true }, { held: "Week 1 opens on Thu 7 Jan." }].map((over) => checkCards(matchRound(m, over))));
    for (const a of every) expect(JSON.stringify(a), a.state).not.toMatch(/\bcards?\b/i);
    // CONTROL: a medal says it, so the pattern can see one ("opens": "card" is not read here, as no line of a match has it).
    expect(JSON.stringify(checkCards(medal()))).toMatch(/\bcards?\b/i);
  });
});

describe("a league round held by the next round's day", () => {
  const words = (finished: number, total: number) => heldRoundWords({ round: "Round 1", finished, total, next: "Round 2", nextDay: "Thu 7 Jan" });

  it("every match in: What's next's sentence word for word, a clock, no filled press, and Close Round 1 now", () => {
    const a = checkCards(matchRound(TWO_DONE, { held: words(2, 2), nextRound: "Round 2" }));
    expect(a).toMatchObject({ state: "held", stateLine: "Round 1: all 2 matches finished. Round 2 opens on Thu 7 Jan, or sooner if you close Round 1.", lines: [] });
    // The UX Writer's signed line: the next round by the name the sentence over it has just given it.
    expect(a.dock).toEqual({ says: "Waiting for Round 2’s day.", waiting: true, filled: null, second: { label: "Close Round 1 now", act: "close" } });
    // CONTROL: with nothing holding it, the same round is ready.
    expect(checkCards(matchRound(TWO_DONE)).state).toBe("ready");
  });

  it("a match still out: Waiting, with the same sentence, and Close without them", () => {
    const a = checkCards(matchRound(ONE_OUT, { held: words(2, 3) }));
    expect(a).toMatchObject({ state: "waiting", band: "Waiting", stateLine: words(2, 3) });
    expect(a.lines.map((l) => l.id)).toEqual(["zz-m3"]);
    expect(a.dock!.second).toEqual(WITHOUT);
  });

  it("closed, the league is held no longer and nothing of it is said", () => {
    expect(checkCards(matchRound(TWO_DONE, { held: words(2, 2), closed: true }))).toMatchObject({ state: "closed", stateLine: "Round 1 is closed. The public board reads Final." });
  });
});

describe("each other kind of round", () => {
  it("a points round is said to be marked as played, for closing it changes nobody's place", () => {
    const a = checkCards(medal({ kind: "points" }));
    expect(a.dock).toEqual({ says: "Next: close Round 1. Marks the round as played.", waiting: false, filled: CLOSE, second: null });
    expect(a.whatClosingDoes).toBe(closingWords("points", false).whole);
    // The Rounds screen's words, but for the tick: there is none here.
    const leftOpen = (kind: "stroke" | "match") => closingWords(kind, false).whole.replace("Leave it unticked while", "Leave it open while");
    expect(checkCards(medal()).whatClosingDoes).toBe(leftOpen("stroke"));
    expect(checkCards(matchRound(TWO_DONE)).whatClosingDoes).toBe(leftOpen("match"));
    for (const f of [medal(), matchRound(TWO_DONE), medal({ kind: "points" })]) expect(checkCards(f).whatClosingDoes).not.toMatch(/tick/);
  });

  it("a four-ball is counted in sides, one line for each (Golf's twelve, by hand): 10 of 12, and never 20 of 24", () => {
    // 24 players in 12 sides: ten cards whole, Park & Heath with 14 holes, Lund & Reed with none.
    const ten = Array.from({ length: 10 }, (_, i) => side(`${i + 1}`, 18));
    const a = checkCards(sides([side("Park & Heath", 14), ...ten, side("Lund & Reed", 0)]));
    expect(a).toMatchObject({ state: "waiting", title: "Check cards & close", band: "Waiting", stateLine: "10 of 12 cards returned. 2 to come.", awayNote: "" });
    expect(a.lines, "nobody's card first, then the one being written; nothing says signed, and no Withdrew is behind it").toEqual([
      { id: "zz-Lund & Reed", what: "side", name: "Zz Lund & Reed", says: "No card yet", state: "none", opens: "side", warn: false },
      { id: "zz-Park & Heath", what: "side", name: "Zz Park & Heath", says: "14 holes in", state: "writing", opens: "side", warn: false },
    ]);
    expect(a.dock).toEqual({ says: "Waiting for 2 cards.", waiting: true, filled: null, second: WITHOUT });
    expect(checkCards(sides([side("A", 1), ...ten])).lines[0].says).toBe("1 hole in");
    // A best two of three with a ball short at the 18th has 18 holes begun and is not back: the loader's answer, never the holes.
    expect(checkCards(sides([side("A", 18, false), ...ten])).stateLine).toBe("10 of 11 cards returned. 1 to come.");
  });

  it("sides: every card whole is Ready, closed it is reopened like any other, and in a league nobody is said to be marked out of it", () => {
    const whole = [side("A", 18), side("B", 18)];
    expect(checkCards(sides(whole))).toMatchObject({ state: "ready", stateLine: "2 of 2 cards returned.", dock: { filled: CLOSE, second: null } });
    expect(checkCards(sides(whole, { closed: true }))).toMatchObject({ state: "closed", reopen: REOPEN });
    expect(checkCards(sides([side("A", 18), side("B", 3)], { league: true })).awayNote).toBe("");
  });

  it("nobody has a card to return: open, and the dock says so beside a plain Close", () => {
    const a = checkCards(medal({ cards: cardsOf([DI], [], [DI]) }));
    expect(a).toMatchObject({ state: "open", band: "Open", stateLine: "Round 1 is open.", cardsIn: "", lines: [] });
    expect(a.dock).toEqual({ says: "Nobody has a card to return for Round 1.", waiting: false, filled: null, second: CLOSE });
  });

  it("never says a round's cards are not counted here: Home counts them (Golf's ruling 8)", () => {
    for (const f of [sides([]), sides([side("A", 2)]), medal({ cards: null }), matchRound([])]) expect(JSON.stringify(checkCards(f))).not.toMatch(/not counted/);
  });

  it("an open knockout has the scoring window alone: no state, no list and no close", () => {
    const a = checkCards(matchRound(ONE_OUT, { closeOffered: false, tickGoesWhenOpened: true }));
    expect(a).toMatchObject({ state: "window-only", title: "Scoring window", band: "", stateLine: "", cardsIn: "", lines: [], dock: null, reopen: null, whatClosingDoes: "" });
  });

  it("a knockout closed by Make results final says that, reopened, it stays open until that closes it again", () => {
    const words = "Reopened, it stays open until Make results final closes it.";
    const a = checkCards(matchRound(TWO_DONE, { closed: true, tickGoesWhenOpened: true }));
    expect(a.state).toBe("closed");
    expect(a.reopen).toEqual(REOPEN);
    expect(a.stateLine.startsWith("Round 1 is closed. The public board reads Final.")).toBe(true);
    expect(`${a.stateLine} ${a.whatClosingDoes}`.split(words), "said once").toHaveLength(2);
    // CONTROL: a round that can be closed by hand again does not say it.
    expect(JSON.stringify(checkCards(medal({ closed: true })))).not.toContain(words);
  });
});

describe("a completed tournament", () => {
  const locked = "This tournament is completed. Reopen it on the dashboard to correct a card.";
  it("is Final and says why in the lock's own sentence: no press, no list and no Reopen, whatever its cards were", () => {
    for (const over of [{ closed: true }, { closed: false }, { closed: true, cards: disputedDi }, { closed: false, cards: oneOut }]) {
      const a = checkCards(medal({ ...over, locked }));
      expect(a).toMatchObject({ state: "locked", band: "Final", stateLine: "Round 1 is closed.", lines: [], reopen: null });
      expect(a.dock).toEqual({ says: locked, waiting: false, filled: null, second: null });
    }
    // CONTROL: live, the same closed round can be reopened.
    expect(checkCards(medal({ closed: true })).reopen).toEqual(REOPEN);
  });
});

describe("two desks", () => {
  it("the other desk closed it: read again the list has gone, and no press of this card closes it a second time", () => {
    const facts = medal({ cards: oneOut });
    expect(checkCards(facts).dock!.second!.act, "what is on the second desk's screen").toBe("close");
    const again = checkCards({ ...facts, closed: true });
    expect(again).toMatchObject({ state: "closed", lines: [], dock: null });
    expect(again.reopen!.act).toBe("reopen");
  });

  it("something changed while she read: her yes is to the sentence on her screen, so it does not answer the new one, and she is told calmly", () => {
    const read = "Zz Ann’s card isn’t signed yet and will count as it stands. It can still be signed after Round 1 is closed. Close Round 1 anyway?";
    const now = "Zz Ann’s and Zz Bo’s cards aren’t signed yet and will count as they stand. They can still be signed after Round 1 is closed. Close Round 1 anyway?";
    expect(agreedToClose(read, read)).toBe(true);
    expect(agreedToClose(read, now)).toBe(false);
    expect(CHANGED_WHILE_READING).toBe("This changed while you were reading. Look again.");
  });
});

/** Closing Round 1 with nothing to ask: played, players sign their own cards. */
const nothingToAsk: RoundCloseFacts = {
  label: "Round 1", unsigned: [], short: [], staffApproves: false, disputed: 0, played: true, halvedNines: 0, unfinishedMatches: { left: 0, total: 0 }, unwonContests: [], noCard: { names: [], costs: "" },
};

describe("the server's one question", () => {
  const CUT = "Zz Cy has 9 holes in Round 1, so closing it leaves Zz Cy out of the cut.";
  const ROUND = "Zz Ann’s card isn’t signed yet and will count as it stands. It can still be signed after Round 1 is closed. Close Round 1 anyway?";

  it("joins the cut's part and the round's exactly as the close does today, in all four cases", () => {
    const round = roundCloseCheck({ ...nothingToAsk, unsigned: ["Zz Ann"] });
    expect(closeAsks(CUT, round)).toBe(`${CUT} ${ROUND}`);
    expect(closeAsks("", round)).toBe(ROUND);
    expect(closeAsks(CUT, null)).toBe(`${CUT} Finish the round and make the cut anyway?`);
    expect(closeAsks("", null)).toBe("");
  });

  it("a back nine not played and a contest nobody won stay one sentence with one question mark, with a cut after it too", () => {
    const check = roundCloseCheck({ ...nothingToAsk, halvedNines: 1, unwonContests: ["Closest to the pin"] });
    const whole =
      "1 match has a nine unfinished: closing Round 1 halves it, so nobody wins that nine in a Nassau. If one side gave it up, give the other side the holes left first. " +
      "Nobody is named as the winner of Closest to the pin, so every stake in it goes back. Close Round 1 anyway? You can still name a winner afterwards.";
    expect(closeAsks("", check)).toBe(whole);
    expect(closeAsks(CUT, check)).toBe(`${CUT} ${whole}`);
    expect(closeAsks(CUT, check).match(/\?/g)).toHaveLength(1);
    // CONTROL: with neither, nothing is asked.
    expect(closeAsks("", roundCloseCheck(nothingToAsk))).toBe("");
  });

  it("names who has no card before the cards that are not whole or not signed, up to three, then counts them, with what it costs", () => {
    const asks = (names: string[], costs: "place" | "cut" | "", over: Partial<RoundCloseFacts> = {}) => closeAsks("", roundCloseCheck({ ...nothingToAsk, noCard: { names, costs }, ...over }));
    // The UX Writer's repaired sentence (28 Dec 2026).
    expect(asks(["Casey Lund", "Sam Reed"], "place")).toBe("Casey Lund and Sam Reed have no card for Round 1, so those players will have no place in it. Close Round 1 anyway?");
    expect(asks(["Casey Lund", "Sam Reed"], "cut")).toBe("Casey Lund and Sam Reed have no card for Round 1, so those players will miss the cut. Close Round 1 anyway?");
    expect(asks(["Casey Lund"], "place")).toBe("Casey Lund has no card for Round 1, so that player will have no place in it. Close Round 1 anyway?");
    expect(asks(["A", "B", "C"], "")).toBe("A, B and C have no card for Round 1. Close Round 1 anyway?");
    expect(asks(["A", "B", "C", "D"], "cut")).toBe("4 players have no card for Round 1, so those players will miss the cut. Close Round 1 anyway?");
    expect(asks(["Casey Lund"], "place", { unsigned: ["Zz Ann"], short: ["Zz Bo"], halvedNines: 1 })).toMatch(/^1 match has a nine unfinished.*Casey Lund has no card.*Zz Bo’s card has a hole.*Zz Ann’s card isn’t signed/);
    // Nobody has played: that sentence stands alone, and a dispute is still refused.
    expect(asks(["Casey Lund"], "place", { played: false })).not.toContain("Casey Lund");
    expect(roundCloseCheck({ ...nothingToAsk, noCard: { names: ["Casey Lund"], costs: "place" }, disputed: 1 })).toHaveProperty("refuse");
  });

  it("names a side as it names a player, once, and a side whose card is not whole behind it (Golf, 1 Jan 2027)", () => {
    const asks = (names: string[], short: { name: string; holes: number }[], over: { costs?: "place" | ""; points?: boolean } = {}) =>
      closeAsks("", roundCloseCheck({ ...nothingToAsk, noCard: { names, costs: over.costs ?? "place", sides: { short, points: over.points ?? false } } }));
    expect(asks(["zz Heath A"], [])).toBe("zz Heath A has no card for Round 1, so that side will have no place in it. Close Round 1 anyway?");
    expect(asks(["zz Heath A", "zz Heath B"], [])).toBe("zz Heath A and zz Heath B have no card for Round 1, so those sides will have no place in it. Close Round 1 anyway?");
    expect(asks(["A", "B", "C", "D", "E"], [])).toBe("5 sides have no card for Round 1, so those sides will have no place in it. Close Round 1 anyway?");
    expect(asks(["zz Heath A"], [], { costs: "" })).toBe("zz Heath A has no card for Round 1. Close Round 1 anyway?");
    expect(asks([], [{ name: "zz Heath C", holes: 14 }])).toBe("zz Heath C has 14 holes in, so that side has no total for Round 1. Close Round 1 anyway?");
    expect(asks([], [{ name: "zz Heath C", holes: 1 }], { points: true })).toBe("zz Heath C has 1 hole in, so each hole without a score counts 0 points. Close Round 1 anyway?");
    expect(asks([], ["A", "B", "C", "D"].map((name) => ({ name, holes: 9 })))).toBe("4 sides have holes with no score, so those sides have no total for Round 1. Close Round 1 anyway?");
    expect(asks(["zz Heath A"], [{ name: "zz Heath C", holes: 14 }])).toBe(
      "zz Heath A has no card for Round 1, so that side will have no place in it. zz Heath C has 14 holes in, so that side has no total for Round 1. Close Round 1 anyway?",
    );
    expect(asks([], []), "CONTROL: every side is in, and something is asked").toBe("");
  });

  it("a refusal is not a question: nothing of it can be agreed to", () => {
    const refused = roundCloseCheck({ ...nothingToAsk, disputed: 1 });
    expect(refused).toHaveProperty("refuse");
    expect(closeAsks("", refused)).toBe("");
  });

  it("is answered by the same sentence and by nothing else that a caller can send", () => {
    expect(agreedToClose(ROUND, ROUND)).toBe(true);
    const oneNameChanged = ROUND.replace("Zz Ann", "Zz Bo");
    for (const sent of ["true", 1, {}, { asks: ROUND }, [ROUND], new String(ROUND), oneNameChanged, "", ` ${ROUND}`, false, null, undefined]) {
      expect(agreedToClose(sent, ROUND), JSON.stringify(sent)).toBe(false);
    }
  });

  it("is answered by a bare true while the screens of today still send one", () => {
    expect(agreedToClose(true, ROUND)).toBe(true);
  });
});

describe("the words, over every state", () => {
  const everyState = (): CheckCards[] => [oneOut, disputedDi, cardsOf(FOUR, signed(...FOUR)), null].flatMap((cards) =>
    [{}, { closed: true }, { makesCut: true }, { kind: "points" as const }, { locked: "Locked." }, { closeOffered: false }].map((over) => checkCards(medal({ cards, ...over }))),
  ).concat([ONE_OUT, TWO_DONE, ONE_DISPUTED].flatMap((m) => [checkCards(matchRound(m)), checkCards(matchRound(m, { held: "Round 2 opens on Thu 7 Jan.", nextRound: "Round 2" })), checkCards(matchRound(m, { closed: true }))]));
  const presses = (a: CheckCards) => [a.dock?.filled, a.dock?.second, a.reopen].filter((p) => !!p);

  it("meets every state there is", () => {
    expect([...new Set(everyState().map((a) => a.state))].sort()).toEqual(["closed", "held", "locked", "open", "ready", "to-settle", "waiting", "window-only"]);
  });

  const NOT_OF_A_ROUND = /finish|done|approve|submit|confirm|final|untick|unlock|open again/i;
  const SAID_IN = /\bcards?( are| is)? in\b/i;

  it("can see the words it refuses", () => {
    expect("Finish without them").toMatch(NOT_OF_A_ROUND);
    expect("Cards are in").toMatch(SAID_IN);
    expect("6 of 8 cards in").toMatch(SAID_IN);
  });

  it("a round is closed and reopened: no press says finish, done, approve, confirm, final or untick, and each Close names the round", () => {
    for (const a of everyState()) {
      expect(`${a.title} ${a.anyway}`).not.toMatch(NOT_OF_A_ROUND);
      for (const p of presses(a)) {
        expect(p.label).not.toMatch(NOT_OF_A_ROUND);
        if (p.act === "close" || p.act === "reopen") expect(p.label).toMatch(/^(Close|Reopen) Round 1( without them| now| and make the cut)?$/);
      }
    }
  });

  it("the filled Close is there in Ready and in no other state, and nothing but Closed can be reopened", () => {
    for (const a of everyState()) {
      if (a.state === "to-settle") expect(a.dock!.filled!.act).toMatch(/^open-(card|match)$/);
      expect(a.dock?.filled?.act === "close", a.state).toBe(a.state === "ready");
      expect(a.reopen !== null, a.state).toBe(a.state === "closed");
      if (a.state === "to-settle") expect(a.dock!.second).toBeNull();
    }
  });

  it("no card is ever said to be in: that word is kept for holes typed and not signed", () => {
    for (const a of everyState()) expect([a.stateLine, a.cardsIn, a.dock?.says ?? ""].join(" ")).not.toMatch(SAID_IN);
  });

  it("names the round it was handed, a week as a week", () => {
    const a = checkCards(medal({ round: "Week 3", cards: oneOut, league: true }));
    expect(a.dock!.second!.label).toBe("Close Week 3 without them");
    expect(a.anyway).toBe("Close Week 3 anyway");
    expect(checkCards(medal({ round: "Week 3", closed: true })).reopen!.label).toBe("Reopen Week 3");
  });
});

describe("what the file may not hold", () => {
  it("reads no clock, no stored card and no match of its own: the rules it stands on do", () => {
    const own = /new Date|Date\.now|JSON\.parse|resolveMatch|matchIsOver|"use (client|server)"|@\/lib\/db/;
    expect(own.test(readSource("src/lib/domain/check-cards.ts"))).toBe(false);
    // CONTROL: the count of a card's holes does read one, so the pattern can see it.
    expect(own.test(readSource("src/lib/domain/rounds-returned.ts"))).toBe(true);
  });
});

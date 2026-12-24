import { describe, expect, it } from "vitest";
import {
  boardWaitsWords,
  completingWithoutAnIndex,
  givesNoStrokes,
  listCanStillChange,
  netSkinsRefusedWords,
  netSkinsWords,
  nobodyDrawnWords,
  whyNoStrokes,
  type NetSkinsNotWorkedOut,
} from "../board-without-an-index";
import { cannotKeepWords } from "../card-corrected-words";
import { rowsForBoardKind, type BoardKindView } from "../results-card";
import { scoreReader, scoresNeedACard } from "../round-without-a-course";

/**
 * A COURSE CARD WITH ITS PARS AND NO STROKE INDEX (the Golf Product Lead, 24 Dec 2026, thirteenth sheet, points 2, 3a and 3b).
 *
 * Every sentence is typed here as the sheet has it, so that a word moved in the code is seen. What each door and each board does with
 * them is asked on real rows (`a-format-that-needs-a-card-its-course-lacks.audit.test.ts`).
 */
const PARS = [4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 4, 3, 5, 4];
const INDEX = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 4, 16, 2, 12, 6, 18, 10, 14];
const NONE = new Array<number>(18).fill(0);

describe("which card gives no strokes", () => {
  const cases: [string, { pars: number[]; strokeIndex: number[] }, boolean][] = [
    ["pars, and every index 0", { pars: PARS, strokeIndex: NONE }, true],
    ["nine holes of the same", { pars: PARS.slice(0, 9), strokeIndex: NONE.slice(0, 9) }, true],
    ["CONTROL: a whole card", { pars: PARS, strokeIndex: INDEX }, false],
    ["CONTROL: the nine of a whole card, whose indexes are 1 to 18 apart", { pars: PARS.slice(0, 9), strokeIndex: INDEX.slice(0, 9) }, false],
    ["no card at all: other words are said of that", { pars: [], strokeIndex: [] }, false],
  ];
  for (const [what, card, none] of cases) it(what, () => expect(givesNoStrokes(card)).toBe(none));

  it("net skins ask why: no index, no card, or neither", () => {
    expect(whyNoStrokes({ pars: PARS, strokeIndex: NONE })).toBe("no-index");
    expect(whyNoStrokes({ pars: PARS, strokeIndex: [] })).toBe("no-card");
    expect(whyNoStrokes({ pars: [], strokeIndex: [] })).toBe("no-card");
    expect(whyNoStrokes({ pars: PARS, strokeIndex: INDEX })).toBeNull();
  });
});

describe("the words in place of the table", () => {
  it("names the round, the course, and what cannot be worked out", () => {
    expect(boardWaitsWords({ round: "Round 1", course: "zz links", points: true, over: false })).toBe(
      "Round 1's points can't be worked out yet: zz links has no stroke index on its card. The scores entered are kept.",
    );
    expect(boardWaitsWords({ round: "Week 3", course: "zz links", points: false, over: false })).toBe(
      "Week 3's net scores can't be worked out yet: zz links has no stroke index on its card. The scores entered are kept.",
    );
    expect(boardWaitsWords({ round: "Round 1", course: "", points: true, over: false })).toContain("the tournament's own course has no stroke index");
  });

  it("on the Bracket (rulings of 24 Dec 2026): the board's own sentence, and what the draw does until the index is there", () => {
    const waits = boardWaitsWords({ round: "Round 1", course: "zz-Links", points: false, over: false });
    const says = "Round 1's net scores can't be worked out yet: zz-Links has no stroke index on its card. The scores entered are kept.";
    expect(nobodyDrawnWords(waits, false)).toBe(`${says} Nobody can be drawn until the stroke index is added.`);
    // Over a draw that holds players: it is kept, so nobody is told that nobody can be drawn (batch b, row 5).
    expect(nobodyDrawnWords(waits, true)).toBe(`${says} The draw already made stays as it is until the stroke index is added.`);
  });

  it("the tournament completed: the same without \"yet\"", () => {
    expect(boardWaitsWords({ round: "Round 1", course: "zz links", points: true, over: true })).toBe(
      "Round 1's points can't be worked out: zz links has no stroke index on its card. The scores entered are kept.",
    );
  });

  it("what Make results final asks: a sentence for each round, and nobody told he has no place where a draw decides it", () => {
    const one = { round: "Round 1", course: "zz links", points: true };
    const kept = "The scores entered are kept. To have a result, add the stroke index in the course library on Event details first.";
    expect(completingWithoutAnIndex({ rounds: [], nobodyIsPlaced: false, netSkins: [] })).toBe("");
    expect(completingWithoutAnIndex({ rounds: [one, { ...one, round: "Round 2", points: false }], nobodyIsPlaced: true, netSkins: [] })).toBe(
      `Round 1's points can't be worked out: zz links has no stroke index on its card. Round 2's net scores can't be worked out: zz links has no stroke index on its card. Completing now gives nobody a place. ${kept}`,
    );
    expect(completingWithoutAnIndex({ rounds: [one], nobodyIsPlaced: false, netSkins: [] }), "a knockout after it").toBe(
      `Round 1's points can't be worked out: zz links has no stroke index on its card. ${kept}`,
    );
  });

  it("what it asks of net skins: the game's own reason where the board does not wait, and where the stakes go said once", () => {
    const board = { round: "Round 1", course: "zz links", points: true };
    const game: NetSkinsNotWorkedOut = { round: "Round 1", course: "zz links", why: "no-index", itsBoardWaits: false };
    const asks = (rounds: (typeof board)[], ...netSkins: NetSkinsNotWorkedOut[]) => completingWithoutAnIndex({ rounds, nobodyIsPlaced: rounds.length > 0, netSkins });
    const boardWaits = "Round 1's points can't be worked out: zz links has no stroke index on its card.";
    const nobody = "Completing now gives nobody a place. The scores entered are kept. Stakes in net skins go back to whoever put them in.";
    const index = "To have a result, add the stroke index in the course library on Event details first.";
    expect(asks([], game)).toBe(
      `Net skins on Round 1 can't be worked out: zz links has no stroke index on its card. Completing now leaves the game with no winner, and everyone takes back what they put in. ${index}`,
    );
    expect(asks([], { ...game, course: "", why: "no-card" })).toBe(
      "Net skins on Round 1 can't be worked out: the tournament's own course has no course card with par and stroke index. Completing now leaves the game with no winner, and everyone takes back what they put in. To have a result, add the card in the course library on Event details first.",
    );
    expect(asks([], game, { ...game, round: "Round 2" })).toContain("Completing now leaves the games with no winner");
    expect(asks([board], { ...game, itsBoardWaits: true })).toBe(`${boardWaits} ${nobody} ${index}`);
    expect(asks([board], { ...game, round: "Round 2" }), "a pot on another round").toBe(
      `${boardWaits} Net skins on Round 2 can't be worked out: zz links has no stroke index on its card. ${nobody} ${index}`,
    );
  });

  /**
   * TWO COURSES, EACH SHORT OF SOMETHING ELSE (the ruling's second addendum, B3). "the stroke index and the card" read as one course short of
   * both, so the way out names neither: the sentences before it have said what each one lacks. One kind only: as above.
   */
  it("what it asks where one course has no index and another no card: the way out is what each course is missing", () => {
    const links = { round: "Round 1", course: "zz links", points: true };
    const onLinks: NetSkinsNotWorkedOut = { round: "Round 1", course: "zz links", why: "no-index", itsBoardWaits: false };
    const onMeadow: NetSkinsNotWorkedOut = { round: "Round 2", course: "zz meadow", why: "no-card", itsBoardWaits: false };
    const each = "To have a result, add what each course is missing in the course library on Event details first.";
    const meadow = "Net skins on Round 2 can't be worked out: zz meadow has no course card with par and stroke index.";
    expect(completingWithoutAnIndex({ rounds: [links], nobodyIsPlaced: true, netSkins: [onMeadow] }), "a board and a pot").toBe(
      `Round 1's points can't be worked out: zz links has no stroke index on its card. ${meadow} Completing now gives nobody a place. The scores entered are kept. Stakes in net skins go back to whoever put them in. ${each}`,
    );
    expect(completingWithoutAnIndex({ rounds: [], nobodyIsPlaced: false, netSkins: [onLinks, onMeadow] }), "two pots").toBe(
      `Net skins on Round 1 can't be worked out: zz links has no stroke index on its card. ${meadow} Completing now leaves the games with no winner, and everyone takes back what they put in. ${each}`,
    );
    expect(completingWithoutAnIndex({ rounds: [], nobodyIsPlaced: false, netSkins: [{ ...onMeadow, round: "Round 1" }, onMeadow] }), "CONTROL: two pots short of the same thing").toContain(
      "To have a result, add the card in the course library on Event details first.",
    );
  });

  it("a shared picture of the board carries the same words and no names", () => {
    const view: BoardKindView = {
      kind: "standard", teamRound: false, teamRows: [], teamBasis: "net", pairTotals: null, holeCount: 18, skins: null, modStableford: null, nassau: null,
      manualFormat: false, straightKnockout: false,
    };
    const waits = boardWaitsWords({ round: "Round 1", course: "zz links", points: true, over: false });
    expect(rowsForBoardKind({ ...view, waits }, false)).toEqual({ rows: [], note: waits });
    expect(rowsForBoardKind({ ...view, waits: "" }, false).note, "CONTROL: a board that waits for nothing").not.toBe(waits);
  });
});

describe("net skins", () => {
  const no = "Net skins can't be played on Round 1: zz links has no stroke index on its card, so nobody can say where the strokes fall.";
  it("refused when they are made: each reader is told what he can do", () => {
    const says = (reader: "staff" | "assistant" | "player") => netSkinsRefusedWords({ round: "Round 1", course: "zz links", reader });
    expect(says("staff")).toBe(`${no} Add the stroke index in the course library on Event details, or play gross skins.`);
    expect(says("assistant")).toBe(`${no} Ask an Organizer to add it in Event details → Courses, or play gross skins.`);
    expect(says("player")).toBe(`${no} Ask the organizer to add it, or play gross skins.`);
  });

  it("there already: what stands in place of the skins and the money, live and completed", () => {
    const game = { course: "zz links", why: "no-index", over: false } as const;
    const waits = "Net skins can't be worked out yet: zz links has no stroke index on its card. Stakes are kept, and nobody owes anything on this game.";
    expect(netSkinsWords(game, null)).toBe(waits);
    expect(netSkinsWords(game, "staff")).toBe(`${waits} Add the stroke index in the course library on Event details.`);
    expect(netSkinsWords(game, "player")).toBe(`${waits} Ask the organizer to add it.`);
    expect(netSkinsWords({ ...game, why: "no-card" }, "staff")).toBe(
      "Net skins can't be worked out yet: zz links has no course card with par and stroke index. Stakes are kept, and nobody owes anything on this game. Add the card in the course library on Event details.",
    );
    expect(netSkinsWords({ ...game, over: true }, "staff"), "over, so nothing is asked of anybody").toBe(
      "Net skins can't be worked out: zz links has no stroke index on its card. Everyone takes back what they put in.",
    );
  });

  it("over the list of who pays whom", () => {
    expect(listCanStillChange("Round 1")).toBe("Round 1's net skins are not worked out yet, so this list can still change.");
  });
});

describe("the first card of strokes, refused", () => {
  it("each reader is told what he can do about it", () => {
    expect(scoresNeedACard("Round 1", "zz links", "staff")).toBe(
      "Round 1 can't take scores yet: zz links has no course card with par and stroke index. Add the card in the course library on Event details first.",
    );
    expect(scoresNeedACard("Round 1", "zz links", "assistant")).toBe(
      "Round 1 can't take scores yet: zz links has no course card with par and stroke index. Ask an Organizer to add its card in Event details → Courses first.",
    );
    expect(scoresNeedACard("Round 1", "zz links", "player")).toBe(
      "Scores can't go in yet, because zz links has no course card with par and stroke index for Round 1. Ask the organizer to add it. Write your scores down until then.",
    );
  });

  it("only an assistant and a player are told apart from whoever keeps the library", () => {
    expect(["admin", "assistant", "player", ""].map(scoreReader)).toEqual(["staff", "assistant", "player", "staff"]);
  });
});

describe("Keep, where the round has no old card to keep", () => {
  it("one round, several, and Keep sent anyway", () => {
    const one = "zz day was scored on a card with no stroke index, so it has no old card to keep.";
    expect(cannotKeepWords({ away: [], noCard: [], noIndex: ["zz day"] })).toBe(`${one} Re-score gives it this card. The scores entered stay as they are.`);
    expect(cannotKeepWords({ away: [], noCard: [], noIndex: ["zz day"] }, true)).toBe(
      `${one} Nothing was saved. Re-score gives it this card. The scores entered stay as they are.`,
    );
    expect(cannotKeepWords({ away: [], noCard: [], noIndex: ["zz day", "zz cup"] })).toBe(
      "zz day and zz cup were scored on a card with no stroke index, so they have no old card to keep. Re-score gives them this card. The scores entered stay as they are.",
    );
    expect(cannotKeepWords({ away: [], noCard: [] }), "CONTROL: nothing in the way").toBe("");
  });

  it("net skins on a gross round, which keeps every other old card", () => {
    const one = "Net skins on zz day need a stroke index, so it has no old card to keep.";
    const rest = "Re-score gives it this card. The scores entered stay as they are.";
    expect(cannotKeepWords({ away: [], noCard: [], netSkins: ["zz day"] })).toBe(`${one} ${rest}`);
    expect(cannotKeepWords({ away: [], noCard: [], netSkins: ["zz day"] }, true)).toBe(`${one} Nothing was saved. ${rest}`);
    expect(cannotKeepWords({ away: [], noCard: [], netSkins: ["zz day", "zz cup"] })).toBe(
      "Net skins on zz day and zz cup need a stroke index, so they have no old card to keep. Re-score gives them this card. The scores entered stay as they are.",
    );
  });
});

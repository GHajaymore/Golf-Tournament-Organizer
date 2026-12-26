import { describe, expect, it } from "vitest";
import { parseHoleTranscript, type SpokenPlayer } from "@/lib/domain/score-entry-input";
import { parseStrokesTranscript } from "@/lib/domain/stroke";

/**
 * A SPOKEN CARD STOPS AT WHAT IS NO SCORE (26 Dec 2026).
 *
 * A card is read out hole after hole, so every score's hole is known only by the ones before it. A word that is not a score was said
 * for a hole all the same ("picked up"), or was a score the browser misheard ("to" for two). Passed over, it takes its hole with it,
 * and every score after it is stored a hole early. So the scores before it stand, and nothing after it is placed.
 *
 * Only the words that join two scores ("and", "then") are for no hole, and are passed over.
 */
const PARS = [4, 3, 4, 3, 4, 5, 4, 4, 3];
const read = (sentence: string, from = 0) => parseStrokesTranscript(sentence, PARS, from);

describe("the whole card, read from its first hole", () => {
  it.each([
    ["five picked up six", [5]],
    ["five, picked up, six", [5]],
    ["five pick up six", [5]],
    ["five to six", [5]],
    ["five for six", [5]],
    // 405 may be three holes or a 4 and a 10 misheard: which hole the 5 is for is not known.
    ["4 405 5", [4]],
    // Nobody holes out in none.
    ["five zero six", [5]],
    ["five 0 six", [5]],
  ])("\"%s\": what came before it, and nothing after", (sentence, scores) => {
    expect(read(sentence)).toEqual(scores);
  });

  it("nor does it start after a word it cannot read: the first hole may have been said in it", () => {
    expect(read("to five six")).toEqual([]);
    expect(read("picked up five six")).toEqual([]);
  });

  it.each([
    ["four and five then six", [4, 5, 6]],
    ["five and then six", [5, 6]],
    ["five on the 18th", [5]],
    ["4536", [4, 5, 3, 6]],
    ["4 10 5", [4, 10, 5]],
    // Par 4, par 3, par 4, par 3.
    ["par birdie bogey double bogey", [4, 2, 5, 5]],
  ])("CONTROL \"%s\"", (sentence, scores) => {
    expect(read(sentence)).toEqual(scores);
  });
});

describe("one hole, read out for a group in the order of the card", () => {
  const group: SpokenPlayer[] = [
    { id: "ann", name: "Ann Zz", isMe: true },
    { id: "ben", name: "Ben Zz" },
    { id: "cy", name: "Cy Zz" },
  ];
  const said = (sentence: string) => parseHoleTranscript(sentence, group, 4);

  // The same fault in the other reader: here a score passed over gives the next player's to the one it was for.
  it.each(["five picked up six", "five to six", "five zero six"])("\"%s\": Ann's is 5, and Cy's 6 is not Ben's", (sentence) => {
    expect(said(sentence).ann).toBe(5);
    expect(said(sentence).ben, "Ben's").toBeUndefined();
  });

  it("\"45 three\": two scores the browser ran together are not passed over to give Cy's 3 to Ann", () => {
    expect(said("45 three").ann).not.toBe(3);
  });

  it("\"Ann five Ben to six\": the 6 said after a word it cannot read is not Ben's", () => {
    expect(said("Ann five Ben to six")).toEqual({ ann: 5 });
  });

  it("CONTROL a name says whose it is, and \"and\" is for nobody", () => {
    expect(said("four five three")).toEqual({ ann: 4, ben: 5, cy: 3 });
    expect(said("Ben five and me four")).toEqual({ ann: 4, ben: 5 });
    expect(said("four and five and then three")).toEqual({ ann: 4, ben: 5, cy: 3 });
  });
});

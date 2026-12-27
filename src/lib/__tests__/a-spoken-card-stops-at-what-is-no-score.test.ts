import { describe, expect, it } from "vitest";
import { parseHoleTranscript, type SpokenPlayer } from "@/lib/domain/score-entry-input";
import { parseStrokesTranscript } from "@/lib/domain/spoken-figures";

/**
 * A SPOKEN CARD STOPS AT WHAT IS NO SCORE (26 Dec 2026).
 *
 * A card is read out hole after hole, so every score's hole is known only by the ones before it. A word that is not a score was said
 * for a hole all the same ("picked up"), or was a score the browser misheard ("to" for two). Passed over, it takes its hole with it,
 * and every score after it is stored a hole early. So the scores before it stand, and nothing after it is placed.
 *
 * The words passed over are a short list, each with its row here (Golf Product Lead, 26 Dec 2026). A number said of something else
 * ("one over", "two putts") is no score either. And a hole named anywhere but straight after its own score says the reader is counting
 * from another hole, so nothing at all is placed. The lines on the screens are `a-spoken-score-goes-to-its-own-hole`'s.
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

  it.each(["five on the 18th", "hole two five six", "five six on the 8th", "five hole three six", "five to six on the 4th"])("\"%s\": a hole is named, so nothing goes in", (sentence) => {
    expect(read(sentence)).toEqual([]);
  });

  it.each([
    ["five one over six", [5]],
    ["five two under six", [5]],
    ["five two putts six", [5]],
    ["five plus one six", [5]],
    ["five -1 six", [5]],
    ["five +1 six", [5]],
    ["five double eagle six", [5]],
    // 13 is a 13, or a 1 and a 3.
    ["4 13 5", [4]],
    ["5 41 6", [5]],
  ])("\"%s\": a number that is no score is not put in, nor is anything after it", (sentence, scores) => {
    expect(read(sentence)).toEqual(scores);
  });

  it.each([
    ["four and five then six", [4, 5, 6]],
    ["I had a five then got an eagle and made a six", [5, 1, 6]],
    ["four hole in one five", [4, 1, 5]],
    ["4-5-3", [4, 5, 3]],
    ["five and then six", [5, 6]],
    ["five on the 1st six", [5, 6]],
    ["4536", [4, 5, 3, 6]],
    ["4 10 5", [4, 10, 5]],
    ["4 11 5", [4, 11, 5]],
    ["4 12 5", [4, 12, 5]],
    ["one two three", [1, 2, 3]],
    // Par 4, par 3, par 4, par 3.
    ["par birdie bogey double bogey", [4, 2, 5, 5]],
  ])("CONTROL \"%s\"", (sentence, scores) => {
    expect(read(sentence)).toEqual(scores);
  });
});

describe("a number that is no score of the hole: the reading stops before it", () => {
  it.each([
    "five one over six",
    "five two under six",
    "five one up six",
    "five two down six",
    "five one putt six",
    "five two putts six",
    "5 2 putts 6",
    "five plus one six",
    "five minus one six",
    "five +1 six",
    // A hyphen is read as a space, which made it a 1.
    "five -1 six",
    // An albatross to an American, and a double and an eagle to anybody else.
    "five double eagle",
    "5 13 6",
    "5 31 6",
  ])("\"%s\": the 5, and nothing after", (sentence) => {
    expect(read(sentence)).toEqual([5]);
  });

  it.each([
    ["four hole in one five", [4, 1, 5]],
    ["four hole in 1 five", [4, 1, 5]],
    // Par 4, then par 3: a double bogey and an eagle, each said whole.
    ["double bogey eagle", [6, 1]],
    ["double five", [6, 5]],
  ])("CONTROL \"%s\"", (sentence, scores) => {
    expect(read(sentence)).toEqual(scores);
  });
});

describe("a hole named: nothing from that sentence goes in", () => {
  // From the 2nd.
  it.each([
    "hole two five six",
    "holes two and three five",
    "five hole three six",
    "five six on the 8th",
    "five six on the eighth",
    "first five then six",
    // Its own hole, and not after the score.
    "on the 2nd five",
  ])("\"%s\"", (sentence) => {
    expect(read(sentence, 1)).toEqual([]);
  });

  it("\"five on the 2nd six\" from the 1st: the 5 went on the 1st", () => {
    expect(read("five on the 2nd six")).toEqual([]);
  });

  const FIGURES = Array.from({ length: 18 }, (_, i) => `${i + 1}${["st", "nd", "rd"][i] ?? "th"}`);
  const WORDS =
    "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth".split(" ");
  it.each([
    ["in figures", FIGURES],
    ["in words", WORDS],
  ])("every hole of the course, %s", (_, holes) => {
    expect(holes.filter((hole) => read(`five the ${hole} six`).length > 0)).toEqual([]);
  });

  it.each([
    ["five on the 2nd six", [5, 6]],
    ["five on the second six", [5, 6]],
    ["five on the 2nd six on the 3rd", [5, 6]],
  ])("CONTROL \"%s\": the hole its score went on", (sentence, scores) => {
    expect(read(sentence, 1)).toEqual(scores);
  });
});

describe("the words passed over, and no others", () => {
  const HAD = ["had", "had a", "had an", "got", "got a", "got an", "made a", "made an"];
  it.each(["and", "then", ...HAD, ...HAD.map((words) => `I ${words}`)])("\"four %s five\" is two scores", (words) => {
    expect(read(`four ${words} five`)).toEqual([4, 5]);
  });

  // The first six are what a microphone writes for a score, beside "to" and "for" above.
  it.each(["too", "on", "a", "ate", "won", "is", "me", "made", "I", "erm"])("\"five %s six\" stops at it", (word) => {
    expect(read(`five ${word} six`)).toEqual([5]);
  });

  it("\"I had a five and then a six\": a bare \"a\" is not on the list", () => {
    expect(read("I had a five and then a six")).toEqual([5]);
  });
  it("CONTROL \"I had a five then had a six\"", () => {
    expect(read("I had a five then had a six")).toEqual([5, 6]);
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

  it("a name not in the group, a name two of them have, and a number that is no score put nothing in", () => {
    expect(said("Tom three")).toEqual({});
    expect(said("Ben one over")).toEqual({});
    const sams: SpokenPlayer[] = [{ id: "jo", name: "Sam Zz", isMe: true }, { id: "al", name: "Sam Yy" }];
    expect(parseHoleTranscript("Sam five", sams, 4)).toEqual({});
  });

  it("a hole named puts nothing in, whichever reader; the hole the microphone is open for, said after a score, is passed over", () => {
    expect(parseHoleTranscript("four five three on the 3rd", group, 4, 2)).toEqual({});
    expect(parseHoleTranscript("four five three on the 2nd", group, 4, 2)).toEqual({ ann: 4, ben: 5, cy: 3 });
    expect(parseHoleTranscript("hole seven five", [group[0]], 4, 2)).toEqual({});
  });

  it("one player on one hole: a number that is no score is not read, and any other word is still passed over", () => {
    expect(parseHoleTranscript("one over", [group[0]], 4, 2)).toEqual({});
    expect(parseHoleTranscript("picked up", [group[0]], 4, 2)).toEqual({});
    expect(parseHoleTranscript("13", [group[0]], 4, 2)).toEqual({});
    expect(parseHoleTranscript("I took a five", [group[0]], 4, 2)).toEqual({ ann: 5 });
    expect(parseHoleTranscript("hole in one", [group[0]], 4, 2)).toEqual({ ann: 1 });
  });

  it.each(["one over", "two putts", "plus one", "-1", "double eagle", "13"])("\"Ann five Ben %s\": Ben has no score", (words) => {
    expect(said(`Ann five Ben ${words}`)).toEqual({ ann: 5 });
  });

  it("\"Ben one over\": nobody has", () => {
    expect(said("Ben one over")).toEqual({});
  });

  it("\"Ben Tom five\": Tom is not Ben's other name, and the 5 may be Tom's", () => {
    expect(said("Ben Tom five")).toEqual({});
  });

  it.each<[string, Record<string, number>]>([
    ["Ben five me four", { ben: 5, ann: 4 }],
    ["Ben five myself four", { ben: 5, ann: 4 }],
    ["Ben five I had a four", { ben: 5, ann: 4 }],
    ["Ben Zz five Cy Zz three", { ben: 5, cy: 3 }],
    ["four had a five then got a three", { ann: 4, ben: 5, cy: 3 }],
  ])("CONTROL \"%s\"", (sentence, scores) => {
    expect(said(sentence)).toEqual(scores);
  });

  it("CONTROL a name says whose it is, and \"and\" is for nobody", () => {
    expect(said("four five three")).toEqual({ ann: 4, ben: 5, cy: 3 });
    expect(said("Ben five and me four")).toEqual({ ann: 4, ben: 5 });
    expect(said("four and five and then three")).toEqual({ ann: 4, ben: 5, cy: 3 });
  });
});

describe("one player on one hole: other words are passed over, and what is no score still stops it", () => {
  const said = (sentence: string) => parseHoleTranscript(sentence, [{ id: "ann", name: "Ann Zz", isMe: true }], 4);

  it.each(["one over", "two putts", "plus one", "-1", "double eagle", "13", "picked up seven"])("\"%s\" is no score", (sentence) => {
    expect(said(sentence)).toEqual({});
  });

  it.each([
    ["erm five", 5],
    ["it was a five", 5],
    ["I had a five", 5],
    ["hole in one", 1],
  ])("CONTROL \"%s\"", (sentence, score) => {
    expect(said(sentence)).toEqual({ ann: score });
  });
});

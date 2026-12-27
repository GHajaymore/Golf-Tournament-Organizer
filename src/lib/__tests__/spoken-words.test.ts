import { describe, expect, it } from "vitest";
import { holeStop, parseHoleTranscript, type SpokenPlayer } from "@/lib/domain/score-entry-input";
import { cardStoppedWords, holeStoppedWords, micPressed, micStoppedWords, spokenLeftTogether, spokenOver, spokenShutWords } from "@/lib/domain/spoken-holes";
import { parseStrokesTranscript, strokesStop } from "@/lib/domain/spoken-figures";
import { readSource } from "./source";

/**
 * WHAT SOMEBODY WHO SPOKE HER SCORES IS TOLD (26 Dec 2026), in the golf rulings' words. Where each score goes is `spoken-holes.test.ts`;
 * the screens are `a-spoken-score-goes-to-its-own-hole` and `said-for-one-hole-while-the-card-moves`.
 */
const n = null;
type Card = (number | null)[];
const PARS = [4, 3, 4, 3, 4, 5, 4, 4, 3];

describe("where a whole card's reading stopped", () => {
  const told = (sentence: string, card: Card, firstHole = 1, who?: string) => {
    const pars = PARS.slice(0, card.length);
    const from = micPressed<number>(card);
    const figures = parseStrokesTranscript(sentence, pars, from.start, firstHole);
    const { put } = spokenOver<number>(from, figures, card);
    return cardStoppedWords(strokesStop(sentence, pars, from.start, firstHole), { stopped: from.start + figures.length, now: card, put, firstHole, who });
  };

  it.each<[string, string, Card, string]>([
    ["a word it does not know", "five to six", [4, n, n, n], "Stopped at “to”. Say it again from hole 3, or put hole 3 in by hand."],
    ["as the microphone wrote it", "five Tom six", [4, n, n, n], "Stopped at “Tom”. Say it again from hole 3, or put hole 3 in by hand."],
    ["a number that is no score", "five two putts six", [4, n, n, n], "Stopped at “two putts”. Say it again from hole 3, or put hole 3 in by hand."],
    ["picked up", "five picked up six", [4, n, n, n], "Stopped at “picked up”. Put hole 3 in by hand, then say the rest."],
    ["picked up over a score that is there", "five picked up six", [4, n, 4, n], "Stopped at “picked up”. Put hole 3 in by hand, then say the rest."],
    ["picked up, and no score at all", "picked up", [4, n, n, n], "Stopped at “picked up”. Put hole 2 in by hand, then say the rest."],
    ["a full card: the next press starts at the 1st", "five to six", [4, 4, 4, 4], "Stopped at “to”. Put hole 2 and the holes after it in by hand."],
    ["picked up, and the hole after it is in: the next press starts later", "five picked up six", [4, n, n, 4, n], "Stopped at “picked up”. Put hole 3 and the holes after it in by hand."],
    ["the hole it stopped at has a score already: the next press starts after it", "five to six", [n, 4, n, n], "Stopped at “to”. Put hole 2 and the holes after it in by hand."],
    ["the last hole of a full card", "five five to", [4, 4, 4], "Stopped at “to”. Put hole 3 in by hand."],
    ["the last hole, picked up", "five picked up", [4, n, n], "Stopped at “picked up”. Put hole 3 in by hand."],
    ["a hole named", "five hole three six", [4, n, n, n], "You named a hole, so nothing you said was put in. The microphone starts at hole 2: say only the scores, in order."],
    ["everything read", "five and then six", [4, n, n, n], ""],
    ["no score in it", "hello there", [4, n, n, n], ""],
  ])("%s", (_, sentence, card, words) => {
    expect(told(sentence, card)).toBe(words);
  });

  it("at a desk it says whose, and a back nine is said by its own numbers", () => {
    expect(told("five to six", [4, n, n, n], 1, "Ann")).toBe("Ann: Stopped at “to”. Say it again from hole 3, or put hole 3 in by hand.");
    expect(told("hole two five", [4, n, n, n], 1, "Ann")).toMatch(/^Ann: You named a hole/);
    expect(told("five to six", [4, n, n, n], 10)).toBe("Stopped at “to”. Say it again from hole 12, or put hole 12 in by hand.");
    expect(told("five on the 11th six", [4, n, n, n], 10), "the 11th is where the 5 went").toBe("");
  });
});

describe("the words passed over are one list, and nothing else is on it", () => {
  const read = (between: string) => parseStrokesTranscript(`five ${between} six`, PARS, 0);
  it.each(["and", "then", "and then", "had", "had a", "had an", "got", "got a", "got an", "made a", "made an", "I had", "I had a", "I got an", "I made a"])("\"%s\"", (words) => {
    expect(read(words)).toEqual([5, 6]);
  });
  // The first of them a microphone writes for a score: two, four, one, eight.
  it.each(["to", "too", "for", "on", "a", "ate", "won", "is", "I", "made", "the", "um", "in", "with"])("CONTROL \"%s\" stops it", (word) => {
    expect(read(word)).toEqual([5]);
  });
});

it("a hole with no par: par and bogey are read off nothing, so they stop it, and a figure is a figure", () => {
  const pars = [4, undefined as unknown as number, 4];
  expect(parseStrokesTranscript("five bogey four", pars, 0)).toEqual([5]);
  expect(strokesStop("five bogey four", pars, 0, 1)?.at).toBe("bogey");
  expect(parseStrokesTranscript("five five four", pars, 0), "CONTROL").toEqual([5, 5, 4]);
  expect(parseStrokesTranscript("five bogey four", [4, 4, 4], 0), "CONTROL: with a par").toEqual([5, 5, 4]);
});

describe("where one hole's reading stopped", () => {
  const group: SpokenPlayer[] = [{ id: "ann", name: "Ann Zz", isMe: true }, { id: "ben", name: "Ben Zz" }, { id: "cy", name: "Cy Zz" }];
  const told = (sentence: string, players: SpokenPlayer[] = group) => holeStoppedWords(holeStop(sentence, players, 4, 3), 3, players.length === 1);
  it.each([
    ["five to six", "Stopped at “to”. Nothing from there on was put in. Put those scores in by hand."],
    ["Tom three", "Stopped at “Tom”. Nothing from there on was put in. Put those scores in by hand."],
    ["Ben one over", "Stopped at “one over”. Nothing from there on was put in. Put those scores in by hand."],
    ["four five three on the 8th", "You named a hole, so nothing you said was put in. This microphone is for hole 3 only: say only the scores."],
    ["four five three on the 3rd", ""],
    ["four five three thank you", ""],
    ["hello there", ""],
    // Everybody has a score by then, and picked up is somebody's: which, nobody can know.
    ["four five seven picked up", "Stopped at “picked up”. If somebody picked up, put that in by hand."],
    ["four five seven but he picked up", "Stopped at “picked up”. If somebody picked up, put that in by hand."],
    ["four five picked up", "Stopped at “picked up”. Nothing from there on was put in. Put those scores in by hand."],
  ])("a group, \"%s\"", (sentence, words) => {
    expect(told(sentence)).toBe(words);
  });
  it("two of them have the name said", () => {
    expect(told("Sam five", [{ id: "a", name: "Sam Zz" }, { id: "b", name: "Sam Yy" }])).toBe("Stopped at “Sam”: two players here have that name. Put those scores in by hand.");
  });
  it.each([
    ["picked up", "Stopped at “picked up”. Put hole 3 in by hand."],
    ["one over", "Stopped at “one over”. Put hole 3 in by hand."],
    ["hole seven five", "You named a hole, so nothing you said was put in. This microphone is for hole 3 only: say only the scores."],
    ["I took a five", ""],
    ["seven picked up", "Stopped at “picked up”. Put hole 3 in by hand."],
    ["picked up seven", "Stopped at “picked up”. Put hole 3 in by hand."],
    ["seven one over picked up", "Stopped at “picked up”. Put hole 3 in by hand."],
    ["seven", ""],
  ])("one player, \"%s\"", (sentence, words) => {
    expect(told(sentence, [group[0]])).toBe(words);
  });
  it.each<[string, SpokenPlayer[], Record<string, number>]>([
    ["seven picked up", [group[0]], {}],
    ["picked up seven", [group[0]], {}],
    ["seven", [group[0]], { ann: 7 }],
    ["four five seven picked up", group, { ann: 4, ben: 5, cy: 7 }],
    ["four five picked up", group, { ann: 4, ben: 5 }],
    ["four five three on the 8th", group, {}],
  ])("\"%s\": picked up is no score of one player's hole, and takes no score from a group that has all of its own", (sentence, players, scores) => {
    expect(parseHoleTranscript(sentence, players, 4, 3)).toEqual(scores);
  });
  it("a name said whole is one person: the word after the first name is hers, and is not a word it cannot read", () => {
    expect(parseHoleTranscript("Ben Zz five Cy Zz four", group, 4, 3)).toEqual({ ben: 5, cy: 4 });
    expect(parseHoleTranscript("Sang-woo Zz five", [group[0], { id: "sw", name: "Sang-woo Zz" }], 4, 3)).toEqual({ sw: 5 });
  });
});

describe("two or more of a group waiting on one hole", () => {
  it("are one line for that hole, and what else is left of each is said by itself", () => {
    expect(
      spokenLeftTogether([{ who: "Bea", left: [{ hole: 1, figure: 5, now: "H4" }] }, { who: "Cal", left: [{ hole: 1, figure: 6, now: n }, { hole: 2, figure: 4, now: "H5" }] }], 1),
    ).toEqual({
      together: ["On hole 2, these were not put in: Bea 5 (now 4), Cal 6 (now cleared). If yours are right, put them in by hand."],
      alone: [{ who: "Bea", left: [] }, { who: "Cal", left: [{ hole: 2, figure: 4, now: "H5" }] }],
    });
  });
});

describe("a card shut to what was said, and a microphone a press has stopped", () => {
  it("says it was certified or approved while she spoke, and that nothing went in", () => {
    expect(spokenShutWords("certified")).toBe("This card was certified while you spoke. Nothing you said was put in. To change a score, press Change my card.");
    expect(spokenShutWords("approved")).toBe("This card was approved while you spoke. Nothing you said was put in.");
    expect(spokenShutWords("certified", { who: "Bea", figure: 5 })).toBe("Bea’s card was certified while you spoke. The 5 you said was not put in.");
    expect(spokenShutWords("certified", { who: "Bea" })).toBe("Bea’s card was certified while you spoke. Nothing you said was put in.");
    expect(spokenShutWords("certified", { who: "Bea", figure: 5, already: true }), "and not while, where it was so before").toBe("Bea’s card is certified. The 5 you said was not put in.");
  });
  it("says which press stopped it", () => {
    expect(micStoppedWords("hand")).toBe("You put a score in by hand, so the microphone stopped. Nothing you said was put in.");
    expect(micStoppedWords("certify")).toBe("You pressed Certify, so the microphone stopped. Nothing you said was put in.");
    expect(micStoppedWords("clear")).toBe("You pressed Clear, so the microphone stopped. Nothing you said was put in.");
    // Never "the card changed": that is what the app says when somebody changed her scores.
    expect(micStoppedWords("card")).toBe("The screen changed, so the microphone stopped. Nothing you said was put in.");
  });
});

describe("every microphone fixes the card before it listens", () => {
  it.each([
    ["PlayerCard", /\bmicPressed\(latest\.current\)/, /\bstartDictation\(\{/],
    ["StrokePlayEntry", /\bmicPressed\(cardNow\(\)\)/, /\bstartDictation\(\{/],
    ["ScoreEntryClient", /\bmicPressed\(nowOf\(active\)/, /\bstartListen\(`hcp-/],
    ["HoleByHoleCard", /\bheld: cellsOf\(p\.id\)/, /\bstartDictation\(\{/],
  ])("%s", (file, takes, listens) => {
    const source = readSource(`src/components/${file}.tsx`);
    const at = source.search(takes);
    expect(at, "CONTROL: it takes the card").toBeGreaterThan(0);
    expect(source.slice(at).search(listens), "and listens after").toBeGreaterThan(0);
    expect(source.match(new RegExp(takes.source, "g")), "once, and not again when the words come").toHaveLength(1);
  });
});

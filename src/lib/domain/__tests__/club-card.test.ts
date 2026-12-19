import { describe, expect, it } from "vitest";
import { writeWhatChanged } from "../card-write";
import { cardAnswered, cardSent, cardToSend, clubHolds, notOkAnswer, thrownAnswer, type ClubCard } from "../club-card";
import { MAX_STARTING_CARDS } from "../pending-card";
import { notTaken, ScoreRefused } from "../score-refusal";

/**
 * WHAT A CARD KNOWS THE CLUB HAS, EVERY WAY ROUND (19 Dec 2026).
 *
 * One hole. The club holds a 4 and the card was drawn from it. A 5 is sent, and one of six things becomes of it. Another phone
 * may then write. The scorer leaves the hole at some figure, and the card saves once more if it says anything is waiting.
 *
 * Nothing here is worked out the way the rule does it: the club is a real record written by the server's own `writeWhatChanged`,
 * and what is asked is what a scorer would ask. Is the hole on my screen the hole at the club, or have I been told?
 */
type Hole = number | null;
type Became = { wrote: boolean; then: (c: ClubCard<number>, sent: Hole[]) => ClubCard<number> };
const FATES: Record<string, Became> = {
  "taken": { wrote: true, then: (c, sent) => cardAnswered(c, sent, { is: "taken", stored: [5] }) },
  "refused": { wrote: false, then: (c, sent) => cardAnswered(c, sent, { is: "refused" }) },
  "lost, and it had landed": { wrote: true, then: (c, sent) => cardAnswered(c, sent, { is: "lost" }) },
  "lost, and it had not landed": { wrote: false, then: (c, sent) => cardAnswered(c, sent, { is: "lost" }) },
  "still out, landed": { wrote: true, then: (c) => c },
  "still out, not landed": { wrote: false, then: (c) => c },
};
const LEFT: Record<string, Hole> = { "the 4 put back": 4, "the 5 left": 5, "a 6": 6, "nothing": null };
const OTHER: Record<string, Hole | undefined> = { "nobody else": undefined, "another phone with a 7": 7 };

function played(fate: string, left: Hole, other: Hole | undefined) {
  let atTheClub: Hole[] = [4];
  const sent: Hole[] = [5];
  const going = cardSent(clubHolds<number>([4]), sent);
  if (FATES[fate].wrote) atTheClub = [5];
  const club = FATES[fate].then(going, sent);
  if (other !== undefined) atTheClub = [other];
  const { read, waits } = cardToSend<number>([left], club);
  const before = atTheClub[0];
  if (waits.length === 0) return { sends: false, asked: false, before, after: before };
  const verdict = writeWhatChanged<Hole>({ read, sent: [left], stored: atTheClub });
  return { sends: true, asked: !verdict.ok, before, after: verdict.ok ? verdict.card[0] : before };
}

const cells = Object.keys(FATES).flatMap((fate) =>
  Object.keys(LEFT).flatMap((left) => Object.keys(OTHER).map((other) => [fate, left, other] as const)),
);

describe("a hole after a save, whatever became of it", () => {
  it("CONTROL: all 48 ways are here", () => expect(cells).toHaveLength(48));

  it.each(cells)("the 5 was %s; %s; %s: never different in silence", (fate, left, other) => {
    const now = LEFT[left];
    const at = played(fate, now, OTHER[other]);
    // Somebody else's 7 is the club's until a person has answered for it.
    if (OTHER[other] !== undefined) expect(at.after).toBe(7);
    // Nobody else: the club has the scorer's hole, or the scorer is asked.
    else expect(at.after === now || at.asked, JSON.stringify(at)).toBe(true);
  });

  it.each(Object.keys(FATES))("the 5 was %s, and the 4 put back: the club has the 4, and nobody is asked", (fate) => {
    expect(played(fate, 4, undefined)).toMatchObject({ after: 4, asked: false });
  });

  it.each([
    ["taken", false], ["refused", true],
    ["lost, and it had landed", true], ["lost, and it had not landed", true], ["still out, landed", true], ["still out, not landed", true],
  ] as const)("the 5 was %s, and left there: waiting is %s", (fate, waiting) => {
    expect(played(fate, 5, undefined).sends).toBe(waiting);
  });

  it("a hole never touched is never waiting, whatever is out", () => {
    const club = cardSent(clubHolds<number>([4, 3]), [5, 3]);
    expect(cardToSend<number>([4, 3], club)).toEqual({ read: [5, 3], waits: [0] });
    expect(cardToSend<number>([4, 3], clubHolds<number>([4, 3])).waits).toEqual([]);
  });
});

describe("which cards stay in doubt", () => {
  const [first, second, third]: Hole[][] = [[5], [6], [7]];
  const out = [first, second, third].reduce((c, sent) => cardSent(c, sent), clubHolds<number>([4]));

  it("one that is taken answers for those before it, and not for those after", () => {
    expect(cardAnswered(out, second, { is: "taken", stored: [6] })).toEqual({ read: [6], unanswered: [third] });
  });
  it("one that is refused answers for itself alone", () => {
    expect(cardAnswered(out, second, { is: "refused" })).toEqual({ read: [4], unanswered: [first, third] });
  });
  it("one that is lost answers for nothing", () => {
    expect(cardAnswered(out, second, { is: "lost" })).toEqual(out);
  });
  it("two lost one after the other, and the 4 put back: the LATER is the one named, and the club has the 4", () => {
    const club = [first, second].reduce((c, sent) => cardAnswered(cardSent(c, sent), sent, { is: "lost" }), clubHolds<number>([4]));
    const { read, waits } = cardToSend<number>([4], club);
    expect({ read, waits }).toEqual({ read: [6], waits: [0] });
    expect(writeWhatChanged<Hole>({ read, sent: [4], stored: [6] })).toMatchObject({ ok: true, card: [4] });
  });
  it("one card sent twice, its first answer lost and the second a refusal: the club may hold the first still", () => {
    const card: Hole[] = [5];
    const lost = cardAnswered(cardSent(clubHolds<number>([4]), card), card, { is: "lost" });
    const refused = cardAnswered(cardSent(lost, card), card, { is: "refused" });
    expect(cardToSend<number>([4], refused)).toEqual({ read: [5], waits: [0] });
  });
  it("the newest are kept, and no more than a match names", () => {
    const many = Array.from({ length: MAX_STARTING_CARDS + 3 }, (_, i): Hole[] => [i + 1]);
    expect(many.reduce((c, sent) => cardSent(c, sent), clubHolds<number>([null])).unanswered).toEqual(many.slice(3));
  });
  it("a refusal in words wrote nothing; anything else thrown is an answer that never came", () => {
    expect(thrownAnswer(new ScoreRefused("The round is closed."))).toEqual({ is: "refused" });
    expect(thrownAnswer(new TypeError("Failed to fetch"))).toEqual({ is: "lost" });
    expect(thrownAnswer(new Error("An error occurred in the Server Components render."))).toEqual({ is: "lost" });
  });
  it("an answer of not ok: refused on purpose wrote nothing; thrown once the card was in, the club may hold it, and both keep their words", () => {
    const refused = notTaken(new ScoreRefused("The round is closed."), "Couldn't save.");
    expect(refused).toStrictEqual({ ok: false, error: "The round is closed." });
    expect(notOkAnswer(refused)).toEqual({ is: "refused" });
    const after = notTaken(new Error("There is no course card for this round."), "Couldn't save.");
    expect(after).toStrictEqual({ ok: false, error: "There is no course card for this round.", mayHold: true });
    expect(notOkAnswer(after)).toEqual({ is: "lost" });
    for (const said of [new Error(""), "no", null]) expect(notTaken(said, "Couldn't save.")).toStrictEqual({ ok: false, error: "Couldn't save.", mayHold: true });
  });
});

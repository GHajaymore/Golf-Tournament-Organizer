import { describe, expect, it } from "vitest";
import { writeWhatChanged } from "../card-write";
import {
  asideForgotten, asideHoles, cardAnswered, cardSent, cardToSend, clubAgreed, clubHolds, clubNow, clubsChosen, forgottenOn, heardLate, isAside, keptOverOurOwn, memoryFound, memoryKept, memoryLeft,
  notOkAnswer, onlyAside, onlyOurs, pressedOn, readWherePutBack, reopened, thrownAnswer,
  type ClubCard, type KeptMemory, type Unheard,
} from "../club-card";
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
type Became = { wrote: boolean; then: (c: ClubCard<number>) => ClubCard<number> };
const FATES: Record<string, Became> = {
  "taken": { wrote: true, then: (c) => cardAnswered(c, 1, { is: "taken", stored: [5] }) },
  "refused": { wrote: false, then: (c) => cardAnswered(c, 1, { is: "refused" }) },
  "lost, and it had landed": { wrote: true, then: (c) => cardAnswered(c, 1, { is: "lost" }) },
  "lost, and it had not landed": { wrote: false, then: (c) => cardAnswered(c, 1, { is: "lost" }) },
  "still out, landed": { wrote: true, then: (c) => c },
  "still out, not landed": { wrote: false, then: (c) => c },
};
const LEFT: Record<string, Hole> = { "the 4 put back": 4, "the 5 left": 5, "a 6": 6, "nothing": null };
const OTHER: Record<string, Hole | undefined> = { "nobody else": undefined, "another phone with a 7": 7 };

function played(fate: string, left: Hole, other: Hole | undefined) {
  let atTheClub: Hole[] = [4];
  const going = cardSent(clubHolds<number>([4]), { sent: [5], read: [4], n: 1 });
  if (FATES[fate].wrote) atTheClub = [5];
  const club = FATES[fate].then(going);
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
    const club = cardSent(clubHolds<number>([4, 3]), { sent: [5, 3], read: [4, 3], n: 1 });
    expect(cardToSend<number>([4, 3], club)).toEqual({ read: [5, 3], waits: [0] });
    expect(cardToSend<number>([4, 3], clubHolds<number>([4, 3])).waits).toEqual([]);
  });
});

/** One hole, the club's word 4 or the one given, and these figures sent one after the other: numbered 1, 2, 3 and so on. */
const sentInTurn = (values: Hole[], said: Hole = 4): ClubCard<number> =>
  values.reduce<ClubCard<number>>((c, v, i) => cardSent(c, { sent: [v], read: cardToSend<number>([v], c).read, n: i + 1 }), clubHolds<number>([said]));
/** What is remembered, hole by hole. */
const remembered = (c: ClubCard<number>) => memoryKept<number>(c.unheard);

describe("which scores stay in doubt", () => {
  const out = sentInTurn([5, 6, 7]);

  it("CONTROL: the three are there, the latest last", () => expect(remembered(out)).toEqual([[0, [5, 6, 7]]]));
  it("one that is taken answers for those before it, and not for those after", () => {
    const club = cardAnswered(out, 2, { is: "taken", stored: [6] });
    expect([club.read, remembered(club)]).toEqual([[6], [[0, [7]]]]);
  });
  it("one that is refused answers for itself alone", () => {
    const club = cardAnswered(out, 2, { is: "refused" });
    expect([club.read, remembered(club)]).toEqual([[4], [[0, [5, 7]]]]);
  });
  it("one that is lost answers for nothing", () => {
    expect(cardAnswered(out, 2, { is: "lost" })).toEqual(out);
  });
  it("a score sent again after another: the answer to the other does not settle it", () => {
    const club = cardAnswered(sentInTurn([5, 6, 5]), 2, { is: "taken", stored: [6] });
    expect(remembered(club)).toEqual([[0, [5]]]);
  });
  it("two lost one after the other, and the 4 put back: the LATER is the one named, and the club has the 4", () => {
    const { read, waits } = cardToSend<number>([4], sentInTurn([5, 6]));
    expect({ read, waits }).toEqual({ read: [6], waits: [0] });
    expect(writeWhatChanged<Hole>({ read, sent: [4], stored: [6] })).toMatchObject({ ok: true, card: [4] });
  });
  it("one card sent twice, its first answer lost and the second a refusal: the club may hold the first still", () => {
    const refused = cardAnswered(sentInTurn([5, 5]), 2, { is: "refused" });
    expect(cardToSend<number>([4], refused)).toEqual({ read: [5], waits: [0] });
  });
  it("none is cut by a count: a 5 that landed, the 4 put back, and more tries with no signal than a match names", () => {
    const tries = Array.from({ length: MAX_STARTING_CARDS + 3 }, (): Hole => 4);
    const { read, waits } = cardToSend<number>([4], sentInTurn([5, ...tries]));
    expect({ read, waits }).toEqual({ read: [5], waits: [0] });
  });
  it("only a hole a save changed: another phone's score beside it, taken off here, was never this phone's blank", () => {
    // The 5 goes on the 1st, the 2nd blank, and is not heard of. The club's card comes with another phone's 3 on the 2nd.
    const club = clubNow(cardSent(clubHolds<number>([4, null]), { sent: [5, null], read: [4, null], n: 1 }), [5, 3]);
    expect(remembered(club)).toEqual([[0, [5]]]);
    expect(cardToSend<number>([5, 3], club), "nothing of theirs waits").toEqual({ read: [5, 3], waits: [] });
    expect(cardToSend<number>([5, null], club)).toEqual({ read: [5, 3], waits: [1] });
  });
  it("the club's card read again ends no doubt; chosen by the person, only where somebody else has scored the hole", () => {
    const club = sentInTurn([5, 6]);
    expect(remembered(clubNow(club, [3]))).toEqual([[0, [5, 6]]]);
    // `base` 4, what this screen had read. A 3 is nobody's here: theirs. The 4 itself, or a 5, says nothing about the save still out.
    expect([3, null, 4, 5, 6].map((held) => remembered(clubAgreed(club, [held], [4], [4])).length)).toEqual([0, 0, 1, 1, 1]);
  });
  /**
   * QA's ruling of 20 Dec 2026, item 1: somebody else's, for certain, differs from what this screen had read, from everything sent
   * from here, AND from what the club last really said. A 5 is sent over the club's 4 and not heard of.
   */
  it.each<{ card: Hole; base: Hole; said: Hole | undefined; keeps: boolean; why: string }>([
    { card: 4, base: null, said: 4, keeps: true, why: "a found card read as blank: the 4 was there all along, so the 5 can still land" },
    { card: 4, base: 5, said: 4, keeps: true, why: "a found card read as the score in doubt: the same" },
    { card: 7, base: 4, said: undefined, keeps: true, why: "the club was never heard on this hole: not known, so kept" },
    { card: 5, base: 4, said: 4, keeps: true, why: "the 5 itself: it may be this phone's own" },
    { card: 4, base: 4, said: 5, keeps: true, why: "what this screen had read" },
    { card: 7, base: null, said: 4, keeps: false, why: "differs from all three: somebody else's" },
    { card: null, base: 5, said: 4, keeps: false, why: "cleared by somebody else" },
  ])("a choice with the club at $card, read here as $base, last said $said: the 5 stays in doubt is $keeps ($why)", ({ card, base, said, keeps }) => {
    expect(remembered(clubAgreed(sentInTurn([5]), [card], [base], [said]))).toEqual(keeps ? [[0, [5]]] : []);
  });

  /** Item 2. The 5 goes as save 1, the 4 as save 2, and save 2 is taken. Then save 1 is answered, and it may have landed last. */
  it.each([["taken", [[0, [5]]]], ["lost", [[0, [5]]]], ["refused", null]] as const)("an answer heard after a newer one, %s: in doubt again unless it was refused", (is, doubt) => {
    const club = cardAnswered(sentInTurn([5, 4]), 2, { is: "taken", stored: [4] });
    expect(remembered(club), "CONTROL: nothing is in doubt once the 4 is taken").toEqual([]);
    const late = heardLate<number>(club, { sent: [5], read: [4], n: 1 }, { is });
    expect(late && remembered(late)).toEqual(doubt);
    if (late) expect(cardToSend<number>([4], late), "the 4 goes once more, naming the 5").toEqual({ read: [5], waits: [0] });
    if (late) expect(late.read, "what the club is read as holding does not move").toEqual([4]);
  });

  it("a kept score put back, and the club holds ANY score sent from here: nobody's but this phone's; a new score, or a figure never sent, is not", () => {
    const club = sentInTurn([5, 6]);
    expect([5, 6, 7, 4, null].map((held) => keptOverOurOwn<number>(club, [4], [held], 0))).toEqual([true, true, false, false, false]);
    expect(keptOverOurOwn<number>(club, [3], [5], 0), "a 3 is a new score, not the 4 put back").toBe(false);
    expect(keptOverOurOwn<number>({ read: [], unheard: club.unheard }, [null], [5], 0), "the copy does not say what it was made over").toBe(false);
  });

  it("the club's card differs only where this phone may have put it: a blank counts as a score, and a hole it never sent does not", () => {
    const club = cardSent(clubHolds<number>([4, 4]), { sent: [5, 4], read: [4, 4], n: 1 });
    expect(onlyOurs(club.unheard, [5, 4], [4, 4])).toBe(true);
    expect(onlyOurs(club.unheard, [5, 5], [4, 4])).toBe(false);
    expect(onlyOurs(club.unheard, [null, 4], [4, 4])).toBe(false);
    expect(onlyOurs(sentInTurn([null]).unheard, [null], [4])).toBe(true);
  });
  it("kept on the phone and found again: the same holes, answered for by the first save the club takes", () => {
    const found = memoryFound<number>(JSON.parse(JSON.stringify(memoryKept<number>(sentInTurn([5, null, 6]).unheard))));
    expect(memoryKept<number>(found)).toEqual([[0, [5, null, 6]]]);
    expect(cardAnswered({ read: [4], unheard: found }, 1, { is: "refused" }).unheard, "a refusal says nothing of them").toEqual(found);
    expect(cardAnswered({ read: [4], unheard: found }, 1, { is: "taken", stored: [4] }).unheard.size).toBe(0);
    // An older page kept a list of card revisions here; a damaged store holds anything.
    for (const raw of [["a1b2", "c3d4"], null, {}, 7, [[-1, [5]]], [[0, []]], [[0]], [[1.5, [5]]], [[0, [{}]]]]) expect(memoryFound<number>(raw).size, JSON.stringify(raw)).toBe(0);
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

/**
 * PUT BACK AFTER TWO UNHEARD SAVES (QA's ruling R2b, 20 Dec 2026). The club said 4. A 5 and then a 6 were sent and not heard of, and
 * the 4 was put back, so the save names the 6. The club refuses it with its card. By the Rules the player's last word on their own
 * hole stands, but not over a score somebody else has entered that this player has not seen.
 */
describe("a hole put back, and the club answers with its own card", () => {
  const club = sentInTurn([5, 6]);
  const reads = (put: { sent?: Hole; shown?: Hole; holds: Hole; from?: ClubCard<number> }) =>
    readWherePutBack(put.from ?? club, { sent: [put.sent ?? 4], shown: [put.shown ?? 4], base: [4], stored: [put.holds] });

  it("the 5 landed and the 6 did not: read at the 5, so the 4 goes once more and nobody is asked", () => {
    expect(cardToSend<number>([4], club).read, "CONTROL: the 6 is what the first save named").toEqual([6]);
    const base = reads({ holds: 5 });
    expect(base).toEqual([5]);
    const second = cardToSend<number>([4], clubNow(club, [5]));
    expect(second).toEqual({ read: [5], waits: [0] });
    expect(writeWhatChanged<Hole>({ read: second.read, sent: [4], stored: [5] })).toMatchObject({ ok: true, card: [4] });
  });
  it("a figure this phone never sent is somebody else's: asked", () => {
    for (const holds of [7, 3, null]) expect(reads({ holds }), String(holds)).toEqual([4]);
  });
  it("a new score is not a hole put back, though the club holds this phone's 5: asked", () => {
    expect(reads({ sent: 7, shown: 7, holds: 5 })).toEqual([4]);
  });
  it("another score entered while the save was out: asked", () => {
    expect(reads({ shown: 7, holds: 5 })).toEqual([4]);
  });
  it("refused a second time: the club's last word is now the 5, so the 4 is no hole put back, and it is asked", () => {
    expect(reads({ holds: 6, from: clubNow(club, [5]) })).toEqual([4]);
  });
  it("a blank is a score like any other: put back to blank, and a blank this phone sent", () => {
    expect(readWherePutBack(sentInTurn([5, 6], null), { sent: [null], shown: [null], base: [null], stored: [5] })).toEqual([5]);
    expect(reads({ holds: null, from: sentInTurn([null, 6]) })).toEqual([null]);
  });
  it("a hole beside it that another phone has scored stays a question of its own", () => {
    const two = [5, 6].reduce<ClubCard<number>>((c, v, i) => cardSent(c, { sent: [v, null], read: [4, null], n: i + 1 }), clubHolds<number>([4, null]));
    expect(readWherePutBack(two, { sent: [4, 3], shown: [4, 3], base: [4, null], stored: [5, 7] })).toEqual([5, null]);
  });
});

/**
 * A HOLE SET ASIDE (QA's rulings U1 to U6, 20 Dec 2026). One hole. The club had a 4 when the copy was made, the phone had a 6, and the
 * page is opened again with whatever the club holds now. The card shows the club's score unless the row says otherwise. What a scorer
 * sees of each of these, at every door, is in `what-a-reopened-page-sends.test.tsx`; here is the memory each one leaves.
 */
describe("a page opened again", () => {
  const of = (...kept: KeptMemory<number>): Unheard<number> => memoryFound<number>(kept);
  const open = (found: KeptMemory<number>, page: { kept: Hole | "no copy"; had?: Hole; drawn: Hole; shown?: Hole; asked?: boolean; signed?: boolean }) =>
    memoryKept<number>(
      reopened<number>(of(...found), {
        kept: page.kept === "no copy" ? null : [page.kept],
        had: page.had === undefined ? [] : [page.had],
        drawn: [page.drawn],
        shown: [page.shown === undefined ? page.drawn : page.shown],
        asked: page.asked ? [0] : [],
        signed: page.signed ?? false,
      }),
    );

  it.each<[string, KeptMemory<number>, Parameters<typeof open>[1], KeptMemory<number>]>([
    ["the club changed the hole, and the copy had only the club's old score", [], { kept: 4, had: 4, drawn: 7 }, [[0, [4], 2]]],
    ["both changed it", [], { kept: 6, had: 4, drawn: 7 }, [[0, [6], 1]]],
    ["both changed it, and the 6 was sent", [[0, [6]]], { kept: 6, had: 4, drawn: 7 }, [[0, [6], 1]]],
    ["a 5 was sent, and the 6 after it was not", [[0, [5]]], { kept: 6, had: 4, drawn: 7 }, [[0, [5, 6], 1]]],
    ["cleared here, and the club has its score still", [], { kept: null, had: 4, drawn: 4 }, [[0, [null], 1]]],
    ["cleared here over a 5 that landed", [[0, [5]]], { kept: null, had: 4, drawn: 5 }, [[0, [null], 1]]],
    ["cleared here, and drawn blank", [[0, [null]]], { kept: null, had: 4, drawn: null }, []],
    ["blank in a copy that does not say what the club had", [], { kept: null, drawn: 4 }, []],
    ["the 6 is on the card again: it goes", [], { kept: 6, had: 4, drawn: 4, shown: 6 }, []],
    ["the 6 is on the card again, over a 5 in doubt", [[0, [5]]], { kept: 6, had: 4, drawn: 5, shown: 6 }, [[0, [5]]]],
    ["the player is being asked", [[0, [6]]], { kept: 6, had: 4, drawn: 7, asked: true }, [[0, [6]]]],
    ["the 4 was put back here over a 6 in doubt, and the club says 4", [[0, [6]]], { kept: 4, had: 4, drawn: 4 }, [[0, [6]]]],
    ["the same, and the card is signed: settled", [[0, [6]]], { kept: 4, had: 4, drawn: 4, signed: true }, []],
    ["signed, and the player is being asked", [[0, [6]]], { kept: 6, had: 4, drawn: 4, asked: true, signed: true }, [[0, [6]]]],
    ["signed, and cleared here: named all the same", [], { kept: null, had: 4, drawn: 4, signed: true }, [[0, [null], 1]]],
    ["the 6 is at the club", [[0, [6]]], { kept: 6, had: 4, drawn: 6 }, []],
    ["no copy, and the club has another score", [[0, [5, 6]]], { kept: "no copy", drawn: 4 }, [[0, [5, 6], 1]]],
    ["no copy, and the club has one of them", [[0, [5, 6]]], { kept: "no copy", drawn: 5 }, []],
    ["set aside before, and the club still has its own", [[0, [6], 1]], { kept: 4, had: 4, drawn: 4 }, [[0, [6], 1]]],
    ["set aside before, and the club has the 6 now", [[0, [6], 1]], { kept: 4, had: 4, drawn: 6 }, []],
  ])("%s", (_, found, page, left) => expect(open(found, page)).toEqual(left));

  const marked = of([0, [5, 6], 1], [2, [null], 1], [1, [3], 2], [3, [8]]);

  it("a hole set aside is not sent, and is not read as this phone's own; the same hole unmarked is both", () => {
    const at = (unheard: Unheard<number>) => [cardToSend<number>([4], { read: [4], unheard }).waits, onlyOurs<number>(unheard, [6], [4])];
    expect(at(of([0, [6], 1]))).toEqual([[], false]);
    expect(at(of([0, [6]])), "CONTROL").toEqual([[0], true]);
  });

  it("is named by the last score this phone had there, in the order of the card; a hole that only waits is not named", () => {
    expect(asideHoles<number>(marked)).toEqual([[0, 6], [1, 3], [2, null]]);
    expect([0, 1, 2, 3].map((hole) => isAside<number>(marked, hole))).toEqual([true, true, true, false]);
  });

  it("pressed, it is in doubt again and goes; one the club had changed was never sent from here, so nothing is in doubt", () => {
    const first = pressedOn<number>(marked, 0, 3);
    expect(memoryKept<number>(first)).toEqual([[0, [5, 6]], [2, [null], 1], [1, [3], 2], [3, [8]]]);
    expect(cardToSend<number>([4], { read: [4], unheard: first }), "the 4 goes, naming the 6").toMatchObject({ waits: [0], read: [6] });
    expect(memoryKept<number>(pressedOn<number>(marked, 1, 3))).toEqual([[0, [5, 6], 1], [2, [null], 1], [3, [8]]]);
    expect(pressedOn<number>(marked, 3, 3), "nothing was set aside there").toBe(marked);
  });

  it("pressed while a save is out: that save was made before the press, and does not answer for the hole", () => {
    const pressed = pressedOn<number>(of([0, [6], 1]), 0, 3);
    expect(memoryKept<number>(cardAnswered<number>({ read: [4], unheard: pressed }, 2, { is: "taken", stored: [4] }).unheard)).toEqual([[0, [6]]]);
    expect(cardAnswered<number>({ read: [4], unheard: pressed }, 3, { is: "taken", stored: [4] }).unheard.size).toBe(0);
  });

  it("another hole's save is taken: the mark stays, unless the row it read back holds the score this phone had", () => {
    const after = (stored: Hole) => memoryKept<number>(cardAnswered<number>({ read: [4], unheard: of([0, [6], 1]) }, 1, { is: "taken", stored: [stored] }).unheard);
    expect([after(4), after(7), after(6)]).toEqual([[[0, [6], 1]], [[0, [6], 1]], []]);
  });

  it("the club's card is taken in: the mark goes where it holds the score this phone had, or somebody else's new one", () => {
    const after = (held: Hole) => memoryKept<number>(clubAgreed<number>({ read: [4], unheard: of([0, [6], 1]) }, [held], [4], [4]).unheard);
    expect([after(4), after(6), after(7)]).toEqual([[[0, [6], 1]], [], []]);
  });

  it("the player signs: nothing is set aside any more. Nothing waits: only what is set aside is remembered", () => {
    expect(memoryKept<number>(asideForgotten<number>(marked))).toEqual([[3, [8]]]);
    expect(memoryKept<number>(onlyAside<number>(marked))).toEqual([[0, [5, 6], 1], [2, [null], 1], [1, [3], 2]]);
  });

  it("the club's score is taken on some holes of a signed card: those are forgotten, marked or not, and no others", () => {
    expect(memoryKept<number>(forgottenOn<number>(marked, [0, 3]))).toEqual([[2, [null], 1], [1, [3], 2]]);
  });

  it("the mark is written on the phone and found again; a mark that is not one is left out", () => {
    const written = JSON.parse(JSON.stringify(memoryKept<number>(marked))) as unknown;
    expect(memoryKept<number>(memoryFound<number>(written))).toEqual([[0, [5, 6], 1], [2, [null], 1], [1, [3], 2], [3, [8]]]);
    for (const mark of [0, 3, "1", true, null]) expect(memoryKept<number>(memoryFound<number>([[0, [6], mark]])), JSON.stringify(mark)).toEqual([[0, [6]]]);
  });

  it("a save sent as the screen was left: only what it sent, and what it was told, is changed on the phone", () => {
    const left = (there: KeptMemory<number>, before: KeptMemory<number>, after: KeptMemory<number>, copyThere = true) =>
      memoryKept<number>(memoryLeft<number>(of(...there), of(...before), of(...after), copyThere));
    expect(left([], [], [[0, [6]]]), "a 6 goes").toEqual([[0, [6]]]);
    expect(left([], [], [[0, [6]]], false), "handed over meanwhile: nothing comes back").toEqual([]);
    expect(left([[0, [6]], [1, [3]]], [[0, [6]]], []), "the 6 is in: the other page's 3 stays").toEqual([[1, [3]]]);
    expect(left([[0, [5, 6], 1]], [[0, [5]]], []), "the 5 is in: the mark on the 6 stays").toEqual([[0, [6], 1]]);
  });
});

/**
 * THE CLUB'S FIGURE IS CHOSEN OVER THIS PHONE'S OWN (26 Dec 2026): "Use theirs" on hole 1. The club has a 4 there, this phone a 6 that
 * may be at the club or still on its way. The two at the screens are in `the-clubs-is-shown-only-while-it-is.test.tsx`.
 */
describe("the club's figure is chosen over this phone's own", () => {
  type Asked = { mine: Hole; theirs: Hole; base: Hole; said: Hole | undefined };
  const chosen = ({ mine, theirs, base, said }: Asked, club: ClubCard<number> = clubHolds<number>([4])) =>
    clubsChosen<number>(club, { holes: [0], mine: [mine], theirs: [theirs], base: [base], said: [said] });

  it.each<Asked & { goes: boolean; why: string }>([
    { mine: 6, theirs: 4, base: 4, said: 4, goes: true, why: "the 4 this page was drawn with: the 6 can still land on it" },
    { mine: 6, theirs: 4, base: null, said: 4, goes: true, why: "a found card read as blank: the 4 was there all along" },
    { mine: 6, theirs: 7, base: 7, said: 4, goes: true, why: "the 7 this card was read as" },
    { mine: 6, theirs: 7, base: 4, said: undefined, goes: true, why: "the club was never heard on this hole: not known, so it goes" },
    { mine: null, theirs: 4, base: 4, said: 4, goes: true, why: "a blank is a score like any other" },
    { mine: 6, theirs: 7, base: 4, said: 4, goes: false, why: "somebody else's for certain: the club refuses the 6 there" },
    { mine: 6, theirs: 7, base: null, said: 4, goes: false, why: "the same, on a found card" },
    { mine: 4, theirs: 4, base: 4, said: 4, goes: false, why: "nothing was chosen between" },
  ])("$mine here, $theirs chosen, read as $base, last said $said: it is a press is $goes ($why)", ({ goes, mine, ...asked }) => {
    const { goes: pressed, unheard } = chosen({ mine, ...asked });
    expect({ pressed, unheard: memoryKept<number>(unheard) }).toEqual(goes ? { pressed: [0], unheard: [[0, [mine]]] } : { pressed: [], unheard: [] });
  });

  it("the hole then waits, though the card says what the club last said, until a save is taken; a refusal answers for nothing", () => {
    const { unheard } = chosen({ mine: 6, theirs: 4, base: 4, said: 4 });
    const club: ClubCard<number> = { read: [4], unheard };
    expect(cardToSend<number>([4], club)).toEqual({ read: [6], waits: [0] });
    const going = cardSent(club, { sent: [4], read: [6], n: 3 });
    expect(cardToSend<number>([4], cardAnswered(going, 3, { is: "taken", stored: [4] }))).toEqual({ read: [4], waits: [] });
    expect(cardToSend<number>([4], cardAnswered(going, 3, { is: "refused" }))).toEqual({ read: [6], waits: [0] });
  });

  it("a 6 remembered already is not added again, and one sent before another stays beside it", () => {
    const sent = (v: number) => cardSent(clubHolds<number>([4]), { sent: [v], read: [4], n: 1 });
    const asked: Asked = { mine: 6, theirs: 4, base: 4, said: 4 };
    expect(memoryKept<number>(chosen(asked, sent(6)).unheard)).toEqual([[0, [6]]]);
    expect(memoryKept<number>(chosen(asked, sent(5)).unheard)).toEqual([[0, [5, 6]]]);
  });

  it("a 7 that is out as the third save when the 4 is chosen: that save refused answers for nothing, and the hole waits until a save is taken", () => {
    const out = cardSent(clubHolds<number>([4]), { sent: [7], read: [4], n: 3 });
    const { unheard } = chosen({ mine: 7, theirs: 4, base: 4, said: 4 }, out);
    const refused = cardAnswered<number>({ read: [4], unheard }, 3, { is: "refused" });
    expect(cardToSend<number>([4], refused)).toEqual({ read: [7], waits: [0] });
    expect(cardToSend<number>([4], cardAnswered<number>(out, 3, { is: "refused" })).waits, "CONTROL: nothing chosen, and the 7 is known not to be there").toEqual([]);
    const going = cardSent(refused, { sent: [4], read: [7], n: 4 });
    expect(cardToSend<number>([4], cardAnswered(going, 4, { is: "taken", stored: [4] }))).toEqual({ read: [4], waits: [] });
  });

  it("the 6 chosen over keeps its place before a 7 sent after it: the latest is still the one named", () => {
    const six = cardSent(clubHolds<number>([4]), { sent: [6], read: [4], n: 1 });
    const seven = cardSent(six, { sent: [7], read: [4], n: 2 });
    expect(memoryKept<number>(chosen({ mine: 6, theirs: 4, base: 4, said: 4 }, seven).unheard)).toEqual([[0, [6, 7]]]);
  });

  it("a hole set aside stays set aside, and is no press", () => {
    const aside = memoryFound<number>([[0, [6], 1]]);
    const { goes, unheard } = chosen({ mine: 6, theirs: 4, base: 4, said: 4 }, { read: [4], unheard: aside });
    expect({ goes, unheard: memoryKept<number>(unheard) }).toEqual({ goes: [], unheard: [[0, [6], 1]] });
  });

  it("only the holes asked about, each judged for itself", () => {
    const { goes, unheard } = clubsChosen<number>(clubHolds<number>([4, 4, 4]), { holes: [0, 1], mine: [6, 6, 6], theirs: [4, 7, 4], base: [4, 4, 4], said: [4, 4, 4] });
    expect({ goes, unheard: memoryKept<number>(unheard) }).toEqual({ goes: [0], unheard: [[0, [6]]] });
  });
});

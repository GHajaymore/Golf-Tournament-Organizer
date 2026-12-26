import { describe, expect, it } from "vitest";
import { writeWhatChanged } from "../card-write";
import { cardCame, cardChosen, cardGoes, firstDrawn, foundHere, orderOnCard, theirsChosen, type CardOnSave, type SaveAnswer } from "../card-saves";
import { holesNamed } from "../hole-number";
import { cardToSend, memoryFound, memoryKept } from "../club-card";
import { openPage, pressesOnACard } from "../page-presses";

/**
 * ONE CARD OF SEVERAL ON A SCREEN, FROM THE SAVE TO ITS ANSWER (20 Dec 2026). Each expectation is what a scorer would say of the
 * hole, worked by hand from the table in the rulings: the club said 4, and 5, 6 and 8 are scores entered since.
 */
type Hole = number | null;
const waiting = (card: CardOnSave<number>, shown: Hole[]) => cardToSend<number>(shown, card.club);
/** A save that goes and is answered, with the screen as it was sent unless it is said otherwise. */
const saved = (card: CardOnSave<number>, sent: Hole[], answer: SaveAnswer<number>, shown: Hole[] = sent) => {
  const gone = cardGoes<number>(card, sent);
  const came = cardCame<number>(gone.card, gone.save, answer, shown);
  return { card: came.card, then: came.then, screen: came.show(shown), read: gone.save.read, n: gone.save.n };
};
const LOST = { is: "lost" } as const;

describe("a save taken", () => {
  it("keeps the hole entered while it was out, brings in the hole another phone scored, and only the first still waits", () => {
    const got = saved(firstDrawn<number>([4, 4, 4]), [5, 4, 4], { is: "taken", stored: [5, 4, 6] }, [5, 3, 4]);
    expect({ then: got.then, screen: got.screen }).toEqual({ then: "saved", screen: [5, 3, 6] });
    expect(waiting(got.card, got.screen)).toEqual({ read: [5, 4, 6], waits: [1] });
  });
  it("leaves a hole put back while it was out as it was put back, and that waits", () => {
    const got = saved(firstDrawn<number>([4]), [5], { is: "taken", stored: [5] }, [4]);
    expect(got.screen).toEqual([4]);
    expect(waiting(got.card, got.screen)).toEqual({ read: [5], waits: [0] });
  });
});

describe("a save not taken", () => {
  it("lost, the score it carried may be at the club, so the hole put back still goes, under the next number", () => {
    const lost = saved(firstDrawn<number>([4]), [5], LOST);
    expect({ then: lost.then, screen: lost.screen }).toEqual({ then: "not saved", screen: [5] });
    const back = cardGoes<number>(lost.card, [4]).save;
    expect([lost.n, back.n, back.read]).toEqual([1, 2, [5]]);
  });
  it("refused in words alone, nothing was written: the hole put back is the club's, and nothing waits", () => {
    const refused = saved(firstDrawn<number>([4]), [5], { is: "refused" });
    expect(refused.then).toBe("not saved");
    expect(waiting(refused.card, [4]).waits).toEqual([]);
  });
  it("refused, and what is on the screen by then is what the club holds: nothing to ask and nothing to send", () => {
    const got = saved(firstDrawn<number>([4]), [5], { is: "refused", theirs: [6] }, [6]);
    expect({ then: got.then, screen: got.screen, waits: waiting(got.card, [6]).waits }).toEqual({ then: "saved", screen: [6], waits: [] });
  });
});

describe("5 and 6 entered, neither heard of, and the 4 put back", () => {
  const twoLost = () => saved(saved(firstDrawn<number>([4]), [5], LOST).card, [6], LOST).card;

  it("the club has the 5, sent from here: the 4 goes once more, naming the 5, and nobody is asked", () => {
    const got = saved(twoLost(), [4], { is: "refused", theirs: [5] });
    expect({ read: got.read, then: got.then, screen: got.screen }).toEqual({ read: [6], then: "again", screen: [4] });
    expect(cardGoes<number>(got.card, [4]).save).toEqual({ sent: [4], read: [5], n: 4 });
  });
  it("refused a second time, by somebody else's 8: asked", () => {
    const once = saved(twoLost(), [4], { is: "refused", theirs: [5] });
    expect(saved(once.card, [4], { is: "refused", theirs: [8] })).toMatchObject({ then: "ask", screen: [4] });
  });
  it("the club has an 8 nobody here entered: asked, and the screen does not move", () => {
    expect(saved(twoLost(), [4], { is: "refused", theirs: [8] })).toMatchObject({ then: "ask", screen: [4] });
  });
  it("and once the person has chosen, theirs leaves nothing to send, and mine goes naming theirs", () => {
    const chosen = cardChosen<number>(saved(twoLost(), [4], { is: "refused", theirs: [8] }).card, [8]);
    expect(waiting(chosen, [8]).waits).toEqual([]);
    expect(waiting(chosen, [4])).toEqual({ read: [8], waits: [0] });
  });
});

describe("an answer that comes after a newer one", () => {
  /** 5 goes, 4 goes, and the 4 is taken first. */
  const overtaken = () => {
    const five = cardGoes<number>(firstDrawn<number>([4]), [5]);
    const four = cardGoes<number>(five.card, [4]);
    const card = cardCame<number>(four.card, four.save, { is: "taken", stored: [4] }, [4]).card;
    expect(waiting(card, [4]).waits, "CONTROL: nothing waits once the 4 is taken").toEqual([]);
    return { card, five: five.save };
  };
  it.each<[string, SaveAnswer<number>]>([["taken", { is: "taken", stored: [5] }], ["lost", LOST]])("%s: the screen does not move, and its hole is sent again", (_how, answer) => {
    const { card, five } = overtaken();
    const late = cardCame<number>(card, five, answer, [4]);
    expect({ then: late.then, screen: late.show([4]), next: waiting(late.card, [4]) }).toEqual({ then: "old news", screen: [4], next: { read: [5], waits: [0] } });
  });
  it("refused: nothing was written, so nothing is done", () => {
    const { card, five } = overtaken();
    const late = cardCame<number>(card, five, { is: "refused", theirs: [4] }, [4]);
    expect({ then: late.then, waits: waiting(late.card, [4]).waits }).toEqual({ then: "old news", waits: [] });
  });
});

describe("a copy found on this phone", () => {
  it("may have been sent before the page was left: put back, its hole still goes, until a save is taken", () => {
    const found = foundHere<number>(firstDrawn<number>([4, null]), { cells: [5, null], read: [4, null], unheard: null });
    expect(waiting(found, [4, null])).toEqual({ read: [5, null], waits: [0] });
    const taken = saved(found, [4, null], { is: "taken", stored: [4, null] });
    expect(waiting(taken.card, [4, null]).waits).toEqual([]);
  });

  /** QA's ruling of 20 Dec 2026, item 4: the club said 4, a 5 and a 6 were sent and not heard of, the 4 was put back, and the page loaded. */
  const bothUnheard = () => foundHere<number>(firstDrawn<number>([4]), { cells: [4], read: [4], unheard: memoryFound<number>([[0, [5, 6]]]) });
  it("says every score it had sent: the club has the first of two, and the 4 goes once more with nobody asked", () => {
    const found = bothUnheard();
    expect(memoryKept<number>(found.club.unheard)).toEqual([[0, [5, 6]]]);
    const got = saved(found, [4], { is: "refused", theirs: [5] });
    expect({ read: got.read, then: got.then, screen: got.screen }).toEqual({ read: [6], then: "again", screen: [4] });
    expect(cardGoes<number>(got.card, [4]).save.read).toEqual([5]);
  });
  it("and an 8 nobody here entered is asked about; theirs chosen, an 8 the club had not said before ends the doubt", () => {
    const got = saved(bothUnheard(), [4], { is: "refused", theirs: [8] });
    expect(got.then).toBe("ask");
    expect(waiting(cardChosen<number>(got.card, [8]), [8]).waits).toEqual([]);
  });
  it("says nothing had been sent: the score typed is put back, and nothing waits", () => {
    const found = foundHere<number>(firstDrawn<number>([4]), { cells: [5], read: [4], unheard: memoryFound<number>([]) });
    expect(waiting(found, [5]), "CONTROL: the score typed waits").toEqual({ read: [4], waits: [0] });
    expect(waiting(found, [4]).waits).toEqual([]);
  });
  it("theirs chosen about another hole: the score the club had all along is not somebody else's, so the older save stays in doubt", () => {
    // Hole 1 put back to the 4 over an unheard 5; hole 2 given a 3 here, and an 8 at the club.
    const found = foundHere<number>(firstDrawn<number>([4, null]), { cells: [4, 3], read: [4, null], unheard: memoryFound<number>([[0, [5]]]) });
    const got = saved(found, [4, 3], { is: "refused", theirs: [4, 8] });
    expect(got.then).toBe("ask");
    expect(waiting(cardChosen<number>(got.card, [4, 8]), [4, 8])).toEqual({ read: [5, 8], waits: [0] });
  });
});

/**
 * EVERY WAY THREE SAVES CAN GO UNHEARD, against the server's own rule (`writeWhatChanged`). The hole is then put back to the
 * 4 the club last said. Another phone has scored hole 2. Nobody disagrees about hole 1, so nobody may be asked about it.
 */
describe("three scores for one hole, none heard of, and the first score put back", () => {
  const SCORES = [4, 5, 6, 7];
  const presses = SCORES.flatMap((v) => [true, false].map((lands) => ({ v, lands })));
  const ways = presses.flatMap((a) => presses.flatMap((b) => presses.map((c) => [a, b, c])));

  const play = (way: { v: number; lands: boolean }[]) => {
    let club: Hole[] = [4, null];
    let card = firstDrawn<number>([4, null]);
    const arrives = (sent: Hole[], read: Hole[]) => {
      const verdict = writeWhatChanged<Hole>({ read, sent, stored: club });
      if (verdict.ok) club = verdict.card;
      return verdict.ok;
    };
    for (const { v, lands } of way) {
      if (waiting(card, [v, null]).waits.length === 0) continue;
      const gone = cardGoes<number>(card, [v, null]);
      if (lands) arrives([v, null], gone.save.read);
      card = cardCame<number>(gone.card, gone.save, LOST, [v, null]).card;
    }
    club = [club[0], 3];
    let screen: Hole[] = [4, null];
    let then = "";
    for (let sends = 0; sends < 2 && waiting(card, screen).waits.length > 0; sends += 1) {
      const gone = cardGoes<number>(card, screen);
      const ok = arrives(screen, gone.save.read);
      const came = cardCame<number>(gone.card, gone.save, ok ? { is: "taken", stored: club } : { is: "refused", theirs: club }, screen);
      card = came.card;
      screen = came.show(screen);
      then = came.then;
      if (then !== "again") break;
    }
    return { club, hole1: screen[0], left: waiting(card, screen).waits, asked: then === "ask" };
  };

  it("CONTROL: all 512 ways are here, and some need the second send", () => {
    expect(ways).toHaveLength(512);
    expect(play([{ v: 5, lands: true }, { v: 6, lands: false }, { v: 7, lands: false }]).club).toEqual([4, 3]);
  });
  it("ends with the 4 at the club and on the screen, the other phone's hole untouched, nothing waiting and nobody asked", () => {
    const wrong = ways.map((way) => ({ way: way.map((p) => `${p.v}${p.lands ? "" : " lost"}`).join(", "), ...play(way) }))
      .filter((r) => JSON.stringify([r.club, r.hole1, r.left, r.asked]) !== JSON.stringify([[4, 3], 4, [], false]));
    expect(wrong).toEqual([]);
  });
});

/** "Use theirs" (26 Dec 2026). The club said 4, and a 6 is on the screen that may be on its way there. */
describe("the club's score is chosen over the one here", () => {
  const picks = (theirs: Hole) => {
    const { card, goes } = theirsChosen<number>(firstDrawn<number>([4]), { holes: [0], mine: [6], theirs: [theirs] });
    return { goes, card: cardChosen<number>(card, [theirs]) };
  };

  it("the 4 the club had said: a press of its own, and the hole waits, naming the 6, until a save is taken", () => {
    const { goes, card } = picks(4);
    expect({ goes, ...waiting(card, [4]) }).toEqual({ goes: [0], read: [6], waits: [0] });
    expect(waiting(saved(card, [4], { is: "taken", stored: [4] }).card, [4])).toEqual({ read: [4], waits: [] });
  });
  it("a 7 somebody else has put there since: no press, and nothing waits", () => {
    const { goes, card } = picks(7);
    expect({ goes, ...waiting(card, [7]) }).toEqual({ goes: [], read: [7], waits: [] });
  });
});

/** What the club says of a card whose save said the order of its presses (24 Dec 2026). The club held 7, blank, blank when it was drawn. */
describe("a save that said the order of its presses", () => {
  const DRAWN: Hole[] = [7, null, null];
  const open = () => pressesOnACard<number>({ holes: 3, writeNo: 5, same: (a, b) => a === b, page: openPage() });
  const goes = (card: CardOnSave<number>, sent: Hole[], pressed: number[]) => {
    const presses = open();
    for (const i of pressed) presses.pressed(i, sent[i]);
    return cardGoes<number>(card, sent, orderOnCard<number>(card, presses, sent));
  };
  /** A 4 for hole 1 landed, and its answer was lost. */
  const afterALost4 = () => {
    const gone = goes(firstDrawn<number>(DRAWN), [4, null, null], [0]);
    return cardCame<number>(gone.card, gone.save, LOST, [4, null, null]).card;
  };

  it("goes with it, and with none where a hole says something nobody pressed", () => {
    const card = firstDrawn<number>(DRAWN);
    expect(goes(card, [4, null, null], [0]).save.from).toMatchObject({ seen: 5, n: [1, null, null] });
    expect(goes(card, [4, 5, null], [0]).save.from, "CONTROL: the 5 was pressed by nobody").toBeUndefined();
  });

  it("refused over a hole that reads just as this screen had it: asked, however alike it looks", () => {
    const gone = goes(firstDrawn<number>(DRAWN), [7, null, 4], [2]);
    const refused = { is: "refused", theirs: DRAWN } as const;
    expect(cardCame<number>(gone.card, gone.save, { ...refused, disputed: [2] }, [7, null, 4]).then).toBe("ask");
    expect(cardCame<number>(gone.card, gone.save, refused, [7, null, 4]).then, "CONTROL: with no hole named, nothing here can tell").toBe("again");
  });

  it("refused over one hole: the other, pressed here and judged, is not asked about and still goes", () => {
    const gone = goes(afterALost4(), [6, null, 5], [0, 2]);
    const stored = [4, null, 8];
    const came = cardCame<number>(gone.card, gone.save, { is: "refused", theirs: stored, disputed: [2] }, [6, null, 5]);
    expect(came.then).toBe("ask");
    expect(waiting(cardChosen<number>(came.card, stored), [6, null, 8]), "Use theirs").toEqual({ read: stored, waits: [0] });
  });

  it("the hole in dispute is in no doubt once theirs is taken: nothing of it waits", () => {
    const gone = goes(firstDrawn<number>(DRAWN), [7, null, 4], [2]);
    const lost = cardCame<number>(gone.card, gone.save, LOST, [7, null, 4]).card;
    const again = goes(lost, [7, null, 4], [2]);
    const came = cardCame<number>(again.card, again.save, { is: "refused", theirs: DRAWN, disputed: [2] }, [7, null, 4]);
    expect(waiting(cardChosen<number>(came.card, DRAWN), DRAWN).waits).toEqual([]);
  });

  it("taken, and the press was older than what the card holds: theirs is drawn, and said once; not where the hole was scored again meanwhile", () => {
    const gone = goes(afterALost4(), [4, null, null], [0]);
    const answer: SaveAnswer<number> = { is: "taken", stored: [6, null, null], notIn: [0] };
    const came = cardCame<number>(gone.card, gone.save, answer, [4, null, null]);
    expect({ screen: came.show([4, null, null]), over: came.over }).toEqual({ screen: [6, null, null], over: [{ index: 0, mine: 4, now: 6 }] });
    const since = cardCame<number>(gone.card, gone.save, answer, [3, null, null]);
    expect({ screen: since.show([3, null, null]), over: since.over }).toEqual({ screen: [3, null, null], over: [] });
  });

  it("answered after a newer one, puts nothing in doubt: it went over nothing newer", () => {
    const four = goes(firstDrawn<number>(DRAWN), [4, null, null], [0]);
    const back = goes(four.card, [7, null, null], [0]);
    const taken: SaveAnswer<number> = { is: "taken", stored: [7, null, null] };
    const card = cardCame<number>(back.card, back.save, taken, [7, null, null]).card;
    const late = cardCame<number>(card, four.save, { is: "taken", stored: [7, null, null] }, [7, null, null]);
    expect({ then: late.then, waits: waiting(late.card, [7, null, null]).waits }).toEqual({ then: "old news", waits: [] });
  });

  it("the holes the club names are the card's own numbers, 10 and up on the back nine", () => {
    expect([holesNamed([1, 9], 9), holesNamed([10, 18], 9), holesNamed([1, 18], 18), holesNamed(undefined, 9)]).toEqual([[0, 8], [0, 8], [0, 17], []]);
  });
});

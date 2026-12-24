import { describe, expect, it } from "vitest";
import {
  aFreshPhoneForEachRow, asking, club, DESK_TAPPED, doing, end, enter, EVERY_DOOR, n, named, nextOut, open, PARTNER, PARTNER_SIGNED_IN, screen, settle,
  type Card, type Cell, type Door,
} from "./lost-score-doors";

/**
 * A HOLE PUT BACK AFTER TWO SAVES NOBODY HEARD THE ANSWER TO, AND ANOTHER PHONE ON THE SAME CARD (20 Dec 2026). Rows N1 and
 * N2 of the QA Director's ruling on the hole in doubt (rule R2b). Worked from the ruling and never from the code, by somebody
 * who is not building the fix. Case 2, beside this file in `a-persons-last-word-stands`, is the same with one phone.
 *
 * Hole 1 is 4. This person makes it 5, then 6, hears nothing of either, and puts it back to 4.
 *
 *   N1  The club has the 5, which this phone sent, and another phone has scored hole 4. Nobody disagrees about hole 1, so the
 *       4 goes in without a question, and hole 4 is left alone and shown.
 *   N2  The club has a figure this phone never sent. Somebody else entered it, so it is put to the person, and not written over.
 *
 * Each has a control beside it: the same steps with every answer heard. It is right already, so a red row here is the lost
 * answers and not the set-up. Score entry's tapped match sends its whole cards and is not in the ruling.
 */
aFreshPhoneForEachRow();

const DOORS: Door[] = [...EVERY_DOOR.filter((d) => d !== DESK_TAPPED), PARTNER_SIGNED_IN];

/** Another phone gives a hole its score at the club. */
const there = (hole: number, v: Cell) => {
  club.held = club.held.map((was, i) => (i === hole - 1 ? v : was));
};
/**
 * A score is entered here and goes, and the phone hears nothing. Where it arrives the club answers it as it always does: today
 * it refuses the 6, which says it read a 4, because by then it has the 5, and that refusal is what is not heard.
 */
const noAnswer = async (v: Cell, reached: "arrives" | "never arrives") => {
  await enter(1, v);
  const save = await nextOut();
  if (reached === "arrives") await doing(save.arrive);
  await doing(save.lose);
  expect(screen()[0], "CONTROL: this person still sees what they entered").toBe(v);
};
/** The same, with the answer heard. */
const heard = async (v: Cell) => {
  await enter(1, v);
  await settle();
  expect(end(), "CONTROL: in at the club, shown, and not asked").toEqual({ club: [v, n, n, n], screen: [v, n, n, n], asked: false });
};
/** Different from 4, 5 and 6. A tapped hole has only three answers, so there the other phone has taken it off. */
const unknownHere = (d: Door): Cell => (typeof d.mine === "number" ? 8 : n);

describe.each(DOORS)("a hole put back after two unheard saves, $name", (d) => {
  const start = () => open(d, [d.mine, n, n, n]);
  const twoUnheard = async (second: "arrives" | "never arrives") => {
    await start();
    await noAnswer(d.other, "arrives");
    expect(club.held, "CONTROL: the club stored the first").toEqual([d.other, n, n, n]);
    await noAnswer(d.third, second);
  };
  const twoHeard = async () => {
    await start();
    await heard(d.other);
    await heard(d.third);
  };

  const anotherPhoneOnHole4 = async () => {
    there(4, d.third);
    await enter(1, d.mine);
    await settle();
    const right: Card = [d.mine, n, n, d.third];
    expect(end()).toEqual({ club: right, screen: right, asked: false });
  };
  it("N1 (Part 1) RED: the first score stored and unheard, the second never arrived, another phone has scored hole 4, and hole 1 is put back: put back, hole 4 is theirs, and nobody is asked", async () => {
    await twoUnheard("never arrives");
    expect(club.held, "CONTROL: the second never got there").toEqual([d.other, n, n, n]);
    await anotherPhoneOnHole4();
  });
  it("N1 control, STAY: the same with both answers heard", async () => {
    await twoHeard();
    await anotherPhoneOnHole4();
  });

  /** The partner's card has no question: theirs stands, is drawn, and is said with the hole and what was entered here. */
  const anotherPhoneOnHole1 = async () => {
    const theirs = unknownHere(d);
    there(1, theirs);
    await enter(1, d.mine);
    await settle();
    expect({ club: [...club.held], asked: asking() }).toEqual({ club: [theirs, n, n, n], asked: true });
    if (d === PARTNER || d === PARTNER_SIGNED_IN) expect({ screen: screen(), named: named(1) }).toEqual({ screen: [theirs, n, n, n], named: true });
  };
  it("N2 (Part 1) guard: both unheard, another phone has since entered a figure this one never sent, and hole 1 is put back: asked, and theirs stands", async () => {
    await twoUnheard("arrives");
    await anotherPhoneOnHole1();
  });
  it("N2 control, STAY: the same with both answers heard", async () => {
    await twoHeard();
    await anotherPhoneOnHole1();
  });
});

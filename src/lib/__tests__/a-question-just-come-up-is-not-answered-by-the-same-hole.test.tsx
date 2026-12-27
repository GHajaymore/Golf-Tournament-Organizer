import { describe, expect, it } from "vitest";
import { aFreshPhoneForEachRow, asking, club, doing, enter, n, nextOut, screen, settle, wait, type Door } from "./lost-score-doors";
import { aClubThatReadsTheOrder, DESK_CARDS_IN_ORDER, IN_ORDER, PARTNERS_IN_ORDER, theClubPuts, theFilePuts, theirsIsDrawnOver } from "./ordered-doors";

/**
 * THE SAME HOLE PRESSED AGAIN THE MOMENT THE QUESTION ABOUT IT COMES UP (27 Dec 2026), at the real screens. Somebody else's score was drawn
 * on hole 2 and the hole pressed before it could be read, so she is asked. Nobody can have read that question yet either, so a second
 * press is no answer to it: the other score stands, and she is asked again. Half a second later it is one, as it was.
 *
 * RED when written, at nine of the eleven; the two partners' cards ask nothing, and draw the club's score again.
 * The rule alone: `a-press-says-its-order.test.ts`.
 */
aFreshPhoneForEachRow();
aClubThatReadsTheOrder();

describe.each([...IN_ORDER, ...PARTNERS_IN_ORDER, ...DESK_CARDS_IN_ORDER])("the question about hole 2 has just come up, and hole 2 is pressed again: $name", (d: Door) => {
  const theirs = [d.third, d.other, d.three, n];
  const hers = [d.third, d.oneAgain, d.three, n];
  /** `comes`: how the other score reached the club. */
  const askedNow = async (comes: typeof theClubPuts) => {
    await theirsIsDrawnOver(d, n, d.other, comes);
    await enter(2, d.mine);
    const save = await nextOut();
    await doing(save.answer);
    await wait(0);
    expect({ club: club.held, asked: asking() }, "CONTROL: refused, and asked").toEqual({ club: theirs, asked: true });
  };

  it.each([
    { how: "somebody else who keeps this score", comes: theClubPuts },
    { how: "a figure that says no number of its own", comes: theFilePuts },
  ])("at once: the other score stands ($how)", async ({ comes }) => {
    await askedNow(comes);
    await enter(2, d.oneAgain);
    await settle();
    expect(club.held, "a press made before the question could be read went over the other score").toEqual(theirs);
    expect(asking(), "and she is asked again").toBe(true);
  });

  it("CONTROL: half a second after it came up: it goes in, and nothing is asked", async () => {
    await askedNow(theClubPuts);
    await wait(500);
    await enter(2, d.oneAgain);
    await settle();
    expect({ club: club.held, screen: screen(), asked: asking() }).toEqual({ club: hers, screen: hers, asked: false });
  });
});

import { describe, expect, it } from "vitest";
import { aFreshPhoneForEachRow, asking, club, doing, enter, n, nextOut, open, out, press, reload, screen, settle, shut, tryAgain, wait, type Door } from "./lost-score-doors";
import { aClubThatReadsTheOrder, DESK_CARDS_IN_ORDER, DESK_STROKES_IN_ORDER, IN_ORDER, PARTNERS_IN_ORDER, theFileSays, theirsIsDrawnOver } from "./ordered-doors";

/**
 * A FILE COMES IN WHILE A SCORE PRESSED HERE HAS NOT REACHED THE CLUB (27 Dec 2026), at the real screens. Hole 2 is pressed; the club's own
 * write (a file, a match worked again) puts another score there. The club kept no word of that, so hers went over it with nobody asked:
 *   (a) every save of it was lost, and the page is opened again;
 *   (b) the question about it is up, and hole 4 is scored.
 * The file's stands until she answers. A page that asks takes Keep mine once, and then both are in.
 *
 * The same on real rows: `a-figure-the-club-puts-there-is-a-write.audit.test.ts`.
 */
aFreshPhoneForEachRow();
aClubThatReadsTheOrder();

const ON_THE_PAGE = [...IN_ORDER, ...PARTNERS_IN_ORDER, ...DESK_CARDS_IN_ORDER];

describe.each([...ON_THE_PAGE, DESK_STROKES_IN_ORDER])("(a) opened again with a press the club never had: $name", (d: Door) => {
  it.each([
    { when: "after the press", drawnFirst: false },
    { when: "before it, and drawn a moment ago", drawnFirst: true },
  ])("the file came $when: its score stands", async ({ drawnFirst }) => {
    await open(d, [d.third, n, n, n]);
    await enter(3, d.three);
    const third = await nextOut();
    if (drawnFirst) theFileSays(2, d.other);
    await doing(third.answer);
    await wait(0);
    await enter(2, d.mine);
    for (let i = 0; i < 3; i += 1) {
      await wait(500);
      for (const save of out()) await doing(save.lose);
    }
    await shut();
    for (const save of out()) await doing(save.lose);
    if (!drawnFirst) theFileSays(2, d.other);
    await reload();
    await settle();
    await tryAgain();
    await settle();
    expect(club.held, "her press from before the file went over it, and nobody was asked").toEqual([d.third, d.other, d.three, n]);
  });
});

describe.each(ON_THE_PAGE)("(b) another hole scored with the question open: $name", (d: Door) => {
  /** On a partner's card the club's score is taken and said, and the marker presses again: nothing is left to choose. */
  const chooses = !PARTNERS_IN_ORDER.includes(d);

  it(`the file's score stands${chooses ? ", she is still asked, and Keep mine puts both in" : ", and hole 4 is in"}`, async () => {
    await theirsIsDrawnOver(d, n, d.other, theFileSays);
    await enter(2, d.mine);
    await settle();
    expect(asking(), "CONTROL: hole 2 was pressed the moment the file's score was drawn").toBe(true);
    await wait(1_000);
    await enter(4, d.oneAgain);
    await settle();
    expect(club.held[1], "scoring hole 4 answered the question for her").toBe(d.other);
    if (chooses) {
      expect(asking(), "still asked").toBe(true);
      await press("Keep mine");
      await settle();
    }
    const both = [d.third, chooses ? d.mine : d.other, d.three, d.oneAgain];
    expect({ club: club.held, screen: screen(), asked: asking() }).toEqual({ club: both, screen: both, asked: false });
  });
});

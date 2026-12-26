import { describe, expect, it } from "vitest";
import {
  aFreshPhoneForEachRow, asking, backTo, club, doing, MY_CARD, n, nextOut, open, out, PARTNER, PARTNER_SIGNED_IN, phone, press, put, ROUND_CODE, says, screen, settle, shut,
  type Card, type Cell, type Door, type Save,
} from "./lost-score-doors";
import { aClubThatReadsTheOrder, sayingItsOrder } from "./ordered-doors";
import { parkedRows } from "./parked-rows";

/**
 * "THE CLUB'S IS SHOWN", AFTER A RELOAD WITH A SAVE STILL OUT (QA's place for the last two, 25 Dec 2026). A score leaves the phone, nobody
 * answers for it, and the page is opened again. The club's own score is on the card, and the page says so: "This phone had another score,
 * not sent, for hole 1 (6). The club's is shown." These rows ask that sentence of pages that say the order of their presses, as every page
 * does today; `what-a-reopened-page-sends` has the pages from before.
 *
 * Two things must hold whatever becomes of the save. No score is lost, written over or signed by the page's mistake: those rows are here
 * and green. And the sentence is true: the save may land AFTER the page was drawn, and then the club holds the 6, or a blank, while the
 * page goes on saying that it was not sent and that the club's is shown. Those rows are parked, by name, for the piece that puts it right.
 *
 * Four holes, par 4. The club's 1st is a 4. On a partner's card a 6 is entered; on the player's own the hole is cleared, because there
 * another score is put to the player as a question, and says nothing of this kind.
 */
parkedRows("the-clubs-is-shown-only-while-it-is.test.tsx");
aFreshPhoneForEachRow();

const PARTNERS = [PARTNER, PARTNER_SIGNED_IN];
const ROWS = [
  ...PARTNERS.map((d) => ({ name: d.name, d, entered: 6 as Cell, note: "Ben: this phone had another score, not sent, for hole 1 (6). The club’s is shown. Check it." })),
  ...[ROUND_CODE, MY_CARD].map((d) => ({ name: d.name, d, entered: n as Cell, note: "Hole 1 was cleared on this phone, not sent. The club’s is shown. Clear it again if it should be blank." })),
];
const bare = (words: string) => words.replace(/\s+/g, "");
/** The sentence, where the page says it; else what the page does say, so that a red prints it. */
const told = (words: string) => (bare(says()).includes(bare(words)) ? words : says().trim() || "(the page says nothing)");
const claims = () => bare(says()).includes(bare("The club’s is shown"));

/** How many saves had left the phone when the page was opened again. */
let opened = 0;
const sentSince = () => club.carried.slice(opened).map((s) => s.card);

/** Hole 1 is entered over the club's 4, and nobody answers. The page is closed and opened again: the club's 4 is on it. The save may still arrive. */
async function openedWithOneOut(d: Door, held: Card, entered: Cell): Promise<Save> {
  const page = sayingItsOrder(d);
  await open(page, held);
  await put(1, entered);
  const first = await nextOut();
  await doing(first.lose);
  await shut();
  for (const s of out()) await doing(s.lose);
  opened = club.carried.length;
  await backTo(page.screen());
  expect({ club: [...club.held], screen: screen() }, "CONTROL: the save has not landed, and the club's card is on the screen").toEqual({ club: held, screen: held });
  return first;
}
const lands = async (first: Save, entered: Cell) => {
  await doing(first.arrive);
  expect(club.held[0], "CONTROL: it landed after the page was drawn").toBe(entered);
};
/** The signal comes back, twice, and whatever the page sends by itself has gone and is answered. */
const quiet = async () => {
  for (let i = 0; i < 2; i += 1) {
    phone.heard("online");
    await settle();
  }
};

// A loop, so that each name is as it is written here: the parked rows are found by theirs.
for (const { name, d, entered, note } of ROWS) describe(`a page opened again with a save out: ${name}`, () => {
  aClubThatReadsTheOrder();

  it("the save has not landed: the club's 4 is on the screen, the page says so, and nothing is sent", async () => {
    await openedWithOneOut(d, [4, n, n, n], entered);
    await quiet();
    expect({ said: told(note), club: [...club.held], screen: screen(), sent: sentSince() }).toEqual({ said: note, club: [4, n, n, n], screen: [4, n, n, n], sent: [] });
  });

  it("it lands after the page was drawn: nothing is sent over it, and the next hole brings it on to the card and takes the sentence away", async () => {
    const first = await openedWithOneOut(d, [4, n, n, n], entered);
    await lands(first, entered);
    await quiet();
    expect({ club: [...club.held], sent: sentSince() }, "nobody has pressed").toEqual({ club: [entered, n, n, n], sent: [] });
    await put(2, 5);
    await settle();
    expect({ club: [...club.held], screen: screen(), claims: claims() }).toEqual({ club: [entered, 5, n, n], screen: [entered, 5, n, n], claims: false });
  });

  it("the save lands after the page was drawn: the page does not say that the club's is shown while the club holds something else", async () => {
    const first = await openedWithOneOut(d, [4, n, n, n], entered);
    await lands(first, entered);
    await quiet();
    expect({ claims: claims(), untrue: claims() && screen()[0] !== club.held[0] }).toMatchObject({ untrue: false });
  });
});

describe.each([ROUND_CODE, MY_CARD])("signing over it, $name", (d) => {
  aClubThatReadsTheOrder();

  it("the clear lands after the page was drawn, and Certify is pressed on the 4 it shows: nothing is signed, and the hole is blank on the card", async () => {
    const first = await openedWithOneOut(d, [4, 4, 4, 4], n);
    await lands(first, n);
    await press(/Certify my card/);
    await settle();
    expect({ signed: club.signed.length, club: [...club.held], screen: screen(), asked: asking(), claims: claims() }).toEqual({
      signed: 0, club: [n, 4, 4, 4], screen: [n, 4, 4, 4], asked: false, claims: false,
    });
  });
});

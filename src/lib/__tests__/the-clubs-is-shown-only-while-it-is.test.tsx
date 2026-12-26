import { describe, expect, it } from "vitest";
import {
  aFreshPhoneForEachRow, asking, backTo, club, doing, enter, MY_CARD, n, nextOut, open, out, PARTNER, PARTNER_SIGNED_IN, phone, press, put, reload, ROUND_CODE, says, screen, settle, shut,
  type Card, type Cell, type Door, type Save,
} from "./lost-score-doors";
import { aClubThatReadsTheOrder, DESK_CARDS_IN_ORDER, IN_ORDER, sayingItsOrder, theClubPuts } from "./ordered-doors";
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

/**
 * SOMEBODY PRESSES AFTER THE SAVE HAS LANDED LATE (QA's ruling on this sentence, 26 Dec 2026, condition 3). What was pressed is the
 * person's last word: it was pressed after the old score was entered, and before anybody told them that the old one was in. So the club
 * ends with it, the screen shows it, and nobody is asked again. A club left on the old score under a card that says the other is a wrong
 * score that nobody is told of.
 */
const stands = (card: Card) => ({ club: card, screen: card, asked: false, claims: false });
const ended = () => ({ club: [...club.held], screen: screen(), asked: asking(), claims: claims() });

describe.each(ROWS)("the figure the page shows is pressed, $name", ({ d, entered }) => {
  aClubThatReadsTheOrder();

  it("the save lands after the page was drawn, and the 4 it shows is pressed: the club ends with the 4", async () => {
    const first = await openedWithOneOut(d, [4, n, n, n], entered);
    await lands(first, entered);
    await put(1, 4);
    await settle();
    expect(ended()).toEqual(stands([4, n, n, n]));
  });
});

/** The question's button for the club's score, by either of its names. A partner's card asks none, and Score entry's match has no such choice. */
const THEIRS = /^(Use theirs|Discard them)$/;

describe.each([ROUND_CODE, MY_CARD])("the club's score is chosen on the hole itself, $name", (d) => {
  aClubThatReadsTheOrder();
  /** The club's 4, a 6 entered over it and not heard of, and the page opened again: the player is asked, 6 or 4. The 4 is chosen, before the 6 lands or after. */
  const fourChosen = async (held: Card, sixLands: "before" | "after") => {
    await open(sayingItsOrder(d), held);
    await put(1, 6);
    const first = await nextOut();
    await doing(first.lose);
    await reload();
    for (const s of out()) await doing(s.lose);
    await settle();
    expect({ asked: asking(), screen: screen()[0], club: club.held[0] }, "CONTROL: asked, the 6 on the screen and the 4 at the club").toEqual({ asked: true, screen: 6, club: 4 });
    if (sixLands === "before") await lands(first, 6);
    await press(THEIRS);
    await settle();
    if (sixLands === "before") return;
    expect(ended(), "CONTROL: answered, with the 6 still on its way").toEqual(stands(held));
    await doing(first.arrive);
    await settle();
  };

  it("the 6 lands while the question is open, and the club's 4 is chosen: the club ends with the 4", async () => {
    await fourChosen([4, n, n, n], "before");
    expect(ended()).toEqual(stands([4, n, n, n]));
  });

  it("the club's 4 is chosen, and the 6 lands after that: the club ends with the 4", async () => {
    await fourChosen([4, n, n, n], "after");
    expect(ended()).toEqual(stands([4, n, n, n]));
  });

  it.each([
    { when: "the 6 lands and the club's 4 is chosen", sixLands: "before" },
    { when: "the club's 4 is chosen and the 6 lands after that", sixLands: "after" },
  ] as const)("on a whole card, $when, and Certify is pressed: no other card than the one shown is signed, and a 6 on it is said", async ({ sixLands }) => {
    await fourChosen([4, 4, 4, 4], sixLands);
    await press(/Certify my card/);
    await settle();
    const four = club.held.join() === "4,4,4,4";
    expect({ screen: screen(), signedOverAnother: club.signed.length > 0 && !four, silent: !four && !bare(says()).includes(bare("Hole 1 is now 6")) }).toEqual({
      screen: [...club.held], signedOverAnother: false, silent: false,
    });
  });
});

describe.each([...IN_ORDER, ...DESK_CARDS_IN_ORDER])("the club's score is chosen on another hole, $name", (d) => {
  aClubThatReadsTheOrder();

  it("hole 1 was put back over a save not heard of, the page opened again, and the question is about the 3rd; the save lands, and theirs is chosen: hole 1 stays as put back, and the 3rd is theirs", async () => {
    await open(d, [d.mine, n, n, n]);
    await enter(1, d.other);
    const first = await nextOut();
    await doing(first.lose);
    await put(1, d.mine);
    await reload();
    for (const s of out()) await doing(s.lose);
    theClubPuts(3, d.other);
    await enter(3, d.three);
    await doing((await nextOut()).answer);
    expect({ asked: asking(), club: [...club.held] }, "CONTROL: asked, and nothing is written").toEqual({ asked: true, club: [d.mine, n, d.other, n] });
    await doing(first.arrive);
    expect(club.held, "CONTROL: the first save landed while the question was open").toEqual([d.other, n, d.other, n]);
    await press(THEIRS);
    await settle();
    expect(ended()).toEqual(stands([d.mine, n, d.other, n]));
  });
});

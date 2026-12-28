import { describe, expect, it } from "vitest";
// First, before any screen: the stand-ins are there.
import {
  aFreshPhoneForEachRow, asking, backTo, club, DESK_CASUAL, DESK_SAVED, DESK_SIDE, doing, drawn, end, enter, MY_CARD, n, nextOut, open, out, phone, press, put, reload, ROUND_CODE, says, screen, settle, shut, TEAM, tryAgain, wait,
  type Card, type Door, type Save,
} from "./lost-score-doors";
import { aClubThatReadsTheOrder, certifiedAtTheClub, DESK_CARDS_IN_ORDER, FROM_BEFORE, IN_ORDER, MATCH_CARD_IN_ORDER, MY_CARD_IN_ORDER, PARTNERS_IN_ORDER, ROUND_CODE_IN_ORDER, row, SIDE_CARD_IN_ORDER, TAPPED_IN_ORDER, theClubPuts } from "./ordered-doors";

/**
 * THE CLUB'S FIGURE IS CHOSEN, AND THIS PAGE'S OWN OLDER SAVE LANDS (26 Dec 2026). A person is put two figures for one hole and presses
 * "Use theirs". A save of this page's from before that press is still on its way, and nobody has heard of it.
 *
 * Written from what must be true for the person, before the cure and not by whoever builds it:
 * - what they pressed last stands at the club, or they are told that it does not;
 * - nobody else's figure is written over unsaid;
 * - no other card is signed than the one shown.
 *
 * Choosing is a press like any other, so an older save of the same page goes over nothing, before it or after it.
 *
 * A row that says KNOWN LIMIT pins what a page does today, and is wrong for the person. Whoever cures it turns the row round.
 *
 * Four holes, par 4. On a stroke card the club's 1st is a 4, a 6 is entered over it, and a 7 or a 5 is somebody else's.
 */
aFreshPhoneForEachRow();
aClubThatReadsTheOrder();

/** The question's two buttons, each by either of its names. */
const THEIRS = /^(Use theirs|Discard them)$/;
const MINE = /^(Keep mine|Send these holes)$/;
/** Over a certified card. */
const KEEP = "Keep the certified card";
const stands = (card: Card) => ({ club: card, screen: card, asked: false });
const loseAll = async () => {
  for (const s of out()) await doing(s.lose);
};
/** Does the page say anything at all of a score that is not as it was entered here? */
const told = () => /not on the (card|match)|changed at the club|another score|is now \d|not saved|not sent/i.test(says());
/** What the button to sign a player's own card says. */
const badge = () => (/Certify my card/.test(says()) ? "Certify my card" : /\bCertified\b/.test(says()) ? "Certified" : "neither");
/** For a red: what the page did say. */
const page = () => `the page says: "${says().replace(/\s+/g, " ").trim()}"`;

/* ── Part 1: a player's own card, by round code and signed in ──────────────────────────────────────────────────────── */

const OWN = [ROUND_CODE_IN_ORDER, MY_CARD_IN_ORDER];

/** The club's 4, a 6 over it that nobody answers for, and the page opened again: the player is asked, 6 or 4. The 6 is still on its way. */
async function askedAfterAReload(d: Door, held: Card = [4, n, n, n]): Promise<Save> {
  await open(d, held);
  await put(1, 6);
  const first = await nextOut();
  await doing(first.lose);
  await reload();
  await loseAll();
  await settle();
  expect({ asked: asking(), screen: screen()[0], club: [...club.held] }, "CONTROL: asked, the 6 on the screen and the 4 at the club").toEqual({ asked: true, screen: 6, club: held });
  return first;
}

describe.each(OWN)("the club's figure is chosen on a card found on the phone, $name", (d) => {
  it("their figure changes again before the choice arrives: theirs stands, the player is not left with a 4 unsaid, and the old 6 goes over nothing", async () => {
    const first = await askedAfterAReload(d);
    theClubPuts(1, 5);
    await press(THEIRS);
    await settle();
    expect({ club: [...club.held], unsaid: screen()[0] !== club.held[0] && !asking() && !told() }, page()).toEqual({ club: [5, n, n, n], unsaid: false });
    await doing(first.arrive);
    await settle();
    expect(club.held, "the 6 is an older press than the committee's 5").toEqual([5, n, n, n]);
    if (asking()) await press(THEIRS);
    await settle();
    expect(end(), page()).toEqual(stands([5, n, n, n]));
  });

  it("their figure changes and comes back to the 4 before it is chosen, and the 6 lands after: the 4 stands", async () => {
    const first = await askedAfterAReload(d);
    theClubPuts(1, 5);
    theClubPuts(1, 4);
    await press(THEIRS);
    await settle();
    await doing(first.arrive);
    await settle();
    expect(end(), page()).toEqual(stands([4, n, n, n]));
  });

  it("chosen with no signal, and the 6 lands meanwhile: the hole does not read \"Sent\", and the 4 goes in when the signal is back", async () => {
    const first = await askedAfterAReload(d);
    await press(THEIRS);
    for (let i = 0; i < 4; i += 1) {
      await wait(500);
      await loseAll();
    }
    const mark = drawn.pages[0].sync?.[0];
    await doing(first.arrive);
    expect(club.held[0], "CONTROL: the 6 landed while the choice was on the phone").toBe(6);
    phone.heard("online");
    await settle();
    expect({ ...end(), saidSentWithNoSignal: mark === "sent" }, page()).toEqual({ ...stands([4, n, n, n]), saidSentWithNoSignal: false });
  });

  /** The 4 is chosen and the page left in the same breath, so nothing of the choice gets through. Then the page is opened again. */
  const chosenAndLeft = async (held: Card, sixLands: "before" | "between" | "after") => {
    const first = await askedAfterAReload(d, held);
    await press(THEIRS);
    await shut();
    await loseAll();
    expect(club.held, "CONTROL: neither is in when the page is left").toEqual(held);
    if (sixLands === "before") await doing(first.arrive);
    await backTo(d.screen());
    if (sixLands === "between") await doing(first.arrive);
    await settle();
    if (sixLands !== "after") return;
    expect(club.held, "CONTROL: the 6 is still on its way").toEqual(held);
    await doing(first.arrive);
    await settle();
  };
  it.each([
    { when: "before the page is opened again", sixLands: "before" },
    { when: "as it is opened, before it sends anything", sixLands: "between" },
    { when: "after it was opened and had gone quiet", sixLands: "after" },
  ] as const)("chosen, the page left before it went and opened again, and the 6 lands $when: the 4 stands", async ({ sixLands }) => {
    await chosenAndLeft([4, n, n, n], sixLands);
    expect(end(), page()).toEqual(stands([4, n, n, n]));
  });
  it.each([
    { when: "before the page is opened again", sixLands: "before" },
    { when: "after it was opened and had gone quiet", sixLands: "after" },
  ] as const)("the same on a whole card, the 6 landing $when, and Certify is pressed: the card signed is the one that was chosen", async ({ sixLands }) => {
    const whole: Card = [4, 4, 4, 4];
    await chosenAndLeft(whole, sixLands);
    await press(/Certify my card/);
    await settle();
    expect({ ...end(), signed: club.signed.length }, page()).toEqual({ ...stands(whole), signed: 1 });
  });

  it.each([
    { when: "the 1st lands while the question is open", lands: "before" },
    { when: "both land after the choice", lands: "after" },
  ] as const)("two holes in two saves, the committee has changed the 2nd, and theirs is chosen for both; $when: both are theirs", async ({ lands }) => {
    await open(d, [4, 4, n, n]);
    await put(1, 6);
    const one = await nextOut();
    await doing(one.lose);
    await put(2, 6);
    const both = await nextOut();
    await doing(both.lose);
    theClubPuts(2, 5);
    await reload();
    await loseAll();
    await settle();
    expect({ asked: asking(), screen: screen(), club: [...club.held] }, "CONTROL: asked about both").toEqual({ asked: true, screen: [6, 6, n, n], club: [4, 5, n, n] });
    const land = async () => {
      await doing(one.arrive);
      await doing(both.arrive);
    };
    if (lands === "before") {
      await land();
      expect(club.held, "CONTROL: the first landed, and the second not over the committee's 5").toEqual([6, 5, n, n]);
    }
    await press(THEIRS);
    await settle();
    if (lands === "after") await land();
    await settle();
    expect(end(), page()).toEqual(stands([4, 5, n, n]));
  });

  it.each([{ sixLands: "before" }, { sixLands: "after" }] as const)("CONTROL: the player's own 6 is kept, and the first save of it lands $sixLands that: the 6 stands", async ({ sixLands }) => {
    const first = await askedAfterAReload(d);
    if (sixLands === "before") await doing(first.arrive);
    await press(MINE);
    await settle();
    if (sixLands === "after") await doing(first.arrive);
    await settle();
    expect(end(), page()).toEqual(stands([6, n, n, n]));
  });

  /**
   * A 6 that nobody answers for, and the card certified since at the club's 4, on another phone of theirs (cases 4 and 7 of the ruling on
   * a signed card, 26 Dec 2026). No save changes a certified card, so the 6 goes over nothing whenever it lands, and the 4 chosen is a press.
   */
  const whole: Card = [4, 4, 4, 4];
  const askedOnACertifiedCard = async () => {
    await open(d, whole);
    await put(1, 6);
    const first = await nextOut();
    await doing(first.lose);
    expect(certifiedAtTheClub().ok).toBe(true);
    await shut();
    await loseAll();
    const opened = club.carried.length;
    await backTo(d.screen());
    await settle();
    expect({ asked: asking(), screen: screen()[0], club: [...club.held], sent: club.carried.length - opened }, "CONTROL: asked, on a certified card, and nothing went").toEqual({ asked: true, screen: 6, club: whole, sent: 0 });
    expect(badge(), "CONTROL: the page is drawn certified").toBe("Certified");
    return { first, opened };
  };

  it("a CERTIFIED card: it is kept, and that goes as a press, so the 6 that lands after it is an older one: the 4 stands, and the card is still certified", async () => {
    const { first, opened } = await askedOnACertifiedCard();
    await press(KEEP);
    await settle();
    expect({ ...end(), sent: club.carried.length - opened, row: row.status, badge: badge() }, page()).toEqual({ ...stands(whole), sent: 1, row: "certified", badge: "Certified" });
    await doing(first.arrive);
    await settle();
    expect({ ...end(), sent: club.carried.length - opened, row: row.status, badge: badge() }, page()).toEqual({ ...stands(whole), sent: 1, row: "certified", badge: "Certified" });
  });

  it("the same with the 6 landing before the choice: it goes over nothing, and the card is certified before the choice and after it", async () => {
    const { first } = await askedOnACertifiedCard();
    await doing(first.arrive);
    expect({ club: club.held[0], row: row.status }).toEqual({ club: 4, row: "certified" });
    await press(KEEP);
    await settle();
    expect({ ...end(), row: row.status, badge: badge() }, page()).toEqual({ ...stands(whole), row: "certified", badge: "Certified" });
  });

  it("the 6 is chosen with Change my card: the card is opened, the 6 is in, and Certify signs it again", async () => {
    await askedOnACertifiedCard();
    await press("Change my card");
    await settle();
    expect({ ...end(), row: row.status, badge: badge() }, page()).toEqual({ ...stands([6, 4, 4, 4]), row: "entered", badge: "Certify my card" });
    await press(/Certify my card/);
    await settle();
    expect({ ...end(), row: row.status, badge: badge(), signed: club.signed.length }, page()).toEqual({ ...stands([6, 4, 4, 4]), row: "certified", badge: "Certified", signed: 1 });
  });
});

/** By round code only: My card sends nothing while it asks about a card found on the phone. */
describe(`the score is changed under the question, ${ROUND_CODE_IN_ORDER.name}`, () => {
  it("the score is changed under the question, that save is refused after theirs is chosen, and the first 6 lands: the 4 stands", async () => {
    const first = await askedAfterAReload(ROUND_CODE_IN_ORDER);
    await put(1, 7);
    const changed = await nextOut();
    expect({ asked: asking(), screen: screen()[0] }, "CONTROL: still asked, with the 7 on the screen").toEqual({ asked: true, screen: 7 });
    await press(THEIRS);
    await doing(changed.arrive);
    expect(club.held, "CONTROL: the 7 was refused").toEqual([4, n, n, n]);
    await doing(changed.answer);
    await settle();
    expect(end(), "CONTROL: the 4 is chosen, with the first 6 still on its way").toEqual(stands([4, n, n, n]));
    await doing(first.arrive);
    await settle();
    expect(end(), page()).toEqual(stands([4, n, n, n]));
  });
});

/**
 * Nobody is asked about somebody else's card: the club's figure is taken and said ("you had 3"), and the marker presses again. That is
 * so too where the save the club refused was not the last press, and an older one of this phone's is still on its way.
 */
describe.each(PARTNERS_IN_ORDER)("the marker presses again while a save is out, $name", (d) => {
  it.each([
    { what: "another figure", puts: [7], holds: 7 },
    { what: "another figure, and the first one back", puts: [7, 4], holds: 4 },
  ])("CONTROL: the club puts $what and refuses that save: the club's stands and is said, the first 6 goes over nothing, and the next press goes in", async ({ puts, holds }) => {
    await open(d, [4, n, n, n]);
    await put(1, 6);
    const first = await nextOut();
    await doing(first.lose);
    await put(1, 5);
    const refused = await nextOut();
    puts.forEach((v) => theClubPuts(1, v));
    await put(1, 3);
    await doing(refused.arrive);
    expect(club.held, "CONTROL: the 5 was refused").toEqual([holds, n, n, n]);
    await doing(refused.answer);
    await settle();
    // On this card "asked" is that the figure taken off is named.
    expect({ ...end(), named: /you had 3\b/.test(says()) }, page()).toEqual({ club: [holds, n, n, n], screen: [holds, n, n, n], asked: true, named: true });
    await doing(first.arrive);
    await settle();
    expect(end(), page()).toEqual({ club: [holds, n, n, n], screen: [holds, n, n, n], asked: true });
    await put(1, 3);
    await settle();
    expect(end(), page()).toEqual(stands([3, n, n, n]));
  });

  /**
   * The club's 4 came on to this screen with no press, so it is nobody's word here and nothing may go for it. The figure this phone sent
   * first is the likely one for the committee to enter, and a 4 that named that 6 as read would go over it. A save is written here only when
   * it is let land, in `settle`, so one that left with the answer lands after the committee's 6; and it is counted, whenever it left.
   */
  it("the club's first figure is back and that save is refused, and then the committee enters the 6 this phone had sent first: nothing more goes, and the committee's 6 stands", async () => {
    await open(d, [4, n, n, n]);
    await put(1, 6);
    await doing((await nextOut()).lose);
    await put(1, 5);
    const refused = await nextOut();
    theClubPuts(1, 7);
    theClubPuts(1, 4);
    await put(1, 3);
    const gone = club.carried.length;
    await doing(refused.answer);
    expect({ club: [...club.held], screen: screen()[0] }, "CONTROL: the 5 was refused, and the club's 4 is on the screen").toEqual({ club: [4, n, n, n], screen: 4 });
    theClubPuts(1, 6);
    await settle();
    expect({ club: [...club.held], sentSince: club.carried.slice(gone).map((s) => s.card) }, page()).toEqual({ club: [6, n, n, n], sentSince: [] });
  });
});

describe.each(FROM_BEFORE.filter((d) => d.key === ROUND_CODE.key || d.key === MY_CARD.key))("a page from before the order of presses, $name", (d) => {
  it("KNOWN LIMIT, as on the live site: the club's 4 is chosen and the 6 lands after it: the club holds the 6 under a 4, and nobody is told", async () => {
    const first = await askedAfterAReload(d);
    await press(THEIRS);
    await settle();
    expect(end(), "CONTROL: answered, with the 6 still on its way").toEqual(stands([4, n, n, n]));
    await doing(first.arrive);
    await settle();
    expect({ ...end(), told: told() }, page()).toEqual({ club: [6, n, n, n], screen: [4, n, n, n], asked: false, told: false });
  });
});

/* ── Part 2: the same button in a match on a phone and at Score entry ──────────────────────────────────────────────── */

/** `MatchKeeper`, `MatchStrokeKeeper` (a player's card, and a side's one ball), `StrokePlayEntry` and `TeamEntryClient` (each saving by itself, and by its button). */
const OTHERS: Door[] = [TAPPED_IN_ORDER, MATCH_CARD_IN_ORDER, SIDE_CARD_IN_ORDER, ...DESK_CARDS_IN_ORDER];
const ORDERS = [
  { when: "lands while the question is open, and theirs is chosen", lands: "before" },
  { when: "lands after theirs was chosen", lands: "after" },
] as const;

/** A score over the club's `mine` that nobody answers for. The save may still arrive. */
async function enteredUnheard(d: Door): Promise<Save> {
  await open(d, [d.mine, n, n, n]);
  await enter(1, d.other);
  const first = await nextOut();
  await doing(first.lose);
  return first;
}
/** The card goes again: by itself on a phone, and by the button where there is one. */
const goesAgain = async () => {
  await tryAgain();
  await settle();
};

describe.each(OTHERS)("the page opened again, $name", (d) => {
  it("the club's figure is the one the score was entered over: nobody is asked, the score goes in, and the first save landing after it changes nothing", async () => {
    const first = await enteredUnheard(d);
    await reload();
    await loseAll();
    await goesAgain();
    expect(end(), page()).toEqual(stands([d.other, n, n, n]));
    await doing(first.arrive);
    await settle();
    expect(end(), page()).toEqual(stands([d.other, n, n, n]));
  });
});

describe.each([...IN_ORDER, ...DESK_CARDS_IN_ORDER])("theirs is chosen while a save of this page's is on its way, $name", (d) => {
  it.each(ORDERS)("somebody else's figure goes back to what this page had read, the first save $when: it goes over nothing, and theirs is on the screen with the next hole", async ({ lands }) => {
    const first = await enteredUnheard(d);
    theClubPuts(1, d.third);
    await goesAgain();
    expect({ asked: asking(), club: club.held[0] }, "CONTROL: asked, theirs at the club").toEqual({ asked: true, club: d.third });
    theClubPuts(1, d.mine);
    if (lands === "before") await doing(first.arrive);
    await press(THEIRS);
    await settle();
    if (lands === "after") await doing(first.arrive);
    expect(club.held, page()).toEqual([d.mine, n, n, n]);
    await enter(2, d.mine);
    await settle();
    expect(end(), page()).toEqual(stands([d.mine, d.mine, n, n]));
  });

  /**
   * THE ROAD ON WHICH A SAVE CAN LAND ON THE VERY HOLE ASKED ABOUT. Somebody else gave the hole another figure and took it back, so the
   * club is as this page had read it, and the person is asked all the same. They change their score under the question: that press was
   * made knowing the club's figure, so the club would take it. No answer comes, and then they choose the club's.
   */
  it.each(ORDERS)("the score is changed under the question, and that save $when: theirs stands", async ({ lands }) => {
    await enteredUnheard(d);
    theClubPuts(1, d.third);
    theClubPuts(1, d.mine);
    await goesAgain();
    expect({ asked: asking(), screen: screen()[0], club: club.held[0] }, "CONTROL: asked, with the club as it was read").toEqual({ asked: true, screen: d.other, club: d.mine });
    await enter(1, d.third);
    const changed = await nextOut();
    if (lands === "before") {
      await doing(changed.arrive);
      expect(club.held[0], "CONTROL: it landed").toBe(d.third);
    }
    await doing(changed.lose);
    await wait(100);
    expect({ asked: asking(), screen: screen()[0] }, "CONTROL: still asked, with the changed score on the screen").toEqual({ asked: true, screen: d.third });
    await press(THEIRS);
    await settle();
    if (lands === "after") {
      expect(end(), "CONTROL: chosen, with that save still on its way").toEqual(stands([d.mine, n, n, n]));
      await doing(changed.arrive);
      await settle();
    }
    expect(end(), page()).toEqual(stands([d.mine, n, n, n]));
  });
});

describe.each([...FROM_BEFORE.filter((d) => IN_ORDER.some((one) => one.key === d.key)), DESK_CASUAL, DESK_SAVED, DESK_SIDE, TEAM])("a page from before the order of presses, $name", (d) => {
  it.each(ORDERS)("KNOWN LIMIT, as on the live site: somebody else's figure goes back to what this page had read, and the first save $when: the club holds the older score, and nobody is asked", async ({ lands }) => {
    const first = await enteredUnheard(d);
    theClubPuts(1, d.third);
    await goesAgain();
    expect({ asked: asking(), club: club.held[0] }, "CONTROL: asked, theirs at the club").toEqual({ asked: true, club: d.third });
    theClubPuts(1, d.mine);
    if (lands === "before") await doing(first.arrive);
    await press(THEIRS);
    await settle();
    if (lands === "after") await doing(first.arrive);
    await settle();
    // Nobody is told, but on a match's stroke card: since 27 Dec 2026 it says what the club had there as theirs was taken. That is the older
    // score itself where it had landed by then, and no word of it where it lands afterwards.
    const saysWhatCameIn = [MATCH_CARD_IN_ORDER.key, SIDE_CARD_IN_ORDER.key].includes(d.key);
    expect({ club: [...club.held], asked: asking(), told: told() }, page()).toEqual({ club: [d.other, n, n, n], asked: false, told: saysWhatCameIn });
    if (saysWhatCameIn) expect(says()).toContain(`Hole 1 is now ${lands === "before" ? d.other : d.mine}.`);
  });
});

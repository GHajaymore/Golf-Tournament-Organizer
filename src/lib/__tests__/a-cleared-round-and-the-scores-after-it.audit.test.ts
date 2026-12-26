import { describe, expect, it } from "vitest";
import {
  type Answer, BLANK, clearedThenSentAgain, type Held, ids, landsUnheard, type MedalWriter, numbersLeftOn, only, prisma, SIDE_IN_A_MEDAL, STROKE_CARD, toldNow,
} from "./cleared-sent-again";

/**
 * A CLEARED ROUND, AND WHAT IS SCORED AFTER IT (serious row 49, 24 Dec 2026), on real rows: a stroke card, and a side's one card in a
 * medal. Worked from section 8 of the design "a cleared round stays clear", and from Golf's ruling of the same day on what a phone says
 * of a cleared hole, before the cure was built.
 *
 * A save from before a Clear stays out whatever was entered since: the same score, another one, or the very score that was there before.
 * A second Clear leaves a higher number than the first. A press that never arrived before the Clear is from before it all the same. And
 * two limits are pinned as limits, not promises: a page opened between two Clears of which the second took nothing, and a save that
 * says no order (a page from before it could).
 *
 * Each row says RED (wrong when written, by reading) or CONTROL (right then, and still to be right).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-cleared-round-and-the-scores-after-it.audit.test.ts
 */
const NOTHING: Held = { cards: [], holes: "" };
const holding = (line: string): Held => ({ cards: [line], holes: "" });
const taken = (answer: Answer, what: string) => expect({ ok: answer.ok, says: answer.says }, what).toEqual({ ok: true, says: "" });
const CARDS = [STROKE_CARD, SIDE_IN_A_MEDAL];

const cleared = async (writer: MedalWriter) => expect(await writer.clearRound(), "CONTROL: it was cleared").toMatchObject({ ok: true });
/** A page opened now on a card nobody has begun, told what the club tells it, and hole 5 scored there: as the club enters it after a Clear. */
const enteredNow = async (writer: MedalWriter, strokes: number) => {
  const answer = await writer.phone(await toldNow(writer.stage(), writer.key())).press(5, strokes).send();
  taken(answer, "CONTROL: the club's own entry after the Clear is in");
  expect(await writer.held(), "CONTROL: and is what it holds").toEqual(holding(`A 5:${strokes}`));
};
/** The save stays out and the phone is told which hole. */
const staysOut = async (writer: MedalWriter, answer: Answer, stands: Held) => {
  expect(await writer.held(), "a score from before the Clear came back by itself").toEqual(stands);
  expect(answer.says, "the phone says nothing of hole 5, so the player reads Sent over a score the club does not hold").toMatch(/\bholes? (?:\d+(?:,| and) )*5\b/i);
};

describe.each(CARDS)("row 49, $name: the round cleared, and really scored again", (writer) => {
  // CONTROL.
  it("CONTROL the same score entered again, then the old save of that score: nothing written, nothing said", async () => {
    const save = await writer.aSave();
    await landsUnheard(writer, save);
    await cleared(writer);
    await enteredNow(writer, 4);
    taken(await save.send(), "the club holds that very score, and the player was asked about it");
    expect(await writer.held()).toEqual(holding("A 5:4"));
  });

  // CONTROL.
  it("CONTROL another score entered, then the old save: the club's stands, and the player is asked", async () => {
    const save = await writer.aSave();
    await landsUnheard(writer, save);
    await cleared(writer);
    await enteredNow(writer, 5);
    const again = await save.send();
    await staysOut(writer, again, holding("A 5:5"));
    expect(again.ok, "taken, and nobody is asked").toBe(false);
  });

  // RED: the club's new 4 is what the page had read, on a card whose number began again at 1, so the 6 is written over it.
  it("RED the same score entered again, then a DIFFERENT press from before the Clear that never arrived: the club's stands, and the player is asked", async () => {
    const phone = writer.phone(0);
    const four = await phone.press(5, 4).send();
    taken(four, "CONTROL: her 4 is in");
    phone.hears(four);
    const six = phone.press(5, 6);
    await cleared(writer);
    await enteredNow(writer, 4);
    const late = await six.send();
    await staysOut(writer, late, holding("A 5:4"));
    expect(late.ok, "taken, and nobody is asked").toBe(false);
  });
});

describe.each(CARDS)("row 49, $name: cleared twice", (writer) => {
  // RED.
  it("RED a card made between the two Clears: neither page's unheard save comes back", async () => {
    const first = await writer.aSave();
    await landsUnheard(writer, first);
    await cleared(writer);
    const second = writer.phone(await toldNow(writer.stage(), writer.key())).press(5, 6);
    await landsUnheard(writer, second, holding("A 5:6"));
    await cleared(writer);
    expect(await writer.held(), "CONTROL: nothing is left").toEqual(NOTHING);
    await staysOut(writer, await first.send(), NOTHING);
    await staysOut(writer, await second.send(), NOTHING);
  });

  // RED. Hers at 1, so the first Clear leaves 2; the card begun from it is 3, so the second leaves 4.
  it("RED a card made between them: the number goes up, 2 and then 4", async () => {
    await landsUnheard(writer, await writer.aSave());
    await cleared(writer);
    expect(await numbersLeftOn(writer.stage())).toEqual({ [writer.key()]: 2 });
    await enteredNow(writer, 6);
    await cleared(writer);
    expect(await numbersLeftOn(writer.stage())).toEqual({ [writer.key()]: 4 });
  });

  // RED. A Clear of a round with nothing in it says what the first one said, and forgets nothing.
  it("RED no card made between them: the first Clear's number stays, and the save from before it stays out", async () => {
    const save = await writer.aSave();
    await landsUnheard(writer, save);
    await cleared(writer);
    await cleared(writer);
    await staysOut(writer, await save.send(), NOTHING);
    expect(await numbersLeftOn(writer.stage())).toEqual({ [writer.key()]: 2 });
  });

  // CONTROL, and a limit, not a promise: the second Clear took nothing of hers, so it says nothing about a page opened before it.
  it("CONTROL a page opened between the two, whose press arrives after the second: written", async () => {
    await landsUnheard(writer, await writer.aSave());
    await cleared(writer);
    const press = writer.phone(await toldNow(writer.stage(), writer.key())).press(5, 6);
    await cleared(writer);
    taken(await press.send(), "that press is no older than the last card the club cleared");
    expect(await writer.held()).toEqual(holding("A 5:6"));
  });

  // RED. Code from before this, still answering while a new version goes out, begins a card at 1 whatever its round says.
  it("RED a card numbered from 1 under an old number: the next Clear goes above the higher of the two", async () => {
    await landsUnheard(writer, await writer.aSave());
    await cleared(writer);
    expect(await numbersLeftOn(writer.stage())).toEqual({ [writer.key()]: 2 });
    const page = writer.phone(2).press(5, 6);
    const card = { eventId: ids.event, stageId: writer.stage(), strokes: JSON.stringify(only(5, 5)), writeNo: 1 };
    if (writer === STROKE_CARD) await prisma.scorecard.create({ data: { ...card, playerId: ids.ann } });
    else await prisma.teamScorecard.create({ data: { ...card, matchId: "", teamId: ids.pair, playerId: "" } });
    await cleared(writer);
    expect(await numbersLeftOn(writer.stage()), "a Clear of a card at 1 went back below the number the pages were told").toEqual({ [writer.key()]: 3 });
    await staysOut(writer, await page.send(), NOTHING);
  });
});

describe.each(CARDS)("row 49, $name: a press from before the Clear that never arrived", (writer) => {
  // RED: her page was drawn before anybody scored, and the card that was cleared was begun by another page.
  it("RED on a page that had heard nothing: refused, and the phone is told", async () => {
    const press = writer.phone(0).press(5, 4);
    const club = await writer.phone(0).press(4, 4).send();
    taken(club, "CONTROL: the club entered hole 4");
    await clearedThenSentAgain(writer, press, writer.clearRound);
  });

  // CONTROL: this page had taken in number 1, and the card begun again starts at 0.
  it("CONTROL on a page that had heard an earlier hole: refused, and the phone is told", async () => {
    await clearedThenSentAgain(writer, await writer.aLaterSave(), writer.clearRound);
  });

  // CONTROL, and a limit, not a promise: a page from before a save could say its order. It is judged by what it read, which was blank.
  it("CONTROL a save that says no order: written, as it always was", async () => {
    await landsUnheard(writer, await writer.aSave());
    await cleared(writer);
    taken(await writer.door(only(5, 4), [...BLANK], undefined), "a page that cannot say its order was refused");
    expect(await writer.held()).toEqual(holding("A 5:4"));
  });
});

/**
 * GOLF'S RULING, 24 Dec 2026: a hole the club cleared with the round is not said as one "changed at the club or on another phone". The
 * phone can only say so if the answer does. HOW it says it is the builder's: the ruled words themselves, or a mark of the Clear beside
 * the holes. So either is taken here, and the words are held by hand in `a-cleared-card-leaves-its-number.test.ts`.
 */
const saysItWasAClear = (answer: Answer): boolean => {
  const beside = Object.entries((answer.whole ?? {}) as Record<string, unknown>).filter(([name]) => /clear/i.test(name));
  return /cleared by the club|the club cleared your card/i.test(answer.says) || beside.some(([, said]) => (Array.isArray(said) ? said.length > 0 : Boolean(said)));
};
describe.each(CARDS)("row 49, $name: the answer says it was a Clear", (writer) => {
  // RED.
  it("RED a hole the club cleared with the round: the answer says so", async () => {
    const save = await writer.aSave();
    await landsUnheard(writer, save);
    await cleared(writer);
    const again = await save.send();
    expect(saysItWasAClear(again), `the player cannot be told the club cleared the card. The answer: "${again.says}"`).toBe(true);
  });

  // CONTROL: nobody cleared the round, and "The club cleared your card" would be untrue.
  it("CONTROL a hole blanked on another phone: the answer does not say the club cleared it", async () => {
    const phone = writer.phone(0);
    for (const hole of [4, 5]) {
      const answer = await phone.press(hole, 4).send();
      taken(answer, `CONTROL: hole ${hole} is in`);
      phone.hears(answer);
    }
    const drawn = BLANK.map((v, i) => (i === 3 || i === 4 ? 4 : v));
    taken(await writer.phone(2, drawn).press(5, null).send(), "CONTROL: another phone took hole 5 off");
    expect(await writer.held(), "CONTROL: and it is off").toEqual(holding("A 4:4"));
    const late = await phone.press(5, 6).send();
    await staysOut(writer, late, holding("A 4:4"));
    expect(saysItWasAClear(late), late.says).toBe(false);
  });
});

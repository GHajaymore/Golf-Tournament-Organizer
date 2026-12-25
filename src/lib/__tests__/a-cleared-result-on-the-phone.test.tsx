import { describe, expect, it } from "vitest";
import { aFreshPhoneForEachRow, doing, drawn, n, nextOut, pair, phone, post, secondOut, settle, wait } from "./lost-score-doors";
import { act } from "./pressable";
import { MatchKeeper } from "@/components/MatchKeeper";
import { tapConflictWords, writeWhatChanged } from "@/lib/domain/card-write";
import { marginToHoles } from "@/lib/domain/match";
import type { KeptAt } from "@/lib/domain/match-card-base";
import { MATCH_CHANGED_ELSEWHERE, NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import { NO_NINES, readResultOnly, resultOnlyColumn } from "@/lib/domain/result-only";
import { refusedOver, resultOver, type ResultSaved } from "@/lib/domain/result-over-holes";
import { TRY_SAVING_AGAIN } from "@/lib/domain/score-refusal";
import { isResultWrittenOut } from "@/lib/domain/typed-result";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A RESULT THE DESK CLEARED, AND A PHONE THAT STILL SHOWS IT (24 Dec 2026). The real match card, its queue, its timers and the
 * phone's own store, against a club that judges by the real rule (`resultOver`).
 *
 * Ann's phone draws "Ann won 2&1". The desk clears the match. She taps a hole by mistake and taps it off again, and presses nothing
 * else. By the Golf Product Lead's ruling the match stays blank, she is told once, and only a person who enters the result puts one on.
 *
 * The phone says which results it sent by itself: one more thing at the end of the save, `true`. The club here reads it as the real
 * doors do: anything but `true` is a person's press.
 */
aFreshPhoneForEachRow();

const SIX = 6;
const BLANK: HoleResult[] = new Array<HoleResult>(SIX).fill(n);
type Winner = "A" | "H" | "B";
type Row = { holes: HoleResult[]; resultOnly: string };
const resultRow = (winner: Winner, margin: string): Row => {
  const holes = marginToHoles(winner, margin, SIX);
  return { holes, resultOnly: resultOnlyColumn(holes, NO_NINES) };
};
/** Ann won 2&1, and a halved match. */
const R = resultRow("A", "2&1");
const HALVED = resultRow("H", "");
const withHole = (hole: number, v: HoleResult): HoleResult[] => BLANK.map((was, i) => (i === hole - 1 ? v : was));

/** The Golf Product Lead's words, copied from the ruling. "Not saved." goes in front only where the club refused what this phone sent. */
const TAKEN_OFF = "The result shown here has been taken off the match since. Reload to see it. If the match has been played, enter the result again.";
const REFUSED = `Not saved. ${TAKEN_OFF}`;
const PUT_BACK = "the result the desk cleared is on the match again, and nobody pressed Save result";

let row: Row;
/** Every result that left this phone, and whether the phone said it had sent it by itself. */
let results: { winner: unknown; margin: unknown; byItself: boolean }[] = [];
/** The same saves, with everything each was handed. */
let handedOver: unknown[][] = [];
const byItself = (margin = "2&1", winner: Winner = "A") => ({ winner, margin, byItself: true });

/** The desk's Clear, as it leaves the row: every hole comes off, and the old mark stays in its column, where nothing reads it. */
const deskClears = () => void (row = { ...row, holes: [...BLANK] });

/** Holes tapped, judged as `writeTappedHoles` judges them. */
const clubTakesHoles = (card: HoleResult[], read: HoleResult[]): { ok: boolean; error?: string; holes?: HoleResult[]; replaced?: HoleResult[] } => {
  const holdsOtherThan = (other: HoleResult[]) => row.holes.some((h, i) => h !== other[i]);
  if (readResultOnly(row) && holdsOtherThan(read)) return { ok: false, error: "This match was entered as a final result. Nothing was overwritten. Reload to see it." };
  if (isResultWrittenOut(read) && holdsOtherThan(read) && holdsOtherThan(card)) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, replaced: row.holes };
  const verdict = writeWhatChanged<HoleResult>({ read, sent: card, stored: row.holes });
  if (!verdict.ok) return { ok: false, error: tapConflictWords(verdict.conflicts), holes: row.holes };
  row = { ...row, holes: verdict.card };
  return { ok: true, holes: row.holes };
};
/** A result, judged by the real rule. `sent` is what the phone handed over: match, winner, margin, nines, started from, pair, made in, whose concession it drew, and its own word. */
const clubTakesResult = (sent: unknown[]): ResultSaved => {
  const writing = resultRow(sent[1] as Winner, String(sent[2] ?? ""));
  const asked = { row: { holes: JSON.stringify(row.holes), resultOnly: row.resultOnly }, total: SIX, writing, startedFrom: sent[4], pressed: sent[8] !== true };
  const over = resultOver(asked);
  if (over === "already") return { ok: true };
  if (over !== "write") return refusedOver(over);
  row = writing;
  return { ok: true };
};

/** Whose phone it is, where a row asks what a save says of that. */
type Whose = { ids: [string, string]; kept: KeptAt | null };
const NOBODYS: Whose = { ids: ["", ""], kept: null };
const theCard = (held: Row, { ids, kept }: Whose) => (
  <MatchKeeper sides={{ ids, names: ids[0] ? ["Ann Zz", "Ben Zz"] : ["", ""] }} drawnAgain={false} kept={kept}
    match={{ ...pair, holes: held.holes, ...(readResultOnly(held) ? { resultOnly: NO_NINES } : {}) }} holes={SIX} pars={new Array<number>(SIX).fill(4)} stageId="s1"
    saveHoles={(_id, card, read) => post(() => clubTakesHoles(card, read), (error) => ({ ok: false, error }))}
    saveResult={(...sent: unknown[]) => {
      handedOver.push(sent);
      results.push({ winner: sent[1], margin: sent[2], byItself: sent[8] === true });
      return post<ResultSaved>(() => clubTakesResult(sent), (error) => ({ ok: false, error }));
    }}
  />
);
/** The match opened on this phone, as the page drew it. */
const opened = async (drew: Row, whose = NOBODYS) => {
  phone.show(theCard(drew, whose));
  await wait(10);
};
/** The club holds this, and the phone has it open. */
const onThePhone = async (held: Row, whose = NOBODYS) => {
  row = held;
  results = [];
  handedOver = [];
  await opened(held, whose);
};
/** The page is closed. What the phone kept stays on the phone. */
const closed = async () => {
  phone.show(<i />);
  await wait(10);
};

const radio = (name: string, at: number) => {
  const input = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === name)[at];
  act(() => (input.props.onChange as () => void)());
};
/** Hole by hole, and the answer is pressed. Pressed a second time the same, it comes off. */
const tap = async (hole: number, v: "A" | "B" | "H") => {
  radio("playmode", 0);
  await wait(0);
  act(() => drawn.pages[0].onPick!(hole - 1, v));
  await wait(0);
};
const onAndOff = async () => {
  await tap(3, "A");
  await tap(3, "A");
};
/** Final result, the winner and the margin as they stand, and Save result. */
const toTheResult = async () => {
  radio("playmode", 1);
  await wait(0);
};
/** What the button that saves a result reads: "Save result", or "Result saved" once one has been. */
const resultButton = () => phone.button(/^(Save result|Result saved)$/);
const pressesSaveResult = async () => {
  await toTheResult();
  phone.press(resultButton());
  await wait(10);
};
const card = () => [...(drawn.pages[0].holes as HoleResult[])];
const times = (words: string) => phone.text().split(words).length - 1;
/** The sentence, with or without "Not saved." in front of it. */
const timesToldTakenOff = () => times(TAKEN_OFF);
/** The line under the card that says where the holes are. */
const statusLines = () => phone.box.all().filter((x) => x.props.role === "status").map((x) => x.textContent.trim());
const saysSent = () => statusLines().filter((said) => /^Sent\b/.test(said)).length;
const waitingOnThePhone = () => [...phone.kept.keys()].filter((key) => key.startsWith("tourneyhq:pending-card:"));

/** The match is blank, the person was told once, and nothing is left on the phone to go again. */
const staysCleared = () => {
  expect(row.holes, PUT_BACK).toEqual(BLANK);
  expect(card(), "the card shows holes nobody tapped").toEqual(BLANK);
  expect(timesToldTakenOff(), "the person must be told, once, that the result was taken off the match").toBe(1);
  expect(times(REFUSED), "the club refused what this phone sent, so the sentence starts with Not saved.").toBe(1);
  expect(saysSent(), "the card says Sent beside a result the club did not take").toBe(0);
  expect(waitingOnThePhone(), "the old result is still on the phone, waiting to go again").toEqual([]);
};

describe("the desk clears the match, and a hole is tapped on and off", () => {
  it("C1: nothing had been sent in between: the match stays blank, and she is told once", async () => {
    await onThePhone(R);
    deskClears();
    await onAndOff();
    await settle();
    staysCleared();
    expect(results, "the phone must send the old result at most once, and say it sent it by itself").toEqual([byItself()]);
  });

  it("C1: the card does not say Sent about a result that was not saved", async () => {
    await onThePhone(R);
    deskClears();
    await onAndOff();
    await settle();
    expect(row.holes, PUT_BACK).toEqual(BLANK);
    expect(statusLines().filter((said) => /^Sent\b/.test(said)), "the card says Sent beside a result the club did not take").toEqual([]);
  });

  it("C2: the hole went first and was refused, and it came off while that was out: the same", async () => {
    await onThePhone(R);
    deskClears();
    await tap(3, "A");
    const third = await nextOut();
    await tap(3, "A");
    await doing(third.answer);
    await settle();
    staysCleared();
    expect(results, "the phone must send the old result at most once, and say it sent it by itself").toEqual([byItself()]);
  });

  it("a halved match, cleared: it is no more to be put back than a win", async () => {
    await onThePhone(HALVED);
    deskClears();
    await onAndOff();
    await settle();
    staysCleared();
    expect(results.map((r) => ({ winner: r.winner, byItself: r.byItself })), "the phone must say it sent the halved match by itself").toEqual([{ winner: "H", byItself: true }]);
  });

  it("she is told, and taps on and off again: nothing more is sent as a result", async () => {
    await onThePhone(R);
    deskClears();
    await onAndOff();
    await settle();
    expect(row.holes, PUT_BACK).toEqual(BLANK);
    await onAndOff();
    await settle();
    expect(row.holes, PUT_BACK).toEqual(BLANK);
    expect(results, "the phone went on sending a result it had been told was gone").toHaveLength(1);
  });

  it("the hole is left on: her hole lands, and the old result does not", async () => {
    await onThePhone(R);
    deskClears();
    await tap(3, "A");
    await settle();
    expect(row.holes, "the hole she tapped after the Clear is not in, or the old result is").toEqual(withHole(3, "A"));
    expect(results, "nobody pressed Save result, and a result was sent").toEqual([]);
    expect(timesToldTakenOff(), "the result she was shown is off the match, and nothing told her").toBe(1);
    expect(times(REFUSED), "her hole is in, and the sentence says Not saved.").toBe(0);
    expect(saysSent(), "the card says Sent beside the sentence").toBe(0);
  });

  // The common order on a real phone: the hole is answered for before she has taken it off again.
  it.each(["as soon as it is answered", "when it is in"])("the hole reached the club first, and comes off %s: the match is blank, and she is told once", async (when) => {
    await onThePhone(R);
    deskClears();
    await tap(3, "A");
    const third = await nextOut();
    await doing(third.answer);
    if (when === "when it is in") {
      await settle();
      expect(row.holes, "CONTROL: her hole is in").toEqual(withHole(3, "A"));
    }
    await tap(3, "A");
    await settle();
    expect(row.holes, PUT_BACK).toEqual(BLANK);
    expect(card(), "the card shows holes nobody tapped").toEqual(BLANK);
    expect(results, "nobody pressed Save result, and a result was sent").toEqual([]);
    expect(timesToldTakenOff(), "the person must be told, once, that the result was taken off the match").toBe(1);
    expect(times(REFUSED), "nothing of hers was refused, and the sentence says Not saved.").toBe(0);
    expect(saysSent(), "the card says Sent beside the sentence").toBe(0);
    await toTheResult();
    expect(resultButton().textContent.trim(), "the club holds no result, and the button says it is saved").toBe("Save result");
  });

  it("a hole is tapped while the phone's own send is out: the hole goes in, she is told once, and nothing says Not saved.", async () => {
    await onThePhone(R);
    deskClears();
    await onAndOff();
    const back = await nextOut();
    await tap(4, "B");
    await doing(back.answer);
    await settle();
    expect(row.holes, "the hole she tapped is not in, or the old result is").toEqual(withHole(4, "B"));
    expect(results, "the old result went again").toEqual([byItself()]);
    expect(timesToldTakenOff(), "the result she was shown is off the match, and she must be told once").toBe(1);
    expect(times(REFUSED), "her hole is in, and the sentence says Not saved.").toBe(0);
    expect(saysSent(), "the card says Sent beside the sentence").toBe(0);
  });

  it.each(["taken off again", "left on"])("she had saved the result here herself, and the hole is %s: the button no longer says Result saved", async (what) => {
    await onThePhone(R);
    await pressesSaveResult();
    await settle();
    expect(resultButton().textContent.trim(), "CONTROL: it is saved").toBe("Result saved");
    deskClears();
    await tap(3, "A");
    if (what === "taken off again") await tap(3, "A");
    await settle();
    expect(timesToldTakenOff(), "she must be told once").toBe(1);
    await toTheResult();
    expect(resultButton().textContent.trim(), "the club holds no result, and the button says it is saved").toBe("Save result");
  });

  it("the Final result tab stops saying the match is over", async () => {
    await onThePhone(R);
    await toTheResult();
    expect(phone.text(), "CONTROL: it said so while the result stood").toContain("Match over");
    deskClears();
    await onAndOff();
    await settle();
    await toTheResult();
    expect(phone.text(), "there is no result on the match, and the page says it is over").not.toContain("Match over");
  });

  it("the sentence goes at the next tap, and the line under the card speaks again", async () => {
    await onThePhone(R);
    deskClears();
    await onAndOff();
    await settle();
    staysCleared();
    await tap(4, "B");
    expect(timesToldTakenOff(), "she has gone on, and the sentence still stands over the card").toBe(0);
    await settle();
    expect(row.holes, "the hole she tapped is not in").toEqual(withHole(4, "B"));
    expect(saysSent(), "her hole is with the club, and the card does not say so").toBe(1);
  });

  it("what the phone hands over with it: the match, the result, every card it may go over, the pair, where it was made, that it drew nobody conceding, and that nobody pressed it", async () => {
    const hers: Whose = { ids: ["a", "b"], kept: { door: "me", playerId: "zz-ann", eventId: "e1", stageId: "s1", matchWord: "match" } };
    await onThePhone(R, hers);
    deskClears();
    await tap(3, "A");
    const third = await nextOut();
    await tap(3, "A");
    await doing(third.answer);
    await settle();
    expect(handedOver).toEqual([["m1", "A", "2&1", null, [R.holes, withHole(3, "A")], ["a", "b"], "e1", "", true]]);
  });
});

describe("a bad signal around the Clear", () => {
  it("the result had gone back once and its answer was lost, then the desk clears: the retry does not put it back", async () => {
    await onThePhone(R);
    await tap(3, "A");
    const third = await nextOut();
    await tap(3, "A");
    await doing(third.answer);
    const back = await nextOut();
    await doing(back.arrive);
    expect(row.holes, "CONTROL: the hole came off again, so the result is back before the desk clears it").toEqual(R.holes);
    await doing(back.lose);
    deskClears();
    await settle();
    staysCleared();
    expect(results.every((r) => r.byItself), "a result the phone sent by itself was passed off as a press").toBe(true);
  });

  it("no signal, and the phone is put away; the desk clears; the page the phone kept is opened again: nothing is put back", async () => {
    await onThePhone(R);
    await onAndOff();
    await doing((await nextOut()).lose);
    await closed();
    deskClears();
    // With no signal it opens the page it kept, and that one still draws the result.
    await opened(R);
    await settle();
    staysCleared();
    expect(results.every((r) => r.byItself), "a result the phone sent by itself was passed off as a press").toBe(true);
  });

  it("CONTROL: the same phone opens the page as the club has it now: blank, and nothing is sent", async () => {
    await onThePhone(R);
    await onAndOff();
    await doing((await nextOut()).lose);
    await closed();
    deskClears();
    await opened(row);
    const before = results.length;
    await settle();
    expect(row.holes, PUT_BACK).toEqual(BLANK);
    expect(results.length, "a page that drew a blank match sent the old result").toBe(before);
  });

  it("the club could not take it at first, the desk clears, and she presses Try saving again: that button names no result, so none is saved", async () => {
    await onThePhone(R);
    await onAndOff();
    const first = await nextOut();
    await doing(() => first.refuse("The club is busy. Nothing was changed."));
    await wait(10);
    deskClears();
    phone.press(phone.button(TRY_SAVING_AGAIN));
    await settle();
    staysCleared();
    expect(results, "Try saving again was sent as if she had pressed Save result").toEqual([byItself(), byItself()]);
  });

  it("the answer to the phone's own send comes in after she has pressed Save result: her result stands, and she is not told it was taken off", async () => {
    await onThePhone(R);
    deskClears();
    await onAndOff();
    const old = await nextOut();
    await doing(old.arrive);
    await pressesSaveResult();
    const pressed = await secondOut(old);
    expect(pressed, "CONTROL: her press left the phone while the first was still out").toBeDefined();
    await doing(pressed!.answer);
    await wait(10);
    expect(row.holes, "CONTROL: her result is in").toEqual(R.holes);
    await doing(old.answer);
    await settle();
    expect(row.holes, "the result she entered is gone").toEqual(R.holes);
    expect(timesToldTakenOff(), "she saved the result herself, and an old answer now tells her it was taken off").toBe(0);
    expect(phone.text(), "the result is saved, and the screen says something is not").not.toContain("Not saved");
    expect(resultButton().textContent.trim(), "her result is with the club, and the button does not say so").toBe("Result saved");
  });

  /**
   * Both are out at once, or she presses while the first is: whichever is answered first, and whichever answer never comes, the result
   * she pressed is at the club, so nothing may tell her that it was taken off.
   */
  const WHILE_OUT = "she pressed Save result herself, and an old answer tells her the result was taken off";
  const sheHasPressed = async () => {
    await onThePhone(R);
    deskClears();
    await onAndOff();
    const old = await nextOut();
    await doing(old.arrive);
    expect(row.holes, PUT_BACK).toEqual(BLANK);
    await pressesSaveResult();
    return old;
  };
  const hersIsIn = async () => {
    await settle();
    expect(row.holes, "the result she entered is gone").toEqual(R.holes);
    expect(timesToldTakenOff(), WHILE_OUT).toBe(0);
  };

  it("both are out, and the answer to hers is lost: the old answer that follows says nothing of a result taken off", async () => {
    const old = await sheHasPressed();
    const hers = await secondOut(old);
    expect(hers, "CONTROL: her press left the phone while the first was still out").toBeDefined();
    await doing(hers!.arrive);
    await doing(hers!.lose);
    await wait(10);
    expect(phone.text(), "CONTROL: she is told there was no signal").toContain(NO_SIGNAL_PRESS_AGAIN);
    await doing(old.answer);
    await wait(10);
    expect(timesToldTakenOff(), WHILE_OUT).toBe(0);
    await hersIsIn();
  });

  it.each(["answer", "lose"] as const)("the old one is answered first, and then hers (%s): she is never told it was taken off", async (how) => {
    const old = await sheHasPressed();
    await doing(old.answer);
    await wait(10);
    expect(timesToldTakenOff(), WHILE_OUT).toBe(0);
    const hers = await nextOut();
    await doing(hers.arrive);
    await doing(hers[how]);
    await wait(10);
    expect(timesToldTakenOff(), WHILE_OUT).toBe(0);
    if (how === "answer") expect(resultButton().textContent.trim(), "her result is with the club, and the button does not say so").toBe("Result saved");
    else expect(phone.text(), "CONTROL: she is told there was no signal").toContain(NO_SIGNAL_PRESS_AGAIN);
    await hersIsIn();
  });

  it("the old one's answer is lost, and hers comes: saved, and nothing else is said", async () => {
    const old = await sheHasPressed();
    await doing(old.lose);
    const hers = await nextOut();
    await doing(hers.answer);
    await hersIsIn();
    expect(resultButton().textContent.trim(), "her result is with the club, and the button does not say so").toBe("Result saved");
  });
});

describe("a person enters it again", () => {
  it("C4: she presses Save result after the Clear, and nothing was tapped: saved, and sent as a press", async () => {
    await onThePhone(R);
    deskClears();
    await pressesSaveResult();
    await settle();
    expect(row.holes, "she entered the result again after the Clear and it was not saved").toEqual(R.holes);
    expect(results, "her press was sent as if the phone had done it").toEqual([{ winner: "A", margin: "2&1", byItself: false }]);
  });

  it("she is told it was taken off, and presses Save result: saved once, and the sentence is gone", async () => {
    await onThePhone(R);
    deskClears();
    await onAndOff();
    await settle();
    expect(row.holes, PUT_BACK).toEqual(BLANK);
    await pressesSaveResult();
    await settle();
    expect(row.holes, "she did what the sentence said and the result was not saved").toEqual(R.holes);
    expect(results, "one send by the phone, and then one press").toEqual([byItself(), { winner: "A", margin: "2&1", byItself: false }]);
    expect(timesToldTakenOff(), "the result is saved and the card still says it is not").toBe(0);
  });
});

describe("what goes on as before", () => {
  it("C3 CONTROL: nobody cleared it: the result stands, and the card says Sent", async () => {
    await onThePhone(R);
    await onAndOff();
    await settle();
    expect(row.holes, "a hole tapped by mistake and taken off again cost the match its result").toEqual(R.holes);
    expect(statusLines().filter((said) => /^Sent\b/.test(said)), "the result is with the club and the card does not say so").toHaveLength(1);
    expect(timesToldTakenOff(), "nobody took the result off, and she was told somebody had").toBe(0);
  });

  it("CONTROL: the hole reached the club and came off while it was out: the result goes back over her own hole", async () => {
    await onThePhone(R);
    await tap(3, "A");
    const third = await nextOut();
    await tap(3, "A");
    await doing(third.answer);
    await settle();
    expect(row.holes, "a hole tapped by mistake and taken off again cost the match its result").toEqual(R.holes);
    expect(timesToldTakenOff(), "nobody took the result off, and she was told somebody had").toBe(0);
  });

  it.each([
    { what: "a hole", since: (): Row => ({ holes: withHole(2, "B"), resultOnly: "" }) },
    { what: "another result", since: (): Row => resultRow("B", "1 UP") },
  ])("CONTROL: after the Clear somebody else entered $what: theirs stands, and she is not told the match is blank", async ({ since }) => {
    await onThePhone(R);
    row = since();
    await onAndOff();
    await settle();
    expect(row.holes, "what somebody else entered after the Clear was written over by a phone").toEqual(since().holes);
    expect(timesToldTakenOff(), "something is on the match, and she was told it had been taken off").toBe(0);
  });
});

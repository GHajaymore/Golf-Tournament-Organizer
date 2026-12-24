import { describe, expect, it } from "vitest";
import { aFreshPhoneForEachRow, doing, drawn, n, nextOut, pair, phone, post, secondOut, settle, wait } from "./lost-score-doors";
import { act } from "./pressable";
import { MatchKeeper } from "@/components/MatchKeeper";
import { tapConflictWords, writeWhatChanged } from "@/lib/domain/card-write";
import { marginToHoles } from "@/lib/domain/match";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";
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

/** The Golf Product Lead's words, copied from the ruling. */
const TAKEN_OFF =
  "Not saved. The result this phone was showing has been taken off the match since. Reload to see it. If the match has been played, enter the result again.";
const PUT_BACK = "the result the desk cleared is on the match again, and nobody pressed Save result";

let row: Row;
/** Every result that left this phone, and whether the phone said it had sent it by itself. */
let results: { winner: unknown; margin: unknown; byItself: boolean }[] = [];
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
/** A result, judged by the real rule. `sent` is what the phone handed over: match, winner, margin, nines, started from, pair, made in, and its own word. */
const clubTakesResult = (sent: unknown[]): ResultSaved => {
  const writing = resultRow(sent[1] as Winner, String(sent[2] ?? ""));
  const asked = { row: { holes: JSON.stringify(row.holes), resultOnly: row.resultOnly }, total: SIX, writing, startedFrom: sent[4], pressed: sent[7] !== true };
  const over = resultOver(asked);
  if (over === "already") return { ok: true };
  if (over !== "write") return refusedOver(over);
  row = writing;
  return { ok: true };
};

const theCard = (held: Row) => (
  <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
    match={{ ...pair, holes: held.holes, ...(readResultOnly(held) ? { resultOnly: NO_NINES } : {}) }} holes={SIX} pars={new Array<number>(SIX).fill(4)} stageId="s1"
    saveHoles={(_id, card, read) => post(() => clubTakesHoles(card, read), (error) => ({ ok: false, error }))}
    saveResult={(...sent: unknown[]) => {
      results.push({ winner: sent[1], margin: sent[2], byItself: sent[7] === true });
      return post<ResultSaved>(() => clubTakesResult(sent), (error) => ({ ok: false, error }));
    }}
  />
);
/** The match opened on this phone, as the page drew it. */
const opened = async (drew: Row) => {
  phone.show(theCard(drew));
  await wait(10);
};
/** The club holds this, and the phone has it open. */
const onThePhone = async (held: Row) => {
  row = held;
  results = [];
  await opened(held);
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
const pressesSaveResult = async () => {
  radio("playmode", 1);
  await wait(0);
  phone.press(phone.button(/^(Save result|Result saved)$/));
  await wait(10);
};
const card = () => [...(drawn.pages[0].holes as HoleResult[])];
const timesToldTakenOff = () => phone.text().split(TAKEN_OFF).length - 1;
/** The line under the card that says where the holes are. */
const statusLines = () => phone.box.all().filter((x) => x.props.role === "status").map((x) => x.textContent.trim());
const waitingOnThePhone = () => [...phone.kept.keys()].filter((key) => key.startsWith("tourneyhq:pending-card:"));

/** The match is blank, the person was told once, and nothing is left on the phone to go again. */
const staysCleared = () => {
  expect(row.holes, PUT_BACK).toEqual(BLANK);
  expect(card(), "the card shows holes nobody tapped").toEqual(BLANK);
  expect(timesToldTakenOff(), "the person must be told, once, that the result was taken off the match").toBe(1);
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

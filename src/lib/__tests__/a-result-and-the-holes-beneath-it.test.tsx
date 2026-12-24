import { describe, expect, it, vi } from "vitest";
import { aFreshPhoneForEachRow, doing, drawn, n, named, nextOut, pair, phone, post, settle, wait, type Save } from "./lost-score-doors";
import { act } from "./pressable";
import { parkedRows } from "./parked-rows";
import { MatchKeeper } from "@/components/MatchKeeper";
import { tapConflictWords, writeWhatChanged } from "@/lib/domain/card-write";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, resultOnlyColumn } from "@/lib/domain/result-only";
import { refusedOver, resultOver, type ResultSaved } from "@/lib/domain/result-over-holes";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A FINAL RESULT, AND THE HOLES BENEATH IT (20 Dec 2026). The QA Director's list for the lost-score fix, where one person enters
 * a finished match and its holes on one phone, and an earlier save comes in late. Worked from the list, never from the code.
 *
 * RED is wrong on main today, NEW was not known until it ran. The person's last word stands; a Clear or a concession somebody
 * else made since is never written over unsaid. 3&2 in a match of six holes is three up with two to play.
 *
 * `clubTakesHoles` and `clubTakesResult` are the stand-ins for the club's two rules. If a save comes to say more, say it there.
 */
parkedRows("a-result-and-the-holes-beneath-it.test.tsx");
aFreshPhoneForEachRow();

const SIX = 6;
const BLANK: HoleResult[] = new Array<HoleResult>(SIX).fill(n);
type Row = { holes: HoleResult[]; resultOnly: string; forfeitedBy: string };
let row: Row;
const column = (winner: "A" | "H" | "B", margin: string) => {
  const holes = marginToHoles(winner, margin, SIX);
  return { holes, resultOnly: resultOnlyColumn(holes, NO_NINES) };
};
const result = (margin: string): Row => ({ ...column(margin === "halved" ? "H" : "A", margin === "halved" ? "" : margin), forfeitedBy: "" });
const tapped = (hole: number, v: HoleResult): Row => ({ holes: BLANK.map((was, i) => (i === hole - 1 ? v : was)), resultOnly: "", forfeitedBy: "" });
const cleared = (): Row => ({ holes: [...BLANK], resultOnly: "", forfeitedBy: "" });

const clubTakesHoles = (card: HoleResult[], read: HoleResult[]): { ok: boolean; error?: string; holes?: HoleResult[] } => {
  if (row.resultOnly && row.holes.some((h, i) => h !== read[i])) return { ok: false, error: "This match was entered as a final result. Nothing was overwritten. Reload to see it." };
  const verdict = writeWhatChanged<HoleResult>({ read, sent: card, stored: row.holes });
  if (!verdict.ok) return { ok: false, error: tapConflictWords(verdict.conflicts), holes: row.holes };
  if (verdict.wrote.length > 0) row = { ...row, holes: verdict.card, resultOnly: "" };
  return { ok: true, holes: row.holes };
};
const clubTakesResult = (winner: "A" | "H" | "B", margin: string, startedFrom: HoleResult[][], unpressed?: boolean): ResultSaved => {
  const writing = column(winner, margin);
  const over = resultOver({ row: { holes: JSON.stringify(row.holes), resultOnly: row.resultOnly }, total: SIX, writing, startedFrom, undoesConcession: row.forfeitedBy !== "", pressed: unpressed !== true });
  if (over !== "write" && over !== "already") return refusedOver(over);
  row = { ...writing, forfeitedBy: "" };
  return { ok: true };
};

/** What the person is asked before a result goes: only that the match was entered, or given up, by somebody else. */
let questions: string[] = [];
const askedOfAnother = () => questions.filter((q) => !/^This replaces the \d+ holes? already entered/.test(q));
/** The match on the phone. "Yes" to everything asked, unless the row says otherwise. */
const onThePhone = async (held: Row, answer = true) => {
  row = held;
  questions = [];
  vi.stubGlobal("confirm", (words: string) => {
    questions.push(words);
    return answer;
  });
  phone.show(
    <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
      match={{ ...pair, holes: held.holes, ...(held.resultOnly ? { resultOnly: NO_NINES } : {}) }} holes={SIX} pars={new Array<number>(SIX).fill(4)} stageId="s1"
      saveHoles={(_id, card, read) => post(() => clubTakesHoles(card, read), (error) => ({ ok: false, error }))}
      saveResult={(_id, winner, margin, _nines, startedFrom, _seen, _madeIn, _concession, unpressed) => post(() => clubTakesResult(winner, margin, startedFrom, unpressed), (error) => ({ ok: false, error }))}
    />,
  );
  await wait(10);
};
const radio = (name: string, at: number) => {
  const input = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === name)[at];
  act(() => (input.props.onChange as () => void)());
};
/** Hole by hole, and the hole is tapped. */
const tap = async (hole: number, v: "A" | "B" | "H") => {
  radio("playmode", 0);
  await wait(0);
  act(() => drawn.pages[0].onPick!(hole - 1, v));
  await wait(0);
};
/** Final result, the winner and the margin, and Save result. */
const enterResult = async (margin: string) => {
  radio("playmode", 1);
  await wait(0);
  radio("playwinner", margin === "halved" ? 1 : 0);
  await wait(0);
  if (margin !== "halved") {
    const input = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.inputMode === "text")[0];
    act(() => (input.props.onChange as (e: unknown) => void)({ target: { value: margin } }));
  }
  phone.press(phone.button(/^(Save result|Result saved)$/));
  await wait(10);
};
const unheard = async (save: Save) => {
  await doing(save.arrive);
  await doing(save.lose);
  await wait(10);
};

describe.each([{ then: "2&1" }, { then: "halved" }])("a result unheard, and then another: $then", ({ then }) => {
  it("case 21 (Part 2) RED: the second stands, and the person is not asked about their own first", async () => {
    await onThePhone(cleared());
    await enterResult("3&2");
    await unheard(await nextOut());
    await enterResult(then);
    await settle();
    expect({ row, asked: askedOfAnother() }).toEqual({ row: result(then), asked: [] });
  });

  /** Nothing is at the club for the second to go over, and somebody has taken the match off since: that is asked. */
  it("case 21, its twin (Part 2) RED: somebody else has cleared the match in between: asked, and nothing is written on a no", async () => {
    await onThePhone(cleared(), false);
    await enterResult("3&2");
    await unheard(await nextOut());
    row = cleared();
    await enterResult(then);
    await settle();
    expect({ row, askedOnce: askedOfAnother().length }).toEqual({ row: cleared(), askedOnce: 1 });
  });
});

describe("a hole tapped, and then the result", () => {
  it("case 33 (Part 2) RED: the tap never arrived, the result is stored, and the tap comes in: the result stands, and the phone says the hole is not in", async () => {
    await onThePhone(cleared());
    await tap(5, "B");
    const five = await nextOut();
    await doing(five.lose);
    await enterResult("2&1");
    await settle();
    expect(row, "CONTROL: the result is stored").toEqual(result("2&1"));
    await doing(five.arrive);
    await settle();
    expect({ row, named: named(5) }).toEqual({ row: result("2&1"), named: true });
  });

  it("case 19a (Part 2) RED: somebody else clears the match after the result, and the tap arrives last: nothing is written, and the hole is named", async () => {
    await onThePhone(cleared());
    await tap(5, "B");
    const five = await nextOut();
    await doing(five.lose);
    await enterResult("2&1");
    await settle();
    expect(row, "CONTROL: the result is stored").toEqual(result("2&1"));
    row = cleared();
    await doing(five.arrive);
    await settle();
    expect({ row, named: named(5) }).toEqual({ row: cleared(), named: true });
  });
});

describe("a result, and then a hole tapped", () => {
  const resultThenTap = async () => {
    await onThePhone(cleared());
    await enterResult("2&1");
    const late = await nextOut();
    await doing(late.lose);
    await tap(1, "B");
    await settle();
    expect(row, "CONTROL: the tap is stored").toEqual(tapped(1, "B"));
    return late;
  };
  it("case 19b (Part 2) STAY: the result never arrived, hole 1 is tapped and stored, and the result arrives last: the hole stands", async () => {
    const late = await resultThenTap();
    await doing(late.arrive);
    await settle();
    expect(row).toEqual(tapped(1, "B"));
  });
  it("case 19b (Part 2) RED: somebody else clears the match in between: the late result writes nothing", async () => {
    const late = await resultThenTap();
    row = cleared();
    await doing(late.arrive);
    await settle();
    expect(row).toEqual(cleared());
  });
});

describe("a result unheard, and the committee records a concession", () => {
  it("case 60 (Part 2) NEW: the holes are as they were, and another result is entered here: asked, about the concession, and nothing is written on a no", async () => {
    await onThePhone(cleared(), false);
    await enterResult("2&1");
    await unheard(await nextOut());
    row = { ...row, forfeitedBy: "a" };
    await enterResult("3&2");
    await settle();
    expect({ row, asked: askedOfAnother().map((q) => /conce/i.test(q)) }).toEqual({ row: { ...result("2&1"), forfeitedBy: "a" }, asked: [true] });
  });
});

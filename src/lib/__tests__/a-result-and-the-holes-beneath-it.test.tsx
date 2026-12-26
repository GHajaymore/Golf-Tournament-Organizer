import { describe, expect, it, vi } from "vitest";
import { aFreshPhoneForEachRow, doing, drawn, n, named, nextOut, pair, phone, post, settle, wait, type Save } from "./lost-score-doors";
import { aMatchAtTheClub, resultWritten, type MatchHeld } from "./ordered-doors";
import { act } from "./pressable";
import { parkedRows } from "./parked-rows";
import { MatchKeeper } from "@/components/MatchKeeper";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, readResultOnly, resultOnlyColumn, type ResultOnly } from "@/lib/domain/result-only";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A FINAL RESULT, AND THE HOLES BENEATH IT (20 Dec 2026). The QA Director's list for the lost-score fix, where one person enters
 * a finished match and its holes on one phone, and an earlier save comes in late. Worked from the list, never from the code.
 *
 * RED is wrong on main today, NEW was not known until it ran. The person's last word stands; a Clear or a concession somebody
 * else made since is never written over unsaid. 3&2 in a match of six holes is three up with two to play.
 *
 * The club is `aMatchAtTheClub` (`ordered-doors.tsx`): its two rules, with the order each save says (24 Dec 2026).
 */
parkedRows("a-result-and-the-holes-beneath-it.test.tsx");
aFreshPhoneForEachRow();

const SIX = 6;
const BLANK: HoleResult[] = new Array<HoleResult>(SIX).fill(n);
const column = (winner: "A" | "H" | "B", margin: string) => {
  const holes = marginToHoles(winner, margin, SIX);
  return { holes, resultOnly: resultOnlyColumn(holes, NO_NINES) };
};
const result = (margin: string): MatchHeld => ({ ...column(margin === "halved" ? "H" : "A", margin === "halved" ? "" : margin), forfeitedBy: "" });
const tapped = (hole: number, v: HoleResult): MatchHeld => ({ holes: BLANK.map((was, i) => (i === hole - 1 ? v : was)), resultOnly: "", forfeitedBy: "" });
const cleared = (): MatchHeld => ({ holes: [...BLANK], resultOnly: "", forfeitedBy: "" });
let atTheClub = aMatchAtTheClub(SIX, cleared());

/** What the person is asked before a result goes: only that the match was entered, or given up, by somebody else. */
let questions: string[] = [];
const askedOfAnother = () => questions.filter((q) => !/^This replaces the \d+ holes? already entered/.test(q));
/** The match on the phone. "Yes" to everything asked, unless the row says otherwise. */
const onThePhone = async (held: MatchHeld, answer = true) => {
  atTheClub = aMatchAtTheClub(SIX, held);
  questions = [];
  vi.stubGlobal("confirm", (words: string) => {
    questions.push(words);
    return answer;
  });
  phone.show(
    <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
      match={{ ...pair, holes: held.holes, writeNo: atTheClub.writeNo(), ...(held.resultOnly ? { resultOnly: NO_NINES } : {}) }} holes={SIX} pars={new Array<number>(SIX).fill(4)} stageId="s1"
      saveHoles={(_id, card, read, _seen, _madeIn, order) => post(() => atTheClub.takesHoles(card, read, order), (error) => ({ ok: false, error }))}
      saveResult={(_id, winner, margin, _nines, startedFrom, _seen, _madeIn, _concession, unpressed, order) => post(() => atTheClub.takesResult(column(winner, margin), startedFrom, order, unpressed), (error) => ({ ok: false, error }))}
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
    expect({ row: atTheClub.held(), asked: askedOfAnother() }).toEqual({ row: result(then), asked: [] });
  });

  /** Nothing is at the club for the second to go over, and somebody has taken the match off since: that is asked. */
  it("case 21, its twin (Part 2) RED: somebody else has cleared the match in between: asked, and nothing is written on a no", async () => {
    await onThePhone(cleared(), false);
    await enterResult("3&2");
    await unheard(await nextOut());
    atTheClub.somebodyElsePuts(cleared());
    await enterResult(then);
    await settle();
    expect({ row: atTheClub.held(), askedOnce: askedOfAnother().length }).toEqual({ row: cleared(), askedOnce: 1 });
  });
});

describe("a hole tapped, and then the result", () => {
  /** Hole 5 is tapped and never arrives, 2&1 is entered and stored, and what is at the club once the tap comes in after all. */
  const tapComesInLast = async (meanwhile: () => void = () => {}) => {
    await onThePhone(cleared());
    await tap(5, "B");
    const five = await nextOut();
    await doing(five.lose);
    await enterResult("2&1");
    await settle();
    expect(atTheClub.held(), "CONTROL: the result is stored").toEqual(result("2&1"));
    meanwhile();
    await doing(five.arrive);
    await settle();
    return atTheClub.held();
  };
  /** What the club ends on, without the naming of the hole, which the two rows after these ask for as well. */
  it("case 33, the club (Part 2): the tap never arrived, the result is stored, and the tap comes in: the result stands", async () => {
    expect(await tapComesInLast()).toEqual(result("2&1"));
  });
  it("case 19a, the club (Part 2): somebody else clears the match after the result, and the tap arrives last: nothing is written", async () => {
    expect(await tapComesInLast(() => atTheClub.somebodyElsePuts(cleared()))).toEqual(cleared());
  });
  it("case 33 (Part 2) RED: the tap never arrived, the result is stored, and the tap comes in: the result stands, and the phone says the hole is not in", async () => {
    await onThePhone(cleared());
    await tap(5, "B");
    const five = await nextOut();
    await doing(five.lose);
    await enterResult("2&1");
    await settle();
    expect(atTheClub.held(), "CONTROL: the result is stored").toEqual(result("2&1"));
    await doing(five.arrive);
    await settle();
    expect({ row: atTheClub.held(), named: named(5) }).toEqual({ row: result("2&1"), named: true });
  });

  it("case 19a (Part 2) RED: somebody else clears the match after the result, and the tap arrives last: nothing is written, and the hole is named", async () => {
    await onThePhone(cleared());
    await tap(5, "B");
    const five = await nextOut();
    await doing(five.lose);
    await enterResult("2&1");
    await settle();
    expect(atTheClub.held(), "CONTROL: the result is stored").toEqual(result("2&1"));
    atTheClub.somebodyElsePuts(cleared());
    await doing(five.arrive);
    await settle();
    expect({ row: atTheClub.held(), named: named(5) }).toEqual({ row: cleared(), named: true });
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
    expect(atTheClub.held(), "CONTROL: the tap is stored").toEqual(tapped(1, "B"));
    return late;
  };
  it("case 19b (Part 2) STAY: the result never arrived, hole 1 is tapped and stored, and the result arrives last: the hole stands", async () => {
    const late = await resultThenTap();
    await doing(late.arrive);
    await settle();
    expect(atTheClub.held()).toEqual(tapped(1, "B"));
  });
  it("case 19b (Part 2) RED: somebody else clears the match in between: the late result writes nothing", async () => {
    const late = await resultThenTap();
    atTheClub.somebodyElsePuts(cleared());
    await doing(late.arrive);
    await settle();
    expect(atTheClub.held()).toEqual(cleared());
  });
});

/**
 * THE LINE UNDER A RESULT NAMES THE NINES THE CLUB HOLDS (Golf's ruling d3, 25 Dec 2026). The Oaks won 3&2, and the nines typed here are
 * a halved front and their back. Each press of Save result is a new one, so the phone meets its own older press only where ONE save
 * reaches the club twice; what somebody entered in between stands, and "all three recorded" was said of the nines on this screen.
 */
describe("the nines of a result, on the phone", () => {
  const MINE: ResultOnly = { front: "H", back: "A" };
  const THEIRS: ResultOnly = { front: "A", back: "H" };
  const holding = (nines: ResultOnly) => resultWritten("A", "3&2", SIX, nines);
  const ALL_THREE = "Result saved. Nassau: all three recorded.";
  /** This phone's nines, on the open form. */
  const givesMine = () => {
    for (const [which, v] of Object.entries(MINE)) {
      const input = phone.box.all().filter((x) => x.nodeName === "INPUT" && String(x.props.name).endsWith(`-${which}`))[["A", "H", "B"].indexOf(String(v))];
      act(() => (input.props.onChange as () => void)());
    }
  };
  /** What happens between the two arrivals of the next save, where it is to arrive twice. */
  let again: (() => void) | undefined;
  /** 3&2 to the Oaks with these nines, on a match a Nassau reads. `between`: the save reaches the club twice, and this happens in between. */
  const enters = async ({ between, before, answer = true }: { between?: () => void; before?: () => void; answer?: boolean }) => {
    atTheClub = aMatchAtTheClub(SIX, cleared());
    questions = [];
    vi.stubGlobal("confirm", (words: string) => (questions.push(words), answer));
    again = between;
    phone.show(
      <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
        match={{ ...pair, asksNines: true, holes: BLANK, writeNo: atTheClub.writeNo() }} holes={SIX} pars={new Array<number>(SIX).fill(4)} stageId="s1"
        saveHoles={async () => ({ ok: true })}
        saveResult={(_id, winner, margin, nines, startedFrom, _seen, _madeIn, _concession, unpressed, order) =>
          post(() => {
            const take = () => atTheClub.takesResult(resultWritten(winner, margin, SIX, nines ?? NO_NINES), startedFrom, order, unpressed, nines);
            if (again) {
              expect(take().ok, "CONTROL: it is in the first time").toBe(true);
              again();
              again = undefined;
            }
            return take();
          }, (error) => ({ ok: false, error }))}
      />,
    );
    await wait(10);
    radio("playmode", 1);
    await wait(0);
    givesMine();
    before?.();
    await enterResult("3&2");
    await settle();
  };

  it.each<[string, ResultOnly, string]>([
    ["other nines", THEIRS, "front nine Oaks, back nine halved"],
    ["the front nine alone", { front: "A", back: n }, "front nine Oaks, back nine waiting"],
    // Oaks won the match, so with the front to Pines the back is Oaks's: it pays, and is not said to wait.
    ["the loser's front nine alone", { front: "B", back: n }, "front nine Pines, back nine Oaks"],
  ])("mine is in, somebody else gives the match %s, and mine arrives again: the club's are named, and pressed again mine go in", async (_, theirs, holds) => {
    await enters({ between: () => atTheClub.somebodyElsePuts(holding(theirs)) });
    expect(atTheClub.held(), "theirs stand").toEqual(holding(theirs));
    expect(phone.text()).toContain(`Result already saved. The nines here were not. The club has ${holds}. Enter them again if yours are right.`);
    expect(phone.text()).not.toMatch(/recorded|Result saved/);
    expect(questions).toEqual([]);
    phone.press(phone.button("Save result"));
    await settle();
    expect(atTheClub.held()).toEqual(holding(MINE));
    expect(phone.text()).toContain(ALL_THREE);
    expect(phone.text()).not.toContain("already saved");
  });

  it("the other order: theirs is in before mine is pressed: asked, and on a no theirs stand and nothing of mine is said to be recorded", async () => {
    await enters({ before: () => atTheClub.somebodyElsePuts(holding(THEIRS)), answer: false });
    expect(questions).toHaveLength(1);
    expect(atTheClub.held()).toEqual(holding(THEIRS));
    expect(phone.text()).not.toMatch(/recorded|Result saved|already saved/);
  });

  const NO_SCORE = "The club has no score for this match now. Save Oaks 3&2?";
  it("mine is in, somebody else clears the match, and mine arrives again: asked, told that the club has no score, and on a no it stays clear", async () => {
    await enters({ between: () => atTheClub.somebodyElsePuts(cleared()), answer: false });
    expect(questions).toEqual([NO_SCORE]);
    expect(atTheClub.held()).toEqual(cleared());
    expect(phone.text()).toContain("Not saved. The club has no score for this match. Press Save result to enter it.");
    expect(phone.text()).not.toMatch(/recorded|Result saved|0 holes/);
    phone.press(phone.button("Save result"));
    await settle();
    expect(atTheClub.held(), "pressed again, it goes in").toEqual(holding(MINE));
  });

  it("the same of a result saved here before: after a no the button does not go on saying that it is saved", async () => {
    await enters({});
    expect(phone.text(), "CONTROL: saved").toContain(ALL_THREE);
    again = () => atTheClub.somebodyElsePuts(cleared());
    vi.stubGlobal("confirm", (words: string) => (questions.push(words), false));
    phone.press(phone.button("Result saved"));
    await settle();
    expect(questions).toEqual([NO_SCORE]);
    expect(atTheClub.held()).toEqual(cleared());
    expect(phone.text()).toContain("Press Save result to enter it.");
    expect(phone.text()).not.toMatch(/recorded|Result saved/);
  });

  it("the same, and on a yes it goes in", async () => {
    await enters({ between: () => atTheClub.somebodyElsePuts(cleared()) });
    expect(questions).toEqual([NO_SCORE]);
    expect(atTheClub.held()).toEqual(holding(MINE));
    expect(phone.text()).toContain(ALL_THREE);
  });

  it("CONTROL: mine is in and arrives again with nothing between: all three recorded", async () => {
    await enters({ between: () => {} });
    expect(atTheClub.held()).toEqual(holding(MINE));
    expect(phone.text()).toContain(ALL_THREE);
  });

  it("CONTROL: mine arrives once: all three recorded", async () => {
    await enters({});
    expect(atTheClub.held()).toEqual(holding(MINE));
    expect(phone.text()).toContain(ALL_THREE);
  });

  /**
   * THE SAME, WHERE THE PHONE PUTS THE RESULT BACK BY ITSELF (26 Dec 2026). A hole tapped on and off sends the result again, and nobody
   * pressed Save result. The nines somebody else has given it since stand then, are said on the form as after a press, and are the
   * ones that go back the next time.
   */
  describe("put back by the phone itself, a hole having been tapped on and off", () => {
    const STOOD = "Result already saved. The nines here were not. The club has front nine Oaks, back nine halved. Enter them again if yours are right.";
    /** The nines each send of the result had. */
    let handed: (ResultOnly | null)[] = [];
    const opensOn = async (held: MatchHeld) => {
      atTheClub = aMatchAtTheClub(SIX, held);
      [handed, questions] = [[], []];
      vi.stubGlobal("confirm", (words: string) => (questions.push(words), true));
      phone.show(
        <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
          match={{ ...pair, asksNines: true, holes: held.holes, resultOnly: readResultOnly(held), writeNo: atTheClub.writeNo() }} holes={SIX} pars={new Array<number>(SIX).fill(4)} stageId="s1"
          saveHoles={(_id, card, read, _seen, _madeIn, order) => post(() => atTheClub.takesHoles(card, read, order), (error) => ({ ok: false, error }))}
          saveResult={(_id, winner, margin, nines, startedFrom, _seen, _madeIn, _concession, unpressed, order) => {
            handed.push(nines);
            return post(() => atTheClub.takesResult(resultWritten(winner, margin, SIX, nines ?? NO_NINES), startedFrom, order, unpressed, nines), (error) => ({ ok: false, error }));
          }}
        />,
      );
      await wait(10);
    };
    /** 3&2 is entered here, with these nines or with none, and the club has it. */
    const savedHere = async (nines: ResultOnly) => {
      await opensOn(cleared());
      radio("playmode", 1);
      await wait(0);
      if (nines === MINE) givesMine();
      await enterResult("3&2");
      await settle();
      expect(atTheClub.held(), "CONTROL: it is in").toEqual(holding(nines));
    };
    /** Hole 1 is tapped and taken off, before either has left the phone. */
    const onAndOff = async () => {
      await tap(1, "B");
      await tap(1, "B");
    };
    const theForm = async () => {
      radio("playmode", 1);
      await wait(0);
      return phone.text();
    };
    /** Theirs are at the club, the form says so and claims none of mine, and the next hole tapped on and off sends theirs back. */
    const theirsStand = async () => {
      expect(atTheClub.held(), "theirs stand").toEqual(holding(THEIRS));
      const said = await theForm();
      expect(said).toContain(STOOD);
      expect(said).not.toMatch(/recorded|Result saved/);
      const sends = handed.length;
      await onAndOff();
      await settle();
      expect(atTheClub.held(), "and stand after another hole tapped on and off").toEqual(holding(THEIRS));
      expect(handed.length, "CONTROL: the result went again").toBeGreaterThan(sends);
      expect(handed.at(-1), "with the nines the club holds").toEqual(THEIRS);
      expect(await theForm()).toContain(STOOD);
      expect(questions).toEqual([]);
    };

    it("its answer is lost, somebody else gives other nines, and it is sent again: theirs stand and are named, then and at the next tap", async () => {
      await savedHere(MINE);
      expect(phone.text(), "CONTROL: saved").toContain(ALL_THREE);
      await onAndOff();
      await unheard(await nextOut());
      expect(atTheClub.held(), "CONTROL: the club holds it as it was").toEqual(holding(MINE));
      atTheClub.somebodyElsePuts(holding(THEIRS));
      await settle();
      await theirsStand();
    });

    it("no answer is lost: the match was opened here before somebody else gave the other nines: the same", async () => {
      await opensOn(holding(MINE));
      atTheClub.somebodyElsePuts(holding(THEIRS));
      await onAndOff();
      await settle();
      await theirsStand();
    });

    it("the same, and the club has refused the hole before it is taken off", async () => {
      await opensOn(holding(MINE));
      atTheClub.somebodyElsePuts(holding(THEIRS));
      await tap(1, "B");
      await settle();
      expect([atTheClub.held(), handed], "CONTROL: the hole is not taken, and no result has gone back").toEqual([holding(THEIRS), []]);
      await tap(1, "B");
      await settle();
      await theirsStand();
    });

    it("saved here with no nines, and somebody else adds them: they stand, and none is said to wait, nor any of mine to be refused", async () => {
      await savedHere(NO_NINES);
      expect(phone.text(), "CONTROL: both wait").toContain("Front nine and back nine waiting.");
      atTheClub.somebodyElsePuts(holding(THEIRS));
      for (let times = 0; times < 2; times += 1) {
        await onAndOff();
        await settle();
        expect(atTheClub.held()).toEqual(holding(THEIRS));
        expect(await theForm()).not.toMatch(/nine waiting|already saved/);
      }
      expect(handed.at(-1)).toEqual(THEIRS);
    });

    it("CONTROL: the club holds the same nines: the form goes on saying that all three are recorded, and nothing else", async () => {
      await savedHere(MINE);
      const sends = handed.length;
      await onAndOff();
      await settle();
      expect(handed.length, "CONTROL: the result went again").toBeGreaterThan(sends);
      expect(atTheClub.held()).toEqual(holding(MINE));
      const said = await theForm();
      expect(said).toContain(ALL_THREE);
      expect(phone.button("Result saved")).toBeTruthy();
      expect(said).not.toContain("already saved");
    });

    it("CONTROL: opened on a result nobody has touched since: it goes back as it was, and nothing is said", async () => {
      await opensOn(holding(MINE));
      await onAndOff();
      await settle();
      expect([atTheClub.held(), handed]).toEqual([holding(MINE), [MINE]]);
      expect(await theForm()).not.toMatch(/recorded|Result saved|already saved|Not saved/);
    });
  });
});

describe("a result unheard, and the committee records a concession", () => {
  it("case 60 (Part 2) NEW: the holes are as they were, and another result is entered here: asked, about the concession, and nothing is written on a no", async () => {
    await onThePhone(cleared(), false);
    await enterResult("2&1");
    await unheard(await nextOut());
    atTheClub.concededBy("a");
    await enterResult("3&2");
    await settle();
    expect({ row: atTheClub.held(), asked: askedOfAnother().map((q) => /conce/i.test(q)) }).toEqual({ row: { ...result("2&1"), forfeitedBy: "a" }, asked: [true] });
  });
});

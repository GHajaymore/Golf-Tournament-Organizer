import { beforeEach, describe, expect, it, vi } from "vitest";
import { aFreshPhoneForEachRow, doing, drawn, n, named, nextOut, pair, phone, post, secondOut, settle, wait, type Save } from "./lost-score-doors";
import { aMatchAtTheClub, resultWritten, type MatchHeld } from "./ordered-doors";
import { act } from "./pressable";
import { parkedRows } from "./parked-rows";
import { MatchKeeper } from "@/components/MatchKeeper";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, readResultOnly, resultOnlyColumn, type ResultOnly } from "@/lib/domain/result-only";
import type { HoleResult } from "@/lib/domain/types";

const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ role: "player" }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () => ({ userId: who.role, name: `zz ${who.role}`, email: `${who.role}@example.invalid`, role: who.role, viewRole: who.role, eventId: "e", organizationId: "o" }),
}));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => ({ eventId: "e", stageId: "s", playerId: "bea", playerName: "zz Bea" }), createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

/**
 * A FINAL RESULT, AND THE HOLES BENEATH IT (20 Dec 2026). The QA Director's list for the lost-score fix, where one person enters
 * a finished match and its holes on one phone, and an earlier save comes in late. Worked from the list, never from the code.
 *
 * RED is wrong on main today, NEW was not known until it ran. The person's last word stands; a Clear or a concession somebody
 * else made since is never written over unsaid. 3&2 in a match of six holes is three up with two to play.
 *
 * The club is `aMatchAtTheClub` (`ordered-doors.tsx`): its two rules, with the order each save says (24 Dec 2026). The last rows ask
 * the club's real doors instead, over a database in memory.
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
/** The match as the club holds it now, drawn on the phone. */
const drawnNow = async () => {
  const held = atTheClub.held();
  phone.show(
    <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
      match={{ ...pair, holes: held.holes, writeNo: atTheClub.writeNo(), ...(held.resultOnly ? { resultOnly: NO_NINES } : {}) }} holes={SIX} pars={new Array<number>(SIX).fill(4)} stageId="s1"
      saveHoles={(_id, card, read, _seen, _madeIn, order) => post(() => atTheClub.takesHoles(card, read, order), (error) => ({ ok: false, error }))}
      saveResult={(_id, winner, margin, _nines, startedFrom, _seen, _madeIn, _concession, unpressed, order) => post(() => atTheClub.takesResult(column(winner, margin), startedFrom, order, unpressed), (error) => ({ ok: false, error }))}
    />,
  );
  await wait(10);
};
/** The match on the phone. "Yes" to everything asked, unless the row says otherwise. */
const onThePhone = async (held: MatchHeld, answer = true) => {
  atTheClub = aMatchAtTheClub(SIX, held);
  questions = [];
  vi.stubGlobal("confirm", (words: string) => {
    questions.push(words);
    return answer;
  });
  await drawnNow();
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
/** By how much, on the open form. */
const types = (margin: string) => {
  const input = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.inputMode === "text")[0];
  act(() => (input.props.onChange as (e: unknown) => void)({ target: { value: margin } }));
};
/** Final result, the winner and the margin, and Save result. */
const enterResult = async (margin: string) => {
  radio("playmode", 1);
  await wait(0);
  radio("playwinner", margin === "halved" ? 1 : 0);
  await wait(0);
  if (margin !== "halved") types(margin);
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
 * A RESULT GOES AGAIN BY ITSELF, AND THE ANSWER DRAWS SOMEBODY ELSE'S HOLES (27 Dec 2026). A hole was tapped over the 2&1 with no signal and taken
 * off, so the card is blank and the result goes again. Somebody has halved the 3rd in the meantime, and the answer puts that on this card.
 */
describe("a result goes again, and somebody has entered holes over it since", () => {
  const theirsIsDrawn = async () => {
    await onThePhone(result("2&1"));
    await tap(2, "B");
    await doing((await nextOut()).lose);
    await tap(2, "B");
    const again = await nextOut(60_000);
    atTheClub.somebodyElsePuts(tapped(3, "H"));
    await doing(again.answer);
    await wait(0);
    expect({ club: atTheClub.held(), screen: drawn.pages[0].holes }, "CONTROL: their 3rd is on this card").toEqual({ club: tapped(3, "H"), screen: tapped(3, "H").holes });
  };
  const asks = () => phone.box.all().some((x) => x.nodeName === "BUTTON" && x.textContent === "Use theirs");

  it("the 3rd is tapped at once: theirs stands, and the person is asked", async () => {
    await theirsIsDrawn();
    await tap(3, "A");
    await settle();
    expect({ club: atTheClub.held(), asked: asks() }).toEqual({ club: tapped(3, "H"), asked: true });
  });

  it("CONTROL: half a second later: it goes in, and nothing is asked", async () => {
    await theirsIsDrawn();
    await wait(500);
    await tap(3, "A");
    await settle();
    expect({ club: atTheClub.held(), asked: asks() }).toEqual({ club: tapped(3, "A"), asked: false });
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

    /**
     * THE TAP LANDS ON ITS SECOND TRY (F1, 26 Dec 2026). The desk gave the match other nines, so the first tap is refused. Tapped off and on
     * again it is a new press over the match as it is now: it is taken, and the result and the desk's nines come off the match together.
     * The phone has never heard of those nines, and the hole is taken off while its answer is out.
     */
    const takesTheDesksOff = async (theirs: ResultOnly) => {
      await opensOn(holding(MINE));
      atTheClub.somebodyElsePuts(holding(theirs));
      await tap(1, "B");
      await settle();
      expect([atTheClub.held(), handed], "CONTROL: the first tap is refused, and no result has gone back").toEqual([holding(theirs), []]);
      await onAndOff();
      const save = await nextOut();
      await doing(save.arrive);
      expect(atTheClub.held(), "CONTROL: the second is taken, and the result is off with its nines").toEqual(tapped(1, "B"));
      return save;
    };
    /** On Hole by hole, where the hole was taken off, and once: no form has been opened. */
    const saidWhereSheIs = () => expect(phone.text().split(STOOD), "said on the screen the person is on, once").toHaveLength(2);

    it.each(["is heard after the hole was taken off", "never comes back"])("F1 RED: a hole takes the result and the desk's nines off, its answer %s, and the result goes back: with the desk's nines, and it is said there and then", async (how) => {
      const save = await takesTheDesksOff(THEIRS);
      if (how === "never comes back") {
        await doing(save.lose);
        await wait(10);
        await tap(1, "B");
      } else {
        await tap(1, "B");
        await doing(save.answer);
      }
      await settle();
      expect(handed[0], "CONTROL: the phone sent the nines it knew").toEqual(MINE);
      expect(atTheClub.held(), "the desk's nines were replaced by older ones, and nobody pressed Save result").toEqual(holding(THEIRS));
      saidWhereSheIs();
      await theirsStand();
    });

    it("F1 RED: the answer to the result it put back is lost as well: the desk's nines are in all the same, and said at the next try", async () => {
      const save = await takesTheDesksOff(THEIRS);
      await doing(save.lose);
      await wait(10);
      await tap(1, "B");
      await unheard(await nextOut());
      expect(atTheClub.held(), "CONTROL: the result is back").toEqual(holding(THEIRS));
      await settle();
      saidWhereSheIs();
      await theirsStand();
    });

    it.each(["is heard", "never comes back"])("CONTROL: the same road and the same nines, the answer %s: they go back, and nothing is said", async (how) => {
      const save = await takesTheDesksOff(MINE);
      if (how === "never comes back") await doing(save.lose);
      await tap(1, "B");
      if (how === "is heard") await doing(save.answer);
      await settle();
      expect(atTheClub.held()).toEqual(holding(MINE));
      expect(phone.text()).not.toMatch(/recorded|Result saved|already saved|Not saved/);
      expect(await theForm()).not.toMatch(/recorded|Result saved|already saved|Not saved/);
    });

    it("CONTROL: the hole is left on, and then a person presses Save result: a press, so the nines on that form go in", async () => {
      const save = await takesTheDesksOff(THEIRS);
      await doing(save.answer);
      await settle();
      expect(atTheClub.held(), "CONTROL: the hole stands").toEqual(tapped(1, "B"));
      radio("playmode", 1);
      await wait(0);
      phone.press(phone.button("Save result"));
      await settle();
      expect(atTheClub.held()).toEqual(holding(MINE));
    });

    it("F3: the line is said on Hole by hole without opening the form, and goes with the result it is about", async () => {
      await opensOn(holding(MINE));
      atTheClub.somebodyElsePuts(holding(THEIRS));
      await onAndOff();
      await settle();
      saidWhereSheIs();
      expect((await theForm()).split(STOOD), "and once on the form").toHaveLength(2);
      await tap(2, "B");
      expect(phone.text(), "a hole is on the card: the line is not beside it").not.toContain("already saved");
      await settle();
      expect(atTheClub.held(), "CONTROL: the hole took the result off").toEqual(tapped(2, "B"));
      await tap(2, "B");
      await settle();
      expect(atTheClub.held(), "CONTROL: the match has nothing on it").toEqual(cleared());
      expect(phone.text(), "the club has no nines now, and the card does not say that it has").not.toContain("already saved");
    });

    it("CONTROL: what a press of Save result was told stays on the form: Hole by hole does not say Result saved over a blank card", async () => {
      await savedHere(MINE);
      radio("playmode", 0);
      await wait(0);
      expect(phone.text()).not.toMatch(/recorded|Result saved/);
      expect(await theForm()).toContain(ALL_THREE);
    });

    it("CONTROL: opened on a result nobody has touched since: it goes back as it was, and nothing is said", async () => {
      await opensOn(holding(MINE));
      await onAndOff();
      await settle();
      expect([atTheClub.held(), handed]).toEqual([holding(MINE), [MINE]]);
      expect(await theForm()).not.toMatch(/recorded|Result saved|already saved|Not saved/);
    });

    /** What the form's own buttons show of each nine; nothing chosen is nobody's. */
    const chosen = (): ResultOnly => {
      const of = (which: string) => {
        const row = phone.box.all().filter((x) => x.nodeName === "INPUT" && String(x.props.name).endsWith(`-${which}`));
        expect(row, "CONTROL: the nine is asked").toHaveLength(3);
        return (["A", "H", "B"] as const).find((_, i) => row[i].props.checked === true) ?? null;
      };
      return { front: of("front"), back: of("back") };
    };

    it("a hole lands over the result saved here, and stays on: the form says neither that it is saved nor anything of its nines", async () => {
      await savedHere(MINE);
      expect(phone.text(), "CONTROL: saved").toContain(ALL_THREE);
      await tap(1, "B");
      await settle();
      expect(atTheClub.held(), "CONTROL: the club has one hole and no result").toEqual(tapped(1, "B"));
      expect(await theForm()).not.toMatch(/recorded|Result saved|already saved/);
      expect(phone.button("Save result")).toBeTruthy();
    });

    it("saved here with no nines, and somebody else adds them: the form shows the club's, so a press to be sure does not put blanks over them", async () => {
      await savedHere(NO_NINES);
      atTheClub.somebodyElsePuts(holding(THEIRS));
      await onAndOff();
      await settle();
      await theForm();
      expect(chosen()).toEqual(THEIRS);
      phone.press(phone.button(/^(Save result|Result saved)$/));
      await settle();
      expect([atTheClub.held(), questions]).toEqual([holding(THEIRS), []]);
      expect(phone.text()).toContain(ALL_THREE);
    });

    /** In the same breath: her result is answered between the hole's own answer being read and the card taking it in, two turns after it. */
    it.each(["a moment later", "in the same breath"])("Save result is pressed while a hole is still out, and the hole is answered %s: that press stays saved", async (when) => {
      await opensOn(cleared());
      await tap(1, "B");
      const hole = await nextOut();
      radio("playmode", 1);
      await wait(0);
      givesMine();
      await enterResult("3&2");
      const pressed = await secondOut(hole);
      expect(pressed, "CONTROL: her press left the phone while the hole was still out").toBeDefined();
      await doing(pressed!.arrive);
      await doing(hole.arrive);
      expect(atTheClub.held(), "CONTROL: the hole came in after the result, and is not in").toEqual(holding(MINE));
      if (when === "in the same breath") {
        await act(async () => {
          hole.answer();
          await null;
          await null;
          pressed!.answer();
        });
      } else {
        await doing(pressed!.answer);
        await wait(10);
        expect(phone.text(), "CONTROL: saved").toContain(ALL_THREE);
        await doing(hole.answer);
      }
      await settle();
      expect(atTheClub.held()).toEqual(holding(MINE));
      expect(phone.button("Result saved")).toBeTruthy();
      expect(phone.text()).toContain(ALL_THREE);
    });

    const halvesTheFront = () => {
      const input = phone.box.all().filter((x) => x.nodeName === "INPUT" && String(x.props.name).endsWith("-front"))[1];
      act(() => (input.props.onChange as () => void)());
    };
    it.each<[string, () => void, ResultOnly]>([
      ["one nine", halvesTheFront, { front: "H", back: n }],
      ["the other winner", () => radio("playwinner", 2), NO_NINES],
      ["another margin", () => types("2&1"), NO_NINES],
    ])("the club's nines come in while a person has chosen %s on the form: what is chosen stays, and none of theirs is added to it", async (_, chooses, stays) => {
      await savedHere(NO_NINES);
      atTheClub.somebodyElsePuts(holding(THEIRS));
      await onAndOff();
      const back = await nextOut();
      expect(handed, "CONTROL: the result is on its way back").toHaveLength(2);
      await theForm();
      chooses();
      await wait(0);
      await doing(back.answer);
      await settle();
      expect(chosen()).toEqual(stays);
      expect(atTheClub.held(), "CONTROL: theirs stand").toEqual(holding(THEIRS));
    });
  });
});

/** Two nines won are two up at least. Between two players it may be a concession, which has its place on Score entry; a pairs' match has none there. */
describe("three results that cannot all be true, on the phone", () => {
  it.each([
    { whose: "two players", side: false, ends: "Check the three results. If the match was conceded, the organizer records it under Not played out on Score entry." },
    { whose: "two pairs", side: true, ends: "Check the three results." },
  ])("1 up with both nines, between $whose", async ({ side, ends }) => {
    phone.show(
      <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
        match={{ ...pair, side, asksNines: true, holes: marginToHoles("A", "1 UP", SIX), resultOnly: { front: "A", back: "A" }, writeNo: 7 }} holes={SIX} pars={new Array<number>(SIX).fill(4)} stageId="s1"
        saveHoles={async () => ({ ok: true })} saveResult={async () => ({ ok: true })}
      />,
    );
    await wait(10);
    expect(phone.text()).toContain(`Oaks can't win both nines and the match by only 1 up. ${ends}`);
    expect(phone.text().includes("Not played out"), "a place Score entry does not have for a match of pairs").toBe(!side);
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

describe("a hole tapped over a Final result, its answer not heard (26 Dec 2026)", () => {
  const ELSEWHERE = /changed elsewhere/;
  const ends = () => ({ row: atTheClub.held(), toldElsewhere: ELSEWHERE.test(phone.text()) });
  const over = async () => {
    await onThePhone(result("2&1"));
    await tap(2, "B");
    return nextOut();
  };

  it("RED: it is taken off again: the result goes back by itself, and nobody is told that the match was changed elsewhere", async () => {
    await unheard(await over());
    await tap(2, "B");
    await settle();
    expect(ends()).toEqual({ row: result("2&1"), toldElsewhere: false });
  });

  it("RED: it is taken off while the first save is out, and that one is answered after: the same", async () => {
    const two = await over();
    await doing(two.arrive);
    await tap(2, "B");
    await doing(two.answer);
    await settle();
    expect(ends()).toEqual({ row: result("2&1"), toldElsewhere: false });
  });

  it("RED: it is left on, and hole 4 is tapped: both are on the card", async () => {
    await unheard(await over());
    await tap(4, "A");
    await settle();
    expect(ends()).toEqual({ row: { ...tapped(2, "B"), holes: tapped(2, "B").holes.map((was, i) => (i === 3 ? "A" : was)) }, toldElsewhere: false });
  });

  it("RED: hole 4 is tapped behind it, the page is left and opened again, and hole 4 is changed there before the first save is answered: the card is as it was last pressed", async () => {
    const two = await over();
    await tap(4, "A");
    phone.show(<i />);
    await wait(10);
    await drawnNow();
    await tap(4, "B");
    await doing(two.answer);
    await settle();
    expect({ ...ends(), asked: askedOfAnother() }).toEqual({ row: { ...tapped(2, "B"), holes: tapped(2, "B").holes.map((was, i) => (i === 3 ? "B" : was)) }, toldElsewhere: false, asked: [] });
  });

  it("CONTROL: the tap is heard, and then taken off: the match is blank, as it was before, and nobody is told anything", async () => {
    await doing((await over()).answer);
    await settle();
    expect(atTheClub.held(), "CONTROL: the tap took the result off").toEqual(tapped(2, "B"));
    await tap(2, "B");
    await settle();
    expect(ends()).toEqual({ row: cleared(), toldElsewhere: false });
  });

  it.each<{ what: string; theirs: MatchHeld }>([
    { what: "another hole", theirs: { ...tapped(2, "B"), holes: tapped(2, "B").holes.map((was, i) => (i === 4 ? "A" : was)) } },
    { what: "another result", theirs: { ...column("B", "3&2"), forfeitedBy: "" } },
    { what: "a Clear", theirs: cleared() },
  ])("CONTROL: somebody else enters $what before it is taken off: theirs stands", async ({ theirs }) => {
    await unheard(await over());
    atTheClub.somebodyElsePuts(theirs);
    await tap(2, "B");
    await settle();
    expect(atTheClub.held()).toEqual(theirs);
    expect(phone.text(), "and the person is told").toMatch(/changed elsewhere|taken off the match since|entered as a final result/i);
  });
});

/** The club's real doors, each told the order as its own page says it. Hole 2 goes to Bea over a typed 2&1. */
describe("the same at the club's real doors (26 Dec 2026)", () => {
  const HOLES = 18;
  const typed = (winner: "A" | "B", margin: string) => marginToHoles(winner, margin, HOLES);
  const R = typed("A", "2&1");
  const OTHER = typed("B", "3&2");
  const holes = (word: string): HoleResult[] => [...word.padEnd(HOLES, ".")].map((h) => (h === "." ? null : (h as HoleResult)));
  const at = (press: Record<number, number>) => Array.from({ length: HOLES }, (_, i) => press[i + 1] ?? null);
  const row = () => (fake.db.Match as Record<string, unknown>[])[0];
  const stands = () => ({ holes: JSON.parse(String(row().holes)) as HoleResult[], result: row().resultOnly !== "" && readResultOnly(row() as { holes: string; resultOnly: string }) !== null });
  const seenNow = () => Number(row().writeNo ?? 0);

  type Answer = Promise<{ ok: boolean; error?: string }>;
  type From = { p: string; seen: number; n: (number | null)[] };
  type RealDoor = { door: string; role: string; holesTo: (sent: HoleResult[], read: HoleResult[], from: From) => Answer; resultTo: (margin: string, over: HoleResult[][], from: From) => Answer };
  const real = async () => ({
    P: await vi.importActual<typeof import("@/app/actions/play")>("@/app/actions/play"),
    T: await vi.importActual<typeof import("@/app/actions/tournament")>("@/app/actions/tournament"),
  });
  const REAL_DOORS: RealDoor[] = [
    {
      door: "a phone on the round code", role: "player",
      holesTo: async (sent, read, from) => (await real()).P.savePlayMatchHoles("m", sent, { readHoles: read, from }),
      resultTo: async (margin, over, from) => (await real()).P.savePlayMatchResult("m", "A", margin, { startedFrom: over, concession: "", unpressed: true, from }),
    },
    ...["player", "admin"].map((role): RealDoor => ({
      door: `a phone signed in (${role})`, role,
      holesTo: async (sent, read, from) => (await real()).T.keepMyMatchHoles("m", sent, read, undefined, undefined, from),
      resultTo: async (margin, over, from) => (await real()).T.keepMyMatchResult("m", "A", margin, null, over, undefined, undefined, "", true, from),
    })),
    {
      door: "Score entry", role: "admin",
      holesTo: async (sent, read, from) => (await real()).T.saveMatchHoles("m", sent, [read], undefined, undefined, "", from),
      resultTo: async (margin, over, from) => (await real()).T.applyMatchResult("m", "A", margin, null, over, undefined, "", undefined, from),
    },
  ];
  const DESK = REAL_DOORS[3];
  /** Another page of somebody else's, opened now. */
  const somebodyElse = async (press: (from: (n: Record<number, number>) => From) => Answer) => {
    const mine = who.role;
    who.role = "admin";
    const seen = seenNow();
    expect(await press((n) => ({ p: "zzotherpage", seen, n: at(n) })), "STAGING: theirs is taken").toMatchObject({ ok: true });
    who.role = mine;
  };
  /** This page: it has heard the number the match was drawn with, and nothing since. */
  const page = (n: Record<number, number>): From => ({ p: "zzbeaspage", seen: 1, n: at(n) });

  beforeEach(() => {
    for (const k of Object.keys(fake.db)) fake.db[k] = [];
    const FOURS = JSON.stringify(new Array<number>(HOLES).fill(4));
    fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
    fake.add("Event", {
      id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", format: "match", course: "zz course", city: "", address: "", regDeadline: "", shareToken: "zz", status: "live",
      launchedAt: new Date("2026-06-01T00:00:00Z"), scoreEntryBy: "players", customPars: FOURS, customStrokeIndex: JSON.stringify(Array.from({ length: HOLES }, (_, i) => i + 1)),
    });
    for (const [i, id] of ["ann", "bea"].entries()) fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap: 0, seed: i + 1, email: `${id === "bea" ? "player" : id}@example.invalid` });
    fake.add("Stage", { id: "s", eventId: "e", position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross" });
    fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "ann", playerBId: "bea", holes: JSON.stringify(R), resultOnly: resultOnlyColumn(R, NO_NINES), scoredAt: new Date(), writeNo: 1 });
  });

  describe.each(REAL_DOORS)("$door", ({ role, holesTo, resultTo }) => {
    beforeEach(() => void (who.role = role));
    const ONE = holes(".B");
    const pressed = async () => {
      expect(await holesTo(ONE, R, page({ 2: 1 }))).toMatchObject({ ok: true });
      expect(stands(), "CONTROL: the tap took the result off").toEqual({ holes: ONE, result: false });
    };

    it.each(["2&1", "3&2"])("RED: nothing heard, and a result of %s: it stands", async (margin) => {
      await pressed();
      expect(await resultTo(margin, [R, ONE], page({ 2: 2 }))).toMatchObject({ ok: true });
      expect(stands()).toEqual({ holes: typed("A", margin), result: true });
    });

    it("RED: nothing heard, and another hole, and then the result: each is taken", async () => {
      await pressed();
      const two = holes(".B..A");
      expect(await holesTo(two, R, page({ 2: 1, 5: 2 }))).toMatchObject({ ok: true });
      expect(stands()).toEqual({ holes: two, result: false });
      expect(await resultTo("2&1", [R, ONE, two], page({ 2: 1, 5: 3 }))).toMatchObject({ ok: true });
      expect(stands()).toEqual({ holes: R, result: true });
    });

    it("RED: the result is back, and the tap comes in again: the result stands", async () => {
      await pressed();
      await resultTo("2&1", [R, ONE], page({ 2: 2 }));
      await holesTo(ONE, R, page({ 2: 1 }));
      expect(stands()).toMatchObject({ result: true });
    });

    it("CONTROL: somebody else's hole in between: the result is refused, and both holes stand", async () => {
      await pressed();
      await somebodyElse((from) => DESK.holesTo(holes(".B..A"), ONE, from({ 5: 1 })));
      expect(await resultTo("2&1", [R, ONE], page({ 2: 2 }))).toMatchObject({ ok: false });
      expect(stands()).toEqual({ holes: holes(".B..A"), result: false });
    });

    it("CONTROL: somebody else's result in between: this one is refused, and theirs stands", async () => {
      await pressed();
      await somebodyElse(async (from) => (await real()).T.applyMatchResult("m", "B", "3&2", null, [ONE], undefined, "", undefined, from({ 2: 1 })));
      expect(await resultTo("2&1", [R, ONE], page({ 2: 2 }))).toMatchObject({ ok: false });
      expect(stands()).toEqual({ holes: OTHER, result: true });
    });

    it("CONTROL: two phones over the same result: the second tap is refused, and so is the result it puts back", async () => {
      const seen = seenNow();
      await somebodyElse((from) => DESK.holesTo(holes("...A"), R, { ...from({ 4: 1 }), seen }));
      expect(await holesTo(ONE, R, page({ 2: 1 }))).toMatchObject({ ok: false });
      expect(await resultTo("2&1", [R, ONE], page({ 2: 2 }))).toMatchObject({ ok: false });
      expect(stands()).toEqual({ holes: holes("...A"), result: false });
    });
  });

  it("RED: at Score entry the tap taken off puts the result back, unheard: the next hole starts a card from it", async () => {
    who.role = "admin";
    const ONE = holes(".B");
    const presses = async (sent: HoleResult[], n: Record<number, number>) => (await real()).T.saveMatchHoles("m", sent, [R, ONE], undefined, undefined, "", page(n));
    expect(await presses(ONE, { 2: 1 })).toMatchObject({ ok: true });
    expect(await presses(holes(""), { 2: 2 })).toMatchObject({ ok: true });
    expect(stands(), "CONTROL: the result is back").toEqual({ holes: R, result: true });
    expect(await presses(holes("....A"), { 2: 2, 5: 3 })).toMatchObject({ ok: true });
    expect(stands()).toEqual({ holes: holes("....A"), result: false });
  });
});

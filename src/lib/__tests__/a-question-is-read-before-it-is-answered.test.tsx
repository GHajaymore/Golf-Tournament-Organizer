import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { CardConflict, type CardConflictKind } from "@/components/CardConflict";
import { aFreshPhoneForEachRow, asking, club, enter, n, phone, screen, settle, wait, type Door } from "./lost-score-doors";
import { aClubThatReadsTheOrder, DESK_CARDS_IN_ORDER, IN_ORDER, theirsIsDrawn } from "./ordered-doors";
import { act, pressable } from "./pressable";

/**
 * NOBODY ANSWERS A QUESTION BEFORE THEY CAN HAVE READ IT (27 Dec 2026).
 *
 * Two scores for one hole are put to the person when the club answers, and the question is brought into view: under a thumb already on its
 * way to the next player's score. That press landed on "Keep mine" or "Use theirs", and one of the two scores was gone with nobody having
 * chosen. So for the first half second the two buttons take no press. Once for each question, on every screen that asks one.
 *
 * `press` (`pressable`) waits as a person does; `fire` here is the press that does not.
 */
const pars = [4, 4, 4];
type Given = ComponentProps<typeof CardConflict>;

describe("the question itself", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  const asks = async (given: Partial<Given> = {}) => {
    const answers: string[] = [];
    // New arrays each time it is drawn, as a screen draws it.
    const drawn = (more: Partial<Given> = {}) => (
      <CardConflict pars={[...pars]} mine={[4, 4, null]} theirs={[4, 6, null]} onKeepMine={() => void answers.push("mine")} onTakeTheirs={() => void answers.push("theirs")} {...given} {...more} />
    );
    const page = await pressable(drawn());
    const buttons = () => page.box.all().filter((x) => x.nodeName === "BUTTON");
    return { answers, page, buttons, again: (more?: Partial<Given>) => page.show(drawn(more)), tapBoth: () => buttons().forEach((b) => page.fire(b, "onClick")) };
  };

  it.each<{ kind: CardConflictKind }>([{ kind: "conflict" }, { kind: "recovered" }, { kind: "opened" }, { kind: "tapped" }])("$kind: neither button takes a press for half a second, and then both do", async ({ kind }) => {
    const q = await asks({ kind });
    q.tapBoth();
    pass(499);
    q.tapBoth();
    expect(q.answers).toEqual([]);
    pass(1);
    q.tapBoth();
    expect([...q.answers].sort()).toEqual(["mine", "theirs"]);
  });

  it("drawn again and again with the same figures, it is the same question: half a second from when it came", async () => {
    const q = await asks();
    for (let i = 0; i < 4; i += 1) {
      pass(100);
      q.again();
    }
    pass(100);
    q.tapBoth();
    expect(q.answers).toHaveLength(2);
    q.again();
    q.tapBoth();
    expect(q.answers, "and once is enough").toHaveLength(4);
  });

  it.each<{ what: string; next: Partial<Given> }>([
    { what: "another hole", next: { theirs: [5, 4, null] } },
    { what: "the same hole, and another score of theirs", next: { theirs: [4, 7, null] } },
    { what: "another player's card", next: { whose: "Ben Zz" } },
    { what: "holes never sent", next: { kind: "recovered" } },
  ])("a second question in the place of the first ($what) has its own half second", async ({ next }) => {
    const q = await asks();
    pass(5_000);
    q.again(next);
    q.tapBoth();
    pass(499);
    q.tapBoth();
    expect(q.answers).toEqual([]);
    pass(1);
    q.tapBoth();
    expect(q.answers).toHaveLength(2);
  });

  it("and so has the first one, come back in the place of the second", async () => {
    const q = await asks();
    pass(5_000);
    q.again({ theirs: [4, 7, null] });
    pass(100);
    q.again();
    q.tapBoth();
    expect(q.answers).toEqual([]);
    pass(500);
    q.tapBoth();
    expect(q.answers).toHaveLength(2);
  });

  it("it says so (`aria-disabled`, never `disabled`), looks as it will look, and the keyboard stays where it was", async () => {
    const q = await asks();
    const [first] = q.buttons();
    act(() => first.focus());
    const looks = () => q.buttons().map((b) => ({ held: b.props["aria-disabled"], off: b.props.disabled, seen: (b.props.style as { opacity?: number }).opacity ?? 1 }));
    expect(looks()).toEqual([{ held: "true", off: false, seen: 1 }, { held: "true", off: false, seen: 1 }]);
    pass(500);
    expect(looks()).toEqual([{ held: undefined, off: false, seen: 1 }, { held: undefined, off: false, seen: 1 }]);
    expect(q.buttons()[0] === first && first.ownerDocument.activeElement === first, "the same button, and still the keyboard's").toBe(true);
  });

  it("CONTROL: while an answer is being sent the buttons are off, as they were", async () => {
    const q = await asks({ busy: true });
    pass(500);
    expect(q.buttons().map((b) => b.props.disabled)).toEqual([true, true]);
  });
});

describe.each([...IN_ORDER, ...DESK_CARDS_IN_ORDER])("on every screen that asks: $name", (d: Door) => {
  aFreshPhoneForEachRow();
  aClubThatReadsTheOrder();

  /** Theirs is drawn on the 2nd, this page's own goes over it at once, and the club's answer puts the two to the person. */
  const asked = async () => {
    await theirsIsDrawn(d);
    await enter(2, d.mine);
    for (let t = 0; t < 20_000 && !asking(); t += 20) {
      for (const save of club.sends.filter((s) => s.waiting)) await act(async () => save.answer());
      if (!asking()) await wait(20);
    }
    expect(asking(), "CONTROL: the person is asked").toBe(true);
  };
  const button = (name: string) => phone.box.all().filter((x) => x.nodeName === "BUTTON" && x.textContent === name)[0];
  const theirs = [d.third, d.other, d.three, n];

  it.each(["Keep mine", "Use theirs"])("%s, pressed as it comes: nothing is written or sent, and it is still asked; half a second later it answers", async (name) => {
    await asked();
    const before = { screen: screen(), sends: club.sends.length };
    phone.fire(button(name), "onClick");
    await wait(0);
    expect({ held: club.held, asked: asking(), screen: screen(), sends: club.sends.length }).toEqual({ held: theirs, asked: true, ...before });
    await wait(500);
    phone.fire(button(name), "onClick");
    await settle();
    expect({ held: club.held, asked: asking() }).toEqual({ held: name === "Keep mine" ? [d.third, d.mine, d.three, n] : theirs, asked: false });
  });
});

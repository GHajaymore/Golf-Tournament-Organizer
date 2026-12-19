import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every answer asked of the club, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string };
const club = vi.hoisted(() => ({
  sent: [] as (string | number)[][],
  waiting: [] as { answer: (a: { ok: boolean; error?: string }) => void; fail: (e: unknown) => void }[],
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/tournament", () => {
  const held = (...press: (string | number)[]) => {
    club.sent.push(press);
    return new Promise<Answer>((answer, fail) => void club.waiting.push({ answer, fail }));
  };
  return { setQualifyMode: (mode: string, overall: number) => held(mode, overall), setQualifyPerGroup: (n: number) => held("each", n) };
});

import { QualControl } from "@/components/QualControl";
import { act, pressable, type Pressable } from "./pressable";

/**
 * WHO QUALIFIES SAYS WHAT WAS NOT SAVED (19 Dec 2026). The draw is made from these three answers. A refusal was dropped: the screen went
 * on showing Top 3, said Saved, and the knockout took the top 2. No signal was thrown, and the app's error page took the round away.
 */
const control = (over: { mode?: string; perFlight?: number; overall?: number } = {}) => (
  <QualControl mode={over.mode ?? "perFlight"} perFlight={over.perFlight ?? 2} overall={over.overall ?? 4} flightCount={2} fieldSize={16} />
);
const LOCKED = "Locked: the first scores are in.";

let screen: Awaited<ReturnType<typeof pressable>>;
const option = (label: string) =>
  screen.find(label, (n) => n.nodeName === "LABEL" && n.textContent.trim() === label).all().find((n) => n.nodeName === "INPUT")!;
const box = () => screen.find("how many overall", (n) => n.props.type === "number");
const chosen = () => screen.box.all().filter((n) => n.props.type === "radio" && n.props.checked === true).map((n) => n.parentNode!.textContent.trim());
const alerts = () => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("role") === "alert").map((n) => n.textContent.trim());
const saysSaved = () => screen.box.all().some((n) => n.nodeType === 1 && n.getAttribute("aria-live") === "polite" && n.textContent.trim() === "Saved");
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
const choose = async (label: string) => {
  const el: Pressable = option(label);
  expect(el.props.disabled ?? false, `${label} is shut`).toBe(false);
  await act(async () => {
    (el.props.onChange as () => void)();
    await aMoment();
  });
};
const type = (value: string) => act(async () => (box().props.onChange as (e: unknown) => void)({ target: { value } }));
const leave = () =>
  act(async () => {
    (box().props.onBlur as () => void)();
    await aMoment();
  });
const answer = async (a: Answer) => {
  club.waiting.shift()!.answer(a);
  await act(aMoment);
};
const noSignal = async () => {
  club.waiting.shift()!.fail(new TypeError("Failed to fetch"));
  await act(aMoment);
};

beforeEach(async () => {
  for (const list of [club.sent, club.waiting]) list.length = 0;
  screen = await pressable(control());
});
afterEach(() => screen.close());

describe("who qualifies shows what is stored, or says it is not saved", () => {
  it("CONTROL: a choice that is stored stays, and says Saved", async () => {
    await choose("Top 3");
    await answer({ ok: true });
    expect(club.sent).toEqual([["each", 3]]);
    expect(chosen()).toEqual(["Per flight", "Top 3"]);
    expect([saysSaved(), alerts()]).toEqual([true, []]);
  });

  it("refused: the stored choice is back, the club's words are said, and nothing says Saved", async () => {
    await choose("Top 3");
    await answer({ ok: false, error: LOCKED });
    expect(chosen()).toEqual(["Per flight", "Top 2"]);
    expect([saysSaved(), alerts()]).toEqual([false, [LOCKED]]);
    await choose("Overall");
    await answer({ ok: false, error: LOCKED });
    expect(chosen()).toEqual(["Per flight", "Top 2"]);
  });

  const WORDLESS: Answer[] = [{ ok: false }, { ok: false, error: "" }];
  it.each(WORDLESS)("refused without a word of why (%o): each of the three says it was not saved, and shows the stored one", async (wordless) => {
    const opened = async (mode: string) => {
      screen.close();
      screen = await pressable(control({ mode }));
      expect(alerts(), "CONTROL: nothing is said yet").toEqual([]);
    };
    const said = () => [saysSaved(), alerts()];
    await choose("Top 3");
    await answer(wordless);
    expect(chosen()).toEqual(["Per flight", "Top 2"]);
    expect(said()).toEqual([false, ["That didn't save."]]);
    await opened("perFlight");
    await choose("Overall");
    await answer(wordless);
    expect(chosen()).toEqual(["Per flight", "Top 2"]);
    expect(said()).toEqual([false, ["That didn't save."]]);
    await opened("overall");
    await type("8");
    await leave();
    await answer(wordless);
    expect(box().props.value).toBe(4);
    expect(said()).toEqual([false, ["That didn't save."]]);
  });

  it("no signal: says it may not have been saved, and the same choice can be made again", async () => {
    await choose("Top 3");
    await noSignal();
    expect(saysSaved()).toBe(false);
    expect(alerts()).toEqual(["There is no signal, so that may not have been saved. Choose it again when the signal is back, or reload to see what the club holds."]);
    expect(option("Top 3").props.checked, "a choice still marked takes no second press").toBe(false);
    await choose("Top 3");
    await answer({ ok: true });
    expect(club.sent).toEqual([["each", 3], ["each", 3]]);
    expect(alerts()).toEqual([]);
  });

  it("the number: refused, it goes back to the stored one; no signal, it stays and is sent when the box is left again", async () => {
    screen.show(control({ mode: "overall" }));
    expect(box().value, "CONTROL: the number is on the screen").toBe("4");
    await type("8");
    await leave();
    await answer({ ok: false, error: LOCKED });
    expect(box().props.value).toBe(4);
    expect(alerts()).toEqual([LOCKED]);
    await type("8");
    await leave();
    await noSignal();
    expect(box().props.value).toBe(8);
    expect(alerts()).toEqual(["There is no signal, so that may not have been saved. Leave the box again when the signal is back, or reload to see what the club holds."]);
    await leave();
    await answer({ ok: true });
    expect(club.sent).toEqual([["overall", 8], ["overall", 8], ["overall", 8]]);
    expect([saysSaved(), alerts()]).toEqual([true, []]);
  });

  it("a newer screen's answers are shown, so one stored with its answer lost is not left showing the old one", async () => {
    await choose("Top 3");
    await noSignal(); // and the club stored the 3 before the signal went
    screen.show(control({ perFlight: 3 }));
    expect(chosen()).toEqual(["Per flight", "Top 3"]);
  });

  it("Overall chosen, its answer lost: Per flight is marked again, the words say how to find out, and a screen that says Overall shows it", async () => {
    await choose("Overall");
    await noSignal(); // and the club stored it before the signal went
    expect(chosen()).toEqual(["Per flight", "Top 2"]);
    expect(alerts()[0]).toContain("or reload to see what the club holds");
    screen.show(control({ mode: "overall" }));
    expect(chosen()).toEqual(["Overall"]);
  });

  it("a newer number is followed, and it is the one sent when Overall is chosen: the old one would change who qualifies", async () => {
    screen.show(control({ overall: 8 }));
    await choose("Overall");
    expect(club.sent).toEqual([["overall", 8]]);
    expect(box().props.value).toBe(8);
    await answer({ ok: true }); // React ends no press until every save begun beside it is answered
  });
});

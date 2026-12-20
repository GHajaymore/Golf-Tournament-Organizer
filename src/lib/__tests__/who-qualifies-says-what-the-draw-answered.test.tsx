import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * WHO QUALIFIES SAYS WHAT BECAME OF THE DRAW (the Golf Product Lead's rulings of 20 Dec 2026). Each of its three answers may draw a
 * published knockout again under the players. The club answers with a sentence, and it is shown where the press was, as news and not as a
 * refusal, until the next press. `who-qualifies-says-what-was-not-saved.test.tsx` is the other half: an answer that was not kept.
 */
type Answer = { ok: boolean; error?: string; said?: string };
const club = vi.hoisted(() => ({ waiting: [] as ((a: { ok: boolean; error?: string; said?: string }) => void)[] }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/tournament", () => {
  const held = () => new Promise<Answer>((answer) => void club.waiting.push(answer));
  return { setQualifyMode: held, setQualifyPerGroup: held };
});

import { QualControl } from "@/components/QualControl";
import { GUIDE_STEPS } from "@/lib/guide-steps";
import { act, pressable } from "./pressable";

const HAND = "The draw has changed. Round 1 was scored by hand, so it takes the players by handicap, lowest first. Check on the Bracket that the right ones are in it, then tell the players.";
const DRAWN = "The draw has changed. Look at the Bracket and tell the players.";
const REFUSAL = "This knockout has results, so who goes through was not changed. Clear the results on the Bracket first.";

const control = (over: { mode?: string; perFlight?: number; overall?: number } = {}) => (
  <QualControl mode={over.mode ?? "perFlight"} perFlight={over.perFlight ?? 2} overall={over.overall ?? 4} flightCount={2} fieldSize={16} />
);
let screen: Awaited<ReturnType<typeof pressable>>;
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
const choose = (label: string) =>
  act(async () => {
    const option = screen.find(label, (n) => n.nodeName === "LABEL" && n.textContent.trim() === label).all().find((n) => n.nodeName === "INPUT")!;
    (option.props.onChange as () => void)();
    await aMoment();
  });
const box = () => screen.find("how many overall", (n) => n.props.type === "number");
const typeAndLeave = async (value: string) => {
  await act(async () => (box().props.onChange as (e: unknown) => void)({ target: { value } }));
  await act(async () => {
    (box().props.onBlur as () => void)();
    await aMoment();
  });
};
const answer = async (a: Answer) => {
  club.waiting.shift()!(a);
  await act(aMoment);
};
const times = (words: string) => screen.box.textContent.split(words).length - 1;
const alerts = () => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("role") === "alert").map((n) => n.textContent.trim());

beforeEach(async () => {
  club.waiting.length = 0;
  screen = await pressable(control());
});
afterEach(() => screen.close());

const PRESSES: { called: string; mode: string; press: () => Promise<unknown>; stored: { mode?: string; perFlight?: number; overall?: number } }[] = [
  { called: "Overall, in place of Per flight", mode: "perFlight", press: () => choose("Overall"), stored: { mode: "overall" } },
  { called: "Top 3 of each flight", mode: "perFlight", press: () => choose("Top 3"), stored: { perFlight: 3 } },
  { called: "the number, as its box is left", mode: "overall", press: () => typeAndLeave("8"), stored: { mode: "overall", overall: 8 } },
];

describe.each(PRESSES)("what the draw answered: $called", ({ mode, press, stored }) => {
  beforeEach(async () => {
    screen.close();
    screen = await pressable(control({ mode }));
  });

  it.each([HAND, DRAWN])("says it once, and not as a refusal, and the newer screen does not take it away: %s", async (said) => {
    await press();
    expect(times(said), "CONTROL: nothing is said before the answer").toBe(0);
    await answer({ ok: true, said });
    const first = [times(said), alerts()];
    screen.show(control({ mode, ...stored }));
    expect({ first, then: [times(said), alerts()] }).toEqual({ first: [1, []], then: [1, []] });
  });

  it("the next press answers for itself: the old sentence is gone when it is refused, and when nothing is said", async () => {
    await press();
    await answer({ ok: true, said: HAND });
    const first = times(HAND);
    await press();
    await answer({ ok: false, error: REFUSAL });
    const refused = [times(HAND), alerts()];
    await press();
    await answer({ ok: true, said: DRAWN });
    await press();
    await answer({ ok: true });
    expect({ first, refused, quiet: [times(DRAWN), alerts()] }).toEqual({ first: 1, refused: [0, [REFUSAL]], quiet: [0, []] });
  });

  it("CONTROL: nothing said is nothing shown", async () => {
    const before = screen.box.textContent.includes("The draw has changed");
    await press();
    await answer({ ok: true });
    expect([before, screen.box.textContent.includes("The draw has changed"), alerts()]).toEqual([false, false, []]);
  });
});

describe("the guide says it, in the knockout's own steps", () => {
  const steps = GUIDE_STEPS.flatMap((s) => s.blocks).flatMap((b) => (b.kind === "steps" ? [b.items.join("\n")] : [])).filter((s) => s.includes("The draw is fixed once players can see it"));

  it("CONTROL: there is one such list of steps", () => expect(steps.length).toBe(1));

  it.each([
    "Changing how many qualify draws the knockout again until a tie has a result. After that, clear the results on the Bracket first.",
    "If the qualifying round was scored by hand, the app takes the players by handicap, lowest first, and level handicaps in the order they were entered. A player with no handicap comes last. Check that the right ones are in the draw.",
  ])("%s", (sentence) => {
    expect(steps[0].includes(sentence), sentence).toBe(true);
  });
});

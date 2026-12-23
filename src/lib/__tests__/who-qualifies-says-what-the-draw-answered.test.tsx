import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * WHO QUALIFIES SAYS WHAT BECAME OF THE DRAW (the Golf Product Lead's rulings of 20 Dec 2026). Each of its three answers may draw a
 * published knockout again under the players. The club answers with a sentence, and it is shown where the press was, as news and not as a
 * refusal, until the next press. `who-qualifies-says-what-was-not-saved.test.tsx` is the other half: an answer that was not kept.
 *
 * The Draw line of Rounds & formats is another place for the same presses, and one Save of it may send two: it says the last answer.
 */
type Answer = { ok: boolean; error?: string; said?: string };
const { notPressed, nothingPressed } = vi.hoisted(() => {
  const notPressed = (name: string) => async () => {
    throw new Error(`${name} was pressed`);
  };
  const nothingPressed = () =>
    new Proxy({} as Record<string, unknown>, { has: () => true, get: (_none, name) => (typeof name === "string" && name !== "then" ? notPressed(name) : undefined) });
  return { notPressed, nothingPressed };
});
const club = vi.hoisted(() => ({ waiting: [] as ((a: { ok: boolean; error?: string; said?: string }) => void)[], sent: [] as string[] }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/stages",
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/tournament", () => {
  const held =
    (name: string) =>
    (...given: unknown[]) => {
      club.sent.push(`${name} ${given.join(" ")}`);
      return new Promise<Answer>((answer) => void club.waiting.push(answer));
    };
  // The rounds card takes more of this file than the three, and presses none of it here: a press it should not make is an error.
  const own: Record<string, unknown> = { setQualifyMode: held("setQualifyMode"), setQualifyPerGroup: held("setQualifyPerGroup"), setBracketMode: held("setBracketMode") };
  return new Proxy(own, { has: () => true, get: (all, name) => (typeof name === "string" && name !== "then" ? (all[name] ?? notPressed(name)) : undefined) });
});
vi.mock("@/app/actions/attendance", () => nothingPressed());
vi.mock("@/app/actions/committee-figure", () => nothingPressed());
vi.mock("@/app/actions/courses", () => nothingPressed());
vi.mock("@/app/actions/cup", () => nothingPressed());
vi.mock("@/app/actions/rounds", () => nothingPressed());
vi.mock("@/app/actions/teams", () => nothingPressed());
// The rounds card's terms sit beside the event's own reader, which holds the database: nothing here asks it anything.
vi.mock("@/lib/db", () => ({ prisma: {} }));
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { QualControl } from "@/components/QualControl";
import { RoundsCard } from "@/components/rounds/RoundsCard";
import { GUIDE_STEPS } from "@/lib/guide-steps";
import { act, pressable } from "./pressable";
import { round, roundsProps } from "./rounds-card-fixture";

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
  club.sent.length = 0;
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

/**
 * ONE SAVE, TWO PRESSES. From the top 4 overall to the top 3 of each flight the Draw line sends the number, which is not in use yet and
 * draws nothing, and then the kind: one Save is one draw and one line of Recent changes. The players hold the last draw, so the last
 * answer is the one that is true. Where the first press drew it again and the second is refused, both are said, once, as the refusal.
 */
describe("the Draw line of Rounds & formats: one Save that sends two", () => {
  const LEVEL = "Players are level for the last qualifying place, so the draw waits until that is settled.";
  const pick = (value: string) => screen.fire(screen.find(`the answer ${value}`, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === value), "onChange");
  const open = async () => {
    screen.close();
    const seeds = [round(1), round(2, { type: "Bracket Stage", format: "Match Play" })];
    screen = await pressable(<RoundsCard {...roundsProps(seeds, { qual: { mode: "overall", perFlight: 2, overall: 4 }, flightCount: 2, arrangement: { mode: "single", secondLabel: "", canChange: true } })} />);
    screen.press(screen.button("Change Draw"));
  };
  const save = async () => {
    screen.press(screen.button("Save the draw"));
    await act(aMoment);
  };
  const saveBoth = async (first: Answer, second: Answer) => {
    await open();
    pick("perFlight");
    pick("3");
    await save();
    expect(club.waiting.length, "CONTROL: the number is sent").toBe(1);
    await answer(first);
    expect(club.waiting.length, "CONTROL: and then the kind").toBe(1);
    await answer(second);
    expect(times("The draw is saved."), "CONTROL: it is saved").toBe(1);
  };

  it("both say the draw has changed: it is read once", async () => {
    await saveBoth({ ok: true, said: DRAWN }, { ok: true, said: DRAWN });
    expect([times(DRAWN), alerts()]).toEqual([1, []]);
  });

  it("the first says the draw waits and the second that it has changed: only the second is read", async () => {
    await saveBoth({ ok: true, said: LEVEL }, { ok: true, said: DRAWN });
    expect([times(LEVEL), times(DRAWN), alerts()]).toEqual([0, 1, []]);
  });

  it("the number goes first, while it is not in use, and then the kind, which draws once", async () => {
    await saveBoth({ ok: true }, { ok: true, said: DRAWN });
    expect(club.sent).toEqual(["setQualifyPerGroup 3", "setQualifyMode perFlight 4"]);
  });

  it("the arrangement draws it again, and who goes through is refused: both are said, once, as the refusal", async () => {
    await open();
    pick("plate");
    pick("perFlight");
    await save();
    await answer({ ok: true, said: DRAWN });
    await answer({ ok: false, error: REFUSAL });
    expect({ sent: club.sent, alerts: alerts(), drawn: times(DRAWN), saved: times("The draw is saved.") }).toEqual({
      sent: ["setBracketMode plate", "setQualifyMode perFlight 4"], alerts: [`Only part of this was saved. ${DRAWN} ${REFUSAL}`], drawn: 1, saved: 0,
    });
  });
});

const LISTS = GUIDE_STEPS.flatMap((s) => s.blocks).flatMap((b) => (b.kind === "steps" ? [b.items.join("\n")] : []));
/** Both are in this list, and the second is after the first. */
const follows = (list: string, first: string, second: string) => list.includes(first) && list.indexOf(second) > list.indexOf(first);

describe("the guide says it, in the knockout's own steps", () => {
  const steps = LISTS.filter((s) => s.includes("The draw is fixed once players can see it"));

  it("CONTROL: there is one such list of steps", () => expect(steps.length).toBe(1));

  it.each([
    "Changing how many qualify draws the knockout again until a tie has a result. After that, clear the results on the Bracket first.",
    "If the qualifying round was scored by hand, the app takes the players by handicap, lowest first, and level handicaps in the order they were entered. A player with no handicap comes last. Check that the right ones are in the draw.",
  ])("%s", (sentence) => {
    expect(steps[0].includes(sentence), sentence).toBe(true);
  });

  it("and which rounds count, where some were scored by hand: after the sentence on handicaps", () => {
    const sentence = "If some rounds were scored by hand and others in the app, the draw is made on the rounds scored in the app.";
    expect(follows(steps[0], "Check that the right ones are in the draw.", sentence), sentence).toBe(true);
  });

  it("and, in the steps for several flights, that a new number does not divide them again: after the sentence on starting again", () => {
    const flights = LISTS.filter((s) => s.includes("[[Divide the field]]"));
    expect(flights.length, "CONTROL: there is one such list of steps").toBe(1);
    const sentence = "Changing how many qualify does not change flights already divided: press Start again and divide the field again.";
    expect(follows(flights[0], "or start again.", sentence), sentence).toBe(true);
  });
});

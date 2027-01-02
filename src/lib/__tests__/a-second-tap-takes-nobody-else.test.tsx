import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SECOND_TAP_MS, useSecondTap } from "@/components/useSecondTap";
import { act, pressable, type Pressable } from "./pressable";
import { readSource } from "./source";

/**
 * A SECOND TAP TAKES NOBODY ELSE (1 Jan 2027). The walk on a real page is `e2e/a-second-tap-takes-nobody-else.spec.ts` and
 * `e2e/a-double-tap-never-answers-the-question.spec.ts`; this is the rule itself, by the clock.
 *
 * BY HAND: a thumb's repeat comes 150 to 350 ms after the first tap. So a tap 250 ms after something else came to stand on the spot is
 * the repeat, however long the answer took, and a tap a second after it is somebody choosing what they now see.
 */
let screen: Awaited<ReturnType<typeof pressable>> | null = null;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  screen?.close();
  screen = null;
  vi.useRealTimers();
});
const later = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

/** A finger (or, with 0, a key) on a control, as the page hears it: down through what stands round it, then the control's own press. */
function tap(n: Pressable, detail = 1): boolean {
  let stopped = false;
  const e = { detail, currentTarget: n, preventDefault: () => {}, stopPropagation: () => void (stopped = true) };
  const round: Pressable[] = [];
  for (let at: Pressable | null = n; at; at = at.parentNode) round.unshift(at);
  for (const at of round) if (!stopped) act(() => void (at.props.onClickCapture as ((e: unknown) => void) | undefined)?.(e));
  if (!stopped) act(() => void n.props.onClick?.(e));
  return !stopped;
}

describe("a question is not answered by the tap that asked it", () => {
  const asks = async () => {
    const yes = vi.fn();
    screen = await pressable(<ConfirmButton title="Delete club" confirmLabel="Delete the club for good" onConfirm={yes} />);
    expect(tap(screen.button("Delete club")), "the first press of a button that was always there").toBe(true);
    return { yes, screen };
  };

  it("250 ms later: nothing happens and the question stands; a second later it is taken", async () => {
    const { yes, screen } = await asks();
    later(250);
    expect(tap(screen.button(/for good/))).toBe(false);
    expect(yes).not.toHaveBeenCalled();
    expect(screen.button(/for good/).props["aria-disabled"], "a browser test's click waits for this").toBe(true);
    later(750);
    expect(screen.button(/for good/).props["aria-disabled"]).toBeUndefined();
    expect(tap(screen.button(/for good/))).toBe(true);
    expect(yes).toHaveBeenCalledTimes(1);
  });

  it("the keyboard is never held, and neither is Keep", async () => {
    const { yes, screen } = await asks();
    expect(tap(screen.button(/for good/), 0)).toBe(true);
    expect(yes).toHaveBeenCalledTimes(1);
    tap(screen.button("Delete club"));
    expect(tap(screen.button("Keep"))).toBe(true);
    expect(screen.button("Delete club")).toBeTruthy();
  });
});

describe("a list whose rows have just moved takes no tap", () => {
  const taken = vi.fn();
  function List({ ids }: { ids: string[] }) {
    const moved = useSecondTap(ids);
    return ids.map((id) => (
      <div key={id} {...moved}>
        <button type="button" onClick={() => taken(id)}>{id}</button>
      </div>
    ));
  }

  it("not as it is first drawn; for 0.6 s from each change, and not from the first tap", async () => {
    taken.mockClear();
    screen = await pressable(<List ids={["ann", "bo", "cy"]} />);
    expect(tap(screen.button("ann"))).toBe(true);
    // The club answers three seconds later: Ann's row leaves, and Bo's comes up under the thumb.
    later(3000);
    screen.show(<List ids={["bo", "cy"]} />);
    later(250);
    expect(tap(screen.button("bo"))).toBe(false);
    // Another change inside the first one's time starts it again.
    later(SECOND_TAP_MS - 300);
    screen.show(<List ids={["cy"]} />);
    later(SECOND_TAP_MS - 50);
    expect(tap(screen.button("cy"))).toBe(false);
    later(50);
    expect(tap(screen.button("cy"))).toBe(true);
    expect(taken.mock.calls).toEqual([["ann"], ["cy"]]);
  });

  it("drawn again as it was, it takes every tap", async () => {
    screen = await pressable(<List ids={["ann", "bo"]} />);
    screen.show(<List ids={["ann", "bo"]} />);
    expect(tap(screen.button("ann"))).toBe(true);
  });
});

/** The lists whose press writes for the person beside it, and the questions made by hand: what each must spread, and how often. */
const PLACES: [file: string, spreads: string, times: number][] = [
  ["OrganizerLedger", "{...moved}", 1],
  ["MoneyClient", "{...moved}", 1],
  ["RegistrationClient", "{...moved}", 1],
  ["RosterClient", "{...moved}", 1],
  ["GuestEntryStaff", "{...moved}", 1],
  ["OrganizationAccess", "{...moved}", 2],
  ["BracketReports", "{...moved}", 1],
  ["RoundApproval", "{...moved}", 2],
  ["WithdrawnList", "{...moved}", 1],
  ["PairBuilder", "{...moved}", 1],
  ["CupTeams", "{...moved}", 1],
  ["HonoursBoard", "{...moved}", 1],
  ["ConfirmButton", "{...unread}", 1],
  ["ClearScores", "{...unread}", 1],
  ["PlayGroupKeeping", "{...unread}", 4],
  // The tick that finishes a casual round stands under lines that change; the question's yes is handed the same hold.
  ["RoundClosedControl", "{...moved}", 1],
];

it.each(PLACES)("%s holds its presses by the one rule", (file, spreads, times) => {
  const src = readSource(`src/components/${file}.tsx`);
  // A card that is handed its screen's hold names the rule in its type.
  expect(src).toContain("useSecondTap");
  expect(src.split(spreads).length - 1).toBe(times);
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RoundApproval } from "@/components/RoundApproval";
import { SECOND_TAP_MS } from "@/components/useSecondTap";
import type { CardForReview } from "@/lib/domain/card-review";
import { act, pressable, type Pressable } from "./pressable";

/**
 * THE APPROVAL LIST HOLDS A SECOND TAP (QA 85.3 and 86.4, 2 Jan 2027: a unit row in place of a walk).
 *
 * Score entry's "Approve this round" lists the cards nobody has signed, each with "Approve anyway". One is approved, its line
 * leaves, and the next card's press comes up under the thumb. The hold in `RoundApproval` was code no test could turn red: the
 * walk (`e2e/a-second-tap-takes-nobody-else.spec.ts`) is green with it taken out, because the press is greyed while its own
 * save is out and the note above the list ("Approved … individually") starts the hold by itself.
 *
 * So this is the list alone, with THE SAME NOTE before and after: three cards waiting, then two. Nothing but the list has
 * moved, and the two are held.
 *
 * BY HAND (`useSecondTap`): a thumb's repeat comes 150 to 350 ms after the first tap, and the hold is 0.6 s from the change.
 *   as first drawn                    every press takes a tap
 *   250 ms after the list moved       no press takes a finger's tap; a key (detail 0) is taken
 *   600 ms after the list moved       every press takes a tap again
 */
let screen: Awaited<ReturnType<typeof pressable>> | null = null;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  screen?.close();
  screen = null;
  vi.useRealTimers();
});
const later = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

/** A whole card typed in at the desk that nobody has signed (or, `approved`, one the committee has accepted). */
const card = (name: string, status = "entered"): CardForReview => ({
  id: `card-${name}`,
  playerId: `player-${name}`,
  playerName: name,
  status,
  strokes: new Array(18).fill(4),
  holes: 18,
});
const panel = (cards: CardForReview[]) => <RoundApproval stageId="zz-round" cards={cards} isAdmin={false} costs="total" over={false} firstHole={1} />;

/** Every "Approve anyway" on the screen, in the order drawn, with the name on its line. */
const waiting = (on: { box: Pressable }): { whose: string; press: Pressable }[] =>
  on.box
    .all()
    .filter((n) => n.nodeName === "BUTTON" && n.textContent === "Approve anyway")
    .map((press) => ({ whose: (press.parentNode?.textContent ?? "").replace(/Not certified yet.*$/, ""), press }));

/**
 * Does a tap reach the press? As the page hears it: down through what stands round the press, outermost first, and a hold on
 * the way stops it. The press's own handler is never run: nothing here is sent to a club.
 */
function reaches(press: Pressable, detail = 1): boolean {
  let stopped = false;
  const e = { detail, currentTarget: press, preventDefault: () => {}, stopPropagation: () => void (stopped = true) };
  const round: Pressable[] = [];
  for (let at: Pressable | null = press; at; at = at.parentNode) round.unshift(at);
  for (const at of round) if (!stopped) act(() => void (at.props.onClickCapture as ((e: unknown) => void) | undefined)?.(e));
  return !stopped;
}

it("three cards waiting, then two with the same note: the two take no tap for 0.6 s, and then they do", async () => {
  const [acorn, birch, cedar] = ["zz-Acorn Pell", "zz-Birch Pell", "zz-Cedar Pell"];
  screen = await pressable(panel([card(acorn), card(birch), card(cedar)]));
  const first = waiting(screen);
  expect(first.map((w) => w.whose), "CONTROL: the three are not listed, each with its press").toEqual([acorn, birch, cedar]);
  expect(first.map((w) => reaches(w.press)), "a press takes no tap as it is first drawn").toEqual([true, true, true]);
  const noteBefore = screen.text().includes("individually");

  // The club's answer is slow: three seconds on, Acorn's card is approved and its line has left the list.
  later(3000);
  screen.show(panel([card(acorn, "approved"), card(birch), card(cedar)]));
  const two = waiting(screen);
  expect(two.map((w) => w.whose), "CONTROL: Birch's line did not come up where Acorn's stood").toEqual([birch, cedar]);
  expect(screen.text().includes("individually"), "CONTROL: the note changed, so the list was not the only thing that moved").toBe(noteBefore);
  expect(noteBefore, "CONTROL: a note stood over the list before anybody pressed").toBe(false);

  later(250);
  expect(two.map((w) => reaches(w.press)), "a repeat tap 250 ms after the list moved reached the next card's Approve anyway").toEqual([false, false]);
  expect(two.map((w) => w.press.parentNode?.props["aria-disabled"]), "a browser test's click waits for this").toEqual([true, true]);
  expect(two.map((w) => reaches(w.press, 0)), "a key chose the press by name, and is never held").toEqual([true, true]);

  later(SECOND_TAP_MS - 250);
  expect(two.map((w) => w.press.parentNode?.props["aria-disabled"])).toEqual([undefined, undefined]);
  expect(two.map((w) => reaches(w.press)), "a press read and meant, 0.6 s on, was not taken").toEqual([true, true]);
});

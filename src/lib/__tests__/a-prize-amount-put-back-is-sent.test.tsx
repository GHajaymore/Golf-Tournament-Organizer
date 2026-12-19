import { startTransition, use } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every amount the screen sent, in order, and the answer to each, given by the test when it chooses. */
type Answer = { ok: boolean; error?: string };
const club = vi.hoisted(() => ({ sent: [] as number[], waiting: [] as { answer: (a: { ok: boolean; error?: string }) => void; fail: (e: unknown) => void }[] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/prizes" }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/tournament", () => {
  const done = async () => ({ ok: true });
  const updatePrize = (_id: string, data: { amount: number }) => {
    club.sent.push(data.amount);
    return new Promise<Answer>((answer, fail) => void club.waiting.push({ answer, fail }));
  };
  return { addPrize: done, updatePrize, setPrizeWinner: done, removePrize: done, applyPrizeStructure: done, setOnePrizePerPlayer: done, setPrizeCounts: done };
});

import { PrizesClient } from "@/components/PrizesClient";
import { NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import { act, pressable } from "./pressable";

/**
 * THE AMOUNT IN THE BOX IS THE AMOUNT THE CLUB HOLDS (19 Dec 2026).
 *
 * A nightly on the iPhone engine: an amount was saved, the box was put back to 50 and left as the answer came in, and nothing was
 * sent. The screen showed 50 and the club held the other amount. React draws a new screen first and puts it up after, and the rest
 * of the page can keep it waiting in between; the list forgot what it had sent while it was only DRAWN, so the box still on the
 * page compared 50 with the old 50.
 *
 * That moment is held open here, with real React and the real list: `Rest` is the rest of the page, and while it waits the new
 * screen is drawn and not put up. So it is the same on every run, and no race.
 */
function Rest({ until, drawn }: { until: Promise<void> | null; drawn: () => void }) {
  if (until) {
    drawn(); // the list is before this on the page, so it has been drawn by now
    use(until);
  }
  return null;
}
const page = (amount: number, until: Promise<void> | null = null, drawn: () => void = () => {}) => (
  <>
    <PrizesClient part="offer" prizes={[{ id: "p1", category: "Winner", detail: "", amount, winnerId: null, counts: false }]} players={[]} />
    <Rest until={until} drawn={drawn} />
  </>
);

let screen: Awaited<ReturnType<typeof pressable>>;
/** The amount box. The list is drawn twice, for a phone and for a desk, and the style sheet shows one: this is the phone's. */
const box = () => screen.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("aria-label") === "Amount for Winner")[0];
const aMoment = () => new Promise<void>((r) => void setTimeout(r, 0));
const settled = () => act(aMoment);
/** Types an amount and leaves the box. Hands back the box as the screen then has it. */
const leaveWith = async (value: string) => {
  const target = { value, validity: { badInput: false } };
  // The handler React holds for the box that is ON THE PAGE, not for the one being drawn.
  const leave = box().props.onBlur as (e: unknown) => void;
  await act(async () => {
    leave({ target });
    await aMoment();
  });
  return target;
};
const answer = async (a: Answer) => {
  club.waiting.shift()!.answer(a);
  await settled();
};
const show = async (amount: number) => {
  screen.show(page(amount));
  await settled();
};

beforeEach(async () => {
  club.sent.length = 0;
  club.waiting.length = 0;
  screen = await pressable(page(50));
});
afterEach(() => screen.close());

describe("a prize amount put back is sent", () => {
  it("while the screen with the last amount is drawn and not put up yet", async () => {
    await leaveWith("60");
    await answer({ ok: true });
    expect(club.sent).toEqual([60]);

    let putUp = () => {};
    const rest = new Promise<void>((done) => (putUp = done));
    let drawn = false;
    await act(async () => {
      startTransition(() => void screen.show(page(60, rest, () => void (drawn = true))));
    });
    expect(drawn, "the new screen was never drawn, so this proves nothing").toBe(true);
    expect(box().props.defaultValue, "the new screen is up already, so this proves nothing").toBe(50);

    await leaveWith("50");
    expect(club.sent, "the box shows 50 and the club was left holding 60").toEqual([60, 50]);

    // The rest of the page arrives, and then the 50: what was sent is forgotten, and 50 left alone is not sent again.
    await act(async () => void putUp());
    await answer({ ok: true });
    await show(50);
    await leaveWith("50");
    expect(club.sent).toEqual([60, 50]);
  });

  it("after the last one is stored, though the screen has not been told", async () => {
    await leaveWith("60");
    await answer({ ok: true });
    await leaveWith("50");
    expect(club.sent).toEqual([60, 50]);
  });

  it("while the last one is still saving: it waits its turn, and goes", async () => {
    await leaveWith("60");
    await leaveWith("50");
    expect(club.sent, "two saves of one line were on their way at once").toEqual([60]);
    await answer({ ok: true });
    expect(club.sent).toEqual([60, 50]);
    // The first answer's screen says 60 while the 50 is still on its way: 60 typed now is a change, and is sent.
    await show(60);
    await leaveWith("60");
    await answer({ ok: true });
    expect(club.sent).toEqual([60, 50, 60]);
  });
});

describe("an amount that was not stored can be sent again from its box", () => {
  it("refused by the club: the stored amount is left alone, and the refused one is sent again", async () => {
    await leaveWith("60");
    await answer({ ok: false, error: "Not now." });
    expect(screen.text()).toContain("Not now.");
    await leaveWith("50");
    expect(club.sent, "50 is what the club holds").toEqual([60]);
    await leaveWith("60");
    expect(club.sent).toEqual([60, 60]);
  });

  it("no signal: it says so and never says Saved", async () => {
    await leaveWith("60");
    club.waiting.shift()!.fail(new TypeError("Failed to fetch"));
    await settled();
    expect(screen.text()).toContain(NO_SIGNAL_PRESS_AGAIN);
    expect(screen.text()).not.toMatch(/\bSaved\b/);
    await leaveWith("60");
    expect(club.sent).toEqual([60, 60]);
  });
});

it("a figure nobody can pay puts the box back to what the club holds now, not to what was sent before", async () => {
  await leaveWith("60");
  await answer({ ok: true });
  await show(60);
  await show(70); // somebody else's change
  const left = await leaveWith("-1");
  expect(left.value).toBe("70");
  expect(club.sent).toEqual([60]);
});

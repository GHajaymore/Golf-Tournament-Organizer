import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * THE OPEN WAITING CARD HEARS THE PHONE'S OTHER TAB. The card itself is drawn and its effect is run, with two small
 * hooks in place of React's (there is no DOM here); the other tab is a real `BroadcastChannel`.
 *
 * Break-it (each seen red): make the card's listener do nothing; take `stopHearing()` out of its clean-up.
 */
const hooks = vi.hoisted(() => {
  const cells: unknown[] = [];
  const effects: (() => void | (() => void))[] = [];
  let at = 0;
  return {
    effects,
    begin: () => {
      at = 0;
      effects.length = 0;
    },
    forget: () => {
      cells.length = 0;
    },
    useState: (first: unknown) => {
      const i = at++;
      if (!(i in cells)) cells[i] = first;
      return [cells[i], (next: unknown) => void (cells[i] = next)];
    },
    useEffect: (run: () => void | (() => void)) => void effects.push(run),
    refresh: vi.fn(),
  };
});
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), useState: hooks.useState, useEffect: hooks.useEffect }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: hooks.refresh }) }));

import { GuestWaitingCardView } from "@/components/GuestWaitingCardView";
import { dropGuestCode, heldGuestCode, holdGuestCode } from "@/lib/guest-code-memory";

const CODE = "K7QM-2XRA-9DTP";
const PASS = "pass-a:1";

function draw(): string {
  hooks.begin();
  return renderToStaticMarkup(
    GuestWaitingCardView({ eventName: "zz Spring Outing", dates: "", pass: PASS, name: "Wren Calloway", locale: "en-US", zone: "America/New_York" }),
  );
}
/** Draw once and run the card's effect, as a mount does. Returns its clean-up. */
function mount(): () => void {
  draw();
  expect(hooks.effects, "the card has one effect").toHaveLength(1);
  return hooks.effects[0]() as () => void;
}

describe("an open waiting card hears the phone's other tab", () => {
  let otherTab: BroadcastChannel;
  beforeEach(() => {
    const ears = { addEventListener: () => {}, removeEventListener: () => {} };
    vi.stubGlobal("window", ears);
    // Hidden: the card's own timed check never runs, so only the message can change it.
    vi.stubGlobal("document", { ...ears, visibilityState: "hidden" });
    hooks.forget();
    hooks.refresh.mockClear();
    dropGuestCode();
    otherTab = new BroadcastChannel("ng-guest-code");
    holdGuestCode(CODE, PASS);
  });
  afterEach(() => {
    otherTab.close();
    dropGuestCode();
    vi.unstubAllGlobals();
  });

  it("told by the other tab, the card stops showing its code, with no check made", async () => {
    const leave = mount();
    expect(draw(), "the card shows its own guest's code (control)").toContain(CODE);
    otherTab.postMessage("gone");
    await vi.waitFor(() => expect(draw()).not.toContain(CODE));
    expect(draw(), "the card itself is still drawn").toContain("zz Spring Outing");
    expect(hooks.refresh).not.toHaveBeenCalled();
    leave();
  });

  it("a card that has been taken down is no longer told", async () => {
    const leave = mount();
    expect(draw()).toContain(CODE);
    leave();
    otherTab.postMessage("gone");
    // The message has arrived once the page's memory is empty; the card that left was not written to.
    await vi.waitFor(() => expect(heldGuestCode(PASS)).toBeNull());
    expect(draw()).toContain(CODE);
  });
});

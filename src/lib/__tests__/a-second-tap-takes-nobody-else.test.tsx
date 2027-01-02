import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CertifiedCard } from "@/components/CertifiedCard";
import { ConfirmButton } from "@/components/ConfirmButton";
import { GuestForget } from "@/components/GuestLinkControls";
import { SECOND_TAP_MS, useSecondTap } from "@/components/useSecondTap";
import { act, pressable, type Pressable } from "./pressable";
import { readSource } from "./source";

// A guest's press reaches the club and this phone's alerts: neither is there to reach, and no row here lets the yes through.
vi.mock("@/app/actions/player-link", () => ({ choosePlayerView: async () => {}, forgetThisPhone: async () => {} }));
vi.mock("@/lib/push-client", () => ({ thisDevicesPushEndpoint: async () => "" }));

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
  // The approval list on Score entry holds its rows and its presses its own way: `the-approval-list-stands-still.test.tsx`.
  ["WithdrawnList", "{...moved}", 1],
  ["PairBuilder", "{...moved}", 1],
  ["CupTeams", "{...moved}", 1],
  ["HonoursBoard", "{...moved}", 1],
  ["ConfirmButton", "{...unread}", 1],
  ["ClearScores", "{...unread}", 1],
  ["PlayGroupKeeping", "{...unread}", 4],
  // The player's new look (2 Jan 2027): held there only, so each is spread behind the look's own word.
  ["GuestLinkControls", "{...(frame ? unread : undefined)}", 1],
  ["CertifiedCard", "{...frame?.hold}", 1],
  ["PlayerSignOut", "{...(frame ? unread : undefined)}", 1],
];

it.each(PLACES)("%s holds its presses by the one rule", (file, spreads, times) => {
  const src = readSource(`src/components/${file}.tsx`);
  // A card that is handed its screen's hold names the rule in its type.
  expect(src).toContain("useSecondTap");
  expect(src.split(spreads).length - 1).toBe(times);
});

/**
 * THE PLAYER'S NEW LOOK (2 Jan 2027; QA 85.4, 93.1, 93.4). Three presses of a player's own screens came to stand where another had just
 * been pressed. Each is held, or asks first, in the new look only: today's screens are as they were. On a real page, at 393 and 320:
 * `e2e/player-frame-second-taps.spec.ts`.
 */
describe("the player's new look: what comes to stand where a press was takes no tap from it", () => {
  it("Forget me on this phone: 250 ms after it asks the yes takes no tap, and Keep does; a second later the yes takes one", async () => {
    screen = await pressable(<GuestForget frame />);
    expect(tap(screen.button(/Forget me on this phone/)), "the asking press, which was always there").toBe(true);
    later(250);
    expect(tap(screen.button("Forget")), "the repeat of the tap that asked").toBe(false);
    expect(screen.button("Forget").props["aria-disabled"], "a browser test's click waits for this").toBe(true);
    expect(tap(screen.button("Keep")), "Keep is never held").toBe(true);
    tap(screen.button(/Forget me on this phone/));
    later(1_000);
    expect(screen.button("Forget").props["aria-disabled"]).toBeUndefined();
    expect(screen.button("Forget").props.onClickCapture, "read, it is a press again").toBeUndefined();
  });

  it("today's look is as it was: the yes is not held", async () => {
    screen = await pressable(<GuestForget />);
    tap(screen.button(/Forget me on this phone/));
    expect(screen.button("Forget").props["aria-disabled"]).toBeUndefined();
    expect(screen.button("Forget").props.onClickCapture).toBeUndefined();
  });

  /** A card's screen as `PlayCardStep` and `PlayerCard` hand their hold on: Certify leaves, and the certified card is drawn in its place. */
  function OwnCard({ frame, signed = false, onChange }: { frame: boolean; signed?: boolean; onChange: () => void }) {
    const [shut, setShut] = useState(signed);
    const signedNow = useSecondTap(String(shut));
    if (!shut) {
      return (
        <button type="button" onClick={() => setShut(true)}>
          Certify my card
        </button>
      );
    }
    return <CertifiedCard opens="minutes" flagged={false} lead={false} complete busy={false} onChange={onChange} frame={frame ? { hold: signedNow } : undefined} />;
  }

  it("Change my card: as it comes to stand where Certify was it takes no tap; a second later it opens the card", async () => {
    const opened = vi.fn();
    screen = await pressable(<OwnCard frame onChange={opened} />);
    tap(screen.button("Certify my card"));
    later(250);
    expect(tap(screen.button("Change my card")), "the repeat of the tap that certified").toBe(false);
    expect(opened).not.toHaveBeenCalled();
    later(750);
    expect(tap(screen.button("Change my card"))).toBe(true);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("a card that was certified when the page opened takes its tap at once, and so does today's look", async () => {
    const opened = vi.fn();
    screen = await pressable(<OwnCard frame signed onChange={opened} />);
    expect(tap(screen.button("Change my card"))).toBe(true);
    screen.close();
    screen = await pressable(<OwnCard frame={false} onChange={opened} />);
    tap(screen.button("Certify my card"));
    expect(tap(screen.button("Change my card")), "today's screen is as it was").toBe(true);
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it("Change my card stands 34 under the certified line in the new look, and 10 today", () => {
    const card = (frame: boolean) => renderToStaticMarkup(<CertifiedCard opens="approval" flagged={false} lead={false} complete busy={false} onChange={() => {}} frame={frame ? { hold: undefined } : undefined} />);
    expect(card(true)).toMatch(/<button[^>]*margin-top:34px[^>]*>Change my card/);
    expect(card(false)).toMatch(/<button[^>]*margin-top:10px[^>]*>Change my card/);
  });

  it("each card hands Change my card its own screen's hold, and Sign out on a round code's card, and on its match, asks first", () => {
    for (const [file, look] of [
      ["PlayCardStep", "props.frame"],
      ["PlayerCard", "frame"],
    ]) {
      const src = readSource(`src/components/${file}.tsx`);
      expect(src, file).toContain("const signedNow = useSecondTap(String(shut));");
      expect(src.split(`frame={${look} ? { hold: signedNow } : undefined}`).length - 1, file).toBe(1);
    }
    const code = readSource("src/components/PlayCardStep.tsx");
    // Today's Sign out is the other arm, and leaves at once: the new look's is the one question everywhere (`ConfirmButton`).
    expect(code).toMatch(/const signOut = props\.frame \? \(\s*<div[^>]*>\s*<ConfirmButton label="Sign out"[^>]*onConfirm=\{leave\} \/>/);
    expect(code).toMatch(/const leave = \(\) => startTransition\(async \(\) => \{ await leavePlay\(\);/);
    expect(code.split("{leave}").length - 1, "the new look's yes and today's Sign out are the one way out").toBe(2);
    const match = readSource("src/components/PlayMatchStep.tsx");
    expect(match).toMatch(/\{props\.frame \? \(\s*<ConfirmButton label="Sign out"[^>]*onConfirm=\{leave\} \/>/);
    expect(match).toMatch(/const leave = \(\) => startTransition\(async \(\) => \{ await leavePlay\(\);/);
    expect(match.split("{leave}").length - 1, "Enter another round code, the new look's yes and today's Sign out").toBe(3);
    // The two pages read the look where the layout does: on the server, from the address.
    const play = readSource("src/app/play/page.tsx");
    expect(play).toContain("const frame = playerFrameShown(`?stepper=${stepper}&build=${build}`);");
    expect(play).toMatch(/stage="card"\s+frame=\{frame\}/);
    expect(play).toMatch(/stage="score"\s+frame=\{frame\}/);
    const mine = readSource("src/app/(player)/me/card/page.tsx");
    expect(mine).toContain("const frame = playerFrameShown(`?stepper=${stepper}&build=${build}`);");
    expect(mine).toMatch(/await myCard\(\{[^}]*\bframe\b/);
    expect(mine).toMatch(/^async function myCard\(\{[^}]*\bframe\b[^}]*\}: \{[^}]*\bframe: boolean;/m);
    expect(mine).toMatch(/<PlayerCard\b[\s\S]*?\n\s+frame=\{frame\}/);
    expect(readSource("src/app/(player)/layout.tsx")).toContain("guest ? <GuestForget frame={frame} /> : <PlayerSignOut name={session.name} frame={frame} />");
  });
});

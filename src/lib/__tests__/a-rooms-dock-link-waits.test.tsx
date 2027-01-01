import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, pressable } from "./pressable";
import { Dock } from "@/components/room/Dock";
import { RoomCard, useRoom } from "@/components/room/RoomCard";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";

/**
 * A SECOND TAP ON A SAVE DOES NOT FOLLOW THE LINK THAT STANDS THERE NEXT (1 Jan 2027). `room-kit.test.tsx` holds the same rule for a
 * button; a mounted `next/link` asks for the browser's `self`, which a test has not, so here it is a bare anchor.
 */
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  drawn?.close();
  drawn = null;
  vi.useRealTimers();
});

function Opens() {
  const room = useRoom();
  return <button type="button" onClick={() => room.openRow("tees")}>Change Tees</button>;
}

it("a link goes nowhere for one second after it has taken a Save's place, and goes after it", async () => {
  drawn = await pressable(
    <RoomCard
      kicker="Set up"
      title="Event details"
      state={null}
      saves={{ tees: { label: "Save tees", dirty: false, onSave: (r) => r.saved("Tees saved for this event."), onCancel: () => {} } }}
      dock={<Dock line={null} press={{ label: "Go to Entries", href: "/registration" }} />}
    >
      <Opens />
    </RoomCard>,
  );
  const link = () => drawn!.find("the link", (n) => n.nodeName === "A");
  const stopped = () => {
    const stop = vi.fn();
    drawn!.fire(link(), "onClick", { preventDefault: stop });
    return stop.mock.calls.length;
  };
  expect(stopped(), "held as it was first drawn").toBe(0);
  drawn.press(drawn.button("Change Tees"));
  drawn.press(drawn.button("Save tees"));
  expect(link().props["aria-disabled"]).toBe(true);
  expect(stopped(), "the second tap of Save followed the link").toBe(1);
  act(() => void vi.advanceTimersByTime(NEW_ACT_MS));
  expect(stopped()).toBe(0);
  expect(link().props["aria-disabled"]).toBeUndefined();
});

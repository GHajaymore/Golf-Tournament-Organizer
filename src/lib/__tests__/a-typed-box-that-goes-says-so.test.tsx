import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));

import { useSaveQueue } from "@/components/useSaveQueue";
import { useTypedBoxes, type TypedBoxes } from "@/components/useTypedBoxes";
import { act, pressable } from "./pressable";

/**
 * A BOX THAT GOES WHILE SOMEBODY IS TYPING IN IT (19 Dec 2026).
 *
 * A screen can take a box off the page, or put it back, by drawing one part of itself: another section of a draw. The shared piece
 * (`useTypedBoxes`) belongs to the whole screen and is not drawn again then. So a box put back showed the stored figure beside "Not
 * saved", and a figure typed on a phone that leaves the keyboard in the box when a tab is pressed went without a word.
 *
 * The screen here is the smallest one with such a part. The real draw is in `a-knockout-result-put-back-is-sent.test.tsx`.
 */
let now: TypedBoxes<string>;
function Part({ stored }: { stored: string }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)}>
        Section
      </button>
      {open && <input aria-label="the box" ref={now.box("a")} onInput={now.typing("a")} defaultValue={stored} />}
    </>
  );
}
function Screen({ stored }: { stored: string }) {
  const queue = useSaveQueue();
  now = useTypedBoxes(new Map([["a", stored]]), { read: (el) => el.value, write: (value) => value, queue });
  return <Part stored={stored} />;
}

let screen: Awaited<ReturnType<typeof pressable>>;
const box = () => screen.find("the box", (n) => n.getAttribute("aria-label") === "the box");
const settled = () => act(() => new Promise<void>((r) => void setTimeout(r, 0)));
const section = async () => {
  screen.press(screen.button("Section"));
  await settled();
};

beforeEach(async () => {
  screen = await pressable(<Screen stored="10" />);
});
afterEach(() => screen.close());

describe("a box taken off the page by a part of the screen", () => {
  it("what was typed and never left is kept to be said, until it is answered", async () => {
    box().focus();
    box().value = "12";
    await section();
    expect([...now.notKept]).toEqual([["a", "12"]]);
    await act(async () => now.forget("a"));
    expect([...now.notKept]).toEqual([]);
  });

  it("CONTROL: a screen drawn again around a box that stays says nothing, and the letters stay", async () => {
    box().focus();
    box().value = "12";
    screen.show(<Screen stored="10" />);
    await settled();
    expect([[...now.notKept], box().value]).toEqual([[], "12"]);
  });

  it("CONTROL: a box nobody typed in says nothing", async () => {
    box().focus();
    await section();
    expect([...now.notKept]).toEqual([]);
  });

  it.each([
    { row: "the box goes and comes back", goes: true },
    { row: "CONTROL the box stays", goes: false },
  ])("typed and never left, and $row; another screen makes it 11: left, it is sent only where the typing is still in it", async ({ goes }) => {
    const typed = box();
    typed.focus();
    typed.value = "12";
    await act(async () => (typed.props.onInput as (e: unknown) => void)({ currentTarget: typed }));
    for (let press = 0; goes && press < 2; press++) await section();
    box().focus();
    screen.show(<Screen stored="11" />);
    await settled();
    let sent = false;
    await act(async () => void (sent = now.leave("a", box().value, async () => ({ ok: true }))));
    await settled();
    expect([sent, box().value], "a box nobody typed in was sent").toEqual(goes ? [false, "11"] : [true, "12"]);
  });

  it("put back, it shows what was typed and is not saved, not the stored figure beside the words", async () => {
    box().value = "12";
    await act(async () => void now.leave("a", "12", async () => ({ ok: false, error: "no" })));
    await settled();
    expect([now.notSaved("a"), box().value], "CONTROL").toEqual(["no", "12"]);
    await section();
    await section();
    expect([now.notSaved("a"), box().value]).toEqual(["no", "12"]);
  });
});

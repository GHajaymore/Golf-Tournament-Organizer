import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { pressable, type Pressable } from "./pressable";
import { usePickedBeforeLive } from "@/components/usePickedBeforeLive";

/** What somebody chose while the page's script was still on its way is taken up, and not put back to the first player (1 Jan 2027). */
const PLAYERS = ["zz-ada", "zz-ben", "zz-cal"];

function Picker() {
  const [id, setId] = useState(PLAYERS[0]);
  const list = usePickedBeforeLive(id, setId, (v) => PLAYERS.includes(v));
  return (
    <>
      <select ref={list} value={id} onChange={(e) => setId(e.target.value)}>
        {PLAYERS.map((p) => <option key={p} value={p}>{p}</option>)}
      </select>
      <p>{`The card of ${id}`}</p>
    </>
  );
}

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  drawn?.close();
  drawn = null;
});
const pick = (value: string) => (page: Pressable[]) => void (page.find((n) => n.nodeName === "SELECT")!.value = value);
const card = () => drawn!.find("the card", (n) => n.nodeName === "P").textContent;

describe("a dropdown chosen from before the page was live", () => {
  it("the player chosen early is the one whose card opens", async () => {
    drawn = await pressable(<Picker />, pick("zz-cal"));
    expect(card()).toBe("The card of zz-cal");
  });

  it("nothing chosen, or a value the page does not know: the page's own answer stands", async () => {
    drawn = await pressable(<Picker />, pick("zz-ada"));
    expect(card()).toBe("The card of zz-ada");
    drawn.close();
    drawn = await pressable(<Picker />, pick("somebody else"));
    expect(card()).toBe("The card of zz-ada");
  });

  it("it is asked once: a later choice is the dropdown's own", async () => {
    drawn = await pressable(<Picker />, pick("zz-cal"));
    drawn.fire(drawn.find("the dropdown", (n) => n.nodeName === "SELECT"), "onChange", { target: { value: "zz-ben" } });
    expect(card()).toBe("The card of zz-ben");
  });
});

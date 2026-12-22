import { afterEach, describe, expect, it, vi } from "vitest";
import { act, pressable } from "./pressable";
import { Dock } from "@/components/room/Dock";
import { RoomCard, type Room, type RowSave } from "@/components/room/RoomCard";
import { SetupRow, type SetupRowProps } from "@/components/room/SetupRow";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));

/**
 * WHAT THE CARD SAYS AFTER A SAVE IS BROUGHT INTO VIEW (QA, 20 Dec 2026). On the redesigned Rounds & formats the answer to Save ("The
 * draw is saved. The draw has changed …") was drawn at the top of the card while the person was lower down, at the line they had
 * saved, and they never saw it, at 320, 393 and 1280 (`who-goes-through-on-a-published-draw.spec.ts`, the `@redesign` walk). The card
 * now hands the words to the shared keeper, `bringIntoView`, which scrolls the least it can and stops below the bar at the top.
 *
 * Here: WHEN it is asked to, counted on the words' own element. Where they land on a real screen is the walk's question.
 *   a row's Save is answered, and the card shuts     brought into view
 *   the same words again, after another Save         brought into view again
 *   an answer lands while ANOTHER row is open        not moved: the person is at work in that row
 *   a line is fixed under the person                 brought into view, where the keyboard went
 */

const noop = () => {};
const row = (id: string, label: string, over: Partial<SetupRowProps> = {}) => {
  const props = { id, label, value: "White", mark: null, dflt: null, asks: false, question: `Which ${label.toLowerCase()}?`, editor: <input type="radio" readOnly checked={false} aria-label="Blue" />, onUseStandard: null, ...over };
  return <SetupRow {...(props as SetupRowProps)} />;
};
const save = (label: string, onSave: (r: Room) => void, over: Partial<RowSave> = {}): RowSave => ({ label, dirty: false, onSave, onCancel: noop, ...over });
/** The tees away from the club's standard: the line offers "Use the standard", which answers by the card's `say`. */
const AWAY = (back: (r: Room) => void): Partial<SetupRowProps> => ({ value: "Yellow", dflt: { value: "White", source: "your standard for this course" }, asks: true, onUseStandard: back, standardSays: "Your standard is White" });
const card = (saves: Record<string, RowSave>, teesLocked: string | null = null, tees: Partial<SetupRowProps> = {}) => (
  <RoomCard
    kicker="Set up · step 2 of 5"
    title="Rounds & formats"
    state={null}
    saves={saves}
    dock={<Dock line={{ lead: "Next:", says: "add your players." }} press={null} />}
    lockNotes={teesLocked ? [{ id: teesLocked, says: "Fixed when you published.", wayOut: null }] : []}
  >
    {row("tees", "Tees", { locked: teesLocked, ...tees })}
    {row("draw", "Draw")}
  </RoomCard>
);

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  drawn?.close();
  drawn = null;
});

/** The card's words, with a count of the times they were brought into view. */
function watched() {
  const status = drawn!.find("what the card says", (n) => n.getAttribute("role") === "status");
  const seen = { times: 0 };
  status.scrollIntoView = () => {
    seen.times += 1;
  };
  return { status, seen };
}

describe("the answer to a Save is brought into view", () => {
  const SAID = "The draw is saved.";
  const answered = (r: Room) => r.saved(SAID);

  it("a row's Save is answered: the words are brought into view, and the keyboard is back on that row's Change", async () => {
    drawn = await pressable(card({ tees: save("Save tees", noop), draw: save("Save the draw", answered) }));
    const { status, seen } = watched();
    drawn.press(drawn.button("Change Draw"));
    expect(seen.times, "brought into view before anything was said").toBe(0);
    drawn.press(drawn.button("Save the draw"));
    expect(status.textContent).toContain(SAID);
    expect(seen.times, "the answer was left where it fell, off the screen").toBe(1);
    expect(drawn.box.ownerDocument.activeElement).toBe(drawn.button("Change Draw"));
  });

  it("the same words said again, after another Save, are brought into view again", async () => {
    drawn = await pressable(card({ tees: save("Save tees", noop), draw: save("Save the draw", answered) }));
    const { seen } = watched();
    drawn.press(drawn.button("Change Draw"));
    drawn.press(drawn.button("Save the draw"));
    drawn.press(drawn.button("Change Draw"));
    drawn.press(drawn.button("Save the draw"));
    expect(seen.times, "the second answer, the same words, stayed where it fell").toBe(2);
  });

  it("'Use the standard' pressed twice says the same words twice, and each time they are brought into view", async () => {
    const back = (r: Room) => r.saved("Tees saved for this event.");
    drawn = await pressable(card({ tees: save("Save tees", noop), draw: save("Save the draw", answered) }, null, AWAY(back)));
    const { status, seen } = watched();
    drawn.press(drawn.button("Use the standard for Tees"));
    expect(status.textContent).toContain("Tees saved for this event.");
    expect(seen.times).toBe(1);
    drawn.press(drawn.button("Use the standard for Tees"));
    expect(seen.times, "the same words, said again, were left where they fell").toBe(2);
  });

  it("an answer that lands while another row is open does not move the page under the person", async () => {
    let answer = noop;
    const later = (r: Room) => {
      answer = () => r.saved(SAID);
    };
    drawn = await pressable(card({ tees: save("Save tees", noop, { dirty: true }), draw: save("Save the draw", later) }));
    const { status, seen } = watched();
    drawn.press(drawn.button("Change Draw"));
    drawn.press(drawn.button("Save the draw"));
    drawn.press(drawn.button("Change Tees"));
    act(() => answer());
    expect(status.textContent, "the answer is still said").toContain(SAID);
    expect(seen.times, "the page was moved away from the open row").toBe(0);
  });

  it("a line fixed under the person: what is said is brought into view, where the keyboard went", async () => {
    drawn = await pressable(card({ tees: save("Save tees", noop), draw: save("Save the draw", answered) }));
    const { status, seen } = watched();
    drawn.press(drawn.button("Change Tees"));
    drawn.show(card({ tees: save("Save tees", noop), draw: save("Save the draw", answered) }, "published"));
    expect(status.textContent).toContain("That line was fixed while you had it open.");
    expect(drawn.box.ownerDocument.activeElement).toBe(status);
    expect(seen.times).toBe(1);
  });

  it("control: drawn and never pressed, nothing is brought into view", async () => {
    drawn = await pressable(card({ tees: save("Save tees", noop), draw: save("Save the draw", answered) }));
    const { seen } = watched();
    drawn.press(drawn.button("Change Tees"));
    drawn.press(drawn.button("Cancel"));
    expect(seen.times).toBe(0);
  });
});

import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EventWhen } from "@/components/event/EventWhen";

/** S9, on the screen: the question sits beside the days' boxes, only for a day just picked, and nothing about the Save changes. */
const draw = (startOn: string, endOn: string, kept = { start: "2026-12-20", end: "2026-12-21" }) =>
  renderToStaticMarkup(
    <EventWhen
      playKind="tournament"
      label="Dec 20 - 21, 2026"
      startOn={startOn}
      endOn={endOn}
      tentative={false}
      dirty={false}
      saving={false}
      onStart={() => {}}
      onEnd={() => {}}
      onTentative={() => {}}
      onSaveDates={null}
      today="2026-12-12"
      kept={kept}
      stays=""
    />,
  );

describe("the days' boxes ask for the year", () => {
  it("a first day a year back is asked about, with the words", () => {
    const html = draw("2025-12-20", "2025-12-21");
    expect(html).toContain("Is that the year you meant?");
    expect(html).toContain("First and last day:");
  });

  it("only the box that is far back is named", () => {
    expect(draw("2025-12-20", "2026-12-21")).toContain("First day: Is that the year you meant?");
    expect(draw("2026-12-20", "2025-12-21")).toContain("Last day: Is that the year you meant?");
  });

  it("CONTROL: days this year, or already held, are not asked about", () => {
    expect(draw("2026-12-20", "2026-12-21")).not.toContain("year you meant");
    expect(draw("2025-12-20", "2025-12-21", { start: "2025-12-20", end: "2025-12-21" })).not.toContain("year you meant");
  });

  it("is not an alert: nothing about it refuses", () => {
    expect(draw("2025-12-20", "2025-12-21")).not.toContain('role="alert"');
  });
});

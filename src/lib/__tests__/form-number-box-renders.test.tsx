import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import { NumberProblem, useFormNumber } from "@/components/FormNumber";
import { FORM_NUMBER_BOXES } from "@/lib/figure-on-leave";

/**
 * THE FORM BOX AS IT IS DRAWN (follow-up to #1544): a number box showing the screen's figure, with what it
 * takes as its bounds, and its words drawn only when there are some. The typing itself is
 * `form-number-boxes.test.ts` (no DOM here) and the browser tests that clear and retype a box.
 */
function Interval({ figure }: { figure: number }) {
  const box = useFormNumber(FORM_NUMBER_BOXES.teeInterval.rule, FORM_NUMBER_BOXES.teeInterval.what);
  return (
    <>
      <input id="tee-sheet-interval" {...box.input(figure, () => {})} />
      <NumberProblem id="p" words={box.problem} />
    </>
  );
}

describe("the form box", () => {
  it("shows the screen's figure in a number box with the box's bounds, and no words before anything is typed", () => {
    const html = renderToString(<Interval figure={10} />);
    expect(html).toContain('type="number"');
    expect(html).toContain('min="1"');
    expect(html).toContain('max="30"');
    expect(html).toContain('value="10"');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain("aria-invalid");
  });

  it("its words are said as every refusal on these screens is", () => {
    const html = renderToString(<NumberProblem id="tee-interval-problem" words="The interval is empty. Type a whole number from 1 to 30." />);
    expect(html).toMatch(/<p[^>]*id="tee-interval-problem"[^>]*class="form-error"[^>]*role="alert"/);
    expect(html).toContain("The interval is empty.");
  });
});

import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ScoreCell } from "@/components/ScorecardTable";

/**
 * A SCORE'S MARK IS HEARD, NOT ONLY SEEN. The read-only cell is a `role="img"`;
 * its name used to be "who, hole N, par P" — no score, no word, no strokes.
 */
function read(props: Partial<Parameters<typeof ScoreCell>[0]>): string {
  return renderToStaticMarkup(
    <table>
      <tbody>
        <tr>
          <ScoreCell hole={6} value={3} par={4} who="Zz Player" {...props} />
        </tr>
      </tbody>
    </table>,
  );
}

function nameOf(html: string): string {
  const m = /<span class="sc-score[^"]*" role="img" aria-label="([^"]*)"/.exec(html);
  expect(m, "the read-only cell has no accessible name").not.toBeNull();
  return m![1];
}

describe("a read-only score cell has words", () => {
  it("names the value, the word and the shots received", () => {
    const name = nameOf(read({ shots: 1 }));
    expect(name).toBe("Zz Player, hole 7, par 4: 3, birdie, receives 1 shot");
  });

  it("names the net where one is shown, and shots given back", () => {
    expect(nameOf(read({ value: 5, shots: 2, net: 3 }))).toBe("Zz Player, hole 7, par 4: 5, bogey, receives 2 shots, net 3");
    expect(nameOf(read({ value: 4, shots: -1 }))).toBe("Zz Player, hole 7, par 4: 4, par, gives back 1 shot");
  });

  it("an empty hole keeps its plain name", () => {
    expect(nameOf(read({ value: null }))).toBe("Zz Player, hole 7, par 4");
  });

  it("a box being typed into says its shots through aria-describedby", () => {
    const html = read({ shots: 1, onSet: () => {} });
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toMatch(new RegExp(`<span id="${id}" class="sr-only">receives 1 shot</span>`));
  });
});

import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RuledCard } from "@/components/card/RuledCard";
import { ClubBand } from "@/components/card/ClubBand";
import { CardFacts } from "@/components/card/CardFacts";
import { CardTotals } from "@/components/card/CardTotals";
import { ScoreFigure } from "@/components/card/ScoreFigure";
import { StrokeDots } from "@/components/card/StrokeDots";
import { MarkKey } from "@/components/card/MarkKey";
import { CardScroller } from "@/components/card/CardScroller";

/**
 * The card's building blocks, drawn once each with invented data. They wire into
 * no page yet (C1 does), so this is the only place anything renders them.
 */

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("ScoreFigure has words, and takes its mark from the one rule", () => {
  it("names who, hole, par, the score, its word, the shots and the net", () => {
    const out = html(<ScoreFigure who="Zz Player" hole={7} par={4} strokes={3} shots={1} net={2} />);
    expect(out).toContain('aria-label="Zz Player, hole 7, par 4: 3, birdie, receives 1 shot, net 2"');
    expect(out).toContain('role="img"');
    // A birdie is the ring.
    expect(out).toContain("c-n bi");
  });

  it("draws every mark from scoreKind: eagle, bogey, double and worse", () => {
    expect(html(<ScoreFigure hole={1} par={4} strokes={2} />)).toContain("c-n ea");
    expect(html(<ScoreFigure hole={1} par={4} strokes={5} />)).toContain("c-n bo");
    expect(html(<ScoreFigure hole={1} par={4} strokes={6} />)).toContain("c-n db");
    expect(html(<ScoreFigure hole={1} par={4} strokes={8} />)).toContain("c-n db");
    const par = html(<ScoreFigure hole={1} par={4} strokes={4} />);
    expect(par).not.toMatch(/c-n (bi|ea|bo|db)/);
    expect(par).toContain("4, par");
  });

  it("an ace is an ace, and shots given back are said", () => {
    expect(html(<ScoreFigure hole={3} par={3} strokes={1} />)).toContain("1, ace");
    expect(html(<ScoreFigure hole={3} par={4} strokes={4} shots={-1} />)).toContain("gives back 1 shot");
  });

  it("an empty hole keeps its plain name and draws a dash", () => {
    const out = html(<ScoreFigure who="Zz Player" hole={7} par={4} strokes={null} />);
    expect(out).toContain('aria-label="Zz Player, hole 7, par 4"');
    expect(out).toContain("–");
    expect(out).not.toMatch(/c-n (bi|ea|bo|db)/);
  });

  it("has no mark when there is no par to measure against", () => {
    expect(html(<ScoreFigure hole={1} par={null} strokes={3} />)).not.toMatch(/c-n (bi|ea|bo|db)/);
  });

  it("stroke dots are hidden from a screen reader, since the name already says the shots", () => {
    const out = html(<ScoreFigure hole={7} par={4} strokes={4} shots={2} />);
    expect(out).toContain('class="c-dots" aria-hidden="true"');
    expect((out.match(/<i><\/i>/g) ?? []).length).toBe(2);
    expect(html(<StrokeDots shots={0} />)).toBe("");
    expect(html(<StrokeDots shots={-1} />)).toContain("+");
  });
});

describe("CardScroller is a named, focusable region", () => {
  it("says what it is and that it scrolls sideways", () => {
    const out = html(
      <CardScroller>
        <table />
      </CardScroller>,
    );
    expect(out).toContain('role="region"');
    expect(out).toContain('aria-label="Scorecard, holes 1 to 18, scrolls sideways"');
    expect(out).toContain('tabindex="0"');
  });

  it("takes a different name for a different card", () => {
    expect(html(<CardScroller label="Zz Player, out and in, scrolls sideways"><i /></CardScroller>)).toContain(
      'aria-label="Zz Player, out and in, scrolls sideways"',
    );
  });
});

describe("the other blocks draw what they are handed and compute nothing", () => {
  it("RuledCard is a card; ClubBand holds the club line, an italic title and a right slot", () => {
    const out = html(
      <RuledCard>
        <ClubBand club="Zz Hollow Pines GC" title="Zz December Medal" right={<span>White</span>} />
      </RuledCard>,
    );
    expect(out).toContain('class="c-card"');
    expect(out).toContain("Zz Hollow Pines GC");
    expect(out).toMatch(/<h1 class="c-title">Zz December Medal<\/h1>/);
    expect(html(<ClubBand club="x" title="y" level={2} />)).toContain("<h2");
  });

  it("CardFacts holds the label and figure cells it is handed, in a definition list", () => {
    const out = html(
      <CardFacts
        facts={[
          { label: "Date", value: "Sat 12" },
          { label: "Par", value: "72" },
        ]}
      />,
    );
    expect(out).toContain("<dt");
    expect(out).toContain("Sat 12");
    expect(out).toContain("Par");
  });

  it("CardTotals lights the Now cell, names each group, and hides the ticks", () => {
    const out = html(
      <CardTotals
        groups={[
          {
            key: "setup",
            label: "Set up",
            figure: 3,
            of: 5,
            now: true,
            name: "Set up: 3 of 5 done. Now: Tee times and draw",
            ticks: [
              { required: true, state: "done" },
              { required: true, state: "now" },
              { required: false, state: "unused" },
            ],
          },
          { key: "play", label: "Play", figure: 0, of: 1, name: "Play: 0 of 1 done" },
          { key: "finish", label: "Finish", figure: 0, of: 2, name: "Finish: 0 of 2 done" },
        ]}
      />,
    );
    expect(out).toContain("c-tot");
    expect(out).toContain('aria-current="step"');
    expect(out).toContain('aria-label="Set up: 3 of 5 done. Now: Tee times and draw"');
    expect(out).toContain('class="c-ticks" aria-hidden="true"');
    expect(out).toContain("now");
    // Exactly one cell is lit.
    expect((out.match(/aria-current="step"/g) ?? []).length).toBe(1);
  });

  it("MarkKey is visible for the eye and hidden from the reader, because each cell speaks", () => {
    const out = html(<MarkKey />);
    expect(out).toContain('aria-hidden="true"');
    for (const w of ["Birdie", "Eagle", "Bogey", "Double bogey"]) expect(out).toContain(w);
    expect(out).toContain("c-n bi");
    expect(out).toContain("c-n ea");
    expect(out).toContain("c-n bo");
    expect(out).toContain("c-n db");
  });
});

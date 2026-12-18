import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";
import { datesStayBehindWords } from "@/lib/domain/dates-stay-behind";
import { EventWhen } from "@/components/event/EventWhen";

/**
 * F-1769-4 (QA gate on #1769, 12 Dec 2026): the entry deadline and a knockout's "play by" dates stay where they are when the
 * event's days move. The screen says so beside the days, and moves nothing. Invented dates; no browser.
 */
describe("moving the days names what stays behind", () => {
  it("names the entry deadline, the knockout's dates, or both, in the club's own notation; nothing when there is nothing", () => {
    const both = datesStayBehindWords({ regDeadline: "2026-11-03", hasKnockout: true, locale: "en-US" });
    expect(both).toContain("entries still close on");
    expect(both).toContain("play-by dates stay as they are");
    expect(both).toContain("Entries and Rounds & formats");
    const gb = datesStayBehindWords({ regDeadline: "2026-11-03", hasKnockout: false, locale: "en-GB" });
    expect(gb).toContain("3 Nov");
    expect(gb).not.toContain("play-by");
    expect(datesStayBehindWords({ regDeadline: "", hasKnockout: true, locale: "en-US" })).toContain("play-by");
    // CONTROL: nothing to name, nothing said.
    expect(datesStayBehindWords({ regDeadline: "  ", hasKnockout: false, locale: "en-US" })).toBe("");
  });

  const draw = (startOn: string, stays: string) =>
    renderToStaticMarkup(
      <EventWhen
        playKind="tournament"
        label=""
        startOn={startOn}
        endOn="2099-06-13"
        tentative={false}
        dirty={false}
        saving={false}
        onStart={() => {}}
        onEnd={() => {}}
        onTentative={() => {}}
        onSaveDates={null}
        today="2099-01-01"
        kept={{ start: "2099-06-12", end: "2099-06-13" }}
        stays={stays}
      />,
    );

  it("is drawn beside the days only once they are changed", () => {
    const words = "Moving the days does not move the other dates: entries still close on Nov 3, 2026.";
    expect(draw("2099-07-12", words)).toContain(words);
    // CONTROL: days as stored, nothing to warn about.
    expect(draw("2099-06-12", words)).not.toContain("data-dates-stay-behind");
    expect(draw("2099-07-12", "")).not.toContain("data-dates-stay-behind");
  });

  it("both screens hand it their own deadline and the knockout, from the page that knows them", () => {
    expect(readSource("src/components/event/EventDetails.tsx")).toMatch(/datesStayBehindWords\(\{ regDeadline: p\.regDeadline, hasKnockout: p\.hasKnockout, locale: p\.locale \}\)/);
    expect(readSource("src/components/EventSetupClient.tsx")).toMatch(/datesStayBehindWords\(\{ regDeadline: initial\.regDeadline, hasKnockout, locale \}\)/);
    const page = readSource("src/app/(app)/event/page.tsx");
    expect(page.match(/hasKnockout=\{state\.stages\.some\(\(s\) => isKnockoutRound\(s\.type\)\)\}/g)?.length).toBe(2);
    // It names; it never moves (the brief): nothing in the module writes a date.
    expect(readSource("src/lib/domain/dates-stay-behind.ts")).not.toMatch(/prisma|regDeadline\s*=|knockoutPlayBy/);
  });
});

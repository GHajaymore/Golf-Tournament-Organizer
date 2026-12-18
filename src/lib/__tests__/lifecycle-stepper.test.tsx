import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LifecycleStepper } from "@/components/LifecycleStepper";
import { trackOfFacts } from "@/lib/domain/__tests__/track-fixtures";
import type { EventNextFacts } from "@/lib/domain/event-next";
import { type TournamentFacts } from "@/lib/domain/tournament-status";
import { facts, launched, round } from "@/lib/domain/__tests__/tournament-facts-fixtures";
import { DARK_GROUND, SUNLIGHT_RATIO, themeVarsFor } from "@/lib/themes";
import { readSource } from "./source";
import { SCHEMES, declarationsOf, markContrast, themeOf } from "./token-contrast";

/**
 * THE EVENT'S TRACK, DRAWN (B03; navigation slice S2).
 *
 *   a list        the stops are an ordered list, the Now `aria-current="step"`, and the whole stepper carries ONE aria-label
 *   three groups  Set up, Play, Finish, the count over the Now's group with both figures
 *   one press     on the event home the status card holds it; in a room the strip carries it; in the room where the job is
 *                 done nothing (the press itself is `NowPress`, held by `launch-is-mounted-once`)
 *   folded        ONE line everywhere but the event home (Tournament details included)
 *   not links     a Not used or Locked stop, and the stop whose room this is, invite nothing
 *   legible       words reach 7:1 on the dark ground and 4.5:1 on the light, muted words 13px or more, targets 44px (the strip
 *                 and the press 48px), read out of the stylesheet itself
 *
 * Every name is invented.
 */

const medal = (o: Partial<TournamentFacts> = {}) =>
  facts({ startOn: "2026-11-28", endOn: "2026-11-29", confirmed: 24, groups: 0, rounds: [round({ id: "r1", position: 0 }), round({ id: "r2", position: 1 })], ...o });
const BOARD: EventNextFacts["board"] = { roundId: "r1", round: "Round 1", day: "2026-11-28", closed: false, unit: "cards", started: 20, certified: 18, total: 24 };
const playing = () => trackOfFacts(launched(medal({ rounds: [round({ id: "r1", position: 0, hasResult: true }), round({ id: "r2", position: 1 })] })), { board: BOARD }, "2026-11-28");
const readyToPublish = () => trackOfFacts(medal());
const upcoming = () => trackOfFacts(launched(medal()), {}, "2026-11-20");

const draw = (track: ReturnType<typeof trackOfFacts>, here: string) => renderToStaticMarkup(<LifecycleStepper track={track} here={here} />);
const count = (s: string, needle: RegExp) => (s.match(needle) ?? []).length;

describe("the stepper, drawn", () => {
  it("open on the event home: one list, one Now, one aria-label, three groups and the count", () => {
    const track = playing()!;
    const html = draw(track, "/dashboard");
    expect(count(html, /aria-current="step"/g)).toBe(1);
    expect(count(html, /aria-label=/g), "one aria-label in total").toBe(1);
    expect(html).toMatch(/<ol class="ls-track">/);
    for (const g of ["Set up", "Play", "Finish"]) expect(html).toContain(`>${g}<`);
    expect(html).toContain(track.countWords);
    expect(html).toContain("Round 1 · 18 of 24 cards in");
    // The status card below holds the button on the home: the stepper draws none of its own.
    expect(html).not.toMatch(/<button/);
    expect(html).not.toContain("btn-primary");
    // Every state is said in words.
    for (const w of ["Done", "Now", "To do"]) expect(html).toContain(`>${w}<`);
  });

  it("an optional stop is said Optional, and the count says both figures", () => {
    const html = draw(readyToPublish(), "/dashboard");
    expect(html).toContain(">Optional<");
    expect(html).toMatch(/· \d+ optional/);
  });

  it("in a room the strip carries the job as a link; in the room where the job is done it carries nothing", () => {
    const there = draw(playing(), "/registration");
    expect(there).toMatch(/class="ls ls-folded"/);
    expect(there).toMatch(/<a [^>]*href="\/entry"[^>]*class="ls-link ls-strip-press"|<a [^>]*class="ls-link ls-strip-press"[^>]*href="\/entry"/);
    expect(there).not.toMatch(/btn-primary/);
    expect(there).not.toMatch(/<ol/);
    const here = draw(playing(), "/entry");
    expect(here).toContain("Round 1 · 18 of 24 cards in");
    expect(here).not.toContain("data-now-press");
  });

  it("folded to ONE line everywhere but the event home, Tournament details included", () => {
    for (const p of ["/event", "/stages", "/entry", "/foursomes"]) {
      expect(draw(playing(), p), p).toMatch(/class="ls ls-folded"/);
      expect(draw(readyToPublish(), p), p).toMatch(/class="ls ls-folded"/);
    }
    expect(draw(playing(), "/dashboard")).not.toMatch(/ls-folded/);
  });

  it("Upcoming says Upcoming, never Live, and offers no Suspend", () => {
    const html = draw(upcoming(), "/stages");
    expect(html).toContain("Upcoming");
    expect(html).not.toMatch(/Live/);
    expect(html).not.toMatch(/Suspend/);
  });

  it("the stop whose room this is, and a Not used or Locked stop, are not links", () => {
    const html = draw(playing(), "/dashboard");
    // Publish and Make results final are done on the home itself: never a link to the page they are drawn on.
    const stop = (label: string) => new RegExp(`<(a|span) [^>]*class="ls-stop-link"[^>]*>(?:(?!</li>)[\\s\\S])*?${label}`).exec(html);
    expect(stop("Make results final")?.[1]).toBe("span");
    expect(stop("Round 1")?.[1]).toBe("a");
  });

  it("drawn for every event with no preview asked: every link is plain (the building preview is the address's, a-press-in-the-build-preview-stays-in-it)", () => {
    const html = draw(playing(), "/dashboard");
    const hrefs = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(3);
    for (const h of hrefs) expect(h).not.toContain("stepper=");
  });

  it("draws nothing for a casual round", () => {
    expect(draw(null, "/dashboard")).toBe("");
  });
});

/* ------------------------------------------------------------ legible outdoors */

const SHEET = readSource("src", "components", "lifecycle-stepper.css");
const CSS = readSource("src", "app", "design-system.css") + "\n" + SHEET;

/** The stepper's words on fills, as the sheet declares them. */
const MARKS = [
  ".ls-now-kick",
  ".ls-lock",
  ".ls-phase-title",
  ".ls-stop-word",
  ".ls-chip",
  '.ls-chip[data-state="now"]',
  '.ls-chip[data-state="held"]',
  ".ls-link",
  ".ls-every summary",
  ".ls-row-label",
  ".ls-row-word",
  ".ls-row-reason",
];

describe("the stepper reads outdoors, on every theme", () => {
  for (const s of SCHEMES) {
    const vars = themeVarsFor(themeOf(s.pair, s.ground), s.ground);
    it(`${s.pair} on the ${s.ground.key} ground: every word reaches ${s.floor}:1`, () => {
      const low = MARKS.map((m) => ({ m, ...markContrast(CSS, m, vars) }))
        .filter((x) => x.ratio < s.floor)
        .map((x) => `${x.m}: ${x.ratio.toFixed(2)}:1 on ${x.on}`);
      expect(low, low.join("\n")).toEqual([]);
    });
  }

  it("colours only from the club's tokens", () => {
    const raw = [...SHEET.matchAll(/(?:^|[;{\s])(color|background|border(?:-[a-z]+)?|box-shadow)\s*:\s*([^;}]+)/g)]
      .map((m) => m[2])
      .filter((v) => /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(v));
    expect(raw).toEqual([]);
  });

  it("muted words are 13px or more, and every target is 44px tall", () => {
    const small = [...SHEET.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1])).filter((px) => px < 13);
    expect(small).toEqual([]);
    for (const target of [".ls-stop-link", ".ls-link"]) expect(declarationsOf(SHEET, target)["min-height"], target).toBe("44px");
    // The strip and the Now press are the run-day targets: 48px (the navigation design).
    for (const target of [".ls-strip-press", ".ls-now-press", ".ls-every summary", ".ls.ls-folded"]) expect(declarationsOf(SHEET, target)["min-height"], target).toBe("48px");
  });

  it("WA-28: the folded strip is one line of 48px at most, on a phone too (two at most up to 430, never hiding the phase)", () => {
    // Past 430 one row of 48px. Up to it a chip and a press that cannot share a row take two, 96px at most, rather than hide the
    // only phase on screen (R2 of the review of #1728) or cut the press's words (S4: "Publish Round 2's tee times" beside
    // "Between rounds" is wider than a 393 phone): `the-folded-strip-fits-at-320.test.ts` names the only strips that do.
    const base = SHEET.slice(SHEET.indexOf(".ls.ls-folded {"), SHEET.indexOf("}", SHEET.indexOf(".ls.ls-folded {")));
    expect(base).toMatch(/max-height:\s*48px/);
    const folded = declarationsOf(SHEET, ".ls.ls-folded");
    expect(folded["max-height"]).toBe("96px");
    expect(SHEET).toMatch(/@media \(max-width: 430px\) \{\s*\.ls\.ls-folded \{/);
    expect(folded["flex-direction"]).toBe("row");
    expect(declarationsOf(SHEET, ".ls-line")["text-overflow"]).toBe("ellipsis");
    // The event bar is one line beside it while the stepper is drawn, so the shell above a heading stays within a sixth.
    expect(SHEET).toMatch(/\[data-stepper\] \.event-context-bar \.ecb-meta \{\s*display: none/);
  });

  it("from 768 to 1024 (and on a phone) it is the bar, not the track", () => {
    // The stepper's own width decides; at 1024 with the sidebar beside it, it is well under 860.
    expect(SHEET).toMatch(/@container \(max-width: 859px\)/);
    expect(declarationsOf(SHEET, ".ls")["container-type"]).toBe("inline-size");
  });

  it("CONTROL: a weak word is caught", () => {
    const vars = themeVarsFor(themeOf("desert", DARK_GROUND), DARK_GROUND);
    expect(markContrast(`.x { background: var(--color-accent-500); color: var(--color-accent-300); }`, ".x", vars).ratio).toBeLessThan(SUNLIGHT_RATIO);
  });
});

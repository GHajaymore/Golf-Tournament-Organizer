import { describe, it, expect } from "vitest";
import { GUIDE_STEPS } from "../guide-steps";
import { NAV, screenName } from "../nav";
import { DAY_PARTS } from "../guide-day-parts";

/**
 * THE GUIDE'S "WHERE" LINES NAME REAL ROOMS (help audit fix 15, 8 Dec 2026). Each line is a path of places joined by an arrow.
 * Every place on it must be a room or a group of the navigation, or one of the few named things that are not (a card on a
 * screen, a button). A renamed room used to leave the guide pointing at nothing, silently; the 7 Dec launch-word fault was
 * the same kind of drift in a button's word.
 */

/** Places a path may name that are not in the navigation: sections of a screen, and the club's own pages. */
const NOT_NAV = new Set([
  "Club",
  "Set up with a few questions",
  "Copy last event",
  "What's next",
  "The round in play",
  "the Players & scoring card",
  "Players & scoring card",
]);

const rooms = new Set<string>([
  ...NAV.flatMap((s) => [s.label, ...s.items.map((i) => i.label)]),
  ...NAV.flatMap((s) => s.items.map((i) => screenName(i.href))),
]);

/** One place of a path, without the aside after it: "(the same screen…)", "— money setup…", ", once launched". */
const placeOf = (seg: string) =>
  seg
    .replace(/\s*\(.*$/, "")
    .replace(/\s+—.*$/, "")
    .replace(/,\s.*$/, "")
    .replace(/\s*\{[A-Za-z]+\}\s*settings$/, " settings")
    .trim();

const wheres = [...GUIDE_STEPS, ...DAY_PARTS].flatMap((s) =>
  s.blocks.filter((b): b is { kind: "where"; text: string } => b.kind === "where").map((b) => b.text),
);

describe("every 'where' line in the guide names rooms the app has", () => {
  it("has lines to check", () => {
    expect(wheres.length).toBeGreaterThan(10);
  });

  it("every place on every path is a room, a menu group or a named screen part", () => {
    const unknown: string[] = [];
    for (const w of wheres) {
      for (const seg of w.split("→")) {
        const place = placeOf(seg);
        if (!place || NOT_NAV.has(place) || rooms.has(place)) continue;
        // The guide writes a club's own page by its heading ("Club settings") and a bracketed alternative.
        if (/^Club settings|^Print kit/.test(place)) continue;
        unknown.push(`${w}  ->  "${place}"`);
      }
    }
    expect(unknown).toEqual([]);
  });

  it("CONTROL: a room that does not exist is caught", () => {
    expect(rooms.has("Prizes & side games")).toBe(true);
    // The room's name until 10 Dec 2026 is not a room any more: a where line still saying it would be caught.
    expect(rooms.has("Prizes & payouts")).toBe(false);
    expect(rooms.has("Prizes and side games room")).toBe(false);
  });
});

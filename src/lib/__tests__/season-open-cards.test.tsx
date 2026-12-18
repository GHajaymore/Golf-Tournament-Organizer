import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ClubEventsList } from "@/components/ClubEventsList";
import type { ClubEventRow } from "@/lib/services/club-events";

/**
 * THE EVENTS SCREEN DRAWS NEXT SEASON'S ENTER BUTTON, NOT A LINE WITH IT INSIDE (the Golf Product Lead, 18 Dec 2026).
 *
 * Which cards, and in what order, is worked through in `season-sections.test.ts`. This is what the screen says: the card
 * whole and outside every closed line, the headings, and the words on the lines.
 */

const row = (name: string, startOn: string, over: Partial<ClubEventRow> = {}): ClubEventRow => ({
  eventId: `zz-${name}`,
  name: `zz-season ${name}`,
  dates: "",
  startOn,
  playKind: "tournament",
  datesTentative: false,
  venue: "zz-season Course",
  seriesName: "",
  eventStatus: "draft",
  step: null,
  statusLabel: "",
  statusDetail: "",
  entryDates: "",
  canEnter: false,
  entered: false,
  waiting: false,
  awaiting: false,
  registrationHref: "",
  organizer: "organizer",
  canWithdraw: false,
  canView: false,
  viewLabel: "Leaderboard",
  band: "closed",
  bandLabel: "Entries closed",
  when: "upcoming",
  openCard: null,
  cutOut: false,
  windowNote: "",
  yourStatus: "",
  progress: null,
  placesNote: "",
  waitlistOnly: false,
  ...over,
});
const openRow = (name: string, startOn: string) =>
  row(name, startOn, { canEnter: true, band: "open", bandLabel: "Open for entries", placesNote: "18 of 32 places left", registrationHref: "/register/zz" });
const done = (name: string, startOn: string) => row(name, startOn, { band: "finished", bandLabel: "Finished", when: "finished", eventStatus: "completed" });

const action = async () => {};
const draw = (events: ClubEventRow[], today = "2026-12-28") => renderToStaticMarkup(<ClubEventsList events={events} openAction={action} today={today} />);
/** The screen before any line is opened: every closed line's inside taken out, its own words kept. */
const closed = (html: string) => html.replace(/<details[^>]*>(<summary[\s\S]*?<\/summary>)[\s\S]*?<\/details>/g, "$1");
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const headings = (html: string) => [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => words(m[1]));
const lines = (html: string) => [...html.matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>/g)].map((m) => words(m[1]));

describe("the Events screen in late December", () => {
  const coming = [openRow("January Medal", "2027-01-16"), ...Array.from({ length: 17 }, (_, i) => row(`Later ${i + 1}`, "2027-06-05"))];
  const html = draw([...coming, done("Autumn Cup", "2026-09-19"), done("Old Cup", "2025-09-20"), done("Older Cup", "2025-05-10")]);

  it("shows the January card whole: its name, the places left and Enter, outside every closed line", () => {
    const seen = closed(html);
    expect(seen).toContain("zz-season January Medal");
    expect(seen).toContain("18 of 32 places left");
    expect(seen).toContain("Enter this tournament");
    // CONTROL: what is behind a line is in the page and not in what is seen.
    expect(html).toContain("zz-season Later 17");
    expect(seen).not.toContain("zz-season Later");
    expect(html).toContain("zz-season Old Cup");
    expect(seen).not.toContain("zz-season Old Cup");
  });

  it("heads each season it draws, and says how many are behind each line", () => {
    expect(headings(html)).toEqual(["2027", "2026 · this season"]);
    expect(lines(html)).toEqual(["17 more in 2027", "2025 · 2 tournaments"]);
    // No line starts open.
    expect(html).not.toMatch(/<details[^>]*\sopen/);
  });

  it("says the same of tournaments with no dates yet", () => {
    const undated = draw([openRow("Trial", ""), row("Tbc 1", ""), row("Tbc 2", ""), row("Tbc 3", ""), done("Autumn Cup", "2026-09-19")]);
    expect(closed(undated)).toContain("Enter this tournament");
    expect(headings(undated)).toEqual(["No dates yet", "2026 · this season"]);
    expect(lines(undated)).toEqual(["3 more with no dates yet"]);
    const none = draw([row("Tbc 1", ""), done("Autumn Cup", "2026-09-19")]);
    expect(lines(none)).toEqual(["No dates yet · 1 tournament"]);
  });

  it("draws one season flat: no heading and no line", () => {
    const flat = draw([openRow("January Medal", "2027-01-16"), row("Later", "2027-06-05")]);
    expect(headings(flat)).toEqual([]);
    expect(lines(flat)).toEqual([]);
    expect(flat).toContain("zz-season Later");
  });
});

import { describe, it, expect } from "vitest";
import { seasonSections, seasonWindow, type SeasonWindow } from "../club-season";
import { needsMember, type EventBand } from "../club-event-card";

/**
 * A TOURNAMENT A MEMBER CAN ENTER IS NEVER BEHIND A SEASON LINE (the Golf Product Lead's ruling, 18 Dec 2026).
 *
 * Each case is a row of the ruling's own table. What a member reads is written out by hand, a line for each season: the
 * season, the cards drawn, and how many are behind its closed line.
 */

const CALENDAR = seasonWindow("", "");
const SUMMER = seasonWindow("04-01", "09-30");
const FROM_APRIL = seasonWindow("04-01", "03-31");

interface Row {
  id: string;
  startOn: string;
  when: string;
  band: EventBand;
  canEnter: boolean;
  entered: boolean;
  waiting: boolean;
}

const row = (id: string, startOn: string, band: EventBand, over: Partial<Row> = {}): Row => ({
  id,
  startOn,
  band,
  when: band === "finished" ? "finished" : band === "live" ? "now" : "upcoming",
  canEnter: band === "open",
  entered: band === "entered",
  waiting: band === "waiting",
  ...over,
});
/** `n` alike, "soon-1" to "soon-n". */
const many = (n: number, startOn: string, band: EventBand, name: string = band) =>
  Array.from({ length: n }, (_, i) => row(`${name}-${i + 1}`, startOn, band));

/** What the member reads, a line for each season. */
function reads(
  rows: readonly Row[],
  today: string,
  season: SeasonWindow = CALENDAR,
  o: { drawAll?: boolean; withdrew?: readonly string[] } = {},
): string[] {
  return seasonSections(rows, {
    season,
    today,
    needsMember: (e) => needsMember(e, (o.withdrew ?? []).includes(e.id)),
    drawAll: o.drawAll ?? false,
  }).map((s) => {
    const name = `${s.season ? s.season.label : "no dates"}${s.thisSeason ? " (this season)" : ""}`;
    return [`${name}:`, ...s.drawn.map((e) => e.id), ...(s.rest.length ? [`+${s.rest.length}`] : [])].join(" ");
  });
}

describe("the ruling's table", () => {
  const done = [row("autumn", "2026-09-19", "finished"), row("spring", "2026-04-18", "finished")];
  const january = row("january", "2027-01-16", "open");

  it("28 December, 2026 all finished, one January event open: January first, then this season", () => {
    expect(reads([january, ...done], "2026-12-28")).toEqual(["2027: january", "2026 (this season): autumn spring"]);
  });

  it("the same day, and he is in a 2026 event still to play: this season first", () => {
    expect(reads([row("turkey-trot", "2026-12-30", "entered"), january, ...done], "2026-12-28")).toEqual([
      "2026 (this season): turkey-trot autumn spring",
      "2027: january",
    ]);
  });

  it("August, with this season's event open and next January's away day too: this season first", () => {
    expect(reads([row("august-cup", "2026-08-22", "open"), january, done[1]], "2026-08-10")).toEqual([
      "2026 (this season): august-cup spring",
      "2027: january",
    ]);
  });

  it("20 events published for 2027 and 2 of them open: two cards, then 18 behind the line", () => {
    const coming = [row("captains-drive-in", "2027-03-06", "open"), row("winter-cup", "2027-01-23", "open"), ...many(11, "2027-06-05", "soon"), ...many(7, "2027-07-03", "closed")];
    expect(coming).toHaveLength(20);
    expect(reads([...coming, ...done], "2026-12-28")).toEqual([
      "2027: captains-drive-in winter-cup +18",
      "2026 (this season): autumn spring",
    ]);
  });

  it("27 January 2027, in a winter league that began in October: its card is drawn, the rest of 2026 is a line", () => {
    const league = row("winter-league", "2026-10-03", "entered", { when: "now" });
    expect(reads([league, row("march-medal", "2027-03-13", "soon"), ...done], "2027-01-27")).toEqual([
      "2026: winter-league +2",
      "2027 (this season): march-medal",
    ]);
  });

  it("an April-to-March club on 10 March 2027 with the April medal open", () => {
    expect(reads([row("april-medal", "2027-04-10", "open"), row("february-cup", "2027-02-13", "finished")], "2027-03-10", FROM_APRIL)).toEqual([
      "2027–28: april-medal",
      "2026–27 (this season): february-cup",
    ]);
  });

  it("an April-to-September club in February 2027: today is still season 2026", () => {
    expect(reads([row("april-medal", "2027-04-10", "open"), ...done], "2027-02-14", SUMMER)).toEqual([
      "2027: april-medal",
      "2026 (this season): autumn spring",
    ]);
  });

  it("a whole next season open at once: every one is drawn, under what he is in this season", () => {
    const next = many(6, "2027-05-08", "open", "next");
    expect(reads([row("finals-day", "2026-12-30", "entered"), ...next], "2026-12-28")).toEqual([
      "2026 (this season): finals-day",
      "2027: next-1 next-2 next-3 next-4 next-5 next-6",
    ]);
  });
});

describe("which seasons open, and in what order", () => {
  const y2025 = many(2, "2025-06-14", "finished", "old");
  const y2026 = many(2, "2026-06-13", "finished", "last");

  it("a new year with nothing dated in it yet starts with last season open, never an empty page", () => {
    expect(reads([...y2025, ...y2026], "2027-01-03")).toEqual(["2026: last-1 last-2", "2025: +2"]);
    // Undated ones do not stand in for it: they are still the last line.
    expect(reads([row("someday", "", "soon"), ...y2025, ...y2026], "2027-01-03")).toEqual(["2026: last-1 last-2", "2025: +2", "no dates: +1"]);
  });

  it("CONTROL: last season stays a line once anything else is open", () => {
    expect(reads([...y2026, row("new", "2027-05-01", "soon")], "2027-01-03")).toEqual(["2027 (this season): new", "2026: +2"]);
    expect(reads([...y2025, ...y2026, row("someday", "", "open")], "2027-01-03")).toEqual(["no dates: someday", "2026: +2", "2025: +2"]);
  });

  it("an event with no dates yet is drawn once he can enter it, after the dated ones that need him", () => {
    expect(
      reads([row("trial", "", "open"), row("tbc-1", "", "closed"), row("tbc-2", "", "soon"), row("jan", "2027-01-16", "open"), ...y2025, ...y2026], "2026-12-28"),
    ).toEqual(["2027: jan", "no dates: trial +2", "2026 (this season): last-1 last-2", "2025: +2"]);
  });

  it("a search, or a filter for what a line would hide, draws every match", () => {
    const rows = [row("later", "2027-06-05", "soon"), row("tbc", "", "soon"), ...y2025, ...y2026];
    expect(reads(rows, "2026-12-28", CALENDAR, { drawAll: true })).toEqual([
      "2027: later",
      "2026 (this season): last-1 last-2",
      "2025: old-1 old-2",
      "no dates: tbc",
    ]);
    // CONTROL: without it the same rows are lines.
    expect(reads(rows, "2026-12-28")).toEqual(["2027: +1", "2026 (this season): last-1 last-2", "2025: +2", "no dates: +1"]);
  });

  it("one season is drawn whole, whichever it is", () => {
    expect(reads(y2025, "2027-01-03")).toEqual(["2025: old-1 old-2"]);
    expect(reads([row("tbc", "", "closed"), row("trial", "", "open")], "2027-01-03")).toEqual(["no dates: tbc trial"]);
    expect(reads([], "2027-01-03")).toEqual([]);
  });

  it("keeps the caller's order inside a season, in the cards and behind the line", () => {
    const rows = [row("b", "2027-02-01", "open"), row("z", "2027-09-01", "soon"), row("a", "2027-03-01", "open"), row("y", "2027-08-01", "closed"), ...y2026];
    const next = seasonSections(rows, { season: CALENDAR, today: "2026-12-28", needsMember: (e) => needsMember(e, false), drawAll: false })[0];
    expect(next.drawn.map((e) => e.id)).toEqual(["b", "a"]);
    expect(next.rest.map((e) => e.id)).toEqual(["z", "y"]);
  });

  it("loses nothing and says nothing twice, in any club year, on any day", () => {
    const bands: EventBand[] = ["entered", "waiting", "open", "soon", "live", "finished", "closed"];
    const days = ["2025-02-01", "2026-03-31", "2026-04-01", "2026-10-15", "2027-01-05", "2027-07-09", ""];
    const rows = days.flatMap((d) => bands.map((b) => row(`${d || "none"}-${b}`, d, b)));
    const all = rows.map((r) => r.id).sort();
    for (const season of [CALENDAR, SUMMER, FROM_APRIL, seasonWindow("10-01", "05-31")]) {
      for (const today of ["2026-01-01", "2026-12-28", "2027-03-10", "2029-05-05"]) {
        for (const drawAll of [true, false]) {
          const out = seasonSections(rows, { season, today, needsMember: (e) => needsMember(e, false), drawAll });
          expect(out.flatMap((s) => [...s.drawn, ...s.rest]).map((e) => e.id).sort()).toEqual(all);
        }
      }
    }
  });
});

describe("what needs the member", () => {
  // Every case sits in LAST season, beside one finished card of this season, so only the rule can draw it.
  const now = row("now", "2027-02-06", "finished");
  const drawn = (r: Row, withdrew: string[] = []) => reads([r, row("other", "2026-05-01", "finished"), now], "2027-03-01", CALENDAR, { withdrew });

  it("one he can enter, is in, is waiting for, or that is being played today", () => {
    const open = ["2026: it +1", "2027 (this season): now"];
    expect(drawn(row("it", "2026-11-01", "open"))).toEqual(open);
    expect(drawn(row("it", "2026-11-01", "entered"))).toEqual(open);
    expect(drawn(row("it", "2026-11-01", "waiting"))).toEqual(open);
    expect(drawn(row("it", "2026-11-01", "live"))).toEqual(open);
  });

  it("not one that opens later, is shut, or is over", () => {
    const line = ["2027 (this season): now", "2026: +2"];
    expect(drawn(row("it", "2026-11-01", "soon"))).toEqual(line);
    expect(drawn(row("it", "2026-11-01", "closed"))).toEqual(line);
    expect(drawn(row("it", "2026-11-01", "finished"))).toEqual(line);
    // He played in it: it is over all the same.
    expect(drawn(row("it", "2026-11-01", "finished", { entered: true }))).toEqual(line);
  });

  it("not one whose play is over, though its entries were never shut", () => {
    expect(drawn(row("it", "2026-11-01", "open", { when: "finished" }))).toEqual(["2027 (this season): now", "2026: +2"]);
  });

  it("one he has just withdrawn from, so the answer to his press stays on the screen", () => {
    const shut = row("it", "2026-11-01", "closed");
    expect(drawn(shut, ["it"])).toEqual(["2026: it +1", "2027 (this season): now"]);
    expect(drawn(shut, ["another"])).toEqual(["2027 (this season): now", "2026: +2"]);
  });
});

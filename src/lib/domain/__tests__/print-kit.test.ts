import { describe, it, expect } from "vitest";
import {
  DOC_ORDER,
  contestSignOf,
  defaultPaper,
  docTitle,
  docsFrom,
  fingerprintOf,
  goneSheets,
  paperFrom,
  paperRefusals,
  parsePrintLog,
  sheetStatuses,
  sheetsFor,
  staleSentence,
  startRowsFor,
  startRowsPerPage,
  startSponsors,
  strokesByNine,
  withPrinted,
  type KitSheet,
} from "../print-kit";

/**
 * THE PRINT KIT'S RULES (2026-10-23) — the paper, what was printed and whether
 * it is still true, a player's strokes on a sign, and what paper never carries.
 * The pages themselves are walked in `e2e/print-kit.spec.ts`; the strokes on
 * them against the score-entry screen in `print-kit-paper-equals-screen.audit.test.ts`.
 */

describe("the paper a club prints on", () => {
  it("is US Letter in the Americas that use it, A4 everywhere else", () => {
    for (const c of ["US", "United States", "CA", "MX", "PH"]) expect(defaultPaper(c), c).toBe("letter");
    for (const c of ["GB", "United Kingdom", "IE", "DE", "AU", "ZA", "IN", "JP"]) expect(defaultPaper(c), c).toBe("a4");
  });
  it("follows the app's default for a club that has not said — the United States", () => {
    expect(defaultPaper("")).toBe("letter");
    expect(defaultPaper(null)).toBe("letter");
  });
  it("takes the switch over the country, and nothing else from the address", () => {
    expect(paperFrom("a4", "letter")).toBe("a4");
    expect(paperFrom("letter", "a4")).toBe("letter");
    expect(paperFrom("tabloid", "a4")).toBe("a4");
    expect(paperFrom(undefined, "letter")).toBe("letter");
  });
});

describe("the documents the address may tick", () => {
  it("keeps the known ones, in the hub's order, and drops the rest", () => {
    expect(docsFrom("start,signs,cards,bogus")).toEqual(["cards", "signs", "start"]);
    expect(docsFrom("")).toEqual([]);
  });
});

describe("a sheet's fingerprint", () => {
  it("is the same for the same sheet however its object was built", () => {
    expect(fingerprintOf({ a: 1, b: [1, 2], c: { d: "x" } })).toBe(fingerprintOf({ c: { d: "x" }, b: [1, 2], a: 1 }));
  });
  it("changes with anything printed on it: a name, a time, a stroke, a code", () => {
    const base = { group: "Group 1", time: "8:00 AM", players: [{ name: "Ann", shots: [0, 1, 0] }], code: "ABCD-EFGH" };
    const fp = fingerprintOf(base);
    expect(fingerprintOf({ ...base, time: "8:10 AM" })).not.toBe(fp);
    expect(fingerprintOf({ ...base, players: [{ name: "Bea", shots: [0, 1, 0] }] })).not.toBe(fp);
    expect(fingerprintOf({ ...base, players: [{ name: "Ann", shots: [1, 0, 0] }] })).not.toBe(fp);
    expect(fingerprintOf({ ...base, code: "ABCD-EFGJ" })).not.toBe(fp);
  });
});

describe("what was printed, and whether it is still true", () => {
  const sheet = (key: string, fp: string): KitSheet => ({ key, doc: "signs", label: `${key} — cart sign`, fp });
  const at = new Date("2026-10-23T07:12:00Z");

  it("a sheet never printed is unprinted, and printing it makes it version 1 and current", () => {
    const s = [sheet("signs:Group 1", "a")];
    expect(sheetStatuses(parsePrintLog(""), s)[0].state).toBe("unprinted");
    const log = withPrinted(parsePrintLog(""), s, at);
    const [st] = sheetStatuses(log, s);
    expect(st.state).toBe("current");
    expect(st.printedVersion).toBe(1);
    expect(log.sheets["signs:Group 1"].at).toBe(at.toISOString());
  });

  it("a change after printing makes it stale, and only it", () => {
    const log = withPrinted(parsePrintLog(""), [sheet("signs:Group 1", "a"), sheet("signs:Group 2", "b")], at);
    const now = sheetStatuses(log, [sheet("signs:Group 1", "a2"), sheet("signs:Group 2", "b")]);
    expect(now.map((s) => s.state)).toEqual(["stale", "current"]);
    expect(now[0].nextVersion).toBe(2);
  });

  it("a reprint of what changed is the next version; another copy of the same is not", () => {
    let log = withPrinted(parsePrintLog(""), [sheet("k", "a")], at);
    log = withPrinted(log, [sheet("k", "a")], at);
    expect(log.sheets.k.version).toBe(1);
    log = withPrinted(log, [sheet("k", "b")], at);
    expect(log.sheets.k.version).toBe(2);
  });

  it("names a printed sheet whose group has gone — within the documents still offered", () => {
    const log = withPrinted(parsePrintLog(""), [sheet("signs:Group 4", "a")], at);
    expect(goneSheets(log, [], ["signs"])).toEqual([{ key: "signs:Group 4", label: "signs:Group 4 — cart sign" }]);
    // CONTROL: not when the document is not offered for the round at all.
    expect(goneSheets(log, [], ["cards"])).toEqual([]);
  });

  it("survives a stored log that is not one", () => {
    for (const junk of ["", "{", "null", '{"sheets":5}', '{"sheets":{"k":{"fp":1}}}']) {
      expect(parsePrintLog(junk).sheets, junk).toEqual({});
    }
  });

  it("says how many in words a secretary acts on", () => {
    expect(staleSentence(0)).toBe("");
    expect(staleSentence(1)).toBe("1 printed sheet is out of date — reprint it");
    expect(staleSentence(3)).toBe("3 printed sheets are out of date — reprint these");
  });
});

describe("a player's strokes, as a list per nine", () => {
  it("names the holes, and says two strokes on a hole as ×2", () => {
    const shots = [1, 0, 0, 2, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0];
    expect(strokesByNine(shots, 1)).toEqual([
      { label: "Holes 1–9", holes: "1, 4×2, 9" },
      { label: "Holes 10–18", holes: "11" },
    ]);
  });
  it("numbers a back nine from 10, and says none where there are none", () => {
    expect(strokesByNine([0, 0, 1, 0, 0, 0, 0, 0, 0], 10)).toEqual([{ label: "Holes 10–18", holes: "12" }]);
    expect(strokesByNine(new Array(9).fill(0), 1)).toEqual([{ label: "Holes 1–9", holes: "none" }]);
  });
  it("says a plus handicap's stroke given back", () => {
    expect(strokesByNine([0, -1, 0, 0, 0, 0, 0, 0, 0], 1)).toEqual([{ label: "Holes 1–9", holes: "2 (gives 1)" }]);
  });
});

describe("what paper never carries", () => {
  it("passes the words a sheet is made of", () => {
    expect(
      paperRefusals([
        "Wilhelmina Fotheringay-Pemberton-Ashcombe of Lower Hadleigh",
        "Holes 1–9: 1, 4×2, 9",
        "8:00 AM",
        "Course hcp 20 · Playing hcp 19",
        "380",
        "Printed 8:12 AM, 23 Oct 2026 · version 2",
        "Scored live with TourneyHQ · tourneyhq.club/play",
        "Hole 12A",
      ]),
    ).toEqual([]);
  });
  it("CONTROL: catches an email, a phone number, money and the words of a sale", () => {
    const caught = (t: string) => paperRefusals([t]).length;
    expect(caught("ann@example.invalid")).toBe(1);
    expect(caught("Call 0161 496 0000")).toBe(1);
    expect(caught("(513) 555-0142")).toBe(1);
    expect(caught("Entry $20")).toBe(1);
    expect(caught("£5 a head")).toBe(1);
    expect(caught("20 USD")).toBe(1);
    expect(caught("Free to enter")).toBe(1);
    expect(caught("Sign up today")).toBe(1);
    expect(caught("Betting closes at noon")).toBe(1);
  });
  it("reads each piece of text on its own, so yardages side by side are not a phone number", () => {
    expect(paperRefusals(["380", "510", "165", "420"])).toEqual([]);
    // CONTROL: the same figures run together are.
    expect(paperRefusals(["380 510 165 420"]).length).toBe(1);
  });
});

/* ── The sponsor signs (8 Dec 2026) ─────────────────────────────────────── */

describe("the contest and live-scores signs are documents of the kit", () => {
  it("keeps them in the hub's order, after the starting sheet, and lets the address tick them", () => {
    expect(DOC_ORDER.slice(-3)).toEqual(["start", "contest", "live"]);
    expect(docsFrom("live,contest,start,bogus")).toEqual(["start", "contest", "live"]);
  });
  it("names them for the hub", () => {
    expect(docTitle("contest", { cart: "cart" })).toBe("Contest signs");
    expect(docTitle("live", { cart: "buggy" })).toBe("Live scores sign");
  });
  it("counts each full page as one sheet of paper", () => {
    expect(
      sheetsFor([
        { doc: "contest", format: "page" },
        { doc: "contest", format: "page" },
        { doc: "contest", format: "page" },
        { doc: "live", format: "page" },
        { doc: "start", format: "page" },
      ]),
    ).toBe(5);
  });
});

describe("a contest's hole sign", () => {
  const line = (hole: number, sponsorName = "") => ({ title: "Closest to the pin", hole, sponsorName });
  // Holes 10-18 stored at positions 0-8: pars worked by hand, hole 10 = 4, 11 = 5, 12 = 3, 13 = 4 …
  const back = { pars: [4, 5, 3, 4, 4, 4, 3, 4, 5], holes: 9, firstHole: 10 };
  const front = { pars: [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4], holes: 9, firstHole: 1 };

  it("reads the par at the position whose hole number is the contest's hole", () => {
    expect(contestSignOf(line(12), back)).toMatchObject({ hole: 12, par: 3 });
    expect(contestSignOf(line(10), back)).toMatchObject({ hole: 10, par: 4 });
    expect(contestSignOf(line(18), back)).toMatchObject({ hole: 18, par: 5 });
    expect(contestSignOf(line(7), front)).toMatchObject({ hole: 7, par: 3 });
  });
  it("gives no sign for a hole this round does not play", () => {
    expect(contestSignOf(line(7), back), "a front-nine hole on a back-nine round").toBeNull();
    expect(contestSignOf(line(10), front), "a back-nine hole on a front-nine round").toBeNull();
    expect(contestSignOf(line(19), { ...front, holes: 18 })).toBeNull();
  });
  it("on eighteen holes any hole is on the round", () => {
    const all = { pars: front.pars, holes: 18, firstHole: 1 };
    expect(contestSignOf(line(10), all)).toMatchObject({ hole: 10, par: 4 });
    expect(contestSignOf(line(14), all)).toMatchObject({ hole: 14, par: 5 });
  });
  it("hole 0 is a contest with no one hole: a sign with no hole line and no par", () => {
    expect(contestSignOf(line(0), back)).toEqual({ title: "Closest to the pin", hole: 0, par: null, sponsor: "" });
  });
  it("carries the sponsor's name as text, trimmed, and nothing else the paper must not hold", () => {
    const sign = contestSignOf(line(12, "  Marlowe Motors "), back)!;
    expect(sign.sponsor).toBe("Marlowe Motors");
    expect(Object.keys(sign).sort(), "no prize, no rule, no yardage").toEqual(["hole", "par", "sponsor", "title"]);
  });
  it("leaves the par out when the card has none for that position", () => {
    expect(contestSignOf(line(12), { pars: [4, 5], holes: 9, firstHole: 10 })).toMatchObject({ hole: 12, par: null });
  });
});

describe("the sponsors on the starting sheet", () => {
  it("are left OUT when there are none, so every starting sheet already printed stays current", () => {
    expect(startSponsors([])).toBeUndefined();
    expect(startSponsors(["", "  "])).toBeUndefined();
    const today = { part: 1, parts: 1, rows: [{ group: "Group 1", name: "Ann Avon" }] };
    const sponsors = startSponsors([]);
    // The page object as the service builds it: the key is spread in only when there is something to say.
    const built = { ...today, ...(sponsors ? { sponsors } : {}) };
    expect(fingerprintOf(built)).toBe(fingerprintOf(today));
    // The trap this avoids: an empty list is a different object, and would mark every sheet stale at every club.
    expect(fingerprintOf({ ...today, sponsors: [] })).not.toBe(fingerprintOf(today));
  });
  it("name each sponsor once, in order, and a changed sponsor changes the sheet", () => {
    const names = startSponsors([" Marlowe  Motors ", "Heron Dental"])!;
    expect(names).toEqual(["Marlowe Motors", "Heron Dental"]);
    const base = { part: 1, parts: 1, rows: [], sponsors: names };
    expect(fingerprintOf({ ...base, sponsors: ["Marlowe Motors", "Heron Dental Care"] })).not.toBe(fingerprintOf(base));
  });
  it("take the room of the rows they need: none with no sponsors, fewer rows for one short name, fewer again for six long ones", () => {
    expect(startRowsPerPage("letter", undefined)).toBe(26);
    expect(startRowsPerPage("letter", [])).toBe(26);
    // One short name: 27 + 14 characters is one 10 pt line. Room 208 − (5.3 + 1.5) = 201.2 mm, at 7.73 mm a row: 26.
    expect(startRowsPerPage("letter", ["Marlowe Motors"])).toBe(26);
    // Six names of 60 characters: 27 + 360 + 5 × 3 = 402 characters, four lines. Room 208 − (21.2 + 1.5) = 185.3 mm: 23 rows.
    const six = Array.from({ length: 6 }, (_, i) => `${i}`.repeat(60));
    expect(startRowsPerPage("letter", six)).toBe(23);
    // A4 is taller: 225.6 mm, 29 rows; six long names leave 202.9 mm, 26. It never exceeds the page's own number.
    expect(startRowsPerPage("a4", undefined)).toBe(29);
    expect(startRowsPerPage("a4", six)).toBe(26);
    expect(startRowsPerPage("a4", ["Marlowe Motors"])).toBe(28);
  });
  it("the page holds what its CSS gives it: 26 rows on US Letter, 29 on A4, never the 30 of the 1.3 line", () => {
    expect(startRowsFor("letter")).toBe(26);
    expect(startRowsFor("a4")).toBe(29);
  });
});

describe("what a sponsor sign may carry", () => {
  it("a sponsor's name passes through the paper sweep: a phone number typed into one is caught", () => {
    expect(paperRefusals(["Marlowe Motors"])).toEqual([]);
    expect(paperRefusals(["Marlowe Motors +44 7700 900123"]).length).toBe(1);
  });
});

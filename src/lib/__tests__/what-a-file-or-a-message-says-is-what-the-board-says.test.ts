import { describe, it, expect } from "vitest";
import { csvDocument, BYTE_ORDER_MARK, toCsv } from "../domain/csv-export";
import { parseCsv, cell } from "../csv";
import { playNassau, nassauWithEndings, legWords, legIsOpen, balanceWords } from "../domain/nassau";
import { aggregateStats } from "../domain/standings";
import { matchPlayFactLine } from "../domain/standings-facts";
import { cupResultCell, cupResultOf, cupResultNote, cupVerdict } from "../domain/cup";
import { record as fmtRecord, pts as fmtPts } from "../format";
import { DEFAULT_SCORING } from "../domain/types";
import type { HoleResult, Match, Player } from "../domain/types";
import { readSource } from "./source";
import { endingWith } from "./match-endings";

/**
 * WHAT GOES OUT OF THE APP SAYS WHAT THE BOARD SAYS (hunt H14, 13 Dec 2026). Invented names only.
 *
 * A file, a drafted message and a picture have no state of their own: each must carry the board's figure, in the
 * board's words and order, or it reads as a result it is not. These call the real functions the outlets call.
 */

const holes18 = (s: string): HoleResult[] =>
  Array.from({ length: 18 }, (_, i) => {
    const c = s[i] ?? ".";
    return c === "A" || c === "B" || c === "H" ? c : null;
  });

describe("a downloaded CSV opens whole in Excel (F1)", () => {
  it("starts with a byte-order mark, so a name with an accent is not read as ANSI", () => {
    const file = csvDocument([["Player"], ["Séan O'Brien, Jr."]]);
    expect(file.charCodeAt(0)).toBe(0xfeff);
    expect(file.startsWith(BYTE_ORDER_MARK)).toBe(true);
  });

  it("is the same quoted rows as before, after the mark", () => {
    const rows = [["Player", "To par"], ["Séan O'Brien, Jr.", "-2"], ["=1+1", "+1"]];
    expect(csvDocument(rows)).toBe(BYTE_ORDER_MARK + toCsv(rows));
    expect(toCsv([["Séan O'Brien, Jr.", "-2"]])).toBe(`"Séan O'Brien, Jr.",-2`);
  });

  it("a one-line file (the entry-list template) can be closed with a line end, after the mark", () => {
    expect(csvDocument([["name", "email"]], true)).toBe(`${BYTE_ORDER_MARK}name,email\r\n`);
  });

  it("the importer still reads such a file back: header recognised, name intact", () => {
    const table = parseCsv(csvDocument([["Name", "Email"], ["Séan O'Brien, Jr.", "sean@example.invalid"]]))!;
    expect(table.columns).toEqual(["name", "email"]);
    expect(cell(table, table.rows[0], "name")).toBe("Séan O'Brien, Jr.");
  });

});

describe("the Nassau file names every leg as the board does (F2)", () => {
  const names = ["Ann Zed", "Bea Yew"] as const;
  const words = (seg: ReturnType<typeof playNassau>["segments"][number], completed = false) => legWords(seg, names[0], names[1], completed);

  it("a leg played out says who won it and by what", () => {
    // Ann wins holes 1-5 and halves the rest of the front: 5 up with 4 to play.
    const front = playNassau(holes18("AAAAAHHHH" + "HHHHHHHHH")).segments.find((s) => s.key === "front")!;
    expect(words(front)).toBe("Ann Zed 5&4");
    expect(legIsOpen(front)).toBe(false);
  });

  it("a conceded match: every leg is decided for the other side, says so, and is never 'in play'", () => {
    // Ann concedes after four holes (Rule 3.2b): all three legs go to Bea.
    const out = nassauWithEndings(holes18("AAHH"), 1, null, endingWith({ concededBy: "A" }));
    expect(out.segments.length).toBe(3);
    for (const s of out.segments) {
      expect(words(s)).toBe("Bea Yew won it, conceded");
      expect(legIsOpen(s)).toBe(false);
    }
    expect(balanceWords(out.balance, names[0], names[1])).toBe("Bea Yew up 3");
  });

  it("a leg still being played is the only one that is 'in play', and says where it stands", () => {
    const out = playNassau(holes18("ABA"));
    const front = out.segments.find((s) => s.key === "front")!;
    const back = out.segments.find((s) => s.key === "back")!;
    expect(legIsOpen(front)).toBe(true);
    expect(words(front)).toBe("Ann Zed 1 up");
    // Nothing played on the back nine: not started, which is not "in play" either.
    expect(legIsOpen(back)).toBe(false);
    expect(words(back)).toBe("Not started");
  });

  it("a halved leg says Halved, and a level balance says no side is up", () => {
    const front = playNassau(holes18("HHHHHHHHH")).segments.find((s) => s.key === "front")!;
    expect(words(front)).toBe("Halved");
    expect(legIsOpen(front)).toBe(false);
    expect(balanceWords(0, names[0], names[1])).toBe("");
    expect(balanceWords(2, names[0], names[1])).toBe("Ann Zed up 2");
  });

  it("a nine a Final result never reported waits, and is not given once the tournament is complete", () => {
    const seg = { key: "back", label: "Back", result: null, played: 0, source: "waiting" } as const;
    expect(legWords(seg as never, "Ann Zed", "Bea Yew", false)).toBe("Waiting");
    expect(legWords(seg as never, "Ann Zed", "Bea Yew", true)).toBe("Not given");
  });
});

describe("the cup file says 'so far' while the cup is open (cup)", () => {
  const team = (name: string) => ({ id: name, name, players: [] });
  const open = () => {
    // Seven of fourteen matches decided, 4-3: nobody has won the cup.
    const tally = { a: 4, b: 3, total: 14, decided: 7, inPlay: 0, notStarted: 7, outside: 0, outsideDecided: 0 };
    return cupResultOf({ teams: [team("Oakmere"), team("Hollin")], tally, verdict: cupVerdict(tally, 0, null), holder: null });
  };

  it("an open cup's cell is the board's note, with the points still to be decided, not a bare score line", () => {
    const r = open();
    expect(r.outcome).toBe("open");
    expect(cupResultCell(r)).toBe(cupResultNote(r));
    expect(cupResultCell(r)).not.toBe(r.scoreLine);
    expect(cupResultCell(r)).toContain("points still to be decided");
  });

  it("a cup that is won reads its score line, as before", () => {
    const tally = { a: 8, b: 3, total: 14, decided: 11, inPlay: 0, notStarted: 3, outside: 0, outsideDecided: 0 };
    const r = cupResultOf({ teams: [team("Oakmere"), team("Hollin")], tally, verdict: cupVerdict(tally, 0, null), holder: null });
    expect(r.outcome).toBe("won");
    expect(cupResultCell(r)).toBe(r.scoreLine);
  });
});

describe("a drafted announcement quotes the figure the board ranks on (F3)", () => {
  const player = (id: string, name: string, seed: number): Player => ({ id, name, handicap: 10, seed });
  const ann = player("zz-ann", "Ann Zed", 1);
  const bea = player("zz-bea", "Bea Yew", 2);
  const won: Match = {
    id: "zz-m1",
    stageId: "zz-s",
    groupId: "zz-g",
    round: 1,
    playerAId: ann.id,
    playerBId: bea.id,
    holes: holes18("AAAAAAAAAA"),
    forfeitedBy: "",
  } as Match;

  it("with points carried in, the total is not the stage's points, and the line reads the total", () => {
    const stats = aggregateStats([ann, bea], [won], DEFAULT_SCORING, { [ann.id]: 3 });
    const s = stats.get(ann.id)!;
    // CONTROL: the two figures really differ once three points come in from the stage before.
    expect(s.totalPoints - s.points).toBe(3);
    const line = matchPlayFactLine({ rank: 1, player: ann, stats: s });
    expect(line).toBe(`  1. Ann Zed — ${fmtPts(s.totalPoints)} pts from 1 played (1W 0L 0H)`);
    expect(line).toContain(` ${fmtPts(s.totalPoints)} pts`);
    expect(fmtPts(s.totalPoints)).not.toBe(fmtPts(s.points));
  });

  it("with nothing carried in the line is as it always was", () => {
    const s = aggregateStats([ann, bea], [won], DEFAULT_SCORING).get(ann.id)!;
    expect(s.totalPoints).toBe(s.points);
    expect(matchPlayFactLine({ rank: 1, player: ann, stats: s })).toContain(`${fmtPts(s.points)} pts from 1 played`);
  });
});

describe("a match record reads won-lost-halved wherever it is written", () => {
  it("the board's record string runs W-L-H, as its columns and the files do", () => {
    expect(fmtRecord({ wins: 2, losses: 0, ties: 1 } as never)).toBe("2-0-1");
    expect(fmtRecord({ wins: 0, losses: 3, ties: 1 } as never)).toBe("0-3-1");
  });
});

describe("the screens that write the files and the drafts call those functions (the page cannot be rendered here)", () => {
  const page = readSource("src", "app", "(app)", "reports", "page.tsx");
  const board = readSource("src", "components", "PointsLeaderboard.tsx");

  it("the Nassau file and the Nassau board take the leg's words from one function", () => {
    expect(page).toMatch(/legWords\(s, r\.aName, r\.bName, r\.completed\)/);
    expect(board).toMatch(/legWords\(s, r\.aName, r\.bName, r\.completed\)/);
    expect(page).not.toMatch(/\|\|\s*"in play"/);
  });

  it("'in play' is said only of a leg still open in a tournament not yet completed", () => {
    expect(page).toMatch(/legIsOpen\(s\) && !r\.completed \?/);
  });

  it("the cup file asks for its cell, and the drafted match-play line asks for its line", () => {
    expect(page).toMatch(/cupResultCell\(cup\)/);
    expect(readSource("src", "lib", "services", "draft-facts.ts")).toMatch(/matchPlayFactLine\(r, numbered\)/);
  });

  it("the team-match file and the standings file write won, lost, halved in the order of their headings", () => {
    expect(page).toMatch(/String\(s\.wins\),\s*String\(s\.losses\),\s*String\(s\.halved\)/);
    expect(readSource("src", "components", "ReportsClient.tsx")).toContain("String(r.wins), String(r.losses), String(r.ties)");
  });

  it("both downloads make their file with csvDocument", () => {
    expect(readSource("src", "components", "ReportsClient.tsx")).toMatch(/new Blob\(\[csvDocument\(/);
    expect(readSource("src", "components", "players", "EntryFile.tsx")).toMatch(/new Blob\(\[csvDocument\(/);
  });
});

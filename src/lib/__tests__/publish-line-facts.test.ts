import { describe, expect, it, vi } from "vitest";

// `termsFor` sits beside the event's own reader, which holds the database: nothing here asks it anything.
vi.mock("@/lib/db", () => ({ prisma: {} }));

import { CONSOLE_SCREENS } from "../domain/console-merges";
import { TEES_OWED_SAYS, publishLineFacts, teesOwedSays, type PublishRound } from "../domain/publish-line-facts";
import { publishLines, type PublishLineFacts } from "../domain/publish-lines";
import { NOT_CHOSEN } from "../domain/event-rows";
import { DIFFERS, acrossRounds, allowanceFace, roundFace, strokeTiesFace, type CardRound } from "../domain/rounds-rows";
import type { TeesOwed } from "../domain/phase-gate";
import { teesRefusal } from "../domain/phase-gate";
import type { TeeSheetGroup } from "../domain/tee-sheet";
import { asksTeeSheet } from "../stage-types";
import { cardsOf, round, type Seed } from "./rounds-card-fixture";
import { readSource } from "./source";

/**
 * WHAT THE PUBLISH BOX'S LINES ARE HANDED (K7, H2 step 2): each answer is the one its own screen gives, read by the function that
 * screen asks. The rounds here are the Rounds & formats fixtures, their terms from the one reader (`termsFor`), so every
 * expectation is "the box says what the card says", worked from the card's own faces and never typed twice.
 *
 * Every name is invented.
 */

/** The words as they are read: some hold together on one line. */
const read = (words: string | null | undefined) => (words ?? "").split(String.fromCharCode(160)).join(" ");
const STOPS = [
  { key: "setup-details", href: "/event" },
  { key: "setup-rounds", href: "/stages" },
  { key: "setup-entries", href: "/registration" },
  { key: "setup-draw", href: "/foursomes" },
];
const FREE: PublishLineFacts["launch"] = { enabled: true, refusal: null, wayOut: null };
const SHEET: TeeSheetGroup[] = [
  { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ["zz-p1"] },
  { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: ["zz-p2"] },
];
/** A round as the server hands it: no more of the card's round than the three lines read. */
const lean = (r: CardRound): PublishRound => ({
  id: r.id, label: r.label, holes: r.holes, type: r.type, format: r.format, scoringBasis: r.scoringBasis, terms: r.terms, standardAllowance: r.standardAllowance, allowance: r.allowance,
  team: r.team ? { allowanceOverridden: r.team.allowanceOverridden, sharesOverridden: r.team.sharesOverridden } : null,
});
const factsOf = (seeds: readonly Seed[], over: Partial<Parameters<typeof publishLineFacts>[0]> = {}) => {
  const cards = cardsOf(seeds);
  return {
    cards,
    facts: publishLineFacts({ stops: STOPS, confirmed: 24, rounds: cards.map(lean), weekly: false, unit: "Round", firstId: cards[0]?.id ?? null, sheet: { groups: SHEET, held: null }, teesOwed: null, launch: FREE, ...over }),
  };
};
const linesOf = (facts: PublishLineFacts) => publishLines(facts).lines.map((l) => [l.label, read(l.value)]);

describe("a net medal: every line is the answer its own screen gives", () => {
  const { cards, facts } = factsOf([round(1)]);

  it("Round is the round's own line on Rounds & formats", () => {
    expect(facts.round).toEqual({ id: "r1", says: roundFace(cards[0], { locale: "en-GB", weekly: false }).answer });
    expect(read(facts.round?.says)).toBe("Stroke play, 18 holes");
  });

  it("Allowance and Ties are the card's rows", () => {
    expect(facts.allowance).toBe(allowanceFace(cards[0])?.answer);
    expect(facts.allowance).toBe("95% of course handicap");
    expect(facts.ties).toBe(strokeTiesFace(cards[0])?.answer);
    expect(facts.ties).toBe("Countback");
  });

  it("Times is that round's saved sheet, under its own label; Players is the confirmed count", () => {
    expect(facts.times).toEqual({ round: cards[0].label, groups: SHEET, held: null });
    expect(facts.confirmed).toBe(24);
  });

  it("nothing owed: no Tees line is handed in (its row's own words are Event details', not read here), so the box has five true lines", () => {
    expect(facts.tees).toBeNull();
    expect(linesOf(facts)).toEqual([
      ["Players", "24 confirmed"],
      ["Times", "Round 1, from 8:00 AM, every 10 minutes"],
      ["Round", "Stroke play, 18 holes"],
      ["Allowance", "95% of course handicap"],
      ["Ties", "Countback"],
    ]);
  });
});

describe("the Tees line with the tees chosen is owed before the new Home is switched on (the design of 28 Dec 2026, section 5)", () => {
  it("while `home` is building a net round with its tees chosen may have no Tees line; the day it is on, this row must find one", () => {
    const { facts } = factsOf([round(1)]);
    // Green while the switch is off. In the switch-on pull request this goes red until Event details' Tees row is read by a
    // service the box can ask (one rule, one place): she is then told which set a net event's handicaps are worked from.
    if (CONSOLE_SCREENS.home === "building") expect(facts.tees).toBeNull();
    else expect(facts.tees, "the new Home is on and the Publish box still says nothing of the tees chosen").not.toBeNull();
  });
});

describe("the tees are still to be chosen: the line says what the place they are chosen says, and is the one lit", () => {
  const owed: TeesOwed = { rounds: [{ id: "r1", label: "Round 1" }], on: "event" };
  const refusal = teesRefusal(owed)!;
  const stopped: PublishLineFacts["launch"] = { enabled: false, refusal, wayOut: { says: "Choose tees on Event details", href: "/event#default-tee" } };

  it("the words are Event details' own and a round's own, for a set nobody chose", () => {
    expect(TEES_OWED_SAYS).toBe("Not chosen yet");
    expect(NOT_CHOSEN).toBe(TEES_OWED_SAYS);
    expect(readSource("src/lib/domain/event-rows.ts"), "the Tees line answers with those words").toContain("const notChosen = { answer: NOT_CHOSEN, open: true };");
    expect(readSource("src/lib/domain/launch-check.ts")).toContain(`return "${TEES_OWED_SAYS}"`);
  });

  it("owed and refused for it: Tees · Not chosen yet, lit, its Change the machine's way out", () => {
    const { facts } = factsOf([round(1)], { teesOwed: owed, launch: stopped });
    expect(facts.tees).toBe(TEES_OWED_SAYS);
    const tees = publishLines(facts).lines.find((l) => l.key === "tees");
    expect(tees).toMatchObject({ value: "Not chosen yet", lit: true, change: { href: "/event#default-tee" } });
  });

  it("owed on the rounds: every owed round is named, in play order, in the words a line that names its round uses", () => {
    const on = (rounds: TeesOwed["rounds"]): TeesOwed => ({ rounds, on: "round" });
    expect(teesOwedSays(on([{ id: "r2", label: "Round 2" }]))).toBe("Round 2: not chosen yet");
    expect(teesOwedSays(on([{ id: "r1", label: "Round 1" }, { id: "r3", label: "Round 3" }]))).toBe("Round 1 and Round 3: not chosen yet");
    // Named as the refusal names them; a round of no name still reads as a line.
    expect(teesRefusal(on([{ id: "r1", label: "Round 1" }, { id: "r3", label: "Round 3" }]))).toContain("Round 1 and Round 3");
    expect(teesOwedSays(on([{ id: "r1", label: "" }]))).toBe("The round: not chosen yet");
    expect(teesOwedSays(owed), "CONTROL: the event's own tees name no round").toBe(TEES_OWED_SAYS);
    // On the box: the words, and the Change that opens that round.
    const { facts } = factsOf([round(1), round(2)], { teesOwed: on([{ id: "r2", label: "Round 2" }]) });
    expect(publishLines(facts).lines.find((l) => l.key === "tees")).toMatchObject({ value: "Round 2: not chosen yet", change: { href: "/stages?round=r2" } });
  });

  it("owed, and Publish offered all the same (the machine's call): the line is said, and none is lit", () => {
    const { facts } = factsOf([round(1)], { teesOwed: owed });
    expect(publishLines(facts).lines.filter((l) => l.lit)).toEqual([]);
    expect(publishLines(facts).lines.find((l) => l.key === "tees")?.value).toBe("Not chosen yet");
  });
});

describe("the Allowance line is the card's ONE row, never the first round's alone (T4)", () => {
  it("every round the same: the row's answer, once", () => {
    const { facts } = factsOf([round(1), round(2)]);
    expect(facts.allowance).toBe("95% of course handicap");
  });

  it("rounds that differ: the box says what the row says, word for word, and not Round 1's figure", () => {
    const seeds = [round(1), round(2, { share: 100 })];
    const { cards, facts } = factsOf(seeds);
    const row = acrossRounds(cards.map((r) => ({ label: r.label, face: allowanceFace(r)! })), { total: 2, unit: "Round" });
    expect(row.answer, "CONTROL: the card's row says they differ").toBe(DIFFERS);
    expect(facts.allowance).toBe(row.answer);
    expect(facts.allowance).not.toBe(allowanceFace(cards[0])?.answer);
  });

  it("a gross medal gives no strokes: no Allowance line", () => {
    const { facts } = factsOf([round(1, { basis: "gross" })]);
    expect(facts.allowance).toBeNull();
    expect(linesOf(facts).map(([label]) => label)).toEqual(["Players", "Times", "Round", "Ties"]);
  });

  it("only some rounds have the row: it is still said, as the card says it", () => {
    const seeds = [round(1, { basis: "gross" }), round(2)];
    const { cards, facts } = factsOf(seeds);
    expect(allowanceFace(cards[0]), "CONTROL").toBeNull();
    expect(facts.allowance).toBe(acrossRounds([{ label: cards[1].label, face: allowanceFace(cards[1])! }], { total: 2, unit: "Round" }).answer);
  });
});

describe("a round that takes no sheet, a card with no Ties row, an event with no round", () => {
  const KNOCKOUT = round(1, { type: "Bracket Stage", format: "Match Play", day: "" });

  it("a knockout: no Times line, no Ties line (its level match is another row of the card), and the round says what it is", () => {
    const { cards, facts } = factsOf([KNOCKOUT], { sheet: null });
    expect(strokeTiesFace(cards[0]), "CONTROL: the card has no stroke Ties row").toBeNull();
    expect(facts.times).toBeNull();
    expect(facts.ties).toBeNull();
    expect(read(facts.round?.says)).toBe("Knockout, match play, 18 holes");
    expect(linesOf(facts).map(([label]) => label)).not.toContain("Times");
  });

  it("no sheet saved yet: the Times line is there and says so, for that round", () => {
    const { facts } = factsOf([round(1)], { sheet: { groups: [], held: null } });
    expect(linesOf(facts)[1]).toEqual(["Times", "Round 1: no tee times yet"]);
  });

  it("no round at all: the Round line says so, and nothing is made up for the rest", () => {
    const { facts } = factsOf([], { sheet: null });
    expect(facts).toMatchObject({ round: null, times: null, allowance: null, ties: null, tees: null });
    expect(linesOf(facts)).toEqual([
      ["Players", "24 confirmed"],
      ["Round", "No rounds yet"],
    ]);
  });

  it("a league says the game alone, by the week", () => {
    const { facts } = factsOf([round(1, { label: "Week 1" })], { weekly: true, unit: "Week" });
    expect(read(facts.times?.round)).toBe("Week 1");
    expect(read(facts.round?.says)).toBe("Stroke play, 18 holes");
  });
});

describe("a saved sheet the press leaves as it is: the words handed in reach the line whole (29 Dec 2026)", () => {
  const ONE = "Round 1's tee times are not published: 1 player has no group.";

  it("Round 1: they are the Times line, and the sheet's first time is nowhere in the box", () => {
    const { cards, facts } = factsOf([round(1)], { sheet: { groups: SHEET, held: ONE } });
    expect(facts.times).toMatchObject({ round: cards[0].label, held: ONE });
    expect(linesOf(facts)[1]).toEqual(["Times", ONE]);
    expect(JSON.stringify(linesOf(facts))).not.toContain("8:00 AM");
  });

  it("a league: the week's own words, for the week the field plays first", () => {
    const says = "Week 1's tee times are not published: 1 player has no group.";
    const { facts } = factsOf([round(1, { label: "Week 1" }), round(2, { label: "Week 2" })], { weekly: true, unit: "Week", sheet: { groups: SHEET, held: says } });
    expect(linesOf(facts)[1]).toEqual(["Times", says]);
  });

  it("CONTROL: a knockout, a round robin or a cup's session first takes no sheet, so there is no Times line", () => {
    for (const type of ["Bracket Stage", "Round Robin", "Team Session"]) {
      expect(asksTeeSheet({ type, cutEnabled: false }), type).toBe(false);
      const { facts } = factsOf([round(1, { type, format: "Match Play", day: "" })], { sheet: null });
      expect(linesOf(facts).map(([label]) => label), type).not.toContain("Times");
    }
    expect(asksTeeSheet({ type: "Stroke Play Round", cutEnabled: false }), "CONTROL: a stroke round does").toBe(true);
  });
});

describe("it is gathered on the server, by the functions the screens ask", () => {
  it("the server's gathering asks the card's own readers and hands the rule's answer on", () => {
    const src = readSource("src/lib/services/publish-lines.ts");
    for (const asked of ["termsFor(state, s, bestBall)", "individualAllowanceFor(s)", "teamAllowanceSet(s)", "isSinglesMatchRound(s)", "roundOrWeekLabel(", "roundWordFor(", "parseTeeSheet(", "publishLines(", "publishLineFacts("]) expect(src, asked).toContain(asked);
    expect(src).toContain('import "server-only";');
    // The first round the field plays, as the box's own "draw saved first" reads it.
    expect(src).toContain("told.facts.rounds.find((r) => r.playing)");
    expect(readSource("src/lib/services/launch-shell.ts")).toContain("facts.rounds.find((r) => r.playing)");
  });

  it("Rounds & formats asks the same rule for whether a team's allowance was set, so the two cannot differ", () => {
    const page = readSource("src/app/(app)/stages/page.tsx");
    expect(page).toContain("const set = teamAllowanceSet(s);");
    expect(page).not.toMatch(/sharesOverridden: s\.allowanceWeights/);
    expect(page).not.toMatch(/allowanceOverridden: s\.handicapAllowance/);
  });

  it("the layout asks it once, only where the new Home is shown and the box is handed to somebody", () => {
    const layout = readSource("src/app/(app)/layout.tsx").replace(/\s+/g, " ");
    expect(layout.match(/publishLinesFor\(/g)).toHaveLength(1);
    expect(layout).toContain('publishDialog && merges.has("home") && event && roundState && told && next ? await publishLinesFor({');
    expect(layout).toContain("box: publishBox }");
  });

  it("no client file brings the rule or its gathering: the box takes the answer", () => {
    for (const f of ["src/components/next/NowPress.tsx", "src/components/launch/LaunchConfirm.tsx", "src/components/launch/BoxLook.tsx", "src/components/home/PublishNow.tsx"]) {
      const src = readSource(f);
      expect(src, f).not.toMatch(/^import \{[^}]*\} from "@\/lib\/domain\/publish-line-facts";/m);
      expect(src, f).not.toContain("services/publish-lines");
    }
    for (const f of ["src/components/next/NowPress.tsx", "src/components/launch/LaunchConfirm.tsx", "src/components/launch/BoxLook.tsx"]) {
      expect(readSource(f), f).not.toMatch(/^import \{[^}]*\} from "@\/lib\/domain\/publish-lines";/m);
    }
  });
});

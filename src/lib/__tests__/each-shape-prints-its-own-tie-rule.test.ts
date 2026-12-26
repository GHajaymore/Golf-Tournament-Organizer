import { beforeEach, describe, expect, it, vi } from "vitest";
import { levelMatchIs, levelMatchPlaysOn, levelMatchSteps, type MatchTiebreakKey } from "../domain/match-tiebreak";
import { DEFAULT_TIEBREAKERS } from "../domain/types";
import { isSinglesMatchRound, singlesMatchAllowance } from "../round-allowance";
import { tournamentTerms, type TermsInput } from "../rules";
import { STAGE_TYPES, isPlayingRound } from "../stage-types";
import { seed } from "./medal-fixture";

/**
 * EACH SHAPE PRINTS ITS OWN TIE RULE, AND A NET SINGLES MATCH ITS ALLOWANCE (rulings 1 and 2 of RD-08, 14 Dec 2026).
 *
 * The rules pages printed the round robin's table steps for a knockout, a single match and a cup. Every expectation below is copied
 * from the ruling or worked from Rule 3.2 and Committee Procedures 5A, never from the function that writes the line:
 *
 *   knockout, single match   a level match goes to extra holes, from the first hole of the round
 *   cup session              a level match is halved, half a point each
 *   round robin, league      the table's steps, and under them what a level match does
 *   medal, Stableford        the countback on the card, and nothing about a match
 *
 * This holds the rule; the pages that print it, Today, the printed card and the report are drawn and read in
 * `a-level-match-reads-the-same-on-every-screen.test.tsx`.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const { meetingsFor } = await import("../services/head-to-head");

const COUNTBACK: MatchTiebreakKey[] = ["last-9", "last-6", "last-3", "last-1"];
const round = (over: Partial<TermsInput>): TermsInput => ({
  format: "Match Play", type: "Round Robin", holes: 18, nine: "full", scoringBasis: "net", handicapAllowance: 0, countBest: 0,
  tiebreakers: DEFAULT_TIEBREAKERS, matchTie: [], cupHolder: "", cutAfter: null, carryAfter: null, netCountback: "fractions", countbackRounds: "one round",
  ...over,
});
const TIE_LINES = ["Ties", "A level match", "If the cup is level", "Net countback"];
/** The lines about a level finish, as the page prints them: "Ties: Extra holes from the 1st, hole by hole." */
const ties = (over: Partial<TermsInput>) => tournamentTerms(round(over)).filter((t) => TIE_LINES.includes(t.label)).map((t) => `${t.label}: ${t.value}`);
const allowance = (over: Partial<TermsInput>) => tournamentTerms(round(over)).find((t) => t.label === "Handicap allowance")?.value;

const NET_EXTRA = "Ties: Extra holes from the 1st, hole by hole. Strokes are given as in the round.";
const HALVED = "Ties: A level match is halved: half a point each.";
const CARD = "Ties: Countback: last 9, 6 and 3 holes, then the final hole. A tie after that is shared.";
/** The table's steps, as the club has them by default: the first of them is enough to know the line by. */
const TABLE = /^Ties: Head-to-head result, then /;

/** The shape, its round, and the lines it prints, in order. */
const SHAPES: [string, Partial<TermsInput>, (string | RegExp)[]][] = [
  ["a net medal", { type: "Stroke Play Round", format: "Stroke Play" }, [CARD, "Net countback: With ½, ⅓, ⅙ and 1/18 of the playing handicap off."]],
  ["a gross medal", { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" }, [CARD]],
  ["a Stableford", { type: "Stroke Play Round", format: "Stableford" }, [CARD]],
  ["a knockout, net", { type: "Bracket Stage" }, [NET_EXTRA]],
  ["a knockout, gross", { type: "Bracket Stage", scoringBasis: "gross" }, ["Ties: Extra holes from the 1st, hole by hole."]],
  ["a knockout of pairs", { type: "Bracket Stage", format: "Four-Ball" }, [NET_EXTRA]],
  ["a knockout still stored on strokes", { type: "Bracket Stage", format: "Stroke Play" }, [NET_EXTRA]],
  ["a knockout over the back nine", { type: "Bracket Stage", holes: 9, nine: "back" }, ["Ties: Extra holes from the 10th, hole by hole. Strokes are given as in the round."]],
  ["a knockout over the front nine", { type: "Bracket Stage", holes: 9, nine: "front" }, [NET_EXTRA]],
  ["a single match, net", { type: "Single Match Stage" }, [NET_EXTRA]],
  ["a single match, gross", { type: "Single Match Stage", scoringBasis: "gross" }, ["Ties: Extra holes from the 1st, hole by hole."]],
  ["a round robin", { type: "Round Robin" }, [TABLE, "A level match: Stays halved"]],
  ["a round robin counted back", { type: "Round Robin", matchTie: COUNTBACK }, [TABLE, "A level match: Card countback: last 9, 6, 3, then the last hole"]],
  ["a nine-hole round robin counted back", { type: "Round Robin", holes: 9, matchTie: COUNTBACK.slice(1) }, [TABLE, "A level match: Card countback: last 6, 3, then the last hole"]],
  ["a round robin played off", { type: "Round Robin", matchTie: ["sudden-death"] }, [TABLE, "A level match: A sudden-death play-off"]],
  ["a league's week of pairs, whose sides are never counted back", { type: "Round Robin", format: "Four-Ball", matchTie: COUNTBACK }, [TABLE, "A level match: Stays halved"]],
  ["a round robin scored on its cards", { type: "Round Robin", format: "Stroke Play", scoringBasis: "gross" }, [CARD]],
  ["a cup's singles", { type: "Team Session" }, [HALVED]],
  ["a cup's four-balls", { type: "Team Session", format: "Four-Ball" }, [HALVED]],
  ["a cup with a holder", { type: "Team Session", cupHolder: "zz Blues" }, [HALVED, "If the cup is level: zz Blues hold the cup and keep it."]],
];

describe("the rules pages print the tie rule of the round's own shape", () => {
  it.each(SHAPES)("%s", (_, over, expected) => {
    const said = ties(over);
    expect(said).toHaveLength(expected.length);
    expected.forEach((line, i) => (typeof line === "string" ? expect(said[i]).toBe(line) : expect(said[i]).toMatch(line)));
  });

  it("no shape prints another's, whatever the event has stored for the others", () => {
    const everything = { matchTie: COUNTBACK, cupHolder: "zz Blues" };
    const ALL = { table: /Head-to-head/, extra: /Extra holes/, cup: /half a point each|hold the cup/, card: /Countback: last/, match: /^A level match/m };
    const own: Record<string, (keyof typeof ALL)[]> = {
      "Round Robin": ["table", "match"], "Stroke Play Round": ["card"], "Single Match Stage": ["extra"], "Bracket Stage": ["extra"], "Team Session": ["cup"],
    };
    expect(STAGE_TYPES.filter(isPlayingRound).sort(), "CONTROL: every kind of round is in the table").toEqual(Object.keys(own).sort());
    for (const key of Object.keys(own)) {
      const said = ties({ ...everything, type: key, format: key === "Stroke Play Round" ? "Stroke Play" : "Match Play" }).join("\n");
      for (const what of Object.keys(ALL) as (keyof typeof ALL)[]) expect(ALL[what].test(said), `${key}, ${what}`).toBe(own[key].includes(what));
    }
  });

  it("a knockout's and a cup's line cite match play, and a table's line the committee's way of deciding", () => {
    const cites = (over: Partial<TermsInput>) => tournamentTerms(round(over)).filter((t) => TIE_LINES.includes(t.label)).map((t) => t.rule);
    expect(cites({ type: "Bracket Stage" })).toEqual(["matchPlay"]);
    expect(cites({ type: "Team Session" })).toEqual(["matchPlay"]);
    expect(cites({ type: "Round Robin" })).toEqual(["decidingTies", "matchPlay"]);
  });

  it("every sentence of it is short enough for a phone: under twelve words", () => {
    for (const [name, over] of SHAPES.filter(([, o]) => o.type !== "Round Robin"))
      for (const line of [...ties(over), over.format ? "" : (allowance(over) ?? "")])
        for (const sentence of line.replace(/^[^:]+: /, "").split(/[.!?]\s/)) expect(sentence.split(/\s+/).length, `${name}: ${sentence}`).toBeLessThan(12);
  });
});

/** The half that settles it: the page's words are only true while these are. */
describe("what a level match does, by the kind of round", () => {
  it("is extra holes in a knockout or a single match, halved in a cup, and the club's answer in a round robin", () => {
    expect(["Bracket Stage", "Single Match Stage", "Team Session", "Round Robin"].map(levelMatchIs)).toEqual(["extra-holes", "extra-holes", "halved", "countback"]);
    expect(["Bracket Stage", "Single Match Stage", "Team Session"].map((t) => levelMatchSteps(t, COUNTBACK))).toEqual([[], [], []]);
    expect(levelMatchSteps("Round Robin", COUNTBACK)).toEqual(COUNTBACK);
    // Carried on, hole by hole: always in the first two, never in a cup, and in a round robin where the club's steps come to it.
    const carriedOn = (steps: MatchTiebreakKey[]) => ["Bracket Stage", "Single Match Stage", "Team Session", "Round Robin"].map((t) => levelMatchPlaysOn(t, steps));
    expect([carriedOn([]), carriedOn(["last-9", "last-1"]), carriedOn(["last-9", "sudden-death"])]).toEqual([
      [true, true, false, false],
      [true, true, false, false],
      [true, true, false, true],
    ]);
    // Halved before the sudden death: the steps stop there, so a round robin's match is left level and nobody plays on.
    expect([carriedOn(["halved", "sudden-death"]), carriedOn(["last-9", "sudden-death", "halved"])]).toEqual([
      [true, true, false, false],
      [true, true, false, true],
    ]);
  });

  describe("two members' record against each other", () => {
    beforeEach(() => {
      for (const k of Object.keys(fake.db)) fake.db[k] = [];
    });
    /** Level after eighteen: b1 won the first hole and a1 the last, so a countback gives it to a1. */
    const LEVEL = JSON.stringify(["B", ...Array(16).fill("H"), "A"]);
    const met = async (type: string) => {
      seed(fake, { event: { format: "match", matchTiebreakers: JSON.stringify(COUNTBACK) }, stage: { type, format: "Match Play", lineupPublished: true }, flights: ["A", "B"] });
      fake.db.Scorecard = [];
      fake.add("Match", { eventId: "e", stageId: "s0", groupId: "A", round: 1, playerAId: "a1", playerBId: "b1", holes: LEVEL, scoreStatus: "approved" });
      return (await meetingsFor("o", "m-a1")).map((m) => m.winner);
    };
    it("a level cup single is halved, as the cup scored it, though the club counts its round robins back", async () => {
      expect(await met("Team Session")).toEqual([null]);
      expect(await met("Single Match Stage")).toEqual([null]);
      expect(await met("Round Robin"), "CONTROL: the round robin is counted back").toEqual(["m-a1"]);
    });
  });
});

describe("a net round of singles matches says its allowance", () => {
  const SINGLES = ["Round Robin", "Bracket Stage", "Single Match Stage", "Team Session"];
  it.each(SINGLES)("%s: the Rules' 100%%, or the committee's figure; and nothing where it is gross", (type) => {
    expect(allowance({ type })).toBe("100% of course handicap. The higher handicap gets the difference.");
    expect(allowance({ type, handicapAllowance: 90 })).toBe("90% of course handicap, set by the committee. The higher handicap gets the difference.");
    expect(allowance({ type, scoringBasis: "gross" })).toBeUndefined();
    expect(allowance({ type, scoringBasis: "gross", handicapAllowance: 90 }), "a figure left on a gross match").toBeUndefined();
  });

  it("CONTROL: a medal and a round of pairs keep their own line", () => {
    expect(allowance({ type: "Stroke Play Round", format: "Stroke Play" })).toBe("95% of course handicap");
    expect(allowance({ type: "Bracket Stage", format: "Four-Ball" })).not.toMatch(/The higher handicap/);
    expect(allowance({ type: "Bracket Stage", format: "Four-Ball" })).toBeDefined();
  });

  it("a gross match has a figure for nobody, whoever asks", () => {
    const stage = { format: "Match Play", type: "Bracket Stage", scoringBasis: "net", handicapAllowance: 0 };
    expect(singlesMatchAllowance(stage)).toMatchObject({ allowance: 100, overridden: false });
    const gross = { ...stage, scoringBasis: "gross" };
    expect([isSinglesMatchRound(gross), singlesMatchAllowance(gross)]).toEqual([true, null]);
  });
});

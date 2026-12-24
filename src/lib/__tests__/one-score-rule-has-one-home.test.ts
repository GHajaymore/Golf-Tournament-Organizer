import { readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { KEPT_FROM_READS } from "@/lib/db";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/** The setting is read, and no client is made. */
vi.mock("@prisma/client", () => ({ PrismaClient: class {} }));

/**
 * WHICH SAVE IS THE NEWER ONE IS ASKED IN ONE PLACE (24 Dec 2026): `domain/save-order.ts`, and there alone.
 *
 * Four writers keep a score (a stroke card, a match's card, a side's card, a tapped match), a dozen doors lead to them, and each
 * had its own answer to a save that arrives late. So this refuses a second copy of the rule, a write of a score that neither
 * stamps it nor is named here with why, and a column of the rule read where a browser could be handed it.
 */
const ROOT = process.cwd();
const HOME = "src/lib/domain/save-order.ts";
/** Reads a page's order where it is posted, and makes the stamps the writers store. */
const DOOR = "src/lib/services/save-order.ts";

/** The files that name the columns in a read or a write, and those that ask the rule. A new door goes through one of these. */
const NAME_THE_COLUMNS = [
  "src/app/actions/play.ts",
  "src/app/actions/tournament.ts",
  "src/lib/db.ts",
  "src/lib/services/match-side-card.ts",
  "src/lib/services/match-started-from.ts",
  "src/lib/services/save-order.ts",
  "src/lib/services/scorecard-write.ts",
  "src/lib/services/tapped-holes-write.ts",
  "src/lib/services/team-card-write.ts",
];
const ASK_THE_RULE = [
  "src/lib/services/match-side-card.ts",
  "src/lib/services/scorecard-write.ts",
  "src/lib/services/tapped-holes-write.ts",
  "src/lib/services/team-card-write.ts",
];

/**
 * Writes of a score that say nothing of the rule: how many, and why the score they leave is judged rightly all the same. None of
 * them leaves a stamp behind that the hole does not hold, for a stamp is believed only with its own value.
 */
const KNOWS_NOTHING_OF_IT: Record<string, { writes: number; why: string }> = {
  "src/app/actions/tournament.ts: importScores": { writes: 3, why: "a file of results goes over what is there, as its screen says" },
  "src/app/actions/tournament.ts: importTeamScores": { writes: 1, why: "the same, for a side's cards" },
  "src/app/actions/tournament.ts: clearRoundScores": { writes: 2, why: "an organizer empties a round, naming all it shows; the cards that come back are new rows" },
  "src/app/actions/tournament.ts: forfeitMatch": { writes: 1, why: "a concession: who gave the match up, and no hole is written" },
  "src/app/actions/league.ts: markAbsentPair": { writes: 1, why: "a pair that did not come: no hole was played" },
  "src/app/actions/league.ts: setLeagueSettings": { writes: 1, why: "the same matches, when the club changes what an absence is worth" },
  "src/lib/services/cup-lineup.ts: roundHolesOn": { writes: 2, why: "a round's length, while nothing is recorded in it" },
  "src/lib/services/match-from-cards.ts: storeFromCards": { writes: 1, why: "worked from the stroke cards, which keep their own order" },
  "src/lib/services/match-from-cards.ts: moveMatchTo": { writes: 1, why: "where it is played; the holes are worked again from the cards" },
  "src/lib/services/match-from-cards.ts: workAgainOnTheNewCard": { writes: 1, why: "a course card corrected: worked again from the cards" },
  "src/lib/services/match-started-from.ts: ruleOnTheCard": { writes: 1, why: "an entry kept under scores is put back beside the card, whose save is the one in order" },
  "src/lib/services/round-course-put-right.ts: chooseTheCourseItWasPlayedOn": { writes: 1, why: "worked again from the cards, on the course they were played on" },
  "src/lib/services/round-venue.ts: nameWhereAResultWasPlayed": { writes: 1, why: "where it is played, never a hole" },
  "src/lib/services/round-venue.ts: writeRoundVenue": { writes: 1, why: "where it is played, never a hole" },
  "src/lib/services/regroup.ts: generateCutRound": { writes: 1, why: "blank cards for a round just drawn: new rows" },
  "src/lib/services/stroke-cut.ts: applyStrokeCut": { writes: 1, why: "blank cards for the players who made the cut: new rows" },
};

const WRITE = /\b[A-Za-z_$][\w$]*\.(scorecard|matchScorecard|teamScorecard|match)\.(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert)\s*\(/g;
const FUNCTION = /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\(/gm;

/** From an opening bracket to the one that closes it, whatever strings are between. */
function inBrackets(src: string, open: number): string {
  let depth = 0;
  let quote = "";
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    if (quote !== "") {
      if (c === "\\") i += 1;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "{" || c === "[") depth += 1;
    else if (c === ")" || c === "}" || c === "]") {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return src.slice(open);
}

/** A write without its `where`: what is put in the row. */
function dataOf(call: string): string {
  const where = /\bwhere\s*:\s*\{/.exec(call);
  return where === null ? call : call.replace(inBrackets(call, where.index + where[0].length - 1), () => "{}");
}
/** On a card, its strokes. On a match, its holes, or a row handed over whole; a match just made has none. */
const isAScore = (model: string, verb: string, data: string): boolean =>
  model === "match" ? !verb.startsWith("create") && /\bholes\s*:|\.\.\.(?!STAMPED\b|\()|\bdata\s*:\s*[a-z]/.test(data) : /\bstrokes\s*:/.test(data);
const STAMPS = /\bsends\b|\bstampsOf(?:TheFirst)?\(/;

/** Every write of a score in a source, by the top-level function it is in, and whether it stamps what it writes. */
function scoresWrittenIn(src: string): { inFunction: string; stamps: boolean }[] {
  const names = [...src.matchAll(FUNCTION)].map((m) => ({ at: m.index, name: m[1] ?? m[2] }));
  return [...src.matchAll(WRITE)].flatMap((m) => {
    const data = dataOf(inBrackets(src, m.index + m[0].length - 1));
    if (!isAScore(m[1], m[2], data)) return [];
    return [{ inFunction: names.filter((f) => f.at < m.index).at(-1)?.name ?? "", stamps: STAMPS.test(data) }];
  });
}

/** What only the rule does: read a stored column, name a hole that is not in, or weigh a page's press or the number it had heard. */
const A_COPY = /JSON\.parse\([^)]*\bsends\b|\bnotIn\s*\.push\(|\b(?:from|said|page|order)\??\.(?:n|seen)\b/;
const NAMES_A_COLUMN = /\bsends\s*:\s*(?:true|false)\b/;

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const sources = new Map<string, string>();
beforeAll(() => {
  for (const file of sourceFiles("src")) sources.set(file, readSource(file));
}, WHOLE_TREE_SWEEP_TIMEOUT);
const filesWhere = (test: RegExp): string[] => [...sources].filter(([, src]) => test.test(src)).map(([file]) => file).sort();

describe("which save is the newer one is asked in one place", () => {
  it("nobody else reads a stored order, or weighs one", () => {
    expect(filesWhere(A_COPY), "a second copy of the rule: ask `judgeSave` or `orderOfTheWhole` (`domain/save-order.ts`)").toEqual([HOME, DOOR]);
  });

  it("CONTROL: the sweep knows a copy when it sees one", () => {
    for (const copy of ["JSON.parse(card.sends)", "notIn.push(i)", "if (page.n[i] === null)", "stamp.no > from.seen", "said?.seen"]) expect(copy, copy).toMatch(A_COPY);
    for (const other of ["drawn.seen", "asDrawn(input.seen, row)", "JSON.parse(card.strokes)", "facts.send(sends, save)"]) expect(other, other).not.toMatch(A_COPY);
  });

  it("the four writers ask it, each once a save, and a Final result and a Clear ask it of the whole match", () => {
    expect(filesWhere(/\bjudgeSave\(/).filter((file) => file !== HOME)).toEqual(ASK_THE_RULE);
    expect(filesWhere(/\borderOfTheWhole\(/).filter((file) => file !== HOME)).toEqual([DOOR]);
    expect(filesWhere(/\bpressInOrder\(/).filter((file) => file !== DOOR)).toEqual(["src/app/actions/play.ts", "src/app/actions/tournament.ts"]);
  });

  it("every order that is posted goes through `pageOf`, which reads it once and never hands on the name it was sent with", () => {
    expect(filesWhere(/\bcleanSaveFrom\(/)).toEqual([HOME, DOOR]);
    const pageOf = sources.get(DOOR)!;
    expect(pageOf).toMatch(/\bkey: `\$\{short\(/);
    expect(pageOf.match(/\bfrom\.p\b/g), "the one place the name is read").toHaveLength(1);
  });
});

describe("a door that is told an order hands it on", () => {
  /** An exported function's text, its arguments with it. */
  const door = (file: string, name: string): string => {
    const src = sources.get(file)!;
    const at = src.indexOf(`export async function ${name}(`);
    return at < 0 ? "" : src.slice(at, src.indexOf("\n}\n", at));
  };
  const DESK = "src/app/actions/tournament.ts";
  const CODE = "src/app/actions/play.ts";

  it("the signed-in doors: each is told `from`, and hands it to the next door or to a writer, every way through it", () => {
    const told = { saveMatchHoles: 2, applyMatchResult: 1, keepMyMatchHoles: 1, keepMyMatchResult: 1, keepMyMatchCard: 2, clearMatch: 1, saveMatchScorecard: 1, saveTeamScorecard: 1 };
    const names = [...sources.get(DESK)!.matchAll(/^export async function (\w+)\(/gm)].map((m) => m[1]);
    expect(names.filter((name) => /^ {2}from\?: unknown,$/m.test(door(DESK, name))).sort()).toEqual(Object.keys(told).sort());
    for (const [name, times] of Object.entries(told)) {
      expect(door(DESK, name).match(/, from\)|\{ from, writer: writerOf\(session\) \}/g) ?? [], name).toHaveLength(times);
    }
    expect(door(DESK, "saveScorecard")).toContain("order: { from: says?.from, writer: writerOf(session) }");
    expect(door(DESK, "saveScorecards"), "several cards in one request, each with its own").toContain("from: card?.from }");
    expect(door(DESK, "saveTeamScorecards")).toMatch(/^\s*c\?\.from,$/m);
  });

  it("the four doors of a round code: a tapped match, a result, a stroke card and a match's card", () => {
    expect(["savePlayMatchHoles", "savePlayMatchResult", "savePlayCard", "savePlayMatchCard"].filter((name) => !/\{ from: opts\??\.from, writer: codeWriter\(session\) \}/.test(door(CODE, name)))).toEqual([]);
  });
});

describe("every write of a score stamps it, or is named with why it need not", () => {
  it("in every file that writes one", () => {
    const without = new Map<string, number>();
    let stamping = 0;
    for (const [file, src] of sources) {
      for (const write of scoresWrittenIn(src)) {
        if (write.stamps) stamping += 1;
        else without.set(`${file}: ${write.inFunction}`, (without.get(`${file}: ${write.inFunction}`) ?? 0) + 1);
      }
    }
    const named = Object.fromEntries(Object.entries(KNOWS_NOTHING_OF_IT).map(([where, { writes }]) => [where, writes]));
    expect(Object.fromEntries(without), "a score written with no stamp: spread `stampsOf(…)` in its data, or name it here with why").toEqual(named);
    expect(stamping, "CONTROL: the sweep reads the writers that do").toBeGreaterThanOrEqual(15);
  });
});

describe("the columns of the rule stay at the club", () => {
  /** The models of the schema that have a column, by the client's name for them. */
  const modelsWith = (column: string): string[] =>
    [...readSource("prisma/schema.prisma").matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)]
      .filter(([, , body]) => new RegExp(`^\\s*${column}\\s`, "m").test(body))
      .map(([, name]) => name[0].toLowerCase() + name.slice(1))
      .sort();

  it("every table that keeps an order leaves it out of a read that does not name it, at both clients", () => {
    expect(modelsWith("sends")).toEqual(["match", "matchScorecard", "scorecard", "teamScorecard"]);
    expect(Object.entries(KEPT_FROM_READS).filter(([, kept]) => kept.sends).map(([model]) => model).sort()).toEqual(modelsWith("sends"));
    const db = sources.get("src/lib/db.ts")!;
    expect(db.match(/new PrismaClient\(/g)).toHaveLength(2);
    expect(db.match(/\bomit: KEPT_FROM_READS\b/g)).toHaveLength(2);
  });

  it("the write number that came with it is left out too, where nothing read it before", () => {
    expect(KEPT_FROM_READS.scorecard.writeNo && KEPT_FROM_READS.teamScorecard.writeNo).toBe(true);
  });

  it("only the writers name a column, and never a page or a component", () => {
    expect(filesWhere(NAMES_A_COLUMN)).toEqual(NAME_THE_COLUMNS);
    expect(NAME_THE_COLUMNS.filter((file) => file.endsWith(".tsx") || file.includes("/components/"))).toEqual([]);
  });
});

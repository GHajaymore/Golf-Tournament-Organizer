import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { figuresOf, givesAScore, ordersOf, orderWords, PAIRS, PLAYED_ON, RULINGS, SILENCES, TRIPLES, WAITING, worked } from "./late-saves-worked-by-hand";
import { DOORS, KINDS, WRITERS, type Writer } from "./score-writers";
import { readSource } from "./source";

/**
 * NOTHING WRITES A SCORE WITHOUT BEING IN THE LIST THE TABLE OF LATE SAVES IS MADE FROM (QA, 26 Dec 2026). The list is `score-writers.ts`; the
 * table is `every-late-save-in-every-order.audit.test.ts`. So `src` is swept for every write to the four tables a hole's score is kept in,
 * by whatever name its client goes, and in SQL too. What it cannot see: a row that goes with its round or its tournament (a cascade), and a
 * table handed on under another name.
 */
const TABLES = "match|scorecard|matchScorecard|teamScorecard";
const WRITES = new RegExp(`\\.\\s*(?:${TABLES})\\s*\\.\\s*(?:create|createMany|createManyAndReturn|upsert|update|updateMany|updateManyAndReturn|delete|deleteMany)\\s*\\(`);
const IN_SQL = /(?:UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+"(?:Match|Scorecard|MatchScorecard|TeamScorecard)"/i;
/** Something said at the left edge of a file: a function, or a constant that may be one. */
const SAID_AT_THE_EDGE = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s*|const\s+|let\s+|class\s+)([A-Za-z_$][\w$]*)/;

/** `path#name` of everything in these files that writes one of the four tables. A write outside anything named is `path#(the file)`. */
export function writersOfAScore(files: Record<string, string>): string[] {
  const found = new Set<string>();
  for (const [path, source] of Object.entries(files)) {
    let name = "(the file)";
    let body = "";
    const close = () => {
      if (WRITES.test(body) || IN_SQL.test(body)) found.add(`${path}#${name}`);
      body = "";
    };
    for (const line of source.split("\n")) {
      const said = SAID_AT_THE_EDGE.exec(line);
      if (said) {
        close();
        name = said[1];
      }
      body += `${line}\n`;
    }
    close();
  }
  return [...found].sort();
}

const allOfSrc = (): Record<string, string> =>
  Object.fromEntries(
    readdirSync("src", { recursive: true, encoding: "utf8" })
      .map((path) => `src/${path.replaceAll("\\", "/")}`)
      .filter((path) => /\.tsx?$/.test(path) && !path.includes("__tests__"))
      .map((path) => [path, readSource(path)]),
  );

describe("every writer of a score is in the one list", () => {
  const found = writersOfAScore(allOfSrc());

  it("CONTROL: the sweep finds the writers it is about, and planted ones by any road", () => {
    for (const known of [
      "src/lib/services/scorecard-write.ts#swapCard",
      "src/lib/services/tapped-holes-write.ts#writeTappedHoles",
      "src/lib/services/team-card-write.ts#writeTeamCard",
      "src/app/actions/tournament.ts#importScores",
      "src/app/actions/tournament.ts#clearRoundScores",
    ]) expect(found).toContain(known);
    expect(
      writersOfAScore({
        "a.ts": "export async function zzOne() {\n  await db\n    .match\n    .update({});\n}",
        "b.ts": "const zzTwo = async (anyName) => {\n  await anyName.scorecard.deleteMany({});\n};",
        "c.ts": 'export async function zzThree(tx) {\n  await tx.$executeRaw`UPDATE "Match" SET holes = 1`;\n}',
        "d.ts": "await prisma.teamScorecard.create({});",
        "e.ts": "export async function zzReads(tx) {\n  await tx.match.findMany({});\n  await tx.matchPlay.update({});\n}",
      }),
    ).toEqual(["a.ts#zzOne", "b.ts#zzTwo", "c.ts#zzThree", "d.ts#(the file)"]);
  });

  it("each one in src has its place in the list", () => {
    const missing = found.filter((key) => !(key in WRITERS));
    expect(missing, "a new writer of a score: say in score-writers.ts which kind it is played as, or the fact that keeps it off the table").toEqual([]);
  });

  it("nothing stays in the list once it is gone, or writes no score table any more", () => {
    expect(Object.keys(WRITERS).filter((key) => !found.includes(key))).toEqual([]);
  });

  it("each is played, or says why not, or that it is still to be", () => {
    const entries: [string, Writer][] = Object.entries(WRITERS);
    for (const [key, writer] of entries) expect("as" in writer ? writer.as.length > 0 : ("not" in writer ? writer.not : writer.later).length > 20, key).toBe(true);
    const played = new Set(entries.flatMap(([, writer]) => ("as" in writer ? writer.as : [])));
    expect(KINDS.filter((kind) => !played.has(kind)), "a kind that no writer in src is").toEqual([]);
  });

  it("the table presses each door the list names", () => {
    const table = readSource("src/lib/__tests__/every-late-save-in-every-order.audit.test.ts");
    const pressed = new Set([...table.matchAll(/\b(?:desk|play)\.(\w+)\(/g)].map((m) => m[1]));
    const named = new Set(KINDS.flatMap((kind) => DOORS[kind]));
    expect([...named].filter((door) => !pressed.has(door)), "named and never pressed").toEqual([]);
    expect([...pressed].filter((door) => !named.has(door)), "pressed and not named").toEqual([]);
  });
});

describe("the rows come from the list, and none is left out", () => {
  it("every kind meets every kind, itself too, both ways round, in the three orders two saves can come in", () => {
    expect(PAIRS).toHaveLength(KINDS.length * KINDS.length * 3);
    expect(new Set(PAIRS.map((row) => JSON.stringify(row))).size).toBe(PAIRS.length);
    // Counted another way: a press comes before its save, and the presses are in turn. Of the 4! orders of two presses and two saves that leaves 3, and of 6! it leaves 15.
    expect([ordersOf(2).length, ordersOf(3).length]).toEqual([3, 15]);
    expect(TRIPLES.length % 15).toBe(0);
  });
  it("each ruling, each question for the panel and each thing waited for is met by some row", () => {
    const met = PLAYED_ON.flatMap(({ surface, rows }) => rows.map((row) => worked(row, surface)));
    expect(Object.keys(RULINGS).filter((name) => !met.some((w) => (w.because as string[]).includes(name)))).toEqual([]);
    expect(Object.keys(SILENCES).filter((name) => !met.some((w) => (w.silent as string[]).includes(name)))).toEqual([]);
    expect(Object.keys(WAITING).filter((name) => !met.some((w) => (w.waits as string[]).includes(name)))).toEqual([]);
  });
});

/** The four rules asked of each worked answer from outside: of what was pressed, what each press was told, and the card at the end, and of nothing in between. */
describe("the answers worked by hand keep the four rules", () => {
  for (const { surface, rows } of PLAYED_ON) {
    it(`${surface.name}: ${rows.length} rows`, () => {
      for (const row of rows) {
        const { verdicts, card, signed, because } = worked(row, surface);
        const name = `${row.kinds.join(", ")}: ${orderWords(row)}`;
        const came = (i: number) => row.steps.findIndex((step) => step.at === "in" && step.i === i);
        const takesAway = (i: number) => row.kinds[i] === "clear" || row.kinds[i] === "redraw";
        // 1 and 3: on the hole they all want stands the last press that was not refused. An older one stands only over a press that said nothing new.
        // A save sent again may have been stored the first time, whatever it is told the second.
        const standsAt = (stored: (i: number) => boolean) => {
          const last = row.kinds.reduce((found, kind, i) => (stored(i) && (givesAScore(kind) || takesAway(i)) ? i : found), -1);
          return last < 0 ? surface.base[0] : takesAway(last) ? null : figuresOf(last, row, surface).get(0);
        };
        const either = [standsAt((i) => verdicts[i] !== "told"), standsAt((i) => verdicts[i] !== "told" || row.kinds[i] === "retry")];
        if (!because.includes("THE_SAME_AGAIN")) expect(either, `rules 1 and 3, ${name}`).toContain(card[0]);
        // 2: a card signed stays signed, and as it was, unless a press the rulings allow came in after it.
        row.kinds.forEach((kind, i) => {
          if (kind !== "signing" || verdicts[i] !== "in") return;
          const after = row.kinds.filter((_, j) => came(j) > came(i) && verdicts[j] === "in" && j !== i);
          expect(after.filter((k) => k !== "desk" && k !== "file" && k !== "clear" && k !== "redraw" && k !== "signing"), `rule 2, ${name}`).toEqual([]);
          if (after.length === 0) expect(signed, `rule 2, ${name}`).toBe(true);
        });
        // 4: a press said to be in is on its own hole at the end, unless the card was taken away by somebody whose press came in after it.
        row.kinds.forEach((kind, i) => {
          if (!givesAScore(kind) || verdicts[i] !== "in") return;
          const gone = row.kinds.some((_, j) => takesAway(j) && verdicts[j] === "in" && came(j) > came(i));
          expect(card[i + 1], `rule 4, ${name}`).toBe(gone ? null : figuresOf(i, row, surface).get(i + 1));
        });
      }
    });
  }
});

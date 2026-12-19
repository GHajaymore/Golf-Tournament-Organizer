import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * EVERY WRITE OVER A MATCH ASKS FOR THE ROW IT READ (19 Dec 2026; the rule is `domain/match-started-from.ts`).
 *
 * Two phones held one match. One entered the result; the other's older save wrote over it, because the write named the match
 * and not the row it had read. Each door that was found was cured by itself, and the next one had the fault again.
 *
 * So every `match.update`, `updateMany` and `upsert` in `src` has `asRead(...)` in its own `where`, or is named here with what
 * it asks instead. A new writer is red the day it lands. What each refusal does to real rows: `a-save-names-its-match.audit.test.ts`.
 */
const ROOT = process.cwd();

/** Writers that do not use `asRead`: `file: function`, how many writes it has, and what holds each. */
const ASKS_ANOTHER_WAY: Record<string, { writes: number; why: string }> = {
  "src/app/actions/play.ts: savePlayMatchResult": { writes: 1, why: "a typed result asks `resultOver` of the holes and the mark, loses to a sign-off in the write, and says what landed (`landedMeanwhile`)" },
  "src/app/actions/tournament.ts: applyMatchResult": { writes: 1, why: "the same question at the desk (`resultOver`, `landedMeanwhile`)" },
  "src/lib/services/tapped-holes-write.ts: writeTappedHoles": { writes: 1, why: "its own compare: the holes, the concession and no sign-off, after a Final result is refused by `readResultOnly`" },
  "src/app/actions/league.ts: markAbsentPair": { writes: 1, why: "its own compare: the holes, the concession and who was absent, as read" },
  "src/app/actions/league.ts: setLeagueSettings": { writes: 1, why: "only a match nobody turned up for, compared on the holes, the concession and who was absent" },
  "src/app/actions/tournament.ts: importScores": { writes: 1, why: "a file of results replaces what is there, as its screen says; its holes and cards do use `asRead`" },
  "src/app/actions/tournament.ts: clearRoundScores": { writes: 1, why: "an organizer empties a round: the press names every score its page showed, and one it did not name refuses the clear under the lock (`scoreMarks`)" },
  "src/lib/services/cup-lineup.ts: roundHolesOn": { writes: 2, why: "a round's length and the nine a match follows: every match row is held, and one begun refuses it" },
  "src/app/actions/tournament.ts: redrawSingleMatch": { writes: 1, why: "who plays, never a result: the row is held, and a match begun stands" },
  "src/lib/services/knockout-result.ts: syncThirdPlace": { writes: 1, why: "who plays, never a result" },
  "src/lib/services/round-venue.ts: writeRoundVenue": { writes: 1, why: "where it is played, never a result" },
  "src/app/actions/courses.ts: setEventCourses": { writes: 1, why: "where it is played: the course has left the tournament" },
};

const WRITE = /\b[A-Za-z_$][\w$]*\.match\.(?:update|updateMany|updateManyAndReturn|upsert)\s*\(/g;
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

/** The `where` of one write: what is asked of the row, never what is put in it. */
function whereOf(call: string): string {
  const at = call.search(/\bwhere\s*:/);
  return at === -1 ? "" : inBrackets(call, call.indexOf("{", at));
}

/** Every write of a match in a source: the top-level function it is in, and whether its `where` asks for the row that was read. */
function matchWritesIn(src: string): { inFunction: string; asks: boolean }[] {
  const names = [...src.matchAll(FUNCTION)].map((m) => ({ at: m.index, name: m[1] ?? m[2] }));
  return [...src.matchAll(WRITE)].map((m) => ({
    inFunction: names.filter((f) => f.at < m.index).at(-1)?.name ?? "",
    asks: /\basRead\s*\(/.test(whereOf(inBrackets(src, m.index + m[0].length - 1))),
  }));
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("every write over a match asks for the row it read", () => {
  it(
    "with `asRead` in its own where, or it is named with what it asks instead",
    () => {
      const without = new Map<string, number>();
      let asking = 0;
      for (const file of sourceFiles("src")) {
        for (const write of matchWritesIn(readSource(file))) {
          if (write.asks) asking += 1;
          else without.set(`${file}: ${write.inFunction}`, (without.get(`${file}: ${write.inFunction}`) ?? 0) + 1);
        }
      }
      const named = Object.fromEntries(Object.entries(ASKS_ANOTHER_WAY).map(([where, { writes }]) => [where, writes]));
      expect(Object.fromEntries(without), "a write that names the match and not the row it read: spread `asRead(row)` in its where").toEqual(named);
      expect(asking, "CONTROL: the sweep reads the writers that do").toBeGreaterThanOrEqual(13);
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it("a Clear, and a result worked from its cards, ask the one question first", () => {
    const bodyOf = (file: string, name: string) => {
      const src = readSource(file).split("\r\n").join("\n");
      const at = src.indexOf(`async function ${name}(`);
      expect(at, `${file}: ${name}`).toBeGreaterThan(-1);
      return src.slice(at, src.indexOf("\n}\n", at));
    };
    const before = (body: string, asked: string, write: string) => {
      expect(body.indexOf(asked), asked).toBeGreaterThan(-1);
      expect(body.indexOf(write), write).toBeGreaterThan(body.indexOf(asked));
    };
    before(bodyOf("src/app/actions/tournament.ts", "clearMatch"), "whyNotCleared(", "match.updateMany(");
    before(bodyOf("src/lib/services/match-from-cards.ts", "storeFromCards"), "mayBeWorkedAgain(", "match.updateMany(");
  });

  it(
    "every save of a match's strokes asks it before the card is written, and not once for two",
    () => {
      const saves: Record<string, boolean[]> = {};
      for (const file of sourceFiles("src")) {
        const src = readSource(file);
        const writes = [...src.matchAll(/await\s+(?:writeMatchSideCard|writeTeamCard)\s*\(/g)];
        if (writes.length === 0) continue;
        const starts = [...src.matchAll(FUNCTION)].map((m) => m.index);
        saves[file] = writes.map((w, i) => {
          const from = Math.max(starts.filter((at) => at < w.index).at(-1) ?? 0, writes[i - 1]?.index ?? 0);
          return /await\s+strokesOverTheMatch\s*\(/.test(src.slice(from, w.index));
        });
      }
      expect(saves).toEqual({ "src/app/actions/play.ts": [true, true], "src/app/actions/tournament.ts": [true, true] });
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it("the desk and the knockout screen say which result they were drawn with", () => {
    const desk = readSource("src/components/ScoreEntryClient.tsx");
    expect(desk).toMatch(/\bsaveMatchScorecard\([^;]*matchesStartedFrom\(/);
    expect(desk).toMatch(/\bclearMatch\([^;]*matchesStartedFrom\(/);
    expect(desk, "a Clear names the stroke cards as well").toMatch(/\bclearMatch\([^;]*strokesStartedFrom\(/);
    expect(readSource("src/components/KnockoutTies.tsx")).toMatch(/\bclearMatch\([^;]*\.stands\b[^;]*\.strokes\b/);
    expect(readSource("src/app/(app)/entry/page.tsx"), "the play-off's, read with the list").toMatch(/strokes: strokesDrawn\(/);
  });

  it("CONTROL: a writer that asks only by id, or puts the row in its data, is seen, and one that asks is not", () => {
    const at = (where: string, data = "{ holes }") => `export async function keep(id: string) {\n  await prisma.match.updateMany({ where: ${where}, data: ${data} });\n}\n`;
    const asks = (src: string) => matchWritesIn(src);
    expect(asks(at("{ id, eventId }"))).toEqual([{ inFunction: "keep", asks: false }]);
    expect(asks(at("{ id }", "{ ...asRead(row), holes }"))).toEqual([{ inFunction: "keep", asks: false }]);
    expect(asks(at("{ id, ...asRead(row) }"))).toEqual([{ inFunction: "keep", asks: true }]);
    expect(asks('async function inner() {\n  await tx.match.update({ data: { holes: "[}" }, where: { id } });\n}\n')).toEqual([{ inFunction: "inner", asks: false }]);
    expect(asks("const save = async (id: string) => {\n  await db.match.upsert({ where: { id }, create: {}, update: {} });\n};\n")).toEqual([{ inFunction: "save", asks: false }]);
    expect(asks("await prisma.match.findMany({ where: { id } });\nawait prisma.matchScorecard.updateMany({ where: { id }, data: {} });\n")).toEqual([]);
  });
});

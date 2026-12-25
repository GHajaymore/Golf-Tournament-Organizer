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
  "src/app/actions/play.ts: savePlayMatchResult": { writes: 1, why: "a typed result asks `resultOver` of the holes and the mark and `concessionStands` of the concession, loses in the write to a sign-off and to a concession or an absence it had not read, and says what landed (`landedMeanwhile`)" },
  "src/app/actions/tournament.ts: applyMatchResult": { writes: 1, why: "the same questions at the desk (`resultOver`, `concessionStands`, `landedMeanwhile`), where staff may record over a sign-off" },
  "src/lib/services/tapped-holes-write.ts: writeTappedHoles": { writes: 1, why: "its own compare: the holes, the concession on the row and any kept beneath the scores, and no sign-off, after a Final result is refused by `readResultOnly`" },
  "src/app/actions/league.ts: markAbsentPair": { writes: 1, why: "its own compare: the holes, the concession and who was absent, as read" },
  "src/app/actions/league.ts: setLeagueSettings": { writes: 1, why: "only a match nobody turned up for, compared on the holes, the concession and who was absent" },
  "src/app/actions/tournament.ts: importScores": { writes: 1, why: "a file of results replaces the holes that are there, as its screen says, and leaves a concession standing: it asks `concessionStands` of the row and the write for the concession it read; its holes and cards do use `asRead`" },
  "src/app/actions/tournament.ts: clearRoundScores": { writes: 2, why: "an organizer empties a round: the press names every score its page showed, a result kept under a match's scores with them, and one it did not name refuses the clear under the lock (`scoreMarks`); and which course prices it (`courseKept`)" },
  "src/lib/services/cup-lineup.ts: roundHolesOn": { writes: 2, why: "a round's length and the nine a match follows: every match row is held, and one begun refuses it" },
  "src/lib/services/round-cards.ts: redrawMatchSides": { writes: 1, why: "who plays, never a result: the row is held, and a match begun stands" },
  "src/lib/services/round-venue.ts: writeRoundVenue": { writes: 1, why: "where it is played, never a result" },
  "src/lib/services/round-venue.ts: whatWasPlayedKeeps": { writes: 2, why: "the course a played match is said to be at, never a result" },
  "src/lib/services/round-venue.ts: putTheSetOnItsRounds": { writes: 1, why: "the tees it is played from, never a result" },
  "src/lib/services/round-venue.ts: nameWhereAResultWasPlayed": { writes: 1, why: "the course written down beside a result, which does not move" },
  "src/lib/services/round-course-put-right.ts: chooseTheCourseItWasPlayedOn": { writes: 2, why: "where it is played; the results it moves are its third write, and that one uses `asRead`" },
  "src/lib/services/round-handicap.ts: handicapsFollowAgain": { writes: 1, why: "which course prices it (`courseKept`), never a result" },
  "src/lib/services/card-kept.ts: keepACasualRoundsCard": { writes: 1, why: "where it is played: the card it was scored on is the round's own now" },
  "src/app/actions/courses.ts: setEventCourses": { writes: 1, why: "where it is played: the course has left the tournament" },
};

/**
 * Writers whose own `data` does not say what becomes of an entry kept under scores (`Match.under`): how many, and where it is
 * said, or why it is not touched. Every other write of a match sets it, so nothing kept outlives what was entered since.
 */
const SAYS_UNDER_ELSEWHERE: Record<string, { writes: number; why: string; says?: RegExp }> = {
  "src/app/actions/tournament.ts: forfeitMatch": { writes: 1, why: "in the one `data` both ways of the press share", says: /\bunder:\s*""/ },
  // A hole or a stroke ends an entry kept, or keeps it, and says what becomes of a concession beneath with it (`domain/concession-kept.ts`).
  "src/lib/services/tapped-holes-write.ts: writeTappedHoles": { writes: 1, why: "worked by the rule, and spread in as `wrote`", says: /\bwrote = \{[^\n]*\boverTheConcession\([\s\S]*\.\.\.wrote,/ },
  "src/app/actions/play.ts: savePlayMatchHoles": { writes: 1, why: "the same", says: /\bwrote = \{[^\n]*\boverTheConcession\([\s\S]*\.\.\.wrote,/ },
  "src/app/actions/tournament.ts: saveMatchHoles": { writes: 1, why: "the same, or the entry put back", says: /\bresult =[\s\S]*\bputBack\([\s\S]*\boverTheConcession\([\s\S]*\.\.\.result,/ },
  "src/app/actions/tournament.ts: importScores": { writes: 1, why: "the same, for a file of holes; its results empty it", says: /\bover = \{[^\n]*\boverTheConcession\([\s\S]*\.\.\.over,/ },
  "src/lib/services/match-from-cards.ts: storeFromCards": { writes: 1, why: "the same, with what `keptOnceWorked` keeps", says: /\bwrote = \{[^\n]*\boverTheConcession\([^\n]*\bentryUnder: under\b[\s\S]*\.\.\.wrote,/ },
  "src/lib/services/match-started-from.ts: ruleOnTheCard": { writes: 1, why: "the entry put back; its other write names it", says: /\bback = putBack\([\s\S]*\.\.\.back,/ },
  "src/app/actions/league.ts: markAbsentPair": { writes: 1, why: "`noResult` empties it, both ways", says: /\bnoResult\(/ },
  "src/lib/services/match-from-cards.ts: moveMatchTo": { writes: 1, why: "where it is played: kept through the move, with the holes worked there", says: /\basStored\(/ },
  "src/lib/services/match-from-cards.ts: workAgainOnTheNewCard": { writes: 1, why: "a card corrected: kept, with the holes worked on the new one", says: /\basStored\(/ },
  "src/lib/services/round-course-put-right.ts: chooseTheCourseItWasPlayedOn": { writes: 3, why: "where it is played, twice; and the results it moves, as `matchAtTheChosenCourse` worked them (`asStored`)" },
  "src/app/actions/tournament.ts: clearRoundScores": { writes: 1, why: "which course prices it; its other write is `noResult`" },
  "src/lib/services/round-venue.ts: whatWasPlayedKeeps": { writes: 2, why: "where it is played" },
  "src/lib/services/round-venue.ts: putTheSetOnItsRounds": { writes: 1, why: "the tees it is played from" },
  "src/lib/services/round-venue.ts: nameWhereAResultWasPlayed": { writes: 1, why: "where it is played, beside a result that does not move" },
  "src/lib/services/round-handicap.ts: handicapsFollowAgain": { writes: 1, why: "which course prices it" },
  "src/lib/services/card-kept.ts: keepACasualRoundsCard": { writes: 1, why: "where it is played" },
  "src/lib/services/cup-lineup.ts: roundHolesOn": { writes: 1, why: "the nine a match follows: where it is played" },
  "src/lib/services/round-venue.ts: writeRoundVenue": { writes: 1, why: "where it is played" },
  "src/app/actions/courses.ts: setEventCourses": { writes: 1, why: "where it is played: the course has left the tournament" },
  "src/lib/services/save-order.ts: keepThePress": { writes: 1, why: "which press was taken, beside a match that holds what it says already: nothing of the match moves (`domain/save-order.ts`)" },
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
/** One write with its `where` taken out: what is put in the row. */
const dataOf = (call: string): string => {
  const where = whereOf(call);
  return where === "" ? call : call.replace(where, () => "{}");
};
/** The three rows written whole by one function each, which set it themselves (their own tests say so), or the column by name. */
const SETS_UNDER = /\bunder\b|\b(?:noResult|absenceWritten|putBack)\(/;

/** Every write of a match in a source: the top-level function it is in, whether its `where` asks for the row that was read, and whether it says what it keeps. */
function matchWritesIn(src: string): { inFunction: string; asks: boolean; keeps: boolean }[] {
  const names = [...src.matchAll(FUNCTION)].map((m) => ({ at: m.index, name: m[1] ?? m[2] }));
  return [...src.matchAll(WRITE)].map((m) => {
    const call = inBrackets(src, m.index + m[0].length - 1);
    return {
      inFunction: names.filter((f) => f.at < m.index).at(-1)?.name ?? "",
      asks: /\basRead\s*\(/.test(whereOf(call)),
      keeps: SETS_UNDER.test(dataOf(call)),
    };
  });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** One top-level function of a file, from its name to its closing brace. */
function bodyOf(file: string, name: string): string {
  const src = readSource(file).split("\r\n").join("\n");
  const at = src.indexOf(`async function ${name}(`);
  expect(at, `${file}: ${name}`).toBeGreaterThan(-1);
  return src.slice(at, src.indexOf("\n}\n", at));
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

  it("a Clear, a result worked from its cards, and each side's card between two players, ask the one question first", () => {
    const before = (body: string, asked: string, write: string) => {
      expect(body.indexOf(asked), asked).toBeGreaterThan(-1);
      expect(body.indexOf(write), write).toBeGreaterThan(body.indexOf(asked));
    };
    before(bodyOf("src/app/actions/tournament.ts", "clearMatch"), "whyNotCleared(", "match.updateMany(");
    before(bodyOf("src/lib/services/match-from-cards.ts", "storeFromCards"), "keptOnceWorked(", "match.updateMany(");
    for (const write of ["matchScorecard.upsert(", "matchScorecard.updateMany(", "matchScorecard.createMany("]) {
      before(bodyOf("src/lib/services/match-side-card.ts", "putSideCard"), "await ruleOnTheCard(", write);
    }
    // The row is held before its cards are read, or two phones' saves could each miss what the other stored.
    before(bodyOf("src/lib/services/match-started-from.ts", "ruleOnTheCard"), "FOR UPDATE", "await matchCards(");
    before(bodyOf("src/lib/services/match-side-card.ts", "putSideCard"), "FOR UPDATE", "await ruleOnTheCard(");
    // A result worked again from the cards already in, at every door that does it, says what is kept in the one place they share.
    const asStored = bodyOf("src/lib/services/match-from-cards.ts", "asStored");
    expect(asStored).toMatch(/\bkeptUnder\(match\)/);
    expect(asStored).toMatch(/\bunder = kept \? /);
    expect(bodyOf("src/lib/services/match-from-cards.ts", "matchAtTheChosenCourse")).toMatch(/\bawait asStored\(/);
  });

  it("both ways a side's card is stored ask it too, and write what the match keeps with it", () => {
    const body = bodyOf("src/lib/services/team-card-write.ts", "writeTeamCard");
    expect(body.match(/\bruleOnTheCard\(/g), "one question, which the two saves share").toHaveLength(1);
    // Both `scoreWrite` calls: the question, then the card.
    const saves = body.split("scoreWrite(").slice(1);
    expect(saves).toHaveLength(2);
    for (const save of saves) {
      const card = save.search(/\bteamScorecard\.(?:upsert|updateMany|createMany)\(/);
      expect(save.indexOf("await rule("), "asked").toBeGreaterThan(-1);
      expect(card, "before the card").toBeGreaterThan(save.indexOf("await rule("));
      expect(save.indexOf("await ruled.finish()"), "and the match with it").toBeGreaterThan(card);
    }
  });

  it(
    "every save of a match's strokes hands over the match it is for, and works it only where it was told to",
    () => {
      const saves: Record<string, boolean[]> = {};
      for (const file of sourceFiles("src")) {
        const src = readSource(file);
        const writes = [...src.matchAll(/await\s+(?:writeMatchSideCard|writeTeamCard)\s*\(/g)];
        if (writes.length === 0) continue;
        saves[file] = writes.map((w, i) => {
          const call = inBrackets(src, w.index + w[0].length - 1);
          const next = src.slice(w.index, writes[i + 1]?.index ?? w.index + 3000);
          return /\bover\b/.test(call) && /\bwrote\.then [!=]== "work"/.test(next);
        });
      }
      expect(saves).toEqual({ "src/app/actions/play.ts": [true, true], "src/app/actions/tournament.ts": [true, true] });
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it(
    "every write of a match says what becomes of an entry kept under its scores, or is named with why it does not",
    () => {
      const without = new Map<string, number>();
      let saying = 0;
      for (const file of sourceFiles("src")) {
        for (const write of matchWritesIn(readSource(file))) {
          if (write.keeps) saying += 1;
          else without.set(`${file}: ${write.inFunction}`, (without.get(`${file}: ${write.inFunction}`) ?? 0) + 1);
        }
      }
      const named = Object.fromEntries(Object.entries(SAYS_UNDER_ELSEWHERE).map(([where, { writes }]) => [where, writes]));
      expect(Object.fromEntries(without), 'a write that leaves what was kept: put `under: ""` in its data').toEqual(named);
      expect(saying, "CONTROL: the sweep reads the writers that do").toBeGreaterThanOrEqual(17);
      for (const [where, { says }] of Object.entries(SAYS_UNDER_ELSEWHERE)) {
        const [file, name] = where.split(": ");
        if (says) expect(bodyOf(file, name), where).toMatch(says);
      }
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
    expect(asks(at("{ id, eventId }"))).toEqual([{ inFunction: "keep", asks: false, keeps: false }]);
    expect(asks(at("{ id }", "{ ...asRead(row), holes }"))).toEqual([{ inFunction: "keep", asks: false, keeps: false }]);
    expect(asks(at("{ id, ...asRead(row) }"))).toEqual([{ inFunction: "keep", asks: true, keeps: false }]);
    expect(asks(at('{ id, under: "" }')), "asked for, and not written").toEqual([{ inFunction: "keep", asks: false, keeps: false }]);
    for (const data of ['{ holes, under: "" }', "{ holes, under }", "noResult(18)", "{ ...putBack(entry, now) }"]) {
      expect(asks(at("{ id }", data)), data).toEqual([{ inFunction: "keep", asks: false, keeps: true }]);
    }
    expect(asks('async function inner() {\n  await tx.match.update({ data: { holes: "[}" }, where: { id } });\n}\n')).toEqual([{ inFunction: "inner", asks: false, keeps: false }]);
    expect(asks("const save = async (id: string) => {\n  await db.match.upsert({ where: { id }, create: {}, update: {} });\n};\n")).toEqual([{ inFunction: "save", asks: false, keeps: false }]);
    expect(asks("await prisma.match.findMany({ where: { id } });\nawait prisma.matchScorecard.updateMany({ where: { id }, data: {} });\n")).toEqual([]);
  });
});

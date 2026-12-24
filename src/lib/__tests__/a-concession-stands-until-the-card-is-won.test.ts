import { readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { scoreOverConcession } from "@/lib/services/tapped-holes-write";
import { readSource } from "./source";

/**
 * A CONCESSION STANDS UNTIL THE CARD ITSELF IS WON (C1 of the results train's review, 14 Dec 2026).
 *
 * A concession is final (Rule 3.2b(1)). Bea conceded, the committee recorded it, and a hole or a stroke that had been
 * waiting on a phone took it off again, the match reading Live with nobody told. One door had been put right; the desk, a
 * stroke card, the signed-in player's older page and a file of holes had not. And a match level after eighteen is not won:
 * conceded on the 19th, it was undone by its own halved 18th.
 *
 * Every door, pressed over a database in memory. On paper, Ann v Bea, gross: after nine Ann is 3 up and Bea concedes.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ role: "admin" }));
/** What somebody else does between a door's read of the match and its write. */
const race = vi.hoisted(() => ({ lands: null as (() => void) | null }));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => ({
  prisma: new Proxy(fake.prisma, {
    get: (db, model) =>
      model !== "match" || !race.lands
        ? Reflect.get(db, model)
        : new Proxy(Reflect.get(db, model), {
            get: (match, op) => {
              if (op !== "updateMany") return Reflect.get(match, op);
              race.lands?.();
              race.lands = null;
              return Reflect.get(match, op);
            },
          }),
  }),
}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () =>
    who.role === "admin"
      ? { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" }
      : { userId: "b", name: "zz Bea", email: "bea@example.invalid", role: "player", viewRole: "player", eventId: "e", organizationId: "o" },
}));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => ({ eventId: "e", stageId: "s", playerId: "bea", playerName: "zz Bea" }), createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const T = await import("@/app/actions/tournament");
const P = await import("@/app/actions/play");
const { MATCH_CHANGED_ELSEWHERE } = await import("@/lib/domain/pending-card");

type Row = Record<string, unknown>;
type Holes = Array<"A" | "B" | "H" | null>;
const FOURS = new Array<number>(18).fill(4);
const holes = (word: string): Holes => [...word.padEnd(18, ".")].map((h) => (h === "." ? null : (h as "A" | "B" | "H")));
/** Bea's card beside Ann's eighteen fours that gives those holes: a five where Ann wins, a three where Bea does. */
const beaCard = (word: string) => holes(word).map((h) => (h === null ? null : h === "A" ? 5 : h === "B" ? 3 : 4));
const SETTLED = new Date("2026-06-06T15:00:00Z");
const NINE = "AAAHHHHHH";
/** Bea wins the 10th: one hole more, and a match still to be decided. */
const LATE = `${NINE}B`;
/** Ann three up after nine, then she wins two and three are halved: 5 up with four to play. */
const WON = `${NINE}AAHHH`;
/** Three each and the rest halved: level after eighteen. */
const LEVEL = "AAABBBHHHHHHHHHHHH";
const match = () => (fake.db.Match as Row[])[0];

function conceded(over: Row = {}, stage: Row = {}) {
  fake.add("Stage", { id: "s", eventId: "e", position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", ...stage });
  fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "ann", playerBId: "bea", holes: JSON.stringify(holes(NINE)), forfeitedBy: "bea", scoredAt: SETTLED, ...over });
  fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "A", strokes: JSON.stringify(FOURS) });
  fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "B", strokes: JSON.stringify(beaCard(NINE)) });
}
beforeEach(() => {
  who.role = "admin";
  race.lands = null;
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", format: "match", course: "zz course", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", launchedAt: new Date("2026-06-01T00:00:00Z"), scoreEntryBy: "players", customPars: JSON.stringify(FOURS),
    customStrokeIndex: JSON.stringify(FOURS.map((_, i) => i + 1)),
  });
  for (const [i, id] of ["ann", "bea"].entries()) fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap: 0, seed: i + 1, email: `${id}@example.invalid` });
});

/** Every door that saves a hole or a stroke of a match, sending the card in `word`. */
const DOORS: Array<[string, (word: string) => Promise<{ ok: boolean; error?: string }>]> = [
  ["the desk's holes", (w) => T.saveMatchHoles("m", holes(w), [holes(NINE)])],
  ["the desk's stroke card", (w) => T.saveMatchScorecard("m", "B", beaCard(w), beaCard(NINE))],
  ["a file of holes", (w) => T.importScores("s", "hole-results", [{ aId: "ann", bId: "bea", holes: holes(w) }])],
  ["the player's app", (w) => ((who.role = "player"), T.keepMyMatchHoles("m", holes(w), holes(NINE)))],
  ["the player's app, an older page", (w) => ((who.role = "player"), T.keepMyMatchHoles("m", holes(w)))],
  ["a round code", (w) => P.savePlayMatchHoles("m", holes(w), { readHoles: holes(NINE) })],
  ["a round code, an older page", (w) => P.savePlayMatchHoles("m", holes(w))],
  ["a round code's stroke card", (w) => P.savePlayMatchCard("m", beaCard(w))],
];

describe.each(DOORS)("%s, over a concession", (_door, send) => {
  it("one hole more is kept on the card, and the concession stands with its day", async () => {
    conceded();
    expect(await send(LATE)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(LATE)), forfeitedBy: "bea", scoredAt: SETTLED });
  });
  it("level after eighteen is not won: the concession stands", async () => {
    conceded();
    expect(await send(LEVEL)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(LEVEL)), forfeitedBy: "bea", scoredAt: SETTLED });
  });
  it("a card that is won is the result, and the concession comes off", async () => {
    conceded();
    expect(await send(WON)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(WON)), forfeitedBy: "" });
    expect(+(match().scoredAt as Date), "scored now, not on the day of the concession").toBeGreaterThan(+SETTLED);
  });
  it("CONTROL: with nothing conceded, a match under way has no day it was scored", async () => {
    conceded({ forfeitedBy: "" });
    expect(await send(LATE)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ forfeitedBy: "", scoredAt: null });
  });
});

it("in a cup the concession is the organizer's, and a won card does not take it off", async () => {
  conceded({}, { type: "Team Session", lineupPublished: true });
  expect(await T.saveMatchHoles("m", holes(WON), [holes(NINE)])).toMatchObject({ ok: true });
  expect(match()).toMatchObject({ holes: JSON.stringify(holes(WON)), forfeitedBy: "bea" });
});

describe("a concession recorded while a score was on its way", () => {
  const lands = () => void Object.assign(match(), { forfeitedBy: "bea", scoredAt: SETTLED });
  it("a stroke card reads it and leaves it standing", async () => {
    conceded({ forfeitedBy: "" });
    race.lands = lands;
    expect(await T.saveMatchScorecard("m", "B", beaCard(LATE), beaCard(NINE))).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(LATE)), forfeitedBy: "bea", scoredAt: SETTLED });
  });
  it("the desk is told the match changed, and nothing is written", async () => {
    conceded({ forfeitedBy: "" });
    race.lands = lands;
    expect(await T.saveMatchHoles("m", holes(LATE), [holes(NINE)])).toMatchObject({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(NINE)), forfeitedBy: "bea" });
  });
  it("an older page on a phone is told so too", async () => {
    conceded({ forfeitedBy: "" });
    race.lands = lands;
    expect(await P.savePlayMatchHoles("m", holes(LATE))).toEqual({ ok: false, error: MATCH_CHANGED_ELSEWHERE });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(NINE)), forfeitedBy: "bea" });
  });
});

describe("Undo concession", () => {
  it("after nine holes: the holes stay, and the day and a sign-off that were the concession's go", async () => {
    conceded({ scoreStatus: "confirmed", confirmedBy: "zz Sec" });
    expect(await T.forfeitMatch("m", "")).toEqual({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(NINE)), forfeitedBy: "", scoreStatus: "pending", confirmedBy: "", scoredAt: null });
  });
  it("CONTROL: on a card played to its end, the sign-off stays with the card", async () => {
    conceded({ holes: JSON.stringify(holes(LEVEL)), scoreStatus: "confirmed", confirmedBy: "zz Sec" });
    expect(await T.forfeitMatch("m", "")).toEqual({ ok: true });
    expect(match()).toMatchObject({ holes: JSON.stringify(holes(LEVEL)), forfeitedBy: "", scoreStatus: "confirmed", confirmedBy: "zz Sec", scoredAt: SETTLED });
  });
});

describe("the one rule", () => {
  const off = { forfeitedBy: "" };
  it("is counted in the order the holes were played", () => {
    // Off the 10th, Ann wins the 10th to the 18th: 9 up with nine to play is not won; one more hole, the 1st, and it is.
    const back = holes(".........AAAAAAAAA");
    expect(scoreOverConcession({ holes: back, startHole: 10, forfeitedBy: "bea", also: off })).toEqual({});
    expect(scoreOverConcession({ holes: ["A", ...back.slice(1)], startHole: 10, forfeitedBy: "bea", also: off })).toMatchObject(off);
  });

  it("a concession recorded over a kept entry leaves nothing to put back over it", async () => {
    // `putBack` writes the column from the entry kept underneath, so nothing may be kept under a concession.
    conceded({ forfeitedBy: "", under: JSON.stringify({ zz: "an entry kept" }) });
    expect(await T.forfeitMatch("m", "bea")).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ forfeitedBy: "bea", under: "" });
  });

  /**
   * EVERY FUNCTION THAT WRITES WHO CONCEDED, AND BY WHAT (24 Dec 2026). A door that takes one off by itself has gone round the
   * rule, whatever it is called and whatever file it is in, so the whole of the three folders is read and anything not on this
   * table fails by name. A function on it for one reason and found with another fails too.
   */
  const WRITES: Record<string, string[]> = {
    // A typed result, or a file of them: it takes one off only where `concessionStands` lets it (held below).
    "src/app/actions/play.ts: savePlayMatchResult": ["clearsConcession"],
    "src/app/actions/tournament.ts: applyMatchResult": ["clearsConcession"],
    // The same for a row of results; a row of holes asks the card.
    "src/app/actions/tournament.ts: importScores": ["clearsConcession", "scoreOverConcession"],
    // Holes and strokes: only a card that is won. The desk's holes may also put back the entry kept underneath, its own column with it.
    "src/app/actions/play.ts: savePlayMatchHoles": ["scoreOverConcession"],
    "src/app/actions/tournament.ts: saveMatchHoles": ["putBack", "scoreOverConcession"],
    "src/lib/services/match-from-cards.ts: storeFromCards": ["scoreOverConcession"],
    "src/lib/services/match-from-cards.ts: asStored": ["scoreOverConcession"],
    "src/lib/services/tapped-holes-write.ts: writeTappedHoles": ["scoreOverConcession"],
    "src/lib/services/match-started-from.ts: ruleOnTheCard": ["putBack"],
    // The organizer's own record: who conceded, and who did not turn up.
    "src/app/actions/tournament.ts: forfeitMatch": ["by name"],
    "src/app/actions/league.ts: markAbsentPair": ["absenceWritten", "noResult"],
    "src/app/actions/league.ts: setLeagueSettings": ["absenceWritten"],
    // Cleared by an organizer who was shown what stands: one match, and a whole round.
    "src/app/actions/tournament.ts: clearMatch": ["noResult"],
    "src/app/actions/tournament.ts: clearRoundScores": ["noResult"],
  };
  const CARRIES = ["absenceWritten", "clearsConcession", "noResult", "putBack", "scoreOverConcession"];

  /** What is given to a `data:` key, or to a `const data`: to the comma or the bracket that ends it. */
  const dataIn = (body: string): string[] =>
    [...body.matchAll(/\bdata:|\bconst data\b[^=\n]*=/g)].map((m) => {
      const from = m.index + m[0].length;
      let depth = 0;
      let to = from;
      for (; to < body.length; to += 1) {
        const c = body[to];
        if ("{([".includes(c)) depth += 1;
        if ("})]".includes(c)) depth -= 1;
        if (depth < 0 || (depth === 0 && ",;".includes(c))) break;
      }
      return body.slice(from, to);
    });

  /** Each function at the top of a file, with its body. */
  const functionsIn = (source: string): Array<[string, string]> => {
    const src = source.replace(/\r\n/g, "\n");
    const tops = [...src.matchAll(/^(?:export )?(?:default )?(?:async )?(?:function |const |let )(\w+)/gm)];
    return tops.map((top, i) => [top[1], src.slice(top.index, tops[i + 1]?.index ?? src.length)]);
  };

  /** What of a function can carry the column into a write: a helper spread at once or from a variable, or the column named in the data. */
  const carriedBy = (body: string): string[] => {
    const spread = CARRIES.filter((helper) => {
      const held = [...body.matchAll(new RegExp(`\\bconst (\\w+)[^=\\n]*= (?:await )?${helper}\\(`, "g"))].map((m) => m[1]);
      return [`\\(?\\s*(?:await )?${helper}\\(`, ...held.map((name) => `${name}\\b`)].some((what) => new RegExp(`\\.\\.\\.${what}`).test(body));
    });
    // What a helper is asked with is not the column: `scoreOverConcession({ ..., forfeitedBy: row.forfeitedBy })`.
    const asked = new RegExp(`\\b(?:${CARRIES.join("|")})\\(\\{(?:[^{}]|\\{[^{}]*\\})*\\}\\)`, "g");
    const named = dataIn(body).some((data) => /(?<![.\w])forfeitedBy\s*(?::(?!\s*true\b)|[,}])/.test(data.replace(asked, "")));
    return named ? [...spread, "by name"] : spread;
  };

  const files = ["src/app/actions", "src/lib/services", "src/lib/domain"].flatMap((dir) =>
    readdirSync(join(process.cwd(), dir), { recursive: true, encoding: "utf8" })
      .map((name) => `${dir}/${name.replace(/\\/g, "/")}`)
      .filter((name) => /\.tsx?$/.test(name) && !/__tests__|\.test\./.test(name)),
  );

  it("no other door takes a concession off by itself", () => {
    const found: Record<string, string[]> = {};
    for (const file of files) {
      for (const [name, body] of functionsIn(readSource(file))) {
        const by = carriedBy(body);
        if (by.length > 0) found[`${file}: ${name}`] = by;
      }
    }
    expect(found).toEqual(WRITES);
  });

  it("whoever takes a concession off for a typed result asks `concessionStands` first", () => {
    for (const [at, by] of Object.entries(WRITES)) {
      const [file, name] = at.split(": ");
      const body = functionsIn(readSource(file)).find(([called]) => called === name)?.[1] ?? "";
      if (by.includes("clearsConcession")) expect(body, at).toMatch(/\bconcessionStands\(/);
    }
  });

  it("Score entry's page is told who was not there, or its press would call an absence a concession and be refused for ever", () => {
    const page = readSource("src/app/(app)/entry/page.tsx");
    expect(page).toMatch(/forfeitedBy: m\.forfeitedBy \?\? "",\s*absentSide: m\.absentSide,/);
  });

  it("CONTROL: the finder sees a write planted in a new function, and a read is not one", () => {
    const seen = (source: string) => functionsIn(source).filter(([, body]) => carriedBy(body).length > 0).map(([name]) => name);
    expect(seen(`function sneaky() { prisma.match.updateMany({ data: { forfeitedBy: "" } }) }`)).toEqual(["sneaky"]);
    expect(seen(`export async function quiet() {\n  const off = await clearsConcession(id);\n  await tx.match.update({ data: { ...off } });\n}`)).toEqual(["quiet"]);
    expect(seen(`function reads() { prisma.match.findMany({ where: { forfeitedBy: "" }, select: { forfeitedBy: true } }) }`)).toEqual([]);
  });
});

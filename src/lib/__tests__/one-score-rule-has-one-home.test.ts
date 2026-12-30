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
 * stamps it nor is named here with why, a card taken away by a function not named here, and `sends` read where a browser could be
 * handed it.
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
 *
 * THE GUARANTEE: every write of a score either says its order or is here with why the score it leaves is judged rightly all the
 * same. Four writes left this list on 24 Dec 2026 (serious row 49) because they now say it: a round's Clear of its matches, and
 * the blank cards it, a round dealt again and a cut give out, which start from the number the card before them left.
 */
const KNOWS_NOTHING_OF_IT: Record<string, { writes: number; why: string }> = {
  "src/app/actions/tournament.ts: forfeitMatch": { writes: 1, why: "a concession: who gave the match up, and no hole is written" },
  "src/lib/services/cup-lineup.ts: roundHolesOn": { writes: 2, why: "a round's length, while nothing is recorded in it" },
  "src/lib/services/round-venue.ts: nameWhereAResultWasPlayed": { writes: 1, why: "where it is played, never a hole" },
  "src/lib/services/round-venue.ts: writeRoundVenue": { writes: 1, why: "where it is played, never a hole" },
};

/**
 * What takes a card away, and what is kept of its presses with it: how many statements, and what a press from before then meets. A
 * card deleted with its round, its match or its player by the database itself is not read here, and nor is a match: a save for one
 * that is gone is refused by its name.
 *
 * `leaves`: play may go on in that round for that player, so each card taken leaves its number on the round (`Stage.cleared`), and a card
 * begun after it starts from there: a press from before is an old one there too (serious row 49, 24 Dec 2026). Where it is false, the
 * reason is the one written.
 */
const TAKES_A_CARD_AWAY: Record<string, { removes: number; leaves: boolean; why: string }> = {
  "src/app/actions/tournament.ts: clearRoundScores": { removes: 3, leaves: true, why: "an organizer empties a round, or some players' cards, and it is scored again" },
  "src/lib/services/match-started-from.ts: takeCardsOff": { removes: 2, leaves: false, why: "a Clear of a match, itself in order: it is kept on the match, and a card begun after it starts from there (`sendsOfANewCard`)" },
  "src/lib/services/league-side-card.ts: leagueCardRefusal": { removes: 1, leaves: false, why: "an emptied card that is not on the pair's match: a save for it names no match, or one that is gone, and is refused by that" },
  "src/lib/services/round-cards.ts: redrawMatchSides": { removes: 1, leaves: false, why: "a match given other players, and only blank cards: a page that drew the old pair is refused by the pair it drew (`asDrawn`)" },
  "src/lib/services/regroup.ts: generateCutRound": { removes: 1, leaves: true, why: "a round's cards dealt again, refused under the lock where one has a score (`redrawRefusalUnderLock`): one whose score was taken off is dealt again too" },
  "src/lib/services/stroke-cut.ts: applyStrokeCut": { removes: 1, leaves: true, why: "the card of a player who missed the cut. The player can come back (the cut made again after a correction, or entered again by the committee), and the card then given is another card: `a-card-a-cut-took-out-stays-out.audit.test.ts`" },
  "src/lib/services/purge.ts: deleteRoundRows": { removes: 2, leaves: false, why: "the round or the tournament is deleted, and a save for it finds neither" },
  "src/lib/services/demo-club.ts: advanceDemoReplay": { removes: 1, leaves: false, why: "the invented club's day begun again: no person keeps a card in it" },
};

const WRITE = /\b[A-Za-z_$][\w$]*\.(scorecard|matchScorecard|teamScorecard|match)\.(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert)\s*\(/g;
const FUNCTION = /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\(/gm;

const REMOVE = /\b[A-Za-z_$][\w$]*\.(scorecard|matchScorecard|teamScorecard)\.(delete|deleteMany)\s*\(/g;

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
const STAMPS = /\bsends\b|\bstampsOf(?:TheFirst|TheClub|TheClubsFirst|AnAbsence)?\(/;

/** Every write of a score in a source, by the top-level function it is in, and whether it stamps what it writes. */
function scoresWrittenIn(src: string): { inFunction: string; stamps: boolean }[] {
  const names = [...src.matchAll(FUNCTION)].map((m) => ({ at: m.index, name: m[1] ?? m[2] }));
  return [...src.matchAll(WRITE)].flatMap((m) => {
    const data = dataOf(inBrackets(src, m.index + m[0].length - 1));
    if (!isAScore(m[1], m[2], data)) return [];
    return [{ inFunction: names.filter((f) => f.at < m.index).at(-1)?.name ?? "", stamps: STAMPS.test(data) }];
  });
}

/** Every write the club makes of its own over a row that is there, and whether its where names the presses that row was read with. */
function clubsOwnIn(src: string): { inFunction: string; names: boolean }[] {
  const names = [...src.matchAll(FUNCTION)].map((m) => ({ at: m.index, name: m[1] ?? m[2] }));
  return [...src.matchAll(WRITE)].flatMap((m) => {
    const call = inBrackets(src, m.index + m[0].length - 1);
    if (!/\bstampsOf(?:TheClub|AnAbsence|AnEntryPutBack)\(/.test(dataOf(call))) return [];
    return [{ inFunction: names.filter((f) => f.at < m.index).at(-1)?.name ?? "", names: /\.\.\.(?:still\b|stillInOrder\()/.test(call) }];
  });
}

/** Every statement that takes a card away, by the top-level function it is in. */
function cardsTakenIn(src: string): string[] {
  const names = [...src.matchAll(FUNCTION)].map((m) => ({ at: m.index, name: m[1] ?? m[2] }));
  return [...src.matchAll(REMOVE)].map((m) => names.filter((f) => f.at < m.index).at(-1)?.name ?? "");
}

/** The same over every file given: "file: function", and how many. */
function cardsTakenAcross(files: ReadonlyMap<string, string>): Record<string, number> {
  const takes: Record<string, number> = {};
  for (const [file, src] of files) for (const name of cardsTakenIn(src)) takes[`${file}: ${name}`] = (takes[`${file}: ${name}`] ?? 0) + 1;
  return takes;
}

/** The functions that write the numbers a Clear leaves (`clearedColumn`), by "file: function": in their own words, or by calling one that does. */
function leaveTheNumber(files: ReadonlyMap<string, string>): Set<string> {
  const bodies = [...files].flatMap(([file, src]) => {
    const starts = [...src.matchAll(FUNCTION)].map((m) => ({ at: m.index, name: m[1] ?? m[2] }));
    return starts.map(({ at, name }, i) => ({ where: `${file}: ${name}`, name, body: src.slice(at, starts[i + 1]?.at ?? src.length) }));
  });
  const inItsOwnWords = bodies.filter(({ name, body }) => name !== "clearedColumn" && /\bclearedColumn\(/.test(body));
  const calls = (body: string, own: string): boolean => inItsOwnWords.some(({ name }) => name !== own && new RegExp(`\\b${name}\\(`).test(body));
  return new Set(bodies.filter((b) => inItsOwnWords.includes(b) || calls(b.body, b.name)).map(({ where }) => where));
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
      // Reading it out of an older page's place (`pressArgumentsInPlace`) hands it to nobody.
      const handed = door(DESK, name).replace("pressArgumentsInPlace(concession, from)", "");
      expect(handed.match(/, from\)|\{ from, writer: writerOf\(session\) \}/g) ?? [], name).toHaveLength(times);
    }
    expect(door(DESK, "saveScorecard")).toContain("order: { from: says?.from, writer: writerOf(session) }");
    expect(door(DESK, "saveScorecards"), "several cards in one request, each with its own").toContain("from: card?.from }");
    expect(door(DESK, "saveTeamScorecards")).toMatch(/^\s*c\?\.from,$/m);
  });

  it("the four doors of a round code: a tapped match, a result, a stroke card and a match's card", () => {
    expect(["savePlayMatchHoles", "savePlayMatchResult", "savePlayCard", "savePlayMatchCard"].filter((name) => !/\{ from: opts\??\.from, writer: codeWriter\(session\) \}/.test(door(CODE, name)))).toEqual([]);
  });
});

/**
 * A match drawn again holds another pair, and a press made for the old one is no press on the new. So whether the match is still the
 * one the page drew (`stillThisDraw`, `domain/drawn-as-seen.ts`) is asked of the row a press is judged by, before it is judged. The
 * one card of a side is asked for by its pair as its match is read (`asDrawn`). A match of two sides is never drawn again.
 */
describe("a press is asked which draw it was made for before it is judged in its order", () => {
  /** Each top-level function that judges a press on a match, or keeps one, and whether it asks first. */
  const judges = (src: string): Record<string, boolean> => {
    const names = [...src.matchAll(FUNCTION)].map((m) => ({ at: m.index, name: m[1] ?? m[2] }));
    return Object.fromEntries(
      names.flatMap(({ at, name }, i): [string, boolean][] => {
        const body = src.slice(at, names[i + 1]?.at ?? src.length);
        const judged = body.search(/(?<!function )\b(?:pressInOrder|tapsInOrder|keepThePress)\(/);
        const asked = body.search(/\bstillThisDraw\(/);
        return judged < 0 ? [] : [[name, asked >= 0 && asked < judged]];
      }),
    );
  };

  it("a tapped match, a Final result and a Clear, at every door", () => {
    const doors = Object.fromEntries([...sources].map(([file, src]) => [file, judges(src)] as const).filter(([, found]) => Object.keys(found).length > 0));
    expect(doors).toEqual({
      "src/app/actions/play.ts": { savePlayMatchResult: true },
      "src/app/actions/tournament.ts": { saveMatchHoles: true, applyMatchResult: true, clearMatch: true },
      "src/lib/services/tapped-holes-write.ts": { writeTappedHoles: true },
    });
  });

  it("a side's stroke card, and a press that is only kept", () => {
    const card = sources.get("src/lib/services/match-side-card.ts")!;
    const writer = card.slice(card.indexOf("async function putSideCard("));
    expect(writer.indexOf("...asDrawn(")).toBeGreaterThan(-1);
    expect(writer.indexOf("judgeSave(")).toBeGreaterThan(writer.indexOf("...asDrawn("));
    const kept = sources.get(DOOR)!;
    expect(kept.slice(kept.indexOf("async function keepThePress(")), "kept on the pair it was made for").toMatch(/where: \{[^}]*\.\.\.asDrawn\(seen, match\)/);
  });

  it("CONTROL: the sweep sees a door that asks after it has judged, and one that never asks", () => {
    const zz = (body: string) => judges(`export async function zzDoor() {\n${body}\n}\n`);
    expect(zz("  pressInOrder(a);\n  stillThisDraw(row, seen);")).toEqual({ zzDoor: false });
    expect(zz("  tapsInOrder(a);")).toEqual({ zzDoor: false });
    expect(zz("  stillThisDraw(row, seen);\n  await keepThePress(row, seen, sends);")).toEqual({ zzDoor: true });
    expect(zz("  stillThisDraw(row, seen);")).toEqual({});
  });
});

/**
 * WHAT A PERSON HAD SEEN IS KEPT IN ONE PLACE TOO (27 Dec 2026): `domain/page-presses.ts`. For half a second after somebody else's answer is
 * drawn, a press there is judged against what stood there before it. A page that numbers its presses and never says what it has drawn has none
 * of it, and nothing on the screen would show that. RED when written: no page says it yet.
 */
describe("a page that numbers a press says what it has drawn, and when it was on the screen", () => {
  const PRESSES = "src/lib/domain/page-presses.ts";
  /** Each page that keeps the presses of a card, with the files its save is made in. A new one is named here. */
  const KEEP_PRESSES: Record<string, string[]> = {
    "src/components/MatchKeeper.tsx": ["src/lib/domain/match-card-base.ts"],
    "src/components/MatchStrokeKeeper.tsx": ["src/lib/domain/match-card-base.ts"],
    "src/components/ScoreEntryClient.tsx": ["src/components/ScoreEntryClient.tsx", "src/lib/domain/match-presses.ts"],
    "src/components/StrokePlayEntry.tsx": ["src/components/StrokePlayEntry.tsx", "src/lib/domain/card-saves.ts"],
    "src/components/TeamEntryClient.tsx": ["src/components/TeamEntryClient.tsx", "src/lib/domain/card-saves.ts"],
    "src/components/useClubCard.ts": ["src/components/useClubCard.ts"],
  };
  const KEEPS_PRESSES = /\b(?:pressesOnACard|pressesOnAMatch|matchCardSender)\s*(?:<[^>()]*>)?\(/;
  /** `drawn` is a match's own, which says it of the match and of both sides' cards (`domain/match-presses.ts`). */
  const saysWhatItDrew = (src: string): boolean => /\.(?:drawnOver|drawn)\(/.test(src);
  const saysWhenItShowed = (src: string): boolean => /\bonScreen\b/.test(src);

  it("every one of them, and there is no other", () => {
    expect(filesWhere(KEEPS_PRESSES).filter((file) => file.startsWith("src/components/") || file.startsWith("src/app/"))).toEqual(Object.keys(KEEP_PRESSES));
    const without = Object.keys(KEEP_PRESSES).flatMap((file) => {
      const src = sources.get(file)!;
      return [...(saysWhatItDrew(src) ? [] : [`${file}: drawnOver`]), ...(saysWhenItShowed(src) ? [] : [`${file}: onScreen`])];
    });
    expect(without, "say what was drawn over what, and that it is on the screen (`domain/page-presses.ts`)").toEqual([]);
  });

  it("how long that is, is judged for a hole in the one place; the question about two scores waits as long, by the same number", () => {
    expect(filesWhere(/\bNOT_YET_SEEN_MS\b/)).toEqual(["src/components/CardConflict.tsx", PRESSES]);
    expect(filesWhere(/\bNOT_YET_SEEN_MS\s*=[^=]/), "and it is written down once").toEqual([PRESSES]);
  });

  /** The card named as read may show what she had seen. The card this page works on, and the copy the phone keeps, never do. */
  const WORKS_ON_THE_TRUE_READ = /\b(?:cardToSend|cardSent|reading|clubAgreed|readWherePutBack|differsOnlyWhereUntouched|adopt|remember|keepNow|copyKept|copyOf|push)\s*(?:<[^>()]*>)?\(/g;
  const givenToTheWrongOne = (src: string): string[] => [
    ...[...src.matchAll(WORKS_ON_THE_TRUE_READ)].filter((call) => /\breadAsSeen\(/.test(inBrackets(src, call.index + call[0].length - 1))).map((call) => call[0]),
    ...[...src.matchAll(/\b(?:read|base)\s*=\s*[^;=]*\breadAsSeen\(/g)].map((one) => one[0]),
  ];

  it("every save is told what she had seen, and nothing else is", () => {
    const untold = Object.entries(KEEP_PRESSES).filter(([, madeIn]) => !madeIn.some((file) => /\breadAsSeen\(/.test(sources.get(file)!)));
    expect(untold.map(([file]) => file), "these name as read the figure nobody had time to read").toEqual([]);
    expect([...sources].filter(([file]) => file !== PRESSES).flatMap(([file, src]) => givenToTheWrongOne(src).map((what) => `${file}: ${what}`))).toEqual([]);
  });

  /** An element's own tag, from its name to the bracket that closes it. */
  function tagsOf(src: string, name: string): string[] {
    return [...src.matchAll(new RegExp(`<${name}\\b`, "g"))].map(({ index }) => {
      let depth = 0;
      for (let i = index; i < src.length; i += 1) {
        if (src[i] === "{") depth += 1;
        else if (src[i] === "}") depth -= 1;
        else if (src[i] === ">" && depth === 0) return src.slice(index, i + 1);
      }
      return src.slice(index);
    });
  }
  const withoutWhatWasSeen = (src: string): string[] => [
    ...tagsOf(src, "HoleByHoleCard").filter((tag) => /\bonPickUp\b/.test(tag) && !/\bseenPickedUp\b/.test(tag)).map(() => "HoleByHoleCard: seenPickedUp"),
    ...tagsOf(src, "HoleResultCard").filter((tag) => !/\bseenOn\b/.test(tag)).map(() => "HoleResultCard: seenOn"),
  ];

  it("a button that takes an answer off is told what she had seen, on every page that draws one", () => {
    expect([...sources].flatMap(([file, src]) => withoutWhatWasSeen(src).map((what) => `${file}: ${what}`))).toEqual([]);
  });

  /** The club names every hole somebody else has written. Which of them are still to be asked about is `answered`'s to say. */
  const RAW = /\b(?:res|answer)\??\.disputed\b|"disputed" in (?:res|answer)\b/g;
  const TAKES_ITS_ANSWER = /(?:=|\?|:|\(|,|\breturn)\s*(?:[\w$]+(?:\([\w$.]*\))?\.)+(?:answered|sideAnswered)\((?!undefined)/;
  const readsTheRawList = (src: string): string[] => {
    const raw = [...src.matchAll(RAW)].map((one) => one[0]);
    return [
      ...(raw.length > 1 ? ["the club's own list is read more than once"] : []),
      ...(raw.some((one) => one.startsWith('"')) ? ["a list that is there is taken for a hole to ask about"] : []),
      ...(TAKES_ITS_ANSWER.test(src) ? [] : ["what `answered` says is let go"]),
    ];
  };

  it("no page asks about a hole because the club named it: it asks about the ones its presses say are left", () => {
    const pages = Object.keys(KEEP_PRESSES).filter((file) => !/\/Match\w*Keeper\.tsx$/.test(file));
    expect(pages, "CONTROL: the two match cards are answered for by their sender").toHaveLength(4);
    expect([...pages, "src/lib/domain/match-card-base.ts"].flatMap((file) => readsTheRawList(sources.get(file)!).filter((what) => !(file.endsWith("base.ts") && what.includes("more than once"))).map((what) => `${file}: ${what}`))).toEqual([]);
  });

  it("CONTROL: each sweep sees a planted copy, and lets the right one be", () => {
    for (const one of ["pressesOnACard<number>({", "matchCardSender<CardCell>(drawn", "pressesOnAMatch({"]) expect(one).toMatch(KEEPS_PRESSES);
    for (const other of ["type P = PressesOnACard<number>", 'import { pressesOnACard } from "x"']) expect(other).not.toMatch(KEEPS_PRESSES);
    expect([saysWhatItDrew("presses.drawnOver(was, now, [])"), saysWhatItDrew("const drawn = drawnOver;")]).toEqual([true, false]);

    expect(givenToTheWrongOne("const { goes } = cardToSend<KeptHole>(card, presses.readAsSeen(read));")).toHaveLength(1);
    expect(givenToTheWrongOne("const read = from ? presses.readAsSeen(true_) : true_;")).toHaveLength(1);
    expect(givenToTheWrongOne("await write(sent, from ? presses.readAsSeen(read) : read, from); keepNow({ id, read });")).toEqual([]);

    const button = "<HoleByHoleCard on={() => 1} {...(p ? { pickedUp, onPickUp: (h) => put(h) } : {})} />";
    expect(withoutWhatWasSeen(button)).toEqual(["HoleByHoleCard: seenPickedUp"]);
    expect(withoutWhatWasSeen(button.replace("pickedUp,", "pickedUp, seenPickedUp,"))).toEqual([]);
    expect(withoutWhatWasSeen("<HoleByHoleCard on={() => 1} />"), "it has no such button").toEqual([]);
    expect(withoutWhatWasSeen("<HoleResultCard value={v} /><p>seenOn</p>")).toEqual(["HoleResultCard: seenOn"]);

    expect(readsTheRawList('const ask = pressesOf(m).sideAnswered(slot, order, res, read); const named = "disputed" in res && res.disputed !== undefined;')).toHaveLength(2);
    expect(readsTheRawList("const named = holesNamed(res.disputed, 18); presses.answered(from, { taken: false, disputed: named });")).toEqual(["what `answered` says is let go"]);
    expect(readsTheRawList("const ask = presses.answered(from, { taken: false, disputed: holesNamed(res.disputed, 18) });")).toEqual([]);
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
    // The exact number, so a writer that comes or goes is looked at. By hand: one side's card three (whole, over a card,
    // the first), a team's card three (whole, over a card, the first), a whole stroke card two (over a card, the first: both in `swapCard`,
    // which every such card goes through now, so none has a write of its own), a match at the desk three (its holes, its result, Clear) and
    // at the round code two (its holes, its result), and the one writer of tapped holes. And four that say what a Clear left
    // (24 Dec 2026): each match of a round cleared, and the blank cards given out by a round's Clear, a round dealt again and a cut.
    // And two that say what a card a file begins starts from (25 Dec 2026): a player's stroke card, and a side's.
    // And the entry a stroke card puts back (`ruleOnTheCard`, the late tap, 25 Dec 2026): it says on the match which holes the card moved.
    // And ten that the club writes of its own (27 Dec 2026), each named above until then as one that need not: a file's stroke card over a
    // card, who won each hole, a result, and a side's card; a match worked from its cards, moved to another course, worked again on a
    // corrected card, and on the course its round was given; and a league's absent pair, recorded and judged again (`stampsOfTheClub`).
    expect(stamping, "CONTROL: the sweep reads the writers that do").toBe(31);
  });

  /** A press can land between the read and the write and move nothing but what is kept of the presses: written over, it is gone. */
  it("and every write of the club's own goes only over the presses it read", () => {
    const own = [...sources].flatMap(([file, src]) => clubsOwnIn(src).map((write) => ({ file, ...write })));
    expect(own, "CONTROL: the ten above, and the entry a stroke card puts back").toHaveLength(11);
    expect(own.filter(({ names }) => !names).map(({ file, inFunction }) => `${file}: ${inFunction}`), "spread `still` or `stillInOrder(row)` in its where").toEqual([]);
    const write = (where: string) => `async function zz() {\n  await db.match.updateMany({ where: { id${where} }, data: { ...stampsOfTheClub(was, after, "holes") } });\n}\n`;
    expect([write(""), write(", ...still")].map((src) => clubsOwnIn(src)[0].names), "CONTROL: one that names none is seen").toEqual([false, true]);
  });

  it("and every function that takes a card away is named, with what a press from before it meets", () => {
    const named = Object.fromEntries(Object.entries(TAKES_A_CARD_AWAY).map(([where, { removes }]) => [where, removes]));
    expect(cardsTakenAcross(sources), "a card taken away, and what was kept of its presses with it: say here what a press from before it meets").toEqual(named);
  });

  it("CONTROL: the sweep sees a card taken away by any client, one or many, and nothing else that is deleted", () => {
    const by = (call: string) => cardsTakenIn(`export async function zzTakes(db: Db) {\n  await ${call};\n}\n`);
    for (const call of ["prisma.scorecard.deleteMany({ where })", "tx.matchScorecard.delete({ where: { id } })", "db.teamScorecard.deleteMany({ where: { id } })"]) expect(by(call), call).toEqual(["zzTakes"]);
    for (const call of ["tx.match.deleteMany({ where })", "tx.roundHandicap.deleteMany({ where })", "tx.scorecard.updateMany({ where, data })"]) expect(by(call), call).toEqual([]);
  });

  /** RED when written (24 Dec 2026): nothing leaves a number. Green once both of these doors do. */
  it("a function that takes a card away in a round that goes on leaves its number on the round", () => {
    const leave = leaveTheNumber(sources);
    const must = Object.entries(TAKES_A_CARD_AWAY).filter(([, { leaves }]) => leaves).map(([where]) => where);
    expect(must.filter((where) => !leave.has(where)), "takes a card away and leaves no number behind it: a save from before it is written on the next card").toEqual([]);
  });

  it("CONTROL: a delete planted in a new function is named, and so is one that leaves no number where it should", () => {
    const wipes = (inside: string) => `export async function zzWipesARound(tx: Db) {\n  await tx.scorecard.deleteMany({ where });\n${inside}}\n`;
    const planted = "src/lib/services/zz-planted.ts";
    const named = Object.keys(cardsTakenAcross(new Map([...sources, [planted, wipes("")]]))).filter((where) => !(where in TAKES_A_CARD_AWAY));
    expect(named).toEqual([`${planted}: zzWipesARound`]);

    const keeps = "async function zzKeepsTheNumbers(tx: Db) {\n  await tx.stage.update({ where, data: { cleared: clearedColumn(marks) } });\n}\n";
    const leave = (src: string) => leaveTheNumber(new Map([[planted, src]])).has(`${planted}: zzWipesARound`);
    expect(leave(wipes("")), "it leaves none").toBe(false);
    expect(leave(wipes("  await tx.stage.update({ where, data: { cleared: clearedColumn(marks) } });\n")), "in its own words").toBe(true);
    expect(leave(keeps + wipes("  await zzKeepsTheNumbers(tx);\n")), "through another").toBe(true);
    expect(leave(keeps + wipes("")), "one that is only there beside it").toBe(false);
  });

  it("the numbers a Clear leaves are read and written by the rule alone", () => {
    const copy = /JSON\.(?:parse|stringify)\([^)]*\bcleared\b/;
    expect(copy.test("const marks = JSON.parse(stage.cleared);"), "CONTROL: a copy is seen").toBe(true);
    expect(filesWhere(copy).filter((file) => file !== HOME)).toEqual([]);
  });
});

describe("what is kept of the presses stays at the club", () => {
  /** The models of the schema that have a column, by the client's name for them. */
  const modelsWith = (column: string): string[] =>
    [...readSource("prisma/schema.prisma").matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)]
      .filter(([, , body]) => new RegExp(`^\\s*${column}\\s`, "m").test(body))
      .map(([, name]) => name[0].toLowerCase() + name.slice(1))
      .sort();

  it("every table that keeps an order leaves it out of a read that does not name it, at both clients", () => {
    expect(modelsWith("sends")).toEqual(["match", "matchScorecard", "scorecard", "teamScorecard"]);
    expect(Object.entries(KEPT_FROM_READS).filter(([, kept]) => "sends" in kept).map(([model]) => model).sort()).toEqual(modelsWith("sends"));
    const db = sources.get("src/lib/db.ts")!;
    expect(db.match(/new PrismaClient\(/g)).toHaveLength(2);
    expect(db.match(/\bomit: KEPT_FROM_READS\b/g)).toHaveLength(2);
  });

  /**
   * It is `sends` that never reaches a browser. The write number is what a page says it has `seen`, so a door may name it in its
   * answer, for every one of the four tables: this holds only that a read which did not ask is not handed it.
   */
  it("the write number that came with it is left out of a read that does not name it, where nothing read it before", () => {
    expect(KEPT_FROM_READS.scorecard.writeNo && KEPT_FROM_READS.teamScorecard.writeNo).toBe(true);
  });

  /** RED when written (24 Dec 2026): there is no such column yet. A round is read on nearly every page, and a whole field's numbers are long. */
  it("the numbers a Clear leaves on a round are left out of a read that does not name them", () => {
    const kept: Partial<Record<string, Partial<Record<string, boolean>>>> = KEPT_FROM_READS;
    expect(modelsWith("cleared"), "prisma/schema.prisma keeps no `cleared` on a round (design section 6, A082)").toEqual(["stage"]);
    expect(kept.stage?.cleared, "src/lib/db.ts hands `Stage.cleared` to every read of a round").toBe(true);
  });

  it("only the writers name `sends`, and never a page or a component", () => {
    expect(filesWhere(NAMES_A_COLUMN)).toEqual(NAME_THE_COLUMNS);
    expect(NAME_THE_COLUMNS.filter((file) => file.endsWith(".tsx") || file.includes("/components/"))).toEqual([]);
  });
});

import { readdirSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BLANK_CARD_WRITES, notABlankCard } from "./blank-card-writes";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A BEST BALL SIDE BEGINS IN ONE PLACE (A062, GPL ruling 10 Dec 2026; PE design sections 2 and 7).
 *
 * A side has begun a round when a hole score is saved for one of its members while he is on the side (or on
 * the side's own card). That instant is recorded by ONE writer, `scoreWrite` in `services/side-in-round.ts`,
 * which every card write goes through. Two halves:
 *
 *   1. The sweeps. `SideInRound` is written only in `side-in-round.ts` (and deleted with a round in
 *      `purge.ts`); no stroke card (`Scorecard`, `TeamScorecard`) is written outside a `scoreWrite` callback,
 *      on the callback's own client; the whole-round clear and the membership writer ask the one clearer. A
 *      control recognises the exact lines this replaced, so a sweep that finds nothing is known to look.
 *   2. The writer's rule, on a stand-in database (the audit file proves it on real rows): which sides a card
 *      begins, that a write which did not land or an empty card stamps nothing, that a side already begun is
 *      left alone, and that every other format pays nothing — no transaction, no extra query. Slice 2 (the second
 *      read of #1721): the same card sent again stamps nothing (F1), a card emptied that leaves its side with no
 *      card starts the side again (F2), and the transaction's limits are said (F3). N-BBSTART (12 Dec 2026), when a
 *      figure began to read the start: one side's saves go one at a time, the locks before any read.
 */

/* ── 1. The sweeps ──────────────────────────────────────────────────────── */

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? e.name === "__tests__" ? [] : files(`${dir}/${e.name}`)
      : /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
  );

/** The text of a call's arguments: from the `(` at `open` to its matching `)`. */
function argsAt(src: string, open: number): { text: string; end: number } {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "(") depth += 1;
    else if (src[i] === ")") {
      depth -= 1;
      if (depth === 0) return { text: src.slice(open + 1, i), end: i };
    }
  }
  return { text: src.slice(open + 1), end: src.length };
}

const SIDE_IN_ROUND_WRITE = /\.sideInRound\.(create|createMany|upsert|update|updateMany|delete|deleteMany)\(|(INSERT INTO|UPDATE|DELETE FROM)\s+"SideInRound"/;
const CARD_WRITE = /\b(\w+)\.(scorecard|teamScorecard)\.(create|createMany|upsert|update|updateMany)\(/g;

/**
 * Every stroke-card write in `src` that is NOT inside a `scoreWrite` callback on that callback's client:
 * `file: receiver.model.method`. A create always writes strokes (its default is a card); an update counts only
 * when it writes them (a status, a signature or an approval is not a score).
 */
export function cardWritesOutsideTheWrap(file: string, src: string): string[] {
  const spans: Array<[number, number]> = [];
  for (const m of src.matchAll(/\bscoreWrite\s*(<[^>]*>)?\s*\(/g)) {
    const open = m.index! + m[0].length - 1;
    spans.push([open, argsAt(src, open).end]);
  }
  const out: string[] = [];
  for (const m of src.matchAll(CARD_WRITE)) {
    const [, receiver, model, method] = m;
    const args = argsAt(src, m.index! + m[0].length - 1).text;
    const isCreate = method === "create" || method === "createMany" || method === "upsert";
    if (!isCreate && !/\bstrokes\b/.test(args)) continue;
    const inside = spans.some(([a, b]) => m.index! > a && m.index! < b);
    if (inside && receiver === "db") continue;
    out.push(`${file}: ${receiver}.${model}.${method}`);
  }
  return out;
}

/**
 * Card writes allowed outside the wrap, by name, each with its reason: every one writes a BLANK card, which
 * cannot begin a side (`isReturnedCard`), and each is read to be one (`notABlankCard`, below). Seeds, fixtures and
 * scripts live outside `src` and are not swept.
 */
const ALLOWED_OUTSIDE = BLANK_CARD_WRITES;

/** One value of an object literal: from `from` to the first `,` or closing bracket at its own depth. */
function valueFrom(src: string, from: number): string {
  let depth = 0;
  for (let i = from; i < src.length; i += 1) {
    const c = src[i];
    if (c === "{" || c === "(" || c === "[") depth += 1;
    else if (c === "}" || c === ")" || c === "]") {
      if (depth === 0) return src.slice(from, i);
      depth -= 1;
    } else if (c === "," && depth === 0) return src.slice(from, i);
  }
  return src.slice(from);
}
const squash = (s: string) => s.replace(/\s+/g, "");

/**
 * WHAT THE ROW HELD IS READ FROM THAT ROW (PE review of #1726, C1). Every `scoreWrite` call whose callback UPSERTS
 * a card and whose `before` does not read that same row, as `file: model where`. The `before` the call names
 * (`before`, or `before: name`) must be a `const` defined above the call, taking the transaction's `db`, whose body
 * reads `db.<the upsert's model>.findUnique({ where: <the upsert's own where> })`. A `before` answering null, a
 * read of another row or another table, or a read on the shared client is listed.
 */
export function upsertsNotReadingTheirOwnRow(file: string, src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\bscoreWrite\s*(<[^>]*>)?\s*\(/g)) {
    const open = m.index! + m[0].length - 1;
    const { text: args } = argsAt(src, open);
    const up = /\bdb\.(\w+)\.upsert\(\{\s*where:/.exec(args);
    if (!up) continue;
    const wrote = `${up[1]} ${squash(valueFrom(args, up.index + up[0].length))}`;
    const named = /\bbefore(?:\s*:\s*(\w+))?\s*[,}]/.exec(args);
    const above = src.slice(Math.max(0, m.index! - 1500), m.index!);
    const def = named ? [...above.matchAll(new RegExp(`const ${named[1] ?? "before"} = async \\(db(?:: ScoreDb)?\\) =>`, "g"))].at(-1) : undefined;
    const body = def ? above.slice(def.index!, def.index! + 400) : "";
    const read = /\bdb\.(\w+)\.findUnique\(\{\s*where:/.exec(body);
    const reads = read ? `${read[1]} ${squash(valueFrom(body, read.index + read[0].length))}` : null;
    if (reads !== wrote) out.push(`${file}: ${wrote}`);
  }
  return out;
}

describe("the sweeps: one writer of when a side began, and every card write goes through it", () => {
  it("control: the sweep sees the lines this replaced, and passes the wrapped form", () => {
    // The exact unwrapped writes the four save paths held before A062 (play.ts, tournament.ts, scorecard-write.ts).
    const before = [
      "const row = await prisma.teamScorecard.upsert({ where: key, update: { strokes: JSON.stringify(clean) }, create: createData(clean), select: { strokes: true } });",
      "const won = await prisma.teamScorecard.updateMany({ where: { id: existing.id, strokes: existing.strokes }, data: { strokes: JSON.stringify(verdict.card) } });",
      "await prisma.teamScorecard.create({ data: createData(verdict.card) });",
      "const saved = await prisma.scorecard.upsert({ where: { stageId_playerId: { stageId, playerId } }, update: { strokes: JSON.stringify(clean) }, create: { eventId, stageId, playerId, strokes: JSON.stringify(clean) } });",
      "await prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: JSON.stringify(clean) } });",
    ].join("\n");
    expect(cardWritesOutsideTheWrap("before.ts", before)).toEqual([
      "before.ts: prisma.teamScorecard.upsert",
      "before.ts: prisma.teamScorecard.updateMany",
      "before.ts: prisma.teamScorecard.create",
      "before.ts: prisma.scorecard.upsert",
      "before.ts: prisma.scorecard.create",
    ]);
    const wrapped =
      "await scoreWrite(eventId, round, { teamId: null, playerIds: [p], card }, async (db) => ({ landed: true, result: await db.scorecard.upsert({ where: w, update: { strokes: s }, create: { strokes: s } }) }));";
    expect(cardWritesOutsideTheWrap("after.ts", wrapped)).toEqual([]);
    // Inside the wrap but on the shared client: the write escapes the transaction, and is caught.
    expect(cardWritesOutsideTheWrap("escape.ts", wrapped.replace("await db.scorecard", "await prisma.scorecard"))).toEqual(["escape.ts: prisma.scorecard.upsert"]);
    // A status write is not a score.
    expect(cardWritesOutsideTheWrap("status.ts", 'await prisma.scorecard.update({ where: { id }, data: { status: "approved" } });')).toEqual([]);
    // And the sweep reads the real save paths: each holds a wrapped card write.
    for (const f of ["src/lib/services/scorecard-write.ts", "src/app/actions/tournament.ts", "src/lib/services/team-card-write.ts"]) {
      expect(readSource(f), `${f} holds no scoreWrite`).toMatch(/\bscoreWrite\s*\(/);
    }
  });

  it("no stroke card is written outside a scoreWrite callback", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const outside = files("src").flatMap((f) => cardWritesOutsideTheWrap(f, readSource(f)));
    expect(outside.filter((w) => !(w in ALLOWED_OUTSIDE)), "write the card inside scoreWrite (services/side-in-round.ts), on the callback's db").toEqual([]);
    // Every allowance is still used, so the list cannot rot into a blanket pass.
    for (const name of Object.keys(ALLOWED_OUTSIDE)) expect(outside, `${name} is allowed but no longer exists`).toContain(name);
  });

  it("every card write the two sweeps let past writes a blank card: each stroke null, and no mark", () => {
    const blank = "const b = JSON.stringify(new Array(n).fill(null));\nawait tx.scorecard.createMany({ data: ids.map((playerId) => ({ eventId, stageId, playerId, strokes: b })) });";
    expect(notABlankCard("ok.ts", blank)).toEqual([]);
    // CONTROLS: strokes copied from a card, a list filled with a score, a mark said of a blank hole, the first of two writes.
    expect(notABlankCard("kept.ts", blank.replace("strokes: b", "strokes: c.strokes"))).toEqual(["kept.ts: tx.scorecard.createMany"]);
    expect(notABlankCard("par.ts", blank.replace("fill(null)", "fill(4)"))).toEqual(["par.ts: tx.scorecard.createMany"]);
    expect(notABlankCard("mark.ts", blank.replace("strokes: b", "strokes: b, pickUpMarks: m"))).toEqual(["mark.ts: tx.scorecard.createMany"]);
    expect(notABlankCard("two.ts", `${blank.replace("strokes: b", "strokes: s")}\n${blank}`)).toEqual(["two.ts: tx.scorecard.createMany"]);
    const listed = [...new Set(Object.keys(BLANK_CARD_WRITES).map((w) => w.slice(0, w.indexOf(":"))))];
    expect(listed.flatMap((f) => notABlankCard(f, readSource(f)))).toEqual([]);
  });

  it("control: the prior-card sweep passes a read of the upsert's own row, and lists null, another row and another table", () => {
    const call = (before: string, scored = "before") =>
      `${before}\nconst row = await scoreWrite(eventId, round, { teamId, playerIds: [], card: clean, ${scored} }, async (db) => ({ landed: true, result: await db.teamScorecard.upsert({ where: key, update: { strokes: s }, create: c }) }));`;
    const own = "const before = async (db: ScoreDb) => cardOfRow(await db.teamScorecard.findUnique({ where: key, select: { strokes: true } }));";
    expect(upsertsNotReadingTheirOwnRow("ok.ts", call(own))).toEqual([]);
    // Named another way (`before: was`), as the two imports name it.
    expect(upsertsNotReadingTheirOwnRow("ok.ts", call(own.replace("const before", "const was"), "before: was"))).toEqual([]);
    expect(upsertsNotReadingTheirOwnRow("null.ts", call("const before = async () => null;"))).toEqual(["null.ts: teamScorecard key"]);
    expect(upsertsNotReadingTheirOwnRow("inline.ts", call(own, "before: async () => null"))).toEqual(["inline.ts: teamScorecard key"]);
    expect(upsertsNotReadingTheirOwnRow("row.ts", call(own.replace("where: key", "where: otherKey")))).toEqual(["row.ts: teamScorecard key"]);
    expect(upsertsNotReadingTheirOwnRow("table.ts", call(own.replace("db.teamScorecard.findUnique", "db.scorecard.findUnique")))).toEqual(["table.ts: teamScorecard key"]);
    expect(upsertsNotReadingTheirOwnRow("shared.ts", call(own.replace("await db.teamScorecard", "await prisma.teamScorecard")))).toEqual(["shared.ts: teamScorecard key"]);
  });

  it("every upserting card write reads its own row for what it held (F1 at every door)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const listed = files("src").flatMap((f) => upsertsNotReadingTheirOwnRow(f, readSource(f)));
    // No door is excused (12 Dec 2026): `writeScorecard`'s plain save read its card before the transaction opened, and a
    // clear landing in between lost the side its start (window N1).
    expect(listed, "the `before` of an upsert must read db.<model>.findUnique with the upsert's own where").toEqual([]);
    // One write for every caller since 24 Dec 2026 (`swapCard`), which lands only over the strokes its `before` answers with.
    expect([...readSource("src/lib/services/scorecard-write.ts").matchAll(/\bscoreWrite\s*\(/g)].length, "the player's own card is not swept").toBe(1);
    // The sweep reads the doors it is for: the one writer of a side's card (whole, and against what was read), the console's
    // import of a file, and no write of its own left in the round code (12 Dec 2026: both go to `writeTeamCard`).
    const seen = (f: string) => [...readSource(f).matchAll(/\bscoreWrite\s*\(/g)].length;
    expect(seen("src/lib/services/team-card-write.ts")).toBe(2);
    expect(seen("src/app/actions/play.ts")).toBe(0);
    expect(seen("src/app/actions/tournament.ts")).toBe(2);
  });

  it("SideInRound is written only by side-in-round.ts, and deleted with a round only by purge.ts", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const writers = files("src").filter((f) => SIDE_IN_ROUND_WRITE.test(readSource(f)));
    expect(writers.sort()).toEqual(["src/lib/services/purge.ts", "src/lib/services/side-in-round.ts"]);
    // The control: the pattern sees a write when there is one.
    expect(SIDE_IN_ROUND_WRITE.test("await prisma.sideInRound.updateMany({ where, data: { beganAt } })")).toBe(true);
  });

  it("the membership writer, the freeze and the whole-round clear ask the one writer and the one clearer", () => {
    const rh = readSource("src/lib/services/round-handicap.ts");
    /** One top-level function's text: from its declaration to the first closing brace at column 0. */
    const body = (src: string, from: string) => {
      const start = src.indexOf(from);
      expect(start, `${from} not found`).toBeGreaterThan(-1);
      const rest = src.slice(start);
      const end = rest.search(/\r?\n\}\r?\n/);
      expect(end, `${from} has no end`).toBeGreaterThan(0);
      return rest.slice(0, end);
    };
    expect(body(rh, "async function sideMembershipChanged("), "an emptied side must start again").toMatch(/sideStartsAgain\(db, \{ eventId, teamId \}\)/);
    expect(body(rh, "export async function freezeRoundHandicaps("), "the freeze must record the sides there").toMatch(/sidesThereAtFreeze\(/);
    const t = readSource("src/app/actions/tournament.ts");
    // Both on the clear's own transaction (N4, 11 Dec 2026): the cards and the starts go together, or nothing goes.
    expect(body(t, "export async function clearRoundScores("), "the whole-round clear must clear every side's start").toMatch(/sideStartsAgain\(tx, \{ eventId, stageId \}\)/);
    // F2 of the second read of #1721: clearing chosen players' cards asks the one clearer of a side left with no card.
    expect(body(t, "export async function clearRoundScores("), "clearing chosen players must start a side left with no card again").toMatch(
      /sidesLeftWithoutACardStartAgain\(tx, eventId, \{ id: stageId, format: stage\.format \}, \{ teamId: null, playerIds: scoped \}\)/,
    );
    // N-BBSTART: whether a side has begun is asked of its recorded start, never of when its row was made.
    const changed = body(rh, "async function sideMembershipChanged(");
    expect(changed).toMatch(/sideInRound\.findUnique\(/);
    expect(changed, "a side made early is not a side that has started").not.toMatch(/createdAt|frozenAt/);
    // "Has this side a card in" has one answer: the membership writer asks the same function the save path does.
    expect(body(rh, "async function sidePlayedIn("), "sidePlayedIn must ask sidesHoldingACard").toMatch(/sidesHoldingACard\(/);
  });
});

/* ── 2. The writer's rule, on a stand-in database ───────────────────────── */

type Side = { id: string; stageId: string | null; members: { playerId: string }[]; rounds: { beganAt: Date | null }[] };
const db = vi.hoisted(() => {
  const log: string[] = [];
  /** The round's sides, and the cards in: filed under a side (`teamCards`) and players' own (`ownCards`). */
  const state = {
    teams: [] as Side[],
    teamCards: [] as Array<{ teamId: string; strokes: string }>,
    ownCards: [] as Array<{ playerId: string; strokes: string }>,
    options: [] as unknown[],
    /** Each lock taken, with how much had been done by then: kept beside the log, so the steps read as they ran. */
    locks: [] as Array<{ sql: string; after: string[] }>,
  };
  const tx = {
    $queryRaw: async (text: TemplateStringsArray) => {
      state.locks.push({ sql: text.join("?").replace(/\s+/g, " ").trim(), after: [...log] });
      return [];
    },
    team: {
      findMany: async () => {
        log.push("team.findMany");
        return state.teams;
      },
    },
    teamScorecard: {
      findMany: async (a: { where: { teamId: { in: string[] } } }) => {
        log.push("teamScorecard.findMany");
        return state.teamCards.filter((c) => a.where.teamId.in.includes(c.teamId));
      },
    },
    scorecard: {
      findMany: async (a: { where: { playerId: { in: string[] } } }) => {
        log.push("scorecard.findMany");
        return state.ownCards.filter((c) => a.where.playerId.in.includes(c.playerId));
      },
    },
    sideInRound: {
      createMany: async (a: { data: Array<{ teamId: string; beganAt?: Date; thereAtFreeze?: boolean }> }) => {
        log.push(`createMany ${a.data.map((d) => d.teamId).join(",")}`);
        return { count: a.data.length };
      },
      updateMany: async (a: { where: { teamId?: { in: string[] } }; data: { beganAt?: Date | null } }) => {
        // A start taken away is said as such: `beganAt: null` is the clearer, anything else the stamp or the freeze.
        log.push(`${a.data.beganAt === null ? "clear" : "updateMany"} ${a.where.teamId?.in.join(",") ?? ""}`);
        return { count: 0 };
      },
      deleteMany: async (a: { where: Record<string, string> }) => {
        log.push(`deleteMany ${JSON.stringify(a.where)}`);
        return { count: 0 };
      },
    },
  };
  const prisma = {
    ...tx,
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>, options?: unknown) => {
      state.options.push(options);
      log.push("BEGIN");
      const out = await fn(tx);
      log.push("COMMIT");
      return out;
    },
  };
  return { log, state, tx, prisma };
});
vi.mock("@/lib/db", () => ({ prisma: db.prisma }));
/** The round's day (`score-day.ts`): already marked today, unless a test says otherwise. */
const day = vi.hoisted(() => ({ marked: true }));
vi.mock("@/lib/services/score-day", () => ({
  scoreDayMarked: () => day.marked,
  markScoreDay: async (_eventId: string, stageId: string) => {
    if (!day.marked) db.log.push(`mark the day of ${stageId}`);
  },
}));

const { scoreWrite, sidesThisCardBegins, sidesOfThisCard, sidesThereAtFreeze, sideStartsAgain, savesAHole, SCORE_WRITE_TRANSACTION } = await import(
  "@/lib/services/side-in-round"
);

const ROUND = "zz-round";
const BEST_BALL = { id: ROUND, format: "Best Ball" };
const ONE_HOLE = [5, null, null];
/** No card was stored before the write. */
const NO_CARD = async () => null;
/** The row held this card before the write. */
const held = (card: (number | null)[]) => async () => card;
const side = (id: string, members: string[], began: Date | null = null, stageId: string | null = ROUND): Side => ({
  id,
  stageId,
  members: members.map((playerId) => ({ playerId })),
  rounds: began ? [{ beganAt: began }] : [],
});

/** A card write that says whether it landed, logging which client it was handed. */
const writing = (landed = true) =>
  vi.fn(async (client: unknown) => {
    db.log.push(client === db.tx ? "write (in the transaction)" : client === db.prisma ? "write (shared client)" : "write (unknown client)");
    return { landed, result: "zz-result" };
  });

beforeEach(() => {
  db.log.length = 0;
  db.state.teams = [side("A", ["a1", "a2"]), side("B", ["b1"]), side("Empty", [])];
  db.state.teamCards = [];
  db.state.ownCards = [];
  db.state.options = [];
  db.state.locks = [];
});

describe("the writer's rule", () => {
  it("every other format pays nothing once the round's day is marked: the write on the shared client, no transaction, no extra query", async () => {
    for (const format of ["Stroke Play", "Four-Ball", "Scramble", "Match Play"]) {
      db.log.length = 0;
      const before = vi.fn(NO_CARD);
      expect(await scoreWrite("zz-event", { id: ROUND, format }, { teamId: null, playerIds: ["a1"], card: ONE_HOLE, before }, writing())).toBe("zz-result");
      expect(db.log, format).toEqual(["write (shared client)"]);
      // What the row held is asked only in Best Ball: not even that read is paid here.
      expect(before, format).not.toHaveBeenCalled();
    }
  });

  it("the round's first hole of the day marks the day, once, after the write; a card sent again, or cleared, marks nothing (N-NOTCLOSED)", async () => {
    day.marked = false;
    try {
      const save = async (format: string, card: (number | null)[], before: () => Promise<(number | null)[] | null>, landed = true) => {
        db.log.length = 0;
        await scoreWrite("zz-event", { id: ROUND, format }, { teamId: null, playerIds: ["a1"], card, before }, writing(landed));
        return db.log.filter((l) => l.startsWith("mark") || l === "COMMIT" || l.startsWith("write"));
      };
      const mark = `mark the day of ${ROUND}`;
      expect(await save("Stroke Play", ONE_HOLE, NO_CARD)).toEqual(["write (shared client)", mark]);
      // Best Ball: after the transaction has committed, never inside it.
      expect(await save("Best Ball", ONE_HOLE, NO_CARD)).toEqual(["write (in the transaction)", "COMMIT", mark]);
      for (const format of ["Stroke Play", "Best Ball"]) {
        expect(await save(format, [5, 4, null], held([5, 4, null])), `${format}, sent again`).not.toContain(mark);
        expect(await save(format, [null, null, null], held([5, 4, null])), `${format}, cleared`).not.toContain(mark);
        expect(await save(format, ONE_HOLE, NO_CARD, false), `${format}, refused`).not.toContain(mark);
      }
    } finally {
      day.marked = true;
    }
  });

  it("Best Ball: a member's first score stamps his side, inside the card's own transaction", async () => {
    expect(await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: ONE_HOLE, before: NO_CARD }, writing())).toBe("zz-result");
    expect(db.log).toEqual(["BEGIN", "write (in the transaction)", "team.findMany", "createMany A", "updateMany A", "COMMIT"]);
  });

  it("one side's saves go one at a time: the Event, then its sides' rows, locked before the card is read; nothing in any other format", async () => {
    const before = vi.fn(async () => {
      db.log.push("read what the row held");
      return null;
    });
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: ONE_HOLE, before }, writing());
    expect(db.state.locks.map((l) => l.after)).toEqual([["BEGIN"], ["BEGIN"]]);
    expect(db.log.slice(0, 3)).toEqual(["BEGIN", "read what the row held", "write (in the transaction)"]);
    const [event, sides] = db.state.locks.map((l) => l.sql);
    // LOCK ORDER (B140): the Event first. KEY SHARE waits for a press that holds it FOR UPDATE and not for another card.
    expect(event).toMatch(/FROM "Event" .* FOR KEY SHARE$/);
    expect(sides).toMatch(/FROM "Team" t .* ORDER BY t\."id" FOR NO KEY UPDATE OF t$/);
    db.state.locks = [];
    await scoreWrite("zz-event", { id: ROUND, format: "Four-Ball" }, { teamId: null, playerIds: ["a1"], card: ONE_HOLE, before }, writing());
    expect(db.state.locks).toEqual([]);
  });

  it("F3: the transaction's limits are said, not Prisma's defaults (2 s to connect, 5 s to finish)", async () => {
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: ONE_HOLE, before: NO_CARD }, writing());
    expect(db.state.options).toEqual([SCORE_WRITE_TRANSACTION]);
    expect(SCORE_WRITE_TRANSACTION.timeout, "a slow save must not fail on the default limit").toBeGreaterThan(5_000);
    expect(SCORE_WRITE_TRANSACTION.maxWait).toBeGreaterThan(2_000);
  });

  it("F1: the same card sent again saves no hole, so it stamps nothing; a changed or added hole does", async () => {
    // The card he entered before he was put on the side, sent again unchanged (a replay, save-and-certify, a re-import).
    const before = vi.fn(held([5, 4, null]));
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: [5, 4, null], before }, writing());
    expect(db.log, "an unchanged re-save started the side").toEqual(["BEGIN", "write (in the transaction)", "COMMIT"]);
    // Asked inside the transaction, before the write.
    expect(before).toHaveBeenCalledWith(db.tx);
    // A write that only clears a hole saves no score either, and the card still holds one: nothing to clear.
    db.log.length = 0;
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: [5, null, null], before: held([5, 4, null]) }, writing());
    expect(db.log).toEqual(["BEGIN", "write (in the transaction)", "COMMIT"]);
    // The control: a hole added, and a hole changed, are each a score saved while he is on the side.
    for (const card of [[5, 4, 6], [5, 3, null]]) {
      db.log.length = 0;
      await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card, before: held([5, 4, null]) }, writing());
      expect(db.log, JSON.stringify(card)).toEqual(["BEGIN", "write (in the transaction)", "team.findMany", "createMany A", "updateMany A", "COMMIT"]);
    }
  });

  it("whether a write saved a hole: some hole now holds a stroke the row did not (savesAHole)", () => {
    expect(savesAHole(null, [5, null])).toBe(true);
    expect(savesAHole(null, [null, null])).toBe(false);
    expect(savesAHole(null, [0, null]), "a nought is no score").toBe(false);
    expect(savesAHole([5, 4], [5, 4])).toBe(false);
    expect(savesAHole([5, 4], [5, null]), "clearing a hole saves none").toBe(false);
    expect(savesAHole([5, 4], [5, 5])).toBe(true);
    expect(savesAHole([5], [5, 4]), "a stored card shorter than the round (an import of the front nine)").toBe(true);
    expect(savesAHole([5, 4, 3], [5, 4]), "holes past the card sent are not its to save").toBe(false);
  });

  it("F2: a card emptied leaves its begun side with no card, and the side starts again; a side still holding one keeps it", async () => {
    const begun = new Date("2026-06-14T08:05:00Z");
    // A1's own card was the side's only card; it is emptied (an empty save of a mis-keyed hole).
    db.state.teams = [side("A", ["a1", "a2"], begun), side("B", ["b1"], begun)];
    db.state.ownCards = [{ playerId: "a1", strokes: "[null,null,null]" }];
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: [null, null, null], before: held([5, null, null]) }, writing());
    expect(db.log).toEqual(["BEGIN", "write (in the transaction)", "team.findMany", "teamScorecard.findMany", "scorecard.findMany", "clear A", "COMMIT"]);
    // His partner still has a card in: the side has begun, and keeps its start.
    db.log.length = 0;
    db.state.ownCards = [{ playerId: "a1", strokes: "[null,null,null]" }, { playerId: "a2", strokes: "[4,null,null]" }];
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: [null, null, null], before: held([5, null, null]) }, writing());
    expect(db.log, "a side still holding a card lost its start").toEqual(["BEGIN", "write (in the transaction)", "team.findMany", "teamScorecard.findMany", "scorecard.findMany", "COMMIT"]);
    // A card filed under the side counts as the side's (a partner's, or the side's own).
    db.log.length = 0;
    db.state.ownCards = [];
    db.state.teamCards = [{ teamId: "A", strokes: "[4,null,null]" }];
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: [null, null, null], before: held([5, null, null]) }, writing());
    expect(db.log).not.toContain("clear A");
    // An empty save over a card that held nothing clears nothing and asks nothing.
    db.log.length = 0;
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["b1"], card: [null, null, null], before: held([null, null, null]) }, writing());
    expect(db.log).toEqual(["BEGIN", "write (in the transaction)", "COMMIT"]);
    // A side that had not begun is left alone (one read).
    db.log.length = 0;
    db.state.teams = [side("A", ["a1", "a2"])];
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: [null, null, null], before: held([5, null, null]) }, writing());
    expect(db.log).toEqual(["BEGIN", "write (in the transaction)", "team.findMany", "COMMIT"]);
    // A write that did not land clears nothing.
    db.log.length = 0;
    db.state.teams = [side("A", ["a1", "a2"], begun)];
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: [null, null, null], before: held([5, null, null]) }, writing(false));
    expect(db.log).toEqual(["BEGIN", "write (in the transaction)", "COMMIT"]);
  });

  it("which sides a card belongs to: the side it is filed under, or every side its player is on (sidesOfThisCard)", () => {
    const sides = [side("A", ["a1", "a2"]), side("B", ["b1"]), side("Empty", [])];
    expect(sidesOfThisCard(sides, { teamId: null, playerIds: ["b1"] }).map((s) => s.id)).toEqual(["B"]);
    // Filed under a side for somebody no longer on it: still that side's card (it can be the side's last).
    expect(sidesOfThisCard(sides, { teamId: "A", playerIds: ["b1"] }).map((s) => s.id)).toEqual(["A"]);
    expect(sidesOfThisCard(sides, { teamId: "Empty", playerIds: [] }).map((s) => s.id)).toEqual(["Empty"]);
    expect(sidesOfThisCard(sides, { teamId: null, playerIds: ["zz-nobody"] })).toEqual([]);
  });

  it("a side already begun is left alone: one read, no write (the steady state of every later hole)", async () => {
    db.state.teams = [side("A", ["a1", "a2"], new Date("2026-06-14T08:05:00Z"))];
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a2"], card: ONE_HOLE, before: NO_CARD }, writing());
    expect(db.log).toEqual(["BEGIN", "write (in the transaction)", "team.findMany", "COMMIT"]);
  });

  it("a write that did not land, and an empty card, stamp nothing", async () => {
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: ONE_HOLE, before: NO_CARD }, writing(false));
    expect(db.log).toEqual(["BEGIN", "write (in the transaction)", "COMMIT"]);
    for (const card of [[null, null, null], [0, 0, null], []]) {
      db.log.length = 0;
      await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card, before: NO_CARD }, writing());
      expect(db.log, JSON.stringify(card)).toEqual(["BEGIN", "write (in the transaction)", "COMMIT"]);
    }
  });

  it("a player on no side stamps nothing", async () => {
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["zz-nobody"], card: ONE_HOLE, before: NO_CARD }, writing());
    expect(db.log).toEqual(["BEGIN", "write (in the transaction)", "team.findMany", "COMMIT"]);
  });

  it("which sides a card begins: the side he is on NOW, among the round's sides", () => {
    const sides = [side("A", ["a1", "a2"]), side("B", ["b1"]), side("Empty", [])];
    // His own card: the side he is on.
    expect(sidesThisCardBegins(sides, { teamId: null, playerIds: ["b1"] })).toEqual(["B"]);
    // A partner card under a side: only while he is on it.
    expect(sidesThisCardBegins(sides, { teamId: "A", playerIds: ["a2"] })).toEqual(["A"]);
    expect(sidesThisCardBegins(sides, { teamId: "A", playerIds: ["b1"] }), "a card filed under a side he is not on").toEqual([]);
    // A side's own card: that side, while it has a member.
    expect(sidesThisCardBegins(sides, { teamId: "B", playerIds: [] })).toEqual(["B"]);
    expect(sidesThisCardBegins(sides, { teamId: "Empty", playerIds: [] }), "an empty side's old card").toEqual([]);
    // No side named and nobody scored: nothing.
    expect(sidesThisCardBegins(sides, { teamId: null, playerIds: [] })).toEqual([]);
  });

  it("the round's own sides where it has any, never the tournament's as well (sidesOfRound)", async () => {
    db.state.teams = [side("Wide", ["a1"], null, null), side("Own", ["b1"])];
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: ONE_HOLE, before: NO_CARD }, writing());
    expect(db.log, "a tournament-wide side was stamped in a round with sides of its own").toEqual(["BEGIN", "write (in the transaction)", "team.findMany", "COMMIT"]);
    db.log.length = 0;
    db.state.teams = [side("Wide", ["a1"], null, null)];
    await scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: ONE_HOLE, before: NO_CARD }, writing());
    expect(db.log).toContain("createMany Wide");
  });

  it("a write that throws is not stamped: the transaction carries the error", async () => {
    await expect(
      scoreWrite("zz-event", BEST_BALL, { teamId: null, playerIds: ["a1"], card: ONE_HOLE, before: NO_CARD }, async () => {
        throw new Error("zz refused");
      }),
    ).rejects.toThrow("zz refused");
    expect(db.log).toEqual(["BEGIN"]);
  });

  it("the freeze records only the round's sides with a member, and only in Best Ball", async () => {
    db.state.teams = [
      { ...side("A", ["a1"]), _count: { members: 1 } } as Side,
      { ...side("Empty", []), _count: { members: 0 } } as Side,
    ];
    expect(await sidesThereAtFreeze(db.prisma as never, "zz-event", { id: ROUND, format: "Stroke Play" })).toEqual([]);
    expect(db.log, "another format asked a question").toEqual([]);
    const statements = await sidesThereAtFreeze(db.prisma as never, "zz-event", BEST_BALL);
    expect(statements).toHaveLength(2);
    await Promise.all(statements);
    expect(db.log).toEqual(["team.findMany", "createMany A", "updateMany A"]);
  });

  it("the clearer deletes by the side, or by the round, always within the event", async () => {
    await sideStartsAgain(db.prisma as never, { eventId: "zz-event", teamId: "A" });
    await sideStartsAgain(db.prisma as never, { eventId: "zz-event", stageId: ROUND });
    expect(db.log).toEqual([`deleteMany {"eventId":"zz-event","teamId":"A"}`, `deleteMany {"eventId":"zz-event","stageId":"${ROUND}"}`]);
  });
});

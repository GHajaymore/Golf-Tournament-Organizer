import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { cardAsShown } from "./card-as-shown";
import { clearAsShown } from "./clear-as-shown";

/**
 * SCORES A PHONE SENDS FOR A PLAYER WHO IS NO LONGER IN ITS GROUP (golf ruling of 23 Dec 2026, rows T5 to T7, T10 and T12), on real rows
 * through the real doors. The hard cases, written before the build.
 *
 * Ann keeps her group's card with no signal: holes 1 and 2 for Bea are on Ann's phone and nowhere else. The desk, which has seen nothing
 * from the group, moves Bea. The signal comes back and Ann's phone sends what it holds.
 *
 * RULED. Nothing goes on Bea's card: only her marker or the committee writes it. The club takes the FIGURES: one line in Recent changes
 * with every score the phone holds that the card does not, and what the card has. Ann's phone is answered in a sentence, for good. Where
 * the sheet is only hidden the answer is to wait, and the club is told nothing. Two players the club never drew together get today's
 * answer, and leave no line.
 *
 * THREE DOORS. My card (`saveScorecard`), several cards in one save (`saveScorecards`) and the round code (`savePlayCard`, on a round kept
 * by one scorer per group). Every sentence below is the ruling's, whole.
 *
 * HOW THE CLUB COMES TO KNOW who was drawn together is by the desk's own presses, never by a row written here: Move, Replace, a sheet
 * drawn again, a draft over a shown sheet, Unpublish.
 *
 * A test called CONTROL holds today. The others are red until the build. A red that begins "fixture" is the test's own.
 *
 * The rows are this file's own, under `zz-stroke-left`: a club for each test, deleted in its `finally`. The round has no day, so nobody
 * has teed off by the clock and the desk may change the sheet.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/scores-for-a-player-no-longer-in-the-group.audit.test.ts
 */
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));
const who = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getSession: async () => who.session,
}));

/** THE CLUB'S LINE THAT CANNOT BE WRITTEN: while `down`, any write of a line of this kind fails, as a database that has gone would. */
const record = vi.hoisted(() => ({ down: false, refused: 0 }));
/** WHAT LANDS BETWEEN A PRESS'S LOOK AND ITS WRITE: before the mark Got it leaves is written, and before a round's sheet is. */
const between = vi.hoisted(() => ({ mark: null as null | (() => Promise<void>), sheet: null as null | (() => Promise<void>) }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  return {
    prisma: new Client().$extends({
      query: {
        auditLog: {
          async $allOperations({ operation, args, query }) {
            if (record.down && /create|upsert/.test(operation) && JSON.stringify(args).includes("scores-not-taken")) {
              record.refused += 1;
              throw new Error("the record could not be written");
            }
            if (between.mark && operation === "create" && JSON.stringify(args).includes("scores-not-taken.read")) await between.mark();
            return query(args);
          },
        },
        stage: {
          async updateMany({ args, query }) {
            if (between.sheet && ("teeSheet" in args.data || "teeSheetPublished" in args.data)) await between.sheet();
            return query(args);
          },
        },
      },
    }),
  };
});

const { moveInTeeSheet, replaceInTeeSheet, saveTeeSheet, setTeeSheetPublished } = await import("@/app/actions/tee-sheet");
const desk = await import("@/app/actions/tournament");
const { approveScorecard, removeSignup, saveScorecard, saveScorecards } = desk;
const { disqualifyPlayer } = await import("@/app/actions/disqualify");
const { claimPlayerSlot, savePlayCard } = await import("@/app/actions/play");
const { recentChanges } = await import("@/lib/services/recent-changes");
const { LINES_AT_ONCE, SCORES_NOT_TAKEN, scoresNotTakenFor } = await import("@/lib/services/scores-not-taken");
const { scoresNotTakenWords } = await import("@/lib/domain/card-write");
const { WITHDRAWN_WORDS } = await import("@/lib/domain/score-refusal");
const { clearRateLimit } = await import("@/lib/rate-limit");
const { generateAccessCode } = await import("@/lib/codes");

const prisma = new PrismaClient();
const TAG = "zz-stroke-left";
const RUN = randomBytes(4).toString("hex");
let made = 0;

const PLAYERS = ["Ann", "Bea", "Cat", "Dan", "Eve", "Fay", "Gus", "Hal", "Ivy"] as const;
type Who = (typeof PLAYERS)[number];
/** Ivy is in the field and on no group. */
const DRAWN: Who[][] = [["Ann", "Bea", "Cat", "Dan"], ["Eve", "Fay"], ["Gus", "Hal"]];

interface Club {
  eventId: string;
  stageId: string;
  code: string;
  size: number;
  ids: Record<Who, string>;
  /** A player of the same club's other tournament. */
  elsewhere: string;
}

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const sheetOf = (ids: Record<Who, string>, groups: readonly (readonly Who[])[]) => ({
  savedAt: new Date().toISOString(),
  byHand: [],
  startType: "tee",
  groups: groups.map((g, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `9:${3 + i}0 AM`, playerIds: g.map((p) => ids[p]) })),
});

/** A club of its own for one test, gone when the test is. `kept`: each player's own card, or one scorer for the group. */
async function withClub(o: { kept: "each" | "group"; backNine?: boolean }, run: (club: Club) => Promise<void>): Promise<void> {
  made += 1;
  const mark = `${TAG}-${RUN}-${made}`;
  const code = generateAccessCode();
  try {
    const org = await prisma.organization.create({ data: { name: mark, kind: "club", timeZone: "UTC" } });
    const event = (name: string) =>
      prisma.event.create({
        data: {
          organizationId: org.id,
          name: `${mark} ${name}`,
          status: "live",
          dates: "",
          course: "zz links",
          city: "",
          address: "",
          regDeadline: "",
          shareToken: `${mark}-${name}`,
          customPars: JSON.stringify(new Array<number>(18).fill(4)),
          playerAccess: "both",
          scoreEntryBy: "players",
          scoreEntryWindow: "during",
        },
      });
    const medal = await event("medal");
    const ids = {} as Record<Who, string>;
    for (const [i, name] of PLAYERS.entries()) {
      ids[name] = (await prisma.player.create({ data: { eventId: medal.id, name: `zz-${name}`, email: `${mark}.${name}@example.invalid`.toLowerCase(), seed: i + 1, status: "confirmed", handicap: 0 } })).id;
    }
    const size = o.backNine ? 9 : 18;
    const stage = await prisma.stage.create({
      data: {
        eventId: medal.id,
        position: 0,
        type: "Stroke Play Round",
        format: "Individual Stroke Play",
        holes: size,
        ...(o.backNine ? { nine: "back" } : {}),
        scoringBasis: "gross",
        accessCode: code,
        scoreKeeping: o.kept,
        teeSheetPublished: true,
        teeSheet: JSON.stringify(sheetOf(ids, DRAWN)),
      },
    });
    const other = await event("other");
    const elsewhere = (await prisma.player.create({ data: { eventId: other.id, name: "zz-Una", email: `${mark}.una@example.invalid`, seed: 1, status: "confirmed", handicap: 0 } })).id;
    await run({ eventId: medal.id, stageId: stage.id, code, size, ids, elsewhere });
  } finally {
    who.session = null;
    record.down = false;
    between.mark = null;
    between.sheet = null;
    jar.clear();
    await clearRateLimit("round-code", code);
    await prisma.event.deleteMany({ where: { name: { startsWith: mark } } });
    await prisma.organization.deleteMany({ where: { name: mark } });
  }
}

beforeAll(cleanup);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

// ── the desk ────────────────────────────────────────────────────────────────

const signInDesk = (t: Club) => {
  who.session = { eventId: t.eventId, email: "desk@example.invalid", name: "zz Desk", role: "admin", viewRole: "admin" };
};
/** A press of the desk's, which has to be taken for the row to mean anything. */
async function atTheDesk<T extends { ok: boolean; error?: string }>(t: Club, press: () => Promise<T>): Promise<void> {
  signInDesk(t);
  const answer = await press();
  expect(answer.ok, `fixture: the desk's press was refused: ${answer.error ?? ""}`).toBe(true);
}
const stored = async (t: Club) => prisma.stage.findUniqueOrThrow({ where: { id: t.stageId }, select: { teeSheet: true, teeSheetPublished: true } });
const savedAt = async (t: Club): Promise<string> => JSON.parse((await stored(t)).teeSheet).savedAt;
const moves = (t: Club, name: Who, toGroup: number) =>
  atTheDesk(t, async () => moveInTeeSheet(t.stageId, await savedAt(t), [{ kind: "player", playerId: t.ids[name], toGroup: toGroup - 1 }]));
const redraws = (t: Club, groups: Who[][], shown: boolean) => atTheDesk(t, async () => saveTeeSheet(t.stageId, sheetOf(t.ids, groups), shown, await savedAt(t)));
/** Ivy is out of the round, so everybody in it has a group: a sheet that leaves somebody out is not shown. */
const withoutIvy = (t: Club) => prisma.player.update({ where: { id: t.ids.Ivy }, data: { status: "withdrawn" } });
const shows = (t: Club, shown: boolean) => atTheDesk(t, () => setTeeSheetPublished(t.stageId, shown));

// ── the phones ──────────────────────────────────────────────────────────────

interface Answer {
  ok: boolean;
  says: string;
  forGood: boolean;
  waits: boolean;
  thrown: boolean;
}
/** The last answer whole, as the door gave it. */
let given: unknown = null;
/** Every number in its lists: the scores of a card, whatever the list is called. */
const figuresIn = (v: unknown, listed = false): number[] => {
  if (typeof v === "number") return listed ? [v] : [];
  if (Array.isArray(v)) return v.flatMap((x) => figuresIn(x, true));
  return v && typeof v === "object" ? Object.values(v).flatMap((x) => figuresIn(x)) : [];
};
async function answerOf(send: () => Promise<unknown>): Promise<Answer> {
  given = null;
  try {
    given = await send();
    const res = given as { ok?: unknown; error?: unknown; refused?: unknown; forGood?: unknown; waits?: unknown };
    return { ok: res.ok === true, says: String(res.error ?? res.refused ?? ""), forGood: res.forGood === true, waits: res.waits === true, thrown: false };
  } catch (e) {
    return { ok: false, says: e instanceof Error ? e.message : String(e), forGood: false, waits: false, thrown: true };
  }
}

type Strokes = (number | null)[];
const card = (t: Club, ...first: Strokes): Strokes => Array.from({ length: t.size }, (_, i) => first[i] ?? null);
/** What a phone says of the holes it sends: each one holed out. */
const marks = (strokes: Strokes) => strokes.map((s) => (s === null ? null : false));
const signIn = (t: Club, name: Who, role = "player") => {
  who.session = { eventId: t.eventId, email: `${TAG}-${RUN}-${made}.${name}@example.invalid`.toLowerCase(), name: `zz-${name}`, role, viewRole: role };
};

interface Door {
  door: string;
  kept: "each" | "group";
  /** `from`'s phone sends a card for the player `to`. `order`: what the page says of its presses, and of the last number it had seen (`SaveFrom`). */
  sends: (t: Club, from: Who, to: string, strokes: Strokes, order?: unknown) => Promise<Answer>;
}
const MY_CARD: Door = {
  door: "My card",
  kept: "each",
  sends: async (t, from, to, strokes, order) => {
    signIn(t, from);
    return answerOf(() => saveScorecard(t.stageId, to, strokes, undefined, undefined, { pickUps: marks(strokes), drawnFor: { stageId: t.stageId, playerId: to }, from: order }));
  },
};
const SEVERAL: Door = {
  door: "several cards in one save",
  kept: "each",
  sends: async (t, from, to, strokes, order) => {
    signIn(t, from);
    return answerOf(async () => (await saveScorecards(t.stageId, [{ playerId: to, strokes, pickUps: marks(strokes), from: order }]))[0]);
  },
};
const ROUND_CODE: Door = {
  door: "the round code",
  kept: "group",
  sends: async (t, from, to, strokes, order) => {
    who.session = null;
    jar.clear();
    const opened = await claimPlayerSlot(t.code, t.ids[from]);
    expect(opened.ok, `fixture: the code did not open for ${from}: ${opened.error ?? ""}`).toBe(true);
    // Opening the code makes this phone its own group's scorer (`claimPlayerSlot`). Taken away, so one found afterwards was made by the send.
    await prisma.scoringKeeper.deleteMany({ where: { stageId: t.stageId } });
    return answerOf(() => savePlayCard(strokes, { playerId: to, pickUps: marks(strokes), from: order }));
  },
};
const DOORS = [MY_CARD, SEVERAL, ROUND_CODE];

// ── what the club has ───────────────────────────────────────────────────────

/** The first two holes of a player's card at the club. */
const cardOf = async (t: Club, name: Who): Promise<Strokes> => {
  const row = await prisma.scorecard.findFirst({ where: { stageId: t.stageId, playerId: t.ids[name] }, select: { strokes: true } });
  const strokes = row ? (JSON.parse(row.strokes) as Strokes) : [];
  return [strokes[0] ?? null, strokes[1] ?? null];
};
/** The club's lines of this kind, oldest first, as Recent changes shows them to the desk. */
const lines = async (t: Club): Promise<string[]> => {
  const rows = await prisma.auditLog.findMany({ where: { eventId: t.eventId, action: "scores-not-taken" }, select: { id: true } });
  const mine = new Set(rows.map((r) => r.id));
  return (await recentChanges(t.eventId, { take: 200 })).filter((c) => mine.has(c.id)).map((c) => c.what).reverse();
};
const keepers = (t: Club) => prisma.scoringKeeper.count({ where: { stageId: t.stageId } });
/** The lines on a round's notice on Score entry, oldest first; and the press that puts them away, with the lines on the screen. */
const notice = async (t: Club, stageId = t.stageId): Promise<string[]> => ((await scoresNotTakenFor(t.eventId))[stageId] ?? []).flatMap((p) => p.lines);
const pressesGotIt = (t: Club, onScreen?: string[]) => {
  signInDesk(t);
  return desk.dismissScoresNotTaken(t.stageId, onScreen);
};

const TOLD = "The club has been told the scores.";
const IN_ANOTHER = `zz-Bea is in another group now, so holes 1 and 2 were not saved on their card. ${TOLD}`;
const SENT = "zz-Ann's phone sent scores for zz-Bea, hole 1: 6, hole 2: 7. They were not saved:";
const BOTH_BLANK = "zz-Bea's card has hole 1: blank, hole 2: blank.";
const MOVED_LINE = `${SENT} zz-Bea is in Group 2 now, not zz-Ann's group. ${BOTH_BLANK}`;
const WAITS = "The club has hidden the tee sheet for this round, so zz-Bea's scores cannot be sent yet. They are kept on this phone and will be sent when the tee sheet is shown again.";
const LOOK_AGAIN = "The sheet changed while you were choosing. Look again and choose.";
const FOR_GOOD = (says: string): Answer => ({ ok: false, says, forGood: true, waits: false, thrown: false });

for (const { door, kept, sends } of DOORS) {
  const OTHER_GROUP = door === ROUND_CODE.door ? "You can only keep score for your own group." : "You can only keep score for yourself and the group you were drawn with.";

  describe(`scores for a player moved to another group, by ${door}`, () => {
    it("the card is left alone, the club has one line with the scores, and the phone is answered for good", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        const answer = await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
        expect(await cardOf(t, "Bea"), "another group's scores went onto Bea's card").toEqual([null, null]);
        expect(await lines(t), "the club's record of the scores").toEqual([MOVED_LINE]);
        expect(answer, "what the phone is told").toEqual(FOR_GOOD(IN_ANOTHER));
        expect(await keepers(t), "a send that was not taken made its sender the group's scorer").toBe(0);
      });
    });

    it("CONTROL: a player still in the group: the scores are on the card, and there is no line", async () => {
      await withClub({ kept }, async (t) => {
        const answer = await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
        expect(answer.ok, answer.says).toBe(true);
        expect(await cardOf(t, "Bea")).toEqual([6, 7]);
        expect(await lines(t)).toEqual([]);
      });
    });

    it("her new scorer's 5 on the 1st stands, the blank 2nd stays blank, and the line has both cards", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        expect((await sends(t, "Eve", t.ids.Bea, card(t, 5))).ok, "fixture: the new scorer's hole was not saved").toBe(true);
        const answer = await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
        expect(await cardOf(t, "Bea"), "the new scorer's card was written over").toEqual([5, null]);
        expect(await lines(t)).toEqual([`${SENT} zz-Bea is in Group 2 now, not zz-Ann's group. zz-Bea's card has hole 1: 5, hole 2: blank.`]);
        expect(answer).toEqual(FOR_GOOD(IN_ANOTHER));
      });
    });

    it("a hole her new scorer entered and then cleared is still blank afterwards", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        expect((await sends(t, "Eve", t.ids.Bea, card(t, 5))).ok, "fixture: the new scorer's hole was not saved").toBe(true);
        expect((await sends(t, "Eve", t.ids.Bea, card(t))).ok, "fixture: the new scorer's Clear was not saved").toBe(true);
        await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
        expect(await cardOf(t, "Bea"), "a cleared hole was filled from another group's phone").toEqual([null, null]);
        expect(await lines(t)).toEqual([MOVED_LINE]);
      });
    });

    it("every hole already on the card is taken, with no line: the club has exactly those scores", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        expect((await sends(t, "Eve", t.ids.Bea, card(t, 6, 7))).ok, "fixture: the new scorer's holes were not saved").toBe(true);
        for (const held of [card(t, 6, 7), card(t, 6), card(t, null, 7)]) {
          const answer = await sends(t, "Ann", t.ids.Bea, held);
          expect(answer.ok, `scores the club already has were refused: ${answer.says}`).toBe(true);
          expect(await cardOf(t, "Bea"), "a hole the phone does not hold was cleared").toEqual([6, 7]);
        }
        expect(await lines(t), "the club was told of scores it has").toEqual([]);
      });
    });

    it("the tee sheet is hidden: the phone is told to wait and the club is told nothing; shown again with the same groups, the scores arrive", async () => {
      await withClub({ kept }, async (t) => {
        await shows(t, false);
        expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual({ ok: false, says: WAITS, forGood: false, waits: true, thrown: false });
        expect(await lines(t), "a pause was put on the record as scores not saved").toEqual([]);
        expect(await cardOf(t, "Bea")).toEqual([null, null]);
        expect(await keepers(t)).toBe(0);
        await withoutIvy(t);
        await shows(t, true);
        const answer = await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
        expect(answer.ok, answer.says).toBe(true);
        expect(await cardOf(t, "Bea")).toEqual([6, 7]);
        expect(await lines(t)).toEqual([]);
      });
    });

    it("the club's line cannot be written: the phone is not told it was, nothing is claimed, and the next send leaves the line", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        record.down = true;
        record.refused = 0;
        const answer = await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
        record.down = false;
        expect(record.refused, "nothing tried to write the club's line").toBeGreaterThan(0);
        expect(answer.ok).toBe(false);
        expect(answer.forGood, "the phone was told to forget scores the club does not have").toBe(false);
        expect(answer.waits).toBe(false);
        // A batch answers card by card and throws for none of them; the two doors for one card throw.
        if (door !== SEVERAL.door) expect(answer.thrown, "the failure was caught").toBe(true);
        expect(answer.says, "the phone says the club has been told").not.toContain(TOLD);
        expect(await lines(t)).toEqual([]);
        expect(await keepers(t), "the group's scorer was claimed by a send that failed").toBe(0);
        expect(await cardOf(t, "Bea")).toEqual([null, null]);
        expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(IN_ANOTHER));
        expect(await lines(t)).toEqual([MOVED_LINE]);
      });
    });

    it("withdrawn, though still on the sheet in the same group", async () => {
      await withClub({ kept }, async (t) => {
        await atTheDesk(t, () => removeSignup(t.ids.Bea));
        expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(`zz-Bea is not in this round now, so holes 1 and 2 were not saved on their card. ${TOLD}`));
        const [line, ...more] = await lines(t);
        expect(more).toEqual([]);
        expect(line.startsWith(`${SENT} zz-Bea is withdrawn.`), line).toBe(true);
        expect(await cardOf(t, "Bea")).toEqual([null, null]);
      });
    });

    it("disqualified, though still on the sheet in the same group", async () => {
      await withClub({ kept }, async (t) => {
        await atTheDesk(t, () => disqualifyPlayer(t.ids.Bea, "zz a wrong card"));
        expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(`zz-Bea is not in this round now, so holes 1 and 2 were not saved on their card. ${TOLD}`));
        const [line, ...more] = await lines(t);
        expect(more).toEqual([]);
        expect(line.startsWith(`${SENT} zz-Bea is disqualified.`), line).toBe(true);
        expect(await cardOf(t, "Bea")).toEqual([null, null]);
      });
    });

    it("her card approved, in the same group: it stays as the committee approved it, and the line has both", async () => {
      await withClub({ kept }, async (t) => {
        expect((await sends(t, "Ann", t.ids.Bea, card(t, 5, 4))).ok, "fixture: the card was not saved").toBe(true);
        await atTheDesk(t, async () => approveScorecard(t.stageId, t.ids.Bea, await cardAsShown(prisma, t.stageId, t.ids.Bea)));
        const answer = await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
        const after = await prisma.scorecard.findFirstOrThrow({ where: { stageId: t.stageId, playerId: t.ids.Bea }, select: { status: true } });
        expect(after.status, "the approval was undone from a phone").toBe("approved");
        expect(await cardOf(t, "Bea")).toEqual([5, 4]);
        expect(await lines(t)).toEqual([`${SENT} zz-Bea's card is approved. zz-Bea's card has hole 1: 5, hole 2: 4.`]);
        expect(answer).toEqual(FOR_GOOD(`zz-Bea's card is approved, so holes 1 and 2 were not saved on their card. ${TOLD}`));
        expect(await keepers(t), "a send that was not taken made its sender the group's scorer").toBe(0);
      });
    });

    it("two players the club never drew together get today's answer, and leave no line, whoever else has been moved", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        const NOT_HERE = door === ROUND_CODE.door ? "You can only enter your own card." : "That player isn't in this tournament.";
        // Eve has Bea in her group now, and Ann once had: that makes nothing of Ann and Eve.
        for (const [to, says] of [[t.ids.Gus, OTHER_GROUP], [t.ids.Eve, OTHER_GROUP], [t.elsewhere, NOT_HERE], ["zz-no-such-player", NOT_HERE]]) {
          const answer = await sends(t, "Ann", to, card(t, 6, 7));
          expect({ ok: answer.ok, says: answer.says, forGood: answer.forGood, waits: answer.waits }).toEqual({ ok: false, says, forGood: false, waits: false });
        }
        expect(await lines(t)).toEqual([]);
        // The other side of it, so this row cannot pass where no line is ever written.
        await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
        expect(await lines(t), "and the one she was drawn with has hers").toHaveLength(1);
      });
    });

    it("the line holds scores only: what is not a score is refused as the player's own card refuses it, and leaves no line", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        for (const bad of ["zz words", 99, -1, 4.5]) {
          const strokes = card(t, 6, bad as number);
          const own = await sends(t, "Ann", t.ids.Ann, strokes);
          expect(own.ok, `fixture: ${bad} was taken on her own card`).toBe(false);
          const answer = await sends(t, "Ann", t.ids.Bea, strokes);
          expect({ ok: answer.ok, says: answer.says, forGood: answer.forGood }).toEqual({ ok: false, says: own.says, forGood: false });
          expect(await lines(t), `${bad} reached the club's record`).toEqual([]);
        }
      });
    });

    it("a send that holds no score is answered as before: today's words, and no line", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        const answer = await sends(t, "Ann", t.ids.Bea, card(t));
        expect({ ok: answer.ok, says: answer.says, forGood: answer.forGood, waits: answer.waits }).toEqual({ ok: false, says: OTHER_GROUP, forGood: false, waits: false });
        expect(await lines(t)).toEqual([]);
        // The other side of it: with one score to tell, she is answered for good and the club has it.
        expect((await sends(t, "Ann", t.ids.Bea, card(t, 6))).forGood).toBe(true);
        expect(await lines(t)).toHaveLength(1);
      });
    });

    it("the answer is words: no score comes with it, taken or told to wait", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        await atTheDesk(t, () => saveScorecard(t.stageId, t.ids.Bea, card(t, 5, 3)));
        expect((await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).forGood).toBe(true);
        expect(figuresIn(given), "the answer").toEqual([]);
      });
      await withClub({ kept }, async (t) => {
        await shows(t, false);
        await atTheDesk(t, () => saveScorecard(t.stageId, t.ids.Bea, card(t, 5, 3)));
        expect((await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).waits).toBe(true);
        expect(figuresIn(given), "the answer").toEqual([]);
      });
    });

    it("where the card has every hole that was sent, the answer is the card as it was sent", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        await atTheDesk(t, () => saveScorecard(t.stageId, t.ids.Bea, card(t, 6, 7, 3)));
        expect((await sends(t, "Ann", t.ids.Bea, card(t, null, 7))).ok).toBe(true);
        expect(figuresIn(given), "the answer").toEqual([7]);
        expect(given, "a number of the card's that no page asked for").not.toHaveProperty("writeNo");
      });
    });
  });
}

describe("every way the desk can part two players is remembered", () => {
  const { sends } = MY_CARD;
  const kept = MY_CARD.kept;

  it("moved twice: the first group's scorer and the second's are each answered, each with a line of their own", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Bea", 2);
      await moves(t, "Bea", 3);
      expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(IN_ANOTHER));
      expect(await sends(t, "Eve", t.ids.Bea, card(t, 4))).toEqual(FOR_GOOD(`zz-Bea is in another group now, so hole 1 was not saved on their card. ${TOLD}`));
      const both = await lines(t);
      expect(both, "one sender's line was written over by the other's").toHaveLength(2);
      expect(both).toContain(`${SENT} zz-Bea is in Group 3 now, not zz-Ann's group. ${BOTH_BLANK}`);
      expect(both).toContain("zz-Eve's phone sent scores for zz-Bea, hole 1: 4. It was not saved: zz-Bea is in Group 3 now, not zz-Eve's group. zz-Bea's card has hole 1: blank.");
      expect(await cardOf(t, "Bea")).toEqual([null, null]);
    });
  });

  it("the scorer is the one moved: each player she kept score for has a line, and none of their cards is touched", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Ann", 2);
      expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(IN_ANOTHER));
      expect(await sends(t, "Ann", t.ids.Cat, card(t, 3))).toEqual(FOR_GOOD(`zz-Cat is in another group now, so hole 1 was not saved on their card. ${TOLD}`));
      expect(await lines(t)).toEqual([
        `${SENT} zz-Bea is in Group 1 now, not zz-Ann's group. ${BOTH_BLANK}`,
        "zz-Ann's phone sent scores for zz-Cat, hole 1: 3. It was not saved: zz-Cat is in Group 1 now, not zz-Ann's group. zz-Cat's card has hole 1: blank.",
      ]);
      expect([await cardOf(t, "Bea"), await cardOf(t, "Cat")]).toEqual([[null, null], [null, null]]);
      // Her own holes are hers wherever she plays.
      expect((await sends(t, "Ann", t.ids.Ann, card(t, 4, 5))).ok).toBe(true);
    });
  });

  it("the sheet drawn again and shown", async () => {
    await withClub({ kept }, async (t) => {
      await redraws(t, [["Ann", "Cat", "Dan"], ["Bea", "Eve", "Fay"], ["Gus", "Hal", "Ivy"]], true);
      expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(IN_ANOTHER));
      expect(await lines(t)).toEqual([MOVED_LINE]);
    });
  });

  it("out of the round while the sheet is drawn again, and entered in it afterwards: in no group", async () => {
    await withClub({ kept }, async (t) => {
      const bea = (status: string) => prisma.player.update({ where: { id: t.ids.Bea }, data: { status } });
      await bea("withdrawn");
      await redraws(t, [["Ann", "Cat", "Dan"], ["Eve", "Fay"], ["Gus", "Hal", "Ivy"]], true);
      await bea("confirmed");
      expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(`zz-Bea is not in your group now, so holes 1 and 2 were not saved on their card. ${TOLD}`));
      expect(await lines(t)).toEqual([`${SENT} zz-Bea is not in a group on the tee sheet. ${BOTH_BLANK}`]);
    });
  });

  it("a draft saved over the shown sheet waits, and once it is shown with other groups the scores are on the record", async () => {
    await withClub({ kept }, async (t) => {
      await redraws(t, [["Ann", "Cat", "Dan"], ["Bea", "Eve", "Fay"], ["Gus", "Hal", "Ivy"]], false);
      expect((await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).waits, "the sheet is hidden, and she was drawn with her").toBe(true);
      expect(await lines(t)).toEqual([]);
      await shows(t, true);
      expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(IN_ANOTHER));
      expect(await lines(t)).toEqual([MOVED_LINE]);
    });
  });

  it("replaced: she is withdrawn, and her old scorer is answered so", async () => {
    await withClub({ kept }, async (t) => {
      const { savedAt } = JSON.parse((await stored(t)).teeSheet) as { savedAt: string };
      await atTheDesk(t, () => replaceInTeeSheet(t.stageId, savedAt, t.ids.Bea, { kind: "member", playerId: t.ids.Ivy }, "no-show"));
      expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(`zz-Bea is not in this round now, so holes 1 and 2 were not saved on their card. ${TOLD}`));
      const [line, ...more] = await lines(t);
      expect(more).toEqual([]);
      expect(line.startsWith(`${SENT} zz-Bea is withdrawn.`), line).toBe(true);
      // Her replacement is in Ann's group, and Ann keeps score for him as for anybody in it.
      expect((await sends(t, "Ann", t.ids.Ivy, card(t, 4, 4))).ok).toBe(true);
    });
  });

  it("a player's entry deleted since: the others of the group are still known, and a send for the entry that went is answered as before", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Bea", 2);
      await moves(t, "Cat", 2);
      await prisma.player.delete({ where: { id: t.ids.Bea } });
      const answer = await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
      expect([answer.ok, answer.says, answer.forGood]).toEqual([false, "That player isn't in this tournament.", false]);
      expect(await lines(t)).toEqual([]);
      expect((await sends(t, "Ann", t.ids.Cat, card(t, 3))).forGood).toBe(true);
      expect(await lines(t)).toHaveLength(1);
    });
  });

  it("moved on a sheet not shown yet, while another desk shows it: the move is not made, and made again it is remembered", async () => {
    await withClub({ kept }, async (t) => {
      await prisma.stage.update({ where: { id: t.stageId }, data: { teeSheetPublished: false } });
      const { savedAt } = JSON.parse((await stored(t)).teeSheet) as { savedAt: string };
      between.sheet = async () => {
        between.sheet = null;
        await prisma.stage.update({ where: { id: t.stageId }, data: { teeSheetPublished: true } });
      };
      signInDesk(t);
      const answer = await moveInTeeSheet(t.stageId, savedAt, [{ kind: "player", playerId: t.ids.Bea, toGroup: 1 }]);
      expect(between.sheet, "fixture: the sheet was not shown in between").toBeNull();
      expect({ ok: answer.ok, error: answer.error }).toEqual({ ok: false, error: LOOK_AGAIN });
      await moves(t, "Bea", 2);
      expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(IN_ANOTHER));
      expect(await lines(t)).toEqual([MOVED_LINE]);
    });
  });

  it("CONTROL: put back in the group she left, she is a partner again and her scores go on her card", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Bea", 2);
      await moves(t, "Bea", 1);
      const answer = await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
      expect(answer.ok, answer.says).toBe(true);
      expect(await cardOf(t, "Bea")).toEqual([6, 7]);
      expect(await lines(t)).toEqual([]);
    });
  });

  it("CONTROL: a sheet never shown has drawn nobody together: today's words, no line and nothing to wait for", async () => {
    await withClub({ kept }, async (t) => {
      await prisma.stage.update({ where: { id: t.stageId }, data: { teeSheetPublished: false } });
      const answer = await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
      expect({ ok: answer.ok, says: answer.says, waits: answer.waits }).toEqual({ ok: false, says: "You can only keep score for yourself and the group you were drawn with.", waits: false });
      expect(await lines(t)).toEqual([]);
    });
  });
});

/**
 * AND THE CLUB CLEARED THE ROUND AS WELL (golf ruling, 25 Dec 2026, L2). Ann's phone holds scores for Bea; the desk moves Bea and clears the
 * round, practice scores and all; and then the signal comes back. "Enter them on zz-Bea's card" would send whoever is at the desk to put
 * them on a card that counts. The club knows one thing: the last number that page had seen for the card is below the one the Clear left.
 */
describe("the club has cleared the player's card since the page was opened", () => {
  const { sends } = MY_CARD;
  const kept = MY_CARD.kept;
  const MAY_BE = "They may be from before the club cleared zz-Bea's card.";
  const MOVED_AND_CLEARED = `${SENT} zz-Bea is in Group 2 now, not zz-Ann's group. ${MAY_BE} ${BOTH_BLANK}`;
  const ONLY_IF = "Enter them on zz-Bea's card only if they belong to the round being played now.";
  /** The order of a page that had last seen `seen` for the card, with one press on each hole of `first` that has a score. */
  const order = (seen: number, ...first: Strokes) => ({ p: "zzpage0001", seen, n: first.map((v, i) => (v === null ? null : i + 1)) });
  /** The number the round's Clear left for a player's card, as it is stored: 0 where it left none. */
  const left = async (t: Club, name: Who): Promise<number> => {
    const { cleared } = await prisma.stage.findUniqueOrThrow({ where: { id: t.stageId }, select: { cleared: true } });
    return cleared ? ((JSON.parse(cleared) as Record<string, number>)[`p:${t.ids[name]}`] ?? 0) : 0;
  };
  /** Bea has a card, and the desk clears the round, as a launched one is: a correction opened, the Clear, Done. Gives back the number it left for hers. */
  const scoredAndCleared = async (t: Club, by: Door = MY_CARD): Promise<number> => {
    expect((await by.sends(t, "Ann", t.ids.Bea, card(t, 4))).ok, "fixture: the card was not saved").toBe(true);
    await atTheDesk(t, () => desk.openCorrection("rounds", "zz practice scores were on the round"));
    await atTheDesk(t, () => clearAsShown(t.stageId));
    await atTheDesk(t, () => desk.endCorrection());
    expect(await cardOf(t, "Bea"), "fixture: the round was not cleared").toEqual([null, null]);
    const number = await left(t, "Bea");
    expect(number, "fixture: the Clear left no number for her card").toBeGreaterThan(0);
    return number;
  };
  /** What the notice says under Bea's lines. */
  const ending = async (t: Club): Promise<string[]> => ((await scoresNotTakenFor(t.eventId))[t.stageId] ?? []).map((p) => p.tail);

  for (const by of DOORS) {
    it(`by ${by.door}: the line says what they may be, the notice when to enter them, and the phone is told what it always was`, async () => {
      await withClub({ kept: by.kept }, async (t) => {
        const number = await scoredAndCleared(t, by);
        await moves(t, "Bea", 2);
        const answer = await by.sends(t, "Ann", t.ids.Bea, card(t, 6, 7), order(number - 1, 6, 7));
        expect(answer).toEqual(FOR_GOOD(IN_ANOTHER));
        expect(await lines(t)).toEqual([MOVED_AND_CLEARED]);
        expect(await ending(t)).toEqual([ONLY_IF]);
        expect(await cardOf(t, "Bea"), "nothing goes on the card").toEqual([null, null]);
      });
    });
  }

  it("one hole: said as one, in the line and under it", async () => {
    await withClub({ kept }, async (t) => {
      const number = await scoredAndCleared(t);
      await moves(t, "Bea", 2);
      await sends(t, "Ann", t.ids.Bea, card(t, 6), order(number - 1, 6));
      expect(await lines(t)).toEqual([
        "zz-Ann's phone sent scores for zz-Bea, hole 1: 6. It was not saved: zz-Bea is in Group 2 now, not zz-Ann's group. It may be from before the club cleared zz-Bea's card. zz-Bea's card has hole 1: blank.",
      ]);
      expect(await ending(t)).toEqual(["Enter it on zz-Bea's card only if it belongs to the round being played now."]);
    });
  });

  it("CONTROL: a page opened after the Clear, a send that says no order, and a round nobody cleared: today's words, exactly", async () => {
    const TODAY = "If zz-Bea played those holes, enter them on zz-Bea's card.";
    for (const [what, clears, orderOf] of [
      ["a page told the Clear's number", true, (number: number) => order(number, 6, 7)],
      ["no order", true, () => undefined],
      ["no Clear", false, () => order(0, 6, 7)],
    ] as [string, boolean, (number: number) => unknown][]) {
      await withClub({ kept }, async (t) => {
        const number = clears ? await scoredAndCleared(t) : 0;
        await moves(t, "Bea", 2);
        await sends(t, "Ann", t.ids.Bea, card(t, 6, 7), orderOf(number));
        expect(await lines(t), what).toEqual([MOVED_LINE]);
        expect(await ending(t), what).toEqual([TODAY]);
      });
    }
  });

  it("withdrawn, and approved: the line says it, and each keeps its own ending", async () => {
    await withClub({ kept }, async (t) => {
      const number = await scoredAndCleared(t);
      await atTheDesk(t, () => removeSignup(t.ids.Bea));
      await sends(t, "Ann", t.ids.Bea, card(t, 6, 7), order(number - 1, 6, 7));
      expect(await lines(t)).toEqual([`${SENT} zz-Bea is withdrawn. ${MAY_BE} ${BOTH_BLANK}`]);
      expect(await ending(t), "the desk was asked to enter a withdrawn player's scores").toEqual(["Nothing to do unless zz-Bea is put back."]);
    });
    await withClub({ kept }, async (t) => {
      const number = await scoredAndCleared(t);
      expect((await sends(t, "Ann", t.ids.Bea, card(t, 5, 4), order(number, 5, 4))).ok, "fixture: the new round's card was not saved").toBe(true);
      await atTheDesk(t, async () => approveScorecard(t.stageId, t.ids.Bea, await cardAsShown(prisma, t.stageId, t.ids.Bea)));
      await sends(t, "Ann", t.ids.Bea, card(t, 6, 7), { ...order(number - 1, 6, 7), p: "zzpage0002" });
      expect(await lines(t)).toEqual([`${SENT} zz-Bea's card is approved. ${MAY_BE} zz-Bea's card has hole 1: 5, hole 2: 4.`]);
      expect(await ending(t)).toEqual(["If the card is wrong, reopen it and enter them."]);
    });
  });

  it("a second send, from a page opened since, adds its hole to the line and the sentence stays; and so it does on the line after Got it", async () => {
    await withClub({ kept }, async (t) => {
      const number = await scoredAndCleared(t);
      await moves(t, "Bea", 2);
      await sends(t, "Ann", t.ids.Bea, card(t, 6, 7), order(number - 1, 6, 7));
      await sends(t, "Ann", t.ids.Bea, card(t, null, null, 5), { ...order(number, null, null, 5), p: "zzpage0002" });
      const [line, ...more] = await lines(t);
      expect(more).toEqual([]);
      expect(line).toBe(`zz-Ann's phone sent scores for zz-Bea, hole 1: 6, hole 2: 7, hole 3: 5. They were not saved: zz-Bea is in Group 2 now, not zz-Ann's group. ${MAY_BE} zz-Bea's card has hole 1: blank, hole 2: blank, hole 3: blank.`);
      expect(await ending(t)).toEqual([ONLY_IF]);
      expect(await pressesGotIt(t, [line])).toEqual({ ok: true });
      await sends(t, "Ann", t.ids.Bea, card(t, null, null, null, 4), { ...order(number, null, null, null, 4), p: "zzpage0002" });
      const [, next] = await lines(t);
      expect(next, "the new line holds the older figures too").toContain(`hole 1: 6, hole 2: 7, hole 3: 5, hole 4: 4. They were not saved: zz-Bea is in Group 2 now, not zz-Ann's group. ${MAY_BE}`);
      expect(await ending(t)).toEqual([ONLY_IF]);
    });
  });

  it("another phone's line after it, from a page opened since: its own line is today's, and what is said once under both does not ask for them all to be entered", async () => {
    await withClub({ kept }, async (t) => {
      const number = await scoredAndCleared(t);
      await moves(t, "Bea", 2);
      await sends(t, "Ann", t.ids.Bea, card(t, 6, 7), order(number - 1, 6, 7));
      await sends(t, "Dan", t.ids.Bea, card(t, 4, 4), order(number, 4, 4));
      expect(await lines(t)).toEqual([MOVED_AND_CLEARED, `zz-Dan's phone sent scores for zz-Bea, hole 1: 4, hole 2: 4. They were not saved: zz-Bea is in Group 2 now, not zz-Dan's group. ${BOTH_BLANK}`]);
      expect(await ending(t)).toEqual([ONLY_IF]);
    });
  });

  it("CONTROL: and the desk that saves her card from a page older than the Clear is told so by a mark and the holes, whichever way it is sent", async () => {
    await withClub({ kept }, async (t) => {
      const number = await scoredAndCleared(t);
      signInDesk(t);
      const says = { pickUps: marks(card(t, 6, 7)), readPickUps: marks(card(t)), from: order(number - 1, 6, 7) };
      expect(await saveScorecard(t.stageId, t.ids.Bea, card(t, 6, 7), undefined, card(t), says)).toMatchObject({ ok: false, clearedByTheClub: true, disputed: [1, 2] });
      expect((await saveScorecards(t.stageId, [{ playerId: t.ids.Bea, strokes: card(t, 6, 7), read: card(t), ...says }]))[0]).toMatchObject({ ok: false, clearedByTheClub: true, disputed: [1, 2] });
      expect(await cardOf(t, "Bea")).toEqual([null, null]);
    });
  });
});

describe("one line for one card", () => {
  const { sends } = MY_CARD;
  const kept = MY_CARD.kept;

  it("the same send five times, as a phone does whose answers are lost: one line, and the same answer each time", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Bea", 2);
      for (let i = 0; i < 5; i += 1) expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(IN_ANOTHER));
      expect(await lines(t)).toEqual([MOVED_LINE]);
    });
  });

  it("five sends, each with another hole or another score: one line, and nothing that was sent goes from it (T17)", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Bea", 2);
      for (const held of [[6], [6, 7], [6, 7, 5], [6, 8, 5], [6, 8, 5, 4]]) await sends(t, "Ann", t.ids.Bea, card(t, ...held));
      expect(await lines(t)).toEqual([
        "zz-Ann's phone sent scores for zz-Bea, hole 1: 6, hole 2: 7, then 8, hole 3: 5, hole 4: 4. They were not saved: zz-Bea is in Group 2 now, not zz-Ann's group. zz-Bea's card has hole 1: blank, hole 2: blank, hole 3: blank, hole 4: blank.",
      ]);
    });
  });

  it("a second send reads the card again: what her new scorer entered in between is in the line's ending (T17)", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Bea", 2);
      await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
      expect((await sends(t, "Eve", t.ids.Bea, card(t, 4))).ok, "fixture: the new scorer's hole was not saved").toBe(true);
      await sends(t, "Ann", t.ids.Bea, card(t, 5));
      expect(await lines(t)).toEqual([
        "zz-Ann's phone sent scores for zz-Bea, hole 1: 6, then 5, hole 2: 7. They were not saved: zz-Bea is in Group 2 now, not zz-Ann's group. zz-Bea's card has hole 1: 4, hole 2: blank.",
      ]);
    });
  });

  it("a later send with only a new hole adds it to the line: the first two scores are nowhere else by then", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Bea", 2);
      // Answered for good, so the phone has let go of holes 1 and 2.
      expect((await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).forGood).toBe(true);
      await sends(t, "Ann", t.ids.Bea, card(t, null, null, 5));
      const [line, ...more] = await lines(t);
      expect(more).toEqual([]);
      for (const figure of ["hole 1: 6", "hole 2: 7", "hole 3: 5"]) expect(line, `the club's only record of ${figure} is gone`).toContain(figure);
    });
  });

  it("two sends at the same moment: one line, and no phone is told to forget without it", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Bea", 2);
      signIn(t, "Ann");
      const send = () => answerOf(() => saveScorecard(t.stageId, t.ids.Bea, card(t, 6, 7), undefined, undefined, { pickUps: marks(card(t, 6, 7)) }));
      const answers = await Promise.all([send(), send()]);
      expect(await lines(t)).toEqual([MOVED_LINE]);
      expect(answers.some((a) => a.forGood), answers.map((a) => a.says).join(" / ")).toBe(true);
      expect(answers.some((a) => a.ok), "one of the two was said to be saved").toBe(false);
    });
  });

  it("once staff have pressed Got it, a send with other scores is a new line; five lines for one card at the most", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Bea", 2);
      const gotIt = (desk as unknown as { dismissScoresNotTaken?: (stageId: string) => Promise<{ ok: boolean; error?: string }> }).dismissScoresNotTaken;
      if (!gotIt) throw new Error("not built yet: dismissScoresNotTaken in actions/tournament.ts (the press Got it)");
      for (let score = 1; score <= 7; score += 1) {
        await sends(t, "Ann", t.ids.Bea, card(t, score));
        const now = await lines(t);
        expect(now, `after ${score} sends, each read before the next`).toHaveLength(Math.min(score, 5));
        // What was sent before stays in the line, the newest last: "hole 1: 1, then 2."
        expect(now.some((l) => new RegExp(`hole 1: (?:\\d, then )*${score}\\.`).test(l)), `the club has no record of the ${score} just sent`).toBe(true);
        await atTheDesk(t, async () => {
          await gotIt(t.stageId);
          return { ok: true };
        });
        expect(await lines(t), "Got it took the line off Recent changes").toEqual(now);
        // Read, and then the same scores again: there is nothing new to tell.
        await sends(t, "Ann", t.ids.Bea, card(t, score));
        expect(await lines(t), "scores staff have read were put to them again").toEqual(now);
      }
    });
  });
});

describe("who is sending", () => {
  const { sends } = MY_CARD;

  it("CONTROL: a scorer who is one of the club's staff is saved under the ordinary rules, moved or not, with no line", async () => {
    for (const role of ["admin", "assistant"]) {
      await withClub({ kept: "each" }, async (t) => {
        await moves(t, "Bea", 2);
        signIn(t, "Ann", role);
        const answer = await answerOf(() => saveScorecard(t.stageId, t.ids.Bea, card(t, 6, 7)));
        expect(answer.ok, `${role}: ${answer.says}`).toBe(true);
        expect(await cardOf(t, "Bea")).toEqual([6, 7]);
        expect(await lines(t)).toEqual([]);
      });
    }
  });

  it("a player's own card, after the desk withdraws them: the same answer, said to them, with themselves as both in the club's line", async () => {
    await withClub({ kept: "each" }, async (t) => {
      await atTheDesk(t, () => removeSignup(t.ids.Bea));
      expect(await sends(t, "Bea", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(`You are not in this round now, so holes 1 and 2 were not saved on your card. ${TOLD}`));
      const [line, ...more] = await lines(t);
      expect(more).toEqual([]);
      expect(line.startsWith("zz-Bea's phone sent zz-Bea's scores, hole 1: 6, hole 2: 7. They were not saved: zz-Bea is withdrawn."), line).toBe(true);
      expect(await cardOf(t, "Bea")).toEqual([null, null]);
    });
  });

  it("a player's own card, after the desk withdraws them, on a round they were never in: today's words, and no line", async () => {
    await withClub({ kept: "each" }, async (t) => {
      // Ivy is in the field and on no group, and the club has no card of hers.
      await atTheDesk(t, () => removeSignup(t.ids.Ivy));
      const answer = await sends(t, "Ivy", t.ids.Ivy, card(t, 6, 7));
      expect({ ok: answer.ok, says: answer.says, forGood: answer.forGood, waits: answer.waits }).toEqual({ ok: false, says: WITHDRAWN_WORDS, forGood: false, waits: false });
      expect(await lines(t)).toEqual([]);
      expect(await cardOf(t, "Ivy")).toEqual([null, null]);
    });
  });

  it("and on one they were in, by a card at the club or by a sheet drawn again since: the club has the scores", async () => {
    const told = FOR_GOOD(`You are not in this round now, so holes 1 and 2 were not saved on your card. ${TOLD}`);
    await withClub({ kept: "each" }, async (t) => {
      await atTheDesk(t, () => saveScorecard(t.stageId, t.ids.Ivy, card(t, 5)));
      await atTheDesk(t, () => removeSignup(t.ids.Ivy));
      expect(await sends(t, "Ivy", t.ids.Ivy, card(t, 6, 7))).toEqual(told);
      expect(await lines(t)).toHaveLength(1);
      expect(await cardOf(t, "Ivy")).toEqual([5, null]);
    });
    await withClub({ kept: "each" }, async (t) => {
      await atTheDesk(t, () => removeSignup(t.ids.Bea));
      await redraws(t, [["Ann", "Cat", "Dan"], ["Eve", "Fay"], ["Gus", "Hal", "Ivy"]], true);
      expect(await sends(t, "Bea", t.ids.Bea, card(t, 6, 7))).toEqual(told);
      expect(await lines(t)).toHaveLength(1);
    });
  });

  it("an order that names no press holds no hole: today's words, and no line", async () => {
    await withClub({ kept: "each" }, async (t) => {
      await moves(t, "Bea", 2);
      signIn(t, "Ann");
      const strokes = card(t, 6, 7);
      const answer = await answerOf(() => saveScorecard(t.stageId, t.ids.Bea, strokes, undefined, undefined, { pickUps: marks(strokes), from: { p: "zzpage0001", seen: 0, n: strokes.map(() => null) } }));
      expect([answer.ok, answer.says, answer.forGood]).toEqual([false, "You can only keep score for yourself and the group you were drawn with.", false]);
      expect(await lines(t)).toEqual([]);
    });
  });

  it("the scorer withdrawn or disqualified, the player still in the group: the club has the line, and no card is touched (T18)", async () => {
    const presses: [how: string, press: (t: Club) => Promise<{ ok: boolean; error?: string }>][] = [
      ["withdrawn", (t) => removeSignup(t.ids.Ann)],
      ["disqualified", (t) => disqualifyPlayer(t.ids.Ann, "zz a wrong card")],
    ];
    for (const [how, press] of presses) {
      await withClub({ kept: "each" }, async (t) => {
        await atTheDesk(t, () => press(t));
        expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(`You are not in this round now, so holes 1 and 2 were not saved on zz-Bea's card. ${TOLD}`));
        expect(await lines(t)).toEqual([`${SENT} zz-Ann is ${how} and does not keep score now. ${BOTH_BLANK}`]);
        expect([await cardOf(t, "Ann"), await cardOf(t, "Bea")]).toEqual([[null, null], [null, null]]);
        // Somebody she was never drawn with is no more hers for having left.
        const stranger = await sends(t, "Ann", t.ids.Gus, card(t, 6, 7));
        expect([stranger.ok, stranger.forGood]).toEqual([false, false]);
        expect(await lines(t)).toHaveLength(1);
      });
    }
  });

  it("a hole picked up is said so, and a hole cleared only where the copy itself marks it (T19)", async () => {
    await withClub({ kept: "each" }, async (t) => {
      // Picking up is for a Stableford round, on this card as on the player's own.
      await prisma.stage.update({ where: { id: t.stageId }, data: { scoringBasis: "stableford" } });
      await moves(t, "Bea", 2);
      const strokes = card(t, null, 7);
      const pickUps = strokes.map((s) => (s === null ? null : true));
      const send = async (from?: unknown) => {
        signIn(t, "Ann");
        return answerOf(() => saveScorecard(t.stageId, t.ids.Bea, strokes, undefined, undefined, { pickUps, drawnFor: { stageId: t.stageId, playerId: t.ids.Bea }, ...(from ? { from } : {}) } as never));
      };
      // No order with it, so nobody can say whether hole 1 was cleared or never entered: it is left out.
      await send();
      expect((await lines(t))[0]).toContain("sent scores for zz-Bea, hole 2: picked up. It was not saved:");
      // The order says there was a press on hole 1, and it holds no score. A page's name is letters and figures (`domain/save-order.ts`).
      await send({ p: "zzpage0001", seen: 0, n: strokes.map((_, i) => (i === 0 ? 1 : i === 1 ? 2 : null)) });
      expect((await lines(t))[0]).toContain("sent scores for zz-Bea, hole 1: cleared, hole 2: picked up. They were not saved:");
      expect(await lines(t)).toHaveLength(1);
    });
  });

  it("CONTROL: the round code on a round each player keeps for themselves takes the player's own card and nobody else's, moved or not", async () => {
    await withClub({ kept: "each" }, async (t) => {
      const ownOnly = { ok: false, says: "You can only enter your own card.", forGood: false, waits: false, thrown: false };
      expect(await ROUND_CODE.sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(ownOnly);
      await moves(t, "Bea", 2);
      expect(await ROUND_CODE.sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(ownOnly);
      expect(await lines(t)).toEqual([]);
      expect((await ROUND_CODE.sends(t, "Ann", t.ids.Ann, card(t, 4, 4))).ok).toBe(true);
    });
  });

  it("a round off the 10th: the holes are said by the numbers on the course", async () => {
    await withClub({ kept: "each", backNine: true }, async (t) => {
      await moves(t, "Bea", 2);
      expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(`zz-Bea is in another group now, so holes 10 and 11 were not saved on their card. ${TOLD}`));
      expect(await lines(t)).toEqual([
        "zz-Ann's phone sent scores for zz-Bea, hole 10: 6, hole 11: 7. They were not saved: zz-Bea is in Group 2 now, not zz-Ann's group. zz-Bea's card has hole 10: blank, hole 11: blank.",
      ]);
    });
  });
});

describe("the notice on Score entry, and Got it", () => {
  const { sends } = MY_CARD;
  const kept = MY_CARD.kept;

  /** ANOTHER PHONE'S SEND LANDS WHILE THE PRESS IS BEING MADE, after it has looked at the lines and before its mark is written. */
  for (const [what, second, says] of [
    ["for another player", { to: "Cat", strokes: [3] }, "zz-Ann's phone sent scores for zz-Cat, hole 1: 3."],
    ["with one more hole of the same line", { to: "Bea", strokes: [null, 7] }, "zz-Ann's phone sent scores for zz-Bea, hole 1: 6, hole 2: 7."],
  ] as const) {
    it(`scores that come in while Got it is being pressed are still put to staff, ${what}`, async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        await moves(t, "Cat", 2);
        await sends(t, "Ann", t.ids.Bea, card(t, 6));
        const onScreen = await notice(t);
        expect(onScreen, "fixture: one line on the notice").toHaveLength(1);
        const late: { send: Promise<Answer> | null } = { send: null };
        between.mark = async () => {
          between.mark = null;
          late.send = sends(t, "Ann", t.ids[second.to], card(t, ...second.strokes));
          // With the Event held the send waits for the press; without it, it is in before the mark.
          await Promise.race([late.send, new Promise((done) => setTimeout(done, 1_500))]);
        };
        expect(await pressesGotIt(t, onScreen)).toEqual({ ok: true });
        expect(late.send, "fixture: nothing landed in between").not.toBeNull();
        expect((await late.send)?.forGood, "the phone was told the club has them").toBe(true);
        const left = await notice(t);
        expect(left, "scores nobody has read are not on the notice").toHaveLength(1);
        expect(left[0].startsWith(says), left[0]).toBe(true);
      });
    });
  }

  it("a line that came in after the page was drawn is not put away unread; with both on the screen, both go", async () => {
    await withClub({ kept }, async (t) => {
      await moves(t, "Bea", 2);
      await moves(t, "Cat", 2);
      await sends(t, "Ann", t.ids.Bea, card(t, 6));
      const onScreen = await notice(t);
      await sends(t, "Ann", t.ids.Cat, card(t, 3));
      expect(await pressesGotIt(t, onScreen)).toEqual({ ok: false, error: "More scores came in while you were reading. They are shown now. Read them, then press Got it." });
      const both = await notice(t);
      expect(both).toHaveLength(2);
      expect(await pressesGotIt(t, both)).toEqual({ ok: true });
      expect(await notice(t)).toEqual([]);
      expect(await lines(t), "Recent changes keeps them").toHaveLength(2);
    });
  });

  it("a server whose clock is an hour behind: new scores still show, and Got it still puts them away", async () => {
    for (const read of [1, 5]) {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        for (let score = 1; score <= read; score += 1) {
          await sends(t, "Ann", t.ids.Bea, card(t, score));
          expect(await pressesGotIt(t)).toEqual({ ok: true });
        }
        expect(await notice(t)).toEqual([]);
        vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 3_600_000 });
        try {
          expect((await sends(t, "Ann", t.ids.Bea, card(t, read + 1))).forGood).toBe(true);
          const now = await notice(t);
          expect(now, `after ${read} lines, each read`).toHaveLength(1);
          expect(now[0]).toContain(`${read + 1}. It was not saved`);
          expect(await pressesGotIt(t, now)).toEqual({ ok: true });
          expect(await notice(t)).toEqual([]);
        } finally {
          vi.useRealTimers();
        }
      });
    }
  });

  it("more lines than one notice draws: Got it puts away those it drew and shows the rest, and a round hides none of another's", async () => {
    await withClub({ kept }, async (t) => {
      const second = await prisma.stage.create({ data: { eventId: t.eventId, position: 1, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18 } });
      const started = Date.now() - 3_600_000;
      const line = (stageId: string, n: number) => ({
        id: `${SCORES_NOT_TAKEN}:${stageId}:zz-phone-${n}:${t.ids.Bea}:1`,
        eventId: t.eventId,
        actor: "zz-Ann",
        action: SCORES_NOT_TAKEN,
        detail: scoresNotTakenWords({ sender: "zz-Ann", player: "zz-Bea", why: { is: "no group" }, holes: [{ hole: 1, sent: n, card: null }] }).club,
        createdAt: new Date(started + n * 1_000),
      });
      const all = Array.from({ length: LINES_AT_ONCE + 2 }, (_, i) => line(t.stageId, i + 1));
      // The other round's is the newest of them all.
      const others = line(second.id, LINES_AT_ONCE + 10);
      await prisma.auditLog.createMany({ data: [...all, others] });
      const drawn = await notice(t);
      expect(drawn).toEqual(all.slice(0, LINES_AT_ONCE).map((l) => l.detail));
      expect(await notice(t, second.id)).toEqual([others.detail]);
      expect(await pressesGotIt(t, drawn)).toEqual({ ok: true });
      const rest = await notice(t);
      expect(rest, "what was behind them").toEqual(all.slice(LINES_AT_ONCE).map((l) => l.detail));
      expect(await pressesGotIt(t, rest)).toEqual({ ok: true });
      expect(await notice(t)).toEqual([]);
      expect(await notice(t, second.id), "another round's line was put away with them").toEqual([others.detail]);
    });
  });
});

describe("a sheet that keeps changing under the press", () => {
  /** `reads`: a press that shows or hides the sheet as it stands reads it again and tries again; a save is of the sheet it was made from, so one change is enough to stop it. */
  const PRESSES: [name: string, shown: boolean, reads: number, press: (t: Club) => Promise<{ ok: boolean; error?: string }>][] = [
    ["Publish", false, 2, (t) => setTeeSheetPublished(t.stageId, true)],
    ["Unpublish", true, 2, (t) => setTeeSheetPublished(t.stageId, false)],
    ["Save and publish", true, 1, async (t) => saveTeeSheet(t.stageId, sheetOf(t.ids, DRAWN), true, await savedAt(t))],
    ["Save as a draft", true, 1, async (t) => saveTeeSheet(t.stageId, sheetOf(t.ids, DRAWN), false, await savedAt(t))],
  ];
  for (const [name, shown, reads, press] of PRESSES) {
    it(`${name} says so in a sentence and changes nothing, and pressed again it is done`, async () => {
      await withClub({ kept: "each" }, async (t) => {
        await withoutIvy(t);
        await prisma.stage.update({ where: { id: t.stageId }, data: { teeSheetPublished: shown } });
        const round = () => prisma.stage.findUniqueOrThrow({ where: { id: t.stageId }, select: { teeSheetPublished: true, teeGroupsWas: true } });
        const before = await round();
        let changes = 0;
        between.sheet = async () => {
          changes += 1;
          const sheet = JSON.parse((await stored(t)).teeSheet);
          // Another desk moves the first group's time: the same sheet stored again under a new stamp is no change to a save.
          sheet.groups[0].time = `6:${String(changes).padStart(2, "0")} AM`;
          await prisma.stage.update({ where: { id: t.stageId }, data: { teeSheet: JSON.stringify({ ...sheet, savedAt: new Date(Date.UTC(2030, 0, 1, 0, 0, changes)).toISOString() }) } });
        };
        signInDesk(t);
        const answer = await press(t);
        between.sheet = null;
        expect({ ok: answer.ok, error: answer.error }).toEqual({ ok: false, error: LOOK_AGAIN });
        expect(changes, "CONTROL: the sheet changed under the press, as often as this press reads it").toBeGreaterThanOrEqual(reads);
        expect(await round()).toEqual(before);
        await atTheDesk(t, () => press(t));
      });
    });
  }
});

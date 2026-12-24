import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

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

/** A press of the desk's, which has to be taken for the row to mean anything. */
async function atTheDesk<T extends { ok: boolean; error?: string }>(t: Club, press: () => Promise<T>): Promise<void> {
  who.session = { eventId: t.eventId, email: "desk@example.invalid", name: "zz Desk", role: "admin", viewRole: "admin" };
  const answer = await press();
  expect(answer.ok, `fixture: the desk's press was refused: ${answer.error ?? ""}`).toBe(true);
}
const stored = async (t: Club) => prisma.stage.findUniqueOrThrow({ where: { id: t.stageId }, select: { teeSheet: true, teeSheetPublished: true } });
const moves = (t: Club, name: Who, toGroup: number) =>
  atTheDesk(t, async () => moveInTeeSheet(t.stageId, JSON.parse((await stored(t)).teeSheet).savedAt, [{ kind: "player", playerId: t.ids[name], toGroup: toGroup - 1 }]));
const redraws = (t: Club, groups: Who[][], shown: boolean) => atTheDesk(t, () => saveTeeSheet(t.stageId, sheetOf(t.ids, groups), shown));
const shows = (t: Club, shown: boolean) => atTheDesk(t, () => setTeeSheetPublished(t.stageId, shown));

// ── the phones ──────────────────────────────────────────────────────────────

interface Answer {
  ok: boolean;
  says: string;
  forGood: boolean;
  waits: boolean;
  thrown: boolean;
}
async function answerOf(send: () => Promise<unknown>): Promise<Answer> {
  try {
    const res = (await send()) as { ok?: unknown; error?: unknown; refused?: unknown; forGood?: unknown; waits?: unknown };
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
  /** `from`'s phone sends a card for the player `to`. */
  sends: (t: Club, from: Who, to: string, strokes: Strokes) => Promise<Answer>;
}
const MY_CARD: Door = {
  door: "My card",
  kept: "each",
  sends: async (t, from, to, strokes) => {
    signIn(t, from);
    return answerOf(() => saveScorecard(t.stageId, to, strokes, undefined, undefined, { pickUps: marks(strokes), drawnFor: { stageId: t.stageId, playerId: to } }));
  },
};
const SEVERAL: Door = {
  door: "several cards in one save",
  kept: "each",
  sends: async (t, from, to, strokes) => {
    signIn(t, from);
    return answerOf(async () => (await saveScorecards(t.stageId, [{ playerId: to, strokes, pickUps: marks(strokes) }]))[0]);
  },
};
const ROUND_CODE: Door = {
  door: "the round code",
  kept: "group",
  sends: async (t, from, to, strokes) => {
    who.session = null;
    jar.clear();
    const opened = await claimPlayerSlot(t.code, t.ids[from]);
    expect(opened.ok, `fixture: the code did not open for ${from}: ${opened.error ?? ""}`).toBe(true);
    return answerOf(() => savePlayCard(strokes, { playerId: to, pickUps: marks(strokes) }));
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

const TOLD = "The club has been told the scores.";
const IN_ANOTHER = `zz-Bea is in another group now, so holes 1 and 2 were not saved on their card. ${TOLD}`;
const SENT = "zz-Ann's phone sent scores for zz-Bea, hole 1: 6, hole 2: 7. They were not saved:";
const BOTH_BLANK = "zz-Bea's card has hole 1: blank, hole 2: blank.";
const MOVED_LINE = `${SENT} zz-Bea is in Group 2 now, not zz-Ann's group. ${BOTH_BLANK}`;
const WAITS = "The club has hidden the tee sheet for this round, so zz-Bea's scores cannot be sent yet. They are kept on this phone and will be sent when the tee sheet is shown again.";
const FOR_GOOD = (says: string): Answer => ({ ok: false, says, forGood: true, waits: false, thrown: false });

for (const { door, kept, sends } of DOORS) {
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
        await atTheDesk(t, () => approveScorecard(t.stageId, t.ids.Bea));
        const answer = await sends(t, "Ann", t.ids.Bea, card(t, 6, 7));
        const after = await prisma.scorecard.findFirstOrThrow({ where: { stageId: t.stageId, playerId: t.ids.Bea }, select: { status: true } });
        expect(after.status, "the approval was undone from a phone").toBe("approved");
        expect(await cardOf(t, "Bea")).toEqual([5, 4]);
        expect(await lines(t)).toEqual([`${SENT} zz-Bea's card is approved. zz-Bea's card has hole 1: 5, hole 2: 4.`]);
        expect(answer).toEqual(FOR_GOOD(`zz-Bea's card is approved, so holes 1 and 2 were not saved on their card. ${TOLD}`));
      });
    });

    it("two players the club never drew together get today's answer, and leave no line, whoever else has been moved", async () => {
      await withClub({ kept }, async (t) => {
        await moves(t, "Bea", 2);
        const OTHER_GROUP = door === ROUND_CODE.door ? "You can only keep score for your own group." : "You can only keep score for yourself and the group you were drawn with.";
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
      await redraws(t, [["Ann", "Cat", "Dan"], ["Bea", "Eve", "Fay"], ["Gus", "Hal"]], true);
      expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(IN_ANOTHER));
      expect(await lines(t)).toEqual([MOVED_LINE]);
    });
  });

  it("left off the sheet drawn again: in no group", async () => {
    await withClub({ kept }, async (t) => {
      await redraws(t, [["Ann", "Cat", "Dan"], ["Eve", "Fay"], ["Gus", "Hal"]], true);
      expect(await sends(t, "Ann", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(`zz-Bea is not in your group now, so holes 1 and 2 were not saved on their card. ${TOLD}`));
      expect(await lines(t)).toEqual([`${SENT} zz-Bea is not in a group on the tee sheet. ${BOTH_BLANK}`]);
    });
  });

  it("a draft saved over the shown sheet waits, and once it is shown with other groups the scores are on the record", async () => {
    await withClub({ kept }, async (t) => {
      await redraws(t, [["Ann", "Cat", "Dan"], ["Bea", "Eve", "Fay"], ["Gus", "Hal"]], false);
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

  it("a player's own card, after the desk withdraws them: the same answer, with themselves as both", async () => {
    await withClub({ kept: "each" }, async (t) => {
      await atTheDesk(t, () => removeSignup(t.ids.Bea));
      expect(await sends(t, "Bea", t.ids.Bea, card(t, 6, 7))).toEqual(FOR_GOOD(`zz-Bea is not in this round now, so holes 1 and 2 were not saved on their card. ${TOLD}`));
      const [line, ...more] = await lines(t);
      expect(more).toEqual([]);
      expect(line.startsWith("zz-Bea's phone sent zz-Bea's scores, hole 1: 6, hole 2: 7. They were not saved: zz-Bea is withdrawn."), line).toBe(true);
      expect(await cardOf(t, "Bea")).toEqual([null, null]);
    });
  });

  it("the scorer withdrawn or disqualified, the player still in the group: the club has the line, and no card is touched (T18)", async () => {
    for (const [how, press] of [
      ["withdrawn", (t: Club) => removeSignup(t.ids.Ann)],
      ["disqualified", (t: Club) => disqualifyPlayer(t.ids.Ann, "zz a wrong card")],
    ] as const) {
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
      // The order says there was a press on hole 1, and it holds no score.
      await send({ p: "zz-page-1", seen: 0, n: strokes.map((_, i) => (i === 0 ? 1 : i === 1 ? 2 : null)) });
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

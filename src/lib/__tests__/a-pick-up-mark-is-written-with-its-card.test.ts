import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/tournament-settings";
import { cardRevision } from "@/lib/domain/pending-card";
import { CERTIFIED_CARD_REFUSAL_STAFF } from "@/lib/domain/card-approval";

/**
 * THE CARD WRITER KEEPS WHAT WAS SAID OF EACH HOLE (A063, PE design sections 5 and 6), on a stand-in database: one
 * card's row in memory, matched by the writer's own `where`. `a-pick-up-is-marked.audit.test.ts` asks the same of real
 * rows through the real doors; this one runs without the column in a database.
 */

type Row = { id: string; eventId: string; stageId: string; playerId: string; status: string; strokes: string; pickUpMarks: string | null; certifiedBy: string };
const fake = vi.hoisted(() => {
  const state = {
    row: null as Record<string, unknown> | null,
    stage: { holes: 9, nine: "front", format: "Stableford", scoringBasis: "net" },
    /** Runs once, between the writer's read of the row and its write: another door getting in first. */
    between: null as null | (() => void),
  };
  const matches = (where: Record<string, unknown>) => !!state.row && Object.entries(where).every(([k, v]) => state.row![k] === v);
  const enter = () => {
    const f = state.between;
    state.between = null;
    f?.();
  };
  const fresh = (data: Record<string, unknown>) => ({ id: "zz-card", status: "entered", pickUpMarks: null, certifiedBy: "", ...data });
  const prisma = {
    stage: { findUnique: async () => state.stage },
    // Asked of a certified card: whether anybody signs cards here.
    event: { findUnique: async () => ({ shape: "tournament" }) },
    scorecard: {
      findUnique: async () => (state.row ? { ...state.row } : null),
      findFirst: async (a: { where: Record<string, unknown> }) => (matches(a.where) ? { ...state.row } : null),
      upsert: async (a: { update: Record<string, unknown>; create: Record<string, unknown> }) => {
        enter();
        state.row = state.row ? { ...state.row, ...a.update } : fresh(a.create);
        return { ...state.row };
      },
      updateMany: async (a: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        enter();
        if (!matches(a.where)) return { count: 0 };
        state.row = { ...state.row!, ...a.data };
        return { count: 1 };
      },
      createMany: async (a: { data: Record<string, unknown>[] }) => {
        enter();
        if (state.row) return { count: 0 };
        state.row = fresh(a.data[0]);
        return { count: 1 };
      },
    },
  };
  return { state, prisma };
});
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("@/lib/services/tournament-status", () => ({ refuseScoreWriteIfCompleted: async () => null }));
/** The club's record of a certificate taken off: its line is `a-certificate-is-a-press-on-every-hole.audit`'s. */
vi.mock("@/lib/services/action-shared", async (orig) => ({ ...(await orig<object>()), logAudit: async () => {}, roundWordsFor: async () => "Round 1" }));
vi.mock("@/lib/services/round-handicap", () => ({ freezeRoundHandicaps: async () => {}, handicapsFollowAgain: async () => false }));

const { writeScorecard, NO_PICK_UP_HERE_REFUSAL } = await import("@/lib/services/scorecard-write");

type Card = (number | null)[];
type Marks = (boolean | null)[];
const N = null;
const BLANK: Card = new Array(9).fill(N);
const at = <T,>(base: readonly T[], changes: Record<number, T>): T[] => base.map((v, i) => (i + 1 in changes ? changes[i + 1] : v));
const NONE: Marks = new Array(9).fill(N);

const save = (strokes: Card, more: Partial<Parameters<typeof writeScorecard>[0]> = {}) =>
  writeScorecard({ eventId: "e", stageId: "s", playerId: "p", strokes, settings: DEFAULT_SETTINGS, role: "admin", by: "zz desk", ...more });
const given = (strokes: Card, marks: Marks | null, status = "entered") => {
  fake.state.row = { id: "zz-card", eventId: "e", stageId: "s", playerId: "p", status, strokes: JSON.stringify(strokes), pickUpMarks: marks ? JSON.stringify(marks) : null, certifiedBy: status === "certified" ? "zz" : "" };
};
const row = () => {
  const r = fake.state.row as Row;
  return { strokes: JSON.parse(r.strokes) as Card, marks: r.pickUpMarks === null ? null : (JSON.parse(r.pickUpMarks) as Marks), status: r.status, certifiedBy: r.certifiedBy };
};

beforeEach(() => {
  fake.state.row = null;
  fake.state.between = null;
  fake.state.stage = { holes: 9, nine: "front", format: "Stableford", scoringBasis: "net" };
});

describe("the mark lands in the same write as the figure, on every path", () => {
  it("a first card, and a card already there, whole or compared", async () => {
    const card = at(BLANK, { 1: 6, 2: 6 });
    const pickUps = at(NONE, { 1: true, 2: false });
    for (const path of [{}, { readCard: BLANK, readPickUps: NONE }] as const) {
      fake.state.row = null;
      const first = await save(card, { pickUps, ...path });
      expect(first.ok && first.storedPickUps).toEqual(pickUps);
      expect(row()).toMatchObject({ strokes: card, marks: pickUps });
      given(BLANK, null);
      expect((await save(card, { pickUps, ...path })).ok).toBe(true);
      expect(row()).toMatchObject({ strokes: card, marks: pickUps });
    }
  });

  it("a card nobody says anything of stores no marks at all, and its revision is the strokes' own, as before", async () => {
    const card = at(BLANK, { 1: 6 });
    const r = await save(card);
    expect(row().marks).toBeNull();
    expect(r.ok && r.revision).toBe(cardRevision(card));
  });

  it("a save that says nothing keeps the marks of the holes it did not change, and drops the one it did", async () => {
    const stored = at(BLANK, { 3: 7, 5: 5, 7: 6 });
    given(stored, at(NONE, { 3: true, 5: true, 7: false }));
    expect((await save(at(stored, { 5: 4, 9: 4 }))).ok).toBe(true);
    expect(row().marks).toEqual(at(NONE, { 3: true, 7: false }));
  });

  it("typed numbers are holed scores: only the holes they changed", async () => {
    const stored = at(BLANK, { 3: 7, 4: 6 });
    given(stored, at(NONE, { 3: true }));
    expect((await save(at(stored, { 5: 6 }), { figuresAre: "holed", readCard: stored })).ok).toBe(true);
    expect(row().marks).toEqual(at(NONE, { 3: true, 5: false }));
  });
});

describe("two keepers of one card", () => {
  it("Picked up lands, then the console types the same figure over the blank it read: refused in words, nothing written", async () => {
    given(at(BLANK, { 5: 7 }), at(NONE, { 5: true }));
    const r = await save(at(BLANK, { 5: 7 }), { figuresAre: "holed", readCard: BLANK });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.conflict.words).toContain("hole 5 is now picked up, you have 7");
    expect(row().marks).toEqual(at(NONE, { 5: true }));
  });

  it("the other order, by revision: the holed 7 is stored, and a phone that read a blank presses Picked up", async () => {
    given(at(BLANK, { 5: 7 }), at(NONE, { 5: false }));
    const r = await save(at(BLANK, { 5: 7 }), { pickUps: at(NONE, { 5: true }), expectedRevision: cardRevision(BLANK) });
    expect(r.ok).toBe(false);
    expect(row().marks).toEqual(at(NONE, { 5: false }));
  });

  it("an old phone re-sends its card with no marks by revision: the same figures are not a conflict, and the pick-up stays", async () => {
    given(at(BLANK, { 5: 7 }), at(NONE, { 5: true }));
    const r = await save(at(BLANK, { 5: 7 }), { expectedRevision: cardRevision(BLANK) });
    expect(r.ok).toBe(true);
    expect(row().marks).toEqual(at(NONE, { 5: true }));
  });

  it("a pick-up marked BETWEEN the read and the write is never written over, though the figures did not move", async () => {
    const stored = at(BLANK, { 5: 7 });
    given(stored, at(NONE, { 5: false }));
    fake.state.between = () => given(stored, at(NONE, { 5: true }));
    const r = await save(at(stored, { 6: 4 }), { readCard: stored });
    expect(r.ok, "the row moved, so this save is told").toBe(false);
    expect(row()).toMatchObject({ strokes: stored, marks: at(NONE, { 5: true }) });
  });
});

describe("a mark is part of what was signed", () => {
  // Turned round on 26 Dec 2026: no save changes a certified card (`certificateAfter`). Each of these used to be written over it.
  it("RED: a pick-up pressed again at a corrected figure is refused on every path, and stored once the desk has said so", async () => {
    // Hole 5, a par 4: one stroke there off the old handicap, so the pick-up was written 7; two off the corrected one, 8.
    const picked = at(NONE, { 5: true });
    const was = at(BLANK, { 5: 7 });
    const paths = [{}, { expectedRevision: cardRevision(at<number | "P" | null>(BLANK, { 5: "P" })) }, { readCard: was, readPickUps: picked }, { readCard: was }];
    for (const path of paths) {
      const named = Object.keys(path).join() || "whole card";
      given(was, picked, "certified");
      const refused = await save(at(BLANK, { 5: 8 }), { pickUps: picked, ...path });
      expect([refused.ok, !refused.ok && refused.refused], named).toEqual([false, CERTIFIED_CARD_REFUSAL_STAFF]);
      expect(row(), named).toMatchObject({ strokes: was, marks: picked, status: "certified", certifiedBy: "zz" });
      const r = await save(at(BLANK, { 5: 8 }), { pickUps: picked, ...path, certificate: "change" });
      expect(r.ok && [r.status, r.stored[4]], named).toEqual(["entered", 8]);
      expect(row(), named).toMatchObject({ strokes: at(BLANK, { 5: 8 }), marks: picked, status: "entered", certifiedBy: "" });
      // The control: the same pick-up at the same figure moves nothing, so what was signed stays signed.
      given(was, picked, "certified");
      expect((await save(was, { pickUps: picked, ...path })).ok, named).toBe(true);
      expect(row(), named).toMatchObject({ strokes: was, marks: picked, status: "certified", certifiedBy: "zz" });
    }
  });

  it("RED: a certified 7 holed out is not made a 7 picked up; sending the same card and marks again is no change", async () => {
    const card = at(BLANK, { 5: 7 });
    given(card, at(NONE, { 5: false }), "certified");
    await save(card, { pickUps: at(NONE, { 5: false }) });
    expect(row()).toMatchObject({ status: "certified", certifiedBy: "zz" });
    await save(card);
    expect(row()).toMatchObject({ status: "certified", certifiedBy: "zz" });
    expect((await save(card, { pickUps: at(NONE, { 5: true }) })).ok).toBe(false);
    expect(row()).toMatchObject({ marks: at(NONE, { 5: false }), status: "certified", certifiedBy: "zz" });
    await save(card, { pickUps: at(NONE, { 5: true }), certificate: "change" });
    expect(row()).toMatchObject({ marks: at(NONE, { 5: true }), status: "entered", certifiedBy: "" });
  });

  it("RED: sent again with the same figures, and \"holed out\" said of a hole nothing was said of: nothing of the certified card moves, and an entered one takes it", async () => {
    const card = at(BLANK, { 5: 7, 6: 4 });
    for (const path of [{}, { readCard: card }, { expectedRevision: cardRevision(card) }]) {
      given(card, at(NONE, { 6: false }), "certified");
      const r = await save(card, { pickUps: at(NONE, { 5: false }), ...path });
      expect(r.ok && [r.storedPickUps, r.status], JSON.stringify(path)).toEqual([at(NONE, { 6: false }), "certified"]);
      expect(row(), JSON.stringify(path)).toMatchObject({ strokes: card, marks: at(NONE, { 6: false }), status: "certified", certifiedBy: "zz" });
    }
    given(card, at(NONE, { 6: false }));
    await save(card, { pickUps: at(NONE, { 5: false, 6: false }) });
    expect(row().marks, "CONTROL: nobody has signed this one").toEqual(at(NONE, { 5: false, 6: false }));
  });
});

describe("the boundary", () => {
  const card = at(BLANK, { 5: 7 });
  it("refuses marks that are not marks, too many of them, and a pick-up with no score: nothing is written", async () => {
    for (const pickUps of ["true", { 5: true }, [1], ["true"], new Array(10).fill(false)]) {
      await expect(save(card, { pickUps })).rejects.toThrow(/nothing was saved/);
    }
    await expect(save(card, { pickUps: NONE, readCard: BLANK, readPickUps: "x" })).rejects.toThrow(/nothing was saved/);
    await expect(save(card, { pickUps: at(NONE, { 6: true }) })).rejects.toThrow(/Hole 6 is marked picked up/);
    expect(fake.state.row).toBeNull();
  });

  it("names the hole by its number on the course on a back nine", async () => {
    fake.state.stage.nine = "back";
    await expect(save(card, { pickUps: at(NONE, { 6: true }) })).rejects.toThrow(/Hole 15 is marked picked up/);
  });

  it("refuses a pick-up on a medal, where every hole is holed out, and takes 'holed out' there", async () => {
    fake.state.stage.format = "Stroke Play";
    await expect(save(card, { pickUps: at(NONE, { 5: true }) })).rejects.toThrow(NO_PICK_UP_HERE_REFUSAL);
    expect(fake.state.row).toBeNull();
    expect((await save(card, { pickUps: at(NONE, { 5: false }) })).ok).toBe(true);
  });

  it("takes one on a Modified Stableford round, whose points table is a Stableford one (Golf Pro, 8 Dec 2026)", async () => {
    fake.state.stage.format = "Modified Stableford";
    expect((await save(card, { pickUps: at(NONE, { 5: true }) })).ok).toBe(true);
  });
});

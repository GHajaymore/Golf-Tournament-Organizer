import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A WINNER TAKEN BACK AND THE RULING THAT TOOK HIM BACK ARE ONE WRITE (S3 of the review of #1775, 13 Dec 2026). Every press
 * that moves a result under an award, with its own write made to fail half way: the prize still names Ann, nothing on the
 * record says otherwise, and the press changed nothing. Then the same press again, which goes through.
 *
 * The real actions over a database in memory. Every expectation is the rule read off the sentence, not off the code: an
 * award is gone if and only if what moved it happened (Rule 20.2e(2): the corrected score decides the prize).
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () => ({ userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", eventId: "e", organizationId: "o" }),
}));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/field-notify", () => ({ notifyFieldChange: async () => {} }));

const T = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");
const { disqualifyPlayer, reinstatePlayer } = await import("@/app/actions/disqualify");

type Row = Record<string, unknown>;
const PARS = JSON.stringify(new Array(18).fill(4));
const only = (model: string, id?: string) => (fake.db[model] as Row[]).find((r) => !id || r.id === id)!;
/** Where the award stands: the winner's name on it, and what the record says of taking it back. */
const award = () => [only("Prize").winnerId, (fake.db.AuditLog ?? []).filter((l) => l.action === "prize.confirm-again").length];

beforeEach(() => {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.hooks.failing = "";
  fake.hooks.onLock = null;
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", format: "match", course: "zz course", city: "", address: "",
    regDeadline: "", shareToken: "zz", status: "live", bracketMode: "single", customPars: PARS,
    customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
  });
  for (const [i, id] of ["ann", "bea", "cat", "dot"].entries()) {
    fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap: i, seed: i + 1, email: `${id}@example.invalid` });
  }
  fake.add("Prize", { id: "prize", eventId: "e", position: 1, category: "Winner", winnerId: "ann" });
});
const stage = (type: string, format: string) => fake.add("Stage", { id: "s", eventId: "e", position: 0, type, format, scoringBasis: "gross" });
const singles = (over: Row = {}) => {
  stage("Round Robin", "Match Play");
  fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "ann", playerBId: "bea", ...over });
};
const knockout = () => {
  stage("Bracket Stage", "Match Play");
  fake.add("BracketWinner", { eventId: "e", key: "winners-0-0", winnerId: "ann" });
};

/** Each press: what stands before it, the write that fails, and what that write changes when it does not. */
const PRESSES: Array<[string, { set: () => void; fails: string; press: () => Promise<{ ok: boolean }>; moved: () => unknown; from: unknown; to: unknown }]> = [
  ["a player disqualified", {
    set: () => void stage("Stroke Play Round", "Stroke Play"), fails: "player.updateMany",
    press: () => disqualifyPlayer("ann", "zz wrong card"), moved: () => only("Player", "ann").status, from: "confirmed", to: "disqualified",
  }],
  ["a player reinstated", {
    set: () => { stage("Stroke Play Round", "Stroke Play"); only("Player", "bea").status = "disqualified"; }, fails: "player.updateMany",
    press: () => reinstatePlayer("bea"), moved: () => only("Player", "bea").status, from: "disqualified", to: "confirmed",
  }],
  ["a concession recorded", {
    set: () => singles(), fails: "match.updateMany",
    press: () => T.forfeitMatch("m", "ann"), moved: () => only("Match").forfeitedBy, from: "", to: "ann",
  }],
  ["a concession taken back", {
    set: () => singles({ forfeitedBy: "bea" }), fails: "match.updateMany",
    press: () => T.forfeitMatch("m", ""), moved: () => only("Match").forfeitedBy, from: "bea", to: "",
  }],
  ["a match result reopened", {
    set: () => singles({ scoreStatus: "confirmed" }), fails: "match.updateMany",
    press: () => T.reopenMatch("m"), moved: () => only("Match").scoreStatus, from: "confirmed", to: "pending",
  }],
  ["a scorecard reopened", {
    set: () => { stage("Stroke Play Round", "Stroke Play"); fake.add("Scorecard", { eventId: "e", stageId: "s", playerId: "ann", strokes: PARS, status: "approved" }); },
    // The reopen writes only over the card it read (D19): its write is the compare-and-swap.
    fails: "scorecard.updateMany",
    press: () => T.reopenScorecard("s", "ann"), moved: () => only("Scorecard").status, from: "approved", to: "entered",
  }],
  ["a tie's result taken back on the draw", {
    set: knockout, fails: "bracketWinner.deleteMany",
    press: () => T.setBracketWinner("winners-0-0", "ann", ["ann", "dot"], "ann"), moved: () => fake.db.BracketWinner.map((w) => w.winnerId), from: ["ann"], to: [],
  }],
  ["a tie's result changed on the draw", {
    set: knockout, fails: "bracketWinner.update",
    press: () => T.setBracketWinner("winners-0-0", "dot", ["ann", "dot"], "ann"), moved: () => fake.db.BracketWinner.map((w) => w.winnerId), from: ["ann"], to: ["dot"],
  }],
  ["a tie's result undone on Score entry", {
    set: knockout, fails: "bracketWinner.deleteMany",
    press: () => undoTieResult({ key: "winners-0-0", players: ["ann", "dot"], showed: "ann" }), moved: () => fake.db.BracketWinner.map((w) => w.winnerId), from: ["ann"], to: [],
  }],
];

describe("an award is taken back if and only if what moved it happened", () => {
  it.each(PRESSES)("%s", async (_, t) => {
    t.set();
    fake.hooks.failing = t.fails;
    await expect(t.press()).rejects.toThrow(`stand-in: ${t.fails} failed`);
    expect(t.moved(), "the press changed nothing").toEqual(t.from);
    expect(award(), "and Ann is still the winner, with no line saying she is not").toEqual(["ann", 0]);

    fake.hooks.failing = "";
    expect(await t.press()).toMatchObject({ ok: true });
    expect(t.moved(), "pressed again, it goes through").toEqual(t.to);
    expect(award(), "and the winner is asked again, once").toEqual([null, 1]);
  });

  it("somebody else withdrew him while this waited: refused in words, and the award stands", async () => {
    stage("Stroke Play Round", "Stroke Play");
    fake.hooks.onLock = () => void (only("Player", "ann").status = "withdrawn");
    expect(await disqualifyPlayer("ann", "zz wrong card")).toEqual({ ok: false, error: "zz ann isn't in the field." });
    expect(award()).toEqual(["ann", 0]);
  });
});

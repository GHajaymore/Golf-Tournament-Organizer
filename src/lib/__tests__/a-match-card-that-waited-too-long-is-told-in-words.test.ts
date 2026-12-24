import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A PLAYER'S MATCH CARD THAT WAITED TOO LONG IS TOLD SO IN WORDS (the review of #1902, 23 Dec 2026).
 *
 * A side's stroke card now waits its turn behind any staff press that holds the tournament. A wait that runs out (P2028) and one of
 * two transactions the database ended (40P01) came back to the player as the database's own text, because the two doors a player
 * keeps a match card at RETURN what was thrown, and only a thrown message is hidden in production. They answer the busy sentence,
 * and with no card: a card beside a refusal opens the question "which card", with nothing on the other side of it. The card may be
 * in and only what follows it ended, so the answer says the club may hold it (`mayHold`), and carries no mark that stops the phone
 * sending its copy again (`sendFate`).
 *
 * The two doors over a database in memory, with the one writer of a side's card stood in to throw. That the lock is waited for at
 * all, and in which order, is on real rows and in `event-lock-is-taken-first.test.ts`.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
/** What the writer throws; null, and the real one writes. */
const writer = vi.hoisted(() => ({ throws: null as Error | null, asked: 0 }));
vi.mock("@/lib/services/match-side-card", async (orig) => {
  const real = await orig<typeof import("@/lib/services/match-side-card")>();
  return {
    ...real,
    writeMatchSideCard: async (...sent: Parameters<typeof real.writeMatchSideCard>) => {
      writer.asked += 1;
      if (writer.throws) throw writer.throws;
      return real.writeMatchSideCard(...sent);
    },
  };
});
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () => ({ userId: "b", name: "zz Bea", email: "bea@example.invalid", role: "player", viewRole: "player", eventId: "e", organizationId: "o" }),
}));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => ({ eventId: "e", stageId: "s", playerId: "bea", playerName: "zz Bea" }), createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const T = await import("@/app/actions/tournament");
const P = await import("@/app/actions/play");
const { EVENT_BUSY_REFUSAL } = await import("@/lib/services/round-cards");
const { sendFate } = await import("@/lib/domain/pending-card");

type Row = Record<string, unknown>;
const FOURS = new Array<number>(18).fill(4);
const card = (first: number): number[] => [first, ...FOURS.slice(1)];
/** The first hole of Bea's card, as the club holds it. */
const beasFirst = (): number => JSON.parse((fake.db.MatchScorecard as Row[]).find((c) => c.slot === "B")!.strokes as string)[0];

/** As Prisma hands them over: a transaction that ran out of time, and a raw statement the database ended. */
const ENDED: Array<[string, Error, number]> = [
  ["P2028", Object.assign(new Error("Invalid `prisma.$executeRaw()` invocation: Transaction API error: Transaction already closed: the timeout for this transaction was 15000 ms."), { code: "P2028" }), 1],
  ["40P01", Object.assign(new Error("Invalid `prisma.$executeRaw()` invocation: Raw query failed. Code: `40P01`. Message: `ERROR: deadlock detected`"), { code: "P2010", meta: { code: "40P01" } }), 0],
];
/** The two doors a player keeps a match card at: Bea's 5 at the first, corrected to a 3. */
const DOORS: Array<[string, () => Promise<{ ok: boolean; error?: string }>]> = [
  ["the round code", () => P.savePlayMatchCard("m", card(3), { read: card(5) })],
  ["My match", () => T.keepMyMatchCard("m", card(3), card(5))],
];

beforeEach(() => {
  writer.throws = null;
  writer.asked = 0;
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", format: "match", course: "zz course", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", launchedAt: new Date("2026-06-01T00:00:00Z"), scoreEntryBy: "players", customPars: JSON.stringify(FOURS),
    customStrokeIndex: JSON.stringify(FOURS.map((_, i) => i + 1)),
  });
  for (const [i, id] of ["ann", "bea"].entries()) fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap: 0, seed: i + 1, email: `${id}@example.invalid` });
  fake.add("Stage", { id: "s", eventId: "e", position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross" });
  fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "ann", playerBId: "bea", holes: JSON.stringify(["A", ...new Array<string>(17).fill("H")]) });
  fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "A", strokes: JSON.stringify(FOURS) });
  fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "B", strokes: JSON.stringify(card(5)) });
});
afterEach(() => vi.restoreAllMocks());

describe.each(DOORS)("a player's match card, by %s", (_door, send) => {
  it.each(ENDED)("ended by the database (%s): the busy sentence, and that the club may hold it, so the phone keeps its copy", async (_code, thrown, logged) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    writer.throws = thrown;
    const answer = await send();
    expect(writer.asked, "CONTROL: the door reached the writer").toBe(1);
    // The whole answer: no `card`, no `theirs`, no mark that would stop the phone sending it.
    expect(answer).toEqual({ ok: false, error: EVENT_BUSY_REFUSAL, mayHold: true });
    expect(answer.error, "the database's own text").not.toMatch(/prisma|raw query|transaction|40P01|P2028/i);
    expect(sendFate(answer), "it stays in the queue and is tried again").toBe("again");
    expect(beasFirst(), "nothing was written").toBe(5);
    // One that ran out of time may be slow and not only behind somebody: it is logged, so it can be found (`reportBusy`).
    expect(log.mock.calls.filter((said) => String(said[0]).startsWith("[event-lock]"))).toHaveLength(logged);
  });

  it("CONTROL: a refusal of the app's own is still said in its own words", async () => {
    writer.throws = new Error("zz: this round has no stroke index");
    // A plain Error is no refusal made on purpose (`refusedOnPurpose`), so the card may be in.
    expect(await send()).toEqual({ ok: false, error: "zz: this round has no stroke index", mayHold: true });
  });

  it("CONTROL: with nothing in the way the card is saved and comes back", async () => {
    expect(await send()).toMatchObject({ ok: true, card: card(3) });
    expect(beasFirst()).toBe(3);
  });
});

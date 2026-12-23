import { beforeEach, describe, expect, it, vi } from "vitest";
import { cardAsRoundClosedLine, drawFollowsTheScores } from "@/lib/domain/bracket";

/**
 * A DRAW OWED A QUESTION (23 Dec 2026): a score changed after its round was closed, and the tournament was too busy to ask
 * whether who qualified is still who is drawn. The real services over a database in memory, where "busy" is the event's lock
 * failing as the database fails it. What two presses at once do to each other is the rows'
 * (`a-corrected-card-meets-a-close-or-a-busy-tournament.audit.test.ts`).
 *
 * ON PAPER: eight return 71 to 78 and four go through, 1 v 4 and 2 v 3. The fifth, 75, is then a 70: she is first, the fourth
 * is out, and best plays worst again.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () => ({ userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", eventId: "e", organizationId: "o" }),
}));

const { askTheDrawAgain, drawAgainIfClosed } = await import("@/lib/services/knockout-result");

type Row = Record<string, unknown>;
const PARS = new Array<number>(18).fill(4);
const gross = (g: number) => JSON.stringify(PARS.map((par, i) => par + (i < g - 72 ? 1 : 0) - (i < 72 - g ? 1 : 0)));
const P = (n: number) => `p0${n}`;
const MEDAL = { id: "s0", position: 0, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" };
const KNOCKOUT = { id: "s1", position: 1, type: "Bracket Stage", format: "Match Play" };
const OLD = [1, 2, 3, 4].map(P);
const NEW = [5, 1, 2, 3].map(P);

const event = () => fake.db.Event[0] as Row;
const medal = () => fake.db.Stage[0] as Row;
const drawn = () => JSON.parse(event().bracketDraw as string);
const lines = () => ((fake.db.AuditLog ?? []) as Row[]).map((l) => `${l.actor}: ${l.detail}`);
const busy = () => {
  fake.hooks.onLock = () => {
    throw new Error("canceling statement due to lock timeout");
  };
};

function published(ev: Row = {}, stages: Row[] = [MEDAL, KNOCKOUT]) {
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz knockout", dates: "6 June 2026", format: "stroke", course: "zz course", city: "", address: "",
    regDeadline: "", shareToken: "zz", status: "live", bracketMode: "single", qualifyMode: "overall", qualifyOverall: 4, customPars: JSON.stringify(PARS),
    customStrokeIndex: JSON.stringify(PARS.map((_, i) => i + 1)), bracketDraw: JSON.stringify(OLD), ...ev,
  });
  for (const s of stages) fake.add("Stage", { eventId: "e", ...s });
  for (let i = 1; i <= 8; i++) {
    fake.add("Player", { id: P(i), eventId: "e", name: `zz ${P(i)}`, handicap: i, seed: i, email: `${P(i)}@example.invalid` });
    fake.add("Scorecard", { eventId: "e", stageId: "s0", playerId: P(i), strokes: gross(70 + i), status: "approved" });
  }
  medal().closedAt = new Date("2026-06-06T18:00:00Z");
}
const fifthIsFirst = () => void ((fake.db.Scorecard as Row[]).find((c) => c.playerId === P(5))!.strokes = gross(70));

beforeEach(() => {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.hooks.onLock = null;
});

const BUSY_LINE =
  "The knockout draw could not be checked after a card in Round 1 was corrected. It is checked at the next corrected card or close of Round 1.";

describe("a draw owed a question", () => {
  it("CONTROL: asked and answered: made again, on the record, and nothing owed", async () => {
    published();
    fifthIsFirst();
    expect(await drawAgainIfClosed("e", "s0")).toBe("The draw has changed. Look at the Bracket and tell the players.");
    expect(drawn()).toEqual(NEW);
    expect(medal().drawOwedAt).toBeNull();
    expect(lines()).toEqual(["zz Sec: The draw has changed. Look at the Bracket and tell the players."]);
  });

  it("busy: the staff are told, the record says so, the round is marked, and the next ask answers for it", async () => {
    published();
    fifthIsFirst();
    busy();
    expect(await drawAgainIfClosed("e", "s0")).toBe("The knockout draw could not be checked just now. Save this card again to check it.");
    expect(drawn()).toEqual(OLD);
    expect(medal().drawOwedAt).toBeInstanceOf(Date);
    expect(lines()).toEqual([`zz Sec: ${BUSY_LINE}`]);
    fake.hooks.onLock = null;
    expect(await askTheDrawAgain("e")).toBe("drawn");
    expect(drawn()).toEqual(NEW);
    expect(medal().drawOwedAt).toBeNull();
  });

  it("busy, and no draw the scores decide: nobody is told of a draw", async () => {
    for (const [ev, stages] of [
      [{ bracketDraw: "" }, [MEDAL]],
      [{ bracketMode: "flights" }, [MEDAL, KNOCKOUT]],
    ] as [Row, Row[]][]) {
      for (const k of Object.keys(fake.db)) fake.db[k] = [];
      published(ev, stages);
      busy();
      expect(await drawAgainIfClosed("e", "s0")).toBe("");
      expect(lines()).toEqual([]);
      fake.hooks.onLock = null;
    }
  });

  it("an open round asks nothing, marks nothing, and takes no lock on the event", async () => {
    published();
    medal().closedAt = null;
    let locks = 0;
    fake.hooks.onLock = () => void (locks += 1);
    fifthIsFirst();
    expect(await drawAgainIfClosed("e", "s0")).toBe("");
    expect([locks, medal().drawOwedAt, drawn(), lines()]).toEqual([0, null, OLD, []]);
  });

  it("from the round code the player is told nothing, and the record has one line whatever was answered, under no player's name", async () => {
    const CAME_IN = "A phone at the round code: A card for Round 1 came in from the round code as the round was being closed.";
    published();
    expect(await drawAgainIfClosed("e", "s0", "round code"), "nothing has changed").toBe("");
    expect(lines()).toEqual([`${CAME_IN} It is counted. The draw stands.`]);
    fake.db.AuditLog = [];
    fifthIsFirst();
    busy();
    expect(await drawAgainIfClosed("e", "s0", "round code")).toBe("");
    expect(lines()).toEqual([
      "A phone at the round code: The knockout draw could not be checked after a card for Round 1 came in as the round was being closed. It is checked at the next corrected card or close of Round 1.",
    ]);
    fake.db.AuditLog = [];
    fake.hooks.onLock = null;
    expect(await drawAgainIfClosed("e", "s0", "round code")).toBe("");
    expect(lines()).toEqual([`${CAME_IN} It is counted, and the knockout draw has changed. Look at the Bracket and tell the players.`]);
    expect(drawn()).toEqual(NEW);
  });

  it("any other answer is the draw's own words after \"It is counted.\"", () => {
    expect(cardAsRoundClosedLine("Round 1", "held", "Who qualified has changed, but the draw is kept because a tie has a result.")).toBe(
      "A card for Round 1 came in from the round code as the round was being closed. It is counted. Who qualified has changed, but the draw is kept because a tie has a result.",
    );
    expect(cardAsRoundClosedLine("Round 1", "level", "")).toBe("A card for Round 1 came in from the round code as the round was being closed. It is counted.");
  });

  it("the scores decide a published draw made from a qualifying round, and no other", () => {
    const closed = { type: "Stroke Play Round", closedAt: new Date(0) };
    const open = { type: "Stroke Play Round", closedAt: null };
    const knockout = { type: "Bracket Stage", closedAt: null };
    const live = { status: "live", bracketMode: "single", bracketDraw: '["a","b"]' };
    expect(drawFollowsTheScores(live, [closed, knockout])).toBe(true);
    expect(drawFollowsTheScores({ ...live, bracketDraw: "" }, [closed, knockout]), "waiting for a level place to be settled").toBe(true);
    expect(drawFollowsTheScores(live, [open, knockout]), "not published while the round is open").toBe(false);
    expect(drawFollowsTheScores({ ...live, status: "draft" }, [closed, knockout])).toBe(false);
    expect(drawFollowsTheScores({ ...live, bracketMode: "flights" }, [closed, knockout])).toBe(false);
    expect(drawFollowsTheScores(live, [closed]), "no knockout").toBe(false);
    expect(drawFollowsTheScores(live, [knockout]), "a straight knockout, written down").toBe(false);
    expect(drawFollowsTheScores({ ...live, bracketDraw: "" }, [knockout]), "a straight knockout not written down yet").toBe(true);
  });
});

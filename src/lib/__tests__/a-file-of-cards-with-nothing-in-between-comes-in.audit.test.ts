import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * D19-IMPORT-ONLY, THE CASE THE BUILD MUST KEEP (row M5 of the Golf Product Lead's ruling of 22 Dec 2026). GREEN on main
 * ba8eab5c9, kept apart from the red cases in `a-file-of-cards-writes-only-the-card-it-read.audit.test.ts` so a planted fault has
 * a green file to turn red. A cure that skips a card which moved must still take every card that did NOT move.
 *
 * A FILE OF CARDS IS THE ROUND'S RETURNED CARDS (Rules of Golf 3.3b, as `importScores` says): nothing lands while the file comes
 * in, so every finished card is written and arrives returned (certified, from the file). By hand: four cards of eighteen sixes,
 * 108 each; four written.
 *
 * Rows marked `zz-card-copies-n`, invented names, `@example.invalid`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-file-of-cards-with-nothing-in-between-comes-in.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole: string; userId: string; accountId: string };

const MARK = "zz-card-copies-n";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${MARK}-secretary-${RUN}@example.invalid`;
const session: { current: Session | null } = { current: null };

// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { importScores } = await import("@/app/actions/tournament");

const prisma = new PrismaClient();
const FOURS = new Array<number>(18).fill(4);
const SIXES = new Array<number>(18).fill(6);
const NAMES = ["ann", "bob", "cat", "dan"] as const;
const f = { event: "", stage: "", players: [] as string[] };

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const orgIds = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${MARK} club ${RUN}`, kind: "club" } });
  f.event = (
    await prisma.event.create({
      data: {
        organizationId: org.id, name: `${MARK} medal ${RUN}`, dates: "", course: "Invented Links", city: "", address: "", regDeadline: "",
        shareToken: `${MARK}-${RUN}`, format: "stroke", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during",
        customPars: JSON.stringify(FOURS), customYards: JSON.stringify(new Array(18).fill(400)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId: f.event, email: EMAIL, name: `${MARK} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${MARK} secretary`, eventId: f.event, role: "admin", viewRole: "admin", userId: "", accountId: "" };
  f.stage = (await prisma.stage.create({ data: { eventId: f.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
  for (const [i, n] of NAMES.entries()) {
    const p = await prisma.player.create({ data: { eventId: f.event, name: `${MARK} ${n}`, email: `${MARK}-${n}-${RUN}@example.invalid`, handicap: 0, seed: i + 1, status: "confirmed" } });
    f.players.push(p.id);
    await prisma.scorecard.create({ data: { eventId: f.event, stageId: f.stage, playerId: p.id, strokes: JSON.stringify(FOURS), status: "entered" } });
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a file of cards with nothing landing while it comes in", () => {
  it("M5 GREEN (control): every card is written from the file and arrives returned", async () => {
    const res = await importScores(f.stage, "strokes", f.players.map((playerId) => ({ playerId, strokes: SIXES })));
    expect({ ok: res.ok, written: res.written }, "the file was not taken").toEqual({ ok: true, written: 4 });
    const cards = await prisma.scorecard.findMany({ where: { stageId: f.stage }, select: { strokes: true, status: true } });
    const total = (s: string) => (JSON.parse(s) as number[]).reduce((a, b) => a + b, 0);
    expect(cards.map((c) => [total(c.strokes), c.status]), "a card that did not move was not written, or not returned").toEqual(new Array(4).fill([108, "certified"]));
  });
});

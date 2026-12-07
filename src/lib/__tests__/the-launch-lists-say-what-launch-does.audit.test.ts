import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE LAUNCH DIALOG IS TRUE (R10b; Q2, the Tournament Director), against real rows.
 *
 * The dialog's three lists are worked out BEFORE the press (`launchListsOf`), and the press then does what it does. The
 * invariant that keeps the dialog honest: after `launchTournament`, the scopes the machine locks are exactly the scopes
 * list 1 named, nothing before the press was locked, and list 3 named the gaps the tournament really had.
 *
 * One tournament at a club on UTC: a net round, four entered, one with no handicap index (`handicapSource: "none"`), no tee
 * sheet saved and none published. Through the real machine (`tournamentStatusNow`), the real list reader and the real action:
 *
 *   before the press   nothing is locked (every scope open)
 *   list 1             names the seven scopes launch locks, never money or the tee sheet
 *   list 2             the board's stored visibility, "Tee times are not published yet" (none is), and that no message goes out
 *   list 3             names BOTH gaps: the player with no index, and the round with no tee sheet, each with its link
 *   the press          `launchTournament` goes through
 *   after the press    `locksFor` locks exactly list 1's scopes; nothing was messaged (no row in any outbox the app keeps)
 *   CONTROL            a list 1 with one scope dropped (or one added) is not the locked set: the comparison can fail
 *
 * Fixtures: a zz-marked club and tournament, invented names, @example.invalid, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts the-launch-lists-say-what-launch-does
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
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { launchTournament } from "@/app/actions/tournament";
import { tournamentStatusNow } from "@/lib/services/tournament-status";
import { settingsOf } from "@/lib/services/tournament";
import { readLockFacts } from "@/lib/services/tournament-facts";
import { LOCK_SCOPES, launchDialogOf, lockFactsOf, locksFor, type LockScope } from "@/lib/domain/tournament-status";
import { launchListsOf, teeTimesFactsOf, LAUNCH_SENDS_NOTHING, TEE_TIMES_NOT_PUBLISHED, type LaunchLists } from "@/lib/domain/launch-lists";
import { LEADERBOARD_VISIBILITY_LABEL } from "@/lib/tournament-settings";
import { clubToday } from "@/lib/domain/club-clock";

const prisma = new PrismaClient();
const TAG = "zz-audit-launchlists";
const ZONE = "UTC";
const at = (who: string) => `${TAG}.${who}@example.invalid`;
let orgId = "";
let adminId = "";

const clubDayFrom = (n: number) => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** The scopes the machine locks, read from the stored row as an action reads it. */
async function lockedScopes(eventId: string): Promise<LockScope[]> {
  const facts = await readLockFacts(eventId);
  if (!facts) throw new Error("no lock facts");
  const locks = locksFor(facts);
  return LOCK_SCOPES.filter((s) => locks[s].locked);
}

/** Does list 1 name exactly these scopes? The comparison the invariant is made of, so the control can plant a wrong list in it. */
const namesExactly = (lists: Pick<LaunchLists, "fixed">, scopes: readonly LockScope[]) =>
  JSON.stringify(lists.fixed.map((f) => f.scope).sort()) === JSON.stringify([...scopes].sort());

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: ZONE } })).id;
  adminId = (await prisma.user.create({ data: { email: at("admin"), name: `${TAG} admin`, password: "x", emailVerifiedAt: new Date() } })).id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the launch lists say what launch does", () => {
  it("list 1 is the set launch then locks, list 3 names both gaps, and the press goes through", async () => {
    const event = await prisma.event.create({
      data: {
        organizationId: orgId,
        name: `${TAG} Spring Medal`,
        dates: "Soon",
        course: `${TAG} Links`,
        city: "",
        address: "",
        regDeadline: "",
        startOn: clubDayFrom(7),
        endOn: clubDayFrom(9),
        shareToken: `${TAG}-${Date.now()}`,
        status: "draft",
        moneyMode: "none",
        customPars: JSON.stringify(new Array(18).fill(4)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        customYards: JSON.stringify(new Array(18).fill(400)),
      },
    });
    await prisma.account.create({ data: { eventId: event.id, email: at("admin"), name: `${TAG} admin`, role: "admin" } });
    await prisma.stage.create({
      data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 95, playedOn: clubDayFrom(7) },
    });
    for (const [i, name] of ["Ilsa Indexed", "Okello Noindex", "Marla Quince", "Teo Varga"].entries()) {
      await prisma.player.create({
        data: {
          eventId: event.id,
          name: `${TAG} ${name}`,
          email: at(`p${i}`),
          handicap: i === 1 ? 0 : 10 + i,
          handicapSource: i === 1 ? "none" : "manual",
          seed: i + 1,
          status: "confirmed",
        },
      });
    }

    // Before the press: the lists, read as the layout reads them (the machine's status, the stored row's settings).
    const read = await tournamentStatusNow(event.id);
    if (!read) throw new Error("no status");
    expect(await lockedScopes(event.id), "something was locked before launch").toEqual([]);
    const stored = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
    const lists = launchListsOf(launchDialogOf(read.status, false), lockFactsOf(read.facts), {
      leaderboardVisibility: settingsOf(stored).leaderboardVisibility,
      ...teeTimesFactsOf(read.facts.rounds),
    });

    // List 1: the seven scopes the lock table says, by hand; never money or the tee sheet.
    expect(lists.fixed.map((f) => f.scope)).toEqual(["details", "rounds", "field", "flights", "draw", "sides", "cup"]);
    // List 2.
    const board = lists.players.find((p) => p.key === "board")!;
    expect(board.text).toContain(LEADERBOARD_VISIBILITY_LABEL[settingsOf(stored).leaderboardVisibility]);
    expect(lists.players.map((p) => p.key), "the tee times line is missing or out of place").toEqual(["board", "teeTimes", "message"]);
    expect(lists.players.find((p) => p.key === "teeTimes")?.text, "tee times are said published though none is").toBe(TEE_TIMES_NOT_PUBLISHED);
    expect(lists.players.at(-1)?.text).toBe(LAUNCH_SENDS_NOTHING);
    // List 3 names both gaps, each with its own link.
    const open = [...(lists.open?.rows ?? []), ...(lists.open?.alsoOpen ?? [])];
    expect(open.some((w) => w.says.includes("no handicap index") && w.href === "/stages"), "the no-index player is not named").toBe(true);
    expect(open.some((w) => w.says.includes("no tee sheet saved") && w.href === "/foursomes"), "the missing tee sheet is not named").toBe(true);

    // The press.
    jar.clear();
    await createSession(adminId);
    await setActiveEvent(event.id);
    expect(await launchTournament(), "launch was refused").toEqual({ ok: true });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe("live");

    // After it: exactly list 1's scopes are locked, and a wrong list 1 would not be.
    const locked = await lockedScopes(event.id);
    expect(namesExactly(lists, locked), `list 1 named ${lists.fixed.map((f) => f.scope)}, launch locked ${locked}`).toBe(true);
    expect(namesExactly({ fixed: lists.fixed.slice(1) }, locked), "CONTROL: a list 1 with a scope dropped still matched").toBe(false);
    expect(namesExactly({ fixed: [...lists.fixed, { scope: "money", label: "Money", says: "" }] }, locked), "CONTROL: a list 1 with money added still matched").toBe(false);

    // Launching told nobody anything: no notice was posted and no announcement made.
    expect(await prisma.announcement.count({ where: { eventId: event.id } }), "launching posted a notice").toBe(0);
  });
});

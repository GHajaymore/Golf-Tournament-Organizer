import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * HOME'S COUNT OF CARDS RETURNED IS SCORE ENTRY'S, FOR THE SAME ROUND, AND A PLAYER MARKED OUT WHO PLAYED IS IN BOTH (Golf
 * rulings of 28 Dec 2026, sheet h, no. 6(a); the design of the January score release, "Rows still missing"). HARD CASES
 * WRITTEN BEFORE THE BUILD (Test Engineer, 28 Dec 2026). 6(b), the player who missed the cut, is left out: Golf is asked
 * again.
 *
 * THE RULING: marked out for the week but with holes in, "he played after all, and closing counts his holes"; the list
 * of cards returned "must count him too, or the count says all in while the question names him". With no holes he stays
 * unnamed and uncounted.
 *   Golf's row: a week of 12, one marked out with 5 holes in: "11 of 12 cards returned", and he is named.
 *               Marked out, no holes: "11 of 11", nobody.
 *
 * TWO READERS OF ONE FACT. Home's "cards in" is the board's count (`boardProgress`: returned, of the round's field).
 * Score entry's list is `cardsReturned`, handed the confirmed field, the round's cards and who is marked out, as
 * `src/app/(app)/entry/page.tsx` hands them (its `cardsReturnedFor`); the page is a screen and not a service, so its
 * three arguments are repeated here from the same loaded state.
 *
 * THE FAULT ON LIVE (be168953d): Home counts a marked-out player who has a card ("one who played anyway is counted"),
 * and Score entry's list skips anybody marked out: 11 of 12 on Home, 11 of 11 on Score entry, and the close then names
 * him.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/home-and-score-entry-count-the-same-cards.audit.test.ts
 */
const session = vi.hoisted(() => ({ email: "zz-count-12.sec@example.invalid", name: "zz-count-12 secretary", eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

import { setRoundClosed } from "@/app/actions/tournament";
import { loadEventState } from "@/lib/services/tournament";
import { cardsReturned, cardsReturnedLine } from "@/lib/domain/cards-returned";
import { LEVEL, moneyClub, WHO } from "./money-fixture";

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-count-12");
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const OUT_NAME = "zz-count-12 Zed";
const FIVE_HOLES = LEVEL.map((s, i) => (i < 5 ? s : null));

/**
 * A league week of twelve where players sign and a player may be marked out: eleven complete certified cards, and the
 * twelfth marked out for the week, with the card given (or none).
 */
async function aWeekOfTwelve(outCard: readonly (number | null)[] | null) {
  const e = await club.event({ launchedAt: new Date(), scoreApproval: "players", attendanceMode: "opt-out" });
  const stageId = await e.stage();
  const eleven = [...WHO.map((w) => e.id[w])];
  for (let i = 0; i < 7; i += 1) eleven.push(await e.player(`Player ${i + 5}`, { seed: i + 5 }));
  const out = await e.player("Zed", { seed: 12 });
  for (const playerId of eleven) await e.card(stageId, playerId, LEVEL, { status: "certified", certifiedBy: "zz marker", certifiedAt: new Date(Date.now() - 60 * 60_000) });
  await prisma.roundAttendance.create({ data: { eventId: e.eventId, stageId, playerId: out, status: "out", decidedBy: "zz committee" } });
  if (outCard) await e.card(stageId, out, outCard);
  await prisma.account.create({ data: { eventId: e.eventId, email: session.email, name: session.name, role: "admin" } });
  session.eventId = e.eventId;
  return { eventId: e.eventId, stageId, out };
}

/** What each screen says of the round: Home's count, and Score entry's line and its names not returned. */
async function bothCounts(w: { eventId: string; stageId: string }) {
  const state = (await loadEventState(w.eventId))!;
  expect(state.boardStage?.id, "STAGING: the round on the board is this one").toBe(w.stageId);
  expect([...state.outOn(w.stageId)].length, "STAGING: one player is marked out").toBe(1);
  const lists = cardsReturned(
    state.confirmed.map((p) => ({ id: p.id, name: p.name })),
    (state.scoreRows?.cards ?? []).filter((c) => c.stageId === w.stageId),
    state.outOn(w.stageId),
  );
  return {
    home: `${state.boardProgress.certified} of ${state.boardProgress.total} cards returned`,
    scoreEntry: cardsReturnedLine(lists),
    notReturned: lists.notReturned.map((p) => p.name),
  };
}

describe("a week of twelve, one marked out", () => {
  it("RED UNTIL CURED: marked out with 5 holes in: Home and Score entry both say “11 of 12 cards returned”, and Score entry lists him", async () => {
    const w = await aWeekOfTwelve(FIVE_HOLES);
    const said = await bothCounts(w);
    expect(said.home, "STAGING: Home counts the one who played anyway").toBe("11 of 12 cards returned");
    expect(said.scoreEntry, "Score entry said every card was in while Home, and the close, wait for his").toBe(said.home);
    expect(said.notReturned).toEqual([OUT_NAME]);
  }, 120_000);

  it("CONTROL (green today): marked out with 5 holes in: closing the week asks, naming him", async () => {
    const w = await aWeekOfTwelve(FIVE_HOLES);
    const asked = await setRoundClosed(w.stageId, true);
    expect(asked.ok).toBe(false);
    expect(asked.error ?? "", "his five holes are closed over, and he is not named").toContain(OUT_NAME);
  }, 120_000);

  it("CONTROL (green today): marked out with no holes: both say “11 of 11 cards returned”, nobody is listed, and the close names nobody", async () => {
    const w = await aWeekOfTwelve(null);
    const said = await bothCounts(w);
    expect([said.home, said.scoreEntry]).toEqual(["11 of 11 cards returned", "11 of 11 cards returned"]);
    expect(said.notReturned).toEqual([]);
    const closed = await setRoundClosed(w.stageId, true);
    expect(closed.error ?? "", "a player owed no card was named").not.toContain(OUT_NAME);
  }, 120_000);
});

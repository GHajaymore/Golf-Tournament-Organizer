import "dotenv/config";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { card, dropTag, eventAt, HELD_FILE, HELD_PLAYOFF, leagueAt, playerAt, roundAt } from "./held-for-later-fixture";

/**
 * A HELD DOOR OPENS FOR ONE REQUEST OF A BROWSER TEST AND FOR NOTHING ELSE (29 Dec 2026, `held-doors`): the server was started with
 * `E2E_FORCE_ERROR_KEY` AND the request carries the same value in `x-e2e-open-held-doors` AND it is not on Vercel. Either half alone, another
 * value, or a deployment: shut. Asked at both kinds of door, a file of scores and a league's size.
 *
 *   npx vitest run --config vitest.audit.config.ts a-held-door-and-the-test-key
 */
const prisma = new PrismaClient();
const TAG = "zz-held-key";
const KEY = "zz-test-key";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin", guest: null };
const request = vi.hoisted(() => ({ sent: {} as Record<string, string> }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(request.sent), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { importScores } = await import("@/app/actions/tournament");
const { setLeagueSettings } = await import("@/app/actions/league");

let medal = { eventId: "", stageId: "", playerId: "" };
let league = "";
beforeAll(async () => {
  await dropTag(prisma, TAG);
  const eventId = await eventAt(prisma, TAG, "medal");
  medal = { eventId, stageId: await roundAt(prisma, eventId, 0, "Stroke Play Round", "Stroke Play"), playerId: await playerAt(prisma, TAG, eventId, "ann") };
  league = (await leagueAt(prisma, TAG, "league", ["Alder", "Birch"], 2)).eventId;
});
beforeEach(async () => {
  request.sent = {};
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("E2E_FORCE_ERROR_KEY", "");
  await prisma.scorecard.deleteMany({ where: { eventId: medal.eventId } });
  await prisma.event.update({ where: { id: league }, data: { leaguePlayoffClubs: 0 } });
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  try {
    await dropTag(prisma, TAG);
  } finally {
    await prisma.$disconnect();
  }
});

/** A file of one card, and a league given a final, on one request; and what is stored after. */
const bothPresses = async () => {
  session.eventId = medal.eventId;
  const file = await importScores(medal.stageId, "strokes", [{ playerId: medal.playerId, strokes: card(4) }]);
  session.eventId = league;
  const size = await setLeagueSettings({ playoffs: 2 });
  return {
    file, size,
    cards: await prisma.scorecard.count({ where: { eventId: medal.eventId } }),
    stored: (await prisma.event.findUniqueOrThrow({ where: { id: league }, select: { leaguePlayoffClubs: true } })).leaguePlayoffClubs,
  };
};
const SHUT = { file: { ok: false, written: 0, error: HELD_FILE }, size: { ok: false, error: HELD_PLAYOFF }, cards: 0, stored: 0 };

describe("a request to a held door", () => {
  it.each([
    ["the server has no key, and the request says nothing", {}, {}],
    ["the server has no key, and the request carries one", {}, { "x-e2e-open-held-doors": KEY }],
    ["the server has no key, and the request carries an empty one", {}, { "x-e2e-open-held-doors": "" }],
    ["the server has the key, and the request says nothing", { E2E_FORCE_ERROR_KEY: KEY }, {}],
    ["the server has the key, and the request carries another", { E2E_FORCE_ERROR_KEY: KEY }, { "x-e2e-open-held-doors": `${KEY}-2` }],
    ["the server has the key, and the request carries it in the error screen's header", { E2E_FORCE_ERROR_KEY: KEY }, { "x-e2e-force-error": KEY }],
    ["on Vercel, with the key on both", { E2E_FORCE_ERROR_KEY: KEY, VERCEL: "1" }, { "x-e2e-open-held-doors": KEY }],
  ])("%s: shut", async (_, env, sent) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    request.sent = sent as Record<string, string>;
    expect(await bothPresses()).toMatchObject(SHUT);
  });

  it("CONTROL: the server has the key and the request carries it: both are open", async () => {
    vi.stubEnv("E2E_FORCE_ERROR_KEY", KEY);
    request.sent = { "x-e2e-open-held-doors": KEY };
    expect(await bothPresses()).toMatchObject({ file: { ok: true, written: 1 }, size: { ok: true }, cards: 1, stored: 2 });
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PHOTOGRAPHED CARD STOPS AT "ENTERED" (Ajay's August ask: a handwritten or
 * photographed card becomes the app's card, and the players then approve it).
 *
 * The reader PROPOSES. It writes no scorecard, so nothing a model misread can
 * be a result; the scores then go through the ordinary entry path
 * (`saveScorecard`) and land at `entered`, from which the players certify
 * (Rule 3.3b) and the committee approves. Walked on real rows, as the
 * secretary does: photograph a fourball's card, read it, check the boxes, save.
 *
 * The model API is never called: `fetch` answers like it, with a reply worked
 * by hand below. The rows are a `zz-` event, removed in `afterAll`.
 *
 *   npx vitest run --config vitest.audit.config.ts a-photographed-card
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
  headers: async () => new Map<string, string>(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
// The month's AI budget is the owner's, shared, and not this test's to spend or to read: a spent budget stops every call
// (that is held in the-ai-budget-stops-the-call), so it is stood aside here, and nothing is recorded against it.
vi.mock("@/lib/services/ai-spend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/ai-spend")>()),
  aiBudgetStop: async () => null,
  recordAiSpend: async () => {},
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { readGroupCardPhoto, readScorecardPhoto } from "@/app/actions/card-photo";
import { saveScorecard } from "@/app/actions/tournament";

const prisma = new PrismaClient();
const TAG = `zz-photo-card-${process.pid}`;
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
// Hand-written totals: Bea's card is par on every hole = 71 (the sum of PARS); Cy's is one over par on each of the first nine.
const BEA = [...PARS];
const CY = PARS.map((p, i) => (i < 9 ? p + 1 : p));
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////";

let eventId = "";
let stageId = "";
let beaId = "";
let cyId = "";
let sent = 0;
const realFetch = globalThis.fetch;
const before = { key: process.env.ANTHROPIC_API_KEY };

const cards = () => prisma.scorecard.count({ where: { eventId } });

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  process.env.ANTHROPIC_API_KEY = `${TAG}-not-a-key`;
  // What the model would say about a photographed fourball's card: one row per player, as written.
  const reply = JSON.stringify([
    { name: `${TAG} Bea`, strokes: BEA },
    { name: `${TAG} Cy`, strokes: CY },
  ]);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    let host = "";
    try {
      host = new URL(String(input)).hostname;
    } catch {
      host = "";
    }
    if (host === "api.anthropic.com") {
      sent += 1;
      return new Response(JSON.stringify({ content: [{ type: "text", text: reply }], usage: { input_tokens: 1, output_tokens: 1 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  // A club whose plan carries card reading (the exception a club is given by hand), so the gate is passed for real.
  const org = await prisma.organization.create({
    data: {
      name: `${TAG} club`,
      kind: "club",
      subscription: { create: { plan: "free", status: "active", provider: "stripe", featureOverrides: '{"cardScan":true}' } },
    },
  });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      status: "live",
      shape: "series",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-tok`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  stageId = (
    await prisma.stage.create({
      data: { eventId, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross", position: 0 },
    })
  ).id;
  beaId = (await prisma.player.create({ data: { eventId, name: `${TAG} Bea`, email: at("bea"), seed: 1, status: "confirmed" } })).id;
  cyId = (await prisma.player.create({ data: { eventId, name: `${TAG} Cy`, email: at("cy"), seed: 2, status: "confirmed" } })).id;
  const organizer = await prisma.user.create({ data: { email: at("organizer"), name: "Oona", password: "x", emailVerifiedAt: new Date() } });
  await prisma.account.create({ data: { eventId, email: at("organizer"), name: "Oona", role: "admin" } });
  jar.clear();
  await createSession(organizer.id);
  await setActiveEvent(eventId);
}, 60_000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  if (before.key === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = before.key;
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("reading a photographed card", () => {
  it("proposes a card per player and writes none", async () => {
    expect(await cards(), "CONTROL: the round starts with no cards").toBe(0);
    const out = await readGroupCardPhoto(stageId, [beaId, cyId], PHOTO);
    expect(sent, "CONTROL: the reader was asked (the gate and the key were passed)").toBe(1);
    expect(out.ok, out.error).toBe(true);
    expect(out.reading?.rows.map((r) => r.playerId).sort()).toEqual([beaId, cyId].sort());
    expect(out.reading?.rows.find((r) => r.playerId === cyId)?.reading.strokes).toEqual(CY);
    expect(await cards(), "reading a photograph wrote a scorecard").toBe(0);
  });

  it("the one-player reader writes none either", async () => {
    const out = await readScorecardPhoto(stageId, beaId, PHOTO);
    expect(out.ok, out.error).toBe(true);
    expect(await cards(), "reading a photograph wrote a scorecard").toBe(0);
  });
});

describe("the proposal goes through ordinary entry", () => {
  it("lands at entered, certified by nobody, approved by nobody", async () => {
    const out = await readGroupCardPhoto(stageId, [beaId, cyId], PHOTO);
    for (const row of out.reading?.rows ?? []) {
      const saved = await saveScorecard(stageId, row.playerId, row.reading.strokes);
      expect(saved.ok).toBe(true);
    }
    const rows = await prisma.scorecard.findMany({ where: { eventId } });
    expect(rows).toHaveLength(2);
    for (const c of rows) {
      expect(c.status, "a photographed card skipped the players' certification").toBe("entered");
      expect(c.certifiedAt, "certified before the player said so").toBeNull();
      expect(c.approvedAt, "approved before the committee said so").toBeNull();
    }
    // The saved scores are the proposed ones: one absolute row, Bea's par round is 18 holes summing to 71.
    const bea = rows.find((c) => c.playerId === beaId)!;
    expect((JSON.parse(bea.strokes) as number[]).reduce((a, b) => a + b, 0)).toBe(71);
  });
});

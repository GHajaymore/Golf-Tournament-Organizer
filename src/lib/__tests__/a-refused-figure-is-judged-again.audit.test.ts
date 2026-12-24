import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";

/**
 * A REFUSAL IS NEVER A FORCE, AND A LOST ANSWER IS NEVER SENT OVER A NEWER FIGURE, AT THE DOORS OF THE BOXES THAT SAVE WHEN LEFT
 * (D19-UNTOUCHED-BOX; Fable's second read of the Golf Product Lead's ruling, 22 Dec 2026, section 4, rows N6 and N1c; the
 * Principal Engineer's design, sections 0 and 3). Hard cases written before the build, by the Test Engineer, not the builder.
 * Real rows. Piece A of the design: a prize's amount (`updatePrize`) and a casual round's handicap (`updateSignup`).
 *
 * N6, followed over every press (PACE 17): the secretary typed 25 having seen 20 while another phone had stored 40, and was refused
 * naming 40. A THIRD screen then stores 45. The secretary presses again, having been shown 40 by the refusal: refused again, naming
 * 45, and the club keeps 45. Presses again having seen 45: saved. The door is stateless (design, 0.2): it remembers no refusal, so
 * no press is ever let through because one before it was refused. A door that let the second press go "because it was refused
 * once" puts 25 over a 45 nobody showed the secretary: a prize that pays the wrong amount, a handicap that gives the wrong strokes.
 *
 * N1c: 30 typed having seen 20, the answer lost; another phone stores 40; the screen sends the 30 again with the 20 it was typed
 * over. Refused naming 40, never 30 over 40. The same whether the 30 had reached the club before the 40 or not: either way the
 * club holds a figure the secretary never saw.
 *
 * The words are the ruling's per-box sentence (design 2.1, `typedOverUnseen`): "Changed to $40 on another screen. You typed $25:
 * type it again to replace it." RED on main, every row, at its first refusal: main reads no `saw` and stores every press.
 *
 *   npx vitest run --config vitest.audit.config.ts a-refused-figure-is-judged-again
 */

const prisma = new PrismaClient();
const MARK = "zz-judged-again-audit";
const RUN = `${process.pid}`;
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { updatePrize, updateSignup } = await import("@/app/actions/tournament");

const ids = { org: "", event: "", prize: "", player: "" };

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await prisma.user.create({ data: { email, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  ids.org = (await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  ids.event = (
    await prisma.event.create({
      data: {
        organizationId: ids.org, name: `${MARK} Winter Medal`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${RUN}`,
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId: ids.event, email, name: `${MARK} secretary`, role: "admin" } });
  await prisma.stage.create({ data: { eventId: ids.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  ids.prize = (await prisma.prize.create({ data: { eventId: ids.event, category: "Runner-up", amount: 20 } })).id;
  ids.player = (
    await prisma.player.create({
      data: { eventId: ids.event, name: `${MARK} Perpetua Hollinrake`, email: `${MARK}-perpetua-${RUN}@example.invalid`, handicap: 20, seed: 1, status: "confirmed" },
    })
  ).id;
  session = { eventId: ids.event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

beforeEach(async () => {
  // As the club holds it when the secretary's screen was drawn.
  await prisma.prize.update({ where: { id: ids.prize }, data: { amount: 20 } });
  await prisma.player.update({ where: { id: ids.player }, data: { handicap: 20 } });
});

/** Another phone (or a third screen) stores this figure. */
const anotherPhoneStoresAmount = (amount: number) => prisma.prize.update({ where: { id: ids.prize }, data: { amount } });
const anotherPhoneStoresHandicap = (handicap: number) => prisma.player.update({ where: { id: ids.player }, data: { handicap } });
const amountHeld = async () => (await prisma.prize.findUniqueOrThrow({ where: { id: ids.prize }, select: { amount: true } })).amount;
const handicapHeld = async () => (await prisma.player.findUniqueOrThrow({ where: { id: ids.player }, select: { handicap: true } })).handicap;

/** The press of the Runner-up box: this amount, typed by a person who saw that one. */
const amountPress = (amount: number, seen: number) => updatePrize(ids.prize, saw({ amount }, { amount: seen }));
/** The press of the player's handicap box on a casual round. */
const handicapPress = (handicap: number, seen: number) => updateSignup(ids.player, saw({ handicap }, { handicap: seen }));

const dollars = (n: number) => `\\$${n}(\\.00)?`;
const amountTypedOver = (now: number, typed: number) =>
  new RegExp(`^Changed to ${dollars(now)} on another screen\\. You typed ${dollars(typed)}: type it again to replace it\\.$`);
const index = (n: number) => `${n}(\\.0)?`;
const handicapTypedOver = (now: number, typed: number) =>
  new RegExp(`^Changed to ${index(now)} on another screen\\. You typed ${index(typed)}: type it again to replace it\\.$`);

describe("N6 a refused press is never a force: the next is judged against the figure the refusal named", () => {
  it("N6 prize: 25 over an unseen 40 refused; a third screen stores 45; 25 again, having seen 40, refused naming 45; again having seen 45, saved", async () => {
    await anotherPhoneStoresAmount(40);
    const first = await amountPress(25, 20);
    expect(await amountHeld(), "25, typed over the 20 the secretary saw, was stored over the 40 they never saw, without a word").toBe(40);
    expect(first.ok).toBe(false);
    expect(first.error ?? "", "the refusal does not name the 40 now held, in the ruling's words").toMatch(amountTypedOver(40, 25));

    await anotherPhoneStoresAmount(45);
    const second = await amountPress(25, 40);
    expect(await amountHeld(), "the press after a refusal went through as a force, over a 45 nobody showed the secretary").toBe(45);
    expect(second.ok, "the press after a refusal was answered as if it had saved").toBe(false);
    expect(second.error ?? "", "the second refusal does not name the 45 now held").toMatch(amountTypedOver(45, 25));

    const third = await amountPress(25, 45);
    expect(third.ok, `typed over the 45 the refusal named, it was refused: ${third.error ?? ""}`).toBe(true);
    expect(await amountHeld()).toBe(25);
  });

  it("N6 casual handicap: 16 over an unseen 18 refused; a third screen stores 19; 16 again, having seen 18, refused naming 19; again having seen 19, saved", async () => {
    await anotherPhoneStoresHandicap(18);
    const first = await handicapPress(16, 20);
    expect(await handicapHeld(), "16, typed over the 20 the secretary saw, was stored over the 18 they never saw, without a word").toBe(18);
    expect(first.ok).toBe(false);
    expect(first.error ?? "", "the refusal does not name the 18 now held, in the ruling's words").toMatch(handicapTypedOver(18, 16));

    await anotherPhoneStoresHandicap(19);
    const second = await handicapPress(16, 18);
    expect(await handicapHeld(), "the press after a refusal went through as a force, over a 19 nobody showed the secretary").toBe(19);
    expect(second.ok, "the press after a refusal was answered as if it had saved").toBe(false);
    expect(second.error ?? "", "the second refusal does not name the 19 now held").toMatch(handicapTypedOver(19, 16));

    const third = await handicapPress(16, 19);
    expect(third.ok, `typed over the 19 the refusal named, it was refused: ${third.error ?? ""}`).toBe(true);
    expect(await handicapHeld()).toBe(16);
  });
});

describe("N1c a lost answer sent again over another's newer figure is refused naming it, never stored", () => {
  for (const [variant, reached] of [
    ["the first press had reached the club before the other phone's figure", true],
    ["the first press never reached the club", false],
  ] as const) {
    it(`N1c prize (${variant}): 30 typed having seen 20, then another phone's 40; the 30 sent again with the 20 seen is refused naming 40`, async () => {
      if (reached) {
        const lost = await amountPress(30, 20);
        expect(lost.ok, `STAGING: the first press was refused, so no answer was lost: ${lost.error ?? ""}`).toBe(true);
        expect(await amountHeld()).toBe(30);
      }
      await anotherPhoneStoresAmount(40);
      const again = await amountPress(30, 20);
      expect(await amountHeld(), "the lost 30, sent again, was stored over the 40 another phone saved after it").toBe(40);
      expect(again.ok, "the resend was answered as if it had saved").toBe(false);
      expect(again.error ?? "", "the refusal does not name the 40 now held, in the ruling's words").toMatch(amountTypedOver(40, 30));
    });

    it(`N1c casual handicap (${variant}): 16 typed having seen 20, then another phone's 18; the 16 sent again with the 20 seen is refused naming 18`, async () => {
      if (reached) {
        const lost = await handicapPress(16, 20);
        expect(lost.ok, `STAGING: the first press was refused, so no answer was lost: ${lost.error ?? ""}`).toBe(true);
        expect(await handicapHeld()).toBe(16);
      }
      await anotherPhoneStoresHandicap(18);
      const again = await handicapPress(16, 20);
      expect(await handicapHeld(), "the lost 16, sent again, was stored over the 18 another phone saved after it").toBe(18);
      expect(again.ok, "the resend was answered as if it had saved").toBe(false);
      expect(again.error ?? "", "the refusal does not name the 18 now held, in the ruling's words").toMatch(handicapTypedOver(18, 16));
    });
  }
});

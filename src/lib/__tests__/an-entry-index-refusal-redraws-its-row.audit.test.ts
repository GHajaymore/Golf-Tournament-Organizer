import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { indexChangedMeanwhile } from "@/lib/domain/seen-figure";

/**
 * AFTER EACH OF `setPlayerIndex`'S TWO REFUSALS THE ENTRIES ROW IS DRAWN AGAIN FROM WHAT THE CLUB HOLDS, OR THE ANSWER CARRIES IT
 * (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling "Two more, 23 Dec", section 2, row U5h). Hard cases written by the Test Engineer,
 * not the builder. Real rows.
 *
 * Today the row's kind control is drawn from the row as first loaded, so after "changed to 12.4 (9)" it still shows 18h: two answers
 * on one row, a nine-hole 12.4 shown as an eighteen-hole one (a handicap wrong by half), and the next press, sent with the old figure
 * and kind as seen, refused again for ever until a reload. Neither refusal asks for a redraw and neither hands back what is held.
 *
 *   U5h-1  The figure or kind seen is not what the club holds (lines 221-223 on 0fea44f2b): refused in its `meanwhile` sentence, word
 *          for word, and the row's page revalidated or `changed` holding the figure and the kind held.
 *   U5h-2  Another organizer's save lands between the club's read of the entry and its write (lines 267-268): refused, and the same.
 *
 * THE OTHER ORGANIZER'S SAVE LANDS BETWEEN THE READ AND THE WRITE (`landsFreely`, `lands-in-between.ts`): a hook on the app's own
 * client runs it just after the door's first read of the entry has answered, asking for the row WITHOUT waiting (`FOR UPDATE SKIP
 * LOCKED`). A door that already holds the entry is answered "held off", and was then right to store the press.
 *
 * Expected on 0fea44f2b (NOT RUN here; the desktop runs no tests): both red on the redraw.
 *
 *   npx vitest run --config vitest.audit.config.ts an-entry-index-refusal-redraws
 */

const gap = vi.hoisted(() => ({
  id: "",
  at: null as null | ((phase: "before" | "after", operation: string) => (() => Promise<unknown>) | null),
}));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const names = (args: unknown) => gap.id !== "" && JSON.stringify((args as { where?: unknown } | undefined)?.where ?? {}).includes(gap.id);
  return {
    prisma: new Client().$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            const watched = gap.at !== null && model === "Player" && names(args);
            const before = watched ? gap.at!("before", operation) : null;
            if (before) await landsFreely(before);
            const answered = await query(args);
            const after = watched && gap.at ? gap.at("after", operation) : null;
            if (after) await landsFreely(after);
            return answered;
          },
        },
      },
    }),
  };
});
let session: Record<string, string> | null = null;
/** Every redraw the door asks for. */
const redraws = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({
  revalidatePath: (path: string) => void redraws.paths.push(path),
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setPlayerIndex } = await import("@/app/actions/player-index");

const plain = new PrismaClient();
const MARK = "zz-entry-redraw-audit";
const RUN = `${process.pid}`;
const NAME = `${MARK} Wenna Polkinghorne`;
const ids = { org: "", event: "", player: "" };

async function scrub() {
  await plain.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await plain.user.create({ data: { email, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  ids.org = (
    await plain.organization.create({ data: { name: `${MARK} club`, kind: "club", handicapPolicy: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })
  ).id;
  ids.event = (
    await plain.event.create({
      data: {
        organizationId: ids.org, name: `${MARK} Autumn Open`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${RUN}`, teePolicy: "own",
      },
    })
  ).id;
  await plain.account.create({ data: { eventId: ids.event, email, name: `${MARK} secretary`, role: "admin" } });
  await plain.stage.create({ data: { eventId: ids.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  ids.player = (
    await plain.player.create({
      data: { eventId: ids.event, name: NAME, email: `${MARK}-wenna-${RUN}@example.invalid`, handicap: 12.4, handicapType: "18", handicapSource: "manual", seed: 1, status: "confirmed" },
    })
  ).id;
  session = { eventId: ids.event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await plain.$disconnect();
  }
});

beforeEach(async () => {
  gap.id = "";
  gap.at = null;
  redraws.paths.length = 0;
  // As the club holds it before anybody else's change: what this secretary's row was drawn with.
  await plain.player.update({ where: { id: ids.player }, data: { handicap: 12.4, handicapType: "18", handicapSource: "manual" } });
});

const index = () => plain.player.findUniqueOrThrow({ where: { id: ids.player }, select: { handicap: true, handicapType: true } });
/** 9.8 typed on the row that shows 18h 12.4: the press the row makes (the figure, the kind shown, and both as seen). */
const nineEightOverTheRowAsDrawn = () =>
  setPlayerIndex(ids.player, { index: 9.8, kind: "18", expectedFrom: 12.4, expectedKind: "18", alsoMember: false, reason: "" });
/** The row is drawn again, or the answer hands it the figure and the kind the club holds: one of the two, or the row shows two answers. */
function theRowIsToldWhatIsHeld(said: object, held: { handicap: number; handicapType: string }) {
  const changed = (said as { changed?: Record<string, unknown> }).changed;
  const handedBack = !!changed && Number(changed.handicap) === held.handicap && String(changed.handicapType) === held.handicapType;
  expect(
    { redrawn: redraws.paths.length > 0, handedBack },
    `the refusal neither redrew the row's page nor handed back the ${held.handicapType}-hole ${held.handicap} held, so the row goes on showing the kind first drawn (answer: ${JSON.stringify(said)})`,
  ).not.toEqual({ redrawn: false, handedBack: false });
}

describe("each of the two refusals of an entry's index redraws the row, or says what is held (Two more, 2; U5h)", () => {
  it("U5h-1 another organizer made it a nine-hole 12.4; 9.8 typed on the row showing 18h 12.4: refused in the meanwhile sentence, word for word, and the row is told the nine-hole 12.4", async () => {
    await plain.player.update({ where: { id: ids.player }, data: { handicapType: "9" } });
    const said = await nineEightOverTheRowAsDrawn();
    expect(await index(), "9.8 was stored over the nine-hole 12.4 nobody showed the secretary").toEqual({ handicap: 12.4, handicapType: "9" });
    expect(said.ok, "CONTROL: the press was not refused, so its redraw proves nothing").toBe(false);
    // Golf, Two more, 2: `setPlayerIndex` keeps its `meanwhile` sentence word for word; it says the kind as `12.4 (9)`.
    expect(said.error, "the refusal is not the door's meanwhile sentence").toBe(indexChangedMeanwhile(NAME, "12.4 (9)"));
    expect(said.error ?? "", "a sentence says the control's abbreviation").not.toMatch(/\b(9|18)h\b/);
    theRowIsToldWhatIsHeld(said, { handicap: 12.4, handicapType: "9" });
  });

  it("U5h-2 9.8 typed on the row showing 18h 12.4; another organizer's nine-hole 12.4 lands between the club's read of the entry and its write: refused, and the row is told the nine-hole 12.4", async () => {
    // Asserted, not annotated: `landed` is set inside the gap's closure, so a literal start would narrow it to "not staged" below.
    let landed = "not staged" as "in between" | "held off" | "not staged";
    gap.id = ids.player;
    gap.at = (phase, operation) => {
      if (landed !== "not staged" || phase !== "after" || !["findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow"].includes(operation)) return null;
      return async () => {
        const took = await plain.$transaction(async (tx) => {
          const free = await tx.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM "Player" WHERE id = $1 FOR UPDATE SKIP LOCKED`, ids.player);
          if (free.length === 0) return false;
          await tx.player.update({ where: { id: ids.player }, data: { handicapType: "9" } });
          return true;
        });
        landed = took ? "in between" : "held off";
      };
    };
    const said = await nineEightOverTheRowAsDrawn();
    expect(landed, "STAGING: the door never read the entry, so the other organizer's save never landed and this proves nothing").not.toBe("not staged");
    if (landed === "held off") {
      // The door held the entry from its read to its write: the other organizer's save is stored after the press, as it would be.
      expect(said.ok, `the press held the entry and saw 18h 12.4, so it was right to be stored, and was refused: ${said.error ?? ""}`).toBe(true);
      return;
    }
    expect(await index(), "9.8 was written over the nine-hole 12.4 another organizer saved between the club's read and its write").toEqual({ handicap: 12.4, handicapType: "9" });
    expect(said.ok, "the press was answered yes, though a kind it never saw was held when it wrote").toBe(false);
    expect(said.error ?? "", "the refusal is not one of the door's two index sentences").toMatch(/^.+'s index was changed (to .+ )?meanwhile\. Look again before saving\.$/);
    theRowIsToldWhatIsHeld(said, { handicap: 12.4, handicapType: "9" });
  });
});

/*
 * THE SAME FIGURE SENT AGAIN (rule 4). The planted fault FX12 (24 Dec) was not caught: no row sent an entry's own index twice.
 */
describe("an entry's index stored and its answer lost, sent again from the row as drawn, is Saved (rule 4)", () => {
  it("U5h-3 9.8 stored, the answer lost; the row still shows 18h 12.4 and sends the 9.8 again: Saved, 9.8 kept, never refused as somebody else's change", async () => {
    const first = await nineEightOverTheRowAsDrawn();
    expect(first.ok, `STAGING: the first press was not stored, so there is nothing to send again: ${first.error ?? ""}`).toBe(true);
    expect(await index()).toEqual({ handicap: 9.8, handicapType: "18" });
    const again = await nineEightOverTheRowAsDrawn();
    expect(again.ok, `the secretary's own 9.8, sent again, was refused as a change made meanwhile: ${again.error ?? ""}`).toBe(true);
    expect(await index()).toEqual({ handicap: 9.8, handicapType: "18" });
  });

  it("U5h-4 CONTROL 9.8 stored, the answer lost, and another organizer's 10.1 since: the 9.8 sent again is refused, and the 10.1 kept", async () => {
    expect((await nineEightOverTheRowAsDrawn()).ok, "STAGING: the first press was not stored").toBe(true);
    await plain.player.update({ where: { id: ids.player }, data: { handicap: 10.1 } });
    const again = await nineEightOverTheRowAsDrawn();
    expect(await index(), "the 9.8 sent again was stored over another organizer's 10.1").toEqual({ handicap: 10.1, handicapType: "18" });
    expect(again.ok).toBe(false);
    theRowIsToldWhatIsHeld(again, { handicap: 10.1, handicapType: "18" });
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { HoleResult } from "@/lib/domain";
import { matchIsSettledAtClub, recoveredMatchCard } from "@/lib/domain/pending-card";

/**
 * A MATCH CARD KEPT ON THE SECRETARY'S PHONE GOES BY ITSELF ONLY INTO A MATCH STILL BEING PLAYED (QA gates #1554).
 *
 * Score entry keeps every tap of a match on the phone first. When the page is opened again and the phone still holds
 * a card, holes the club does not have are SENT BY THEMSELVES, with nobody pressing anything. `saveMatchHoles` puts
 * every match it writes back to "pending", wipes its signatures and, outside a cup, clears a concession — so a kept
 * card sent into a match somebody has since settled undoes what they did. The first fix held confirmed and conceded
 * results and let a DISPUTED one through: the dispute vanished.
 *
 * Asserted here against real rows, each state reached through the action a person presses (`forfeitMatch`,
 * `confirmMatches`, `disputeMatch`, `reopenMatch`), and the row read back the way Score entry reads it
 * (`effectiveScoreStatus` under the tournament's own approval setting, `forfeitedBy`, the stored holes):
 *
 *   - open and in play: the kept holes are sent and land (CONTROL);
 *   - conceded, signed off, auto-confirmed after 24 hours, disputed, finished: nothing is sent, and the row is as the
 *     person who settled it left it;
 *   - concede then undo it, and confirm then Reopen: the match is in play again and the kept holes go.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-kept-match-card-goes-only-into-a-match-in-play.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-kept-match-in-play";

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveMatchHoles, confirmMatches, disputeMatch, forfeitMatch, reopenMatch } = await import("@/app/actions/tournament");
const { effectiveScoreStatus, settingsOf } = await import("@/lib/services/tournament");
const { allowsAutoConfirm } = await import("@/lib/tournament-settings");

const ids = { event: "", match: "", a: "", b: "" };
/** Read from the round the fixture made, never assumed. */
let roundHoles = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const blank = (): HoleResult[] => new Array<HoleResult>(roundHoles).fill(null);
/** `blank()` with the first holes set, in order. */
const card = (...first: HoleResult[]): HoleResult[] => first.concat(blank()).slice(0, roundHoles);

const row = () => prisma.match.findUniqueOrThrow({ where: { id: ids.match } });

/** The club's card as another device left it: written as the row, before the settling press. */
const clubHas = async (holes: HoleResult[], extra: { scoredAt?: Date } = {}) => {
  await prisma.match.update({ where: { id: ids.match }, data: { holes: JSON.stringify(holes), scoredAt: extra.scoredAt ?? new Date() } });
};

/**
 * THE SECRETARY OPENS SCORE ENTRY AGAIN with `kept` still on the phone: the match drawn as the page draws it, its
 * fate decided as `ScoreEntryClient` decides it, and — only on "send" — the card sent as the queue sends it, started
 * from the card just drawn.
 */
async function reopenWithKept(kept: HoleResult[]) {
  const m = await row();
  const event = await prisma.event.findUniqueOrThrow({ where: { id: ids.event } });
  const drawn = JSON.parse(m.holes) as HoleResult[];
  const status = effectiveScoreStatus(m, allowsAutoConfirm(settingsOf(event)));
  const settled = matchIsSettledAtClub(status, m.forfeitedBy ?? "", drawn, roundHoles);
  const fate = recoveredMatchCard(kept, drawn, roundHoles, settled);
  if (fate !== "send") return { fate, status, sent: null };
  return { fate, status, sent: await saveMatchHoles(ids.match, kept, [drawn]) };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} matchplay`,
      status: "live",
      format: "match",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = event.id;
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight`, position: 0 } });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 9 },
  });
  roundHoles = stage.holes;
  const [a, b] = await Promise.all(
    ["Ottilie", "Perrin"].map((who, i) =>
      prisma.player.create({
        data: { eventId: event.id, groupId: group.id, name: `${TAG} ${who}`, email: `${TAG}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 },
      }),
    ),
  );
  ids.a = a.id;
  ids.b = b.id;
  ids.match = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: a.id, playerBId: b.id, holes: JSON.stringify(blank()) },
    })
  ).id;
}, 120_000);

beforeEach(async () => {
  await prisma.event.update({ where: { id: ids.event }, data: { scoreApproval: "staff" } });
  await prisma.match.update({
    where: { id: ids.match },
    data: { holes: JSON.stringify(blank()), forfeitedBy: "", scoredAt: null, scoreStatus: "pending", confirmedById: null, confirmedBy: "", attestedBy: "[]" },
  });
  session = { eventId: ids.event, email: `${TAG}-sec@example.invalid`, viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: "", accountId: "" };
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("CONTROL: a match still being played takes the holes the phone kept", () => {
  it("open — nothing in yet: the kept hole is sent and lands", async () => {
    const got = await reopenWithKept(card("A"));
    expect(got.fate).toBe("send");
    expect(got.sent).toEqual({ ok: true });
    expect(JSON.parse((await row()).holes)).toEqual(card("A"));
  });

  it("in play — two holes in, the match alive: the third the phone kept is sent and lands", async () => {
    await clubHas(card("A", "B"));
    const got = await reopenWithKept(card("A", "B", "H"));
    expect(got.fate).toBe("send");
    expect(got.sent).toEqual({ ok: true });
    expect(JSON.parse((await row()).holes)).toEqual(card("A", "B", "H"));
  });
});

describe("a match somebody has settled is not touched by a kept card", () => {
  it("CONCEDED, then reopened by the secretary: nothing is sent, the concession stands; undone, the hole goes", async () => {
    await clubHas(card("A"));
    // The committee, on its own device: Perrin concedes.
    expect(await forfeitMatch(ids.match, ids.b)).toEqual({ ok: true });

    const held = await reopenWithKept(card("A", "A"));
    expect(held.fate, "a kept card was sent over a concession").toBe("conflict");
    const after = await row();
    expect(after.forfeitedBy, "the concession was cleared with nobody pressing anything").toBe(ids.b);
    expect(JSON.parse(after.holes)).toEqual(card("A"));

    // The committee undoes the concession: the match is in play again, and the kept hole goes.
    expect(await forfeitMatch(ids.match, "")).toEqual({ ok: true });
    const sent = await reopenWithKept(card("A", "A"));
    expect(sent.fate).toBe("send");
    expect(sent.sent).toEqual({ ok: true });
    expect(JSON.parse((await row()).holes)).toEqual(card("A", "A"));
  });

  it("SIGNED OFF, then Reopened by the organizer: nothing is sent while confirmed; reopened, the hole goes", async () => {
    await clubHas(card("A", "B"));
    expect((await confirmMatches([ids.match])).confirmed).toBe(1);

    const held = await reopenWithKept(card("A", "B", "A"));
    expect(held.status).toBe("confirmed");
    expect(held.fate, "a kept card was sent over a sign-off").toBe("conflict");
    expect((await row()).scoreStatus, "the sign-off was undone").toBe("confirmed");

    expect(await reopenMatch(ids.match)).toEqual({ ok: true });
    const sent = await reopenWithKept(card("A", "B", "A"));
    expect(sent.fate).toBe("send");
    expect(sent.sent).toEqual({ ok: true });
    expect(JSON.parse((await row()).holes)).toEqual(card("A", "B", "A"));
  });

  it("DISPUTED: nothing is sent, and the dispute is still there for the committee (the gate's case)", async () => {
    await clubHas(card("A", "B"));
    expect(await disputeMatch(ids.match)).toEqual({ ok: true });

    const held = await reopenWithKept(card("A", "B", "A"));
    expect(held.status).toBe("disputed");
    expect(held.fate, "a kept card was sent over a dispute").toBe("conflict");
    const after = await row();
    expect(after.scoreStatus, "the dispute disappeared with nobody pressing anything").toBe("disputed");
    expect(JSON.parse(after.holes)).toEqual(card("A", "B"));
  });

  it("AUTO-CONFIRMED (players approve, scored over a day ago): nothing is sent", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { scoreApproval: "players" } });
    await clubHas(card("A", "B"), { scoredAt: new Date(Date.now() - 25 * 60 * 60 * 1000) });

    const held = await reopenWithKept(card("A", "B", "A"));
    expect(held.status, "CONTROL: the row reads as signed off after 24 hours").toBe("auto-confirmed");
    expect(held.fate).toBe("conflict");
    expect(JSON.parse((await row()).holes)).toEqual(card("A", "B"));
  });

  it("FINISHED, awaiting approval (won by a closeout): a hole tapped past the end is not sent", async () => {
    // Five holes won on a round of nine: over with four to play.
    const won = card("A", "A", "A", "A", "A");
    await clubHas(won);
    const held = await reopenWithKept(card("A", "A", "A", "A", "A", "B"));
    expect(held.status).toBe("pending");
    expect(held.fate).toBe("conflict");
    expect(JSON.parse((await row()).holes)).toEqual(won);
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";
import { MEMBER_NAME, memberClub, scrubMemberClub } from "./member-fixture-untouched-box";

/**
 * A PRESS IS JUDGED ON ALL OF WHAT IT DECIDES, AND ANSWERED WITH WHAT HAPPENED (D19-UNTOUCHED-BOX; the Principal Engineer's review
 * of the fix, 23 Dec 2026, items 5, 7, 8, 9 and 10; the Golf Product Lead's ruling of 22 Dec 2026). Hard cases written by the Test
 * Engineer, not the builder. Real rows.
 *
 *   U5   An entry's index is one fact WITH ITS KIND (design section 6; rule 5): a nine-hole 12.4 and an eighteen-hole 12.4 give
 *        different strokes. `updateSignup` judges the figure alone, so 9.8 typed having seen an eighteen-hole 12.4 is stored over a
 *        nine-hole 12.4 another organizer set, and the kind with it.
 *   U7   `setPlayerIndex` answers a resend Saved before it looks at "and on Members": a press asking for both, whose entry already
 *        holds the figure, is told Saved while Members does not hold it.
 *   U8   Every refusal redraws (design section 3: the door calls `refresh()`), so the other parts of the screen show what the club
 *        holds: entry terms, Edit member, an expense edit and the tee policy refuse without one.
 *   U9   A cleared prize amount refused over a figure never seen is said as a Clear (`clearedOverUnseen`), never "You typed $0.00".
 *   U10  An expense sent exactly as the club holds it (rule 4) writes nothing, so it writes no line on the record either.
 *
 * RED on c4ad069bb, every row, and the first failing line is the fault.
 *
 *   npx vitest run --config vitest.audit.config.ts a-seen-press-is-judged-whole
 */

const prisma = new PrismaClient();
const MARK = "zz-judged-whole-audit";
const MEMBER_MARK = "zz-judged-whole-member-audit";
const RUN = `${process.pid}`;
let session: Record<string, string> | null = null;
/** Every redraw the doors ask for. */
const redraws = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({
  revalidatePath: (path: string) => void redraws.paths.push(path),
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { saveEntryTerms, updateSignup, updatePrize } = await import("@/app/actions/tournament");
const { updateExpense } = await import("@/app/actions/expenses");
const { saveTournamentSettings } = await import("@/app/actions/settings");
const { setPlayerIndex } = await import("@/app/actions/player-index");
const { updateMember } = await import("@/app/actions/roster");
type Press = Parameters<typeof updateMember>[1];

const ids = { org: "", event: "", player: "", linked: "", member: "", expense: "", prize: "", p1: "", p2: "", p3: "" };
let eventSession: Record<string, string> = {};
let memberSession: Record<string, string> = {};
let rosterMember = "";

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await prisma.user.create({ data: { email, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  ids.org = (
    await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club", handicapPolicy: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })
  ).id;
  ids.event = (
    await prisma.event.create({
      data: {
        organizationId: ids.org, name: `${MARK} Autumn Open`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "2027-03-01", capacity: 40, shareToken: `${MARK}-${RUN}`, teePolicy: "own",
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId: ids.event, email, name: `${MARK} secretary`, role: "admin" } });
  await prisma.stage.create({ data: { eventId: ids.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  const player = (n: string, seed: number, extra: Record<string, unknown> = {}) =>
    prisma.player.create({
      data: { eventId: ids.event, name: `${MARK} ${n}`, email: `${MARK}-${n.split(" ")[0].toLowerCase()}-${RUN}@example.invalid`, handicap: 12.4, handicapType: "18", handicapSource: "manual", seed, status: "confirmed", ...extra },
    });
  ids.member = (
    await prisma.member.create({
      data: { organizationId: ids.org, name: `${MARK} Aldous Penhallow`, email: `${MARK}-aldous-member-${RUN}@example.invalid`, handicap: 12.4, handicapType: "18", handicapSource: "manual" },
    })
  ).id;
  ids.p1 = (await player("Isolde Trevanion", 1)).id;
  ids.p2 = (await player("Corin Fawdry", 2)).id;
  ids.p3 = (await player("Tamsin Oldroyd", 3)).id;
  ids.player = ids.p1;
  ids.linked = (await player("Aldous Penhallow", 4, { memberId: ids.member })).id;
  ids.expense = (await prisma.expense.create({ data: { eventId: ids.event, description: `${MARK} buggy hire`, amountCents: 6000, paidBy: ids.p1, category: "cart" } })).id;
  ids.prize = (await prisma.prize.create({ data: { eventId: ids.event, category: "Runner-up", amount: 20 } })).id;
  eventSession = { eventId: ids.event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" };

  const club = await memberClub(prisma, MEMBER_MARK);
  rosterMember = club.memberId;
  memberSession = club.session;
});

afterAll(async () => {
  try {
    await scrub();
    await scrubMemberClub(prisma, MEMBER_MARK);
  } finally {
    await prisma.$disconnect();
  }
});

const even = () => [ids.p1, ids.p2, ids.p3].map((playerId) => ({ playerId, weight: 1 }));

beforeEach(async () => {
  session = eventSession;
  redraws.paths.length = 0;
  // As the club holds it before anybody else's change: what this secretary's screen was drawn with.
  await prisma.event.update({ where: { id: ids.event }, data: { capacity: 40, regDeadline: "2027-03-01", regOpens: "", teePolicy: "own" } });
  await prisma.player.updateMany({ where: { eventId: ids.event }, data: { handicap: 12.4, handicapType: "18", handicapSource: "manual" } });
  await prisma.member.update({ where: { id: ids.member }, data: { handicap: 12.4, handicapType: "18", handicapSource: "manual" } });
  await prisma.member.update({ where: { id: rosterMember }, data: { handicap: 12.4, handicapSource: "manual" } });
  await prisma.expenseShare.deleteMany({ where: { expenseId: ids.expense } });
  await prisma.expense.update({
    where: { id: ids.expense },
    data: { description: `${MARK} buggy hire`, amountCents: 6000, paidBy: ids.p1, category: "cart", shares: { create: even().map((s) => ({ ...s, amountCents: null })) } },
  });
  await prisma.prize.update({ where: { id: ids.prize }, data: { amount: 20 } });
});

const index = (id: string) => prisma.player.findUniqueOrThrow({ where: { id }, select: { handicap: true, handicapType: true } });
const ON_ANOTHER_SCREEN = / on another screen\./;
const LOOK_AGAIN = /on another screen\. Look again before saving\./;

describe("an entry's index is one fact with its kind (review item 5)", () => {
  it("U5 9.8 typed having seen an eighteen-hole 12.4, while another organizer made it a nine-hole 12.4: refused, the nine-hole 12.4 kept", async () => {
    await prisma.player.update({ where: { id: ids.player }, data: { handicapType: "9" } });
    const said = await updateSignup(ids.player, saw({ handicap: 9.8, handicapType: "18" }, { handicap: 12.4, handicapType: "18" }));
    expect(await index(ids.player), "9.8, typed over an eighteen-hole 12.4, was stored over the nine-hole 12.4 another organizer set, without a word").toEqual({
      handicap: 12.4,
      handicapType: "9",
    });
    expect(said.ok).toBe(false);
    // The figure alone is the same 12.4, so the sentence must say what changed; the ruling has no words for a kind yet (listed for Golf).
    expect(said.error ?? "", "the refusal does not say the index was changed on another screen").toMatch(ON_ANOTHER_SCREEN);
  });
});

describe("a resend asking for Members as well is Saved only when Members holds it too (review item 7)", () => {
  it("U7 9.8 'and on Members' over the 12.4 seen; the entry alone was already given 9.8 elsewhere; Members still 12.4: never a plain Saved with Members left at 12.4", async () => {
    // Another organizer changed the entry alone (no "and on Members"); this secretary's screen still shows 12.4 on both.
    await prisma.player.update({ where: { id: ids.linked }, data: { handicap: 9.8 } });
    const said = await setPlayerIndex(ids.linked, {
      index: 9.8, kind: "18", expectedFrom: 12.4, expectedKind: "18", alsoMember: true, reason: "Committee adjustment after the club championship",
    });
    const member = await prisma.member.findUniqueOrThrow({ where: { id: ids.member }, select: { handicap: true } });
    expect(
      { saved: said.ok, membersHold: member.handicap },
      `answered Saved for "and on Members" while Members still holds 12.4 (answer: ${JSON.stringify(said)})`,
    ).not.toEqual({ saved: true, membersHold: 12.4 });
  });
});

describe("every refusal redraws, so the rest of the screen shows what the club holds (review item 8)", () => {
  const redrew = () => redraws.paths.length;

  it("U8a entry terms: 36 places typed over the 40 seen, the club holds 30: refused, and the screens are redrawn", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { capacity: 30 } });
    const said = await saveEntryTerms(saw({ regOpens: "", regDeadline: "2027-03-01", capacity: 36 }, { capacity: 40 }));
    expect(said.ok, "CONTROL: the press was not refused, so its redraw proves nothing").toBe(false);
    expect(redrew(), "a refused entry-terms press asked for no redraw").toBeGreaterThan(0);
  });

  it("U8b Edit member: 9.8 typed over the 12.4 seen, the club holds 10.1: refused, and the screens are redrawn", async () => {
    session = memberSession;
    await prisma.member.update({ where: { id: rosterMember }, data: { handicap: 10.1 } });
    const said = await updateMember(rosterMember, saw({ name: MEMBER_NAME(MEMBER_MARK), handicap: 9.8 } as Press, { handicap: 12.4 }));
    expect(said.ok, "CONTROL: the press was not refused, so its redraw proves nothing").toBe(false);
    expect(redrew(), "a refused Edit member press asked for no redraw").toBeGreaterThan(0);
  });

  it("U8c an expense: $70 typed over the $60 seen, the club holds $80: refused, and the screens are redrawn", async () => {
    await prisma.expense.update({ where: { id: ids.expense }, data: { amountCents: 8000 } });
    const said = await updateExpense(
      ids.expense,
      saw({ description: `${MARK} buggy hire`, amountCents: 7000, paidBy: ids.p1, shares: even(), category: "cart" }, { amountCents: 6000, paidBy: ids.p1, shares: even() }),
    );
    expect(said.ok, "CONTROL: the press was not refused, so its redraw proves nothing").toBe(false);
    expect(redrew(), "a refused expense press asked for no redraw").toBeGreaterThan(0);
  });

  it("U8d the tee policy: one set for everyone chosen over the policy seen, the club holds another organizer's: refused, and the screens are redrawn", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { teePolicy: "flight" } });
    const said = await saveTournamentSettings(saw({ teePolicy: "one" as const }, { teePolicy: "own" }));
    expect(said.ok, "CONTROL: the press was not refused, so its redraw proves nothing").toBe(false);
    expect(said.error ?? "").toMatch(LOOK_AGAIN);
    expect(redrew(), "a refused tee-policy press asked for no redraw").toBeGreaterThan(0);
  });
});

describe("a Clear refused over a figure never seen is said as a Clear (review item 9)", () => {
  it("U9 Runner-up cleared having seen 30, while the club holds another phone's 40: refused naming 40, in the words of a Clear", async () => {
    await prisma.prize.update({ where: { id: ids.prize }, data: { amount: 40 } });
    const said = await updatePrize(ids.prize, saw({ amount: 0 }, { amount: 30 }));
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: ids.prize }, select: { amount: true } })).amount, "the Clear was stored over a 40 nobody showed the secretary").toBe(40);
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "a Clear refused is said as a figure typed").toMatch(/^Changed to \$40(\.00)? on another screen\. You cleared it: clear it again to replace it\.$/);
  });
});

describe("a resend writes nothing, so it writes nothing on the record (review item 10)", () => {
  it("U10 the line sent exactly as the club holds it: Saved, and no new 'expense.update' line on the record", async () => {
    const lines = () => prisma.auditLog.count({ where: { eventId: ids.event, action: "expense.update" } });
    const before = await lines();
    const said = await updateExpense(
      ids.expense,
      saw({ description: `${MARK} buggy hire`, amountCents: 6000, paidBy: ids.p1, shares: even(), category: "cart" }, { amountCents: 6000, paidBy: ids.p1, shares: even() }),
    );
    expect(said.ok, `the same line sent twice was refused, not Saved (rule 4): ${said.error ?? ""}`).toBe(true);
    expect(await lines(), "a press that changed nothing put a line on the record saying it changed the expense").toBe(before);
  });
});

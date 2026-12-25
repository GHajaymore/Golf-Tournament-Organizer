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
 *        nine-hole 12.4 another organizer set, and the kind with it. U5b a kind chosen over a figure never seen; U5c (control) all
 *        eighteen, today's sentence; U5d the figure typed again over the nine-hole one now seen keeps its kind (Golf, 23 Dec, 1).
 *   U6e  A locked door answers the lock alone, with no `changed`, whatever the press saw (Golf, 23 Dec, 3): prizes and an entry.
 *   U7   `setPlayerIndex` answers a resend Saved before it looks at "and on Members": a press asking for both, whose entry already
 *        holds the figure, is told Saved while Members does not hold it.
 *   U8   Every refusal redraws (design section 3: the door calls `refresh()`), so the other parts of the screen show what the club
 *        holds: entry terms, Edit member, an expense edit and the tee policy refuse without one.
 *   U9   A cleared prize amount refused over a figure never seen is said as a Clear (`clearedOverUnseen`), never "You typed $0.00".
 *   U10  An expense sent exactly as the club holds it (rule 4) writes nothing, so it writes no line on the record either.
 *
 * RED on c4ad069bb, every row, and the first failing line is the fault; except U5c (a control, green) and U6e/U6e2 (guards of
 * what holds today: the lock is asked first).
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

/*
 * THE WORDS (the Golf Product Lead's "Three sentences, 23 Dec", section 1): the per-box sentence, with the kind said in the kind
 * control's own words ("18-hole index" / "9-hole index") whenever the kind held differs from the kind seen or from the kind sent.
 * Both eighteen all through: today's sentence, unchanged. `changed` carries the figure AND the kind held (N6). The kind untouched is
 * not sent (rule 1), so the presses below send `handicapType` only where the kind was chosen; until 23 Dec U5 sent it unchosen.
 */
describe("an entry's index is one fact with its kind (review item 5; Golf, 23 Dec, section 1)", () => {
  it("U5 9.8 typed having seen an eighteen-hole 12.4, kind untouched, while another organizer made it a nine-hole 12.4: refused naming the nine-hole 12.4, kept", async () => {
    await prisma.player.update({ where: { id: ids.player }, data: { handicapType: "9" } });
    const said = await updateSignup(ids.player, saw({ handicap: 9.8 }, { handicap: 12.4, handicapType: "18" }));
    expect(await index(ids.player), "9.8, typed over an eighteen-hole 12.4, was stored over the nine-hole 12.4 another organizer set, without a word").toEqual({
      handicap: 12.4,
      handicapType: "9",
    });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal does not say the index was changed on another screen").toMatch(ON_ANOTHER_SCREEN);
    // The figure alone is the same 12.4: the sentence that names only it tells the secretary nothing.
    expect(said.error ?? "", "the refusal does not say the kind now held, in the kind control's words").toContain("a 9-hole index of 12.4");
    expect(said.error, "the refusal is not the ruling's sentence").toBe("Changed to a 9-hole index of 12.4 on another screen. You typed 9.8: type it again to replace it.");
    expect(said.changed, "the answer does not hand the screen the kind held, so the next press travels without it (N6)").toMatchObject({ handicap: 12.4, handicapType: "9" });
  });

  it("U5b 9-hole index chosen, figure untouched, having seen an eighteen-hole 12.4; another organizer stored 10.1: refused naming 10.1, nothing written", async () => {
    await prisma.player.update({ where: { id: ids.player }, data: { handicap: 10.1 } });
    const said = await updateSignup(ids.player, saw({ handicapType: "9" }, { handicap: 12.4, handicapType: "18" }));
    expect(await index(ids.player), "the kind chosen over an eighteen-hole 12.4 was written onto another organizer's 10.1, which the secretary never saw").toEqual({
      handicap: 10.1,
      handicapType: "18",
    });
    expect(said.ok).toBe(false);
    // The kind held (18) differs from the kind sent (9), so it is named (section 1, the line under the table).
    expect(said.error, "the refusal of a kind chosen is not the ruling's 'You chose' sentence naming 10.1").toBe(
      "Changed to an 18-hole index of 10.1 on another screen. You chose 9-hole index: choose it again to replace it.",
    );
    expect(said.changed).toMatchObject({ handicap: 10.1, handicapType: "18" });
  });

  it("U5c CONTROL all eighteen: 9.8 typed having seen an eighteen-hole 10.1, the club holds an eighteen-hole 12.4: today's sentence, no kind in it", async () => {
    const said = await updateSignup(ids.player, saw({ handicap: 9.8 }, { handicap: 10.1, handicapType: "18" }));
    expect(await index(ids.player), "9.8 was stored over a 12.4 the secretary never saw").toEqual({ handicap: 12.4, handicapType: "18" });
    expect(said.ok).toBe(false);
    expect(said.error, "both eighteen all through, the sentence is not today's").toBe("Changed to 12.4 on another screen. You typed 9.8: type it again to replace it.");
    expect(said.error ?? "", "a kind is named where none changed").not.toMatch(/hole/);
  });

  it("U5d 9.8 typed again having seen the nine-hole 12.4 (as the refusal left the screen), kind untouched: stored as a nine-hole 9.8", async () => {
    await prisma.player.update({ where: { id: ids.player }, data: { handicapType: "9" } });
    const said = await updateSignup(ids.player, saw({ handicap: 9.8 }, { handicap: 12.4, handicapType: "9" }));
    expect(said.ok, `typed over the nine-hole 12.4 the secretary could see, it was refused: ${said.error ?? ""}`).toBe(true);
    // The kind was not sent (rule 1), so it is not written: a nine-hole 9.8 plays as 19.6 over eighteen, an eighteen-hole 9.8 as 9.8.
    expect(await index(ids.player), "the kind nobody chose was written: the nine-hole entry became an eighteen-hole 9.8").toEqual({ handicap: 9.8, handicapType: "9" });
  });

  it("U5e a handicap ID sent with the figure and what was seen: both are stored, and the ID is not dropped as something nobody judged", async () => {
    const said = await updateSignup(ids.player, saw({ handicap: 9.8, ghin: "7001" }, { handicap: 12.4, handicapType: "18", ghin: "" }));
    expect(said.ok, said.error).toBe(true);
    expect(await prisma.player.findUniqueOrThrow({ where: { id: ids.player }, select: { handicap: true, ghin: true } })).toEqual({ handicap: 9.8, ghin: "7001" });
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

/*
 * A LOCK IS SAID ALONE, AND MOVES NOTHING THE PRESS SAW (the Golf Product Lead's "Three sentences, 23 Dec", section 3): every
 * refusal that is not rule 2 says its own words only. The lock comes first (Gaps (c)), so a press typed over a figure it never saw,
 * on a locked door, is answered with the lock and no `changed`: a `changed` would hand the screen a figure as "now seen" and the
 * press after the Reopen would travel with it, a force by the back door.
 */
describe("a locked door with an older 'saw' answers the lock alone (Golf, 23 Dec, section 3)", () => {
  it("U6e Runner-up 25 typed having seen 20, the club holds another phone's 40, the tournament completed: answered with the lock, no `changed`, 40 kept", async () => {
    await prisma.prize.update({ where: { id: ids.prize }, data: { amount: 40 } });
    await prisma.event.update({ where: { id: ids.event }, data: { status: "completed" } });
    try {
      const said = await updatePrize(ids.prize, saw({ amount: 25 }, { amount: 20 }));
      expect(said.ok).toBe(false);
      expect((said as { lock?: unknown }).lock, `CONTROL: the completed tournament did not lock the prizes, so this proves nothing: ${said.error ?? ""}`).toBeTruthy();
      expect(said.changed, "a lock refusal handed the screen the 40 as the figure now seen").toBeUndefined();
      expect(said.error ?? "", "the lock refusal is spoken of as a figure changed on another screen").not.toMatch(/on another screen/);
      expect(said.error ?? "", "the lock's own words are not said").toMatch(/^Locked because the tournament is completed\. /);
      expect((await prisma.prize.findUniqueOrThrow({ where: { id: ids.prize }, select: { amount: true } })).amount).toBe(40);
    } finally {
      await prisma.event.update({ where: { id: ids.event }, data: { status: "draft" } });
    }
  });

  it("U6e2 the entry's twin: 9.8 typed having seen 10.1, the club holds 12.4, the tournament completed: the field's own words, no `changed`, 12.4 kept", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { status: "completed" } });
    try {
      const { fieldRefusal } = await import("@/lib/services/field-change");
      const words = await fieldRefusal(ids.event, "edit");
      expect(words, "CONTROL: a completed tournament's entries are not shut, so this proves nothing").not.toBeNull();
      const said = await updateSignup(ids.player, saw({ handicap: 9.8 }, { handicap: 10.1, handicapType: "18" }));
      expect(said.ok).toBe(false);
      expect(said.changed, "a lock refusal handed the screen the 12.4 as the figure now seen").toBeUndefined();
      expect(said.error, "the refusal is not the field's own words alone").toBe(words);
      expect(await index(ids.player)).toEqual({ handicap: 12.4, handicapType: "18" });
    } finally {
      await prisma.event.update({ where: { id: ids.event }, data: { status: "draft" } });
    }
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

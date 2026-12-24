import { isValidElement } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { aPhone, atTheCodeOf, clearTheRound, type Door, type Held, ids, only, prisma, session, SIDE_IN_A_MEDAL, STROKE_CARD, strokeDoorFor } from "./cleared-sent-again";

/**
 * A PAGE DRAWN AFTER A CLEAR IS TOLD THE NUMBER IT LEFT (serious row 49, 24 Dec 2026), on real rows, through the real pages. Worked from
 * sections 3 and 8 of the design "a cleared round stays clear" before the cure was built.
 *
 * A page says a number for a card nobody has begun: 0 until now, in six places. Once a Clear leaves its number behind, a page still told
 * 0 is judged as a page from before the Clear: the first score of the round after it is refused, for every player in the field. So each
 * place is asked for what it says, and the first score is then sent from a page that was told that.
 *
 * Each row says RED (wrong when written, by reading) or CONTROL (right then, and still to be right).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-page-drawn-after-a-clear-is-told-its-number.audit.test.ts
 */
/** Who is signed in on each side of the app. */
const at = vi.hoisted(() => ({ desk: null as object | null, player: null as object | null }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/page-helpers", async (original) => ({ ...(await original<object>()), requireScreen: async () => at.desk, requirePlayingViewer: async () => at.player }));
vi.mock("@/lib/services/screens-shown", async (original) => ({ ...(await original<object>()), screensShownFor: async () => new Set(), keepingPreview: async (path: string) => path }));

const { default: MyCardPage } = await import("@/app/(player)/me/card/page");
const { default: PlayPage } = await import("@/app/play/page");
const { default: EntryPage } = await import("@/app/(app)/entry/page");
const { claimGroup } = await import("@/lib/services/group-keeping");

/** zz-Ann, zz-Ben and zz-Cal in one group, so each may keep the others' cards. The medal is the round being played. */
beforeAll(async () => {
  await prisma.stage.deleteMany({ where: { id: { in: [ids.singles, ids.sides, ids.balls] } } });
  await prisma.stage.update({
    where: { id: ids.medal },
    data: {
      teeSheetPublished: true,
      teeSheet: JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "09:00", playerIds: [ids.ann, ids.ben, ids.cal] }] }),
    },
  });
  const ann = await prisma.player.findUniqueOrThrow({ where: { id: ids.ann }, select: { name: true, email: true } });
  at.desk = { ...session, guest: null };
  at.player = { eventId: ids.event, email: ann.email, name: ann.name, role: "player", viewRole: "player", userId: "zz-ann", accountId: "", guest: null };
});

type Part = { props: Record<string, unknown> };
/** Every element a page answers with, and what each was handed. */
function partsOf(node: unknown, out: Part[] = []): Part[] {
  if (Array.isArray(node)) for (const n of node) partsOf(n, out);
  else if (isValidElement(node)) {
    const part = node as unknown as Part;
    out.push(part);
    for (const value of Object.values(part.props)) partsOf(value, out);
  }
  return out;
}
const theOneWith = (page: unknown, ...names: string[]): Record<string, unknown> => {
  const part = partsOf(page).find((p) => names.every((name) => name in p.props));
  if (!part) throw new Error(`CONTROL: the page drew nothing that is handed ${names.join(" and ")}`);
  return part.props;
};
const partnersNumber = (props: Record<string, unknown>, playerId: string): number => {
  const partner = (props.partners as { id: string; writeNo: number }[]).find((p) => p.id === playerId);
  if (!partner) throw new Error("CONTROL: the page offers no card of that partner's");
  return partner.writeNo;
};

const myCard = async () => theOneWith(await MyCardPage({ searchParams: Promise.resolve({ round: ids.medal }) }), "initialWriteNo", "partners");
const byRoundCode = async () => {
  atTheCodeOf(ids.medal);
  return theOneWith(await PlayPage({ searchParams: Promise.resolve({}) }), "cardWriteNo", "partners");
};
/** The same, on the phone that keeps the whole group's scores. The round is put back as it was before anything is sent. */
const byRoundCodeForTheGroup = async () => {
  const { scoreKeeping } = await prisma.stage.findUniqueOrThrow({ where: { id: ids.medal }, select: { scoreKeeping: true } });
  await prisma.stage.update({ where: { id: ids.medal }, data: { scoreKeeping: "group" } });
  try {
    expect(await claimGroup({ eventId: ids.event, stageId: ids.medal, actorId: ids.ann, actorName: "zz-Ann", takeOver: true }), "CONTROL: she keeps the group's scores").toMatchObject({ ok: true });
    return await byRoundCode();
  } finally {
    await prisma.scoringKeeper.deleteMany({ where: { stageId: ids.medal } });
    await prisma.stage.update({ where: { id: ids.medal }, data: { scoreKeeping } });
  }
};
const atScoreEntry = async (playerId: string): Promise<number> => {
  const { rounds } = theOneWith(await EntryPage({ searchParams: Promise.resolve({ round: ids.medal }) }), "scoresShown", "rounds") as { rounds: { stageId: string; stroke: { writeNoByPlayer?: Record<string, number> } }[] };
  const round = rounds.find((r) => r.stageId === ids.medal);
  if (!round) throw new Error("CONTROL: Score entry draws no medal");
  // A player it says no number of is a card at 0: what the screen makes of it.
  return round.stroke.writeNoByPlayer?.[playerId] ?? 0;
};
const sideAtScoreEntry = async (): Promise<number> => {
  const { teams } = theOneWith(await EntryPage({ searchParams: Promise.resolve({ round: ids.scramble }) }), "teams", "note") as { teams: { cards: { playerId: string; writeNo?: number }[] }[] };
  const card = teams.flatMap((t) => t.cards).find((c) => c.playerId === "");
  if (!card) throw new Error("CONTROL: Score entry draws no card of the side's");
  return card.writeNo ?? 0;
};

interface Place {
  place: string;
  /** Whose card: zz-Ann's own, her partner zz-Ben's, or the scramble side's. */
  whose: "ann" | "ben" | "side";
  says: () => Promise<number>;
  door: Door<number>;
}
const PLACES: Place[] = [
  { place: "My card, the player's own (/me/card)", whose: "ann", says: async () => (await myCard()).initialWriteNo as number, door: STROKE_CARD.door },
  { place: "My card, a partner's (/me/card)", whose: "ben", says: async () => partnersNumber(await myCard(), ids.ben), door: strokeDoorFor(() => ids.ben) },
  { place: "the round code, the player's own (/play)", whose: "ann", says: async () => (await byRoundCode()).cardWriteNo as number, door: STROKE_CARD.door },
  { place: "the round code, a partner's kept by the group's scorer (/play)", whose: "ben", says: async () => partnersNumber(await byRoundCodeForTheGroup(), ids.ben), door: strokeDoorFor(() => ids.ben) },
  { place: "Score entry, a player's card (/entry)", whose: "ann", says: () => atScoreEntry(ids.ann), door: STROKE_CARD.door },
  { place: "Score entry, a side's card (/entry)", whose: "side", says: sideAtScoreEntry, door: SIDE_IN_A_MEDAL.door },
];

/** A card with a 4 on hole 5, one write old, and its round cleared. */
async function scoredAndCleared(whose: Place["whose"]): Promise<{ held: () => Promise<Held>; line: string }> {
  const writer = whose === "side" ? SIDE_IN_A_MEDAL : STROKE_CARD;
  const card = { eventId: ids.event, stageId: writer.stage(), strokes: JSON.stringify(only(5, 4)), writeNo: 1 };
  if (whose === "side") await prisma.teamScorecard.create({ data: { ...card, matchId: "", teamId: ids.pair, playerId: "" } });
  else await prisma.scorecard.create({ data: { ...card, playerId: whose === "ann" ? ids.ann : ids.ben } });
  expect(await clearTheRound(writer.stage()), "CONTROL: it was cleared").toMatchObject({ ok: true });
  expect(await writer.held(), "CONTROL: nothing is left").toEqual({ cards: [], holes: "" });
  return { held: writer.held, line: whose === "ben" ? "B" : "A" };
}

describe("row 49, the number a page says for a card nobody has begun", () => {
  // RED, all six. The card was at 1, so the Clear is 2.
  it.each(PLACES)("RED $place: after a Clear, the number it left, and the first score from that page is written", async ({ whose, says, door }) => {
    const { held, line } = await scoredAndCleared(whose);
    const told = await says();
    expect(told, "the page was drawn after the Clear and is told a number from before it").toBe(2);
    const first = await aPhone<number>(told, door).press(5, 6).send();
    expect({ ok: first.ok, says: first.says }, "the first score after a Clear was refused or questioned").toEqual({ ok: true, says: "" });
    expect(await held()).toEqual({ cards: [`${line} 5:6`], holes: "" });
  });

  // CONTROL, all six.
  it.each(PLACES)("CONTROL $place: where nobody has scored and nothing was cleared, 0", async ({ says }) => {
    expect(await says()).toBe(0);
  });

  // CONTROL: his card was not taken, for he had none. Told zz-Ann's number, he would say he had seen a Clear that was not his.
  it.each(PLACES.filter((p) => p.whose === "ben"))("CONTROL $place: zz-Ann's card was cleared and he never had one: 0", async ({ says }) => {
    await scoredAndCleared("ann");
    expect(await says()).toBe(0);
  });
  it("CONTROL Score entry (/entry): zz-Ann's card was cleared and zz-Ben never had one: 0", async () => {
    await scoredAndCleared("ann");
    expect(await atScoreEntry(ids.ben)).toBe(0);
  });
});

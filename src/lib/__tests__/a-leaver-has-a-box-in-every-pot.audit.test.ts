import "dotenv/config";
import { isValidElement, type ReactElement } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * EVERYBODY WHOSE STAKE IS IN HAS A BOX, AND ONLY THAT BOX TAKES IT OUT (row 58, slot 13b; the Golf Product Lead's fourth sheet of 24 Dec
 * 2026, 1b). Hard cases written before the build by the Test Engineer, not the builder.
 *
 * A stake is money handed over. Having left, having no card, or teeing off in another group now is not a refund, so it stays in until
 * staff take it out: and today a leaver has no box on any screen, so they cannot. `Everyone with a card` takes hers out unseen.
 *
 * FROM THE PAGE TO THE CLUB. The two screens that draw a pot (Prizes & side games, and Side games) are asked for their page over real
 * rows, as Next asks them. The very card they draw is pressed. What it sent is then given to the real door, and the page is read again.
 * So these rows know nothing of how a leaver reaches the card, and go red if one page forgets to say. The same rules with no database,
 * one press at a time, are in `a-pot-says-who-its-page-showed.test.tsx`.
 *
 * Her chip asks first (the sixth sheet of the same day): no screen can put her back. The skins keep their own two steps.
 *
 *   npx vitest run --config vitest.audit.config.ts a-leaver-has-a-box-in-every-pot
 */
const jar = vi.hoisted(() => new Map<string, string>());
/** What the cards sent, kept instead of stored: a card is mounted in a stand-in document, and the club is not asked from inside it. */
const cards = vi.hoisted(() => {
  const sent: { door: string; args: unknown[] }[] = [];
  const keepsWhatIsSentTo = (real: object, ...doors: string[]) => ({
    ...real,
    ...Object.fromEntries(
      doors.map((door) => [
        door,
        async (...args: unknown[]) => {
          sent.push({ door, args });
          return { ok: true };
        },
      ]),
    ),
  });
  return { sent, keepsWhatIsSentTo };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/prizes",
}));
// Who is looking is the secretary's own sign-in, and no redesigned screen is shown. Nothing else of the pages is mocked.
vi.mock("@/lib/page-helpers", async (original) => ({
  ...(await original<object>()),
  requireScreen: async () => (await import("@/lib/auth")).getSession(),
}));
vi.mock("@/lib/services/screens-shown", async (original) => ({
  ...(await original<object>()),
  screensShownFor: async () => new Set(),
  keepingPreview: async (path: string) => path,
}));
vi.mock("@/app/actions/skins", async (original) => cards.keepsWhatIsSentTo(await original<object>(), "setSkinsEntrants"));
vi.mock("@/app/actions/side-games", async (original) => cards.keepsWhatIsSentTo(await original<object>(), "setSideGameEntrants"));
vi.mock("@/app/actions/contests", async (original) => cards.keepsWhatIsSentTo(await original<object>(), "setContestEntrants"));
vi.mock("@/app/actions/money-setup", async (original) => cards.keepsWhatIsSentTo(await original<object>(), "setPotExcluded"));

import PrizesPage from "@/app/(app)/prizes/page";
import { GroupGames } from "@/components/money/GroupGames";
import { getSession } from "@/lib/auth";
import { LEVEL } from "./money-fixture";
import { act, pressable, type Pressable } from "./pressable";
import { groupOne, potDoors, twoDesks, type Answer, type Day, type PotDoor } from "./who-is-in-fixture";
import { ELSEWHERE_STAKE_KEPT, LEFT_STAKE_KEPT, NO_WAY_BACK, ONLY_IF_GIVEN_BACK, TAKE_OUT, WIN_GOES_TOO } from "./who-was-shown-as-in";

/** The doors themselves. */
const real = {
  ...(await vi.importActual<object>("@/app/actions/skins")),
  ...(await vi.importActual<object>("@/app/actions/side-games")),
  ...(await vi.importActual<object>("@/app/actions/contests")),
  ...(await vi.importActual<object>("@/app/actions/money-setup")),
} as unknown as Record<string, (...args: unknown[]) => Promise<Answer>>;

const prisma = new PrismaClient();
const MARK = "zz-leaver-box";
const desk = twoDesks(prisma, MARK, () => jar.clear());
const [SIDE_GAME, SKINS, CONTEST] = potDoors(prisma, {
  setSideGameEntrants: real.setSideGameEntrants, setSkinsEntrants: real.setSkinsEntrants, setContestEntrants: real.setContestEntrants,
});
const PERPETUA = `${MARK} Perpetua`;

beforeAll(() => desk.open());
beforeEach(() => void cards.sent.splice(0));
afterAll(async () => {
  try {
    await desk.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

// ── The page, and the one card on it ─────────────────────────────────────────────────────────────────────────────────────────
type Part = ReactElement<Record<string, unknown>>;
/** Every part of a page as it was handed over, whatever they are nested in. None of them is drawn yet. */
function partsOf(node: unknown): Part[] {
  if (Array.isArray(node)) return node.flatMap((n) => partsOf(n));
  if (!isValidElement(node)) return [];
  const part = node as unknown as Part;
  return [part, ...Object.values(part.props).flatMap((value) => partsOf(value))];
}
type Screen = (d: Day) => Promise<Part[]>;
const prizes: Screen = async (d) => partsOf(await PrizesPage({ searchParams: Promise.resolve({ round: d.stageId }) }));
const sideGames: Screen = async (d) => {
  const session = await getSession();
  if (!session) throw new Error("STAGING: the secretary is not signed in");
  return partsOf(await GroupGames({ session, round: d.stageId, asSection: false }));
};
const only = (parts: Part[], is: (p: Part) => boolean) => {
  const hits = parts.filter(is);
  if (hits.length !== 1) throw new Error(`STAGING: ${hits.length} of this pot's card on the page`);
  return hits[0];
};

/** One kind of pot on one screen: its card, who the card says is in, and the press that takes a name off. */
interface PotOnScreen {
  name: string;
  door: PotDoor;
  optOut?: boolean;
  card: (parts: Part[], groupKey?: string) => Part;
  saysIn: (card: Part) => string[];
  takeOff: (on: Awaited<ReturnType<typeof pressable>>, called: string) => void;
}
const holding = (pot: unknown) => [...(pot as { entrantIds: string[] }).entrantIds].sort();
const pressChip = (on: Awaited<ReturnType<typeof pressable>>, called: string) =>
  on.press(on.find(`the chip "${called}", on`, (n) => n.nodeName === "BUTTON" && n.getAttribute("aria-pressed") === "true" && n.textContent.trim() === called));
/** The chip, the question in its place, and yes. The question's words are handed to `reads`. */
const chipThenYes = (on: Awaited<ReturnType<typeof pressable>>, called: string, reads: (words: string) => void = () => {}) => {
  pressChip(on, called);
  expect(cards.sent, "one press took a stake out, and no screen can put it back").toEqual([]);
  expect(on.text()).toContain(NO_WAY_BACK(PERPETUA));
  reads(on.text());
  on.press(on.find(TAKE_OUT, (n) => n.nodeName === "BUTTON" && n.textContent.trim() === TAKE_OUT));
};
const potOn = (key: "sideGames" | "contests") => ({
  // A casual round's Side games draws a second card, of the games nobody plays ("off"): the pots are not on that one.
  card: (parts: Part[], groupKey = "") =>
    only(parts, (p) => "sideGames" in p.props && "contests" in p.props && p.props.rows !== "off" && (p.props.groupKey ?? "") === groupKey),
  saysIn: (card: Part) => holding((card.props[key] as unknown[])[0]),
  takeOff: (on: Awaited<ReturnType<typeof pressable>>, called: string) => chipThenYes(on, called),
});
const boxOf = (on: { find: (what: string, is: (n: Pressable) => boolean) => Pressable }, called: string) =>
  on.find(`the box "${called}"`, (n) => n.nodeName === "LABEL" && n.textContent.trim() === called).querySelector("input")!;
const skins: PotOnScreen = {
  name: "the skins",
  door: SKINS,
  card: (parts, groupKey = "") => only(parts, (p) => "view" in p.props && "rounds" in p.props && (p.props.groupKey ?? "") === groupKey),
  saysIn: (card) => holding(card.props.view),
  takeOff: (on, called) => {
    on.press(on.button("Change"));
    const box = boxOf(on, called);
    expect(box.props.checked, "her stake is in and her box is not ticked").toBe(true);
    on.fire(box, "onChange", { target: { checked: false } });
    on.press(on.button("Save who paid in"));
  },
};
const FIELD_POTS: PotOnScreen[] = [
  skins,
  { name: "a side game, opt-in", door: SIDE_GAME, ...potOn("sideGames") },
  { name: "a side game, opt-out", door: SIDE_GAME, optOut: true, ...potOn("sideGames") },
  { name: "a contest, opt-in", door: CONTEST, ...potOn("contests") },
  { name: "a contest, opt-out", door: CONTEST, optOut: true, ...potOn("contests") },
];

/** The card as the page draws it, pressed by `go`; then what it sent, given to the club's own door. */
async function pressed(card: Part, go: (on: Awaited<ReturnType<typeof pressable>>) => void): Promise<Answer> {
  const on = await pressable(card);
  try {
    go(on);
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0));
    });
  } finally {
    on.close(); // the stand-in document is put away before the club is asked anything
  }
  expect(cards.sent, "the card was pressed and sent nothing").toHaveLength(1);
  const [{ door, args }] = cards.sent;
  return real[door](...args);
}
/** What the card shows with its list open. */
async function wordsOf(card: Part): Promise<string> {
  const on = await pressable(card);
  try {
    on.press(on.button("Change"));
    return on.text();
  } finally {
    on.close();
  }
}
const leaves = (playerId: string, status: string) => prisma.player.update({ where: { id: playerId }, data: { status } });

describe("Everyone with a card, at the skins", () => {
  it.each(["withdrawn", "disqualified"])("EC-1 Perpetua paid and is %s, Ambrose is in, Lettice has a card; pressed and saved: all three are in, three stakes", async (status) => {
    const d = await desk.day();
    const pot = await SKINS.open(d.e, d.stageId, [d.Perpetua, d.Ambrose]);
    for (const who of [d.Ambrose, d.Lettice]) await d.e.card(d.stageId, who, LEVEL);
    await leaves(d.Perpetua, status);
    const said = await pressed(skins.card(await prizes(d)), (on) => {
      on.press(on.button("Change"));
      on.press(on.button("Everyone with a card"));
      on.press(on.button("Save who paid in"));
    });
    expect(said).toMatchObject({ ok: true });
    expect(await d.whoIsIn(SKINS, pot), "a stake that was handed over went out of the pot, and nobody was told").toEqual(["Ambrose", "Lettice", "Perpetua"]);
  });

  it("EC-5 Perpetua has withdrawn with her stake in: the list names her so; put back, she has her own box again and the words are gone", async () => {
    const d = await desk.day();
    await SKINS.open(d.e, d.stageId, [d.Perpetua, d.Ambrose]);
    await leaves(d.Perpetua, "withdrawn");
    const gone = await wordsOf(skins.card(await prizes(d)));
    expect(gone).toContain(LEFT_STAKE_KEPT(PERPETUA));
    expect(gone).toContain(ONLY_IF_GIVEN_BACK);
    await leaves(d.Perpetua, "confirmed");
    const back = await wordsOf(skins.card(await prizes(d)));
    expect(back).toContain(PERPETUA);
    expect(back).not.toContain("stake kept");
    expect(back).not.toContain(ONLY_IF_GIVEN_BACK);
  });
});

describe("a leaver's stake is taken out by pressing her name, and by nothing else", () => {
  /** She has left with her stake in; taken off on this screen, she is out and nobody else has moved. */
  const takenOffOn = async (screen: Screen, d: Day, kind: PotOnScreen, status: string) => {
    const pot = await kind.door.open(d.e, d.stageId, [d.Perpetua, d.Ambrose]);
    if (kind.optOut) {
      const everyoneIn = { where: { id: pot.id }, data: { entryMode: "opt-out" } };
      await (kind.door === CONTEST ? prisma.contest.update(everyoneIn) : prisma.sideGame.update(everyoneIn));
    }
    await leaves(d.Perpetua, status);
    const card = kind.card(await screen(d));
    const before = kind.saysIn(card);
    expect(before, "STAGING: the page does not count her stake").toContain(d.Perpetua);
    expect(await pressed(card, (on) => kind.takeOff(on, LEFT_STAKE_KEPT(PERPETUA)))).toMatchObject({ ok: true });
    expect(kind.saysIn(kind.card(await screen(d)))).toEqual(before.filter((id) => id !== d.Perpetua));
  };
  for (const kind of FIELD_POTS) {
    it.each(["withdrawn", "disqualified"])(`EC-6 ${kind.name}: Perpetua is %s with her stake in; taken off, she is out and nobody else moves`, async (status) => {
      await takenOffOn(prizes, await desk.day(), kind, status);
    });
  }
  // The field's side games are drawn on Side games for a casual round, and only there (`fieldGamesHome`).
  for (const kind of FIELD_POTS.filter((k) => k.door === SIDE_GAME)) {
    it.each(["withdrawn", "disqualified"])(`EC-6 ${kind.name}, a casual round, on Side games: Perpetua is %s with her stake in; taken off, she is out and nobody else moves`, async (status) => {
      await takenOffOn(sideGames, await desk.day({}, { shape: "match" }), kind, status);
    });
  }

  /** A contest set to `Players opt in`, Perpetua gone with her stake in, and one of the two named the winner. */
  const wonBy = async (who: "Perpetua" | "Ambrose") => {
    const d = await desk.day();
    const pot = await CONTEST.open(d.e, d.stageId, [d.Perpetua, d.Ambrose]);
    await prisma.contestEntry.updateMany({ where: { contestId: pot.id, playerId: d[who] }, data: { won: true } });
    await leaves(d.Perpetua, "withdrawn");
    const winners = async () => (await prisma.contestEntry.findMany({ where: { contestId: pot.id, won: true }, select: { playerId: true } })).map((r) => r.playerId);
    expect(await winners(), "STAGING: nobody is named the winner").toEqual([d[who]]);
    return { d, pot, winners };
  };
  const contests = potOn("contests");

  it("EC-11 a contest, opt-in, Perpetua named the winner: the question says so; confirmed, she is out and there is no winner", async () => {
    const { d, pot, winners } = await wonBy("Perpetua");
    let read = "";
    const said = await pressed(contests.card(await prizes(d)), (on) => chipThenYes(on, LEFT_STAKE_KEPT(PERPETUA), (words) => (read = words)));
    expect(read).toContain(WIN_GOES_TOO(PERPETUA));
    expect(said).toMatchObject({ ok: true });
    expect(await d.whoIsIn(CONTEST, pot)).toEqual(["Ambrose"]);
    expect(await winners()).toEqual([]);
  });

  it("EC-12 CONTROL the same with Ambrose the winner: nothing is said of a win; confirmed, she is out and he is still the winner", async () => {
    const { d, pot, winners } = await wonBy("Ambrose");
    let read = "";
    const said = await pressed(contests.card(await prizes(d)), (on) => chipThenYes(on, LEFT_STAKE_KEPT(PERPETUA), (words) => (read = words)));
    expect(read).not.toContain("is taken off too");
    expect(said).toMatchObject({ ok: true });
    expect(await d.whoIsIn(CONTEST, pot)).toEqual(["Ambrose"]);
    expect(await winners()).toEqual([d.Ambrose]);
  });
});

describe("a fourball's own pot, on Side games", () => {
  const GROUP_POTS: PotOnScreen[] = [skins, { name: "a side game", door: SIDE_GAME, ...potOn("sideGames") }];
  it.each(GROUP_POTS.map((kind) => [kind.name, kind] as const))(
    "EC-7 %s: Perpetua paid and tees off in another group now; she has a box that says so, and taken off she is out and Ambrose stays",
    async (_, kind) => {
      const d = await desk.day();
      await kind.door.open(d.e, d.stageId, [d.Perpetua, d.Ambrose], "Group 1");
      await prisma.stage.update({ where: { id: d.stageId }, data: { teeSheet: groupOne([d.Ambrose, d.Lettice]) } });
      const card = kind.card(await sideGames(d), "Group 1");
      expect(kind.saysIn(card), "STAGING: the page does not count her stake").toEqual([d.Ambrose, d.Perpetua].sort());
      expect(await pressed(card, (on) => kind.takeOff(on, ELSEWHERE_STAKE_KEPT(PERPETUA)))).toMatchObject({ ok: true });
      expect(kind.saysIn(kind.card(await sideGames(d), "Group 1"))).toEqual([d.Ambrose]);
    },
  );
});

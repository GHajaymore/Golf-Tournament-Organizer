import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerCard } from "@/components/PlayerCard";
import { clubHeldKey, foundOnThePhone, pendingKey, stillAsked } from "@/lib/domain/pending-card";
import { act, pressable } from "./pressable";

/**
 * A PLAYER'S OWN HOLE, FOUND ON THE PHONE AFTER A RELOAD, IS NEVER DROPPED BY THE NEXT ONE (12 Dec 2026).
 *
 * The player expert's walk (`expert-player.spec.ts`, part A): Ann scored the 6th, reloaded before it had gone, opened her
 * group and scored the 7th. Her card went without the 6th, over the only copy of it. The app had asked about the 6th in a
 * question under the card that nobody at the keys could see.
 *
 * Four holes, par 4. The card, its queue and the phone's store are the real ones; the club is stood in for, and answers a
 * save as the server does: refused where the card it names is not the one it holds.
 */
type Card = (number | null)[];
const drawn = vi.hoisted(() => ({ hole: null as unknown }));
const club = vi.hoisted(() => ({ card: [] as (number | null)[], saves: [] as (number | null)[][] }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: unknown) => ((drawn.hole = p), null) }));
vi.mock("@/components/ScorecardTable", () => ({ ScorecardTable: () => null }));
vi.mock("@/app/actions/tournament", () => ({
  saveScorecard: async (_stage: string, _player: string, strokes: Card) => {
    club.saves.push(strokes);
    club.card = strokes;
    return { ok: true, revision: "r", status: "entered", stored: strokes, storedPickUps: strokes.map(() => null) };
  },
  saveScorecards: vi.fn(),
  certifyScorecard: vi.fn(),
  disputeScorecard: vi.fn(),
}));

const KEY = pendingKey("s1", "ann");
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const score = (hole: number, v: number) =>
  act(() => (drawn.hole as { onSet: (id: string, hole: number, v: number) => void }).onSet("ann", hole - 1, v));
const shows = () => (drawn.hole as { cards: Record<string, Card> }).cards.ann;
const asks = () => phone.box.textContent!.includes("Holes on this phone that were never sent");
async function open(held: Card, kept: string, status = "entered") {
  club.card = held;
  phone.kept.set(KEY, kept);
  phone.show(
    <PlayerCard
      stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" holes={4} pars={[4, 4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3, 4]}
      shotsPerHole={[0, 0, 0, 0]} status={status} initialStrokes={held}
    />,
  );
  await wait(0);
}

beforeEach(async () => {
  vi.useFakeTimers();
  club.saves = [];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  phone = await pressable(<i />);
  (Object.getPrototypeOf(phone.box) as { scrollIntoView?: () => void }).scrollIntoView = () => {};
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a hole the club has no score for", () => {
  it("is on the card at once, nothing is asked, and it goes by itself", async () => {
    await open([4, null, null, null], '["H4","H5",null,null]');
    expect(shows()).toEqual([4, 5, null, null]);
    expect(asks()).toBe(false);
    await wait(2_000);
    expect(club.card).toEqual([4, 5, null, null]);
    expect(phone.kept.get(KEY), "the copy is let go once the club has it").toBeUndefined();
  });

  it("is not lost to the next hole, scored before it has gone", async () => {
    await open([4, null, null, null], '["H4","H5",null,null]');
    score(3, 6);
    expect(phone.kept.get(KEY)).toBe('["H4","H5","H6",null]');
    await wait(2_000);
    expect(club.card, "the 2nd was dropped when the 3rd was scored").toEqual([4, 5, 6, null]);
  });
});

describe("a hole the club holds another score for", () => {
  // The club has put the 1st right to a 5. The phone says 4, and has a 6 on the 2nd the club never had.
  const before = async () => {
    await open([5, null, null, null], '["H4","H6",null,null]');
    score(3, 7);
    await wait(20_000);
  };

  it("is asked about; nothing goes meanwhile, and everything scored since is on the phone", async () => {
    await before();
    expect(asks()).toBe(true);
    expect(club.saves).toEqual([]);
    expect(phone.kept.get(KEY)).toBe('["H4","H6","H7",null]');
  });

  it("Send these holes: the phone's 4, and the holes nobody disagreed about", async () => {
    await before();
    phone.press(phone.button("Send these holes"));
    await wait(2_000);
    expect(club.card).toEqual([4, 6, 7, null]);
    expect(asks()).toBe(false);
  });

  it("Discard them: the club's 5 stands, and the holes nobody disagreed about still go", async () => {
    await before();
    phone.press(phone.button("Discard them"));
    expect(shows()).toEqual([5, 6, 7, null]);
    await wait(2_000);
    expect(club.card).toEqual([5, 6, 7, null]);
    expect(phone.kept.get(KEY)).toBeUndefined();
  });

  it("scored again to agree with the club: the question is answered, and the rest goes", async () => {
    await before();
    score(1, 5);
    expect(asks()).toBe(false);
    await wait(2_000);
    expect(club.card).toEqual([5, 6, 7, null]);
  });
});

describe("a hole the Committee cleared (N-CLEARBACK)", () => {
  // Ann's 4 on the 1st reached the club. She scored the 2nd with no signal; the Committee then took her 1st out.
  const cleared = async () => {
    phone.kept.set(clubHeldKey("s1", "ann"), '["H4",null,null,null]');
    await open([null, null, null, null], '["H4","H6",null,null]');
    await wait(20_000);
  };

  it("does not go back by itself: she is asked, in the words of a card somebody changed", async () => {
    await cleared();
    expect(club.saves).toEqual([]);
    expect(phone.box.textContent).toContain("This card was changed somewhere else");
    phone.press(phone.button("Use theirs"));
    await wait(2_000);
    expect(club.card, "the 1st stays cleared and the 2nd goes").toEqual([null, 6, null, null]);
    expect([...phone.kept.keys()], "nothing is left on the phone").toEqual([]);
  });

  it("the page loaded again before she answers: still asked, and a press meanwhile is kept", async () => {
    await cleared();
    score(3, 7);
    await wait(20_000);
    expect(club.saves).toEqual([]);
    expect(JSON.parse(phone.kept.get(clubHeldKey("s1", "ann"))!)[0], "what the club held is still known").toBe("H4");
    phone.press(phone.button("Keep mine"));
    await wait(2_000);
    expect(club.card).toEqual([4, 6, 7, null]);
  });

  it("CONTROL: a hole the club never had still goes by itself", async () => {
    phone.kept.set(clubHeldKey("s1", "ann"), '["H4",null,null,null]');
    await open([4, null, null, null], '["H4","H6",null,null]');
    await wait(2_000);
    expect(club.card).toEqual([4, 6, null, null]);
  });

  it("the phone keeps what the club held beside every unsent card", async () => {
    await open([4, null, null, null], '["H4","H6",null,null]');
    await wait(2_000);
    score(3, 5);
    expect(JSON.parse(phone.kept.get(clubHeldKey("s1", "ann"))!).slice(0, 3).map((h: unknown) => h !== null)).toEqual([true, true, false]);
    await wait(2_000);
    expect(phone.kept.size).toBe(0);
  });
});

describe("a card already signed (Rule 3.3b), by the rule itself", () => {
  const kept = ["H4", "H5", null] as const;
  it("takes in nothing unasked, a hole the club has blank included", () => {
    expect(foundOnThePhone({ kept, club: [4, null, 3], had: [], holes: 3, signed: true, ours: () => false })).toEqual({ card: [4, "H5", 3], asked: [1] });
    expect(foundOnThePhone({ kept, club: [4, null, 3], had: [], holes: 3, signed: false, ours: () => false })).toEqual({ card: ["H4", "H5", 3], asked: [] });
    expect(foundOnThePhone({ kept: ["P8"], club: ["P7"], had: [], holes: 1, signed: true, ours: () => false })).toEqual({ card: ["P7"], asked: [] });
  });
  it("on the screen: asked, and the signed card is not touched until it is answered", async () => {
    await open([4, null, null, null], '["H4","H5",null,null]', "certified");
    await wait(20_000);
    // In a certified card's own words (`OtherThanCertified`), the certified card first.
    expect(phone.box.textContent).toContain("This phone has another score for hole 2 than the card you certified.");
    expect(phone.box.textContent).toContain("Keep the certified card");
    expect(club.saves).toEqual([]);
  });
  it("a question is open only while a score asked about still differs", () => {
    const open = { club: [5, 4], asked: [0] };
    expect(stillAsked(open, ["H4", 4])).toBe(true);
    expect(stillAsked(open, ["H5", 9])).toBe(false);
    expect(stillAsked(open, ["P5", 4])).toBe(true);
  });
});

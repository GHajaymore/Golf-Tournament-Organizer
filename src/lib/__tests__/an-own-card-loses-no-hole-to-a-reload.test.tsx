import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerCard } from "@/components/PlayerCard";
import { cardRevision, overwritesUnseen, pendingKey } from "@/lib/domain/pending-card";
import { act, pressable } from "./pressable";

/**
 * A HOLE SCORED AS THE PAGE IS LOADED AGAIN IS NOT LOST TO THE NEXT ONE (F-CARD-1, 13 Dec 2026).
 *
 * Measured on Firefox, the player expert's walk. A player scores a hole and the page is loaded again while that save is on
 * its way: the new page is drawn without the hole, the save lands and is answered to the page being left, so the phone
 * keeps no copy. The next hole went with the one before it blank, was refused, and the player was asked to choose between
 * two whole cards: Keep mine blanked the first hole, Use theirs dropped the second, and the words blamed the committee.
 *
 * Four holes, par 4. The card, its queue and the phone's stores are the real ones. The club is stood in for, and refuses
 * as the server does (`overwritesUnseen`, on the revision the save names).
 */
type Card = (number | null)[];
const drawn = vi.hoisted(() => ({ hole: null as unknown }));
const club = vi.hoisted(() => ({ save: null as null | ((card: (number | null)[], revision: string) => unknown), signed: [] as unknown[] }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: unknown) => ((drawn.hole = p), null) }));
vi.mock("@/components/ScorecardTable", () => ({ ScorecardTable: () => null }));
vi.mock("@/app/actions/tournament", () => ({
  saveScorecard: async (_stage: string, _player: string, strokes: Card, revision: string) => club.save!(strokes, revision),
  certifyScorecard: async () => (club.signed.push(1), { ok: true }),
  disputeScorecard: vi.fn(),
}));

let held: Card;
let sends: Card[];
let phone: Awaited<ReturnType<typeof pressable>>;
const says = (card: Card) => card.map(() => null);
/** A second at a time, so the screen is drawn again between one timer and the next, as it is on a phone. */
const wait = async (ms: number) => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms % 1_000)));
  for (let t = 1_000; t <= ms; t += 1_000) await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
};
const score = (hole: number, v: number) => act(() => (drawn.hole as { onSet: (id: string, hole: number, v: number) => void }).onSet("ann", hole - 1, v));
const shows = () => (drawn.hole as { cards: Record<string, Card> }).cards.ann;
const asked = () => phone.box.all().filter((n) => n.nodeName === "TH").map((n) => n.textContent);
/** The page, drawn from the card as the server read it: `from` is that moment's. */
const load = async (from: Card, status = "entered") => {
  phone.show(<i />);
  phone.show(
    <PlayerCard
      stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" holes={4} pars={[4, 4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3, 4]}
      shotsPerHole={[0, 0, 0, 0]} status={status} initialStrokes={from} initialRevision={cardRevision(from)}
    />,
  );
  await wait(0);
};
/** Steps 1 and 2: the 2nd is scored as the page is loaded again. The new page was read before that save was stored. */
const reloadedOverTheSecond = async () => {
  const before = [...held];
  await load(before);
  score(2, 5);
  await wait(2_000);
  expect(held, "CONTROL: the save landed").toEqual([4, 5, null, null]);
  expect(phone.kept.get(pendingKey("s1", "ann")), "CONTROL: and was answered, so the phone keeps no copy").toBeUndefined();
  await load(before);
  expect(shows(), "CONTROL: the new page was read before it").toEqual([4, null, null, null]);
};

beforeEach(async () => {
  vi.useFakeTimers();
  held = [4, null, null, null];
  sends = [];
  club.signed = [];
  club.save = (strokes, revision) => {
    sends.push(strokes);
    if (overwritesUnseen(revision, cardRevision(held), cardRevision(strokes))) return { ok: false, conflict: { strokes: held, pickUps: says(held), revision: cardRevision(held) } };
    held = strokes;
    return { ok: true, revision: cardRevision(held), status: "entered", stored: held, storedPickUps: says(held) };
  };
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  phone = await pressable(<i />);
  (Object.getPrototypeOf(phone.box) as { scrollIntoView?: () => void }).scrollIntoView = () => {};
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a hole scored as the page was loaded again", () => {
  it("is on the card after the next hole, both are stored, and nobody is asked", async () => {
    await reloadedOverTheSecond();
    score(3, 6);
    await wait(5_000);
    expect(held).toEqual([4, 5, 6, null]);
    expect(shows()).toEqual([4, 5, 6, null]);
    expect(asked()).toEqual([]);
    expect(phone.text()).toContain("Your card now has what this phone sent before the page was loaded again. Hole 2 is now 5. Check it.");
    expect(phone.text(), "nobody else touched this card").not.toContain("at the club");
  });

  it("scored again on the new page: the later score goes, and nobody is asked about her own", async () => {
    await reloadedOverTheSecond();
    score(2, 4);
    await wait(5_000);
    expect(held).toEqual([4, 4, null, null]);
    expect(asked()).toEqual([]);
    expect(phone.text()).not.toContain("changed");
  });

  it("scored again, and the next one scored, before either has gone: both go", async () => {
    await reloadedOverTheSecond();
    score(2, 4);
    score(3, 6);
    await wait(5_000);
    expect(held).toEqual([4, 4, 6, null]);
    expect(asked()).toEqual([]);
  });

  it("two holes landed unseen and one of them scored again: the later score goes, the other comes in", async () => {
    const before = [...held];
    await load(before);
    score(2, 5);
    score(3, 7);
    await wait(5_000);
    expect(held, "CONTROL: both landed").toEqual([4, 5, 7, null]);
    await load(before);
    score(3, 6);
    await wait(5_000);
    expect(held).toEqual([4, 5, 6, null]);
    expect(shows()).toEqual([4, 5, 6, null]);
    expect(asked()).toEqual([]);
    expect(phone.text()).toContain("Hole 2 is now 5. Check it.");
    expect(phone.text(), "her own earlier 7 is not news").not.toContain("Hole 3 is now");
  });

  it("corrected at the club since: the correction is taken in, said as the club's, and the next hole goes", async () => {
    await reloadedOverTheSecond();
    held = [4, 7, null, null];
    score(3, 6);
    await wait(5_000);
    expect(held).toEqual([4, 7, 6, null]);
    expect(phone.text()).toContain("Your card was changed at the club or on another phone. Hole 2 is now 7. Check it.");
  });

  it("the whole card taken out at the club since is not called this phone's own", async () => {
    await load([4, null, null, null]);
    held = [null, null, null, null];
    score(3, 6);
    await wait(5_000);
    expect(held).toEqual([null, null, 6, null]);
    expect(phone.text()).toContain("changed at the club or on another phone. Hole 1 is now blank.");
  });
});

describe("a hole the player and the club both changed", () => {
  // Out of signal she scores the 2nd and the 3rd; the club has put a 7 on the 2nd and a 3 on the 4th.
  const both = async () => {
    await load([4, null, null, null]);
    held = [4, 7, null, 3];
    score(2, 5);
    score(3, 6);
    await wait(20_000);
  };

  it("is the only one asked about, and nothing goes until she chooses", async () => {
    await both();
    expect(asked()).toEqual(["Hole", "2par 4", "Mine", "Theirs"]);
    expect(held).toEqual([4, 7, null, 3]);
    expect(sends).toHaveLength(1);
  });

  for (const [answer, second] of [["Keep mine", 5], ["Use theirs", 7]] as const) {
    it(`${answer}: the 2nd is ${second}, and neither the 3rd nor the 4th is lost`, async () => {
      await both();
      phone.press(phone.button(answer));
      await wait(5_000);
      expect(held).toEqual([4, second, 6, 3]);
      expect(shows()).toEqual([4, second, 6, 3]);
      expect(asked()).toEqual([]);
      expect(phone.text()).toContain("Hole 4 is now 3. Check it.");
      expect(phone.kept.size, "nothing is left on the phone").toBe(0);
    });
  }
});

describe("Certify my card", () => {
  it("signs nothing the player has not seen: the club's change is shown first, and the next press signs it", async () => {
    held = [4, 4, 4, 4];
    await load(held);
    held = [4, 6, 4, 4];
    phone.press(phone.button(/Certify my card/));
    await wait(2_000);
    expect(club.signed).toEqual([]);
    expect(shows()).toEqual([4, 6, 4, 4]);
    expect(phone.text()).toContain("Hole 2 is now 6. Check it, then certify.");
    phone.press(phone.button(/Certify my card/));
    await wait(2_000);
    expect(club.signed).toHaveLength(1);
    expect(held).toEqual([4, 6, 4, 4]);
  });

  it("CONTROL: with nothing changed it signs at once", async () => {
    held = [4, 4, 4, 4];
    await load(held);
    phone.press(phone.button(/Certify my card/));
    await wait(2_000);
    expect(club.signed).toHaveLength(1);
    expect(phone.text()).toContain("Certified");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerCard } from "@/components/PlayerCard";
import { cardRevision, overwritesUnseen } from "@/lib/domain/pending-card";
import { act, pressable } from "./pressable";

/**
 * WHOSE FIGURE IS IT, WHERE THE CLUB'S AND THE PHONE'S DIFFER (the review of #1774, 13 Dec 2026, findings 1 to 4).
 *
 * The card takes its own earlier save for its own, so that nobody is asked about a hole they scored twice. These are the
 * four places that went wrong: a committee figure taken for the player's, the player's taken for the committee's, a card
 * the club holds already called unsaved, and a question that showed a figure since changed. Four holes, par 4.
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

const n = null;
let held: Card;
let signal: boolean;
let phone: Awaited<ReturnType<typeof pressable>>;
const says = (card: Card) => card.map(() => null);
const wait = async (ms: number) => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms % 1_000)));
  for (let t = 1_000; t <= ms; t += 1_000) await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
};
const score = (hole: number, v: number) => act(() => (drawn.hole as { onSet: (id: string, hole: number, v: number) => void }).onSet("ann", hole - 1, v));
/** The question, if one is open: the holes asked about, the player's figures and the club's. */
const asked = () => phone.box.all().filter((x) => x.nodeName === "TR").map((x) => x.textContent);
const load = async (from: Card) => {
  phone.show(<i />);
  phone.show(
    <PlayerCard
      stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" holes={4} pars={[4, 4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3, 4]}
      shotsPerHole={[0, 0, 0, 0]} status="entered" initialStrokes={from} initialRevision={cardRevision(from)}
    />,
  );
  await wait(0);
};

beforeEach(async () => {
  vi.useFakeTimers();
  held = [n, n, n, n];
  signal = true;
  club.signed = [];
  club.save = (strokes, revision) => {
    if (!signal) throw new TypeError("Failed to fetch");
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

it("a figure the committee put back to what it was is the committee's: it is asked about, never written over", async () => {
  await load(held);
  score(1, 5);
  await wait(5_000);
  expect(held, "CONTROL: the phone's 5 is stored").toEqual([5, n, n, n]);
  held = [4, n, n, n]; // the committee makes it a 4
  await load(held); // and the page, loaded again, shows it
  held = [5, n, n, n]; // then puts it back
  score(1, 3);
  await wait(5_000);
  expect(held).toEqual([5, n, n, n]);
  expect(asked()).toEqual(["Hole1par 4", "Mine3", "Theirs5"]);
});

it("Certify, the last hole just entered on a partner's phone too: saved and signed by the one press", async () => {
  held = [4, 4, n, n];
  await load(held);
  signal = false;
  score(3, 5);
  score(4, 6);
  await wait(1_000);
  signal = true;
  held = [4, 4, n, 6]; // the partner keeps this card as well, and has the same 6
  phone.press(phone.button(/Certify my card/));
  await wait(900);
  expect(phone.text()).not.toContain("Couldn't save");
  expect(held).toEqual([4, 4, 5, 6]);
  expect(club.signed).toHaveLength(1);
});

it("a hole the player scored twice is never put down to the committee because it changed another", async () => {
  await load(held);
  const before = [...held];
  score(2, 5);
  await wait(5_000);
  await load(before); // a page read before that save was stored
  held = [7, 5, n, n]; // and the committee has since put a 7 on the 1st
  score(2, 4);
  await wait(5_000);
  expect(asked()).toEqual([]);
  expect(held).toEqual([7, 4, n, n]);
  expect(phone.text()).toContain("changed at the club or on another phone. Hole 1 is now 7.");
  expect(phone.text()).not.toContain("Hole 2 is now");
});

it("the question shows the score on the card now, not the one it was asked with", async () => {
  await load(held);
  signal = false;
  score(2, 5);
  await wait(1_000);
  held = [n, 7, n, n];
  signal = true;
  await wait(20_000);
  expect(asked()).toEqual(["Hole2par 4", "Mine5", "Theirs7"]);
  signal = false;
  score(2, 6);
  await wait(1_000);
  expect(asked()).toEqual(["Hole2par 4", "Mine6", "Theirs7"]);
  signal = true;
  phone.press(phone.button("Keep mine"));
  await wait(5_000);
  expect(held).toEqual([n, 6, n, n]);
});

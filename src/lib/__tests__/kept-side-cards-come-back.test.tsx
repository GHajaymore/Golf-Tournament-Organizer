import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { cardConflictWords, writeWhatChanged, type CardCell } from "@/lib/domain/card-write";
import { typedKey } from "@/lib/domain/kept-typing";
import { act, pressable } from "./pressable";

/**
 * SIDES' CARDS TYPED ON SCORE ENTRY WITH NO SIGNAL COME BACK, EVERY ONE (Test Engineer, 23 Dec 2026; list N-C2C).
 *
 * The screen says "Kept on this device only" of every card typed and not saved. Opened again it must put every one of them
 * back, say each is waiting, and still hold each on the device: the club has none of them. `typed-scores-survive.test.tsx`
 * proves one card of strokes. Club staff keep more than one, and a partner in a four-ball picks up.
 *
 * Seen in a browser first: two sides' cards were kept, and only the first came back (`e2e/kept-side-cards-come-back.spec.ts`).
 *
 * Every row but the first was wrong until 23 Dec 2026: the second card, and a pick-up, were read after the screen had gone
 * back to blank. The first is the CONTROL: right before the fix too, and must stay right.
 *
 * THEN WHAT IS DONE WITH THEM (QA's gate, 23 Dec 2026). More cards come back, so more cards are sent and more old reads with
 * them. A casual round's card sends itself: friends scoring a four-ball on one phone. A staff card goes by Save: a hole the
 * club has filled since is asked about, never written over (Rule 3.3b: what a hole's score was is for people to answer).
 *
 * The real screen with its own store and effects. Only what draws the holes is stood in for, and the club, which answers as
 * `saveTeamScorecard` does: it writes by `writeWhatChanged`, and hands back the card it holds, or refuses with the newer one.
 */
type Hole = {
  cards: Record<string, (number | null)[]>;
  onSet: (id: string, hole: number, v: number | null) => void;
  pickedUp?: Record<string, boolean[]>;
  onPickUp?: (id: string, hole: number, on: boolean) => void;
};
const drawn = vi.hoisted(() => ({ now: null as null | Hole }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: Hole) => {
    drawn.now = props;
    return null;
  },
}));
type Strokes = (number | null)[];
/** What `saveTeamScorecards` is sent for one card, and what either door answers. */
type SentCard = { teamId: string; playerId: string; matchId: string; strokes: Strokes; pickedUp?: boolean[]; read?: CardCell[] };
type Answer = { ok: boolean; error?: string; stored?: CardCell[]; theirs?: CardCell[] };
type Seen = { id: string; sent: CardCell[]; read: CardCell[] | undefined };
/** `tries`: requests this device made. `sends`: those that reached the club, each with its cards. `held`: the club's rows. */
const club = vi.hoisted(() => ({ signal: true, tries: 0, sends: [] as Seen[][], held: {} as Record<string, CardCell[]> }));
const seenOf = (c: SentCard): Seen => ({ id: `${c.teamId}:${c.matchId}:${c.playerId}`, sent: c.strokes.map((v, h) => (c.pickedUp?.[h] ? "P" : v)), read: c.read });
/** One request: it reaches the club or it does not, and each card is written on its own. */
const request = (cards: SentCard[]): Answer[] => {
  club.tries += 1;
  if (!club.signal) throw new TypeError("Failed to fetch");
  const seen = cards.map(seenOf);
  club.sends.push(seen);
  return seen.map(({ id, sent, read }): Answer => {
    if (read === undefined) {
      club.held[id] = sent;
      return { ok: true };
    }
    const stored: CardCell[] = club.held[id] ?? [null, null, null, null];
    const verdict = writeWhatChanged<CardCell>({ read, sent, stored });
    if (!verdict.ok) return { ok: false, error: cardConflictWords(verdict.conflicts), theirs: stored };
    club.held[id] = verdict.card;
    return { ok: true, stored: verdict.card };
  });
};
vi.mock("@/app/actions/tournament", () => ({
  saveTeamScorecard: async (teamId: string, playerId: string, matchId: string, strokes: Strokes, pickedUp?: boolean[], read?: CardCell[]): Promise<Answer> =>
    request([{ teamId, playerId, matchId, strokes, pickedUp, read }])[0],
  saveTeamScorecards: async (cards: SentCard[]): Promise<Answer[]> => request(cards),
}));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));

const n = null;
const ANN = "t1:m1:ann";
const CAL = "t1:m1:cal";
const BLANK: CardCell[] = [n, n, n, n];
const partner = (playerId: string, playerName: string) => {
  const held = club.held[`t1:m1:${playerId}`] ?? BLANK;
  return { playerId, playerName, handicap: 0, strokes: held.map((c) => (typeof c === "number" ? c : null)), pickedUp: held.map((c) => c === "P") };
};
/** A four-ball side's two cards, as the club holds them now: blank until something is saved. */
const screen = (casual: boolean) => (
  <TeamEntryClient
    casual={casual} stageId="r1" round="Four-Ball" note="" pickUp pars={[4, 4, 4, 4]} strokeIndex={[1, 2, 3, 4]} holes={4}
    teams={[{ teamId: "t1", teamName: "Oaks", matchId: "m1", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0, cards: [partner("ann", "Ann Zz"), partner("cal", "Cal Zz")] }]}
  />
);

let phone: Awaited<ReturnType<typeof pressable>>;
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
/** The screen drawn afresh, which is what a reload is: the device's store is all that carries over. */
const open = async (casual = false) => {
  phone.show(<i />);
  phone.show(screen(casual));
  await settle();
};
/** The page is closed. A casual card tries once more as it goes, so the signal is as it was until that has been answered. */
const closeThePage = async () => {
  phone.show(<i />);
  await settle();
};
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const press = async (name: string | RegExp) => {
  phone.press(phone.button(name));
  await settle();
};
const enter = (id: string, hole: number, v: number) => act(() => drawn.now!.onSet(id, hole - 1, v));
const pickUp = (id: string, hole: number) => act(() => drawn.now!.onPickUp!(id, hole - 1, true));
/** What the device holds of a card, or null: the only copy there is while the club has nothing. */
const onTheDevice = (id: string) => {
  const raw = phone.kept.get(typedKey("r1", id));
  return raw ? (JSON.parse(raw) as { cells: CardCell[] }).cells : null;
};

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(club, { signal: true, tries: 0, sends: [], held: {} });
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  await open();
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("sides' cards typed with no signal, and the page opened again", () => {
  it("CONTROL: one card of strokes: back on the screen, said to be waiting, still on the device", async () => {
    enter(ANN, 1, 5);
    await settle();
    await open();
    expect(drawn.now!.cards[ANN]).toEqual([5, n, n, n]);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole). Kept on this device only.");
    expect(onTheDevice(ANN)).toEqual([5, n, n, n]);
  });

  it("two partners' cards: BOTH are back, both are said to be waiting, and both are still on the device", async () => {
    enter(ANN, 1, 5);
    enter(CAL, 1, 4);
    enter(CAL, 2, 6);
    await settle();
    expect(phone.text(), "CONTROL: both cards are said to be kept").toContain("Not saved yet: Ann Zz (1 hole), Cal Zz (2 holes). Kept on this device only.");
    expect([onTheDevice(ANN), onTheDevice(CAL)], "CONTROL: both cards are on the device").toEqual([[5, n, n, n], [4, 6, n, n]]);
    await open();
    expect(drawn.now!.cards[ANN], "CONTROL: the first card is back").toEqual([5, n, n, n]);
    expect(drawn.now!.cards[CAL], "the second card came back blank").toEqual([4, 6, n, n]);
    expect(phone.text(), "a card not at the club is not said to be waiting").toContain("Not saved yet: Ann Zz (1 hole), Cal Zz (2 holes).");
    expect(onTheDevice(CAL), "the only copy of the second card was taken off the device").toEqual([4, 6, n, n]);
  });

  it("one card with a ball picked up on the 2nd: back as picked up, said to be waiting, still on the device", async () => {
    enter(ANN, 1, 5);
    pickUp(ANN, 2);
    await settle();
    expect(onTheDevice(ANN), "CONTROL: the pick-up is on the device").toEqual([5, "P", n, n]);
    await open();
    expect(drawn.now!.cards[ANN][0], "CONTROL: the 5 on the 1st is back").toBe(5);
    expect(drawn.now!.pickedUp![ANN], "the pick-up on the 2nd is gone, so the hole reads as not played").toEqual([false, true, false, false]);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (2 holes).");
    expect(onTheDevice(ANN), "the only record of the pick-up was taken off the device").toEqual([5, "P", n, n]);
  });
});

/** Two partners' cards typed on one phone with no signal, tried once, and the page closed. By hand: Ann 5 - - -, Cal 4 6 - -. */
const twoCardsKeptByFriends = async () => {
  await open(true);
  club.signal = false;
  enter(ANN, 1, 5);
  enter(CAL, 1, 4);
  enter(CAL, 2, 6);
  await wait(1000);
  expect(club.tries, "CONTROL: the casual card never tried to send itself").toBeGreaterThan(0);
  expect(club.held, "CONTROL: something reached the club with no signal").toEqual({});
  expect([onTheDevice(ANN), onTheDevice(CAL)], "CONTROL: both cards are on the device").toEqual([[5, n, n, n], [4, 6, n, n]]);
  await closeThePage();
  Object.assign(club, { tries: 0, sends: [] });
};

describe("a casual round: friends score a four-ball on one phone, with no signal, and open the page again", () => {
  it("the signal is back: BOTH cards go by themselves, once each and in one send, and nothing is left on the phone", async () => {
    await twoCardsKeptByFriends();
    club.signal = true;
    await open(true);
    expect(drawn.now!.cards[ANN], "CONTROL: the first card is back").toEqual([5, n, n, n]);
    expect(drawn.now!.cards[CAL], "the second card came back blank").toEqual([4, 6, n, n]);
    expect(club.sends, "CONTROL: nothing has gone yet, so what goes next is what came back").toEqual([]);
    await wait(3000);
    expect(club.held, "the club does not hold both partners' holes").toEqual({ [ANN]: [5, n, n, n], [CAL]: [4, 6, n, n] });
    expect(club.sends, "the two cards did not go once each, in one send").toEqual([
      [{ id: ANN, sent: [5, n, n, n], read: BLANK }, { id: CAL, sent: [4, 6, n, n], read: BLANK }],
    ]);
    expect([onTheDevice(ANN), onTheDevice(CAL)], "a card the club holds is still kept on the phone").toEqual([null, null]);
    expect(phone.text()).not.toContain("Not saved");
    // Leaving sends what is left, and nothing is.
    await closeThePage();
    expect(club.sends.length, "leaving sent a card again").toBe(1);
  });

  it("still no signal: it tries, the club holds nothing, and both cards are on the screen and on the phone, said to be waiting", async () => {
    await twoCardsKeptByFriends();
    await open(true);
    await wait(3000);
    expect(club.tries, "CONTROL: it never tried").toBeGreaterThan(0);
    expect(club.held).toEqual({});
    expect([drawn.now!.cards[ANN], drawn.now!.cards[CAL]], "the second card came back blank").toEqual([[5, n, n, n], [4, 6, n, n]]);
    expect([onTheDevice(ANN), onTheDevice(CAL)], "the only copy of a card was taken off the phone").toEqual([[5, n, n, n], [4, 6, n, n]]);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole), Cal Zz (2 holes). Kept on this device only.");
  });
});

describe("a kept card opened again after the club has filled the same hole", () => {
  /**
   * Club staff keep Ann's 4 and Cal's 5 on the 1st, each typed over a blank. Cal's 1st is then saved as 6 from another
   * phone. By hand: nobody disputes Ann's 4, so it goes. Cal's 1st has two answers and neither is this screen's to choose.
   */
  it("the SECOND card: Save leaves the club's 6 alone and asks about that card; Use theirs takes the 6", async () => {
    enter(ANN, 1, 4);
    enter(CAL, 1, 5);
    await settle();
    expect([onTheDevice(ANN), onTheDevice(CAL)], "CONTROL: both cards are on the device").toEqual([[4, n, n, n], [5, n, n, n]]);
    club.held[CAL] = [6, n, n, n];
    await open();
    expect(drawn.now!.cards[ANN], "CONTROL: the first card is back").toEqual([4, n, n, n]);
    expect(drawn.now!.cards[CAL], "the 5 typed on the second card is gone from the screen").toEqual([5, n, n, n]);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole), Cal Zz (1 hole). Kept on this device only.");

    await press(/Save scores/);
    expect(club.held[CAL], "the club's 6 was written over and nobody was asked").toEqual([6, n, n, n]);
    expect(phone.text(), "nobody was asked about the second card").toContain("Cal Zz: This card changed while you had it open");
    expect(club.held[ANN], "the first card, which nobody disputes, did not go").toEqual([4, n, n, n]);
    expect(drawn.now!.cards[CAL], "the 5 was taken off the screen before anybody answered").toEqual([5, n, n, n]);
    expect([onTheDevice(ANN), onTheDevice(CAL)], "until it is answered the 5 is kept, and Ann's 4 is at the club").toEqual([null, [5, n, n, n]]);

    await press("Use theirs");
    expect(drawn.now!.cards[CAL]).toEqual([6, n, n, n]);
    expect(club.held[CAL]).toEqual([6, n, n, n]);
    expect(onTheDevice(CAL), "answered, and the 5 is still kept to come back again").toBeNull();
    expect(phone.text()).not.toContain("Not saved yet");
  });
});

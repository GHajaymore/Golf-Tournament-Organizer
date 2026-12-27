import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType, ReactElement } from "react";
import { GroupScoring } from "@/components/GroupScoring";
import { KeptCards, type RoundCardDoor, type RoundCardSent } from "@/components/KeptCards";
import { KeptRoundCards } from "@/components/KeptRoundCards";
import { PlayGroupPart } from "@/components/PlayGroupPart";
import { CERTIFIED_CARD_REFUSAL, KEPT_COPY_CERTIFIED_WORDS } from "@/lib/domain/card-approval";
import { clearedByTheClubWords } from "@/lib/domain/card-write";
import { strandedCardsFor, type RoundCardsOnThePage } from "@/lib/domain/kept-copies";
import {
  clubHeldKey,
  forgetStrokeCopy,
  madeByKey,
  mayHaveKept,
  notTakenKey,
  pendingKey,
  pressOrderKey,
  strokeCardKeptAs,
  unansweredKey,
  type CardsKeptBy,
  type KeptReader,
} from "@/lib/domain/pending-card";
import type { KeptHole } from "@/lib/domain/phone-card";
import { act, pressable } from "./pressable";
import { readSource } from "./source";

/**
 * A PARTNER'S SCORES ON A PHONE THAT DRAWS NO CARD FOR THEM NOW (24 Dec 2026).
 *
 * Ann keeps Bea's card with no signal; the desk moves Bea. Ann's page is drawn again without her, and only a card on the screen sent its
 * copy. So each copy says whose it is and who made it (`madeByKey`), one finder reads that (`strandedCardsFor`), and the list above the
 * page sends it once, as it was made (`KeptCards`). What the club then does is `scores-for-a-player-no-longer-in-the-group.audit.test.ts`;
 * the walk is its browser spec. Here: which copies are found, for whom, and what becomes of one for every answer there is.
 */
const drawn = vi.hoisted(() => ({ now: null as null | { onSet: (id: string, hole: number, v: number | null) => void } }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: NonNullable<typeof drawn.now>) => {
    drawn.now = props;
    return null;
  },
}));
const marker = vi.hoisted(() => ({ sends: 0, says: null as null | { refused?: string; certified?: "minutes"; forGood?: true; waits?: true; clearedByTheClub?: true; disputed?: number[]; conflict?: object } }));
vi.mock("@/app/actions/tournament", () => ({
  // The club's door for the card on the screen: no signal, or refused in words.
  saveScorecard: async () => {
    marker.sends += 1;
    if (!marker.says) throw new TypeError("Failed to fetch");
    return { ok: false, conflict: { strokes: [null, null, null], pickUps: [null, null, null], revision: "zz" }, ...marker.says };
  },
}));
// The other parts of a group's round, which reach the round code's doors: not asked about here.
vi.mock("@/components/PlayGroupKeeping", () => ({ EndCheckPanel: () => null, FollowRefresh: () => null, GroupCardFollow: () => null, KeepingBar: () => null }));
const router = vi.hoisted(() => ({ refreshed: 0 }));
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh: () => void (router.refreshed += 1) }) }));

/** My card's list is a file of its own: asked for when it is first drawn, as Next asks, and there once it has come. */
const file = vi.hoisted(() => ({ asked: [] as Promise<unknown>[] }));
vi.mock("next/dynamic", async () => {
  const { createElement: h, useEffect, useState } = await import("react");
  type Part = ComponentType<Record<string, unknown>>;
  return {
    default: (load: () => Promise<Part>) =>
      function Later(props: Record<string, unknown>) {
        const [part, setPart] = useState<{ is: Part } | null>(null);
        useEffect(() => void file.asked.push(load().then((is) => setPart({ is }))), []);
        return part ? h(part.is, props) : null;
      },
  };
});

const n = null;
const ANN: CardsKeptBy = { door: "me", eventId: "zz-e1", playerId: "ann", round: "Round 1" };
const ANN_BY_CODE: CardsKeptBy = { ...ANN, door: "code" };
const reads = (playerId: string, eventId = "zz-e1"): KeptReader => ({ door: "me", eventId, playerId });
const byCode = (playerId: string, stageId = "r1"): KeptReader => ({ door: "code", eventId: "zz-e1", stageId, playerId });
/** Ann's page as it is now: her own card, and Bea on it no more. */
const WITHOUT_BEA: RoundCardsOnThePage = { stageId: "r1", drawn: ["ann", "cat"] };
const SIX_SEVEN: KeptHole[] = ["H6", "H7", n];
/** The order of two presses, one on each of holes 1 and 2. */
const ORDER = { p: "zzpage0001", seen: 0, n: [1, 2, n] };

/* ── The phone ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

function storeOver(kept: Map<string, string>) {
  return {
    get length() {
      return kept.size;
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, String(v)),
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
  };
}
const FIVE_KEYS = [pendingKey, clubHeldKey, madeByKey, unansweredKey, pressOrderKey];
/** What a phone holds for one card it made, as `usePendingCard` and `useClubCard` leave it. */
function lay(kept: Map<string, string>, by: CardsKeptBy | null, card = { stageId: "r1", playerId: "bea", name: "zz-Bea", firstHole: 1 }): void {
  const { stageId, playerId } = card;
  kept.set(pendingKey(stageId, playerId), JSON.stringify(SIX_SEVEN));
  kept.set(clubHeldKey(stageId, playerId), JSON.stringify([n, n, n]));
  kept.set(unansweredKey(stageId, playerId), "[]");
  kept.set(pressOrderKey(stageId, playerId), JSON.stringify({ card: SIX_SEVEN, from: ORDER }));
  const says = strokeCardKeptAs(by, card);
  if (says) kept.set(madeByKey(stageId, playerId), JSON.stringify({ v: 1, ...says, names: null, copy: null, words: "", at: "" }));
}

describe("which copies are found, and for whom", () => {
  const found = (reader: KeptReader, page: RoundCardsOnThePage, kept: Map<string, string>) => strandedCardsFor(reader, page, storeOver(kept));

  it("the copy for a player the page draws no card for: whose, what it holds, what the page had read, and the order of its presses", () => {
    const kept = new Map<string, string>();
    lay(kept, ANN);
    expect(found(reads("ann"), WITHOUT_BEA, kept)).toEqual([
      {
        key: pendingKey("r1", "bea"),
        stageId: "r1",
        playerId: "bea",
        kept: expect.objectContaining({ by: { door: "me", eventId: "zz-e1", playerId: "ann", stageId: "r1" }, kind: "card", matchId: "bea", holder: "zz-Bea", round: "Round 1", firstHole: 1 }),
        card: SIX_SEVEN,
        read: [n, n, n],
        from: ORDER,
      },
    ]);
  });

  it("not one the page draws a card for: that card sends it, and two would", () => {
    const kept = new Map<string, string>();
    lay(kept, ANN);
    expect(found(reads("ann"), { stageId: "r1", drawn: ["ann", "bea"] }, kept)).toEqual([]);
  });

  it("a page of another round leaves it; a page with no card at all asks about every round", () => {
    const kept = new Map<string, string>();
    lay(kept, ANN);
    expect(found(reads("ann"), { stageId: "r2", drawn: ["ann"] }, kept)).toEqual([]);
    expect(found(reads("ann"), { stageId: null, drawn: [] }, kept)).toHaveLength(1);
  });

  it("only for whoever made it: not another player on the same phone, nor another tournament", () => {
    const kept = new Map<string, string>();
    lay(kept, ANN);
    expect(found(reads("cat"), { stageId: "r1", drawn: ["cat"] }, kept)).toEqual([]);
    expect(found(reads("bea"), { stageId: "r1", drawn: ["bea"] }, kept), "Bea herself, whose card it is").toEqual([]);
    expect(found(reads("ann", "zz-e2"), WITHOUT_BEA, kept)).toEqual([]);
  });

  it("a round code opens what its own round and name kept by code, and never what somebody signed in kept", () => {
    const kept = new Map<string, string>();
    lay(kept, ANN_BY_CODE);
    expect(found(byCode("ann"), WITHOUT_BEA, kept)).toHaveLength(1);
    expect(found(byCode("ann", "r2"), { stageId: "r2", drawn: ["ann"] }, kept)).toEqual([]);
    expect(found(reads("ann"), WITHOUT_BEA, kept), "she signs in on the same phone").toHaveLength(1);
    const signedIn = new Map<string, string>();
    lay(signedIn, ANN);
    expect(found(byCode("ann"), WITHOUT_BEA, signedIn)).toEqual([]);
  });

  it("one with no record of who made it is left alone, and so is anything that cannot be read", () => {
    const kept = new Map<string, string>();
    lay(kept, null);
    expect(found(reads("ann"), WITHOUT_BEA, kept), "a copy from before there was a record").toEqual([]);
    expect(kept.has(pendingKey("r1", "bea"))).toBe(true);
    for (const [at, raw] of [[madeByKey("r1", "bea"), "not json"], [pendingKey("r1", "bea"), "not json"], [pendingKey("r1", "bea"), '{"strokes":[]}']]) {
      const torn = new Map<string, string>();
      lay(torn, ANN);
      torn.set(at, raw);
      expect(found(reads("ann"), WITHOUT_BEA, torn), `${at} holds ${raw}`).toEqual([]);
    }
  });

  it("a match's copy is not one of these, whatever stands beside it", () => {
    const kept = new Map<string, string>();
    lay(kept, ANN, { stageId: "r1", playerId: "match-a:m1", name: "zz-Bea", firstHole: 1 });
    expect(found(reads("ann"), WITHOUT_BEA, kept)).toEqual([]);
  });

  it("an order made with another card is not this one's, and a card with no read says so", () => {
    const kept = new Map<string, string>();
    lay(kept, ANN);
    kept.set(pressOrderKey("r1", "bea"), JSON.stringify({ card: ["H6", n, n], from: ORDER }));
    kept.delete(clubHeldKey("r1", "bea"));
    expect(found(reads("ann"), WITHOUT_BEA, kept)[0]).toMatchObject({ read: null, from: undefined });
  });
});

describe("whether a phone may hold anything for the list, asked before its file is fetched", () => {
  const asks = (drawn: readonly string[], ...keys: string[]) => mayHaveKept(drawn, storeOver(new Map(keys.map((key) => [key, "{}"]))));

  it("a copy made for a player the page draws no card for, or an answer still to be read; and not the cards the page draws", () => {
    expect(asks(["ann", "cat"], madeByKey("r1", "ann"), madeByKey("r1", "bea"))).toBe(true);
    expect(asks([], madeByKey("r2", "ann")), "a page with no card to draw").toBe(true);
    expect(asks(["ann", "bea"], notTakenKey("r1", "bea")), "an answer is read there whoever is drawn").toBe(true);
    expect(asks(["ann", "bea"], madeByKey("r1", "ann"), madeByKey("r1", "bea"), pendingKey("r1", "bea"))).toBe(false);
    expect(asks(["ann"], pendingKey("r1", "bea"), "zz-another-site")).toBe(false);
    expect(asks([])).toBe(false);
  });

  it("nothing the list would find is missed by it", () => {
    const kept = new Map<string, string>();
    lay(kept, ANN);
    for (const drawn of [["ann", "cat"], ["ann", "bea"], []]) {
      const finds = strandedCardsFor(reads("ann"), { stageId: "r1", drawn }, storeOver(kept)).length > 0;
      expect(mayHaveKept(drawn, storeOver(kept)), String(drawn)).toBe(finds);
    }
  });
});

describe("what goes with a copy", () => {
  it("one list: the copy and the four things beside it, for that player and round, and nothing else", () => {
    const kept = new Map<string, string>();
    lay(kept, ANN);
    lay(kept, ANN, { stageId: "r1", playerId: "cat", name: "zz-Cat", firstHole: 1 });
    lay(kept, ANN, { stageId: "r2", playerId: "bea", name: "zz-Bea", firstHole: 1 });
    const others = [...kept.keys()].filter((key) => !FIVE_KEYS.some((of) => of("r1", "bea") === key));
    forgetStrokeCopy("r1", "bea", storeOver(kept));
    expect([...kept.keys()]).toEqual(others);
    expect(others, "CONTROL: the other two copies are there to be left").toHaveLength(10);
  });

  it("a page that does not say who keeps the card writes no record, so nothing is said for somebody it is not", () => {
    expect(strokeCardKeptAs(null, { stageId: "r1", playerId: "bea", name: "zz-Bea", firstHole: 1 })).toBeNull();
    expect(strokeCardKeptAs(ANN, { stageId: "r1", playerId: "bea", name: "", firstHole: 10 })).toMatchObject({ holder: null, firstHole: 10 });
  });
});

/* ── On the screen ─────────────────────────────────────────────────────────────────────────────────────────────────── */

let phone: Awaited<ReturnType<typeof pressable>>;
let sent: RoundCardSent[];
let answers: Awaited<ReturnType<RoundCardDoor>> | "no signal";
const send: RoundCardDoor = async (card) => {
  sent.push(card);
  if (answers === "no signal") throw new TypeError("Failed to fetch");
  return answers;
};
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const list = (reader: KeptReader | null = reads("ann"), page: RoundCardsOnThePage | null = WITHOUT_BEA) => (
  <KeptCards reader={reader} zone="Europe/London" locale="en-GB" cards={page ? { ...page, send } : undefined} />
);
/** The page opened anew: what was on the screen is gone, and the phone is read again. */
const open = async (page = list()) => {
  phone.show(<i />);
  phone.show(page);
  await wait(1_000);
};
const left = () => FIVE_KEYS.map((of) => of("r1", "bea")).filter((key) => phone.kept.has(key));

const NOT_SENT = "Not sent yet: on this phone only";
const TOLD = "Not saved: the club has been told";
const WORDS = "zz-Bea is in another group now, so holes 1 and 2 were not saved on their card. The club has been told the scores.";
const HIDDEN = "The club has hidden the tee sheet for this round, so zz-Bea's scores cannot be sent yet. They are kept on this phone and will be sent when the tee sheet is shown again.";
const HELD = "Scores, hole 1: 6, hole 2: 7.";
/** What the door says of a round the club cleared, to the player whose card it is. */
const CLEARED = clearedByTheClubWords([{ index: 0, mine: 6, now: null }, { index: 1, mine: 7, now: null }]);
/**
 * And what the list says of it (golf ruling, 25 Dec 2026, L1), where the page draws no card to enter it on: whose card it was, the holes
 * of it on this phone, and who can enter them. Whole, as it was ruled.
 */
const BEAS_CLEARED = "The club cleared zz-Bea's card for this round. The scores on this phone for holes 1 and 2 are not on it. If they belong to the round being played now, the organizer can enter them.";
/** The door's own words, on a phone that has no such card: whose card it is not, and a press there is nowhere to make. */
const notThePlayersOwn = (): void => {
  for (const words of ["your card", "Your scores", "Enter them again", "Enter it again"]) expect(phone.text(), "the scorer was told it as if the card were hers").not.toContain(words);
};

beforeEach(async () => {
  vi.useFakeTimers();
  sent = [];
  answers = "no signal";
  marker.sends = 0;
  file.asked = [];
  marker.says = null;
  router.refreshed = 0;
  drawn.now = null;
  phone = await pressable(<i />);
  Object.defineProperty(globalThis, "localStorage", { value: storeOver(phone.kept), configurable: true, writable: true });
});
afterEach(() => {
  phone.close();
  vi.useRealTimers();
});

describe("a card made on the scorer's phone, and its player gone from the page", () => {
  const group = (keptBy: CardsKeptBy | null) => (
    <GroupScoring
      stageId="r1" holes={3} pars={[4, 4, 4]} yards={[]} strokeIndex={[]} me={{ id: "ann", name: "zz-Ann" }} myStrokes={[4, 4, 4]} onSetMine={() => {}} mySeenOn={() => null}
      mySync={["sent", "sent", "sent"]} holding={() => false} keptBy={keptBy}
      partners={[{ id: "bea", name: "zz-Bea", strokes: [n, n, n], revision: "zz", writeNo: 0 }]}
    />
  );
  const enters = async (keptBy: CardsKeptBy | null) => {
    phone.show(group(keptBy));
    await wait(0);
    act(() => drawn.now!.onSet("bea", 0, 6));
    act(() => drawn.now!.onSet("bea", 1, 7));
    await wait(1_000);
    expect(marker.sends, "CONTROL: the card tried to go").toBeGreaterThan(0);
  };

  it("answered for good while its card is still open: it goes from the phone, is not tried again, and the answer is there on the next page", async () => {
    marker.says = { refused: WORDS, forGood: true };
    await enters(ANN);
    expect(left(), "the club has the figures, and the phone still holds the card").toEqual([]);
    const tried = marker.sends;
    await wait(120_000);
    phone.heard("online");
    await wait(1_000);
    expect(marker.sends, "it was sent again").toBe(tried);
    await open();
    expect(phone.text()).toContain(TOLD);
    expect(phone.text()).toContain(WORDS);
    expect(sent).toHaveLength(0);
  });

  it("told to wait while its card is still open: it stays on the phone, and goes when the signal is back, never on a clock", async () => {
    marker.says = { refused: HIDDEN, waits: true };
    await enters(ANN);
    const tried = marker.sends;
    await wait(120_000);
    expect(marker.sends, "it was sent again on a clock").toBe(tried);
    expect(left()).toContain(pendingKey("r1", "bea"));
    phone.heard("online");
    await wait(1_000);
    expect(marker.sends).toBe(tried + 1);
  });

  it("is found again and sent once, as it was made, with the order of its presses", async () => {
    await enters(ANN);
    answers = { ok: false, error: WORDS, forGood: true };
    await open();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ stageId: "r1", playerId: "bea", by: "ann", card: [6, 7, n], read: [n, n, n], pickUps: [false, false, n], readPickUps: [n, n, n] });
    expect(sent[0].from?.n.map((press) => press !== null), "holes 1 and 2 were pressed, and the third was not").toEqual([true, true, false]);
    expect(phone.text()).toContain(WORDS);
    expect(left(), "the club has the figures, and the phone still holds the card").toEqual([]);
  });

  it("CONTROL: a page that does not say who keeps it leaves a copy nobody finds", async () => {
    await enters(null);
    await open();
    expect(sent).toHaveLength(0);
    expect(phone.kept.has(pendingKey("r1", "bea")), "and it is not thrown away either").toBe(true);
  });

  /** The list's file has come, and what it then sends has been answered. */
  const arrives = async () => {
    await wait(0);
    await act(async () => void (await Promise.all(file.asked)));
    await wait(1_000);
  };
  /** My card itself, with the list above it and `under` in the page's place. */
  const myCard = async (drawnThere: string[], under: ReactElement) => {
    phone.show(<i />);
    phone.show(<KeptRoundCards reader={reads("ann")} zone="Europe/London" locale="en-GB" cards={{ stageId: "r1", drawn: drawnThere }}>{under}</KeptRoundCards>);
    await arrives();
  };

  it("My card asks for the list's file only where the phone holds something for it, and then sends through the signed-in door", async () => {
    lay(phone.kept, ANN);
    await myCard(["ann", "bea"], <b>zz-the card</b>);
    expect(file.asked, "a phone with only its own cards waiting paid for a list it does not draw").toHaveLength(0);
    expect(phone.text()).toBe("zz-the card");
    marker.says = { refused: WORDS, forGood: true };
    await myCard(["ann", "cat"], <b>zz-the card</b>);
    expect(file.asked).toHaveLength(1);
    expect(marker.sends).toBe(1);
    expect(left()).toEqual([]);
    expect(phone.text()).toContain(TOLD);
    expect(phone.text(), "the answer stands above the card").toMatch(/Got it.*zz-the card$/);
  });

  it("and what the signed-in door says of a round the club cleared reaches the list", async () => {
    lay(phone.kept, ANN);
    marker.says = { clearedByTheClub: true, disputed: [1, 2], conflict: { strokes: [n, n, n], pickUps: [n, n, n], revision: "zz", words: CLEARED } };
    await myCard(["ann", "cat"], <b>zz-the card</b>);
    expect(phone.text()).toContain(BEAS_CLEARED);
    expect(phone.text()).toContain(HELD);
    notThePlayersOwn();
  });

  it("and what it says of a card certified since does, in the list's words: there is no Change my card there to press", async () => {
    lay(phone.kept, ANN);
    marker.says = { refused: CERTIFIED_CARD_REFUSAL, certified: "minutes" };
    await myCard(["ann", "cat"], <b>zz-the card</b>);
    expect(phone.text()).toContain(KEPT_COPY_CERTIFIED_WORDS);
    expect(phone.text()).not.toContain("Change my card");
  });

  it("and for a card the club answers for on the page that is open, at once", async () => {
    await myCard(["ann", "bea"], group(ANN));
    expect(file.asked).toHaveLength(0);
    marker.says = { refused: WORDS, forGood: true };
    act(() => drawn.now!.onSet("bea", 0, 6));
    await wait(1_000);
    await arrives();
    expect(file.asked).toHaveLength(1);
    for (const words of [TOLD, WORDS]) expect(phone.text()).toContain(words);
  });
});

describe("what becomes of it, for every answer", () => {
  beforeEach(() => lay(phone.kept, ANN));

  it("the club has the figures: said once, there after a reload, never sent again, and gone at Got it", async () => {
    answers = { ok: false, error: WORDS, forGood: true };
    await open();
    for (const words of [TOLD, "zz-Bea, Round 1", WORDS]) expect(phone.text().split(words)).toHaveLength(2);
    expect(phone.text(), "it reads as still to be sent").not.toContain(NOT_SENT);
    expect(left()).toEqual([]);
    await open();
    expect(phone.text(), "the answer went with the page").toContain(WORDS);
    phone.press(phone.button("Got it"));
    await open();
    await wait(60_000);
    expect(phone.text()).toBe("");
    expect(sent).toHaveLength(1);
    expect(phone.kept.has(notTakenKey("r1", "bea"))).toBe(false);
  });

  it("the tee sheet is only hidden: it says so and no more, stays on the phone, and goes when the signal is back or the page is opened, never on a clock", async () => {
    answers = { ok: false, error: HIDDEN, waits: true };
    await open();
    for (const words of [NOT_SENT, "zz-Bea, Round 1", HIDDEN, HELD]) expect(phone.text()).toContain(words);
    expect(left()).toHaveLength(FIVE_KEYS.length);
    await wait(120_000);
    expect(sent, "it was sent again on a clock").toHaveLength(1);
    phone.heard("online");
    await wait(1_000);
    expect(sent).toHaveLength(2);
    answers = { ok: true, card: [6, 7, n], pickUps: [false, false, n] };
    await open();
    expect(phone.text()).toContain("The club saved zz-Bea's scores for holes 1 and 2.");
    expect(left()).toEqual([]);
  });

  it("the club took it: said until Got it, which draws the page again", async () => {
    answers = { ok: true, card: [6, 7, n], pickUps: [false, false, n] };
    await open();
    for (const words of ["Saved: the club has it", "zz-Bea, Round 1", "The club saved zz-Bea's scores for holes 1 and 2."]) expect(phone.text()).toContain(words);
    expect(left()).toEqual([]);
    phone.press(phone.button("Got it"));
    expect(router.refreshed).toBe(1);
    expect(phone.text()).toBe("");
  });

  it("all but a hole somebody has scored since: that hole is named", async () => {
    answers = { ok: true, card: [6, 5, n], pickUps: [false, false, n], notIn: [2] };
    await open();
    expect(phone.text()).toContain("Saved, but not every hole");
    expect(phone.text()).toContain("Your 7 is not on the card.");
    expect(left()).toEqual([]);
  });

  it("somebody else has scored one of its holes, and it is not taken: it stays, and says why", async () => {
    answers = { ok: false, card: [5, n, n], pickUps: [false, n, n] };
    await open();
    expect(phone.text()).toContain("Somebody else has scored one of these holes since.");
    expect(phone.text()).toContain(HELD);
    expect(left()).toHaveLength(FIVE_KEYS.length);
  });

  /** What a door answers for these holes of a card the club cleared: its words, made for the player whose card it is, and the mark. */
  const clearedOn = (...holes: number[]): Awaited<ReturnType<RoundCardDoor>> => ({
    ok: false,
    error: clearedByTheClubWords(holes.map((hole) => ({ index: hole - 1, mine: SIX_SEVEN[hole - 1] === "H6" ? 6 : 7, now: null }))),
    clearedByTheClub: true,
    disputed: holes,
    card: [n, n, n],
    pickUps: [n, n, n],
  });

  it("the club cleared the round meanwhile: whose card it cleared, never \"your card\" nor \"somebody else\", and it is kept to be read and not sent again", async () => {
    answers = clearedOn(1, 2);
    expect(answers.error, "CONTROL: the door's own words are for the player whose card it is").toContain("The club cleared your card for this round.");
    await open();
    for (const words of ["Not saved: kept on this phone only", "zz-Bea, Round 1", BEAS_CLEARED, HELD, "It will not be sent again."]) expect(phone.text()).toContain(words);
    expect(phone.text()).not.toContain("Somebody else");
    notThePlayersOwn();
    await open();
    await wait(60_000);
    expect(sent, "a cleared round takes it no better the second time").toHaveLength(1);
    expect(phone.text(), "and it is said again whenever the page is opened").toContain(BEAS_CLEARED);
    expect(phone.text()).toContain(HELD);
  });

  it("the card was certified meanwhile: nothing was saved, the committee is named and no button that is not here, and the scores are kept to be read", async () => {
    answers = { ok: false, error: CERTIFIED_CARD_REFUSAL, certified: "minutes" };
    await open();
    for (const words of ["Not saved: kept on this phone only", "zz-Bea, Round 1", KEPT_COPY_CERTIFIED_WORDS, HELD]) expect(phone.text()).toContain(words);
    expect(phone.text()).not.toContain("Change my card");
  });

  it("one hole of it: said as one", async () => {
    answers = clearedOn(2);
    await open();
    expect(phone.text()).toContain("The club cleared zz-Bea's card for this round. The score on this phone for hole 2 is not on it. If it belongs to the round being played now, the organizer can enter it.");
    notThePlayersOwn();
  });

  it("a copy that holds no name: that player's card, and no other", async () => {
    phone.kept.clear();
    lay(phone.kept, ANN, { stageId: "r1", playerId: "bea", name: "", firstHole: 1 });
    answers = clearedOn(1, 2);
    await open();
    expect(phone.text()).toContain("The club cleared that player's card for this round. The scores on this phone for holes 1 and 2 are not on it.");
    notThePlayersOwn();
  });

  it("the reader's own copy, on a page that draws no card for them: their card, and still nothing to press", async () => {
    phone.kept.clear();
    lay(phone.kept, ANN, { stageId: "r1", playerId: "ann", name: "zz-Ann", firstHole: 1 });
    answers = clearedOn(1, 2);
    await open(list(reads("ann"), { stageId: null, drawn: [] }));
    expect(phone.text()).toContain("The club cleared your card for this round. The scores on this phone for holes 1 and 2 are not on it. If they belong to the round being played now, the organizer can enter them.");
    expect(phone.text(), "there is no card here to enter them on").not.toContain("Enter them again");
  });

  it("no signal: it says it is being sent, stays, and is tried again by itself", async () => {
    await open();
    expect(phone.text()).toContain("This phone holds scores entered for zz-Bea, who is not on your card page now. The club does not have them yet. They are being sent to the club.");
    expect(phone.text()).toContain(HELD);
    await wait(40_000);
    expect(sent.length).toBeGreaterThan(1);
    expect(sent.every((card) => JSON.stringify(card) === JSON.stringify(sent[0])), "a later try is another card").toBe(true);
    expect(left()).toHaveLength(FIVE_KEYS.length);
  });

  it("refused in plain words, with the club told of nothing: the scores are written out and kept until they are removed", async () => {
    answers = { ok: false, error: "You can only keep score for yourself and the group you were drawn with." };
    await open();
    for (const words of ["Not saved: kept on this phone only", "zz-Bea, Round 1", "You can only keep score for yourself", HELD, "It will not be sent again."]) expect(phone.text()).toContain(words);
    expect(left(), "it is still in the queue, and goes with every opening").toEqual([]);
    await open();
    await wait(60_000);
    expect(sent).toHaveLength(1);
    expect(phone.text()).toContain(HELD);
  });
});

describe("who is shown it", () => {
  it("nobody but the one who made it, and no page that draws the player's card or is not about cards", async () => {
    lay(phone.kept, ANN);
    for (const page of [list(null), list(reads("cat"), { stageId: "r1", drawn: ["cat"] }), list(reads("ann"), { stageId: "r1", drawn: ["ann", "bea"] }), list(reads("ann"), null)]) {
      await open(page);
      expect(phone.text()).toBe("");
    }
    expect(sent).toHaveLength(0);
    expect(left()).toHaveLength(FIVE_KEYS.length);
    await open();
    expect(sent, "CONTROL: it was there to be found").toHaveLength(1);
  });

  it("an answer about a card is listed where cards are, and not with the matches", async () => {
    lay(phone.kept, ANN);
    answers = { ok: false, error: WORDS, forGood: true };
    await open();
    await open(list(reads("ann"), null));
    expect(phone.text()).toBe("");
    await open();
    expect(phone.text()).toContain(WORDS);
  });
});

/**
 * THE PAGES SAY IT. Each piece above takes "nobody says" for an answer, and is then as silent as it was: a prop dropped on the way is a
 * score lost with every test above green.
 */
describe("the pages say who keeps the cards, and which of them they draw", () => {
  const my = readSource("src", "app", "(player)", "me", "card", "page.tsx");
  const tag = (src: string, name: string): string => src.split(`<${name}`)[1]?.split("/>")[0] ?? "";

  it("My card, above the card and above every reason there is none", () => {
    expect(tag(my, "PlayerCard")).toMatch(/\beventId=\{state\.event\.id\}/);
    expect(my).toMatch(/<KeptRoundCards [^\n]*\bcards=\{cards\}>\{page\}<\/KeptRoundCards>;/);
    expect(readSource("src", "components", "KeptRoundCards.tsx"), "the list, and then the page under it").toMatch(/<KeptList [^\n]*\/>\s*<\/KeptListComing>\s*\) : null\}\s*\{children\}/);
    expect(my).toMatch(/\bdrawing\(\[me\.playerId, \.\.\.partners\.map\(\(p\) => p\.id\)\]\)/);
    expect(my.match(/<PlayerCard\b/g), "a second card on the page says it too, or this misses it").toHaveLength(1);
  });

  it("the signed-in card and the round code's hand it on to each partner's", () => {
    expect(tag(readSource("src", "components", "PlayerCard.tsx"), "GroupScoring")).toMatch(/\bkeptBy=\{keptBy\}/);
    // The round code's card draws them through its group part, a file of its own.
    const parts = readSource("src", "components", "PlayCardStep.tsx").split("<GroupPart").slice(1).map((after) => after.split("/>")[0]);
    const keeps = parts.filter((part) => /\bpart="keep"/.test(part));
    expect(keeps, "the one part that keeps the group's cards").toHaveLength(1);
    expect(keeps[0]).toMatch(/\bkeptBy=\{keptBy\}/);
  });

  it("and that group part hands it to the cards it draws", () => {
    const handed = { part: "keep", stageId: "r1", partners: [], keptBy: ANN_BY_CODE } as unknown as Parameters<typeof PlayGroupPart>[0];
    const cards = PlayGroupPart(handed) as ReactElement<{ keptBy?: unknown }>;
    expect(cards.type).toBe(GroupScoring);
    expect(cards.props.keptBy).toBe(ANN_BY_CODE);
  });

  it("no card on a screen drops what the club said with a refusal: it is thrown with its marks, by the one reader of them", () => {
    for (const file of ["GroupScoring.tsx", "PlayerCard.tsx", "PlayCardStep.tsx"]) {
      const src = readSource("src", "components", file);
      expect(src, file).toMatch(/throw refusalThrown\(refusalOf\(res, /);
      expect(src, `${file} throws a refusal's words alone`).not.toMatch(/throw new Error\(res\.(?:refused|error)/);
    }
  });

  it("the round code's page says which cards are its own, and its list has the door to send one", () => {
    expect(readSource("src", "app", "play", "page.tsx")).toMatch(/\bcards: \{ stageId: session\.stageId, drawn: keeping \? \[session\.playerId, \.\.\.keeping\.members\] : \[session\.playerId\] \}/);
    expect(readSource("src", "components", "PlayClient.tsx")).toMatch(/\bsend: KEPT_CARD_DOOR\b/);
  });

  it("Score entry shows staff what was sent, and nobody on a casual round", () => {
    expect(readSource("src", "app", "(app)", "entry", "page.tsx")).toMatch(/scoresNotTaken=\{isStaff && !casualRound \? await scoresNotTakenFor\(session\.eventId\) : \{\}\}/);
  });
});

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupScoring, type PartnerSave } from "@/components/GroupScoring";
import { cardRevision, clubHeldKey, keptHolesOver, NO_CARD_REVISION, pendingKey, unansweredKey } from "@/lib/domain/pending-card";
import { figuresOf } from "@/lib/domain/phone-card";
import { act, pressable } from "./pressable";
import { readSource } from "./source";

/**
 * A PARTNER'S HOLE, PRESSED ON THE MARKER'S PHONE, IS NEVER LOST (11 Dec 2026).
 *
 * The queue each partner's card has in `GroupScoring`, walked as a phone walks it: a score taken back before it went, a
 * save whose answer never came, the screen left and opened again, the page reloaded. Real React, real timers, the real
 * queue and the phone's own store. What draws the holes is stood in for: this is about the cards, not the keys, and it
 * holds whichever hole card is above it.
 */
type Card = (number | null)[];
type Answer = Awaited<ReturnType<PartnerSave>>;

const drawn = vi.hoisted(() => ({ now: null as null | { cards: Record<string, (number | null)[]>; onSet: (id: string, hole: number, v: number | null) => void } }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: NonNullable<typeof drawn.now>) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/app/actions/tournament", () => ({ saveScorecard: vi.fn() }));

/** The club's record of Ben's card, kept as `writeScorecard` keeps it: refused when the sender started from another card. */
let club: Card | null;
let sends: Array<{ card: Card; from: string; answer: (how?: "lost") => void; arrive: () => void }>;
const put = (card: Card, from: string): Answer => {
  const holds = club === null ? NO_CARD_REVISION : cardRevision(club);
  if (club !== null && from !== holds && cardRevision(card) !== holds) return { ok: false, conflict: { revision: holds, strokes: club } };
  club = card;
  return { ok: true, revision: cardRevision(card), stored: card };
};
/** The club here is asked about the figures; what is said of each hole is `the-mark-is-what-the-scorer-pressed.test.tsx`'s. */
const save: PartnerSave = (_stage, _id, sent, from) =>
  new Promise((resolve, reject) => {
    const card = figuresOf(sent);
    let said: Answer | null = null;
    const arrive = () => void (said ??= put(card, from));
    sends.push({ card, from, arrive, answer: (how) => (arrive(), how === "lost" ? reject(new TypeError("Failed to fetch")) : resolve(said!)) });
  });

let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const answer = (i: number, how?: "lost") => act(async () => sends[i].answer(how));
const press = (hole: number, v: number | null) => act(() => drawn.now!.onSet("ben", hole - 1, v));
const ben = () => drawn.now!.cards.ben;
const keptCopy = () => phone.kept.get(pendingKey("s1", "ben")) ?? null;

/** Me, or the full card, or another page: the group's cards are gone from the screen. */
const lookAway = () => phone.show(<i />);
/** The group's cards, drawn from what the page was given: `page` when it is not what the club holds now. */
const openGroup = async (more: { page?: Card | null; status?: string; firstHole?: number; whole?: boolean } = {}) => {
  const page = more.page === undefined ? club : more.page;
  phone.show(
    <GroupScoring
      stageId="s1" holes={3} pars={[4, 4, 4]} yards={[]} strokeIndex={[]} me={{ id: "me", name: "Ann Zz" }} myStrokes={[4, 4, 4]} onSetMine={() => {}} mySeenOn={() => null}
      mySync={["sent", "sent", "sent"]} savePartner={save} firstHole={more.firstHole} holding={(s) => more.whole === true && s.some((v) => v === null)}
      partners={[{ id: "ben", name: "Ben Zz", strokes: page ?? [], revision: page ? cardRevision(page) : NO_CARD_REVISION, status: more.status }]}
    />,
  );
  await wait(0);
};

beforeEach(async () => {
  vi.useFakeTimers();
  club = null;
  sends = [];
  phone = await pressable(<i />);
});
afterEach(() => {
  phone.close();
  vi.useRealTimers();
});

describe("a score taken back before it was sent", () => {
  it("is not what the club ends up with: put back to the score before it", async () => {
    club = [4, null, null];
    await openGroup();
    press(1, 5);
    await wait(100);
    press(1, 4);
    await wait(700);
    for (let i = 0; i < sends.length; i += 1) await answer(i);
    await wait(700);
    expect(club, "the screen says 4 and the club was sent the 5").toEqual([4, null, null]);
    expect(ben()).toEqual([4, null, null]);
  });

  it("pressed on the wrong name and cleared, the club never holds it", async () => {
    await openGroup();
    press(1, 5);
    await wait(100);
    press(1, null);
    await wait(700);
    expect(sends.map((s) => s.card)).toEqual([[null, null, null]]);
  });

  it("taken back while the save is out: the club is told next", async () => {
    await openGroup();
    press(1, 5);
    await wait(700);
    press(1, null);
    await answer(0);
    await wait(700);
    expect(sends).toHaveLength(2);
    await answer(1);
    expect(club).toEqual([null, null, null]);
  });

  it("CONTROL: opening the group sends nothing, and one score is one save", async () => {
    await openGroup();
    await wait(2_000);
    expect(sends).toHaveLength(0);
    press(1, 5);
    await wait(700);
    await answer(0);
    await wait(20_000);
    expect(sends).toHaveLength(1);
    expect(keptCopy()).toBeNull();
  });
});

describe("a save that landed, whose answer was lost", () => {
  it("is this phone's own card, not the partner's: the next hole is not dropped", async () => {
    await openGroup();
    press(1, 5);
    await wait(700);
    await answer(0, "lost");
    expect(club, "CONTROL: it landed").toEqual([5, null, null]);
    press(2, 6);
    await wait(700);
    await answer(1);
    await answer(2);
    expect(club).toEqual([5, 6, null]);
    expect(ben()).toEqual([5, 6, null]);
    expect(phone.text()).not.toContain("at the club or on another phone");
  });

  it("and a hole pressed while the next save finds that out goes too", async () => {
    await openGroup();
    press(1, 5);
    await wait(700);
    await answer(0, "lost");
    press(1, 4);
    await wait(700);
    press(3, 7);
    await wait(100);
    await answer(1);
    await answer(2);
    await wait(700);
    await answer(3);
    expect(club).toEqual([4, null, 7]);
  });

  it("the screen left and opened again in between, on the page it was first drawn from", async () => {
    await openGroup();
    press(1, 5);
    await wait(700);
    await answer(0, "lost");
    press(2, 6);
    lookAway();
    // Leaving sends it, and this one is lost on the way: the copy on the phone is what is left.
    expect(sends).toHaveLength(2);
    await openGroup({ page: null });
    expect(ben(), "the unsent holes are back").toEqual([5, 6, null]);
    press(3, 7);
    await wait(700);
    await answer(2);
    await answer(3);
    expect(club).toEqual([5, 6, 7]);
    expect(phone.text()).not.toContain("at the club or on another phone");
    expect([...phone.kept.keys()], "nothing is left behind on the phone").toEqual([]);
  });

  it("and what leaving sent lands while the card is open again: still this phone's own, and nothing is lost", async () => {
    await openGroup();
    press(1, 5);
    await wait(700);
    await answer(0);
    const page = club;
    press(2, 6);
    lookAway();
    await openGroup({ page });
    press(3, 7);
    await answer(1);
    expect(club, "CONTROL: what leaving sent is in").toEqual([5, 6, null]);
    await wait(700);
    await answer(2);
    if (sends.length > 3) await answer(3);
    expect(club).toEqual([5, 6, 7]);
    expect(ben()).toEqual([5, 6, 7]);
    expect(phone.text()).not.toContain("at the club or on another phone");
  });

  it("given up on and answered late, it does not undo what a newer save was told", async () => {
    await openGroup();
    press(1, 5);
    await wait(700);
    act(() => sends[0].arrive());
    // Nothing for twenty seconds: the next hole goes beside it.
    await wait(20_000);
    press(2, 6);
    await wait(700);
    expect(sends, "CONTROL: two are out").toHaveLength(2);
    await answer(1);
    await answer(2);
    expect(club).toEqual([5, 6, null]);
    await answer(0);
    press(3, 7);
    await wait(700);
    await answer(3);
    expect(club, "the late answer put the phone back a card, and the next hole was dropped").toEqual([5, 6, 7]);
    expect(ben()).toEqual([5, 6, 7]);
  });

  it("answered late while the newer save is still out, the newer one is not taken for the partner's", async () => {
    await openGroup();
    press(1, 5);
    await wait(700);
    act(() => sends[0].arrive());
    await wait(20_000);
    press(2, 6);
    await wait(700);
    act(() => sends[1].arrive());
    await answer(0);
    await answer(1);
    await answer(2);
    expect(club).toEqual([5, 6, null]);
    expect(phone.text()).not.toContain("at the club or on another phone");
  });

  it("CONTROL: a card the partner did change is theirs, shown and said", async () => {
    await openGroup();
    press(1, 5);
    await wait(700);
    await answer(0, "lost");
    club = [3, 3, 3];
    press(2, 6);
    await wait(700);
    await answer(1);
    await wait(20_000);
    expect(club).toEqual([3, 3, 3]);
    expect(ben()).toEqual([3, 3, 3]);
    expect(phone.text()).toContain("Ben’s card was changed at the club or on another phone. Hole 1 is now 3, you had 5; hole 2 is now 3, you had 6; hole 3 is now 3.");
  });

  it("CONTROL: and a hole pressed while that answer was on its way does not go over theirs", async () => {
    await openGroup();
    club = [3, 3, 3];
    press(1, 5);
    await wait(700);
    press(2, 6);
    await wait(100);
    await answer(0);
    await wait(20_000);
    expect(sends, "the newer card went over the partner's own").toHaveLength(1);
    expect(ben()).toEqual([3, 3, 3]);
  });

  it("CONTROL: an old card of this phone's that the committee put back is theirs", async () => {
    await openGroup();
    for (const [i, v] of [5, 6].entries()) {
      press(1, v);
      await wait(700);
      await answer(i);
    }
    club = [5, null, null];
    press(2, 4);
    await wait(700);
    await answer(2);
    expect(club, "the correction was written over").toEqual([5, null, null]);
    expect(phone.text()).toContain("at the club or on another phone");
  });
});

describe("holes kept on this phone and never sent", () => {
  const noSignal = async () => {
    await openGroup();
    for (const [i, v] of [5, 6].entries()) press(i + 1, v);
    await wait(700);
    await act(async () => sends[0].answer("lost"));
    club = null;
  };

  it("are there again after a look at Me or a reload, and go by themselves", async () => {
    await noSignal();
    lookAway();
    await openGroup();
    expect(ben(), "the partner's holes went with the screen").toEqual([5, 6, null]);
    expect(keptCopy(), "never a moment with no copy on the phone").toBe('["H5","H6",null]');
    await wait(700);
    await answer(1);
    expect(club).toEqual([5, 6, null]);
    expect(keptCopy()).toBeNull();
  });

  it("the next press adds to them, where it used to write over the only copy", async () => {
    await noSignal();
    lookAway();
    await openGroup();
    press(3, 4);
    expect(keptCopy()).toBe('["H5","H6","H4"]');
  });

  it("a tournament that takes whole cards keeps them, with no bad signal at all", async () => {
    await openGroup({ whole: true });
    press(1, 5);
    press(2, 6);
    await wait(60_000);
    lookAway();
    await openGroup({ whole: true });
    expect(ben()).toEqual([5, 6, null]);
    await wait(60_000);
    expect(sends, "and still waits for the whole card").toHaveLength(0);
    press(3, 4);
    await wait(700);
    await answer(0);
    expect(club).toEqual([5, 6, 4]);
  });

  it("never go over a score the club holds: it is kept, and the other one is said", async () => {
    club = [4, null, null];
    phone.kept.set(pendingKey("s1", "ben"), "[7,6,null]");
    await openGroup({ firstHole: 10 });
    expect(ben()).toEqual([4, 6, null]);
    expect(phone.text()).toContain("Ben: this phone had another score, not sent, for hole 10 (7). The club’s is shown. Check it.");
    await wait(700);
    await answer(0);
    expect(club).toEqual([4, 6, null]);
  });

  it("a hole the Committee has cleared stays cleared, and the score kept here is said", async () => {
    club = [null, null, null];
    phone.kept.set(pendingKey("s1", "ben"), "[7,6,null]");
    phone.kept.set(clubHeldKey("s1", "ben"), "[7,null,null]");
    await openGroup();
    expect(ben()).toEqual([null, 6, null]);
    expect(phone.text()).toContain("this phone had another score, not sent, for hole 1 (7).");
    await wait(700);
    await answer(0);
    expect(club).toEqual([null, 6, null]);
  });

  it("CONTROL: a copy the club already has is dropped, and nothing is sent or said", async () => {
    club = [7, 6, null];
    phone.kept.set(pendingKey("s1", "ben"), "[7,null,null]");
    await openGroup();
    await wait(20_000);
    expect(sends).toHaveLength(0);
    expect(keptCopy()).toBeNull();
    expect(ben()).toEqual([7, 6, null]);
    expect(phone.text()).not.toContain("this phone had");
  });

  it("a card signed since takes nothing, and each score it does not have is said", async () => {
    club = [4, 4, null];
    phone.kept.set(pendingKey("s1", "ben"), "[7,4,5]");
    await openGroup({ status: "certified" });
    await wait(20_000);
    expect(ben()).toEqual([4, 4, null]);
    expect(sends).toHaveLength(0);
    expect(phone.text()).toContain("not sent, for hole 1 (7), 3 (5).");
  });

  it("the answer to a save from before the screen was left does not wipe the newer copy", async () => {
    await openGroup();
    press(1, 5);
    await wait(700);
    lookAway();
    await openGroup({ page: null });
    press(2, 6);
    await answer(0);
    expect(keptCopy(), "the second hole was on the phone and nowhere else").toBe('["H5","H6",null]');
    await wait(700);
    await answer(1);
    await answer(2);
    expect(club).toEqual([5, 6, null]);
  });

  it("every screen that keeps a card takes its unsent copy back up", () => {
    const dir = join(process.cwd(), "src", "components");
    const keepers = readdirSync(dir).filter((f) => f.endsWith(".tsx") && /use(PendingCard[<(]|ClubCard\()/.test(readSource("src", "components", f)));
    expect(keepers.length, "CONTROL: the sweep finds them").toBeGreaterThanOrEqual(5);
    expect(keepers.filter((f) => !/\brecovered\b/.test(readSource("src", "components", f)))).toEqual([]);
  });
});

describe("the two rules on their own", () => {
  it("a kept hole goes where the club has none; a different one is named; the same one is neither", () => {
    expect(keptHolesOver([5, 6, null, 3], [5, 4, 2], 5, [], () => false)).toEqual({ card: [5, 4, 2, 3, null], differs: [1] });
  });
  it("what is remembered of a save is not mistaken for holes still on the phone", () => {
    expect(unansweredKey("s1", "ben").startsWith("tourneyhq:pending-card:")).toBe(false);
  });
});

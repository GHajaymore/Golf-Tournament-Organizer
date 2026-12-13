import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayCardStep } from "@/components/PlayCardStep";
import type { PlayProps } from "@/components/PlayShell";
import { cardConflictWords, writeWhatChanged } from "@/lib/domain/card-write";
import { clubHeldKey, pendingKey } from "@/lib/domain/pending-card";
import { act, pressable } from "./pressable";

/**
 * A ROUND-CODE PHONE NEVER WRITES OVER THE COMMITTEE'S CORRECTION (11 Dec 2026).
 *
 * The committee puts a hole right at the desk while a phone on the course holds the card from before. The phone's next
 * hole, its retry fifteen seconds later, "Try saving again" and Certify all sent the old figure back, and the phone said
 * Sent. Walked here through the round-code card itself (`PlayCardStep`): its real saves, queue, timers and the phone's
 * own store, against a club that writes as the server does (`writeWhatChanged`). What draws the holes is stood in for.
 */
type Card = (number | null)[];
type Opts = { read?: Card; playerId?: string };
type Said = { ok: boolean; error?: string; card?: Card };

const drawn = vi.hoisted(() => ({ now: null as null | { cards: Record<string, (number | null)[]>; onSet: (id: string, hole: number, v: number | null) => void } }));
const club = vi.hoisted(() => ({ save: null as null | ((card: (number | null)[], opts: unknown) => Promise<unknown>), signed: [] as (number | null)[][], sign: () => {} }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: NonNullable<typeof drawn.now>) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/components/PlayShell", () => ({ Shell: (p: { children: ReactElement }) => <div>{p.children}</div> }));
vi.mock("next/dynamic", async () => {
  const { GroupScoring } = await import("@/components/GroupScoring");
  return { default: () => (p: { part: string } & Parameters<typeof GroupScoring>[0]) => (p.part === "keep" ? <GroupScoring {...p} /> : null) };
});
vi.mock("@/app/actions/tournament", () => ({ saveScorecard: vi.fn() }));
vi.mock("@/app/actions/play", () => ({
  leavePlay: vi.fn(),
  savePlayCard: (card: (number | null)[], opts: unknown) => club.save!(card, opts),
  certifyPlayCard: async () => (club.sign(), { ok: true }),
}));

/** The club's cards, and every save it was sent. `arrive` writes; `answer` tells the phone (or is lost on the way). */
let held: Record<string, Card>;
let sends: Array<{ who: string; card: Card; read?: Card; arrive: () => void; answer: (how?: "lost") => void }>;
const write = (who: string, card: Card, read?: Card): Said => {
  const stored = held[who];
  const verdict = read ? writeWhatChanged({ read, sent: card, stored }) : { ok: true as const, card };
  if (!verdict.ok) return { ok: false, error: cardConflictWords(verdict.conflicts), card: stored };
  held[who] = verdict.card;
  return { ok: true, card: verdict.card };
};

let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const answer = (i: number, how?: "lost") => act(async () => sends[i].answer(how));
/** Every save out is answered, and everything that follows from it, for this long. */
const settle = async (ms = 40_000) => {
  let done = 0;
  for (let t = 0; t < ms; t += 1_000) {
    while (done < sends.length) await answer(done++);
    await wait(1_000);
  }
};
const press = (who: string, hole: number, v: number | null) => act(() => drawn.now!.onSet(who, hole - 1, v));
const shown = (who: string) => drawn.now!.cards[who];
const button = (name: string | RegExp) => phone.press(phone.button(name));

const card = (over: Partial<PlayProps> = {}): PlayProps => ({
  stage: "card", stageId: "s1", playerId: "ann", playerName: "Ann Zz", holes: 4, pars: [4, 4, 4, 4], card: held.ann, ...over,
});
const keepsTheGroup = (): Partial<PlayProps> => ({
  group: { me: "ann", keeperId: "ann", epoch: 1, group: "Group 1", members: [], cards: {} } as unknown as PlayProps["group"],
  partners: [{ id: "ben", name: "Ben Zz", strokes: held.ben, revision: "" }],
});
const open = async (over: Partial<PlayProps> = {}) => {
  phone.show(<PlayCardStep {...card(over)} />);
  await wait(0);
};
const lookAway = () => phone.show(<i />);

beforeEach(async () => {
  vi.useFakeTimers();
  held = { ann: [4, 4, null, null], ben: [4, 4, null, null] };
  sends = [];
  club.signed = [];
  club.sign = () => void club.signed.push([...held.ann]);
  club.save = (sent, opts) => {
    const { read, playerId } = opts as Opts;
    const who = playerId ?? "ann";
    return new Promise((resolve, reject) => {
      let said: Said | null = null;
      const arrive = () => void (said ??= write(who, sent, read));
      sends.push({ who, card: sent, read, arrive, answer: (how) => (arrive(), how === "lost" ? reject(new TypeError("Failed to fetch")) : resolve(said!)) });
    });
  };
  phone = await pressable(<i />);
  const node = Object.getPrototypeOf(phone.box) as { scrollIntoView?: () => void };
  node.scrollIntoView = () => {};
});
afterEach(() => {
  phone.close();
  vi.useRealTimers();
});

describe("A. the group's scorer, for a partner", () => {
  it("the correction stands, the next hole goes, and the scorer is told which hole changed", async () => {
    await open(keepsTheGroup());
    held.ben = [4, 6, null, null];
    press("ben", 3, 5);
    await settle();
    expect(held.ben, "the committee's 6 was written over").toEqual([4, 6, 5, null]);
    expect(shown("ben"), "the phone does not show what the club holds").toEqual([4, 6, 5, null]);
    expect(phone.text()).toContain("Ben’s card was changed at the club or on another phone. Hole 2 is now 6. Check it.");
  });

  it("both changed one hole: the club's figure stands and is said, the scorer's other holes go, and pressing again changes it", async () => {
    await open(keepsTheGroup());
    held.ben = [4, 4, 6, null];
    press("ben", 3, 5);
    press("ben", 4, 3);
    await settle();
    expect(held.ben).toEqual([4, 4, 6, 3]);
    expect(shown("ben")).toEqual([4, 4, 6, 3]);
    expect(phone.text()).toContain("Hole 3 is now 6, you had 5. Check it, or press your score again.");
    press("ben", 3, 5);
    await settle();
    expect(held.ben, "asked for by the scorer, who has now seen the 6").toEqual([4, 4, 5, 3]);
  });

  it("a hole pressed while that answer is on its way is kept, and goes on top of the correction", async () => {
    await open(keepsTheGroup());
    held.ben = [4, 6, null, null];
    press("ben", 3, 5);
    await wait(700);
    press("ben", 4, 3);
    await settle();
    expect(held.ben).toEqual([4, 6, 5, 3]);
    expect(shown("ben")).toEqual([4, 6, 5, 3]);
  });

  it("the corrected hole itself pressed while the answer is on its way: the scorer had not seen the correction, so it stands", async () => {
    await open(keepsTheGroup());
    held.ben = [4, 6, null, null];
    press("ben", 3, 5);
    await wait(700);
    press("ben", 2, 3);
    await settle();
    expect(held.ben).toEqual([4, 6, 5, null]);
    expect(phone.text()).toContain("Hole 2 is now 6, you had 3.");
  });

  it("an answer that was lost, then a correction, then the retry: the correction stands", async () => {
    await open(keepsTheGroup());
    press("ben", 3, 5);
    await wait(700);
    await answer(0, "lost");
    expect(held.ben, "CONTROL: it landed").toEqual([4, 4, 5, null]);
    held.ben = [4, 4, 7, null];
    await wait(20_000);
    expect(sends.length, "CONTROL: the phone tried again").toBeGreaterThan(1);
    for (let i = 1; i < sends.length; i += 1) await answer(i);
    await wait(20_000);
    expect(held.ben).toEqual([4, 4, 7, null]);
    expect(shown("ben")).toEqual([4, 4, 7, null]);
  });

  it("CONTROL: nobody corrected anything: one hole is one save, with what this phone read, and nothing is said", async () => {
    await open(keepsTheGroup());
    press("ben", 3, 5);
    await settle();
    expect(held.ben).toEqual([4, 4, 5, null]);
    expect(sends.map((s) => s.read)).toEqual([[4, 4, null, null]]);
    expect(phone.text()).not.toContain("was changed");
  });
});

describe("B. a player's own card", () => {
  it("the retry does not put the old figure back: the correction is on the card and is said", async () => {
    await open();
    held.ann = [4, 6, null, null];
    press("me", 3, 5);
    await settle();
    expect(held.ann, "the retry wrote the old 4 back").toEqual([4, 6, 5, null]);
    expect(shown("me")).toEqual([4, 6, 5, null]);
    expect(phone.text()).toContain("Your card was changed at the club or on another phone. Hole 2 is now 6. Check it.");
    expect(phone.text()).not.toContain("Not sent");
  });

  it("a hole pressed while the answer is on its way is kept, and goes", async () => {
    await open();
    held.ann = [4, 6, null, null];
    press("me", 3, 5);
    await wait(700);
    press("me", 4, 3);
    await settle();
    expect(held.ann).toEqual([4, 6, 5, 3]);
    expect(shown("me")).toEqual([4, 6, 5, 3]);
  });

  it("corrected while the first save is out, it is not told its own score is somebody else's", async () => {
    await open();
    press("me", 3, 5);
    await wait(700);
    press("me", 3, 4);
    await settle();
    expect(held.ann).toEqual([4, 4, 4, null]);
    expect(phone.text()).not.toContain("changed");
  });

  it("its own save whose answer was lost is its own: the new score for that hole goes, and nobody is asked", async () => {
    await open();
    press("me", 3, 5);
    await wait(700);
    await answer(0, "lost");
    press("me", 3, 4);
    await wait(700);
    for (let i = 1; i < 5; i += 1) if (sends[i]) await answer(i);
    expect(held.ann).toEqual([4, 4, 4, null]);
    expect(phone.text()).not.toContain("Use theirs");
  });

  describe("both changed one hole: the club's stands, and the player is asked", () => {
    const dispute = async () => {
      await open();
      held.ann = [4, 4, 6, null];
      press("me", 3, 5);
      press("me", 4, 3);
      await settle();
    };

    it("the club keeps its figure until the player chooses, however long that takes", async () => {
      await dispute();
      expect(held.ann).toEqual([4, 4, 6, null]);
      expect(phone.text()).toContain("This card changed while you were out of signal");
      // Only the hole in dispute is shown: hole 4 is the player's alone.
      expect(phone.box.all().filter((n) => n.nodeName === "TH").map((n) => n.textContent)).toEqual(["Hole", "3par 4", "Mine", "Theirs"]);
      expect(() => phone.button("Try saving again"), "a way round the question").toThrow();
    });

    it("Use theirs: their hole on the card, the player's other hole sent", async () => {
      await dispute();
      button("Use theirs");
      await settle();
      expect(shown("me")).toEqual([4, 4, 6, 3]);
      expect(held.ann).toEqual([4, 4, 6, 3]);
      expect(phone.text()).not.toContain("This card changed");
    });

    it("Keep mine: the player has seen the 6 and says 5", async () => {
      await dispute();
      button("Keep mine");
      await settle();
      expect(held.ann).toEqual([4, 4, 5, 3]);
      expect(phone.text()).not.toContain("This card changed");
    });

    it("Keep mine keeps that hole and no other: one the committee put right elsewhere still comes in, and is said", async () => {
      await open();
      held.ann = [4, 7, 6, null];
      press("me", 3, 5);
      await settle();
      expect(phone.box.all().filter((n) => n.nodeName === "TH")).toHaveLength(4);
      button("Keep mine");
      await settle();
      expect(held.ann).toEqual([4, 7, 5, null]);
      expect(shown("me")).toEqual([4, 7, 5, null]);
      expect(phone.text()).toContain("Hole 2 is now 7. Check it.");
    });

    it("another hole pressed before choosing goes nowhere over the club's, and is there after", async () => {
      await open();
      held.ann = [4, 4, 6, null];
      press("me", 3, 5);
      await settle();
      press("me", 4, 3);
      await settle();
      expect(held.ann).toEqual([4, 4, 6, null]);
      button("Use theirs");
      await settle();
      expect(held.ann).toEqual([4, 4, 6, 3]);
    });
  });

  it("holes left on the phone and taken back up after a correction: the new ones go, the corrected one is asked about", async () => {
    phone.kept.set(pendingKey("s1", "ann"), "[4,4,5,null]");
    held.ann = [4, 6, null, null];
    await open();
    await settle();
    expect(held.ann, "the copy from before the correction went over it").toEqual([4, 6, null, null]);
    button("Use theirs");
    await settle();
    expect(held.ann).toEqual([4, 6, 5, null]);
    expect(shown("me")).toEqual([4, 6, 5, null]);
  });

  it("a hole the committee CLEARED since stays cleared, is said, and the new one goes", async () => {
    phone.kept.set(pendingKey("s1", "ann"), "[4,4,5,null]");
    phone.kept.set(clubHeldKey("s1", "ann"), "[4,4,null,null]");
    held.ann = [4, null, null, null];
    await open();
    await settle();
    expect(held.ann, "the cleared 4 went back in unasked").toEqual([4, null, 5, null]);
    expect(shown("me")).toEqual([4, null, 5, null]);
    expect(phone.box.textContent).toContain("Hole 2 is now blank");
  });

  it("CONTROL: holes left on the phone with nothing corrected go by themselves", async () => {
    phone.kept.set(pendingKey("s1", "ann"), "[4,4,5,null]");
    await open();
    await settle();
    expect(held.ann).toEqual([4, 4, 5, null]);
    expect(phone.kept.size, "nothing is left behind on the phone").toBe(0);
  });

  it("the page left and opened again while the question stands: it is asked again, and nothing was written", async () => {
    await open();
    held.ann = [4, 4, 6, null];
    press("me", 3, 5);
    await settle();
    lookAway();
    await open();
    await settle();
    expect(held.ann).toEqual([4, 4, 6, null]);
    expect(phone.text()).toContain("Use theirs");
  });

  it("the page loaded again while a save was on its way: its hole comes back with the next one, said as this phone's own", async () => {
    await open();
    const before = held.ann;
    press("me", 3, 5);
    await settle();
    lookAway();
    // Drawn from the card as it was read before that save was stored; the save was answered to the page since left.
    await open({ card: before });
    expect(shown("me"), "CONTROL: the new page does not have it").toEqual([4, 4, null, null]);
    press("me", 4, 3);
    await settle();
    expect(held.ann).toEqual([4, 4, 5, 3]);
    expect(shown("me")).toEqual([4, 4, 5, 3]);
    expect(phone.text()).toContain("Your card now has what this phone sent before the page was loaded again. Hole 3 is now 5. Check it.");
    expect(phone.text()).not.toContain("at the club");
  });

  it("CONTROL: nobody corrected anything: one hole is one save, and nothing is said", async () => {
    await open();
    press("me", 3, 5);
    await settle();
    expect(sends).toHaveLength(1);
    expect(held.ann).toEqual([4, 4, 5, null]);
    expect(phone.text()).not.toContain("changed");
  });
});

describe("Certify", () => {
  const whole = async () => {
    held.ann = [4, 4, 4, 4];
    await open();
  };

  it("does not sign a card the player has not seen: the correction is shown first, then they sign it", async () => {
    await whole();
    held.ann = [4, 6, 4, 4];
    button(/Certify my card/);
    await settle(3_000);
    expect(club.signed, "signed with a hole the screen did not show").toEqual([]);
    expect(held.ann).toEqual([4, 6, 4, 4]);
    expect(shown("me")).toEqual([4, 6, 4, 4]);
    expect(phone.text()).toContain("Hole 2 is now 6. Check it, then certify.");
    button(/Certify my card/);
    await settle(3_000);
    expect(club.signed).toEqual([[4, 6, 4, 4]]);
    expect(held.ann).toEqual([4, 6, 4, 4]);
  });

  it("does not sign while the player is being asked about a hole", async () => {
    held.ann = [4, 4, 4, null];
    await open();
    held.ann = [4, 4, 4, 6];
    press("me", 4, 5);
    button(/Certify my card/);
    await settle(3_000);
    expect(club.signed).toEqual([]);
    expect(held.ann).toEqual([4, 4, 4, 6]);
    expect(phone.text()).toContain("Use theirs");
  });

  it("CONTROL: with nothing corrected it signs at once", async () => {
    await whole();
    button(/Certify my card/);
    await settle(3_000);
    expect(club.signed).toEqual([[4, 4, 4, 4]]);
  });
});

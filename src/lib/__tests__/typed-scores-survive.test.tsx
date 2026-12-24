import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { cardConflictWords, writeWhatChanged, type CardCell } from "@/lib/domain/card-write";
import { typedKey } from "@/lib/domain/kept-typing";
import { forfeitMatch } from "@/app/actions/tournament";
import { act, pressable } from "./pressable";

/**
 * NO SCORE A PERSON TYPED IS LOST OR SILENTLY REPLACED (12 Dec 2026, group NOOVERWRITE).
 *
 * Worked by hand from the Rules first. A hole's score is what the player took (Rule 3.3b: the player and marker answer for
 * each hole's score), so two different scores for one hole are for a person to settle, and a score nobody disputes is never
 * changed by a save of another hole. The real screens, their own store and effects, against a club that writes as the
 * server does (`writeWhatChanged`). Only what draws the holes is stood in for.
 */
type Hole = {
  cards: Record<string, (number | null)[]>;
  onSet: (id: string, hole: number, v: number | null) => void;
  pickedUp?: Record<string, boolean[]>;
  onPickUp?: (id: string, hole: number, on: boolean) => void;
};
const drawn = vi.hoisted(() => ({ now: null as null | Hole }));
const club = vi.hoisted(() => ({
  signal: true,
  saves: 0,
  said: "",
  held: {} as Record<string, (number | "P" | null)[]>,
  save: null as null | ((id: string, sent: (number | "P" | null)[], read: (number | "P" | null)[]) => { ok: boolean; stored: (number | "P" | null)[]; words: string }),
  holes: [] as (string | null)[],
}));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: Hole) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/app/actions/tournament", () => {
  const strokes = (cells: (number | "P" | null)[]) => cells.map((c) => (c === "P" ? null : c));
  const team = (teamId: string, playerId: string, matchId: string, sent: (number | null)[], picks?: boolean[], read?: (number | "P" | null)[]) => {
    const res = club.save!(`${teamId}:${matchId}:${playerId}`, sent.map((v, i) => (picks?.[i] ? "P" : v)), read!);
    return res.ok ? { ok: true, stored: res.stored, ...(club.said ? { said: club.said } : {}) } : { ok: false, error: res.words, theirs: res.stored };
  };
  return {
    // A stroke card's pick-up is a figure with a mark beside it: par 4, no strokes, so net double bogey is 6.
    saveScorecard: async (_s: string, id: string, sent: (number | null)[], _r: unknown, read: (number | null)[], says: { pickUps: (boolean | null)[]; readPickUps: (boolean | null)[] }) => {
      const cells = (card: (number | null)[], marks: (boolean | null)[]) => card.map((v, i) => (marks[i] === true ? "P" : v));
      const res = club.save!(id, cells(sent, says.pickUps), cells(read, says.readPickUps));
      const card = res.stored.map((c) => (c === "P" ? 6 : c));
      const marks = res.stored.map((c) => (c === "P" ? true : c === null ? null : false));
      return res.ok ? { ok: true, stored: card, storedPickUps: marks, ...(club.said ? { said: club.said } : {}) } : { ok: false, conflict: { strokes: card, pickUps: marks, words: res.words } };
    },
    saveScorecards: vi.fn(),
    saveTeamScorecard: async (...a: Parameters<typeof team>) => team(...a),
    saveTeamScorecards: async (cards: { teamId: string; playerId: string; matchId: string; strokes: (number | null)[]; pickedUp?: boolean[]; read?: (number | "P" | null)[] }[]) =>
      cards.map((c) => team(c.teamId, c.playerId, c.matchId, c.strokes, c.pickedUp, c.read)),
    saveMatchScorecard: async (id: string, slot: string, sent: (number | null)[], read: (number | null)[]) => {
      const res = club.save!(`${id}:${slot}`, sent, read);
      return res.ok ? { ok: true, ...(club.said ? { said: club.said } : {}) } : { ok: false, error: res.words, theirs: strokes(res.stored) };
    },
    saveMatchHoles: async (_id: string, next: (string | null)[]) => {
      if (!club.signal) throw new TypeError("Failed to fetch");
      club.holes = next;
      return { ok: true };
    },
    applyMatchResult: vi.fn(), clearMatch: vi.fn(), confirmMatch: vi.fn(), confirmMatches: vi.fn(), disputeMatch: vi.fn(), forfeitMatch: vi.fn(), reopenMatch: vi.fn(),
    readScorecardPhoto: vi.fn(), approveScorecard: vi.fn(),
  };
});
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("@/app/actions/courses", () => ({ setMatchCourse: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

let phone: Awaited<ReturnType<typeof pressable>>;
const n = null;
const wait = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const put = (id: string, hole: number, v: number | null) => act(() => drawn.now!.onSet(id, hole - 1, v));
const card = (id: string) => drawn.now!.cards[id];
const press = async (name: string | RegExp) => {
  phone.press(phone.button(name));
  await wait(10);
};
const open = async (e: ReactElement) => {
  phone.show(<i />);
  phone.show(e);
  await wait(10);
};

beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  Object.assign(club, { signal: true, saves: 0, said: "", held: {}, holes: [n, n, n, n] });
  club.save = (id, sent, read) => {
    if (!club.signal) throw new TypeError("Failed to fetch");
    club.saves += 1;
    const stored: CardCell[] = club.held[id] ?? [n, n, n, n];
    const verdict = writeWhatChanged<CardCell>({ read, sent, stored });
    if (verdict.ok) club.held[id] = verdict.card;
    return { ok: verdict.ok, stored: club.held[id] ?? stored, words: verdict.ok ? "" : cardConflictWords(verdict.conflicts) };
  };
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const four = { pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4], holes: 4 };

describe("the staff stroke card", () => {
  const screen = () => (
    <StrokePlayEntry {...four} yards={[]} stageId="r1" players={[{ id: "ann", name: "Ann Zz", handicap: 0 }] as never} cardsByPlayer={{ ann: (club.held.ann as (number | null)[]) ?? [n, n, n, n] }} />
  );

  it("typed with no signal: said plainly, back after a reload, and sent once by Save", async () => {
    await open(screen());
    put("ann", 1, 5);
    club.signal = false;
    await press(/Save scorecard/);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole). Kept on this device only.");
    expect(phone.text()).not.toContain("Saved.");

    await open(screen()); // the reload: the club still holds nothing
    expect(card("ann")).toEqual([5, n, n, n]);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole)");
    club.signal = true;
    await press(/Save scorecard/);
    expect(club.held.ann).toEqual([5, n, n, n]);
    expect(club.saves).toBe(1);
    expect(phone.text()).not.toContain("Not saved yet");
    expect(phone.kept.get(typedKey("r1", "ann"))).toBeUndefined();
  });

  it("a correction that made a knockout draw again says so beside Saved., and one that did not says only Saved.", async () => {
    await open(screen());
    put("ann", 1, 5);
    await press(/Save scorecard/);
    expect(phone.text(), "CONTROL: nothing of a draw").toContain("Saved.");
    expect(phone.text()).not.toContain("The draw has changed");
    club.said = "The draw has changed. Look at the Bracket and tell the players.";
    put("ann", 1, 4);
    await press(/Save scorecard/);
    expect(phone.text()).toContain("Saved. The draw has changed. Look at the Bracket and tell the players.");
  });

  /**
   * Save sends every card waiting (20 Dec 2026), one after the other. Ann's goes in and the signal drops before Bob's: hers did
   * something to the draw, so that is said, with whose was saved. His is not at the club, so it is named with the reason.
   */
  it("that correction, with another card on the screen not saved: what it did to the draw is said, and Saved. is not", async () => {
    const pair = [{ id: "ann", name: "Ann Zz", handicap: 0 }, { id: "bob", name: "Bob Zz", handicap: 0 }];
    await open(<StrokePlayEntry {...four} yards={[]} stageId="r1" players={pair as never} cardsByPlayer={{ ann: [n, n, n, n], bob: [n, n, n, n] }} />);
    club.said = "The draw has changed. Look at the Bracket and tell the players.";
    put("bob", 1, 5);
    put("ann", 1, 4);
    const takes = club.save!;
    club.save = (id, sent, read) => {
      if (id === "bob") throw new TypeError("Failed to fetch");
      return takes(id, sent, read);
    };
    await press(/Save scorecard/);
    expect(club.held, "CONTROL: Ann's card is at the club and Bob's is not").toEqual({ ann: [4, n, n, n] });
    expect(phone.text()).toContain("Bob Zz: not saved, because there is no signal.");
    expect(phone.text()).toContain("Not saved yet: Bob Zz (1 hole)");
    expect(phone.text()).toContain("Saved: Ann Zz. The draw has changed. Look at the Bracket and tell the players.");
    expect(phone.text()).not.toContain("Saved.");

    club.save = takes; // the signal is back, and one press puts everything on the screen at the club
    put("ann", 1, 5);
    await press(/Save scorecard/);
    expect(club.held, "CONTROL: both cards are at the club").toEqual({ ann: [5, n, n, n], bob: [5, n, n, n] });
    expect(phone.text()).not.toContain("Not saved yet");
    expect(phone.text()).not.toContain("Bob Zz: not saved");
    expect(phone.text()).toContain("Saved. The draw has changed. Look at the Bracket and tell the players.");
  });

  it("a score that was never sent, put back after a reload: nothing waits, and nothing is said to", async () => {
    club.held.ann = [4, n, n, n];
    await open(screen());
    put("ann", 1, 5);
    await wait(10);
    await open(screen());
    expect(card("ann")).toEqual([5, n, n, n]);
    expect(phone.text(), "CONTROL: the 5 waits").toContain("Not saved yet: Ann Zz (1 hole)");
    put("ann", 1, 4);
    await wait(10);
    expect(phone.text()).not.toContain("Not saved yet");
    expect(phone.kept.get(typedKey("r1", "ann"))).toBeUndefined();
    expect(club.saves).toBe(0);
  });

  it("a phone saved another hole meanwhile: both are kept", async () => {
    await open(screen());
    put("ann", 1, 5);
    await open(<i />);
    club.held.ann = [n, 3, n, n];
    await open(screen());
    expect(card("ann")).toEqual([5, 3, n, n]);
    await press(/Save scorecard/);
    expect(club.held.ann).toEqual([5, 3, n, n]);
  });

  it("two scores for one hole: nothing is written, the person is asked, and each answer keeps the undisputed holes", async () => {
    for (const [answer, hole1] of [["Keep mine", 5], ["Use theirs", 6]] as const) {
      club.held = { ann: [n, n, n, n] };
      await open(screen());
      put("ann", 1, 5);
      put("ann", 4, 4);
      club.held.ann = [6, 3, n, n];
      await press(/Save scorecard/);
      expect(club.held.ann).toEqual([6, 3, n, n]);
      expect(phone.text()).toContain("This card changed while you had it open");
      await press(answer);
      expect(club.held.ann).toEqual([hole1, 3, n, 4]);
      expect(card("ann")).toEqual([hole1, 3, n, 4]);
      expect(phone.text()).not.toContain("Not saved yet");
    }
  });
});

describe("the staff card of a Stableford round: a pick-up is an answer, not a 6", () => {
  const screen = () => {
    const held = club.held.ann ?? [n, n, n, n];
    return (
      <StrokePlayEntry {...four} yards={[]} stageId="r1" scoringBasis="stableford" format="Stableford" players={[{ id: "ann", name: "Ann Zz", handicap: 0 }] as never}
        cardsByPlayer={{ ann: held.map((c) => (c === "P" ? "P6" : c === null ? null : (`H${c}` as const))) }} />
    );
  };

  it("pressed with no signal, it is back as picked up after a reload and saved as picked up", async () => {
    await open(screen());
    act(() => drawn.now!.onPickUp!("ann", 0, true));
    club.signal = false;
    await press(/Save scorecard/);
    await open(screen());
    expect(drawn.now!.pickedUp!.ann[0]).toBe(true);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole)");
    club.signal = true;
    await press(/Save scorecard/);
    expect(club.held.ann).toEqual(["P", n, n, n]);
    expect(phone.text()).not.toContain("Not saved yet");
  });

  it("a 6 holed here over a pick-up at the club: asked, and the pick-up stands under Use theirs", async () => {
    await open(screen());
    put("ann", 1, 6);
    club.held.ann = ["P", n, n, n];
    await press(/Save scorecard/);
    expect(club.held.ann).toEqual(["P", n, n, n]);
    expect(phone.text()).toContain("Picked up");
    await press("Use theirs");
    expect(drawn.now!.pickedUp!.ann[0]).toBe(true);
    expect(club.held.ann).toEqual(["P", n, n, n]);
    expect(phone.text()).not.toContain("Not saved yet");
  });
});

describe("a side's cards", () => {
  const KEY = "t1:m1:ann";
  const screen = () => {
    const held = club.held[KEY] ?? [n, n, n, n];
    return (
      <TeamEntryClient {...four} stageId="r1" round="Four-Ball" note="" pickUp
        teams={[{ teamId: "t1", teamName: "Oaks", matchId: "m1", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0, cards: [{ playerId: "ann", playerName: "Ann Zz", handicap: 0, strokes: held.map((c) => (c === "P" ? n : c)), pickedUp: held.map((c) => c === "P") }] } as never]}
      />
    );
  };

  it("an older screen saves only what it changed: the phone's hole and its pick-up both stand", async () => {
    await open(screen());
    club.held[KEY] = [4, "P", n, n];
    put(KEY, 3, 5);
    await press(/Save scores/);
    expect(club.held[KEY]).toEqual([4, "P", 5, n]);
    expect(card(KEY)).toEqual([4, n, 5, n]);
  });

  it("no signal, then a reload: the hole is back, said, and saved by one press", async () => {
    await open(screen());
    put(KEY, 3, 5);
    club.signal = false;
    await press(/Save scores/);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole)");
    await open(screen());
    expect(card(KEY)).toEqual([n, n, 5, n]);
    club.signal = true;
    await press(/Save scores/);
    expect(club.held[KEY]).toEqual([n, n, 5, n]);
    expect(club.saves).toBe(1);
  });

  it("two answers for one hole are asked about, a pick-up in those words", async () => {
    await open(screen());
    put(KEY, 1, 5);
    club.held[KEY] = ["P", n, n, n];
    await press(/Save scores/);
    expect(club.held[KEY]).toEqual(["P", n, n, n]);
    expect(phone.text()).toContain("Ann Zz: This card changed while you had it open");
    expect(phone.text()).toContain("picked up");
    await press("Keep mine");
    expect(club.held[KEY]).toEqual([5, n, n, n]);
  });

  /** A round closed before a knockout, and a side's card corrected in it: what that did to the draw, on this screen too (slots 6 and 8 meeting, 24 Dec 2026). */
  it("a correction that made a knockout draw again says so once beside Saved.; with the other side's card not saved, the words are said and Saved. is not", async () => {
    const side = (teamId: string, playerId: string, playerName: string) =>
      ({ teamId, teamName: teamId, matchId: "m1", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0, cards: [{ playerId, playerName, handicap: 0, strokes: [n, n, n, n], pickedUp: [false, false, false, false] }] }) as never;
    await open(<TeamEntryClient {...four} stageId="r1" round="Four-Ball" note="" pickUp teams={[side("t1", "ann", "Ann Zz"), side("t2", "bob", "Bob Zz")]} />);
    const BOB = "t2:m1:bob";
    put(KEY, 1, 5);
    await press(/Save scores/);
    expect(phone.text(), "CONTROL: nothing of a draw").not.toContain("The draw has changed");
    expect(phone.text()).toContain("Saved.");

    club.said = "The draw has changed. Look at the Bracket and tell the players.";
    put(KEY, 1, 4);
    await press(/Save scores/);
    expect(phone.text().split("Saved. The draw has changed. Look at the Bracket and tell the players.")).toHaveLength(2);
    expect(phone.text().split("Saved."), "said once").toHaveLength(2);

    const takes = club.save!;
    club.save = (id, sent, read) => {
      if (id === BOB) throw new TypeError("Failed to fetch");
      return takes(id, sent, read);
    };
    put(BOB, 1, 6);
    put(KEY, 1, 3);
    await press(/Save scores/);
    expect([club.held[KEY], club.held[BOB]], "CONTROL: one card is at the club and one is not").toEqual([[3, n, n, n], undefined]);
    expect(phone.text()).toContain("The draw has changed. Look at the Bracket and tell the players.");
    expect(phone.text()).toContain("Not saved yet: Bob Zz (1 hole)");
    expect(phone.text()).not.toContain("Saved. ");

    club.save = takes;
    club.said = "";
    await press(/Save scores/);
    expect(club.held[BOB], "the card that waited is sent").toEqual([6, n, n, n]);
    expect(phone.text(), "the next press answers for itself").not.toContain("The draw has changed");
  });
});

describe("the desk's match card", () => {
  const match = (over: Partial<EntryMatch> = {}): EntryMatch => ({
    id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aHandicap: 0, bHandicap: 0, groupName: "", round: 1, label: "Match 1",
    holes: [...club.holes] as EntryMatch["holes"], status: "pending",
    aStrokes: (club.held["m1:A"] as (number | null)[]) ?? [n, n, n, n], bStrokes: (club.held["m1:B"] as (number | null)[]) ?? [n, n, n, n], ...over,
  });
  const screen = (over: Partial<EntryMatch> = {}) => (
    <ScoreEntryClient {...four} matches={[match(over)]} format="Match Play" netMode isStaff scoreInput="gross-cards" />
  );

  /**
   * A match conceded part-way is settled and its card is not, and the undo was drawn only on a finished card (C2, 14 Dec
   * 2026). Since a hole no longer takes a concession off, it was the one way back that did not wipe the card.
   */
  it("conceded before the card is finished: the organizer can undo it, an assistant is not offered it", async () => {
    const at = (over: Partial<EntryMatch>, isAdmin: boolean) => (
      <ScoreEntryClient {...four} matches={[match({ holes: ["A", "A", n, n], ...over })]} format="Match Play" netMode isStaff isAdmin={isAdmin} scoreInput="gross-cards" />
    );
    await open(at({ forfeitedBy: "b" }, false));
    expect(phone.text()).toContain("Conceded by Ben.");
    expect(phone.text()).not.toContain("Undo concession");
    await open(at({ forfeitedBy: "b" }, true));
    vi.mocked(forfeitMatch).mockClear();
    vi.mocked(forfeitMatch).mockResolvedValueOnce({ ok: true });
    await press(/Undo concession/);
    await press(/Undo it/);
    expect(vi.mocked(forfeitMatch).mock.calls).toEqual([["m1", "", ["a", "b"]]]);
    // CONTROL: the same card with nothing conceded is still being played, and there is nothing on it to confirm or undo.
    await open(at({}, true));
    expect(phone.text()).not.toMatch(/Confirm result|Undo concession/);
  });

  it("strokes typed with no signal are back after a reload and go when the person presses", async () => {
    await open(screen());
    club.signal = false;
    put("A", 1, 4);
    await wait(10);
    put("B", 1, 5);
    await wait(10);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole), Ben Zz (1 hole)");
    await open(screen());
    expect([card("A"), card("B")]).toEqual([[4, n, n, n], [5, n, n, n]]);
    // Nothing goes by itself.
    club.signal = true;
    await wait(60_000);
    expect(club.saves).toBe(0);
    await press("Save them now");
    expect([club.held["m1:A"], club.held["m1:B"]]).toEqual([[4, n, n, n], [5, n, n, n]]);
    expect(phone.text()).not.toContain("Not saved yet");
  });

  /** The other half of the same meeting: on a match, whose queue is part 1's and whose words are the draw's. */
  it("a correction that made a knockout draw again says so beside Saved.; with another card not saved, the words are said, that card is named and Saved is not", async () => {
    await open(screen());
    club.said = "The draw has changed. Look at the Bracket and tell the players.";
    put("A", 1, 4);
    await wait(10);
    expect(phone.text()).toContain("Saved. The draw has changed. Look at the Bracket and tell the players.");

    const takes = club.save!;
    club.save = (id, sent, read) => {
      if (id === "m1:B") throw new TypeError("Failed to fetch");
      return takes(id, sent, read);
    };
    put("B", 1, 5);
    put("A", 1, 3);
    await wait(10);
    expect([club.held["m1:A"], club.held["m1:B"]], "CONTROL: one card is at the club and one is not").toEqual([[3, n, n, n], undefined]);
    expect(phone.text()).toContain("The draw has changed. Look at the Bracket and tell the players.");
    expect(phone.text()).toContain("Not saved yet: Ben Zz (1 hole)");
    expect(phone.text()).not.toContain("Saved. ");

    await open(screen()); // the page opened again: Ben's score is still on this phone alone, and Ann's card is put right once more
    put("A", 1, 4);
    await wait(10);
    expect(club.held["m1:A"], "CONTROL: hers is at the club").toEqual([4, n, n, n]);
    expect(phone.text()).toContain("Something on this screen is still not saved. The draw has changed. Look at the Bracket and tell the players.");
    expect(phone.text()).not.toContain("Saved. ");

    club.save = takes;
    club.said = "";
    await press("Save them now");
    expect(club.held["m1:B"], "the card that waited is sent").toEqual([5, n, n, n]);
    expect(phone.text(), "the next press answers for itself").not.toContain("The draw has changed");
  });

  it("a concession that made a knockout draw again says so", async () => {
    await open(<ScoreEntryClient {...four} matches={[match({ holes: ["A", "A", n, n], forfeitedBy: "b" })]} format="Match Play" netMode isStaff isAdmin scoreInput="gross-cards" />);
    vi.mocked(forfeitMatch).mockResolvedValueOnce({ ok: true, said: "The draw has changed. Look at the Bracket and tell the players." });
    await press(/Undo concession/);
    await press(/Undo it/);
    expect(phone.text()).toContain("Saved. The draw has changed. Look at the Bracket and tell the players.");
  });

  it("a score sent and not heard of lands after the page is opened again, and is put back: the club has it put back", async () => {
    club.held["m1:A"] = [4, n, n, n];
    await open(screen());
    club.signal = false;
    put("A", 1, 5);
    await wait(10);
    club.signal = true;
    await open(screen());
    expect(card("A"), "CONTROL: the 5 is back on the card").toEqual([5, n, n, n]);
    club.held["m1:A"] = [5, n, n, n]; // the first save, landing late
    put("A", 1, 4);
    await wait(10);
    expect([club.held["m1:A"], card("A")]).toEqual([[4, n, n, n], [4, n, n, n]]);
    expect(phone.text()).not.toContain("Not saved yet");
  });

  it("a hole refused for one score never takes the next hole with it, nor goes over the club's", async () => {
    await open(screen());
    club.held["m1:A"] = [6, n, n, n];
    put("A", 1, 4);
    put("A", 2, 3); // before the first has been answered
    await wait(10);
    expect(club.held["m1:A"]).toEqual([6, 3, n, n]);
    expect(card("A")).toEqual([6, 3, n, n]);
    expect(phone.text()).toContain("hole 1 is now 6, you have 4");
  });

  it("a result that is final is not put back over: the score is said", async () => {
    await open(screen());
    club.signal = false;
    put("A", 1, 4);
    await wait(10);
    await open(screen({ status: "confirmed" }));
    expect(phone.text()).toContain("Ann Zz: this device had scores not saved (hole 1: 4)");
    expect(phone.text()).not.toContain("Not saved yet");
  });
});

describe("a player's match card on stroke cards", () => {
  const save = async (_id: string, sent: CardCell[], read: CardCell[]) => {
    const res = club.save!("ball", sent, read);
    const strokes = res.stored.map((c) => (c === "P" ? n : c));
    return res.ok ? { ok: true, card: strokes, cells: res.stored } : { ok: false, error: res.words, card: strokes, theirs: res.stored };
  };
  const screen = (props: { submitWhole?: boolean; strokes?: CardCell[]; pickUps?: boolean } = {}) => (
    <MatchStrokeKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null} {...four} submitWhole={props.submitWhole} yards={[]} firstHole={1} stageId="r1" holderId="ann" holderName="Ann Zz" save={save}
      match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "", bTeam: "", aHandicap: 0, bHandicap: 0, holes: [n, n, n, n] }}
      card={{ strokes: props.strokes ?? [n, n, n, n], pickUps: props.pickUps ?? true, shots: [], sideBall: false }}
    />
  );
  const pickUp = (hole: number, on: boolean) => act(() => drawn.now!.onPickUp!("me", hole - 1, on));

  /**
   * C3. Cards go in whole after the round. In a four-ball one partner holing out is enough (Rule 23.2a), so the other has
   * picked up on the 2nd and has no score there: 4, picked up, 3, 5 is his whole card. Every hole wanted a score, and the
   * card said no pick-up, so it stayed on the phone for good.
   */
  it("a four-ball partner who picked up sends his whole card after the round", async () => {
    club.held = { ball: [n, n, n, n] };
    await open(screen({ submitWhole: true }));
    put("me", 1, 4);
    put("me", 3, 3);
    put("me", 4, 5);
    await wait(1_000);
    expect(club.held.ball, "a card with a hole still to enter went").toEqual([n, n, n, n]);
    expect(phone.text()).toContain("12 gross"); // so far, and three holes of the four
    await pickUp(2, true);
    await wait(1_000);
    expect(club.held.ball).toEqual([4, "P", 3, 5]);
    expect(drawn.now!.pickedUp!.me).toEqual([false, true, false, false]);
    // No hole-out on the 2nd, so there is no gross total (Rule 3.3c): never 12.
    expect(phone.text()).toContain("— gross");
    expect(phone.text()).toContain("4/4 holes");
  });

  it("a pick-up already on the card is drawn, taken back, and scored over", async () => {
    club.held = { ball: [4, "P", "P", n] };
    await open(screen({ strokes: [4, "P", "P", n] }));
    expect(drawn.now!.pickedUp!.me).toEqual([false, true, true, false]);
    await pickUp(2, false);
    put("me", 3, 5);
    await wait(1_000);
    expect(club.held.ball).toEqual([4, n, 5, n]);
  });

  it("CONTROL: a singles card has no Picked up", async () => {
    await open(screen({ pickUps: false }));
    expect([drawn.now!.pickedUp, drawn.now!.onPickUp]).toEqual([undefined, undefined]);
  });

  it("the desk scored the same hole: asked, never stuck, and either answer goes on to the next hole", async () => {
    for (const [answer, hole1] of [["Keep mine", 4], ["Use theirs", 6]] as const) {
      club.held = { ball: [6, n, n, n] };
      await open(screen());
      put("me", 1, 4);
      await wait(1_000);
      expect(club.held.ball).toEqual([6, n, n, n]);
      expect(phone.text()).toContain("This card was changed somewhere else");
      await press(answer);
      await wait(1_000);
      put("me", 2, 3);
      await wait(1_000);
      expect(club.held.ball).toEqual([hole1, 3, n, n]);
    }
  });

  it("a pick-up the desk marked on a hole this phone never touched stands through either answer", async () => {
    club.held = { ball: [6, "P", n, n] };
    await open(screen());
    put("me", 1, 4);
    await wait(1_000);
    await press("Keep mine");
    await wait(1_000);
    expect(club.held.ball).toEqual([4, "P", n, n]);
  });
});

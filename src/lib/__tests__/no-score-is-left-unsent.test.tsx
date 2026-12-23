import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { TeamEntryClient } from "@/components/TeamEntryClient";
import { LOCKED_CARD_REFUSAL } from "@/lib/domain/card-approval";
import { cardConflictWords, writeWhatChanged } from "@/lib/domain/card-write";
import { ScoreRefused } from "@/lib/domain/score-refusal";
import { act, pressable } from "./pressable";

/**
 * A SCORE SAID TO BE WAITING IS SENT BY THE PRESS THE SCREEN ASKS FOR, AND A CARD NOT TAKEN IS NAMED (20 Dec 2026).
 *
 * At the scoring desk one person types one returned card after another. With Ann's scores typed and Bob chosen, the line
 * under the card named Ann and said to press Save scorecard; the press sent Bob's card, said "Saved." and left Ann's on the
 * device. Worked from what the person was told: every card the line names goes with the press it asks for, a card nobody has
 * typed on is never created (an empty card reads as a returned one), an approved card is the committee's (Rule 3.3b), and
 * whatever is not stored is said by name with the reason.
 *
 * The real screens, against a club that writes as the server does (`writeWhatChanged`). Only the hole pad is stood in for.
 */
type Cell = number | "P" | null;
type Pad = { cards: Record<string, (number | null)[]>; onSet: (id: string, hole: number, v: number | null) => void };
const drawn = vi.hoisted(() => ({ now: null as null | Pad }));
const club = vi.hoisted(() => ({
  held: {} as Record<string, Cell[]>,
  /** Every card that reached the club, in order: the card's id and what was sent. */
  sends: [] as string[],
  /** What the club throws back for one card. */
  refuses: {} as Record<string, unknown>,
  save: null as null | ((id: string, sent: Cell[], read: Cell[] | undefined) => { ok: boolean; stored: Cell[]; words: string }),
  /** While set, a save of a stroke card waits for it before it reaches the club. */
  out: null as null | Promise<void>,
}));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: Pad) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/app/actions/tournament", () => ({
  saveScorecard: async (_s: string, id: string, sent: (number | null)[], _r: unknown, read?: (number | null)[]) => {
    if (club.out) await club.out;
    const res = club.save!(id, sent, read);
    const marks = res.stored.map((c) => (c === null ? null : false));
    return res.ok ? { ok: true, stored: res.stored, storedPickUps: marks } : { ok: false, conflict: { strokes: res.stored, pickUps: marks, words: res.words } };
  },
  saveTeamScorecard: async (teamId: string, playerId: string, matchId: string, sent: (number | null)[], _picks: unknown, read?: Cell[]) => {
    const res = club.save!(`${teamId}:${matchId}:${playerId}`, sent, read);
    return res.ok ? { ok: true, stored: res.stored } : { ok: false, error: res.words, theirs: res.stored };
  },
  saveScorecards: vi.fn(), saveTeamScorecards: vi.fn(), readScorecardPhoto: vi.fn(), approveScorecard: vi.fn(),
}));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

let phone: Awaited<ReturnType<typeof pressable>>;
const n = null;
const blank = [n, n, n, n];
const four = { pars: [4, 4, 4, 4], strokeIndex: [1, 2, 3, 4], holes: 4 };
const wait = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const put = (id: string, hole: number, v: number | null) => act(() => drawn.now!.onSet(id, hole - 1, v));
const press = async (name: string | RegExp) => {
  phone.press(phone.button(name));
  await wait(10);
};
const choose = async (boxId: string, value: string) => {
  phone.fire(phone.find(boxId, (x) => x.nodeName === "SELECT" && x.getAttribute("id") === boxId), "onChange", { target: { value } });
  await wait(10);
};
const open = async (e: ReactElement) => {
  phone.show(<i />);
  phone.show(e);
  await wait(10);
};
/** What a production build hands the browser for a refusal the server threw: its sentence is only in the digest. */
const refusedWith = (words: string) => Object.assign(new Error("The specific message is omitted in production builds."), { digest: new ScoreRefused(words).digest });
/** The refusal over the Save button; "" while there is none. */
const notTaken = (): string => {
  const said = phone.box.all().filter((x) => x.nodeType === 1 && x.getAttribute("data-not-taken") !== null);
  expect(said.length, "one refusal line at most").toBeLessThan(2);
  return said[0]?.textContent ?? "";
};
/** The confirmations: "Saved." alone, or who was saved. */
const confirmed = (): string[] =>
  phone.box.all().filter((x) => x.nodeType === 1 && x.getAttribute("role") === "status").map((x) => x.textContent).filter(Boolean);

beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  Object.assign(club, { held: {}, sends: [], refuses: {}, out: null });
  club.save = (id, sent, read) => {
    club.sends.push(`${id} ${JSON.stringify(sent)}`);
    if (club.refuses[id]) throw club.refuses[id];
    const stored = club.held[id] ?? blank;
    // A card that names nothing as read is written whole, over whatever is there, as the server does.
    if (read === undefined) return { ok: true, stored: (club.held[id] = sent), words: "" };
    const verdict = writeWhatChanged<Cell>({ read, sent, stored });
    if (verdict.ok) club.held[id] = verdict.card;
    return { ok: verdict.ok, stored: club.held[id] ?? stored, words: verdict.ok ? "" : cardConflictWords(verdict.conflicts) };
  };
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the stroke card at the desk", () => {
  const NAMES: Record<string, string> = { ann: "Ann Zz", bob: "Bob Zz", cat: "Cat Zz" };
  /** The page as the server draws it: what the club held when it was asked for, and where each card is. */
  const page = (cardStatus: Record<string, string> = {}) => (
    <StrokePlayEntry {...four} yards={[]} stageId="r1" cardStatus={cardStatus}
      players={Object.keys(NAMES).map((id) => ({ id, name: NAMES[id], handicap: 0 })) as never}
      cardsByPlayer={Object.fromEntries(Object.keys(NAMES).map((id) => [id, [...((club.held[id] as (number | null)[]) ?? blank)]])) as never}
    />
  );
  const player = (id: string) => choose("r1-entry-player", id);
  const type = async (id: string, hole: number, v: number | null) => {
    await player(id);
    put(id, hole, v);
    await wait(10);
  };
  const SAVE = /Save scorecard/;

  it("Ann is typed and Bob is on the screen: the press the line asks for sends Ann's card, and nobody else is given one", async () => {
    await open(page());
    await type("ann", 1, 5);
    await player("bob");
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole). Kept on this device only. Press Save scorecard.");
    await press(SAVE);
    expect(club.held).toEqual({ ann: [5, n, n, n] });
    expect(club.sends).toEqual(["ann [5,null,null,null]"]);
    expect(phone.text()).not.toContain("Not saved yet");
    expect(confirmed()).toEqual(["Saved."]);
  });

  it("CONTROL: a card with nothing waiting is sent only while it is the one on the screen", async () => {
    club.held = { ann: [4, n, n, n], bob: [5, n, n, n] };
    await open(page());
    await player("bob");
    await press(SAVE);
    expect(club.sends).toEqual(["bob [5,null,null,null]"]);
  });

  it("a score wiped on a card no longer on the screen is sent too", async () => {
    club.held = { ann: [4, n, n, n] };
    await open(page());
    await type("ann", 1, null);
    await player("bob");
    await press(SAVE);
    expect(club.held).toEqual({ ann: blank });
  });

  /** The 4 on the screen is the club's own last word, so no score is lost. Its 5 may have landed, so the card still waits. */
  it("completed after a score went with no answer and was put back: no score is said to be lost, and the card still waits", async () => {
    club.held = { ann: [4, n, n, n] };
    await open(page());
    await type("ann", 1, 5);
    club.refuses.ann = new TypeError("Failed to fetch");
    await press(SAVE);
    expect(phone.text(), "CONTROL: the 5 was not heard of").toContain("Not saved yet: Ann Zz (1 hole)");
    await type("ann", 1, 4);
    const WHY = "Locked because the tournament is completed. Reopen it on the dashboard to correct a card.";
    club.refuses.ann = refusedWith(WHY);
    await press(SAVE);
    expect(club.sends, "CONTROL: the 4 went over it").toEqual(["ann [5,null,null,null]", "ann [4,null,null,null]"]);
    expect(notTaken()).toBe(`Ann Zz: ${WHY}`);
    expect(phone.text()).not.toContain("this device had scores not saved");
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole)");
    expect(drawn.now!.cards.ann).toEqual([4, n, n, n]);
  });

  it("two cards changed elsewhere: each is asked about in turn by name, and each answer goes to that card only", async () => {
    await open(page());
    await type("ann", 1, 5);
    await type("ann", 4, 4);
    await type("bob", 1, 5);
    Object.assign(club.held, { ann: [6, n, n, n], bob: [7, n, n, n] });
    await player("cat");
    await press(SAVE);
    expect(club.held).toEqual({ ann: [6, n, n, n], bob: [7, n, n, n] });
    expect(notTaken()).toContain("Ann Zz: This card was changed elsewhere");
    expect(notTaken()).toContain("Bob Zz: This card was changed elsewhere");
    expect(confirmed(), "nothing was saved").toEqual([]);

    expect(phone.text()).toContain("Ann Zz: This card changed while you had it open");
    expect(phone.text(), "one question at a time").not.toContain("Bob Zz: This card changed while you had it open");
    club.sends = [];
    await press("Use theirs");
    expect(club.sends, "her own hole 4 goes, and nobody else's card").toEqual(["ann [6,null,null,4]"]);
    expect(club.held.ann).toEqual([6, n, n, 4]);
    expect(confirmed(), "Bob's is not saved, so never Saved alone").toEqual(["Saved: Ann Zz."]);
    expect(notTaken()).toContain("Bob Zz");
    expect(notTaken()).not.toContain("Ann Zz");

    expect(phone.text()).toContain("Bob Zz: This card changed while you had it open");
    await press("Keep mine");
    expect(club.held).toEqual({ ann: [6, n, n, 4], bob: [5, n, n, n] });
    expect(notTaken()).toBe("");
    expect(phone.text()).not.toMatch(/Not saved yet|changed while you had it open/);
    expect(confirmed()).toEqual(["Saved."]);
  });

  it("a card off the screen takes nothing another phone has scored since: only the hole typed here is written", async () => {
    club.held = { ann: [4, n, n, n] };
    await open(page());
    await type("ann", 3, 5);
    await player("bob");
    club.held.ann = [6, 3, n, n];
    await press(SAVE);
    expect(club.held).toEqual({ ann: [6, 3, 5, n] });
    expect(confirmed()).toEqual(["Saved."]);
    expect(notTaken()).toBe("");
  });

  it("a question already settled by what was typed since does not stand in the way of the next one", async () => {
    await open(page());
    await type("ann", 1, 5);
    await type("bob", 1, 5);
    Object.assign(club.held, { ann: [6, n, n, n], bob: [7, n, n, n] });
    await press(SAVE);
    await type("ann", 1, 6);
    expect(phone.text()).toContain("Bob Zz: This card changed while you had it open");
    expect(phone.text()).not.toContain("Ann Zz: This card changed while you had it open");
  });

  it("the question left unanswered does not keep another player's scores back", async () => {
    await open(page());
    await type("ann", 1, 5);
    club.held.ann = [6, n, n, n];
    await press(SAVE);
    await type("bob", 2, 3);
    await press(SAVE);
    expect(club.held).toEqual({ ann: [6, n, n, n], bob: [n, 3, n, n] });
    expect(confirmed()).toEqual(["Saved: Bob Zz."]);
    expect(notTaken()).toContain("Ann Zz: This card was changed elsewhere");
    expect(phone.text()).toContain("Ann Zz: This card changed while you had it open");

    // Answered with Bob half typed on the screen: hers goes, and his waits for his own Save.
    await type("bob", 3, 4);
    club.sends = [];
    await press("Keep mine");
    expect(club.sends).toEqual(["ann [5,null,null,null]"]);
    expect(confirmed()).toEqual(["Saved: Ann Zz."]);
    expect(phone.text()).toContain("Not saved yet: Bob Zz (1 hole)");
  });

  it("one card refused does not stop the ones after it, and who was saved is said by name", async () => {
    await open(page());
    await type("ann", 1, 5);
    await type("bob", 1, 4);
    club.refuses.ann = refusedWith("Hole 1 is out of range.");
    await press(SAVE);
    expect(club.held).toEqual({ bob: [4, n, n, n] });
    expect(notTaken()).toBe("Ann Zz: Hole 1 is out of range.");
    expect(confirmed()).toEqual(["Saved: Bob Zz."]);
  });

  it("a refusal stands whoever is chosen next, and goes when that card is saved, or its typing is cleared", async () => {
    await open(page());
    for (const settle of [
      async () => {
        club.refuses = {};
        await press(SAVE);
        expect(club.held.ann).toEqual([5, n, n, n]);
      },
      async () => type("ann", 1, (club.held.ann?.[0] as number | undefined) ?? null),
    ]) {
      await type("ann", 1, club.held.ann ? 7 : 5);
      club.refuses.ann = refusedWith("Hole 1 is out of range.");
      await press(SAVE);
      await player("cat");
      expect(notTaken()).toBe("Ann Zz: Hole 1 is out of range.");
      await type("bob", 3, 4);
      expect(notTaken()).toBe("Ann Zz: Hole 1 is out of range.");
      await type("bob", 3, n);
      await settle();
      expect(notTaken()).toBe("");
      expect(phone.text()).not.toContain("Not saved yet");
    }
  });

  it("an approved card is never sent: whose it is and what has to happen first are said, and never to press Save", async () => {
    club.held = { ann: [4, 4, 4, 4] };
    await open(page({ ann: "approved" }));
    await type("ann", 1, 5);
    await player("bob");
    expect(phone.text()).toContain("Ann Zz: the card is already approved. An organizer has to reopen it below before it can be changed.");
    expect(phone.text()).not.toContain("Press Save scorecard");

    await press(SAVE);
    expect(club.sends).toEqual([]);
    expect(confirmed()).toEqual([]);
    expect(notTaken()).toBe("Ann Zz: the card is already approved, so it was not changed. An organizer can reopen it below to correct it.");
    expect(phone.text().split("already approved").length - 1, "said once, not in two places").toBe(1);

    // Bob's card beside it: he is saved, she is not, and both are said.
    await type("bob", 1, 4);
    expect(phone.text(), "Save can send Bob's").toContain("Press Save scorecard.");
    await press(SAVE);
    expect(club.held).toEqual({ ann: [4, 4, 4, 4], bob: [4, n, n, n] });
    expect(confirmed()).toEqual(["Saved: Bob Zz."]);
    expect(notTaken()).toContain("Ann Zz: the card is already approved");
    expect(phone.text()).not.toContain("Press Save scorecard");

    // The organizer reopens it: the page is drawn again, the words go, and Save is worth pressing.
    phone.show(page({ ann: "submitted" }));
    await wait(10);
    expect(phone.text()).not.toContain("already approved");
    expect(phone.text()).toContain("Press Save scorecard.");
    await press(SAVE);
    expect(club.held.ann).toEqual([5, 4, 4, 4]);
    expect(confirmed()).toEqual(["Saved."]);
  });

  it("approved while this page was open: the club's own reason is said by name, and the line stops asking for the press", async () => {
    await open(page());
    await type("ann", 1, 5);
    club.refuses.ann = refusedWith(LOCKED_CARD_REFUSAL);
    await player("bob");
    await press(SAVE);
    expect(notTaken()).toBe(`Ann Zz: ${LOCKED_CARD_REFUSAL}`);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole)");
    expect(phone.text()).not.toContain("Press Save scorecard");
  });

  it("a card put back to what the club holds keeps its reason until the next Save, though nothing is left to send", async () => {
    const WHY = "Locked because the round has been closed.";
    club.held = { ann: [4, n, n, n] };
    await open(page());
    await type("ann", 1, 5);
    club.refuses.ann = refusedWith(WHY);
    await press(SAVE);
    expect(drawn.now!.cards.ann).toEqual([4, n, n, n]);
    await player("bob");
    expect(notTaken()).toBe(`Ann Zz: ${WHY}`);
    await type("bob", 1, 4);
    await press(SAVE);
    expect(notTaken()).toBe("");
    expect(confirmed()).toEqual(["Saved."]);
  });

  /**
   * THE TOURNAMENT IS COMPLETED WHILE THE PAGE IS OPEN. Its result is final, so every card goes back to what the club holds
   * (Rule 20.2e) and nothing of it is left on the device. One press does that to every card waiting, so the screen is then the only
   * place the scores are: each is said, by player and hole, in the words used where a reload finds the card final.
   */
  const COMPLETED = "Locked because the tournament is completed. Reopen it on the dashboard to correct a card.";
  const putBackSaid = (who: string, holes: string) => `${who}: this device had scores not saved (${holes}). The card is final, so the club\u2019s is shown.`;
  const times = (words: string) => phone.text().split(words).length - 1;

  it("completed while the page was open: every score put back is said, by player and hole, whoever is on the screen", async () => {
    club.held = { ann: [4, n, n, n] };
    await open(page());
    await type("ann", 1, null);
    await type("ann", 3, 5);
    await type("bob", 2, 6);
    await player("cat");
    club.refuses = { ann: refusedWith(COMPLETED), bob: refusedWith(COMPLETED) };
    await press(SAVE);
    expect(club.sends, "CONTROL: both were sent").toHaveLength(2);
    expect(club.held).toEqual({ ann: [4, n, n, n] });
    expect(notTaken()).toBe(`Ann Zz, Bob Zz: ${COMPLETED}`);
    expect(confirmed()).toEqual([]);
    const ANN = putBackSaid("Ann Zz", "hole 1: blank, hole 3: 5");
    const BOB = putBackSaid("Bob Zz", "hole 2: 6");
    expect(phone.text()).toContain(ANN);
    expect(phone.text()).toContain(BOB);
    expect(phone.text()).not.toContain("Not saved yet");

    // The natural next press, with nothing left to send: the only copy of those scores does not go with it.
    await press(SAVE);
    expect(times(ANN)).toBe(1);
    expect(times(BOB)).toBe(1);

    // Ann's card as it now stands, and Bob's 6 typed and refused once more: each is still said once.
    await player("ann");
    expect(drawn.now!.cards.ann).toEqual([4, n, n, n]);
    await type("bob", 2, 6);
    expect(phone.text(), "CONTROL: it is waiting again").toContain("Not saved yet: Bob Zz (1 hole)");
    await press(SAVE);
    expect(times(ANN)).toBe(1);
    expect(times(BOB)).toBe(1);
  });

  it("a score typed while that save was out is put back with the rest, so it is said with the rest", async () => {
    await open(page());
    await type("ann", 1, 5);
    let answer = () => {};
    club.out = new Promise<void>((done) => (answer = done));
    club.refuses.ann = refusedWith(COMPLETED);
    await press(SAVE);
    expect(club.sends, "CONTROL: the save is still out").toEqual([]);
    put("ann", 2, 3);
    await wait(10);
    answer();
    await wait(10);
    expect(drawn.now!.cards.ann).toEqual(blank);
    expect(phone.text()).toContain(putBackSaid("Ann Zz", "hole 1: 5, hole 2: 3"));
  });

  it("completed while the question was open: the club's newer score is what the card goes back to, and only the hole typed here is said", async () => {
    await open(page());
    await type("ann", 1, 5);
    await type("ann", 4, 4);
    club.held.ann = [6, n, n, n];
    await press(SAVE);
    club.refuses.ann = refusedWith(COMPLETED);
    await press("Use theirs");
    expect(drawn.now!.cards.ann, "the club holds a 6 on the 1st").toEqual([6, n, n, n]);
    expect(phone.text()).toContain(putBackSaid("Ann Zz", "hole 4: 4"));
  });

  it("CONTROL: a card with nothing typed on it, refused the same way, has no score to say", async () => {
    club.held = { ann: [4, n, n, n] };
    await open(page());
    await player("ann");
    club.refuses.ann = refusedWith(COMPLETED);
    await press(SAVE);
    expect(notTaken()).toBe(`Ann Zz: ${COMPLETED}`);
    expect(phone.text()).not.toContain("this device had scores not saved");
  });
});

describe("the side cards at the desk", () => {
  const TEAMS = [["t1", "m1", "ann", "Ann Zz"], ["t2", "m1", "bob", "Bob Zz"], ["t3", "m2", "cat", "Cat Zz"], ["t4", "m2", "dan", "Dan Zz"]] as const;
  const keyOf = (id: string) => {
    const [team, match, player] = TEAMS.find((t) => t[2] === id)!;
    return `${team}:${match}:${player}`;
  };
  const page = () => (
    <TeamEntryClient {...four} stageId="r1" round="Four-Ball" note=""
      teams={TEAMS.map(([teamId, matchId, playerId, playerName]) => ({
        teamId, matchId, teamName: `${playerName} side`, opponentName: "the others", playingHandicap: 0, grossTotal: 0, netTotal: 0, played: 0,
        cards: [{ playerId, playerName, handicap: 0, strokes: [...((club.held[keyOf(playerId)] as (number | null)[]) ?? blank)] }],
      })) as never}
    />
  );
  const match = (id: string) => choose("team-hole-group", id);
  const type = async (id: string, hole: number, v: number | null) => {
    await match(TEAMS.find((t) => t[2] === id)![1]);
    put(keyOf(id), hole, v);
    await wait(10);
  };
  const SAVE = /Save scores/;

  it("a card typed in another match goes with Save scores, and nobody else is given one", async () => {
    await open(page());
    await type("ann", 1, 5);
    await match("m2");
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole)");
    await press(SAVE);
    expect(club.held).toEqual({ [keyOf("ann")]: [5, n, n, n] });
    expect(club.sends).toHaveLength(1);
    expect(phone.text()).not.toContain("Not saved yet");
  });

  it("a card of another match takes nothing another phone has scored since: only the hole typed here is written", async () => {
    club.held = { [keyOf("ann")]: [4, n, n, n] };
    await open(page());
    await type("ann", 3, 5);
    await match("m2");
    club.held[keyOf("ann")] = [6, 3, n, n];
    await press(SAVE);
    expect(club.held).toEqual({ [keyOf("ann")]: [6, 3, 5, n] });
    expect(notTaken()).toBe("");
  });

  it("completed while the page was open: the side cards go back to nothing, so every score is still on its card and waiting", async () => {
    const WHY = "Locked because the tournament is completed. Reopen it on the dashboard to correct a card.";
    await open(page());
    await type("ann", 1, 5);
    await type("cat", 2, 4);
    club.refuses = { [keyOf("ann")]: refusedWith(WHY), [keyOf("cat")]: refusedWith(WHY) };
    await press(SAVE);
    expect(club.sends, "CONTROL: both were sent").toHaveLength(2);
    expect(notTaken()).toBe(`Ann Zz, Cat Zz: ${WHY}`);
    expect(phone.text()).toContain("Not saved yet: Ann Zz (1 hole), Cat Zz (1 hole)");
    await match("m1");
    expect(drawn.now!.cards[keyOf("ann")]).toEqual([5, n, n, n]);
  });

  it("two cards changed elsewhere are asked about in turn, and the answer goes to the named card with another match on the screen", async () => {
    await open(page());
    await type("ann", 1, 5);
    await type("bob", 1, 5);
    Object.assign(club.held, { [keyOf("ann")]: [6, n, n, n], [keyOf("bob")]: [7, n, n, n] });
    await match("m2");
    await press(SAVE);
    expect(notTaken()).toContain("Ann Zz: This card was changed elsewhere");
    expect(phone.text()).toContain("Ann Zz: This card changed while you had it open");
    expect(phone.text()).not.toContain("Bob Zz: This card changed while you had it open");
    await press("Keep mine");
    expect(club.held).toEqual({ [keyOf("ann")]: [5, n, n, n], [keyOf("bob")]: [7, n, n, n] });
    expect(notTaken()).not.toContain("Ann Zz");
    expect(notTaken()).toContain("Bob Zz: This card was changed elsewhere");
    expect(confirmed()).toEqual(["Saved: Ann Zz."]);
    expect(phone.text()).toContain("Bob Zz: This card changed while you had it open");
    await press("Keep mine");
    expect(club.held[keyOf("bob")]).toEqual([5, n, n, n]);
    expect(notTaken()).toBe("");
    expect(phone.text()).not.toContain("Not saved yet");
  });

  it("one refused: named with the reason whichever match is chosen, the other saved by name, never Saved alone", async () => {
    await open(page());
    await type("ann", 1, 5);
    await type("cat", 1, 4);
    club.refuses[keyOf("ann")] = refusedWith("Hole 1 is out of range.");
    await press(SAVE);
    expect(club.held).toEqual({ [keyOf("cat")]: [4, n, n, n] });
    for (const at of ["m1", "m2"]) {
      await match(at);
      expect(notTaken()).toBe("Ann Zz: Hole 1 is out of range.");
      expect(confirmed()).toEqual(["Saved: Cat Zz."]);
    }
    club.refuses = {};
    await press(SAVE);
    expect(club.held[keyOf("ann")]).toEqual([5, n, n, n]);
    expect(notTaken()).toBe("");
  });

  it("on the full card, the reason stands under that card's own Save card button, with the name", async () => {
    await open(page());
    await type("ann", 1, 5);
    club.refuses[keyOf("ann")] = refusedWith("Hole 1 is out of range.");
    await press(/Full card/);
    const saves = phone.box.all().filter((x) => x.nodeName === "BUTTON" && x.textContent === "Save card");
    expect(saves).toHaveLength(4);
    phone.press(saves[0]);
    await wait(10);
    expect(club.sends).toEqual([`${keyOf("ann")} [5,null,null,null]`]);
    expect(notTaken()).toBe("Ann Zz: Hole 1 is out of range.");
    const cardOfAnn = saves[0].parentNode!.parentNode!;
    expect(cardOfAnn.textContent).toContain("Ann Zz: Hole 1 is out of range.");
  });
});

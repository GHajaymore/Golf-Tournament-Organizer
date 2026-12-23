import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { writeWhatChanged, type CardCell } from "@/lib/domain/card-write";
import { matchToOpen } from "@/lib/domain/my-match-open";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * A MATCH CARD SHOWS AND WRITES ONLY THE MATCH WHOSE NAMES ARE ON IT (H9 F2 and F3, 13 Dec 2026).
 *
 * The page draws another match in the same place: staff press the next one in "Matches in this round", and a player's own
 * page was drawn again by the save that won his match. The holes are state, and stayed: match 2's names stood over match
 * 1's holes. These draw the real cards the way the pages do, one after another with nothing in between.
 */
const drawn = vi.hoisted(() => ({ taps: null as unknown, strokes: null as unknown }));
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: unknown) => ((drawn.taps = p), null) }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: unknown) => ((drawn.strokes = p), null) }));

const n = null;
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
beforeEach(async () => {
  vi.useFakeTimers();
  phone = await pressable(<i />);
});
afterEach(() => {
  phone.close();
  vi.useRealTimers();
});

const matchOf = (id: string, b: string, holes: HoleResult[]) => ({
  id, aId: "a", bId: b, aName: "Ann Zz", bName: b, aPlayers: [], bPlayers: [], aTeam: "", bTeam: "", aHandicap: 0, bHandicap: 0, holes,
});

describe("the next match opens its own card", () => {
  it("tapped: match 2 opens blank, and a tap on it is stored on match 2 alone", async () => {
    const rows: Record<string, HoleResult[]> = { m1: [n, n, n, n], m2: [n, n, n, n] };
    const save = async (id: string, holes: HoleResult[], read: HoleResult[]) => {
      const v = writeWhatChanged<HoleResult>({ read, sent: holes, stored: rows[id] });
      if (v.ok) rows[id] = v.card;
      return { ok: v.ok, error: v.ok ? undefined : "changed", holes: rows[id] };
    };
    const keep = (id: string, b: string) => (
      <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null} match={matchOf(id, b, rows[id])} holes={4} pars={[4, 4, 4, 4]} stageId="s1" saveHoles={save} saveResult={async () => ({ ok: true })} />
    );
    const card = () => drawn.taps as { holes: HoleResult[]; onPick: (h: number, v: HoleResult) => void };
    phone.show(keep("m1", "Ben Zz"));
    await wait(10);
    for (const h of [0, 1, 2]) {
      act(() => card().onPick(h, "A"));
      await wait(1_000);
    }
    expect(rows.m1).toEqual(["A", "A", "A", n]); // 3&1, over

    phone.show(keep("m2", "Cy Zz"));
    await wait(50);
    expect(phone.text()).toContain("Cy Zz");
    expect(phone.text(), "match 2 is not over").not.toContain("Match over");
    expect(card().holes).toEqual([n, n, n, n]);
    act(() => card().onPick(3, "B"));
    await wait(2_000);
    expect(rows).toEqual({ m1: ["A", "A", "A", n], m2: [n, n, n, "B"] });
  });

  it("a Final result typed for one match is not in the next one's boxes", async () => {
    const keep = (id: string, b: string) => (
      <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null} match={matchOf(id, b, [n, n, n, n])} holes={4} pars={[4, 4, 4, 4]} stageId="s1" saveHoles={async () => ({ ok: true })} saveResult={async () => ({ ok: true })} />
    );
    const inputs = (name: string) => phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === name);
    const margin = () => phone.find("By how much", (x) => x.nodeName === "INPUT" && String(x.props.placeholder ?? "").includes("3&2"));
    phone.show(keep("m1", "Ben Zz"));
    await wait(10);
    phone.fire(inputs("playmode")[1], "onChange");
    phone.fire(margin(), "onChange", { target: { value: "3&1" } });
    expect(margin().props.value).toBe("3&1");
    phone.show(keep("m2", "Cy Zz"));
    await wait(10);
    phone.fire(inputs("playmode")[1], "onChange");
    expect(margin().props.value).toBe("");
  });

  it("kept on strokes: match 2 opens on its own card, and a score on it goes to match 2", async () => {
    const rows: Record<string, CardCell[]> = { m1: [n, n, n, n], m2: [n, n, n, n] };
    const save = async (id: string, strokes: CardCell[], read: CardCell[]) => {
      const v = writeWhatChanged<CardCell>({ read, sent: strokes, stored: rows[id] });
      if (v.ok) rows[id] = v.card;
      return { ok: v.ok, error: v.ok ? undefined : "changed", cells: rows[id], card: rows[id] as (number | null)[] };
    };
    const keep = (id: string, b: string) => (
      <MatchStrokeKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null}
        match={matchOf(id, b, [n, n, n, n])} card={{ strokes: rows[id], shots: [0, 0, 0, 0], sideBall: false, pickUps: false } as never}
        holes={4} pars={[4, 4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3, 4]} firstHole={1} stageId="s1" holderId="ann" holderName="Ann Zz" save={save}
      />
    );
    const card = () => drawn.strokes as { cards: { me: CardCell[] }; onSet: (id: string, h: number, v: number) => void };
    phone.show(keep("m1", "Ben Zz"));
    await wait(10);
    for (const h of [0, 1]) {
      act(() => card().onSet("me", h, 4));
      await wait(1_000);
    }
    expect(rows.m1).toEqual([4, 4, n, n]);
    phone.show(keep("m2", "Cy Zz"));
    await wait(50);
    expect(card().cards.me).toEqual([n, n, n, n]);
    act(() => card().onSet("me", 2, 6));
    await wait(2_000);
    expect(rows).toEqual({ m1: [4, 4, n, n], m2: [n, n, 6, n] });
  });
});

/** My match with nothing asked for: which one it opens is put in the address, so the save that wins it cannot move it on. */
describe("the match a player's page opens is the match it stays on", () => {
  const mine = [{ id: "m1" }, { id: "m2" }, { id: "m3" }];
  const over = (...ids: string[]) => (m: { id: string }) => ids.includes(m.id);

  it("opened by itself: the first still being played, named in the address", () => {
    expect(matchToOpen({ mine, asked: undefined, isOver: over() })).toEqual({ match: { id: "m1" }, pin: true });
    expect(matchToOpen({ mine, asked: undefined, isOver: over("m1") })).toEqual({ match: { id: "m2" }, pin: true });
  });
  it("drawn again once that match is won: the same match, not the next one", () => {
    expect(matchToOpen({ mine, asked: "m1", isOver: over("m1") })).toEqual({ match: { id: "m1" }, pin: false });
  });
  it("every match over: the last. A match that is not the player's: their own. None: none", () => {
    expect(matchToOpen({ mine, asked: undefined, isOver: () => true })).toEqual({ match: { id: "m3" }, pin: true });
    expect(matchToOpen({ mine, asked: "somebody-elses", isOver: over() })).toEqual({ match: { id: "m1" }, pin: true });
    expect(matchToOpen({ mine: [], asked: "m1", isOver: over() })).toEqual({ match: null, pin: false });
  });
});

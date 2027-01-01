import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import { act, pressable, type Pressable } from "./pressable";

/**
 * THE CARD IN THE NEW LOOK, AND AN APPROVED ONE (`EntryRoom`, 1 Jan 2027). An approved card takes no keys and offers no Save; the organizer,
 * and nobody else, may reopen it, and is asked first. A score typed before the approval came is never shown as the approved card: it
 * keeps its keys and its Save until it has gone. In a browser: `e2e/the-card-scores-are-entered-on.spec.ts`.
 */
const drawn = vi.hoisted(() => ({ onSet: undefined as undefined | ((hole: number, v: number | null) => void), strokes: [] as unknown[], pad: null as null | { id: string; signed?: boolean }[] }));
const reopenScorecard = vi.hoisted(() => vi.fn(async (): Promise<{ ok: boolean; error?: string }> => ({ ok: true })));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (p: { players: { id: string; signed?: boolean }[] }) => {
    drawn.pad = p.players.map(({ id, signed }) => ({ id, signed }));
    return null;
  },
}));
vi.mock("@/components/ScorecardTable", () => ({
  ScorecardTable: (p: { strokes: unknown[]; onSet?: (hole: number, v: number | null) => void }) => {
    drawn.onSet = p.onSet;
    drawn.strokes = p.strokes;
    return null;
  },
}));
vi.mock("@/app/actions/tournament", () => ({ saveScorecard: vi.fn(), saveScorecards: vi.fn(), readScorecardPhoto: vi.fn(), reopenScorecard }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

const FIELD = ["Ada", "Ben", "Cal"].map((name) => ({ id: name.toLowerCase(), name: `zz-${name}`, handicap: 0 }));
const entry = (status: Record<string, string>, isAdmin = true, isOver = "", groups: { playerIds: string[] }[] = [], club: Record<string, (number | null)[]> = {}) => (
  <StrokePlayEntry stageId="r1" players={FIELD as never} pars={[4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3]} holes={3} cardsByPlayer={club as never} cardStatus={status} readOnlyBecause={isOver} isStaff teeGroups={groups as never} room={{ kicker: "Round 1 · Stroke", isAdmin }} />
);

let screen: Awaited<ReturnType<typeof pressable>>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  reopenScorecard.mockClear();
});
afterEach(() => {
  screen.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const isPress = (says: string) => (n: Pressable) => n.nodeName === "BUTTON" && n.textContent === says;
/** A tap as it falls, whether or not the press takes one yet. */
const tap = (says: string) => screen.fire(screen.button(says), "onClick");
const offers = (says: string) => screen.box.all().some(isPress(says));

describe("an approved card, in the new look", () => {
  it("takes no keys and offers no Save, and the card of somebody not approved takes both", async () => {
    screen = await pressable(entry({ ada: "approved" }));
    expect(drawn.onSet).toBeUndefined();
    expect(offers("Save scorecard")).toBe(false);
    screen.close();
    screen = await pressable(entry({ ben: "approved" }));
    expect(drawn.onSet).toBeTypeOf("function");
    expect(offers("Save scorecard")).toBe(true);
  });

  it("is reopened by its yes, never by two taps on Reopen", async () => {
    screen = await pressable(entry({ ada: "approved" }));
    tap("Reopen this card");
    tap("Keep");
    expect(offers("Reopen the card"), "the second tap answered for him").toBe(true);
    await act(async () => tap("Reopen the card"));
    expect(reopenScorecard, "a press that has just changed its words takes no tap").not.toHaveBeenCalled();
    await act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS + 50)));
    await act(async () => tap("Reopen the card"));
    expect(reopenScorecard).toHaveBeenCalledTimes(1);
    expect(reopenScorecard).toHaveBeenCalledWith("r1", "ada");
  });

  it("is not reopened by an assistant, nor once the tournament is completed", async () => {
    screen = await pressable(entry({ ada: "approved" }, false));
    expect(offers("Reopen this card")).toBe(false);
    screen.close();
    screen = await pressable(entry({ ada: "approved" }, true, "The tournament is completed."));
    expect(offers("Reopen this card")).toBe(false);
    expect(offers("Save scorecard")).toBe(false);
  });

  it("keeps the keys and Save while a score typed here is not at the club", async () => {
    screen = await pressable(entry({}));
    act(() => drawn.onSet!(0, 5));
    screen.show(entry({ ada: "approved" }));
    expect(drawn.onSet, "a typed score is shown as the approved card").toBeTypeOf("function");
    expect(offers("Save scorecard")).toBe(true);
  });

  it("approved on another screen while a group is scored: the others keep the pad and Save, and only that card is shut", async () => {
    const both = [{ playerIds: ["ada", "ben"] }];
    screen = await pressable(entry({}, true, "", both));
    screen.fire(screen.button(/Hole by hole$/), "onClick");
    screen.fire(screen.find("Scoring", (n) => n.nodeName === "SELECT" && n.getAttribute("id") === "r1-entry-scoring"), "onChange", { target: { value: "0" } });
    expect(drawn.pad, "CONTROL: the pad holds the pair").toEqual([{ id: "ada", signed: false }, { id: "ben", signed: false }]);
    drawn.pad = null;
    screen.show(entry({ ada: "approved" }, true, "", both));
    expect(drawn.pad, "Ben's pad went with Ada's approval").toEqual([{ id: "ada", signed: true }, { id: "ben", signed: false }]);
    expect(offers("Save scorecard")).toBe(true);
  });

  it("is drawn as the club holds it, never as this screen first read it", async () => {
    screen = await pressable(entry({}, true, "", [], { ada: [4, 4, null] }));
    expect(drawn.strokes, "CONTROL: two holes so far").toEqual([4, 4, null]);
    // Its last hole was sent, and it was approved, from somewhere else.
    screen.show(entry({ ada: "approved" }, true, "", [], { ada: [4, 4, 6] }));
    expect(drawn.strokes).toEqual([4, 4, 6]);
  });

  it("a reopening that was refused is no longer said once the card is open", async () => {
    reopenScorecard.mockResolvedValueOnce({ ok: false, error: "zz not now" });
    screen = await pressable(entry({ ada: "approved" }));
    tap("Reopen this card");
    await act(async () => void (await vi.advanceTimersByTimeAsync(NEW_ACT_MS + 50)));
    await act(async () => tap("Reopen the card"));
    expect(screen.text(), "CONTROL: the refusal is said").toContain("zz not now");
    screen.show(entry({}));
    expect(screen.text()).not.toContain("zz not now");
  });

  it("the pad is the chosen player's: somebody in no group is not shown the last group's", async () => {
    screen = await pressable(entry({}, true, "", [{ playerIds: ["ada", "ben"] }]));
    screen.fire(screen.button(/Hole by hole$/), "onClick");
    screen.fire(screen.find("Scoring", (n) => n.nodeName === "SELECT" && n.getAttribute("id") === "r1-entry-scoring"), "onChange", { target: { value: "0" } });
    expect(drawn.pad?.map((p) => p.id), "CONTROL: the pad holds the pair").toEqual(["ada", "ben"]);
    screen.fire(screen.find("Player", (n) => n.nodeName === "SELECT" && n.getAttribute("id") === "r1-entry-player"), "onChange", { target: { value: "cal" } });
    expect(drawn.pad?.map((p) => p.id), "the name over the pad and the scores under it are different people's").toEqual(["cal"]);
  });
});

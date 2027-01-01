import { createElement, type ComponentType, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, pressable } from "./pressable";

/**
 * n13, THE ONE PRESS AFTER A REFUSAL, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 23 Dec 2026). Final design
 * `design-redraw-race-final-2026-12-22.md`, row 45 (1-i, 1-j) and 4.4-a.
 *
 * The page still shows the final as Ann v Bea; it has been drawn again as Cat v Ann. A press on that page is refused in
 * the ruled words, and the person then has ONE thing to do: open the match as it is. So one press stands beside the words,
 * **Open zz-Cat v zz-Ann**, and it draws the page again (`router.refresh()`). At Score entry it follows a refused hole,
 * result, Clear and concession. On a phone it is offered to Ann, who is in the new final, and never to Bea, who is not.
 *
 * RED on main: the words come and no press does.
 */
const nav = vi.hoisted(() => ({ refresh: (() => {}) as () => void }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: () => nav.refresh() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  redirect: vi.fn(),
  notFound: vi.fn(),
  unstable_rethrow: () => {},
}));
/** The club, as every action of the two modules answers it; `asked` is what was called, by name. */
const club = vi.hoisted(() => ({ asked: [] as string[], answer: { ok: true } as Record<string, unknown> }));
/** `has` as well as `get`: vitest asks whether a name is there before it hands it over. */
function actionModule() {
  return new Proxy({}, {
    has: (_t, key) => typeof key === "string" && key !== "then",
    get: (_t, key) =>
      typeof key === "string" && key !== "then"
        ? async () => {
            club.asked.push(key);
            return club.answer;
          }
        : undefined,
  }) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/courses", actionModule);
/** A plain link: Next's own asks the browser for things this stand-in page has not got. */
vi.mock("@/components/RoomLink", () => ({ default: (p: { children?: ReactNode }) => createElement("a", null, p.children) }));
const drawn = vi.hoisted(() => ({ onPick: null as null | ((hole: number, v: "A" | "B" | "H") => void) }));
vi.mock("@/components/HoleResultCard", () => ({
  HoleResultCard: (p: { onPick?: (hole: number, v: "A" | "B" | "H") => void }) => {
    drawn.onPick = p.onPick ?? null;
    return null;
  },
}));

const { ScoreEntryClient } = await import("@/components/ScoreEntryClient");
const { MatchKeeper } = await import("@/components/MatchKeeper");

/**
 * THE ONE ADAPTER. The design rules the words and the press, and does not name the field that tells a screen which match to
 * open. Assumed: `open`, the match as it is now ("zz-Cat v zz-Ann"), absent for a player no longer in it. A builder whose
 * answer says it another way changes this function and nothing else.
 */
const drawnAgainAnswer = (error: string, open: string | null, forGood = false): Record<string, unknown> => ({ ok: false, error, ...(open ? { open } : {}), ...(forGood ? { forGood: true } : {}) });
const NOW = "zz-Cat v zz-Ann";
const DESK = (what: string) => `This final was drawn again since this page was opened: it is now ${NOW}. ${what}`;

const blank18 = () => new Array(18).fill(null);
/** The final as the page drew it, before the redraw: Ann v Bea. */
const deskMatch = {
  id: "zz-m1", aId: "zz-ann", bId: "zz-bea", aName: "zz-Ann", bName: "zz-Bea", aHandicap: 0, bHandicap: 0,
  groupName: "Final", round: 1, label: "Final", holes: blank18(), status: "pending", aStrokes: blank18(), bStrokes: blank18(),
  drawnAgain: false,
};
let screen: Awaited<ReturnType<typeof pressable>> | null = null;
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => {});
};
async function openDesk(scoreInput: string) {
  screen = await pressable(createElement("i"));
  // Score entry asks how wide the page is as it opens: the desk's width.
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  screen.show(
    createElement(ScoreEntryClient as unknown as ComponentType<Record<string, unknown>>, {
      matches: [deskMatch], format: "Match Play", isStaff: true, isAdmin: true, pars: new Array(18).fill(4),
      strokeIndex: Array.from({ length: 18 }, (_, i) => i + 1), scoreInput,
    }),
  );
  await flush();
}
/** Every button that offers to open a match, by what it says. */
const opens = () => screen!.box.all().filter((x) => x.nodeName === "BUTTON" && /^\s*Open zz-/.test(x.textContent)).map((x) => x.textContent.trim());

beforeEach(() => {
  club.asked = [];
  club.answer = { ok: true };
  nav.refresh = vi.fn();
});
afterEach(() => {
  screen?.close();
  screen = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("row 45: Score entry, a press refused because the final was drawn again (RED on main)", () => {
  const REFUSED: { row: string; scoreInput: string; action: string; said: string; press: () => void | Promise<void> }[] = [
    {
      row: "a hole", scoreInput: "hole-results", action: "saveMatchHoles", said: DESK("Hole 1 was not saved."),
      press: () => screen!.press(screen!.button("Hole 1 halved")),
    },
    {
      row: "the result", scoreInput: "match-result", action: "applyMatchResult", said: DESK("The result, zz-Ann won 3&2, was not saved."),
      press: () => {
        screen!.fire(screen!.find("the margin", (x) => x.nodeName === "INPUT" && x.props.id === "score-entry-result-margin"), "onChange", { target: { value: "3&2" } });
        screen!.press(screen!.button(/Apply result/));
      },
    },
    {
      row: "Clear", scoreInput: "hole-results", action: "clearMatch", said: DESK("Nothing was cleared."),
      press: () => {
        screen!.press(screen!.button(/^\s*Clear\s*$/));
        screen!.press(screen!.button("Clear the match"));
      },
    },
    {
      row: "a concession", scoreInput: "hole-results", action: "forfeitMatch", said: DESK("The concession by zz-Bea was not recorded."),
      press: async () => {
        screen!.press(screen!.button(/zz-Bea concedes/));
        await flush();
        screen!.press(screen!.button(/Record it/));
      },
    },
  ];
  it.each(REFUSED)("$row: the words, and ONE press, Open zz-Cat v zz-Ann, which draws the page again", async ({ scoreInput, action, said, press }) => {
    await openDesk(scoreInput);
    expect(opens(), "CONTROL: nothing has been refused yet").toEqual([]);
    club.answer = drawnAgainAnswer(said, NOW);
    await press();
    await flush();
    expect(club.asked, "CONTROL: the press reached the club").toContain(action);
    expect(screen!.text(), "CONTROL: the club's words are on the screen").toContain(said);
    expect(opens(), "the refusal leaves the secretary on a match that is no longer drawn, with no press to open the one that is").toEqual([`Open ${NOW}`]);
    expect(nav.refresh, "CONTROL: the page has not drawn itself again").not.toHaveBeenCalled();
    screen!.press(screen!.button(/^\s*Open zz-Cat v zz-Ann\s*$/));
    await flush();
    expect(nav.refresh, "the press does not draw the page again").toHaveBeenCalledTimes(1);
  });

  it("CONTROL: a refusal for another reason offers no match to open (green on main, stays green)", async () => {
    await openDesk("hole-results");
    club.answer = { ok: false, error: "zz-this round is closed" };
    await REFUSED[0].press();
    await flush();
    expect(screen!.text()).toContain("zz-this round is closed");
    expect(opens()).toEqual([]);
  });
});

describe("4.4-a: the same press on a phone, for a player in the new final only (RED on main)", () => {
  const n = null;
  const phoneMatch = { id: "m1", aId: "ann", bId: "bea", aName: "zz-Ann", bName: "zz-Bea", aPlayers: [], bPlayers: [], aTeam: "", bTeam: "", aHandicap: 0, bHandicap: 0, holes: [n, n, n, n, n, n] };
  async function refusedOnThePhoneOf(playerId: string, error: string, open: string | null) {
    vi.useFakeTimers();
    screen = await pressable(createElement("i"));
    const saveHoles = vi.fn(async () => drawnAgainAnswer(error, open, true));
    screen.show(
      createElement(MatchKeeper as unknown as ComponentType<Record<string, unknown>>, {
        match: phoneMatch, holes: 6, pars: [4, 4, 4, 4, 4, 4], stageId: "s1", saveHoles, saveResult: vi.fn(),
        sides: { ids: ["ann", "bea"], names: ["zz-Ann", "zz-Bea"] }, drawnAgain: false,
        kept: { door: "me", playerId, eventId: "e1", stageId: "s1", matchWord: "final" },
      }),
    );
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    act(() => drawn.onPick?.(0, "A"));
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(saveHoles, "CONTROL: the tap went to the club").toHaveBeenCalledTimes(1);
    expect(screen.text(), "CONTROL: the club's words are on the screen").toContain(error);
  }

  it("Ann: one press, Open zz-Cat v zz-Ann", async () => {
    await refusedOnThePhoneOf("ann", `This final was drawn again: it is now ${NOW}. Your "hole 1 won by zz-Ann" was not saved, and the club has been told.`, NOW);
    expect(opens(), "Ann is in the new final and has no press to open it").toEqual([`Open ${NOW}`]);
    screen!.press(screen!.button(/^\s*Open zz-Cat v zz-Ann\s*$/));
    expect(nav.refresh, "the press does not draw the page again").toHaveBeenCalledTimes(1);
  });

  it("Bea, no longer in it: the words, and no press to a match that is not hers", async () => {
    await refusedOnThePhoneOf("bea", `This final was drawn again and you are no longer in it: it is now ${NOW}. Your "hole 1 won by zz-Ann" was not saved, and the club has been told.`, null);
    expect(opens(), "Bea was offered a match she is not in").toEqual([]);
  });
});

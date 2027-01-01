import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { act, pressable, type Pressable } from "./pressable";

/**
 * A CARD IS TYPED FOR THE PLAYER THAT WAS CHOSEN, OR FOR NOBODY (Score entry, 1 Jan 2027).
 *
 * Chosen before the page's script was running, kept over another round, or withdrawn at another desk while his card was open: the
 * screen never goes back to the first of the field without a word. In a browser: `e2e/a-player-chosen-early-keeps-his-card.spec.ts`.
 */
type Pad = { players: { id: string }[]; cards: Record<string, (number | null)[]>; onSet: (id: string, hole: number, v: number | null) => void };
const drawn = vi.hoisted(() => ({ now: null as null | Pad }));
vi.mock("@/components/HoleByHoleCard", () => ({
  HoleByHoleCard: (props: Pad) => {
    drawn.now = props;
    return null;
  },
}));
vi.mock("@/components/ScorecardTable", () => ({ ScorecardTable: () => null }));
vi.mock("@/app/actions/tournament", () => ({ saveScorecard: vi.fn(), saveScorecards: vi.fn(), readScorecardPhoto: vi.fn() }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => <a>{p.children}</a> }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));

const FIELD = ["Ada", "Ben", "Cal"].map((name) => ({ id: name.toLowerCase(), name: `zz-${name}`, handicap: 0 }));
type Field = (typeof FIELD[number] & { absent?: boolean })[];
const entry = (round: string, players: Field, lastPlayer?: { current: string }) => (
  <StrokePlayEntry key={round} stageId={round} players={players as never} pars={[4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3]} holes={3} cardsByPlayer={{}} isStaff lastPlayer={lastPlayer} />
);

let screen: Awaited<ReturnType<typeof pressable>>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  drawn.now = null;
});
afterEach(() => {
  screen.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const isPicker = (n: Pressable) => n.nodeName === "SELECT" && String(n.getAttribute("id")).endsWith("-entry-player");
const picker = () => screen.find("the players", isPicker);
const choose = (id: string) => screen.fire(picker(), "onChange", { target: { value: id } });
const whose = () => drawn.now?.players.map((p) => p.id);
/** The screen drawn again, with what is drawn of the card told afresh. */
const show = (e: ReactElement) => {
  drawn.now = null;
  screen.show(e);
};

describe("the player chosen", () => {
  it("before the page's script was running: his card opens, and until then no score could be typed for the first player", async () => {
    let shut: string | null = null;
    screen = await pressable(entry("r1", FIELD), (page) => {
      shut = page.find((n) => n.nodeName === "FIELDSET")!.getAttribute("disabled");
      page.find(isPicker)!.value = "cal";
    });
    expect(shut, "the boxes took a score before the page knew whose").not.toBeNull();
    expect(whose()).toEqual(["cal"]);
    expect(picker().props.value).toBe("cal");
    expect(screen.find("the card", (n) => n.nodeName === "FIELDSET").props.disabled, "the card never woke").toBe(false);
  });

  it("another round opens on him, and on nobody where he is marked out of it", async () => {
    const last = { current: "" };
    screen = await pressable(entry("r1", FIELD, last));
    expect(whose(), "CONTROL: nobody chosen, so the first of the field").toEqual(["ada"]);
    choose("ben");
    show(entry("r2", FIELD, last));
    expect(whose()).toEqual(["ben"]);
    show(entry("r3", FIELD.map((p) => ({ ...p, absent: p.id === "ben" })), last));
    expect(drawn.now, "a card was opened for somebody nobody chose").toBeNull();
    expect(picker().textContent).toMatch(/^Choose a player/);
    choose("cal");
    expect(whose()).toEqual(["cal"]);
  });

  it("withdrawn at another desk while his card was open: said by name, nobody is chosen, and his scores are on nobody else's card", async () => {
    screen = await pressable(entry("r1", FIELD));
    choose("ben");
    act(() => drawn.now!.onSet("ben", 0, 7));
    expect(drawn.now!.cards.ben[0]).toBe(7);
    show(entry("r1", FIELD.filter((p) => p.id !== "ben")));
    expect(screen.text()).toContain("zz-Ben is no longer in this round.");
    expect(drawn.now, "a card stands open under the words").toBeNull();
    expect(picker().props.value).toBe("");
    choose("ada");
    expect(screen.text()).not.toContain("no longer in this round");
    expect(drawn.now!.cards).toEqual({ ada: [null, null, null] });
  });

  it("another player's scores not saved yet are still said by his name while no card is open", async () => {
    screen = await pressable(entry("r1", FIELD));
    choose("cal");
    act(() => drawn.now!.onSet("cal", 0, 6));
    choose("ben");
    expect(screen.text(), "CONTROL: said while a card is open").toMatch(/zz-Cal[^.]*not saved yet|not saved yet[^.]*zz-Cal/i);
    show(entry("r1", FIELD.filter((p) => p.id !== "ben")));
    expect(drawn.now).toBeNull();
    expect(screen.text()).toMatch(/zz-Cal[^.]*not saved yet|not saved yet[^.]*zz-Cal/i);
  });

  it("CONTROL: nobody is left in the field: the way to add somebody, as before", async () => {
    screen = await pressable(entry("r1", []));
    expect(screen.text()).toContain("No confirmed players yet");
  });
});

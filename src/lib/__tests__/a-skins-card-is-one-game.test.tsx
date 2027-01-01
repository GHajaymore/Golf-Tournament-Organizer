import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What each door was sent, in order, and what it answers: the next of its list (an Error is thrown), else yes. */
const { club, doors } = vi.hoisted(() => {
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = () => undefined;
  const told = { answers: {} as Record<string, unknown[]>, sent: [] as { door: string; args: unknown[] }[] };
  /** Made in here: a mocked module is asked for before a line of this file has run. */
  const doors = () =>
    new Proxy({} as Record<string, unknown>, {
      has: () => true,
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              told.sent.push({ door: key, args });
              const answer = told.answers[key]?.shift() ?? { ok: true };
              if (answer instanceof Error) throw answer;
              return answer;
            }
          : undefined,
    });
  return { club: told, doors };
});
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/group-games",
}));
vi.mock("@/app/actions/bet-name", () => doors());
vi.mock("@/app/actions/skins", () => doors());
vi.mock("@/components/scope-lock-focus", () => ({ SCOPE_LOCK_BANNER_ID: "scope-lock-banner", focusScopeLockBanner: () => {} })); // it watches the page
vi.mock("@/components/FieldInfo", () => ({ default: () => null })); // it measures itself, and nothing here is laid out
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // the same

import { SkinsPotClient, type SkinsView } from "@/components/SkinsPotClient";
import { anotherGameWords, enterABuyIn } from "@/lib/domain/game-press";
import { GAME_IS_SETTLED, STAKE_IS_SETTLED } from "@/lib/domain/pot-entry";
import type { Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";
import { buttonSaying, byIdEnding, draw, enter, pressButton, settled, the, typeInto, type Screen } from "./untouched-money-box-harness";

/**
 * THE SKINS CARD IS ONE GAME, AND NAMES GO INTO THAT ONE (the Golf Product Lead's ruling of 25 Dec 2026; the hard cases are the ruling's,
 * worked by hand there). Holes looked like it changed the game the card showed. It never did: Save starts a second game, on its own card.
 * So a secretary put Holes on Front 9, saved, and ticked the four who had paid: into All 18, where another player wins the money.
 *
 * What a press SENT is what is held here, not only what is drawn: at no moment may a press on the card write names, a tick-in or a
 * removal to a game other than the one its title names. On real rows: `a-casual-round-shows-every-skins-game.audit.test.ts`. On a real
 * phone: `e2e/skins-card-holes.spec.ts`.
 *
 *   npx vitest run a-skins-card-is-one-game
 */
const [ANN, BEA, CAT, DOT] = ["zz-ann", "zz-bea", "zz-cat", "zz-dot"];
const NAME: Record<string, string> = { [ANN]: "zz Ann", [BEA]: "zz Bea", [CAT]: "zz Cat", [DOT]: "zz Dot" };
const FOUR = [ANN, BEA, CAT, DOT];
const LARCH = "zz-Larch four";
const card = (over: Partial<SkinsView> = {}, locked = false, begun = false) => {
  const view: SkinsView = {
    buyInCents: 600, stakeNote: "", net: false, scope: "full", roundHoles: 18, entrantIds: [], pendingIds: [],
    field: FOUR.map((id) => ({ id, name: NAME[id], playing: true })), result: null, inDispute: false, transfers: [], nameById: NAME, holes: [], ...over,
  };
  return <SkinsPotClient rounds={[{ stageId: "s1", label: "Round 1" }]} activeStageId="s1" view={view} groupKey={LARCH} groupLabel={LARCH} locked={locked} begun={begun} />;
};

let screen: Screen;
beforeEach(() => {
  club.sent.length = 0;
  club.answers = {};
  theClubAnswers(ALL_WELL);
  vi.spyOn(console, "error").mockImplementation(() => {}); // a lost answer is written to the browser's console, by design
});
afterEach(() => {
  screen?.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const holes = () => byIdEnding(screen, "-holes");
const chooses = (scope: "full" | "front" | "back") => typeInto(holes(), scope);
const buyIn = () => byIdEnding(screen, "-buyin");
const types = async (figure: string) => {
  await enter(buyIn());
  await typeInto(buyIn(), figure);
};
const presses = (words: string) => pressButton(screen, buttonSaying(screen, words));
const shut = (words: string) => buttonSaying(screen, words).props.disabled === true;
const drawnNow = (words: string) => screen.box.all().some((n) => n.nodeName === "BUTTON" && n.textContent.trim() === words);
const title = () => the(screen, "the card's title", (n) => n.getAttribute("class") === "card-title").textContent.trim();
const said = (role: "alert" | "status") => screen.box.all().filter((n) => n.getAttribute("role") === role).map((n) => n.textContent.trim());
const tickBox = (id: string): Pressable => the(screen, `the tick for ${NAME[id]}`, (n) => n.nodeName === "LABEL" && n.textContent.startsWith(NAME[id])).querySelector("input")!;
const ticks = (id: string, on = true) => screen.fire(tickBox(id), "onChange", { target: { checked: on } });
const ticked = () => FOUR.filter((id) => tickBox(id).props.checked === true);
const sentTo = (door: string) => club.sent.filter((s) => s.door === door).map((s) => s.args);
/** Every press that names a game, and the holes it names. The start is the one that may name another. */
const listPresses = () => [...sentTo("setSkinsEntrants").map((a) => a[2]), ...sentTo("confirmSkinsEntry").map((a) => a[2]), ...sentTo("removeSkinsPot").map((a) => a[2])];

const BELOW_IS_ALL_18 = "Below is the All 18 game. To change who is in it, put Holes back to All 18.";
const FRONT_STARTED = "Front 9 game started. It has its own card.";

describe("the title says which game the card is", () => {
  it.each([["full", "All 18"], ["front", "Front 9"], ["back", "Back 9"]] as const)("SC-1 an eighteen-hole round, a %s game: its title ends with %s", async (scope, words) => {
    screen = await draw(card({ scope }));
    expect(title()).toBe(`${LARCH} — Skins — gross · ${words}`);
  });

  it("SC-2 a nine-hole round names no holes, asks for none, and its list is open (the ruling's case 6a)", async () => {
    screen = await draw(card({ roundHoles: 9, scope: "front" }));
    expect(title()).toBe(`${LARCH} — Skins — gross`);
    expect(screen.box.all().some((n) => (n.getAttribute("id") ?? "").endsWith("-holes"))).toBe(false);
    expect(shut("Change")).toBe(false);
  });
});

describe("Holes says other holes than the card's own", () => {
  it("SC-3 Front 9 chosen and not started: the button says what it does, the line says whose list is below, and the list waits; put back, all is as it was (case 1)", async () => {
    screen = await draw(card({ entrantIds: [ANN], pendingIds: [DOT] }));
    await chooses("front");
    expect(title(), "the title moved with the select").toBe(`${LARCH} — Skins — gross · All 18`);
    expect(drawnNow("Save"), "Save still reads as a change to this game").toBe(false);
    expect(shut("Start a Front 9 game")).toBe(false);
    expect(said("status")).toEqual([BELOW_IS_ALL_18]);
    for (const control of ["Change", "Remove this pot", "Tick in zz Dot"]) {
      const at = buttonSaying(screen, control);
      expect(at.props.disabled, `${control} can be pressed while Holes says Front 9`).toBe(true);
      const why = the(screen, `the line ${control} points at`, (n) => n.getAttribute("id") === at.getAttribute("aria-describedby"));
      expect(why.textContent.trim(), `${control} does not say why`).toBe(BELOW_IS_ALL_18);
    }
    expect(screen.text(), "who asked to join is not shown any more").toContain("zz Dot");
    await chooses("full");
    expect(shut("Save")).toBe(false);
    expect(said("status")).toEqual([]);
    for (const control of ["Change", "Remove this pot", "Tick in zz Dot"]) {
      expect(buttonSaying(screen, control).props.disabled, `${control} stayed shut`).toBeFalsy();
      expect(buttonSaying(screen, control).getAttribute("aria-describedby"), `${control} points at a line that is gone`).toBeNull();
    }
    expect(club.sent, "choosing holes wrote something").toEqual([]);
  });

  it("SC-4 no buy-in: refused in words and still on Front 9; then $6: the Front 9 game is started, and the card is All 18 again with its own box (case 2)", async () => {
    screen = await draw(card({ buyInCents: 0 }));
    const own = buyIn().props.value;
    await chooses("front");
    club.answers.saveSkinsPot = [{ ok: false, error: enterABuyIn("front") }];
    await presses("Start a Front 9 game");
    expect(said("alert")).toEqual(["Enter a buy-in per player to start a Front 9 game."]);
    expect(holes().props.value, "the choice was taken back over a missing buy-in").toBe("front");
    expect(said("status")).toEqual([BELOW_IS_ALL_18]);
    expect(shut("Change")).toBe(true);
    await types("6");
    await presses("Start a Front 9 game");
    expect(sentTo("saveSkinsPot").at(-1)?.[1]).toMatchObject({ scope: "front", buyInCents: 600, groupKey: LARCH });
    expect(holes().props.value, "Holes stays on the game that has its own card now").toBe("full");
    expect(buyIn().props.value, "the other game's price stands in this card's box").toBe(own);
    expect(said("alert")).toEqual([]);
    expect(said("status")).toEqual([FRONT_STARTED]);
    expect(shut("Change")).toBe(false);
  });

  it("SC-5 her ticks are kept while she starts another game, and go into the game the title names (case 3)", async () => {
    screen = await draw(card({ entrantIds: [ANN, BEA] }));
    await presses("Change");
    ticks(CAT);
    await chooses("front");
    expect(ticked(), "her ticks were thrown away").toEqual([ANN, BEA, CAT]);
    for (const id of FOUR) expect(tickBox(id).props.disabled, `${NAME[id]} can be ticked while Holes says Front 9`).toBe(true);
    expect([shut("Save who paid in"), shut("Everyone with a card")]).toEqual([true, true]);
    expect(buttonSaying(screen, "Cancel").props.disabled, "she cannot shut the list").toBeFalsy();
    await presses("Start a Front 9 game");
    expect(sentTo("saveSkinsPot").at(-1)?.[1]).toMatchObject({ scope: "front", buyInCents: 600 });
    expect(ticked()).toEqual([ANN, BEA, CAT]);
    await presses("Save who paid in");
    expect(sentTo("setSkinsEntrants").map((a) => [a[2], a[3], a[4]])).toEqual([["full", [ANN, BEA, CAT], LARCH]]);
  });

  it("SC-6 Cancel shuts the list while Holes says Back 9, and it cannot be opened again until Holes is back", async () => {
    screen = await draw(card({ entrantIds: [ANN] }));
    await presses("Change");
    await chooses("back");
    await presses("Cancel");
    expect(shut("Change")).toBe(true);
    expect(said("status")).toEqual([BELOW_IS_ALL_18]);
    expect(club.sent).toEqual([]);
  });

  it("SC-7 an ask is ticked in to the card's own game, once Holes is back (case 4)", async () => {
    screen = await draw(card({ pendingIds: [DOT] }));
    await chooses("back");
    expect(shut("Tick in zz Dot")).toBe(true);
    await chooses("full");
    await presses("Tick in zz Dot");
    expect(sentTo("confirmSkinsEntry")).toEqual([["s1", false, "full", LARCH, DOT, true]]);
  });

  it("SC-8 that game already stands: refused in its words, Holes and the buy-in go back, and one more press does not price THIS game with the other's figure (case 7)", async () => {
    screen = await draw(card());
    await types("20");
    await chooses("front");
    const stands = "There is already a Front 9 skins game at $6.00 a player. Change it on its own card.";
    club.answers.saveSkinsPot = [{ ok: false, error: stands, changed: { buyInCents: 600, stakeNote: "" } }];
    await presses("Start a Front 9 game");
    expect(said("alert")).toEqual([stands]);
    expect(holes().props.value).toBe("full");
    expect(buyIn().props.value).toBe("6.00");
    expect(said("status")).toEqual([]);
    expect(shut("Change")).toBe(false);
    await presses("Save");
    expect(sentTo("saveSkinsPot"), "the All 18 game was given the figure typed for the Front 9 one").toHaveLength(1);
  });

  it("SC-9 a figure the box cannot take, and an answer that never came: Holes stays, and the list still waits", async () => {
    screen = await draw(card());
    await types("abc");
    await chooses("front");
    await presses("Start a Front 9 game");
    expect(sentTo("saveSkinsPot"), "CONTROL: abc is no figure").toEqual([]);
    expect([said("alert").length, holes().props.value, shut("Change")]).toEqual([1, "front", true]);
    await types("8");
    club.answers.saveSkinsPot = [new TypeError("Failed to fetch")];
    await presses("Start a Front 9 game");
    expect(sentTo("saveSkinsPot")).toHaveLength(1);
    expect([said("alert").length, holes().props.value, shut("Change")]).toEqual([1, "front", true]);
    expect(said("status"), "it is said to be started, and nobody knows").toEqual([BELOW_IS_ALL_18]);
  });

  it("SC-10 the started line goes with the next press, and with the next choice of Holes", async () => {
    screen = await draw(card());
    await chooses("front");
    await presses("Start a Front 9 game");
    expect(said("status")).toEqual([FRONT_STARTED]);
    await presses("Change");
    expect(said("status")).toEqual([]);
    await presses("Cancel");
    await chooses("back");
    await presses("Start a Back 9 game");
    expect(said("status")).toEqual(["Back 9 game started. It has its own card."]);
    await chooses("front");
    expect(said("status")).toEqual([BELOW_IS_ALL_18]);
    expect(shut("Start a Front 9 game")).toBe(false);
    await chooses("full");
    expect(said("status"), "the last game started is said again beside no press").toEqual([]);
  });
});

describe("the page moves under the choice", () => {
  it("SC-11 the card was only an offer, and the page draws it again as the game she started: it is that game, and says nothing of another card", async () => {
    screen = await draw(card({ buyInCents: 0 }));
    await types("6");
    await chooses("front");
    await presses("Start a Front 9 game");
    screen.show(card({ scope: "front", buyInCents: 600 }));
    expect(title()).toBe(`${LARCH} — Skins — gross · Front 9`);
    expect([holes().props.value, said("status"), shut("Change"), drawnNow("Save")]).toEqual(["front", [], false, true]);
    await presses("Change");
    await presses("Save who paid in");
    expect(sentTo("setSkinsEntrants").map((a) => a[2])).toEqual(["front"]);
  });

  it("SC-12 the tournament is completed on another screen while Holes says Front 9: Holes and Save shut, and who is in is still hers to change (case 6b)", async () => {
    screen = await draw(card({ entrantIds: [ANN] }));
    await chooses("front");
    screen.show(card({ entrantIds: [ANN] }, true));
    expect(title()).toBe(`${LARCH} — Skins — gross · All 18`);
    expect([holes().props.value, holes().props.disabled, shut("Save"), shut("Remove this pot")]).toEqual(["full", true, true, true]);
    expect(said("status")).toEqual([]);
    await presses("Change");
    ticks(BEA);
    await presses("Save who paid in");
    expect(sentTo("setSkinsEntrants").map((a) => [a[2], a[3]])).toEqual([["full", [ANN, BEA]]]);
  });

  it("SC-13 the round is cut to nine holes on another screen while Holes says Back 9: no choice is left behind with no way to take it back", async () => {
    screen = await draw(card({ entrantIds: [ANN] }));
    await chooses("back");
    screen.show(card({ entrantIds: [ANN], roundHoles: 9, scope: "front" }));
    expect([shut("Save"), shut("Change"), said("status")]).toEqual([false, false, []]);
  });
});

/** A group's game is settled before its first score (Golf, 30 Dec 2026): its players' card is greyed, and says why. The desk's never is. */
describe("one of the game's people has a score", () => {
  it("SC-17 drawn to a player after it: Holes, Save, Change, Remove and the tick-in are shut and point at the line that says why, and only the name is open", async () => {
    screen = await draw(card({ entrantIds: [ANN], pendingIds: [DOT] }, false, true));
    expect(said("status")).toEqual([GAME_IS_SETTLED]);
    expect(holes().props.disabled, "Holes can be changed").toBe(true);
    for (const control of ["Change", "Remove this pot", "Tick in zz Dot"]) {
      const why = the(screen, `the line ${control} points at`, (n) => n.getAttribute("id") === buttonSaying(screen, control).getAttribute("aria-describedby"));
      expect(why.textContent.trim(), `${control} does not say why`).toBe(GAME_IS_SETTLED);
    }
    const live = screen.box.all().filter((n) => n.nodeName === "BUTTON" && !n.props.disabled).map((n) => n.textContent.trim());
    expect(live, "a control the club would refuse can be pressed").toEqual(["Rename"]);
  });

  it("SC-18 while Holes says Front 9 on a card drawn before it: the card is All 18 again, greyed, and the line is the game's own", async () => {
    screen = await draw(card({ entrantIds: [ANN] }));
    await chooses("front");
    screen.show(card({ entrantIds: [ANN] }, false, true));
    expect([holes().props.value, drawnNow("Save"), shut("Save"), said("status")]).toEqual(["full", true, true, [GAME_IS_SETTLED]]);
  });

  it("SC-19 a buy-in typed on a card drawn before it is refused in words, and the box goes back to what the club holds", async () => {
    screen = await draw(card());
    await types("20");
    club.answers.saveSkinsPot = [{ ok: false, error: STAKE_IS_SETTLED, changed: { buyInCents: 600, stakeNote: "" } }];
    await presses("Save");
    expect([said("alert"), buyIn().props.value]).toEqual([[STAKE_IS_SETTLED], "6.00"]);
    expect(sentTo("saveSkinsPot")).toHaveLength(1);
  });
});

describe("whatever is pressed on the card, only a start may name another game", () => {
  it.each(["front", "back"] as const)("SC-14 an All 18 card with Holes on %s: no control that is not shut writes to the list, takes an ask or takes the game off", async (other) => {
    for (const open of [false, true]) {
      club.sent.length = 0;
      screen = await draw(card({ entrantIds: [ANN], pendingIds: [DOT] }));
      if (open) await presses("Change");
      await chooses(other);
      const live = screen.box.all().filter((n) => n.nodeName === "BUTTON" && !n.props.disabled).map((n) => n.textContent.trim());
      expect(live.sort(), "a control below the line can be pressed").toEqual([...(open ? ["Cancel"] : []), "Rename", anotherGameWords("full", other).start].sort());
      expect(listPresses()).toEqual([]);
      if (!open) screen.close();
    }
  });

  it("SC-16 and a press that reaches Save who paid in all the same, shut or not, names the game in the title", async () => {
    screen = await draw(card({ entrantIds: [ANN] }));
    await presses("Change");
    ticks(BEA);
    await chooses("front");
    expect(shut("Save who paid in"), "CONTROL: it is shut").toBe(true);
    screen.fire(buttonSaying(screen, "Save who paid in"), "onClick", {}); // the shut button's own press, as if it were not shut
    await settled();
    expect(sentTo("setSkinsEntrants").map((a) => [a[2], a[3]])).toEqual([["full", [ANN, BEA]]]);
  });
});

describe("the words, each once", () => {
  it("SC-15 are the ruling's, All 18 with its own article", () => {
    expect(anotherGameWords("full", "back")).toEqual({ start: "Start a Back 9 game", whoseList: BELOW_IS_ALL_18, started: "Back 9 game started. It has its own card." });
    expect(anotherGameWords("back", "full")).toEqual({
      start: "Start an All 18 game", whoseList: "Below is the Back 9 game. To change who is in it, put Holes back to Back 9.", started: "All 18 game started. It has its own card.",
    });
  });
});

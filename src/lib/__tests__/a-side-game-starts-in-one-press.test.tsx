import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ComponentType } from "react";

/** Every press the screens made, door by door, in order. Each is answered as a start is (`{ ok: true, id }`): these rows hold what is SENT and SAID. */
const club = vi.hoisted(() => {
  const sent: { door: string; args: unknown[] }[] = [];
  const doors = () =>
    new Proxy({} as Record<string, unknown>, {
      has: () => true,
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              sent.push({ door: key, args });
              return { ok: true, id: "zz-started" };
            }
          : undefined,
    });
  return { sent, doors };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/me/money",
  redirect: () => {},
  notFound: () => {},
}));
vi.mock("@/components/scope-lock-focus", () => ({ SCOPE_LOCK_BANNER_ID: "scope-lock-banner", focusScopeLockBanner: () => {} })); // it watches the page
vi.mock("@/lib/bring-into-view", async (original) => ({ ...(await original<typeof import("@/lib/bring-into-view")>()), bringIntoView: () => {} })); // it measures the page
vi.mock("@/app/actions/side-games", () => club.doors());
vi.mock("@/app/actions/skins", () => club.doors());
vi.mock("@/app/actions/contests", () => club.doors());
vi.mock("@/app/actions/money-setup", () => club.doors());
vi.mock("@/app/actions/bet-name", () => club.doors());
vi.mock("@/app/actions/tournament", () => club.doors());
vi.mock("@/lib/db", () => ({ prisma: {} }));
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { SideBetStart } from "@/components/SideBetStart";
import { ContestsClient, type ContestView, type SideGameView } from "@/components/ContestsClient";
import { SkinsPotClient, type SkinsView } from "@/components/SkinsPotClient";
import { DERIVED_LABEL } from "@/lib/domain/derived-games";
import { buttonSaying, byId, draw, pressButton, saying, the, typeInto, type Screen } from "./untouched-money-box-harness";
import type { Pressable } from "./pressable";

/**
 * THE START FORM SENDS ONE PRESS, A PLAYER STARTS IT WITH HIMSELF IN, AND A TICK IS NOT A TAKE (piece D of D19-UNTOUCHED-BOX, the
 * screens). Hard cases written before the build, by the Test Engineer, not the builder, from: Golf's "Gaps decided" (a), "Piece D:
 * consent and wording" 1 and "Piece D: four more" 1, 2 and 4 (23 Dec), the Principal Engineer's "one press" design and its Amendment
 * (A1 to A3), and the main session's decision that the tick-in words land with piece D (today's "take their money" is false: TourneyHQ
 * records money and never moves it).
 *
 *   the start form, a player   SB-F1 his own name ticked and fixed, no field, `Start it`, the piece D line and no word of phones or
 *                                    a code; Create sends ONE press carrying him alone and calls neither players door; then
 *                                    `Started. You're in.`
 *   the start form, staff      SB-F2 the whole field, `Pick at least two` until two are ticked, then `Start it with 2`: one press
 *   the people under the name  SB-F3 offered only the people of a game under EXACTLY that name IN THE STORE OF THE KIND CHOSEN; with
 *                                    only skins there and a side game chosen, nobody but himself, and no name of theirs on the page
 *   the tick-in control        SB-T1 a side game, SB-T2 a contest, SB-T3 a skins game, each with an asker: `Asked to join (1)`,
 *                                    `Tick in <Name>`, `They are not in the game until you tick them in.`; no "take", no stake on
 *                                    the control; SB-T4 a game played for a pint shows no money figure in it
 *
 * The page's half of SB-F3 (a game he is NOT shown gives the form nothing: SB-F4) and the link a refusal carries (SB-L) are browser
 * rows (`e2e/a-start-over-a-standing-game-says-where-to-change-it.spec.ts`). The door's half is the audit file
 * (`a-money-or-settings-press-keeps-what-it-did-not-send.audit.test.ts`). RED on main, every row but the last (its CONTROL): the form
 * presses twice, shows the field to everybody, and the chips say "take their money".
 *
 *   npx vitest run a-side-game-starts-in-one-press
 */

const pressesTo = (door: string) => club.sent.filter((s) => s.door === door).map((s) => s.args);
const ME = { id: "p1", name: "zz Perpetua Hollowell" };
const AMBROSE = { id: "p2", name: "zz Ambrose Quennell" };
const LETTICE = { id: "p3", name: "zz Lettice Varrow" };
const FIELD = [ME, AMBROSE, LETTICE];
const NAME = "zz Friday four";
const PLAYER_LINE = "You start it with yourself in. The organizer can add anybody else.";

type Under = { name: string; store: "skins" | "side"; people: string[] };
/**
 * THE START FORM AS A PAGE DRAWS IT. The props the design adds are named HERE and nowhere else: `asPlayer` (required: `/me/money`
 * passes true, Side games passes whether the viewer is a player), his own player id, and `under` (A2: the people of each game he is
 * shown, by name and store). The design does not name the prop for his id; `playerId` is this file's guess. If the build chose other
 * names, change them here, never in a row.
 */
const startForm = (p: { asPlayer: boolean; under?: Under[] }) =>
  createElement(SideBetStart as unknown as ComponentType<Record<string, unknown>>, {
    stageId: "s1",
    field: FIELD,
    taken: [],
    groups: [],
    asPlayer: p.asPlayer,
    playerId: p.asPlayer ? ME.id : undefined,
    under: p.under ?? [],
  });

/** A person's chip in "Who is in", by the name on it; null when the form does not offer that person. */
const chip = (screen: Screen, name: string): Pressable | null =>
  screen.box.all().find((n) => n.nodeType === 1 && n.nodeName === "BUTTON" && n.getAttribute("aria-pressed") !== null && n.textContent.trim() === name) ?? null;

/**
 * HIS OWN NAME IN THE FORM, TICKED AND FIXED: drawn (as a chip or as words), and wherever it is drawn as a chip, ticked, and still
 * ticked after a press of it. Fails in words when it is not there.
 */
function ownNameIsFixed(screen: Screen) {
  const drawn = () => screen.box.all().filter((n) => n.nodeType === 1 && n.textContent.trim() === ME.name);
  expect(drawn().length, "his own name is not in the form he starts it from").toBeGreaterThan(0);
  for (const n of drawn().filter((d) => d.nodeName === "BUTTON" && d.getAttribute("aria-pressed") !== null)) {
    expect(n.getAttribute("aria-pressed"), "his own name is in the form but not ticked").toBe("true");
    if (!n.props.disabled) screen.press(n);
  }
  for (const n of drawn().filter((d) => d.nodeName === "BUTTON" && d.getAttribute("aria-pressed") !== null)) {
    expect(n.getAttribute("aria-pressed"), "his own name could be ticked out of a game he starts").toBe("true");
  }
}

/** Open the form, name the game and choose it, as a person does. */
async function begin(screen: Screen, kind: "skins" | "birdies", name = NAME, buyIn = "20") {
  await pressButton(screen, saying(screen, "Start a side game"));
  if (kind === "birdies") await pressButton(screen, buttonSaying(screen, DERIVED_LABEL.birdies));
  await typeInto(byId(screen, "side-bet-name"), name);
  await typeInto(byId(screen, "side-bet-buyin"), buyIn);
}

/** What a start press carries in its people, wherever its door takes them: the side game door's sixth place, the skins door's input. */
const startOf = (door: string, args: unknown[]): unknown => {
  const at = door === "saveSkinsPot" ? args[1] : args[5];
  return at && typeof at === "object" && "start" in at ? (at as { start: unknown }).start : undefined;
};

let screen: Screen;
beforeEach(() => {
  club.sent.length = 0;
});
afterEach(() => {
  screen?.close();
});

describe("the start form, drawn for a player (Golf, Piece D: consent and wording 1; four more 4)", () => {
  for (const kind of ["skins", "birdies"] as const) {
    const door = kind === "skins" ? "saveSkinsPot" : "saveSideGame";
    it(`SB-F1 (${kind}) his own name ticked and fixed, no field, Start it, the piece D line; Create sends ONE press carrying him alone, then Started. You're in.`, async () => {
      screen = await draw(startForm({ asPlayer: true }));
      await begin(screen, kind);
      ownNameIsFixed(screen);
      const text = screen.text();
      for (const other of [AMBROSE, LETTICE]) expect(text, `the form offers a player the field (${other.name})`).not.toContain(other.name);
      expect(text, "the line under the list is not the piece D sentence").toContain(PLAYER_LINE);
      expect(text, "the form says the others join from their phones before there is a way to").not.toMatch(/own phones/i);
      expect(text, "the form speaks of a code before there is one").not.toMatch(/\bcode\b/i);
      expect(text, "a player is asked for two ticks").not.toContain("Pick at least two");

      await pressButton(screen, buttonSaying(screen, "Start it"));
      const sent = club.sent.filter((s) => s.door === door);
      expect(sent.length, "Create did not send exactly ONE press").toBe(1);
      expect(startOf(door, sent[0].args), "the press does not carry the people, or carries more than him").toEqual({ playerIds: [ME.id] });
      expect(pressesTo("setSkinsEntrants").concat(pressesTo("setSideGameEntrants")), "a start still names its people in a second press").toEqual([]);
      expect(screen.text(), "the player is not told he is in").toMatch(/Started\. You['’]re in\./);
    });
  }
});

describe("the start form, drawn for staff: unchanged but for the one press (Golf, ibid.; SB-F2)", () => {
  it("SB-F2 the whole field, Pick at least two until two are ticked, then Start it with 2: one press carrying both", async () => {
    screen = await draw(startForm({ asPlayer: false }));
    await begin(screen, "birdies");
    for (const person of FIELD) expect(chip(screen, person.name), `staff are not offered ${person.name}`).not.toBeNull();
    const floor = buttonSaying(screen, "Pick at least two");
    expect(floor.props.disabled, "Create is pressable with nobody ticked").toBeTruthy();
    screen.press(chip(screen, AMBROSE.name)!);
    screen.press(chip(screen, LETTICE.name)!);
    expect(screen.text()).not.toContain(PLAYER_LINE);
    await pressButton(screen, buttonSaying(screen, "Start it with 2"));
    const sent = pressesTo("saveSideGame");
    expect(sent.length).toBe(1);
    const start = startOf("saveSideGame", sent[0]) as { playerIds?: string[] } | undefined;
    expect([...(start?.playerIds ?? [])].sort(), "the press does not carry the two ticked").toEqual([AMBROSE.id, LETTICE.id]);
    expect(pressesTo("setSideGameEntrants")).toEqual([]);
  });
});

describe("the people under the name he typed: the same store only (Golf, Piece D: four more 1; the design, A2)", () => {
  const both: Under[] = [
    { name: NAME, store: "side", people: [ME.id, AMBROSE.id] },
    { name: NAME, store: "skins", people: [ME.id, LETTICE.id] },
  ];

  it("SB-F3 a side game chosen: offered Ambrose (in a side game under that name), never Lettice (in its skins); ticked, the press carries both", async () => {
    screen = await draw(startForm({ asPlayer: true, under: both }));
    await begin(screen, "birdies");
    expect(chip(screen, AMBROSE.name), "a person in a side game under that name is not offered").not.toBeNull();
    expect(chip(screen, LETTICE.name), "a person of the skins under that name is offered for a side game").toBeNull();
    screen.press(chip(screen, AMBROSE.name)!);
    await pressButton(screen, buttonSaying(screen, "Start it with 2"));
    const start = startOf("saveSideGame", pressesTo("saveSideGame")[0] ?? []) as { playerIds?: string[] } | undefined;
    expect([...(start?.playerIds ?? [])].sort()).toEqual([ME.id, AMBROSE.id]);
  });

  it("SB-F3 skins chosen: offered Lettice (in the skins under that name), never Ambrose", async () => {
    screen = await draw(startForm({ asPlayer: true, under: both }));
    await begin(screen, "skins");
    expect(chip(screen, LETTICE.name)).not.toBeNull();
    expect(chip(screen, AMBROSE.name), "a side game's person is offered for skins").toBeNull();
  });

  it("SB-F3 only skins under the name, a side game chosen: himself alone, and no name of the skins game's people on the page", async () => {
    screen = await draw(startForm({ asPlayer: true, under: [{ name: NAME, store: "skins", people: [ME.id, AMBROSE.id, LETTICE.id] }] }));
    await begin(screen, "birdies");
    ownNameIsFixed(screen);
    for (const other of [AMBROSE, LETTICE]) expect(screen.text(), `the page names ${other.name}, of a game in another store`).not.toContain(other.name);
    expect(buttonSaying(screen, "Start it")).toBeTruthy();
  });

  it("SB-F3 a name that is the same but for its case lists nobody else: the door matches the name exactly", async () => {
    screen = await draw(startForm({ asPlayer: true, under: both }));
    await begin(screen, "birdies", NAME.toUpperCase());
    expect(chip(screen, AMBROSE.name), "a game under another spelling's people were offered").toBeNull();
  });
});

/** The asked-to-join block: the element headed `Asked to join (N)` (its heading is the deepest element saying exactly that). */
function askedBlock(screen: Screen, n: number): Pressable {
  const heads = screen.box.all().filter((e) => e.nodeType === 1 && e.textContent.trim() === `Asked to join (${n})`);
  expect(heads.length, `no "Asked to join (${n})" heading on the card`).toBeGreaterThan(0);
  const block = heads[heads.length - 1].parentNode;
  expect(block, "the heading stands alone").not.toBeNull();
  return block as Pressable;
}
const TICK_LINE = "They are not in the game until you tick them in.";
const OLD_WORDS = [/take their money/i, /— take/i, /Tap when they hand it over/i, /Their money isn['’]t in yet/i];

/** The three things on every card that has the control, and none of the old words (Golf, Piece D: four more 2). */
function saysTickIn(screen: Screen) {
  const block = askedBlock(screen, 1);
  expect(block.textContent, "the asked-to-join block says 'take'").not.toMatch(/\btake\b/i);
  const tick = saying(screen, `Tick in ${LETTICE.name}`);
  expect(tick.textContent, "the control carries a money figure").not.toMatch(/[$£€]|\d/);
  const text = screen.text();
  expect(text, "the line under the control is not the ruling's").toContain(TICK_LINE);
  for (const old of OLD_WORDS) expect(text, `the card still says ${old}`).not.toMatch(old);
  return tick;
}

const sideGame = (over: Partial<SideGameView> = {}): SideGameView => ({
  id: "game-birdies", kind: "birdies", buyInCents: 500, stakeNote: "", entrantIds: [ME.id, AMBROSE.id], entryMode: "opt-in", excluded: [],
  pending: [{ playerId: LETTICE.id, name: LETTICE.name }], ...over,
});
const contest: ContestView = {
  id: "k1", kind: "closest-pin", name: "Nearest the pin", hole: 7, buyInCents: 1000, entrantIds: [ME.id, AMBROSE.id], winnerIds: [], potCents: 2000,
  state: "open", eventWide: false, pending: [{ playerId: LETTICE.id, name: LETTICE.name }], entryMode: "opt-in", excluded: [],
};
const FIELD_PLAYING = FIELD.map((f) => ({ ...f, playing: true }));
const pot: SkinsView = {
  buyInCents: 500, stakeNote: "", net: true, scope: "full", roundHoles: 18, entrantIds: [ME.id, AMBROSE.id], pendingIds: [LETTICE.id], field: FIELD_PLAYING,
  result: null, inDispute: false, transfers: [], nameById: Object.fromEntries(FIELD.map((f) => [f.id, f.name])), holes: [],
};

describe("the control a starter or an organizer ticks an asker in with: Tick in, never take (Golf, Piece D: four more 2)", () => {
  it("SB-T1 a side game with an asker: Asked to join (1), Tick in <Name>, the line; the press ticks her in", async () => {
    screen = await draw(<ContestsClient roundLabel="Round 1" stageId="s1" headToHead={false} contests={[]} sideGames={[sideGame()]} field={FIELD_PLAYING} />);
    await pressButton(screen, saysTickIn(screen));
    expect(pressesTo("confirmSideGameEntry"), "the control does not tick her into this game").toEqual([["game-birdies", LETTICE.id, true]]);
  });

  it("SB-T2 a contest with an asker: the same three, the same press at the contest's door", async () => {
    screen = await draw(<ContestsClient roundLabel="Round 1" stageId="s1" headToHead={false} contests={[contest]} sideGames={[]} field={FIELD_PLAYING} />);
    await pressButton(screen, saysTickIn(screen));
    expect(pressesTo("confirmContestEntry")).toEqual([["k1", LETTICE.id, true]]);
  });

  it("SB-T3 a skins game with an asker: the same three on the skins card; the press ticks her in", async () => {
    screen = await draw(<SkinsPotClient rounds={[{ stageId: "s1", label: "Round 1" }]} activeStageId="s1" view={pot} />);
    await pressButton(screen, saysTickIn(screen));
    expect(pressesTo("confirmSkinsEntry")).toEqual([["s1", true, "full", "", LETTICE.id, true]]);
  });

  it("SB-T4 a side game played for a pint with an asker: the control holds no money figure (it showed one of nothing)", async () => {
    screen = await draw(
      <ContestsClient roundLabel="Round 1" stageId="s1" headToHead={false} contests={[]} sideGames={[sideGame({ buyInCents: 0, stakeNote: "a pint" })]} field={FIELD_PLAYING} />,
    );
    const tick = saysTickIn(screen);
    expect(askedBlock(screen, 1).textContent, "the asked-to-join block of a pint game shows money").not.toMatch(/[$£€]\s?0/);
    expect(tick.textContent.trim()).toBe(`Tick in ${LETTICE.name}`);
  });
});

/** A check that the helpers here are what the rows say, so a row cannot pass on a screen that drew nothing. */
describe("CONTROL: the harness sees what is drawn", () => {
  it("the form opens and a chip is found by the name on it", async () => {
    screen = await draw(startForm({ asPlayer: false }));
    await begin(screen, "birdies");
    expect(chip(screen, ME.name), "the harness cannot find a chip the staff form does draw").not.toBeNull();
    expect(the(screen, "the name box", (n) => n.getAttribute("id") === "side-bet-name")).toBeTruthy();
  });
});

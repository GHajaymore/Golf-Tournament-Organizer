import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What each action was sent, in order, and what it answers: the next of its list (an Error thrown), else yes. */
const club = vi.hoisted(() => {
  // What React does with an error thrown on from a press. It is looked up as React loads, so it is given before anything is imported.
  (globalThis as { reportError?: (e: unknown) => void }).reportError = () => undefined;
  return { answers: {} as Record<string, unknown[]>, sent: [] as [string, ...unknown[]][] };
});
function actionModule() {
  return new Proxy(
    {},
    {
      has: () => true,
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              club.sent.push([key, ...args]);
              const answer = club.answers[key]?.shift() ?? { ok: true };
              if (answer instanceof Error) throw answer;
              return answer;
            }
          : undefined,
    },
  ) as Record<string, unknown>;
}
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/prizes",
}));
vi.mock("@/app/actions/bet-name", actionModule);
vi.mock("@/app/actions/contests", actionModule);
vi.mock("@/app/actions/money-setup", actionModule);
vi.mock("@/app/actions/side-games", actionModule);
vi.mock("@/app/actions/skins", actionModule);
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ContestsClient, type ContestView, type SideGameView } from "@/components/ContestsClient";
import { SkinsPotClient, type SkinsView } from "@/components/SkinsPotClient";
import { act, pressable, type Pressable } from "./pressable";
import { readSource } from "./source";
import { ALL_WELL, theClubAnswers } from "./the-press-check";
import { afterThePress, STAKE, type Names } from "./who-was-shown-as-in";

/**
 * EVERY SCREEN THAT TICKS NAMES INTO A POT SAYS WHO IT SHOWED AS IN (row 58, slot 13b; the Golf Product Lead's ruling of 24 Dec 2026,
 * third sheet, 1a). Hard cases written before the build, by the Test Engineer. The real cards and real React.
 *
 * WHAT THE PAGE SHOWED AS IN is the people in the pot when it was drawn, never the ticks: the skins card ticks everybody with a card
 * when nobody is in yet, and those are not in. `Change` opens the list from who is in now, each time, and Cancel drops the ticks. After
 * a lost answer the list that was lost counts as shown too, so her ticks stay on the screen for her to go on from.
 *
 * Each row presses the card as the desk does, then asks WHO IS IN afterwards at a club where the other desk has been busy
 * (`afterThePress`: the ruling, name by name; what the club really does with the press is the audit rows'). So a row holds the outcome
 * and not the shape. A row marked CONTROL is green before the build.
 */
const P = "zz-perpetua";
const A = "zz-ambrose";
const L = "zz-lettice";
const NAME: Record<string, string> = { [P]: "zz Perpetua", [A]: "zz Ambrose", [L]: "zz Lettice" };
const FIELD = [P, A, L].map((id) => ({ id, name: NAME[id], playing: true }));

let card: Awaited<ReturnType<typeof pressable>>;
/** Every answer that can come has come, and the screen has been drawn with it. */
const answered = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
const lost = () => new TypeError("Failed to fetch");
const sentTo = (action: string) => club.sent.filter(([name]) => name === action).map(([, ...args]) => args);
/** The last press at this door, taken by a club that holds these people: who is in now. */
const inAfter = (action: string, held: Names) => {
  const last = sentTo(action).at(-1);
  if (!last) throw new Error(`nothing was sent to ${action}`);
  return afterThePress(held, last);
};
const everybody = [P, A, L].sort();

beforeEach(() => {
  club.answers = {};
  club.sent = [];
  theClubAnswers(ALL_WELL);
  vi.spyOn(console, "error").mockImplementation(() => {}); // a lost answer is written to the browser's console, by design
});
afterEach(() => {
  card?.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the skins card", () => {
  const view = (entrantIds: Names): SkinsView => ({
    buyInCents: STAKE, stakeNote: "", net: false, scope: "full", roundHoles: 18, entrantIds, pendingIds: [], field: FIELD,
    result: null, inDispute: false, transfers: [], nameById: NAME, holes: [],
  });
  const ROUNDS = [{ stageId: "s1", label: "Round 1" }, { stageId: "s2", label: "Round 2" }];
  const skins = (entrantIds: Names, round = "s1") => <SkinsPotClient rounds={ROUNDS} activeStageId={round} view={view(entrantIds)} />;
  /** The card as this desk's page drew it, and as it is drawn again once the club has answered. */
  const drawnWith = async (...entrantIds: string[]) => void (card = await pressable(skins(entrantIds)));
  const drawnAgain = (...entrantIds: string[]) => card.show(skins(entrantIds));
  const box = (id: string): Pressable => {
    const label = card.find(`the tick for ${NAME[id]}`, (n) => n.nodeName === "LABEL" && n.textContent.startsWith(NAME[id]));
    return label.querySelector("input")!;
  };
  const tick = (id: string, on: boolean) => card.fire(box(id), "onChange", { target: { checked: on } });
  const ticked = () => [P, A, L].filter((id) => box(id).props.checked === true);
  const press = (name: string) => card.press(card.button(name));
  const save = async () => {
    press("Save who paid in");
    await answered();
  };
  const DOOR = "setSkinsEntrants";

  it("PT-1 Lettice ticked on a page that shows only Perpetua, Ambrose in since: all three are in", async () => {
    await drawnWith(P);
    press("Change");
    tick(L, true);
    await save();
    expect(inAfter(DOOR, [P, A])).toEqual(everybody);
  });

  it("PT-2 Perpetua unticked on that page: she is out, and Ambrose stays", async () => {
    await drawnWith(P);
    press("Change");
    tick(P, false);
    await save();
    expect(inAfter(DOOR, [P, A])).toEqual([A]);
  });

  it("PT-5 Lettice ticked and saved, the answer lost: her tick is still on the screen, and taking it off again puts her out", async () => {
    await drawnWith(P);
    press("Change");
    tick(L, true);
    club.answers[DOOR] = [lost()];
    await save();
    expect(ticked(), "the answer was lost and her ticks went with it").toEqual([P, L]);
    tick(L, false);
    await save();
    // It had arrived, and Ambrose came in at the other desk since.
    expect(inAfter(DOOR, [P, L, A])).toEqual([A, P].sort());
  });

  it("WS-1 the same lost answer, and Save pressed again as it stands: Lettice is in whether or not it had arrived", async () => {
    await drawnWith(P);
    press("Change");
    tick(L, true);
    club.answers[DOOR] = [lost()];
    await save();
    await save();
    expect(sentTo(DOOR)).toHaveLength(2);
    expect(inAfter(DOOR, [P, A]), "it never arrived").toEqual(everybody);
    expect(inAfter(DOOR, [P, L, A]), "it had arrived").toEqual(everybody);
  });

  it("PT-6 CONTROL nobody in, three with cards, the ticks already drawn, saved untouched: all three are in", async () => {
    await drawnWith();
    press("Change");
    expect(ticked()).toEqual([P, A, L]);
    await save();
    expect(inAfter(DOOR, []), "the ticks were sent as who was shown as in, so nobody was put in").toEqual(everybody);
  });

  it("PT-7 after PT-1 the card reads 3 players, and Change opened again shows Ambrose ticked", async () => {
    await drawnWith(P);
    press("Change");
    tick(L, true);
    await save();
    drawnAgain(P, A, L);
    expect(card.text()).toContain("In the pot — 3 players");
    press("Change");
    expect(ticked(), "the list opened on this desk's old ticks, not on who is in").toEqual([P, A, L]);
  });

  it("WS-2 Cancel drops the ticks: the list opens again on who is in", async () => {
    await drawnWith(P);
    press("Change");
    tick(L, true);
    press("Cancel");
    press("Change");
    expect(ticked()).toEqual([P]);
    expect(sentTo(DOOR)).toHaveLength(0);
  });

  it("WS-3 the card is drawn again with Ambrose in while the list is open: her tick on Lettice does not take him out", async () => {
    await drawnWith(P);
    press("Change");
    tick(L, true);
    drawnAgain(P, A); // any other press on this screen draws every card again
    await save();
    expect(inAfter(DOOR, [P, A]), "who was shown was read when Save was pressed, not when the list was opened").toEqual(everybody);
  });

  it("WS-4 a lost answer, Cancel, and later Ambrose ticked: Lettice's stake, which had arrived, stays", async () => {
    await drawnWith(P);
    press("Change");
    tick(L, true);
    club.answers[DOOR] = [lost()];
    await save();
    press("Cancel");
    press("Change");
    tick(A, true);
    await save();
    expect(inAfter(DOOR, [P, L]), "she never unticked Lettice").toEqual(everybody);
  });

  it("WS-6 the round is changed on the card: Change opens on who is in that round's pot, not on the ticks of the last one", async () => {
    await drawnWith(P);
    card.show(skins([A], "s2")); // the same card, as the round picker draws it: its state is kept
    press("Change");
    expect(ticked()).toEqual([A]);
  });

  it("WS-7 the round is changed with the list open: Round 1's ticks cannot be saved into Round 2", async () => {
    await drawnWith(P);
    press("Change");
    tick(L, true);
    card.show(skins([A], "s2"));
    expect(card.text()).not.toContain("Save who paid in");
  });

  it("CONTROL a save the club took closes the list, and every name is sent once", async () => {
    await drawnWith(P, A);
    press("Change");
    tick(L, true);
    await save();
    expect(card.text()).not.toContain("Save who paid in");
    expect(sentTo(DOOR)).toHaveLength(1);
    expect(inAfter(DOOR, [P, A])).toEqual(everybody);
  });
});

describe("Winners & money: a name pressed in or out", () => {
  const game = (entrantIds: string[]): SideGameView => ({
    id: "g1", kind: "birdies", buyInCents: STAKE, stakeNote: "", entrantIds, pending: [], entryMode: "opt-in", excluded: [],
  });
  const contest = (entrantIds: string[]): ContestView => ({
    id: "c1", kind: "closest-pin", name: "zz nearest the pin", hole: 7, buyInCents: STAKE, entrantIds, winnerIds: [], potCents: STAKE * entrantIds.length,
    state: "open", eventWide: false, pending: [], entryMode: "opt-in", excluded: [],
  });
  const POTS: [string, string, (entrantIds: string[]) => { contests: ContestView[]; sideGames: SideGameView[] }][] = [
    ["a side game", "setSideGameEntrants", (ids) => ({ contests: [], sideGames: [game(ids)] })],
    ["a contest", "setContestEntrants", (ids) => ({ contests: [contest(ids)], sideGames: [] })],
  ];
  const drawnWith = async (pots: { contests: ContestView[]; sideGames: SideGameView[] }) =>
    void (card = await pressable(<ContestsClient roundLabel="Round 1" stageId="s1" field={FIELD} {...pots} />));
  /** The name in the pot's own row, which is drawn before the contest's winners. */
  const pressName = async (id: string) => {
    const chip = card.box.all().find((n) => n.nodeName === "BUTTON" && n.getAttribute("aria-pressed") !== null && n.textContent.trim() === NAME[id]);
    if (!chip) throw new Error(`${NAME[id]} is not on the screen to press`);
    card.press(chip);
    await answered();
  };

  it.each(POTS)("PT-1 %s: Lettice pressed on a page that shows only Perpetua, Ambrose in since: all three are in", async (_, door, pots) => {
    await drawnWith(pots([P]));
    await pressName(L);
    expect(inAfter(door, [P, A])).toEqual(everybody);
  });

  it.each(POTS)("PT-2 %s: Perpetua pressed out on that page: she is out, and Ambrose stays", async (_, door, pots) => {
    await drawnWith(pots([P]));
    await pressName(P);
    expect(inAfter(door, [P, A])).toEqual([A]);
  });

  it.each(POTS)("WS-5 %s: Lettice pressed, the answer lost but arrived, then Ambrose pressed: Lettice stays in", async (_, door, pots) => {
    await drawnWith(pots([P]));
    club.answers[door] = [lost()];
    await pressName(L);
    await pressName(A);
    // One press here touches one name. The page never showed Lettice as in, so Ambrose's press may not say she was taken out.
    expect(inAfter(door, [P, L])).toEqual(everybody);
  });

  it.each(POTS)("CONTROL %s: nobody else about, one name in and one name out, exactly as pressed", async (_, door, pots) => {
    await drawnWith(pots([P]));
    await pressName(L);
    expect(inAfter(door, [P])).toEqual([L, P].sort());
    await pressName(P);
    expect(inAfter(door, [P])).toEqual([]);
  });
});

/**
 * AND NO CALLER LEAVES IT OUT. A press that says nothing is stored as sent, over whoever is in, so a screen written later (or `Start a
 * side game`, which names people for a game that may already stand) would bring the fault back unseen.
 */
describe("every screen that names who is in says who it showed", () => {
  const DOORS = ["setSideGameEntrants", "setSkinsEntrants", "setContestEntrants"];
  const files = (dir: string): string[] =>
    readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? files(`${dir}/${entry.name}`) : /\.tsx?$/.test(entry.name) ? [`${dir}/${entry.name}`] : [],
    );
  /** Each call of `door` in `src`, from its bracket to the one that closes it. Its own definition is not a call. */
  const callsOf = (door: string, src: string) =>
    [...src.matchAll(new RegExp(`(?<!function )\\b${door}\\(`, "g"))].map((m) => {
      const from = (m.index ?? 0) + m[0].length;
      let open = 1;
      let to = from;
      while (open > 0 && to < src.length) {
        if (src[to] === "(") open += 1;
        if (src[to] === ")") open -= 1;
        to += 1;
      }
      return src.slice(from, to - 1);
    });
  const calls = ["src/components", "src/app"].flatMap(files).flatMap((file) => {
    const src = readSource(file);
    return DOORS.flatMap((door) => callsOf(door, src).map((args) => ({ at: `${file} ${door}`, args })));
  });

  it("CONTROL the sweep reads the calls that are there, and a call that says nothing is seen", () => {
    expect(calls.map((c) => c.at)).toContain("src/components/SkinsPotClient.tsx setSkinsEntrants");
    expect(callsOf("setSkinsEntrants", "run(() => setSkinsEntrants(id, chosen.filter((x) => ok(x)), key));")).toEqual(["id, chosen.filter((x) => ok(x)), key"]);
    expect(callsOf("setSkinsEntrants", "export async function setSkinsEntrants(id: string) {}")).toEqual([]);
  });

  it("each of them hands `saw` to the door", () => {
    expect(calls.filter((c) => !/\bsaw\b/.test(c.args)).map((c) => c.at)).toEqual([]);
  });
});

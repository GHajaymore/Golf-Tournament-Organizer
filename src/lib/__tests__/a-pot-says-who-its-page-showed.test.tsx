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
// An information panel measures itself as it opens, and nothing here is laid out: its words are drawn where it stands, always open.
vi.mock("@/components/FieldInfo", () => ({ default: ({ children }: { children?: unknown }) => children }));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ContestsClient, type ContestView, type SideGameView } from "@/components/ContestsClient";
import { SkinsPotClient, type SkinsView } from "@/components/SkinsPotClient";
import { GUIDE_STEPS } from "@/lib/guide-steps";
import { act, pressable, type Pressable } from "./pressable";
import { readSource } from "./source";
import { ALL_WELL, theClubAnswers } from "./the-press-check";
import {
  afterThePress, ELSEWHERE_STAKE_KEPT, GUIDE_WHO_PAID, KEEP, LEFT_STAKE_KEPT, NO_WAY_BACK, ONLY_IF_GIVEN_BACK, STAKE, TAKE_OUT, WHAT_THE_PRESS_DOES, WIN_GOES_TOO, withStakesKept,
  type Names, type StakeKept,
} from "./who-was-shown-as-in";
import { shownAsWinners } from "./who-was-shown-as-the-winner";

/**
 * EVERY SCREEN THAT TICKS NAMES INTO A POT SAYS WHO IT SHOWED AS IN (row 58, slot 13b; the Golf Product Lead's ruling of 24 Dec 2026,
 * third sheet, 1a). Hard cases written before the build, by the Test Engineer. The real cards and real React.
 *
 * WHAT THE PAGE SHOWED AS IN is the people in the pot when it was drawn, never the ticks: the skins card ticks everybody with a card
 * when nobody is in yet, and those are not in. `Change` opens the list from who is in now, each time, and Cancel drops the ticks. After
 * a lost answer the list that was lost counts as shown too, so her ticks stay on the screen for her to go on from.
 *
 * AND EVERYBODY WHOSE STAKE IS IN HAS A BOX OR A CHIP; `Everyone with a card` only adds; NOTHING TYPED OR TICKED FOR ONE ROUND IS CARRIED
 * TO ANOTHER (the fourth sheet of the same day, 1b and 1c: EC-*, WS-6 to WS-9; WS-10 to WS-13, EC-7 and EC-8 are the Test Engineer's).
 *
 * THE CHIP OF SOMEBODY WHO IS NOT IN THE LIST ASKS FIRST (the sixth sheet: EC-6 and EC-7 on the chips, EC-9 to EC-13), because no screen can
 * put them back. WS-14 to WS-16 are from the code review: where the keyboard is after a change of round, and where a lost save is said.
 * WS-17 is from a planted fault nothing caught (25 Dec): a game half made for one round, and what its Start was refused with.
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
/** What the screen says beside a press that was refused or lost. */
const refusals = () => card.box.all().filter((n) => n.getAttribute("role") === "alert").map((n) => n.textContent.trim());
/** Perpetua paid and has left: her stake is in, and she is not in the field. */
const PERPETUA_LEFT: StakeKept = { id: P, name: NAME[P], left: true };
const WITHOUT_HER = FIELD.filter((f) => f.id !== P);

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
  const view = (entrantIds: Names, over: Partial<SkinsView> = {}): SkinsView => ({
    buyInCents: STAKE, stakeNote: "", net: false, scope: "full", roundHoles: 18, entrantIds, pendingIds: [], field: FIELD,
    result: null, inDispute: false, transfers: [], nameById: NAME, holes: [], ...over,
  });
  const ROUNDS = [{ stageId: "s1", label: "Round 1" }, { stageId: "s2", label: "Round 2" }];
  const drawnFrom = (seen: SkinsView, round = "s1") => <SkinsPotClient rounds={ROUNDS} activeStageId={round} view={seen} />;
  const skins = (entrantIds: Names, round = "s1", over: Partial<SkinsView> = {}) => drawnFrom(view(entrantIds, over), round);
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
    expect(card.text(), "the list stayed open on another round's pot").not.toContain("Save who paid in");
    press("Change");
    expect(ticked()).toEqual([A]);
  });

  /** The buy-in and the holes, as they stand in the card's boxes. */
  const setUp = (which: "buyin" | "holes") => card.find(`the ${which} box`, (n) => String(n.getAttribute("id") ?? "").endsWith(`-${which}`));
  const typed = () => [setUp("buyin").props.value, setUp("holes").props.value];
  /** As a browser says it: a figure is an input and then a change, and a choice from the list is a change alone. */
  const typeBuyInAndHoles = (buyIn: string, holes: string) => {
    card.fire(setUp("buyin"), "onInput", { target: { value: buyIn } });
    card.fire(setUp("buyin"), "onChange", { target: { value: buyIn } });
    card.fire(setUp("holes"), "onChange", { target: { value: holes } });
  };

  it("WS-8 Round 1's buy-in and holes typed and not saved, the round changed: the boxes show Round 2's, and Save changes nothing there", async () => {
    await drawnWith(P);
    typeBuyInAndHoles("20", "front");
    card.show(skins([A], "s2", { buyInCents: 2500 }));
    expect.soft(typed(), "Round 1's figures stand in Round 2's boxes").toEqual(["25.00", "full"]);
    press("Save");
    await answered();
    const moved = sentTo("saveSkinsPot").filter(([round, to]) => {
      const { buyInCents, scope } = to as { buyInCents: number; scope: string };
      return round !== "s2" || buyInCents !== 2500 || scope !== "full";
    });
    expect(moved, "Round 1's price was stored on Round 2's pot").toEqual([]);
  });

  it("WS-10 Round 1's save is lost and its line is on the screen, the round changed: no old line, and Lettice's stake in Round 2 is not touched", async () => {
    await drawnWith(P);
    press("Change");
    tick(L, true);
    club.answers[DOOR] = [lost()];
    await save();
    expect(refusals(), "CONTROL: a lost answer is said").not.toEqual([]);
    card.show(skins([A], "s2"));
    expect.soft(refusals(), "Round 1's line is said over Round 2's pot").toEqual([]);
    press("Change");
    tick(P, true);
    await save();
    // Lettice has paid into Round 2 since, at the other desk. The list lost on Round 1 named her, and is not Round 2's.
    expect(inAfter(DOOR, [A, L]), "the list lost on Round 1 was read as shown on Round 2").toEqual(everybody);
  });

  it("WS-11 the round is changed while Round 1's save is on its way, and its answer is lost: Round 2 says nothing of it and opens on its own", async () => {
    await drawnWith(P);
    press("Change");
    tick(L, true);
    let lose: (e: Error) => void = () => {};
    club.answers[DOOR] = [new Promise((_, fail) => (lose = fail))];
    press("Save who paid in");
    card.show(skins([A], "s2"));
    lose(lost());
    await answered();
    await answered();
    expect(refusals(), "an answer about Round 1 was said over Round 2's pot").toEqual([]);
    press("Change");
    expect(ticked()).toEqual([A]);
  });

  it("WS-13 CONTROL the same round drawn again, as every other press on the screen does: what she is typing stays", async () => {
    await drawnWith(P);
    typeBuyInAndHoles("20", "front");
    drawnAgain(P, A);
    expect(typed()).toEqual(["20", "front"]);
  });

  // ── The keyboard, when the round is changed from a card's own picker: several skins cards share a page, each with one ──
  const twoCards = (round: string) => (
    <>
      <SkinsPotClient rounds={ROUNDS} activeStageId={round} view={view([P])} />
      <SkinsPotClient rounds={ROUNDS} activeStageId={round} view={view([P], { net: true })} />
    </>
  );
  const pickers = () => card.box.all().filter((n) => n.nodeName === "SELECT" && n.getAttribute("aria-label") === "Round");
  const heldBy = () => card.box.ownerDocument.activeElement;
  /** Round 2 chosen in the first card's picker, from the keyboard. The page has not come yet. */
  const roundTwoPicked = async () => {
    card = await pressable(twoCards("s1"));
    const [first] = pickers();
    first.focus();
    card.fire(first, "onChange", { target: { value: "s2" } });
  };

  it("WS-14 the round changed from the first card's picker: that card's picker has the keyboard on Round 2, not the other card's, and not nothing", async () => {
    await roundTwoPicked();
    card.show(twoCards("s2"));
    expect(pickers(), "STAGING: two cards, each with a picker").toHaveLength(2);
    expect(pickers()[0].props.value).toBe("s2");
    expect(pickers().indexOf(heldBy()!), "the keyboard is on nothing, or on another card's picker").toBe(0);
    // Changed again by something that is not this card's picker: it takes nothing.
    const elsewhere = card.box.ownerDocument.createElement("input");
    elsewhere.focus();
    card.show(twoCards("s1"));
    expect(heldBy(), "a card took the keyboard, and its own picker was not touched").toBe(elsewhere);
  });

  it("WS-15 she has gone on to another box of the page before Round 2 came: the keyboard is not taken from her", async () => {
    await roundTwoPicked();
    const elsewhere = Object.assign(card.box.ownerDocument.createElement("input"), { isConnected: true });
    elsewhere.focus();
    card.show(twoCards("s2"));
    expect(heldBy()).toBe(elsewhere);
  });

  it("WS-16 a lost save is said once, beside Save who paid in, and not under the settle-up", async () => {
    const settling = { transfers: [{ fromPlayerId: A, toPlayerId: P, cents: 500 }] };
    card = await pressable(skins([P, A], "s1", settling));
    press("Change");
    tick(L, true);
    club.answers[DOOR] = [lost()];
    await save();
    const [said, ...more] = refusals();
    expect(said, "CONTROL: a lost answer is said").toBeTruthy();
    expect(more, "said twice").toEqual([]);
    const at = (words: string) => card.text().indexOf(words);
    expect(at("Settling up"), "STAGING: the settle-up is drawn").toBeGreaterThan(0);
    expect(at(said)).toBeGreaterThan(at("Save who paid in"));
    expect(at(said), "the words that say why are a screen below the ticks").toBeLessThan(at("Settling up"));
    // The next press of another kind is not answered beside this one's Save.
    press("Save");
    await answered();
    expect(refusals()).toEqual([]);
  });

  /** Perpetua has left with her stake in; Ambrose has paid; Lettice has a card. */
  const leaver = (entrantIds: Names = [P, A]) => withStakesKept(view(entrantIds, { field: WITHOUT_HER }), [PERPETUA_LEFT]);
  const drawnWithALeaver = async (entrantIds?: Names) => void (card = await pressable(drawnFrom(leaver(entrantIds))));

  it("EC-1 Everyone with a card, with a stake in from somebody who has left: it ticks Lettice, and nobody goes", async () => {
    await drawnWithALeaver();
    press("Change");
    press("Everyone with a card");
    await save();
    expect(inAfter(DOOR, [P, A]), "the press took out a stake that was handed over").toEqual(everybody);
  });

  it("EC-2 Ambrose has paid, is in the field and has no card yet: the press leaves him ticked", async () => {
    card = await pressable(skins([A], "s1", { field: FIELD.map((f) => ({ ...f, playing: f.id !== A })) }));
    press("Change");
    press("Everyone with a card");
    expect(ticked(), "having no card is not a refund").toEqual([P, A, L]);
    await save();
    expect(inAfter(DOOR, [A])).toEqual(everybody);
  });

  it("EC-3 Perpetua, who has left, unticked by hand and then the press: she stays unticked, and Save takes her out", async () => {
    await drawnWithALeaver();
    press("Change");
    tick(P, false);
    press("Everyone with a card");
    expect(ticked(), "the press ticked somebody who has left").toEqual([A, L]);
    await save();
    expect(inAfter(DOOR, [P, A])).toEqual([A, L].sort());
  });

  it("EC-4 CONTROL nobody in, Perpetua without a card: the press ticks exactly those with one, somebody unticked by hand too", async () => {
    card = await pressable(skins([], "s1", { field: FIELD.map((f) => ({ ...f, playing: f.id !== P })) }));
    press("Change");
    tick(L, false);
    press("Everyone with a card");
    expect(ticked()).toEqual([A, L]);
    expect(sentTo(DOOR), "the press stored something before Save").toHaveLength(0);
  });

  it("EC-5 the list shows her by name, ticked, as left with her stake in, and says when to untick her", async () => {
    await drawnWithALeaver();
    press("Change");
    expect(box(P).props.checked).toBe(true);
    expect(card.text()).toContain(LEFT_STAKE_KEPT(NAME[P]));
    expect(card.text()).toContain(ONLY_IF_GIVEN_BACK);
  });

  it("EC-5 CONTROL with nobody gone, neither the words nor the line is there", async () => {
    await drawnWith(P, A);
    press("Change");
    expect(card.text()).not.toContain("stake kept");
    expect(card.text()).not.toContain(ONLY_IF_GIVEN_BACK);
  });

  it("EC-6 her box unticked and saved: her stake is out, and nobody else moves", async () => {
    await drawnWithALeaver();
    press("Change");
    tick(P, false);
    await save();
    expect(inAfter(DOOR, [P, A, L])).toEqual([A, L].sort());
  });

  it("EC-7 a group's pot, and Perpetua, who paid, is drawn in another group now: her box is there and says so", async () => {
    const seen = withStakesKept(view([P, A], { field: WITHOUT_HER }), [{ ...PERPETUA_LEFT, left: false }]);
    card = await pressable(<SkinsPotClient rounds={ROUNDS} activeStageId="s1" view={seen} groupKey="Group 1" groupLabel="Group 1" />);
    press("Change");
    expect(box(P).props.checked).toBe(true);
    expect(card.text()).toContain(ELSEWHERE_STAKE_KEPT(NAME[P]));
    expect(card.text(), "she has not left the tournament").not.toContain(LEFT_STAKE_KEPT(NAME[P]));
  });

  it("EC-8 the only stake in is hers, and she has left: the list opens on her alone, not on everybody with a card", async () => {
    await drawnWithALeaver([P]);
    press("Change");
    expect(ticked(), "a pot somebody has paid into was opened as one nobody is in").toEqual([P]);
    press("Everyone with a card");
    expect(ticked()).toEqual([P, A, L]);
  });

  it("the words: what the press does, on the card and in the guide", async () => {
    await drawnWith();
    expect.soft(card.text()).toContain(WHAT_THE_PRESS_DOES);
    expect(JSON.stringify(GUIDE_STEPS)).toContain(GUIDE_WHO_PAID);
    expect(JSON.stringify(GUIDE_STEPS)).toContain("taking the named winner out of the pot takes the win off too, and the screen asks you first.");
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
  const game = (entrantIds: string[], over: Partial<SideGameView> = {}): SideGameView => ({
    id: "g1", kind: "birdies", buyInCents: STAKE, stakeNote: "", entrantIds, pending: [], entryMode: "opt-in", excluded: [], ...over,
  });
  const contest = (entrantIds: string[], over: Partial<ContestView> = {}): ContestView => ({
    id: "c1", kind: "closest-pin", name: "zz nearest the pin", hole: 7, buyInCents: STAKE, entrantIds, winnerIds: [], potCents: STAKE * entrantIds.length,
    state: "open", eventWide: false, pending: [], entryMode: "opt-in", excluded: [], ...over,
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

  type Leaving = [what: string, takesOut: (held: Names) => string[], pots: { contests: ContestView[]; sideGames: SideGameView[] }];
  /** In an opt-out pot the one thing stored is who has been taken out (`setPotExcluded`), so that is the press there. What a contest's says of its winner beside it is EC-13's. */
  const takenOut = (potType: string, id: string) => (held: Names) => {
    expect(club.sent.map((press) => press.slice(0, 5))).toEqual([["setPotExcluded", potType, id, P, true]]);
    return held.filter((who) => who !== P).sort();
  };
  const LEAVING: Leaving[] = [
    ["a side game, opt-in", (held) => inAfter("setSideGameEntrants", held), { contests: [], sideGames: [withStakesKept(game([P, A]), [PERPETUA_LEFT])] }],
    ["a side game, opt-out", takenOut("sideGame", "g1"), { contests: [], sideGames: [withStakesKept(game([P, A], { entryMode: "opt-out" }), [PERPETUA_LEFT])] }],
    ["a contest, opt-in", (held) => inAfter("setContestEntrants", held), { contests: [withStakesKept(contest([P, A]), [PERPETUA_LEFT])], sideGames: [] }],
    ["a contest, opt-out", takenOut("contest", "c1"), { contests: [withStakesKept(contest([P, A], { entryMode: "opt-out" }), [PERPETUA_LEFT])], sideGames: [] }],
  ];
  const drawnWithoutHer = async (pots: { contests: ContestView[]; sideGames: SideGameView[] }) =>
    void (card = await pressable(<ContestsClient roundLabel="Round 1" stageId="s1" field={WITHOUT_HER} {...pots} />));
  /** The chips that are on in the pot's own row: a contest's winners are drawn in theirs, after its kicker. */
  const chipsOn = () => card.box.all().filter((n) => n.nodeName === "BUTTON" && n.getAttribute("aria-pressed") === "true");
  const chipOn = (called: string) => {
    const chip = chipsOn().find((n) => n.textContent.trim() === called);
    if (!chip) throw new Error(`no chip "${called}" is on`);
    return chip;
  };
  const HERS = LEFT_STAKE_KEPT(NAME[P]);
  const theButton = (called: string) => card.button(new RegExp(`^\\s*${called}$`));
  const asks = () => card.box.all().some((n) => n.nodeName === "BUTTON" && n.textContent.trim() === TAKE_OUT);
  /** Her chip pressed. Nothing has gone to the club, and the question stands in its place. */
  const herChipPressed = async (called = HERS) => {
    card.press(chipOn(called));
    await answered();
    expect(club.sent, "one press took a stake out, and no screen can put it back").toEqual([]);
    expect(card.text()).toContain(NO_WAY_BACK(NAME[P]));
  };
  const answerIt = async (called: string) => {
    card.press(theButton(called));
    await answered();
  };

  it.each(LEAVING)("EC-6 %s: Perpetua has left with her stake in; her chip is on, asks first, and confirmed it takes her out and nobody else", async (_, takesOut, pots) => {
    await drawnWithoutHer(pots);
    expect(chipsOn().map((n) => n.textContent.trim()).sort(), "the pot says 2 are in, and does not show who").toEqual([NAME[A], HERS].sort());
    await herChipPressed();
    expect(card.box.ownerDocument.activeElement, "a second Enter must land on Keep").toBe(theButton(KEEP));
    await answerIt(TAKE_OUT);
    expect(club.sent, "one press, one name").toHaveLength(1);
    expect(takesOut([P, A, L])).toEqual([A, L].sort());
  });

  it("EC-7 a group's side game, and Perpetua, who paid, is drawn in another group now: her chip says so, and asks the same", async () => {
    await drawnWithoutHer({ contests: [], sideGames: [withStakesKept(game([P, A]), [{ ...PERPETUA_LEFT, left: false }])] });
    await herChipPressed(ELSEWHERE_STAKE_KEPT(NAME[P]));
    await answerIt(TAKE_OUT);
    expect(inAfter("setSideGameEntrants", [P, A, L])).toEqual([A, L].sort());
  });

  it.each(LEAVING)("EC-9 %s: her chip, then Keep: nothing is sent, her chip is on again, and 2 are in", async (_, _takesOut, pots) => {
    await drawnWithoutHer(pots);
    await herChipPressed();
    await answerIt(KEEP);
    expect(club.sent).toEqual([]);
    expect(asks(), "the question stayed").toBe(false);
    expect(chipsOn().map((n) => n.textContent.trim()).sort()).toEqual([NAME[A], HERS].sort());
    expect(card.text()).toContain("In the pot (2)");
  });

  it.each(LEAVING)("EC-10 CONTROL %s: Ambrose, who is in the field, goes on one press and is asked nothing", async (_, _takesOut, pots) => {
    await drawnWithoutHer(pots);
    card.press(chipOn(NAME[A]));
    await answered();
    expect(club.sent).toHaveLength(1);
    expect(asks()).toBe(false);
  });

  /** A contest with Perpetua gone and her stake in, and this one named the winner. */
  const wonBy = (winner: string, entryMode = "opt-in") => ({ contests: [withStakesKept(contest([P, A], { winnerIds: [winner], entryMode }), [PERPETUA_LEFT])], sideGames: [] });

  it("EC-11 a contest, opt-in, Perpetua named the winner: the question says her win goes too; confirmed, she is out", async () => {
    await drawnWithoutHer(wonBy(P));
    await herChipPressed();
    expect(card.text()).toContain(`${NO_WAY_BACK(NAME[P])} ${WIN_GOES_TOO(NAME[P])}`);
    await answerIt(TAKE_OUT);
    expect(inAfter("setContestEntrants", [P, A])).toEqual([A]);
  });

  it("EC-12 CONTROL the same with Ambrose the winner: nothing is said of a win, and the winner is not written", async () => {
    await drawnWithoutHer(wonBy(A));
    await herChipPressed();
    expect(card.text()).not.toContain("is taken off too");
    await answerIt(TAKE_OUT);
    expect(club.sent.map(([door]) => door)).toEqual(["setContestEntrants"]);
  });

  // Turned round on 24 Dec 2026 (sixth sheet): the door takes the win with her now (CK-9b), so the question says it here too.
  it("EC-13 a contest, everyone in the field, Perpetua named the winner: the question says her win goes too; confirmed, she is out, and the press says the card showed her as the winner", async () => {
    await drawnWithoutHer(wonBy(P, "opt-out"));
    await herChipPressed();
    expect(card.text(), "the press takes her win, and she was not told").toContain(`${NO_WAY_BACK(NAME[P])} ${WIN_GOES_TOO(NAME[P])}`);
    await answerIt(TAKE_OUT);
    expect(takenOut("contest", "c1")([P, A])).toEqual([A]);
    expect(shownAsWinners(club.sent[0]), "the club would refuse to take a win the card is not known to have shown").toEqual([[P]]);
  });

  /** A contest whose winner is still in the field, on the page of everybody. */
  const stillInAndWon = (entryMode: string, winner = P) => ({ contests: [contest([P, A], { winnerIds: [winner], entryMode })], sideGames: [] });
  const outOf: Record<string, (held: Names) => string[]> = {
    "opt-in": (held) => inAfter("setContestEntrants", held),
    "opt-out": takenOut("contest", "c1"),
  };

  // Fable's second read of the pots, 24 Dec 2026: her chip took her win off on one press, and said nothing of it.
  it.each(["opt-in", "opt-out"])("EC-14 a contest, %s, Perpetua still in the field and named the winner: her chip asks first and says her win goes too; confirmed, she is out", async (mode) => {
    await drawnWith(stillInAndWon(mode));
    await pressName(P);
    expect(club.sent, "one press took a win off, and nobody was told").toEqual([]);
    expect(card.text()).toContain(WIN_GOES_TOO(NAME[P]));
    expect(card.text(), "she is in the field, so a press puts her back in the pot").not.toContain("This cannot be undone here");
    expect(card.box.ownerDocument.activeElement, "a second Enter must land on Keep").toBe(theButton(KEEP));
    await answerIt(TAKE_OUT);
    expect(club.sent, "one press, one name").toHaveLength(1);
    expect(outOf[mode]([P, A])).toEqual([A]);
    expect(shownAsWinners(club.sent[0]), "the club would refuse to take a win the card is not known to have shown").toEqual([[P]]);
  });

  it("EC-15 the same, then Keep: nothing is sent, and she is in the pot and the winner", async () => {
    await drawnWith(stillInAndWon("opt-in"));
    await pressName(P);
    await answerIt(KEEP);
    expect(club.sent).toEqual([]);
    expect(asks(), "the question stayed").toBe(false);
    expect(chipsOn().map((n) => n.textContent.trim()).sort(), "in the pot twice, and the winner once").toEqual([NAME[A], NAME[P], NAME[P]].sort());
  });

  it.each([["Ambrose, in and not the winner", A], ["Lettice, not in", L]])("EC-16 CONTROL the same card, %s: one press, and no question", async (_, id) => {
    await drawnWith(stillInAndWon("opt-in"));
    await pressName(id);
    expect(club.sent).toHaveLength(1);
    expect(asks()).toBe(false);
  });

  // ── The round changed on the screen: a side game's `Stake` box ──
  const stakeBox = () => card.find("the birdie pot's stake", (n) => n.getAttribute("aria-label") === "Stake for Birdie pot");
  /** As a browser does it: the keyboard is in the box, the box keeps its own text, and it is told of the typing. */
  const typeStake = (figure: string) => {
    const el = stakeBox();
    el.focus();
    el.value = figure;
    card.fire(el, "onInput", { target: el });
  };
  /** The keyboard has gone from the box by the time the box is told it was left. */
  const leaveStake = async () => {
    const el = stakeBox();
    el.ownerDocument.activeElement = null;
    card.fire(el, "onBlur", { target: el });
    await answered();
  };
  const round = (stageId: string, sideGames: SideGameView[]) => (
    <ContestsClient roundLabel={stageId === "s1" ? "Round 1" : "Round 2"} stageId={stageId} field={FIELD} contests={[]} sideGames={sideGames} />
  );
  /** A stake of 20 typed and saved in Round 1. */
  const twentyInRound1 = async () => {
    card = await pressable(round("s1", [game([P])]));
    expect(stakeBox().value, "CONTROL: the box opens on Round 1's stake").toBe("10.00");
    typeStake("20");
    await leaveStake();
    expect(sentTo("saveSideGame"), "CONTROL: a figure typed is saved as the box is left, with what the box showed").toEqual([
      ["s1", "birdies", 2000, "", undefined, { saw: { buyInCents: 1000, stakeNote: "" } }],
    ]);
  };

  it("WS-9 the round is changed: the Stake box shows Round 2's, and passing through it stores nothing", async () => {
    await twentyInRound1();
    card.show(round("s2", [game([A], { id: "g2", buyInCents: 2500 })]));
    expect.soft(stakeBox().value, "Round 1's stake stands in Round 2's box").toBe("25.00");
    await leaveStake();
    expect(sentTo("saveSideGame"), "nobody typed a stake for Round 2, and one was stored").toHaveLength(1);
  });

  it("WS-12 Round 2 has no birdie pot: its Stake box is empty, and passing through it starts no game", async () => {
    await twentyInRound1();
    card.show(round("s2", []));
    expect.soft(stakeBox().value).toBe("");
    await leaveStake();
    expect(sentTo("saveSideGame"), "a game nobody asked for was started on Round 2").toHaveLength(1);
  });

  it("WS-17 a game half made for Round 1 and refused, the round changed: Round 2 has no open form and no refusal, and its form opens empty", async () => {
    const REFUSED = "Enter a stake per player, or zero for a free contest.";
    const formBox = (id: string) => card.find(`the form's ${id} box`, (n) => n.getAttribute("id") === id);
    const fill = (id: string, words: string) => card.fire(formBox(id), "onChange", { target: { value: words } });
    const inTheForm = () => ["c-name", "c-hole", "c-stake"].map((id) => formBox(id).props.value);
    card = await pressable(round("s1", []));
    card.press(card.button(/Add a game/));
    const asItOpens = inTheForm();
    fill("c-name", "zz nearest the pin");
    fill("c-hole", "7");
    fill("c-stake", "ten");
    card.press(card.button("Start this game"));
    await answered();
    expect(inTheForm(), "CONTROL: what she typed is in Round 1's form").toEqual(["zz nearest the pin", "7", "ten"]);
    expect(refusals().join(" "), "CONTROL: Round 1's Start was refused beside it").toContain(REFUSED);
    card.show(round("s2", []));
    expect.soft(card.text(), "what Round 1's Start was refused with is said on Round 2").not.toContain(REFUSED);
    expect(card.text(), "Round 1's half-made game is open on Round 2, where Start would put it").not.toContain("Start this game");
    card.press(card.button(/Add a game/));
    expect(inTheForm(), "Round 1's game stands in Round 2's form").toEqual(asItOpens);
    expect(club.sent).toEqual([]);
  });

  it("WS-13 CONTROL the same round drawn again: the stake she is typing stays in its box", async () => {
    card = await pressable(round("s1", [game([P])]));
    typeStake("20");
    card.show(round("s1", [game([P, A])]));
    expect(stakeBox().value).toBe("20");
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
  /** What stands from just inside a bracket to the one that closes it. */
  const insideFrom = (src: string, from: number) => {
    let open = 1;
    let to = from;
    while (open > 0 && to < src.length) {
      if (src[to] === "(") open += 1;
      if (src[to] === ")") open -= 1;
      to += 1;
    }
    return src.slice(from, to - 1);
  };
  /** Each call of `door` in `src`, from its bracket to the one that closes it. Its own definition is not a call. */
  const callsOf = (door: string, src: string) =>
    [...src.matchAll(new RegExp(`(?<!function )\\b${door}\\(`, "g"))].map((m) => insideFrom(src, (m.index ?? 0) + m[0].length));
  /** What stands between commas that are inside no bracket of their own. */
  const parted = (list: string): string[] => {
    const parts = [""];
    let open = 0;
    for (const c of list) {
      if ("([{".includes(c)) open += 1;
      if (")]}".includes(c)) open -= 1;
      if (c === "," && open === 0) parts.push("");
      else parts[parts.length - 1] += c;
    }
    return parts;
  };
  /**
   * A door handed on by name (`togglePot(…, setSideGameEntrants)`): the calls that helper makes of it, under the name it has there. One
   * that cannot be followed to a call in the same file is a call that says nothing, so a new way of handing on is asked about.
   */
  const handedOn = (door: string, src: string) => {
    const body = src.replace(/^import\s[^;]*;/gm, "");
    return [...body.matchAll(new RegExp(`\\b${door}\\b(?!\\s*\\()`, "g"))].map((m) => {
      let from = m.index ?? 0;
      for (let shut = 0; from > 0; from -= 1) {
        if (")]}".includes(body[from - 1])) shut += 1;
        else if ("([{".includes(body[from - 1]) && --shut < 0) break;
      }
      const helper = /(\w+)\($/.exec(body.slice(0, from))?.[1] ?? "";
      const place = parted(body.slice(from, m.index)).length - 1;
      const taken = helper ? body.match(new RegExp(`(?:\\bconst ${helper} = (?:async )?|\\bfunction ${helper})\\(`)) : null;
      const itsOwn = taken ? /^\s*(\w+)/.exec(parted(insideFrom(body, (taken.index ?? 0) + taken[0].length))[place] ?? "")?.[1] : undefined;
      const made = itsOwn ? callsOf(itsOwn, body) : [];
      return { helper, args: made.length > 0 ? made : [""] };
    });
  };
  const calls = ["src/components", "src/app"].flatMap(files).flatMap((file) => {
    const src = readSource(file);
    return DOORS.flatMap((door) => [
      ...callsOf(door, src).map((args) => ({ at: `${file} ${door}`, args })),
      ...handedOn(door, src).flatMap(({ helper, args }) => args.map((a) => ({ at: `${file} ${door}, handed to ${helper || "something else"}`, args: a }))),
    ]);
  });

  it("CONTROL the sweep reads the calls that are there, and a call that says nothing is seen", () => {
    expect(calls.map((c) => c.at)).toContain("src/components/SkinsPotClient.tsx setSkinsEntrants");
    expect(callsOf("setSkinsEntrants", "run(() => setSkinsEntrants(id, chosen.filter((x) => ok(x)), key));")).toEqual(["id, chosen.filter((x) => ok(x)), key"]);
    expect(callsOf("setSkinsEntrants", "export async function setSkinsEntrants(id: string) {}")).toEqual([]);
  });

  it("CONTROL a door handed on by name is followed to the call that is made of it, and one that cannot be followed says nothing", () => {
    expect(calls.map((c) => c.at)).toContain("src/components/ContestsClient.tsx setSideGameEntrants, handed to togglePot");
    expect(calls.map((c) => c.at)).toContain("src/components/ContestsClient.tsx setContestEntrants, handed to togglePot");
    const put = 'import { setSkinsEntrants } from "x";\nconst put = (id: string, ids: string[], to: (id: string, ids: string[]) => void) => run(() => to(id, ids));\n';
    expect(handedOn("setSkinsEntrants", `${put}put("g1", now.filter((x) => ok(x, 1)), setSkinsEntrants);`)).toEqual([{ helper: "put", args: ["id, ids"] }]);
    expect(handedOn("setSkinsEntrants", "<Chips save={setSkinsEntrants} />")).toEqual([{ helper: "", args: [""] }]);
    expect(handedOn("setSkinsEntrants", "setSkinsEntrants(id, ids, key);")).toEqual([]);
  });

  it("each of them hands `saw` to the door", () => {
    expect(calls.filter((c) => !/\bsaw\b/.test(c.args)).map((c) => c.at)).toEqual([]);
  });
});

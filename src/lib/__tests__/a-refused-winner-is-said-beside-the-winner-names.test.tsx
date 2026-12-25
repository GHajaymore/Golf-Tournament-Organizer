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

import { ContestsClient, type ContestView } from "@/components/ContestsClient";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, theClubAnswers } from "./the-press-check";
import {
  afterNaming, cameOutOfThePot, disqualifiedChip, drawnAsWinners, leftChip, shownAsInBeside, shownAsWinners, somebodyNamed, stillInThePot, withLeavers, type Names,
} from "./who-was-shown-as-the-winner";

/**
 * A REFUSED WINNER IS SAID WHERE THE PRESS WAS (slot 17; the Golf Product Lead's ruling of 24 Dec 2026, third sheet, 1b). Hard cases
 * written before the build, by the Test Engineer. The real card and real React; what the club does with a press is
 * `a-contest-winner-is-refused-when-the-page-is-behind.audit.test.ts`.
 *
 * Today every refusal on this card is said once, at its foot, under every game and every contest of the round: on a phone, screens away
 * from the chip that was pressed, and with two contests there is no telling which of them it is about. THE RULING: beside the Winner
 * names. The winner the club holds is then shown, the name she pressed is still there to press, and nothing typed on the card is lost.
 *
 * A row marked CONTROL is green before the build. The others are RED, by reading.
 */
const A = "zz-ambrose";
const L = "zz-lettice";
const P = "zz-perpetua";
const NAME: Record<string, string> = { [A]: "zz Ambrose", [L]: "zz Lettice", [P]: "zz Perpetua" };
const FIELD = [A, L, P].map((id) => ({ id, name: NAME[id], playing: true }));
const PIN = "zz nearest the pin";
const DRIVE = "zz longest drive";
const WINNERS = "setContestWinners";

/** All three are in, at $10 a head: only who has won it differs. */
const contest = (name: string, winnerIds: string[], over: Partial<ContestView> = {}): ContestView => ({
  id: `c-${name}`, kind: "other", name, hole: 0, buyInCents: 1000, entrantIds: [A, L, P], winnerIds, potCents: 3000,
  state: winnerIds.length > 0 ? "leading" : "open", eventWide: false, pending: [], entryMode: "opt-in", excluded: [], ...over,
});
const drawingFor = (field: typeof FIELD, ...contests: ContestView[]) => <ContestsClient roundLabel="Round 1" stageId="s1" field={field} contests={contests} sideGames={[]} />;
const drawing = (...contests: ContestView[]) => drawingFor(FIELD, ...contests);

let card: Awaited<ReturnType<typeof pressable>>;
const drawnWith = async (...contests: ContestView[]) => void (card = await pressable(drawing(...contests)));
const drawnAgain = (...contests: ContestView[]) => card.show(drawing(...contests));
/** A name's chip: in the pot's row, or among the winners, of the first contest on the card or the second. */
const chip = (row: "pot" | "winner", id: string, at = 0): Pressable => {
  const chips = card.box.all().filter((n) => n.nodeName === "BUTTON" && n.getAttribute("aria-pressed") !== null && n.textContent.trim() === NAME[id]);
  const found = chips[at * 2 + (row === "winner" ? 1 : 0)];
  if (!found) throw new Error(`${NAME[id]} is not on the screen to press`);
  return found;
};
const press = async (n: Pressable) => {
  card.press(n);
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
};
const answers = (door: string, ...list: unknown[]) => void (club.answers[door] = list);
const refusal = (error: string, winnerIds: Names) => ({ ok: false, error, changed: { winnerIds: [...winnerIds] } });
/** The last press at the winner's door, at a club that holds these winners: taken or refused, and who has won. */
const pressedOver = (held: Names) => {
  const last = club.sent.filter(([door]) => door === WINNERS).at(-1);
  if (!last) throw new Error("no winner was sent");
  return afterNaming(held, last.slice(1));
};

/** One contest's own part of the card, from its name to its Remove, and of that the part from its Winner line on. */
const partOf = (name: string): string => {
  const text = card.text();
  const from = text.indexOf(name);
  const to = text.indexOf("Remove this game", from);
  if (from < 0 || to < 0) throw new Error(`"${name}" is not on the card`);
  return text.slice(from, to);
};
const winnerPartOf = (name: string): string => {
  const part = partOf(name);
  const at = part.indexOf("Winner", part.indexOf("In the pot ("));
  if (at < 0) throw new Error(`"${name}" has no Winner line`);
  return part.slice(at);
};
const timesSaid = (words: string) => card.text().split(words).length - 1;
/** The words are told to somebody who cannot see them: they, or what they stand in, are a status or an alert. */
const announced = (words: string): boolean => {
  let n: Pressable | null = card.box.all().filter((x) => x.nodeType === 1 && x.textContent.includes(words)).at(-1) ?? null;
  for (; n; n = n.parentNode) if (["status", "alert"].includes(n.getAttribute?.("role") ?? "")) return true;
  return false;
};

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

describe("a winner pressed on a card that is behind", () => {
  it("CW-1 Lettice pressed, Ambrose named since: said once, beside the Winner names; Ambrose is shown, Lettice is still there to press, and what was typed stays", async () => {
    const words = somebodyNamed(NAME[A]);
    await drawnWith(contest(PIN, []));
    await press(card.button(/Add a game/));
    const box = () => card.find("the new game's name", (n) => n.getAttribute("id") === "c-name");
    card.fire(box(), "onChange", { target: { value: "zz straightest drive" } });

    answers(WINNERS, refusal(words, [A]));
    await press(chip("winner", L));
    expect(pressedOver([A]), "the press does not say its page showed no winner, so the club writes over Ambrose").toEqual({ taken: false, winners: [A] });
    drawnAgain(contest(PIN, [A])); // the club draws the page again after a press

    expect(winnerPartOf(PIN), "not said beside the Winner names").toContain(words);
    expect(timesSaid(words), "said a second time, at the foot of the card").toBe(1);
    expect(announced(words)).toBe(true);
    expect([A, L, P].map((id) => chip("winner", id).getAttribute("aria-pressed")), "not the winner the club holds").toEqual(["true", "false", "false"]);
    expect(chip("winner", L).props.disabled ?? false, "she cannot choose again").toBe(false);
    expect(box().props.value, "a refusal took what was typed on the card with it").toBe("zz straightest drive");
  });

  it("CX-14 `Nobody won it` pressed when desk one has confirmed Lettice: said beside the Winner names", async () => {
    const words = somebodyNamed(NAME[L]);
    await drawnWith(contest(PIN, [], { state: "confirm-again", confirmAgain: "Was zz Ambrose until a player was disqualified. Confirm the winner again." }));
    answers(WINNERS, refusal(words, [L]));
    await press(card.button("Nobody won it"));
    expect(pressedOver([L])).toEqual({ taken: false, winners: [L] });
    drawnAgain(contest(PIN, [L]));
    expect(winnerPartOf(PIN)).toContain(words);
    expect(timesSaid(words)).toBe(1);
  });

  it("CX-15 two contests on the card: the refusal is said in the one that was pressed, and not in the other", async () => {
    const words = somebodyNamed(NAME[A]);
    await drawnWith(contest(PIN, []), contest(DRIVE, []));
    answers(WINNERS, refusal(words, [A]));
    await press(chip("winner", L, 1));
    drawnAgain(contest(PIN, []), contest(DRIVE, [A]));
    expect(winnerPartOf(DRIVE)).toContain(words);
    expect(partOf(PIN)).not.toContain(words);
  });

  it("CW-2 CONTROL after the refusal, Ambrose off and Lettice on: each press is taken, and the words are gone", async () => {
    const words = somebodyNamed(NAME[A]);
    await drawnWith(contest(PIN, []));
    answers(WINNERS, refusal(words, [A]));
    await press(chip("winner", L));
    drawnAgain(contest(PIN, [A]));
    await press(chip("winner", A));
    expect(pressedOver([A])).toEqual({ taken: true, winners: [] });
    drawnAgain(contest(PIN, []));
    await press(chip("winner", L));
    expect(pressedOver([])).toEqual({ taken: true, winners: [L] });
    drawnAgain(contest(PIN, [L]));
    expect(card.text()).not.toContain(words);
  });

  it("CW-4 CONTROL the card shows Ambrose and Lettice is pressed: the two of them, a tie she can see", async () => {
    await drawnWith(contest(PIN, [A]));
    await press(chip("winner", L));
    expect(pressedOver([A])).toEqual({ taken: true, winners: [A, L] });
  });
});

describe("after an answer that was lost", () => {
  const lost = () => new TypeError("Failed to fetch");

  it("CW-7 CONTROL Lettice pressed, the answer lost, pressed again: she has won it, whether or not the first arrived", async () => {
    await drawnWith(contest(PIN, []));
    answers(WINNERS, lost());
    await press(chip("winner", L));
    await press(chip("winner", L));
    expect(pressedOver([]), "it never arrived").toEqual({ taken: true, winners: [L] });
    expect(pressedOver([L]), "it had arrived").toEqual({ taken: true, winners: [L] });
  });

  it("CX-21 Ambrose pressed off, the answer lost, pressed off again: both lists are said, and the club can tell which one the card drew", async () => {
    await drawnWith(contest(PIN, [A]));
    answers(WINNERS, lost());
    await press(chip("winner", A));
    await press(chip("winner", A));
    const last = club.sent.filter(([door]) => door === WINNERS).at(-1)!.slice(1);
    expect(shownAsWinners(last)).toEqual([[], [A]]);
    expect(drawnAsWinners(last), "her own lost press was said as what the card drew, so nobody is taken for the answer").toEqual([A]);
  });

  it("CX-16 lost on one contest, then a press on the other, which Lettice has won since: refused, for that one's card never showed her", async () => {
    await drawnWith(contest(PIN, []), contest(DRIVE, []));
    answers(WINNERS, lost());
    await press(chip("winner", L, 0));
    await press(chip("winner", A, 1));
    expect(pressedOver([L]), "what was lost on one contest was said as seen on the other").toEqual({ taken: false, winners: [L] });
  });

  it("CX-17 CONTROL lost, then the card is drawn again showing Ambrose, and Perpetua is pressed: a tie she can see is taken", async () => {
    await drawnWith(contest(PIN, []));
    answers(WINNERS, lost());
    await press(chip("winner", L));
    drawnAgain(contest(PIN, [A])); // any other press on this screen draws every card again
    await press(chip("winner", P));
    expect(pressedOver([A]), "what the card showed before was said, and not what it shows").toEqual({ taken: true, winners: [A, P] });
  });
});

/**
 * SOMEBODY WHO HAS LEFT HAS A WINNER'S CHIP WHILE THE STAKE IS IN THE POT OR THE PRIZE IS HELD (fifth sheet, 24 Dec 2026, 3.2). She hits the
 * closest ball and goes home hurt before the winner is named: what was measured stands, and today nobody can name her. The field no
 * longer holds her, so the card is told of her (`withLeavers`).
 */
describe("the winner's chip of somebody who has left", () => {
  const STILL_HERE = FIELD.filter((p) => p.id !== P);
  const PERPETUA = [{ id: P, name: NAME[P] }];
  /** Every chip of this name on the card, whatever stands after it, and whether it is on. */
  const chipsOf = (id: string) =>
    card.box
      .all()
      .filter((n) => n.nodeName === "BUTTON" && n.getAttribute("aria-pressed") !== null && n.textContent.trim().startsWith(NAME[id]))
      .map((n) => ({ at: n, says: n.textContent.trim(), on: n.getAttribute("aria-pressed") === "true" }));
  /** Among the winners: not `left, stake kept`, which is the pot's own chip (slot 13b). */
  const winnerChips = (id: string) => chipsOf(id).filter((c) => !c.says.includes("stake kept"));

  it("CX-18 Perpetua paid and withdrew, and no winner is named: her chip is there and off, and pressing it names her", async () => {
    const pin = withLeavers(contest(PIN, []), PERPETUA);
    card = await pressable(drawingFor(STILL_HERE, pin));
    expect(winnerChips(P).map(({ says, on }) => ({ says, on })), "nobody can name her").toEqual([{ says: leftChip(NAME[P]), on: false }]);
    await press(winnerChips(P)[0].at);
    expect(pressedOver([])).toEqual({ taken: true, winners: [P] });
  });

  it("CX-19 she holds the prize and has no stake in: her chip is there and on; pressed off, it goes", async () => {
    const noStake = { entrantIds: [A, L], potCents: 2000 };
    card = await pressable(drawingFor(STILL_HERE, withLeavers(contest(PIN, [P], noStake), PERPETUA)));
    expect(winnerChips(P).map(({ says, on }) => ({ says, on })), "`Take the winner off first` cannot be done").toEqual([{ says: leftChip(NAME[P]), on: true }]);
    await press(winnerChips(P)[0].at);
    expect(pressedOver([P])).toEqual({ taken: true, winners: [] });
    card.show(drawingFor(STILL_HERE, withLeavers(contest(PIN, [], noStake), PERPETUA)));
    expect(chipsOf(P), "neither a stake nor the prize, and still offered").toEqual([]);
    expect(winnerPartOf(PIN), "CONTROL: the others are still there to press").toContain(NAME[A]);
  });

  it("CX-19 CONTROL a player disqualified with a stake in has one winner's chip, and it says DQ and not that he left", async () => {
    const ambrose = [{ id: A, name: NAME[A] }];
    card = await pressable(drawingFor(FIELD.filter((p) => p.id !== A), { ...withLeavers(contest(PIN, []), ambrose), disqualified: ambrose }));
    expect(winnerChips(A).map((c) => c.says)).toEqual([disqualifiedChip(NAME[A])]);
  });
});

/** The ninth sheet, 1: the club refuses a name the card drew as in the pot and that is out of it now, so the press says who was drawn as in. */
describe("WO a winner pressed who has come out of the pot since", () => {
  const lastWinnerSent = () => club.sent.filter(([door]) => door === WINNERS).at(-1)!.slice(1);

  it.each(["opt-in", "opt-out"])("a pot of `%s`: the press says who the card drew as in the pot, and the refusal is said beside the Winner names", async (entryMode) => {
    const words = cameOutOfThePot(NAME[P]);
    await drawnWith(contest(PIN, [A], { entryMode, entrantIds: [A, P] }));
    answers(WINNERS, refusal(words, [A]));
    await press(chip("winner", P));
    expect(shownAsWinners(lastWinnerSent())).toEqual([[A]]);
    expect(shownAsInBeside(lastWinnerSent()), "the club cannot tell that she was drawn as in").toEqual([[A, P]]);
    drawnAgain(contest(PIN, [A], { entryMode, entrantIds: [A] }));
    expect(winnerPartOf(PIN)).toContain(words);
    expect(timesSaid(words)).toBe(1);
    expect(announced(words)).toBe(true);
  });

  it("after a lost answer every list it sends says who the card drew as in", async () => {
    await drawnWith(contest(PIN, [], { entrantIds: [A, P] }));
    answers(WINNERS, new TypeError("Failed to fetch"));
    await press(chip("winner", P));
    await press(chip("winner", P));
    expect(shownAsWinners(lastWinnerSent())).toEqual([[P], []]);
    expect(shownAsInBeside(lastWinnerSent())).toEqual([[A, P], [A, P]]);
  });
});

describe("PT-9 a name unticked from the pot, who was named the winner since", () => {
  it.each([
    ["Players opt in", "opt-in", "setContestEntrants"],
    ["Everyone in the field", "opt-out", "setPotExcluded"],
  ])("a pot of `%s`: the press says the card showed no winner; the refusal is said in that contest, and she is still in", async (_, entryMode, door) => {
    const words = stillInThePot(NAME[P]);
    await drawnWith(contest(PIN, [], { entryMode }));
    answers(door, refusal(words, [P]));
    await press(chip("pot", P));
    const sent = club.sent.filter(([name]) => name === door).at(-1);
    expect(sent, `nothing was sent to ${door}`).toBeDefined();
    expect(shownAsWinners(sent!.slice(1)), "the club cannot tell a card that showed her as the winner from one that did not").toEqual([[]]);
    drawnAgain(contest(PIN, [P], { entryMode }));
    expect(partOf(PIN), "not said where the press was").toContain(words);
    expect(timesSaid(words)).toBe(1);
    expect(chip("pot", P).getAttribute("aria-pressed")).toBe("true");
  });
});

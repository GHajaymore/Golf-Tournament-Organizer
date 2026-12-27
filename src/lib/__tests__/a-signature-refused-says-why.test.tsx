import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerCard } from "@/components/PlayerCard";
import { LOCKED_CARD_REFUSAL } from "@/lib/domain/card-approval";
import { NOT_FLAGGED_NO_SIGNAL, NOT_SIGNED_NO_SIGNAL } from "@/lib/domain/pending-card";
import { ScoreRefused, SIGNED_OUT_WORDS, WITHDRAWN_WORDS } from "@/lib/domain/score-refusal";
import { refusalAnswer, SignedOutOfScoring } from "@/lib/services/score-refusal";
import { act, pressable } from "./pressable";

/**
 * A CARD THAT IS NOT SIGNED, OR NOT FLAGGED, SAYS WHY (19 Dec 2026).
 *
 * A player who pressed Certify on a card the committee had approved, or in a tournament that had finished, read "An error occurred in
 * the Server Components render". The refusal was thrown, and a production build sends the browser a stand-in for a thrown sentence.
 * The club here answers as that build does. The real card, pressed as a person presses it.
 */
const club = vi.hoisted(() => ({ save: null as unknown, sign: {} as unknown, flag: {} as unknown, signed: 0, flagged: 0 }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: () => null }));
vi.mock("@/components/ScorecardTable", () => ({ ScorecardTable: () => null }));
const answer = (what: unknown) => {
  if (what instanceof Error) throw what;
  return what;
};
vi.mock("@/app/actions/tournament", () => ({
  saveScorecard: async (_stage: string, _player: string, strokes: (number | null)[]) => {
    if (club.save) throw club.save;
    return { ok: true, revision: "r", status: "entered", stored: strokes, storedPickUps: strokes.map(() => null) };
  },
  saveScorecards: vi.fn(),
  certifyScorecard: async () => ((club.signed += 1), answer(club.sign)),
  disputeScorecard: async () => ((club.flagged += 1), answer(club.flag)),
}));

const blanked = (digest: string) =>
  Object.assign(new Error("An error occurred in the Server Components render. The specific message is omitted in production builds."), { digest });
const MACHINE = /Server Components|omitted in production|digest|score-refused|Failed to fetch/i;
const FINISHED = "This tournament has finished, so its results are closed.";

let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const offered = (name: string) => phone.box.all().some((n) => n.nodeName === "BUTTON" && n.textContent.includes(name));
/** The card calls itself certified: a line of its own, no button (`CertifiedCard`, 26 Dec 2026). */
const certified = () => phone.text().includes("Certified.");
const press = async (name: RegExp) => {
  phone.press(phone.button(name));
  await wait(10);
};
const certify = () => press(/Certify my card/);
const flag = async () => {
  await press(/Something on this card is wrong/);
  await press(/Flag it/);
};

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(club, { save: null, sign: { ok: true }, flag: { ok: true }, signed: 0, flagged: 0 });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  phone = await pressable(<i />);
  (Object.getPrototypeOf(phone.box) as { scrollIntoView?: () => void }).scrollIntoView = () => {};
  phone.show(
    <PlayerCard
      stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" holes={4} pars={[4, 4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3, 4]}
      shotsPerHole={[0, 0, 0, 0]} status="entered" initialStrokes={[4, 5, 4, 5]}
    />,
  );
  await wait(0);
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Certify my card, refused", () => {
  it("in words the club returned: said, and the card is not called certified", async () => {
    club.sign = { ok: false, error: FINISHED };
    await certify();
    expect(club.signed, "CONTROL: the press was sent").toBe(1);
    expect(phone.text()).toContain(FINISHED);
    expect(certified()).toBe(false);
    expect(offered("Certify my card"), "it can be pressed again").toBe(true);
  });

  it("by the save that goes first, thrown: the reason comes out of the digest", async () => {
    club.save = blanked(new ScoreRefused(WITHDRAWN_WORDS).digest);
    await certify();
    expect(club.signed, "nothing is signed that was not saved").toBe(0);
    expect(phone.text()).toContain(WITHDRAWN_WORDS);
    expect(phone.text()).not.toMatch(MACHINE);
  });

  it("a fault: not signed, and no machine's words", async () => {
    club.sign = blanked("1234567890");
    await certify();
    expect(phone.text()).toContain("Couldn't certify that card.");
    expect(phone.text()).not.toMatch(MACHINE);
    expect(certified()).toBe(false);
  });

  it("no signal is still called no signal", async () => {
    club.sign = new TypeError("Failed to fetch");
    await certify();
    expect(phone.text()).toContain(NOT_SIGNED_NO_SIGNAL);
  });

  it("CONTROL: taken, it says Certified", async () => {
    await certify();
    expect(certified()).toBe(true);
  });
});

describe("the committee approved the card while this screen was open", () => {
  it.each([
    ["Certify, answered", certify, () => void (club.sign = { ok: false, error: LOCKED_CARD_REFUSAL })],
    ["Certify, its save refused", certify, () => void (club.save = blanked(new ScoreRefused(LOCKED_CARD_REFUSAL).digest))],
    ["Flag it", flag, () => void (club.flag = { ok: false, error: LOCKED_CARD_REFUSAL })],
  ])("%s: said, neither button is offered again, and the keyboard is on the reason", async (_how, pressIt, refuse) => {
    refuse();
    await pressIt();
    expect(phone.text()).toContain(LOCKED_CARD_REFUSAL);
    expect(phone.text()).toContain("Reload the screen to see the card they approved.");
    expect(offered("Certify my card")).toBe(false);
    expect(offered("Something on this card is wrong")).toBe(false);
    expect(phone.text()).not.toContain("Flagged as wrong");
    const reason = phone.find("the reason", (n) => n.getAttribute("role") === "alert");
    expect(reason.textContent).toContain(LOCKED_CARD_REFUSAL);
    const on = reason.all().find((part) => part === reason.ownerDocument.activeElement);
    expect(on?.textContent, "the keyboard is on the reason, and a reader says all of it").toBe(reason.textContent);
  });
});

describe("Something on this card is wrong, refused", () => {
  it.each([
    ["returned", { ok: false, error: FINISHED }, FINISHED],
    ["thrown on purpose", blanked(new ScoreRefused(FINISHED).digest), FINISHED],
    ["a fault", blanked("1234567890"), "Couldn't flag that card."],
    ["no signal", new TypeError("Failed to fetch"), NOT_FLAGGED_NO_SIGNAL],
  ])("%s: said, and the card is not left showing as flagged", async (_how, refusal, words) => {
    club.flag = refusal;
    await flag();
    expect(club.flagged, "CONTROL: the press was sent").toBe(1);
    expect(phone.text()).toContain(words);
    expect(phone.text()).not.toContain("Flagged as wrong");
    expect(phone.text()).not.toMatch(MACHINE);
  });

  it("CONTROL: taken, it says Flagged as wrong", async () => {
    await flag();
    expect(phone.text()).toContain("Flagged as wrong");
  });
});

describe("what the two actions answer", () => {
  it("a refusal made on purpose is returned in words, signed out included; a fault is thrown on", () => {
    expect(refusalAnswer(new ScoreRefused(LOCKED_CARD_REFUSAL))).toEqual({ ok: false, error: LOCKED_CARD_REFUSAL });
    expect(refusalAnswer(new SignedOutOfScoring())).toEqual({ ok: false, error: SIGNED_OUT_WORDS });
    const fault = new Error("connect ECONNREFUSED");
    expect(() => refusalAnswer(fault)).toThrow(fault);
  });
});

import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerCard } from "@/components/PlayerCard";
import { StrokePlayEntry } from "@/components/StrokePlayEntry";
import { act, pressable } from "./pressable";

/**
 * SAY THE CARD (C1, 12 Dec 2026): A SPOKEN SCORE LANDS ON THE HOLE IT WAS PLAYED ON.
 *
 * By hand: the holes are read out in order from the first one with nothing in it, so on an empty card "four five three"
 * is 4 on the 1st, 5 on the 2nd and 3 on the 3rd. A player answers for each hole's score (Rule 3.3b), and a card with a
 * hole lower than was taken is a disqualification, so a score a hole late is not a small slip. The player's own card
 * wrote each one hole late and left the first hole empty. Both screens that take a card by voice are pressed here with
 * the browser's recogniser stood in for; the parser is the real one.
 */
type Card = (number | null)[];
type Grid = { strokes: Card; onSet: (hole: number, v: number | null) => void };
const drawn = vi.hoisted(() => ({ grid: null as unknown }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: () => null }));
vi.mock("@/components/ScorecardTable", () => ({ ScorecardTable: (p: unknown) => ((drawn.grid = p), null) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));
vi.mock("@/app/actions/tournament", () => ({ saveScorecard: async (_s: string, _p: string, strokes: Card) => ({ ok: true, revision: "r", status: "entered", stored: strokes }), saveScorecards: vi.fn(), certifyScorecard: vi.fn(), disputeScorecard: vi.fn() }));
vi.mock("@/app/actions/play", () => ({ leavePlay: vi.fn(), certifyPlayCard: vi.fn(), savePlayCard: vi.fn() }));

/** The recogniser of the browser: what is said to it is what it hears. */
let mic: { onresult: (e: unknown) => void } | null = null;
class Recogniser {
  onresult: (e: unknown) => void = () => {};
  start() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    mic = this;
  }
  stop() {}
}
const say = (words: string) => act(() => mic!.onresult({ results: [[{ transcript: words }]] }));
const grid = () => drawn.grid as Grid;

const PARS = [4, 5, 3, 4];
const BLANK: Card = [null, null, null, null];
const SI = [1, 2, 3, 4];
let phone: Awaited<ReturnType<typeof pressable>>;

beforeEach(async () => {
  vi.useFakeTimers();
  mic = null;
  drawn.grid = null;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  phone = await pressable(<i />);
  vi.stubGlobal("SpeechRecognition", Recogniser);
});
/** Every card here is left with scores on it, which go as it is left: the screen goes first, and the send is waited for. */
afterEach(async () => {
  phone.show(<i />);
  await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const SCREENS: { name: string; mic: RegExp; open: (card: Card) => void }[] = [
  {
    name: "a player's own card (/me/card), Full card",
    mic: /Say the card/,
    open: (card) => {
      const own: ReactElement = (
        <PlayerCard
          stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" holes={4} pars={PARS} yards={[]} strokeIndex={SI}
          shotsPerHole={[0, 0, 0, 0]} status="entered" initialStrokes={card} voiceEntry
        />
      );
      phone.show(own);
      const views = phone.box.all().filter((n) => n.props?.name === "card-view");
      expect(views).toHaveLength(2);
      phone.fire(views[1], "onChange");
    },
  },
  {
    name: "Score entry on the console",
    mic: /Voice entry/,
    open: (card) =>
      phone.show(
        <StrokePlayEntry
          players={[{ id: "ann", name: "Ann Zz", handicap: 0 }]} pars={PARS} yards={[]} strokeIndex={SI} holes={4} stageId="s1"
          cardsByPlayer={{ ann: card }} scoringBasis="net" format="Stroke Play"
        />,
      ),
  },
];

for (const s of SCREENS) {
  describe(s.name, () => {
    it("an empty card, three scores said: the 1st, 2nd and 3rd hold them, and the 4th is still empty", () => {
      s.open(BLANK);
      phone.press(phone.button(s.mic));
      say("four five three");
      expect(grid().strokes).toEqual([4, 5, 3, null]);
    });

    it("two holes already in: what is said starts at the 3rd, and those two are as they were", () => {
      s.open([4, 6, null, null]);
      phone.press(phone.button(s.mic));
      say("three four");
      expect(grid().strokes).toEqual([4, 6, 3, 4]);
    });

    it("a score said relative to par is read against the par of the hole it lands on: par on a par 5 is 5", () => {
      s.open([4, null, null, null]);
      phone.press(phone.button(s.mic));
      say("par birdie");
      expect(grid().strokes).toEqual([4, 5, 2, null]);
    });

    it("a word that is no score stops it, and what she is told to do next is right: said again from there, the rest is on its holes", () => {
      s.open([4, null, null, null]);
      phone.press(phone.button(s.mic));
      say("five to six");
      expect(grid().strokes).toEqual([4, 5, null, null]);
      expect(phone.text()).toContain("Stopped at “to”. Say it again from hole 3, or put hole 3 in by hand.");
      phone.press(phone.button(s.mic));
      say("two six");
      expect(grid().strokes).toEqual([4, 5, 2, 6]);
    });

    it("on a full card it never says to go on speaking: the microphone would start again at the 1st", () => {
      s.open([4, 4, 4, 4]);
      phone.press(phone.button(s.mic));
      say("five to six");
      expect(grid().strokes).toEqual([5, 4, 4, 4]);
      expect(phone.text()).toContain("Stopped at “to”. Put hole 2 and the holes after it in by hand.");
      expect(phone.text()).not.toMatch(/say the rest|Say it again/);
    });

    it("a hole named: nothing goes in, and she is told where the microphone starts", () => {
      s.open([4, null, null, null]);
      phone.press(phone.button(s.mic));
      say("five six on the 4th");
      expect(grid().strokes).toEqual([4, null, null, null]);
      expect(phone.text()).toContain("You named a hole, so nothing you said was put in. The microphone starts at hole 2: say only the scores, in order.");
    });

    // It said "and what is said goes after it" until 26 Dec 2026: the 5 may have been for the 1st too, and nobody can know (Golf).
    it("a score put in by hand while the microphone is open is kept, and stops the microphone: nothing said goes in", () => {
      s.open(BLANK);
      phone.press(phone.button(s.mic));
      act(() => grid().onSet(0, 7));
      say("five three");
      expect(grid().strokes).toEqual([7, null, null, null]);
      expect(phone.text()).toContain("You put a score in by hand, so the microphone stopped. Nothing you said was put in.");
    });
  });
}

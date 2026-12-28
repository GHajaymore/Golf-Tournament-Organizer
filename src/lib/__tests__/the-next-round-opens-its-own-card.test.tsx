import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupScoring } from "@/components/GroupScoring";
import { PlayerCard } from "@/components/PlayerCard";
import { DRAWN_FOR_ANOTHER_ROUND } from "@/lib/domain/card-drawn-for";
import { NO_CARD_REVISION } from "@/lib/domain/pending-card";
import { act, pressable } from "./pressable";
import { readSource } from "./source";

/**
 * ONE ROUND'S SCORES ARE NEVER ANOTHER ROUND'S CARD (H9 F1, 13 Dec 2026).
 *
 * Saving the last hole of Round 1 made Round 2 the player's round, and the page the save drew put "Round 2" over the
 * Round 1 scores still on the screen. Certify stored and signed them as Round 2. Here the page is drawn for the next
 * round over the one just finished, as it was, and the two rounds are read back.
 */
type Card = (number | null)[];
const drawn = vi.hoisted(() => ({ hole: null as unknown }));
const club = vi.hoisted(() => ({ cards: {} as Record<string, (number | null)[]>, certified: [] as string[], refuse: null as null | "save" | "sign" }));
vi.mock("@/components/HoleByHoleCard", () => ({ HoleByHoleCard: (p: unknown) => ((drawn.hole = p), null) }));
vi.mock("@/components/ScorecardTable", () => ({ ScorecardTable: () => null }));
vi.mock("@/app/actions/tournament", () => ({
  saveScorecard: async (stage: string, player: string, strokes: Card, _rev: string, _read: unknown, says: { drawnFor?: { stageId: string; playerId: string } }) => {
    // The card says which round it is from, whoever's card it is: what the server asks.
    if (says.drawnFor?.stageId !== stage || says.drawnFor?.playerId !== player) throw new Error(`drawn for ${JSON.stringify(says.drawnFor)}`);
    const key = `${stage}:${player}`;
    if (club.refuse === "save") return { ok: false, refused: DRAWN_FOR_ANOTHER_ROUND, conflict: { strokes: [], pickUps: [], revision: "" } };
    club.cards[key] = strokes;
    return { ok: true, revision: `r-${stage}`, status: "entered", stored: strokes, storedPickUps: strokes.map(() => false) };
  },
  disputeScorecard: vi.fn(),
  certifyScorecard: async (stage: string, _player: string, drawnFor?: { stageId: string }) => {
    if (club.refuse === "sign") return { ok: false, error: DRAWN_FOR_ANOTHER_ROUND };
    club.certified.push(`${stage} drawn for ${drawnFor?.stageId}`);
    return { ok: true };
  },
}));

const NONE: Card = [null, null, null, null];
const COURSE = { holes: 4, pars: [4, 4, 4, 4], yards: [], strokeIndex: [1, 2, 3, 4] };
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
type Pad = { onSet: (id: string, hole: number, v: number) => void; cards: Record<string, Card> };
const pad = () => drawn.hole as Pad;
const score = (who: string, hole: number, v: number) => act(() => pad().onSet(who, hole - 1, v));

beforeEach(async () => {
  vi.useFakeTimers();
  club.cards = {};
  club.certified = [];
  club.refuse = null;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  phone = await pressable(<i />);
  (Object.getPrototypeOf(phone.box) as { scrollIntoView?: () => void }).scrollIntoView = () => {};
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const myCard = (stage: string, label: string) => (
  <PlayerCard stageId={stage} playerId="ann" playerName="Ann Zz" roundLabel={label} {...COURSE} shotsPerHole={[0, 0, 0, 0]}
    status="entered" initialStrokes={NONE} initialRevision={NO_CARD_REVISION} />
);
async function playSaturday() {
  phone.show(myCard("sat", "Round 1"));
  await wait(0);
  for (const [hole, v] of [[1, 5], [2, 4], [3, 6], [4, 5]]) {
    score("ann", hole, v);
    await wait(2_000);
  }
  expect(club.cards["sat:ann"]).toEqual([5, 4, 6, 5]);
}

describe("My card, with the next round drawn over the one just finished", () => {
  it("the next round's card opens blank, and nothing is stored in it", async () => {
    await playSaturday();
    phone.show(myCard("sun", "Round 2"));
    await wait(5_000);
    expect(phone.text()).toContain("Round 2");
    expect(pad().cards.ann).toEqual(NONE);
    expect(Object.keys(club.cards)).toEqual(["sat:ann"]);
  });
  it("a score on it is that round's alone", async () => {
    await playSaturday();
    phone.show(myCard("sun", "Round 2"));
    await wait(50);
    score("ann", 1, 3);
    await wait(2_000);
    expect(club.cards).toEqual({ "sat:ann": [5, 4, 6, 5], "sun:ann": [3, null, null, null] });
  });
  it("CONTROL: the page drawn again for the same round keeps the card, and Certify signs that round", async () => {
    await playSaturday();
    phone.show(myCard("sat", "Round 1"));
    await wait(50);
    expect(pad().cards.ann).toEqual([5, 4, 6, 5]);
    phone.press(phone.button(/Certify/i));
    await wait(2_000);
    expect(club.certified).toEqual(["sat drawn for sat"]);
  });
  it("the server's refusal of a signature is said, and the card is not called certified", async () => {
    await playSaturday();
    club.refuse = "sign";
    phone.press(phone.button(/Certify/i));
    await wait(2_000);
    expect(phone.text()).toContain(DRAWN_FOR_ANOTHER_ROUND);
    expect(phone.text()).not.toMatch(/Certified/);
  });
  it("the server's refusal of a save is said, and the holes stay on the phone", async () => {
    phone.show(myCard("sat", "Round 1"));
    await wait(0);
    club.refuse = "save";
    score("ann", 1, 5);
    await wait(2_000);
    expect(phone.text()).toContain(DRAWN_FOR_ANOTHER_ROUND);
    expect([...phone.kept.values()].join()).toContain("5");
  });
});

describe("a partner's card on this phone", () => {
  const group = (stage: string) => (
    <GroupScoring stageId={stage} {...COURSE} me={{ id: "ann", name: "Ann Zz", shotsOn: () => 0 } as never} myStrokes={NONE} onSetMine={() => {}} mySeenOn={() => null} mySync={[]}
      partners={[{ id: "ben", name: "Ben Zz", strokes: NONE, revision: NO_CARD_REVISION }]} holding={() => false} />
  );
  it("opens blank in the next round, and a score there goes nowhere else", async () => {
    phone.show(group("sat"));
    await wait(0);
    score("ben", 1, 6);
    await wait(2_000);
    phone.show(group("sun"));
    await wait(50);
    expect(pad().cards.ben).toEqual(NONE);
    score("ben", 2, 4);
    await wait(2_000);
    expect(club.cards).toEqual({ "sat:ben": [6, null, null, null], "sun:ben": [null, 4, null, null] });
  });
});

/**
 * EVERY SCREEN THAT SAVES A SCORE IS ONE ROUND'S, OR ONE MATCH'S.
 *
 * A component that keeps holes in state keeps them when the page draws it again for something else, unless it is keyed to
 * what they belong to. So each file that can save or sign a score is here, with the key that ties it: its own, or the one
 * at the place it is drawn. A new one fails the second test until somebody has said which.
 */
const TIED: Record<string, { in: string; by: RegExp }> = {
  GroupScoring: { in: "src/components/GroupScoring.tsx", by: /<GroupCards key=\{props\.stageId\}/ },
  KnockoutTies: { in: "src/components/KnockoutTies.tsx", by: /key=\{`\$\{t\.key\}\|/ },
  KnockoutToPlay: { in: "src/components/KnockoutToPlay.tsx", by: /<TieRow key=\{t\.key\}/ },
  PlayCardStep: { in: "src/components/PlayClient.tsx", by: /<Screen key=\{`\$\{props\.stage\}:\$\{props\.stageId \?\? ""\}:\$\{props\.playerId \?\? ""\}/ },
  // Hands My card's door to the list above it, as the round code's page does for its own cards.
  KeptRoundCards: { in: "src/components/KeptCards.tsx", by: /<StrandedStrokes key=\{found\.key\}/ },
  // Hands the round code's two match doors to the list above the match: each copy still on the phone is sent under its own key.
  PlayClient: { in: "src/components/KeptCards.tsx", by: /<StrandedCopy key=\{found\.key\}/ },
  PlayGroupKeeping: { in: "src/components/PlayClient.tsx", by: /<Screen key=\{`\$\{props\.stage\}:\$\{props\.stageId \?\? ""\}:/ },
  PlayMatchStep: { in: "src/components/PlayClient.tsx", by: /<Screen key=\{`[^`]*\$\{props\.match\?\.id \?\? ""\}`\}/ },
  PlayerCard: { in: "src/components/PlayerCard.tsx", by: /<OneCard key=\{`\$\{props\.stageId\}:\$\{props\.playerId\}`\}/ },
  ReportTie: { in: "src/app/(player)/me/page.tsx", by: /<ReportTie\s+key=\{round\.tie\.key\}/ },
  ScoreEntryClient: { in: "src/components/EntryModes.tsx", by: /<ScoreEntryClient\s+key=\{round\.stageId\}/ },
  ScoreImport: { in: "src/components/ScoreImport.tsx", by: /<RoundImport key=\{props\.stageId\}/ },
  StrokePlayEntry: { in: "src/components/EntryModes.tsx", by: /<StrokePlayEntry\s+key=\{round\.stageId\}/ },
  TeamEntryClient: { in: "src/app/(app)/entry/page.tsx", by: /<TeamEntryClient\s+key=\{activeStage\.id\}/ },
  // The actions reach these two from the page, as `saveHoles` and `saveCard`.
  MatchKeeper: { in: "src/components/MatchKeeper.tsx", by: /<TapCard key=\{`\$\{props\.match\.id\}:\$\{props\.sides\.ids\.join\(":"\)\}`\}/ },
  MatchStrokeKeeper: { in: "src/components/MatchStrokeKeeper.tsx", by: /<StrokeCard key=\{`\$\{props\.match\.id\}:\$\{props\.sides\.ids\.join\(":"\)\}:\$\{props\.holderId\}`\}/ },
};
const SAVES = /\b(saveScorecards?|saveTeamScorecards?|saveMatch(Holes|Scorecard)|applyMatchResult|savePlay\w+|keepMyMatch\w+|certify(Scorecard|PlayCard)|import(Team)?Scores|reportBracketResult|recordTieResult)\b/;

describe("every screen that keeps scores", () => {
  it.each(Object.entries(TIED))("%s is tied to its round or its match", (_name, tied) => {
    expect(readSource(tied.in)).toMatch(tied.by);
  });
  it("is on the list", () => {
    const saving = readdirSync(join(process.cwd(), "src/components"))
      .filter((f) => f.endsWith(".tsx"))
      .filter((f) => {
        const src = readSource(`src/components/${f}`);
        return /from "@\/app\/actions\/(tournament|play)"/.test(src) && SAVES.test(src);
      })
      .map((f) => f.replace(".tsx", ""));
    // CONTROL: the sweep finds the screens there are.
    expect(saving).toContain("StrokePlayEntry");
    expect(saving.filter((f) => !TIED[f])).toEqual([]);
  });
});

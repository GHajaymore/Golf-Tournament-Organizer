import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ScoringTile, stayedWords, type ScoringTileRound } from "@/components/rounds/ScoringTile";
import { eventAnswerNow as eventAnswerShown, isRoundException, roundsToMoveWith } from "@/lib/domain/round-scoring";

/**
 * THE SCORING TILE SAYS THE EVENT'S ANSWER, ONCE, AND NAMES THE ROUND THAT KEEPS IT DIFFERENTLY (R4c).
 *
 * The answer is `eventScoring`'s and an exception is `isRoundException`'s: the tile writes no comparison of its own. These
 * draw it from invented rounds and ask of the markup what the brief promises, with the drift after migration A050 (an event
 * that never said, over rounds that all agree) as its own case.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));
vi.mock("@/app/actions/tournament", () => ({ setEventScoreKeeping: async () => ({ ok: true, moved: 0 }) }));

const round = (id: string, label: string, scoreKeeping: string, hasResult = false): ScoringTileRound => ({ id, label, scoreKeeping, endCheck: "on", hasResult });
const draw = (rounds: ScoringTileRound[], over: { scoreEntryBy?: string; canChange?: boolean; scoreKeeping?: string } = {}) =>
  renderToStaticMarkup(
    <ScoringTile
      rounds={rounds}
      settings={{ scoreEntryBy: over.scoreEntryBy ?? "players" }}
      canChange={over.canChange ?? true}
      event={{ scoreKeeping: over.scoreKeeping ?? "group", shape: "single" }}
    />,
  );
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("the Scoring tile's event answer", () => {
  it("with one round apart it draws the event's answer once and 'This round only' once, for that round", () => {
    const html = draw([round("r1", "Round 1", "group"), round("r2", "Round 2", "organizer"), round("r3", "Round 3", "group")]);
    expect(count(html, "data-scoring-answer")).toBe(1);
    expect(html).toContain("One scorer per group");
    expect(count(html, "This round only")).toBe(1);
    expect(html).toContain("Round 2: This round only, Organizer only (paper cards)");
    expect(html).not.toContain("every round");
  });

  it("with every round following, it says the answer for every round and draws no 'This round only'", () => {
    const html = draw([round("r1", "Round 1", "each"), round("r2", "Round 2", "each")], { scoreKeeping: "each" });
    expect(html).toContain("Each player enters their own, every round");
    expect(count(html, "This round only")).toBe(0);
  });

  it("when players may not enter scores the committee keeps every card, and Change still offers the event's answer for new rounds", () => {
    const html = draw([round("r1", "Round 1", "group")], { scoreEntryBy: "staff" });
    expect(html).toContain("Organizer only (paper cards), every round");
    expect(html).toContain("New rounds start as: One scorer per group.");
    expect(html).toContain("data-scoring-change");
  });

  it("offers no Change to somebody who may not change it", () => {
    expect(draw([round("r1", "Round 1", "group")], { canChange: false })).not.toContain("data-scoring-change");
  });

  it("reads an unsaid answer over rounds that all agree as what they agree on, so none is called an exception", () => {
    const rounds = [round("r1", "Round 1", "each"), round("r2", "Round 2", "each")];
    expect(eventAnswerShown({ scoreKeeping: "", shape: "single" }, rounds)).toBe("each");
    const html = draw(rounds, { scoreKeeping: "" });
    expect(count(html, "This round only")).toBe(0);
    expect(html).toContain("Each player enters their own, every round");
  });

  it("an unsaid answer over rounds that differ falls to the shape's default, and the stored answer always wins", () => {
    expect(eventAnswerShown({ scoreKeeping: "", shape: "single" }, [round("r1", "R1", "each"), round("r2", "R2", "group")])).toBe("group");
    expect(eventAnswerShown({ scoreKeeping: "organizer", shape: "single" }, [round("r1", "R1", "each")])).toBe("organizer");
    expect(isRoundException({ scoreKeeping: "organizer", shape: "single" }, { scoreKeeping: "each", endCheck: "on" })).toBe(true);
  });

  it("an unsaid answer over alike rounds: the press moves those rounds, because it reads the same answer the tile said", () => {
    const rounds = [round("r1", "Round 1", "each"), round("r2", "Round 2", "each"), round("r3", "Round 3", "each")];
    const standing = { scoreKeeping: eventAnswerShown({ scoreKeeping: "", shape: "single" }, rounds), shape: "single" };
    const moves = roundsToMoveWith(standing, rounds.map((r) => ({ ...r, endCheck: "on", hasResult: false })));
    expect(moves).toEqual(["r1", "r2", "r3"]);
    // The control: read as the bare shape default ("group"), none would have moved, which is the untrue legend this closes.
    expect(roundsToMoveWith({ scoreKeeping: "", shape: "single" }, rounds.map((r) => ({ ...r, endCheck: "on", hasResult: false })))).toEqual([]);
  });

  it("says why a round stayed with the only two reasons the press has", () => {
    expect(stayedWords({ label: "Round 3", scoreKeeping: "group", hasResult: true })).toBe("Round 3 stays as it was (One scorer per group): it already has scores.");
    expect(stayedWords({ label: "Round 2", scoreKeeping: "each", hasResult: false })).toBe(
      "Round 2 stays as it was (Each player enters their own): players have already entered their own scores there.",
    );
  });
});

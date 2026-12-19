import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClearScores } from "@/components/ClearScores";
import { readScoresShown } from "@/lib/services/scores-shown";
import { act, pressable } from "./pressable";
import { readSource } from "./source";

/**
 * THE CLEAR SCORES PANEL SENDS THE SCORES IT WAS SHOWN OVER (19 Dec 2026). The club's half, on real rows:
 * `a-clear-of-scores-names-what-it-showed.audit.test.ts`.
 *
 * The real panel, pressed. A club that answers as the action does: a score it holds that the press did not name, and nothing goes.
 */
const club = vi.hoisted(() => ({ signal: true, holds: [] as string[], sent: [] as unknown[][], refreshed: 0 }));
const CHANGED = "Scores here have changed since this page was opened, so nothing was cleared. Look at them again before you clear them.";
vi.mock("@/app/actions/tournament", () => ({
  clearRoundScores: async (...sent: unknown[]) => {
    club.sent.push(sent);
    const shown = (sent[2] as string[] | undefined) ?? [];
    const unseen = club.holds.some((m) => !shown.includes(m));
    const cleared = unseen ? 0 : club.holds.length;
    if (!unseen) club.holds = [];
    if (!club.signal) throw new TypeError("Failed to fetch");
    return unseen ? { ok: false, cleared, error: CHANGED, changed: true } : { ok: true, cleared };
  },
  openCorrection: vi.fn(),
  endCorrection: vi.fn(),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: () => void (club.refreshed += 1) }),
}));

const [ANN, BEN, CAL] = ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb", "cccccccccccccccc"];
const Panel = ClearScores as unknown as ComponentType<Record<string, unknown>>;
let phone: Awaited<ReturnType<typeof pressable>>;

/** The page as the server draws it, over these scores. */
const drawn = (scoresShown: string[], more: Record<string, unknown> = {}) =>
  phone.show(<Panel stageId="round-1" roundLabel="Round 1" players={[{ id: "ann", name: "Zz Ann" }, { id: "ben", name: "Zz Ben" }]} scoresShown={scoresShown} {...more} />);
const press = async (name: RegExp) => {
  phone.press(phone.button(name));
  await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
};
const confirming = () => phone.text().includes("Yes — clear");

beforeEach(async () => {
  phone = await pressable(<i />);
  Object.assign(club, { signal: true, holds: [ANN, BEN], sent: [], refreshed: 0 });
  // Asked only after a press that failed: is the club there, and is this phone signed in.
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ signedIn: true, reaches: true })));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the panel names the scores it was shown over", () => {
  it("the whole round: the press carries the page's scores, and they go", async () => {
    drawn([ANN, BEN]);
    await press(/Clear the whole round/);
    await press(/Yes — clear every score in Round 1/);
    expect(club.sent).toEqual([["round-1", [], [ANN, BEN]]]);
    expect(phone.text()).toContain("Cleared 2 cards.");
  });

  it("one ticked player: the same scores go with the press", async () => {
    drawn([ANN, BEN]);
    phone.fire(phone.find("Zz Ann's box", (n) => n.nodeName === "INPUT" && n.parentNode!.textContent.includes("Zz Ann")), "onChange");
    await press(/Clear 1 selected/);
    await press(/Yes — clear 1 player/);
    expect(club.sent).toEqual([["round-1", ["ann"], [ANN, BEN]]]);
  });

  it("a score entered since: refused where the press was, and the question goes, so the next press is asked again", async () => {
    drawn([ANN, BEN]);
    await press(/Clear the whole round/);
    club.holds = [ANN, BEN, CAL];
    await press(/Yes — clear every score in Round 1/);
    expect(phone.text()).toContain(CHANGED);
    expect(confirming(), "the same question, over scores nobody has looked at").toBe(false);
    expect(club.holds).toEqual([ANN, BEN, CAL]);

    // The page is drawn again over what is stored now; looked at, and pressed again, it clears.
    drawn([ANN, BEN, CAL]);
    await press(/Clear the whole round/);
    expect(phone.text(), "an old refusal beside a new question").not.toContain(CHANGED);
    await press(/Yes — clear every score in Round 1/);
    expect(club.holds).toEqual([]);
  });

  it("the page redrawn under a standing question does not answer for it: what was shown when it was asked is sent", async () => {
    drawn([ANN, BEN]);
    await press(/Clear the whole round/);
    club.holds = [ANN, BEN, CAL];
    drawn([ANN, BEN, CAL]);
    await press(/Yes — clear every score in Round 1/);
    expect(club.sent.at(-1)).toEqual(["round-1", [], [ANN, BEN]]);
    expect(club.holds).toEqual([ANN, BEN, CAL]);
  });
});

describe("the answer to a clear is lost", () => {
  it("the panel stays, says it may have gone through, and takes the question away", async () => {
    drawn([ANN, BEN]);
    await press(/Clear the whole round/);
    club.signal = false;
    await press(/Yes — clear every score in Round 1/);
    expect(phone.text()).toContain("this may already have gone through");
    expect(phone.text()).toContain("Clear scores — Round 1");
    expect(confirming()).toBe(false);
  });

  it("it had landed, and a card was entered since: the second press, from the same page, takes nothing", async () => {
    drawn([ANN, BEN]);
    await press(/Clear the whole round/);
    club.signal = false;
    await press(/Yes — clear every score in Round 1/);
    expect(club.holds, "the clear landed").toEqual([]);
    club.signal = true;
    club.holds = [CAL];
    await press(/Clear the whole round/);
    await press(/Yes — clear every score in Round 1/);
    expect(club.holds).toEqual([CAL]);
    expect(phone.text()).toContain(CHANGED);
  });
});

describe("what the page hands over, and what the door takes", () => {
  it("Score entry reads the marks before it reads the scores, and hands them to both Clear scores", () => {
    const page = readSource("src", "app", "(app)", "entry", "page.tsx");
    const marks = page.indexOf("scoresShownByRound(session.eventId)");
    const scores = page.indexOf("loadEventState(session.eventId)");
    expect(marks, "the page reads no marks").toBeGreaterThan(0);
    expect(scores).toBeGreaterThan(0);
    expect(marks, "a score saved between the two reads would be marked and never drawn").toBeLessThan(scores);
    expect(page).toMatch(/<EntryModes[^]*?scoresShown=\{scoresShown\}/);
    expect(page).toMatch(/<TeamClearScores[^]*?scoresShown=\{scoresShown\[activeStage\.id\] \?\? \[\]\}/);
    // A round's own marks, never the first round's.
    expect(readSource("src", "components", "EntryModes.tsx")).toMatch(/<ClearScores[^]*?scoresShown=\{scoresShown\[round\.stageId\] \?\? \[\]\}/);
  });

  it("the door takes a list of marks, an empty one too, and nothing else", () => {
    expect(readScoresShown([])).toEqual(new Set());
    expect(readScoresShown([ANN, BEN, ANN])).toEqual(new Set([ANN, BEN]));
    for (const raw of [undefined, null, "", ANN, 7, {}, { length: 1, 0: ANN }, [null], [7], [""], ["zz"], [ANN.toUpperCase()], [`${ANN}a`], [ANN, [BEN]], new Array(20_001).fill(ANN)]) {
      expect(readScoresShown(raw), JSON.stringify(raw)?.slice(0, 40)).toBeNull();
    }
  });
});

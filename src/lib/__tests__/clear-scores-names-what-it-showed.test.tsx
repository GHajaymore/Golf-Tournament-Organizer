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
const club = vi.hoisted(() => ({ signal: true, holds: [] as string[], sent: [] as unknown[][], refreshed: 0, refusal: "" }));
const CHANGED = "Some scores here were saved or changed after this page was opened, so nothing was cleared. Open this page again, look at the scores, then clear them.";
vi.mock("@/app/actions/tournament", () => ({
  clearRoundScores: async (...sent: unknown[]) => {
    club.sent.push(sent);
    if (club.refusal) return { ok: false, cleared: 0, error: club.refusal };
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
  phone.show(<Panel stageId="round-1" roundLabel="Round 1" players={[{ id: "ann", name: "Zz Ann" }, { id: "ben", name: "Zz Ben" }]} scoresShown={scoresShown} inSides={false} resultsUnder={[]} {...more} />);
const press = async (name: RegExp) => {
  phone.press(phone.button(name));
  await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
};
const confirming = () => phone.text().includes("Yes — clear");
const againOffered = () => phone.box.all().some((b) => b.nodeName === "BUTTON" && /Open this page again/.test(b.textContent));

beforeEach(async () => {
  phone = await pressable(<i />);
  Object.assign(club, { signal: true, holds: [ANN, BEN], sent: [], refreshed: 0, refusal: "" });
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

    // The way on is offered beside it, and goes with it. The screens that hold the cards: `clear-scores-takes-only-what-is-drawn.test.tsx`.
    expect(againOffered()).toBe(true);
    await press(/Clear the whole round/);
    expect(phone.text(), "an old refusal beside a new question").not.toContain(CHANGED);
    expect(againOffered()).toBe(false);
  });

  it("refused for another reason, or cleared: the page is not out of date, and nobody is sent round again", async () => {
    drawn([ANN, BEN]);
    club.refusal = "Round 1 is marked finished. Unmark it on Rounds first, then clear it.";
    await press(/Clear the whole round/);
    await press(/Yes — clear every score in Round 1/);
    expect(phone.text()).toContain("is marked finished");
    expect(againOffered()).toBe(false);
    club.refusal = "";
    await press(/Yes — clear every score in Round 1/);
    expect(phone.text()).toContain("Cleared 2 cards.");
    expect(againOffered()).toBe(false);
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

describe("the confirm says what this screen does not draw", () => {
  const tick = (who: string) => phone.fire(phone.find(`${who}'s box`, (n) => n.nodeName === "INPUT" && n.parentNode!.textContent.includes(who)), "onChange");
  // Two matches: Ann's holds a result entered before the scores now on it, and so does one that neither of these two plays.
  const resultsUnder = [["ann", "zz-another"], ["zz-another", "zz-a-third"]];

  it("a result entered before the scores now on its match: the whole round's, and the ticked players' own", async () => {
    drawn([ANN, BEN], { resultsUnder });
    await press(/Clear the whole round/);
    expect(phone.text()).toContain("This also removes 2 results entered before the scores now on their matches.");
    await press(/^Cancel$/);
    tick("Zz Ann");
    await press(/Clear 1 selected/);
    expect(phone.text()).toContain("This also removes 1 result entered before the scores now on its match.");
    await press(/^Cancel$/);
    tick("Zz Ann");
    tick("Zz Ben");
    await press(/Clear 1 selected/);
    expect(confirming(), "CONTROL: the question is asked").toBe(true);
    expect(phone.text(), "Ben's match holds none").not.toContain("This also removes");
  });

  it("players' own cards in a round in sides: said for the whole round, and not on a round of individuals", async () => {
    drawn([ANN, BEN], { inSides: true, playerCards: 2 });
    await press(/Clear the whole round/);
    expect(phone.text()).toContain("This clears 2 player cards, which this screen does not show.");
    await press(/^Cancel$/);
    drawn([ANN, BEN], { inSides: false, playerCards: 2 });
    await press(/Clear the whole round/);
    expect(confirming(), "CONTROL: the question is asked").toBe(true);
    expect(phone.text()).not.toContain("which this screen does not show");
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
  const page = readSource("src", "app", "(app)", "entry", "page.tsx");

  it("Score entry marks the rows its state was read with, before it reads a card of its own, and hands the marks to both Clear scores", () => {
    const marks = page.indexOf("await scoresShownByRound(session.eventId");
    expect(marks, "the page reads no marks").toBeGreaterThan(0);
    // The matches it draws, and the rounds it marks: on real rows in `clear-scores-marks-the-matches-it-draws.audit.test.ts`.
    expect(page.slice(marks, marks + 250)).toContain("matches: state.matches }");
    // And the cards of that same reading, made before the marks: never a list the page read for them.
    expect(page.slice(marks, page.indexOf("\n", marks))).toContain("matches: state.matches }, state.scoreRows ?? { cards: [], sideCards: [], matchCards: [] })");
    const read = page.indexOf("const state = await loadEventState(");
    expect(read, "the page reads no state").toBeGreaterThan(0);
    expect(read, "the marks are made before the rows they are of").toBeLessThan(marks);
    // The players' own cards it draws are the ones the state was read with, and it reads none of its own; one it did would come after.
    expect(page, "CONTROL: the page draws a round's own cards from somewhere else").toMatch(/const cardsOf = \(stageId: string\) => \(state\.scoreRows\?\.cards \?\? \[\]\)\.filter\(/);
    expect(page.split("cardsOf(").length - 1, "CONTROL: nothing on the page draws them").toBeGreaterThan(0);
    const itsOwn = page.indexOf("prisma.scorecard.");
    expect(itsOwn === -1 || itsOwn > marks, "a score saved between the two reads would be marked and never drawn").toBe(true);
    for (const cards of ["prisma.teamScorecard.", "prisma.matchScorecard.", "prisma.leaguePlayoffHole."]) {
      expect(page.indexOf(cards), `CONTROL: the page reads ${cards}`).toBeGreaterThan(0);
      expect(page.indexOf(cards), "a score saved between the two reads would be marked and never drawn").toBeGreaterThan(marks);
    }
    // The list of rounds is handed the rounds it draws the cards of, and no round in sides (`listOffersClearScores`).
    expect(page).toMatch(/<EntryModes[^]*?scoresShown=\{Object\.fromEntries\(rrStages\.filter\(\(s\) => listOffersClearScores\(\{ sides: needsTeams\(s\.format\), knockout: isKnockoutRound\(s\.type\) \}\)\)/);
    expect(page).toMatch(/<TeamClearScores[^]*?\{\.\.\.field\}[^]*?scoresShown=\{scoresShown\[stage\.id\] \?\? \[\]\}/);
    expect(page).toMatch(/<TeamClearScores[^]*?scoresShown=\{scoresShown\[activeStage\.id\] \?\? \[\]\}/);
    // A round's own marks, never the first round's.
    expect(readSource("src", "components", "EntryModes.tsx")).toMatch(/<ClearScores[^]*?scoresShown=\{opened\[round\.stageId\] \?\? \[\]\}/);
  });

  it("a team round's Clear scores and its cards open together: one key for the two", () => {
    expect(page).toMatch(/<Fragment key=\{`\$\{activeStage\.id\} \$\{clears\}`\}>\s*\{clears && \(\s*<TeamClearScores(?:(?!<\/Fragment>)[^])*\{owed && !owed\.scored \? null : teamEntry\}\s*<\/Fragment>/);
  });

  it("the door takes a list of marks, an empty one too, and nothing else", () => {
    expect(readScoresShown([])).toEqual(new Set());
    expect(readScoresShown([ANN, BEN, ANN])).toEqual(new Set([ANN, BEN]));
    // The biggest rounds: a card for everybody in a field of 1,000.
    const many = Array.from({ length: 1_000 }, (_, i) => i.toString(16).padStart(16, "0"));
    expect(readScoresShown(many)).toEqual(new Set(many));
    for (const raw of [undefined, null, "", ANN, 7, {}, { length: 1, 0: ANN }, [null], [7], [""], ["zz"], [ANN.toUpperCase()], [`${ANN}a`], [ANN, [BEN]], new Array(20_001).fill(ANN)]) {
      expect(readScoresShown(raw), JSON.stringify(raw)?.slice(0, 40)).toBeNull();
    }
  });
});

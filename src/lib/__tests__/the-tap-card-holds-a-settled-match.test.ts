import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import type { HoleResult } from "@/lib/domain";
import { KEPT_MATCH_SETTLED_REFUSAL, keptMatchSaveRefusal, pressedOnSettled } from "@/lib/domain/kept-match-save";
import { RECOVERED_MATCH_SETTLED } from "@/lib/domain/pending-card";
import { syncStatus } from "@/lib/domain/pending-card";

/**
 * THE TAP CARD SENDS NOTHING BY ITSELF OVER A MATCH THE CLUB HAS SETTLED (QA gate on #1554, 8 Dec 2026, TOP).
 *
 * Two halves. The rule (`keptMatchSaveRefusal`): a tap-card save is refused over a settled match unless it was pressed
 * on a settled card, and it asks `matchIsSettledAtClub` rather than keeping a list of its own. And the wiring: every
 * door and every card says how a save was pressed, and the card holds a kept copy over a match drawn settled. Against
 * real rows: `a-tap-card-resends-nothing-over-a-settled-match.audit.test.ts`; in a browser:
 * `e2e/match-card-resend-over-settled.spec.ts`.
 */

const N = 18;
const blank = (): HoleResult[] => new Array<HoleResult>(N).fill(null);
const card = (...first: HoleResult[]): HoleResult[] => first.concat(blank()).slice(0, N);
const club = (status: string, forfeitedBy: string, holes: HoleResult[]) => ({ status, forfeitedBy, holes, holeCount: N });

describe("keptMatchSaveRefusal", () => {
  it("CONTROL: a match still being played takes the phone's resend", () => {
    expect(keptMatchSaveRefusal(club("pending", "", blank()), undefined)).toBeNull();
    expect(keptMatchSaveRefusal(club("pending", "", card("A", "B")), { pressedOnSettled: false })).toBeNull();
  });

  it.each([
    ["confirmed", club("confirmed", "", card("A", "B"))],
    ["auto-confirmed", club("auto-confirmed", "", card("A", "B"))],
    ["disputed", club("disputed", "", card("A", "B"))],
    ["conceded", club("pending", "p-b", card("A"))],
    // Ten up with eight to play (Rule 3.2a(3)): decided, with holes nobody plays.
    ["finished by a closeout", club("pending", "", card(..."AAAAAAAAAA".split("") as HoleResult[]))],
    ["a status this rule was never told about", club("", "", card("A"))],
  ])("refuses a resend that was not pressed on a settled card: %s", (_why, settledClub) => {
    expect(keptMatchSaveRefusal(settledClub, undefined)).toBe(KEPT_MATCH_SETTLED_REFUSAL);
    expect(keptMatchSaveRefusal(settledClub, { pressedOnSettled: false })).toBe(KEPT_MATCH_SETTLED_REFUSAL);
    // Pressed on a settled card: what a press always could do, the rule adds nothing.
    expect(keptMatchSaveRefusal(settledClub, { pressedOnSettled: true })).toBeNull();
  });

  it("a match one up with one to play is not finished: a hole short of a decision stays open", () => {
    const oneUp = card(...("A".repeat(9) + "B".repeat(8)).split("") as HoleResult[]);
    expect(keptMatchSaveRefusal(club("pending", "", oneUp), undefined)).toBeNull();
  });

  it("reads only a strict true as pressed on a settled card", () => {
    for (const how of [undefined, null, "true", 1, [], {}, { pressedOnSettled: "true" }, { pressedOnSettled: 1 }, { pressedOnSettled: null }]) {
      expect(pressedOnSettled(how), JSON.stringify(how)).toBe(false);
    }
    expect(pressedOnSettled({ pressedOnSettled: true })).toBe(true);
  });

  it("is said on the card as a refusal in its own words, apart from the held copy's note", () => {
    const line = syncStatus({ queued: true, sending: false, online: true, waitingMs: 0, refused: true, held: false, holding: false, refusal: KEPT_MATCH_SETTLED_REFUSAL }).label;
    expect(line).toContain(KEPT_MATCH_SETTLED_REFUSAL);
    expect(line).toMatch(/^Not sent: /);
    expect(KEPT_MATCH_SETTLED_REFUSAL).not.toBe(RECOVERED_MATCH_SETTLED);
  });
});

describe("one rule: matchIsSettledAtClub is asked, never copied", () => {
  it("kept-match-save asks matchIsSettledAtClub and lists no status of its own", () => {
    const src = readSource("src/lib/domain/kept-match-save.ts");
    expect(src).toMatch(/matchIsSettledAtClub\(club\.status, club\.forfeitedBy, club\.holes, club\.holeCount\)/);
    expect(src, "a second list of settled statuses").not.toMatch(/"disputed"|"confirmed"|"auto-confirmed"/);
  });

  it("the card's drawn state is the same rule, on the effective status", () => {
    const src = readSource("src/lib/services/match-card.ts");
    expect(src).toMatch(/settledAtClub: matchIsSettledAtClub\(\s*effectiveScoreStatus\(match, allowsAutoConfirm\(settingsOf\(event\)\)\)/);
  });
});

describe("the wiring: each door asks the rule, and the card says how a save was pressed", () => {
  const body = (file: string, fn: string) => {
    const src = readSource(file);
    const start = src.indexOf(`export async function ${fn}`);
    expect(start, `${fn} in ${file}`).toBeGreaterThan(-1);
    const rest = src.slice(start + 1);
    const end = rest.indexOf("\nexport ");
    return end === -1 ? rest : rest.slice(0, end);
  };

  it("saveMatchHoles refuses an unanchored save over a settled match, on the effective status, and writes only over an open one", () => {
    const b = body("src/app/actions/tournament.ts", "saveMatchHoles");
    expect(b).toMatch(/keptMatchSaveRefusal\(\s*\{ status: effectiveScoreStatus\(owner, allowsAutoConfirm\(settings\)\)/);
    expect(b).toMatch(/if \(settled\) \{/);
    expect(b).toMatch(/throw new Error\(settled\)/);
    // The write is conditional on what was judged, so a dispute landing after the read is not undone either.
    expect(b).toMatch(/\{ scoreStatus: "pending", forfeitedBy: "" \}/);
  });

  it("keepMyMatchHoles passes the press through, read at the boundary", () => {
    expect(body("src/app/actions/tournament.ts", "keepMyMatchHoles")).toMatch(/saveMatchHoles\(String\(matchId\), holes, undefined, \{ pressedOnSettled: pressedOnSettled\(how\) \}\)/);
  });

  it("savePlayMatchHoles asks the same rule and writes only over what it judged", () => {
    const b = body("src/app/actions/play.ts", "savePlayMatchHoles");
    expect(b).toMatch(/keptMatchSaveRefusal\(/);
    expect(b).toMatch(/effectiveScoreStatus\(match, allowsAutoConfirm\(settings\)\)/);
    expect(b).toMatch(/updateMany\(\{\s*where: \{ id: matchId, \.\.\.\(knowingly \? \{\} : \{ scoreStatus: "pending", forfeitedBy: "" \}\) \}/);
  });

  it("MatchKeeper holds a kept copy over a match drawn settled, says so, and sends every save with how it was pressed", () => {
    const src = readSource("src/components/MatchKeeper.tsx");
    expect(src).toMatch(/recoveredMatchCard\(recovered, drawn, holeCount, settledAtClub\)/);
    expect(src).toMatch(/settledAtClub \? RECOVERED_MATCH_SETTLED : RECOVERED_MATCH_SUPERSEDED/);
    expect(src).toMatch(/props\.saveHoles\(m\.id, value as Array<"A" \| "B" \| "H" \| null>, \{ pressedOnSettled: pressedOnSettled\.current \}\)/);
    // A tap says whether its card was settled; a copy taken back up from the phone was pressed by nobody.
    expect(src).toMatch(/pressedOnSettled\.current = settledAtClub \|\| matchIsOverAfter\(holes, holeCount\)/);
    expect(src).toMatch(/pressedOnSettled\.current = false;\s*push\(recovered\)/);
  });

  it("the round code's card passes the press to its door", () => {
    expect(readSource("src/components/PlayClient.tsx")).toMatch(/savePlayMatchHoles\(matchId, holes, \{ \.\.\.keeperOpts\(\), pressedOnSettled: how\.pressedOnSettled === true \}\)/);
  });
});

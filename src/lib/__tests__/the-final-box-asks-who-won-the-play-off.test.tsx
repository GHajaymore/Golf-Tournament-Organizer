import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { FirstPlace } from "@/lib/domain/first-place";
import { readSource } from "./source";

vi.mock("@/app/actions/first-place", () => ({ settleFirstPlace: vi.fn() }));
vi.mock("@/app/actions/tournament", () => ({ setEventStatus: async () => ({ ok: true }), publishToPlayers: async () => ({ ok: true }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const { FirstPlaceSettle } = await import("@/components/FirstPlaceSettle");
const { LifecycleBar } = await import("@/components/LifecycleBar");
const { statusCardOf } = await import("@/lib/domain/tournament-status");
const { facts, round, launched, MOVING_JOB } = await import("@/lib/domain/__tests__/tournament-facts-fixtures");

/**
 * THE QUESTION IN THE MAKE RESULTS FINAL BOX (ruling 1, 14 Dec 2026), as it is drawn: one line for each first place
 * somebody was level for, ONE quiet press whatever the number of flights, and nothing at all where nobody was level.
 * The presses themselves are `e2e/a-play-off-for-first.spec.ts`.
 */
const who = (name: string) => ({ id: name, name });
const place = (over: Partial<FirstPlace> = {}): FirstPlace => ({
  groupId: "", label: "", level: [who("Kit Rowan"), who("Sam Oake")], leaders: [who("Kit Rowan")], score: "140 gross", roundIds: ["s1"], playoff: null, stale: false, ...over,
});
const FLIGHT = place({ groupId: "C", label: "Flight C", level: [who("Ann Poe"), who("Bea Lyle")], leaders: [who("Ann Poe")], score: "71 net" });
const SETTLED = place({ playoff: { winner: who("Sam Oake"), endedAt: "2nd extra hole" } });
const box = (places: FirstPlace[], canSettle = true, asking = false) =>
  renderToStaticMarkup(<FirstPlaceSettle places={places} canSettle={canSettle} asking={asking} onAsking={() => {}} />).replace(/<!-- -->/g, "");
const presses = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1]);

describe("the box before anything is said", () => {
  it("a line for the tournament and one for the flight, and one press for both", () => {
    const html = box([place(), FLIGHT]);
    expect(html).toContain("First place: Kit Rowan, on countback.");
    expect(html).toContain("Flight C: Ann Poe, on countback.");
    expect(presses(html)).toEqual(["Settled by a play-off?"]);
  });
  it("an assistant reads the lines and has no press", () => {
    const html = box([place()], false);
    expect(html).toContain("First place: Kit Rowan, on countback.");
    expect(presses(html)).toEqual([]);
  });
  it("a play-off about other players than are level now says to say it again", () => {
    expect(box([place({ stale: true })])).toContain("The scores changed. Say again who won the play-off.");
    expect(box([place()])).not.toContain("The scores changed");
  });
});

describe("the question", () => {
  it("offers the level players with their score, nothing chosen, and where it ended", () => {
    const html = box([place()], true, true);
    expect(html).toContain("Who won the play-off?");
    expect([...html.matchAll(/<label[^>]*><input[^>]*type="radio"[^>]*\/><span[^>]*>([^<]*)<\/span>/g)].map((m) => m[1])).toEqual(["Kit Rowan, 140 gross", "Sam Oake, 140 gross"]);
    expect(html).not.toMatch(/\bchecked\b/);
    expect(html).toContain("Where it ended (optional)");
    expect(presses(html)).toEqual(["Save", "Cancel"]);
  });
  it("Change holds what was said, and offers the countback back", () => {
    expect(presses(box([SETTLED]))).toEqual(["Change"]);
    expect(box([SETTLED])).toContain("First place: Sam Oake, who won the play-off.");
    const html = box([SETTLED], true, true);
    expect(html).toContain("Use countback");
    expect(html.match(/\bchecked\b/g)).toHaveLength(1);
    expect(html).toContain('value="2nd extra hole"');
  });
  it("of a final that was halved, Change offers sharing it again: there is no countback to go back to", () => {
    const html = box([{ ...SETTLED, ofAFinal: true }], true, true);
    expect(html).toContain("They share first place");
    expect(html).not.toContain("Use countback");
  });
});

describe("the card that holds the box", () => {
  const summary = { name: "zz Cup", dates: "May", course: "zz Links", format: "Stroke Play", overall: "Stroke play", players: 4, flights: 0, rounds: 1 };
  const played = launched(facts({ rounds: [round({ id: "r1", position: 0, hasResult: true })] }));
  const card = (isAdmin: boolean, firstPlaces?: FirstPlace[]) =>
    renderToStaticMarkup(<LifecycleBar launchHere status={statusCardOf(played)} job={MOVING_JOB} isAdmin={isAdmin} summary={summary} firstPlaces={firstPlaces} />);
  it("an assistant, who never opens the box, reads the line on the card; the organizer's is in the box", () => {
    expect(card(false, [place()])).toContain("First place: Kit Rowan, on countback.");
    expect(card(true, [place()])).not.toContain("data-first-place");
    expect(card(false)).not.toContain("data-first-place");
  });
  it("every box that can make the results final asks it, and puts its own presses away while it does", () => {
    // The boxes are `FinalConfirm`'s since K7 piece H3 (27 Dec 2026); the card hands them the question and holds what was answered.
    const boxes = readSource("src/components/launch/FinalConfirm.tsx");
    // Today's three boxes: the unplayed rounds (on a plan that keeps the event), the free plan's terms, the confirmation.
    expect(boxes.match(/\{!deletesOnComplete && firstPlace\}/g), "the unplayed rounds' box, as it is today and in a look").toHaveLength(2);
    expect(boxes.match(/^[ \t]*\{firstPlace\}[ \t\r]*$/gm), "the free plan's box").toHaveLength(1);
    expect(boxes.match(/\{confirmingStatus === "completed" && firstPlace\}/g), "the confirmation").toHaveLength(1);
    // And the same three in a look handed in: Reopen's box asks nothing.
    expect(boxes.match(/kind="(?:delete|final)"[^\n]*firstPlace=\{firstPlace\}/g)).toHaveLength(2);
    expect(boxes).toMatch(/kind="reopen"[^\n]*firstPlace=\{null\}/);
    expect(boxes.match(/\{!askingFirst && <div className="dialog-actions">/g)).toHaveLength(3);
    expect(boxes.match(/<div className="dialog-actions">/g)).toHaveLength(3);
    // The boxes are drawn by the one path every status move takes (`useStatusMoves`, K7 piece H4), which the card asks.
    const src = readSource("src/components/launch/useStatusMoves.tsx");
    expect(src, "the card hands its one question to the boxes").toMatch(/<FinalConfirm[\s\S]*?askingFirst=\{askingFirst\}[\s\S]*?firstPlace=\{firstPlace\}/);
    expect(src.match(/<FinalConfirm\b/g), "the boxes are drawn once").toHaveLength(1);
    expect(src, "the card draws no box of its own").not.toContain("dialog-actions");
    expect(src, "a save whose answer was lost is remembered while the box is shut").toContain("kept={firstPlaceFacts}");
    const page = readSource("src/app/(app)/dashboard/page.tsx");
    expect(page).toMatch(/firstPlaces: step === "play-over" \? await firstPlacesOf\(state\) : \[\],/);
    expect(page).toContain("firstPlaces={closing.firstPlaces}");
    expect(readSource("src/components/LifecycleBar.tsx"), "the card draws no box of its own").not.toContain("dialog-actions");
  });
});

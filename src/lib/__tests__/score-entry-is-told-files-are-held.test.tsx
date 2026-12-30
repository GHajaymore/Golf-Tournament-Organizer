import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * SCORE ENTRY IS TOLD WHETHER SCORE FILES ARE HELD (29 Dec 2026, `held-for-later`): the page asks and hands down `filesHeld`, because this
 * screen is the browser's and cannot ask. Held, there is no Import scores and everything else is where it was; not held, it is offered to
 * staff as before, and to nobody it was not offered to.
 *
 * League settings have the same rows on the section that asks for them (`score-entry-and-league-settings-while-held.audit.test.ts`).
 */
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));
const { EntryModes } = await import("@/components/EntryModes");

const round = {
  stageId: "r1", label: "Round 1", format: "Stroke Play", drawsPairings: false, netMode: false, scoreInput: "", scoringBasis: "gross",
  courseId: "c", teeId: "", teesDoor: null, venue: { name: "Zz Links", courseId: "c", hasCard: true }, card: { pars: [], yards: [], strokeIndex: [] }, matches: [],
  stroke: { holes: 18, stageId: "r1", cardsByPlayer: {}, cardStatus: {}, teeGroups: [], shotsByPlayer: {} },
};
type Told = ComponentProps<typeof EntryModes>;
const drawn = (over: Partial<Told> & Pick<Told, "filesHeld">) =>
  renderToStaticMarkup(
    <EntryModes rounds={[round] as never} activeIndex={0} players={[{ id: "p1", name: "Zz Ann", handicap: 8 }] as never} isStaff defaultMode="stroke" playedAtOnlyOpen={false} scoresShown={{}} {...over} />,
  );

describe("Import scores on Score entry", () => {
  it("held: not drawn, and Whole field and the card are", () => {
    const html = drawn({ filesHeld: true });
    expect(html, "CONTROL: the screen is drawn").toContain("Whole field");
    expect(html).toContain("Zz Ann");
    expect(html).not.toContain("Import scores");
  });

  it("not held: drawn for staff", () => {
    expect(drawn({ filesHeld: false })).toContain("Import scores");
  });

  it.each([["a player", { isStaff: false }], ["a casual round", { casual: true }], ["a completed tournament", { completedBecause: "Zz completed" }]])("not held, on %s: not drawn, as before", (_, over) => {
    expect(drawn({ filesHeld: false, ...over })).not.toContain("Import scores");
  });
});

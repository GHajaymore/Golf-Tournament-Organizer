import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/** The advice beside the Disqualify press and on the Bracket (G1 addendum): the words, and ONE button for the round as it is. */
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/actions/tournament", () => ({ setRoundClosed: async () => ({ ok: true }) }));
const { DisqualifiedInDrawAdvice } = await import("@/components/DisqualifiedInDrawAdvice");

const row = (round: { open: boolean } | null) => ({ playerId: "p", said: "zz-Cal is still in the draw.", round: round && { stageId: "s", name: "Round 1", ...round } });
/** The words between the tags: what follows each tag's end, nothing taken out of the middle. */
const words = (html: string) => html.split("<").map((part) => part.slice(part.indexOf(">") + 1)).join("").trim();
const buttons = (html: string) => html.split("<button").slice(1).map((b) => words(`<button${b.slice(0, b.indexOf("</button>"))}`));

describe("a disqualified player still in the draw", () => {
  it.each([
    ["the round is closed", { open: false }, ["Reopen Round 1"]],
    ["the round is open already", { open: true }, ["Close Round 1"]],
    ["a tie has a result: nothing is to be pressed", null, []],
  ] as const)("%s", (_, round, offered) => {
    const html = renderToStaticMarkup(<DisqualifiedInDrawAdvice rows={[row(round)]} card />);
    expect(html).toContain("zz-Cal is still in the draw.");
    expect(buttons(html)).toEqual(offered);
  });
  it("two of them: each is named, and the round is re-opened once", () => {
    expect(buttons(renderToStaticMarkup(<DisqualifiedInDrawAdvice rows={[row({ open: false }), { ...row({ open: false }), playerId: "q" }]} />))).toEqual(["Reopen Round 1"]);
  });
  it("nobody, and nothing is drawn", () => {
    expect(renderToStaticMarkup(<DisqualifiedInDrawAdvice rows={[]} card />)).toBe("");
  });
});

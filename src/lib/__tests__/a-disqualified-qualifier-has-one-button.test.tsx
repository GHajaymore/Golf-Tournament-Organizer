import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { act, pressable } from "./pressable";

/** The advice beside the Disqualify press and on the Bracket (G1 addendum): the words, and ONE button for the round as it is. */
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
/** What the press on the round answers; the tests that press it set it. */
const answers = vi.hoisted(() => ({ said: undefined as string | undefined }));
vi.mock("@/app/actions/tournament", () => ({ setRoundClosed: async () => ({ ok: true, said: answers.said }) }));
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
  // Until it is closed again no knockout result can be recorded (24 Dec 2026), and this is a button that opens it.
  it.each([
    ["nothing holds the draw", "While Round 1 is open, no knockout result can be recorded. Close it again when the card is right."],
    ["the draw is held, so there is nothing to say", undefined],
  ])("the round is opened, %s: what the press said is read out beside it", async (_, said) => {
    answers.said = said;
    const screen = await pressable(<DisqualifiedInDrawAdvice rows={[row({ open: false })]} card />);
    try {
      screen.press(screen.button(/Reopen Round 1/));
      for (let i = 0; i < 3; i += 1) await act(async () => {});
      const statuses = screen.box.all().filter((n) => n.getAttribute("role") === "status").map((n) => n.textContent);
      expect(statuses).toEqual(["zz-Cal is still in the draw.", ...(said ? [said] : [])]);
      expect(screen.text()).toContain("Close Round 1");
    } finally {
      screen.close();
    }
  });
  it("nobody, and nothing is drawn", () => {
    expect(renderToStaticMarkup(<DisqualifiedInDrawAdvice rows={[]} card />)).toBe("");
  });
});

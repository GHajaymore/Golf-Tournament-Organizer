import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { typedKey } from "@/lib/domain/kept-typing";
import { act, pressable } from "./pressable";

/**
 * n13, SCORE ENTRY'S KEPT TYPING, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 23 Dec 2026). Final design
 * `design-redraw-race-final-2026-12-22.md`, amended 23 Dec: section 4.2 and row 54 (4.2-a, a DESIGN CHANGE).
 *
 * The secretary typed hole 1 won by Ann and hole 2 halved for the final as Ann v Bea at Score entry, and did not save.
 * The final was drawn again as Cat v Ann. She reloads. The typing is kept on this computer under the MATCH's id
 * (`<match>:A`, `<match>:B`, `<match>:holes`), so the same ids now belong to Cat v Ann. By 4.2 and 4.2-a:
 *   - it is NOT put back on Cat v Ann's card, and it is SAID, with each hole and who won it (or each stroke);
 *   - the copy is forgotten on the press **Got it**, never when the words are first shown: it is the only place those
 *     figures are, and a secretary who reloads before reading must see them again;
 *   - until Got it, that match's card takes no typing: one keystroke for the new pair would write over the old copy;
 *   - Got it forgets all three ids of that match, and the card opens.
 * RED on main: the copy is put back on Cat v Ann's card as the page's own. Row 54's planted fault: forget on first show.
 *
 * The match's new field (`drawnAgain`) and the copy's new fields (`seen`, `names`) go in through the fixture only.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  redirect: vi.fn(),
  notFound: vi.fn(),
  // A press that reads its answer in words rethrows Next's own signals through this (bare-nav, 19 Dec).
  unstable_rethrow: () => {},
}));
/** `has` as well as `get`: vitest asks whether a name is there before it hands it over. */
function actionModule() {
  return new Proxy({}, { has: (_t, key) => typeof key === "string" && key !== "then", get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined) }) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/courses", actionModule);
/** A plain link: Next's own asks the browser for things this stand-in page has not got. */
vi.mock("@/components/RoomLink", () => ({ default: (p: { children?: ReactNode }) => createElement("a", null, p.children) }));

const { ScoreEntryClient } = await import("@/components/ScoreEntryClient");

const blank18 = () => new Array(18).fill(null);
/** The final as the page draws it NOW: Cat v Ann (Cat side A). */
const match = {
  id: "zz-m1", aId: "zz-cat", bId: "zz-ann", aName: "zz-Cat", bName: "zz-Ann", aHandicap: 0, bHandicap: 0,
  groupName: "Final", round: 1, label: "Final", holes: blank18(), status: "pending", aStrokes: blank18(), bStrokes: blank18(),
  drawnAgain: true,
};
const IDS = ["zz-m1:A", "zz-m1:B", "zz-m1:holes"].map((id) => typedKey("match", id));
const HOLES_KEY = typedKey("match", "zz-m1:holes");
const A_KEY = typedKey("match", "zz-m1:A");
const OLD_PAIR = { seen: ["zz-ann", "zz-bea"], names: ["zz-Ann", "zz-Bea"] };
const HOLES_COPY = JSON.stringify({ cells: ["A", "H", ...new Array(16).fill(null)], read: blank18(), ...OLD_PAIR });
const STROKES_COPY = JSON.stringify({ cells: [5, 4, ...new Array(16).fill(null)], read: blank18(), ...OLD_PAIR });
/** 4.2-a (Fable, 23 Dec), word for word. */
const NOT_PUT_BACK = "Typing kept on this computer for zz-Ann v zz-Bea was not put back: the final was drawn again and is now zz-Cat v zz-Ann. It held hole 1 won by zz-Ann, hole 2 halved. Nothing was saved.";
const NOT_PUT_BACK_STROKES = "Typing kept on this computer for zz-Ann v zz-Bea was not put back: the final was drawn again and is now zz-Cat v zz-Ann. It held zz-Ann's scores, hole 1: 5, hole 2: 4. Nothing was saved.";

let desk: Awaited<ReturnType<typeof pressable>> | null = null;
const page = (scoreInput = "hole-results") =>
  createElement(ScoreEntryClient as unknown as (p: Record<string, unknown>) => ReturnType<typeof ScoreEntryClient>, {
    matches: [match], format: "Match Play", isStaff: true, pars: new Array(18).fill(4), strokeIndex: Array.from({ length: 18 }, (_, i) => i + 1), scoreInput,
  });
async function reload(copies: Record<string, string>, scoreInput?: string) {
  desk = await pressable(createElement("i"));
  // Score entry asks how wide the page is as it opens: the desk's width.
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  for (const [k, v] of Object.entries(copies)) desk.kept.set(k, v);
  desk.show(page(scoreInput));
  await act(async () => {});
}
/**
 * One keystroke for the new pair: hole 1's half on the card (the desk's card writes it "½" and names it "Hole 1 halved"),
 * if the card lets it be pressed. Answers whether it was: a press that found nothing to press proves nothing.
 */
function typeOnce(): boolean {
  const first = desk!.box.all().find((x) => x.nodeName === "BUTTON" && x.getAttribute("aria-label") === "Hole 1 halved");
  if (!first || first.props.disabled || !first.props.onClick) return false;
  act(() => (first.props.onClick as (e: unknown) => void)({ currentTarget: first }));
  return true;
}

afterEach(() => {
  desk?.close();
  desk = null;
  vi.unstubAllGlobals();
});

describe("row 54 (4.2-a): Score entry, typing kept for Ann v Bea, the final now Cat v Ann (RED on main)", () => {
  it("not put back, and said with each hole; still on this computer after the words are shown and after a second load", async () => {
    await reload({ [HOLES_KEY]: HOLES_COPY });
    expect(desk!.text(), "the kept typing is not said in 4.2-a's words").toContain(NOT_PUT_BACK);
    expect(desk!.kept.get(HOLES_KEY), "the copy was forgotten when the words were first shown: a reload now loses the figures").toBe(HOLES_COPY);
    desk!.show(createElement("i"));
    desk!.show(page());
    await act(async () => {});
    expect(desk!.text(), "a second load does not say it again").toContain(NOT_PUT_BACK);
    expect(desk!.kept.get(HOLES_KEY)).toBe(HOLES_COPY);
  });

  it("until Got it, the card takes no typing: a keystroke writes nothing over the old pair's copy", async () => {
    await reload({ [HOLES_KEY]: HOLES_COPY });
    expect(desk!.text(), "CONTROL for this row: the words are shown").toContain(NOT_PUT_BACK);
    typeOnce();
    await act(async () => {});
    expect(desk!.kept.get(HOLES_KEY), "a keystroke for Cat v Ann wrote over Ann v Bea's kept typing").toBe(HOLES_COPY);
  });

  it("Got it forgets all three ids of that match and opens the card", async () => {
    await reload({ [HOLES_KEY]: HOLES_COPY, [A_KEY]: STROKES_COPY });
    desk!.press(desk!.button("Got it"));
    await act(async () => {});
    for (const k of IDS) expect(desk!.kept.has(k), `Got it left ${k} on this computer`).toBe(false);
    expect(desk!.text(), "the words stay after Got it").not.toContain("was not put back");
    expect(typeOnce(), "Got it did not open the card: hole 1 cannot be entered for Cat v Ann").toBe(true);
    await act(async () => {});
    const after = desk!.kept.get(HOLES_KEY);
    // Kept only while unsaved (the stand-in club answers ok at once); if it is kept, it is the NEW pair's.
    if (after) expect((JSON.parse(after) as { seen?: string[] }).seen, "typing after Got it was kept for the old pair").toEqual(["zz-cat", "zz-ann"]);
  });

  it("the stroke form: 'It held zz-Ann's scores, hole 1: 5, hole 2: 4.'", async () => {
    await reload({ [A_KEY]: STROKES_COPY }, "gross-cards");
    expect(desk!.text()).toContain(NOT_PUT_BACK_STROKES);
    expect(desk!.kept.get(A_KEY)).toBe(STROKES_COPY);
  });
});

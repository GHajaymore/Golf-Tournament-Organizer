import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";
import { REDESIGN_GUIDE } from "@/lib/guide/redesign";
import { TEE_TIMES_GUIDE } from "@/lib/guide/redesign/tee-times";
import { guideIndex, searchGuide } from "@/lib/guide-search";
import { DRAW_SECTION_KEYS } from "@/lib/domain/draw-sections";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/foursomes" }));

const { TeeTimesScreen } = await import("@/components/teetimes/TeeTimesScreen");
const { RoomHint, roomHintShows } = await import("@/components/RoomHint");
const { HowThisWorks } = await import("@/components/HowThisWorks");

/**
 * HELP IN PLACE (UX-2, H1 and H2), Tee times & draw: one hint line under the title and a "How this works" link,
 * the words in the room's guide variant and nowhere else, drawn only while the page hands the screen a hint.
 */

const hinted = REDESIGN_GUIDE.filter((v) => v.hint !== undefined || v.sectionId !== undefined);

function screen(hint?: ReturnType<typeof createElement>) {
  return renderToStaticMarkup(
    createElement(TeeTimesScreen, {
      kicker: "Tee times",
      roundLabel: "Round 2",
      roundChip: { chip: "Not drawn yet", tone: "neutral" },
      tabs: [{ stageId: "r2", label: "Round 2 · Not drawn yet" }],
      activeStageId: "r2",
      find: null,
      needs: [],
      keys: DRAW_SECTION_KEYS,
      needsYou: null,
      sections: {},
      previewMode: "build",
      hint,
    }),
  );
}

describe("room hints", () => {
  it("the Tee times variant carries a hint and a section id", () => {
    expect(hinted.map((v) => v.screen)).toContain("teeTimes");
  });

  it("every hint is 90 characters or fewer and never names Publish or Launch", () => {
    for (const v of hinted) {
      expect(v.hint, v.screen).toBeTruthy();
      expect(v.hint!.length, v.screen).toBeLessThanOrEqual(90);
      expect(v.hint!, v.screen).not.toMatch(/publish|launch/i);
    }
  });

  it("every sectionId resolves to a section of its own variant, and the guide search finds it by the room's name", () => {
    expect(hinted.length).toBeGreaterThan(0);
    for (const v of hinted) {
      const section = v.sections.find((s) => s.id === v.sectionId);
      expect(section, `${v.screen}: ${v.sectionId}`).toBeTruthy();
      const found = searchGuide(guideIndex(v.sections), section!.title);
      expect(found.map((e) => e.anchor), v.screen).toContain(section!.id);
    }
  });

  it("with no hint the screen draws exactly what it drew before (and the hint sits directly under the title)", () => {
    const off = screen();
    expect(off).not.toContain("data-room-hint");
    expect(off).not.toContain("How this works");
    const section = TEE_TIMES_GUIDE.sections[0];
    const on = screen(
      createElement(RoomHint, { hint: TEE_TIMES_GUIDE.hint }, createElement(HowThisWorks, { section })),
    );
    expect(on).toContain(TEE_TIMES_GUIDE.hint!);
    expect(on).toContain("How this works");
    expect(on.indexOf("</h1>")).toBeLessThan(on.indexOf("data-room-hint"));
    // Taking the hint element out gives the "off" page byte for byte.
    expect(on.replace(/<div data-room-hint=""[\s\S]*?<\/button><\/div>/, "")).toBe(off);
  });

  it("the hint is the muted token, never opacity, and the link is a real 44px target", () => {
    const html = renderToStaticMarkup(createElement(RoomHint, { hint: "x" }, createElement("i")));
    expect(html).toContain('class="text-muted"');
    expect(html).not.toMatch(/opacity/);
    const link = readSource("src/components/HowThisWorks.tsx");
    expect(link).toContain("minHeight: 44");
    expect(link).not.toMatch(/opacity/);
  });

  it("the hint shows while the stop is Now, To do or Needs you (Now), and is gone at Done", () => {
    for (const s of ["now", "todo"] as const) expect(roomHintShows(s), s).toBe(true);
    expect(roomHintShows("done")).toBe(false);
    // The page asks the draw stop's own state and nothing else.
    const page = readSource("src/app/(app)/foursomes/page.tsx");
    expect(page).toContain('s.key === "setup-draw"');
    expect(page).toContain("roomHintShows(drawStop?.state)");
  });

  it("no page types a hint: the foursomes page reads it from the variant", () => {
    const page = readSource("src/app/(app)/foursomes/page.tsx");
    expect(page).toContain("TEE_TIMES_GUIDE.hint");
    expect(page).not.toContain("make its groups");
  });
});

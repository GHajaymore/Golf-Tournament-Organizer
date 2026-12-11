import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";
import { REDESIGN_GUIDE } from "@/lib/guide/redesign";
import { TEE_TIMES_GUIDE } from "@/lib/guide/redesign/tee-times";
import { guideIndex, searchGuide } from "@/lib/guide-search";
import { DRAW_SECTION_KEYS } from "@/lib/domain/draw-sections";
import { screenName } from "@/lib/nav";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/foursomes" }));

const { TeeTimesScreen } = await import("@/components/teetimes/TeeTimesScreen");
const { RoomHint, roomHintShows } = await import("@/components/RoomHint");
const { HowThisWorks } = await import("@/components/HowThisWorks");

/**
 * HELP IN PLACE (UX-2, H1 and H2), Tee times & draw: one hint line under the title and a "How this works" link,
 * the words in the room's guide variant and nowhere else, drawn only while the page hands the screen a hint.
 */

// The rooms that carry a hint, each once (UX-2 slice 2). A room in the menu is named by `screenName`, never typed
// again; Winners & money is a merged room with no menu entry of its own.
const ROOMS: Record<string, string> = {
  rounds: screenName("/stages"),
  players: screenName("/registration"),
  prizes: screenName("/prizes"),
  teeTimes: screenName("/foursomes"),
  scoreEntry: screenName("/entry"),
  money: "Winners & money",
  results: screenName("/reports"),
};

// Names the menu no longer uses; a hint that says one sends the reader hunting for a screen that is not there.
const OLD_NAMES = ["Rounds & format ", "Prizes & Reports", "Foursomes", "Registration", "Group games", "Tournament setup"];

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
      const found = searchGuide(guideIndex(v.sections), ROOMS[v.screen] ?? section!.title);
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
    // One helper line, one help door: with the hint there the "more info" line is not drawn (its re-pair sentence
    // lives in the guide's "The draw" step), and without it the screen still has it.
    expect(off).toContain("re-pair off the leaderboard");
    expect(on).not.toContain("re-pair off the leaderboard");
    // Taking the hint element out leaves the "off" page less only that line.
    const bare = on.replace(/<div data-room-hint=""[\s\S]*?<\/button><\/div>/, "");
    expect(off.length).toBeGreaterThan(bare.length);
    expect(off.startsWith(bare.slice(0, bare.indexOf("</h1>")))).toBe(true);
  });

  it("the hint is the muted token, never opacity, and the link is a real 44px target", () => {
    const html = renderToStaticMarkup(createElement(RoomHint, { hint: "x" }, createElement("i")));
    expect(html).toContain('class="text-muted"');
    expect(html).not.toMatch(/opacity/);
    const link = readSource("src/components/HowThisWorks.tsx");
    expect(link).toContain("minHeight: 44");
    expect(link).not.toMatch(/opacity/);
  });

  it("the hint is keyed to THIS round's saved sheet: shown with none, gone with one", () => {
    expect(roomHintShows(false)).toBe(true);
    expect(roomHintShows(true)).toBe(false);
  });

  it("the page asks this round's own saved groups, never the track's draw stop (set-up with entries closed reads Done with no sheet; round 2 follows round 1)", () => {
    const page = readSource("src/app/(app)/foursomes/page.tsx");
    // Set-up, entries closed, no sheet saved -> the hint is shown (this round has no groups).
    // Round 2 with no sheet, while round 1 is drawn -> shown too: the groups are this round's own.
    expect(page).toContain("const sheetMade = groupsOf.length > 0;");
    expect(page).toContain("roomHintShows(sheetMade)");
    expect(page).not.toContain("setup-draw");
    expect(page).not.toContain("eventNextFor");
  });

  it("no page types a hint: the foursomes page reads it from the variant", () => {
    const page = readSource("src/app/(app)/foursomes/page.tsx");
    expect(page).toContain("TEE_TIMES_GUIDE.hint");
    expect(page).not.toContain("make its groups");
  });

  it("each room in the table carries a hint and a section id, and the room name is used once", () => {
    expect(new Set(Object.values(ROOMS)).size).toBe(Object.keys(ROOMS).length);
    for (const screen of Object.keys(ROOMS)) {
      const v = REDESIGN_GUIDE.find((x) => x.screen === screen);
      expect(v, screen).toBeTruthy();
      expect(v!.hint, screen + " has no hint").toBeTruthy();
      expect(v!.sectionId, screen + " has no sectionId").toBeTruthy();
      expect(v!.sections.some((s) => s.id === v!.sectionId), screen + ": sectionId does not resolve").toBe(true);
    }
  });

  it("guide search returns the room's section for the room's name", () => {
    for (const [screen, name] of Object.entries(ROOMS)) {
      const v = REDESIGN_GUIDE.find((x) => x.screen === screen)!;
      const found = searchGuide(guideIndex(v.sections), name);
      expect(found.map((e) => e.anchor), screen + ": " + name).toContain(v.sectionId);
    }
  });

  it("each room's name is the menu's (screenName), and no hint names a room by an old name", () => {
    for (const [screen, name] of Object.entries(ROOMS)) expect(name, screen).not.toMatch(/^\//);
    for (const v of REDESIGN_GUIDE.filter((x) => x.hint)) {
      for (const old of OLD_NAMES) expect(v.hint!, v.screen).not.toContain(old);
    }
  });

  it("every hint has a section and every section named by a variant has a hint", () => {
    for (const v of REDESIGN_GUIDE) {
      expect(Boolean(v.hint), `${v.screen}: hint and sectionId go together`).toBe(Boolean(v.sectionId));
    }
  });

  it("no hint is typed in a page", () => {
    for (const v of REDESIGN_GUIDE.filter((x) => x.hint)) {
      for (const f of ["src/app/(app)/foursomes/page.tsx"]) expect(readSource(f), v.screen).not.toContain(v.hint!);
    }
  });
});

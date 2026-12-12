import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";

vi.mock("@/app/actions/courses", () => ({
  searchCourseDirectory: vi.fn(),
  importCourseFromDirectory: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { ImportedTeeFlags } from "@/components/ImportedTeeFlags";

/**
 * GPL row 2: after a directory import, the tees the one tee rule refused (saved unrated) or questioned are
 * named, in the words the import returned. A silent handicap input is a foundation fault.
 */
const html = (flags: { name: string; kind: string; flag: string }[]) =>
  renderToStaticMarkup(<ImportedTeeFlags flags={flags} />);

describe("an import names its unrated tees", () => {
  it("draws one line per refused or questioned tee, in the returned words, as a status", () => {
    const out = html([
      { name: "Zz Blue", kind: "refused", flag: "Rating not used: 35.2 and slope 128 don't fit par 72. Type them from the scorecard." },
      { name: "Zz Red", kind: "questioned", flag: "Check the rating: 61.9 against par 72 is unusual." },
    ]);
    expect(out).toContain('role="status"');
    expect(out).toContain("Zz Blue");
    expect(out).toContain("Rating not used: 35.2 and slope 128 don&#x27;t fit par 72. Type them from the scorecard.");
    expect(out).toContain("Zz Red");
    expect(out).toContain("Check the rating: 61.9 against par 72 is unusual.");
    expect((out.match(/data-tee-flag=/g) ?? []).length).toBe(2);
  });

  it("draws nothing for fits, not-judged, or no flags at all", () => {
    expect(html([])).toBe("");
    expect(
      html([
        { name: "Zz White", kind: "fits", flag: "x" },
        { name: "Zz Gold", kind: "not-judged", flag: "No par for these tees yet." },
      ]),
    ).toBe("");
  });

  it("uses a colour token, never opacity, and lets a long name wrap", () => {
    const out = html([{ name: "Zz Blue", kind: "refused", flag: "Rating not used." }]);
    expect(out).toContain("var(--color-warning)");
    expect(out).not.toMatch(/opacity/);
    expect(out).toContain("min-width:0");
  });

  it("is drawn by both doors, from the import's own teeFlags", () => {
    for (const file of ["CoursePicker", "CourseSearch"]) {
      const src = readSource(`src/components/${file}.tsx`);
      expect(src, file).toContain("<ImportedTeeFlags");
      expect(src, file).toContain("teeFlags");
    }
  });
});

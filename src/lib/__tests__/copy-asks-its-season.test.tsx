import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { seasonWindow } from "@/lib/domain/club-season";
import type { CopySeason, CopySeasonAsk } from "@/lib/domain/season-entry";
import { readSource } from "./source";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/dashboard",
}));

import { CopySeasonField, useCopySeason } from "@/components/CopySeasonField";

/**
 * "COUNTS FOR <SEASON>?", DRAWN, AND ASKED AT EVERY DOOR (journey decision 10a). What may be asked and said is
 * `season-entry.test.ts`; what is stored is `copy-asks-its-season.audit.test.ts`; the presses are
 * `e2e/copy-asks-its-season.spec.ts`.
 */

const merit: CopySeason = { id: "merit", name: "Order of Merit 2026", status: "active", first: "2026-03-07", last: "2026-09-12" };
const cup: CopySeason = { ...merit, id: "cup", name: "Seniors Cup 2026" };
const over: CopySeason = { ...merit, id: "over", name: "Order of Merit 2025", status: "complete" };
const ask = (seasons: CopySeason[], original = ""): CopySeasonAsk => ({ window: seasonWindow("", ""), original, seasons });

function Asked({ of, day }: { of?: CopySeasonAsk; day: string }) {
  const season = useCopySeason(of, "medal", day);
  return (
    <>
      <CopySeasonField season={season} />
      <output>{JSON.stringify([season.countsFor, season.missing])}</output>
    </>
  );
}
const draw = (of: CopySeasonAsk | undefined, day = "2026-07-04") => renderToStaticMarkup(<Asked of={of} day={day} />);
const radios = (html: string) =>
  [...html.matchAll(/<label[^>]*><input ([^>]*)\/><span[^>]*>([^<]*)<\/span><\/label>/g)].map((m) => `${m[2]}${m[1].includes("checked") ? " *" : ""}`);
const sent = (html: string) => JSON.parse(/<output>(.*)<\/output>/.exec(html)![1].replaceAll("&quot;", '"')) as [string, string];

describe("the question, drawn", () => {
  it("one season: Yes or No, with what the original did already chosen", () => {
    const yes = draw(ask([merit], "merit"));
    expect(yes).toContain("Counts for Order of Merit 2026?");
    expect(radios(yes)).toEqual(["Yes *", "No"]);
    expect(yes).toContain("The copy will count for Order of Merit 2026, as the original does.");
    expect(sent(yes)).toEqual(["merit", ""]);
    const no = draw(ask([merit]));
    expect(radios(no)).toEqual(["Yes", "No *"]);
    expect(no).toContain("The copy will count for no season, like the original.");
    expect(sent(no)).toEqual(["", ""]);
  });

  it("two seasons: each by name, and No season", () => {
    const html = draw(ask([merit, cup], "cup"));
    expect(html).toContain("Which season does the copy count for?");
    expect(radios(html)).toEqual(["Order of Merit 2026", "Seniors Cup 2026 *", "No season"]);
  });

  it("the original's season is finished and another could take it: none chosen, and the copy waits for the answer", () => {
    const html = draw(ask([over, merit], "over"));
    expect(radios(html)).toEqual(["Yes", "No"]);
    expect(html).toContain("The original counts for Order of Merit 2025, which is finished.");
    expect(sent(html)).toEqual(["", "Say whether the copy counts for Order of Merit 2026."]);
  });

  it("nothing to decide: no question; a finished season is said in a line, and no season at all draws nothing", () => {
    const html = draw(ask([over], "over"));
    expect(radios(html)).toEqual([]);
    expect(html).toContain("The copy will count for no season.");
    expect(sent(html)).toEqual(["", ""]);
    for (const nothing of [draw(undefined), draw(ask([over])), draw(ask([merit], "merit"), ""), draw(ask([merit]), "2027-07-04")]) {
      expect(nothing).not.toContain("data-copy-season");
    }
  });

  it("the group is named by its question, and described by the line that says what the copy will do", () => {
    const html = draw(ask([merit]));
    const group = /role="radiogroup" aria-labelledby="([^"]+)" aria-describedby="([^"]+)"/.exec(html)!;
    expect(html).toContain(`id="${group[1]}"`);
    expect(html).toContain(`id="${group[2]}" role="status"`);
  });
});

/** Every client file that calls `cloneEvent`. */
function doors(dir = join(process.cwd(), "src")): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" || e.name === "actions" ? [] : doors(full);
    if (!/\.tsx$/.test(e.name)) return [];
    const file = relative(process.cwd(), full).split("\\").join("/");
    return /\bcloneEvent\(/.test(readSource(file)) ? [file] : [];
  });
}

/** What is missing from a door that copies a tournament without its season. */
function owes(src: string): string[] {
  return [
    ...(/cloneEvent\([^;]*countsFor: season\.countsFor/.test(src) ? [] : ["hands cloneEvent no answer"]),
    ...(/<CopySeasonField season=\{season\}/.test(src) ? [] : ["draws no question"]),
    ...(/(?:disabled=\{[^}]*|const (?:ready|missing|copyNeedsSeason) = [^;]*)season\.missing/.test(src) ? [] : ["does not wait for an answer still owed"]),
    ...(/inWords\(/.test(src) ? [] : ["loses the form when the answer is lost"]),
  ];
}

describe("every door to a copy asks it", () => {
  it("CONTROL: a door that forgets is seen", () => {
    expect(owes("await cloneEvent(id, name, { startOn, endOn });")).toHaveLength(4);
  });

  it("the four doors, and any later one", () => {
    const found = doors();
    expect(found.sort()).toEqual([
      "src/components/CopyLastEvent.tsx",
      "src/components/CreateFirstTournament.tsx",
      "src/components/EventSwitcher.tsx",
      "src/components/create/CopyThisEvent.tsx",
    ]);
    for (const file of found) expect(owes(readSource(file)), file).toEqual([]);
  });

  it("the two doors that write a season ask one rule for it", () => {
    for (const file of ["src/app/actions/series.ts", "src/lib/services/copy-season.ts"]) {
      expect(readSource(file), file).toMatch(/seasonEntryRefusal\(/);
    }
  });
});

import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { seasonWindow } from "@/lib/domain/club-season";
import type { CopySeason, CopySeasonAsk } from "@/lib/domain/season-entry";
import { readSource } from "./source";
import { pressable } from "./pressable";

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
/** A club that saved 1 January to 31 December, unless a test says it saved nothing (`null`). */
const ask = (seasons: CopySeason[], original = "", window: CopySeasonAsk["window"] = seasonWindow("01-01", "12-31")): CopySeasonAsk => ({
  window, settings: "Society settings", original, seasons,
});

function Asked({ of, day, source = "medal" }: { of?: CopySeasonAsk; day: string; source?: string }) {
  const season = useCopySeason(of, source, day);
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

  it("a winter league at a club that saved no season dates, copied into January: none chosen, the years said, and the copy waits", () => {
    const winter: CopySeason = { id: "winter", name: "Winter League", status: "active", first: "2026-10-10", last: "2026-12-12" };
    const html = draw(ask([winter], "winter", null), "2027-01-09");
    expect(html).toContain("Counts for Winter League?");
    expect(radios(html)).toEqual(["Yes", "No"]);
    expect(html).toContain(
      "The original counts for Winter League, whose tournaments are in 2026. This day is in 2027. If your season runs over the new year, set Season under Money in Society settings.",
    );
    expect(sent(html)).toEqual(["", "Say whether the copy counts for Winter League."]);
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

describe("an answer given for one tournament is dropped when another is picked to copy from", () => {
  it("A answered, B picked: B's own answer is chosen, or none, and that is what is sent", async () => {
    const day = "2026-07-04";
    const shown = await pressable(<Asked of={ask([merit, cup], "merit")} day={day} source="a" />);
    try {
      const chosen = () =>
        shown.box.all().filter((n) => n.nodeName === "LABEL" && n.childNodes[0].props.checked === true).map((n) => n.textContent);
      const sends = () => JSON.parse(shown.find("what is sent", (n) => n.nodeName === "OUTPUT").textContent) as [string, string];
      const answer = (words: string) => shown.fire(shown.find(words, (n) => n.nodeName === "LABEL" && n.textContent === words).childNodes[0], "onChange");
      expect(chosen()).toEqual(["Order of Merit 2026"]);
      answer("No season");
      expect([chosen(), sends()], "CONTROL: the press was not taken").toEqual([["No season"], ["", ""]]);

      shown.show(<Asked of={ask([merit, cup], "cup")} day={day} source="b" />);
      expect([chosen(), sends()]).toEqual([["Seniors Cup 2026"], ["cup", ""]]);

      answer("Order of Merit 2026");
      expect(sends(), "CONTROL: the press was not taken").toEqual(["merit", ""]);
      shown.show(<Asked of={ask([over, merit, cup], "over")} day={day} source="c" />);
      expect([chosen(), sends()]).toEqual([[], ["", "Say which season the copy counts for."]]);
    } finally {
      shown.close();
    }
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

  // The question is drawn only from what the page hands over: a page that hands over nothing asks nothing and copies to no season.
  it("each page that draws a door hands it the seasons", () => {
    expect(readSource("src/app/choose/page.tsx")).toMatch(/season: seasons\.get\(a\.event\.id\)/);
    expect(readSource("src/app/(app)/tournaments/page.tsx")).toMatch(/season: seasons\.get\(ev\.id\)/);
    expect(readSource("src/lib/services/whats-next.ts")).toMatch(/season: seasons\.get\(e\.id\)/);
    expect(readSource("src/components/EventSwitcher.tsx")).toMatch(/<CopyThisEvent[^>]*seasons=\{e\.season\}/);
  });

  it("the two doors that write a season ask one rule for it, and the form offers by the one the copy is refused by", () => {
    const rule = readSource("src/lib/domain/season-entry.ts");
    expect(readSource("src/app/actions/series.ts")).toMatch(/seasonEntryRefusal\(/);
    expect(readSource("src/lib/services/copy-season.ts")).toMatch(/copySeasonRefusal\(/);
    expect(rule).toMatch(/function copySeasonRefusal[^{]*\{[^}]*\}[^{]*\{[\s\S]*?seasonEntryRefusal\(ask\)/);
    expect(rule).toMatch(/ask\.seasons\.filter\(\(season\) => copySeasonRefusal\(/);
  });
});

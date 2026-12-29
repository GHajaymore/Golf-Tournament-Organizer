import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { drawnWords } from "./drawn-words";
import { OPEN_DOORS } from "./field-doors";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
function actionModule() {
  return new Proxy(
    {},
    { get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined) },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/roster", actionModule);
vi.mock("@/app/actions/messaging", actionModule);
vi.mock("@/app/actions/event", actionModule);

/**
 * EVERY HEADING ON ENTRIES STANDS OVER ITS OWN CELLS (UI/UX review, 23 Dec 2026).
 *
 * With tees on, "Hcp" was written over the tee boxes and "Tees" over the handicap boxes: the two headings were in the
 * other order from the cells. The headings and the cells are two lists in one file, and columns come and go (Tees with
 * a tee policy, Flight on the confirmed list only), so each heading is matched here to what its cell HOLDS, never to a
 * position. Both lists are drawn, with tees and without: four tables.
 *
 * Email and Phone had headings of their own until 27 Dec 2026: the address and the phone stand under the name now, since the row was
 * wider than a 1280 window (`e2e/entries-flight-tees.spec.ts` measures it). That neither fell out of the row is asked here.
 */
const PHONE = "555-0100";
const FLIGHT = "zz-Flight Gold";
const row = (id: string, name: string) => ({
  id, name, handicap: 10, handicapType: "18", handicapSource: "manual", seed: 1, email: `${id}@example.invalid`,
  phone: PHONE, teeId: null, inheritedTee: "White (tournament's)", flight: FLIGHT,
});

/** What stands under the name, with no heading of its own. */
const UNDER_THE_NAME = ['aria-label="Email for zz-Ann Doyle"', PHONE];

/** What a heading's own cell holds, and no other cell does. */
const HOLDS: Record<string, string> = {
  "#": ">1<",
  Player: "zz-Ann Doyle<",
  Tees: 'aria-label="Tees for zz-Ann Doyle"',
  Hcp: 'aria-label="Handicap for zz-Ann Doyle"',
  Flight: FLIGHT,
};

const draw = async (tees: boolean) => {
  const { RegistrationClient } = await import("@/components/RegistrationClient");
  const one = row("p1", "zz-Ann Doyle");
  return renderToStaticMarkup(
    <RegistrationClient teesDoor={null} doors={OPEN_DOORS}
      confirmed={[one as never]} waitlist={[one as never]} pendingEntries={[]} locked={false} isAdmin roster={[]}
      tees={tees ? [{ id: "t-white", name: "White" }, { id: "t-blue", name: "Blue" }] : []} teePolicy="own"
      event={{
        name: "zz-April Medal", capacity: 32, status: "draft", regDeadline: "", regOpens: "", today: "2026-06-01",
        registrationOverride: null, inviteMessage: "", organizationName: "zz-Club",
        dates: "", course: "", city: "", registrationOpen: false, registrationApproval: "auto",
        requirePhone: false, registrationToken: "",
      }} />,
  );
};

/** The entry tables of the screen: each one's headings, and the cells of its first row, in the order drawn. */
function tablesOf(html: string): Array<{ heads: string[]; cells: string[] }> {
  return [...html.matchAll(/<table[\s\S]*?<\/table>/g)]
    .map(([t]) => t)
    .filter((t) => t.includes('aria-label="Select everyone in '))
    .map((t) => {
      const body = t.slice(t.indexOf("<tbody"));
      const first = body.slice(body.indexOf("<tr"), body.indexOf("</tr>"));
      return {
        heads: [...t.slice(0, t.indexOf("<tbody")).matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => drawnWords(m[1]).trim()),
        cells: [...first.matchAll(/<td\b[^>]*>[\s\S]*?<\/td>/g)].map((m) => m[0]),
      };
    });
}

/** Every heading whose cell does not hold what the heading says. */
function misplaced({ heads, cells }: { heads: string[]; cells: string[] }): string[] {
  return heads.flatMap((h, i) => (h && !(HOLDS[h] && cells[i]?.includes(HOLDS[h])) ? [`"${h}" is over column ${i + 1}, which does not hold it`] : []));
}

describe("on Entries a heading stands over its own cells", () => {
  for (const tees of [true, false]) {
    it(`${tees ? "with" : "without"} tees, on the confirmed list (which has flights) and on the waiting list (which has none)`, async () => {
      const tables = tablesOf(await draw(tees));
      expect(tables, "both lists are drawn").toHaveLength(2);
      const [confirmed, waiting] = tables;
      const named = ["#", "Player", ...(tees ? ["Tees"] : []), "Hcp"];
      expect(confirmed.heads.filter(Boolean).sort()).toEqual([...named, "Flight"].sort());
      expect(waiting.heads.filter(Boolean).sort()).toEqual([...named].sort());
      for (const t of tables) {
        expect(t.cells, "a cell for every heading").toHaveLength(t.heads.length);
        expect(misplaced(t)).toEqual([]);
        for (const it of UNDER_THE_NAME) expect(t.cells.map((c) => c.includes(it)), `${it} is in the Player cell, once`).toEqual(t.heads.map((h) => h === "Player"));
      }
    });
  }

  it("CONTROL: the two headings in the other order are found", async () => {
    const [confirmed] = tablesOf(await draw(true));
    const heads = [...confirmed.heads];
    const [t, h] = [heads.indexOf("Tees"), heads.indexOf("Hcp")];
    [heads[t], heads[h]] = [heads[h], heads[t]];
    expect(misplaced({ heads, cells: confirmed.cells })).toHaveLength(2);
  });
});

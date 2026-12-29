import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextAction } from "@/lib/domain/tournament-status";
import { act, pressable } from "./pressable";

/** The part never comes: she left or reloaded the page while it was on its way, or there is no signal. */
const part = vi.hoisted(() => ({ asked: 0 }));
vi.mock("@/components/launch/BoxLook", () => {
  part.asked += 1;
  throw new Error("zz the part did not come");
});
vi.mock("@/app/actions/first-place", () => ({ settleFirstPlace: vi.fn() }));
vi.mock("@/app/actions/tournament", () => ({ setEventStatus: async () => ({ ok: true }), publishToPlayers: async () => ({ ok: true }) }));
vi.mock("@/components/RoomLink", () => ({ default: ({ href, children }: ComponentProps<"a">) => <a href={href}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }));

const { HomeDock } = await import("@/components/home/HomeDock");

/**
 * THE FINAL BOXES' NEW LOOK IS REFUSED, AND NOTHING IS SAID TO THE BROWSER (`useStatusMoves`, 29 Dec 2026). Firefox and WebKit report
 * a late part refused by a page being left as an error nobody handled. The box she opens then is today's, which says everything.
 *
 * The runner's own listeners stand aside while a row is drawn: a refusal nobody handles is then this file's to count, by row.
 */
const COMPLETE: NextAction = { kind: "complete", label: "Make results final", href: "/dashboard", roundId: null, enabled: true, disabledBecause: null, wayOut: null, asks: null };
const MOVES = { eventId: "zz-look-event", name: "zz Look Winter Medal", completed: false, deletesOnComplete: false, firstPlaces: [], canSettle: true };

const unhandled: string[] = [];
/** The refusal's own words: the runner wraps what a mocked part throws. */
const hears = (why: unknown) => void unhandled.push(String((why as Error).cause ?? why));
let runners: NodeJS.UnhandledRejectionListener[] = [];
beforeEach(() => {
  unhandled.length = 0;
  part.asked = 0;
  vi.resetModules();
  runners = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", hears);
});
afterEach(() => {
  process.removeAllListeners("unhandledRejection");
  for (const l of runners) process.on("unhandledRejection", l);
  vi.unstubAllGlobals();
});
/** Long enough for a refusal nobody took to be reported: the part has been asked for, and the process has had its turns since. */
const refusedByNow = async () => {
  for (let i = 0; i < 300 && part.asked === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
  expect(part.asked, "the look was never asked for").toBeGreaterThan(0);
  await new Promise((r) => setTimeout(r, 100));
};

describe("the final boxes' look does not come", () => {
  it("CONTROL: the same part asked for with nothing to take its refusal is reported, once", async () => {
    void import("@/components/launch/BoxLook").then(() => {});
    await refusedByNow();
    expect(unhandled).toEqual(["Error: zz the part did not come"]);
  });

  it("Home's Dock is drawn and the part is refused: nothing goes unhandled, and the press opens today's box", async () => {
    vi.stubGlobal("HTMLElement", class {});
    const screen = await pressable(<HomeDock dock={{ filled: { kind: "final", says: "Make results final" }, second: [], line: null }} open={null} final={COMPLETE} moves={MOVES} />);
    try {
      const theme = screen.box.ownerDocument.createElement("div");
      Object.assign(screen.box.ownerDocument, { getElementById: (id: string) => (id === "club-theme" ? theme : null) });
      await act(refusedByNow);
      expect(unhandled, "the refused part went unhandled").toEqual([]);
      screen.press(screen.button("Make results final"));
      const boxes = theme.all().filter((n) => n.getAttribute("role") === "alertdialog");
      expect(boxes.map((n) => n.getAttribute("class")), "not today's box").toEqual(["dialog"]);
      expect(boxes[0].textContent).toContain("Make results final?");
      expect(boxes[0].all().filter((n) => n.nodeName === "BUTTON").map((n) => n.textContent.trim())).toEqual(["Cancel", "Make results final"]);
    } finally {
      screen.close();
    }
  });
});

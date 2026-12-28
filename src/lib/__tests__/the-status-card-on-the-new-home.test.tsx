import { createElement, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { pressable } from "./pressable";
import { readSource } from "./source";
import { eventNext, type EventNext } from "../domain/event-next";
import { viewOf } from "../domain/next-press";
import { statusCardOf, type TournamentStatus } from "../domain/tournament-status";
import { ALL_CELLS, TODAY, cellOf, day, type Cell } from "../domain/__tests__/event-next-fixtures";

vi.mock("@/app/actions/first-place", () => ({ settleFirstPlace: vi.fn() }));
vi.mock("@/app/actions/tournament", () => ({ setEventStatus: async () => ({ ok: true }), publishToPlayers: async () => ({ ok: true }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }));

const { LifecycleBar } = await import("@/components/LifecycleBar");
const { NowFactsProvider, useNowFacts } = await import("@/components/next/now-facts");

/**
 * WHERE THE NEW HOME IS SHOWN THE STATUS CARD SAYS NO JOB AND DRAWS NO FILLED PRESS (K7, H2 step 7; U7 and U9 of the design of
 * 28 Dec 2026). The job, its chip and the lock line are Home's own card's, and the one filled press is its Dock's. Reopen, More,
 * the notices and the boxes stay. The card is told by the page (`launchHere` is false exactly there) and asks no switch itself.
 */
const summary = { name: "zz-Home Winter Medal", dates: "", course: "", format: "", overall: "", players: 0, flights: 0, rounds: 0 };
const nextOf = (c: Cell, status: TournamentStatus = c.status): EventNext => eventNext({ status, facts: c.next, today: TODAY, day })!;
const card = (c: Cell, home: boolean, status: TournamentStatus = c.status) =>
  createElement(LifecycleBar, { status: statusCardOf(c.tf, status), next: viewOf(nextOf(c, status)), isAdmin: true, launchHere: !home, summary });
const draw = (c: Cell, home: boolean) => renderToStaticMarkup(card(c, home));

describe("the status card, in every family and phase", () => {
  it("on the new Home: no filled button, no chip, no kicker, no lock line and no job line", () => {
    for (const c of ALL_CELLS) {
      const at = `${c.family} ${c.phase}`;
      const html = draw(c, true);
      expect(html, at).not.toMatch(/class="(?:[^"]* )?btn-primary(?: [^"]*)?"/);
      expect(html, at).not.toContain("data-card-tag");
      expect(html, at).not.toContain("Tournament status");
      expect(html, at).not.toContain("lock-simple");
    }
  });

  it("CONTROL: with Home not shown the same cells draw the chip and the kicker, and some a filled press", () => {
    let filled = 0;
    for (const c of ALL_CELLS) {
      const html = draw(c, false);
      expect(html, `${c.family} ${c.phase}`).toContain("data-card-tag");
      expect(html, `${c.family} ${c.phase}`).toContain("Tournament status");
      if (/class="(?:[^"]* )?btn-primary(?: [^"]*)?"/.test(html)) filled++;
    }
    expect(filled).toBeGreaterThan(5);
  });

  it("Reopen stays on the card, outlined, on the new Home as it is today", () => {
    const done = cellOf("stroke", "complete")!;
    expect(done.status.nextAction?.kind, "CONTROL: the machine offers Reopen").toBe("reopen");
    const reopen = (html: string) => html.match(/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*?Reopen(?:(?!<\/button>)[\s\S])*?<\/button>/g) ?? [];
    expect(reopen(draw(done, false)), "CONTROL: today").toHaveLength(1);
    expect(reopen(draw(done, true))).toHaveLength(1);
  });

  it("with nothing left to say there is no card at all, never an empty box", () => {
    // A draft: no More, no Reopen, no notice, no correction.
    const draft = cellOf("stroke", "setting-up")!;
    expect(draw(draft, true)).not.toContain('class="card elev-sm"');
    expect(draw(draft, false), "CONTROL").toContain('class="card elev-sm"');
  });
});

describe("Make results final is left for Home's Dock, only while it may be pressed", () => {
  let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
  afterEach(() => {
    drawn?.close();
    drawn = null;
  });
  /** Reads what the card left, after the card's own effect (it stands after the card). */
  function Probe({ seen }: { seen: (left: boolean) => void }) {
    const now = useNowFacts();
    useEffect(() => seen(typeof now?.final.current === "function"));
    return null;
  }
  const over = cellOf("stroke", "play-over")!;
  /** The same event with the machine's completion willing, or refusing. */
  const machine = (enabled: boolean): TournamentStatus => ({
    ...over.status,
    nextAction: { ...over.status.nextAction!, enabled, disabledBecause: enabled ? null : "zz a card is disputed.", wayOut: null },
  });
  const left = async (home: boolean, enabled: boolean, provided = true) => {
    let got: boolean | null = null;
    const tree = createElement("div", null, card(over, home, machine(enabled)), createElement(Probe, { seen: (v: boolean) => void (got = v) }));
    drawn = await pressable(provided ? createElement(NowFactsProvider, { publish: null, previewMode: null }, tree) : tree);
    const said = got;
    drawn.close();
    drawn = null;
    return said;
  };

  it("CONTROL: the fixture's job is the completion", () => {
    expect(over.status.nextAction?.kind).toBe("complete");
    expect(nextOf(over, machine(true)).job.door).toEqual({ kind: "press", act: "final" });
  });

  it("left while the new Home is shown and the machine allows it; not while the machine refuses; not with Home off; nothing without the provider", async () => {
    expect(await left(true, true)).toBe(true);
    expect(await left(true, false)).toBe(false);
    expect(await left(false, true)).toBe(false);
    expect(await left(true, true, false)).toBe(false);
  });
});

describe("the page and the card ask the one switch, in the page", () => {
  const page = readSource("src/app/(app)/dashboard/page.tsx");
  it("the two ready cards, the cut that is held and the copy are outlined, Share's Save too, and the Leaderboard is never filled, where the new Home is shown", () => {
    expect(page.match(/filled=\{!shown\.has\("home"\)\}/g)).toHaveLength(4);
    for (const name of ["RoundReadyCard", "CutReadyCard", "CutHeldCard", "CopyLastEvent"]) expect(page, name).toMatch(new RegExp(`<${name}\\b[^>]*filled=\\{!shown\\.has\\("home"\\)\\}`));
    expect(page).toContain('className={lifecycleLeads || createHere.length > 0 || shown.has("home") ? "btn btn-secondary" : "btn btn-primary"} href="/leaderboard"');
    for (const f of ["src/components/RoundReadyCard.tsx", "src/components/CutReadyCard.tsx", "src/components/CopyLastEvent.tsx"]) {
      const src = readSource(f);
      expect(src, f).toContain("filled = true");
      expect(src, f).not.toMatch(/className="btn (?:btn-name )?btn-primary"/);
      expect(src, f).not.toMatch(/shown\??\.has\(/);
    }
    // Share is drawn by the new Home alone, so its Save is never filled.
    expect(readSource("src/components/home/ShareCard.tsx")).not.toMatch(/btn-primary/);
  });

  it("the card holds no screen condition of its own, and every block it drops is dropped by the one answer", () => {
    const bar = readSource("src/components/LifecycleBar.tsx");
    expect(bar).not.toMatch(/shown\??\.has\(/);
    expect(bar).toContain("const homeShown = !launchHere;");
    expect(bar).toContain('{!homeShown && isAdmin && press.kind === "link" && (');
    expect(bar).toContain("{cardLeft && (");
    expect(bar).toContain('{!homeShown && press.text && (press.kind !== "move" || !action) && (');
    expect(bar).toContain("{locked && !homeShown && (");
  });
});

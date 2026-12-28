import { useEffect, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { pressable } from "./pressable";
import { readSource } from "./source";
import type { HomeDock as HomeDockAnswer } from "@/lib/domain/home-dock";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import type { PublishDialog } from "@/components/next/NowPress";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }));

const { HomeDock } = await import("@/components/home/HomeDock");
const { NowFactsProvider, useNowFacts } = await import("@/components/next/now-facts");

/**
 * HOME'S DOCK DRAWS THE RULE'S ANSWER AND GIVES ITS TWO PRESSES THEIR HANDS (K7, H2 step 5; U6 of the design of 28 Dec 2026).
 *
 * Which press is which is `homeDock`'s (`domain/__tests__/home-dock.test.ts`). Here: what is drawn for an answer, that a press
 * with no hands is not drawn, that "Make results final" presses what the status card left for it, and that nothing with a box
 * stands around the dock (it sticks only inside its parent).
 */
const PUBLISH = { kind: "publish", says: LAUNCH_WORDS.act } as const;
const FINAL = { kind: "final", says: "Make results final" } as const;
const link = (says: string, href: string, own = true) => ({ kind: "link", says, href, own }) as const;
const answer = (over: Partial<HomeDockAnswer>): HomeDockAnswer => ({ filled: null, second: [], line: null, ...over });
/** The box's facts as the layout hands them down. Only what the Dock itself reads is real: whether there are any. */
const facts = (enabled: boolean) => ({ label: LAUNCH_WORDS.act, enabled, refusal: enabled ? null : "zz no tees are chosen.", wayOut: null, drawn: null, box: null }) as unknown as PublishDialog;
const under = (publish: PublishDialog | null, children: ReactNode) => (
  <NowFactsProvider publish={publish} previewMode={null}>
    {children}
  </NowFactsProvider>
);
const html = (dock: HomeDockAnswer, publish: PublishDialog | null = facts(true)) => renderToStaticMarkup(under(publish, <HomeDock dock={dock} />));
const primaries = (markup: string) => (markup.match(/class="(?:[^"]* )?(?:c-primary|btn-primary)(?: [^"]*)?"/g) ?? []).length;

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  drawn?.close();
  drawn = null;
});

describe("what is drawn for the rule's answer", () => {
  it("a link is the kit's filled link; the outlined presses stand before it, in the rule's order; one filled press", () => {
    const out = html(answer({ filled: link("Open Event details", "/event"), second: [link("See entries", "/registration"), PUBLISH] }));
    expect(out).toContain('<a class="c-primary" href="/event">Open Event details</a>');
    expect(out).toMatch(/<div class="r-two"><a class="r-second" href="\/registration">See entries<\/a><button type="button" class="r-second" data-home-second="publish">Publish to players<\/button><a class="c-primary"/);
    expect(primaries(out)).toBe(1);
  });

  it("Publish filled is a live button, and the wrapper says a publish press is in it", () => {
    const out = html(answer({ filled: PUBLISH }));
    expect(out).toMatch(/<button type="button" class="c-primary">Publish to players<\/button>/);
    expect(out).toMatch(/^<div style="display:contents" data-home-dock="" data-now-press="" data-act="publish">/);
    expect(html(answer({ filled: link("Open score entry", "/scores") }))).toMatch(/^<div style="display:contents" data-home-dock="">/);
  });

  it("Publish outlined is a live press whether or not the machine would refuse it: never off, never a button that does nothing", () => {
    for (const enabled of [true, false]) {
      const out = html(answer({ filled: link("Open Event details", "/event"), second: [PUBLISH] }), facts(enabled));
      expect(out, String(enabled)).toContain('<button type="button" class="r-second" data-home-second="publish">Publish to players</button>');
      expect(out, String(enabled)).not.toMatch(/aria-disabled|disabled=""/);
    }
  });

  it("a press with no hands is not drawn: Publish with no box handed down; a line alone still makes a dock", () => {
    const out = html(answer({ filled: PUBLISH, second: [link("See entries", "/registration"), PUBLISH] }), null);
    expect(out).not.toContain("Publish to players");
    expect(out).toContain("See entries");
    expect(primaries(out)).toBe(0);
    expect(out).not.toContain("data-now-press");
    const line = html(answer({ line: "Only an Organizer can publish to players." }));
    expect(line).toContain("Only an Organizer can publish to players.");
    expect(line).not.toMatch(/<button|<a /);
  });

  it("no element with a box stands between the card and the dock, and the Publish box is not inside the room", () => {
    const out = html(answer({ filled: PUBLISH }));
    expect(out).toMatch(/^<div style="display:contents"[^>]*><div class="r-dock" data-dock="">/);
    const src = readSource("src/components/home/HomeDock.tsx").replace(/\s+/g, " ");
    expect(src).toContain('<div style={{ display: "contents" }} data-home-dock=""');
    expect(src).toMatch(/<\/RoomWithNoRows> \{box\} <\/div>/);
    // The box is mounted by the one piece of code every press calls, from the facts the layout handed down.
    expect(src).toContain("usePublishPress(facts?.publish ?? null, facts?.previewMode ?? null)");
    expect(src).not.toMatch(/createPortal|LaunchConfirm|position: ?"fixed"/);
  });
});

describe("Make results final presses what the status card left for it", () => {
  /** Stands where the status card does: leaves its press with the facts, as `LifecycleBar` does while it may. */
  function Card({ press }: { press: (() => void) | null }) {
    const now = useNowFacts();
    useEffect(() => {
      if (now) now.final.current = press;
    });
    return null;
  }

  it("the registered press is called once for each press of the button", async () => {
    const press = vi.fn();
    drawn = await pressable(
      under(
        facts(true),
        <>
          <Card press={press} />
          <HomeDock dock={answer({ filled: FINAL })} />
        </>,
      ),
    );
    drawn.press(drawn.button("Make results final"));
    expect(press).toHaveBeenCalledTimes(1);
  });

  it("with none registered the press does nothing and throws nothing", async () => {
    drawn = await pressable(
      under(
        facts(true),
        <>
          <Card press={null} />
          <HomeDock dock={answer({ filled: FINAL })} />
        </>,
      ),
    );
    expect(() => drawn!.press(drawn!.button("Make results final"))).not.toThrow();
  });
});

describe("it comes late, and brings no sheet", () => {
  it("the page takes it from the shim, which names the part and nothing else of it", () => {
    const shim = readSource("src/components/home/HomeDockLazy.tsx");
    expect(shim).toContain('dynamic(() => orNeedsSignal(() => import("./HomeDock").then((m) => m.HomeDock)))');
    expect(shim).not.toMatch(/\.css["']/);
    const page = readSource("src/app/(app)/dashboard/page.tsx");
    expect(page).toContain('import { HomeDock } from "@/components/home/HomeDockLazy";');
    expect(page).not.toMatch(/from "@\/components\/home\/HomeDock"/);
    expect(page.replace(/\s+/g, " ")).toContain("dock={homeDockSays ? <HomeDock dock={homeDockSays} /> : null}");
    expect(readSource("src/components/home/HomeDock.tsx")).not.toMatch(/\.css["']/);
  });
});

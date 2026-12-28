import { useEffect, type ComponentProps, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { act, pressable } from "./pressable";
import { readSource } from "./source";
import type { HomeDock as HomeDockAnswer } from "@/lib/domain/home-dock";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import type { PublishDialog } from "@/components/next/NowPress";

vi.mock("@/app/actions/tournament", () => ({ publishToPlayers: async () => ({ ok: true }) }));
// The console's link, as an anchor with the class and the address it was given, in that order: the document a press is made in
// here (`pressable`) has no router. The preview a link keeps is `RoomLink`'s own test.
vi.mock("@/components/RoomLink", () => ({ default: ({ className, href, children, ...rest }: ComponentProps<"a">) => <a className={className} href={href} {...rest}>{children}</a> }));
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
const html = (dock: HomeDockAnswer, publish: PublishDialog | null = facts(true)) => renderToStaticMarkup(under(publish, <HomeDock dock={dock} openPublish={false} />));
const primaries = (markup: string) => (markup.match(/class="(?:[^"]* )?(?:c-primary|btn-primary)(?: [^"]*)?"/g) ?? []).length;

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  drawn?.close();
  drawn = null;
  vi.unstubAllGlobals();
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
          <HomeDock dock={answer({ filled: FINAL })} openPublish={false} />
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
          <HomeDock dock={answer({ filled: FINAL })} openPublish={false} />
        </>,
      ),
    );
    expect(() => drawn!.press(drawn!.button("Make results final"))).not.toThrow();
  });
});

describe("the outlined Publish, pressed while the machine refuses, opens the box stopped (the design's U6; review 3, M2)", () => {
  const SUMMARY = { eventId: "zz-dock-event", name: "zz Dock Winter Medal", dates: "", course: "zz Heathfold Old", overall: "Stroke play", players: 4, flights: 0, rounds: 1 };
  const STOPPED = { says: "zz nobody is entered yet.", wayOut: { says: "Open Entries", href: "/registration" } };
  /** The box's facts whole, as the layout hands them where the new Home is shown: the lists of today's box, and the look's answer. */
  const stoppedFacts = {
    label: LAUNCH_WORDS.act,
    summary: SUMMARY,
    launchOpen: { warnings: [], stepsOpen: 0, steps: 6 },
    lists: { fixed: [{ scope: "details", label: "Details", says: "" }], players: [], open: null },
    drawn: null,
    enabled: false,
    refusal: STOPPED.says,
    wayOut: STOPPED.wayOut,
    box: { lines: [], stopped: STOPPED },
  } as unknown as PublishDialog;

  it("the press loads the box into the theme's wrapper: the reason, the way out as a link, and no Publish button", async () => {
    // The box's keyboard rule asks what an element is as it leaves; the document a press is made in here has no such class.
    if (typeof HTMLElement === "undefined") vi.stubGlobal("HTMLElement", class {});
    drawn = await pressable(under(stoppedFacts, <HomeDock dock={answer({ filled: link("Open Event details", "/event"), second: [PUBLISH] })} openPublish={false} />));
    // Where the club's colours are set: the box is mounted there (`themed()`), never inside the room.
    const theme = drawn.box.ownerDocument.createElement("div");
    Object.assign(drawn.box.ownerDocument, { getElementById: (id: string) => (id === "club-theme" ? theme : null) });
    const inBox = (is: (n: (typeof theme)) => boolean) => theme.all().filter((n) => n.nodeType === 1 && is(n));
    const buttons = () => inBox((n) => n.nodeName === "BUTTON").map((n) => n.textContent.trim());

    drawn.press(drawn.button(LAUNCH_WORDS.act));
    // The dialog and its look come by `import()`: wait for the box's own quiet button, never for a time.
    for (let i = 0; i < 300 && !buttons().includes("Not yet"); i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 10))));

    expect(buttons(), "CONTROL: the box in the card's look was drawn").toContain("Not yet");
    const stopped = inBox((n) => n.hasAttribute("data-box-stopped"));
    expect(stopped.map((n) => n.textContent)).toEqual([STOPPED.says]);
    const out = inBox((n) => n.nodeName === "A" && n.hasAttribute("data-box-way-out"));
    expect(out.map((n) => [n.textContent.trim(), n.getAttribute("href")])).toEqual([["Open Entries", "/registration"]]);
    expect(buttons(), "a stopped box offers Publish").not.toContain(LAUNCH_WORDS.act);
    expect(buttons().some((said) => said.includes("Publish")), "a stopped box has a button that publishes").toBe(false);
    // The room still holds its one outlined Publish and its filled link: the box is not inside it.
    expect(drawn.button(LAUNCH_WORDS.act).getAttribute("data-home-second")).toBe("publish");
  });
});

describe("sent here to publish from another event's line (`?job=publish`)", () => {
  const SUMMARY = { eventId: "zz-dock-event", name: "zz Dock Winter Medal", dates: "", course: "zz Heathfold Old", overall: "Stroke play", players: 4, flights: 0, rounds: 1 };
  const willing = {
    label: LAUNCH_WORDS.act,
    summary: SUMMARY,
    launchOpen: { warnings: [], stepsOpen: 0, steps: 6 },
    lists: { fixed: [], players: [], open: null },
    drawn: null,
    enabled: true,
    refusal: null,
    wayOut: null,
    box: { lines: [{ key: "players", label: "Players", value: "4 confirmed", lit: false, change: null }], stopped: null },
  } as unknown as PublishDialog;
  const refused = { ...willing, enabled: false, refusal: "zz nobody is entered yet.", box: { lines: [], stopped: { says: "zz nobody is entered yet.", wayOut: null } } } as unknown as PublishDialog;

  /** What the browser holds of this page, by which Back finds it again. */
  const PAGES_OWN = { zz: "this page" };
  /** She arrives: the Dock is drawn with the job on the address. Hands back what stands in the theme's wrapper and the addresses written. */
  const arrive = async (publish: PublishDialog | null, openPublish: boolean, times = 1, address = "/dashboard?stepper=1&build=1&job=publish#top") => {
    if (typeof HTMLElement === "undefined") vi.stubGlobal("HTMLElement", class {});
    const written: string[] = [];
    const place = { href: `https://zz.example.invalid${address}` };
    vi.stubGlobal("location", place);
    vi.stubGlobal("history", {
      state: PAGES_OWN,
      replaceState: (kept: unknown, __: string, to: string) => {
        expect(kept, "the browser's own record of the page is lost, and Back to it leaves the screen where it was").toBe(PAGES_OWN);
        written.push(to);
        place.href = `https://zz.example.invalid${to}`;
      },
    });
    let theme: Awaited<ReturnType<typeof pressable>>["box"] | null = null;
    /** Stands before the Dock, so the place the box is mounted in is there when the Dock arrives. */
    function Themed() {
      useEffect(() => {
        if (theme) return;
        const at = document.createElement("div") as unknown as NonNullable<typeof theme>;
        theme = at;
        Object.assign(document, { getElementById: (id: string) => (id === "club-theme" ? at : null) });
      }, []);
      return null;
    }
    const dock = <HomeDock dock={answer({ filled: PUBLISH })} openPublish={openPublish} />;
    drawn = await pressable(under(publish, <><Themed />{dock}</>));
    for (let i = 1; i < times; i += 1) drawn.show(under(publish, <><Themed />{dock}</>));
    const all = () => theme!.all().filter((n) => n.nodeType === 1);
    const quiet = () => all().filter((n) => n.nodeName === "BUTTON" && n.textContent.trim() === "Not yet").length;
    const settle = async (until: () => boolean, tries: number) => {
      for (let i = 0; i < tries && !until(); i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    };
    return { written, all, quiet, settle };
  };

  it("the machine allows it: one box, the Dock's own with its lines, and the word is off the address, the preview kept", async () => {
    const { written, all, quiet, settle } = await arrive(willing, true, 3);
    await settle(() => quiet() > 0, 300);
    expect(quiet(), "no box opened on arrival, or more than one").toBe(1);
    expect(all().filter((n) => n.hasAttribute("data-box-lines")), "the box is not in the Dock's look").toHaveLength(1);
    expect(written, "the word was not taken off the address, once").toEqual(["/dashboard?stepper=1&build=1#top"]);
  });

  it("the machine refuses, or no box was handed down: nothing opens, and the word goes all the same", async () => {
    for (const publish of [refused, null]) {
      const { written, all, settle } = await arrive(publish, true);
      await settle(() => all().length > 0, 20);
      expect(all(), "a box opened over a refusal").toEqual([]);
      expect(written).toEqual(["/dashboard?stepper=1&build=1#top"]);
      drawn?.close();
      drawn = null;
    }
  });

  it("she comes Back to it: the page still says she was sent here, the address no longer does, and no box opens a second time", async () => {
    const { written, all, settle } = await arrive(willing, true, 1, "/dashboard?stepper=1&build=1#top");
    await settle(() => all().length > 0, 20);
    expect(all(), "the box opened again on the way Back").toEqual([]);
    expect(written).toEqual([]);
  });

  it("not sent here to publish: nothing opens and the address is not touched", async () => {
    const { written, all, settle } = await arrive(willing, false);
    await settle(() => all().length > 0, 20);
    expect(all()).toEqual([]);
    expect(written).toEqual([]);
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
    expect(page.replace(/\s+/g, " ")).toContain("dock={homeDockSays ? <HomeDock dock={homeDockSays} openPublish={openJob === \"publish\"} /> : null}");
    expect(readSource("src/components/home/HomeDock.tsx")).not.toMatch(/\.css["']/);
  });
});

import { useEffect, type ComponentProps, type ReactNode } from "react";
import type { NextAction } from "@/lib/domain/tournament-status";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { aPageNextOpened } from "./next-history";
import { act, pressable } from "./pressable";
import { readSource } from "./source";
import type { HomeDock as HomeDockAnswer } from "@/lib/domain/home-dock";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import type { PublishDialog } from "@/components/next/NowPress";

/** What the club answers a completion with: changed by the row that has it refuse. */
const club = vi.hoisted(() => ({
  answer: { ok: true } as { ok: boolean; error?: string; wayOut?: { says: string; href: string } },
  asked: [] as unknown[][],
  /** While set, the club has not answered yet. */
  wait: null as Promise<void> | null,
}));
vi.mock("@/app/actions/first-place", () => ({ settleFirstPlace: vi.fn() }));
vi.mock("@/app/actions/tournament", () => ({
  publishToPlayers: async () => ({ ok: true }),
  setEventStatus: async (...sent: unknown[]) => {
    club.asked.push(sent);
    await club.wait;
    return club.answer;
  },
}));
// The console's link, as an anchor with the class and the address it was given, in that order: the document a press is made in
// here (`pressable`) has no router. The preview a link keeps is `RoomLink`'s own test.
vi.mock("@/components/RoomLink", () => ({ default: ({ className, href, children, ...rest }: ComponentProps<"a">) => <a className={className} href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }));

const { HomeDock } = await import("@/components/home/HomeDock");
const { NowFactsProvider } = await import("@/components/next/now-facts");

/**
 * HOME'S DOCK DRAWS THE RULE'S ANSWER AND GIVES ITS TWO PRESSES THEIR HANDS (K7, H2 step 5; U6 of the design of 28 Dec 2026).
 *
 * Which press is which is `homeDock`'s (`domain/__tests__/home-dock.test.ts`). Here: what is drawn for an answer, that a press
 * with no hands is not drawn, that "Make results final" asks first in a box of its own outside the room and says the club's
 * refusal in the Dock's own line (H4), and that nothing with a box stands around the dock (it sticks only inside its parent).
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
/** What a completion is pressed with, as the page hands it; and the machine's completion, willing. */
const MOVES = { eventId: "zz-dock-event", name: "zz Dock Winter Medal", completed: false, deletesOnComplete: false, firstPlaces: [], canSettle: true };
const COMPLETE: NextAction = { kind: "complete", label: "Make results final", href: "/dashboard", roundId: null, enabled: true, disabledBecause: null, wayOut: null, asks: null };
const html = (dock: HomeDockAnswer, publish: PublishDialog | null = facts(true)) => renderToStaticMarkup(under(publish, <HomeDock dock={dock} open={null} final={COMPLETE} moves={MOVES} />));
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
    expect(src).toMatch(/<\/RoomWithNoRows> \{box\} \{moves\.boxes\} <\/div>/);
    // The boxes that make the results final are mounted where the Publish box is: the one path is handed that place.
    expect(src).toContain("useStatusMoves(moveFacts, themed)");
    // The box is mounted by the one piece of code every press calls, from the facts the layout handed down.
    expect(src).toContain("usePublishPress(facts?.publish ?? null, facts?.previewMode ?? null)");
    expect(src).not.toMatch(/createPortal|LaunchConfirm|position: ?"fixed"/);
  });
});

describe("Make results final is the Dock's own press: it asks first outside the room, and a refusal is said in the Dock's line (H4)", () => {
  /** The Dock with the completion as its filled press, and the place the boxes are mounted in. */
  const withFinal = async (final: NextAction | null, dock: HomeDockAnswer = answer({ filled: FINAL })) => {
    if (typeof HTMLElement === "undefined") vi.stubGlobal("HTMLElement", class {});
    club.asked.length = 0;
    drawn = await pressable(under(facts(true), <HomeDock dock={dock} open={null} final={final} moves={MOVES} />));
    const theme = drawn.box.ownerDocument.createElement("div");
    Object.assign(drawn.box.ownerDocument, { getElementById: (id: string) => (id === "club-theme" ? theme : null) });
    const inTheme = (is: (n: typeof theme) => boolean) => theme.all().filter((n) => n.nodeType === 1 && is(n));
    const settle = async (until: () => boolean) => {
      for (let i = 0; i < 300 && !until(); i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    };
    return { theme, inTheme, settle };
  };
  const asks = (n: { getAttribute: (k: string) => string | null }) => n.getAttribute("role") === "dialog" || n.getAttribute("role") === "alertdialog";
  const confirms = (n: { nodeName: string; textContent: string }) => n.nodeName === "BUTTON" && n.textContent.trim() === "Make results final";

  it("pressed, it sends nothing yet: the confirmation opens where the club's colours are set, never inside the room", async () => {
    const { inTheme, settle } = await withFinal(COMPLETE);
    expect(inTheme(asks), "CONTROL: nothing is open before the press").toEqual([]);
    drawn!.press(drawn!.button("Make results final"));
    await settle(() => inTheme(asks).length > 0);
    expect(inTheme(asks)).toHaveLength(1);
    expect(drawn!.box.all().filter((n) => n.nodeType === 1 && asks(n)), "a box inside Home's room is placed against the room").toEqual([]);
    expect(club.asked, "the club was asked before she confirmed").toEqual([]);
  });

  it("confirmed, the club is sent the event on this screen; refused, its sentence is the Dock's own alert over the button, which stays", async () => {
    club.answer = { ok: false, error: "zz 2 results are still waiting to be signed off." };
    const { inTheme, settle } = await withFinal(COMPLETE);
    drawn!.press(drawn!.button("Make results final"));
    await settle(() => inTheme(confirms).length > 0);
    drawn!.press(inTheme(confirms)[0]);
    const refusal = () => drawn!.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("data-room-state") === "refused");
    await settle(() => refusal().length > 0);
    club.answer = { ok: true };
    expect(club.asked.map((sent) => sent.slice(0, 2))).toEqual([["zz-dock-event", "completed"]]);
    expect(refusal().map((n) => [n.getAttribute("role"), n.textContent.trim()])).toEqual([["alert", "zz 2 results are still waiting to be signed off."]]);
    expect(inTheme(asks), "the box stayed open over the refusal").toEqual([]);
    expect(drawn!.button("Make results final").getAttribute("class"), "the button that was pressed is gone").toBe("c-primary");
  });

  it("refused with a way out, the link stands under the sentence and goes with the next press; with none, no link is drawn (L3)", async () => {
    const wayOut = { says: "Open Score entry", href: "/entry" };
    club.answer = { ok: false, error: "zz 2 results are still waiting to be signed off.", wayOut };
    const { inTheme, settle } = await withFinal(COMPLETE);
    const refusal = () => drawn!.box.all().filter((n) => n.nodeType === 1 && n.getAttribute("data-room-state") === "refused");
    const links = () => refusal().flatMap((r) => r.all().filter((n) => n.nodeName === "A").map((n) => [n.textContent.trim(), n.getAttribute("href")]));
    const confirm = async () => {
      drawn!.press(drawn!.button("Make results final"));
      await settle(() => inTheme(confirms).length > 0);
      expect(refusal(), "the last refusal stood through a new press").toEqual([]);
      drawn!.press(inTheme(confirms)[0]);
      await settle(() => refusal().length > 0);
    };
    await confirm();
    expect(links()).toEqual([[wayOut.says, wayOut.href]]);
    club.answer = { ok: false, error: "zz not now." };
    await confirm();
    club.answer = { ok: true };
    expect(refusal().map((n) => n.textContent.trim())).toEqual(["zz not now."]);
    expect(links(), "a way out that is not this refusal's").toEqual([]);
  });

  it("after the yes to a round nobody played, the Dock's button is at work until the club answers, filled or outlined, and a second press opens nothing (L1)", async () => {
    for (const as of ["filled", "outlined"] as const) {
      let answerNow = () => {};
      club.wait = new Promise<void>((r) => (answerNow = r));
      const dock = answer(as === "filled" ? { filled: FINAL } : { filled: link("Open score entry", "/entry"), second: [FINAL] });
      const { inTheme, settle } = await withFinal({ ...COMPLETE, asks: "zz Round 2 was never played." }, dock);
      drawn!.press(drawn!.button("Make results final"));
      const anyway = () => inTheme((n) => n.nodeName === "BUTTON" && n.textContent.trim() === "Make results final");
      await settle(() => anyway().length > 0);
      drawn!.press(anyway()[0]);
      await settle(() => club.asked.length > 0);
      const buttons = () => drawn!.box.all().filter((n) => n.nodeName === "BUTTON");
      expect(club.asked, `CONTROL, ${as}: the club was sent it once`).toHaveLength(1);
      expect(buttons().map((n) => [n.textContent.trim(), n.getAttribute("aria-disabled"), n.getAttribute("aria-busy")]), as).toEqual([["Completing…", "true", "true"]]);
      drawn!.press(buttons()[0]);
      expect(inTheme(asks), `${as}: a second press opened a box`).toEqual([]);
      answerNow();
      club.wait = null;
      await settle(() => buttons()[0]?.textContent.trim() === "Make results final");
      expect(buttons().map((n) => [n.textContent.trim(), n.getAttribute("aria-disabled")]), as).toEqual([["Make results final", null]]);
      expect(club.asked).toHaveLength(1);
      drawn!.close();
      drawn = null;
    }
  });

  it("with no completion handed down the button is not drawn: never a press with no hands", () => {
    const out = renderToStaticMarkup(under(facts(true), <HomeDock dock={answer({ filled: FINAL })} open={null} final={null} moves={MOVES} />));
    expect(out).not.toContain("Make results final");
    expect(primaries(out)).toBe(0);
    expect(primaries(html(answer({ filled: FINAL }))), "CONTROL: handed one, it is the filled press").toBe(1);
  });

  it("sent here to make the results final: the Dock presses its own once, and takes the word off the address", async () => {
    if (typeof HTMLElement === "undefined") vi.stubGlobal("HTMLElement", class {});
    const page = aPageNextOpened("/dashboard?stepper=1&build=1&job=final");
    let theme: Awaited<ReturnType<typeof pressable>>["box"] | null = null;
    function Themed() {
      useEffect(() => {
        if (theme) return;
        const at = document.createElement("div") as unknown as NonNullable<typeof theme>;
        theme = at;
        Object.assign(document, { getElementById: (id: string) => (id === "club-theme" ? at : null) });
      }, []);
      return null;
    }
    drawn = await pressable(page.draw(under(facts(true), <><Themed /><HomeDock dock={answer({ filled: FINAL })} open="final" final={COMPLETE} moves={MOVES} /></>)));
    const open = () => theme!.all().filter((n) => n.nodeType === 1 && asks(n)).length;
    for (let i = 0; i < 300 && open() === 0; i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    expect(open(), "no box opened on arrival, or more than one").toBe(1);
    // A save on Home does not put it back, and Back to Home draws Home.
    const CLEAN = "/dashboard?stepper=1&build=1";
    expect(await page.after()).toEqual({ address: CLEAN, afterARefresh: CLEAN, backDrawsIt: true });
    expect(page.written).toEqual([CLEAN]);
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
    drawn = await pressable(under(stoppedFacts, <HomeDock dock={answer({ filled: link("Open Event details", "/event"), second: [PUBLISH] })} open={null} final={null} moves={MOVES} />));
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

  /** She arrives: the Dock is drawn with the job on the address. Hands back what stands in the theme's wrapper and what is true of the address. */
  const arrive = async (publish: PublishDialog | null, openPublish: boolean, times = 1, address = "/dashboard?stepper=1&build=1&job=publish#top") => {
    if (typeof HTMLElement === "undefined") vi.stubGlobal("HTMLElement", class {});
    const page = aPageNextOpened(address);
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
    const dock = <HomeDock dock={answer({ filled: PUBLISH })} open={openPublish ? "publish" : null} final={null} moves={MOVES} />;
    drawn = await pressable(page.draw(under(publish, <><Themed />{dock}</>)));
    for (let i = 1; i < times; i += 1) drawn.show(page.draw(under(publish, <><Themed />{dock}</>)));
    const all = () => theme!.all().filter((n) => n.nodeType === 1);
    const quiet = () => all().filter((n) => n.nodeName === "BUTTON" && n.textContent.trim() === "Not yet").length;
    const settle = async (until: () => boolean, tries: number) => {
      for (let i = 0; i < tries && !until(); i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    };
    return { written: page.written, after: page.after, all, quiet, settle };
  };

  it("the machine allows it: one box, the Dock's own with its lines, and the word is off the address, the preview kept", async () => {
    const { written, after, all, quiet, settle } = await arrive(willing, true, 3);
    await settle(() => quiet() > 0, 300);
    expect(quiet(), "no box opened on arrival, or more than one").toBe(1);
    expect(all().filter((n) => n.hasAttribute("data-box-lines")), "the box is not in the Dock's look").toHaveLength(1);
    // A save on Home does not put it back, and Back to Home draws Home.
    const CLEAN = "/dashboard?stepper=1&build=1#top";
    expect(await after()).toEqual({ address: CLEAN, afterARefresh: CLEAN, backDrawsIt: true });
    expect(written, "the word was not taken off the address, once").toEqual([CLEAN]);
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
    expect(page).toContain('import { HomeDock, HomeMore } from "@/components/home/HomeDockLazy";');
    expect(page).not.toMatch(/from "@\/components\/home\/HomeDock"/);
    expect(page.replace(/\s+/g, " ")).toContain("dock={homeDockSays && moveFacts ? <HomeDock dock={homeDockSays} open={openJob} final={finalMove} moves={moveFacts} /> : null}");
    // More, at the card's foot (H4), comes the same way, from the same shim.
    expect(shim).toContain('dynamic(() => orNeedsSignal(() => import("./HomeMore").then((m) => m.HomeMore)))');
    expect(page.replace(/\s+/g, " ")).toContain("more={homeMoreSays && moveFacts ? <HomeMore more={homeMoreSays} facts={moveFacts} /> : null}");
    expect(page).not.toMatch(/from "@\/components\/home\/HomeMore"/);
    expect(readSource("src/components/home/HomeMore.tsx")).not.toMatch(/\.css["']|createPortal|position: ?"fixed"/);
    expect(readSource("src/components/home/HomeDock.tsx")).not.toMatch(/\.css["']/);
  });
});

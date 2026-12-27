import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";
import { WIPE_ON_CLOSE } from "@/lib/domain/close-terms";
import { ACT_WORDS } from "@/lib/domain/event-next";
import { LAUNCH_LIST_HEADINGS, type LaunchLists } from "@/lib/domain/launch-lists";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

vi.mock("@/app/actions/tournament", () => ({ publishToPlayers: async () => ({ ok: true }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const { LaunchConfirm } = await import("@/components/launch/LaunchConfirm");
const { FinalConfirm, FINAL_SAYS, REOPEN_SAYS } = await import("@/components/launch/FinalConfirm");
const { PublishBoxLook, FinalBoxLook } = await import("@/components/launch/BoxLook");

/**
 * THE PUBLISH BOX AND THE BOXES THAT MAKE THE RESULTS FINAL, IN TWO LOOKS (K7 piece H3, 27 Dec 2026).
 *
 * The guarantee, in three parts:
 *   1. NO LOOK HANDED IN IS TODAY'S BOX, to the word and the button: every screen today hands none, so nobody's box changes.
 *   2. THE LOOK HANDED IN DRAWS THE SAME FACTS: the same role and name, the same lists under the same headings, the same sentences,
 *      and the one changed word, "Not yet", where today's says "Cancel".
 *   3. NOTHING IS SENT THE NEW LOOK UNTIL IT IS OPENED: no file imports `BoxLook` or its sheet at the top; it is loaded when pressed.
 *
 * Every name is invented.
 */

const NAME = "zz Box Winter Medal";
const SUMMARY = { eventId: "zz-box-event", name: NAME, dates: "Sat 16 Jan", course: "zz Heathfold Old", overall: "Stroke play", players: 38, flights: 0, rounds: 1 };
const WARNING = { says: "Round 1 has no tee sheet.", fix: "Make it on Tee times & draw", href: "/tee-sheet", screen: "Tee times & draw", afterLaunch: "open" as const };
const LISTS: LaunchLists = {
  fixed: [{ scope: "details", label: "Details", says: "" }],
  players: [{ key: "teeTimes", text: "All 38 players are sent their tee time." }],
  open: { rows: [WARNING], alsoOpen: [] },
};
const OPEN = { warnings: [WARNING], stepsOpen: 1, steps: 6 };
const LINES = [
  { label: "Players", value: "38 confirmed", change: { says: "Change", href: "/players" } },
  { label: "Ties", value: "Countback", change: null },
];

const clean = (html: string) => html.replace(/<!-- -->/g, "");
/** The box without the sheet it sends beside itself: a class named in a rule is not a class drawn. */
const drawn = (html: string) => clean(html).replace(/<style>[\s\S]*?<\/style>/g, "");
const presses = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
const count = (html: string, part: string) => html.split(part).length - 1;
/** What a screen reader is told an element says: its text, tags taken out. */
const saidBy = (html: string, id: string) => (html.match(new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</(?:h2|div)>`))?.[1] ?? "").replace(/<[^>]+>/g, "");

const publishBox = (over: Partial<ComponentProps<typeof LaunchConfirm>> = {}) =>
  renderToStaticMarkup(<LaunchConfirm summary={SUMMARY} launchOpen={OPEN} lists={LISTS} onClose={() => {}} {...over} />);

describe("the Publish box with no look handed in is today's", () => {
  const html = clean(publishBox());
  it("is the old dialog: its class, its name, Cancel and then the act", () => {
    expect(html).toContain('class="dialog-backdrop"');
    expect(html).toContain('class="dialog"');
    expect(saidBy(html, "launch-dialog-title")).toBe(`Publish “${NAME}” to players?`);
    expect(presses(html)).toEqual(["Cancel", LAUNCH_WORDS.act]);
  });
  it("wears nothing of the new look and sends no sheet", () => {
    expect(html).not.toContain("data-look");
    expect(html).not.toContain("<style");
    expect(html).not.toContain("bx-");
    expect(html).not.toContain("Not yet");
  });
  it("lines handed in are not drawn in today's box: they are the new look's", () => {
    expect(clean(publishBox({ lines: LINES }))).not.toContain("38 confirmed");
  });
});

describe("the Publish box in the look handed in", () => {
  const sent = clean(publishBox({ look: PublishBoxLook, lines: LINES }));
  const html = drawn(sent);
  it("is one dialog, modal, named as today's is, and wears the card's look once", () => {
    expect(count(html, 'role="dialog"')).toBe(1);
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="launch-dialog-title"');
    expect(saidBy(html, "launch-dialog-title")).toBe(`Publish “${NAME}” to players?`);
    expect(count(html, 'data-look="card"')).toBe(1);
    expect(html).not.toContain('class="dialog"');
  });
  it("sends its own sheet beside itself, once, and every rule of it is the look's", () => {
    expect(count(sent, "<style>")).toBe(1);
    expect(sent).toContain('[data-look="card"] .bx-box');
  });
  it("the band is the day and the course over the event's name", () => {
    expect(html).toContain('<p class="bx-kicker">Sat 16 Jan · zz Heathfold Old</p>');
  });
  it("the quiet press is Not yet, then the act, last", () => {
    expect(presses(html)).toEqual(["Not yet", LAUNCH_WORDS.act]);
    expect(html).not.toContain("Cancel");
  });
  it("draws each line handed in, and Change only where the line has one", () => {
    expect(html).toContain("<dt>Players</dt><dd>38 confirmed</dd>");
    expect(html).toContain("<dt>Ties</dt><dd>Countback</dd>");
    expect(count(html, 'class="bx-change"')).toBe(1);
    expect(html).toMatch(/<a [^>]*href="\/players"[^>]*>Change<span class="sr-only"> Players<\/span><\/a>/);
  });
  it("says the three lists under today's headings, and today's sentence", () => {
    for (const k of ["fixed", "players", "open"] as const) {
      expect(html, k).toContain(`data-launch-list="${k}"`);
      expect(html, k).toContain(`aria-label="${LAUNCH_LIST_HEADINGS[k]}"`);
    }
    expect(html).toContain("All 38 players are sent their tee time.");
    expect(html).toContain("Publishing opens scoring and fixes the set-up. After that, one part at a time changes with a committee correction.");
    expect(html).toContain("1 of 6 setup steps still open — you can publish without it.");
    expect(html).toContain("Round 1 has no tee sheet.");
    expect(html).toMatch(/<a [^>]*href="\/tee-sheet"[^>]*>Make it on Tee times &amp; draw<\/a> — you can still do this after publishing\./);
  });
  it("nothing open, nothing said about it; the card's box (no lists) says what players see and what is open", () => {
    const none = drawn(publishBox({ look: PublishBoxLook, lists: { ...LISTS, open: null }, launchOpen: { warnings: [], stepsOpen: 0, steps: 6 } }));
    expect(none).not.toContain('data-launch-list="open"');
    const card = drawn(publishBox({ look: PublishBoxLook, lists: null, players: LISTS.players }));
    expect(card).toContain('data-launch-list="players"');
    expect(card).toContain('data-launch-list="open"');
    expect(card).not.toContain('data-launch-list="fixed"');
  });
  it("no lines handed in draws no empty list", () => {
    expect(drawn(publishBox({ look: PublishBoxLook }))).not.toContain("data-box-lines");
  });
});

const finalBox = (over: Partial<ComponentProps<typeof FinalConfirm>> = {}) =>
  renderToStaticMarkup(
    <FinalConfirm
      name={NAME}
      askingUnplayed=""
      confirmingDelete={false}
      confirmingStatus={null}
      askingFirst={false}
      pending={false}
      deletesOnComplete={false}
      firstPlace={<p data-first-place="">First place: Kit Rowan, on countback.</p>}
      onShutUnplayed={() => {}}
      onCompleteAnyway={() => {}}
      onShutDelete={() => {}}
      onCompleteIt={() => {}}
      onShutStatus={() => {}}
      onConfirmStatus={() => {}}
      {...over}
    />,
  );
const ASKED = "Round 2 has no scores. Completing closes it as not played.";

describe("the boxes that make the results final, with no look handed in, are today's", () => {
  it("nothing open draws nothing", () => {
    expect(finalBox()).toBe("");
    expect(finalBox({ look: FinalBoxLook })).toBe("");
  });
  it("the confirmation: Cancel, then the act; and Reopen's own", () => {
    const html = clean(finalBox({ confirmingStatus: "completed" }));
    expect(html).toContain('class="dialog"');
    expect(html).not.toContain("data-look");
    expect(saidBy(html, "status-dialog-title")).toBe(`Complete “${NAME}”?`);
    expect(presses(html)).toEqual(["Cancel", ACT_WORDS.final]);
    expect(html).toContain(FINAL_SAYS);
    expect(presses(clean(finalBox({ confirmingStatus: "live" })))).toEqual(["Cancel", "Reopen tournament"]);
  });
  it("the unplayed rounds and the plan's terms keep their presses", () => {
    expect(presses(clean(finalBox({ askingUnplayed: ASKED })))).toEqual(["Keep playing", "Complete anyway"]);
    expect(presses(clean(finalBox({ confirmingDelete: true, deletesOnComplete: true })))).toEqual(["Cancel", "Complete it"]);
  });
});

describe("the boxes that make the results final, in the look handed in", () => {
  const look = (over: Partial<ComponentProps<typeof FinalConfirm>>) => drawn(finalBox({ look: FinalBoxLook, ...over }));
  it("the confirmation asks (an alertdialog), is named and described as today's, and says Not yet, then the act", () => {
    const html = look({ confirmingStatus: "completed" });
    expect(count(html, 'role="alertdialog"')).toBe(1);
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-describedby="status-dialog-body"');
    expect(saidBy(html, "status-dialog-title")).toBe(`Complete “${NAME}”?`);
    expect(html).toContain(FINAL_SAYS);
    expect(html).toContain("First place: Kit Rowan, on countback.");
    expect(presses(html)).toEqual(["Not yet", ACT_WORDS.final]);
    expect(count(html, 'data-look="card"')).toBe(1);
  });
  it("Reopen says what going back does, and asks nobody who won", () => {
    const html = look({ confirmingStatus: "live" });
    expect(saidBy(html, "status-dialog-title")).toBe(`Reopen “${NAME}”?`);
    expect(html).toContain(REOPEN_SAYS);
    expect(html).not.toContain("data-first-place");
    expect(presses(html)).toEqual(["Not yet", "Reopen tournament"]);
  });
  it("the unplayed rounds keep the server's question and their own two presses", () => {
    const html = look({ askingUnplayed: ASKED });
    expect(html).toContain(ASKED);
    expect(html).toContain('aria-labelledby="complete-unplayed-title"');
    expect(presses(html)).toEqual(["Keep playing", "Complete anyway"]);
    expect(html).toContain("data-first-place");
    // On the free plan the next box asks who won, so this one does not.
    expect(look({ askingUnplayed: ASKED, deletesOnComplete: true })).not.toContain("data-first-place");
  });
  it("the plan's terms: the way to keep it first, the terms word for word, the report to take away, then the press", () => {
    const html = look({ confirmingDelete: true, deletesOnComplete: true, keepOffer: "The Club plan keeps every event." });
    const at = (part: string) => html.indexOf(part);
    expect(at("Want to keep it? The Club plan keeps every event.")).toBeGreaterThan(-1);
    expect(html).toContain('href="/organization#plan"');
    expect(at(WIPE_ON_CLOSE.slice(0, 20))).toBeGreaterThan(at("Want to keep it?"));
    expect(html).toMatch(/<a [^>]*href="\/reports\/final"[^>]*>Open the final report<\/a>/);
    expect(html).toMatch(/<a [^>]*href="\/reports"[^>]*>Go to Reports<\/a>/);
    expect(at("Complete it")).toBeGreaterThan(at("Go to Reports"));
    expect(presses(html)).toEqual(["Not yet", "Complete it"]);
  });
  it("while the play-off question is open the box's own presses are put away", () => {
    expect(presses(look({ confirmingStatus: "completed", askingFirst: true }))).toEqual([]);
  });
});

describe("nobody is sent the new look until a box in it is opened", () => {
  const ROOT = process.cwd();
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return name === "__tests__" ? [] : files(full);
      return /\.tsx?$/.test(name) ? [relative(ROOT, full).split("\\").join("/")] : [];
    });
  /** A file that brings the look, or its sheet, with itself: an import at the top. `import type` brings nothing. */
  const brings = (src: string) => /^import (?!type )[^;]*from "[^"]*\/(?:BoxLook|box-sheet)";/m.test(src);
  const OWN = ["src/components/launch/BoxLook.tsx"];

  it("no file imports BoxLook or its sheet at the top: it is loaded when the box is pressed", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const all = files(join(ROOT, "src"));
    expect(all.length).toBeGreaterThan(500);
    expect(all.filter((f) => !OWN.includes(f) && brings(readSource(f)))).toEqual([]);
  });
  it("CONTROL: an import at the top is found, a type's is not, and the look does bring its own sheet", () => {
    expect(brings('import { PublishBoxLook } from "../launch/BoxLook";')).toBe(true);
    expect(brings('import { BOX_CSS } from "./box-sheet";')).toBe(true);
    expect(brings('import type { PublishBoxParts } from "./LaunchConfirm";')).toBe(false);
    expect(brings(readSource("src/components/launch/BoxLook.tsx"))).toBe(true);
  });
  it("the two boxes take the look as a hand-in and name no look of their own", () => {
    for (const f of ["LaunchConfirm", "FinalConfirm"]) {
      const src = readSource(`src/components/launch/${f}.tsx`);
      expect(src, f).toMatch(/look\?: ComponentType<(?:Publish|Final)BoxParts> \| null;/);
      expect(src, f).toMatch(/look: Look = null,/);
      expect(src, f).not.toContain("CardLook");
      expect(src, f).not.toContain("BOX_CSS");
    }
  });
  it("the status card, which is today's Home, hands neither box a look", () => {
    const src = readSource("src/components/LifecycleBar.tsx");
    expect(src).toContain("<FinalConfirm");
    expect(src).toContain("<LaunchConfirm");
    expect(src).not.toMatch(/\blook=/);
  });
});

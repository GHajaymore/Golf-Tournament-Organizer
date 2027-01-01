import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HOME_ASIDE_WORDS, HomeAside } from "@/components/home/HomeAside";
import { HOME_CSS } from "@/components/home/home-sheet";
import type { NextLine } from "@/lib/domain/needs-you-now";
import { readSource } from "./source";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/actions/auth", () => ({ enterTournament: vi.fn(async () => {}) }));

const { WhatsNext } = await import("@/components/NeedsYouNow");

/**
 * HOME'S ASIDE AND THE TWO-COLUMN ROOM (K7 piece H6), switched off.
 *
 * The guarantee: the three parts are today's cards, each drawn ONCE, in the aside while Home's card is drawn for the staff and
 * where it always was otherwise; the list of other events has one name in either place; and the aside goes beside the card by
 * the width of Home's own room, never the window's. Every name is invented.
 */

const count = (html: string, part: string) => html.split(part).length - 1;
const clean = (html: string) => html.replace(/<!-- -->/g, "");
const LINE: NextLine = {
  key: "entries",
  eventId: "zz-aside-other",
  eventName: "zz Aside Spring Medal",
  phase: "setting-up",
  phaseWord: "Setting up",
  text: "Entries are open.",
  action: null,
  href: null,
  quiet: true,
  due: "2027-03-06",
  roundId: null,
} as NextLine;

describe("the aside draws what it is handed, and nothing of its own", () => {
  it("nothing handed in is no aside at all: the card is never beside an empty column", () => {
    expect(renderToStaticMarkup(<HomeAside />)).toBe("");
    expect(renderToStaticMarkup(<HomeAside share={null} others={null} club={null} />)).toBe("");
  });

  it("three parts, in the design's order, each once: share, the other events, the club", () => {
    const html = renderToStaticMarkup(<HomeAside share={<i data-zz="share" />} others={<i data-zz="others" />} club={<i data-zz="club" />} />);
    for (const part of ["share", "others", "club"]) {
      expect(count(html, `data-zz="${part}"`), part).toBe(1);
      expect(count(html, `data-home-part="${part}"`), part).toBe(1);
    }
    const at = (part: string) => html.indexOf(`data-zz="${part}"`);
    expect(at("share")).toBeLessThan(at("others"));
    expect(at("others")).toBeLessThan(at("club"));
    expect(count(html, "<aside ")).toBe(1);
  });

  it("the share card is headed, the other events are a row that folds, and a part not handed in takes no room", () => {
    const html = renderToStaticMarkup(<HomeAside share={<i />} others={<i />} />);
    expect(html).toContain(`<h2 class="h-part-name" id="home-aside-share">${HOME_ASIDE_WORDS.share}</h2>`);
    expect(html).toContain('aria-labelledby="home-aside-share"');
    expect(html).toMatch(new RegExp(`<details class="h-part h-fold" data-home-part="others"><summary class="h-part-name">${HOME_ASIDE_WORDS.others}</summary>`));
    // Folded as it arrives: a phone opens it by a press, and the sheet stands it open from 600.
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).not.toContain('data-home-part="club"');
    expect(HOME_ASIDE_WORDS).toEqual({ share: "Share with players", others: "Your other events" });
  });
});

describe("the list of other events has one name, wherever it is drawn", () => {
  const list = (named?: string) => clean(renderToStaticMarkup(<WhatsNext jobs={[LINE]} mayAct openEventId="zz-aside-open" named={named} />));

  it("today's: the region and the card's kicker both say What's next", () => {
    const html = list();
    expect(html).toContain('aria-label="What&#x27;s next"');
    expect(count(html, "card-kicker")).toBe(1);
    expect(html).toContain("zz Aside Spring Medal");
  });

  it("in the aside: the region takes the aside's name and the card says no other, with the same lines", () => {
    const html = list(HOME_ASIDE_WORDS.others);
    expect(html).toContain(`aria-label="${HOME_ASIDE_WORDS.others}"`);
    expect(count(html, "card-kicker")).toBe(0);
    expect(html).not.toContain("next</span>");
    expect(html).toContain("zz Aside Spring Medal");
    expect(html).toContain("Entries are open.");
  });

  it("in the aside the name is said once: by the row that folds, over a list that draws none", () => {
    const html = clean(renderToStaticMarkup(<HomeAside others={<WhatsNext jobs={[LINE]} mayAct openEventId="zz-aside-open" named={HOME_ASIDE_WORDS.others} />} />));
    expect(count(html.replace(/aria-label="[^"]*"/g, ""), HOME_ASIDE_WORDS.others)).toBe(1);
  });
});

describe("the page draws each part once, in one of two places", () => {
  const page = readSource("src/app/(app)/dashboard/page.tsx");
  const flat = page.replace(/\s+/g, " ");

  it("the aside is only for the staff while Home's card is drawn", () => {
    expect(page).toContain("const asideOn = !!homeCard && isStaff;");
    expect(count(page, "<HomeAside")).toBe(1);
    expect(page).toContain("aside={asideOn ? <HomeAside share={shareCard} others={othersList} club={clubInAside} /> : null}");
    // The club's list draws nothing once the club is set up: it is then no part, so it cannot hold an empty aside open.
    expect(page).toContain("const clubInAside = orgSetup && !orgSetup.ready ? clubSetup : null;");
  });

  it("each of the three is made once, and drawn in its old place exactly when the aside is not", () => {
    for (const made of ["<ShareCard", "<WhatsNext", "<OrgSetupChecklist"]) expect(count(page, made), made).toBe(1);
    expect(page).toContain("{!asideOn && shareCard}");
    expect(page).toContain("{!asideOn && othersList}");
    expect(flat).toMatch(/\{clubSetup && !asideOn && \( <div style=\{\{ marginBottom: 16 \}\}>[\s\S]{0,40}\{clubSetup\} <\/div> \)\}/);
  });

  it("the list takes the aside's name only in the aside", () => {
    expect(page).toContain("named={asideOn ? HOME_ASIDE_WORDS.others : undefined}");
  });
});

describe("the aside goes beside the card by the width of Home's own room", () => {
  const css = HOME_CSS.replace(/\s+/g, " ");
  it("one column until the room is 960, then 248 beside, then 320 from 1140", () => {
    expect(css).toContain('[data-look="card"] .h-cols { display: grid; grid-template-columns: minmax(0, 1fr);');
    expect(css).toContain('@container h-room (min-width: 960px) { [data-look="card"] .h-cols { grid-template-columns: minmax(0, 680px) 248px; } }');
    expect(css).toContain('@container h-room (min-width: 1140px) { [data-look="card"] .h-cols { grid-template-columns: minmax(0, 760px) 320px; gap: 32px; } }');
    expect(css).toContain("container-name: h-room;");
  });
  it("it asks the room, never the window: no rule of Home's sheet reads the screen's width", () => {
    expect(HOME_CSS).not.toMatch(/@media[^{]*(?:min|max)-width/);
  });
  it("the folded row is 48 high under a finger, and stands open once the room is 600 wide", () => {
    expect(css).toMatch(/\[data-look="card"\] \.h-fold > summary \{[^}]*min-height: 48px;/);
    expect(css).toContain('@container h-room (min-width: 600px) { [data-look="card"] .h-fold::details-content { display: block; content-visibility: visible; }');
  });
  /** The text of the block that opens at `at`, braces matched: what is inside it and nothing after it. */
  const blockAt = (text: string, at: number) => {
    let depth = 0;
    for (let i = text.indexOf("{", at); i > -1 && i < text.length; i += 1) {
      if (text[i] === "{") depth += 1;
      else if (text[i] === "}") {
        depth -= 1;
        if (depth === 0) return text.slice(at, i + 1);
      }
    }
    return "";
  };
  it("the row is taken from the pointer only where the browser can stand the list open: an older one keeps a fold that works (M1)", () => {
    const at = css.indexOf("@supports selector(::details-content) {");
    expect(at, "the block that asks the browser first").toBeGreaterThan(-1);
    const block = blockAt(css, at);
    const rest = css.replace(block, "");
    expect(rest.length, "CONTROL: the block was cut out of the sheet").toBeLessThan(css.length - 200);
    // Both rules are inside it, under the room's 600...
    expect(block).toContain('@container h-room (min-width: 600px) { [data-look="card"] .h-fold::details-content {');
    expect(block).toMatch(/\[data-look="card"\] \.h-fold > summary \{[^}]*pointer-events: none; \}/);
    // ...and nothing outside it opens the list or takes the row's press away, at any width.
    expect(rest).not.toContain("::details-content");
    expect(rest).not.toContain("pointer-events");
    // The fold's row keeps its own mark there. Another list of Home's may have none.
    const unmarked = /\.h-fold[^{}]*\{[^}]*list-style: none/;
    expect(rest).not.toMatch(unmarked);
    expect(css, "CONTROL: inside the block it is taken off, so the search would see it").toMatch(unmarked);
    // Outside it the row is still a row to press: 48 high, with a pointer.
    expect(rest).toMatch(/\[data-look="card"\] \.h-fold > summary \{[^}]*min-height: 48px;[^}]*cursor: pointer; \}/);
    expect(blockAt("a { b { c } } d { e }", 0), "CONTROL: braces are matched").toBe("a { b { c } }");
  });
});

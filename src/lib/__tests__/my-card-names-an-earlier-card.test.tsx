import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me, MyRound } from "@/lib/services/me";

/**
 * A CARD STILL TO SIGN IS NAMED OVER WHATEVER MY CARD SHOWS (the review of #1777, 13 Dec 2026).
 *
 * My card opens on this week's round, so an earlier card has one way back to it: the line over the page. This week may
 * have no card to draw at all: a knockout match, a cut missed, a week marked out, a round closed, one the organizer
 * keeps. Each of those pages returned before the line. Here the page itself is drawn for each.
 */
const at = vi.hoisted(() => ({ round: {} as object, unsigned: null as object | null, onward: null as object | null, back: null as object | null, type: "Bracket Stage", format: "Match Play", entry: "players" }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirected to ${to}`); }, usePathname: () => "/me/card", useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) }));
vi.mock("@/lib/page-helpers", () => ({ requirePlayingViewer: async () => ({ eventId: "e", email: "zz-ann@example.invalid", role: "player", viewRole: "player", guest: null }) }));
vi.mock("@/lib/services/organization", async (orig) => ({ ...(await orig<object>()), cardBrand: async () => null, golfTermsForEvent: async () => ({ organizer: "organizer" }), formattingForEvent: async () => ({ locale: "en-US" }) }));
vi.mock("@/lib/services/tournament", async (orig) => ({
  ...(await orig<object>()),
  settingsOf: () => ({ scoreEntryBy: at.entry, scoreEntryWindow: "during", scoreConfirmation: "staff" }),
  loadEventState: async () => {
    const stages = [{ id: "q", position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 }, { id: "ko", position: 1, type: at.type, format: at.format, holes: 18, matchKeptBy: "", scoreInput: "" }];
    return { event: { id: "e", shape: "series" }, stages, playRounds: stages, dayRounds: [] };
  },
}));
vi.mock("@/lib/services/me", async (orig) => ({
  ...(await orig<object>()),
  meFor: async (): Promise<Partial<Me>> => ({ playerId: "ann", name: "Ann Zz", standing: null, round: { stageId: "ko", name: "the knockout", label: "Round 2", holes: 18, matches: [], ...at.round } as unknown as MyRound, otherCards: { onward: at.onward as never, unsigned: at.unsigned as never, back: at.back as never } }),
}));
const { default: Page } = await import("@/app/(player)/me/card/page");
const page = async () => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) })).replaceAll("&#x27;", "'").replaceAll("’", "'");

beforeEach(() => Object.assign(at, { round: {}, unsigned: { stageId: "q", name: "Round 1", finished: true }, onward: null, back: null, entry: "players" }));

const PAGES: Record<string, { set: () => void; says: string }> = {
  "a knockout match waiting": { set: () => {}, says: "Match play: no card of your own." },
  "a cut missed": { set: () => (at.round = { cutOut: "Round 1" }), says: "make the cut after Round 1" },
  "a round closed with nothing from them": { set: () => (at.round = { closedWithout: "Round 2" }), says: "has closed Round 2" },
  "a week they are out of": { set: () => (at.round = { outThisWeek: "Round 2" }), says: "not playing Round 2" },
  "scores the organizer enters": { set: () => (at.entry = "staff"), says: "are entered by the organizer" },
};
describe.each(Object.entries(PAGES))("%s", (_what, { set, says }) => {
  it("is what My card shows, with the card not signed named over it and the way to it", async () => {
    set();
    const html = await page();
    expect(html).toContain(says);
    expect(html).toContain("Round 1: your card isn't signed yet.");
    expect(html).toContain('href="/me/card?round=q"');
    expect(html.indexOf("isn't signed yet")).toBeLessThan(html.indexOf(says));
  });
  // The review of #1785: beaten at ten o'clock, he lands here, and the afternoon's medal was nowhere on the page.
  it("offers the afternoon's round over it, and the morning's with nothing in, saying nothing of a card this page has not got", async () => {
    set();
    Object.assign(at, { unsigned: null, onward: { stageId: "pm", name: "Round 3", ownCard: true, ready: false }, back: { stageId: "q", name: "Round 1", ownCard: true } });
    const html = await page();
    expect(html).toContain("You have no Round 1 card in.");
    expect(html).toContain('href="/me/card?round=q"');
    expect(html).toContain(">Round 3 is also today.<");
    expect(html).toContain('href="/me/card?round=pm"');
    expect(html.indexOf("Round 3 is also today.")).toBeLessThan(html.indexOf(says));
    expect(html.split("Your card in another round").length - 1, "one section holds both").toBe(1);
  });
  it("CONTROL: with nothing left to sign, nothing is said", async () => {
    set();
    at.unsigned = null;
    const html = await page();
    expect(html).toContain(says);
    expect(html).not.toContain("Your card in another round");
  });
});

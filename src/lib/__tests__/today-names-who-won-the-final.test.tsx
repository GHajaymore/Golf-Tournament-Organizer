import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_PLAYED, won } from "./cut-fixture";
import { seed } from "./medal-fixture";

/**
 * TODAY NAMES WHO WON THE FINAL (14 Dec 2026). The line at the top of a player's Today said the winner of the final was first,
 * and the Leaders list under it had the man he beat first: the list read the rounds' own table. The page itself is drawn here.
 *
 * BY HAND. The round robin of a1 to a4 leaves a4, a3, a2, a1 on three wins, two, one and none, and a3 beats a4 in the final.
 * The medal (`medal-fixture.ts`, net) leaves b1 66, b2 and a1 68; b2 beats b1.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const at = vi.hoisted(() => ({ email: "" }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirected to ${to}`); }, useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/me", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
// `next/font/local` exists inside a Next build only.
vi.mock("@/components/scoreboard-face", () => ({}));
vi.mock("@/lib/page-helpers", () => ({ requirePlayerViewer: async () => ({ eventId: "e", email: at.email, role: "player", viewRole: "player", guest: null }), guestIsWaiting: () => false }));
// What else is on the page, none of it about who is first. The alerts button is a component that waits, which a plain drawing cannot.
vi.mock("@/components/PushToggle", () => ({ PushToggle: () => null }));
vi.mock("@/lib/services/availability", async (orig) => ({ ...(await orig<object>()), availabilityFor: async () => ({ playerId: "", next: null, future: [], past: [], captainOf: [], asksPlayer: false }) }));
vi.mock("@/lib/services/announcements", async (orig) => ({ ...(await orig<object>()), announcementsFor: async () => [] }));
vi.mock("@/lib/services/club-events", async (orig) => ({ ...(await orig<object>()), clubEventsFor: async () => [] }));
vi.mock("@/lib/services/club-calendar", async (orig) => ({ ...(await orig<object>()), clubCommitmentsFor: async () => [] }));
vi.mock("@/lib/services/pairing", async (orig) => ({ ...(await orig<object>()), playWithFor: async () => null }));
vi.mock("@/lib/services/round-card", async (orig) => ({ ...(await orig<object>()), roundCardFor: async () => ({ known: false, card: { pars: [], yards: [], strokeIndex: [] } }) }));
vi.mock("@/lib/services/organization", async (orig) => ({ ...(await orig<object>()), golfTermsForEvent: async () => ({ organizer: "organizer" }), formattingForEvent: async () => ({ locale: "en-US", currency: "USD" }) }));

const { default: Today } = await import("@/app/(player)/me/page");

const FINAL = { type: "Single Match Stage", format: "Match Play", scoringBasis: "net", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) };
const DAY = new Date("2026-12-12T18:00:00Z");
function event(first: "singles" | "medal", winner: string, loser: string, row: object = {}) {
  seed(fake, { event: { format: "match" }, ...(first === "singles" ? { stage: { type: "Round Robin", format: "Match Play" } } : {}) });
  if (first === "singles") fake.db.Scorecard = [];
  fake.add("Stage", { id: "s1", eventId: "e", position: 1, holes: 18, handicapAllowance: 100, closedAt: DAY, ...FINAL });
  const match = (stageId: string, playerAId: string, playerBId: string, round: number, more: object = {}) =>
    fake.add("Match", { eventId: "e", stageId, groupId: "A", round, playerAId, playerBId, holes: won("A"), scoreStatus: "approved", ...more });
  if (first === "singles") ["a4", "a3", "a2", "a1"].forEach((a, i, all) => all.slice(i + 1).forEach((b, j) => match("s0", a, b, i + j + 1)));
  match("s1", winner, loser, 1, row);
}
/** The Leaders list as a screen reader says it: "1 you", "2 A4". */
async function page(who: string): Promise<string> {
  at.email = `${who}@example.invalid`;
  return renderToStaticMarkup(await Today()).split('aria-label="Leaders"')[1]?.split("</ol>")[0] ?? "";
}
async function leaders(who: string): Promise<string[]> {
  return (await page(who)).split("Position ").slice(1).map((row) => row.split(",", 2).join(""));
}

beforeEach(() => {
  fake.db.Match = [];
});

describe("the Leaders list on a player's Today", () => {
  it("has the winner of the final first and the player he beat second", async () => {
    event("singles", "a3", "a4");
    expect((await leaders("a3")).slice(0, 3)).toEqual(["1 you", "2 A4", "3 A2"]);
    expect((await leaders("a4")).slice(0, 3)).toEqual(["1 A3", "2 you", "3 A2"]);
    event("medal", "b2", "b1");
    expect((await leaders("b2")).slice(0, 3)).toEqual(["1 you", "2 B1", "3 A1"]);
  });

  it("and where the final was given up before a hole was played", async () => {
    event("singles", "a3", "a4", { holes: NOT_PLAYED, forfeitedBy: "a4" });
    expect((await leaders("a3")).slice(0, 2)).toEqual(["1 you", "2 A4"]);
  });

  it("numbers nobody while the final is still to be won, in the order the rounds left", async () => {
    event("singles", "a4", "a3", { holes: NOT_PLAYED, scoreStatus: "pending" });
    const drawn = await page("a3");
    expect(drawn).not.toContain("Position ");
    expect(drawn.split("Not ranked, ").slice(1, 4).map((row) => row.split(",")[0])).toEqual(["A4", "you", "A2"]);
  });

  it("CONTROL: the leader of the round robin who wins his final is first", async () => {
    event("singles", "a4", "a3");
    expect((await leaders("a3")).slice(0, 2)).toEqual(["1 A4", "2 you"]);
  });
});

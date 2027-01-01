import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";
import type { ScreenKey } from "@/lib/domain/console-merges";

vi.mock("@/app/actions/first-place", () => ({ settleFirstPlace: vi.fn() }));
vi.mock("@/app/actions/tournament", () => ({
  setEventStatus: async () => ({ ok: true }),
  publishToPlayers: async () => ({ ok: true }),
  setRoundClosed: async () => ({ ok: true }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/actions/auth", () => ({ enterTournament: vi.fn(async () => {}) }));

const { LifecycleBar } = await import("@/components/LifecycleBar");
const { RoundReadyCard } = await import("@/components/RoundReadyCard");
const { CutReadyCard } = await import("@/components/CutReadyCard");
const { statusCardOf, tournamentStatus } = await import("@/lib/domain/tournament-status");
const { tournamentJob } = await import("@/lib/domain/needs-you-now");
const { shortDate } = await import("@/lib/domain/round-dates");
const { facts, round, launched } = await import("@/lib/domain/__tests__/tournament-facts-fixtures");
import type { TournamentJobFacts } from "@/lib/domain/needs-you-now";

/**
 * THE DOOR TO "CLOSE ROUND n" IS MOUNTED ONCE PER SHOWN STATE (B106, from the PE re-check of R12). A round is closed in one room at
 * a time (`closing-a-round-has-one-home.test.tsx`), and the two doors that lead there (the dashboard card's "Close Round 1" and
 * What's next's) must lead to that SAME room: Rounds & formats while Score entry is not shown, Score entry while it is, each one's
 * preview kept. Neither door holds its own condition; both ask `relocate` (console-merges.ts), and a render cannot see a page, so
 * the second half holds the dashboard page to passing what the request shows.
 */

const TODAY = "2026-11-28";
const summary = { name: "zz-b106 Medal", dates: "Nov 28", course: "zz Links", format: "Stroke Play", overall: "Stroke play", players: 24, flights: 0, rounds: 1 };
const f = launched(facts({ startOn: TODAY, endOn: TODAY, confirmed: 24, groups: 0, rounds: [round({ id: "r1", position: 0, hasResult: true })] }));
const status = tournamentStatus(f);
const t: TournamentJobFacts = {
  eventId: "e1", name: "zz-b106 Medal", awaitingApproval: 0, entriesClose: "", nextSheet: null,
  board: { roundId: "r1", round: "Round 1", day: TODAY, closed: false, unit: "cards", started: 24, certified: 24, total: 24 },
  startOn: f.startOn, endOn: f.endOn, status,
};
const day = (iso: string) => shortDate(iso, "en-GB");
const job = tournamentJob(t, TODAY, day)!;

const decode = (s: string) => s.replace(/&amp;/g, "&");
const hrefOf = (html: string, name: RegExp) => decode([...html.matchAll(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].find((m) => name.test(m[2]))?.[1] ?? "");
const pathOf = (href: string) => href.split("?")[0];

const card = (shown?: ReadonlySet<ScreenKey>, previewMode?: "build" | "preview" | null) =>
  hrefOf(renderToStaticMarkup(<LifecycleBar launchHere status={statusCardOf(f, status)} job={job} isAdmin summary={summary} shown={shown} previewMode={previewMode} />), /Close Round 1/);

/** The dashboard's "every card is in" card (B123): its Close Round 1 is a press in place, or a link to the room while that has moved. */
const ready = (shown?: ReadonlySet<ScreenKey>, previewMode?: "build" | "preview" | null) =>
  renderToStaticMarkup(<RoundReadyCard stageId="r1" roundName="Round 1" shown={shown} previewMode={previewMode} />);
const readyLink = (shown?: ReadonlySet<ScreenKey>, previewMode?: "build" | "preview" | null) => hrefOf(ready(shown, previewMode), /Close Round 1/);

const STATES: { name: string; shown: ReadonlySet<ScreenKey>; mode: "build" | "preview" | null; room: string }[] = [
  { name: "nothing shown (the switch off)", shown: new Set(), mode: null, room: "/stages" },
  { name: "Score entry not shown, other screens are", shown: new Set<ScreenKey>(["teeTimes", "rounds"]), mode: "preview", room: "/stages" },
  { name: "Score entry shown in a preview", shown: new Set<ScreenKey>(["scoreEntry"]), mode: "preview", room: "/entry" },
  { name: "Score entry shown in the building preview", shown: new Set<ScreenKey>(["scoreEntry"]), mode: "build", room: "/entry" },
  { name: "Score entry on for everyone", shown: new Set<ScreenKey>(["scoreEntry", "teeTimes"]), mode: null, room: "/entry" },
];

/* What's next no longer draws the OPEN event's close line (S3: it lists other events, and enters them by a press); the status card
   and the every-card-is-in card are the two doors left, and they lead to one room. */
describe("the card's Close Round 1 and the every-card-is-in card lead to one room, the one that holds closing", () => {
  it("CONTROL: the card's door is found, with the old address, with the screen off", () => {
    expect(card()).toBe("/stages?round=r1");
  });

  for (const s of STATES) {
    it(`${s.name}: the door leads to ${s.room}, the round, the preview kept`, () => {
      const a = card(s.shown, s.mode);
      expect(pathOf(a), "the card").toBe(s.room);
      expect(new URL(a, "http://x").searchParams.get("round")).toBe("r1");
      const q = new URL(a, "http://x").searchParams;
      // A moved door keeps the preview it was pressed in; an unmoved one is today's address untouched.
      if (s.room === "/entry" && s.mode) expect(q.get("stepper")).toBe("1");
      if (s.room === "/entry" && s.mode === "build") expect(q.get("build")).toBe("1");
      if (s.room === "/entry" && !s.mode) expect(q.get("stepper")).toBeNull();
    });
  }

  it("exactly one screen holds the close press for every state: the doors name /entry iff Score entry is shown, never both, never neither", () => {
    for (const s of STATES) {
      const rooms = new Set([pathOf(card(s.shown, s.mode))]);
      expect([...rooms], s.name).toEqual([s.shown.has("scoreEntry") ? "/entry" : "/stages"]);
    }
  });
});

describe("the dashboard's every-card-is-in card closes a round in one room only (B123)", () => {
  it("CONTROL: with the screen off it closes in place, says Rounds & formats, and has no link to Close Round 1", () => {
    const html = ready();
    expect(html).toContain('title="Close Round 1"');
    expect(html).toContain("re-open it on Rounds &amp; formats");
    expect(readyLink()).toBe("");
  });

  for (const s of STATES) {
    const here = s.shown.has("scoreEntry");
    it(`${s.name}: ${here ? "a link to Score entry at that round, no press in place" : "the press in place, no link"}`, () => {
      const html = ready(s.shown, s.mode);
      const href = readyLink(s.shown, s.mode);
      expect(html.includes('title="Close Round 1"'), "the in-place press").toBe(!here);
      if (!here) {
        expect(href).toBe("");
        expect(html).toContain("Rounds &amp; formats");
        return;
      }
      expect(html).not.toContain("Rounds &amp; formats");
      expect(html).toContain("re-open it on Score entry");
      // The same door the status card and What's next lead to, preview and all.
      expect(href, "the card disagrees with the other doors").toBe(card(s.shown, s.mode));
      expect(pathOf(href)).toBe("/entry");
      expect(new URL(href, "http://x").searchParams.get("round")).toBe("r1");
    });
  }
});

describe("the dashboard hands both doors what the request shows", () => {
  const page = readSource("src", "app", "(app)", "dashboard", "page.tsx");
  const bar = readSource("src", "components", "LifecycleBar.tsx");
  it("the cut's card goes to Score entry by the same rule, and its tie is still settled on the card", () => {
    const tie = { tied: ["a", "b"], names: ["zz Ann", "zz Bo"], places: 1, by: "playoff" as const };
    const cut = (s: (typeof STATES)[number], chosen: string[], owed = false) =>
      renderToStaticMarkup(<CutReadyCard owed={owed} stays="" ask="" feederId="r1" feederName="Round 1" nextName="Round 2" rule="Top 2" through={2} missed={2} ties={[{ ...tie, chosen }]} shown={s.shown} previewMode={s.mode} />);
    for (const s of STATES) {
      const here = s.shown.has("scoreEntry");
      const settled = cut(s, ["a"]);
      expect(settled.includes("Approve the cut</button>"), s.name).toBe(!here);
      expect(hrefOf(settled, /Close Round 1 on Score entry/), s.name).toBe(here ? readyLink(s.shown, s.mode) : "");
      // The round is closed already and its cut was never made: nothing is left to close, so the cut is made here.
      const owed = cut(s, ["a"], true);
      expect(owed, s.name).toContain("Approve the cut</button>");
      expect(owed, s.name).not.toContain("Close Round 1 on Score entry");
      // Undecided, there is no way on in either room: the button waits, and the tick boxes that open it are here.
      const waits = cut(s, []);
      expect(waits, s.name).toMatch(/disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Approve the cut<\/button>/);
      expect(waits, s.name).not.toContain("on Score entry");
      expect(waits, s.name).toContain("Record the play-off");
    }
    expect(readSource("src", "app", "(app)", "dashboard", "page.tsx")).toMatch(/<CutReadyCard[^>]*shown=\{shown\}\s+previewMode=\{previewMode\}/);
  });

  it("passes shown and previewMode to the card", () => {
    expect(page).toMatch(/const shown = await screensShownFor\(session\)/);
    expect(page).toMatch(/const previewMode = await previewModeNow\(\)/);
    expect(page).toMatch(/next=\{next \? viewOf\(next\) : null\}\s+openJob=\{openJob\}\s+shown=\{shown\}\s+previewMode=\{previewMode\}/);
  });
  it("the card asks relocate, and holds no screen condition of its own", () => {
    expect(bar).toMatch(/movedDoor\(\{ href, job: own\.key/);
    expect(bar).not.toMatch(/shown\??\.has\(/);
  });
  it("What's next holds no door logic of its own: it enters another event through enterTournament", () => {
    const next = readSource("src", "components", "NeedsYouNow.tsx");
    expect(next).toMatch(/enterTournament\.bind\(null, line\.eventId, line\.href\)/);
    expect(next).not.toMatch(/relocate\(/);
    expect(next).not.toMatch(/consoleUrl\(/);
  });
  it("the every-card-is-in card gets what the request shows, asks the one helper, and holds no screen condition", () => {
    const ready = readSource("src", "components", "RoundReadyCard.tsx");
    expect(page).toMatch(/<RoundReadyCard[^>]*shown=\{shown\}\s+previewMode=\{previewMode\}/);
    expect(ready).toMatch(/movedDoor\(/);
    expect(ready).not.toMatch(/shown\??\.has\(/);
    expect(readSource("src", "lib", "domain", "moved-door.ts")).toMatch(/relocate\(link, shown\)/);
  });
});

import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";
import { contestWinnerLine } from "@/lib/domain/money-layout";

// The card refreshes the route after a save and holds its actions until a
// click; neither exists outside a running app.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));
vi.mock("@/app/actions/side-games", () => ({
  saveSideGame: vi.fn(), setSideGameEntrants: vi.fn(), confirmSideGameEntry: vi.fn(), removeSideGame: vi.fn(),
}));
// Named one by one: a Proxy answers `then` too, and `await import` waits on it for ever.
vi.mock("@/app/actions/contests", () => ({
  addContest: vi.fn(), setContestEntrants: vi.fn(), setContestWinners: vi.fn(), removeContest: vi.fn(), confirmContestEntry: vi.fn(),
}));
vi.mock("@/app/actions/money-setup", () => ({ setPotEntryMode: vi.fn(), setPotExcluded: vi.fn() }));

const { ContestsClient } = await import("@/components/ContestsClient");

/**
 * THE ORGANIZER'S CONTEST CARD NAMES NO AMOUNT WHILE A WINNER IS ONLY LEADING
 * (R13, Ajay's money rule: final only, never live; the second read's M1 on
 * PR 2c, 8 Dec 2026).
 *
 * The sink (`gameNets`, `moneyFor`) stopped paying a contest whose round is
 * still open, and the player's line said "Leading". The card the committee
 * ticks the winner on still printed "$30.00 to the winner." beside the tick,
 * worked from the pot on the page, so the sink could not stop it. The card now
 * takes `final` from `contestFinalityFor` (the ledger's reader) and its words
 * from `contestWinnerLine`.
 */
describe("the line under a named contest's winner", () => {
  const pot = "$30.00";

  it("names nobody and charges nobody before a winner is named", () => {
    expect(contestWinnerLine({ final: false, eventWide: false, winnerCount: 0, pot })).toBe("Still open — nobody is charged or paid until it's won.");
  });

  it("says Leading, with no amount, while the round is open", () => {
    const one = contestWinnerLine({ final: false, eventWide: false, winnerCount: 1, pot });
    expect(one).toMatch(/^Leading/);
    expect(one).toContain("close this round");
    expect(one, "an amount beside a leader").not.toMatch(/\$|\d+\.\d\d/);
    const tie = contestWinnerLine({ final: false, eventWide: false, winnerCount: 2, pot });
    expect(tie).toMatch(/^Leading, tied 2 ways/);
    expect(tie, "an amount beside a tie that is only leading").not.toMatch(/\$|\d+\.\d\d/);
  });

  it("a contest across the whole event waits for Completed, not a round's close", () => {
    const line = contestWinnerLine({ final: false, eventWide: true, winnerCount: 1, pot });
    expect(line).toContain("complete the tournament");
    expect(line).not.toContain("close this round");
  });

  it("shows the amount once final, split on a tie", () => {
    expect(contestWinnerLine({ final: true, eventWide: false, winnerCount: 1, pot })).toBe("$30.00 to the winner.");
    expect(contestWinnerLine({ final: true, eventWide: false, winnerCount: 2, pot })).toBe("$30.00 split 2 ways.");
  });
});

describe("the organizer's contest card", () => {
  const field = [
    { id: "p1", name: "zz-Ann Reyes", playing: true },
    { id: "p2", name: "zz-Bo Kite", playing: true },
    { id: "p3", name: "zz-Cy Lomax", playing: true },
  ];
  const card = (winnerIds: string[], final: boolean) =>
    renderToStaticMarkup(
      <ContestsClient
        roundLabel="Round 1" stageId="s1" field={field} sideGames={[]}
        contests={[{
          id: "c1", kind: "closest-pin", name: "zz-Closest to the pin", hole: 7, buyInCents: 1000,
          entrantIds: ["p1", "p2", "p3"], winnerIds, potCents: 3000, final,
          pending: [], entryMode: "opt-in", excluded: [],
        }]}
      />,
    );

  it("a winner ticked on an open round reads Leading, and no amount is won", () => {
    const html = card(["p1"], false);
    expect(html).toContain("Leading");
    expect(html, "the card tells the organizer what a leader takes (R13)").not.toContain("to the winner");
    // CONTROL: the pot itself is on the table before anybody is named, as it always was.
    expect(html).toContain("$30.00 pot");
  });

  it("a tie on an open round reads Leading, and no split is worked", () => {
    const html = card(["p1", "p2"], false);
    expect(html).toContain("Leading, tied 2 ways");
    expect(html, "the card splits a pot that is only leading (R13)").not.toContain("split 2 ways.");
  });

  it("once the round is closed the amount shows", () => {
    expect(card(["p1"], true)).toContain("$30.00 to the winner.");
    expect(card(["p1", "p2"], true)).toContain("$30.00 split 2 ways.");
  });

  it("a contest across the whole tournament, listed on a round's card, is marked so and waits for Completed, not the round's close", () => {
    // QA C3 on #1629: the round's card now lists the whole outing's contests too (`roundContests`), on stageId "s1".
    const html = renderToStaticMarkup(
      <ContestsClient
        roundLabel="Round 1" stageId="s1" field={field} sideGames={[]}
        contests={[{
          id: "c2", kind: "long-drive", name: "zz-Long drive", hole: 0, buyInCents: 500,
          entrantIds: ["p1", "p2", "p3"], winnerIds: ["p2"], potCents: 1500, final: false, eventWide: true,
          pending: [], entryMode: "opt-in", excluded: [],
        }]}
      />,
    );
    expect(html, "the whole tournament's contest is not marked as such on a round's card").toContain("whole tournament");
    expect(html).toContain("complete the tournament");
    expect(html, "a whole-event contest is told it is won when this round closes").not.toContain("close this round");
    // CONTROL: the round's own contest on the same card keeps its round's words and no mark.
    const own = card(["p1"], false);
    expect(own).toContain("close this round");
    expect(own).not.toContain("whole tournament");
  });

  it("the card's words come from the one line, and its finality from the ledger's reader", () => {
    const component = readSource("src/components/ContestsClient.tsx");
    expect(component, "the card writes its own winner line").not.toContain("to the winner");
    expect(component).toContain("contestWinnerLine({ final: c.final");
    const page = readSource("src/app/(app)/prizes/page.tsx");
    expect(page).toContain("contestFinalityFor(session.eventId)");
    expect(page, "the page decides the card's finality some other way than the ledger's reader").toMatch(/final: contestIsFinal\(\{ stageId: c\.stageId, winnerIds \}\)/);
    // The round's card lists the whole outing's contests too, each told whether it is one (QA C3 on #1629).
    expect(page, "Prizes lists the round's contests some other way than `roundContests`").toContain("roundContests(session.eventId, week.id)");
    expect(page, "Prizes does not tell the card which contests are the whole tournament's").toContain('eventWide: c.stageId === ""');
  });
});

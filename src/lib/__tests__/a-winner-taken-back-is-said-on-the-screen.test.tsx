import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/prizes" }));
vi.mock("@/app/actions/tournament", () => {
  const act = async () => ({ ok: true });
  return { addPrize: act, updatePrize: act, setPrizeWinner: act, removePrize: act, applyPrizeStructure: act, setOnePrizePerPlayer: act, setPrizeCounts: act };
});
vi.mock("@/app/actions/roster", () => ({ confirmChampion: async () => ({ ok: true }), removeFromHonours: async () => ({ ok: true }) }));

const { PrizesClient } = await import("@/components/PrizesClient");
const { HonoursBoard } = await import("@/components/HonoursBoard");
const { readSource } = await import("./source");

/** A winner taken back by a reopened result (fix group 5, U1) is said where the organizer gives it again. */
const SAID = "Was Zz Bo until the tournament was reopened. Confirm the winner again.";
const line = { id: "p1", category: "Best net", detail: "", amount: 50, winnerId: null as string | null, counts: true };
const prizes = (over: Partial<typeof line> & { confirmAgain?: string }, part?: "offer" | "settle") =>
  renderToStaticMarkup(<PrizesClient part={part} prizes={[{ ...line, ...over }]} players={[{ id: "a", name: "Zz Ada", place: 1 }]} />);

describe("the prize table", () => {
  it("says who it was and why, beside the empty picker, on the half that awards", () => {
    expect(prizes({ confirmAgain: SAID })).toContain(SAID);
    expect(prizes({ confirmAgain: SAID }, "settle")).toContain(SAID);
    expect(prizes({ confirmAgain: SAID }, "offer")).not.toContain(SAID);
  });
  it("CONTROL: a line never taken back, and one awarded again, say nothing", () => {
    expect(prizes({})).not.toContain("data-confirm-again");
    expect(prizes({ winnerId: "a", confirmAgain: SAID })).not.toContain("data-confirm-again");
  });
  it("both pages that mount it hand it the note", () => {
    for (const page of ["prizes", "money"]) expect(readSource(`src/app/(app)/${page}/page.tsx`), page).toContain("confirmAgain: confirmAgain.get(p.id)");
  });
});

describe("the honours board", () => {
  const pending = { eventId: "e", eventName: "Zz Medal", dates: "2026", year: 2026, suggestion: { ok: true as const, playerId: "a", name: "Zz Ada", runnersUp: [] } };
  const board = (confirmAgain?: string) => renderToStaticMarkup(<HonoursBoard board={[]} pending={[{ ...pending, ...(confirmAgain ? { confirmAgain } : {}) }]} canEdit />);
  it("says it on the tournament waiting to be confirmed, beside what the standings say now", () => {
    expect(board(SAID)).toContain(SAID);
    expect(board(SAID)).toContain("Zz Ada");
  });
  it("CONTROL: a tournament finished for the first time says nothing of it", () => {
    expect(board()).not.toContain("data-confirm-again");
  });
});

it("the Reopen dialog says it before the press, in today's box and in the new look", () => {
  expect(readSource("src/components/launch/FinalConfirm.tsx")).toContain("Its champion and prize winners go back to be confirmed again");
  expect(readSource("src/components/launch/FinalConfirm.tsx")).toContain("The champion and prize winners go back to be confirmed again");
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PlayMatchStep } from "@/components/PlayMatchStep";
import { writeWhatChanged } from "@/lib/domain/card-write";
import { marginToHoles } from "@/lib/domain/match";
import { RECOVERED_MATCH_SUPERSEDED } from "@/lib/domain/pending-card";
import { NO_NINES, resultOnlyColumn, type ResultOnly } from "@/lib/domain/result-only";
import { refusedOver, resultOver } from "@/lib/domain/result-over-holes";
import type { HoleResult } from "@/lib/domain/types";
import { act, pressable } from "./pressable";

/**
 * THE ROUND CODE SAYS EVERY MATCH THE CLUB MAY HOLD, NOT ONLY THE FIRST (19 Dec 2026).
 *
 * The match holds a typed 2&1. Somebody taps the 2nd over it, the save lands with its answer lost, and they take the tap off.
 * The phone sends the 2&1 again, naming the result it read and the hole it sent. The round code's page handed on the first
 * alone, so the club asked about the person's own tap, the result was gone, and the card said it was changed elsewhere.
 *
 * The page a round code opens, with its own card and queue, against a club that answers by the server's rules. The server's
 * own door is pressed with the same list in `a-final-result-asks-first.audit.test.ts`.
 */
type Opts = { readHoles?: HoleResult[]; startedFrom?: HoleResult[][]; unpressed?: unknown };
const drawn = vi.hoisted(() => ({ now: null as unknown }));
const club = vi.hoisted(() => ({ holes: [] as unknown[], mark: "", answers: true, named: [] as unknown[] }));
vi.mock("@/components/HoleResultCard", () => ({ HoleResultCard: (p: unknown) => ((drawn.now = p), null) }));
vi.mock("@/components/PlayShell", () => ({ Shell: (p: { children: unknown }) => p.children }));
vi.mock("@/app/actions/play", () => ({
  savePlayMatchHoles: async (_id: string, sent: HoleResult[], opts: Opts) => {
    const verdict = writeWhatChanged<HoleResult>({ read: opts.readHoles ?? [], sent, stored: club.holes as HoleResult[] });
    if (verdict.ok) club.holes = verdict.card;
    if (!club.answers) throw new TypeError("Failed to fetch");
    return verdict.ok ? { ok: true, holes: club.holes } : { ok: false, error: "Two results for one hole.", holes: club.holes };
  },
  savePlayMatchResult: async (_id: string, winner: "A" | "B" | "H", margin: string, opts: Opts, nines: ResultOnly | null) => {
    const startedFrom = opts.startedFrom ?? (opts.readHoles ? [opts.readHoles] : undefined);
    club.named.push(startedFrom);
    const holes = marginToHoles(winner, margin, 6);
    const writing = { holes, resultOnly: resultOnlyColumn(holes, nines ?? NO_NINES) };
    const over = resultOver({ row: { holes: JSON.stringify(club.holes), resultOnly: club.mark }, total: 6, writing, startedFrom, pressed: opts.unpressed !== true });
    if (over !== "already" && over !== "write") return refusedOver(over);
    Object.assign(club, { holes, mark: writing.resultOnly });
    return { ok: true };
  },
  savePlayMatchCard: vi.fn(),
  leavePlay: vi.fn(),
  keepGroup: vi.fn(),
  handOverGroup: vi.fn(),
  confirmPlayMatch: vi.fn(),
  disputePlayMatch: vi.fn(),
  disputePlayCard: vi.fn(),
  certifyPlayCard: vi.fn(),
}));

const n = null;
const BLANK: HoleResult[] = [n, n, n, n, n, n];
const TWO_AND_ONE = marginToHoles("A", "2&1", 6);
const FOURS = [4, 4, 4, 4, 4, 4];
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const card = () => drawn.now as { holes: HoleResult[]; onPick: (hole: number, v: HoleResult) => void };

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(club, { holes: TWO_AND_ONE, mark: resultOnlyColumn(TWO_AND_ONE, NO_NINES), answers: true, named: [] });
  phone = await pressable(<i />);
});
afterEach(() => {
  phone.close();
  vi.useRealTimers();
});

/** The match opened with the round code, on the page as it was drawn before anything here happened, and set to hole by hole. */
const opensHoleByHole = async () => {
  phone.show(
    <PlayMatchStep
      stage="score" stageId="s1" playerId="zz-ann" playerName="Ann Zz" holes={6} pars={FOURS} roundLabel="Round 1" eventName="zz day"
      match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: "Ben Zz", aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", aHandicap: 0, bHandicap: 0, holes: TWO_AND_ONE, resultOnly: NO_NINES }}
    />,
  );
  await wait(10);
  const byHole = phone.box.all().filter((x) => x.nodeName === "INPUT" && x.props.name === "playmode")[0];
  phone.fire(byHole, "onChange");
};

it("a hole tapped over a result, its answer lost, and taken off: both cards are named, and the result goes back with nothing asked", async () => {
  await opensHoleByHole();
  club.answers = false;
  act(() => card().onPick(1, "B"));
  await wait(1_000);
  const landed: HoleResult[] = [n, "B", n, n, n, n];
  expect(club.holes, "CONTROL: the hole is in, and the result is gone").toEqual(landed);
  act(() => card().onPick(1, "B"));
  club.answers = true;
  await wait(40_000);
  expect(club.named.at(-1), "what the phone says the club may hold").toEqual([TWO_AND_ONE, landed]);
  expect(club.holes).toEqual(TWO_AND_ONE);
  expect(card().holes).toEqual(BLANK);
  expect(phone.text()).not.toContain(RECOVERED_MATCH_SUPERSEDED);
  expect(phone.kept.size, "nothing is left waiting on the phone").toBe(0);
});

// The Golf Product Lead's words, 24 Dec 2026: a result nobody pressed is never written over a match the desk has cleared.
it("the desk clears the match, and a hole is tapped on and off: the page says nobody pressed the result, so the match stays blank and the person is told", async () => {
  await opensHoleByHole();
  Object.assign(club, { holes: BLANK });
  act(() => card().onPick(1, "B"));
  act(() => card().onPick(1, "B"));
  await wait(40_000);
  expect(club.named, "CONTROL: the result was sent once").toEqual([[TWO_AND_ONE]]);
  expect(club.holes, "the result the desk cleared is on the match again, and nobody pressed Save result").toEqual(BLANK);
  const told = "Not saved. The result shown here has been taken off the match since. Reload to see it. If the match has been played, enter the result again.";
  expect(phone.text().split(told).length - 1, "the person must be told, once, that the result was taken off the match").toBe(1);
  expect(phone.kept.size, "nothing is left waiting on the phone").toBe(0);
});

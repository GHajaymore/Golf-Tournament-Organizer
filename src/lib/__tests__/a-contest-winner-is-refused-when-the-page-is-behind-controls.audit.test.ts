import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * WHAT NAMING A CONTEST'S WINNER MUST GO ON DOING (slot 17): the controls of `a-contest-winner-is-refused-when-the-page-is-behind`, whose
 * header holds the story and the ruling. Written before the build by the Test Engineer; every row is green today by reading, so a build
 * that refuses everything, merges, or writes nothing where the club holds it already fails here, and a planted fault has a green start.
 * CW-* are the Golf Product Lead's rows (24 Dec 2026, third sheet, 1b); CK-* are the Test Engineer's.
 *
 *   npx vitest run --config vitest.audit.config.ts a-contest-winner-is-refused-when-the-page-is-behind-controls
 */
const who = vi.hoisted(() => ({ session: null as Record<string, string> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

import { setContestEntrants, setContestWinners } from "@/app/actions/contests";
import { disqualifyPlayer } from "@/app/actions/disqualify";
import { setPotExcluded } from "@/app/actions/money-setup";
import { PIN, THREE, winnersDesk } from "./contest-winner-fixture";
import { showedPot, showedWinners } from "./who-was-shown-as-the-winner";

const prisma = new PrismaClient();
const MARK = "zz-winner-controls";
const desk = winnersDesk(prisma, MARK, { setContestWinners, setContestEntrants, setPotExcluded }, (session) => void (who.session = session));

beforeAll(() => desk.open(), 60_000);
afterAll(async () => {
  try {
    await desk.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

/** What rides after the winners when a press does not say who its page showed. */
const SAYS_NOTHING: [string, unknown[]][] = [
  ["nothing at all", []],
  ["an empty object", [{}]],
  ["saw: null", [{ saw: null }]],
  ["saw: a word", [{ saw: "Ambrose" }]],
  ["saw: no list in it", [{ saw: {} }]],
  ["saw: no records", [{ saw: [] }]],
];

describe("the winner's chip, pressed on a page that is up to date", () => {
  it("CW-2 the page now shows Ambrose; he is pressed off, then Lettice on: Lettice alone", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    expect(await desk.name(pin, [], showedWinners([d.id.Ambrose]))).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual([]);
    expect(await desk.name(pin, [d.id.Lettice], showedWinners([]))).toMatchObject({ ok: true });
    expect(await d.winners(pin), "the committee's way out of the refusal does not work").toEqual(["Lettice"]);
  });

  // CW-3 and CK-1: what the record keeps of them is one line, and is in the other file, because it keeps two today.
  it("CW-3 both desks name Ambrose, one after the other: Saved, and he has won it once", async () => {
    const d = await desk.day();
    const pin = await d.contest();
    for (let desks = 0; desks < 2; desks += 1) expect(await desk.name(pin, [d.id.Ambrose], showedWinners([]))).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
    expect(await d.whoIsIn(pin)).toEqual([...THREE]);
  });

  it("CK-1 both desks name Ambrose at the same moment: Saved both times, and once", async () => {
    const d = await desk.day();
    const pin = await d.contest();
    const press = () => desk.name(pin, [d.id.Ambrose], showedWinners([]));
    expect(await Promise.all([press(), press()])).toMatchObject([{ ok: true }, { ok: true }]);
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
  });

  it("CW-4 a real tie: the page shows Ambrose, Lettice was measured level and is pressed: both, and the pot splits", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    expect(await desk.name(pin, [d.id.Ambrose, d.id.Lettice], showedWinners([d.id.Ambrose]))).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Ambrose", "Lettice"]);
    // By hand: the organizer holds $30, half to each of them, and Perpetua's $10 is already in it.
    expect(await d.settled()).toEqual({ Ambrose: 1500, Lettice: 1500, Perpetua: 0 });
  });

  it("CK-2 the same two winners, shown in the other order, are the same winners: Lettice pressed off is taken", async () => {
    const d = await desk.day();
    const { Ambrose, Lettice } = d.id;
    const pin = await d.contest(["Ambrose", "Lettice"]);
    expect(await desk.name(pin, [Ambrose], showedWinners([Lettice, Ambrose])), "one of the two orders was read as another desk's").toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
    const again = await d.contest(["Ambrose", "Lettice"]);
    expect(await desk.name(again, [Ambrose], showedWinners([Ambrose, Lettice]))).toMatchObject({ ok: true });
    expect(await d.winners(again)).toEqual(["Ambrose"]);
  });

  it("CW-7 Lettice sent and the answer lost: sent again it is Saved, whether or not the first had arrived", async () => {
    const d = await desk.day();
    const { Lettice } = d.id;
    for (const says of [showedWinners([]), showedWinners([Lettice], [])]) {
      const arrived = await d.contest(["Lettice"]);
      expect(await desk.name(arrived, [Lettice], says), "her own lost press was refused as somebody else's").toMatchObject({ ok: true });
      expect(await d.winners(arrived)).toEqual(["Lettice"]);
      const never = await d.contest();
      expect(await desk.name(never, [Lettice], says)).toMatchObject({ ok: true });
      expect(await d.winners(never)).toEqual(["Lettice"]);
    }
  });

  it("CK-3 Lettice sent, the answer lost, it had arrived; Ambrose is then pressed, said with both lists: Ambrose alone, never the two", async () => {
    // The general rule of a lost answer (23 Dec 2026, R1): her own press is never refused as somebody else's. The page shows no winner.
    const d = await desk.day();
    const pin = await d.contest(["Lettice"]);
    expect(await desk.name(pin, [d.id.Ambrose], showedWinners([d.id.Lettice], []))).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
  });

  // Where the first HAD arrived the record holds two lines today, not one: that half is in the other file.
  it("CX-22 the page draws Ambrose; pressed off, the answer lost and it never arrived; pressed off again: no winner, and one line on the record", async () => {
    const d = await desk.day();
    const { Ambrose } = d.id;
    const pin = await d.contest(["Ambrose"]);
    expect(await desk.name(pin, [], showedWinners([], [Ambrose]))).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual([]);
    expect((await d.written(pin)).lines, "a winner was taken off, and the record does not say so").toBe(1);
  });

  it("CK-4 the winner on the page has withdrawn since, and Lettice was measured level: both, for what was measured stands", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    await prisma.player.update({ where: { id: d.id.Ambrose }, data: { status: "withdrawn" } });
    expect(await desk.name(pin, [d.id.Ambrose, d.id.Lettice], showedWinners([d.id.Ambrose]))).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Ambrose", "Lettice"]);
  });

  it("CK-5 a contest on another round, won since by Perpetua, is not this one: Lettice is taken here, and Perpetua stands there", async () => {
    const d = await desk.day();
    const first = await d.contest();
    const second = await d.contest(["Perpetua"], THREE, { stageId: await d.e.stage() });
    expect(await desk.name(first, [d.id.Lettice], showedWinners([])), "judged by another contest's winner").toMatchObject({ ok: true });
    expect(await d.winners(first)).toEqual(["Lettice"]);
    expect(await d.winners(second), "naming one contest's winner touched another's").toEqual(["Perpetua"]);
  });

  /**
   * NOTHING SAID, OR NOTHING THAT CAN BE READ: stored as sent, as it is today, and no error. Every other door that judges what was seen
   * does the same, and older tests press this way. No screen may do it: `every-caller-of-a-seen-door-says-what-it-saw.test.ts`.
   */
  it.each(SAYS_NOTHING)("CK-6 a press that says %s of who its page showed: the winners as sent, never both", async (_, trailing) => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    expect(await desk.name(pin, [d.id.Lettice], ...trailing)).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Lettice"]);
  });
});

describe("CW-6 a disqualification took the winner back, and the committee answers", () => {
  /** Ambrose won it, and has been disqualified: the club holds no winner, and the contest waits. */
  const taken = async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    expect(await disqualifyPlayer(d.id.Ambrose, "zz signed for a lower score"), "STAGING").toMatchObject({ ok: true });
    expect({ winners: await d.winners(pin), waits: await d.waits(pin) }, "STAGING: his disqualification took the winner back").toEqual({ winners: [], waits: true });
    return { d, pin };
  };

  it("CW-6 `Nobody won it`, though the club holds no winner either: the line is on the record, and the wait is over", async () => {
    const { d, pin } = await taken();
    expect(await desk.name(pin, [], showedWinners([]))).toMatchObject({ ok: true });
    expect(await d.lastLine(pin), "the club held it already, so nothing was written, and the pot waits for ever").toBe(`${PIN}: nobody won it`);
    expect(await d.waits(pin)).toBe(false);
  });

  it("CK-7 `Nobody won it` sent again after a lost answer: Saved, and still answered", async () => {
    const { d, pin } = await taken();
    for (let sent = 0; sent < 2; sent += 1) expect(await desk.name(pin, [], showedWinners([]))).toMatchObject({ ok: true });
    expect(await d.waits(pin)).toBe(false);
    expect(await d.winners(pin)).toEqual([]);
  });

  it("CK-8 Ambrose confirmed all the same: he stands, on the record as confirmed after it", async () => {
    const { d, pin } = await taken();
    expect(await desk.name(pin, [d.id.Ambrose], showedWinners([]))).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
    expect(await d.lastLine(pin)).toBe(`${PIN}: 1 winner(s). Confirmed after the disqualification: ${d.full("Ambrose")}`);
    expect(await d.waits(pin)).toBe(false);
  });
});

describe("unticking somebody from the pot (`setContestEntrants`)", () => {
  // The same press on a pot of `Everyone in the field` is CK-9b, in the other file: there she keeps the win today.
  it("CK-9 the page already showed Perpetua as the winner: she is out, the win goes with her, and the others stay", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Perpetua"]);
    expect(await desk.pot(pin, d.ids(["Ambrose", "Lettice"]), showedPot(d.ids(THREE), [d.id.Perpetua]))).toMatchObject({ ok: true });
    expect(await d.whoIsIn(pin)).toEqual(["Ambrose", "Lettice"]);
    expect(await d.winners(pin)).toEqual([]);
  });

  it("CK-10 Ambrose was named since, and Perpetua is unticked: she is out, and he is in and still the winner", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    expect(await desk.pot(pin, d.ids(["Ambrose", "Lettice"]), showedPot(d.ids(THREE), [])), "refused for a winner nobody touched").toMatchObject({ ok: true });
    expect(await d.whoIsIn(pin)).toEqual(["Ambrose", "Lettice"]);
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
  });
});

import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * TWO DESKS NAME THE WINNER OF ONE CONTEST (slot 17; the Golf Product Lead's ruling of 24 Dec 2026, third sheet, 1b). Hard cases written
 * before the build, by the Test Engineer, not the builder. Real rows, through the door the winner's chip presses.
 *
 * Nearest the pin, $10 a head, three in: a $30 pot. Desk one measures Ambrose's ball and names him. Desk two's page was drawn before
 * that and shows no winner; it names Lettice. Today Lettice is written over Ambrose, she is paid his $30, and nobody is told. Merging
 * the two would be as wrong: two names is a tie, and nobody measured one. THE RULING: refused once, in words, nothing written, and the
 * page then shows the winner the club holds. The committee has to look.
 *
 * CW-* and PT-9 are Golf's rows; CX-* are the Test Engineer's, worked from the same ruling. RED today, every one, because the door is
 * told nothing of what the page showed; the record's line (CW-3 and CK-1, CX-20) because one is always written; CK-9b because that door
 * never looks at who has won. These, and three names or more, are the Golf Product Lead's fifth sheet (24 Dec 2026, section 3); CX-21 and
 * CX-22, the same press sent again after a lost answer, are the seventh (section 3).
 * What must stay as it is today (CW-2, CW-3, CW-4, CW-6, CW-7 among it) is in the controls file.
 *
 *   npx vitest run --config vitest.audit.config.ts a-contest-winner-is-refused-when-the-page-is-behind
 */
const who = vi.hoisted(() => ({ session: null as Record<string, string> | null, redrawn: 0 }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => void (who.redrawn += 1), revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

import { setContestEntrants, setContestWinners } from "@/app/actions/contests";
import { disqualifyPlayer } from "@/app/actions/disqualify";
import { setPotExcluded } from "@/app/actions/money-setup";
import { prisma as appPrisma } from "@/lib/db";
import { PIN, THREE, winnersDesk, type Answer, type Named } from "./contest-winner-fixture";
import { landsFreely } from "./lands-in-between";
import { WHO } from "./money-fixture";
import { cameOutOfThePot, handedBack, noStakeAndLeft, showedCard, showedPot, showedWinners, somebodyNamed, stillInThePot, TOOK_THE_WINNER_OFF } from "./who-was-shown-as-the-winner";

const prisma = new PrismaClient();
const MARK = "zz-winner-rows";
const desk = winnersDesk(prisma, MARK, { setContestWinners, setContestEntrants, setPotExcluded }, (session) => void (who.session = session));
type Day = Awaited<ReturnType<typeof desk.day>>;

beforeAll(() => desk.open(), 60_000);
afterAll(async () => {
  try {
    await desk.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);
beforeEach(() => {
  who.redrawn = 0;
});

/** The press is refused in exactly these words, writes nothing at all, and the page is given the winners the club holds. */
async function refused(d: Day, contest: string, press: () => Promise<Answer>, words: string): Promise<void> {
  const before = await d.written(contest);
  const held = before.rows.filter((r) => r.won).map((r) => r.playerId).sort();
  who.redrawn = 0;
  const said = await press();
  expect(await d.written(contest), "a press from a page that is behind was written, or left a line on the record").toEqual(before);
  expect(said.ok).toBe(false);
  expect(said.error).toBe(words);
  // Handed back with the refusal, or the page drawn again: either way she sees who the club holds.
  if (who.redrawn === 0) expect(handedBack(said)?.slice().sort(), "refused, and the page goes on showing the winner it had").toEqual(held);
}
/** Another desk's write, landing after this press has begun and before its own first write. */
async function landingFirst<T>(write: () => Promise<unknown>, press: () => Promise<T>): Promise<T> {
  const opened = appPrisma.$transaction.bind(appPrisma) as unknown as (...args: unknown[]) => Promise<unknown>;
  let landed = 0;
  const spy = vi.spyOn(appPrisma, "$transaction").mockImplementation((async (...args: unknown[]) => {
    if (landed++ === 0) await landsFreely(write);
    return opened(...args);
  }) as never);
  try {
    return await press();
  } finally {
    spy.mockRestore();
    expect(landed, "STAGING: the press opened no transaction, so nothing landed in between").toBeGreaterThan(0);
  }
}
const nowWins = (contest: string, playerId: string) => prisma.contestEntry.updateMany({ where: { contestId: contest, playerId }, data: { won: true } });

describe("the winner's chip (`setContestWinners`), pressed on a page that is behind", () => {
  it("CW-1 the page shows nobody, desk one named Ambrose, Lettice is pressed: refused, Ambrose alone, and he is paid", async () => {
    const d = await desk.day();
    const pin = await d.contest();
    expect(await desk.name(pin, [d.id.Ambrose], showedWinners([])), "STAGING: desk one names Ambrose").toMatchObject({ ok: true });
    await refused(d, pin, () => desk.name(pin, [d.id.Lettice], showedWinners([])), somebodyNamed(d.full("Ambrose")));
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
    // By hand: the organizer holds the three $10 stakes, so $30 is Ambrose's to be paid and nobody else has anything left to pay.
    expect(await d.settled(), "the pot went to somebody who did not win it").toEqual({ Ambrose: 3000, Lettice: 0, Perpetua: 0 });
  });

  it("CW-5 the page shows Ambrose, he was taken off since, Lettice is pressed: refused, and there is no winner", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    expect(await desk.name(pin, [], showedWinners([d.id.Ambrose])), "STAGING: desk one takes him off").toMatchObject({ ok: true });
    await refused(d, pin, () => desk.name(pin, [d.id.Ambrose, d.id.Lettice], showedWinners([d.id.Ambrose])), TOOK_THE_WINNER_OFF);
    expect(await d.winners(pin), "somebody the committee had just taken off was put back by a press on somebody else").toEqual([]);
  });

  it.each<{ held: Named[] }>([{ held: ["Ambrose", "Perpetua"] }, { held: ["Ambrose", "Lettice", "Perpetua"] }])(
    "CX-1 the page shows nobody, $held were named level since, Lettice is pressed: refused, naming every one of them, and the tie stands",
    async ({ held }) => {
      const d = await desk.day();
      const pin = await d.contest(held);
      await refused(d, pin, () => desk.name(pin, [d.id.Lettice], showedWinners([])), somebodyNamed(...held.map(d.full)));
    },
  );

  it("CX-2 the page shows Ambrose, Perpetua was named level since, Ambrose is pressed off: refused, and Perpetua is not taken off with him", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose", "Perpetua"]);
    await refused(d, pin, () => desk.name(pin, [], showedWinners([d.id.Ambrose])), somebodyNamed(d.full("Ambrose"), d.full("Perpetua")));
  });

  it("CX-3 three desks: refused over Ambrose, a third desk makes it Perpetua, Ambrose is pressed off: refused again, naming Perpetua; then Lettice", async () => {
    const d = await desk.day();
    const { Ambrose, Lettice, Perpetua } = d.id;
    const pin = await d.contest();
    await desk.name(pin, [Ambrose], showedWinners([]));
    await refused(d, pin, () => desk.name(pin, [Lettice], showedWinners([])), somebodyNamed(d.full("Ambrose")));
    // The third desk, whose page is up to date, takes Ambrose off and names Perpetua.
    await desk.name(pin, [], showedWinners([Ambrose]));
    await desk.name(pin, [Perpetua], showedWinners([]));
    await refused(d, pin, () => desk.name(pin, [], showedWinners([Ambrose])), somebodyNamed(d.full("Perpetua")));
    expect(await desk.name(pin, [], showedWinners([Perpetua]))).toMatchObject({ ok: true });
    expect(await desk.name(pin, [Lettice], showedWinners([]))).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Lettice"]);
  });

  it("CX-4 three desks at the same moment, a different name each: one is taken, two are refused naming that one, and there is one winner", async () => {
    const d = await desk.day();
    const pin = await d.contest();
    const said = await Promise.all(THREE.map((w) => desk.name(pin, [d.id[w]], showedWinners([]))));
    const taken = THREE.filter((_, i) => said[i].ok);
    expect(taken, "more than one desk was told Saved").toHaveLength(1);
    expect(await d.winners(pin)).toEqual(taken);
    expect(said.filter((s) => !s.ok).map((s) => s.error)).toEqual([somebodyNamed(d.full(taken[0])), somebodyNamed(d.full(taken[0]))]);
  });

  it("CX-5 Ambrose is named between this press's look and its write: refused, and Ambrose stands", async () => {
    const d = await desk.day();
    const pin = await d.contest();
    const said = await landingFirst(() => nowWins(pin, d.id.Ambrose), () => desk.name(pin, [d.id.Lettice], showedWinners([])));
    expect(await d.winners(pin), "who had won was read before the lock").toEqual(["Ambrose"]);
    expect(said).toMatchObject({ ok: false, error: somebodyNamed(d.full("Ambrose")) });
  });

  it("CX-6 Lettice was sent and the answer lost, it never arrived, and desk one named Ambrose: sent again, refused, and Ambrose stands", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    await refused(d, pin, () => desk.name(pin, [d.id.Lettice], showedWinners([d.id.Lettice], [])), somebodyNamed(d.full("Ambrose")));
  });

  it("CX-7 Ambrose was disqualified since the page showed him: Lettice pressed is refused, and the contest still waits for its winner", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    expect(await disqualifyPlayer(d.id.Ambrose, "zz signed for a lower score"), "STAGING").toMatchObject({ ok: true });
    expect(await d.waits(pin), "STAGING: his disqualification took the winner back").toBe(true);
    await refused(d, pin, () => desk.name(pin, [d.id.Ambrose, d.id.Lettice], showedWinners([d.id.Ambrose])), TOOK_THE_WINNER_OFF);
    expect(await d.waits(pin), "a refused press answered the question for the committee").toBe(true);
  });

  it("CX-8 desk one has confirmed Lettice after the disqualification; `Nobody won it` on the page that still waits: refused, and Lettice stands", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    await disqualifyPlayer(d.id.Ambrose, "zz signed for a lower score");
    expect(await desk.name(pin, [d.id.Lettice], showedWinners([])), "STAGING").toMatchObject({ ok: true });
    await refused(d, pin, () => desk.name(pin, [], showedWinners([])), somebodyNamed(d.full("Lettice")));
  });

  it("CX-9 Ambrose was named since, and has withdrawn since: what was measured stands, and the refusal names him", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    await prisma.player.update({ where: { id: d.id.Ambrose }, data: { status: "withdrawn" } });
    await refused(d, pin, () => desk.name(pin, [d.id.Lettice], showedWinners([])), somebodyNamed(d.full("Ambrose")));
  });

  it("CX-10 nineteen shown as sharing it, Ambrose named with them since, one is pressed off: refused, naming three and 17 more, and all twenty stand", async () => {
    const d = await desk.day();
    const { e } = d;
    await prisma.player.createMany({
      data: Array.from({ length: 19 }, (_, n) => ({
        eventId: e.eventId, groupId: e.groupId, name: `${MARK} member ${n + 1}`, email: e.email(`member${n + 1}`), seed: 10 + n, status: "confirmed", handicap: 0,
      })),
    });
    const nineteen = (await prisma.player.findMany({ where: { eventId: e.eventId, seed: { gte: 10 } }, orderBy: { seed: "asc" }, select: { id: true } })).map((p) => p.id);
    const green = await d.contest(["Ambrose"], THREE, { name: "zz everybody on the green", kind: "other", hole: 0 });
    await prisma.contestEntry.createMany({ data: nineteen.map((playerId) => ({ contestId: green, playerId, won: true, confirmed: true })) });
    const said = await desk.name(green, nineteen.slice(1), showedWinners(nineteen));
    expect(said.ok, "a long list of who was shown was read as a page that says nothing").toBe(false);
    // Twenty, in the order they entered: Ambrose, then the members. Twenty names would be a paragraph on a phone.
    expect(said.error).toBe(somebodyNamed(d.full("Ambrose"), ...nineteen.map((_, n) => `${MARK} member ${n + 1}`)));
    expect(said.error).toContain("member 2 and 17 more the winners since");
    expect(await prisma.contestEntry.count({ where: { contestId: green, won: true } })).toBe(20);
  });

  it("CX-11 a pot with everyone in the field in it, where nobody has a row: Ambrose named since, Lettice pressed: refused the same way", async () => {
    const d = await desk.day();
    const pin = await d.contest([], [], { entryMode: "opt-out" });
    await desk.name(pin, [d.id.Ambrose], showedWinners([]));
    await refused(d, pin, () => desk.name(pin, [d.id.Lettice], showedWinners([])), somebodyNamed(d.full("Ambrose")));
  });
});

/**
 * WHERE THE CLUB HOLDS ALREADY WHAT WAS SENT, the record's line is written only if the page HAD DRAWN that same list: her own press whose
 * answer was lost is not one it drew. `Nobody won it` from a page that shows no winner is an answer (CW-6 and CK-7, controls). These are not.
 */
describe("the club holds already what was pressed, and the page showed something else: Saved, and no line on the record", () => {
  it("CX-20 the page shows Ambrose, he was disqualified since, he is pressed off: Saved, and the contest still asks who won it", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Ambrose"]);
    expect(await disqualifyPlayer(d.id.Ambrose, "zz signed for a lower score"), "STAGING").toMatchObject({ ok: true });
    const before = await d.written(pin);
    expect(await d.waits(pin), "STAGING: his disqualification took the winner back").toBe(true);
    expect(await desk.name(pin, [], showedWinners([d.id.Ambrose])), "it is so already, so there is nothing to refuse").toMatchObject({ ok: true });
    expect(await d.waits(pin), "she said Ambrose did not win, and it was taken for nobody: every stake would go back").toBe(true);
    expect(await d.written(pin), "a line on the record of something she did not say").toEqual(before);
    // And the question can still be answered, from the page as it now is.
    expect(await desk.name(pin, [], showedWinners([]))).toMatchObject({ ok: true });
    expect([await d.waits(pin), await d.lastLine(pin)]).toEqual([false, `${PIN}: nobody won it`]);
  });

  // The fault these hold: the line judged on ANY list sent, the lost one among them.
  it.each([
    { first: "had arrived", arrived: true },
    { first: "never arrived", arrived: false },
  ])("CX-21 the page draws Ambrose, he was disqualified since, he is pressed off and the answer lost ($first); pressed off again: Saved, no line, and the contest still asks", async ({ arrived }) => {
    const d = await desk.day();
    const { Ambrose } = d.id;
    const pin = await d.contest(["Ambrose"]);
    expect(await disqualifyPlayer(Ambrose, "zz signed for a lower score"), "STAGING").toMatchObject({ ok: true });
    const before = await d.written(pin);
    expect(await d.waits(pin), "STAGING: his disqualification took the winner back").toBe(true);
    if (arrived) await desk.name(pin, [], showedWinners([Ambrose]));
    expect(await desk.name(pin, [], showedWinners([], [Ambrose]))).toMatchObject({ ok: true });
    expect(await d.waits(pin), "her own lost press was taken for a page that showed nobody, and answered a question she never saw").toBe(true);
    expect(await d.written(pin)).toEqual(before);
    // The page is then drawn again, shows nobody and asks: now it is an answer.
    expect(await desk.name(pin, [], showedWinners([]))).toMatchObject({ ok: true });
    expect([await d.waits(pin), await d.lastLine(pin)]).toEqual([false, `${PIN}: nobody won it`]);
  });

  it("CX-22 the page draws Ambrose, who is not disqualified; pressed off, the answer lost but it had arrived; pressed off again: Saved twice, no winner, ONE line", async () => {
    const d = await desk.day();
    const { Ambrose } = d.id;
    const pin = await d.contest(["Ambrose"]);
    expect(await desk.name(pin, [], showedWinners([Ambrose]))).toMatchObject({ ok: true });
    expect(await desk.name(pin, [], showedWinners([], [Ambrose])), "her own lost press was refused as somebody else's").toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual([]);
    expect((await d.written(pin)).lines).toBe(1);
  });

  it.each([
    { row: "CW-3 one after the other", together: false },
    { row: "CK-1 at the same moment", together: true },
  ])("$row, two desks name Ambrose, neither page showing him: Saved both times, and one line, not two", async ({ together }) => {
    const d = await desk.day();
    const pin = await d.contest();
    const press = () => desk.name(pin, [d.id.Ambrose], showedWinners([]));
    const said = together ? await Promise.all([press(), press()]) : [await press(), await press()];
    expect(said).toMatchObject([{ ok: true }, { ok: true }]);
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
    expect((await d.written(pin)).lines).toBe(1);
  });
});

describe("unticking from a pot of `Everyone in the field` somebody the page showed as the winner", () => {
  /** One press, one meaning: `Players opt in` takes the win with her (CK-9). Left the winner here, she is paid a pot she has no stake in. */
  it.each<{ held: Named[]; left: Named[] }>([
    { held: ["Perpetua"], left: [] },
    { held: ["Ambrose", "Perpetua"], left: ["Ambrose"] },
  ])("CK-9b $held shown as winning, Perpetua taken out: out, the win goes with her, the others stay; put back, she is in and has not won", async ({ held, left }) => {
    const d = await desk.day();
    const pin = await d.contest(held, held, { entryMode: "opt-out" });
    expect(await d.inThePot(pin), "STAGING").toEqual([...THREE]);
    expect(await desk.takeOut(pin, d.id.Perpetua, showedPot(d.ids(THREE), d.ids(held)))).toMatchObject({ ok: true });
    expect(await d.inThePot(pin)).toEqual(["Ambrose", "Lettice"]);
    expect(await d.winners(pin), "she is out of the pot, and is still paid it out of everybody else's stakes").toEqual(left);
    expect(await desk.putBack(pin, d.id.Perpetua, showedPot(d.ids(["Ambrose", "Lettice"]), d.ids(left)))).toMatchObject({ ok: true });
    expect(await d.inThePot(pin)).toEqual([...THREE]);
    expect(await d.winners(pin), "put back in the pot, she was made the winner again").toEqual(left);
  });
});

describe("unticking from the pot somebody named the winner since", () => {
  const ALL = (d: Day) => d.ids(THREE);
  const others = (d: Day, out: Named) => d.ids(THREE.filter((w) => w !== out));

  it("PT-9 the page shows all three in and no winner, Perpetua was named since, she is unticked: refused, still in, still the winner", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Perpetua"]);
    const before = await d.written(pin);
    const said = await desk.pot(pin, others(d, "Perpetua"), showedPot(ALL(d), []));
    expect(await d.written(pin), "she was taken out of a pot she had just won, and the win went with her").toEqual(before);
    expect(said).toMatchObject({ ok: false, error: stillInThePot(d.full("Perpetua")) });
  });

  it("CX-12 she is named between that press's look and its write: refused the same way", async () => {
    const d = await desk.day();
    const pin = await d.contest();
    const said = await landingFirst(() => nowWins(pin, d.id.Perpetua), () => desk.pot(pin, others(d, "Perpetua"), showedPot(ALL(d), [])));
    expect(await d.winners(pin)).toEqual(["Perpetua"]);
    expect(await d.whoIsIn(pin)).toEqual([...THREE]);
    expect(said).toMatchObject({ ok: false, error: stillInThePot(d.full("Perpetua")) });
  });

  it("CX-13 the same untick in a pot with everyone in the field in it, which is another door (`setPotExcluded`): refused, still in, still the winner", async () => {
    const d = await desk.day();
    const pin = await d.contest(["Perpetua"], ["Perpetua"], { entryMode: "opt-out" });
    const before = await d.written(pin);
    const said = await desk.takeOut(pin, d.id.Perpetua, showedPot(ALL(d), []));
    expect(await d.written(pin), "she was taken out of the pot and is still paid it, out of everybody else's stakes").toEqual(before);
    expect(said).toMatchObject({ ok: false, error: stillInThePot(d.full("Perpetua")) });
  });
});

/**
 * A NAME PRESSED AS THE WINNER WHO HAS COME OUT OF THE POT SINCE THE PAGE WAS DRAWN (the Golf Product Lead, 24 Dec 2026, ninth sheet, 1).
 * Refused, and nothing written: she would be paid a pot she has no stake in, by somebody who believed that she had one. Judged only of a
 * name the press ADDS, and only where a page showed that name as in.
 *
 * By hand, at $10 a head. `Players opt in`: the organizer holds the stakes that were ticked, so a winner is owed the pot and everybody
 * else is square. `Everyone in the field`: nobody paid first, the four others of the field are in it too, and each who is in owes $10.
 */
const OTHERS = WHO.length;
interface Kind {
  what: string;
  mode: string;
  /** What Ambrose, Lettice and Perpetua are up or down with only Ambrose the winner and Perpetua out, and with only her, all three in. */
  his: Record<Named, number>;
  hers: Record<Named, number>;
}
const KINDS: Kind[] = [
  { what: "Players opt in", mode: "opt-in", his: { Ambrose: 2000, Lettice: 0, Perpetua: 0 }, hers: { Ambrose: 0, Lettice: 0, Perpetua: 3000 } },
  {
    what: "Everyone in the field",
    mode: "opt-out",
    his: { Ambrose: 1000 + 1000 * OTHERS, Lettice: -1000, Perpetua: 0 },
    hers: { Ambrose: -1000, Lettice: -1000, Perpetua: 2000 + 1000 * OTHERS },
  },
];

describe.each(KINDS)("a name pressed as the winner who is out of the pot since: a pot of `$what`", ({ mode, his, hers }) => {
  const optIn = mode === "opt-in";
  /** A contest with everybody in it, won by these. */
  const staged = async (won: readonly Named[] = []) => {
    const d = await desk.day();
    const pin = await d.contest(won, optIn ? THREE : won, { entryMode: mode });
    expect(await d.inThePot(pin), "STAGING").toEqual([...THREE]);
    /** Everybody the page draws as in: of `Everyone in the field`, the other four too. */
    const drawnIn = (...out: Named[]) => [...(optIn ? [] : Object.values(d.e.id)), ...d.ids(THREE.filter((w) => !out.includes(w)))];
    /** Somebody taken out on a page that is up to date, as the other desk does it; and put back. */
    const takeOut = async (w: Named, winners: readonly Named[] = []) => {
      const says = showedPot(drawnIn(), d.ids(winners));
      expect(await (optIn ? desk.pot(pin, drawnIn(w), says) : desk.takeOut(pin, d.id[w], says)), "STAGING: taken out").toMatchObject({ ok: true });
      expect(await d.inThePot(pin), "STAGING: out of the pot").not.toContain(w);
    };
    const putBack = async (w: Named, winners: readonly Named[] = []) => {
      const says = showedPot(drawnIn(w), d.ids(winners));
      expect(await (optIn ? desk.pot(pin, drawnIn(), says) : desk.putBack(pin, d.id[w], says))).toMatchObject({ ok: true });
      expect(await d.inThePot(pin), "put back, and not in the pot").toContain(w);
    };
    return { d, pin, drawnIn, takeOut, putBack, linesBefore: (await d.written(pin)).lines };
  };

  it("WO-1 the page shows three in and no winner, Perpetua taken out since, she is pressed: refused; then Ambrose on the page as it now is, and he is paid", async () => {
    const { d, pin, drawnIn, takeOut } = await staged();
    await takeOut("Perpetua");
    await refused(d, pin, () => desk.name(pin, [d.id.Perpetua], showedCard({ winners: [], isIn: drawnIn() })), cameOutOfThePot(d.full("Perpetua")));
    expect(await d.winners(pin)).toEqual([]);
    expect(await desk.name(pin, [d.id.Ambrose], showedCard({ winners: [], isIn: drawnIn("Perpetua") }))).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
    expect(await d.settled()).toEqual(his);
  });

  it("WO-1b two pressed and one of them is out: neither is saved; and where both are out, the first in the field's order is named, alone", async () => {
    const { d, pin, drawnIn, takeOut } = await staged();
    const says = showedCard({ winners: [], isIn: drawnIn() });
    await takeOut("Perpetua");
    await refused(d, pin, () => desk.name(pin, d.ids(["Ambrose", "Perpetua"]), says), cameOutOfThePot(d.full("Perpetua")));
    if (optIn) await prisma.contestEntry.deleteMany({ where: { contestId: pin, playerId: d.id.Lettice } });
    else await prisma.contestEntry.create({ data: { contestId: pin, playerId: d.id.Lettice, excluded: true, confirmed: false } });
    await refused(d, pin, () => desk.name(pin, d.ids(["Perpetua", "Lettice"]), says), cameOutOfThePot(d.full("Lettice")));
  });

  it("WO-2 CONTROL the same, and she was put back before the press: Saved, one line, and she is paid", async () => {
    const { d, pin, drawnIn, takeOut, putBack, linesBefore } = await staged();
    await takeOut("Perpetua");
    await putBack("Perpetua");
    expect(await desk.name(pin, [d.id.Perpetua], showedCard({ winners: [], isIn: drawnIn() })), "she is in the pot, and was refused").toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Perpetua"]);
    expect((await d.written(pin)).lines).toBe(linesBefore + 1);
    expect(await d.settled()).toEqual(hers);
  });

  it("WO-3 the page shows Ambrose winning, and he is; Perpetua taken out since is pressed as level with him: refused, and he is paid alone", async () => {
    const { d, pin, drawnIn, takeOut } = await staged(["Ambrose"]);
    await takeOut("Perpetua", ["Ambrose"]);
    const press = () => desk.name(pin, d.ids(["Ambrose", "Perpetua"]), showedCard({ winners: [d.id.Ambrose], isIn: drawnIn() }));
    await refused(d, pin, press, cameOutOfThePot(d.full("Perpetua")));
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
    expect(await d.settled()).toEqual(his);
  });

  it("WO-4 Perpetua taken out AND Ambrose named since: refused by who has won, and by that alone", async () => {
    const { d, pin, drawnIn, takeOut } = await staged();
    await takeOut("Perpetua");
    expect(await desk.name(pin, [d.id.Ambrose], showedCard({ winners: [], isIn: drawnIn("Perpetua") })), "STAGING").toMatchObject({ ok: true });
    await refused(d, pin, () => desk.name(pin, [d.id.Perpetua], showedCard({ winners: [], isIn: drawnIn() })), somebodyNamed(d.full("Ambrose")));
  });

  // Whichever of the lists shows her as in, she was shown as in. On the card they are one list, sent with each.
  it.each([
    { drawn: "both of the lists", newest: true, last: true },
    { drawn: "only the older list", newest: false, last: true },
    { drawn: "only the newest list", newest: true, last: false },
  ])("WO-5 she is pressed, the answer lost, and it had arrived; taken out since, and the win with her; pressed again, $drawn showing her in: refused, and no winner", async ({ newest, last }) => {
    const { d, pin, drawnIn, takeOut } = await staged();
    const { Perpetua } = d.id;
    expect(await desk.name(pin, [Perpetua], showedCard({ winners: [], isIn: drawnIn() })), "STAGING: it had arrived").toMatchObject({ ok: true });
    await takeOut("Perpetua", ["Perpetua"]);
    expect(await d.winners(pin), "STAGING: the win went with her").toEqual([]);
    const shown = (isIn: boolean) => (isIn ? drawnIn() : drawnIn("Perpetua"));
    const again = showedCard({ winners: [Perpetua], isIn: shown(newest) }, { winners: [], isIn: shown(last) });
    await refused(d, pin, () => desk.name(pin, [Perpetua], again), cameOutOfThePot(d.full("Perpetua")));
    expect(await d.winners(pin)).toEqual([]);
  });

  it("WO-6 she is taken out between this press's look and its write: refused the same way", async () => {
    const { d, pin, drawnIn, linesBefore } = await staged();
    const out = () =>
      optIn
        ? prisma.contestEntry.deleteMany({ where: { contestId: pin, playerId: d.id.Perpetua } })
        : prisma.contestEntry.create({ data: { contestId: pin, playerId: d.id.Perpetua, excluded: true, confirmed: false } });
    const said = await landingFirst(out, () => desk.name(pin, [d.id.Perpetua], showedCard({ winners: [], isIn: drawnIn() })));
    expect(await d.winners(pin), "who is in the pot was read before the lock").toEqual([]);
    expect(said).toMatchObject({ ok: false, error: cameOutOfThePot(d.full("Perpetua")) });
    expect((await d.written(pin)).lines).toBe(linesBefore);
  });

  it("WO-7 CONTROL Perpetua taken out since, and Ambrose, who is in, is pressed on the same page: Saved, and he is paid", async () => {
    const { d, pin, drawnIn, takeOut } = await staged();
    await takeOut("Perpetua");
    expect(await desk.name(pin, [d.id.Ambrose], showedCard({ winners: [], isIn: drawnIn() })), "refused for somebody nobody pressed").toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
    expect(await d.settled()).toEqual(his);
  });

  it("WO-8 CONTROL she holds the prize with no stake in it, and the page shows it: Ambrose added as level is Saved with her, and then she is pressed off", async () => {
    const { d, pin, drawnIn } = await staged(["Perpetua"]);
    const { Ambrose, Perpetua } = d.id;
    await prisma.contestEntry.updateMany({ where: { contestId: pin, playerId: Perpetua }, data: optIn ? { confirmed: false } : { excluded: true } });
    expect([await d.inThePot(pin), await d.winners(pin)], "STAGING: out, and its winner").toEqual([["Ambrose", "Lettice"], ["Perpetua"]]);
    const both = await desk.name(pin, [Perpetua, Ambrose], showedCard({ winners: [Perpetua], isIn: drawnIn() }));
    expect(both, "she holds it already: this press does not name her").toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Ambrose", "Perpetua"]);
    expect(await desk.name(pin, [Ambrose], showedCard({ winners: [Perpetua, Ambrose], isIn: drawnIn() })), "she cannot be pressed off").toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
  });

  it("WO-9 the refused press sent again from the same page: refused again", async () => {
    const { d, pin, drawnIn, takeOut } = await staged();
    await takeOut("Perpetua");
    const press = () => desk.name(pin, [d.id.Perpetua], showedCard({ winners: [], isIn: drawnIn() }));
    for (let sent = 0; sent < 2; sent += 1) await refused(d, pin, press, cameOutOfThePot(d.full("Perpetua")));
  });

  it("WO-10 CONTROL a press that says nothing of who was in, and one whose page showed her as out: written as sent", async () => {
    const { d, pin, drawnIn, takeOut } = await staged();
    await takeOut("Perpetua");
    expect(await desk.name(pin, [d.id.Perpetua], showedWinners([]))).toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Perpetua"]);
    expect(await desk.name(pin, [], showedWinners([d.id.Perpetua]))).toMatchObject({ ok: true });
    expect(await desk.name(pin, [d.id.Perpetua], showedCard({ winners: [], isIn: drawnIn("Perpetua") })), "she could see that Perpetua was out").toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Perpetua"]);
  });

  it("WO-11 she is out of the pot and still its winner, as an older version left it; put back: in, and still the winner", async () => {
    const { d, pin, putBack } = await staged(["Perpetua"]);
    await prisma.contestEntry.updateMany({ where: { contestId: pin, playerId: d.id.Perpetua }, data: { confirmed: false, excluded: !optIn } });
    expect([await d.inThePot(pin), await d.winners(pin)], "STAGING").toEqual([["Ambrose", "Lettice"], ["Perpetua"]]);
    await putBack("Perpetua", ["Perpetua"]);
    expect(await d.winners(pin), "put back in the pot, and the win was taken from her unsaid").toEqual(["Perpetua"]);
    expect((await d.written(pin)).rows.find((r) => r.playerId === d.id.Perpetua)).toMatchObject({ won: true, confirmed: true, excluded: false });
  });

  it("WO-12 CONTROL she is out and has not won; put back: in, and not the winner", async () => {
    const { d, pin, takeOut, putBack } = await staged(["Ambrose"]);
    await takeOut("Perpetua", ["Ambrose"]);
    await putBack("Perpetua", ["Ambrose"]);
    expect(await d.winners(pin)).toEqual(["Ambrose"]);
    // Of `Everyone in the field`, somebody who is simply in has no row, as before anybody took her out.
    expect((await d.written(pin)).rows.filter((r) => r.playerId === d.id.Perpetua)).toHaveLength(optIn ? 1 : 0);
  });
});

describe("a name pressed as the winner who has left the field since", () => {
  const gone = (d: Day) => prisma.player.update({ where: { id: d.id.Perpetua }, data: { status: "withdrawn" } });

  it("WO-13 CONTROL `Players opt in`, her stake is in and she has withdrawn since: what was measured stands, Saved, and she is paid", async () => {
    const d = await desk.day();
    const pin = await d.contest();
    await gone(d);
    expect(await desk.name(pin, [d.id.Perpetua], showedCard({ winners: [], isIn: d.ids(THREE) })), "withdrawing is not a refund").toMatchObject({ ok: true });
    expect(await d.winners(pin)).toEqual(["Perpetua"]);
    expect(await d.settled()).toEqual({ Ambrose: 0, Lettice: 0, Perpetua: 3000 });
  });

  it("WO-14 `Everyone in the field`, she has withdrawn since and no stake of hers was kept: refused, and it says so", async () => {
    const d = await desk.day();
    const pin = await d.contest([], [], { entryMode: "opt-out" });
    await gone(d);
    const press = () => desk.name(pin, [d.id.Perpetua], showedCard({ winners: [], isIn: [...Object.values(d.e.id), ...d.ids(THREE)] }));
    await refused(d, pin, press, noStakeAndLeft(d.full("Perpetua")));
  });

  it("WO-15 `Players opt in`, her stake was unticked and she is only asking to join now: refused, for an ask is not a stake", async () => {
    const d = await desk.day();
    const pin = await d.contest();
    await prisma.contestEntry.updateMany({ where: { contestId: pin, playerId: d.id.Perpetua }, data: { confirmed: false } });
    await refused(d, pin, () => desk.name(pin, [d.id.Perpetua], showedCard({ winners: [], isIn: d.ids(THREE) })), cameOutOfThePot(d.full("Perpetua")));
  });
});

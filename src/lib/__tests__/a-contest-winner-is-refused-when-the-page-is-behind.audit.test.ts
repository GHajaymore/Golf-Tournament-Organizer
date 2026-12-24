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
import { handedBack, showedPot, showedWinners, somebodyNamed, stillInThePot, TOOK_THE_WINNER_OFF } from "./who-was-shown-as-the-winner";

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

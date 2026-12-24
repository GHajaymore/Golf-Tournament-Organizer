import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE INDEX DOOR JUDGES EVERY FIGURE THE PRESS SAW, AND A FIGURE THE CLUB ALREADY HOLDS WRITES NOTHING (the Golf Product Lead's
 * ruling of 23 Dec 2026, R1 to R4 and rule 4; the Principal Engineer's design for the five screens, 23 Dec 2026, section 3.4, rows
 * D1 to D5). Hard cases written before the build, by the Test Engineer, not the builder. Real rows.
 *
 * `setPlayerIndex` is the one door to an entry's index from a tournament (Entries' box and kind control, the "also on Members"
 * offer, a round's Change). Today it reads ONE figure seen (`expectedFrom` with `expectedKind`). After a lost answer the screen has
 * seen two: the index the club last held and the one it sent whose answer never came (R1). So:
 *
 *   D1  opened 12.4, 14.2 sent and lost, 15.3 typed: the club holding 12.4 or 14.2 is the secretary's own figure, and 15.3 is
 *       saved (R2); holding another organizer's 13.1, it is refused in the door's own sentence, naming 13.1, and `changed` hands
 *       back the figure and the kind held.
 *   D2  the figure and its kind are ONE record (R4): seen a nine-hole 12.4 and an eighteen-hole 14.2, the club holding an
 *       eighteen-hole 12.4 (the figure of one record, the kind of the other) is refused. A nine-hole 12.4 is 24.8 over eighteen.
 *   D3  rule 4 is asked FIRST: the lost 15.3 landed, and the same 15.3 sent again is Saved with no second history line; with the
 *       Members offer, one "Committee adjustment (Rule 7.1)" line, never two.
 *   D4  an unchanged Save writes no history line ("12.4 → 12.4" today). CONTROL: asked "and on Members" while Members holds
 *       another figure, the press still reaches Members (review of 23 Dec, item 7).
 *   D5  CONTROLS: `expectedFrom` alone still saves and still refuses; a press that says neither is refused (the door never stores
 *       a blind press); a `saw` of the wrong shape says nothing; of nine records the ninth is never read.
 *   D6  the figure already held, sent "and on Members" by an assistant, who may not change Members: refused in that rule's words, as
 *       any other figure of hers is, and never told it is done on Members. CONTROLS: the same without Members, and the organizer's.
 *
 * Every figure is a decimal index, worked by hand: no Course Handicap is asserted here (this door stores the index; the rounds
 * work their strokes from it elsewhere).
 *
 * Expected on f6650ceb1 (NOT RUN here; the desktop runs no tests): D1 red for 12.4 and 14.2 (`saw` is not read, so a press with
 * no `expectedFrom` is refused every time), green for 13.1; D2 red for the two the press saw, green for the refusal; D3 green by
 * reading (today the resend is refused-then-Saved by the rule-4 test inside the refusal); D4 red (a line is written); D5 green.
 *
 *   npx vitest run --config vitest.audit.config.ts the-index-door-judges-every-figure-seen
 */

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setPlayerIndex } = await import("@/app/actions/player-index");
/** The door's payload. After the build it takes `saw` and leaves `expectedFrom` optional; cast, so this file compiles either side. */
type IndexInput = Parameters<typeof setPlayerIndex>[1];

const plain = new PrismaClient();
const MARK = "zz-index-door-seen-audit";
const RUN = `${process.pid}`;
const NAME = `${MARK} Elowen Strathmere`;
const HISTORY = ["Index changed", "Committee adjustment (Rule 7.1)"];
const REASON = "Committee adjustment after the club championship";
const ids = { org: "", event: "", player: "", member: "" };

async function scrub() {
  await plain.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await plain.user.create({ data: { email, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  ids.org = (
    await plain.organization.create({ data: { name: `${MARK} club`, kind: "club", handicapPolicy: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })
  ).id;
  ids.event = (
    await plain.event.create({
      data: {
        organizationId: ids.org, name: `${MARK} Autumn Open`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${RUN}`, teePolicy: "own",
      },
    })
  ).id;
  await plain.account.create({ data: { eventId: ids.event, email, name: `${MARK} secretary`, role: "admin" } });
  await plain.stage.create({ data: { eventId: ids.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  const memberEmail = `${MARK}-elowen-${RUN}@example.invalid`;
  ids.member = (
    await plain.member.create({
      data: { organizationId: ids.org, name: NAME, email: memberEmail, handicap: 12.4, handicapType: "18", handicapSource: "manual" },
    })
  ).id;
  ids.player = (
    await plain.player.create({
      data: {
        eventId: ids.event, name: NAME, email: memberEmail, handicap: 12.4, handicapType: "18", handicapSource: "manual", seed: 1, status: "confirmed",
        memberId: ids.member,
      },
    })
  ).id;
  session = { eventId: ids.event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await plain.$disconnect();
  }
});

beforeEach(async () => {
  // As the club holds it when the secretary's row was drawn: an eighteen-hole 12.4, here and on Members, and no history yet.
  await plain.player.update({ where: { id: ids.player }, data: { handicap: 12.4, handicapType: "18", handicapSource: "manual" } });
  await plain.member.update({ where: { id: ids.member }, data: { handicap: 12.4, handicapType: "18", handicapSource: "manual" } });
  await plain.auditLog.deleteMany({ where: { eventId: ids.event } });
});

type Kind = "9" | "18";
const rec = (handicap: number, handicapType: Kind) => ({ handicap, handicapType });
/** A press of the index, as the screen will make it after the build: the figure, its kind, and every record it saw, newest first. */
const press = (fields: Record<string, unknown>) =>
  setPlayerIndex(ids.player, { alsoMember: false, reason: "", ...fields } as unknown as IndexInput);
const anotherOrganizer = (handicap: number, handicapType: Kind = "18") =>
  plain.player.update({ where: { id: ids.player }, data: { handicap, handicapType, handicapSource: "manual" } });
const entry = () => plain.player.findUniqueOrThrow({ where: { id: ids.player }, select: { handicap: true, handicapType: true } });
const onMembers = () => plain.member.findUniqueOrThrow({ where: { id: ids.member }, select: { handicap: true, handicapType: true } });
/** The door's history lines for this tournament, oldest first. */
const history = () =>
  plain.auditLog.findMany({ where: { eventId: ids.event, action: { in: HISTORY } }, select: { action: true, detail: true }, orderBy: { createdAt: "asc" } });
/** The door's own sentence, word for word (`setPlayerIndex`'s `meanwhile`, kept by Golf, "Two more, 23 Dec", 2). */
const meanwhile = (now: string) => `${NAME}'s index was changed to ${now} meanwhile. Look again before saving.`;

describe("D1 a press that saw two figures: the club holding either is the secretary's own (R1, R2)", () => {
  // Opened on 12.4; 14.2 sent and its answer lost; 15.3 typed now.
  const SAW = [rec(14.2, "18"), rec(12.4, "18")];

  for (const held of [12.4, 14.2]) {
    it(`D1 15.3 sent having seen 14.2 and 12.4; the club holds ${held}: saved, one history line`, async () => {
      await anotherOrganizer(held);
      const said = await press({ index: 15.3, kind: "18", saw: SAW });
      expect(said.ok, `the club holds ${held}, a figure this press saw, and it was refused: ${said.error ?? ""}`).toBe(true);
      expect(await entry()).toEqual({ handicap: 15.3, handicapType: "18" });
      const lines = await history();
      expect(lines.map((l) => l.action), "a stored change writes exactly one history line").toEqual(["Index changed"]);
      expect(lines[0].detail, "the line does not say the move from the figure held to 15.3").toContain(`index ${held} → 15.3`);
    });
  }

  it("D1 the same press; the club holds another organizer's 13.1: refused naming 13.1, the figure and the kind handed back, nothing written", async () => {
    await anotherOrganizer(13.1);
    const said = await press({ index: 15.3, kind: "18", saw: SAW });
    expect(await entry(), "15.3 was stored over a 13.1 nobody showed the secretary").toEqual({ handicap: 13.1, handicapType: "18" });
    expect(said.ok).toBe(false);
    expect(said.error, "the refusal is not the door's meanwhile sentence naming 13.1").toBe(meanwhile("13.1"));
    expect(said.changed, "the answer does not hand back the figure AND the kind held, so the row cannot be drawn with them").toEqual({ handicap: 13.1, handicapType: "18" });
    expect(await history(), "a refused press wrote a history line").toEqual([]);
  });
});

describe("D2 the figure and its kind are one record (R4)", () => {
  // Opened on a nine-hole 12.4 (24.8 over eighteen); an eighteen-hole 14.2 sent and its answer lost; an eighteen-hole 15.3 now.
  const SAW = [rec(14.2, "18"), rec(12.4, "9")];

  for (const [held, kind] of [
    [12.4, "9"],
    [14.2, "18"],
  ] as const) {
    it(`D2 the club holds ${kind === "9" ? "a nine-hole" : "an eighteen-hole"} ${held}, one record seen whole: saved`, async () => {
      await anotherOrganizer(held, kind);
      const said = await press({ index: 15.3, kind: "18", saw: SAW });
      expect(said.ok, `the club holds a record this press saw, whole, and it was refused: ${said.error ?? ""}`).toBe(true);
      expect(await entry()).toEqual({ handicap: 15.3, handicapType: "18" });
    });
  }

  it("D2 the club holds an eighteen-hole 12.4: the figure of one record seen and the kind of the other. Refused, naming it", async () => {
    await anotherOrganizer(12.4, "18");
    const said = await press({ index: 15.3, kind: "18", saw: SAW });
    expect(await entry(), "the figure and the kind were matched part by part, one from each record seen, and 15.3 was stored").toEqual({ handicap: 12.4, handicapType: "18" });
    expect(said.ok).toBe(false);
    expect(said.error).toBe(meanwhile("12.4"));
    expect(said.changed).toEqual({ handicap: 12.4, handicapType: "18" });
  });
});

describe("D3 rule 4 first: the lost press landed, and the same figure sent again writes nothing twice", () => {
  it("D3 15.3 sent over 12.4 lands, its answer lost; 15.3 sent again having seen 15.3 and 12.4: Saved, and still ONE history line", async () => {
    // The press whose answer was lost, made as the row makes it today: it reaches the club and is stored.
    const lost = await press({ index: 15.3, kind: "18", expectedFrom: 12.4, expectedKind: "18" });
    expect(lost.ok, `STAGING: the first press did not land, so the resend proves nothing: ${lost.error ?? ""}`).toBe(true);
    expect((await history()).length, "STAGING: the first press wrote no line").toBe(1);

    const again = await press({ index: 15.3, kind: "18", saw: [rec(15.3, "18"), rec(12.4, "18")] });
    expect(again.ok, `the club holds the very figure sent, and the resend was refused: ${again.error ?? ""}`).toBe(true);
    expect(await entry()).toEqual({ handicap: 15.3, handicapType: "18" });
    expect((await history()).map((l) => l.detail), "the resend wrote a second history line (\"15.3 → 15.3\")").toHaveLength(1);
  });

  it("D3 the same with the Members offer: the committee's 15.3 lands on the entry and on Members; sent again, ONE Rule 7.1 line, never two", async () => {
    const lost = await press({ index: 15.3, kind: "18", expectedFrom: 12.4, expectedKind: "18", alsoMember: true, reason: REASON });
    expect(lost.ok, `STAGING: the first press did not land: ${lost.error ?? ""}`).toBe(true);
    expect(await onMembers(), "STAGING: Members did not take the first press").toEqual({ handicap: 15.3, handicapType: "18" });

    const again = await press({ index: 15.3, kind: "18", saw: [rec(15.3, "18"), rec(12.4, "18")], alsoMember: true, reason: REASON });
    expect(again.ok, `the entry and Members hold the figure sent, and the resend was refused: ${again.error ?? ""}`).toBe(true);
    expect(await onMembers()).toEqual({ handicap: 15.3, handicapType: "18" });
    const lines = await history();
    expect(lines.map((l) => l.action), "the resend recorded a second committee adjustment on the member's record").toEqual(["Committee adjustment (Rule 7.1)"]);
  });
});

describe("D4 an unchanged Save writes no history line", () => {
  it("D4 12.4 sent over the 12.4 the row shows and the club holds: Saved, nothing written, no \"12.4 → 12.4\" line", async () => {
    const asToday = await press({ index: 12.4, kind: "18", expectedFrom: 12.4, expectedKind: "18" });
    expect(asToday.ok, asToday.error ?? "").toBe(true);
    const asBuilt = await press({ index: 12.4, kind: "18", saw: [rec(12.4, "18")] });
    expect(asBuilt.ok, asBuilt.error ?? "").toBe(true);
    expect(await entry()).toEqual({ handicap: 12.4, handicapType: "18" });
    expect((await history()).map((l) => l.detail), "an unchanged Save wrote a history line").toEqual([]);
  });

  it("D4 CONTROL the entry unchanged, but asked \"and on Members\" while Members holds 11.6: the press reaches Members, with one Rule 7.1 line", async () => {
    await plain.member.update({ where: { id: ids.member }, data: { handicap: 11.6 } });
    // Both ways of saying it saw 12.4, so this control is green on either side of the build.
    const said = await press({ index: 12.4, kind: "18", saw: [rec(12.4, "18")], expectedFrom: 12.4, expectedKind: "18", alsoMember: true, reason: REASON });
    expect(said.ok, `the push to Members was refused: ${said.error ?? ""}`).toBe(true);
    expect(await onMembers(), "rule 4 answered Saved for the entry alone and Members kept 11.6").toEqual({ handicap: 12.4, handicapType: "18" });
    expect((await history()).map((l) => l.action)).toEqual(["Committee adjustment (Rule 7.1)"]);
  });
});

describe("D5 CONTROLS: the one figure the screens send today, and presses that say nothing", () => {
  it("D5 `expectedFrom` alone, 9.8 over the 12.4 seen and held: saved", async () => {
    const said = await press({ index: 9.8, kind: "18", expectedFrom: 12.4, expectedKind: "18" });
    expect(said.ok, said.error ?? "").toBe(true);
    expect(await entry()).toEqual({ handicap: 9.8, handicapType: "18" });
  });

  it("D5 `expectedFrom` alone, 9.8 over the 12.4 seen while the club holds 13.1: refused naming 13.1", async () => {
    await anotherOrganizer(13.1);
    const said = await press({ index: 9.8, kind: "18", expectedFrom: 12.4, expectedKind: "18" });
    expect(said.ok).toBe(false);
    expect(said.error).toBe(meanwhile("13.1"));
    expect(await entry()).toEqual({ handicap: 13.1, handicapType: "18" });
  });

  it("D5 a press that says neither what it saw nor `expectedFrom` is refused: the door never stores a blind press", async () => {
    const said = await press({ index: 9.8, kind: "18" });
    expect(said.ok, "a press that said nothing of what it saw was stored").toBe(false);
    expect(await entry()).toEqual({ handicap: 12.4, handicapType: "18" });
    expect(await history()).toEqual([]);
  });

  it("D5 a `saw` of the wrong shape says nothing: alone it is refused; beside `expectedFrom` the one figure is judged", async () => {
    for (const bad of ["12.4", ["12.4", rec(12.4, "18")], []]) {
      const said = await press({ index: 9.8, kind: "18", saw: bad });
      expect(said.ok, `a saw of ${JSON.stringify(bad)} was read as having seen the 12.4 held`).toBe(false);
    }
    expect(await entry()).toEqual({ handicap: 12.4, handicapType: "18" });
    const withOne = await press({ index: 9.8, kind: "18", saw: "12.4", expectedFrom: 12.4, expectedKind: "18" });
    expect(withOne.ok, `a malformed saw beside the expectedFrom held was refused: ${withOne.error ?? ""}`).toBe(true);
    expect(await entry()).toEqual({ handicap: 9.8, handicapType: "18" });
  });

  it("D5 nine records, the 12.4 held only in the ninth: at most eight are read, so it is refused naming 12.4", async () => {
    const nine = [20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8].map((h) => rec(h, "18")).concat([rec(12.4, "18")]);
    const said = await press({ index: 15.3, kind: "18", saw: nine });
    expect(said.ok, "a ninth record was read").toBe(false);
    expect(said.error).toBe(meanwhile("12.4"));
    expect(await entry()).toEqual({ handicap: 12.4, handicapType: "18" });
  });
});

describe("D6 the figure already held, sent \"and on Members\" by somebody who may not change Members", () => {
  const NOT_HERS = "Only the club's organizer can change an index on Members.";
  /** 12.4 here and on Members, as `beforeEach` leaves it, and sent again having seen it. */
  const again = (alsoMember: boolean) => press({ index: 12.4, kind: "18", saw: [rec(12.4, "18")], alsoMember, reason: alsoMember ? REASON : "" });
  const asAssistant = async <T,>(run: () => Promise<T>): Promise<T> => {
    const organizer = session;
    session = { ...organizer!, role: "assistant", viewRole: "assistant" };
    try {
      return await run();
    } finally {
      session = organizer;
    }
  };

  it("D6 the assistant's 12.4 \"and on Members\": refused, naming who may, with no word that Members holds it, and nothing written", async () => {
    const said = await asAssistant(() => again(true));
    expect(said.ok, `an assistant was told it is done on Members: ${said.said ?? ""}`).toBe(false);
    expect(said.error).toBe(NOT_HERS);
    expect(said.said).toBeUndefined();
    expect(await onMembers()).toEqual({ handicap: 12.4, handicapType: "18" });
    expect(await history()).toEqual([]);
  });

  it("D6 the same answer whatever Members holds: with 11.6 there, the same refusal, and 11.6 stands", async () => {
    await plain.member.update({ where: { id: ids.member }, data: { handicap: 11.6 } });
    const said = await asAssistant(() => again(true));
    expect(said).toMatchObject({ ok: false, error: NOT_HERS });
    expect(await onMembers()).toEqual({ handicap: 11.6, handicapType: "18" });
  });

  it("D6 CONTROLS the assistant's 12.4 for the tournament alone, and the organizer's \"and on Members\": Saved, and nothing written", async () => {
    expect(await asAssistant(() => again(false))).toMatchObject({ ok: true });
    expect(await again(true)).toMatchObject({ ok: true });
    expect(await history()).toEqual([]);
  });
});

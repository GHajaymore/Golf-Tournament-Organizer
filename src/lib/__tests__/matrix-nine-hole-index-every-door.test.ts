import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A NINE-HOLE INDEX IS DOUBLED ONCE, WHICHEVER DOOR IT COMES THROUGH AND WHICHEVER REPLACES IT
 * (H13 5, 6 and 7, H17 F5, 13 Dec 2026).
 *
 * Every door that writes an index, pressed for real over the in-memory database, on the two axes the fixtures were
 * missing: what the row held before (a nine-hole index or an 18-hole one) and what the door was told.
 *
 * THE FIGURES, BY HAND, never from the code. A Handicap Index is an 18-hole figure (Rules of Handicapping; a
 * nine-hole score makes an 18-hole Score Differential, 5.1b), and a nine-hole round takes half of it to a tenth
 * (6.1b). The older nine-hole index N is worth 2N over eighteen: 6.8 is 13.6. No set of tees is rated in these
 * rounds unless the test says so, and the allowance is 100 per cent, so what a player plays off is the index itself
 * rounded once: 13.6 is 14, 14.2 is 14, 28.4 would be 28.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const session = { userId: "u", name: "Zz Secretary", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (o) => ({ ...(await o<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (o) => ({ ...(await o<object>()), sessionOnScreen: async () => session, sessionOrRefusal: async () => ({ session }) }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
// A club that plays off its association's indexes only is one whose association answers: off, as it is today, unless a test says so.
const link = vi.hoisted(() => ({ live: false }));
vi.mock("@/lib/integrations/federation-link", () => ({ federationLinkLive: () => link.live }));
const access = { canEdit: true, canManage: true, organizationId: "o" };
vi.mock("@/lib/services/org-access", async (o) => ({ ...(await o<object>()), organizationAccessFor: async () => access, organizationAccess: async () => access }));

const roster = await import("@/app/actions/roster");
const { setPlayerIndex, indexChangeFacts } = await import("@/app/actions/player-index");
const { updateSignup, addSignup, importCsvSignups, previewCsvSignups } = await import("@/app/actions/tournament");
const { autoDrawTeams } = await import("@/app/actions/teams");
const { createMatch } = await import("@/app/actions/match-setup");
const { upsertMember } = await import("@/lib/services/roster");
const { memberHandicapRecord } = await import("@/lib/services/handicap-record");
const { loadEventStateUncached } = await import("@/lib/services/tournament");
const { storedIndex, kindOfFigure, eighteenHoleFigure, inEighteens } =await import("@/lib/domain/stored-index");
const NewMatchPage = (await import("@/app/match/new/page")).default;

type Kind = "9" | "18";
type Row = Record<string, unknown>;
/** The same golfer, held either way: 6.8 for nine holes, 13.6 for eighteen. */
const HELD: Record<Kind, number> = { "9": 6.8, "18": 13.6 };

const PAR70 = [4, 4, 3, 4, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const PAR71 = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 18, 4, 2, 12, 6, 16, 10, 14];

const stage = (id: string, position: number, over: Row = {}) =>
  fake.add("Stage", { id, eventId: "e", position, type: "Stroke Play Round", format: "Stroke Play", description: id, holes: 18, scoringBasis: "net", handicapAllowance: 100, ...over });
const course = (id: string, pars: number[]) => {
  fake.add("Course", { id, organizationId: "o", name: `zz ${id}`, city: "", address: "", pars: JSON.stringify(pars), yards: "", strokeIndex: JSON.stringify(SI) });
  fake.add("EventCourse", { eventId: "e", courseId: id });
  fake.db.Event[0].courseId = id;
};
const member = () => fake.db.Member.find((m) => m.id === "mP")!;
const entry = (id = "P") => fake.db.Player.find((p) => p.id === id)!;
/** The member, and (unless told) their entry in the event, both held the same way. */
function golfer(held: Kind, entered = true) {
  fake.add("Member", { id: "mP", organizationId: "o", name: "Zz Pat", email: "pat@example.invalid", handicap: HELD[held], handicapType: held });
  if (entered) fake.add("Player", { id: "P", eventId: "e", memberId: "mP", name: "Zz Pat", email: "pat@example.invalid", seed: 1, status: "confirmed", handicap: HELD[held], handicapType: held });
}
/** What the app gives that entry in a round: the board's own figure, never a second calculation. */
const playsOff = async (id: string, round = "s") => (await loadEventStateUncached("e"))!.strokeHandicapFor(id, round);

beforeEach(() => {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", { id: "e", organizationId: "o", name: "zz medal", dates: "", format: "stroke", course: "", city: "", address: "", regDeadline: "", shareToken: "zz", status: "draft", shape: "tournament", createdAt: new Date("2026-12-12T10:00:00Z") });
  stage("s", 0);
  stage("n", 1, { holes: 9, nine: "back" });
});

describe("the index as it is held", () => {
  it("6.8 (9) and 13.6 are one golfer: 14 over eighteen off 70.1/125 par 71, 7 over nine", async () => {
    // Eighteen: 13.6 x 125/113 = 15.044, less 0.9 = 14.144, 14. Nine, half of everything: 7.522 - 0.45 = 7.072, 7.
    for (const held of ["9", "18"] as const) {
      course(`home${held}`, PAR71);
      fake.add("Tee", { id: `white${held}`, courseId: `home${held}`, name: "White", courseRating: 70.1, slopeRating: 125, par: 71 });
      fake.db.Player = [];
      fake.db.Member = [];
      golfer(held);
      expect([await playsOff("P"), await playsOff("P", "n")], held).toEqual([14, 7]);
      fake.db.EventCourse = [];
    }
  });
});

describe("the committee puts in an index for this tournament (Handicaps for this round)", () => {
  for (const held of ["9", "18"] as const) {
    it(`an 18-hole 14.2 for an entry held at ${held} holes plays off 14, and 7 over nine`, async () => {
      golfer(held);
      const r = await setPlayerIndex("P", { index: 14.2, kind: "18", expectedFrom: HELD[held], expectedKind: held, alsoMember: false, reason: "" });
      expect(r.ok, r.error).toBe(true);
      expect(entry()).toMatchObject({ handicap: 14.2, handicapType: "18", handicapSource: "manual" });
      expect([await playsOff("P"), await playsOff("P", "n")]).toEqual([14, 7]);
      // Members untouched: nobody ticked it.
      expect(member()).toMatchObject({ handicap: HELD[held], handicapType: held });
    });
  }

  it("a caller that does not say which index it is gives a Handicap Index", async () => {
    golfer("9");
    const r = await setPlayerIndex("P", { index: 14.2, expectedFrom: 6.8, expectedKind: "9", alsoMember: false, reason: "" } as never);
    expect(r.ok, r.error).toBe(true);
    expect(await playsOff("P")).toBe(14);
  });

  it("the editor is told the entry is nine-hole, and what it is worth over eighteen", async () => {
    golfer("9");
    expect(await indexChangeFacts("P")).toMatchObject({ from: 6.8, fromKind: "9", fromOverEighteen: 13.6 });
    fake.db.Player = [];
    fake.db.Member = [];
    golfer("18");
    expect(await indexChangeFacts("P")).toMatchObject({ from: 13.6, fromKind: "18", fromOverEighteen: 13.6 });
  });

  it("the Entries row sends the kind it shows: 7.1 beside 9h is 14.2 over eighteen, and the kind alone can change", async () => {
    golfer("9");
    await setPlayerIndex("P", { index: 7.1, kind: "9", expectedFrom: 6.8, expectedKind: "9", alsoMember: false, reason: "" });
    expect([await playsOff("P"), await playsOff("P", "n")]).toEqual([14, 7]);
    await setPlayerIndex("P", { index: 7.1, kind: "18", expectedFrom: 7.1, expectedKind: "9", alsoMember: false, reason: "" });
    // Now an 18-hole 7.1: 7 over eighteen, and half of it, 3.55, to a tenth 3.6, is 4 over nine.
    expect([await playsOff("P"), await playsOff("P", "n")]).toEqual([7, 4]);
  });

  it("pushed on to Members it is an 18-hole index there too, and a nine-hole figure is never pushed", async () => {
    golfer("18");
    fake.db.Player[0].handicap = 6.8;
    fake.db.Player[0].handicapType = "9";
    const nine = await setPlayerIndex("P", { index: 7.1, kind: "9", expectedFrom: 6.8, expectedKind: "9", alsoMember: true, reason: "zz" });
    expect(nine.error).toMatch(/18-hole/);
    expect(member()).toMatchObject({ handicap: 13.6, handicapType: "18" });
    const r = await setPlayerIndex("P", { index: 14.2, kind: "18", expectedFrom: 6.8, expectedKind: "9", alsoMember: true, reason: "zz" });
    expect(r.ok, r.error).toBe(true);
    for (const row of [member(), entry()]) expect(row).toMatchObject({ handicap: 14.2, handicapType: "18" });
  });

  it("a box opened on 13.6 is refused once Entries says the 6.8 was an 18-hole index all along", async () => {
    golfer("9");
    // The round's box is open: it read a nine-hole 6.8 and offers 13.6.
    const open = await indexChangeFacts("P");
    expect(open).toMatchObject({ from: 6.8, fromKind: "9", fromOverEighteen: 13.6 });
    // Somebody sets 18h on Entries. The figure does not move, only what it is.
    const switched = await setPlayerIndex("P", { index: 6.8, kind: "18", expectedFrom: 6.8, expectedKind: "9", alsoMember: false, reason: "" });
    expect(switched.ok, switched.error).toBe(true);
    // Save on the box: it would store 13.6, 14 strokes for a player who gets 7.
    const r = await setPlayerIndex("P", { index: 13.6, kind: "18", expectedFrom: open.from!, expectedKind: open.fromKind!, alsoMember: false, reason: "" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/changed to 6\.8 meanwhile/);
    expect(entry()).toMatchObject({ handicap: 6.8, handicapType: "18" });
    expect(await playsOff("P")).toBe(7);
  });

  it("the kind alone keeps where the figure came from, and a new figure is the committee's", async () => {
    golfer("9");
    Object.assign(entry(), { handicapSource: "ghin" });
    const kind = await setPlayerIndex("P", { index: 6.8, kind: "18", expectedFrom: 6.8, expectedKind: "9", alsoMember: false, reason: "" });
    expect(kind.ok, kind.error).toBe(true);
    expect(entry()).toMatchObject({ handicap: 6.8, handicapType: "18", handicapSource: "ghin" });
    const figure = await setPlayerIndex("P", { index: 7.1, kind: "18", expectedFrom: 6.8, expectedKind: "18", alsoMember: false, reason: "" });
    expect(figure.ok, figure.error).toBe(true);
    expect(entry()).toMatchObject({ handicap: 7.1, handicapType: "18", handicapSource: "manual" });
  });

  it("a stored 14.25 can have its kind put right; a new figure still has one decimal", async () => {
    golfer("9");
    Object.assign(entry(), { handicap: 14.25 });
    const kind = await setPlayerIndex("P", { index: 14.25, kind: "18", expectedFrom: 14.25, expectedKind: "9", alsoMember: false, reason: "" });
    expect(kind.ok, kind.error).toBe(true);
    expect(entry()).toMatchObject({ handicap: 14.25, handicapType: "18" });
    const typed = await setPlayerIndex("P", { index: 14.35, kind: "18", expectedFrom: 14.25, expectedKind: "18", alsoMember: false, reason: "" });
    expect(typed.error).toMatch(/one decimal/);
    expect(entry()).toMatchObject({ handicap: 14.25 });
  });
});

describe("the club's member file is imported again", () => {
  const send = async (line: string, header = "Name,Email,Handicap") =>
    (await roster.importCsvMembers(`${header}\nZz Pat,pat@example.invalid,${line}\n`)) as unknown as { updated: number; skippedDuplicates: number; nineReplaced: number };

  for (const held of ["9", "18"] as const) {
    it(`14.2 with no 9/18 column, for a member held at ${held} holes, is 14.2 over eighteen`, async () => {
      golfer(held, false);
      expect((await send("14.2")).updated).toBe(1);
      expect(eighteenHoleFigure(member() as never)).toBe(14.2);
      // And the next event they are entered in: 14, where the doubled figure gave 28.
      expect((await roster.addMembersToEvent(["mP"])).ok).toBe(true);
      expect(await playsOff(fake.db.Player[0].id as string)).toBe(14);
    });
  }

  it("the same 6.8 again, with no 9/18 column, is still their nine-hole index", async () => {
    golfer("9", false);
    await send("6.8");
    expect(eighteenHoleFigure(member() as never)).toBe(13.6);
  });

  it("a file that says 9 is believed, and a 9 beside no figure changes nothing", async () => {
    golfer("18", false);
    await send("7.1,9", "Name,Email,Handicap,9/18");
    expect(eighteenHoleFigure(member() as never)).toBe(14.2);
    await send("14.2,18", "Name,Email,Handicap,9/18");
    const r = await send(",9", "Name,Email,Handicap,9/18");
    // The name and the address are on the row, so it still counts as seen; the index is as it was.
    expect(r.updated + r.skippedDuplicates).toBe(1);
    expect(eighteenHoleFigure(member() as never)).toBe(14.2);
  });

  it("two lines for one person that do not agree: neither is taken, and the nine-hole index stands as it was", async () => {
    golfer("9", false);
    const r = await roster.importCsvMembers("Name,Email,Handicap\nZz Pat,pat@example.invalid,14.2\nZz Pat,pat@example.invalid,6.8\n");
    // The last line used to win, as an 18-hole 6.8. Nothing says which line is right (Golf, 24 Dec 2026, 4a 5).
    expect(r.leftOut).toEqual([{ name: "Zz Pat", lines: 2 }]);
    expect(eighteenHoleFigure(member() as never)).toBe(13.6);
  });

  it("counts the nine-hole indexes it replaced only because the file did not say, and no others", async () => {
    const replaced = async (held: Kind, line: string, header?: string) => {
      fake.db.Member = [];
      golfer(held, false);
      return (await send(line, header)).nineReplaced;
    };
    expect(await replaced("9", "14.2")).toBe(1);
    // Nothing replaced, nothing assumed, or never a nine-hole one.
    expect(await replaced("9", "6.8")).toBe(0);
    expect(await replaced("9", "14.2,18", "Name,Email,Handicap,9/18")).toBe(0);
    expect(await replaced("18", "14.2")).toBe(0);
  });
});

describe("an entry list is imported", () => {
  const send = (line: string, header = "Name,Email,Handicap") => importCsvSignups(`${header}\nZz Pat,pat@example.invalid,${line}\n`);
  // 14.2 is new, so an 18-hole index: 14. 6.8 is the nine-hole index the club holds: 13.6, 14, and not 7.
  for (const [line, held, off] of [["14.2", "9", 14], ["14.2", "18", 14], ["6.8", "9", 14], ["6.8", "18", 7]] as const) {
    it(`${line} for a member held at ${held} holes plays off ${off}, and Members agrees with the entry`, async () => {
      golfer(held, false);
      const r = await send(line);
      expect(r.imported, JSON.stringify(r)).toBe(1);
      expect(await playsOff(fake.db.Player[0].id as string)).toBe(off);
      expect(eighteenHoleFigure(member() as never)).toBe(eighteenHoleFigure(fake.db.Player[0] as never));
    });
  }

  it("the same 6.8 said to be 18-hole, for a member held at nine holes: 7 here, and 7 in the next event too", async () => {
    golfer("9", false);
    const r = await send("6.8,18", "Name,Email,Handicap,9/18");
    expect(r.imported, JSON.stringify(r)).toBe(1);
    expect(await playsOff(fake.db.Player[0].id as string)).toBe(7);
    expect(member()).toMatchObject({ handicap: 6.8, handicapType: "18" });
    // The next event is entered from Members, which still said nine-hole and gave 13.6: 14.
    fake.db.Player = [];
    expect((await roster.addMembersToEvent(["mP"])).ok).toBe(true);
    expect(await playsOff(fake.db.Player[0].id as string)).toBe(7);
  });

  it("the list is checked on the index the file says: (9) beside a nine-hole one, and nothing beside the rest", async () => {
    const seen = await previewCsvSignups("Name,Email,Handicap,9/18\nZz Pat,pat@example.invalid,6.8,9\nZz Quinn,quinn@example.invalid,6.8,18\nZz Robin,robin@example.invalid,6.8,\n");
    expect(seen.ok && seen.rows.map((x) => x.handicapLabel)).toEqual(["6.8 (9)", "6.8", "6.8"]);
  });
});

describe("a club that plays off its association's indexes only", () => {
  beforeEach(() => {
    link.live = true;
    fake.db.Organization[0].handicapPolicy = "ghin";
    return () => {
      link.live = false;
    };
  });
  // The same 6.8 called the other kind: 6.8 over eighteen becomes 13.6, or 13.6 becomes 6.8. Typed by nobody's association.
  for (const [held, said] of [["18", "9"], ["9", "18"]] as const) {
    it(`a member's 6.8 held at ${held} holes cannot be switched to ${said} by hand, on Members or by an entry`, async () => {
      golfer(held, false);
      Object.assign(member(), { handicap: 6.8 });
      const edit = (handicapType: string) => roster.updateMember("mP", { name: "Zz Pat", email: "pat@example.invalid", handicap: 6.8, handicapType });
      const r = await edit(said);
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/aren't entered by hand/);
      await upsertMember("o", { name: "Zz Pat", email: "pat@example.invalid", handicap: 6.8, handicapType: said, guest: false }, "staff");
      expect(member()).toMatchObject({ handicap: 6.8, handicapType: held });
      // CONTROL: the same figure and the same kind is no change, so the rest of the form still saves.
      const same = await edit(held);
      expect(same.ok, same.error).toBe(true);
      expect(member()).toMatchObject({ handicap: 6.8, handicapType: held });
    });
  }
});

describe("two-a-side is drawn strongest with weakest on the 18-hole index", () => {
  it("10.1, 12.2, a nine-hole 6.8 and 20.4: 10.1 goes with 20.4, because 6.8 (9) is 13.6", async () => {
    // Best to worst: 10.1, 12.2, 13.6, 20.4. Ends together, middle together. On the raw 6.8 they were 6.8 with 20.4.
    stage("t", 2, { format: "Four-Ball" });
    for (const [i, [handicap, handicapType]] of ([[10.1, "18"], [12.2, "18"], [6.8, "9"], [20.4, "18"]] as const).entries()) {
      fake.add("Player", { id: `q${i}`, eventId: "e", name: `Zz Q${i}`, seed: i + 1, status: "confirmed", handicap, handicapType });
    }
    const r = await autoDrawTeams("t");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const held = (id: unknown) => entry(id as string).handicap as number;
    const sides = fake.db.Team.filter((t) => t.stageId === "t").map((t) => fake.db.TeamMember.filter((m) => m.teamId === t.id).map((m) => held(m.playerId)).sort((a, b) => a - b));
    expect(sides.sort((a, b) => b[1] - a[1])).toEqual([[10.1, 20.4], [6.8, 12.2]]);
  });
});

describe("the club handicap worked out from a member's cards is accepted", () => {
  for (const held of ["9", "18"] as const) {
    it(`12.0 for a member held at ${held} holes is 12 in the next event, not 24`, async () => {
      // Rating 70.0, slope 113, par 70: a differential is the score less 70. 14, 16 and 18 over, one over on each of
      // that many holes, so net double bogey touches none. Three scores: the lowest less 2.0 is 12.0 (Rule 5.2a).
      course("home", PAR70);
      fake.add("Tee", { id: "white", courseId: "home", name: "White", courseRating: 70, slopeRating: 113, par: 70 });
      fake.db.Stage = [];
      golfer(held);
      for (const [i, over] of [14, 16, 18].entries()) {
        stage(`d${i}`, i, { playedOn: `2026-06-0${i + 1}` });
        fake.add("Scorecard", { eventId: "e", stageId: `d${i}`, playerId: "P", status: "approved", strokes: JSON.stringify(PAR70.map((p, h) => p + (h < over ? 1 : 0))) });
      }
      expect((await memberHandicapRecord("o", "mP"))!.suggestion!.handicap).toBe(12);
      const r = await roster.acceptClubHandicap("mP");
      expect(r.ok, r.error).toBe(true);
      // The next event, with no rated tees: 12.0 is 12.
      fake.add("Event", { id: "next", organizationId: "o", name: "zz next", dates: "", format: "stroke", course: "", city: "", address: "", regDeadline: "", shareToken: "zz2", status: "draft", shape: "tournament", createdAt: new Date("2026-12-13T10:00:00Z") });
      fake.add("Stage", { id: "next1", eventId: "next", position: 0, type: "Stroke Play Round", format: "Stroke Play", description: "", holes: 18, scoringBasis: "net", handicapAllowance: 100 });
      session.eventId = "next";
      try {
        expect((await roster.addMembersToEvent(["mP"])).ok).toBe(true);
      } finally {
        session.eventId = "e";
      }
      const made = fake.db.Player.find((p) => p.eventId === "next")!;
      expect((await loadEventStateUncached("next"))!.strokeHandicapFor(made.id as string, "next1")).toBe(12);
    });
  }
});

type Offered = { id: string; name: string; handicap: string };
/** The members the casual round's form is handed, found in the page it is drawn in. */
const offered = (n: unknown): Offered[] | null => {
  if (Array.isArray(n)) {
    for (const x of n) {
      const r = offered(x);
      if (r) return r;
    }
    return null;
  }
  const e = n as { props?: { members?: Offered[]; children?: unknown } };
  if (!e || typeof e !== "object" || !e.props) return null;
  return e.props.members ?? offered(e.props.children);
};

describe("a casual round: the member's index comes with the name", () => {
  for (const held of ["9", "18"] as const) {
    it(`a member held at ${held} holes is offered 13.6, and gets 14 over eighteen or 7 over nine`, async () => {
      course("home", PAR71);
      golfer(held, false);
      member().email = session.email;
      const m = offered(await NewMatchPage())!.find((x) => x.id === "mP")!;
      expect(m.handicap).toBe("13.6");
      for (const [holes, off] of [[18, 14], [9, 7]] as const) {
        const r = await createMatch({ format: "Stroke Play", holes, useHandicaps: true, courseId: "home", players: [{ name: m.name, handicap: m.handicap, memberId: m.id }, { name: "Zz Guest", handicap: "0" }] } as never);
        expect(r.ok, JSON.stringify(r)).toBe(true);
        const made = fake.db.Player.filter((p) => p.name === m.name).at(-1)!;
        const round = fake.db.Stage.find((s) => s.eventId === made.eventId)!;
        // The full index, so the hand figures hold: a round left to the recommended allowance takes 95 per cent.
        round.handicapAllowance = 100;
        expect((await loadEventStateUncached(made.eventId as string))!.strokeHandicapFor(made.id as string, round.id as string), `${holes} holes`).toBe(off);
      }
    });
  }
});

describe("a casual round: a member nobody has an index for", () => {
  it("is offered with an empty box, never as 0, which is a scratch golfer", async () => {
    golfer("18", false);
    Object.assign(member(), { handicap: 0, handicapSource: "none", email: session.email });
    expect(offered(await NewMatchPage())!.find((x) => x.id === "mP")!.handicap).toBe("");
    // CONTROL: a scratch golfer somebody entered is 0.
    Object.assign(member(), { handicapSource: "manual" });
    expect(offered(await NewMatchPage())!.find((x) => x.id === "mP")!.handicap).toBe("0");
  });
});

describe("the other doors that can replace an index", () => {
  for (const held of ["9", "18"] as const) {
    it(`held at ${held} holes: the casual round's box, the Add form and the roster's own writer`, async () => {
      golfer(held);
      expect((await updateSignup("P", { handicap: 14.2 })).ok).toBe(true);
      expect(await playsOff("P")).toBe(14);

      fake.db.Player = [];
      expect((await addSignup({ name: "Zz Pat", email: "pat@example.invalid", handicap: 14.2 })).ok).toBe(true);
      expect(await playsOff(fake.db.Player[0].id as string)).toBe(14);
      expect(eighteenHoleFigure(member() as never)).toBe(14.2);

      Object.assign(member(), { handicap: HELD[held], handicapType: held });
      await upsertMember("o", { name: "Zz Pat", email: "pat@example.invalid", handicap: 14.2, handicapType: "", guest: false }, "staff");
      expect(eighteenHoleFigure(member() as never)).toBe(14.2);
    });

    it(`held at ${held} holes: a Members edit that does not say which index it is`, async () => {
      golfer(held, false);
      const edit = (over: object) => roster.updateMember("mP", { name: "Zz Pat", email: "pat@example.invalid", ...over });
      // Nothing about the index, or the same figure again: as it was, 13.6 over eighteen.
      expect((await edit({ phone: "555" })).ok).toBe(true);
      expect((await edit({ handicap: HELD[held] })).ok).toBe(true);
      expect(eighteenHoleFigure(member() as never)).toBe(13.6);
      expect((await edit({ handicap: 14.2 })).ok).toBe(true);
      expect(eighteenHoleFigure(member() as never)).toBe(14.2);
    });
  }

  it("the Add form told no kind, for the 6.8 the club holds as nine-hole: 14, and Members as it was", async () => {
    golfer("9", false);
    expect((await addSignup({ name: "Zz Pat", email: "pat@example.invalid", handicap: 6.8 })).ok).toBe(true);
    expect(await playsOff(fake.db.Player[0].id as string)).toBe(14);
    expect(member()).toMatchObject({ handicap: 6.8, handicapType: "9" });
  });

  it("a member entered from the roster takes the kind with the figure", async () => {
    golfer("9", false);
    await roster.addMembersToEvent(["mP"]);
    expect(fake.db.Player[0]).toMatchObject({ handicap: 6.8, handicapType: "9" });
    expect([await playsOff(fake.db.Player[0].id as string), await playsOff(fake.db.Player[0].id as string, "n")]).toEqual([14, 7]);
  });
});

describe("the one function", () => {
  it("stores no figure as no index, never as scratch, and keeps the kind it is given", () => {
    expect(storedIndex(null, "18", "manual")).toEqual({ handicap: 0, handicapType: "18", handicapSource: "none" });
    expect(storedIndex(Number.NaN, "9", "ghin")).toEqual({ handicap: 0, handicapType: "9", handicapSource: "none" });
    expect(storedIndex(0, "18", "manual")).toEqual({ handicap: 0, handicapType: "18", handicapSource: "manual" });
    expect(storedIndex(-2.4, "18", "ghin")).toEqual({ handicap: -2.4, handicapType: "18", handicapSource: "ghin" });
  });
  it("puts a whole field in eighteens once, however often it is asked", () => {
    const once = inEighteens([{ id: "a", handicap: 6.8, handicapType: "9" }, { id: "b", handicap: 10.1 }]);
    expect(once.map((p) => p.handicap)).toEqual([13.6, 10.1]);
    expect(inEighteens(once)).toEqual(once);
  });
  it("what was said wins; unsaid, an unchanged figure is what it was and a new one is an eighteen's", () => {
    const nine = { handicap: 6.8, handicapType: "9" };
    expect([kindOfFigure(14.2, "9", nine), kindOfFigure(6.8, "18", nine)]).toEqual(["9", "18"]);
    expect([kindOfFigure(6.8, null, nine), kindOfFigure(14.2, null, nine), kindOfFigure(6.8, null, null)]).toEqual(["9", "18", "18"]);
  });
});

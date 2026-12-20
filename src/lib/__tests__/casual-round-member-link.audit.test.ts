import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * EVERY CLUB MEMBER IN A QUICK ROUND WAS RECORDED AS A GUEST.
 *
 * `createMatch` re-reads each claimed `memberId` rather than believing it, and
 * the reason is good: an id arrives from a form, and one belonging to another
 * club would otherwise attach a stranger's handicap and history to this round.
 *
 * It scoped that re-read to `organizationId` — the organization the round is
 * being created in. Once a quick round moved into the person's own
 * organization, that is an organization with no roster at all, so the query
 * matched nothing and every member came back a guest.
 *
 * The link is not decoration. `/match/new` offers the club's members with
 * their stored index precisely so nobody types one from memory — the commonest
 * way a net round is scored wrong, and wrong invisibly, because the card looks
 * right and the shots are in the wrong holes. `Player.memberId` is what makes
 * that handicap the club's own number rather than a copy that drifts from it.
 *
 * The fix is a WIDER scope, not no scope: the id is re-read against the clubs
 * this person actually belongs to. Both halves are asserted here, because a
 * fix to the first that loosened the second would be a takeover.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-MEMBERLINK";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();

let session: { email: string; name: string; eventId: string; role: string } | null = null;

vi.mock("@/lib/auth", () => ({
  getSession: async () => session,
  renewSession: async () => false,
  setActiveEvent: async () => {},
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { createMatch } = await import("@/app/actions/match-setup");

let club: { id: string };
let otherClub: { id: string };
let ourMember: { id: string };
let strangerMember: { id: string };

async function scrub() {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: TAG.toLowerCase() } },
    select: { id: true },
  });
  await prisma.organizationMember.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.event.deleteMany({ where: { name: { contains: TAG } } });
  await prisma.event.deleteMany({ where: { organization: { name: { startsWith: TAG } } } });
  await prisma.member.deleteMany({ where: { organization: { name: { startsWith: TAG } } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
}

/** The round this person just set up, with its players. */
async function roundPlayers(eventId: string) {
  return prisma.player.findMany({
    where: { eventId },
    select: { name: true, memberId: true, handicap: true },
    orderBy: { seed: "asc" },
  });
}

beforeAll(async () => {
  await scrub();
  const user = await prisma.user.create({ data: { email: at("sec"), name: `${TAG} sec` } });
  club = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  await prisma.organizationMember.create({
    data: { organizationId: club.id, userId: user.id, role: "owner" },
  });
  ourMember = await prisma.member.create({
    data: { organizationId: club.id, name: `${TAG} Ours`, email: at("ours"), handicap: 12 },
  });

  // A club this person has nothing to do with.
  otherClub = await prisma.organization.create({ data: { name: `${TAG} other club`, kind: "club" } });
  strangerMember = await prisma.member.create({
    data: { organizationId: otherClub.id, name: `${TAG} Stranger`, email: at("stranger"), handicap: 3 },
  });

  session = { email: at("sec"), name: `${TAG} sec`, eventId: "", role: "admin" };
});

beforeEach(async () => {
  await prisma.event.deleteMany({ where: { organization: { kind: "personal", name: `${TAG} sec` } } });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a club member picked from the roster", () => {
  it("keeps their member id on the round", async () => {
    // THE FAULT. Before this they came back with memberId null — a name with a
    // number beside it, cut loose from the club's own record of them.
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: `${TAG} sec`, handicap: "10", memberId: "" },
        { name: `${TAG} Ours`, handicap: "12", memberId: ourMember.id },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);

    const players = await roundPlayers(res.eventId!);
    const ours = players.find((p) => p.name === `${TAG} Ours`);
    expect(ours?.memberId).toBe(ourMember.id);
  });

  it("still lands in the person's own organization, not the club", async () => {
    // The control on the control: reading the club's roster must not have
    // dragged the round back into the club.
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: `${TAG} sec`, handicap: "10", memberId: "" },
        { name: `${TAG} Ours`, handicap: "12", memberId: ourMember.id },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);
    const event = await prisma.event.findUniqueOrThrow({
      where: { id: res.eventId! },
      select: { organization: { select: { kind: true, id: true } } },
    });
    expect(event.organization.kind).toBe("personal");
    expect(event.organization.id).not.toBe(club.id);
  });
});

describe("an id belonging to a club this person is not in", () => {
  it("is refused the link and recorded as a guest", async () => {
    /**
     * The security half, and the reason this is a wider scope rather than no
     * scope. `memberId` arrives from a form. Believing it would attach a
     * stranger's handicap and history to somebody else's round.
     *
     * The failure direction is deliberate and unchanged: an unrecognised id
     * becomes a GUEST — which creates nothing and links nothing — rather than
     * a hard error on the first tee.
     */
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: `${TAG} sec`, handicap: "10", memberId: "" },
        { name: `${TAG} Stranger`, handicap: "3", memberId: strangerMember.id },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);

    const players = await roundPlayers(res.eventId!);
    const stranger = players.find((p) => p.name === `${TAG} Stranger`);
    expect(stranger).toBeTruthy();
    expect(stranger?.memberId).toBeNull();
  });

  it("does not add the guest to anybody's roster", async () => {
    // A Sunday fourball must never put somebody's brother-in-law on a club's
    // member list — and a member matched BY NAME months later would overwrite
    // a real member's index, silently.
    const before = await prisma.member.count({
      where: { organization: { name: { startsWith: TAG } } },
    });
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: `${TAG} sec`, handicap: "10", memberId: "" },
        { name: `${TAG} Brother In Law`, handicap: "20", memberId: "" },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);
    expect(
      await prisma.member.count({ where: { organization: { name: { startsWith: TAG } } } }),
    ).toBe(before);
  });
});

/**
 * ONE PHONE DOING FOUR CARDS.
 *
 * `playerAccess` was the one setting `createMatch` left to resolve, and for a
 * casual round it fell to the app default: `email`. So the only way to a card
 * was an account — and a guest is by definition somebody without one, often
 * without an address at all. A fourball had exactly one route to four cards:
 * the phone belonging to whoever set the round up.
 *
 * The product's own front page contradicts it, offering "Playing today? Enter
 * your round code" to a golfer whose round has no code.
 *
 * What a code grants is stated rather than implied: the PLAY shell, as a
 * player of this round, picked from the list. Never staff, never the console.
 * It is exactly as strong as handing somebody your phone — which is what it
 * replaces — and it dies with the round a day later.
 */
describe("a quick round's players getting to their own cards", () => {
  const roundOf = async (eventId: string) =>
    prisma.event.findUniqueOrThrow({
      where: { id: eventId },
      select: { playerAccess: true, stages: { select: { accessCode: true } } },
    });

  it("accepts a round code as well as an address", async () => {
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: `${TAG} sec`, handicap: "10", memberId: "" },
        { name: `${TAG} Mate`, handicap: "18", memberId: "" },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);

    const round = await roundOf(res.eventId!);
    // "both", not "code": whoever set it up signs in with their address and
    // everyone else uses the code.
    expect(round.playerAccess).toBe("both");
  });

  it("issues the code with the round, not later", async () => {
    /**
     * A tournament issues codes when an organizer turns code access on, from
     * Play settings — a screen a casual round deliberately does not have. So
     * without this the setting would say codes are accepted and every code
     * anyone tried would be wrong.
     */
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: `${TAG} sec`, handicap: "10", memberId: "" },
        { name: `${TAG} Mate`, handicap: "18", memberId: "" },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);

    const round = await roundOf(res.eventId!);
    expect(round.stages).toHaveLength(1);
    expect(round.stages[0].accessCode).toMatch(/^[A-Z0-9]{6,10}$/);
  });

  it("gives two rounds two different codes", async () => {
    // Redemption looks a code up on its own, with no event to narrow by, so a
    // repeat would send one round's players into another's.
    const mk = async (who: string) =>
      createMatch({
        format: "Stroke Play",
        players: [
          { name: `${TAG} sec`, handicap: "10", memberId: "" },
          { name: `${TAG} ${who}`, handicap: "18", memberId: "" },
        ],
        holes: 18,
        useHandicaps: true,
      } as never);

    const a = await mk("One");
    const b = await mk("Two");
    expect(a.ok && b.ok).toBe(true);
    const [ra, rb] = [await roundOf(a.eventId!), await roundOf(b.eventId!)];
    expect(ra.stages[0].accessCode).not.toBe(rb.stages[0].accessCode);
    expect(ra.stages[0].accessCode).toBeTruthy();
  });

  it("checks a new code against EVERY tournament, not just this one", async () => {
    /**
     * Read from source, and the reason is worth stating because a
     * source-reading assertion is usually the weaker choice.
     *
     * The collision retry cannot be exercised through `createMatch`: two
     * random eight-character codes from a twenty-seven character alphabet
     * effectively never collide, so deleting the check entirely leaves every
     * behavioural test green — confirmed by mutation. Writing a test that
     * "covers" it would be decoration.
     *
     * What CAN be got wrong, and silently, is the scope of the check. A code
     * is looked up at redemption on its own, with no event to narrow by, so a
     * uniqueness check scoped to one event would let two rounds share a code
     * and send one round's players into another's. That is the property, so
     * that is what is pinned.
     */
    const { readSource } = await import("./source");
    const src = readSource("src/app/actions/match-setup.ts");
    expect(src).toMatch(/prisma\.stage\.count\(\{ where: \{ accessCode: code \} \}\)/);
    // No eventId anywhere in that condition — the whole point.
    const check = src.slice(src.indexOf("prisma.stage.count"));
    expect(check.slice(0, 120)).not.toMatch(/eventId/);
  });

  it("does not make the round public in the bargain", async () => {
    /**
     * The line between "your mates can score" and "anyone can read it". A code
     * is given to the people playing; `leaderboardVisibility` decides whether a
     * link works for everybody else, and a casual round pins it to
     * "participants" for reasons that have their own audit test.
     */
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: `${TAG} sec`, handicap: "10", memberId: "" },
        { name: `${TAG} Mate`, handicap: "18", memberId: "" },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);
    const event = await prisma.event.findUniqueOrThrow({
      where: { id: res.eventId! },
      select: { leaderboardVisibility: true },
    });
    expect(event.leaderboardVisibility).toBe("participants");
  });
});

/**
 * AN ORDINARY MEMBER OF THE CLUB, WHICH IS ALMOST EVERYBODY.
 *
 * Every cell above signs in as the club's SECRETARY — a row in
 * `OrganizationMember`. That table is written in exactly two places, approving
 * a join request and adding staff, so it holds officers and nobody else: no
 * code path anywhere in `src` puts an ordinary roster member in it.
 *
 * The scope the picker and the re-read both used was that table. So the roster
 * picker on `/match/new` — which exists precisely so nobody types an index
 * from memory, the one thing that gets a net round scored wrong invisibly —
 * was offered to the committee and to nobody else, on the screen built for the
 * person who has no committee. Everybody else got blank name boxes.
 *
 * These cells sign in as somebody whose only connection to the club is a
 * roster row with their email on it, which is what a member is.
 */
describe("a player who is on the roster but is not staff", () => {
  const PLAYER = `${TAG} Player`;
  let asStaff: typeof session = null;
  let playerMember: { id: string };

  beforeAll(async () => {
    await prisma.user.create({ data: { email: at("player"), name: PLAYER } });
    // A roster row, and deliberately NO OrganizationMember: this is a member
    // of the club, not an officer of it.
    playerMember = await prisma.member.create({
      data: { organizationId: club.id, name: PLAYER, email: at("player"), handicap: 18 },
    });
  });

  it("is recognised in the round they set up, picked from the roster as themselves", async () => {
    /**
     * Walked 2026-09-27: the member who set a round up, and was playing in it
     * with a saved card, was told on Today "You aren't entered in this
     * tournament". A player is matched to the person signed in BY ADDRESS, and
     * the form sends none — so the organizer's own row had to be given theirs
     * here, which the action's own comment said it was and it was not.
     */
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: PLAYER, handicap: "18", memberId: playerMember.id },
        { name: `${TAG} Ours`, handicap: "12", memberId: ourMember.id },
        { name: `${TAG} Walk-up`, handicap: "20", memberId: "" },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);
    const rows = await prisma.player.findMany({ where: { eventId: res.eventId! }, select: { id: true, name: true, email: true } });
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(byName[PLAYER].email).toBe(at("player"));
    // THE CONTROL: a fellow member (who has an address of their own on the
    // roster) and a guest get nothing — the organizer's address, or nobody's.
    expect(byName[`${TAG} Ours`].email).toBe("");
    expect(byName[`${TAG} Walk-up`].email).toBe("");
    // And through the reader that decides it.
    const { myPlayerIds } = await import("@/lib/services/me");
    expect([...(await myPlayerIds(res.eventId!, at("player")))]).toEqual([byName[PLAYER].id]);
  });

  it("is recognised by their own name when they typed it rather than picking it", async () => {
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: `${TAG} Mate`, handicap: "18", memberId: "" },
        { name: ` ${PLAYER.toUpperCase()} `, handicap: "18", memberId: "" },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);
    const rows = await prisma.player.findMany({ where: { eventId: res.eventId! }, select: { name: true, email: true } });
    expect(rows.filter((r) => r.email).map((r) => r.email)).toEqual([at("player")]);
    expect(rows.find((r) => r.name.includes("Mate"))?.email).toBe("");
  });

  it("gives nobody the address when the organizer is not playing", async () => {
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: `${TAG} Mate`, handicap: "18", memberId: "" },
        { name: `${TAG} Ours`, handicap: "12", memberId: ourMember.id },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);
    const rows = await prisma.player.findMany({ where: { eventId: res.eventId! }, select: { email: true } });
    expect(rows.every((r) => r.email === "")).toBe(true);
  });

  beforeEach(() => {
    asStaff = session;
    session = { email: at("player"), name: PLAYER, eventId: "", role: "player" };
  });

  afterAll(() => {
    session = asStaff;
  });

  it("keeps the member link on somebody picked from their club's roster", async () => {
    // THE FAULT, and it is the same one the top of this file describes — the
    // member came back unmatched and was filed as a guest — except that it
    // survived for everybody who is not an officer.
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: PLAYER, handicap: "18", memberId: "" },
        { name: `${TAG} Ours`, handicap: "12", memberId: ourMember.id },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);

    const players = await roundPlayers(res.eventId!);
    const ours = players.find((p) => p.name === `${TAG} Ours`);
    expect(ours?.memberId, "a member picked by a fellow member was recorded as a guest").toBe(
      ourMember.id,
    );
  });

  it("still refuses an id from a club they are not on the roster of", async () => {
    /**
     * THE CONTROL, and the reason this is a wider scope rather than no scope.
     * Widening from "clubs I staff" to "clubs I play in" must not become
     * "any id I can type". A stranger's member id still matches nothing and
     * still becomes a guest.
     */
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: PLAYER, handicap: "18", memberId: "" },
        { name: `${TAG} Stranger`, handicap: "3", memberId: strangerMember.id },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);

    const players = await roundPlayers(res.eventId!);
    const stranger = players.find((p) => p.name === `${TAG} Stranger`);
    expect(stranger?.memberId, "a stranger's club roster was reachable").toBeNull();
  });

  it("takes a guest by name with the handicap that was typed", async () => {
    /**
     * Ajay, 2026-09-18: *"a free text guest option to add a player"*, then
     * *"guest entry along with handicap"*.
     *
     * A guest is a player on this round and nothing else — no roster row is
     * written for them, which `casual-rounds-are-the-free-tier` is explicit
     * about — but the figure typed for them has to reach the card, or the net
     * round is scored wrong for the one player whose index nobody looked up.
     */
    const res = await createMatch({
      format: "Stroke Play",
      players: [
        { name: PLAYER, handicap: "18", memberId: "" },
        { name: `${TAG} Visitor`, handicap: "7.4", memberId: "" },
      ],
      holes: 18,
      useHandicaps: true,
    } as never);
    expect(res.ok, res.error).toBe(true);

    const players = await roundPlayers(res.eventId!);
    const guest = players.find((p) => p.name === `${TAG} Visitor`);
    expect(guest?.memberId).toBeNull();
    expect(guest?.handicap, "the guest's typed handicap did not reach the round").toBeCloseTo(7.4, 5);

    // And nobody filed them into the club.
    const filed = await prisma.member.findFirst({
      where: { organizationId: club.id, name: `${TAG} Visitor` },
      select: { id: true },
    });
    expect(filed, "a guest was added to the club's roster").toBeNull();
  });
});

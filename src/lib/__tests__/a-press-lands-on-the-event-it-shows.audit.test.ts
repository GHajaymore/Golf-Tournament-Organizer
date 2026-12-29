import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { asShown } from "./as-shown";
import { PrismaClient } from "@prisma/client";

/**
 * A PRESS LANDS ON THE EVENT ITS SCREEN SHOWS, OR ON NONE (12 Dec 2026, the break hunt's group B, attempts 34 and 49).
 *
 * The open event is one cookie for the whole browser. Here the screen shows X while the cookie names Y (a second tab), which is
 * exactly what the browser sends: the cookie, and the event on screen in `x-shown-event`. Each action a secretary would press is
 * pressed, must refuse in words, and both events are then read whole: nothing in either may have moved. The same press from a screen
 * showing Y lands, so a refusal here is the rule and not a dead session. A press that does not say (a tab opened before the rule) lands
 * as it did; one from a page that says it shows no event is refused. The score actions do not ask: each is pressed on X's own rows.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-press-lands-on-the-event-it-shows.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
const screen = vi.hoisted(() => ({ shows: null as string | null }));
// The suite answers this question for every other audit (`vitest.audit.setup.ts`); this one asks it for real.
vi.unmock("@/lib/services/shown-event-header");
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(screen.shows === null ? {} : { "x-shown-event": screen.shows }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", async (original) => ({
  redirect: (to: string) => {
    // With Next's own digest, so an action's `unstable_rethrow` (the real one, below) lets it through as it does in the app.
    throw Object.assign(new Error(`redirect ${to}`), { digest: `NEXT_REDIRECT;replace;${to};307;` });
  },
  unstable_rethrow: (await original<typeof import("next/navigation")>()).unstable_rethrow,
}));

import { getSession, sign } from "@/lib/auth";
import { sessionValue } from "@/lib/domain/session-token";
import { NO_EVENT_ON_PAGE, OTHER_EVENT_WORDS, isOtherEventError } from "@/lib/domain/shown-event";
import { NOT_IN_OPEN_EVENT_WORDS, NOT_PUBLISHED_WORDS, refusedOnPurpose, SIGNED_OUT_WORDS } from "@/lib/domain/score-refusal";
import { requireEventSession, requireScreen } from "@/lib/page-helpers";
import {
  addSignup, addStage, applyMatchResult, certifyScorecard, clearMatch, confirmMatch, disputeMatch, disputeScorecard, keepMyMatchCard, keepMyMatchHoles,
  keepMyMatchResult, publishToPlayers, saveEvent, saveMatchHoles, saveMatchScorecard, saveScorecard, saveScorecards, saveTeamScorecard,
  saveTeamScorecards, setInviteMessage, setTournamentDates,
} from "@/app/actions/tournament";
import { nameMatchVenue, setMatchCourse } from "@/app/actions/courses";
import { setMyPlayWith } from "@/app/actions/pairing";
import { setEventMoneyMode } from "@/app/actions/money-setup";
import { saveOrganizationNoun } from "@/app/actions/organization";
import { saveTeeSheet } from "@/app/actions/tee-sheet";

import { readSource } from "./source";

const prisma = new PrismaClient();
const MARK = `zz-shown-event-${process.pid}`;
const CALLER = `${MARK}-caller@example.invalid`;
let userId = "";
const made: { x: string; y: string; clubY: string } = { x: "", y: "", clubY: "" };

/** A draft that Launch would launch: a round, two in the field and a day. */
async function tournament(name: string) {
  const org = await prisma.organization.create({ data: { name: `${MARK} ${name} Club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} ${name}`, status: "draft", format: "match", dates: "Sat 18 Dec 2027", startOn: "2027-12-18",
      endOn: "2027-12-18", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${name}`,
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email: CALLER, name: "Zz Caller", role: "admin" } });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId, role: "owner" } });
  await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18, playedOn: "2027-12-18" } });
  for (let i = 0; i < 2; i += 1) {
    await prisma.player.create({ data: { eventId: event.id, name: `Zz Player ${i + 1}`, email: `${MARK}-${name}-${i}@example.invalid`, handicap: 10, seed: i + 1, status: "confirmed" } });
  }
  return { id: event.id, orgId: org.id };
}

/** Everything of an event a press here could move, and its club's own row. */
const whole = async (id: string) => {
  const event = await prisma.event.findUniqueOrThrow({
    where: { id },
    include: {
      stages: { orderBy: { id: "asc" } }, players: { orderBy: { id: "asc" } }, organization: true, matches: { orderBy: { id: "asc" } },
      scorecards: { orderBy: { id: "asc" } }, matchScorecards: { orderBy: { id: "asc" } }, teamScorecards: { orderBy: { id: "asc" } },
    },
  });
  return JSON.stringify({ event, trail: await prisma.auditLog.count({ where: { eventId: id } }) });
};

const details = (name: string) => ({
  name, dates: "", format: "match", course: "", courseId: "", city: "", address: "", regDeadline: "", capacity: 0,
  playerCountMode: "registration", courseMode: "fixed", startOn: "2028-01-08", endOn: "2028-01-08",
});

/** Presses a secretary makes from set-up, field, rounds, tee sheet, money and the club. `words` is what the press says when refused. */
const PRESSES: Array<{ what: string; press: () => Promise<unknown>; words: "returned" | "thrown" }> = [
  // Publish to players names its screen by an id of its own (`publishToPlayers(shownEventId)`), refused in its own words: the-publish-door.audit.test.ts.
  { what: "Save event", press: () => saveEvent(details(`${MARK} Renamed`)), words: "returned" },
  { what: "Save dates", press: () => setTournamentDates("2028-01-08", "2028-01-08", false), words: "returned" },
  { what: "Add to field", press: () => addSignup({ name: "Zz Newcomer", email: `${MARK}-new@example.invalid`, phone: "", handicap: 9 } as never), words: "returned" },
  { what: "Add round", press: () => addStage("Stroke Play Round"), words: "returned" },
  { what: "Invite message", press: () => setInviteMessage("zz words"), words: "thrown" },
  { what: "Money off", press: () => setEventMoneyMode("off" as never), words: "thrown" },
  { what: "Tee sheet", press: () => saveTeeSheet("no-such-round", [] as never, false, ""), words: "thrown" },
  { what: "The club's word", press: () => saveOrganizationNoun("society"), words: "thrown" },
  // A player's own, and the one of theirs that names no row: emptied, it would clear their request in whatever event is open.
  { what: "Clear my request", press: () => setMyPlayWith([]), words: "returned" },
];

const pressed = async (press: () => Promise<unknown>): Promise<string> => {
  try {
    const said = (await press()) as { ok?: boolean; error?: string } | undefined;
    return said && said.ok !== true && typeof said.error === "string" ? `returned: ${said.error}` : "landed";
  } catch (e) {
    return isOtherEventError(e) ? `thrown: ${(e as Error).message}` : `threw something else: ${String(e)}`;
  }
};

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { email: CALLER, name: "Zz Caller", emailVerifiedAt: new Date() } })).id;
  made.x = (await tournament("x")).id;
  const y = await tournament("y");
  made.y = y.id;
  made.clubY = y.orgId;
});

beforeEach(() => {
  jar.clear();
  jar.set("ng_session", sign(sessionValue(userId)));
  jar.set("ng_active_event", sign(made.y));
  screen.shows = null;
});

afterAll(async () => {
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("the screen shows X while Y is the open event", () => {
  for (const { what, press, words } of PRESSES) {
    it(`${what}: refused in words, and neither event changes`, async () => {
      const before = [await whole(made.x), await whole(made.y)];
      screen.shows = made.x;
      expect(await pressed(press)).toBe(`${words}: ${OTHER_EVENT_WORDS}`);
      // A page outside the two shells says it shows none: the same answer.
      screen.shows = NO_EVENT_ON_PAGE;
      expect(await pressed(press), "a press from a page with no event on it").toBe(`${words}: ${OTHER_EVENT_WORDS}`);
      expect([await whole(made.x), await whole(made.y)]).toEqual(before);
    });
  }

  it("a tab opened before the rule does not say: its presses land on the open event, as they did", async () => {
    const x = await whole(made.x);
    screen.shows = null;
    await setInviteMessage("zz from an old tab");
    expect(await pressed(() => setTournamentDates("2027-12-18", "2027-12-18", true))).toBe("landed");
    expect(await prisma.event.findUniqueOrThrow({ where: { id: made.y }, select: { inviteMessage: true, datesTentative: true } })).toEqual({
      inviteMessage: "zz from an old tab",
      datesTentative: true,
    });
    expect(await whole(made.x)).toBe(x);
  });

  it("CONTROL: from a screen showing Y the same presses land on Y, and X is still untouched", async () => {
    const x = await whole(made.x);
    screen.shows = made.y;
    await setInviteMessage("zz the right event");
    expect(await pressed(() => addSignup({ name: "Zz Newcomer", email: `${MARK}-new@example.invalid`, phone: "", handicap: 9 } as never))).toBe("landed");
    expect(await pressed(() => saveEvent(details(`${MARK} y renamed`)))).toBe("landed");
    expect(await pressed(() => saveOrganizationNoun("society"))).toBe("landed");
    const y = await prisma.event.findUniqueOrThrow({ where: { id: made.y }, include: { players: true } });
    expect(y.inviteMessage).toBe("zz the right event");
    expect(y.name).toBe(`${MARK} y renamed`);
    expect(y.players.map((p) => p.name)).toContain("Zz Newcomer");
    expect(await pressed(() => publishToPlayers(made.y))).toBe("landed");
    expect((await prisma.event.findUniqueOrThrow({ where: { id: made.y } })).status).toBe("live");
    expect(await whole(made.x)).toBe(x);
  });
});

describe("the event that was open has been deleted", () => {
  it("an organizer's screens go to the list, which says so; the list itself opens; nobody is sent anywhere while it exists", async () => {
    const gone = await tournament("gone");
    jar.set("ng_active_event", sign(gone.id));
    expect((await requireEventSession()).eventId, "CONTROL: it opens while it exists").toBe(gone.id);
    expect((await getSession())?.openEventDeleted).toBeUndefined();

    await prisma.event.delete({ where: { id: gone.id } });
    expect((await getSession())?.openEventDeleted).toBe(true);
    await expect(requireEventSession()).rejects.toThrow("redirect /tournaments");
    await expect(requireScreen("event")).rejects.toThrow("redirect /tournaments");
    expect((await requireScreen("tournaments")).openEventDeleted).toBe(true);
  });

  /** Where a console address ends for the person signed in, every redirect followed as the browser would. */
  async function endsOn(path: string): Promise<string> {
    let at = path;
    for (let hop = 0; hop < 8; hop += 1) {
      const key = at.slice(1).split("?")[0];
      if (key === "choose") return at; // outside the console, and everybody's
      try {
        await (key === "dashboard" ? requireEventSession() : requireScreen(key));
        return at;
      } catch (e) {
        const to = /^redirect (.+)$/.exec((e as Error).message)?.[1];
        if (!to) throw e;
        at = to;
      }
    }
    return `round and round, last at ${at}`;
  }

  /** Somebody whose open event has just been deleted, with `left` the one they can still reach. */
  async function afterADelete(who: string, role: string, left: string) {
    const email = `${MARK}-${who}@example.invalid`;
    const user = await prisma.user.create({ data: { email, name: "Zz Other", emailVerifiedAt: new Date() } });
    const gone = await tournament(`gone-${who}`);
    for (const eventId of [left, gone.id]) await prisma.account.create({ data: { eventId, email, name: "Zz Other", role } });
    jar.set("ng_session", sign(sessionValue(user.id)));
    jar.set("ng_active_event", sign(gone.id));
    expect((await requireEventSession()).eventId, "CONTROL: it opens while it exists").toBe(gone.id);
    await prisma.event.delete({ where: { id: gone.id } });
    expect((await getSession())?.openEventDeleted).toBe(true);
  }
  const ADDRESSES = ["/dashboard", "/stages", "/entry", "/tournaments"];

  it("an assistant, whose list it is not, lands on the picker, and is not sent round for ever", async () => {
    await afterADelete("assistant", "assistant", made.x);
    for (const from of ADDRESSES) expect(await endsOn(from), from).toBe("/choose?stay=1");
  });

  it("an organizer using View as Assistant, the same; and the list once they view as themselves", async () => {
    await afterADelete("viewing", "admin", made.x);
    jar.set("ng_preview_player", "assistant");
    expect((await getSession())?.viewRole, "CONTROL: the view is on").toBe("assistant");
    for (const from of ADDRESSES) expect(await endsOn(from), from).toBe("/choose?stay=1");
    jar.delete("ng_preview_player");
    for (const from of ADDRESSES) expect(await endsOn(from), from).toBe("/tournaments");
  });

  it("an organizer with only a casual round left, the same: a round has no Events list", async () => {
    const round = await tournament("casual");
    await prisma.event.update({ where: { id: round.id }, data: { shape: "match" } });
    await afterADelete("casual", "admin", round.id);
    for (const from of ADDRESSES) expect(await endsOn(from), from).toBe("/choose?stay=1");
  });

  it("one they were only taken out of still exists, and is not called deleted", async () => {
    const left = await tournament("left");
    await prisma.account.deleteMany({ where: { eventId: left.id } });
    await prisma.organizationMember.deleteMany({ where: { organizationId: left.orgId } });
    jar.set("ng_active_event", sign(left.id));
    const session = await getSession();
    expect(session?.eventId).not.toBe(left.id);
    expect(session?.openEventDeleted).toBeUndefined();
  });
});

/**
 * A SCORE SAYS ITS OWN ROW, SO IT IS NOT ASKED WHICH EVENT IS ON SCREEN, and for staff nothing stood between the two: two of the seventeen
 * answered "ok" to another event's match and wrote nothing, and the screen showed Saved over a card that was not stored.
 */
describe("a score pressed on X's card while Y is the open event", () => {
  const CARD = new Array(18).fill(4) as number[];
  const row = { match: "", teamA: "", stage: "", player: "" };
  const event = { x: "", y: "" };
  let onlyY = "";

  /** Every "names the card" action. On a match or a side: refused aloud. On a round: that round's own card, or refused aloud. */
  const ON_A_MATCH: Record<string, () => Promise<unknown>> = {
    saveMatchHoles: () => saveMatchHoles(row.match, ["A", ...new Array(17).fill(null)] as never),
    applyMatchResult: () => applyMatchResult(row.match, "A", "3&2"),
    keepMyMatchHoles: () => keepMyMatchHoles(row.match, ["A", ...new Array(17).fill(null)] as never),
    keepMyMatchResult: () => keepMyMatchResult(row.match, "A", "3&2"),
    keepMyMatchCard: () => keepMyMatchCard(row.match, CARD),
    clearMatch: () => clearMatch(row.match),
    saveMatchScorecard: () => saveMatchScorecard(row.match, "A", CARD),
    saveTeamScorecard: () => saveTeamScorecard(row.teamA, "", row.match, CARD),
    saveTeamScorecards: () => saveTeamScorecards([{ teamId: row.teamA, playerId: "", matchId: row.match, strokes: CARD }]),
    confirmMatch: async () => confirmMatch(row.match, await asShown(row.match)),
    disputeMatch: async () => disputeMatch(row.match, await asShown(row.match)),
    setMatchCourse: () => setMatchCourse(row.match, null, "front"),
    nameMatchVenue: () => nameMatchVenue(row.match, { newCourse: { name: "Zz Links", city: "", address: "", pars: CARD, yards: [], strokeIndex: [] } } as never),
  };
  const ON_A_ROUND: Record<string, () => Promise<unknown>> = {
    saveScorecard: () => saveScorecard(row.stage, row.player, CARD),
    saveScorecards: () => saveScorecards(row.stage, [{ playerId: row.player, strokes: CARD }]),
    disputeScorecard: () => disputeScorecard(row.stage, row.player),
    certifyScorecard: () => certifyScorecard(row.stage, row.player),
  };

  /** Did it say no? Thrown, or `ok: false` (or a list of nothing but). A bare return and "ok" are both read as Saved. */
  const refusedAloud = async (press: () => Promise<unknown>): Promise<boolean> => {
    try {
      const said = await press();
      const all = (Array.isArray(said) ? said : [said]) as Array<{ ok?: boolean } | undefined>;
      return all.length > 0 && all.every((r) => r?.ok === false);
    } catch {
      return true;
    }
  };

  /** What the person is told: the words returned, or the words that reach the browser from a production build, where only a digest does. */
  const reason = async (press: () => Promise<unknown>): Promise<string> => {
    try {
      const said = await press();
      const first = (Array.isArray(said) ? said[0] : said) as { ok?: boolean; error?: string } | undefined;
      return first?.ok === false ? (first.error ?? "refused with no reason") : "landed";
    } catch (e) {
      return refusedOnPurpose(e) || `blanked in production: ${String(e)}`;
    }
  };
  // These two are a course question (`courses.ts`), not a score, and answer "Match not found." in words already.
  const NOT_A_SCORE = ["setMatchCourse", "nameMatchVenue"];
  const SCORES_ON_A_MATCH = Object.entries(ON_A_MATCH).filter(([name]) => !NOT_A_SCORE.includes(name));

  beforeAll(async () => {
    event.x = (await tournament("cards-x")).id;
    event.y = (await tournament("cards-y")).id;
    for (const id of [event.x, event.y]) await prisma.event.update({ where: { id }, data: { status: "live", launchedAt: new Date() } });
    const [a, b] = await prisma.player.findMany({ where: { eventId: event.x }, orderBy: { seed: "asc" } });
    const bracket = await prisma.stage.findFirstOrThrow({ where: { eventId: event.x } });
    const medal = await prisma.stage.create({ data: { eventId: event.x, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, playedOn: "2027-12-18" } });
    const group = await prisma.group.create({ data: { eventId: event.x, name: "Zz Flight", position: 0 } });
    const teams = [];
    for (const name of ["Zz Side 1", "Zz Side 2"]) teams.push(await prisma.team.create({ data: { eventId: event.x, stageId: bracket.id, name } }));
    const match = await prisma.match.create({
      data: {
        eventId: event.x, stageId: bracket.id, groupId: group.id, round: 1, playerAId: a.id, playerBId: b.id, teamAId: teams[0].id, teamBId: teams[1].id,
        // A result there to clear, confirm and dispute.
        holes: JSON.stringify(["B", ...new Array(17).fill(null)]),
      },
    });
    Object.assign(row, { match: match.id, teamA: teams[0].id, stage: medal.id, player: a.id });
    const email = `${MARK}-only-y@example.invalid`;
    onlyY = (await prisma.user.create({ data: { email, name: "Zz Only Y", emailVerifiedAt: new Date() } })).id;
    await prisma.account.create({ data: { eventId: event.y, email, name: "Zz Only Y", role: "admin" } });
  });

  beforeEach(() => {
    jar.set("ng_active_event", sign(event.y));
    screen.shows = event.x;
  });

  it("the table is every action that goes unasked for this reason", () => {
    const named = [...readSource("src/lib/__tests__/every-press-says-its-event.test.ts").matchAll(/(\w+): "names the card"/g)].map((m) => m[1]);
    expect([...Object.keys(ON_A_MATCH), ...Object.keys(ON_A_ROUND)].sort()).toEqual(named.sort());
    expect(named.length).toBe(17);
  });

  for (const [name, press] of Object.entries({ ...ON_A_MATCH, ...ON_A_ROUND })) {
    it(`${name}, by staff of Y alone: refused aloud, and neither event changes`, async () => {
      jar.set("ng_session", sign(sessionValue(onlyY)));
      expect((await getSession())?.role, "CONTROL: staff, signed in, on Y").toBe("admin");
      const before = [await whole(event.x), await whole(event.y)];
      expect(await refusedAloud(press), "read as Saved over a card nobody stored").toBe(true);
      expect([await whole(event.x), await whole(event.y)]).toEqual(before);
    });
  }

  for (const [name, press] of Object.entries(ON_A_MATCH)) {
    it(`${name}, by staff of both, two tabs: refused aloud, and neither event changes`, async () => {
      const before = [await whole(event.x), await whole(event.y)];
      expect(await refusedAloud(press), "read as Saved over a card nobody stored").toBe(true);
      expect([await whole(event.x), await whole(event.y)]).toEqual(before);
    });
  }

  describe("and the reason reaches the screen of a production build", () => {
    for (const [name, press] of SCORES_ON_A_MATCH) {
      it(`${name}: another event is open, in those words`, async () => {
        expect(await reason(press)).toBe(OTHER_EVENT_WORDS);
      });

      it(`${name}: the same where Y has its own reason to refuse (completed, not published), which is not this person's`, async () => {
        try {
          for (const status of ["completed", "draft"]) {
            await prisma.event.update({ where: { id: event.y }, data: { status } });
            expect(await reason(press), `Y is ${status}`).toBe(OTHER_EVENT_WORDS);
          }
        } finally {
          await prisma.event.update({ where: { id: event.y }, data: { status: "live" } });
        }
      });

      it(`${name}: from a screen showing Y, X's match and one that never existed get one answer, so neither is told apart`, async () => {
        screen.shows = event.y;
        const before = [await whole(event.x), await whole(event.y)];
        const real = { ...row };
        const elsewhere = await reason(press);
        Object.assign(row, { match: "zz-no-such-match", teamA: "zz-no-such-side" });
        const nowhere = await reason(press);
        Object.assign(row, real);
        expect(Object.values(NOT_IN_OPEN_EVENT_WORDS)).toContain(elsewhere);
        expect(nowhere, "the answer told a real match of another event from no match at all").toBe(elsewhere);
        expect([await whole(event.x), await whole(event.y)]).toEqual(before);
      });

      it(`${name}: signed out in another tab says signed out`, async () => {
        jar.clear();
        expect(await reason(press)).toBe(SIGNED_OUT_WORDS);
      });
    }

    it("from a screen showing Y, Y's own reason is said: not published, and never that another event is open", async () => {
      screen.shows = event.y;
      await prisma.event.update({ where: { id: event.y }, data: { status: "draft" } });
      try {
        expect(await reason(ON_A_MATCH.saveMatchHoles)).toBe(NOT_PUBLISHED_WORDS);
      } finally {
        await prisma.event.update({ where: { id: event.y }, data: { status: "live" } });
      }
    });

    it("CONTROL: with X open again the same hole lands, so each refusal above was the rule and not a broken row", async () => {
      jar.set("ng_active_event", sign(event.x));
      const { holes: was, scoreStatus } = await prisma.match.findUniqueOrThrow({ where: { id: row.match } });
      try {
        expect(await refusedAloud(ON_A_MATCH.saveMatchHoles)).toBe(false);
        expect(JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: row.match } })).holes)[0]).toBe("A");
      } finally {
        await prisma.match.update({ where: { id: row.match }, data: { holes: was, scoreStatus } });
      }
    });
  });

  it("a card named by its round, by staff of both: kept on X, the round's own event, and Y is untouched", async () => {
    const y = await whole(event.y);
    for (const [name, press] of Object.entries(ON_A_ROUND)) {
      const refused = await refusedAloud(press);
      const card = await prisma.scorecard.findFirst({ where: { eventId: event.x, stageId: row.stage, playerId: row.player } });
      expect(refused || JSON.parse(card?.strokes ?? "[]").join() === CARD.join(), `${name}: said yes over a card X does not hold`).toBe(true);
      expect(await whole(event.y), name).toBe(y);
    }
    expect(await prisma.scorecard.count({ where: { eventId: event.x } }), "CONTROL: the card was kept").toBe(1);
  });
});

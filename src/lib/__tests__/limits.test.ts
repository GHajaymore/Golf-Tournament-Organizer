import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { limitCheck, planFor, PLANS } from "../plans";

const read = (p: string) => readSource(p);

describe("plan limits", () => {
  it("caps the field on the entry tiers, and never on the top", () => {
    // The 2026-09-25 reversal (Ajay): the FIELD size is a tier limit now — a
    // hobbyist's fourball stays free, a club's championship upgrades — and a
    // player still never pays, because the cap is the organizer's.
    expect(planFor("free").limits.playersPerEvent).toBe(10);
    // Ajay, 10 Nov 2026: Birdie's field is 64 (was 50), price unchanged. The
    // blurb states the same figure, read from the same place.
    expect(planFor("society").limits.playersPerEvent).toBe(64);
    expect(PLANS.society.blurb).toContain("up to 64 a field");
    // Eagle is the top tier, so its field is uncapped.
    expect(planFor("club").limits.playersPerEvent).toBeNull();
    // Whatever the caps are, they are never negative.
    for (const plan of Object.values(PLANS)) {
      const cap = plan.limits.playersPerEvent;
      if (cap !== null) expect(cap, `${plan.key} field cap`).toBeGreaterThan(0);
    }
  });

  it("allows up to the limit and refuses past it", () => {
    expect(limitCheck("free", "activeEvents", 0).allowed).toBe(true);
    expect(limitCheck("free", "activeEvents", 1).allowed).toBe(false);
    // The refusal names the plan by its name — Par since 2026-09-29.
    expect(limitCheck("free", "activeEvents", 1).reason).toContain(`${PLANS.free.name} plan`);
  });

  it("refuses in a sentence a secretary can act on (walked 2026-09-30)", () => {
    // It read "includes 1 active tournaments. Upgrade to add more." — a plural
    // over one, and only one way out.
    const one = limitCheck("free", "activeEvents", 1).reason!;
    expect(one).toContain("one tournament at a time");
    expect(one).toContain("Complete or delete the one you have");
    expect(one).not.toMatch(/\b1 active tournaments\b/);
    // It offered a Par club a knockout or a league: the one is deleted after 14 days, the other refused by the Par week.
    expect(one).not.toMatch(/knockout|league/i);
    // Every limit, at a cap of one, says its noun in the singular.
    for (const [k, singular] of [["staffSeats", "1 staff seat."], ["playersPerEvent", "1 player in"]] as const) {
      expect(limitCheck("free", k, 5, { enforce: true, plans: { free: { [k]: 1 } } }).reason, k).toContain(singular);
    }
  });

  it("gives Albatross no limit at all", () => {
    for (const k of ["activeEvents", "staffSeats", "playersPerEvent"] as const) {
      expect(limitCheck("enterprise", k, 100_000).allowed, k).toBe(true);
    }
  });

  it("treats null as unlimited", () => {
    expect(limitCheck("club", "activeEvents", 999).allowed).toBe(true);
    expect(limitCheck("club", "activeEvents", 999).limit).toBeNull();
  });

  it("falls back to free rather than locking someone out on a bad row", () => {
    expect(planFor("enterprise-gold").key).toBe("free");
    expect(planFor(null).key).toBe("free");
  });
});

describe("limits are wired into every path that consumes one", () => {
  const tournament = read("src/app/actions/tournament.ts");
  const organization = read("src/app/actions/organization.ts");

  /**
   * ASKED IN THE TRANSACTION THAT MAKES IT (ruling 6, 14 Dec 2026): what is being made is named, so a knockout or a league is
   * never refused, and the event is written on the client that holds the club's turn. Real rows: plan-limit-long-events.audit.test.ts.
   */
  it("checks before creating a tournament", () => {
    expect(tournament).toMatch(/createWithinLimit\(organizationId, \{ shape, leaguePoints: "", attendanceMode: settings\.attendanceMode, published: false, rounds: plannedRounds\.map\(\(r, i\) => \(\{ type: r\.type, playedOn: plannedDays\[i\] \}\)\) \}, async \(db\) => \{\s*const row = await db\.event\.create\(/);
  });

  it("checks before copying one, because a copy is a new tournament", () => {
    expect(tournament).toMatch(/const making = \{ shape: source\.shape, leaguePoints: source\.leaguePoints, attendanceMode: source\.attendanceMode, published: false, rounds: source\.stages\.map\(\(s\) => \(\{ type: s\.type, playedOn: calendar\.playedOn\[s\.id\] \?\? "" \}\)\) \};/);
    expect(tournament).toMatch(/createWithinLimit\(source\.organizationId, making, async \(db\) => \{\s*const copy = await db\.event\.create\(/);
  });

  it("no tournament is created on the shared client beside the one that was counted", () => {
    expect(tournament).not.toMatch(/prisma\.event\.create\(/);
  });

  /** Every writer that can end a long event asks it, and the question is one function. */
  it.each([
    ["src/app/actions/tournament.ts", "setStagePlayedOn", /changeWithinLimit\(\s*eventId,\s*\{ rounds:/],
    ["src/app/actions/rounds.ts", "saveRound", /lockEventFirst\(tx, eventId\);\s*if \(day !== null\) \{\s*const over = await longEventRefusal\(tx, allowance, eventId, \{ rounds:/],
    ["src/app/actions/tournament.ts", "removeStage", /longEventRefusal\(tx, allowance, eventId, \{ rounds:/],
    ["src/lib/services/publish-to-players.ts", "publishToPlayersNow", /longEventRefusal\(tx, allowance, eventId, \{ published: true \}\)/],
    ["src/app/actions/settings.ts", "saveTournamentSettings", /changeWithinLimit\(eventId, \{ attendanceMode:/],
    ["src/app/actions/league.ts", "setLeagueSettings", /longEventRefusal\(tx, allowance, eventId, change\)/],
  ])("%s %s asks before a long event stops being one", (file, fn, asks) => {
    const src = read(file);
    const start = src.indexOf(`export async function ${fn}(`);
    expect(start, `${fn} not found`).toBeGreaterThan(-1);
    const next = src.indexOf("export async function", start + 1);
    const b = src.slice(start, next === -1 ? undefined : next);
    expect(b).toMatch(asks);
    // The columns that make an event a long one are never written past the question.
    expect(b).not.toMatch(/prisma\.event\.update\(\{ where: \{ id: eventId \}, data(: next)? \}\)|prisma\.event\.update\(settings\)|prisma\.stage\.updateMany\(\{[^}]*\}, data: \{ playedOn/);
  });

  /**
   * EVERY PATH THAT GRANTS STAFF RIGHTS asks the seat question — adding AND
   * promoting, on an event AND at the club. These pinned only the two ADD
   * paths (`refusalFor(…, "staffSeats")`), and the promotions beside them went
   * round the limit (2026-09-30). The behaviour is proved against real rows in
   * a-promotion-takes-a-seat.audit.test.ts; this keeps a sixth path honest.
   */
  const join = read("src/app/actions/join.ts");
  const body = (src: string, fn: string) => {
    const start = src.indexOf(`export async function ${fn}(`);
    expect(start, `${fn} not found`).toBeGreaterThan(-1);
    const next = src.indexOf("export async function", start + 1);
    return src.slice(start, next === -1 ? undefined : next);
  };
  for (const [src, fns] of [
    [tournament, ["addAccount", "setAccountRole"]],
    [organization, ["addOrganizationMember", "setOrganizationMemberRole"]],
    [join, ["approveJoinRequest"]],
  ] as const) {
    for (const fn of fns) {
      it(`${fn} asks the seat question`, () => {
        expect(body(src, fn)).toMatch(/seatRefusalFor\(/);
      });
    }
  }

  it("does not charge a seat for adding a player", () => {
    const addAccount = tournament.slice(tournament.indexOf("export async function addAccount"));
    expect(addAccount).toMatch(/next !== "player"/);
  });
});

describe("when limits bite", () => {
  const limits = read("src/lib/services/limits.ts");

  it("stays out of the way until billing is connected", () => {
    // A limit with no purchasable upgrade is an outage, not a business model:
    // it would lock existing organizations out of tournaments they run today.
    expect(limits).toMatch(/if \(!\(await enforcementActive\(organizationId\)\)\) return null;/);
    expect(limits).toMatch(/sub\.provider\.trim\(\) !== ""/);
  });

  it("still reports standing even when not enforcing", () => {
    // So the UI can say "1 of 1 on Free" honestly rather than staying silent.
    expect(limits).toMatch(/export async function limitStatus/);
    expect(limits).toMatch(/enforced,/);
  });

  it("deduplicates a person who is both club staff and an event organizer", () => {
    expect(limits).toMatch(/new Set<string>\(\)/);
    expect(limits).toMatch(/toLowerCase\(\)/);
  });

  it("counts only organizer and assistant roles, never players", () => {
    expect(limits).toMatch(/role: \{ in: \["admin", "assistant"\] \}/);
  });
});

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";
import { readSource, stripComments, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { drawBrackets } from "@/lib/domain";
import { JOBS, type AiJob } from "@/lib/ai-config";

/**
 * Guard checks that read the source rather than the behaviour.
 *
 * These exist because the failures they catch are invisible at runtime in the
 * happy path: an action with no guard works perfectly for the person who is
 * allowed to call it. Each one below corresponds to a real defect found in an
 * audit, so they are regression tests, not style rules.
 */

const ACTIONS_DIR = join(process.cwd(), "src", "app", "actions");
/** An action file with its comments already gone. See __tests__/source.ts. */
const read = (f: string) => readSource("src", "app", "actions", f);

/** Every exported async function in a source string, with its body. */
function exportedFunctions(src: string): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  const re = /export async function (\w+)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const start = m.index;
    const next = src.indexOf("\nexport ", start + 1);
    out.push({ name: m[1], body: src.slice(start, next === -1 ? undefined : next) });
  }
  return out;
}

/** Every exported action in a file, with its body, comments removed. */
function actions(file: string): { name: string; body: string }[] {
  return exportedFunctions(stripComments(read(file)));
}

/**
 * The one function that writes a stroke card, wherever it lives.
 *
 * It used to live inside `saveScorecard`, and the two blocks below asserted
 * against that action's body. It moved to `services/scorecard-write.ts` so the
 * Round Code surface could write a card through the same rules rather than a
 * second copy of them — and BOTH blocks went red on the move, which is
 * precisely what they are for.
 *
 * So they follow it rather than being relaxed. The property is unchanged and
 * in fact narrower now: there is one writer, and it is the one that has to
 * carry the checks.
 */
function cardService(name: string): { name: string; body: string } {
  const src = stripComments(readSource("src", "lib", "services", "scorecard-write.ts"));
  const found = exportedFunctions(src).find((f) => f.name === name);
  if (!found) throw new Error(`${name} not found — these guards would pass vacuously`);
  return found;
}

/** The one function that writes a stroke card. */
function cardWriter(): { name: string; body: string } {
  return cardService("writeScorecard");
}

/**
 * The one function that writes a net match's side card (6 Dec 2026). `saveMatchScorecard` and `savePlayMatchCard`
 * both write through it, so the guarantee — a stored card freezes its round — is held where the write is.
 */
function sideCardWriter(file = "match-side-card.ts", name = "writeMatchSideCard"): { name: string; body: string } {
  const src = stripComments(readSource("src", "lib", "services", file));
  const found = exportedFunctions(src).find((f) => f.name === name);
  if (!found) throw new Error(`${name} not found — these guards would pass vacuously`);
  return found;
}

/** The one function that writes a side's card in a team round (12 Dec 2026), for the console, the player and the round code. */
const teamCardWriter = () => sideCardWriter("team-card-write.ts", "writeTeamCard");

describe("every server action is guarded", () => {
  // Auth actions are reachable before sign-in by definition; play actions have
  // their own code-based auth, checked separately below.
  const UNAUTHENTICATED_BY_DESIGN: Record<string, string[]> = {
    "auth.ts": [
      "signInWithPassword",
      "claimPassword",
      "requestPasswordReset",
      "resetPassword",
      "signUp",
      // The emailed code that proves an address (2026-10-21): reached before
      // sign-in by definition, and its own authorization — a code only the
      // inbox holds, checked against the browser that asked for it.
      "verifyEmailCode",
      "resendEmailCode",
      "signOutAction",
      // The "Viewing as" toggle. Sets a cookie on the caller and nothing else,
      // and the value is whitelisted to assistant/player — anything else
      // clears it — so it can only ever *reduce* what its own caller sees.
      //
      // This used to be justified by "no write guard reads viewRole". That
      // stopped being true (S8 of the 2026-08-12 audit: four now do), so the
      // exemption rests on the real invariant instead — viewRole can never be
      // MORE privileged than role — which is asserted directly in
      // "the preview toggle can only ever reduce" below rather than asserted
      // here in a comment. A guard whose safety argument lives only in prose
      // is a guard nobody re-checks.
      "setPreviewAction",
    ],
    // The two `…Form` actions are the same two as plain forms (a press made
    // before the page's script arrived), and do nothing but call them.
    "play.ts": ["claimPlayerSlot", "claimPlayerSlotForm", "leavePlay"],
    // One code box (2026-11-17): the press of every code box, round code or player link. The code is its
    // own authorization, as both always were: the one door (services/code-door.ts) counts the client's
    // guesses by the code's shape before its one lookup, and never makes an account's session
    // (one-code-door.audit.test.ts).
    "code-box.ts": ["openCode", "openCodeForm"],
    // A guest enters themselves on the one sign-up link (J39/J40 PR 3B): public by design, as `registerForEvent` is, and
    // asserted separately in the-guest-door-makes-no-sign-in.test.ts and the audit tests. `registerAsGuest` takes the
    // 114-bit token only, counts the token, the browser and the network before any write, and writes a WAITING entry
    // nobody can use until a staff press. `guestEntryFor` is the typed code, through the one door. `startGuestEntry`
    // sets a cookie and writes nothing.
    "guest-entry.ts": ["registerAsGuest", "guestEntryFor", "startGuestEntry"],
    // Open (self-service) registration is public by design: a stranger on a
    // shared link, no account. Its own defences replace a session guard, and
    // they are asserted separately below — token-shape check, a rate limit on
    // both the token and the email before any lookup, and a server-side
    // re-check of the capacity/deadline/open state.
    // confirmEntryCode (2026-11-13) is the second half of the same door: the code
    // emailed to the address, typed back. Its guard is the code itself.
    "register.ts": ["registerForEvent", "confirmEntryCode"],
    // push.ts: the VAPID PUBLIC key is meant to be shipped to any browser — it
    // is what a client builds a subscription against, and web push does not
    // work without handing it out. It reads one env var and touches no
    // database, so there is no row for a guard to protect. `savePushSubscription`
    // and `removePushSubscription` DO write, and both call `getSession` first.
    "push.ts": ["getVapidPublicKey"],
    // Registering interest before launch (2026-10-21) is for people who cannot
    // sign in yet, by design. Its defences replace a session guard: every field
    // read as unknown and cut to length (`checkInterest`), a hidden box that
    // turns a script away, and a rate limit on the address before any write —
    // held against real rows in `interest-is-kept-and-copied.audit.test.ts`.
    "interest.ts": ["registerInterest"],
    // A guest's player link (J39/J40). Forgetting it clears this browser's own cookie and touches no
    // row. Opening it is its own authorization, like a round code: a 60-bit code looked up by keyed
    // hash, behind a per-client limit that is never cleared (a-guest-reaches-only-its-entry.audit.test.ts).
    "player-link.ts": ["forgetThisPhone"],
  };

  const GUARDS = [
    "getSession",
    // `getSession`, and a refusal when the screen pressed shows another event (services/shown-event.ts). Never more than that session.
    "sessionOnScreen",
    "sessionOrRefusal",
    // The player screens' viewer: an account's session, or a live guest pass re-read from the
    // database (J39/J40). Null for anybody else, and every reader asks only the viewer's own event.
    "getPlayerViewer",
    // Messaging's one resolver per target, and push's owner: both the viewer, never an argument (PR 2).
    "requireActor",
    "pushOwnerNow",
    "requireEvent",
    "requireAdminEvent",
    "requireStaffEvent",
    "requireScoreEntry",
    "requireOrganizerOrg",
    // courses.ts (R2a): the club's course library. `getSession`, then the open tournament's admin, or with
    // none open `organizationAccess(...).canEdit`; every row is re-read with the club's id from this gate.
    "requireCourseKeeper",
    "requireRosterOrg",
    "requireOrganizer",
    "requireStaff",
    "currentOrganization",
    // series.ts: getSession, admin-only, then resolves the owning club so every
    // query is scoped to it. Verified before being listed — adding a name here
    // without checking would defeat the point of the test.
    "requireOrg",
    // messaging.ts: getSession, then builds the caller's membership from their
    // OWN session — event id and email off the session, never an argument —
    // and throws when either is missing. Every read is then filtered to the
    // scopes that membership derives (see domain/messaging.ts), which is a
    // stronger shape than a role check: there is no thread-id parameter that
    // authorises anything. Verified by reading it, per the note above.
    "requireMembership",
    "getPlaySession",
    // play-status.ts (`currentPlayStatus`): `getSession` or `getPlaySession`, chosen by the kind of screen
    // and never by an event the caller names, then one read of that event's suspension. Verified against
    // real rows in `the-siren-reaches-a-round-code.audit.test.ts`.
    "playStatusForScreen",
    "effectiveAccess",
    /**
     * skins.ts: the one guard here that is deliberately NOT staff-only.
     *
     * A fourball running its own $20 skins should not need the organizer, so
     * `requirePotAccess` splits the answer: an empty groupKey is the FIELD's
     * pot and stays organizer-or-assistant exactly as before, while a named
     * group is writable by the players in that group — and only them.
     *
     * Listed per the note above only because it was verified, and the
     * verification is itself a test rather than a reading: see "requirePotAccess
     * is a real check, not a reassuring name" in audit-idor.test.ts, which pins
     * that it proves the stage belongs to the caller's event, refuses the
     * field's pot to non-staff, takes membership from the published tee sheet
     * rather than from the caller, and resolves the caller from the session.
     * Neutering any of those fails that suite.
     */
    "requirePotAccess",
    /**
     * side-games.ts: `requirePotAccess` reached through the game's own row.
     *
     * A side game is identified by its id alone, so the stage and group key
     * that `requirePotAccess` needs have to be read from the row before it can
     * be asked. This wrapper does that, calls it, and then compares the row's
     * eventId to the one it returned — refusing a game in another tournament.
     *
     * Listed per the note above only because it was verified, and the
     * verification is a test rather than a reading: "no action trusts a row id
     * it was handed" in audit-idor.test.ts requires every id parameter to be
     * narrowed to the caller's scope, and this is the only thing narrowing
     * `sideGameId`. Neutering it fails that suite.
     */
    "requireGameAccess",
    /**
     * tournament.ts: `requireAdminEvent` called inside a try, so that an
     * archived tournament's refusal (2026-10-21) comes back in words for the
     * dashboard's Launch and Complete. Verified by reading: it returns the
     * eventId only from `requireAdminEvent`, and rethrows anything that is not
     * the archive's refusal.
     */
    "adminEventOrRefusal",
    /** tournament.ts, B179/B184/F2: the admin gate of a press on the tournament on screen (the three on "On this event", Complete, Reopen and Publish to players): a shown id that is not the session's, or a non-Admin session, is refused in words, otherwise `requireAdminEvent` (the archive's refusal in words, anything else rethrown). */
    "adminForPress",
    /** The staff twin of the above (tournament.ts, play-status.ts), and attendance.ts's session form: the same try/catch around `requireStaffEvent` / `requireStaffSession`, returning only the archive's sentence. */
    "staffEventOrRefusal",
    "staffSessionOrRefusal",
    /**
     * handicap-policy.ts: `getSession`, then `organizationAccess`, then a
     * `canEdit` check — the same three steps `saveOrganizationDefaults` in
     * settings.ts performs inline, lifted into a helper because both actions
     * in that file need them and a rule written twice is a rule that drifts.
     *
     * Listed per the note above only because it was verified by reading it:
     * it refuses an unsigned caller, refuses a session with no organization,
     * and refuses anybody who is not an owner or admin — so a guest organizer
     * running one society day cannot change how the whole club is handicapped,
     * or turn on posting scores to a national association.
     */
    "requireClub",
  ];

  const files = readdirSync(ACTIONS_DIR).filter((f) => f.endsWith(".ts"));

  it("finds the action files", () => {
    // A broken directory read would make every assertion below vacuous.
    expect(files.length).toBeGreaterThan(5);
  });

  for (const file of files) {
    it(`${file} — no action reaches the database unguarded`, () => {
      const exempt = UNAUTHENTICATED_BY_DESIGN[file] ?? [];
      for (const { name, body } of actions(file)) {
        if (exempt.includes(name)) continue;
        const guarded = GUARDS.some((g) => body.includes(g));
        expect(guarded, `${file}:${name} has no recognizable auth guard`).toBe(true);
      }
    });
  }
});

describe("round code guessing", () => {
  const play = stripComments(read("play.ts"));

  it("rate limits every action that looks a code up", () => {
    // claimPlayerSlot performed the identical accessCode lookup with no limit,
    // so an attacker could enumerate codes through it and redeemRoundCode's
    // limit counted for nothing.
    for (const { name, body } of actions("play.ts")) {
      if (!body.includes("accessCode")) continue;
      expect(body, `${name} looks up a code without rate limiting`).toMatch(/checkRateLimit\(/);
    }
  });

  it("shares one budget across both entry points", () => {
    // Separate keys would give an attacker two budgets per code. The two entry points are the one
    // door for a typed code (services/code-door.ts) and the round's second step (play.ts).
    const door = readSource("src", "lib", "services", "code-door.ts");
    const kinds = [...(play + door).matchAll(/checkRateLimit\("([^"]+)"/g)].map((m) => m[1]);
    expect(kinds.length).toBeGreaterThanOrEqual(2);
    expect(new Set(kinds).size).toBe(1);
  });

  it("counts the attempts somewhere shared, not in process memory", () => {
    // The limiter was a Map in the instance's memory, which on serverless
    // hosting means each cold start handed the attacker a fresh budget — so
    // the limit that /play's entire security rests on was mostly theatre.
    const store = readSource("src", "lib", "rate-limit.ts");
    expect(store).toMatch(/RateLimitHit/);
    expect(stripComments(store), "counters must not live in a module-level Map").not.toMatch(
      /new Map\(/,
    );
  });

  it("never confirms that a code was real", () => {
    // "Pick your name from the list" on a failed claim told an attacker the
    // code existed, which is the whole thing being guessed.
    expect(play).not.toMatch(/Pick your name from the list/);
  });
});

describe("team score entry authorization", () => {
  const body = actions("tournament.ts").find((a) => a.name === "saveTeamScorecard")!.body;

  it("exists and is gated on the tournament's entry rules", () => {
    expect(body).toBeTruthy();
    expect(body).toMatch(/requireScoreEntry\(\)/);
  });

  it("checks the caller is on the side", () => {
    expect(body).toMatch(/You're not on this team/);
  });

  it("stops a player entering a partner's card", () => {
    expect(body).toMatch(/only enter your own card/);
  });

  it("rejects a card whose shape disagrees with the format", () => {
    // A per-player card stored for a scramble would be read back under
    // single-ball rules — a wrong score rather than an error.
    expect(body).toMatch(/one ball per side/);
    expect(body).toMatch(/needs a card for each partner/);
  });

  it("scopes the team and the match to this tournament", () => {
    expect(body).toMatch(/team\.eventId !== eventId/);
    expect(body).toMatch(/m\.eventId !== eventId/);
  });
});

describe("team match generation", () => {
  const src = () =>
    readSource("src", "app", "actions", "teams.ts");

  it("exists — the team columns were dead until it did", () => {
    // Match gained teamAId/teamBId, the entry screen read them and
    // recomputeTeamMatch scored them, but nothing ever wrote them. Team match
    // play silently degraded to team stroke play.
    expect(src()).toMatch(/export async function generateTeamMatches/);
  });

  it("pairs sides rather than players", () => {
    // The writing is `drawSideMatches`, shared with "Draw Round 2's matches" (H7 F1); this action calls it.
    expect(src()).toMatch(/await drawSideMatches\(/);
    const body = readSource("src", "lib", "services", "draw-sides.ts");
    expect(body).toMatch(/teamAId: pairing\.aId/);
    expect(body).toMatch(/teamBId: pairing\.bId/);
    // The player columns stay empty rather than being repurposed.
    expect(body).toMatch(/playerAId: ""/);
  });

  it("refuses on an individual format", () => {
    expect(src()).toMatch(/is played by individuals/);
  });

  it("refuses a round that draws no pairings — a medal four-ball has no matches", () => {
    // 2026-10-20: offered on every team round, it made matches nobody plays for
    // a stroke-play four-ball. The same rule the flight generator keeps.
    const body = src().slice(src().indexOf("export async function generateTeamMatches"));
    expect(body.slice(0, body.indexOf("prisma.team.findMany"))).toMatch(/if \(!generatesPairings\(stage\.type\)\)/);
  });

  it("will not silently discard scored matches", () => {
    // generateTeamMatches' OWN body (to the next export): asks the one redraw rule before it deletes anything (B115b).
    const from = src().indexOf("export async function generateTeamMatches");
    const rest = src().slice(from + 1);
    const next = rest.indexOf("\nexport ");
    const body = rest.slice(0, next === -1 ? undefined : next);
    expect(body).toMatch(/needsConfirm: true/);
    const asks = body.indexOf("redrawRefusalFor(");
    expect(asks, "generateTeamMatches no longer asks the one redraw rule").toBeGreaterThan(-1);
    expect(asks).toBeLessThan(body.indexOf("drawSideMatches("));
  });

  /**
   * B134: the re-check inside a redraw's transaction is `redrawRefusalUnderLock(tx, ...)`, which locks the round's rows
   * first. In each of the three doors it comes before the first delete, and nobody asks `redrawRefusalFor` on a transaction.
   */
  const bodyOf = (file: string[], name: string) => {
    const text = readSource(...file);
    const from = text.indexOf(`export async function ${name}`);
    const rest = text.slice(from + 1);
    const next = rest.indexOf("\nexport ");
    return rest.slice(0, next === -1 ? undefined : next);
  };
  it.each([
    [["src", "app", "actions", "league.ts"], "drawLeagueWeek"],
    [["src", "lib", "services", "draw-sides.ts"], "drawSideMatches"],
    [["src", "app", "actions", "teams.ts"], "autoDrawTeams"],
  ] as [string[], string][])("%s %s re-asks the redraw rule under lock before it deletes", (file, name) => {
    const body = bodyOf(file, name);
    const locked = body.indexOf("redrawRefusalUnderLock(tx");
    expect(locked, `${name} does not lock before its re-check`).toBeGreaterThan(-1);
    expect(locked).toBeLessThan(body.indexOf("deleteMany", locked));
    expect(body.slice(0, locked)).not.toMatch(/deleteMany/);
  });
  const askedOnATransaction = (text: string) => /redrawRefusalFor\([^()]*,[^()]*,/.test(text);
  it("no redrawRefusalFor call takes a third argument (the transaction re-check is the locked function)", () => {
    // A planted control: the sweep sees the old shape.
    expect(askedOnATransaction("await redrawRefusalFor(eventId, stageId, tx);")).toBe(true);
    for (const f of [["src", "app", "actions", "league.ts"], ["src", "app", "actions", "teams.ts"], ["src", "lib", "services", "draw-sides.ts"]]) {
      expect(askedOnATransaction(readSource(...f)), f.join("/")).toBe(false);
    }
  });
});

describe("the flight generator leaves team rounds alone", () => {
  it("skips a team round instead of pairing its players", () => {
    // Player-vs-player matches in a four-ball round are matches nobody plays,
    // and they would count toward the standings.
    // Was a half-strip — line comments only, block comments left in.
    const regroup = readSource("src", "lib", "services", "regroup.ts");
    expect(regroup).toMatch(/if \(needsTeams\(rrStage\.format\)\) continue;/);
  });
});

describe("roster CSV import", () => {
  const roster = stripComments(read("roster.ts"));
  const body = roster.slice(roster.indexOf("export async function importCsvMembers"));

  it("is organizer-or-assistant only, like the rest of the roster", () => {
    expect(body).toMatch(/requireRosterOrg\(\)/);
  });

  it("scopes every lookup and write to the caller's club", () => {
    // Without this, uploading a file could read or overwrite another club's
    // roster by matching on an email that exists there.
    expect(body).toMatch(/where:\s*\{\s*organizationId\s*\}/);
    expect(body).toMatch(/organizationId\s*\}\s*\}\)/);
  });

  it("does not require an email, unlike the entry-list importer", () => {
    // A club roster is a record of members and plenty have no email on file.
    // Requiring one would mean the roster could never match the membership
    // list it was copied from.
    expect(body).toMatch(/if \(email && !EMAIL_RE\.test\(email\)\)/);
  });

  it("never blanks a stored field from an absent column", () => {
    // The destructive failure: a handicaps-only sheet uploaded after a full
    // export would otherwise erase every phone number and GHIN on the roster.
    expect(body).toMatch(/Object\.entries\(data\)\.filter/);
    // The handicap condition used to be `rawHandicap.trim() !== ""`, which
    // asked whether the CELL had anything in it. It now asks whether that
    // something was a handicap — strictly stronger, because "n/a" and "12.4
    // (est)" are not blank and are not numbers either, and the old reading
    // wrote a 0 over a stored index for both. See D4 and parseHandicapInput.
    expect(body).toMatch(/hcp\.ok && hcp\.source === "manual"/);
    // And a 9/18 cell beside no figure changes nothing: the index moves whole, or not at all (a kind written
    // alone doubled or halved the figure already held). This pinned a check of the cell's own text until then.
    expect(body).toMatch(/figure === null\s*\?\s*\{\}/);
  });

  it("judges the whole file before it writes, on the members read once, so one file can't duplicate a person", () => {
    // It kept two maps current as it wrote, and the last line of a name won (`roster-import.audit.test.ts` and RN-5 press it now).
    const act = body.slice(0, body.indexOf("export async function updateMember"));
    expect(act.length).toBeLessThan(body.length);
    const judged = act.indexOf("judgeMemberFile(");
    expect(judged).toBeGreaterThan(0);
    for (const write of ["prisma.member.update(", "prisma.member.create("]) expect(act.indexOf(write), write).toBeGreaterThan(judged);
    // And no question of the database for each line: one reading, whatever the length of the file.
    expect(act.match(/prisma\.\w+\.(find|count|aggregate|groupBy)\w*\(/g)).toEqual(["prisma.member.findMany("]);
  });

  it("shares one parser with the entry-list importer", () => {
    // Two parsers drift: a club whose spreadsheet says "Hcp Index" would be
    // understood by one screen and rejected by the other.
    expect(roster).toMatch(/from "@\/lib\/csv"/);
    expect(stripComments(read("tournament.ts"))).toMatch(/from "@\/lib\/csv"/);
    // And no second copy of the splitter survives in either file.
    expect(roster).not.toMatch(/function splitCsvLine/);
    expect(stripComments(read("tournament.ts"))).not.toMatch(/function splitCsvLine/);
  });
});

describe("the styleguide never ships", () => {
  const page = readSource("src", "app", "styleguide", "page.tsx");

  it("returns a 404 in production", () => {
    // It is an unauthenticated page whose whole job is to enumerate the
    // interface. Useful in development, and nobody's business in production.
    expect(page).toMatch(/if \(process\.env\.NODE_ENV === "production"\) notFound\(\);/);
    expect(page).toMatch(/from "next\/navigation"/);
  });

  it("is not linked from anywhere in the app", () => {
    // A dev-only route reachable from the sidebar would be a dead link for
    // every real user.
    const nav = readSource("src", "lib", "nav.ts");
    expect(nav).not.toMatch(/styleguide/);
  });
});

describe("moving a player between flights", () => {
  const body = actions("tournament.ts").find((a) => a.name === "movePlayerToGroup")!.body;

  it("exists — manual formation had no way to actually move anyone", () => {
    expect(body).toBeTruthy();
  });

  it("is staff-only and refuses once the field rule says so", () => {
    expect(body).toMatch(/requireStaffEvent\(\)/);
    // Thrown (`assertUnlocked`), then RETURNED (`lockedRefusal`, 2026-10-21) so the board can say it,
    // and since day-of field changes (PR A) the ONE field rule — a placed player is "move-flight", an
    // unplaced one "place-in-flight". The guarantee is the refusal, asked before the write; the
    // behaviour itself is held against real rows in `a-confirmed-draw-moves-nobody.audit.test.ts`
    // and `a-late-changes-after-launch.audit.test.ts`.
    // B152: the GUARANTEE is the refusal for the CALLER'S change (`change` is a required argument of the move, and the
    // door says which: a placed player is a move, an unplaced one a placement), asked before any write.
    const asked = body.search(/const refused = await fieldRefusal\(eventId, change\);\s*if \(refused\) return \{ ok: false, error: refused \}/);
    expect(asked).toBeGreaterThan(-1);
    expect(asked).toBeLessThan(body.indexOf("repairPlayerPairings("));
    expect(asked).toBeLessThan(body.indexOf("resultsTheRepairDiscards("));
    expect(body).toMatch(/current\.groupId \? "move-flight" : "place-in-flight"/);
    expect(body).toMatch(/force: boolean, change: FieldChange\)/);
  });

  it("scopes BOTH ids to the caller's tournament", () => {
    // Either one unscoped lets an organizer of any event move a stranger's
    // player into a stranger's flight by posting two ids.
    expect(body).toMatch(/prisma\.player\.findFirst\(\{ where: \{ id: playerId, eventId \}/);
    // The trailing class allows `eventId }` or `eventId, stageId: null }` —
    // widened for the carrier filter below rather than pinned to one spelling,
    // because what this line is about is the EVENT scoping.
    expect(body).toMatch(/prisma\.group\.findFirst\(\{ where: \{ id: groupId, eventId[,}]/);
  });

  it("refuses to move somebody into a match carrier", () => {
    /**
     * A carrier is a round's fixture bucket with no players in it by
     * definition. Moving somebody into one files a player under a row every
     * screen has been taught to hide, and this is a `"use server"` export, so
     * the UI not offering it is not a guard.
     *
     * `isCarrier`, NOT `stageId`. The two are independent axes — scope and
     * kind — and a per-round FLIGHT will one day have a `stageId` too. A guard
     * written on the scope would start refusing those the day they land, which
     * is the `event-answer-vs-round-answer` class in a test rather than a
     * screen.
     */
    expect(body).toMatch(/isCarrier: false/);
  });

  it("will not silently move someone after matches are scored", () => {
    expect(body).toMatch(/scoredMatchCount\(eventId\)/);
    expect(body).toMatch(/needsConfirm: true/);
  });
});

describe("flight naming and sign-off", () => {
  const rename = actions("tournament.ts").find((a) => a.name === "renameGroup")!.body;
  const confirm = actions("tournament.ts").find((a) => a.name === "setFlightsConfirmed")!.body;

  it("renaming is staff-only, scoped, and bounded", () => {
    expect(rename).toMatch(/requireStaffEvent\(\)/);
    // `eventId }` or `eventId, isCarrier: false }` — a flight, and only ever
    // one in the caller's own tournament. See `movePlayerToGroup` above for
    // why the kind axis rather than the scope one.
    expect(rename).toMatch(/where: \{ id: groupId, eventId[,}]/);
    expect(rename).toMatch(/isCarrier: false/);
    // Unbounded, a name is a free text field on a public endpoint.
    expect(rename).toMatch(/\.slice\(0, 40\)/);
  });

  it("sign-off is staff-only and refuses on a computed rule", () => {
    // The other rules regenerate from a policy, so "confirmed" would be a
    // promise the next regenerate breaks.
    expect(confirm).toMatch(/requireStaffEvent\(\)/);
    expect(confirm).toMatch(/formationRule !== "manual"/);
  });

  it("flight formation uses the same handicap the round is scored on", () => {
    // It built its players from the raw stored handicap while scoring used a
    // Course Handicap — so a handicap-balanced draw was balanced on indexes,
    // and over nine holes on doubled ones.
    const regroup = stripComments(
      readFileSync(join(process.cwd(), "src", "lib", "services", "regroup.ts"), "utf8"),
    );
    // Since 22 Dec 2026 (fault H) that handicap is the DIVISION FIGURE (ruling 3): the exact Course
    // Handicap off the FIRST PLAYING ROUND's tees, from the one loader. Its own figure, built
    // event-wide with no course, took the first set in the list once two courses were ticked.
    expect(regroup).toMatch(/divisionHandicaps\(eventId\)/);
    expect(regroup).toMatch(/handicap: divisionFigure\(figures, p\)/);
    expect(regroup, "the flights resolve no tee of their own").not.toMatch(/courseHandicapMap\(|roundTeeId\(|rosterTeeId\(/);
    // The loader hands the first playing round, hole count included, to the chain every round is priced by,
    // where `holesPlayed` (one helper since 2026-09-12, `holes-normalised-once.test.ts`) makes it a nine or an eighteen.
    const loader = readSource("src", "lib", "services", "division-handicap.ts");
    expect(loader).toMatch(/stage: firstPlayingRound\(rounds\)/);
    expect(loader).toMatch(/select: \{ type: true, position: true, holes: true, teeId: true, courseId: true \}/);
    expect(loader).toMatch(/roundCourseHandicaps\(\{/);
    // Where the tournament keeps no set it is the roster's figure (the Golf Product Lead, 23 Dec 2026), asked here and nowhere else.
    expect(loader).toMatch(/if \(keepsNoSet\(event\)\) \{\s*return courseHandicapMap\(/);
  });
});

describe("registration close / extend", () => {
  const body = actions("tournament.ts").find((a) => a.name === "setEntriesOpen")!.body;

  it("is staff-only, and deliberately NOT lock-gated", () => {
    // This asserted assertUnlocked until D2 of the 2026-08-12 audit showed
    // what that cost: the lock throws for status live|completed, so an
    // organizer whose tournament had started could not close registration at
    // all — the single control that stops public entries was unreachable from
    // the moment it started mattering, and the only way round it was unlocking
    // the whole configuration of a live event.
    //
    // The lock protects the SHAPE of a tournament — field, draw, schedule.
    // This changes none of that; it decides whether the door is open. The
    // matching rule that a finished tournament refuses entries whatever this
    // says lives in registrationStatus, where both public paths read it.
    expect(body).toMatch(/requireStaffEvent\(\)/);
    expect(body).not.toMatch(/assertUnlocked/);
  });

  it("never blocks an organizer adding a late entry", () => {
    // Closing registration is a statement about what members may do. The
    // organizer adding a late entry by hand is how a closed event still takes
    // one, and it is their job.
    const add = actions("tournament.ts").find((a) => a.name === "addSignup")!.body;
    expect(add).not.toMatch(/registrationOverride/);
    expect(add).not.toMatch(/registrationStatus/);
  });

  it("the screen derives status from the deadline rather than capacity alone", () => {
    // The bug: a tournament whose deadline passed still read "Open · unlimited".
    const client = readSource("src", "components", "RegistrationClient.tsx");
    expect(client).toMatch(/entriesOpen\(\{/);
    expect(client).toMatch(/deadline: event\.regDeadline/);
    expect(client).not.toMatch(/const status = unlimited \? "Open · unlimited"/);
  });
});

describe("the event switcher never lists another club's tournaments", () => {
  it("scopes the query to the user's accessible events", () => {
    // This was an unscoped findMany: every signed-in user of any organization
    // saw every club's event names, dates, venues and field sizes, and the
    // switcher offered rows the actions then refused. The access list is the
    // single source of what appears, exactly as it is for what switches.
    // Moved to `/tournaments` with the switcher; the guarantee is unchanged
    // and the file it applies to is not.
    const src = readSource("src/app/(app)/tournaments/page.tsx");
    /**
     * WHAT MATTERS IS THE SCOPE, not the expression that spells it.
     *
     * This pinned `[...accessible.keys()]` exactly, and went red when the
     * query moved into a `Promise.all` beside the access read it depends on —
     * where the list is `accessList` and the map of roles is not built yet.
     * The SET is identical; only the way of naming it changed.
     *
     * So it asserts the guarantee instead: the query filters on an id list
     * derived from the access read, and there is no `prisma.event.findMany`
     * on this screen without one. The absence half is the part that catches
     * the original bug — an unscoped `findMany` showing every club's
     * tournaments to every signed-in user.
     */
    const scoped = /prisma\.event\.findMany\(\{\s*\n?\s*where: \{ id: \{ in: (\[\.\.\.accessible\.keys\(\)\]|accessList\.map\(\(a\) => a\.eventId\)) \} \}/;
    expect(src, "the switcher's query is not scoped to the access list").toMatch(scoped);
    // And nothing else on this screen reads events unscoped.
    expect(
      src.split("prisma.event.findMany").length - 1,
      "a second event query appeared — scope it the same way",
    ).toBe(1);
  });

  /**
   * AND IT IS THE ONLY CONSOLE SCREEN THAT ASKS FOR EVENTS AT ALL.
   *
   * Sweeping the class rather than the instance, which is the lesson this
   * codebase keeps relearning: the assertion above protects ONE file, and the
   * original bug — an unscoped `findMany` handing every club's tournament
   * names to every signed-in user — is available to any screen that writes the
   * same six words.
   *
   * One reader today, and listing events is a club-level act with a screen of
   * its own now, so a second one appearing is worth a conversation whether or
   * not it is scoped. If a screen legitimately needs the set, give it
   * `accessibleEvents` and add it here deliberately.
   */
  it("is the only screen in the console that queries events at all", () => {
    const pages: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (entry.name === "page.tsx") pages.push(p.replace(/\\/g, "/"));
      }
    };
    walk(join("src", "app", "(app)"));

    // The sweep's own control: if this ever finds no screens, "none of them
    // query events" is true and says nothing.
    expect(pages.length, "found no console screens — the sweep is broken").toBeGreaterThan(10);

    const querying = pages.filter((p) => readSource(p).includes("prisma.event.findMany"));
    expect(querying, "these screens read the event list; scope them or move the read").toEqual([
      "src/app/(app)/tournaments/page.tsx",
    ]);
  });
});

describe("a four-ball partner may score their own match", () => {
  it("checks team membership when the sides are teams", () => {
    // Match.playerAId/playerBId are empty in a team format — the sides live in
    // teamAId/teamBId. Checking only the player columns refused every partner
    // in a four-ball their own match, while the comment above the guard still
    // claimed "a match this player is actually in".
    //
    // Since 2026-11-04 the rule is ONE function, `isInMatch` in
    // services/match-membership.ts, which the round-code saves reach through
    // `mayWriteMatch` (one scorer per group widens "their own" to the group's).
    const src = stripComments(read("play.ts"));
    for (const fn of ["savePlayMatchHoles", "savePlayMatchResult", "savePlayMatchCard"]) {
      const body = actions("play.ts").find((a) => a.name === fn)!.body;
      expect(body, fn).toMatch(/mayWriteMatch\(\{ eventId: session\.eventId, match, actorIds: \[session\.playerId\]/);
    }
    expect(src).toMatch(/from "@\/lib\/services\/match-membership"/);
    const membership = readSource("src", "lib", "services", "match-membership.ts");
    const isIn = membership.slice(membership.indexOf("export async function isInMatch"));
    expect(isIn).toMatch(/teamMember\.findFirst/);
    expect(isIn).toMatch(/teamId: \{ in: teamIds \}/);
    // And the refusal still exists for genuine outsiders.
    expect(membership).toMatch(/You can only enter scores for your own match/);
  });
});

describe("a player writes their own scores and nobody else's", () => {
  const src = read("tournament.ts");
  const MATCH_WRITES = ["saveMatchHoles", "applyMatchResult", "clearMatch", "saveMatchScorecard", "saveTeamScorecard"];
  const OWN_MATCH = /assertOwnMatch\(session, eventId, matchId\)/;
  /** Each function's whole body, to its own closing brace: the parser finds the brace, never a count of characters. */
  const bodiesIn = (source: string) =>
    new Map(ts.createSourceFile("tournament.ts", source, ts.ScriptTarget.Latest, true).statements.filter(ts.isFunctionDeclaration).map((f) => [f.name?.text ?? "", f.body?.getText() ?? ""]));
  /** The match writes that never ask whose match it is; one that is not in the file is named too. */
  const unasked = (source: string) => {
    const bodies = bodiesIn(source);
    return MATCH_WRITES.filter((fn) => !OWN_MATCH.test(bodies.get(fn) ?? ""));
  };

  it.each(MATCH_WRITES)("CONTROL: %s with its check taken out is named, and only it", (fn) => {
    const body = bodiesIn(src).get(fn)!;
    expect(src.split(body), "the body is not in the file exactly once").toHaveLength(2);
    expect(unasked(src.replace(body, () => body.replace(OWN_MATCH, "null")))).toEqual([fn]);
  });

  it("every score write a player can reach checks whose score it is", () => {
    // requireScoreEntry answers "may this role enter scores at all" and never
    // asked "for whom" — any signed-in player could overwrite any match or
    // card in the event. The round-code path had this check from day one; the
    // console path did not.
    expect(unasked(src), "a match write that never asks whose match it is").toEqual([]);
    /**
     * Bounded by the function, not by a character count.
     *
     * This window was widened from 300 to 900 once already, when two
     * event-scope assertions landed above the check, and it broke again the
     * day the signature grew a documented parameter. A guard that has to be
     * re-tuned every time the code above it moves is a guard that will one day
     * be re-tuned to zero.
     */
    const start = src.indexOf("export async function saveScorecard");
    const after = src.indexOf("\nexport ", start + 1);
    const card = stripComments(src.slice(start, after === -1 ? undefined : after));
    // Widened on purpose to the published foursome (domain/group-entry.ts),
    // and proven against real rows in a-marker-keeps-the-group-card.audit.
    expect(card).toMatch(/assertMayKeepCard\(session, eventId, stageId, playerId\)/);

    // Keeping a partner's numbers is not signing for them: certify and
    // dispute stay on the own-card rule.
    for (const fn of ["certifyScorecard", "disputeScorecard"]) {
      const s = src.indexOf(`export async function ${fn}`);
      const e = src.indexOf("\nexport ", s + 1);
      expect(stripComments(src.slice(s, e === -1 ? undefined : e)), fn).toMatch(/assertOwnCard\(session, eventId, playerId\)/);
    }
  });

  /**
   * The session-to-player link is one function, and this file uses it.
   *
   * This used to assert the literal query fragment in each action file, which
   * passed while THREE identical copies of it existed — here, in
   * `actions/attendance.ts`, and the exported `myPlayerIds` the other two were
   * supposed to have replaced. `services/me.ts` says why that matters in its
   * own header: "if the screen resolves 'me' differently from the action that
   * writes my card, the app will show one person's round and save another's".
   *
   * Asserting the shared reader is used, rather than that a matching query
   * appears somewhere in the file, is what makes a fourth copy fail here
   * instead of passing.
   */
  it("links the session to its Player rows through the one shared reader", () => {
    expect(src).toMatch(/ownPlayerIds = myPlayerIds/);
    expect(src).toMatch(/from "@\/lib\/services\/me"/);
    // And no private re-implementation of the link survives in this file.
    expect(stripComments(src)).not.toMatch(/email: \{ equals: email, mode: "insensitive" \}/);
  });

  /**
   * ...and that reader answers "yours to PLAY", not "yours on the roster".
   *
   * A waitlisted entrant is given an Account by `syncPlayerAccount`, so they
   * can sign in — and with no status test they resolved to a live playerId,
   * got a working card headed "My card", certified it, and scored nothing. The
   * organizer saw it in the round's cards as "Unknown player", because the
   * name is looked up in `confirmed`.
   *
   * `confirmed` is the same set `state.confirmed` and `domainPlayers` are built
   * from, so the screen, the write guard and the scoring engine now agree about
   * who is in the field.
   */
  it("and that reader counts only confirmed entries", () => {
    const me = stripComments(
      readFileSync(join(process.cwd(), "src", "lib", "services", "me.ts"), "utf8"),
    );
    const fn = me.slice(me.indexOf("export async function myPlayerIds"));
    // The address through the one rule, which matches nobody for an empty one
    // (`my-entries-are-asked-one-way.test.ts`); the status is this guard's own.
    expect(fn.slice(0, 600)).toMatch(/\.\.\.byAddress\(email\)/);
    expect(fn.slice(0, 600)).toMatch(/status: "confirmed"/);
  });

  it("recognises team membership as being in the match", () => {
    // `assertOwnMatch` moved to services/match-membership.ts (2026-11-04), one
    // rule with the round-code saves: it asks `mayWriteMatch`, which asks
    // `isInMatch` — the team membership — on any round not kept by one scorer.
    expect(src).toMatch(/import \{[^}]*assertOwnMatch[^}]*\} from "@\/lib\/services\/match-membership"/);
    const membership = readSource("src", "lib", "services", "match-membership.ts");
    const own = membership.slice(membership.indexOf("export async function assertOwnMatch"));
    expect(own).toMatch(/mayWriteMatch\(\{ eventId, match, actorIds: \[\.\.\.own\], epoch \}\)/);
    // B128 split the "who" half into `mayWriteMatchWho` (the "when" checks wrap it):
    // the guarantee is that the public sink still asks who, and who still asks `isInMatch`.
    const may = membership.slice(membership.indexOf("export async function mayWriteMatch("));
    expect(may.slice(0, may.indexOf("\n}\n"))).toMatch(/mayWriteMatchWho\(input\)/);
    const who = membership.slice(membership.indexOf("async function mayWriteMatchWho"));
    expect(who.slice(0, who.indexOf("\n}\n"))).toMatch(/isInMatch\(input\.match, input\.actorIds\)/);
    const isIn = membership.slice(membership.indexOf("export async function isInMatch"));
    expect(isIn.slice(0, 900)).toMatch(/teamMember\.findFirst/);
  });

  it("scopes the entry screen with the same rule it enforces", () => {
    const page = readSource("src/app/(app)/entry/page.tsx");
    expect(page).toMatch(/\.filter\(mine\)/);
    expect(page).toMatch(/ownIds\.has\(p\.id\)/);
  });
});

describe("the console refuses impossible match margins", () => {
  it("validates N&M in applyMatchResult the same way the importer does", () => {
    // "2&3" — up two with three to play — is not a closed-out match. The
    // importer has refused these since it existed; the console path took them
    // silently and reconstructed a card the standings read as in progress
    // forever.
    //
    // It pinned the three expressions of that check (`lead <= toPlay`, the
    // suggestion, `lead > total`) inside this one action. They froze a COPY:
    // each door had its own, and none asked whether there was a margin at all,
    // so a named winner with an empty box was stored as halved. The rule is one
    // function now, `marginRefusal`; what it refuses is pinned by value in
    // a-named-winner-is-never-halved.test.ts, and this pins that the console
    // asks it before turning a margin into holes.
    const src = read("tournament.ts");
    const body = src.slice(src.indexOf("export async function applyMatchResult"));
    // Since QS2 the margin becomes holes in the one writer, `finalResultWrite`
    // (which asks again itself: a-named-winner-is-never-halved.test.ts).
    const convert = body.indexOf("finalResultWrite({ match, winner, margin, total, nines })");
    expect(convert).toBeGreaterThan(-1);
    expect(body.slice(0, convert)).toMatch(/marginRefusal\(winner, margin, total\)/);
    expect(body.slice(0, convert)).toMatch(/if \(refusal\) throw new ScoreRefused\(refusal\)/);
  });
});

describe("league attendance answers are scoped like scores", () => {
  const src = readSource("src/app/actions/attendance.ts");

  it("a player answers for themself, through the one shared reader", () => {
    expect(src).toMatch(/own\.has\(playerId\)/);
    expect(src).toMatch(/You can only answer for yourself/);
    // The same link the score guards use — see the note in audit-guards above.
    // This file held the third private copy of it.
    expect(src).toMatch(/ownPlayerIds = myPlayerIds/);
    expect(stripComments(src)).not.toMatch(/email: \{ equals: email, mode: "insensitive" \}/);
  });

  it("the opt deadline binds players and never staff", () => {
    const fn = src.slice(src.indexOf("export async function setAttendance"));
    // On the CLUB's day. This pinned `playerMayChange(stage.optDeadline)` — a
    // call with no day in it, which is the server asking its own clock: the
    // spelling it froze was the defect (the deadline shut at 8pm in New York).
    expect(fn).toMatch(/if \(!isStaff\) \{[\s\S]*?playerMayChange\(stage\.optDeadline, await clubDayForEvent\(session\.eventId\)\)/);
  });

  it("captains and vices must be members of the flight they lead", () => {
    expect(src).toMatch(/eventId: session\.eventId, groupId/);
    expect(src).toMatch(/has to be a member of the flight/);
  });

  it("every write is scoped to the session's event", () => {
    expect(src).toMatch(/where: \{ id: stageId, eventId: session\.eventId \}/);
    // `session.eventId }` or `session.eventId, stageId: null }` — the flight
    // filter rides alongside the event scoping rather than replacing it.
    expect(src).toMatch(/where: \{ id: groupId, eventId: session\.eventId[,}]/);
  });
});

describe("the round-code result path carries every guard the hole path has", () => {
  const src = readSource("src/app/actions/play.ts");
  const fn = src.slice(src.indexOf("export async function savePlayMatchResult"));

  it("requires a play session scoped to the match's round", () => {
    expect(fn).toMatch(/getPlaySession/);
    expect(fn).toMatch(/match\.stageId !== session\.stageId/);
  });

  it("requires membership, teams included", () => {
    expect(fn).toMatch(/teamMember\.findFirst/);
    expect(fn).toMatch(/You can only enter scores for your own match/);
  });

  it("refuses a margin no match can finish on — or none at all — before it is recorded", () => {
    // Through `marginRefusal`, the one rule every door asks; see the console's
    // guard above for why this no longer pins the expression.
    const convert = fn.indexOf("finalResultWrite({ match, winner, margin, total, nines })");
    expect(convert).toBeGreaterThan(-1);
    expect(fn.slice(0, convert)).toMatch(/marginRefusal\(winner, margin, total\)/);
    expect(fn.slice(0, convert)).toMatch(/if \(refusal\) return \{ ok: false, error: refusal \}/);
  });

  it("reconstructs holes so a phoned-in result equals a tapped one", () => {
    // For every MARGIN reader. The card is marked as a result (QS2), so a
    // reader that counts holes does not count it: a-phoned-in-result-has-no-holes.test.ts.
    expect(fn).toMatch(/finalResultWrite\(\{ match, winner, margin, total, nines \}\)/);
    expect(fn).toMatch(/const holes = written\.holes;/);
    expect(readSource("src/lib/services/final-result.ts")).toMatch(/const holes = marginToHoles\(winner, margin, total\)/);
  });
});

describe("a round code obeys the tournament's score-entry setting", () => {
  const play = stripComments(read("play.ts"));

  /**
   * Every action here that records a score, ENUMERATED FROM SOURCE.
   *
   * It was a hand list of the two match writers, and the day a third arrived —
   * `savePlayCard`, so a medal round with code access could be scored at all —
   * the count-based assertion below went red and the two rules above simply
   * did not cover it. A hand list is a guard that stops guarding the moment
   * somebody adds a door.
   *
   * "Records a score" is what these have in common: a match result written to
   * `Match`, a card written through `writeScorecard`, or a card SIGNED through
   * `certifyCard` — a signature is a statement about a result under Rule 3.3b,
   * so it belongs to the same set. Anything that starts doing any of them
   * fails this block the day it is written, which the signing door did.
   */
  // And a match's own cards (2026-10-19): a round kept on stroke cards takes
  // each ball's strokes from a code, written to the match's card rows.
  // And (2026-11-04) the end-of-round check: a confirmation or a dispute moves
  // a result's status, a statement about it like a signature.
  const writers = actions("play.ts").filter(
    (a) =>
      /prisma\.match\.update(Many)?\(|writeScorecard\(|certifyCard\(|flagCard\(|writeMatchSideCard\(|writeTeamCard\(|matchScorecard\.upsert\(|teamScorecard\.upsert\(|scorecard\.updateMany\(/.test(
        a.body,
      ),
  );

  it("finds the write actions it is about to assert on", () => {
    // Or the whole block passes vacuously — the failure mode this file has
    // caught twice.
    expect(writers.map((a) => a.name).sort()).toEqual([
      "certifyPlayCard",
      "confirmPlayMatch",
      "disputePlayCard",
      "disputePlayMatch",
      "savePlayCard",
      "savePlayMatchCard",
      "savePlayMatchHoles",
      "savePlayMatchResult",
    ]);
  });

  it("gates every write action on the one score-entry gate, as every other path does", () => {
    // Neither one asked. A tournament set to `scoreEntryBy: "staff"` that
    // hands out round codes purely for sign-in believed the committee held
    // the cards, while any code holder could write a full result — and since
    // a score edit resets approval, un-confirm a card the committee had
    // already signed off, leaving no sign on any screen that it happened.
    //
    // The gate since 2026-11-04 is `playerEntryRefusal` (domain/round-scoring.ts),
    // asked of the session's round by `entryRefusal`: the tournament's "staff"
    // setting, then a round the organizer keeps from paper cards.
    for (const { name, body } of writers) {
      expect(body, name).toMatch(/const refused = await entryRefusal\(session, settings(Of\(event\))?\);\s*if \(refused\) return \{ ok: false, error: refused/);
    }
    const helper = play.slice(play.indexOf("async function entryRefusal("));
    expect(helper.slice(0, helper.indexOf("\n}\n"))).toMatch(/return playerEntryRefusal\(settings, stage\)/);
  });

  it("asks as a player, because a code is never a staff credential", () => {
    // A play session carries no role: the holder typed a code that was read
    // out to the field. Passing anything staff-shaped here would pass every
    // check by definition — so this file asks the gate that HAS no role
    // (`playerEntryRefusal`), never the role-taking forms.
    expect(play).not.toMatch(/canEnterScores\(|entryRefusalFor\(/);
    // Counted against the writers rather than a number written here, so a
    // further door cannot be added without one.
    expect(play.match(/await entryRefusal\(session, settings(Of\(event\))?\)/g)?.length).toBeGreaterThanOrEqual(writers.length);
  });

  it("refuses by returning, not by throwing", () => {
    // These actions are called straight from the client component, which
    // renders res.error. A thrown error reaches the player as an unhandled
    // server-action failure with no wording of its own.
    //
    // `savePlayCard` calls a writer that DOES throw — the console's rules,
    // lifted unchanged — so it catches and reports. That is the same property
    // stated for a caller that delegates, which is why the assertion is about
    // what escapes rather than about the word appearing in the file.
    for (const { name, body } of writers) {
      const throws = body.match(/throw new Error/g)?.length ?? 0;
      const caught = /catch \(/.test(body);
      expect(throws === 0 || caught, `${name} lets a throw reach the player`).toBe(true);
    }
  });

  it("checks before it writes anything", () => {
    for (const fn of ["savePlayMatchHoles", "savePlayMatchResult"]) {
      const body = actions("play.ts").find((a) => a.name === fn)!.body;
      const gate = body.indexOf("await entryRefusal(");
      expect(gate, fn).toBeGreaterThan(-1);
      // `logAudit(` rather than `auditLog.create`: the write moved behind one
      // shared helper on 2026-09-12. The ORDER is what this guard is about —
      // nothing may be written before the permission check — and that is
      // unchanged by which function does the writing.
      for (const write of ["match.update", "logAudit("]) {
        expect(body.indexOf(write), `${fn} / ${write}`).toBeGreaterThan(gate);
      }
    }
  });

  it("still honours the entry window on the hole-by-hole path", () => {
    // `scoreEntryWindow: "after"` means the organizer does not want partial
    // cards on the leaderboard as a group plays. Only this path can produce
    // one — a phoned-in result is a finished round by definition.
    const holes = actions("play.ts").find((a) => a.name === "savePlayMatchHoles")!.body;
    expect(holes).toMatch(/canPlayerSavePartial\(settings\)/);
    expect(holes).toMatch(/Enter the full round, then submit it/);
  });

  it("leaves signing in ungated, so the code still gets a player to their round", () => {
    // The gate belongs on the write. Refusing the code itself would break
    // every staff-scored tournament that uses codes for sign-in, which is
    // precisely the tournament this whole guard exists to protect.
    for (const fn of ["claimPlayerSlot", "claimPlayerSlotForm", "leavePlay"]) {
      const body = actions("play.ts").find((a) => a.name === fn)!.body;
      expect(body, fn).not.toMatch(/canEnterScores\(|entryRefusal\(/);
    }
    // The first step is the one door for a typed code: neither its press nor the door asks the setting.
    for (const fn of ["openCode", "openCodeForm"]) {
      const body = actions("code-box.ts").find((a) => a.name === fn)!.body;
      expect(body, fn).not.toMatch(/canEnterScores\(|entryRefusal\(/);
    }
    expect(readSource("src", "lib", "services", "code-door.ts")).not.toMatch(/canEnterScores\(|entryRefusal\(/);
  });
});

describe("the tee sheet is the organizer's to save and announce", () => {
  const src = readSource("src/app/actions/tee-sheet.ts");

  it("both actions require staff and scope to the session's event", () => {
    expect(src).toMatch(/requireStaffSession/);
    expect(src.match(/where: \{ id: stageId, eventId: session\.eventId \}/g)?.length).toBeGreaterThanOrEqual(1);
  });

  it("stores only what the parser accepts, capped", () => {
    // Whatever arrived is arbitrary caller input, not the component's object.
    expect(src).toMatch(/parseTeeSheet\(JSON\.stringify/);
    expect(src).toMatch(/MAX_SHEET_BYTES/);
  });

  it("validates against the round's field before storing", () => {
    // The field is the one service's answer, and what is stored is what was judged: as sent, and again as players would be shown it.
    const save = src.slice(src.indexOf("export async function saveTeeSheet"), src.indexOf("export async function setTeeSheetPublished"));
    expect(save).toMatch(/const field = \(await sheetFieldFor\(session\.eventId, stageId\)\)\.ids;/);
    const stored = save.indexOf("await showSheet(");
    for (const judged of ['validateTeeSheet(clean, field, "draft")', 'validateTeeSheet(next, await whoIsAskedFor(session.eventId, stageId, clean, field, stage.teeSheetPublished ? null : before), "publish")']) {
      expect(save.indexOf(judged), judged).toBeGreaterThan(-1);
      expect(save.indexOf(judged), judged).toBeLessThan(stored);
    }
  });

  it("cannot publish a sheet that was never saved", () => {
    expect(src).toMatch(/Save a sheet before publishing/);
  });
});

describe("net imports are converted where the real handicap lives", () => {
  const src = read("tournament.ts");
  const fn = src.slice(src.indexOf("export async function importScores"));

  it("resolves the Playing Handicap server-side, not from the client", () => {
    // The authoritative number depends on the round's allowance, the player's
    // tees and the holes played — none of which the browser knows.
    /**
     * THROUGH `roundCourseHandicaps`, and the change from what this pinned
     * before is the whole point rather than a rename.
     *
     * It required `roundTeeId(tees, event?.defaultTeeId)` — and the comment above
     * it said "required to use the ROUND's tees rather than whichever set sorts
     * first", which is what that expression was FIXING and not what it does. It
     * is the TOURNAMENT's configured set: better than a position fallback, still
     * not the round's. So a net card imported for a round played at another venue
     * converted off the home club's slope and the gross was written down, and
     * this guard held the door open for it in the name of closing it.
     *
     * A guard is only worth its assertion if the assertion is the guarantee. The
     * resolver walks match → round → event and scopes each rung to the course
     * being played; `a-card-is-priced-by-its-own-round.test.ts` sweeps for
     * anybody who stops using it.
     */
    expect(fn).toMatch(/roundCourseHandicaps\(\{/);
    expect(fn).toMatch(/stage,\s*event,/);
    // This path writes STORED strokes, so it converts off the flight's tees
    // too — an error here is the one kind that cannot be recomputed away.
    expect(fn).toMatch(/flightTeeOf: importFlightTee/);
    // With the round's TYPE: a four-ball is 85% at stroke play and 90% in a match
    // (Appendix C), so the format alone cannot say what a round plays at. Since
    // 2026-10-14 the whole ROUND is handed to the one place a round is priced,
    // which takes the allowance with its type (`a-round-is-priced-one-way.test.ts`).
    expect(fn).toMatch(/playingHandicapInRound\(stage, importRound\.get\(id\), \{/);
  });

  it("adds the shots back per hole off the stroke index", () => {
    expect(fn).toMatch(/v \+ holeStrokesReceived\(netHcp\.get/);
  });

  it("refuses rather than spreading shots evenly with no stroke index", () => {
    expect(fn).toMatch(/no stroke index, so net scores can't be converted/);
  });
});

describe("a card is written to the round and the player it names, not to an id", () => {
  const src = read("tournament.ts");

  it("saveScorecard proves both halves of its composite key", () => {
    // The upsert is keyed on (stageId, playerId). Neither id was checked
    // against the caller's tournament: assertOwnCard returns immediately for
    // staff and, for a player, only vouches for the playerId — so a staff
    // member of any event could post another club's stage and player and
    // overwrite that tournament's card outright. The `eventId` in the upsert's
    // `create` branch reads like scoping and is not; it decorates a new row
    // and constrains nothing about which row the upsert lands on.
    /**
     * Bounded by the next top-level export and stripped of comments, rather
     * than by a fixed character window.
     *
     * The window was 900 characters and broke the day the signature grew a
     * documented parameter — reporting three guards as missing when all three
     * were there, a few lines further down than they used to be. That is the
     * same failure audit-idor.test.ts records against itself: a guard that
     * flags correct code is the one somebody deletes.
     */
    const start = src.indexOf("export async function saveScorecard");
    const after = src.indexOf("\nexport ", start + 1);
    const fn = stripComments(src.slice(start, after === -1 ? undefined : after));
    expect(fn).toMatch(/assertEventStage\(eventId, stageId\)/);
    expect(fn).toMatch(/assertEventPlayer\(eventId, playerId\)/);
    expect(fn).toMatch(/assertMayKeepCard\(session, eventId, stageId, playerId\)/);
  });

  it("both assertions narrow by eventId and refuse rather than fall through", () => {
    const stage = src.slice(src.indexOf("async function assertEventStage"));
    expect(stage.slice(0, 400)).toMatch(/stage\.findFirst\(\{ where: \{ id: stageId, eventId \}/);
    expect(stage.slice(0, 400)).toMatch(/throw new Error/);
    const player = src.slice(src.indexOf("async function assertEventPlayer"));
    expect(player.slice(0, 400)).toMatch(/player\.findFirst\(\{ where: \{ id: playerId, eventId \}/);
    // Refused on purpose, in a sentence a production build keeps (19 Dec 2026).
    expect(player.slice(0, 400)).toMatch(/throw new ScoreRefused/);
  });
});

describe("an accepted result is only undone by someone entitled to undo it", () => {
  // Bodies bounded by the next export and stripped of comments, so a fixed
  // character window can't cut a long action in half and an assertion can
  // never be satisfied by prose describing the check.
  const bodies = actions("tournament.ts");
  const fn = (name: string) => bodies.find((a) => a.name === name)?.body ?? "";

  it("finds the actions it is about to assert on", () => {
    for (const name of ["saveScorecard", "disputeScorecard", "certifyScorecard", "clearMatch", "reopenScorecard"]) {
      expect(fn(name).length, `${name} not found — this whole block would pass vacuously`).toBeGreaterThan(200);
    }
  });

  it("every path that changes a stored card asks what state it is in", () => {
    // S2/S3 of the 2026-08-12 audit. certifyScorecard refused an approved card
    // from the day it was written; the two actions that change what the card
    // SAYS did not ask at all, so the same row was writable through a
    // neighbouring door. One shared predicate now, rather than three copies of
    // a condition that were never going to stay in step.
    /**
     * The three functions in `services/scorecard-write.ts` the doors
     * go through: the one that changes what a card SAYS, the one that
     * SIGNS it and the one that FLAGS it (`flagCard`, 26 Dec 2026). `certifyScorecard` delegated the day a fourth door needed the
     * same rule — the Round Code surface — and this went red on the move,
     * which is what it is for.
     */
    for (const name of ["writeScorecard", "certifyCard", "flagCard"]) {
      const body = cardService(name).body;
      expect(body, name).toMatch(/isCardLocked\(/);
      expect(body, name).toMatch(/LOCKED_CARD_REFUSAL/);
    }
    // And both flag doors go through the last, which writes only over the status it read: an approval landing in between was flagged over.
    // And only over the certificate it read, for it marks that one (`underAFlag`), and a file may put its own there in between.
    expect(cardService("flagCard").body).toMatch(/where: \{ id: now\.id, status: now\.status, certifiedBy: now\.certifiedBy \}/);
    for (const flags of [fn("disputeScorecard"), actions("play.ts").find((x) => x.name === "disputePlayCard")?.body ?? ""]) {
      expect(flags).toMatch(/await flagCard\(/);
      expect(flags, "a second write of the flag").not.toMatch(/\bscorecard\.update/);
    }
  });

  it("saveScorecard writes through that one writer rather than its own upsert", () => {
    /**
     * THE ASSERTION THAT MAKES THE ONE ABOVE MEAN ANYTHING.
     *
     * Checking the writer proves nothing if an action can still reach past it
     * to the table. A second `scorecard.upsert` in this file is a second set
     * of rules about locking, conflicts and certification — which is the exact
     * shape S2/S3 were.
     */
    const save = fn("saveScorecard");
    expect(save).toMatch(/writeScorecard\(/);
    expect(save, "no second door to the table").not.toMatch(/\bscorecard\.upsert\(/);
  });

  it("reads the card's state before it writes, not after", () => {
    // A check that runs after the write is a comment. The write is `swapCard`'s, for every caller (24 Dec 2026).
    const writer = cardWriter().body;
    expect(writer.indexOf("isCardLocked")).toBeGreaterThan(-1);
    expect(writer.indexOf("isCardLocked")).toBeLessThan(writer.indexOf("await swapCard("));
  });

  it("leaves exactly one way out of approved, and it is organizer-only", () => {
    // reopenScorecard is the documented route back. If it ever stops requiring
    // an organizer, the refusals above become a formality.
    expect(fn("reopenScorecard")).toMatch(/requireAdminEvent\(\)/);
  });

  it("clearMatch reads the EFFECTIVE status, not the stored column", () => {
    // S4, and the part a column check would have missed: under player approval
    // a result auto-confirms after 24 hours while scoreStatus still reads
    // "pending". A guard on the raw column would have been true and useless
    // for every auto-confirmed match in the field.
    const clear = fn("clearMatch");
    expect(clear).toMatch(/effectiveScoreStatus\(match, allowsAutoConfirm\(settings\)\)/);
    expect(clear).toMatch(/auto-confirmed/);
    expect(clear).toMatch(/reopen/i);
    // And the refusal comes before the blanking it prevents.
    expect(clear.indexOf("effectiveScoreStatus")).toBeLessThan(clear.indexOf("match.updateMany"));
  });

  it("records the two erasures that left no trace", () => {
    // Both were flagged "unaudited" in the audit for the same reason: every
    // match-play counterpart has written a row since it existed, and the
    // scorecard family wrote none. A result that vanishes with nothing naming
    // who removed it is one a committee cannot defend.
    // `matchId` moved into an options object when the six audit writers became
    // one on 2026-09-12, and a row about a whole round no longer passes an
    // explicit `null` for it. The assertion is still that these two NAME
    // themselves in the log, which is the part a committee needs.
    expect(fn("clearMatch")).toMatch(/logAudit\(eventId, "match\.clear"/);
    // The flag's line is in the one function both of its doors go through (26 Dec 2026), by name; neither door says it a second time.
    expect(cardService("flagCard").body).toMatch(/logAudit\(eventId, "card\.dispute"[^\n]*actor: nameForTheRecord\(/);
    for (const door of [fn("disputeScorecard"), actions("play.ts").find((x) => x.name === "disputePlayCard")?.body ?? ""]) {
      expect(door).toMatch(/await flagCard\(/);
      expect(door, "a second line for one flag").not.toMatch(/logAudit\(/);
    }
  });
});

describe("naming a venue can only reach this club's own courses", () => {
  const src = readSource("src/app/actions/courses.ts");
  // This action's own body, to the next one: read to the end of the file, a later action's write would count as its own.
  const from = src.indexOf("export async function nameMatchVenue");
  const ends = src.indexOf("export async function", from + 1);
  const fn = src.slice(from, ends === -1 ? undefined : ends);

  it("checks the course id it was handed against the organization", () => {
    // Whoever may enter a score may call this, and the courseId arrives inside
    // an object — so it never appeared in the parameter list the structural
    // IDOR sweep reads, and went unchecked. Unscoped it did three things at
    // once with a stranger's course: scored the match against that club's par
    // and stroke index, added the course to this tournament's venues, and
    // created a Tee row on a course this organization does not own.
    expect(fn).toMatch(/course\.findFirst\(\{[\s\S]{0,200}organizationId: event\.organizationId/);
    expect(fn).toMatch(/isn't in this club's library/);
  });

  it("runs that check before the tee and venue writes it protects", () => {
    const check = fn.indexOf("organizationId: event.organizationId");
    expect(check).toBeGreaterThan(-1);
    // `putMatchAt(` is the write of the match since 13 Dec 2026: every door that names a venue goes through it, so the
    // result is worked again there. The match is still written after the check, and this action writes it no other way.
    // `matchPlayedAt(` is the one door since 19 Dec 2026: it makes the course one of the tournament's (`addVenue`) and then
    // either writes it down beside a result or moves the match through `putMatchAt`. Nothing is written before it.
    for (const write of ["tee.create", "matchPlayedAt("]) {
      expect(fn.indexOf(write), write).toBeGreaterThan(check);
    }
    expect(fn).not.toMatch(/\bmatch\.(update|upsert|create)/);
  });

  it("still lets a genuinely new course be created for the match", () => {
    // The scope check must not turn "we played somewhere new" into an error —
    // that path passes no courseId at all and is the reason this action exists.
    expect(fn).toMatch(/if \(!courseId\) \{/);
    // It creates through the one door now (`services/course-library.ts`)
    // rather than writing the row itself. The ORIGIN is the half worth
    // pinning: a casual round naming its own venue is the free thing anybody
    // can do, and it is the reason the door takes an origin at all — so when a
    // plan limit lands on the library, this path is the one that must never be
    // refused for a club's allowance being full.
    expect(fn).toMatch(/addCourseToLibrary\(/);
    expect(fn).toMatch(/origin: "entered-at-scoring"/);
  });
});

describe("open (self-service) registration defends its own endpoint", () => {
  const src = stripComments(read("register.ts"));
  const body = actions("register.ts").find((a) => a.name === "registerForEvent")!.body;
  // Where an entry is placed and written: reached from `registerForEvent` for a
  // signed-in entrant and from `confirmEntryCode` once the address is proved.
  const place = src.slice(src.indexOf("async function placeEntry("));

  it("rate limits on BOTH the token and the email, before any lookup", () => {
    // The token cap slows a script hammering one link; the email cap stops one
    // person submitting over and over. Either alone leaves a hole — and both
    // must run before the database is touched, so a refusal costs no query and
    // reveals nothing about whether the event exists.
    // The link's budget is the one rule's (`entryLinkBudget`, 2026-11-10),
    // asked of the link by token — the limiter asks it only past the floor.
    expect(body).toMatch(
      /checkRateLimit\("register-token", cleanToken, \(\) => entryLinkBudgetFor\(cleanToken\)\)/,
    );
    // Per person PER TOURNAMENT (2026-10-10) — see `entryLimitKey`.
    expect(body).toMatch(/checkRateLimit\("register-email", entryLimitKey\(person\.email, cleanToken\)\)/);
    // The event lookup comes after both checks.
    const tokenAt = body.indexOf('checkRateLimit("register-token"');
    const emailAt = body.indexOf('checkRateLimit("register-email"');
    const lookupAt = body.indexOf("event.findFirst");
    expect(tokenAt).toBeGreaterThan(-1);
    expect(emailAt).toBeGreaterThan(tokenAt);
    expect(lookupAt).toBeGreaterThan(emailAt);
  });

  it("re-checks capacity, the deadline and the open switch on the server", () => {
    // The browser's "spots left" is a hint, never the authority: capacity and
    // placement are decided here from a fresh confirmed count via the pure rule.
    expect(place).toMatch(/registrationOpen/);
    expect(place).toMatch(/player\.count\(\{\s*where: \{ eventId: event\.id, status: "confirmed" \}/);
    expect(place).toMatch(/decideIntake\(/);
  });

  it("gives the same neutral refusal for a bogus token and a closed link", () => {
    // No existence oracle — the action-side of the /live rule. Every "not live"
    // path returns the one NOT_OPEN message rather than saying which it was.
    expect(src).toMatch(/const NOT_OPEN =/);
    expect(src).toMatch(/!event \|\| !event\.registrationOpen/);
  });

  it("writes through the roster and grants sign-in, like the organizer add", () => {
    expect(place).toMatch(/upsertMember\(/);
    expect(place).toMatch(/syncPlayerAccount\(/);
  });

  it("de-duplicates by email so one person can't become two entries", () => {
    expect(place).toMatch(/already: true/);
  });

  it("never lets a failed confirmation email undo a real entry", () => {
    // The email is best-effort and comes last, after the row is written.
    const sendAt = place.indexOf("sendRegistrationEmail");
    const createAt = place.indexOf("player.create");
    expect(createAt).toBeGreaterThan(-1);
    expect(sendAt).toBeGreaterThan(createAt);
  });
});

describe("the preview toggle can only ever reduce", () => {
  /**
   * S8 of the 2026-08-12 audit, closed at the argument rather than the symptom.
   *
   * `setPreviewAction` is exempt from the "every action is guarded" sweep
   * because it writes one cookie about its own caller. That exemption used to
   * be justified by "no write guard reads viewRole" — and four now do
   * (skins.ts, card-photo.ts, draft-message.ts, setup-suggest.ts). Reading
   * viewRole is not itself wrong: those guards become MORE restrictive while
   * an organizer previews, which is what preview is for.
   *
   * What matters is that viewRole can never be more privileged than role. That
   * is the whole safety argument, so it is asserted here instead of asserted
   * in a comment nobody re-checks.
   */
  const src = readSource("src", "lib", "auth.ts");

  it("only ever accepts a LOWER role than admin", () => {
    // The whitelist is the mechanism: anything not assistant/player clears the
    // cookie, and neither of those outranks admin.
    const fn = src.slice(src.indexOf("export async function setPreviewRole"));
    expect(fn.slice(0, 600)).toMatch(/previewRole === "assistant" \|\| previewRole === "player"/);
    expect(fn.slice(0, 600), "anything else must clear it, not store it").toMatch(/jar\.delete\(PREVIEW_COOKIE\)/);
    expect(fn.slice(0, 600)).not.toMatch(/"admin"/);
  });

  it("is only honoured for an admin in the first place", () => {
    // A player who forges the cookie gets nothing: the session applies it only
    // when the REAL role is admin, so viewRole <= role holds by construction.
    const session = src.slice(src.indexOf("export async function getSession"));
    expect(session).toMatch(/role === "admin" && \(preview === "assistant" \|\| preview === "player"\)/);
  });

  it("leaves the real role untouched, so no guard can be widened by it", () => {
    // Both are on the session; the actions that read viewRole can only ever
    // read something at or below role.
    expect(src).toMatch(/const role: Role = access\?\.role \?\? current\.role/);
    expect(src).toMatch(/viewRole: Role =/);
  });
});

describe("a rate limit is keyed on somebody", () => {
  /**
   * A per-person budget keyed on a field that is routinely EMPTY is a global
   * budget wearing a per-person label, and it fails invisibly.
   *
   * `session.accountId` is the per-event Account row's id, and `effectiveAccess`
   * returns `""` for it whenever the role came from OrganizationMember instead —
   * the path `accessibleEvents` exists to support, and the one a club admin
   * reaching a colleague's event takes. Four AI-spend call sites keyed on it, so
   * `sha256("")` named one bucket that every such admin at every club shared:
   * forty card readings an hour between all of them, spent by strangers, with a
   * refusal on the first scan and nothing the person could do about it. The
   * comment beside one of them read "a shared budget would let one busy
   * organizer lock out a club", which is what it had built.
   *
   * Two guards, because either alone leaves the door open. The sweep below bans
   * the empty field from every call site including ones written later; the
   * limiter itself refuses a blank identifier rather than hashing it, so a field
   * that becomes empty in future fails loudly on the first call instead of
   * quietly merging budgets.
   */
  const files = readdirSync(ACTIONS_DIR).filter((f) => f.endsWith(".ts"));

  /** Every `checkRateLimit(<kind>, <identifier>)` in the actions, by file. */
  const callSites = files.flatMap((file) =>
    [...stripComments(read(file)).matchAll(/checkRateLimit\(\s*("[^"]+")\s*,\s*([^)]+?)\s*\)/g)].map(
      (m) => ({ file, kind: m[1], identifier: m[2] }),
    ),
  );

  it("finds the call sites at all, so an empty sweep cannot pass", () => {
    // The sweep below is vacuously true if the regex stops matching. It has to
    // fail when the code changes shape, not shrug.
    expect(callSites.length).toBeGreaterThanOrEqual(8);
  });

  it("never keys a budget on the id that is empty for org-derived access", () => {
    for (const { file, kind, identifier } of callSites) {
      expect(
        identifier,
        `${file} keys the ${kind} budget on ${identifier}, which is "" for anyone whose role comes from their organization`,
      ).not.toMatch(/accountId/);
    }
  });

  it("hands the AI spend budget the person, on every screen that spends it", () => {
    // One budget per person across their events, not per Account row: the bill
    // is the club's however many tournaments it is spread over. All four of
    // these share the "card-photo" kind deliberately.
    const spenders = callSites.filter((c) => c.kind === '"card-photo"');
    expect(spenders.length).toBeGreaterThanOrEqual(4);
    expect(new Set(spenders.map((c) => c.file)).size).toBeGreaterThanOrEqual(3);
    for (const { file, identifier } of spenders) {
      expect(identifier, `${file} spends the AI budget against ${identifier}`).toMatch(
        /^(who|session\.userId)$/,
      );
    }
    // `who` is only as good as what fills it. Both helpers are called
    // requireStaff and both live in files that spend money.
    for (const file of ["card-photo.ts", "setup-suggest.ts"]) {
      expect(stripComments(read(file)), `${file}'s requireStaff must return the person`).toMatch(
        /who: session\.userId/,
      );
    }
  });

  it("puts the person on the session on BOTH paths out of getSession", () => {
    // The early return, for somebody with no events yet, is the one that gets
    // forgotten — and it is exactly the branch that used to hand back an empty
    // accountId. Two assignments, not one.
    const src = stripComments(readFileSync(join(process.cwd(), "src", "lib", "auth.ts"), "utf8"));
    expect(src).toMatch(/export interface Session \{[\s\S]*?userId: string/);
    expect([...src.matchAll(/userId: user\.id/g)].length).toBe(2);
  });

  it("refuses an unidentified attempt instead of counting it under one key", () => {
    // The sink. Checked before the hash, because hashing "" is what silently
    // built the shared bucket. Behaviour is asserted in rate-limit.audit.test.ts.
    //
    // Comments stripped FIRST. Written without that, this passed against a
    // checkRateLimit whose guard had been deleted but whose comment still said
    // "see unidentifiedDecision()" — the assertion was reading the prose that
    // describes the guard rather than the guard.
    const store = stripComments(
      readFileSync(join(process.cwd(), "src", "lib", "rate-limit.ts"), "utf8"),
    );
    const check = store.slice(store.indexOf("export async function checkRateLimit"));
    const refusal = check.indexOf("unidentifiedDecision()");
    const hash = check.indexOf("keyFor(");
    expect(refusal, "checkRateLimit must refuse a blank identifier").toBeGreaterThan(-1);
    expect(refusal, "and must do it before deriving a key from it").toBeLessThan(hash);
  });
});

describe("nothing builds a CSV by hand", () => {
  /**
   * D9 of the 2026-08-12 audit. The reports export escaped inline, in a client
   * component, with `/[",\n]/` — no `\r`, and nothing at all about formula
   * injection. A player name of `=HYPERLINK(...)`, which the unauthenticated
   * public registration form accepts, ran when the club opened the file.
   *
   * The fix is only durable if the next export reuses it, and the reason this
   * one did not is that the rule was never anywhere reusable. So the guard is
   * on the shape: a file is made by `csvDocument` (cells through `csvCell`/`toCsv`, and the byte-order mark) in
   * `domain/csv-export.ts`, which is tested, and not through a join written on
   * the spot.
   */
  const SRC = join(process.cwd(), "src");

  function walk(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = join(dir, e.name);
      if (e.isDirectory()) return e.name === "__tests__" ? [] : walk(p);
      return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
    });
  }

  it("uses the shared escaper everywhere a CSV is written", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      if (file.endsWith(join("domain", "csv-export.ts"))) continue;
      const src = stripComments(readFileSync(file, "utf8"));
      // A CSV is being emitted here if it declares the MIME type or names a
      // .csv download.
      if (!/text\/csv|\.csv["'`]/.test(src)) continue;
      // Reading one is fine — score-import and the roster upload both parse.
      // Writing one without the escaper is not.
      const writes = /new Blob\(|download\s*=|Content-Disposition/.test(src);
      if (writes && !/csvDocument/.test(src)) offenders.push(file.slice(SRC.length + 1));
    }
    expect(offenders, "escape via domain/csv-export.ts, not inline").toEqual([]);
  });

  it("still has the escaper the guard points at", () => {
    // So the sweep above cannot pass by the file having been renamed away.
    const src = readSource("src", "lib", "domain", "csv-export.ts");
    expect(src).toMatch(/export function csvCell/);
    expect(src).toMatch(/export function toCsv/);
    expect(src).toMatch(/export function csvDocument/);
  });
});

describe("every screen that shows results makes the same branch", () => {
  /**
   * D8 of the 2026-08-12 audit. The leaderboard had four branches ahead of its
   * `standingRows` call — manual, team, skins/nassau/modified Stableford —
   * Reports had none of them, and `/live` had one. So a team round exported
   * from Reports as the whole field at gross 0 through 0, and a *manual* round
   * printed a branded "Final standings snapshot" with an Advancing column for
   * a format the leaderboard explicitly refuses to score.
   *
   * The branch is now one function, `boardKind`. This guard is on the thing
   * that actually went wrong: three screens each deciding for themselves. Any
   * screen calling `standingRows` has to have asked.
   */
  const SCREENS = [
    join("app", "(app)", "leaderboard", "default-board.tsx"),
    join("app", "(app)", "reports", "page.tsx"),
    // The public board CACHES its read, so the branch travels with the
    // computation into the service rather than staying on the page — both
    // `standingRows` and `boardKind` moved together, which is the property
    // this guard is actually about. The page is pinned separately below to
    // stop it deciding for itself again.
    join("lib", "services", "live-board.ts"),
  ];

  for (const screen of SCREENS) {
    it(`${screen} branches on boardKindForRound`, () => {
      const src = stripComments(readFileSync(join(process.cwd(), "src", screen), "utf8"));
      /**
       * `boardKindForRound`, NOT `boardKind`. Asking the format alone is now
       * the defect rather than the fix: `boardKind` reaches `needsTeams`
       * before anything can tell it the round is head-to-head, so a four-ball
       * ROUND ROBIN landed on the team stroke board and the side that won
       * 10&8 was placed second, behind the side with the lower stroke total.
       *
       * The guarantee this guard has always been about is unchanged — a screen
       * that ranks the field must have asked which board applies. What changed
       * is that the question now includes the stage type.
       *
       * And since 13 Dec 2026 a screen asks `boardKindOf(state)`, which asks
       * `boardKindForRound` of the round on the board and then the unit of the
       * TABLE: a medal week on the board of a Modified Stableford season drew
       * the season as strokes.
       */
      expect(src, "must not call standingRows without deciding which board applies").toMatch(
        /boardKindForRound\(|boardKindOf\(/,
      );
      // Every kind that is not the ordinary board has to be handled, or the
      // fallthrough silently ranks a format on the wrong reading again.
      for (const kind of ["manual", "team", "skins", "nassau", "modified-stableford"]) {
        expect(src, `${screen} ignores the "${kind}" board`).toContain(`"${kind}"`);
      }
    });
  }

  it("boardKindOf, which those screens ask, asks boardKindForRound with the stage type", () => {
    const src = readSource("src/lib/services/tournament.ts");
    const at = src.indexOf("export function boardKindOf(");
    expect(at).toBeGreaterThan(-1);
    expect(src.slice(at, at + 400)).toContain("boardKindForRound(state.boardStage?.format, state.boardStage?.type)");
  });

  it("the public board delegates rather than deciding for itself", () => {
    // D8 was three screens each choosing their own reading. The live page now
    // has no reading of its own at all: it checks the share token and asks
    // `liveBoard` for everything else. Re-adding `standingRows` here would
    // recreate a fourth opinion, which is the shape that caused the audit.
    // Since 2026-11-05 the board is drawn once (`PublicBoard`) for both its doors, `/live` and
    // `/play/board`, so the reading lives there and neither page may grow one.
    const read = (...p: string[]) => stripComments(readFileSync(join(process.cwd(), ...p), "utf8"));
    const board = read("src", "components", "PublicBoard.tsx");
    for (const [name, src] of [
      ["the board", board],
      ["the live page", read("src", "app", "live", "[token]", "page.tsx")],
      ["the play board page", read("src", "app", "play", "board", "page.tsx")],
    ] as const) {
      expect(src, `${name} must not rank the field itself`).not.toMatch(/standingRows\(/);
    }
    expect(board, "it should be asking the cached reader instead").toMatch(/liveBoard\(/);
  });

  it("no other screen ranks the field without asking", () => {
    const APP = join(process.cwd(), "src", "app");
    const offenders: string[] = [];
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = join(dir, e.name);
        return e.isDirectory() ? walk(p) : /\.tsx?$/.test(e.name) ? [p] : [];
      });

    for (const file of walk(APP)) {
      const src = stripComments(readFileSync(file, "utf8"));
      if (!/\bstandingRows\(/.test(src)) continue;
      // `boardKindForRound` is the one a screen should be asking — it takes
      // the stage type as well — but either counts as having ASKED, which is
      // what this sweep is about. The named screens above are held to the
      // round-aware form specifically.
      if (!/boardKindForRound\(|boardKindOf\(|boardKind\(|usesStandardBoard\(/.test(src)) {
        offenders.push(file.slice(APP.length + 1));
      }
    }
    expect(offenders, "call boardKindForRound before ranking — see lib/stage-types.ts").toEqual([]);
  });
});

describe("which model each AI call uses", () => {
  /**
   * Not a correctness rule — a cost one, and the only reason it is a test is
   * that nothing else would notice it changing.
   *
   * Card reading is by far the highest-volume model call in the product: one
   * per scorecard rather than one per round or per tournament, so at any real
   * scale it dominates the AI bill. It is also the narrowest task — reading a
   * grid of two-digit numbers off a photograph is extraction, not judgement —
   * and the action never saves what it reads, so a misread costs a correction
   * rather than a wrong result. Haiku is the right model and is a third of
   * Sonnet's price per token on both sides.
   *
   * The prose calls stay on Sonnet deliberately: they are low-volume and their
   * output is read by a person as writing.
   *
   * Since 2026-11-03 a caller names a JOB and `src/lib/ai-config.ts` names the
   * model for it, so the account and the models are configuration. This pins
   * both halves: which job each file asks for, and which model family each job
   * is on.
   */
  const JOB_FOR: Record<string, AiJob> = {
    "card-photo.ts": "cardReading",
    "commentary.ts": "commentary",
    "draft-message.ts": "messageDraft",
    "setup-suggest.ts": "setupSuggest",
  };

  it("reads cards on Haiku and writes on Sonnet", () => {
    expect(JOBS.cardReading.model).toMatch(/^claude-haiku-/);
    for (const job of ["commentary", "messageDraft", "setupSuggest"] as const) {
      expect(JOBS[job].model, job).toMatch(/^claude-sonnet-/);
    }
  });

  for (const [file, expected] of Object.entries(JOB_FOR)) {
    it(`${file} asks for ${expected}`, () => {
      const src = stripComments(read(file));
      const found = [...src.matchAll(/job:\s*"([^"]+)"/g)].map((m) => m[1]);
      // Distinct models, not calls. A file may hold more than one call —
      // card-photo.ts reads a single card and a whole group — and what
      // matters is that every one of them is on the model decided above.
      // Asserting the call COUNT would make adding a second reading look
      // like a cost regression when it is the opposite: one call for a
      // fourball in place of four.
      expect(found.length, `${file} should call a model at all`).toBeGreaterThan(0);
      expect([...new Set(found)], `${file} uses one job throughout`).toEqual([expected]);
    });
  }

  it("has no AI call this guard has not been told about", () => {
    // So a new model call cannot be added without a deliberate decision about
    // which model it should use and what that costs per invocation. Every
    // call goes through askClaude now, so that is what is looked for.
    const unlisted = readdirSync(ACTIONS_DIR)
      .filter((f) => f.endsWith(".ts") && !JOB_FOR[f])
      .filter((f) => /askClaude\(|api\.anthropic\.com/.test(stripComments(read(f))));
    expect(unlisted, "add it to JOB_FOR with a note on why that model").toEqual([]);
  });
});

describe("a round freezes the handicaps it is scored against", () => {
  /**
   * CLAUDE.md rule 5: a guard you must remember to call is a guard that will be
   * forgotten. `freezeRoundHandicaps` is exactly that shape — every door that
   * stores a returned card has to call it, and a door that forgets loses
   * nothing visible on the day. It silently leaves that round's handicaps live,
   * so a roster edit weeks later re-scores a finished round: the defect the
   * whole feature exists to prevent, reappearing through one missed path.
   *
   * So the doors are enumerated from the SOURCE rather than by hand. A fifth
   * way to store a card fails this test the day it is written.
   */
  const bodies = [...actions("tournament.ts"), cardWriter(), sideCardWriter(), teamCardWriter()];
  /**
   * A card is stored by an upsert, or (D19-IMPORT-ONLY, 22 Dec 2026) by a compare-and-swap whose first card is an insert the
   * unique key skips a second of: `createMany({ … skipDuplicates: true })`. A blank card made for a field (a cut) is a plain
   * `createMany` with no skip, and is not a store of a score. `putSideCard` holds the write of a match's side card, for
   * `writeMatchSideCard` and the results file (23 Dec 2026), and `swapCard` that of a stroke card, for `writeScorecard`.
   */
  const STORE = /(scorecard|matchScorecard|teamScorecard)\.upsert\(|\bputSideCard\(|\bawait swapCard\(|(scorecard|teamScorecard)\.createMany\(\{[^;]*?skipDuplicates: true/i;
  const stores = bodies.filter((a) => STORE.test(a.body));

  it("finds the actions that store cards", () => {
    /**
     * `writeScorecard` is in this list because `saveScorecard`'s body moved
     * there — see `cardWriter`. Enumerated from source either way, so a fifth
     * way to store a card still fails this test the day it is written, and a
     * door that leaves the actions file does not escape it.
     */
    expect(stores.map((a) => a.name).sort()).toEqual([
      "importScores",
      // A team round's file (2026-10-10).
      "importTeamScores",
      "writeMatchSideCard",
      "writeScorecard",
      // The console, the signed-in player and the round code all save a side's card through it (12 Dec 2026).
      "writeTeamCard",
    ]);
  });

  for (const a of stores) {
    it(`${a.name} freezes the round after storing the card`, () => {
      expect(a.body, `${a.name} stores a card without freezing its round`).toMatch(/freezeRoundHandicaps\(/);
      // After the write, not before. Freezing first would freeze a round on a
      // card that then failed to store — and a card refused for being invalid
      // would still have stopped an organizer fixing a handicap.
      expect(a.body.search(STORE)).toBeGreaterThanOrEqual(0);
      expect(a.body.search(STORE)).toBeLessThan(a.body.indexOf("freezeRoundHandicaps("));
    });

    it(`${a.name} only freezes on a card that carries a score`, () => {
      // An empty card row is a field, not a round that has been played: a cut
      // writes one for every survivor. Freezing on the row would tell an
      // organizer that cards are in a fortnight before anyone tees off.
      expect(a.body, `${a.name} freezes without asking whether a score arrived`).toMatch(
        /isReturnedCard\(|if \(returned\)/,
      );
    });
  }
});

/**
 * A match always belongs to a real group.
 *
 * `Match.groupId` is NOT NULL and carries a foreign key to `Group`, and every
 * Group id is a cuid — so `groupId: ""` is not a placeholder, it is a row
 * Postgres will always reject. `createSingleMatch` and `createThirdPlaceMatch`
 * both wrote it, which made the Single Match Stage and the play-off for third
 * one hundred percent non-functional against any real database: an organizer
 * could add the round, configure it, press the button, and get nothing. The
 * suite was green throughout, because no test had ever invoked either action
 * and the components that call them are rendered with the actions mocked away.
 *
 * Read from the source rather than exercised, because that is what makes it
 * cover the NEXT `match.create` as well as these two.
 */
describe("no match is created without a group", () => {
  const sourceFiles = () => {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === "__tests__" || e.name === "node_modules") continue;
          walk(p);
        } else if (/\.tsx?$/.test(e.name)) {
          out.push(p);
        }
      }
    };
    walk(join(process.cwd(), "src"));
    return out;
  };

  /**
   * Two records that are no match and reach no row: a FIRST PLACE, whose `groupId` is "" for the tournament's own
   * (`FirstPlace` in domain/first-place.ts, which says so). Each is allowed once, in its one file, word for word: a match
   * written there with an empty group, or a second of either, is still an offender.
   */
  const A_FIRST_PLACE: Record<string, string> = {
    "src/lib/domain/first-place.ts": `[{ ...f, groupId: "" }]`,
    "src/lib/services/tournament.ts": `{ groupId: "", label: "", completed }`,
  };
  const writesAnEmptyGroup = (path: string, code: string) => /groupId:\s*(""|'')/.test(code.replace(A_FIRST_PLACE[path] ?? "no such record", ""));

  it("never writes an empty string into groupId", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const read = (f: string) => ({ path: relative(process.cwd(), f).split(sep).join("/"), code: stripComments(readFileSync(f, "utf8")) });
    const files = sourceFiles().map(read);
    expect(files.filter((f) => writesAnEmptyGroup(f.path, f.code)).map((f) => f.path)).toEqual([]);
    for (const [path, record] of Object.entries(A_FIRST_PLACE)) expect(files.find((f) => f.path === path)?.code, `${path} is allowed a record it no longer makes`).toContain(record);
  });

  it("CONTROL: a match with an empty group is seen in any file, the two with a first place in them included", () => {
    const match = `await tx.match.create({ data: { eventId, groupId: "", round: 1 } });`;
    for (const [path, record] of Object.entries(A_FIRST_PLACE)) {
      expect(writesAnEmptyGroup(path, record)).toBe(false);
      expect(writesAnEmptyGroup(path, `${record};${match}`)).toBe(true);
      expect(writesAnEmptyGroup(path, `${record};${record}`)).toBe(true);
    }
    expect(writesAnEmptyGroup("src/app/actions/tournament.ts", match)).toBe(true);
    expect(writesAnEmptyGroup("src/app/actions/tournament.ts", Object.values(A_FIRST_PLACE)[0])).toBe(true);
  });

  it("both one-off match creators go through the shared group helper", () => {
    // Two call sites independently forgetting the same required field is the
    // reason this is a helper rather than two more inline group lookups.
    const all = actions("tournament.ts");
    for (const name of ["createSingleMatch", "createThirdPlaceMatch"]) {
      const body = all.find((a) => a.name === name)?.body;
      expect(body, `${name} not found`).toBeTruthy();
      expect(body).toMatch(/matchCarrierGroup\(/);
      expect(body).toMatch(/groupId,/);
    }
  });

  it("sizes the empty card to the round, not to eighteen", () => {
    // The entry screen falls back to `holes.length || 18`, so a zero-length
    // card silently offers eighteen holes on a nine-hole round.
    const all = actions("tournament.ts");
    for (const name of ["createSingleMatch", "createThirdPlaceMatch"]) {
      const body = all.find((a) => a.name === name)!.body;
      expect(body).toMatch(/holesPlayed\(stage\.holes\)/);
      expect(body).not.toMatch(/holes: "\[\]"/);
    }
  });
});

/**
 * A conflict never reaches the code that deletes the device copy.
 *
 * The queue had two outcomes where the world has three. `send` could resolve
 * (taken) or throw (retry), so a conflict — the server answered and refused —
 * resolved, and everything after the await ran: `localStorage.removeItem`,
 * `setQueued(false)`, status "Saved". The scorer's holes then existed only in
 * React state, nothing would ever retry them, and the screen said it was safe
 * to walk away. Locking the phone lost them.
 *
 * `SendOutcome` makes the third case representable and the compiler makes it
 * unavoidable — a `send` that falls off the end no longer type-checks. What a
 * type cannot enforce is the ORDER: that the held branch returns BEFORE the
 * clear. Asserted here, because there is no hook-testing harness in this repo
 * and this is the line whose reordering costs a round.
 */
describe("the pending-card queue never clears a card it did not send", () => {
  const hook = () =>
    stripComments(
      readFileSync(join(process.cwd(), "src", "components", "usePendingCard.ts"), "utf8"),
    );

  it("returns on a held outcome before touching localStorage", () => {
    const src = hook();
    const held = src.indexOf('outcome === "held"');
    // The device copy goes in one place (`forget`), and a send asks for it once it has been answered.
    expect(src.split("localStorage.removeItem(key)").length, "one place clears the card").toBe(2);
    const send = src.indexOf("const outcome = await send(");
    const clear = src.indexOf("forget();", send);
    expect(send).toBeGreaterThan(-1);
    expect(held, "the held branch must exist").toBeGreaterThan(send);
    expect(clear).toBeGreaterThan(-1);
    expect(held, "the held branch must come before the clear").toBeLessThan(clear);
    // And it must actually leave, not merely set a flag and fall through.
    expect(src.slice(held, clear)).toMatch(/return;/);
  });

  it("asks send for an outcome rather than ignoring what it returned", () => {
    expect(hook()).toMatch(/const outcome = await send\(/);
    expect(hook()).not.toMatch(/^\s*await send\(value\.current\);\s*$/m);
  });

  it("stops retrying while a conflict is waiting on a person", () => {
    // Replaying it just conflicts again, and would overwrite their change the
    // moment it stopped disagreeing.
    expect(hook()).toMatch(/held,/);
    const domain = stripComments(
      readFileSync(join(process.cwd(), "src", "lib", "domain", "pending-card.ts"), "utf8"),
    );
    expect(domain.slice(domain.indexOf("export function shouldRetry"))).toMatch(
      /if \(s\.held\) return false;/,
    );
  });

  /**
   * The badge says what the SERVER holds, not what the screen predicted.
   *
   * `saveScorecard` retracts a certification only when the numbers changed —
   * deliberately, because the console re-saves every unchanged card in a tee
   * group and this queue can replay one seconds after it was signed. The
   * player's card kept the older, cruder version of that rule: every
   * successful save de-certifies.
   *
   * So the ordinary end of a round on patchy signal — certify, then the queued
   * card goes up unchanged a moment later — put "entered" on a card the
   * committee held as certified. The player who had signed was told they had
   * not, with nothing to do but sign again.
   *
   * The fix removes the copy rather than correcting it: the action reports the
   * status and the screen displays it. Both halves are pinned, because either
   * alone restores the drift.
   */
  it("reports the status the save produced instead of leaving it to be guessed", () => {
    // Read from the WRITER rather than the action: the body moved to
    // `services/scorecard-write.ts` — see `cardWriter` — and this went red on
    // the move, which is the assertion working.
    const writer = cardWriter().body;
    // Every card is written by `swapCard` (24 Dec 2026), which lands only while the row still holds the strokes, the marks, the
    // status and the certificate it was judged on, and says what it left there: the status it wrote, or the one the row had to have to be written.
    expect(writer).toMatch(/where: \{ id: existing\.id, strokes: existing\.strokes, pickUpMarks: existing\.pickUpMarks, status: existing\.status, sends: existing\.sends, certifiedBy: existing\.certifiedBy \}/);
    expect(writer).toMatch(/const status = reset \?\? existing\?\.status \?\? "entered";/);
    expect(writer).toMatch(/return \{ ok: true, revision: cardRevision\(cardCells\(clean, cleanMarks\)\), status, stored: clean, storedPickUps: cleanMarks, writeNo, \.\.\.\(underFlag \? \{ underFlag: true as const \} : \{\}\) \};/);
    // `certificateAfter` is asked once in the writer's file, and what a save writes over a certificate is its answer. A second copy
    // of that rule is the bug.
    expect(readSource("src", "lib", "services", "scorecard-write.ts").match(/\bcertificateAfter\(/g)).toHaveLength(1);
    expect(writer).toMatch(/const reset = off \? "entered" : null;/);
    // And there is no write of the card beside it, which would answer for a row it never looked at.
    expect(writer).not.toMatch(/\bscorecard\.(?:upsert|update)\(/);
    // And the action still hands that answer straight back, rather than
    // rebuilding one of its own on the way out.
    const save = actions("tournament.ts").find((a) => a.name === "saveScorecard")!.body;
    expect(save).toMatch(/return result;/);
    expect(save, "no second opinion about what the save did").not.toMatch(/certificateAfter\(|certifiedCardOpens\(/);
  });

  it("does not let the phone decide what a save did to a signature", () => {
    const card = stripComments(readSource("src", "components", "PlayerCard.tsx"));
    const byCode = stripComments(readSource("src", "components", "PlayCardStep.tsx"));
    // The club's word goes in the save's answer, and the badge is set where `useClubCard` hands it on (26 Dec 2026): it knows
    // which answer is out of date. Set as each save came back, a slow one put "Certified" on a card that was not.
    for (const door of [card, byCode]) expect(door).toMatch(/return \{ ok: true, status: res\.status, /);
    expect(card).toMatch(/\bstatus: \(now, stillOpens\) => \{[^}]*\bsetState\(now\);/);
    // The committee's approval is not the player's signature: it moves nothing, and every other word sets the badge.
    expect(byCode).toMatch(/\bstatus: \(now, stillOpens\) => \{\s*if \(now !== "approved"\) setCertified\(now === "certified"\);/);
    for (const door of [card, byCode]) expect(door, "the badge is set from an answer nobody has judged").not.toMatch(/\bset(?:State|Certified)\(res\b/);
    const club = stripComments(readSource("src", "components", "useClubCard.ts"));
    // A save refused for the certificate says so too, in the club's word for it (a card flagged since is still that), and whether the
    // card still opens: in the same one place.
    expect(club).toMatch(/sends\.current\.answered = mine;\s*if \(certified\) status\?\.\(\(!res\.ok && res\.status\) \|\| "certified", certified\);\s*else if \(res\.ok && res\.status\) status\?\.\(res\.status, opens \? null : undefined\);/);
    for (const door of [card, byCode]) expect(door).toMatch(/certified: res\.certified, status: res\.status,/);
    // And the answer to Certify, on both of its ways: whether the card still opens is the club's word, and no page writes its own over it.
    expect(club.match(/\bsigned\(answer\.writeNo\);\s*status\?\.\("certified", answer\.opens\);\s*return "signed";/g)).toHaveLength(2);
    expect(club.match(/\bstatus\?\.\(/g), "a save's answer in one place, and Certify's two ways").toHaveLength(4);
    for (const door of [card, byCode]) expect(door.match(/\bsetOpens\(/g), "the club's word, and nothing of the page's own").toHaveLength(1);
    // A card confirmed on a phone that follows the group goes through `signed` too, and that phone keeps no card: it moves nothing here.
    const signed = club.slice(club.indexOf("const signed ="), club.indexOf("const takeTheFlagBack ="));
    expect(signed).toMatch(/^const signed = \(writeNo\?: number\) => \{/);
    expect(signed).not.toContain("status");
    // The guess that was there. Its absence is the fix.
    expect(card, "the screen must not re-derive a de-certification").not.toMatch(
      /=== "certified" \? "entered"/,
    );
  });

  it("empties the queue after certifying, and only for the card it certified", () => {
    // The replay is what exposed the badge bug: certify saves directly, so the
    // queue was left holding the identical card and sent it again. Settling
    // clears the DEVICE copy, so it is guarded on nothing having been typed
    // since. The save beside the queue is `useClubCard`'s `saveNow` (13 Dec 2026),
    // one for every screen that signs.
    const card = readSource("src", "components", "PlayerCard.tsx");
    const club = readSource("src", "components", "useClubCard.ts");
    // Nothing is signed that the save did not take whole: a correction taken in is read first. One loop for both phones (26 Dec 2026).
    const certify = club.slice(club.indexOf("certify: async ("));
    expect(certify).toMatch(/const saved = await saveNow\(\);\s*if \(saved !== "saved"\) return saved;\s*const answer = await sign\(/);
    expect(card).toMatch(/await card\.certify\(\(shown\) => certifyScorecard\(stageId, playerId, drawnFor, shown\), shut\)/);
    expect(readSource("src", "components", "PlayCardStep.tsx")).toMatch(/await cardQueue\.certify\(\(shown\) => \{[^}]*return certifyPlayCard\(drawnFor, shown\);\s*\}, shut\);/);
    const saveNow = club.slice(club.indexOf("const saveNow = async"));
    expect(saveNow).toMatch(/const sent = \[\.\.\.shown\(\)\];/);
    expect(saveNow).toMatch(/saved === "saved" && cardRevision\(shown\(\)\) === cardRevision\(sent\)\) \{\s*queue\.settle\(outcome\.serverHolds\);/);
    // Settled with the card the save READ BACK (the honest card, 2026-10-25), so
    // every hole it settles reads "Sent" because the row says so; and after the save,
    // never before it, when the card was still only on this phone.
    expect(saveNow.indexOf("queue.settle(")).toBeGreaterThan(saveNow.indexOf("await exchange("));
    expect(card).toMatch(/stored: keptCard\(res\.stored, res\.storedPickUps, holes\)/);
  });

  /**
   * A card the tournament will not take yet must not be sent, and must not be
   * reported as broken.
   *
   * Under `scoreEntryWindow: "after"` the server refuses a part-filled card
   * from a player — deliberately, at four call sites. `/me/card` auto-saves
   * every hole and knew none of it, so from the first hole of the round the
   * player was shown "This card wouldn't save. Show it to the committee before
   * you sign.", with `safeToLeave: false`, and the queue retried every fifteen
   * seconds until they finished. The one line this screen has for "are my holes
   * safe" was false for an entire round of a perfectly ordinary setting.
   *
   * The rule reaches the screen through `mayReportPartialCard`, which is the
   * same reader the action refuses on. Asserted as source because the screen is
   * a server component rendering a client one, and there is no unit that can be
   * handed an "after" tournament and asked what it sends.
   */
  it("holds a part card back rather than sending it into a certain refusal", () => {
    const hookSrc = hook();
    // The hold suppresses the REQUEST only. If it ever reached `push`, the
    // device copy would stop being written and this hook's whole purpose —
    // holes surviving a locked phone — would be lost on exactly the rounds
    // where nothing is being sent to fall back on.
    const push = hookSrc.slice(hookSrc.indexOf("const push = useCallback"));
    expect(push.slice(0, push.indexOf("localStorage.setItem"))).not.toMatch(/holding/);
    expect(hookSrc).toMatch(/if \(!enabled \|\| holding \|\|[^)]*\) return;/);

    const domain = stripComments(
      readFileSync(join(process.cwd(), "src", "lib", "domain", "pending-card.ts"), "utf8"),
    );
    expect(domain.slice(domain.indexOf("export function shouldRetry"))).toMatch(
      /if \(s\.holding\) return false;/,
    );
  });

  it("takes that rule from the reader the save action refuses on", () => {
    // Not re-derived on the screen. The action tests `mayReportPartialCard`,
    // and a second copy of "player, and the window is after" is exactly how
    // this screen came to disagree with the server in the first place.
    const page = readSource("src", "app", "(player)", "me", "card", "page.tsx");
    expect(page).toMatch(/savePartial=\{mayReportPartialCard\(settings, session\.role\)\}/);
    expect(stripComments(page), "the window must not be re-tested by hand").not.toMatch(
      /scoreEntryWindow/,
    );

    // And the actions ask the same function rather than spelling the role test
    // out again — which is what kept it out of reach of any screen.
    const actionsSrc = stripComments(read("tournament.ts"));
    expect(actionsSrc).toMatch(/mayReportPartialCard\(settings, session\.role\)/);
    expect(actionsSrc).not.toMatch(/session\.role === "player" && .*canPlayerSavePartial/);
  });

  it("shows the player a card recovered from a previous visit", () => {
    // `recovered` was read from localStorage on mount and then rendered by
    // nobody, so the tab-eviction case the module exists for still lost holes.
    //
    // The prop is written `mine: recoveredFitted` now rather than
    // `mine={recoveredFitted}`: the two chooser call sites were collapsed into
    // one element fed by a `chooser` value, so the recovery case is an object
    // rather than a second block of JSX. Same rule, same fact asserted — see
    // dialogs-are-swept for why the sites were merged.
    const card = readSource("src", "components", "PlayerCard.tsx");
    expect(card).toMatch(/recoveredDiffers/);
    expect(card).toMatch(/mine:\s*recoveredFitted/);
  });

  /**
   * ...and tells them it is a RECOVERY, not somebody else's edit.
   *
   * The assertion above pins that the chooser is rendered, and that was all it
   * pinned — so the recovery case went on rendering the CONFLICT's words:
   * "Somebody else — usually the committee — edited this card while your phone
   * was offline", when nobody had, above a footnote reading "If you are not
   * sure, use theirs". In this case "theirs" runs `settle()`, which drops the
   * localStorage key holding the only copy of those holes.
   *
   * The two situations put the destructive button in different places, so the
   * component has to know which one it is in.
   */
  it("tells the recovery case apart from a concurrent edit", () => {
    const card = stripComments(
      readFileSync(join(process.cwd(), "src", "components", "PlayerCard.tsx"), "utf8"),
    );
    /**
     * The recovery branch declares its own kind, and does so BESIDE the
     * recovered strokes — the proximity is the assertion, because a `kind`
     * that drifted away from the data it describes is how the recovery case
     * came to render the conflict's words in the first place.
     *
     * Object syntax now (`kind: "recovered"`), since the two call sites were
     * collapsed into one element fed by a `chooser` value. The conflict branch
     * still spells its own kind rather than leaning on the component default,
     * which is the stricter of the two and costs nothing.
     */
    expect(card).toMatch(/kind:\s*"recovered"[\s\S]{0,300}mine:\s*recoveredFitted/);

    const chooser = stripComments(
      readFileSync(join(process.cwd(), "src", "components", "CardConflict.tsx"), "utf8"),
    );
    // It branches on the kind rather than describing one situation twice.
    expect(chooser).toMatch(/kind === "recovered"/);
    // And the committee-edit sentence is reachable only from the conflict copy.
    const recoveredCopy = chooser.slice(chooser.indexOf("recovered\n    ? {"), chooser.indexOf(": {", chooser.indexOf("recovered\n    ? {") + 20));
    expect(recoveredCopy).not.toMatch(/Somebody else/);
  });

  /**
   * A screen that loaded with NO card says so, rather than saying nothing.
   *
   * `card?.revision ?? ""` reached `saveScorecard` as a falsy revision, which
   * that action reads as "write unconditionally" — the CONSOLE's meaning, and
   * the opposite of this screen's. A player who opened an empty card, went
   * offline and entered nine holes then replaced the committee's full eighteen
   * with no conflict raised.
   */
  it("the player's card page reports an absent card as a revision", () => {
    const page = stripComments(
      readFileSync(join(process.cwd(), "src", "app", "(player)", "me", "card", "page.tsx"), "utf8"),
    );
    expect(page).toMatch(/initialRevision=\{me\.round\.card\?\.revision \?\? NO_CARD_REVISION\}/);
    expect(page).not.toMatch(/initialRevision=\{[^}]*\?\?\s*""\s*\}/);
  });
});

/**
 * No scoring path takes the first N holes off a raw card.
 *
 * `applyNine` has been correct since it was written, and the fault was that
 * calling it was OPTIONAL: thirteen scoring and money sites across seven files
 * wrote `course.strokeIndex.slice(0, holes)` instead, which takes the right
 * number of holes and the wrong values. An eighteen-hole stroke index is
 * ranked across eighteen holes, so the front nine of an ordinary card is
 * 1,3,5,...,17 — a player owed seven strokes over nine received four, and a
 * BACK-nine round was scored off the FRONT nine's indexes and pars entirely.
 *
 * The individual stroke board went through `applyNine` and was right, so a
 * club saw two boards for the same round three strokes apart with no way to
 * tell which to believe.
 *
 * This is the CLAUDE.md rule about a guard you must remember to call. Rather
 * than trusting fourteen call sites to remember `cardForStage`, the files that
 * settle money or produce a board are forbidden from slicing a card at all.
 */
/**
 * A draw a player can see is a draw the committee has published.
 *
 * `teeSheetPublished` is the whole difference between a saved sheet and an
 * announced one: a committee shuffles a fourball, saves, and shuffles again
 * before it goes out. `/me/money` read `stage.teeSheet` straight from the
 * round to offer side-bet groups, so the draft draw — group names and who is
 * in each group — was on every player's phone the moment it was saved.
 *
 * Swept from the filesystem rather than from a list, for the same reason the
 * layout suite is: a hand-written list covers the screens somebody remembered,
 * and the one that leaks is the one nobody thought of. Any PLAYER-facing file
 * that reads a stored sheet has to name the flag that says it may.
 */
describe("player screens only show a published tee sheet", () => {
  const PLAYER_DIR = join(process.cwd(), "src", "app", "(player)");

  function playerFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...playerFiles(full));
      else if (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) out.push(full);
    }
    return out;
  }

  const readers = playerFiles(PLAYER_DIR).filter((f) =>
    /\.teeSheet\b/.test(stripComments(readFileSync(f, "utf8"))),
  );

  it("finds the screens that read one at all", () => {
    // Guards the sweep itself: if this ever hits zero the assertions below are
    // vacuous and would pass however the draw is handled.
    expect(readers.length).toBeGreaterThan(0);
  });

  for (const file of readers) {
    const rel = file.slice(process.cwd().length + 1).replace(/\\/g, "/");
    it(`${rel} checks it was published`, () => {
      expect(stripComments(readFileSync(file, "utf8"))).toMatch(/teeSheetPublished/);
    });
  }
});

describe("confirming a match is not painted before the server answers", () => {
  /**
   * The entry screen used to do this:
   *
   *     setStatus(active.id, "confirmed");
   *     startTransition(() => void confirmMatch(active.id));
   *
   * An optimistic paint over a DISCARDED promise. Every refusal — not your
   * match, an organizer approves here, you entered this card yourself — left
   * the row reading "confirmed" on screen and unchanged in the database, which
   * this file's neighbour records happening to team matches once already.
   *
   * Attestation made it worse by adding a success that is not a confirmation:
   * under "everyone in the match" a valid signature leaves the result pending.
   *
   * Asserted as source because the failure is a promise nobody awaited — there
   * is no rendered state that differs, which is exactly why it went unnoticed.
   */
  const client = readSource("src/components/ScoreEntryClient.tsx");
  const confirmHandler = client.slice(client.indexOf("const doConfirm"), client.indexOf("const doDispute"));

  it("finds the handler, so this cannot pass on an empty slice", () => {
    expect(confirmHandler).toMatch(/confirmMatch\(/);
  });

  it("awaits the result rather than discarding the promise", () => {
    expect(confirmHandler, "the promise must not be thrown away").not.toMatch(
      /void\s+confirmMatch\(/,
    );
    expect(confirmHandler).toMatch(/await (?:inTurn\(\(\) => )?confirmMatch\(/);
  });

  it("takes the status from the server, not from the button", () => {
    // `setStatus(id, "confirmed")` is the bug: the only honest source for the
    // row's new state is what the action reports.
    expect(confirmHandler).toMatch(/setStatus\(\s*id\s*,\s*res\.status\s*\)/);
    expect(confirmHandler, "must not assert the outcome before asking").not.toMatch(
      /setStatus\([^)]*"confirmed"\)/,
    );
  });

  it("shows the refusal rather than swallowing it", () => {
    // Kept with every other press not taken (`failures`), so one refused just after it does not unsay it.
    expect(confirmHandler).toMatch(/pressRefused\(id, res\.error\)/);
  });
});

describe("a round's card is narrowed in exactly one place", () => {
  /**
   * SWEPT, NOT LISTED — and this guard is its own argument for why.
   *
   * It used to name five scoring files and check each did not take the first N
   * holes as a card. A hand list is opt-IN: a file is guarded only once
   * somebody remembers to add it, and the failures show up in both directions.
   *
   * It missed. Its own note records the entry screen going on doing the banned
   * thing because "the files that settle money or produce a board" did not read
   * as covering it — the running net a scorer signed against and the result
   * stored for the same round differed by one to three strokes. The fix was to
   * hand-add one file.
   *
   * And it went stale the other way: it named `src/lib/services/season.ts`, a
   * module nothing imported and no test called, which is part of why that file
   * read as shipped for so long. A roll of scoring files was describing a file
   * rather than protecting the app.
   *
   * So the polarity is inverted. NO file may take the first N holes as a card,
   * and anything that legitimately does says why below. A new scoring screen is
   * now guarded the day it is written rather than the day somebody remembers
   * it — the same reason `e2e/layout.spec.ts` sweeps the filesystem, whose
   * hand-written predecessor covered 14 of 22 routes.
   */
  const BANNED = [/strokeIndex\.slice\(\s*0\s*,/, /pars\.slice\(\s*0\s*,\s*hole/];

  const SRC = join(process.cwd(), "src");
  function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "__tests__") continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) sourceFiles(p, out);
      else if (/\.tsx?$/.test(e.name)) out.push(p);
    }
    return out;
  }

  /**
   * Where taking the first N holes is correct, each for a stated reason.
   *
   * Short by design, and every entry is a place the app could drift. The test
   * below does not take these on trust: an exemption that can be shown to
   * narrow properly first has to keep doing so.
   */
  const ALLOWED: Record<string, string> = {
    "src/app/(player)/me/card/page.tsx":
      "applyNine has already selected the round's nine; this trims to length",
    "src/lib/domain/venue.ts":
      "cardProblems VALIDATES a stored card is complete — it is not choosing a round's holes",
    "src/components/StrokePlayEntry.tsx":
      "receives an already-narrowed card as a prop from the entry screen, which uses cardForStage",
  };

  const offenders = sourceFiles(SRC)
    .filter((f) => {
      const body = stripComments(readFileSync(f, "utf8"));
      return BANNED.some((re) => re.test(body));
    })
    .map((f) => f.slice(process.cwd().length + 1).replace(/\\/g, "/"));

  it("finds files at all, so the sweep cannot pass by looking at nothing", () => {
    // The control every filesystem guard needs. A broken walk would report no
    // offenders and read exactly like a clean codebase.
    expect(sourceFiles(SRC).length).toBeGreaterThan(200);
    expect(offenders.length).toBeGreaterThan(0);
  });

  it("no file takes the first N holes as a card", () => {
    const unlisted = offenders.filter((f) => !(f in ALLOWED));
    expect(
      unlisted,
      `these take the first N holes as a round's card — narrow with cardForStage/applyNine ` +
        `instead, or justify it in ALLOWED:\n  ${unlisted.join("\n  ")}`,
    ).toEqual([]);
  });

  it("every exemption is still a real file that still does it", () => {
    /**
     * An allowlist nobody re-reads becomes a place to hide things — and this
     * one has already outlived a file it named. An entry that no longer
     * matches is either a fixed caller or a deleted module, and either way the
     * exemption should go rather than sit there granting cover to a path
     * somebody may recreate.
     */
    for (const rel of Object.keys(ALLOWED)) {
      expect(offenders, `${rel} is exempted but no longer does it`).toContain(rel);
    }
  });

  it("the exemption that can be checked mechanically still narrows first", () => {
    // `/me/card` is exempt because applyNine picked the nine before the slice.
    // If that call goes, the slice becomes the front nine of an eighteen-hole
    // card and the exemption is wrong.
    // Since 2026-09-19 the narrowing lives in `services/round-card.ts`, shared
    // with Today's tiles, and the page must still get its card from there.
    const card = stripComments(
      readFileSync(join(process.cwd(), "src/app/(player)/me/card/page.tsx"), "utf8"),
    );
    expect(card).toMatch(/roundCardFor\(state, stage, holes\)/);
    const helper = stripComments(readFileSync(join(process.cwd(), "src/lib/services/round-card.ts"), "utf8"));
    // Through `roundCard` since 2026-10-14, which narrows with `cardForStage`.
    expect(helper).toMatch(/\broundCard\(|applyNine\(/);
  });

  /**
   * The files known to resolve a round's card for themselves.
   *
   * A LIST here, deliberately, where the ban above is a sweep — the two
   * directions need different tools. "Nobody may do X" can be swept, because
   * the offending shape is visible in any file that has it. "These must do Y"
   * cannot: there is no reliable mark on a file that says it ought to be
   * resolving a card, and a sweep looking for one would either miss the file
   * that forgot — which is the whole failure being guarded against — or flag
   * every screen that merely renders a par.
   *
   * So this names them, and the entry above stops a file that is missing from
   * here doing the dangerous thing regardless. `src/lib/services/season.ts` was
   * on this list until it was deleted as unreachable.
   */
  const CARD_RESOLVERS = [
    "src/app/(app)/leaderboard/default-board.tsx",
    "src/app/(app)/reports/page.tsx",
    "src/lib/services/live-board.ts",
    "src/lib/services/expenses.ts",
    "src/app/actions/tournament.ts",
    "src/app/(app)/entry/page.tsx",
  ];

  it("routes them through cardForStage instead", () => {
    for (const rel of CARD_RESOLVERS) {
      const body = readSource(rel);
      // `strokeCourseFor` is the second sanctioned reader: it is the same
      // narrowing, already resolved per ROUND and cached on `EventState`, and
      // three of these moved onto it when the sweep below was written.
      // And `roundCard` since 2026-10-14: the round's venue, the tournament's
      // course, then `cardForStage` — the chain these files wrote out.
      expect(body, `${rel} should resolve its card through roundCard, cardForStage or strokeCourseFor`).toMatch(
        /\broundCard\(|cardForStage\(|strokeCourseFor\(/,
      );
    }
  });

  /**
   * AND IT MUST BE THE ROUND'S COURSE, NOT THE TOURNAMENT'S.
   *
   * `cardForStage` takes a stage and a course, and takes the NINE and the HOLE
   * COUNT off the stage — which is what its docstring is about, and it is only
   * half the question. The COURSE is the caller's to supply, and five of them
   * supplied the event's: the two console boards, the public board, and the
   * league week sheet, plus the skins and Modified Stableford boards riding on
   * the same local.
   *
   * `Stage.courseId` is how a round says it is played somewhere else, and every
   * WRITE path already walks round → event through `courseForRound`. So the
   * scores stored were honest and only the boards were wrong, which is the
   * quietest possible shape: read off the seeded club, one screen said the
   * round was −1 and two said −5, the same eight sides in the same order.
   *
   * The two page screens cannot be reached from a test — they are server
   * components — so this is the instrument that covers them. The VALUE is
   * pinned in `board-scores-the-round-venue.audit.test.ts`, against the played
   * course's par rather than against another screen.
   *
   * An absence assertion, and the safe direction: `readSource` strips comments,
   * so the paragraph you are reading cannot satisfy it, and a comment that
   * mentioned the shape would fail loudly rather than quietly granting cover.
   */
  const EVENT_CARD = /cardForStage\(\s*resolveCourse\(/;

  it("nobody builds a round's card straight from the tournament's own course", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const offending = sourceFiles(SRC)
      .filter((f) => EVENT_CARD.test(stripComments(readFileSync(f, "utf8"))))
      .map((f) => f.slice(process.cwd().length + 1).replace(/\\/g, "/"));
    expect(
      offending,
      `these score a round against the TOURNAMENT's course — walk the round's own ` +
        `courseId first (courseForRound, or state.strokeCourseFor):\n  ${offending.join("\n  ")}`,
    ).toEqual([]);
  });

  /**
   * WHETHER A ROUND IS STABLEFORD IS ASKED OF BOTH SETTINGS, OR NEITHER.
   *
   * The FORMAT gives the unit and the BASIS gives the allocation: a Stableford
   * competition is decided on points, and gross/net only says whether handicap
   * strokes are applied while computing them. Seventeen readers asked
   * `scoringBasis === "stableford"` on its own, so every one of them answered
   * FALSE for the seeded club's Thursday league — eight weeks of
   * `format: "Stableford"` with `scoringBasis: "net"` — and a Stableford
   * competition got stroke columns, stroke sentences, a "Scoring: Net" line on
   * the player's Rules tab, and a board ranked on net strokes.
   *
   * They were survivable only while the RANKING was wrong the same way. Once
   * `weekBasis` reads the format, a board ordered on points under a column
   * headed Net is worse than what we started with, so the whole family had to
   * move together. `isStablefordRound` is the one reader now.
   */
  const BASIS_ONLY = /scoringBasis === "stableford"/;

  const STABLEFORD_ALLOWED: Record<string, string> = {
    // `week-basis.ts` is the one place allowed to ask and needs no exemption:
    // it reads the basis through a local, so the shape above never appears in
    // it. Listing it anyway was the allowlist's first finding about itself.
    "src/lib/format-chain.ts":
      "switches on the ENGINE first, so a Stableford format never reaches the basis line",
    "src/lib/domain/start-from.ts":
      "orders the TEMPLATE picker, and templates express Stableford on the basis — the older convention",
  };

  it("nobody decides a round is Stableford from the basis alone", () => {
    const offending = sourceFiles(SRC)
      .filter((f) => BASIS_ONLY.test(stripComments(readFileSync(f, "utf8"))))
      .map((f) => f.slice(process.cwd().length + 1).replace(/\\/g, "/"))
      .filter((rel) => !(rel in STABLEFORD_ALLOWED));
    expect(
      offending,
      `these ask the basis and not the format, so a Stableford round scored on net reads as ` +
        `strokes — use isStablefordRound:\n  ${offending.join("\n  ")}`,
    ).toEqual([]);
  });

  it("every Stableford exemption is still a real file that still does it", () => {
    // The same discipline the slice allowlist above gets: an exemption nobody
    // re-reads becomes a place to hide things.
    for (const rel of Object.keys(STABLEFORD_ALLOWED)) {
      const body = stripComments(readFileSync(join(process.cwd(), rel), "utf8"));
      expect(BASIS_ONLY.test(body), `${rel} is exempted but no longer does it`).toBe(true);
    }
  });

  it("and the sweep can still see that shape when it is there", () => {
    // The control. A sweep that finds nothing may be broken, and this one now
    // reports nothing for ever if it is — so give it the string it exists to
    // catch, built rather than written, so the file cannot trip its own guard.
    const shape = `const c = cardForStage(${"resolveCourse"}(event), stage);`;
    expect(EVENT_CARD.test(shape)).toBe(true);
    // And it must not fire on the correct chain, or the guard is unusable.
    expect(EVENT_CARD.test("cardForStage(courseForRound(venue, event) ?? resolveCourse(event), stage)")).toBe(
      false,
    );
  });

  /**
   * Whether a match is played off handicap is asked ONCE, by name.
   *
   * `isNetBasis` exists, is documented, and answers "both" — which a match
   * needs, because you cannot be 2 up gross and 1 down net and have won.
   * `resolveMatchEntry` uses it. Three outer readers hand-rolled
   * `scoringBasis === "net"` instead, and disagreed with it and with each
   * other:
   *
   *   - the console's entry screen ALSO required `format === "Match Play"`, so
   *     a Nassau configured Net rendered with no strokes under a "Gross
   *     scoring" badge. On the hole-results path the organizer then taps
   *     winners decided scratch and `saveMatchHoles` stores them verbatim —
   *     three bets settled on the wrong basis in a round the club set to Net;
   *   - all three read "both" as gross, while the resolver read it as net and
   *     `needsCourseData` already demanded a card to allocate strokes from.
   *
   * A LABEL may still compare the raw value: `rules.ts` prints "Net" and
   * "Gross and net" differently and must. What is banned is deciding whether
   * strokes APPLY from a hand-rolled comparison.
   */
  it("decides net match play through isNetBasis, not a hand-rolled basis check", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const root = join(process.cwd(), "src");
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== "__tests__" && e.name !== "node_modules") walk(full);
        } else if (/\.tsx?$/.test(e.name)) sources.push(full);
      }
    };
    walk(root);
    // A broken read would make the assertion below vacuous.
    expect(sources.length, "no sources scanned").toBeGreaterThan(100);

    const offenders = sources
      .filter((f) =>
        // A netMode decided on the same line as a raw scoringBasis comparison.
        /netMode[^\n]*scoringBasis[^\n]*[!=]==/.test(stripComments(readFileSync(f, "utf8"))),
      )
      .map((f) => f.slice(process.cwd().length + 1).replace(/\\/g, "/"));

    expect(offenders, "these decide net match play for themselves").toEqual([]);
  });

  /**
   * Score entry resolves a card PER ROUND, not one for the screen.
   *
   * The slice ban above cannot see this fault: the page resolved the event's
   * card once, outside the loop that builds the rounds, and handed the same
   * eighteen numbers to every one of them without slicing anything. So a
   * nine-hole round was drawn with eighteen-hole stroke indexes against a
   * nine-hole allocation base — a Playing Handicap of 7 printed four dots —
   * and a back-nine round printed the front nine's pars, which puts "to par"
   * out as well. The player's own card goes through `cardForStage` and was
   * right, so the two screens disagreed by three strokes.
   *
   * Asserted from the source because it is a server component that nothing
   * renders; the narrowing itself is tested properly in
   * `course-resolution.test.ts`.
   */
  it("score entry resolves each round's card inside the round loop", () => {
    const page = stripComments(
      readFileSync(join(process.cwd(), "src", "app", "(app)", "entry", "page.tsx"), "utf8"),
    );
    // The card is built from the ROUND's own stage, and carried on the round.
    expect(page).toMatch(/cardForStage\(roundCourse, stage\)/);
    expect(page).toMatch(/card:\s*\{[\s\S]{0,160}roundCard\?\.strokeIndex/);
    // The per-hole dots come off that same card rather than a screen-wide one.
    expect(page).toMatch(/roundCard\.strokeIndex\[h\]/);
    // And no screen-wide card survives to be handed to a round by mistake.
    expect(page).not.toMatch(/^\s*const pars = /m);
    expect(page).not.toMatch(/^\s*const strokeIndex = /m);
  });

  /**
   * Nothing decides club-admin rights from "not a member of this club".
   *
   * `session.role === "admin" && !membership` reads "I am an organizer
   * somewhere and hold no membership here" — true of a guest brought in to run
   * one Saturday medal, and the escalation `canAdministerOrganization` was
   * written to close. Its replacement asks whether the club has ANY members,
   * because an ownerless tenant cannot be taken from anyone while a club that
   * has an owner can.
   *
   * The clause survived in one place: the Club settings page, under a comment
   * claiming it mirrored the server action's rule. Nothing could be written
   * through it — every action refused — so the cost was branding, theme,
   * currency, play settings, handicap and money setup all rendered enabled,
   * and a refusal on every save.
   *
   * Swept from the filesystem and banned by shape, because the danger is a
   * SECOND copy of an authorization rule rather than this one line. Comments
   * are stripped first: the phrase appears in several of them describing this
   * very fix, and those should stay.
   */
  it("no screen decides club-admin rights from the absence of a membership", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const root = join(process.cwd(), "src");
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== "__tests__" && e.name !== "node_modules") walk(full);
        } else if (/\.tsx?$/.test(e.name)) sources.push(full);
      }
    };
    walk(root);
    expect(sources.length, "no sources scanned").toBeGreaterThan(100);

    const offenders = sources
      .filter((f) => /role === "admin"[^\n]*&&\s*!\s*membership/.test(stripComments(readFileSync(f, "utf8"))))
      .map((f) => f.slice(process.cwd().length + 1).replace(/\\/g, "/"));

    expect(offenders, "these grant club rights for not being a member").toEqual([]);

    // And the one screen that used to carry it now asks the shared reader.
    const page = stripComments(
      readFileSync(join(process.cwd(), "src", "app", "(app)", "organization", "page.tsx"), "utf8"),
    );
    expect(page).toMatch(/organizationAccess\(session\)/);
  });

  /**
   * Today never offers a card My card would refuse.
   *
   * `MyRound.ownCard` says so in its own doc comment — "Decided here rather
   * than on each screen so Today cannot offer a card that My card then refuses
   * to show" — and it consulted only the format and the stage type. In a
   * committee-scored tournament Today rendered the primary "Start my card"
   * link while `/me/card` answered "Scores for this tournament are entered by
   * the organizer", so the contract was violated on its own terms.
   *
   * `canEnterScores` is the rule `/me/card` applies, so `ownCard` has to
   * include it or the two screens read the same round and disagree about it.
   */
  it("ownCard consults whether players may report at all", () => {
    // Since 2026-11-04 the question has a round half ("Organizer only (paper
    // cards)"), so both ask the one gate in domain/round-scoring.ts — `ownCard`
    // as a player, `/me/card` with the viewer's role — of the SAME round.
    const me = stripComments(readFileSync(join(process.cwd(), "src", "lib", "services", "me.ts"), "utf8"));
    expect(me).toMatch(/ownCard:[\s\S]{0,300}playersMayEnter\(settingsOf\(state\.event\), stage\)/);
    // The same gate /me/card asks, so the two cannot drift.
    const card = stripComments(
      readFileSync(join(process.cwd(), "src", "app", "(player)", "me", "card", "page.tsx"), "utf8"),
    );
    expect(card).toMatch(/entryRefusalFor\(settings, session\.viewRole, state\.stages\.find\(\(s\) => s\.id === me\.round\?\.stageId\)/);
    // And the two are one rule: `playersMayEnter` is `playerEntryRefusal` === null,
    // and `entryRefusalFor` asks `playerEntryRefusal` for anybody who is not staff.
    const rule = stripComments(readFileSync(join(process.cwd(), "src", "lib", "domain", "round-scoring.ts"), "utf8"));
    expect(rule).toMatch(/return playerEntryRefusal\(settings, stage\) === null;/);
    expect(rule).toMatch(/return playerEntryRefusal\(settings, stage\);\s*\}/);
  });

  /**
   * AND THE SAME TEST FOR WHETHER THE ROUND IS SCORED ON A CARD AT ALL.
   *
   * The gate above closed the committee-scored case and left the SHAPE of the
   * round decided by two different rules. `ownCard` asked
   * `generatesPairings(stage.type)` — true only of a Round Robin — so a
   * BRACKET STAGE answered "this is your card" and Today rendered "Start my
   * card" over a knockout, while `/me/card` said "Round 2 is match play, so
   * your score is recorded against your opponent". Read off the seeded club as
   * a player on 2026-09-20.
   *
   * Wrong in the other direction too: a legacy medal — a Round Robin set to
   * Stroke Play — is a card the player owns and `/me/card` shows, and Today
   * refused to offer it on the stage type alone.
   *
   * `roundIsStroke(type, format)` is what `/me/card` branches on and it gets
   * both directions right, so pinning BOTH readers to it is what keeps the
   * contract this field exists for: Today never offers a card My card refuses.
   */
  it("ownCard decides the round's shape the way /me/card does", () => {
    const me = stripComments(readFileSync(join(process.cwd(), "src", "lib", "services", "me.ts"), "utf8"));
    expect(me, "ownCard reads a different rule from /me/card").toMatch(
      /ownCard:[\s\S]{0,300}roundIsStroke\(/,
    );
    expect(me, "the stage type alone is back").not.toMatch(/generatesPairings\(/);
    const card = stripComments(
      readFileSync(join(process.cwd(), "src", "app", "(player)", "me", "card", "page.tsx"), "utf8"),
    );
    expect(card).toMatch(/roundIsStroke\(/);

    /**
     * AND NOWHERE IN THE PLAYER APP AT ALL, which is the assertion that would
     * have caught this a day earlier.
     *
     * `generatesPairings` is a real question — "does this stage type draw a set
     * of pairings" — and `/entry`, `/grouping` and the stage editor ask it
     * correctly. It is the wrong question for "is this card mine", and the
     * player app has no other use for it, so its ABSENCE there is the rule.
     *
     * An absence assertion is the safe direction (see `readSource`): the
     * comment in `me/card/page.tsx` that names the trap would SATISFY a
     * presence check and trips this one loudly, which is why both are read
     * through the comment stripper.
     */
    const sweep = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = join(dir, e.name);
        if (e.isDirectory()) return e.name === "__tests__" ? [] : sweep(p);
        return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
      });
    const playerFiles = sweep(join(process.cwd(), "src", "app", "(player)"));
    for (const file of playerFiles) {
      expect(
        stripComments(readFileSync(file, "utf8")),
        `${file} decides a player's round from the stage type alone`,
      ).not.toMatch(/generatesPairings\(/);
    }
    // The control: the sweep is looking at real files, and at the one that
    // matters. A sweep that finds nothing may simply be broken.
    expect(playerFiles.length).toBeGreaterThan(5);
    expect(playerFiles.some((f) => f.endsWith(join("me", "card", "page.tsx")))).toBe(true);
  });

  /**
   * The tee sheet is judged against the field it was DRAWN from.
   *
   * `teeSheetDrift` compares a published sheet with a set of ids, and the
   * foursomes page passed `state.confirmed` — the season's whole roster. A
   * league draws each week's sheet from that week's attendees, so a
   * twenty-player league with fourteen in produced "6 confirmed players have
   * no tee time" against a sheet that was exactly right, and republishing
   * could not clear it because the next draw excluded the same six.
   *
   * The domain function is fine and is tested with hand-built sets; the fault
   * was entirely in which set the page handed it. This is the only call site
   * in the app, and it is a server component nothing renders — same reason the
   * assertion above reads the source.
   *
   * A permanent false alarm is worse than no alarm: it trains an organizer to
   * ignore a banner that is real in other circumstances.
   */
  it("the tee sheet drift check uses the week's field, not the season roster", () => {
    const page = stripComments(
      readFileSync(join(process.cwd(), "src", "app", "(app)", "foursomes", "page.tsx"), "utf8"),
    );
    expect(page).toMatch(/teeSheetDrift\(savedSheet, new Set\(field\.map\(\(p\) => p\.id\)\)\)/);
    // And the roster is never what it is compared against.
    expect(page).not.toMatch(/teeSheetDrift\([^)]*state\.confirmed/);
    // `field` has to be resolved BEFORE the check, or it is the roster by
    // another name — this is what made the original a one-line fault.
    const fieldAt = page.indexOf("const field =");
    const driftAt = page.indexOf("teeSheetDrift(");
    expect(fieldAt, "field must be computed").toBeGreaterThan(-1);
    expect(fieldAt, "field must be resolved before the drift check").toBeLessThan(driftAt);
  });

  /**
   * NOTHING hands `aggregateStroke` a card that ignores which round it is for.
   *
   * `courseFor` takes a stageId precisely so a nine, or a second venue, is
   * resolved per round. An arrow that takes no argument and closes over one
   * card satisfies the type and throws that away — and it is invisible to both
   * guards above, because it slices nothing and the file need never mention
   * `cardForStage`.
   *
   * That is how the weekly league board came to score every week off the
   * event's whole eighteen. `week-view.ts` did it twice: once for the week on
   * screen, and once inside `through()`, which totals SEVERAL weeks against a
   * single card. Handicaps went through `state.strokeHandicapFor` and were
   * right for the nine actually played, so a back-nine league week allocated
   * off 18-hole stroke indexes — a player owed 9 drew 5 — and `/week` named a
   * different winner from the round's own leaderboard, every week, all season.
   *
   * Banned by SHAPE rather than by file, so a service written next year cannot
   * reintroduce it by not being on a list. The state exposes `strokeCourseFor`
   * for exactly this; pass that, or a function that reads its stageId.
   */
  it("no scoring path passes a courseFor that ignores its round", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const root = join(process.cwd(), "src");
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== "__tests__" && e.name !== "node_modules") walk(full);
        } else if (/\.tsx?$/.test(e.name)) {
          sources.push(full);
        }
      }
    };
    walk(root);

    // A broken read would make the assertion below vacuous, which is the way
    // a filesystem-swept guard fails silently.
    expect(sources.length, "no sources scanned").toBeGreaterThan(100);

    const offenders = sources
      // `courseFor: () =>` and `courseFor: _ =>` both discard the stage.
      .filter((f) => /courseFor:\s*(\(\s*\)|\(\s*_\w*\s*\)|_\w*)\s*=>/.test(stripComments(readFileSync(f, "utf8"))))
      .map((f) => f.slice(process.cwd().length + 1).replace(/\\/g, "/"));

    expect(offenders, "these resolve one card for every round").toEqual([]);
  });

  /**
   * The round-code screen is a scoring surface too.
   *
   * It handed the player the EVENT's card — ignoring the match's venue, the
   * round's, and which nine — and then sized its grid from that card's length,
   * so a nine-hole match drew eighteen cells and could never be submitted.
   * Asserted from the source because the page is a server component; what it
   * renders is covered in `render.test.tsx`.
   */
  it("the round-code play screen resolves the match's own card", () => {
    // Built by `matchCardFor` since 2026-10-18, which the player app's own
    // match screen uses too — so the resolution is pinned THERE, and the page
    // is pinned to going through it.
    const page = stripComments(
      readFileSync(join(process.cwd(), "src", "app", "play", "page.tsx"), "utf8"),
    );
    const card = stripComments(
      readFileSync(join(process.cwd(), "src", "lib", "services", "match-card.ts"), "utf8"),
    );
    // `{ match }` alone since 2026-11-04: the card is no longer told who holds it.
    expect(page).toMatch(/matchCardFor\(\{ match \}\)/);
    expect(card).toMatch(/courseForMatch\(matchVenue, stageVenue, event\)/);
    expect(card).toMatch(/cardForMatch\(resolved, match, stage\)/);
    // The round's hole count travels explicitly, so the grid never has to
    // guess it from the length of a card.
    expect(card).toMatch(/holes: holeCount,/);
    expect(page).toMatch(/holes=\{card\.holes\}/);
    // And the event's whole card is no longer handed down.
    expect(page).not.toMatch(/pars=\{course\.pars\}/);
  });

  it("keeps the one place honest — cardForStage always goes through applyNine", () => {
    const src = stripComments(
      readFileSync(join(process.cwd(), "src", "lib", "services", "course-resolution.ts"), "utf8"),
    );
    const fn = src.slice(src.indexOf("export function cardForStage"));
    expect(fn).toMatch(/applyNine\(/);
    expect(fn).toMatch(/cleanNine\(/);
  });
});

/**
 * A tee sheet is drawn for the round the organizer picked.
 *
 * The page lets any playing round be selected and then computed its hole count
 * from `playingStages(state.stages)[0]` — always round one — while the tee
 * NAMES two dozen lines below already used the selected round. A nine-hole
 * round inside an eighteen-hole tournament is fully supported, and it broke in
 * both directions: a split start on a nine-hole Round 2 sent every second group
 * off the 10th tee of a nine-hole course, and a nine-hole Round 1 followed by
 * an eighteen-hole Round 2 printed a nine-column card for eighteen holes.
 *
 * Asserted from the source because the page is a server component: nothing
 * renders it, and `draw.test.ts` proves the domain function is right about the
 * `holes` it is GIVEN, which is exactly the half that was never wrong.
 */
describe("the tee sheet is drawn for the selected round", () => {
  const page = readSource("src", "app", "(app)", "foursomes", "page.tsx");

  it("takes its hole count from the selected round, not the first one", () => {
    expect(page).toMatch(/const holes = holesPlayed\(stage\?\.holes\);/);
  });

  it("never derives a hole count from the first playing round", () => {
    // The exact shape of the bug, so it cannot come back by another route.
    expect(stripComments(page)).not.toMatch(/playingStages\([^)]*\)\[0\]\??\.holes/);
  });

  it("prints the card the round is actually played on", () => {
    // It printed the EVENT's card, so a two-course tournament put round one's
    // par and stroke index on round two's scorecards.
    // Through the one chain, handed the round's own course.
    expect(page).toMatch(/roundCard\(stage, state\.event, roundCourse\)/);
  });
});

/**
 * Two screens that described something the app was not going to do.
 *
 * Both are server components that nothing renders, so they are asserted from
 * the source — and in the qualification case the arithmetic itself is checked
 * against the real `drawBrackets`, which is the thing the screen was inventing
 * its own version of.
 */
describe("the qualification numbers count the draw the tournament will make", () => {
  /**
   * FOLLOWED TO WHERE THE CODE WENT.
   *
   * This read `qualification/page.tsx`, which is now a redirect: the audit
   * lives under the draw it seeds, on /bracket, with its markup in
   * QualificationPanel. The rule it pins is unchanged and still worth pinning —
   * the screen once hardcoded a half-and-half split and never read
   * `bracketMode`, so it described a draw the tournament was not going to make.
   *
   * Moved rather than deleted, and split across the two files the code now
   * occupies: the bracket's loader works the numbers out (`bracketViewFor`, since R11 lifted them off the page), the panel prints them.
   */
  const page = readSource("src", "lib", "services", "bracket-view.ts");
  const panel = readSource("src", "components", "QualificationPanel.tsx");

  it("asks drawBrackets rather than halving the field", () => {
    // It hardcoded `ceil(n/2)` and `floor(n/2)` and never read bracketMode.
    expect(page).toMatch(/drawBrackets\(state\.qualifiers, mode\)/);
    expect(stripComments(page)).not.toMatch(/Math\.ceil\([^)]*qualifiers[^)]*\/ 2\)/);
    expect(stripComments(page)).not.toMatch(/Math\.floor\([^)]*qualifiers[^)]*\/ 2\)/);
  });

  it("reads the organizer's bracket mode", () => {
    expect(page).toMatch(/isBracketMode\(state\.event\.bracketMode\)/);
  });

  it("names the second bracket whatever the draw calls it", () => {
    expect(panel).toMatch(/To \{secondLabel\}/);
  });

  it("leaves a redirect behind rather than a dead link", () => {
    // An organizer's bookmark and this app's own screenshots still point at
    // /qualification. Same treatment /scoring got when Match Points moved into
    // the round builder.
    const old = readSource("src", "app", "(app)", "qualification", "page.tsx");
    expect(old).toMatch(/redirect\("\/bracket"\)/);
  });
});

describe("what each bracket mode actually sends where", () => {
  // The numbers the screen used to state, against the numbers the draw makes.
  const eight = Array.from({ length: 8 }, (_, i) => ({
    id: `p${i + 1}`,
    name: `P${i + 1}`,
    handicap: 10,
    seed: i + 1,
    groupId: null,
  }));

  it("puts EVERY qualifier in one bracket under 'single'", () => {
    // The screen said four of the eight were going to a Consolation that does
    // not exist, and the bracket screen then showed all eight in one draw.
    const draw = drawBrackets(eight, "single");
    expect(draw.main).toHaveLength(8);
    expect(draw.second).toHaveLength(0);
    expect(draw.secondLabel).toBe("");
  });

  it("starts a plate EMPTY, because it is filled from the losers", () => {
    // It claimed four to a Consolation before anybody had lost.
    const draw = drawBrackets(eight, "plate");
    expect(draw.main).toHaveLength(8);
    expect(draw.second).toHaveLength(0);
    expect(draw.secondLabel).toBeTruthy();
  });

  it("really does halve under 'split', which is the only case the old sum fitted", () => {
    const draw = drawBrackets(eight, "split");
    expect(draw.main).toHaveLength(4);
    expect(draw.second).toHaveLength(4);
  });
});

describe("the payouts screen shows the CLUB's pots", () => {
  const page = readSource("src", "app", "(app)", "prizes", "page.tsx");

  it("filters side games to the field's own, like the skins query above it", () => {
    /**
     * Without it, a fourball's private £5 birdie pot rendered under the club's
     * heading with the whole field lit as its entrants — and the controls
     * beneath acted on a different game entirely: ticking a chip was refused,
     * and re-pricing wrote the FIELD's row, creating the pot the screen was
     * only pretending to show.
     */
    expect(page).toMatch(/stageId: week\.id, groupKey: ""/);
  });

  it("still scopes both pot queries to the tournament", () => {
    // The narrowing must not have quietly replaced the event scope.
    const queries = page.match(/where: \{[^}]*stageId: week\.id[^}]*\}/g) ?? [];
    expect(queries.length).toBeGreaterThanOrEqual(2);
  });
});


/**
 * The round's tee is resolved in one place, by one rule.
 *
 * `roundTeeId` puts the round's configured `defaultTeeId` ahead of
 * first-by-position, and `handicaps.ts` records that the fallback "was
 * previously the ONLY rule, written out as `tees[0]?.id` at six separate call
 * sites — so a club whose first set is Blue scored every unassigned player off
 * Blue even when the medal was off the Whites, and no screen said so."
 *
 * Four of those six survived that clean-up: net match play, the team-match
 * recompute, the score-entry card's stroke dots, and the printed tee sheet. A
 * club whose rows run Blue, White and set the medal off the Whites had the
 * board price a 12.4 index at 12 and those paths price the same player at 19 —
 * and the net match's per-hole winners are derived from the 19 and STORED, so
 * the result was decided by a handicap no screen was showing.
 *
 * The entry screen had it BOTH ways in one file, correct on one line and wrong
 * fifty lines above. The tee sheet asserted the wrong rule in a comment as
 * though it had been checked, which is why nobody looked.
 *
 * Asserted over the whole source rather than at the four sites, so the fifth
 * cannot be written.
 */
describe("nothing resolves a tee as whichever one sorts first", () => {
  const sourceFiles = () => {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === "__tests__" || e.name === "node_modules") continue;
          walk(p);
        } else if (/\.tsx?$/.test(e.name)) {
          out.push(p);
        }
      }
    };
    walk(join(process.cwd(), "src"));
    return out;
  };

  it("never takes the first tee by position outside roundTeeId itself", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    // `handicaps.ts` is where the fallback legitimately lives — it IS
    // roundTeeId's last resort, for a club that has configured nothing.
    const home = join("src", "lib", "services", "handicaps.ts");
    const offenders = sourceFiles()
      .filter((f) => !f.endsWith(home))
      .filter((f) => /\w*[Tt]ees\w*\[0\]\??\.id/.test(stripComments(readFileSync(f, "utf8"))));
    expect(
      offenders.map((f) => f.replace(process.cwd(), "")),
      "resolve the round's tee with roundTeeId(tees, event.defaultTeeId)",
    ).toEqual([]);
  });

  it("keeps roundTeeId itself preferring the configured set", async () => {
    /**
     * The guard above is only worth anything if the one reader is right.
     *
     * ASSERTED ON BEHAVIOUR, not on the body's text. This read the source and
     * matched `if (configured && tees.some` — which went red the day the rule
     * moved into `teeForPlay`, with `roundTeeId` delegating to it and the
     * behaviour completely unchanged. A false alarm on a refactor that
     * strengthened the very thing it was guarding, and the kind that tempts
     * you to weaken the test rather than re-aim it.
     *
     * The full chain — match, round, event, then the first set on the course
     * being played — is covered in `tee-follows-the-course.test.ts` over a
     * fixture where every rung is a different tee, so a wrong precedence
     * cannot look right.
     */
    const { roundTeeId } = await import("@/lib/services/handicaps");
    const tees = [{ id: "first" }, { id: "configured" }];
    // The configured set when the course still has it...
    expect(roundTeeId(tees, "configured")).toBe("configured");
    // ...and only then first-by-position.
    expect(roundTeeId(tees, null)).toBe("first");
    expect(roundTeeId(tees, "deleted-set")).toBe("first");
  });
});


/**
 * A preview deployment never touches the production database.
 *
 * Opening a pull request used to produce a preview that READ AND WROTE the
 * database holding real members' names, handicaps and money. The migration
 * gate had already stopped a branch changing production's SCHEMA, and said in
 * its own header that the real repair was "a separate database for the Preview
 * environment". Preview now has one, attached under the `PREVIEW_` prefix.
 *
 * Asserted from the source because the alternative is a test that connects to
 * a real database to prove it is the right one — and the whole point is that
 * the wrong one must never be reachable from a test run.
 */
describe("a preview deployment has its own database", () => {
  const db = readSource("src", "lib", "db.ts");
  const gate = readSource("scripts", "deploy-migrations.mjs");

  it("chooses the preview database only on a preview deployment", () => {
    // VERCEL_ENV is set by the platform, so local, CI and production runs all
    // behave exactly as they did before.
    expect(db).toMatch(/process\.env\.VERCEL_ENV !== "preview"/);
    expect(db).toMatch(/PREVIEW_DATABASE_URL/);
  });

  it("falls back rather than throwing if the preview database is detached", () => {
    // Returning undefined puts Prisma back on schema.prisma's datasource. A
    // throw here would break every screen at import time.
    expect(stripComments(db)).toMatch(/return undefined;/);
    expect(stripComments(db)).toMatch(/\|\| undefined;/);
  });

  it("leaves production and local runs on the schema's own datasource", () => {
    // The override is applied conditionally — an unconditional `datasourceUrl`
    // would point production at whatever the preview variable happened to be.
    expect(db).toMatch(/\.\.\.\(previewDatabaseUrl\(\) \? \{ datasourceUrl: previewDatabaseUrl\(\) \} : \{\}\)/);
  });

  it("migrates a preview against the PREVIEW database, not production's", () => {
    // The swap lives in the one shared module every build script imports.
    const shared = readSource("scripts", "build-database.mjs");
    expect(gate).toMatch(/import "\.\/build-database\.mjs"/);
    expect(shared).toMatch(/VERCEL_ENV === "preview"/);
    expect(shared).toMatch(/process\.env\.DATABASE_URL = direct;/);
  });

  it("still refuses to migrate a preview that has no database of its own", () => {
    /**
     * The fail-safe. If the preview database is ever detached, this build's
     * DATABASE_URL may be production's again — so the original refusal has to
     * apply, rather than the gate assuming the separation is still in place.
     */
    expect(gate).toMatch(/else if \(env && env !== "production"\)/);
    expect(gate).toMatch(/process\.exit\(0\)/);
  });

  it("guards on the database being present, not on a flag", () => {
    // A boolean somebody can set is a boolean somebody can set wrongly. The
    // condition is the existence of the connection itself.
    const body = stripComments(gate);
    const shared = stripComments(readSource("scripts", "build-database.mjs"));
    expect(shared).toMatch(/const direct = process\.env\.PREVIEW_DATABASE_URL_UNPOOLED;/);
    expect(body + shared).not.toMatch(/PREVIEW_DB_ENABLED|USE_PREVIEW_DB/);
  });
});

/**
 * The privacy policy carries no hard-coded address.
 *
 * It shipped with `privacy@tourneyhq.example` and a comment saying to set it
 * before launch — a comment being the entire mechanism, which is the shape of
 * guard CLAUDE.md says will be forgotten. It was: the address was still there
 * on the day a real domain was bought.
 *
 * This is a source check rather than a render check on purpose. A render test
 * proves what one configuration produces; only reading the file proves there is
 * no literal left to go stale under a configuration nobody ran.
 */
describe("the privacy policy's contact address", () => {
  const page = stripComments(
    readFileSync(join(process.cwd(), "src", "app", "privacy", "page.tsx"), "utf8"),
  );

  it("contains no literal email address at all", () => {
    /**
     * Not "no .example address" — any literal is wrong here. Hard-coding a real
     * address would pass a placeholder-specific check and reintroduce the code
     * edit this removed, so the assertion is on the category.
     */
    const literal = page.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    expect(literal, `hard-coded address in the privacy page: ${literal?.[0]}`).toBeNull();
  });

  it("resolves the address through the rule that refuses a reserved one", () => {
    // Reading the variable directly would publish whatever was typed into it.
    expect(page).toMatch(/privacyContact\(process\.env\.PRIVACY_CONTACT_EMAIL\)/);
  });

  it("has prose for the case where no address is configured", () => {
    /**
     * The degradation is the point. Without it the page renders a sentence with
     * a hole in it — "If they cannot, write to us at  and we will act on it" —
     * which is worse than either branch done properly.
     */
    expect(page).toMatch(/contact\.kind === "address" \?/);
    expect(page).toMatch(/ask your club to raise it with us/);
  });
});

describe("an audit fixture can always be collected by its mark", () => {
  /**
   * CLAUDE.md: a fixture left in the database is a fixture somebody will later
   * mistake for real. These files write to the DEVELOPMENT database, so the
   * teardown is the only thing standing between a test run and a permanent
   * row — and a teardown only runs when the process lives long enough to
   * reach it.
   *
   * `attestation.audit.test.ts` read the event in order to find its
   * organization and deleted the org only `if (ev)`, so any run where the
   * event was already gone kept the club for good. One was found orphaned on
   * 2026-09-08 — empty, named like a society, and indistinguishable at a
   * glance from a real one.
   *
   * The mark is on every row precisely so that no row needs another to be
   * findable. So the rule is structural rather than a matter of care: a file
   * that CREATES an organization must also be able to delete organizations
   * BY THE MARK. Walking from a child row is what fails, because the child is
   * exactly what may be missing.
   *
   * Deleting by id as WELL is fine and sometimes necessary —
   * `org-takeover.audit.test.ts` renames a club as its whole subject, so by
   * the time it tears down, the prefix it created under no longer matches.
   * This asks only that the tag-based sweep is there too.
   */
  const DIR = join(process.cwd(), "src", "lib", "__tests__");

  /**
   * Either shape counts: deleting organizations matched by a prefix, or
   * finding them by prefix and deleting those ids. Both start from the mark,
   * which is the property that matters.
   */
  const BY_MARK = /organization\.(?:deleteMany|findMany)\(\s*\{\s*where:\s*\{\s*name:\s*\{\s*startsWith/;

  const files = readdirSync(DIR).filter((f) => f.endsWith(".audit.test.ts"));

  it("finds the audit files at all", () => {
    // Without this, a wrong directory makes every case below vacuously pass —
    // an empty sweep is the failure mode of every filesystem-driven test.
    expect(files.length).toBeGreaterThan(50);
  });

  for (const f of files) {
    const src = stripComments(readFileSync(join(DIR, f), "utf8"));
    if (!/prisma\.organization\.create\(/.test(src)) continue;

    it(`${f} deletes its organizations by the mark`, () => {
      expect(
        BY_MARK.test(src),
        `${f} creates an organization but can only remove one by an id held in a variable — ` +
          `a run that dies before its teardown leaves a club in the development database forever`,
      ).toBe(true);
    });
  }
});

describe("the audit log has one writer, and locking has one guard", () => {
  /**
   * BOTH WERE COPIED INSTEAD OF SHARED, and the copies had already drifted.
   *
   * `assertUnlocked` was in three action files, byte-identical except the last
   * clause of its message. The audit write was in six: four `logMoney` copies
   * (three identical, one with a different signature), a `logAudit` in
   * `tournament.ts`, and two files writing `prisma.auditLog.create` inline.
   *
   * The audit log is the RECORD. This app calculates money and never moves it,
   * so the record is the whole of what it promises — and six ways of writing it
   * is six ways for one of them to stop.
   *
   * Both live in `services/`, not in `actions/`, for the reason
   * `audit-idor.test.ts` already gives: a "use server" file cannot export a
   * helper without publishing it as an HTTP endpoint.
   */
  const sourceFilesUnder = (dir: string): string[] => {
    const out: string[] = [];
    const walk = (d: string) => {
      for (const entry of readdirSync(join(process.cwd(), d), { withFileTypes: true })) {
        const rel = join(d, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === "__tests__") continue;
          walk(rel);
        } else if (/\.tsx?$/.test(entry.name)) out.push(rel);
      }
    };
    walk(dir);
    return out;
  };

  it("is written in exactly one place", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const offenders = sourceFilesUnder("src").filter(
      (f) =>
        !f.endsWith(join("services", "action-shared.ts")) &&
        /prisma\.auditLog\.create/.test(readSource(f)),
    );
    expect(
      offenders,
      `use logAudit() instead of writing the audit log directly: ${offenders.join(", ")}`,
    ).toEqual([]);
  });

  it("refuses a locked tournament in exactly one place", () => {
    const offenders = sourceFilesUnder("src").filter(
      (f) =>
        !f.endsWith(join("services", "action-shared.ts")) &&
        /(async )?function assertUnlocked/.test(readSource(f)),
    );
    expect(
      offenders,
      `import assertUnlocked instead of redefining it: ${offenders.join(", ")}`,
    ).toEqual([]);
  });

  it("still says which tournament and who", () => {
    /**
     * The presence half. A writer that quietly stopped recording the actor —
     * or the event — would pass both sweeps above, because they only count
     * copies.
     */
    const shared = readSource(join("src", "lib", "services", "action-shared.ts"));
    expect(shared).toMatch(/actor = opts\.actor \|\| \(await getSession\(\)\)\?\.name \|\| "system"/);
    // A caller may name the line's own id (`card-correction.ts` finds its line again by it); nothing else may be optional.
    expect(shared).toMatch(
      /data: \{ (?:\.\.\.\(opts\.id \? \{ id: opts\.id \} : \{\}\), )?eventId, matchId: opts\.matchId \?\? null, actor, action, detail \}/,
    );
  });
});

describe("one engine decides how many strokes a hole gives", () => {
  /**
   * ONE PRIMITIVE, AND A LIST THAT MAY ONLY SHRINK.
   *
   * Ajay, after correcting the same class of defect four times in an evening:
   * "we should have one score engin vs multiple." He is describing the
   * mechanism behind every one of them. `holeStrokesReceived` is the primitive
   * that turns a handicap and a stroke index into shots on a hole, and calling
   * it means deciding two things for yourself — WHICH handicap (index, course,
   * round override, allowance, match differential) and WHICH stroke index (the
   * event's, or the round's own nine re-ranked). Two screens that each decide
   * are two screens that will eventually decide differently, which is exactly
   * what happened to the board and the card, the paper and the phone, and the
   * engine and both.
   *
   * So: it belongs to the domain, and the callers outside it are listed here.
   * The list is debt, written down. Nothing may be added to it — a new screen
   * asks an existing resolver, or the resolver grows a case.
   *
   * Same polarity as `a round's card is narrowed in exactly one place`, and
   * for the same reason: a hand list of files to CHECK is opt-in and misses
   * the one nobody remembered; a hand list of files EXEMPTED cannot.
   */
  const SRC = join(process.cwd(), "src");
  const DOMAIN = join(SRC, "lib", "domain");

  function walk(dir: string, out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "__tests__") continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (/\.tsx?$/.test(e.name)) out.push(p);
    }
    return out;
  }

  /** Outside the domain and still calling the primitive, each a known debt. */
  const ALLOWED: Record<string, string> = {
    "src/app/actions/tournament.ts": "score import converts a gross card to net at the boundary",
    // The player's own card left the list 2026-10-24: its dots are allocated by
    // `strokesOnHole` in the domain, the function that also says why.
    "src/app/play/page.tsx": "a casual round has no tournament to resolve against",
    "src/app/(app)/entry/page.tsx": "the individual entry path; the TEAM path goes through matchStrokesPerHole",
    // expenses.ts left the list 2026-10-23: the low-net pot asks
    // `strokesReceivedOnHolesPlayed` in the domain, as the cup's card line does.
    "src/lib/services/points-standings.ts": "league points, off the round's own resolver",
    "src/lib/services/skins-pot.ts": "skins read the full allowance deliberately",
  };

  const callers = walk(SRC)
    .filter((f) => !f.startsWith(DOMAIN))
    .filter((f) => /holeStrokesReceived\s*\(/.test(stripComments(readFileSync(f, "utf8"))))
    .map((f) => f.slice(process.cwd().length + 1).replace(/\\/g, "/"));

  it("finds callers at all, so the sweep cannot pass by looking at nothing", () => {
    // The control every filesystem guard needs — see the narrowing guard.
    expect(walk(SRC).length).toBeGreaterThan(200);
    expect(callers.length).toBeGreaterThan(0);
  });

  it("nothing new reaches past the domain to allocate strokes itself", () => {
    const unlisted = callers.filter((f) => !(f in ALLOWED));
    expect(
      unlisted,
      `these decide stroke allocation for themselves — ask a resolver instead, ` +
        `or add the case to one:\n  ${unlisted.join("\n  ")}`,
    ).toEqual([]);
  });

  it("every exemption is still a real file that still does it", () => {
    // An allowlist nobody re-reads becomes a place to hide things, and this
    // one is meant to shrink: an entry that no longer matches is a caller that
    // has been fixed, and the exemption should go with it.
    for (const rel of Object.keys(ALLOWED)) {
      expect(callers, `${rel} is exempted but no longer does it`).toContain(rel);
    }
  });
});

/**
 * WHO MAY CHANGE THE FIELD IS ASKED OF ONE RULE (day-of field changes, PR A).
 *
 * Every exported action in `tournament.ts` and `roster.ts` that creates,
 * deletes or re-statuses a `Player` row (or moves one between flights) asks
 * `fieldRefusal`, and none of the old four spellings (an inline
 * `configurationLocked`, `assertUnlocked`, `lockedRefusal`, the bare
 * confirmed-draw read). Swept as a class, so an action added tomorrow that
 * writes the field is held to it the day it lands. The verdicts themselves are
 * `field-change.test.ts`; the rows are `a-late-changes-after-launch.audit.test.ts`.
 */
describe("every field action asks the one field rule", () => {
  /** Actions that write a Player's status or flight but are not the organizer changing the field, each with why. */
  const NOT_FIELD_CHANGES: Record<string, string> = {
    // The field LIMIT, an entry term — deliberately outside the lock (design table, "Entries
    // open/close, capacity"). It moves players only by the waiting list's own order, asked first.
    applyManualCount: "the field limit, an entry term, never a lock",
  };
  // `tx` as well as `prisma` since J46: addSignup creates under the intake lock, on the transaction client.
  // `takeOut(` since Delete selected moved the waiting list once after all its removals: it takes each entry out through
  // the one body it shares with removeSignup, rather than calling removeSignup (which moved the list once per entry).
  // `enterMembers` is the roster's one entry writer, shared by the ticks and the whole roster in one press.
  const FIELD_WRITE = /\b(?:prisma|tx)\.player\.(create|createMany|createManyAndReturn|delete|deleteMany)\(|prisma\.player\.update(Many)?\(\{[^;]*data: \{ (status|groupId)\b|\btx\.player\.update\(\{[^;]*data: \{\s*status\b|\bremoveSignup\(|\btakeOut\(|\bintoFlight\(|\benterMembers\(/;
  const fieldActions = [...actions("tournament.ts"), ...actions("roster.ts")].filter((a) => FIELD_WRITE.test(a.body));
  const MUST = ["addSignup", "removeSignup", "removeSignups", "reinstateWithdrawn", "approveSignup", "movePlayerToGroup", "placeInFlight", "importCsvSignups", "addMembersToEvent", "addWholeRosterToEvent"];

  it("finds the field actions it is about (the control)", () => {
    const names = fieldActions.map((a) => a.name);
    for (const n of MUST) expect(names, `${n} should be swept as a field action`).toContain(n);
  });

  it("each field action asks fieldRefusal, returned, and none of the four old spellings", () => {
    for (const a of fieldActions.filter((x) => MUST.includes(x.name))) {
      // `placeInFlight` asks through `intoFlight`, the body it shares with `movePlayerToGroup`
      // (whose slice holds it, and is asserted above to ask before the write).
      // `addSignup` asks for the whole verdict (`fieldVerdictFor`, J12): the same rule, with what a taken entry leaves to say.
      const asks = a.name === "placeInFlight" ? /await intoFlight\(eventId, / : /await field(?:Refusal|VerdictFor)\(eventId, /;
      expect(a.body, `${a.name} must ask the one field rule`).toMatch(asks);
      expect(a.body, `${a.name} must not use an old lock spelling`).not.toMatch(/assertUnlocked\(|lockedRefusal\(|configurationLocked\(|select: \{ flightsConfirmed: true \}/);
    }
    // updateSignup edits details: the rule's "edit", asked the same way.
    const update = actions("tournament.ts").find((a) => a.name === "updateSignup")!.body;
    expect(update).toMatch(/await fieldRefusal\(eventId, "edit"\)/);
    expect(update).not.toMatch(/assertUnlocked\(/);
  });

  it("an action that writes the field and does not ask the rule is named here with the reason", () => {
    const unexplained = fieldActions.map((a) => a.name).filter((n) => !MUST.includes(n) && !(n in NOT_FIELD_CHANGES));
    expect(unexplained).toEqual([]);
  });

  // PR B: the tee sheet's one-player placement is a change kind of the same rule, asked before the sheet is written.
  // PR 7c moved it to the tee sheet's own rule (`teeSheetChangeAllowed`, kind "place"); the sweep over every writer is tee-sheet-writers-ask-the-rule.test.ts.
  it("the tee sheet's Put in group asks the tee-sheet rule (place) before it writes", () => {
    const put = actions("tee-sheet.ts").find((a) => a.name === "placeInTeeGroup");
    expect(put, "placeInTeeGroup should be swept").toBeDefined();
    const asks = put!.body.search(/await teeSheetVerdictFor\(session\.eventId, stageId, \{ kind: "place" \}\)/);
    const writes = put!.body.search(/prisma\.stage\.updateMany\(/);
    expect(asks, "placeInTeeGroup must ask the one field rule").toBeGreaterThan(-1);
    expect(writes, "the write comes after the rule is asked").toBeGreaterThan(asks);
  });
});

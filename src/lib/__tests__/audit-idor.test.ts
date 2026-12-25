import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Does an action check that the row it was handed belongs to the caller?
 *
 * A guard proves the caller is *an* organizer. It says nothing about whether
 * they organize the tournament whose stage id they just posted. Every export
 * in these files is a public HTTP endpoint taking arguments straight off the
 * wire, so an id parameter is an attacker-chosen row until something narrows
 * it — and the failure is invisible in the happy path, because the real UI
 * only ever sends ids the caller does own.
 *
 * The rule enforced here is structural: an action that accepts a row id must
 * either look it up with a scope key in the same where clause, or compare the
 * row's own eventId/organizationId afterwards. Structural rather than
 * behavioural because behaviour can only test the cases someone thought of,
 * and this catches the next action written as well as the ones here now.
 *
 * The rule is applied **per parameter**, which it was not originally. Asking
 * only "does this body scope something" passes an action that scopes one id
 * and trusts the next one, and that is not a hypothetical: `saveScorecard`
 * checked whose card it was and never checked which tournament the round came
 * from, while its upsert keyed on (stageId, playerId) — so a staff member of
 * any event could overwrite another club's card, and this file said it was
 * fine.
 */

const ACTIONS_DIR = join(process.cwd(), "src", "app", "actions");
/**
 * The shared access reader lives in services/, not in an action file.
 *
 * It moved there so the skins pot and the side games ask ONE function who
 * may write a group's money. A "use server" file cannot export a helper
 * without publishing it as an HTTP endpoint, so sharing it meant moving it.
 */
const _SERVICES_DIR =join(process.cwd(), "src", "lib", "services");
import { stripComments, readSource } from "./source";

interface Action {
  file: string;
  name: string;
  params: string;
  body: string;
}

/** The balanced `(...)` starting at `open`, contents only. */
function parenGroup(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "(") depth += 1;
    else if (src[i] === ")") {
      depth -= 1;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return "";
}

function actionsIn(file: string): Action[] {
  const src = stripComments(readFileSync(join(ACTIONS_DIR, file), "utf8"));
  const out: Action[] = [];
  // The parameter list is brace-matched rather than read up to the first `):`.
  // An action with no return-type annotation — `removeSignup(playerId: string)`
  // — has no `):` to stop at, so the lazy version ran on into the *next*
  // function's signature and audited each against the other's arguments.
  const re = /export async function (\w+)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const next = src.indexOf("\nexport ", m.index + 1);
    out.push({
      file,
      name: m[1],
      params: parenGroup(src, m.index + m[0].length - 1),
      body: src.slice(m.index, next === -1 ? undefined : next),
    });
  }
  return out;
}

/**
 * Parameter names that identify a row the caller does not necessarily own.
 *
 * This list is coverage. A row type missing from it is not reported as safe —
 * it is not looked at, which is worse, because the suite still passes and
 * reads as if it checked. That is not hypothetical: `contest`, `expense`,
 * `settlement`, `sideGame` and `thread` were all absent while their actions
 * were being written, so the money stack and messaging were both outside the
 * sweep the whole time they were built.
 *
 * Anything added to the schema that an action can take by id belongs here the
 * same day.
 */
const ROW_ID =
  /^\w*(stage|match|player|team|course|tee|series|member|account|event|flight|prize|group|announcement|card|organization|winner|contest|expense|settlement|sideGame|pot|thread|message)Ids?$/i;

function rowIdParams(a: Action): string[] {
  return [...a.params.matchAll(/(\w+)\s*[?]?\s*:\s*string(\[\])?/g)]
    .map((m) => m[1])
    .filter((n) => ROW_ID.test(n));
}

const has = (text: string, name: string) => new RegExp(`\\b${name}\\b`).test(text);

/**
 * Every balanced `{...}` that follows a `where:` in this body.
 *
 * Brace-matched rather than a fixed character window, because the window was
 * how the original check went wrong: 240 characters after `where:` swept up
 * the `create:` branch of the upsert below it, found the `eventId` being
 * written there, and called the write scoped. A key in `create` decorates a
 * new row; it constrains nothing about which row an upsert lands on.
 */
function whereClauses(body: string): string[] {
  const out: string[] = [];
  let i = 0;
  while ((i = body.indexOf("where:", i)) !== -1) {
    const open = body.indexOf("{", i + 6);
    if (open === -1) break;
    let depth = 0;
    let j = open;
    for (; j < body.length; j += 1) {
      if (body[j] === "{") depth += 1;
      else if (body[j] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    out.push(body.slice(open, j + 1));
    i = j + 1;
  }
  return out;
}

/** Keys that are the caller's own scope rather than something they sent. */
const SCOPE_KEY = /\b(eventId|organizationId|userId|session\.email)\b/;

/**
 * Whether ONE id parameter is narrowed to something the caller owns.
 *
 * Three shapes count, and they are the three the codebase actually uses:
 *
 *   - the id sits in a `where` clause that also carries a scope key, or an id
 *     already established as scoped (`{ id: teeId, courseId }`, where
 *     `courseId` was itself resolved against the organization);
 *   - the row is fetched by this id and its own eventId/organizationId is
 *     compared afterwards — `stageInEvent`'s pattern, written out inline;
 *   - the id is handed to a helper whose job is to assert exactly this
 *     (`assertOwnMatch`, `assertEventStage`, `stageInEvent`, `effectiveAccess`,
 *     a `require*Access`, or `venueAsked`, which narrows a round's course to the organization and its tees to that course).
 *
 * That last shape is a NAME being trusted to do a job, which is only worth
 * anything while the named thing actually does it. `requirePotAccess` is
 * covered by its own test below, as is `venueAsked`, so widening this pattern did not quietly
 * turn it into a way to opt out by choosing a filename.
 */
function isParamScoped(body: string, param: string, alreadyScoped: string[]): boolean {
  const clauses = whereClauses(body);
  // The id appears anywhere in a where clause that also carries a scope key —
  // `{ id: stageId, eventId }`, but equally `{ eventId, courseId }`, which
  // asks whether that course is one of this tournament's venues.
  const inScopedWhere = clauses.some((w) => has(w, param) && SCOPE_KEY.test(w));
  // Or the clause looks this row up BY the id and constrains it with another
  // id already proven scoped: `{ id: teeId, courseId }`. Deliberately narrower
  // than the rule above — it must be the row being selected, not merely a
  // co-occurrence, or a composite key like `{ stageId_playerId: { stageId,
  // playerId } }` would launder one scoped id into vouching for the other.
  const targetsParam = new RegExp(`\\bid:\\s*(\\{\\s*in:\\s*)?${param}\\b`);
  const inScopedWhereVia = clauses.some(
    (w) => targetsParam.test(w) && alreadyScoped.some((other) => other !== param && has(w, other)),
  );
  const fetchedThenCompared =
    new RegExp(`where:\\s*\\{\\s*id:\\s*${param}\\b`).test(body) &&
    /\.(eventId|organizationId)\s*(!==|===)/.test(body);
  const handedToAssertion = new RegExp(
    `\\b(assert\\w+|\\w+InEvent|effectiveAccess|require\\w*Access|venueAsked)\\s*\\([^)]*\\b${param}\\b`,
  ).test(body);
  // Or it is tested for membership of a set built from a scoped query — how
  // the bulk paths narrow ids they receive by the hundred rather than issuing
  // a lookup per row: `field.has(row.playerId)` in importScores, where `field`
  // is this event's confirmed entries.
  const inOwnSet = new RegExp(`\\b\\w+\\.has\\(\\s*\\w*\\.?${param}\\b`).test(body);
  return inScopedWhere || inScopedWhereVia || fetchedThenCompared || handedToAssertion || inOwnSet;
}

/**
 * Ids scoped only by way of another id in the same action are resolved by
 * repeating the pass until nothing new is proven — `saveTee(courseId, teeId)`
 * needs `courseId` settled before `{ id: teeId, courseId }` means anything.
 */
function unscopedParams(a: Action): string[] {
  const ids = rowIdParams(a);
  const scoped: string[] = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of ids) {
      if (scoped.includes(id)) continue;
      if (isParamScoped(a.body, id, scoped)) {
        scoped.push(id);
        grew = true;
      }
    }
  }
  return ids.filter((id) => !scoped.includes(id));
}

/**
 * Ids that legitimately need no ownership check of their own, each with the
 * reason. Anything added here is a deliberate decision on the record — an
 * unexplained entry is how this test would quietly stop protecting anything.
 *
 * Keyed `file:action:param` where the exemption is about one argument, and
 * `file:action` where the whole action is pre-authorization.
 */
const EXEMPT: Record<string, string> = {
  "play.ts:handOverGroup:toPlayerId":
    "handed to `handOverGroup` in services/group-keeping.ts, which refuses any id not in the caller's own group — `groupMembers` of the session's round, and the confirmed field read with { eventId, status: 'confirmed' } — before its one write, an updateMany scoped { eventId, stageId, groupKey, playerId: fromId }; the scope check is one frame down (a-group-has-one-scorer.audit.test.ts hands to a player outside the group and is refused)",
  "messaging.ts:readThread:threadId":
    "threadView(ctx, threadId) selects with { id, organizationId, scopeKey: { in: visibleScopes(ctx) } } in ONE where clause — the id narrows within the caller's derived scope set rather than authorising anything, and a thread outside it returns null; the scope check is one frame down",
  "messaging.ts:markThreadRead:threadId":
    "calls threadView first and returns without writing when it is null, so the watermark can only ever be moved on a thread the same derived-scope query already returned",
  "auth.ts:signInWithPassword": "pre-auth by definition; resolves its own scope from credentials",
  "auth.ts:claimPassword": "pre-auth; the token is the authorization",
  "auth.ts:resetPassword": "pre-auth; the token is the authorization",
  "auth.ts:signUp": "pre-auth; creates the scope rather than entering one",
  "play.ts:claimPlayerSlot": "same code-based auth, same shared rate limit",
  "teams.ts:removeTeamMember:playerId":
    "the delete is bounded by teamId, which is scoped; a foreign playerId can only fail to match a row inside this event's team",
  "tournament.ts:removeSignups:playerIds":
    "a loop over removeSignup, which refuses any player whose eventId isn't the caller's — the scope check is one frame down",
  "tournament.ts:generateNextRound:stageId":
    "a thin call to generateCutRound(eventId, stageId), which bails unless the stage's own eventId matches the caller's — the scope check is one frame down",
  "tournament.ts:clearRoundScores:playerIds":
    "never selects a row, only narrows one: every delete is already bounded by { eventId, stageId }, and the ids just shrink that set further — a foreign id matches nothing",
  "tournament.ts:saveTeamScorecard:playerId":
    "narrowed by membership instead of by event: team.members.some(m => m.playerId === playerId), on a team already proven to be this event's",
  // RE-WRITTEN 2026-10-11. This read "a slot label… never used as a lookup key
  // … so a foreign id renders as nothing" — an argument for why no check was
  // needed, and the every-action sweep then stored another club's player as a
  // winner through it. The exemption is now for a check that EXISTS and that
  // this test's patterns cannot see: a comparison against the tie's two seats.
  "tournament.ts:setBracketWinner:winnerId":
    "held to tieByKey(bracketDraws(state.brackets), key): refused unless it is one of the two players of that tie in this event's own draw — pinned by what-the-every-action-sweep-found.audit.test.ts",
  "tournament.ts:recordTieResult:winnerId":
    "the To-play list's door, held tighter than setBracketWinner's: the tie is read off this event's own draw by tieByKey, must still hold exactly the two players the screen sent (tieStillHolds), and the winner must be one of them — pinned by a-result-lands-on-its-tie.audit.test.ts",
  "knockout-results.ts:recordWinnerWithoutAMatch:playerId":
    "never used to look a row up: recordLoneWinnerUnderLock reads the flights of one off this event's own draw (loneFlightsOf) and refuses unless this is the one player of the flight the key names — pressed with another flight's player in a-flight-of-one.audit.test.ts",
  "knockout-results.ts:takeBackWinnerWithoutAMatch:playerId":
    "the same: compared with the one player of the flight the key names in this event's own draw, and refused where there is none; what is taken back is that tie's row, by { eventId, key }",
  "tournament.ts:reportBracketResult:winnerId":
    "narrower than setBracketWinner's: tieReportRefusal refuses any winnerId that is not one of the two seats of the tie, read off this event's own draw by tieByKey — and the reporter must hold one of those seats (myPlayerIds on this event). Pinned in a-player-reports-their-tie.audit.test.ts, which refuses a winner from another tie",
  "side-games.ts:confirmSideGameEntry:playerId":
    "same shape as confirmContestEntry: the lookup is the composite key (sideGameId, playerId) on a side game already proved to be in this event, so a foreign playerId matches no entry",
  "contests.ts:confirmContestEntry:playerId":
    "never selects a row on its own: the lookup is the composite key (contestId, playerId) on a contest already proved to be in this event, so a foreign playerId can only fail to match an entry inside it",
  "contests.ts:setContestEntrants:playerIds":
    "narrowed one frame down by fieldIds(eventId, ids), which re-queries every id against this event's Player rows and returns only the ones that are really in the field — an invented id simply is not in the result",
  "contests.ts:setContestWinners:winnerIds":
    "same fieldIds(eventId, ids) narrowing: a winner is only recorded for a player this tournament actually has, so a stranger's id cannot be handed a pot",
  "tournament.ts:createEvent:chosenOrganizationId":
    "organizationForNewEvent re-reads it as prisma.organizationMember.findFirst({ userId, organizationId: wanted, role: { in: ['owner','admin'] } }) and falls back to the caller's own default when that returns nothing — so an id belonging to somebody else's club creates the event in the caller's organization rather than in theirs; the scope check is one frame down, in the one function that resolves this and cannot be bypassed by a caller",
  // RE-WRITTEN 2026-10-11, for the same reason as setBracketWinner above: it
  // said the id was "only ever matched against this event's field", and that
  // was all that stood between it and a stranger's id on the row.
  "tournament.ts:setPrizeWinner:winnerId":
    "looked up as prisma.player.findFirst({ where: { id, eventId } }) under another name (id) before anything is written, and refused when it is not in the field — pinned by what-the-every-action-sweep-found.audit.test.ts",
  "tournament.ts:addAccount:shownEventId":
    "not a row to look up: the tournament the screen is showing, which adminForPress compares with the session's own resolved event BEFORE any read or write and refuses in words when they differ — the write itself is scoped by the session's eventId, never by this argument. Pinned in a-stale-access-press-writes-nothing.audit.test.ts",
  "tournament.ts:setAccountRole:shownEventId":
    "same: compared with the session's resolved event by adminForPress before the lookup, which is itself { id, eventId } — pinned in a-stale-access-press-writes-nothing.audit.test.ts",
  "tournament.ts:removeAccount:shownEventId":
    "same: compared with the session's resolved event by adminForPress before the lookup, which is itself { id, eventId } — pinned in a-stale-access-press-writes-nothing.audit.test.ts",
  "tournament.ts:publishToPlayers:shownEventId":
    "same (S4): compared with the session's resolved event by adminForPress before any read or write; the service is handed the gate's eventId, never this argument — pinned in the-publish-door.audit.test.ts",
  "tournament.ts:setEventStatus:shownEventId":
    "same (F2): compared with the session's resolved event by adminForPress before any read or write; every read and write below is scoped by the session's eventId, never by this argument — pinned in a-status-press-moves-the-shown-tournament.audit.test.ts",
  "standard-tees.ts:setStandingTees:courseId":
    "keepStandingTees(access.organizationId, ...) reads it as prisma.course.findFirst({ where: { id: courseId, organizationId } }) with the gate's own club and writes only the row that came back, so another club's course is refused in words; the scope check is one frame down, in the one writer the create will share, and is pressed in standard-tees.test.tsx and standing-tees.audit.test.ts",
  "standard-tees.ts:setStandingTees:teeId":
    "held to that same course's own sets by standingTeeRefusal before the write: an id that is not one of them (another club's included) is refused in words, pressed in the same two files",
  "courses.ts:chooseCoursePlayed:stageId":
    "planFor in services/round-course-put-right.ts reads it as prisma.stage.findFirst({ where: { id: stageId, eventId } }) with the gate's own event before anything else, and refuses in words when nothing comes back — the scope check is one frame down, pressed in a-round-scored-with-no-course-is-put-right.audit.test.ts",
  "courses.ts:chooseCoursePlayed:courseId":
    "the same frame reads it as prisma.course.findFirst({ where: { id: courseId, organizationId } }) with the gate's own club, so another club's course is refused in words, pressed in the same file",
  "courses.ts:chooseCoursePlayed:teeId":
    "held to that same course's own rated sets (`rated.find`) and refused when it is not one of them, then asked of venueAsked as every round's tees are; pressed in the same file",
  "messaging.ts:startDirectThread:playerIds":
    "openDirectThreadWithPlayers(ctx, playerIds) re-queries every id as prisma.player.findMany({ id in, eventId: ctx.eventId }) and refuses unless every one came back — the scope check is one frame down, pinned by messaging.audit.test.ts",
};

describe("no action trusts a row id it was handed", () => {
  const files = readdirSync(ACTIONS_DIR).filter((f) => f.endsWith(".ts"));

  it("finds the action files", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it("finds actions that take row ids at all", () => {
    // If the parser broke, every assertion below would pass vacuously.
    const withIds = files.flatMap(actionsIn).filter((a) => rowIdParams(a).length > 0);
    expect(withIds.length).toBeGreaterThan(20);
  });

  for (const file of files) {
    it(`${file} — every row id is narrowed to the caller's scope`, () => {
      for (const a of actionsIn(file)) {
        if (EXEMPT[`${file}:${a.name}`]) continue;
        const open = unscopedParams(a).filter((p) => !EXEMPT[`${file}:${a.name}:${p}`]);
        expect(
          open,
          `${file}:${a.name} accepts ${open.join(", ")} without checking it belongs to the caller`,
        ).toEqual([]);
      }
    });
  }

  it("would still fail on the hole it was written for", () => {
    // The check has to be able to fail, and specifically on this shape: one id
    // checked, the next one trusted, with a composite-key upsert carrying an
    // eventId in its `create` branch that looks like scoping and isn't.
    const regressed: Action = {
      file: "fake.ts",
      name: "saveScorecard",
      params: "stageId: string, playerId: string",
      body: `
        const { eventId, session } = await requireScoreEntry();
        await assertOwnCard(session, eventId, playerId);
        await prisma.scorecard.upsert({
          where: { stageId_playerId: { stageId, playerId } },
          update: { strokes },
          create: { eventId, stageId, playerId, strokes },
        });`,
    };
    expect(unscopedParams(regressed)).toEqual(["stageId"]);
  });

  it("keeps every exemption explained", () => {
    for (const [key, reason] of Object.entries(EXEMPT)) {
      expect(reason.length, `${key} needs a real reason`).toBeGreaterThan(20);
      const [file, name, param] = key.split(":");
      const action = actionsIn(file).find((a) => a.name === name);
      expect(!!action, `${key} is exempted but no longer exists — remove it`).toBe(true);
      if (param) {
        // An exemption for an argument that is now scoped (or gone) is dead
        // weight that hides the next one.
        expect(
          rowIdParams(action!).includes(param),
          `${key} names an argument ${name} no longer takes — remove it`,
        ).toBe(true);
        expect(
          unscopedParams(action!).includes(param),
          `${key} is scoped now — remove the exemption`,
        ).toBe(true);
      }
    }
  });
});

describe("the club theme cannot inject CSS", () => {
  // saveOrganizationTheme stores a hex a club typed, and the layout renders the
  // theme through dangerouslySetInnerHTML. The hex never reaches the output —
  // themeCss regenerates every value — but both halves of that need pinning.
  const themes = readSource("src", "lib", "themes.ts");
  const layout = readSource("src", "app", "(app)", "layout.tsx");

  it("filters every emitted declaration through a value whitelist", () => {
    expect(themes).toMatch(/SAFE_CSS_VALUE/);
    expect(themes).toMatch(/\.filter\(\(\[, v\]\) => SAFE_CSS_VALUE\.test\(v\)\)/);
  });

  it("renders the theme from themeCss and nothing else", () => {
    // A stylesheet built anywhere but themeCss would skip the whitelist.
    expect(layout).toMatch(/dangerouslySetInnerHTML=\{\{ __html: themeStyleSheet \}\}/);
    expect(layout).toMatch(/const themeStyleSheet = themeCss\(/);
  });

  /**
   * ALL THREE SHELLS, NOT THE ONE THAT WAS REVIEWED.
   *
   * A club's theme is rendered through `dangerouslySetInnerHTML` in three
   * places, and this file pinned the console's. The other two are the PLAYER
   * shell and the public spectator board — the second of which needs no login
   * at all, so an injection there is served to anybody with the link.
   *
   * Both are in fact safe today: each goes through `themeCss`, and `themeCss`
   * filters every declaration through `SAFE_CSS_VALUE`. Nothing is being fixed
   * here. What is being closed is that the test said so about one of the three,
   * which is the shape this codebase keeps finding — a rule checked where it
   * was reported and nowhere else.
   *
   * Checked by SOURCE rather than by rendering, and through `readSource`, which
   * strips comments: the paragraph above names `themeCss` and would otherwise
   * satisfy the assertion on its own.
   */
  const playerShell = readSource("src", "app", "(player)", "layout.tsx");
  const publicBoard = readSource("src", "components", "PublicBoard.tsx");
  const boardService = readSource("src", "lib", "services", "live-board.ts");

  it("holds for the player shell too", () => {
    // Since 2026-09-24 the player shell renders the CLUB'S theme like the console
    // and the public board — colour-changeable from the org console — so a
    // club-typed value could reach it and MUST go through themeCss, whose
    // SAFE_CSS_VALUE filter drops anything the module did not itself generate.
    expect(playerShell).toMatch(/dangerouslySetInnerHTML=\{\{ __html: themeCss\(/);
    const themes = readSource("src", "lib", "themes.ts");
    const fn = themes.slice(themes.indexOf("export function themeCss"));
    expect(fn.slice(0, fn.indexOf("\n}"))).toMatch(/declarations\(themeVarsFor\(/);
  });

  it("and for the public board, whose stylesheet is built one layer away", () => {
    // The page renders a value the SERVICE built, so both halves need saying:
    // a page reading `board.themeStyleSheet` proves nothing on its own.
    expect(publicBoard).toMatch(/dangerouslySetInnerHTML=\{\{ __html: board\.themeStyleSheet \}\}/);
    expect(boardService).toMatch(/themeStyleSheet: themeCss\(/);
  });

  it("and no shell builds a stylesheet any other way", () => {
    /**
     * The absence half, which is the direction that catches a NEW route.
     * `dangerouslySetInnerHTML` is used for four things in this app — the
     * theme, the icon sprite, the landing CSS and the JSON-LD block — and a
     * fifth reached by interpolating anything a club typed is the bug this
     * whole section exists to stop.
     */
    for (const [name, src] of [
      ["player shell", playerShell],
      ["public board", publicBoard],
      ["console layout", layout],
    ] as const) {
      const injections = src.match(/dangerouslySetInnerHTML/g) ?? [];
      expect(injections.length, `${name} grew a second __html`).toBe(1);
    }
  });

  it("validates both colours and the appearance on save", () => {
    const org = stripComments(
      readFileSync(join(ACTIONS_DIR, "organization.ts"), "utf8"),
    );
    const body = org.slice(org.indexOf("export async function saveOrganizationTheme"));
    expect(body).toMatch(/hexToHsl\(themeHex\)/);
    expect(body).toMatch(/hexToHsl\(secondaryHex\)/);
    expect(body).toMatch(/isThemeKey\(themeKey\)/);
    expect(body).toMatch(/SECONDARY_PRESETS\.some/);
    expect(body).toMatch(/isAppearance\(appearance\)/);
    // And it is still an organizer-only write.
    expect(body).toMatch(/org\.canEdit/);
  });
});

/**
 * The helper the IDOR sweep now trusts by name.
 *
 * `isParamScoped` accepts an id as scoped when it is handed to a
 * `require*Access` helper. That is a name vouching for a behaviour, and a name
 * is worth nothing on its own — so the behaviour is pinned here.
 *
 * `requirePotAccess` widened who may write a skins pot: a fourball's own game
 * can be set up by any player in that fourball, without the organizer. That is
 * a deliberate loosening, and it is only safe while all four of these hold. If
 * any one goes, a player can reach another group's money.
 */
describe("requirePotAccess is a real check, not a reassuring name", () => {
  const src = readSource("src", "lib", "services", "game-access.ts");
  const start = src.indexOf("async function requirePotAccess");
  // Bounded by the next top-level declaration rather than by a brace pattern:
  // matching "\n}\n" depends on the file's line endings, and on CRLF it found
  // nothing and silently sliced the body down to one character — a test that
  // passes vacuously is worse than one that fails.
  const after = src.indexOf("\nexport ", start);
  const fn = start === -1 ? "" : src.slice(start, after === -1 ? undefined : after);

  it("exists at all", () => {
    expect(start, "requirePotAccess has been renamed or removed").toBeGreaterThan(-1);
    expect(fn.length).toBeGreaterThan(200);
  });

  it("proves the round belongs to the caller's tournament", () => {
    // Without this the group check below is asked about a stage in somebody
    // else's event, and would happily pass for a group name that matches.
    expect(fn).toMatch(/stageInEvent\(\s*eventId\s*,\s*stageId\s*\)/);
  });

  it("keeps the FIELD's pot organizer-only", () => {
    // An empty groupKey is the tournament's own money. Players get their own
    // group's game, not the club's.
    // A refusal, thrown or returned. The rule ANSWERS rather than throwing —
    // a thrown refusal escaped the server action and reached the browser as a
    // runtime error overlay instead of a sentence — so what is pinned here is
    // that the field's pot is refused at all, not how the refusal travels.
    expect(fn).toMatch(/if\s*\(!key\)\s*(throw|return no\()/);
  });

  it("reads group membership from the tee sheet, never from the caller", () => {
    // The group name arrives over HTTP. What must NOT arrive over HTTP is who
    // is in it — otherwise a caller names any group and claims to be in it.
    expect(fn).toMatch(/parseTeeSheet\(/);
    expect(fn).toMatch(/group\??\.playerIds\.includes\(me\.id\)/);
  });

  it("refuses a named group outright rather than falling through", () => {
    /**
     * THE HOLE THIS PINS, found on 2026-08-25 by game-access.audit.test.ts.
     *
     * The tee-sheet check used to be `if (member) return` and then fall on to
     * the branch that lets anyone start a name NOBODY is in. A group's game
     * that did not exist yet had no entrants, so that branch caught it — and a
     * player in Group 2 could create Group 1's opt-out birdie pot, which
     * enters Group 1 and charges them the stake.
     *
     * So the group branch must END in a throw. A shape check, because the
     * behaviour is asserted against real rows next door and this is the thing
     * that stops the shape quietly coming back.
     */
    const at = fn.indexOf("if (group)");
    expect(at, "the tee-sheet branch must be a closed if (group) { ... }").toBeGreaterThan(-1);
    // Between entering that branch and leaving it, there is a throw.
    const branch = fn.slice(at, fn.indexOf("entrants.size === 0"));
    expect(branch).toMatch(/throw new Error|return no\(/);
  });

  it("resolves the caller from the session, not from a parameter", () => {
    // `me` comes from the signed-in email against this event's players. A
    // playerId parameter here would let anyone act as anyone.
    expect(fn).toMatch(/session\.email/);
    expect(fn).toMatch(/prisma\.player\.findFirst\(/);
    // No playerId PARAMETER. `e.playerId` reading the pot's own entrant rows
    // is the opposite of the danger — a fact from the database rather than a
    // claim from the caller — so the check is for a parameter position.
    expect(fn).not.toMatch(/\(\s*playerId\s*[,:)]/);
  });

  it("is asked before saveSkinsPot says why a round takes no net skins", () => {
    // That refusal names the round and its course. Asked first, it would read them out to anybody
    // who sends another tournament's round id.
    const action = readSource("src", "app", "actions", "skins.ts");
    const from = action.indexOf("export async function saveSkinsPot(");
    const next = action.indexOf("\nexport ", from + 1);
    const save = from === -1 ? "" : action.slice(from, next === -1 ? undefined : next);
    const access = save.indexOf("requirePotAccess(");
    const refusal = save.indexOf("netSkinsRefusal(");
    expect(access, "saveSkinsPot no longer asks who is pressing").toBeGreaterThan(-1);
    expect(refusal, "saveSkinsPot no longer refuses net skins where the card has no stroke index").toBeGreaterThan(-1);
    expect(refusal, "the round is read before we know who is asking").toBeGreaterThan(access);
    // And a refused caller is turned away between the two, not only looked at.
    expect(save.slice(access, refusal)).toMatch(/if \(!access\.ok\)/);
  });
});

/**
 * The third branch of requirePotAccess: a bet that is nobody's group.
 *
 * Six friends across three fourballs agree a game on the first tee. That is
 * neither the club's pot nor any one group's, so it is stored under a name
 * they chose — and the access rule cannot be "is this a tee-sheet group",
 * because it deliberately is not one.
 *
 * The rule is instead about the pot's own membership, and it is pinned here
 * because it is the one place a player can write money into a pot the tee
 * sheet does not vouch for.
 */
describe("an ad-hoc side bet is still somebody's, not everybody's", () => {
  const src = readSource("src", "lib", "services", "game-access.ts");
  const start = src.indexOf("async function requirePotAccess");
  const after = src.indexOf("\nexport ", start);
  const fn = start === -1 ? "" : src.slice(start, after === -1 ? undefined : after);

  it("still resolves the caller from the session before anything else", () => {
    // The ad-hoc branch sits AFTER the caller has been resolved to a real
    // player in this event. Reordering it above that would let a signed-in
    // stranger write a pot in a tournament they are not in.
    const meAt = fn.indexOf("prisma.player.findFirst");
    const adHocAt = fn.indexOf("skinsPot.findMany");
    expect(meAt).toBeGreaterThan(-1);
    expect(adHocAt).toBeGreaterThan(meAt);
  });

  it("checks the pot's own entrants, not the caller's word", () => {
    // Membership of an ad-hoc bet is the entrant rows, read from the database.
    // Across EVERY pot under this name on the round, not the first row found.
    // A name can carry four pots — front and back, gross and net — and
    // deciding access from whichever turned up first answered about a
    // different game than the one being written.
    expect(fn).toMatch(/skinsPot\.findMany/);
    expect(fn).toMatch(/entrants\.has\(me\.id\)/);
  });

  it("leaves an EMPTY pot open, and a populated one closed", () => {
    // The gap between creating a pot and naming its entrants is the one
    // moment nobody is in it. Closing that would make a bet impossible to
    // start; leaving it open once people ARE in it would let anyone re-price
    // or empty somebody else's game.
    expect(fn).toMatch(/entrants\.size === 0/);
    // Refused, thrown or returned — the rule answers rather than throwing so
    // the player gets a sentence rather than a crashed screen.
    // With or without the word that says whose the name is (`whose`, piece D), which a door uses to say the start form's sentence.
    expect(fn).toMatch(
      /(throw new Error|return no)\("Only somebody in this game can change it"(, "not-in-it")?\)/,
    );
  });

  it("bounds the name rather than truncating it", () => {
    // The name is part of a unique key. Silently shortening two different
    // names to the same forty characters would merge two groups' money.
    expect(fn).toMatch(/key\.length > AD_HOC_NAME_MAX/);
    expect(src).not.toMatch(/groupKey.*\.slice\(0, ?AD_HOC_NAME_MAX\)/);
  });
});

/**
 * `venueAsked` is named in `isParamScoped` as a helper that narrows a round's venue, so what it asks is pinned here:
 * `setStageCourse` hands it a course id and a tee id off the wire, and `saveRound` hands it the same two inside `course`.
 * A name is worth nothing on its own. If either question goes, a round can be pointed at another club's par and slope.
 */
describe("venueAsked is a real check, not a reassuring name", () => {
  const src = readSource("src", "lib", "services", "round-venue.ts");
  const start = src.indexOf("export async function venueAsked");
  const after = src.indexOf("\nexport ", start + 1);
  const fn = start === -1 ? "" : src.slice(start, after === -1 ? undefined : after);

  it("exists at all", () => {
    expect(start, "venueAsked has been renamed or removed").toBeGreaterThan(-1);
    expect(fn.length).toBeGreaterThan(200);
  });

  it("asks the ORGANIZATION whether the course is the club's, and refuses when it is not", () => {
    expect(fn).toMatch(/course\.findFirst\(\{\s*where:\s*\{\s*id:\s*courseId,\s*organizationId:\s*at\.organizationId\s*\}/);
    expect(fn).toMatch(/if \(!owned\) return \{ ok: false, error: "That course isn't in this club's library\." \}/);
  });

  it("asks the COURSE played whether the tees are on it, and refuses when they are not", () => {
    expect(fn).toMatch(/const played = courseId \?\? home;/);
    expect(fn).toMatch(/tee\.findFirst\(\{\s*where:\s*\{\s*id:\s*teeId,\s*courseId:\s*played\s*\}/);
    expect(fn).toMatch(/if \(!owned\) return \{ ok: false, error: "Those tees aren't on that course\." \}/);
  });

  it("is the one the two doors ask, before they write", () => {
    const course = readSource("src", "app", "actions", "courses.ts");
    expect(course).toMatch(/venueAsked\(prisma, \{ eventId, organizationId \}, stage, \{ courseId, nine, teeId \}\)/);
    expect(readSource("src", "app", "actions", "rounds.ts")).toMatch(/venueAsked\(prisma, \{ eventId, organizationId: stage\.event\.organizationId \}/);
  });
});

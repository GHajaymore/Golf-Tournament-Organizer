import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, CARD_PARS } from "./rounds-fixture";

/**
 * A TEAM BOARD NEVER SHOWS A FIGURE THE CARD CANNOT SUPPORT (P44-B1b, QA gate on #1528: blockers B1 and B2).
 *
 * A stroke index of 0 is the marker an import stores when the source had pars and no index. A round on such a card can be
 * scored GROSS (Rules of Handicapping 6.2 allocates strokes by the stroke index, and a card without one allocates nothing
 * it can be trusted on). The arithmetic of a side's net is refused ("not known") by the engine; these two walks hold the
 * SCREEN and the ORDER to that refusal, as the secretary who opens the round's board:
 *
 *   B1  a GROSS four-ball on a pars-only card: every side's Net reads a dash, never "0", and two sides level on gross are
 *       still separated by the countback of the gross figure (Committee Procedures 5A(6): last nine, last six, last three,
 *       last hole). A countback that reads the unknown net reads every hole as "not holed out" and leaves them shared.
 *   B2  a NET four-ball on a card with ONE stored 0: the side whose net depends on that hole is not ranked top on the
 *       seventeen holes it can be worked over; its Net reads a dash and it is placed after the sides whose net is known.
 *
 * ── THE HAND WORKING (nothing here is taken from the app's own functions) ────────────────────────────────────────
 * The card, par 71: 4 5 3 4 4 4 3 4 5 | 4 4 3 4 5 4 3 4 4 (front 36, back 35). Four-ball at stroke play is 85% of each
 * player's own course handicap, taken of the EXACT figure and rounded ONCE (Rules of Handicapping 6.2a, Appendix C).
 * The seeded players have no tees, so a course handicap is the index itself.
 *
 * B1 (gross; pars-only card). The better ball per hole counts; the lower of the two grosses.
 *   Zz Whites: the first ball is par on every hole but a bogey on 9 and a birdie on 18: front 37, back 34, gross 71.
 *   Zz Blues:  par but a birdie on 1 and a bogey on 10: front 35, back 36, gross 71.   (their partners are par+2 throughout)
 *   Level on 71. Countback on the last nine: Whites 34 against Blues 36, the lower wins: Whites 1st, Blues 2nd.
 *   The sides are NAMED so the alphabet puts Blues first: a board that did not countback would print Blues first and
 *   both on "T1". Playing handicaps (85%): Whites 14.6 -> 12.41 -> 12 and 7.3 -> 6.205 -> 6; Blues 11.2 -> 9.52 -> 10
 *   and 9.9 -> 8.415 -> 8: every ball takes strokes, and with no index none can be dealt, so no net exists: "-".
 *
 * B2 (net; stroke index 1..17 with hole 16 stored 0, the 18 that was there removed).
 *   Zz Lone: balls of 18.4 and 7.3. 18.4 x 0.85 = 15.64 -> 16 (rounding 18.4 to 18 first gives 15.3 -> 15, a stroke
 *   short, so a board taking it the wrong way is also told apart); 7.3 x 0.85 = 6.205 -> 6. Both score 5 on every hole.
 *   The 16-ball takes a stroke on every hole of index 1..16; the 6-ball only on 1..6, a subset. Over the 17 holes whose
 *   index is known: 16 holes at net 4 and hole 7 (index 17, no stroke) at net 5 = 69 over 17 holes, against a gross of 90.
 *   Hole 16 has NO index, so its net cannot be worked: the side's net is not known. (The card as first printed, index 18
 *   on it, would give 90 - 16 = 74: the figure the app must not guess at.)
 *   Zz Scratch: two balls of 0.0, so no strokes and NO need of an index. First ball par on every hole but a bogey on 1:
 *   gross 72 = net 72. Second ball par+1 throughout.
 *   Order by the Rules: the side whose net is KNOWN, 72, first on the board with place 1; Zz Lone's 69 over 17 holes is
 *   no score and must not place it above that. (Alphabetically Lone is first, and its partial total is lower than 72,
 *   so only a board that ranks on the partial total or on the name puts Lone on top.)
 *
 * Fixture: a throwaway club per walk (`zz-tub-*`), invented names, `@example.invalid`, dropped in a `finally`.
 */

// An exact cell, and not a hyphen: the board draws a dash, and a bare "-" must never pass for one beside a negative figure.
const DASH = /^[–—]$/;
const DESKTOP = "desktop";
/** The Net column's own figure for a side that nobody could work, whichever dash the screen draws. */
const dashed = (cell: string | undefined) => DASH.test((cell ?? "").trim());

type Row = { place: string; side: string; holes: string; gross: string; net: string };

/** The round's board as drawn: one object per side, in the order the page prints them. */
async function boardRows(page: Page, path: string): Promise<Row[]> {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  const table = page.locator("main table", { has: page.locator("th", { hasText: /^net$/i }) }).first();
  await expect(table, `no table with a Net column at ${path}`).toBeVisible();
  const heads = (await table.locator("thead th").allInnerTexts()).map((h) => h.trim().toLowerCase());
  const cells = await table.locator("tbody tr").evaluateAll((trs) =>
    trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => ((td as HTMLElement).innerText ?? "").trim().split("\n")[0].trim())),
  );
  const col = (name: string) => heads.findIndex((h) => h === name);
  for (const need of ["#", "side", "holes", "gross", "net"]) {
    expect(col(need), `the board's headings were ${JSON.stringify(heads)}`).toBeGreaterThanOrEqual(0);
  }
  return cells.map((r) => ({ place: r[col("#")], side: r[col("side")], holes: r[col("holes")], gross: r[col("gross")], net: r[col("net")] }));
}

/** A four-ball round with two sides of two, a card, and every ball's strokes in. */
async function build(
  mark: string,
  o: {
    basis: "gross" | "net";
    strokeIndex: number[];
    /** How many rounds, each with the same pairs and the same cards (2 for the pair totals). Default 1. */
    rounds?: number;
    sides: { name: string; balls: { index: number; strokes: number[] }[] }[];
  },
) {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const made = await makeEvent(club, "Pairs", {
    status: "live",
    stages: Array.from({ length: o.rounds ?? 1 }, () => ({ type: "Stroke Play Round", format: "Four-Ball", scoringBasis: o.basis })),
    players: 4,
    event: { customStrokeIndex: JSON.stringify(o.strokeIndex) },
  });
  for (const st of made.stages) await prisma.stage.update({ where: { id: st.id }, data: { lineupPublished: true } });
  let next = 0;
  const sideRows: { name: string; balls: { index: number; strokes: number[] }[]; players: typeof made.players }[] = [];
  for (const s of o.sides) {
    const members = s.balls.map((b) => ({ player: made.players[next++], ...b }));
    for (const m of members) await prisma.player.update({ where: { id: m.player.id }, data: { handicap: m.index } });
    sideRows.push({ name: s.name, balls: s.balls, players: members.map((m) => m.player) });
  }
  for (const stage of made.stages) {
    for (const [seed, s] of sideRows.entries()) {
      const team = await prisma.team.create({
        data: {
          eventId: made.event.id,
          stageId: stage.id,
          name: s.name,
          seed: seed + 1,
          members: { create: s.players.map((p, position) => ({ playerId: p.id, position })) },
        },
      });
      for (const [i, p] of s.players.entries()) {
        await prisma.teamScorecard.create({
          data: { eventId: made.event.id, stageId: stage.id, teamId: team.id, playerId: p.id, strokes: JSON.stringify(s.balls[i].strokes) },
        });
      }
    }
  }
  return { club, eventId: made.event.id, stageId: made.stages[0].id, stageIds: made.stages.map((st) => st.id), players: made.players };
}

const PARS = CARD_PARS;
/** Par on every hole, with these holes (1-based) moved by the given strokes. */
const parWith = (moves: Record<number, number>) => PARS.map((p, i) => p + (moves[i + 1] ?? 0));
const parPlus = (n: number) => PARS.map((p) => p + n);

test.afterAll(async () => {
  await prisma.$disconnect();
});

test("a gross four-ball on a pars-only card: every Net is a dash, never 0, and the sides level on gross are split by countback", async ({
  page, context, baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== DESKTOP, "one size: the figures do not depend on the width");
  test.setTimeout(120_000);
  const MARK = "zz-tub-gross";
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  try {
    // The pars-only card: eighteen stored zeros (what an import with pars and no index leaves).
    const built = await build(MARK, {
      basis: "gross",
      strokeIndex: new Array(18).fill(0),
      sides: [
        // Named so that the ALPHABET puts Blues first: the countback is what must put Whites there.
        { name: "Zz Blues", balls: [{ index: 11.2, strokes: parWith({ 1: -1, 10: 1 }) }, { index: 9.9, strokes: parPlus(2) }] },
        { name: "Zz Whites", balls: [{ index: 14.6, strokes: parWith({ 9: 1, 18: -1 }) }, { index: 7.3, strokes: parPlus(2) }] },
      ],
    });
    // CONTROL: the hand working above is of THIS card and these cards.
    expect(PARS.reduce((a, b) => a + b, 0), "the fixture's par is not the 71 the hand working uses").toBe(71);
    const ev = await prisma.event.findUniqueOrThrow({ where: { id: built.eventId }, select: { customStrokeIndex: true } });
    expect(JSON.parse(ev.customStrokeIndex), "the card is not pars-only").toEqual(new Array(18).fill(0));

    await signIn(context, baseURL!, built.club, built.eventId);
    const rows = await boardRows(page, `/leaderboard?round=${built.stageId}`);
    expect(rows, `the board was ${JSON.stringify(rows)}`).toHaveLength(2);

    // Both sides are level on gross, 71: the board is reading the cards at all.
    expect(rows.map((r) => r.gross), "gross of each side").toEqual(["71", "71"]);
    expect(rows.map((r) => r.holes), "holes of each side").toEqual(["18", "18"]);

    // B1, the screen: no net can be worked without an index, and the board says so rather than "0" (or any figure).
    for (const r of rows) {
      expect(dashed(r.net), `${r.side}: the Net column printed "${r.net}" where no net can be worked`).toBe(true);
    }

    // B1, the order: the last nine decides (Whites 34, Blues 36), though the name would put Blues first.
    expect(rows.map((r) => r.side), "sides in the order printed").toEqual(["Zz Whites", "Zz Blues"]);
    expect(rows.map((r) => r.place), "places: separated by the countback, not shared").toEqual(["1", "2"]);

    // R1, the player's own Today screen: a member of the Blues side (the first ball of the first side).
    // Hand working: Blues' better ball is 71 gross over 18 holes (above) and no net exists, so the line must read
    // "71 gross, — net" and never "0 net" (what a side with no worked net prints if the flag is not read).
    const member = await memberSession(built.eventId, `${MARK}-p0@example.invalid`, built.players[0].name);
    await prisma.user.update({ where: { id: member.userId }, data: { emailVerifiedAt: new Date() } });
    const phone = await context.browser()!.newContext({ baseURL });
    try {
      await signInWith(phone, baseURL!, member.session, built.eventId);
      const me = await phone.newPage();
      watchPageErrors(me, errors, "member");
      await me.goto(`/me?bust=${Date.now()}`);
      const line = me.locator("p", { hasText: /Round complete · / }).first();
      await expect(line, "the player's Today line for their side").toBeVisible();
      const said = (await line.innerText()).replace(/\s+/g, " ");
      expect(said, `the player's line was "${said}"`).toContain("71 gross, — net");
      expect(said, `the player's line was "${said}"`).not.toMatch(/\b0 net/);
    } finally {
      await phone.close();
    }

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(MARK);
  }
});

test("a net four-ball on a card with one stored 0: the side that needs the missing hole is not ranked top, and its Net is a dash", async ({
  page, context, baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== DESKTOP, "one size: the figures do not depend on the width");
  test.setTimeout(120_000);
  const MARK = "zz-tub-net";
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  try {
    // Hole 16 held the index 18; it is the one stored 0, so the indexes present are 1..17.
    const strokeIndex = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 0, 10, 14];
    const built = await build(MARK, {
      basis: "net",
      strokeIndex,
      sides: [
        // "Lone" sorts BEFORE "Scratch": a board ranking on the name, or on the 69 over 17 holes, puts it on top.
        { name: "Zz Lone", balls: [{ index: 18.4, strokes: new Array(18).fill(5) }, { index: 7.3, strokes: new Array(18).fill(5) }] },
        { name: "Zz Scratch", balls: [{ index: 0, strokes: parWith({ 1: 1 }) }, { index: 0, strokes: parPlus(1) }] },
      ],
    });
    // CONTROL: one 0 and seventeen real indexes, so the fixture is the card the hand working is of.
    const ev = await prisma.event.findUniqueOrThrow({ where: { id: built.eventId }, select: { customStrokeIndex: true } });
    const stored = JSON.parse(ev.customStrokeIndex) as number[];
    expect(stored.filter((n) => n === 0), "the card holds more or fewer than one stored 0").toHaveLength(1);
    expect([...stored].sort((a, b) => a - b).slice(1), "the other seventeen are 1..17").toEqual(Array.from({ length: 17 }, (_, i) => i + 1));

    await signIn(context, baseURL!, built.club, built.eventId);
    const rows = await boardRows(page, `/leaderboard?round=${built.stageId}`);
    expect(rows, `the board was ${JSON.stringify(rows)}`).toHaveLength(2);
    const lone = rows.find((r) => r.side === "Zz Lone")!;
    const scratch = rows.find((r) => r.side === "Zz Scratch")!;
    expect(lone && scratch, `the board was ${JSON.stringify(rows)}`).toBeTruthy();

    // The side whose net is KNOWN: no strokes, 72 gross is 72 net, and it is first (the Rules' order: 72 against an
    // unknown, which is not a score that can beat it).
    expect(scratch.gross, "Scratch's gross").toBe("72");
    expect(scratch.net, "Scratch's net: no strokes to deal, so the gross").toBe("72");
    expect(scratch.place, "the side whose net is known is first").toBe("1");
    expect(rows[0].side, `the board printed ${JSON.stringify(rows.map((r) => r.side))}`).toBe("Zz Scratch");

    // B2: the side that needs hole 16's index. It played all eighteen holes, gross 90 (better ball 5 on each).
    expect(lone.gross, "Lone's gross is known and shown").toBe("90");
    expect(dashed(lone.net), `Lone's Net printed "${lone.net}": a figure over seventeen holes, or a guess at the eighteenth`).toBe(true);
    expect(lone.place, "Lone was placed on a net that cannot be worked").not.toMatch(/^T?1$/);
    expect(lone.net, "Lone's net is the partial 69").not.toBe("69");

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(MARK);
  }
});

test("a net four-ball over two rounds on a card with one stored 0: the pair totals leave the partial side unplaced, every figure a dash", async ({
  page, context, baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== DESKTOP, "one size: the figures do not depend on the width");
  test.setTimeout(150_000);
  const MARK = "zz-tub-total";
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  try {
    // R2. The B2 card and the B2 pairs, played twice (same card, same cards in each round).
    // Hand working per round (as the walk above): Zz Scratch 72 gross = 72 net, ranked; Zz Lone 90 gross, net unknown
    // (hole 16 has no index). Over two rounds Scratch totals 72 + 72 = 144 and is placed 1st; Lone's round cells, total
    // and to-par are all unknown and it has no place. Two 69s over 17 holes (138) would be lower than 144 and would put
    // Lone first if the totals read the partial figure.
    const strokeIndex = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 0, 10, 14];
    const loneBall = new Array<number>(18).fill(5);
    const built = await build(MARK, {
      basis: "net",
      strokeIndex,
      rounds: 2,
      sides: [
        { name: "Zz Lone", balls: [{ index: 18.4, strokes: loneBall }, { index: 7.3, strokes: loneBall }] },
        { name: "Zz Scratch", balls: [{ index: 0, strokes: parWith({ 1: 1 }) }, { index: 0, strokes: parPlus(1) }] },
      ],
    });
    // CONTROL: the cards sum to what the working uses (Scratch's first ball 72, Lone's 90), and there are two rounds.
    expect(parWith({ 1: 1 }).reduce((a, b) => a + b, 0), "Scratch's first ball").toBe(72);
    expect(loneBall.reduce((a, b) => a + b, 0), "Lone's ball").toBe(90);
    expect(built.stageIds, "two rounds").toHaveLength(2);

    await signIn(context, baseURL!, built.club, built.eventId);
    await page.goto(`/leaderboard?round=${built.stageId}&bust=${Date.now()}`);
    const heading = page.getByRole("heading", { name: /^Total over 2 rounds$/ });
    await expect(heading, "the pair totals table is drawn").toBeVisible();
    const table = page.locator("div.card", { has: heading }).locator("table").first();
    await expect(table).toBeVisible();
    const heads = (await table.locator("thead th").allInnerTexts()).map((h) => h.trim().toLowerCase());
    const cells = await table.locator("tbody tr").evaluateAll((trs) =>
      trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => ((td as HTMLElement).innerText ?? "").trim().split("\n")[0].trim())),
    );
    expect(heads, "the totals' headings").toEqual(["#", "side", "r1", "r2", "total", "to par"]);
    expect(cells, `the totals were ${JSON.stringify(cells)}`).toHaveLength(2);
    const [first, second] = cells;

    // The side whose figures are known: first, placed 1, rounds 72 and 72, total 144.
    expect(first[1], `the totals were ${JSON.stringify(cells)}`).toBe("Zz Scratch");
    expect(first[0], "Scratch's place").toBe("1");
    expect(first.slice(2, 5), "Scratch's R1, R2 and total").toEqual(["72", "72", "144"]);

    // R2: the partial side follows, unplaced, and every figure of it is a dash.
    expect(second[1], "the partial side follows").toBe("Zz Lone");
    for (const [i, name] of [[0, "place"], [2, "R1"], [3, "R2"], [4, "total"], [5, "to par"]] as const) {
      expect(DASH.test(second[i]), `Lone's ${name} cell was "${second[i]}"`).toBe(true);
    }

    // R3, the week sheet, is not walked: it needs a club league week, which this fixture has not got.
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await dropClub(MARK);
  }
});

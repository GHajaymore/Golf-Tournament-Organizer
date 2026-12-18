/**
 * A CLUB TO WALK AROUND IN.
 *
 * Seeds ONE invented club into the DEVELOPMENT database with a full roster and
 * ELEVEN tournaments covering as many permutations as the app has: a live net
 * medal with a published draw and a part-finished card, a completed gross
 * championship with a cut and prizes, a live knockout with a drawn bracket, a
 * weekly league with rounds behind and ahead of today, a four-ball and a
 * foursomes round finishing away at a second course, a nine-hole Stableford,
 * three tournaments still taking entries — one the player is OUT of, one where
 * they are on the waiting list, and one where they are IN and no round exists
 * yet — a draft with nothing in it, and a festival of every other format.
 *
 * The count has been wrong here twice, which is its own small lesson: this
 * block is the first thing anybody reads about the fixture, and a fixture is
 * only useful to the extent its description is true.
 *
 * WHY IT IS NOT THE E2E FIXTURE. `e2e/fixture.mjs` is shaped for assertions —
 * four players, one round, one of each card state — and every screen the suite
 * renders, it renders in that one state. This is the opposite trade: nothing
 * here is asserted on, so it is free to be BROAD. It exists so the player
 * screens and the money screens can be walked against data that looks like a
 * club's, which is the one instrument CLAUDE.md says finds the class of defect
 * no test can — two screens answering the same question with different numbers.
 *
 * It must never collide with the e2e fixture. That marks its rows `zz-e2e…`
 * and deletes everything with that prefix when it runs; this marks its rows
 * `zz-club` and deletes only those. The two can sit in the same database and
 * neither teardown reaches the other's rows.
 *
 *   PATH="/c/Program Files/nodejs:$PATH"
 *   node --env-file=.env scripts/seed-club.mjs
 *   node --env-file=.env scripts/seed-club.mjs --teardown
 *
 * Seeding TEARS DOWN FIRST, so running it twice is the same as running it once.
 *
 * Invented people only: names that are nobody's, `@example.invalid` addresses,
 * and a club that does not exist. Hard rule 2 — the repository is public.
 */
import { PrismaClient } from "@prisma/client";
import { createHmac } from "node:crypto";
import { basename } from "node:path";
import { runMark } from "./run-mark.mjs";
import { signedInNow } from "./session-cookie.mjs";

/**
 * The mark every row carries. Organization, every event, both courses and
 * every user email begin with it, so teardown can find all of it by prefix and
 * a human reading the database can tell at a glance that none of it is real.
 *
 * PER WORKTREE, like every other fixture in this repo, because `seed()` OPENS
 * by deleting everything that starts with it. A fixed string means two
 * checkouts on one machine wipe each other's rows mid-run, and the resulting
 * cascade reads exactly like the dead-server signature CLAUDE.md documents —
 * see `scripts/run-mark.mjs` for the measurement.
 *
 * This file first carried the bare string on the reasoning that a playground
 * somebody leaves in place has no concurrent RUNS to race. That is wrong in
 * the direction that costs most: the race is not between two seeds, it is
 * between one seed's opening delete and another worktree's data sitting there
 * already. `fixtures-do-not-collide.test.ts` sweeps every seeder in `scripts`
 * and `e2e` for exactly this and is why the argument did not survive.
 *
 * Still begins `zz-club`, so it is recognisable as a fixture at a glance and a
 * deliberate sweep can still find every worktree's rows.
 */
const MARK = runMark("zz-club");

/**
 * THE ONE THING THIS MUST NEVER DO IS WRITE TO PRODUCTION.
 *
 * Hard rule 1: a seed pointed at an event holding real people cannot be undone
 * from here. Checked on the HOST, because a password or a database name may
 * contain the word "localhost" and must not be what satisfies this. Modelled
 * on `scripts/look-at-screens.mjs`, deliberately — one copy of a refusal that
 * two scripts disagree about is worse than two identical ones.
 */
function refuseNonLocal() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url) throw new Error("No DATABASE_URL — run with --env-file=.env");

  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    throw new Error("DATABASE_URL is not a URL this script can read the host from. Refusing.");
  }

  const local = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  if (!local) {
    throw new Error(
      `Refusing to touch a database at "${host}". This seeds and deletes rows and is for the ` +
        `development database only — see hard rule 1 in CLAUDE.md.`,
    );
  }
}

/** The same signing scheme `src/lib/auth.ts` uses, so the cookies it prints work. */
const sign = (v) => {
  const secret = process.env.AUTH_SECRET ?? "dev-secret";
  return `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
};

/**
 * WHERE THE SEEDED CLUB IS (2026-10-11) — and so which day is its today.
 *
 * Empty unless `E2E_TZ` names a zone: the club then has no zone of its own and
 * its day is this machine's, as every club's was before the setting existed.
 *
 * With `E2E_TZ=Pacific/Auckland` the club IS in Auckland, and every date below
 * is counted from Auckland's today — a day ahead of a server in New York for
 * most of the working day. That is the state production is always in (the
 * server on UTC, the club somewhere else) and the one no fixture could reach:
 * the server and the club were one machine, so "today's round" was today on
 * both whatever the code asked.
 */
const CLUB_ZONE = process.env.E2E_TZ ?? "";

/**
 * WHICH COUNTRY THE SEEDED CLUB IS IN (2026-10-13).
 *
 * It has always been a Scottish club: pounds, British dates, "fourball" and
 * "medal". So every walk of every screen was a walk of an international club,
 * and nothing had ever opened the app as the club most of its first customers
 * will be — American, in dollars, with the month first. The country decides
 * the currency, how a date and an amount are written, and which of golf's two
 * vocabularies a screen speaks, on every screen at once.
 *
 * `E2E_CLUB=us` seeds the same club in Indiana; `in`, `ie`, `za`, `au` and
 * `jp` put it in five more of the countries the landing page names; `ca`, `nz`,
 * `kr`, `de` (and, by hand, `es`, `th`, `ae`) came on 2026-12-11. Unset, it
 * is in Scotland, as it was.
 */
const PLACES = {
  gb: { city: "Kirkintilloch", country: "GB", currency: "GBP", currencySymbol: "£", locale: "en-GB" },
  us: { city: "Carmel", country: "US", currency: "USD", currencySymbol: "$", locale: "en-US" },
  in: { city: "Pune", country: "IN", currency: "INR", currencySymbol: "₹", locale: "en-IN" },
  ie: { city: "Kilkenny", country: "IE", currency: "EUR", currencySymbol: "€", locale: "en-IE" },
  za: { city: "Stellenbosch", country: "ZA", currency: "ZAR", currencySymbol: "R", locale: "en-ZA" },
  au: { city: "Ballarat", country: "AU", currency: "AUD", currencySymbol: "$", locale: "en-AU" },
  jp: { city: "Karuizawa", country: "JP", currency: "JPY", currencySymbol: "¥", locale: "ja-JP" },
  // Added 2026-12-11 (international readiness). `ca`, `nz`, `kr` and `de` are the four new test countries; `es`, `th`
  // and `ae` are for runs by hand only (no ABROAD row). Every town is invented. The seed writes no phone number or
  // postcode, so there is no shape to keep here; the dollar of Canada and of New Zealand is "$" in its own language.
  ca: { city: "Elmbrook Bay", country: "CA", currency: "CAD", currencySymbol: "$", locale: "en-CA" },
  nz: { city: "Tarawhiti", country: "NZ", currency: "NZD", currencySymbol: "$", locale: "en-NZ" },
  kr: { city: "Haneulgol", country: "KR", currency: "KRW", currencySymbol: "₩", locale: "ko-KR" },
  de: { city: "Lindenrode", country: "DE", currency: "EUR", currencySymbol: "€", locale: "de-DE" },
  es: { city: "Olmedales", country: "ES", currency: "EUR", currencySymbol: "€", locale: "es-ES" },
  th: { city: "Ban Suan Rim", country: "TH", currency: "THB", currencySymbol: "฿", locale: "th-TH" },
  ae: { city: "Wadi Noor", country: "AE", currency: "AED", currencySymbol: "AED", locale: "en-AE" },
};
const CLUB_PLACE = PLACES[(process.env.E2E_CLUB ?? "gb").toLowerCase()];
if (!CLUB_PLACE) throw new Error(`E2E_CLUB=${process.env.E2E_CLUB} is not a country the seed knows: ${Object.keys(PLACES).join(", ")}`);

/** A moment in the club's today, by this machine's getters — noon, so no date arithmetic below can cross a midnight. */
const clubNoon = () => {
  if (!CLUB_ZONE) {
    const t = new Date();
    t.setHours(12, 0, 0, 0);
    return t;
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: CLUB_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  return new Date(Number(parts.year), Number(parts.month) - 1, Number(parts.day), 12);
};

/**
 * A calendar day N days from today, as the yyyy-mm-dd the app stores.
 *
 * Relative rather than fixed for the same reason the e2e fixture's is: the
 * availability calendar's whole job is to split a season around TODAY, and
 * hard-coded dates stop exercising that split the moment they all fall into
 * the past.
 */
const dayOffset = (n) => {
  const t = clubNoon();
  t.setDate(t.getDate() + n);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
};

/**
 * Days from today to a given weekday, counted from the most recent one STRICTLY
 * BEFORE today: `onWeekday(4, 0)` is last Thursday, `onWeekday(4, 1)` the
 * Thursday after it. (0 = Sunday … 6 = Saturday.)
 *
 * The Thursday league was dated with fixed offsets from the seed day — played
 * weeks 28/21/14/7 days back, the rest 3/10/17 ahead — so seeded on a Tuesday
 * its weeks fell on Tuesdays and Fridays, and "Thursday Evening League, Fri
 * 2 Oct" is the first thing a golfer reads (found by the site session,
 * 2026-09-29). A named day has to BE that day, whichever day the seed runs.
 */
const onWeekday = (dow, weeksAfterLast) => {
  const back = (clubNoon().getDay() - dow + 7) % 7 || 7;
  return -back + 7 * weeksAfterLast;
};

/**
 * The Festival of Formats' days: one round a day from twenty days back,
 * stepping over Thursdays. It runs eleven days, so on consecutive days it
 * always crossed the league's night and put the same members down for two
 * events at once on the player's calendar.
 */
const festivalDays = (n) => {
  const days = [];
  for (let d = -20; days.length < n; d++) {
    const t = clubNoon();
    t.setDate(t.getDate() + d);
    if (t.getDay() !== 4) days.push(d);
  }
  return days;
};

/**
 * A seeded generator, so two runs produce the same club.
 *
 * Scores that move between runs make "did that number change because of my
 * edit?" unanswerable, which is the only question this data exists to support.
 */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* ------------------------------------------------------------------ courses */

/**
 * The 18-hole championship card. Par 71 — two par 3s and two par 5s a side,
 * with the back nine one shot shorter, which is an ordinary parkland routing
 * and not the flat 4s a fixture reaches for. A flat card cannot tell a birdie
 * pot from an eagle pot.
 */
const PARS_18 = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI_18 = [5, 11, 17, 1, 9, 3, 15, 7, 13, 6, 2, 18, 4, 12, 8, 16, 10, 14];
/**
 * THE LADIES' CARD: the same holes, the 441-yard 4th a par 5 from the Reds, so par 72. The Red set
 * carries it as its own card (`Tee.pars`), and its par is that card's (GP-1a): a par-72 set on a par-71
 * course, so Rule 6.2b gives a woman on it the stroke for tees of a higher par.
 */
const PARS_18_RED = PARS_18.map((p, i) => (i === 3 ? 5 : p));
const YARDS_18 = [389, 512, 168, 441, 402, 417, 154, 398, 527, 411, 436, 171, 448, 533, 385, 162, 407, 394];

/**
 * A SECOND COURSE, AND A DIFFERENT SHAPE OF ONE: nine holes, executive length,
 * three par 3s and no par 5 at all. Par 31.
 *
 * Here so a nine-hole round and an away round are both walkable. CLAUDE.md's
 * card rules are explicit that a par range assuming a regulation course makes
 * a real golf course unstorable, and the only way to keep finding that is to
 * hold one that is not regulation.
 */
const PARS_9 = [4, 3, 4, 3, 4, 4, 3, 4, 3];
const SI_9 = [3, 9, 1, 7, 5, 2, 8, 4, 6];
const YARDS_9 = [331, 152, 298, 141, 312, 356, 128, 287, 165];

/* ------------------------------------------------------------------- people */

/**
 * THIRTY-SIX INVENTED MEMBERS, awkward in the ways real rosters are.
 *
 * Two of them are long and carry an accent, a curly apostrophe (U+2019) and a
 * hyphen, for the reason `e2e/fixture.mjs` sets out at length above its own
 * names: a player's name is rendered in the TIGHTEST column in the app, and a
 * roster where every name is ten ASCII characters certifies a layout nobody
 * has stressed and an encoding nobody has exercised. The others stay ordinary
 * on purpose — a field where EVERY name is long tests the wide case and quietly
 * stops testing the common one.
 *
 * `handicapSource: "none"` on three of them is the state `upsertMember` writes
 * for a club playing off association indexes, where the stored 0 must NOT be
 * printed as a scratch handicap. One genuine scratch player sits beside them so
 * "no index" cannot be implemented by hiding every zero.
 *
 * Index 0 is the signed-in player. Everything below refers to members by index.
 */
const ROSTER = [
  ["Séamus O’Halloran-Whyte", 8.4, "male", "White", "manual"],
  ["Bernadette Ní Mhuirthile-Ó Cadhla", 21.7, "female", "Red", "manual"],
  ["Toby Marchetti", 2.1, "male", "Blue", "manual"],
  ["Dilip Ranganathan", 11.3, "male", "White", "manual"],
  ["Hattie Mwangi", 16.8, "female", "Red", "manual"],
  ["Gordon Pyle", 0, "male", "Blue", "manual"],
  ["Nkechi Obioma", 5.6, "female", "Red", "manual"],
  ["Rafe Sandoval", 13.9, "male", "White", "manual"],
  ["Lena Kowalczyk", 19.2, "female", "Red", "manual"],
  ["Desmond Achterberg", 7.5, "male", "White", "manual"],
  ["Marnie Colquhoun", 24.6, "female", "Red", "manual"],
  ["Hiroshi Tanabe", 3.8, "male", "Blue", "manual"],
  ["Padraig Lunt", 9.1, "male", "White", "manual"],
  ["Odette Brissaud", 14.4, "female", "Red", "manual"],
  ["Kwame Asantewaa", 6.2, "male", "Blue", "manual"],
  ["Greta Lindqvist", 17.5, "female", "Red", "manual"],
  ["Wallace Ferrity", 12.0, "male", "White", "manual"],
  ["Noor Al-Rashidi", 10.7, "female", "Red", "manual"],
  ["Elias Wardlow", 1.4, "male", "Blue", "manual"],
  ["Priyanka Venkataraman", 22.9, "female", "Red", "manual"],
  ["Cormac Threlfall", 15.1, "male", "White", "manual"],
  ["Ysabel Montoya", 8.8, "female", "Red", "manual"],
  ["Brendan Quiggin", 18.3, "male", "White", "manual"],
  ["Fumiko Shirakawa", 4.5, "female", "Blue", "manual"],
  ["Angus Petrie", 20.6, "male", "White", "manual"],
  ["Tallulah Ngata", 12.7, "female", "Red", "manual"],
  ["Ivo Dragunov", 6.9, "male", "Blue", "manual"],
  ["Mairead Feeny", 26.4, "female", "Red", "manual"],
  ["Oswin Brackley", 9.7, "male", "White", "manual"],
  ["Chidi Nwachukwu", 3.2, "male", "Blue", "manual"],
  ["Rosalind Vane", 23.1, "female", "Red", "manual"],
  ["Barnaby Illingworth", 14.9, "male", "White", "manual"],
  // A genuine scratch player, so "no index" cannot be implemented by hiding
  // every zero — the direction a careless fix breaks.
  ["Pat Scarth", 0, "male", "Blue", "manual"],
  // Three with no index of their own: the club plays them off an association
  // number and nobody has claimed a figure. The stored 0 must never print.
  ["Wilhelmina Oyelaran", 0, "female", "Red", "none"],
  ["Ruaridh Strachan", 0, "male", "White", "none"],
  ["Jocasta Pemberton-Vale", 0, "female", "Red", "none"],
];

const emailFor = (i) => `${MARK}-m${String(i).padStart(2, "0")}@example.invalid`;

/* ------------------------------------------------------------------- cards  */

/**
 * A card, gross, from a player's handicap.
 *
 * THE HANDICAP SHIFTS THE DISTRIBUTION, NOT EVERY HOLE. The first version of
 * this subtracted a stroke per hole for the better players, and the first
 * screen it was rendered on read "-14" beside a name — a fourteen-under gross
 * round, on a board a person is supposed to look at and believe. A flat offset
 * is not a better golfer, it is a different par.
 *
 * The three rows are birdie / par / bogey thresholds; anything above is a
 * double. They come out at roughly +4, +13 and +20 gross over eighteen, which
 * is what a 5, a 14 and a 22 actually shoot — so the NET board compresses and
 * the GROSS board does not, and the two screens can be read against each
 * other, which is the whole reason this data exists.
 */
/*
 * AND THE SCORE FOLLOWS THE HANDICAP, or every net board is a fantasy
 * (2026-09-29). The rows above topped out near +20 whatever the handicap, so a
 * 24-index member shot a 20-handicapper's round and the public medal board led
 * at -18 net with a Stableford night won on 47 points — the website session
 * could not put either on the front page, and a club secretary would not
 * believe them.
 *
 * So the card is built to a TOTAL: about the player's course handicap plus two
 * or three over par, with a spread of a few shots either way — which is what a
 * club field actually returns, so a medal is led at around -4 to -6 net and a
 * Stableford night won in the high thirties. Better players make a birdie or
 * two; nobody takes worse than a triple on a hole. Scaled to the holes played,
 * so a nine is half a round.
 */
function cardFor(pars, rand, handicap) {
  const scale = pars.length / 18;
  const spread = Math.round((rand() + rand() + rand() - 1.5) * 4);
  let target = Math.round((handicap * 1.1 + 2) * scale + spread * Math.sqrt(scale));
  const birdies = Math.max(
    target < 0 ? -target : 0,
    handicap < 5 ? 2 + Math.floor(rand() * 2) : handicap < 12 ? Math.floor(rand() * 2) + (rand() < 0.3 ? 1 : 0) : rand() < 0.25 ? 1 : 0,
  );
  const swings = pars.map(() => 0);
  for (let b = 0; b < birdies; b += 1) {
    const h = Math.floor(rand() * pars.length);
    if (swings[h] === 0) swings[h] = -1;
  }
  let owed = target - swings.reduce((a, s) => a + s, 0);
  let guard = 0;
  while (owed > 0 && guard < 2000) {
    guard += 1;
    const h = Math.floor(rand() * pars.length);
    if (swings[h] >= 0 && swings[h] < 3) {
      swings[h] += 1;
      owed -= 1;
    }
  }
  return pars.map((par, h) => Math.max(2, par + swings[h]));
}

/**
 * Truncate a match transcript at the hole it was actually decided on.
 *
 * `matrix.test.ts` records two fixtures that encoded matches which cannot
 * happen — five up with four to play, and then four more holes — so a
 * generator that just fills eighteen results produces data the rules forbid.
 * This walks the holes and nulls everything after the match is over, which is
 * what a card of a 5&4 looks like.
 */
function legalMatch(results, total) {
  const out = new Array(total).fill(null);
  let lead = 0;
  for (let i = 0; i < total; i += 1) {
    const r = results[i % results.length];
    out[i] = r;
    if (r === "A") lead += 1;
    else if (r === "B") lead -= 1;
    const remaining = total - (i + 1);
    if (Math.abs(lead) > remaining) break;
  }
  return JSON.stringify(out);
}

/* ----------------------------------------------------------------- teardown */

/**
 * Everything this script made, and nothing else.
 *
 * Organization cascades to its events, courses, roster and threads, and each
 * event cascades to its players, rounds, cards, matches, teams and money — so
 * the organization delete does most of it. Events and courses are still
 * deleted BY NAME first, so a half-finished run whose organization row is
 * already gone still cleans up rather than leaving orphans behind for somebody
 * to mistake for real.
 */
export async function teardown() {
  // Checked HERE, not only in main(): the browser suite imports seed() and
  // teardown() directly, and a guard a caller must remember to run first is a
  // guard that will be forgotten.
  refuseNonLocal();
  const prisma = new PrismaClient();
  try {
    const events = await prisma.event.findMany({
      where: { name: { startsWith: MARK } },
      select: { id: true },
    });
    const ids = events.map((e) => e.id);
    if (ids.length) {
      for (const model of ["scorecard", "match", "player", "stage", "account", "eventCourse"]) {
        await prisma[model].deleteMany({ where: { eventId: { in: ids } } }).catch(() => {});
      }
    }
    await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.course.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
  } finally {
    await prisma.$disconnect();
  }
}

/* --------------------------------------------------------------------- seed */

export async function seed() {
  // Always from clean. A half-torn-down run from last time would otherwise
  // make this one fail for reasons that have nothing to do with the data.
  await teardown();

  const prisma = new PrismaClient();
  const built = [];
  try {
    const org = await prisma.organization.create({
      data: {
        name: `${MARK}-Braid Hollow Men’s & Ladies’ Golf Club`,
        kind: "club",
        // Scotland unless a run asks for a club somewhere else — see CLUB_PLACE.
        ...CLUB_PLACE,
        // "" unless a run asks for a club somewhere else — see CLUB_ZONE.
        timeZone: CLUB_ZONE,
        themeAppearance: "auto",
        // The club's own default is none; the tournaments that share costs say
        // so themselves, which is what `resolveMoneyMode` is for.
        moneyMode: "none",
      },
    });

    const home = await prisma.course.create({
      data: {
        organizationId: org.id,
        name: `${MARK}-Braid Hollow — Championship Course`,
        city: "Kirkintilloch",
        address: "Hollow Road",
        pars: JSON.stringify(PARS_18),
        yards: JSON.stringify(YARDS_18),
        strokeIndex: JSON.stringify(SI_18),
        localRules:
          "Internal out of bounds: right of the 13th, defined by white stakes. " +
          "The ditch crossing the 6th and 15th is a red penalty area throughout.",
      },
    });

    const away = await prisma.course.create({
      data: {
        organizationId: org.id,
        name: `${MARK}-Ardmore Wee Nine`,
        city: "Lenzie",
        pars: JSON.stringify(PARS_9),
        yards: JSON.stringify(YARDS_9),
        strokeIndex: JSON.stringify(SI_9),
        localRules: "Play the nine twice for an eighteen; the second lap plays off the same tees.",
      },
    });

    /**
     * Tees carry EIGHTEEN-hole ratings, including the nine-hole course's.
     *
     * `teeRatingFor` halves a stored rating for a nine-hole round — see
     * `nineHoleTee` in domain/handicap.ts — and `applyNine` doubles a
     * nine-hole card for an eighteen-hole one. Both conventions point the same
     * way: what is STORED describes eighteen. A tee holding a genuine
     * nine-hole rating would be halved again and allocate half the strokes.
     */
    const tees = {};
    for (const [courseId, list] of [
      [home.id, [
        ["Blue", "any", 72.4, 134, 71, 0],
        ["White", "any", 70.8, 129, 71, 1],
        ["Red", "female", 72.9, 127, 72, 2, PARS_18_RED],
      ]],
      [away.id, [["Ardmore", "any", 58.6, 96, 62, 0]]],
    ]) {
      for (const [name, gender, courseRating, slopeRating, par, position, card] of list) {
        const tee = await prisma.tee.create({
          // A set with its own card carries it; the rest inherit the course's ("" on the row).
          data: { courseId, name, gender, courseRating, slopeRating, par, position, ...(card ? { pars: JSON.stringify(card) } : {}) },
        });
        tees[`${courseId}:${name}`] = tee;
      }
    }
    const homeTee = (name) => tees[`${home.id}:${name}`];
    const awayTee = tees[`${away.id}:Ardmore`];

    await prisma.organization.update({
      where: { id: org.id },
      data: { defaultCourseId: home.id },
    });

    /* ----------------------------------------------------------- the roster */

    const members = [];
    for (const [i, [name, handicap, gender, preferredTee, source]] of ROSTER.entries()) {
      members.push(
        await prisma.member.create({
          data: {
            organizationId: org.id,
            name,
            email: emailFor(i),
            phone: "",
            ghin: source === "none" ? String(3200000 + i) : "",
            gender,
            preferredTee,
            memberNumber: String(1000 + i),
            handicap,
            handicapType: "18",
            handicapSource: source,
            status: "active",
          },
        }),
      );
    }

    /* --------------------------------------------------------- the accounts */

    /**
     * ONE SIGNED-IN PLAYER ACROSS SEVERAL TOURNAMENTS, which is the whole
     * point of seeding a club rather than a tournament.
     *
     * The tournament switcher, "which tournament am I scoring", and the events
     * list are all questions about a person who is in MORE THAN ONE thing —
     * and a fixture with one event cannot ask any of them.
     *
     * Access comes from the ORGANIZATION membership, not from an Account row
     * per event: `effectiveAccess` grants a plain member "player" on every
     * event in the club, which is exactly how a real member reaches a
     * tournament they have not entered. Account rows are still written for the
     * tournaments they are actually IN, so both paths are exercised.
     */
    const player = await prisma.user.create({
      data: { email: emailFor(0), name: ROSTER[0][0], password: "x:unusable" },
    });
    const organizer = await prisma.user.create({
      data: { email: `${MARK}-secretary@example.invalid`, name: "R. Ganizer", password: "x:unusable" },
    });
    await prisma.organizationMember.createMany({
      data: [
        { organizationId: org.id, userId: organizer.id, role: "owner" },
        { organizationId: org.id, userId: player.id, role: "member" },
      ],
    });

    /* ---------------------------------------------------------- the helpers */

    /**
     * THE DATES AS THE APP WRITES THEM — calendar dates AND the label.
     *
     * Every tournament here was given `dates: "2026-09-25"` and nothing else,
     * so the member's Events list, which groups by the calendar dates
     * (`startOn`), filed ten of eleven under "No dates yet" — the live April
     * Medal among them — and the sign-up page printed a raw "2026-10-23".
     * `setTournamentDates` stores both, and labels them with the club's locale
     * through `formatDayRange`; this is the same, for the club's en-GB.
     */
    function datesFor(value) {
      const m = /^(\d{4}-\d{2}-\d{2})(?: to (\d{4}-\d{2}-\d{2}))?$/.exec(value ?? "");
      if (!m) return {};
      const [start, end] = [m[1], m[2] ?? m[1]];
      const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
      const a = new Date(`${start}T00:00:00Z`);
      const b = new Date(`${end}T00:00:00Z`);
      const label = start === end ? fmt.format(a) : fmt.formatRange(a, b);
      return { startOn: start, endOn: end, dates: label.replace(/ | /g, " ") };
    }

    /** A tournament, with the columns every one of them needs filled in. */
    async function makeEvent(slug, name, extra) {
      const event = await prisma.event.create({
        data: {
          organizationId: org.id,
          name: `${MARK}-${name}`,
          dates: "",
          course: "",
          city: "Kirkintilloch",
          address: "",
          regDeadline: "",
          shareToken: `${MARK}-tok-${slug}`,
          ...extra,
          ...datesFor(extra.dates),
        },
      });
      // The organizer administers every tournament in their own club. Written
      // as an Account as well as the organization role so the console's own
      // staff list has somebody on it.
      await prisma.account.create({
        data: { eventId: event.id, name: organizer.name, email: organizer.email, role: "admin" },
      });
      built.push({ slug, id: event.id, name: event.name, status: extra.status ?? "draft" });
      return event;
    }

    /** Enter the given roster indexes, in order, as this tournament's field. */
    async function enter(event, indexes, { status = "confirmed", teeByPreference = true } = {}) {
      const out = [];
      for (const [seat, i] of indexes.entries()) {
        const m = members[i];
        const tee = teeByPreference ? homeTee(m.preferredTee) : null;
        out.push(
          await prisma.player.create({
            data: {
              eventId: event.id,
              memberId: m.id,
              name: m.name,
              email: m.email,
              handicap: m.handicap,
              handicapType: m.handicapType,
              handicapSource: m.handicapSource,
              gender: m.gender,
              preferredTee: m.preferredTee,
              teeId: tee ? tee.id : null,
              seed: seat + 1,
              status,
            },
          }),
        );
        // A player reaches /me through their email, so the one we sign in as
        // gets an Account row wherever they are entered.
        if (i === 0) {
          await prisma.account.create({
            data: { eventId: event.id, name: m.name, email: m.email, role: "player" },
          });
        }
      }
      return out;
    }

    /** A drawn tee sheet over the given field, in fours, ten minutes apart. */
    function teeSheetFor(field, first = 8 * 60 + 10) {
      const groups = [];
      for (let i = 0; i < field.length; i += 4) {
        const at = first + (i / 4) * 10;
        groups.push({
          name: `Group ${groups.length + 1}`,
          startHole: 1,
          time: `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`,
          playerIds: field.slice(i, i + 4).map((p) => p.id),
        });
      }
      return JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups });
    }

    /* ============================================ 1. the live net medal ==== */

    /**
     * WHAT A CLUB IS DOING ON A SATURDAY. Live, draw published, cards coming
     * in — and the one screen state nothing else here has: a card that is
     * HALF ENTERED, belonging to the person we sign in as.
     */
    const medal = await makeEvent("medal", "April Medal — Men’s & Ladies’ Monthly Stroke Play", {
      status: "live",
      shape: "single",
      format: "stroke",
      sideStyle: "individual",
      dates: dayOffset(0),
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      defaultTeeId: homeTee("White").id,
      teePolicy: "own",
      customPars: JSON.stringify(PARS_18),
      customYards: JSON.stringify(YARDS_18),
      customStrokeIndex: JSON.stringify(SI_18),
      leaderboardVisibility: "public",
      scoreEntryBy: "players",
      scoreApproval: "staff",
      capacity: 40,
      moneyMode: "split",
      launchedAt: new Date(),
      tiebreakers: JSON.stringify(["toughest-6", "toughest-3", "lower-handicap"]),
    });
    await prisma.eventCourse.create({ data: { eventId: medal.id, courseId: home.id } });

    const medalField = await enter(medal, Array.from({ length: 24 }, (_, i) => i));

    // Three flights by handicap, which is what a club medal draws. Flights are
    // Group rows with no stage and no carrier flag.
    const flightNames = ["Division 1 (0–9)", "Division 2 (10–17)", "Division 3 (18+)"];
    const flights = [];
    for (const [i, name] of flightNames.entries()) {
      flights.push(await prisma.group.create({ data: { eventId: medal.id, name, position: i } }));
    }
    for (const p of medalField) {
      const f = p.handicap < 10 ? 0 : p.handicap < 18 ? 1 : 2;
      await prisma.player.update({ where: { id: p.id }, data: { groupId: flights[f].id } });
    }

    /**
     * TWO PAIRING REQUESTS ("can I play with…"), both kept together in the
     * published sheet below — `teeSheetFor` deals the field in fours in entry
     * order, so each pair sits inside one four-ball, which is what a draw that
     * honoured them produces. Without these the Tee sheet's requests card only
     * ever showed its empty state (asked for by the website session, 2026-09-28).
     */
    await prisma.player.update({ where: { id: medalField[1].id }, data: { playWith: [medalField[2].id] } });
    await prisma.player.update({ where: { id: medalField[6].id }, data: { playWith: [medalField[5].id] } });

    /**
     * THE DRAW, IN TEE-TIME ORDER — and how far each four-ball has got.
     *
     * A medal on its day is genuinely MID-ROUND (asked for by the website
     * session, 2026-09-29, for the front page's live board): the first two
     * groups are in, the middle of the field is out on the back nine, the
     * later groups are on the front, and the last have not gone off. It was
     * nineteen finished cards of twenty-four — a board that read LIVE over
     * results that looked final.
     *
     * Both pairing requests go off FIRST — 1+2 in Group 1, 5+6 in Group 2 —
     * which is what a secretary honouring them does, and where the Tee
     * sheet's requests card is read against the draw beneath it. The
     * signed-in player (index 0) is in Group 5, out on the front nine.
     */
    const medalDraw = [
      ...medalField.slice(1, 9),
      ...medalField.slice(16, 24),
      medalField[0],
      ...medalField.slice(9, 16),
    ];
    if (new Set(medalDraw).size !== medalField.length || medalDraw.length !== medalField.length) {
      throw new Error(`medal draw lost or doubled a player: ${medalDraw.length} of ${medalField.length}`);
    }
    const THRU_BY_GROUP = [18, 18, 14, 12, 9, 0];
    const medalThru = new Map(medalDraw.map((p, i) => [p.id, THRU_BY_GROUP[Math.floor(i / 4)] ?? 0]));

    const medalRound = await prisma.stage.create({
      data: {
        eventId: medal.id,
        position: 0,
        description: "Round 1",
        type: "Stroke Play Round",
        format: "Stroke Play",
        holes: 18,
        nine: "full",
        courseId: home.id,
        teeId: homeTee("White").id,
        scoringBasis: "net",
        // No allowance of the committee's own: the medal plays at the Rules'
        // 95%, and its card says so ("the recommended allowance for this
        // format"). It carried a typed 95 until 2026-10-13, which reads as
        // "set by your committee" — the Hospice day's nine still does, so both
        // sentences are on a seeded card.
        playedOn: dayOffset(0),
        // Ordered so the signed-in player (index 0) is late in the draw, on
        // a card still being played, while the early groups are in.
        teeSheet: teeSheetFor(medalDraw),
        // Published, because the field is on the course. `me.ts` reads a tee
        // sheet only when it is published — a draft draw must not reach a
        // player's phone the moment an organizer saves it.
        teeSheetPublished: true,
      },
    });

    /**
     * A MIX OF CARD STATES, INCLUDING ONE THAT IS NOT FINISHED.
     *
     * The part-finished card is the signed-in player's, so `/me/card` opens on
     * a round in progress rather than on a blank or a completed one — the
     * state a player is actually in when they have the phone in their hand.
     * Four players have no card at all, which is what "still out on the
     * course" looks like to every screen that counts cards in.
     */
    const medalRand = rng(11);
    for (const [i, p] of medalField.entries()) {
      const thru = medalThru.get(p.id) ?? 0;
      if (thru === 0) continue; // the last four-ball has not gone off: no row at all
      const full = cardFor(PARS_18, medalRand, p.handicap);
      const strokes = full.map((s, h) => (h < thru ? s : null));
      // A card still being played is only entered; a finished one is signed
      // for, approved, or — once — disputed, which is what a committee sees.
      const status =
        thru < 18 ? "entered" : i % 7 === 3 ? "certified" : i % 7 === 5 ? "disputed" : "approved";
      await prisma.scorecard.create({
        data: {
          eventId: medal.id,
          stageId: medalRound.id,
          playerId: p.id,
          strokes: JSON.stringify(strokes),
          status,
          certifiedBy: status === "approved" || status === "certified" ? medalField[(i + 1) % 20].name : "",
          certifiedAt: status === "approved" || status === "certified" ? new Date() : null,
          approvedBy: status === "approved" ? organizer.name : "",
          approvedAt: status === "approved" ? new Date() : null,
        },
      });
    }

    /**
     * MONEY ON THE MEDAL: a bill that does not divide, a part-payment against
     * it, a skins pot, a derived pot and a closest-to-the-pin.
     *
     * The odd penny is the point. An even split proves nothing about the
     * arithmetic, and every screen that reports it has to agree about where
     * the extra went.
     */
    await prisma.expense.create({
      data: {
        eventId: medal.id,
        description: `${MARK} buggies and caddie fees`,
        // 8003 across four weights of 2/1/1/1 — nothing here divides.
        amountCents: 8003,
        paidBy: medalField[0].id,
        category: "cart",
        spentOn: dayOffset(0),
        createdBy: organizer.name,
        shares: {
          create: [
            { playerId: medalField[0].id, weight: 2 },
            { playerId: medalField[1].id, weight: 1 },
            { playerId: medalField[2].id, weight: 1 },
            { playerId: medalField[3].id, weight: 1 },
          ],
        },
      },
    });
    // One person has paid PART of their share, so the settle-up shows a
    // remaining balance rather than a clean zero. A screen that only ever
    // renders nothing-owed is a screen whose arithmetic nobody has read.
    //
    // A SETTLEMENT, NOT AN ExpensePayment. This was a £9 payment row on the
    // bill, which in the app means "laid out £9 OF THE BILL" — a co-payer —
    // not "paid back £9 of a share". `addExpense` refuses payments that do not
    // sum to the amount, so no club could ever store it; the ledger quietly
    // settled the gap against `paidBy`, and the member's screen read "Paid by
    // Séamus · £80.03" beside a balance that only made sense if he had paid
    // £71.03. A fixture must only hold what the app can write.
    await prisma.settlement.create({
      data: {
        eventId: medal.id,
        fromPlayerId: medalField[1].id,
        toPlayerId: medalField[0].id,
        cents: 900,
        owedCents: 1601,
        recordedBy: organizer.name,
      },
    });
    await prisma.settlement.create({
      data: {
        eventId: medal.id,
        fromPlayerId: medalField[2].id,
        toPlayerId: medalField[0].id,
        cents: 700,
        owedCents: 1601,
        recordedBy: organizer.name,
      },
    });
    await prisma.expense.create({
      data: {
        eventId: medal.id,
        description: `${MARK} halfway house`,
        amountCents: 2450,
        paidBy: medalField[4].id,
        category: "food",
        spentOn: dayOffset(0),
        createdBy: organizer.name,
        shares: { create: medalField.slice(0, 8).map((p) => ({ playerId: p.id, weight: 1 })) },
      },
    });

    const skins = await prisma.skinsPot.create({
      data: {
        eventId: medal.id,
        stageId: medalRound.id,
        net: true,
        scope: "full",
        groupKey: "",
        buyInCents: 500,
      },
    });
    await prisma.skinsEntry.createMany({
      data: medalField.slice(0, 16).map((p) => ({ potId: skins.id, playerId: p.id, confirmed: true })),
    });

    // A derived pot: a low-net pot may only be reported when the round is FINAL.
    //
    // There was a Nassau here too, and it never settled: a Nassau is three bets
    // on a MATCH, and a medal has none. The screens never offer one on a
    // stroke round, and since 2026-09-29 `saveSideGame` refuses it — so this
    // was a state no club could reach, seeded straight into the database.
    const lowNet = await prisma.sideGame.create({
      data: {
        eventId: medal.id,
        stageId: medalRound.id,
        kind: "low-net",
        groupKey: "",
        buyInCents: 200,
        createdBy: organizer.name,
      },
    });
    await prisma.sideGameEntry.createMany({
      data: medalField.slice(0, 12).map((p) => ({ sideGameId: lowNet.id, playerId: p.id, confirmed: true })),
    });
    const ctp = await prisma.contest.create({
      data: {
        eventId: medal.id,
        stageId: medalRound.id,
        kind: "closest-pin",
        name: `${MARK} Closest to the pin — 12th`,
        hole: 12,
        buyInCents: 300,
        entryMode: "opt-in",
        createdBy: organizer.name,
      },
    });
    await prisma.contestEntry.createMany({
      data: medalField.slice(0, 14).map((p, i) => ({
        contestId: ctp.id,
        playerId: p.id,
        won: i === 6,
        confirmed: true,
      })),
    });

    await prisma.announcement.create({
      data: {
        eventId: medal.id,
        title: `${MARK} Preferred lies are in play`,
        body: "Lift, clean and place within six inches, no nearer the hole, on closely mown areas through the green.",
        pinned: true,
      },
    });
    await prisma.announcement.create({
      data: {
        eventId: medal.id,
        title: `${MARK} Cards to the pro shop by 6pm`,
        body: "",
        pinned: false,
      },
    });

    /* ====================================== 2. the completed championship == */

    /**
     * TWO ROUNDS AND A CUT, FINISHED. The only tournament here that is over —
     * which is a different screen everywhere, because money may be reported,
     * prizes are awarded, and the lifecycle offers nothing more to do.
     *
     * Money is OFF on this one, deliberately. Both states have to be walkable,
     * and a club championship where the shop takes the entry and pays the
     * winner is exactly the tournament that should not be offering a settle-up.
     */
    const champs = await makeEvent("champs", "Club Championship — 36 Holes Gross", {
      status: "completed",
      shape: "series",
      format: "stroke",
      sideStyle: "individual",
      dates: `${dayOffset(-35)} to ${dayOffset(-34)}`,
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      defaultTeeId: homeTee("Blue").id,
      teePolicy: "one",
      customPars: JSON.stringify(PARS_18),
      customYards: JSON.stringify(YARDS_18),
      customStrokeIndex: JSON.stringify(SI_18),
      leaderboardVisibility: "public",
      moneyMode: "none",
      capacity: 32,
      launchedAt: new Date(Date.now() - 36 * 864e5),
      completedAt: new Date(Date.now() - 34 * 864e5),
    });
    await prisma.eventCourse.create({ data: { eventId: champs.id, courseId: home.id } });
    const champField = await enter(champs, Array.from({ length: 28 }, (_, i) => i));

    const champR1 = await prisma.stage.create({
      data: {
        eventId: champs.id,
        position: 0,
        description: "Round 1",
        type: "Stroke Play Round",
        format: "Stroke Play",
        holes: 18,
        courseId: home.id,
        teeId: homeTee("Blue").id,
        scoringBasis: "gross",
        handicapAllowance: 100,
        playedOn: dayOffset(-35),
        teeSheet: teeSheetFor(champField),
        teeSheetPublished: true,
      },
    });
    /**
     * THE CUT IS A PROPERTY OF THE ROUND IT FEEDS — see domain/cut.ts. Stage 1
     * carries `cutEnabled`, meaning only the sixteen who survive round one
     * play it. `roundLabel` does not count a cut as a round, which is the thing
     * `round-number-source.test.ts` exists to keep true.
     */
    const champR2 = await prisma.stage.create({
      data: {
        eventId: champs.id,
        position: 1,
        description: "Round 2",
        type: "Stroke Play Round",
        format: "Stroke Play",
        holes: 18,
        courseId: home.id,
        teeId: homeTee("Blue").id,
        scoringBasis: "gross",
        handicapAllowance: 100,
        playedOn: dayOffset(-34),
        cutEnabled: true,
        cutScope: "overall",
        cutMode: "count",
        cutCount: 16,
        // Made — as `applyStrokeCut` records it. The survivors' cards are
        // written below, the way the cut leaves them; without this the app
        // reads round 2 as everybody's (`cutHasBeenMade`).
        cutMadeAt: new Date(),
        teeSheetPublished: true,
      },
    });

    const champRand = rng(29);
    const r1Totals = [];
    for (const [, p] of champField.entries()) {
      const strokes = cardFor(PARS_18, champRand, p.handicap);
      r1Totals.push({ p, total: strokes.reduce((a, b) => a + b, 0) });
      await prisma.scorecard.create({
        data: {
          eventId: champs.id,
          stageId: champR1.id,
          playerId: p.id,
          strokes: JSON.stringify(strokes),
          status: "approved",
          approvedBy: organizer.name,
          approvedAt: new Date(Date.now() - 35 * 864e5),
        },
      });
    }
    const survived = [...r1Totals].sort((a, b) => a.total - b.total).slice(0, 16);
    for (const s of survived) {
      const r2 = cardFor(PARS_18, champRand, s.p.handicap);
      s.r2 = r2;
      await prisma.scorecard.create({
        data: {
          eventId: champs.id,
          stageId: champR2.id,
          playerId: s.p.id,
          strokes: JSON.stringify(r2),
          status: "approved",
          approvedBy: organizer.name,
          approvedAt: new Date(Date.now() - 34 * 864e5),
        },
      });
    }
    /**
     * THE FINAL STANDINGS, which is who the prizes go to. They were awarded in
     * ROUND ONE order (`survived`), so the finished championship's prize list
     * named its 4th, 2nd and 1st as Champion, Runner-up and Third — read off
     * /prizes by the landing session on 2026-09-28. Ranked here on the 36-hole
     * total, level totals split by the usual card countback on the final round
     * (last 9, 6, 3, then the 18th), which is how the board splits them.
     */
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    const back = (card, n) => sum(card.slice(card.length - n));
    const finalOrder = [...survived].sort(
      (a, b) =>
        a.total + sum(a.r2) - (b.total + sum(b.r2)) ||
        back(a.r2, 9) - back(b.r2, 9) ||
        back(a.r2, 6) - back(b.r2, 6) ||
        back(a.r2, 3) - back(b.r2, 3) ||
        back(a.r2, 1) - back(b.r2, 1),
    );

    await prisma.prize.createMany({
      data: [
        { eventId: champs.id, position: 1, category: `${MARK} Club Champion`, detail: "The Hollow Salver", amount: 250, winnerId: finalOrder[0].p.id },
        { eventId: champs.id, position: 2, category: `${MARK} Runner-up`, amount: 120, winnerId: finalOrder[1].p.id },
        { eventId: champs.id, position: 3, category: `${MARK} Third`, amount: 60, winnerId: finalOrder[2].p.id },
        { eventId: champs.id, position: 0, category: `${MARK} Best gross round`, detail: "Round 2", amount: 40 },
      ],
    });

    /* ============================================== 3. the live knockout === */

    /**
     * A KNOCKOUT WITH A DRAW THAT HAS ALREADY HAPPENED.
     *
     * `bracketDraw` is written once, by the first recorded result, and from
     * then on the draw is what it was on the day — the alternative reshuffles
     * played matches underneath their own results. Written here for the same
     * reason: a bracket seeded live from standings is not a bracket anyone has
     * played.
     *
     * Two rounds are in: the last eight complete (with one upset, so the draw
     * is not simply the seeding read downwards) and one semi-final played. The
     * other semi is empty, which is what LIVE means for a knockout.
     */
    const knockout = await makeEvent("knockout", "Summer Knockout — Match Play Championship", {
      status: "live",
      shape: "knockout",
      format: "match",
      sideStyle: "individual",
      dates: `${dayOffset(-21)} onwards`,
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      defaultTeeId: homeTee("White").id,
      customPars: JSON.stringify(PARS_18),
      customYards: JSON.stringify(YARDS_18),
      customStrokeIndex: JSON.stringify(SI_18),
      bracketMode: "single",
      qualifyMode: "overall",
      qualifyOverall: 8,
      qualifyPerGroup: 2,
      leaderboardVisibility: "participants",
      moneyMode: "none",
      capacity: 16,
      launchedAt: new Date(Date.now() - 22 * 864e5),
      matchTiebreakers: JSON.stringify(["sudden-death"]),
    });
    await prisma.eventCourse.create({ data: { eventId: knockout.id, courseId: home.id } });
    const koField = await enter(knockout, Array.from({ length: 16 }, (_, i) => i));

    // Four flights of four, so the round robin is 6 matches a flight rather
    // than 28 — the size a club actually runs.
    const koFlights = [];
    for (let i = 0; i < 4; i += 1) {
      koFlights.push(
        await prisma.group.create({ data: { eventId: knockout.id, name: `Group ${"ABCD"[i]}`, position: i } }),
      );
    }
    for (const [i, p] of koField.entries()) {
      await prisma.player.update({ where: { id: p.id }, data: { groupId: koFlights[i % 4].id } });
    }

    const koGroupStage = await prisma.stage.create({
      data: {
        eventId: knockout.id,
        position: 0,
        description: "Group stage",
        type: "Round Robin",
        format: "Match Play",
        holes: 18,
        courseId: home.id,
        scoringBasis: "gross",
        handicapAllowance: 100,
        playedOn: dayOffset(-21),
      },
    });
    await prisma.stage.create({
      data: {
        eventId: knockout.id,
        position: 1,
        description: "Knockout",
        type: "Bracket Stage",
        format: "Match Play",
        holes: 18,
        courseId: home.id,
        scoringBasis: "gross",
        handicapAllowance: 100,
        playedOn: dayOffset(-7),
      },
    });

    const koRand = rng(53);
    for (const [f, flight] of koFlights.entries()) {
      const inFlight = koField.filter((_, i) => i % 4 === f);
      for (let a = 0; a < inFlight.length; a += 1) {
        for (let b = a + 1; b < inFlight.length; b += 1) {
          const r = koRand();
          // Three shapes of transcript, all truncated at the hole the match
          // was won on, so none of them encodes a match that cannot happen.
          const pattern = r < 0.4 ? ["A", "H", "A", "H"] : r < 0.8 ? ["B", "H", "B", "H", "H"] : ["A", "B", "H"];
          await prisma.match.create({
            data: {
              eventId: knockout.id,
              stageId: koGroupStage.id,
              groupId: flight.id,
              round: 1,
              playerAId: inFlight[a].id,
              playerBId: inFlight[b].id,
              holes: legalMatch(pattern, 18),
              courseId: home.id,
              scoreStatus: "confirmed",
              scoredAt: new Date(Date.now() - 20 * 864e5),
              enteredBy: inFlight[a].name,
              enteredById: inFlight[a].id,
              confirmedBy: inFlight[b].name,
              confirmedById: inFlight[b].id,
            },
          });
        }
      }
    }

    // The eight who qualified, in qualifying order. Seed order for a bracket
    // of eight is [1,8,4,5,3,6,2,7], so match 0 is ids[0] v ids[7].
    const drawn = koField.slice(0, 8).map((p) => p.id);
    await prisma.event.update({
      where: { id: knockout.id },
      data: { bracketDraw: JSON.stringify(drawn) },
    });
    await prisma.bracketWinner.createMany({
      data: [
        { eventId: knockout.id, key: "winners-0-0", winnerId: drawn[0], result: "4&3" },
        { eventId: knockout.id, key: "winners-0-1", winnerId: drawn[3], result: "2&1" },
        // The upset: seed 6 beats seed 3.
        { eventId: knockout.id, key: "winners-0-2", winnerId: drawn[5], result: "1 up" },
        { eventId: knockout.id, key: "winners-0-3", winnerId: drawn[1], result: "5&4" },
        // One semi-final played; the other is still to come.
        { eventId: knockout.id, key: "winners-1-0", winnerId: drawn[3], result: "19th" },
      ],
    });
    await prisma.announcement.create({
      data: {
        eventId: knockout.id,
        title: `${MARK} Second semi-final to be played by Sunday`,
        body: "Arrange your own tee time with the shop and text the result to the secretary.",
        pinned: true,
      },
    });

    /* ===================================== 3a. the knockout in three flights === */

    /**
     * THE CLUB MATCH PLAY, FLIGHTED (2026-10-12). The whole roster in one
     * straight knockout, divided by handicap into a Championship flight of
     * sixteen, a First flight of sixteen and a Second flight of the rest —
     * each its own bracket, lose and you are out.
     *
     * It is here because a state nothing can express is a state nobody walks:
     * the third flight is the first draw the app has ever kept under a key
     * that is neither "winners" nor "consolation", and until this tournament
     * existed no screen, walk or crawl had drawn one.
     *
     * The division is stored the way `divideIntoFlights` stores it — the whole
     * plan, from the day it was made — and the order inside each flight is the
     * order `planFlights` gives: lowest index first, a member with no handicap
     * after everybody who has one. Each flight is at a different point: the
     * Championship flight has its first round in (with one upset) and a
     * quarter-final played, the First flight is three ties into its first
     * round, and the Second flight has not started.
     */
    const flighted = await makeEvent("flights", "Club Match Play — Three Flights", {
      status: "live",
      shape: "knockout",
      format: "match",
      sideStyle: "individual",
      dates: `${dayOffset(-14)} onwards`,
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      defaultTeeId: homeTee("White").id,
      customPars: JSON.stringify(PARS_18),
      customYards: JSON.stringify(YARDS_18),
      customStrokeIndex: JSON.stringify(SI_18),
      bracketMode: "flights",
      // Public: the draw a club pins to its noticeboard is the one it sends its members a link to.
      leaderboardVisibility: "public",
      moneyMode: "none",
      capacity: ROSTER.length,
      launchedAt: new Date(Date.now() - 15 * 864e5),
      matchTiebreakers: JSON.stringify(["sudden-death"]),
    });
    await prisma.eventCourse.create({ data: { eventId: flighted.id, courseId: home.id } });
    const flightedField = await enter(flighted, ROSTER.map((_, i) => i));
    await prisma.stage.create({
      data: {
        eventId: flighted.id,
        position: 0,
        description: "Match play",
        type: "Bracket Stage",
        format: "Match Play",
        holes: 18,
        courseId: home.id,
        scoringBasis: "gross",
        handicapAllowance: 100,
        playedOn: dayOffset(-14),
      },
    });
    const flightedOrder = [...flightedField].sort((a, b) => {
      const none = (p) => p.handicapSource === "none";
      if (none(a) !== none(b)) return none(a) ? 1 : -1;
      if (!none(a) && a.handicap !== b.handicap) return a.handicap - b.handicap;
      return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    });
    const flightedPlan = [
      { name: "Championship flight", playerIds: flightedOrder.slice(0, 16).map((p) => p.id) },
      { name: "First flight", playerIds: flightedOrder.slice(16, 32).map((p) => p.id) },
      { name: "Second flight", playerIds: flightedOrder.slice(32).map((p) => p.id) },
    ];
    await prisma.event.update({
      where: { id: flighted.id },
      data: { bracketDraw: JSON.stringify({ v: 2, criterion: "handicap", flights: flightedPlan }) },
    });
    // A draw of sixteen pairs its seeds 1 v 16, 8 v 9, 4 v 13, 5 v 12, 2 v 15, 7 v 10, 3 v 14, 6 v 11
    // (`seedOrder`), so tie i of the first round is these two places in the flight's own order.
    const PAIRS_16 = [[1, 16], [8, 9], [4, 13], [5, 12], [2, 15], [7, 10], [3, 14], [6, 11]];
    const seedOf = (flight, seed) => flightedPlan[flight].playerIds[seed - 1];
    await prisma.bracketWinner.createMany({
      data: [
        // The Championship flight's first round: the higher seed every time but one.
        ...PAIRS_16.map(([hi, lo], i) => ({
          eventId: flighted.id,
          key: `winners-0-${i}`,
          // The upset: the twelfth seed beats the fifth.
          winnerId: seedOf(0, i === 3 ? lo : hi),
          result: ["3&2", "1 up", "5&4", "2&1", "4&3", "20th", "6&5", "2 up"][i],
        })),
        // and its first quarter-final: seed 1 v seed 8.
        { eventId: flighted.id, key: "winners-1-0", winnerId: seedOf(0, 1), result: "2&1" },
        // The First flight is three ties into its first round. Its word is the one a second draw
        // has always been filed under.
        { eventId: flighted.id, key: "consolation-0-0", winnerId: seedOf(1, 1), result: "4&2" },
        { eventId: flighted.id, key: "consolation-0-1", winnerId: seedOf(1, 9), result: "1 up" },
        { eventId: flighted.id, key: "consolation-0-4", winnerId: seedOf(1, 2), result: "3&1" },
        // The Second flight ("flight3-…") has not started.
      ],
    });

    /* ================================================== 3b. the team cup === */

    /**
     * A RYDER CUP WEEKEND, part-played (2026-09-28). Two teams — the event's
     * two flights — and three sessions: Friday four-balls (both decided),
     * Saturday foursomes (one decided, one on the course), Sunday singles
     * (lined up for tomorrow, not started). Every state the cup board draws is here: a win,
     * a halve, a match in play, and matches not yet begun. The Whites hold the
     * cup, so a tie keeps it with them.
     *
     * The signed-in member (index 0) plays for the Blues, so /me/board shows
     * the cup when this tournament is the one open.
     */
    const cup = await makeEvent("cup", "Autumn Cup — Blues v Whites", {
      status: "live",
      shape: "series",
      format: "match",
      dates: `${dayOffset(-2)} onwards`,
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      customPars: JSON.stringify(PARS_18),
      customYards: JSON.stringify(YARDS_18),
      customStrokeIndex: JSON.stringify(SI_18),
      leaderboardVisibility: "public",
      moneyMode: "none",
      launchedAt: new Date(Date.now() - 3 * 864e5),
    });
    await prisma.eventCourse.create({ data: { eventId: cup.id, courseId: home.id } });
    const cupField = await enter(cup, [0, 1, 2, 3, 4, 5, 6, 7]);
    const blues = await prisma.group.create({ data: { eventId: cup.id, name: "Blues", position: 0 } });
    const whites = await prisma.group.create({ data: { eventId: cup.id, name: "Whites", position: 1 } });
    for (const [i, p] of cupField.entries()) {
      await prisma.player.update({ where: { id: p.id }, data: { groupId: i < 4 ? blues.id : whites.id } });
    }
    await prisma.group.update({ where: { id: blues.id }, data: { captainId: cupField[0].id } });
    await prisma.group.update({ where: { id: whites.id }, data: { captainId: cupField[4].id } });
    await prisma.event.update({ where: { id: cup.id }, data: { cupHolderGroupId: whites.id } });

    /** A match card from a string: A/B/H per hole, "-" for not played. */
    const cupCard = (s) => JSON.stringify([...s.padEnd(18, "-")].map((c) => (c === "-" ? null : c)));
    const [B1, B2, B3, B4, W1, W2, W3, W4] = cupField.map((p) => p.id);
    const session = async (position, description, format, day) => {
      const stage = await prisma.stage.create({
        data: {
          eventId: cup.id,
          position,
          description,
          type: "Team Session",
          format,
          holes: 18,
          courseId: home.id,
          scoringBasis: "net",
          handicapAllowance: format === "Foursomes" ? 50 : 90,
          playedOn: dayOffset(day),
        },
      });
      const carrier = await prisma.group.create({
        data: { eventId: cup.id, stageId: stage.id, isCarrier: true, name: `${format} — cup session`, position: 10 + position },
      });
      return { stage, carrier };
    };
    let round = 0;
    const pairMatch = async ({ stage, carrier }, blue, white, holes) => {
      const side = async (ids, flight) =>
        prisma.team.create({
          data: {
            eventId: cup.id,
            stageId: stage.id,
            name: ids.map((id) => cupField.find((p) => p.id === id).name).join(" & "),
            clubGroupId: flight.id,
            members: { create: ids.map((playerId, position) => ({ playerId, position })) },
          },
        });
      const a = await side(blue, blues);
      const b = await side(white, whites);
      await prisma.match.create({
        data: { eventId: cup.id, stageId: stage.id, groupId: carrier.id, round: ++round, playerAId: "", playerBId: "", teamAId: a.id, teamBId: b.id, holes },
      });
    };
    const fri = await session(0, "Friday four-balls", "Four-Ball", -2);
    await pairMatch(fri, [B1, B2], [W1, W2], cupCard("AA" + "H".repeat(15))); // Blues 2&1
    await pairMatch(fri, [B3, B4], [W3, W4], cupCard("AB" + "H".repeat(16))); // halved
    const sat = await session(1, "Saturday foursomes", "Foursomes", -1);
    await pairMatch(sat, [B1, B3], [W1, W3], cupCard("BBB" + "H".repeat(13))); // Whites 3&2
    await pairMatch(sat, [B2, B4], [W2, W4], cupCard("A" + "H".repeat(11))); // Blues 1 UP thru 12
    // Tomorrow, not today: a member's calendar already has the medal on it
    // today, and three rounds in one day is nobody's fixture list (2026-09-29).
    const sun = await session(2, "Sunday singles", "Match Play", 1);
    for (const [b, w] of [[B1, W1], [B2, W2], [B3, W3], [B4, W4]]) {
      await prisma.match.create({
        data: { eventId: cup.id, stageId: sun.stage.id, groupId: sun.carrier.id, round: ++round, playerAId: b, playerBId: w, holes: cupCard("") },
      });
    }

    /* ============================================== 4. the weekly league === */

    /**
     * A SEASON WITH ROUNDS BEHIND AND AHEAD OF TODAY, and an attendance mode
     * that gives the availability calendar a question to ask.
     *
     * With the default "everyone" there is nothing to answer and the whole
     * feature is invisible. "opt-out" is the regulars' league: you are in
     * unless you say otherwise, which is what a Thursday night roll-up is.
     */
    const league = await makeEvent("league", "Thursday Evening League — Summer Season", {
      status: "live",
      shape: "series",
      format: "stroke",
      sideStyle: "individual",
      dates: "Thursdays, May to August",
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      defaultTeeId: homeTee("White").id,
      customPars: JSON.stringify(PARS_18),
      customYards: JSON.stringify(YARDS_18),
      customStrokeIndex: JSON.stringify(SI_18),
      attendanceMode: "opt-out",
      leaderboardVisibility: "participants",
      moneyMode: "none",
      capacity: 32,
      scoreEntryBy: "players",
      scoreApproval: "players",
      launchedAt: new Date(Date.now() - 30 * 864e5),
    });
    await prisma.eventCourse.create({ data: { eventId: league.id, courseId: home.id } });
    const leagueField = await enter(league, Array.from({ length: 20 }, (_, i) => i));

    const weeks = [];
    // Four Thursdays played, three to come — on Thursdays, whatever day this runs.
    for (const [i, offset] of [-3, -2, -1, 0, 1, 2, 3].map((w) => onWeekday(4, w)).entries()) {
      weeks.push(
        await prisma.stage.create({
          data: {
            eventId: league.id,
            position: i,
            description: `Week ${i + 1}`,
            type: "Stroke Play Round",
            format: "Stableford",
            holes: 18,
            courseId: home.id,
            teeId: homeTee("White").id,
            scoringBasis: "net",
            handicapAllowance: 95,
            playedOn: dayOffset(offset),
            optDeadline: dayOffset(offset - 1),
            teeSheet: offset < 0 ? teeSheetFor(leagueField, 17 * 60 + 30) : "",
            teeSheetPublished: offset < 0,
          },
        }),
      );
    }

    const leagueRand = rng(71);
    // The four weeks behind us are played; the three ahead are not.
    for (const week of weeks.slice(0, 4)) {
      for (const [, p] of leagueField.entries()) {
        // Not everybody plays every week — a league where the same twenty
        // return a card every time cannot show an absentee anything.
        if (leagueRand() < 0.22) continue;
        await prisma.scorecard.create({
          data: {
            eventId: league.id,
            stageId: week.id,
            playerId: p.id,
            strokes: JSON.stringify(cardFor(PARS_18, leagueRand, p.handicap)),
            status: "approved",
            approvedBy: organizer.name,
            approvedAt: new Date(),
          },
        });
      }
    }
    /**
     * ONE PLAYER PUTS A TEN ON A PAR FOUR, and without it this league cannot
     * show what a Stableford night IS.
     *
     * `cardFor` caps every hole at par + 2, so no hole is ever worse than a
     * net double bogey — and a net double is exactly where Stableford points
     * stop falling. Below that cap, points and net strokes are two ways of
     * writing the same number: measured across all four played weeks on
     * 2026-09-20, ranking by points and ranking by net gave the IDENTICAL
     * order every week, and the 99 and the 84 on week 3 both netted 75 and
     * both scored 32.
     *
     * So a league of tidy cards cannot express the one thing that makes a
     * Stableford competition different from a medal: the wipe you can walk
     * away from. A member who takes a ten on the 3rd loses six strokes off
     * their net and only two points, and passes people on the points table
     * they are behind on the net one.
     *
     * Applied AFTER the generator rather than inside it, so the random stream
     * is untouched and every other card in this fixture stays exactly as it
     * was — the away round's to-par among them.
     */
    {
      const wipeWeek = weeks[0];
      const cards = await prisma.scorecard.findMany({
        where: { eventId: league.id, stageId: wipeWeek.id },
      });
      /**
       * THE LEADER WIPES IT, not somebody at the bottom.
       *
       * Tried first on whichever card sorted first by id: it landed on a
       * player lying 15th of 17, where a four-place swing has nothing to swing
       * past, and exactly ONE place changed across the whole league — 17th to
       * 16th. A fixture that technically contains the case but cannot show it
       * is the same as not having it.
       *
       * So it goes on the best card of the night, which is also the version a
       * club argues about: the one who was cruising and took ten on the 3rd.
       * Measured after the change — she finishes 10th on net and 5th on
       * POINTS, and four players shift a place as she goes past them. The
       * winner is the same either way, which is the honest outcome rather than
       * a fixture bent until it looks dramatic.
       */
      const best = cards
        .map((c) => ({ c, gross: JSON.parse(c.strokes).reduce((a, b) => a + (b || 0), 0) }))
        .sort((a, b) => a.gross - b.gross)[0];
      if (best) {
        const strokes = JSON.parse(best.c.strokes);
        // A ten on a par four: a lost ball and a reload, the commonest way a
        // club golfer wipes a hole.
        strokes[2] = PARS_18[2] + 6;
        await prisma.scorecard.update({
          where: { id: best.c.id },
          data: { strokes: JSON.stringify(strokes) },
        });
      }
    }

    // Who has said they are in or out for the weeks still to come. The
    // signed-in player is IN for the next one and OUT for the one after, so
    // both answers are on the calendar they open.
    for (const [w, week] of weeks.slice(4).entries()) {
      for (const [i, p] of leagueField.entries()) {
        const r = leagueRand();
        const status = i === 0 ? (w === 1 ? "out" : "in") : r < 0.2 ? "out" : r < 0.75 ? "in" : null;
        if (!status) continue; // nobody has heard from them yet
        await prisma.roundAttendance.create({
          data: {
            eventId: league.id,
            stageId: week.id,
            playerId: p.id,
            status,
            decidedBy: p.name,
          },
        });
      }
    }

    /* ================================================ 5. the team rounds == */

    /**
     * BOTH STRUCTURAL SHAPES OF TEAM GOLF, in one tournament.
     *
     * Four-Ball is a side of two aggregating SEPARATE balls — every player
     * keeps a card. Foursomes is a side of two sharing ONE. `formats.ts` calls
     * that `ball: "individual"` against `ball: "single"`, and it decides the
     * whole scorecard shape, so a fixture with only one of them has walked half
     * the team code.
     *
     * The second money tournament, so both money screens have two events to
     * disagree about.
     */
    const teamEvent = await makeEvent("fourball", "Members’ Four-Ball & Foursomes Invitational", {
      status: "live",
      shape: "series",
      format: "stroke",
      sideStyle: "pairs",
      dates: dayOffset(-3),
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      defaultTeeId: homeTee("White").id,
      customPars: JSON.stringify(PARS_18),
      customYards: JSON.stringify(YARDS_18),
      customStrokeIndex: JSON.stringify(SI_18),
      leaderboardVisibility: "public",
      moneyMode: "split",
      expenseEntry: "staff",
      capacity: 16,
      launchedAt: new Date(Date.now() - 4 * 864e5),
    });
    await prisma.eventCourse.create({ data: { eventId: teamEvent.id, courseId: home.id } });
    const teamField = await enter(teamEvent, Array.from({ length: 16 }, (_, i) => i));

    const fourBall = await prisma.stage.create({
      data: {
        eventId: teamEvent.id,
        position: 0,
        description: "Morning four-ball",
        type: "Stroke Play Round",
        format: "Four-Ball",
        holes: 18,
        courseId: home.id,
        teeId: homeTee("White").id,
        scoringBasis: "net",
        // No allowance of the committee's own. This said `handicapAllowance: 85`,
        // because the app offered a four-ball 90% whatever the round and 85% is
        // the Rules' figure for a four-ball at STROKE play (Appendix C). The app
        // says 85% itself now, so the fixture stops typing over it.
        playedOn: dayOffset(-3),
        teeSheet: teeSheetFor(teamField),
        teeSheetPublished: true,
      },
    });
    const foursomes = await prisma.stage.create({
      data: {
        eventId: teamEvent.id,
        position: 1,
        description: "Afternoon foursomes",
        type: "Stroke Play Round",
        format: "Foursomes",
        holes: 18,
        courseId: home.id,
        teeId: homeTee("White").id,
        scoringBasis: "net",
        handicapAllowance: 50,
        playedOn: dayOffset(-3),
      },
    });

    const teamRand = rng(97);
    for (const stage of [fourBall, foursomes]) {
      const single = stage.format === "Foursomes";
      for (let i = 0; i < teamField.length; i += 2) {
        const a = teamField[i];
        const b = teamField[i + 1];
        const side = await prisma.team.create({
          data: {
            eventId: teamEvent.id,
            stageId: stage.id,
            name: `${a.name.split(" ")[0]} & ${b.name.split(" ")[0]}`,
            seed: i / 2 + 1,
          },
        });
        await prisma.teamMember.createMany({
          data: [
            { teamId: side.id, playerId: a.id, position: 0 },
            { teamId: side.id, playerId: b.id, position: 1 },
          ],
        });
        if (single) {
          // One ball, one card for the side: playerId stays empty.
          await prisma.teamScorecard.create({
            data: {
              eventId: teamEvent.id,
              stageId: stage.id,
              teamId: side.id,
              playerId: "",
              // A shared ball plays off the better of the two, roughly.
              strokes: JSON.stringify(cardFor(PARS_18, teamRand, Math.min(a.handicap, b.handicap))),
            },
          });
        } else {
          for (const p of [a, b]) {
            const card = cardFor(PARS_18, teamRand, p.handicap);
            /**
             * SÉAMUS EAGLES THE 9TH AND THE 14TH in the morning four-ball — the
             * two par fives with the highest stroke index (13 and 12), where
             * nobody in this field receives two shots, so a 3 is a skin on its
             * own merits rather than an artefact. Asked for by the website
             * session (2026-09-29) so the signed-in player's Money screen nets
             * golf WINNINGS against the trip's costs; the skins engine still
             * decides every other hole, carries included.
             */
            if (stage === fourBall && p.id === teamField[0].id) {
              card[8] = 3;
              card[13] = 3;
            }
            await prisma.teamScorecard.create({
              data: {
                eventId: teamEvent.id,
                stageId: stage.id,
                teamId: side.id,
                playerId: p.id,
                strokes: JSON.stringify(card),
              },
            });
          }
        }
      }
    }

    /**
     * AND A ROUND PLAYED SOMEWHERE ELSE, which nothing here has ever been.
     *
     * Measured on 2026-09-20: across all ten seeded events there was not one
     * stage whose `courseId` differed from its own event's. The club owned two
     * courses and still never played away — "Twilight Nine at Ardmore" is an
     * Ardmore EVENT end to end, row and stage both, so event-level and
     * per-round course resolution agreed everywhere.
     *
     * That agreement is exactly why the app could answer "which card does this
     * round use" two different ways in place after place and look correct on
     * every screen. Two whole classes of defect were found that week by
     * reading source rather than by walking the club, because the club could
     * not express the state that reveals them: a card read from the
     * TOURNAMENT'S venue instead of the ROUND'S, and — on the two paths that
     * convert net to gross and STORE it — a wrong stroke index baked into rows
     * nothing recomputes.
     *
     * So the invitational finishes at Ardmore. Nine holes, a different par and
     * a different stroke index from Braid Hollow, and a shared ball, so it is
     * away AND a nine AND a team round in one state — the combination
     * `teamStandings`, the handicap allocator and the scorers all have to get
     * right together.
     *
     * `seeder-plays-every-format.test.ts` guards the format axis the same way;
     * the venue guard beside it stops this being quietly lost the next time
     * the seeder is reshaped.
     */
    await prisma.eventCourse.create({ data: { eventId: teamEvent.id, courseId: away.id } });
    const awayNine = await prisma.stage.create({
      data: {
        eventId: teamEvent.id,
        position: 2,
        description: "Evening nine at Ardmore",
        type: "Stroke Play Round",
        format: "Foursomes",
        holes: 9,
        // THE POINT OF THE ROUND: a venue of its own, which no other seeded
        // stage has.
        courseId: away.id,
        teeId: awayTee.id,
        scoringBasis: "net",
        handicapAllowance: 50,
        playedOn: dayOffset(-3),
      },
    });
    for (let i = 0; i < teamField.length; i += 2) {
      const a = teamField[i];
      const b = teamField[i + 1];
      const side = await prisma.team.create({
        data: {
          eventId: teamEvent.id,
          stageId: awayNine.id,
          name: `${a.name.split(" ")[0]} & ${b.name.split(" ")[0]}`,
          seed: i / 2 + 1,
        },
      });
      await prisma.teamMember.createMany({
        data: [
          { teamId: side.id, playerId: a.id, position: 0 },
          { teamId: side.id, playerId: b.id, position: 1 },
        ],
      });
      // One ball between them, over NINE holes — so a card of nine, not a
      // card of eighteen with half of it blank.
      await prisma.teamScorecard.create({
        data: {
          eventId: teamEvent.id,
          stageId: awayNine.id,
          teamId: side.id,
          playerId: "",
          strokes: JSON.stringify(cardFor(PARS_9, teamRand, Math.min(a.handicap, b.handicap))),
        },
      });
    }

    /**
     * A WEEKEND'S MONEY, THE WAY A TRIP ACTUALLY RUNS (website session,
     * 2026-09-29: "different expenses and different number of participants +
     * golf together in one screen", Ajay's ask). It was one dinner split
     * sixteen ways, so every row of the settle-up read the same $25.63 and the
     * screen showed none of what makes the feature worth having. Now each bill
     * has its own people, in each of the ways the app splits one:
     *
     *   green fees   evenly, all sixteen            paid by one member
     *   carts        evenly, the eight who rode     exact participants
     *   caddies      evenly, the four who took one
     *   dinner       fourteen — two left before it  two payers on one bill
     *   lodging      three rooms, by SHARES 1/1/1/1/2 (two doubles and a single)
     *
     * and the golf money beside it: net skins at £10 a head, carries included,
     * so the net figure at the top of a player's Money screen is winnings and
     * costs together.
     */
    const tripBill = async (
      description,
      cents,
      category,
      paidBy,
      shares /* [player, weight][] */,
    ) =>
      prisma.expense.create({
        data: {
          eventId: teamEvent.id,
          description: `${MARK} ${description}`,
          amountCents: cents,
          paidBy: paidBy.id,
          category,
          spentOn: dayOffset(-3),
          createdBy: organizer.name,
          shares: { create: shares.map(([p, weight]) => ({ playerId: p.id, weight })) },
        },
      });
    // Descriptions carry no currency sign: the club's own currency is on every
    // amount, and "16 × $85" on a £ club would contradict its own figure.
    await tripBill("Green fees — sixteen players", 136000, "green-fee", teamField[2], teamField.map((p) => [p, 1]));
    await tripBill("Carts", 32000, "cart", teamField[3], teamField.slice(0, 8).map((p) => [p, 1]));
    await tripBill("Caddies", 24000, "caddie", teamField[8], teamField.slice(8, 12).map((p) => [p, 1]));
    await tripBill("Lodging — three rooms", 120000, "lodging", teamField[0], [
      [teamField[0], 1],
      [teamField[1], 1],
      [teamField[4], 1],
      [teamField[5], 1],
      [teamField[6], 2], // the single room, at twice a shared one
    ]);

    const dinner = await prisma.expense.create({
      data: {
        eventId: teamEvent.id,
        description: `${MARK} dinner and prize table`,
        // 41 across 14 does not divide either — two left before dinner.
        amountCents: 41005,
        paidBy: teamField[0].id,
        category: "food",
        spentOn: dayOffset(-3),
        createdBy: organizer.name,
        shares: { create: teamField.slice(0, 14).map((p) => ({ playerId: p.id, weight: 1 })) },
      },
    });
    // Two cards on one bill — the real multi-payer case, and it SUMS to the
    // amount, which `addExpense` insists on. This was five £20 rows on a
    // £410.05 bill: unstorable through the app, and the screen then listed
    // five payers of £20 and never named who laid out the other £310.05.
    await prisma.expensePayment.createMany({
      data: [
        { expenseId: dinner.id, playerId: teamField[0].id, amountCents: 31005 },
        { expenseId: dinner.id, playerId: teamField[1].id, amountCents: 10000 },
      ],
    });
    // (The recorded part-settlement of $25.63 went with the even split it was
    // a share of: against these bills it would be a payment of no amount
    // anybody owed.)
    const teamSkins = await prisma.skinsPot.create({
      data: {
        eventId: teamEvent.id,
        stageId: fourBall.id,
        net: true,
        scope: "full",
        groupKey: "",
        buyInCents: 1000,
      },
    });
    await prisma.skinsEntry.createMany({
      data: teamField.map((p) => ({ potId: teamSkins.id, playerId: p.id, confirmed: true })),
    });
    // No Nassau here, deliberately: a Nassau is three bets on a MATCH, and
    // this four-ball is a stroke round with none, so one seeded here showed
    // nothing at all. The screens never offer it on such a round, and
    // `saveSideGame` now refuses it too (2026-09-29).

    /* ============================ 6. nine holes, Stableford, away course == */

    /**
     * NINE HOLES ON THE OTHER COURSE, which is a SECOND SET OF ARITHMETIC and
     * not a smaller loop — `indexForHoles` halves the index, `allocationHoles`
     * spreads strokes over the holes actually played, and `cardForStage`
     * narrows par and stroke index to the nine. `verify-lifecycle.mjs` says
     * this path had never been rendered by anything before it walked it.
     *
     * Cards are stored at NINE entries, aligned to the narrowed card — which
     * is what `skins-nine-card.audit.test.ts` writes and what a nine-hole
     * course's own card is.
     */
    const twilight = await makeEvent("twilight", "Twilight Nine — Midweek Stableford at Ardmore", {
      status: "live",
      shape: "single",
      format: "stroke",
      sideStyle: "individual",
      dates: dayOffset(onWeekday(3, 0)),
      course: `${MARK}-Ardmore Wee Nine`,
      courseId: away.id,
      defaultTeeId: awayTee.id,
      customPars: JSON.stringify(PARS_9),
      customYards: JSON.stringify(YARDS_9),
      customStrokeIndex: JSON.stringify(SI_9),
      leaderboardVisibility: "public",
      moneyMode: "none",
      capacity: 24,
      launchedAt: new Date(Date.now() - 2 * 864e5),
    });
    await prisma.eventCourse.create({ data: { eventId: twilight.id, courseId: away.id } });
    const twilightField = await enter(twilight, [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22], {
      teeByPreference: false,
    });
    for (const p of twilightField) {
      await prisma.player.update({ where: { id: p.id }, data: { teeId: awayTee.id } });
    }

    const twilightRound = await prisma.stage.create({
      data: {
        eventId: twilight.id,
        position: 0,
        description: "Nine holes",
        type: "Stroke Play Round",
        format: "Stableford",
        holes: 9,
        nine: "full",
        courseId: away.id,
        teeId: awayTee.id,
        scoringBasis: "net",
        handicapAllowance: 95,
        playedOn: dayOffset(onWeekday(3, 0)),
        teeSheet: teeSheetFor(twilightField, 18 * 60),
        teeSheetPublished: true,
      },
    });
    const twiRand = rng(131);
    for (const [i, p] of twilightField.entries()) {
      if (i === 11) continue; // one no-return, which is an ordinary thing
      await prisma.scorecard.create({
        data: {
          eventId: twilight.id,
          stageId: twilightRound.id,
          playerId: p.id,
          strokes: JSON.stringify(cardFor(PARS_9, twiRand, p.handicap)),
          status: i === 0 ? "certified" : "approved",
          certifiedBy: twilightField[(i + 1) % 11].name,
          certifiedAt: new Date(),
          approvedBy: i === 0 ? "" : organizer.name,
          approvedAt: i === 0 ? null : new Date(),
        },
      });
    }

    /* ============================== 6b. a back-nine shotgun, pins and pace == */

    /**
     * THE STATES NOTHING HERE COULD REACH, and each of them hid a defect
     * (2026-09-29).
     *
     * Every round in this club was played from the 1st tee on the front nine
     * or the full eighteen, so a back-nine round — holes 10-18, stored at
     * indexes 0-8 — had never been rendered, and every screen numbered it 1-9
     * (#707, #710, #712). No round carried a pin sheet or a time allowed, so
     * the pin row and the pace panel were only ever seen empty. And a shotgun
     * start, where the "starting on hole" line and the card's opening hole
     * matter most, did not exist.
     *
     * So: a live nine-hole Stableford over Braid Hollow's BACK nine, a shotgun
     * at half five, pins set on every green, four hours allowed. Group 1 goes
     * off the 12th (position 3) and is four holes in, so Today, the card and
     * the tee sheet all have a back-nine number to get right — and "Finish my
     * card" points at the 16th. That view is Group 1's, not the signed-in
     * player's (who is in the medal): walk it signed in as member index 1.
     */
    // Named like a club's own fixture and with no weekday in it: it is seeded
    // for TODAY, and "Monday Back Nine" on a Tuesday is the league's mistake
    // again (2026-09-29).
    const backNine = await makeEvent("backnine", "Evening Back Nine — Shotgun Stableford", {
      status: "live",
      shape: "single",
      format: "stroke",
      sideStyle: "individual",
      dates: dayOffset(0),
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      defaultTeeId: homeTee("White").id,
      leaderboardVisibility: "public",
      moneyMode: "none",
      capacity: 24,
      launchedAt: new Date(),
    });
    await prisma.eventCourse.create({ data: { eventId: backNine.id, courseId: home.id } });
    // NOT the signed-in player: they are on the course in today's medal, and
    // nobody is four holes into a shotgun while fourteen into a medal. Their
    // calendar showed both, live, at once (website session, 2026-09-29).
    const backField = await enter(backNine, [1, 2, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21]);
    // Positions on the nine's card: 3 is the 12th, 1 the 10th, 6 the 15th.
    const shotgun = [
      { name: "Group 1", startHole: 3, players: backField.slice(0, 4) },
      { name: "Group 2", startHole: 1, players: backField.slice(4, 8) },
      { name: "Group 3", startHole: 6, players: backField.slice(8, 12) },
    ];
    /**
     * The shotgun went off an hour and a quarter before the seed ran, on the
     * seeding machine's clock — so the pace panel, which measures on the
     * viewer's clock, shows a round actually under way at whatever hour this
     * is walked. A fixed "17:30" read as not-started all afternoon.
     */
    const offAt = new Date(Date.now() - 75 * 60_000);
    const shotgunTime = `${String(offAt.getHours()).padStart(2, "0")}:${String(offAt.getMinutes()).padStart(2, "0")}`;
    const backRound = await prisma.stage.create({
      data: {
        eventId: backNine.id,
        position: 0,
        description: "Back nine",
        type: "Stroke Play Round",
        format: "Stableford",
        holes: 9,
        nine: "back",
        courseId: home.id,
        teeId: homeTee("White").id,
        scoringBasis: "net",
        handicapAllowance: 95,
        playedOn: dayOffset(0),
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "shotgun",
          groups: shotgun.map((g) => ({ name: g.name, startHole: g.startHole, time: shotgunTime, playerIds: g.players.map((p) => p.id) })),
        }),
        teeSheetPublished: true,
        // Where the holes are cut tonight, in the round's own order (10-18).
        pinSheet: JSON.stringify([
          { on: 22, side: "R", off: 6 },
          { on: 15, side: "C", off: 0 },
          { on: 30, side: "L", off: 4 },
          { on: 12, side: "R", off: 5 },
          { on: 26, side: "C", off: 0 },
          { on: 18, side: "L", off: 7 },
          { on: 9, side: "R", off: 3 },
          { on: 24, side: "L", off: 5 },
          { on: 20, side: "C", off: 0 },
        ]),
        paceMinutes: 240,
      },
    });
    const PARS_BACK = PARS_18.slice(9);
    const backRand = rng(177);
    for (const g of shotgun) {
      // How far each four has got, counted from its own starting hole: the
      // 12th tee's is four holes in, the 10th tee's is done, the 15th's
      // has two holes on the card.
      const played = g.startHole === 3 ? 4 : g.startHole === 1 ? 9 : 2;
      for (const p of g.players) {
        const full = cardFor(PARS_BACK, backRand, p.handicap);
        const strokes = full.map((s, idx) => {
          const k = (idx - (g.startHole - 1) + 9) % 9; // holes since this group's start
          return k < played ? s : null;
        });
        await prisma.scorecard.create({
          data: { eventId: backNine.id, stageId: backRound.id, playerId: p.id, strokes: JSON.stringify(strokes), status: "entered" },
        });
      }
    }

    /**
     * A TOURNAMENT WHOSE CARD WAS TYPED IN, with no course row behind it.
     *
     * Every other tournament here points at a stored course, so the fallback
     * every reader takes when there is none — the event's own hand-entered
     * pars and stroke index — was never walked. The player's card read that
     * card UN-narrowed: a nine-hole round took its dots off an eighteen-hole
     * index sliced to nine (1,3,5,…,17), which is the fault `cardForStage`
     * exists to prevent (fixed in #707). A charity day is exactly who types a
     * card in by hand.
     */
    // LAST FRIDAY, not today. Seeded for today it put the signed-in player in
    // four events on one day (the medal, the cup, the back nine and this),
    // which no member does (site session, 2026-09-29). The back nine has to be
    // today — pace and the live hole numbering are only drawn for a round
    // played today — and an evening nine after a day's golf is plausible;
    // a charity day on top of it is not.
    const charityDay = onWeekday(5, 0);
    const charity = await makeEvent("charity", "Hospice Charity Day — Front Nine Medal", {
      status: "live",
      shape: "single",
      format: "stroke",
      sideStyle: "individual",
      dates: dayOffset(charityDay),
      course: "Glenbervie Farm Course (card entered by hand)",
      customPars: JSON.stringify(PARS_18),
      customYards: JSON.stringify(YARDS_18),
      customStrokeIndex: JSON.stringify(SI_18),
      leaderboardVisibility: "public",
      moneyMode: "none",
      capacity: 40,
      // Launched the week before it was played, not after it.
      launchedAt: new Date(Date.now() + (charityDay - 7) * 864e5),
    });
    const charityField = await enter(charity, [0, 2, 4, 6, 8, 10, 12, 14], { teeByPreference: false });
    const charityRound = await prisma.stage.create({
      data: {
        eventId: charity.id,
        position: 0,
        description: "Front nine",
        type: "Stroke Play Round",
        format: "Stroke Play",
        holes: 9,
        nine: "front",
        scoringBasis: "net",
        handicapAllowance: 95,
        playedOn: dayOffset(charityDay),
        teeSheet: teeSheetFor(charityField, 13 * 60),
        teeSheetPublished: true,
      },
    });
    const charRand = rng(191);
    for (const [i, p] of charityField.entries()) {
      const full = cardFor(PARS_18.slice(0, 9), charRand, p.handicap);
      await prisma.scorecard.create({
        data: {
          eventId: charity.id,
          stageId: charityRound.id,
          playerId: p.id,
          // The signed-in player's card stops five holes in — never finished
          // on the day, which is the state a hand-entered card is walked in;
          // everybody else's is done and approved.
          strokes: JSON.stringify(i === 0 ? full.map((s, h) => (h < 5 ? s : null)) : full),
          status: i === 0 ? "entered" : "approved",
          approvedBy: i === 0 ? "" : organizer.name,
          approvedAt: i === 0 ? null : new Date(),
        },
      });
    }

    /* ======================================= 7. two still taking entries == */

    /**
     * REGISTRATION, IN ITS TWO STATES, and the signed-in player is in a
     * DIFFERENT one in each.
     *
     * Open with room, where they have not entered — the row on `/me/events`
     * that carries an Enter button. And full, where they are on the waiting
     * list — the row that carries a place in a queue. Neither is reachable from
     * a fixture where the one player is confirmed in the one tournament.
     */
    const captains = await makeEvent("captains", "Captain’s Day — Open Entry", {
      status: "draft",
      shape: "single",
      format: "stroke",
      dates: dayOffset(28),
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      regOpens: dayOffset(-7),
      regDeadline: dayOffset(21),
      registrationOpen: true,
      registrationToken: `${MARK}reg1`,
      registrationApproval: "auto",
      capacity: 40,
      moneyMode: "",
      leaderboardVisibility: "participants",
    });
    await prisma.eventCourse.create({ data: { eventId: captains.id, courseId: home.id } });
    // Eighteen in, and the signed-in player is NOT one of them.
    await enter(captains, Array.from({ length: 18 }, (_, i) => i + 6));

    const scramble = await makeEvent("scramble", "Autumn Am-Am Scramble — Waiting List", {
      status: "draft",
      shape: "single",
      format: "stroke",
      sideStyle: "teams",
      dates: dayOffset(45),
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      regOpens: dayOffset(-21),
      regDeadline: dayOffset(38),
      registrationOpen: true,
      registrationToken: `${MARK}reg2`,
      registrationApproval: "approve",
      capacity: 12,
      moneyMode: "",
      leaderboardVisibility: "participants",
    });
    await prisma.eventCourse.create({ data: { eventId: scramble.id, courseId: home.id } });
    await enter(scramble, Array.from({ length: 12 }, (_, i) => i + 10));
    // Full, so the next three are on the list — ours first.
    await enter(scramble, [0, 1, 2], { status: "waitlisted" });

    /* ================================================== 8. a bare draft === */

    /**
     * A NAME AND NOTHING ELSE, which is the state every club is in for their
     * first ten minutes — and the state `verify-lifecycle.mjs` exists because
     * nothing else renders. `/entry` returned 500 on a tournament with no
     * rounds for exactly this reason.
     */
    await makeEvent("draft", "Winter Series — Not Yet Planned", {
      status: "draft",
      shape: "series",
      format: "stroke",
    });

    /**
     * AND THE SAME STATE WITH THE PLAYER IN IT, which is the half nothing
     * could reach.
     *
     * Captain's Day above keeps the signed-in player OUT on purpose, so that
     * `/me/events` has a row with an Enter button on it; the Winter Series has
     * no entrants at all. So every roundless tournament in this fixture was
     * one the player could only ever look at from outside, and the player's
     * own screens for "entered, and the club has not added a round yet" were
     * unreachable — which is exactly the state a club is in between taking
     * entries and deciding the format, and a common one.
     *
     * Walking it on 2026-09-20 found three untrue sentences at once: `/me/card`
     * told a CONFIRMED entrant "You aren't entered in this tournament", Today
     * promised "your position appears as soon as the first hole goes in" and
     * named an opponent, and `/me/board` ranked the whole field on nothing.
     * `verify-lifecycle.mjs` walks this state for the ORGANIZER and found the
     * `/entry` 500; nobody had walked the player.
     */
    const meeting = await makeEvent("meeting", "Spring Meeting — Format To Follow", {
      status: "draft",
      shape: "single",
      format: "stroke",
      dates: dayOffset(60),
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      regOpens: dayOffset(-3),
      regDeadline: dayOffset(50),
      registrationOpen: true,
      registrationToken: `${MARK}reg3`,
      registrationApproval: "auto",
      capacity: 40,
      moneyMode: "",
      leaderboardVisibility: "participants",
    });
    await prisma.eventCourse.create({ data: { eventId: meeting.id, courseId: home.id } });
    // Ours FIRST, so the signed-in player is confirmed and there is no round.
    await enter(meeting, [0, 3, 4, 5, 7, 8, 11]);

    /* ============================ 10. every other format the app plays ==== */

    /**
     * THE FESTIVAL, AND WHY IT IS NOT A REAL CLUB FIXTURE.
     *
     * Everything else here is a tournament a club would actually run. This one
     * is a sweep: one round for every format in `src/lib/formats.ts` that the
     * nine fixtures above never reach — eleven of the sixteen, including every
     * four-person side and both ways a side can carry a ball.
     *
     * It exists because of what walking the five already-covered formats found
     * on 2026-09-20. A side files `TeamScorecard` and not `Scorecard`, and four
     * separate screens reported that absence as "nothing has been played" — on
     * the two team formats the club happened to play. Nothing was different
     * about those two: the other seven team formats were simply never looked
     * at, by any screen, ever.
     *
     * Sampling formats finds defects at a constant rate; covering the list
     * closes the class. See the CLAUDE.md note "SWEEP THE CLASS, NOT THE
     * INSTANCE" — this is the seeder's half of it.
     */
    const festival = await makeEvent("festival", "Festival of Formats — a round of everything", {
      status: "completed",
      shape: "series",
      format: "stroke",
      dates: `${dayOffset(-20)} onwards`,
      course: `${MARK}-Braid Hollow — Championship Course`,
      courseId: home.id,
      defaultTeeId: homeTee("White").id,
      customPars: JSON.stringify(PARS_18),
      customYards: JSON.stringify(YARDS_18),
      customStrokeIndex: JSON.stringify(SI_18),
      leaderboardVisibility: "public",
      moneyMode: "off",
      capacity: 16,
      launchedAt: new Date(Date.now() - 21 * 864e5),
    });
    await prisma.eventCourse.create({ data: { eventId: festival.id, courseId: home.id } });
    const festField = await enter(festival, Array.from({ length: 16 }, (_, i) => i));

    /**
     * The tour, and the three things a round needs to be built correctly.
     *
     * `side` is how many play together, `ball` is whether they file one card
     * or one each, and `basis` is what the round is decided on. All three come
     * from the format catalogue, and `seeder-plays-every-format.test.ts` checks
     * this table against it — a table copied by hand out of a file that
     * changes is a table that will quietly stop matching, and then this whole
     * sweep is seeding rounds that cannot be scored.
     *
     * Sizes are the catalogue's own `sideSize`: fours for the scrambles and
     * for Best Ball and Shamble, which have never been seeded at their maximum
     * and are where a count-best rule would go wrong if it were wrong.
     */
    const TOUR = [
      { format: "Modified Stableford", side: 1, ball: "individual", basis: "stableford" },
      { format: "Skins", side: 1, ball: "individual", basis: "net" },
      // A Nassau is three BETS ON A MATCH — front, back and the eighteen — so
      // it is recorded as matches and `nassauBoard` reads nothing else. Seeded
      // with stroke cards first, which left the board honestly reporting "no
      // matches in this round yet" over sixteen returned cards.
      { format: "Nassau", side: 1, ball: "individual", basis: "net", matches: true },
      { format: "Best Ball", side: 4, ball: "individual", basis: "net" },
      { format: "Shamble", side: 4, ball: "individual", basis: "net" },
      { format: "Alternate Shot", side: 2, ball: "single", basis: "net" },
      { format: "Chapman / Pinehurst", side: 2, ball: "single", basis: "net" },
      { format: "Greensomes", side: 2, ball: "single", basis: "net" },
      { format: "Scramble", side: 4, ball: "single", basis: "gross" },
      { format: "Texas Scramble", side: 4, ball: "single", basis: "net" },
      // Scored by the committee. No cards on purpose: the app refuses to rank
      // this format, and a fixture with cards on it would be testing a screen
      // against data the real thing never has.
      { format: "Other (scored by hand)", side: 1, ball: "individual", basis: "net", byHand: true },
    ];

    const festRand = rng(131);
    const festDays = festivalDays(TOUR.length);
    for (const [i, t] of TOUR.entries()) {
      const round = await prisma.stage.create({
        data: {
          eventId: festival.id,
          position: i,
          description: t.format,
          type: "Stroke Play Round",
          format: t.format,
          holes: 18,
          courseId: home.id,
          teeId: homeTee("White").id,
          scoringBasis: t.basis,
          playedOn: dayOffset(festDays[i]),
          teeSheet: teeSheetFor(festField),
          teeSheetPublished: true,
        },
      });
      if (t.byHand) continue;

      /**
       * A ROUND RECORDED AS MATCHES, not as cards.
       *
       * The full eighteen on every one of them: `legalMatch` stops a match the
       * moment it cannot be turned round, which is right for match play and
       * wrong here — a Nassau's third bet is the whole eighteen, and a card
       * that stops on the 15th leaves it undecidable for ever.
       */
      if (t.matches) {
        // A match belongs to a group — the draw it came out of. One flight
        // here, because the point of this round is the Nassau board and not
        // the draw.
        const flight = await prisma.group.create({
          data: { eventId: festival.id, name: `${MARK} nassau draw`, position: 0 },
        });
        for (let at = 0; at + 1 < festField.length; at += 2) {
          const a = festField[at];
          const b = festField[at + 1];
          await prisma.match.create({
            data: {
              eventId: festival.id,
              stageId: round.id,
              groupId: flight.id,
              courseId: home.id,
              round: at / 2 + 1,
              playerAId: a.id,
              playerBId: b.id,
              holes: JSON.stringify(
                Array.from({ length: 18 }, () => {
                  const r = festRand();
                  return r < 0.4 ? "A" : r < 0.8 ? "B" : "H";
                }),
              ),
              scoreStatus: "confirmed",
              scoredAt: new Date(Date.now() - 18 * 864e5),
              enteredBy: a.name,
              enteredById: a.id,
            },
          });
        }
        continue;
      }

      if (t.side === 1) {
        for (const p of festField) {
          await prisma.scorecard.create({
            data: {
              eventId: festival.id,
              stageId: round.id,
              playerId: p.id,
              strokes: JSON.stringify(cardFor(PARS_18, festRand, p.handicap)),
            },
          });
        }
        continue;
      }

      for (let at = 0; at < festField.length; at += t.side) {
        const onSide = festField.slice(at, at + t.side);
        const side = await prisma.team.create({
          data: {
            eventId: festival.id,
            stageId: round.id,
            name: onSide.map((p) => p.name.split(" ")[0]).join(" & "),
            seed: at / t.side + 1,
          },
        });
        await prisma.teamMember.createMany({
          data: onSide.map((p, position) => ({ teamId: side.id, playerId: p.id, position })),
        });
        if (t.ball === "single") {
          // One ball between them: the card is the SIDE's and `playerId` stays
          // empty. Played off roughly the best handicap on the side, which is
          // what a scramble or an alternate shot scores like.
          await prisma.teamScorecard.create({
            data: {
              eventId: festival.id,
              stageId: round.id,
              teamId: side.id,
              playerId: "",
              strokes: JSON.stringify(
                cardFor(PARS_18, festRand, Math.min(...onSide.map((p) => p.handicap))),
              ),
            },
          });
        } else {
          for (const p of onSide) {
            await prisma.teamScorecard.create({
              data: {
                eventId: festival.id,
                stageId: round.id,
                teamId: side.id,
                playerId: p.id,
                strokes: JSON.stringify(cardFor(PARS_18, festRand, p.handicap)),
              },
            });
          }
        }
      }
    }

    /* ------------------------------------------------------- club messages */

    /**
     * Two threads: one on the CLUB, which outlives every tournament, and one
     * on the medal. `scopeKey` is `kind:id` — see domain/messaging.ts — and the
     * club and event scopes carry no id of their own because the row already
     * says which club or event it hangs off.
     */
    const clubThread = await prisma.thread.create({
      data: {
        organizationId: org.id,
        eventId: null,
        scopeKey: "club:",
        title: `${MARK} Course news`,
        createdByKey: organizer.email,
        createdByName: organizer.name,
      },
    });
    await prisma.threadParticipant.createMany({
      data: [
        { threadId: clubThread.id, whoKey: organizer.email },
        { threadId: clubThread.id, whoKey: player.email },
      ],
    });
    await prisma.message.createMany({
      data: [
        {
          threadId: clubThread.id,
          authorKey: organizer.email,
          authorName: organizer.name,
          body: "Greens are being hollow-tined on Monday and Tuesday. Temporary greens on the 4th and the 13th.",
        },
        {
          threadId: clubThread.id,
          authorKey: player.email,
          authorName: player.name,
          body: "Is the Thursday league still on that week?",
        },
        {
          threadId: clubThread.id,
          authorKey: organizer.email,
          authorName: organizer.name,
          body: "It is — the two temporaries are both par 3s, so the card stands.",
        },
      ],
    });

    const medalThread = await prisma.thread.create({
      data: {
        organizationId: org.id,
        eventId: medal.id,
        scopeKey: "event:",
        title: `${MARK} Medal day`,
        createdByKey: organizer.email,
        createdByName: organizer.name,
      },
    });
    await prisma.threadParticipant.createMany({
      data: [
        { threadId: medalThread.id, whoKey: organizer.email },
        { threadId: medalThread.id, whoKey: player.email },
      ],
    });
    await prisma.message.create({
      data: {
        threadId: medalThread.id,
        authorKey: organizer.email,
        authorName: organizer.name,
        body: "First tee at 08:10. Please return your card to the shop, signed by your marker.",
      },
    });

    /**
     * A COMPLETED TOURNAMENT'S ROUNDS ARE CLOSED — because completing one in
     * the app closes them (`setEventStatus`, Ajay's call on 2026-09-26), and
     * this seeder writes `status: "completed"` directly instead of going
     * through it. Without this the championship kept round 2 open, and the
     * players cut after round 1 ranked among those who played 36 holes.
     * Stamped at the tournament's own completion time where it has one.
     */
    for (const ev of [champs, festival]) {
      const row = await prisma.event.findUnique({ where: { id: ev.id }, select: { completedAt: true } });
      await prisma.stage.updateMany({
        where: { eventId: ev.id, closedAt: null },
        data: { closedAt: row?.completedAt ?? new Date() },
      });
    }

    /* ------------------------------------------- a plan, and a season on it */

    /**
     * A BIRDIE CLUB, WITH AN ORDER OF MERIT UNDER WAY.
     *
     * Until 2026-10-13 this club had no plan at all, which is the free one —
     * and so did the e2e fixture's. The season table comes with Birdie, so
     * every walk that opened Season standings, on either club, found a
     * sentence saying it was locked. The screen behind it had never been drawn
     * by anything, and the first time it was used it turned out a club could
     * only ever start one season (`e2e/seasons.spec.ts`). (The honours board
     * was open all along: a club from before the plan terms keeps it.)
     *
     * A state nothing can express is a state nobody walks. So this club pays:
     * the every-screen walk, the control crawl and the stranger sweep now see
     * the table with a finished championship counted in it, a medal that is
     * not finished and says so, and a champion waiting to go on the board. The
     * LOCKED state is still walked — the e2e fixture's club is still on no plan.
     *
     * No `planTermsApply`: the row unlocks what Birdie includes and leaves the
     * club past the published limits, like any club that predates them. Eleven
     * tournaments and a roster of this size are more than Birdie allows a new
     * club, and this fixture is not about that.
     */
    await prisma.subscription.create({ data: { organizationId: org.id, plan: "society", status: "active" } });
    const season = await prisma.series.create({
      data: {
        organizationId: org.id,
        name: `${MARK}-Order of Merit`,
        description: "",
        // A table SHORTER than the field, so the places past it score nothing:
        // the cell a twenty-place default table cannot reach with sixteen home.
        pointsTable: JSON.stringify([50, 40, 32, 26, 22, 18, 15, 12, 10, 8]),
        bestOf: 0,
        minEvents: 0,
      },
    });
    await prisma.event.updateMany({ where: { id: { in: [champs.id, medal.id] } }, data: { seriesId: season.id } });

    return {
      org,
      season: { id: season.id, name: season.name },
      organizer: { session: sign(signedInNow(organizer.id)), email: organizer.email },
      player: { session: sign(signedInNow(player.id)), email: player.email, name: player.name },
      events: built,
      /** The tournament both cookies open on: the live medal. */
      landing: medal,
      shareTokens: {
        medal: medal.shareToken,
        champs: champs.shareToken,
        twilight: twilight.shareToken,
        team: teamEvent.shareToken,
        cup: cup.shareToken,
        flights: flighted.shareToken,
      },
      counts: { members: members.length, events: built.length },
    };
  } finally {
    await prisma.$disconnect();
  }
}

/* --------------------------------------------------------------------- main */

/**
 * THE FIXTURE MAY ONLY HOLD WHAT THE APP CAN WRITE.
 *
 * This script writes rows with Prisma directly, so none of the app's own
 * refusals apply to it — and a walk over a row no club could store finds
 * "defects" in a state that cannot happen, or hides real ones behind it. Two
 * bills here carried payments that did not sum to the bill, which `addExpense`
 * refuses in as many words; the member's Money screen then named one payer
 * beside a balance that only made sense with two.
 *
 * Checked on the rows as stored, after the seed, so a later edit to any bill
 * above is held to the same rule without having to remember it exists.
 */
async function assertStorableMoney(organizationId) {
  const prisma = new PrismaClient();
  let bills;
  try {
    bills = await prisma.expense.findMany({
      where: { event: { organizationId } },
      select: { description: true, amountCents: true, payments: { select: { amountCents: true } } },
    });
  } finally {
    await prisma.$disconnect();
  }
  const bad = bills.filter(
    (b) => b.payments.length > 0 && b.payments.reduce((s, p) => s + p.amountCents, 0) !== b.amountCents,
  );
  if (bad.length > 0) {
    throw new Error(
      `Seeded bills whose payments do not add up to the bill (addExpense refuses these): ${bad
        .map((b) => b.description)
        .join("; ")}`,
    );
  }
}

async function main() {
  refuseNonLocal();

  if (process.argv.includes("--teardown")) {
    await teardown();
    console.log(`Removed everything marked "${MARK}".`);
    return;
  }

  const data = await seed();
  await assertStorableMoney(data.org.id);

  const lines = [
    "",
    `Seeded ${data.org.name}`,
    `  ${data.counts.members} members, ${data.counts.events} tournaments, 2 courses.`,
    "",
    ...data.events.map((e) => `  ${e.status.padEnd(13)} ${e.name}`),
    "",
    "Paste these into the browser console at http://localhost:3100, then reload.",
    "",
    `The club secretary (admin on every tournament):`,
    "",
    `  document.cookie='ng_session=${data.organizer.session}; path=/'`,
    `  document.cookie='ng_active_event=${sign(data.landing.id)}; path=/'`,
    "",
    /**
     * A PLAYER IS A DIFFERENT APP, not a narrower console — and this one is
     * confirmed in EIGHT of the eleven tournaments, waitlisted in a ninth and
     * merely able to look at a tenth. Each of those is a different set of
     * sentences, and the three that are not "confirmed and playing" are where
     * every defect walking this fixture has found on the player side has been.
     * That is the whole reason this fixture exists: the class of
     * defect a test suite is blind to is two screens answering one question
     * differently, and it is sharpest between what the organizer sees and what
     * the player in the same tournament sees.
     */
    `${data.player.name} — /me and the play shell:`,
    "",
    `  document.cookie='ng_session=${data.player.session}; path=/'`,
    `  document.cookie='ng_active_event=${sign(data.landing.id)}; path=/'`,
    "",
    "Public boards, signed out:",
    ...Object.entries(data.shareTokens).map(([k, t]) => `  /live/${t}   (${k})`),
    "",
    `Remove it all with:  node --env-file=.env scripts/seed-club.mjs --teardown`,
    "",
  ];
  console.log(lines.join("\n"));
}

// Only when run as a script. `e2e/everything.spec.ts` imports seed() and
// teardown(), and an import must not reseed the club as a side effect.
// By the script's own name rather than `import.meta`: Playwright loads this
// file through a transform that has no `import.meta`.
if (basename(process.argv[1] ?? "") === "seed-club.mjs") {
  main().catch((e) => {
    console.error(String(e?.stack ?? e?.message ?? e));
    process.exitCode = 1;
  });
}

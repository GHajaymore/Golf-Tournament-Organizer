import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * A PRIZE LINE FOLLOWS ITS FLIGHT EVERY TIME, OR SOMEBODY IS TOLD (hard cases written before the build, 20 Dec 2026).
 *
 * The secretary renames a flight or a cup team, makes the flights again, or makes fewer of them. After each press the prize
 * list, the winner list on Winners & money and the record are read as the secretary reads them. Written from the review and the
 * QA gate of 19 Dec, not from the code. A test named CONTROL is right already and has to stay right.
 *
 * What holds at every press: a line takes the new name, or keeps its words and the press says so BY NAME; and no rename ever
 * moves an amount, a winner, an order or whether a line counts.
 *
 * Sections 4, 5 and 6 and the rows 4.1 to 6.11 are the Golf Product Lead's ruling of 20 Dec; (Q) and Q1 to Q12 are the QA
 * Director's of the same day, with Q1b, Q1c, Q5b, 5.10b, 5.10c, Q13 to Q16 and P3 from the QA Director's decisions on the design.
 * Where the two differ, on "Aces best pair", the QA Director's binds. The words a screen must show are theirs to the letter.
 *
 * Rows S1 to S9 are the QA Director's ruling 2 AS CORRECTED the same afternoon, and Q4 and Q14 as they now read are the last word of
 * that evening: a name the tournament does not have puts nobody first where it says SOME of the players ("Seniors"), a part of the
 * play ("Round 4", "Front nine", "Saturday") or a game no finishing order decides ("Skins"). Any other, a sponsor's above all, is a
 * prize of the whole field, and the page says so.
 *
 * Par 72, every hole par 4. Net is gross less the handicap (whole handicaps, the full allowance).
 *
 *   flight A   a1 33+37 = 70 -  2 = 68    a2 39+38 = 77 -  4 = 73    a3 40+40 = 80 -  6 = 74     a4 42+41 = 83 -  8 = 75
 *   flight B   b1 39+39 = 78 - 12 = 66    b2 43+40 = 83 - 14 = 69    b3 44+44 = 88 - 16 = 72     b4 44+45 = 89 - 16 = 73
 *   flight C   c1 47+44 = 91 - 20 = 71    c2 45+45 = 90 - 17 = 73    c3 50+50 = 100 - 24 = 76    c4 52+52 = 104 - 26 = 78
 *
 * Best of the whole field is b1 on 66. Best of flight A a1, of B b1, of C c1; the lowest gross in C is c2.
 */
type Row = Record<string, unknown>;
type Entry = [id: string, flight: string, handicap: number, out: number, back: number];
/** What a press answers: `said` is the line shown beside it. */
type Pressed = { ok: boolean; error?: string; said?: string };

const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/prizes", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (orig) => ({ ...(await orig<object>()), sessionOnScreen: async () => session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/entitlements", async (orig) => ({ ...(await orig<object>()), organizationAllows: async () => true }));
const { loadEventState } = await import("@/lib/services/tournament");
const { prizeFieldFor, prizeAwardWhenNow } = await import("@/lib/services/prize-field");
const { prizesToConfirmAgain } = await import("@/lib/services/confirm-again");
const { PRIZE_CONFIRM_AGAIN, TOURNAMENT_REOPENED, prizeTakenBackDetail } = await import("@/lib/domain/confirm-again");
const { FORMAT_NAMES } = await import("@/lib/formats");
const { bracketDraws } = await import("@/lib/domain/my-tie");
const { PRIZE_CATEGORY_MAX } = await import("@/lib/domain/prize-amount");
const { PrizesClient } = await import("@/components/PrizesClient");
const { correctionColumns } = await import("./correction-fixture");
const { setUpCup, FIVE_AND_FOUR } = await import("./a-cup-in-memory");
const T = await import("@/app/actions/tournament");
const Cup = await import("@/app/actions/cup");

const FIELD: Entry[] = [
  ["a1", "A", 2, 33, 37], ["a2", "A", 4, 39, 38], ["a3", "A", 6, 40, 40], ["a4", "A", 8, 42, 41],
  ["b1", "B", 12, 39, 39], ["b2", "B", 14, 43, 40], ["b3", "B", 16, 44, 44], ["b4", "B", 16, 44, 45],
  ["c1", "C", 20, 47, 44], ["c2", "C", 17, 45, 45], ["c3", "C", 24, 50, 50], ["c4", "C", 26, 52, 52],
];
const closed = () => new Date("2026-12-12T18:00:00Z");
/** Nine fours with the strokes over or under 36 put on one hole at a time. */
const nine = (total: number) => {
  const holes = Array<number>(9).fill(4);
  for (let i = 0; i < Math.abs(total - 36); i++) holes[i % 9] += Math.sign(total - 36);
  return holes;
};

/** A medal still being set up, its cards already typed, so `played` is all it takes to see who each list opens on. */
function seed(field: Entry[] = FIELD, o: { event?: Row; stage?: Row } = {}) {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz medal", dates: "12 December 2026", format: "stroke", course: "zz course", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "draft", createdAt: new Date("2026-12-10T10:00:00Z"),
    customPars: JSON.stringify(Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), ...o.event,
  });
  [...new Set(field.map((f) => f[1]).filter(Boolean))].forEach((f, i) => fake.add("Group", { id: f, eventId: "e", name: f, position: i }));
  fake.add("Stage", { id: "s0", eventId: "e", position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, closedAt: null, ...o.stage });
  field.forEach(([id, flight, handicap, out, back], i) => {
    fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap, seed: i + 1, email: `${id}@example.invalid`, memberId: `m-${id}`, status: "confirmed", groupId: flight || null });
    if (out) fake.add("Scorecard", { eventId: "e", stageId: "s0", playerId: id, strokes: JSON.stringify([...nine(out), ...nine(back)]), status: "approved" });
  });
}
const event = () => fake.db.Event[0];
const flightName = (id: string) => fake.db.Group.find((g: Row) => g.id === id)!.name;
const launched = () => ({ status: "live", launchedAt: new Date("2026-12-11T08:00:00Z") });
const COMPLETED = { status: "completed", completedAt: new Date("2026-12-12T19:00:00Z") };
/** "Generate flights", pressed with nothing played: the cards are put in afterwards, as the club would have them. */
const madeAgain = async (flights: number): Promise<Pressed> => {
  const cards = fake.db.Scorecard ?? [];
  fake.db.Scorecard = [];
  const pressed: Pressed = await T.regenGroups("divisions", "count", flights);
  fake.db.Scorecard = cards;
  return pressed;
};
/** The round is over: prizes may be awarded, and each list opens on a place. */
const played = () => {
  Object.assign(event(), launched());
  fake.db.Stage[0].closedAt = closed();
};
/** The organizer's correction of a live tournament, open on one part of it. */
const correcting = (scope: "flights" | "cup") => Object.assign(event(), correctionColumns(String(event().name), scope));

const lines = () => [...(fake.db.Prize ?? [])].sort((a, b) => Number(a.position) - Number(b.position));
const names = () => lines().map((p) => p.category);
const words = (id: string) => String(lines().find((p) => p.id === id)!.category);
/** Everything about every line but its words: what no rename may touch. */
const money = () => lines().map((p) => ({ id: p.id, position: p.position, amount: p.amount, winnerId: p.winnerId, detail: p.detail, counts: p.countsForOnePrize }));
/** What the record holds of a kind of press. */
const recorded = (action: string) => (fake.db.AuditLog ?? []).filter((a: Row) => a.action === action).map((a: Row) => String(a.detail));
const lastRecorded = (action: string) => recorded(action).at(-1) ?? "";

/** A line typed by the club, with its amount, and its winner where there is one. Its id. */
async function line(category: string, amount = 50, winnerId: string | null = null): Promise<string> {
  expect(await T.addPrize(category, amount)).toEqual({ ok: true });
  const made = lines().at(-1)!;
  Object.assign(made, { winnerId });
  return String(made.id);
}

/** What the secretary reads beside the press, or in words that it was silent or not done. */
const beside = (p: Pressed) => p.said ?? (p.ok ? "NOTHING WAS SAID beside the press" : `NOT DONE: ${p.error ?? JSON.stringify(p)}`);

/** The whole of Winners & money as the secretary sees it: the markup, and the words that stand between its tags. */
async function moneyPage() {
  const f = prizeFieldFor((await loadEventState("e"))!, await prizeAwardWhenNow("e"));
  const stored = lines().map((p) => ({ id: String(p.id), category: String(p.category), detail: "", amount: Number(p.amount), winnerId: p.winnerId as string | null, counts: Boolean(p.countsForOnePrize) }));
  const again = await prizesToConfirmAgain("e", stored);
  const rows = stored.map((p) => ({ ...p, confirmAgain: again.get(p.id) }));
  const html = renderToStaticMarkup(
    <PrizesClient part="settle" {...f} prizes={rows} onePrizePerPlayer={Boolean(event().onePrizePerPlayer)} locked={event().status === "completed"} />,
  );
  return { text: html, reads: [...html.matchAll(/>([^<]+)</g)].map((m) => m[1]).join("") };
}
/** Every winner list of it, by its line: the names without its "Not awarded", and the one chosen. */
const winnerLists = (text: string) =>
  new Map(
    [...text.matchAll(/<select[^>]*aria-label="Winner of ([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)].map((m) => {
      const options = [...m[2].matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map((o) => ({ chosen: /\sselected/.test(o[1]), says: o[2] }));
      return [m[1], { offered: options.slice(1).map((o) => o.says), chosen: options.find((o) => o.chosen)?.says ?? "" }] as const;
    }),
  );
/** One prize line of it. */
async function onTheMoneyPage(category: string) {
  const { text, reads } = await moneyPage();
  const list = winnerLists(text).get(category);
  if (!list) throw new Error(`no prize line "${category}" on the screen`);
  return { ...list, reads };
}
const offered = async (category: string) => (await onTheMoneyPage(category)).offered;
/** Only the names of a list, without a place or a flight. */
const onlyNames = (list: readonly string[]) => list.map((o) => o.replace(/^T?\d+\. /, "").split(" · ")[0]);
const EVERYBODY = FIELD.map(([id]) => `zz ${id}`);

const UNKNOWN = (name: string) => `“${name}” is not a flight, team or round in this tournament, so nobody is put first. Choose the winner from everyone.`;
/** A name that says nothing of who may win it: a sponsor's, or a flight's that is gone. There is never any advice after it. */
const FOR_THE_FIELD = (name: string) => `“${name}” is not a flight, team or round in this tournament, so this prize is offered to the whole field.`;
/** A game played for hole by hole, which no finishing order decides. The name is not wrong, so there is never any advice after it. */
const GAME = (game: string) => `The order of the field does not decide “${game}”, so nobody is put first. Choose the winner from everyone.`;
const GONE = (flight: string) => `There is no ${flight} in this tournament, so nobody is put first. Choose the winner from everyone.`;
/** Added to either while the line may be removed and nobody has held it: not once completed, nor where its winner was taken back. */
const PUT_IT_RIGHT = "If the name is wrong, remove this prize on Prizes and add it again with the right name.";
const advised = (note: string) => `${note} ${PUT_IT_RIGHT}`;
/** No screen changes a prize's name yet, so no note may say that one does. */
const NO_SUCH_SCREEN = "You can correct the name on Prizes";
/** Every such note on the page, whole, with its advice where it is given. */
const notesOn = (reads: string) =>
  [
    ...reads.matchAll(
      /(?:(?:“[^”]+” is not a flight, team or round|There is no [^.]+?) in this tournament|The order of the field does not decide “[^”]+”), so (?:nobody is put first\. Choose the winner from everyone|this prize is offered to the whole field)\.(?: If the name is wrong, remove this prize on Prizes and add it again with the right name\.)?/g,
    ),
  ].map((m) => m[0]);
/** What the page says of the name, or in words that it said nothing and whom it put first. */
const noteOn = (shown: { offered: string[]; reads: string }) => notesOn(shown.reads)[0] ?? `NO NOTE, and the list opens on “${shown.offered[0]}”`;
/** No such flight, team or round: the page says exactly this, places nobody, and offers the whole field in name order. */
async function nobodyFirst(category: string, note: string) {
  const shown = await onTheMoneyPage(category);
  expect(noteOn(shown)).toBe(note);
  expect(shown.reads).not.toContain(NO_SUCH_SCREEN);
  expect(shown.offered.filter((o) => /^T?\d+\. |next in line/.test(o)), "no places, and nobody next in line").toEqual([]);
  expect(onlyNames(shown.offered), "the whole field, in name order").toEqual(EVERYBODY);
  return shown;
}
/** The name is nobody's, and says nothing of who may win: the page says so in exactly these words, and the list opens on this player. */
async function theFieldsOwn(category: string, name: string, first: string) {
  const shown = await onTheMoneyPage(category);
  expect({ opens: shown.offered[0], note: noteOn(shown) }).toEqual({ opens: first, note: FOR_THE_FIELD(name) });
  expect(shown.reads).not.toContain(PUT_IT_RIGHT);
  expect(shown.reads).not.toContain(NO_SUCH_SCREEN);
  return shown;
}
/** The list opens on this player, and the page has nothing to say of the line's name. */
async function opensOn(category: string, first: string) {
  const shown = await onTheMoneyPage(category);
  expect(shown.offered[0]).toBe(first);
  expect(noteOn(shown)).toMatch(/^NO NOTE/);
}

/** What became of a line at one press: it went with its flight, or it kept its words and the press named it. Anything else is the fault. */
const became = (id: string, before: string, follows: string, pressed: Pressed) => {
  const now = words(id);
  if (now === follows) return "followed";
  if (now !== before) return `now reads “${now}”`;
  return (pressed.said ?? "").includes(`“${before}”`) ? "left, and said" : "left, and nothing said";
};
const leftAsTyped = (category: string) => `The prize “${category}” was left as typed. Check its name on Prizes.`;
/** More than one at one press: every line by name, never only how many. */
const bothLeftAsTyped = (one: string, two: string) => `2 prizes were left as typed: “${one}”, “${two}”. Check their names on Prizes.`;
const nowReads = (was: string, now: string) => `The prize “${was}” is now “${now}”. Its winner and amount have not changed.`;
/** Two lines that had different names have one, and nobody has won either. */
const twoOfOneName = (name: string, its: "flight" | "team" = "flight") =>
  `Two prizes are now called “${name}”. Each keeps its own amount. If one is not for this ${its}, remove it on Prizes and add it again under another name.`;
/** The same where at least one is won: the app never advises removing a prize somebody has won. */
const twoOfOneNameWon = (name: string) => `Two prizes are now called “${name}”. Each keeps its own amount and winner.`;
const wonElsewhere = (name: string, where = "another flight") => `The prize “${name}” was won by somebody in ${where}, so it keeps its name.`;

/** What somebody at another desk did while this press waited for the tournament's turn. */
const meanwhile = (what: () => void) => {
  fake.hooks.onLock = () => {
    fake.hooks.onLock = null;
    what();
  };
};

const knockout = async (sizes: number[] = [4, 4, 4]) => {
  seed(FIELD.map(([id, , h]): Entry => [id, "", h, 0, 0]), { event: { format: "match", bracketMode: "flights" }, stage: { type: "Bracket Stage", format: "Match Play" } });
  expect(await T.divideIntoFlights("handicap", sizes)).toEqual({ ok: true });
};
/** Every tie of every draw, won by the first of the two by name, so a1 wins the top flight. */
async function playTheDraw() {
  Object.assign(event(), launched());
  const view = async (d: number) => bracketDraws((await loadEventState("e"))!.brackets)[d]?.view;
  for (let d = 0; await view(d); d++) {
    for (let r = 0; (await view(d)).rounds[r]; r++) {
      for (const m of (await view(d)).rounds[r].matches) {
        if (!m.a.playerId || !m.b.playerId || m.winnerId) continue;
        const two = [m.a.playerId, m.b.playerId];
        expect(await T.recordTieResult({ key: m.key, players: [two[0], two[1]], winnerId: [...two].sort()[0], how: "played", margin: "3&2", showed: "" })).toMatchObject({ ok: true });
      }
    }
  }
  fake.db.Stage.forEach((s) => (s.closedAt ??= closed()));
  Object.assign(event(), COMPLETED);
}

beforeEach(() => {
  Object.assign(fake.hooks, { failing: "", onLock: null });
  seed();
});

describe("(a) a flight renamed twice: its line goes with it both times, and the press names its new words", () => {
  const TYPED = "Flight C best net";
  const ONCE = "Seniors best net";

  it.each([
    ["Masters", "Masters best net", null],
    ["Masters", "Masters best net", "c1"],
    ["C", TYPED, null],
    ["C", TYPED, "c1"],
  ] as const)("Flight C is Seniors, then %s: the line typed with no dash goes with it (%s, winner %s)", async (next, follows, winner) => {
    const id = await line(TYPED, 40, winner);
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
    expect(words(id), "CONTROL: the first rename takes it").toBe(ONCE);
    const before = money();
    const second: Pressed = await T.renameGroup("C", next);
    expect(second.ok).toBe(true);
    expect(became(id, ONCE, follows, second)).toBe("followed");
    expect(beside(second), "the club typed this line, so it must see the new words").toContain(`“${follows}”`);
    expect(lastRecorded("flight.rename"), "the record holds them too").toContain(`“${follows}”`);
    expect(money()).toEqual(before);
    played();
    expect((await offered(follows))[0]).toBe(`1. zz c1 · ${next === "C" ? "Flight C" : next}`);
  });

  it("the first rename names the new words too: the club typed “Flight C best net” and sees what it reads now", async () => {
    const id = await line(TYPED, 40);
    const first: Pressed = await T.renameGroup("C", "Seniors");
    expect(words(id)).toBe(ONCE);
    expect(beside(first)).toContain(`“${ONCE}”`);
    expect(lastRecorded("flight.rename")).toContain(`“${ONCE}”`);
  });

  it.each(["winner", "runner-up", "champion", "lowest gross score", "3rd place", "third net", "best nett"])(
    "“Seniors %s”: only prize words come after the name, so it goes with the flight",
    async (rest) => {
      expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
      const id = await line(`Seniors ${rest}`, 40);
      const pressed: Pressed = await T.renameGroup("C", "Masters");
      expect(became(id, `Seniors ${rest}`, `Masters ${rest}`, pressed)).toBe("followed");
      expect(beside(pressed)).toContain(`“Masters ${rest}”`);
      expect(lastRecorded("flight.rename")).toContain(`“Masters ${rest}”`);
    },
  );

  it.each([
    ["Masters", "Masters best net"],
    ["First flight", "First flight best net"],
  ])("a flight of the knockout's draw is Seniors, then %s: the same", async (next, follows) => {
    await knockout();
    const id = await line("First flight best net", 40);
    expect(await T.renameFlight(1, "Seniors")).toMatchObject({ ok: true });
    expect(words(id), "CONTROL: the first rename takes it").toBe(ONCE);
    const before = money();
    const second: Pressed = await T.renameFlight(1, next);
    expect(second.ok).toBe(true);
    expect(became(id, ONCE, follows, second)).toBe("followed");
    expect(beside(second)).toContain(`“${follows}”`);
    expect(lastRecorded("knockout.flights"), "the record holds the new words").toContain(`“${follows}”`);
    expect(money()).toEqual(before);
  });

  it("CONTROL: a line typed with a dash goes both times and back, and its list opens on the flight's best", async () => {
    const id = await line("Flight C — Winner", 40);
    for (const [name, reads] of [["Seniors", "Seniors — Winner"], ["Masters", "Masters — Winner"], ["C", "Flight C — Winner"], ["Masters", "Masters — Winner"]]) {
      expect(await T.renameGroup("C", name)).toEqual({ ok: true });
      expect(words(id)).toBe(reads);
    }
    played();
    expect((await offered("Masters — Winner"))[0]).toBe("1. zz c1 · Masters");
  });
});

describe("(b) a line is never given words that no longer say whose prize it is", () => {
  it.each([
    ["Best net Flight C", "1. zz c1 · Flight C"],
    ["Best gross Flight C", "1. zz c2 · Flight C"],
  ])("“%s”, and Flight C is called Seniors: it keeps its words, which is said and recorded, and is right when the name comes back", async (typed, opens) => {
    const id = await line(typed, 40);
    const before = money();
    const first: Pressed = await T.renameGroup("C", "Seniors");
    expect(first.ok).toBe(true);
    expect(words(id)).toBe(typed);
    expect(beside(first)).toContain(leftAsTyped(typed));
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    expect(await T.renameGroup("C", "C")).toMatchObject({ ok: true });
    expect(money()).toEqual(before);
    played();
    expect((await offered(typed))[0]).toBe(opens);
  });

  it("the same line, already won: words, winner and amount stay, and the press names it beside the one that went", async () => {
    const went = await line("Flight C — Winner", 40, "c1");
    const left = await line("Best gross Flight C", 25, "c2");
    const before = money();
    const pressed: Pressed = await T.renameGroup("C", "Seniors");
    expect([words(went), words(left)]).toEqual(["Seniors — Winner", "Best gross Flight C"]);
    expect(beside(pressed)).toContain("“Flight C — Winner” is now “Seniors — Winner”");
    expect(beside(pressed)).toContain("“Best gross Flight C”");
    expect(money()).toEqual(before);
  });

  it("a flight of the knockout's draw called Flight 2, then Seniors: the same", async () => {
    await knockout();
    expect(await T.renameFlight(1, "Flight 2")).toMatchObject({ ok: true });
    const id = await line("Best net Flight 2", 40);
    const pressed: Pressed = await T.renameFlight(1, "Seniors");
    expect(pressed.ok).toBe(true);
    expect(words(id)).toBe("Best net Flight 2");
    expect(beside(pressed)).toContain(leftAsTyped("Best net Flight 2"));
  });

  it("Flight C's prize for its ladies is not turned into the Ladies flight's", async () => {
    expect(await T.renameGroup("B", "Ladies")).toMatchObject({ ok: true });
    const id = await line("Flight C — Ladies only", 40);
    const pressed: Pressed = await T.renameGroup("C", "Gold");
    expect(pressed.ok).toBe(true);
    // "Gold — Ladies only" would be read as the Ladies flight's, and its list would open on b1.
    expect(words(id)).toBe("Flight C — Ladies only");
    expect(beside(pressed)).toContain(leftAsTyped("Flight C — Ladies only"));
  });

  it("a name too long for the line: it keeps its words, and that is said", async () => {
    const typed = "Flight C — The Harcourt Rose Bowl and a voucher for the professional's shop";
    const long = "Seniors of the Saturday Morning Roll Up";
    expect([typed.length <= PRIZE_CATEGORY_MAX, long.length <= 40, typed.length - "Flight C".length + long.length > PRIZE_CATEGORY_MAX], "CONTROL: each fits by itself").toEqual([true, true, true]);
    const id = await line(typed, 40);
    const pressed: Pressed = await T.renameGroup("C", long);
    expect(flightName("C")).toBe(long);
    expect(words(id)).toBe(typed);
    expect(beside(pressed)).toContain(leftAsTyped(typed));
  });

  it("CONTROL: “Best net Flight C” and Flight C becomes Flight D: the new words still say whose it is, so it goes", async () => {
    const id = await line("Best net Flight C", 40);
    expect(await T.renameGroup("C", "D")).toEqual({ ok: true });
    expect(words(id)).toBe("Best net Flight D");
    played();
    expect((await offered("Best net Flight D"))[0]).toBe("1. zz c1 · Flight D");
  });
});

describe("(c) a prize already won is never left behind without a word", () => {
  const three = async (won: "a1" | "b1" | null) => ({
    a: await line("Flight A — Winner", 40, won === "a1" ? won : null),
    b: await line("Flight B — Winner", 60, won === "b1" ? won : null),
    c: await line("Flight C — Winner", 20),
  });
  const THREE = ["Flight A — Winner", "Flight B — Winner", "Flight C — Winner"];

  it("A and B change names straight across and A's prize is won: it keeps its words, and the press says so", async () => {
    await three("a1");
    const before = money();
    const first: Pressed = await T.renameGroup("A", "B");
    expect(first.ok).toBe(true);
    expect(beside(first)).toContain("“Flight A — Winner”");
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    expect(await T.renameGroup("B", "A")).toMatchObject({ ok: true });
    expect(names()).toEqual(THREE);
    expect(money()).toEqual(before);
  });

  it("the same with B's prize won: said at the second press, when Flight B loses its name", async () => {
    await three("b1");
    const before = money();
    expect(await T.renameGroup("A", "B")).toMatchObject({ ok: true });
    const second: Pressed = await T.renameGroup("B", "A");
    expect(second.ok).toBe(true);
    expect(beside(second)).toContain("“Flight B — Winner”");
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    expect(names()).toEqual(THREE);
    expect(money()).toEqual(before);
  });

  it("CONTROL: nothing won, names changed straight across: the lines stay and there is nothing to say", async () => {
    await three(null);
    expect(await T.renameGroup("A", "B")).toEqual({ ok: true });
    expect(await T.renameGroup("B", "A")).toEqual({ ok: true });
    expect(names()).toEqual(THREE);
  });

  it("CONTROL: changed by way of a third name, the won prize stays with the players who played for it", async () => {
    const { a, b } = await three("a1");
    const before = money();
    expect(beside(await T.renameGroup("A", "Waiting"))).toContain("“Waiting — Winner”");
    expect(await T.renameGroup("B", "A")).toEqual({ ok: true });
    expect(beside(await T.renameGroup("A", "B"))).toContain("“Flight B — Winner”");
    expect([words(a), words(b)]).toEqual(["Flight B — Winner", "Flight A — Winner"]);
    expect(money()).toEqual(before);
    played();
    // Her flight is called B now. She led it, and she still holds the prize.
    expect(await onTheMoneyPage("Flight B — Winner")).toMatchObject({ chosen: "1. zz a1 · Flight B" });
    expect((await offered("Flight A — Winner"))[0]).toBe("1. zz b1 · Flight A");
  });

  it("CONTROL: the prize is awarded at another desk while the rename waits: it goes with the flight, and is said", async () => {
    const id = await line("Flight C — Winner", 40);
    meanwhile(() => void Object.assign(lines()[0], { winnerId: "c1" }));
    expect(beside(await T.renameGroup("C", "Seniors"))).toContain("“Seniors — Winner”");
    expect(lines().find((p) => p.id === id)).toMatchObject({ category: "Seniors — Winner", winnerId: "c1", amount: 40 });
  });
});

/** Two invented teams of six, Aces (A1 to A6) and Blues (B1 to B6). A team is one of the cup's two flights. */
describe("(d) a cup team's prize goes with the team's new name", () => {
  const cup = async () => {
    setUpCup(fake);
    expect(await T.applyPrizeStructure("flight-winners")).toEqual({ ok: true });
    Object.assign(lines()[0], { amount: 60 });
    Object.assign(lines()[1], { amount: 30 });
  };
  const rename = async (name: string): Promise<Pressed> => Cup.renameCupTeam("A", name);
  /** The team whose six players stand at the head of the list. */
  const openOn = async (category: string) => [...new Set((await offered(category)).slice(0, 6).map((o) => o.split(" · ")[1]))];

  it("CONTROL: the cup's two lines, and each opens on its own team", async () => {
    await cup();
    expect(names()).toEqual(["Aces — Winner", "Blues — Winner"]);
    expect([await openOn("Aces — Winner"), await openOn("Blues — Winner")]).toEqual([["Aces"], ["Blues"]]);
  });

  it("Aces become Albion while the cup is set up: the line goes, its list opens on their six, and the record says so", async () => {
    await cup();
    const before = money();
    expect(await rename("Albion")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Albion — Winner", "Blues — Winner"]);
    expect(money()).toEqual(before);
    expect(await openOn("Albion — Winner")).toEqual(["Albion"]);
    expect(lastRecorded("cup.teams")).toMatch(/Albion.*prize/);
  });

  it("the same with a match already won, by the organizer's correction", async () => {
    await cup();
    fake.add("Match", { id: "m1", eventId: "e", stageId: "s3", groupId: "A", round: 0, playerAId: "A1", playerBId: "B1", holes: JSON.stringify(FIVE_AND_FOUR) });
    Object.assign(event(), launched());
    correcting("cup");
    expect(await rename("Albion")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Albion — Winner", "Blues — Winner"]);
    expect(await openOn("Albion — Winner")).toEqual(["Albion"]);
  });

  it("renamed, renamed again and given its first name back: the line goes every time", async () => {
    await cup();
    // Two letters are not a name by themselves on the boards, which print "Flight US".
    for (const [name, reads] of [["Albion", "Albion — Winner"], ["US", "Flight US — Winner"], ["Americas", "Americas — Winner"], ["Aces", "Aces — Winner"]]) {
      expect(await rename(name)).toMatchObject({ ok: true });
      expect(names()).toEqual([reads, "Blues — Winner"]);
    }
  });

  it.each([
    ["ACES", "ACES — Winner"],
    ["  Albion  ", "Albion — Winner"],
  ])("typed as “%s”: the line reads %s", async (typed, reads) => {
    await cup();
    expect(await rename(typed)).toMatchObject({ ok: true });
    expect(names()).toEqual([reads, "Blues — Winner"]);
  });

  it("the prize is already won: the winner and the amount stay, and the press says the prize has a new name", async () => {
    await cup();
    Object.assign(lines()[0], { winnerId: "A1" });
    const before = money();
    const pressed = await rename("Albion");
    expect(names()).toEqual(["Albion — Winner", "Blues — Winner"]);
    expect(money()).toEqual(before);
    expect(beside(pressed)).toContain("“Aces — Winner” is now “Albion — Winner”");
  });

  it("a line typed with no dash goes too, and the press names its new words", async () => {
    await cup();
    const id = await line("Aces best pair", 20);
    const before = money();
    const pressed = await rename("Albion");
    expect(became(id, "Aces best pair", "Albion best pair", pressed)).toBe("followed");
    expect(beside(pressed)).toContain("“Albion best pair”");
    expect(lastRecorded("cup.teams")).toContain("“Albion best pair”");
    expect(money()).toEqual(before);
  });

  it("a line typed at another desk while the rename waits its turn goes too", async () => {
    await cup();
    meanwhile(() => void fake.add("Prize", { id: "late", eventId: "e", position: 9, category: "Aces — Best pair", amount: 20 }));
    expect(await rename("Albion")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Albion — Winner", "Blues — Winner", "Albion — Best pair"]);
  });

  it("the cup is completed at another desk while the rename waits its turn: refused, and neither name has changed", async () => {
    await cup();
    meanwhile(() => void Object.assign(event(), COMPLETED));
    expect(await rename("Albion")).toMatchObject({ ok: false });
    expect(flightName("A")).toBe("Aces");
    expect(names()).toEqual(["Aces — Winner", "Blues — Winner"]);
  });

  it("the line cannot be written: the team keeps its old name with it", async () => {
    await cup();
    fake.hooks.failing = "prize.updateMany";
    await expect(rename("Albion")).rejects.toThrow("prize.updateMany");
    expect(flightName("A")).toBe("Aces");
  });

  it.each([
    ["the other team's name", "blues", {}],
    ["no name", "   ", {}],
    ["any name once the cup is completed", "Albion", COMPLETED],
  ] as const)("CONTROL: %s is refused, and no line has changed", async (_, name, state) => {
    await cup();
    Object.assign(event(), state);
    const before = lines().map((p) => ({ ...p }));
    expect(await rename(name)).toMatchObject({ ok: false });
    expect(flightName("A")).toBe("Aces");
    expect(lines()).toEqual(before);
  });
});

describe("(e) the flights made again, and a prize was won under a name that has gone", () => {
  const again = () => madeAgain(3);

  it("CONTROL: while it is won it keeps its name, its winner and its amount, and the press says so", async () => {
    await T.renameGroup("C", "Seniors");
    const id = await line("Seniors — Winner", 40, "c1");
    const before = money();
    expect(beside(await again())).toBe("The prize “Seniors — Winner” already has a winner, so it keeps its name.");
    expect(flightName("C")).toBe("C");
    expect(words(id)).toBe("Seniors — Winner");
    expect(money()).toEqual(before);
    played();
    expect((await onTheMoneyPage("Seniors — Winner")).chosen).toContain("zz c1");
  });

  it("its winner is then taken back: there is no Seniors, so the list says so and puts nobody first", async () => {
    await T.renameGroup("C", "Seniors");
    const id = await line("Seniors — Winner", 40, "c1");
    expect(await again()).toMatchObject({ ok: true });
    played();
    expect(await T.setPrizeWinner(id, "")).toEqual({ ok: true });
    expect(words(id)).toBe("Seniors — Winner");
    // b1 has the best net of the field and never played in that flight.
    await nobodyFirst("Seniors — Winner", advised(UNKNOWN("Seniors")));
  });

  it("the same where the flight was called D: there is no Flight D, so the list says so and puts nobody first", async () => {
    await T.renameGroup("C", "D");
    const id = await line("Flight D — Winner", 40, "c1");
    expect(await again()).toMatchObject({ ok: true });
    played();
    expect(await T.setPrizeWinner(id, "")).toEqual({ ok: true });
    if (words(id) === "Flight C — Winner") return expect((await offered("Flight C — Winner"))[0]).toBe("1. zz c1 · Flight C");
    await nobodyFirst("Flight D — Winner", advised(GONE("Flight D")));
  });

  it("two lines of the club's own words left at that press: both are named, not counted", async () => {
    await T.renameGroup("C", "Seniors");
    const LEFT = ["Seniors Gold medal", "Seniors Silver medal"] as const;
    for (const l of LEFT) await line(l, 40);
    expect(beside(await again())).toBe(bothLeftAsTyped(...LEFT));
    expect(names()).toEqual(LEFT);
  });
});

describe("(iv) a prize for a flight that is no longer made", () => {
  /** Flight C goes into Flight B, so the tournament has two. */
  const two = () => seed(FIELD.map(([id, f, ...rest]): Entry => [id, f === "A" ? "A" : "B", ...rest]));
  const missing = (category: string, flight: string) => nobodyFirst(category, advised(GONE(flight)));

  it("three flights made two, by the press: “Flight C — Winner” says there is no Flight C", async () => {
    const id = await line("Flight C — Winner", 40);
    expect(await madeAgain(2)).toMatchObject({ ok: true });
    expect(fake.db.Group, "CONTROL: two flights").toHaveLength(2);
    expect(words(id)).toBe("Flight C — Winner");
    played();
    await missing("Flight C — Winner", "Flight C");
  });

  it.each(["Flight C — Best net", "Flight C — Best gross", "Best net (Flight C)"])("“%s” says the same, and not the field's best net or gross", async (typed) => {
    two();
    await line(typed, 40);
    played();
    await missing(typed, "Flight C");
  });

  it("only one flight is left: Flight C is missing still", async () => {
    seed(FIELD.map(([id, , ...rest]): Entry => [id, "A", ...rest]));
    await line("Flight C — Winner", 40);
    played();
    await missing("Flight C — Winner", "Flight C");
  });

  it("Flight C is called Seniors, and a line that kept its words says there is no Flight C", async () => {
    await line("Best net Flight C", 40);
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Best net Flight C"]);
    played();
    await missing("Best net Flight C", "Flight C");
  });

  it("a knockout in three flights made two: “Second flight — Winner” says there is no Second flight", async () => {
    await knockout();
    await line("Second flight — Winner", 40);
    expect(await T.divideIntoFlights("handicap", [8, 4])).toMatchObject({ ok: true });
    await playTheDraw();
    // The draw was played to its end and the tournament completed, so the prize list is locked and nothing is advised.
    await nobodyFirst("Second flight — Winner", GONE("Second flight"));
  });

  it("CONTROL: a prize won in the flight that has gone still shows its winner and keeps its amount", async () => {
    two();
    const id = await line("Flight C — Winner", 40, "c1");
    played();
    expect((await onTheMoneyPage("Flight C — Winner")).chosen).toContain("zz c1");
    expect(lines().find((p) => p.id === id)).toMatchObject({ category: "Flight C — Winner", winnerId: "c1", amount: 40 });
  });

  it("CONTROL: one flight is the whole field, and its own line opens on the leader", async () => {
    seed(FIELD.map(([id, , ...rest]): Entry => [id, "A", ...rest]));
    await line("Flight A — Winner", 40);
    played();
    await opensOn("Flight A — Winner", "1. zz b1");
  });

  it.each(["Winner", "Best net", "Club Championship", "Flight of the day", "Flight winners dinner", "In flight meal voucher"])(
    "CONTROL: “%s” is nobody's flight, so nothing is missing and it opens on the field's best",
    async (typed) => {
      two();
      await line(typed, 40);
      played();
      await opensOn(typed, "1. zz b1 · Flight B");
    },
  );
});

describe("CONTROL: what a rename never does", () => {
  it("two flights with the same prize: only the renamed flight's line goes, and no amount or winner moves", async () => {
    for (const [f, amount, winner] of [["A", 40, "a1"], ["B", 30, null], ["C", 20, "c1"]] as const) await line(`Flight ${f} — Best net`, amount, winner);
    const before = money();
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
    expect(names()).toEqual(["Flight A — Best net", "Flight B — Best net", "Seniors — Best net"]);
    expect(money()).toEqual(before);
  });

  it("Senior is renamed and Senior Ladies is not: the Ladies' line is left alone", async () => {
    await T.renameGroup("B", "Senior");
    await T.renameGroup("C", "Senior Ladies");
    await line("Senior — Winner", 40);
    await line("Senior Ladies — Winner", 30);
    expect(await T.renameGroup("B", "Masters")).toEqual({ ok: true });
    expect(names()).toEqual(["Masters — Winner", "Senior Ladies — Winner"]);
  });

  it.each([
    ["SENIORS", "SENIORS — Winner"],
    ["  Masters  ", "Masters — Winner"],
    ["Seniors", "Seniors — Winner"],
  ])("only the letters' case or the spaces at the ends: “%s” gives %s", async (typed, reads) => {
    await T.renameGroup("C", "Seniors");
    const id = await line("Seniors — Winner", 40);
    expect(await T.renameGroup("C", typed)).toEqual({ ok: true });
    expect(words(id)).toBe(reads);
    played();
    expect((await offered(reads))[0]).toMatch(/^1\. zz c1/);
  });

  it("the line was typed in small letters: it goes, and the rest of its words are the club's own", async () => {
    const id = await line("flight c — winner", 40);
    expect(await T.renameGroup("C", "Seniors")).toEqual({ ok: true });
    expect(words(id)).toBe("Seniors — winner");
  });

  it("with the cards in, the flight is renamed by a correction: the line goes, and it opens on the same player", async () => {
    const id = await line("Flight C — Winner", 40, "c1");
    played();
    expect(await T.renameGroup("C", "Seniors"), "CONTROL: locked once it is live").toMatchObject({ ok: false });
    correcting("flights");
    const before = money();
    expect(beside(await T.renameGroup("C", "Seniors"))).toContain("“Seniors — Winner”");
    expect(words(id)).toBe("Seniors — Winner");
    expect(money()).toEqual(before);
    expect(await onTheMoneyPage("Seniors — Winner")).toMatchObject({ chosen: "1. zz c1 · Seniors" });
  });

  it("the tournament is completed: the rename is refused, and nothing has changed", async () => {
    await line("Flight C — Winner", 40, "c1");
    played();
    Object.assign(event(), COMPLETED);
    const before = lines().map((p) => ({ ...p }));
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: false });
    expect(flightName("C")).toBe("C");
    expect(lines()).toEqual(before);
  });
});

describe("(4) a space or a capital never makes another flight, or another team", () => {
  const TWO_SPACES = "Flight  C — Winner";

  it("4.1 “Flight  C — Winner” typed with two spaces is Flight C's: it opens on c1", async () => {
    await line(TWO_SPACES, 40);
    played();
    await opensOn(TWO_SPACES, "1. zz c1 · Flight C");
  });

  it("4.2 and it goes with the flight, its amount and winner as they were", async () => {
    const id = await line(TWO_SPACES, 40, "c1");
    const before = money();
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
    expect(words(id)).toBe("Seniors — Winner");
    expect(money()).toEqual(before);
  });

  it("4.3 a new name typed with two spaces is kept with one, on the flight and on its line", async () => {
    const id = await line("Flight C — Winner", 40);
    expect(await T.renameGroup("C", "Senior  Men")).toMatchObject({ ok: true });
    expect([flightName("C"), words(id)]).toEqual(["Senior Men", "Senior Men — Winner"]);
  });

  it("4.4 a flight stored with two spaces before this rule, and its line typed with one and in small letters", async () => {
    Object.assign(fake.db.Group.find((g) => g.id === "C")!, { name: "Senior  Men" });
    const id = await line("senior men — Winner", 40);
    expect(await T.renameGroup("C", "Masters")).toMatchObject({ ok: true });
    expect(words(id)).toBe("Masters — Winner");
  });

  it("4.5 a cup: Blues cannot be called “red  team” beside Red Team", async () => {
    setUpCup(fake);
    Object.assign(fake.db.Group.find((g) => g.id === "A")!, { name: "Red Team" });
    await line("Blues — Winner", 30);
    expect(await Cup.renameCupTeam("B", "red  team")).toEqual({ ok: false, error: "The other team already has that name." });
    expect([flightName("A"), flightName("B"), ...names()]).toEqual(["Red Team", "Blues", "Blues — Winner"]);
  });

  it("4.6 two flights of a knockout's draw: the same clash is refused, and nothing has changed", async () => {
    await knockout();
    expect(await T.renameFlight(1, "Red Team")).toMatchObject({ ok: true });
    await line("Second flight — Winner", 30);
    const draw = event().bracketDraw;
    const pressed: Pressed = await T.renameFlight(2, "red  team");
    expect(pressed).toMatchObject({ ok: false, error: expect.stringMatching(/^There is already a bracket called /) });
    expect(event().bracketDraw).toBe(draw);
    expect(names()).toEqual(["Second flight — Winner"]);
  });

  /** Two flights pass through one name on the way to changing over: the lines stay as they were typed. */
  const calledAsB = async (typed: string) => {
    await line("Flight A — Winner", 40);
    await line("Flight B — Winner", 30);
    expect(await T.renameGroup("A", typed)).toEqual({ ok: true });
    expect(names()).toEqual(["Flight A — Winner", "Flight B — Winner"]);
  };
  it("4.7 Flight A is called “flight  b” while there is a Flight B: one name, so no line moves", () => calledAsB("flight  b"));
  it("4.7 CONTROL: the same typed as “b”", () => calledAsB("b"));

  it("4.8 CONTROL: “Senior Men” and “Seniormen” are two flights, each with its own line", async () => {
    await T.renameGroup("B", "Senior Men");
    await T.renameGroup("C", "Seniormen");
    await line("Senior Men — Winner", 40);
    await line("Seniormen — Winner", 30);
    expect(await T.renameGroup("C", "Masters")).toEqual({ ok: true });
    expect(names()).toEqual(["Senior Men — Winner", "Masters — Winner"]);
    played();
    await opensOn("Senior Men — Winner", "1. zz b1 · Senior Men");
    await opensOn("Masters — Winner", "1. zz c1 · Masters");
  });
});

describe("(5) a short name set apart by a dash is the flight's, or the team's", () => {
  it.each(["C — Winner", "C: Winner", "Winner (C)", "c — winner", "C Flight — Winner"])("5.1 “%s” opens on c1", async (typed) => {
    await line(typed, 40);
    played();
    await opensOn(typed, "1. zz c1 · Flight C");
  });

  it("5.2 “C — Best gross” opens on c2, whose 90 is the flight's lowest", async () => {
    await line("C — Best gross", 40);
    played();
    await opensOn("C — Best gross", "1. zz c2 · Flight C");
  });

  it("5.3 “C — Winner” goes to Seniors, and then to Flight D as the boards print it", async () => {
    const id = await line("C — Winner", 40);
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
    expect(words(id)).toBe("Seniors — Winner");
    expect(await T.renameGroup("C", "D")).toMatchObject({ ok: true });
    expect(words(id)).toBe("Flight D — Winner");
  });

  it.each([
    ["5.4 ", "C", "C Flight — Winner", "D", "Flight D — Winner"],
    ["5.4 ", "C", "C Flight — Winner", "Seniors", "Seniors — Winner"],
    ["5.5 ", "Seniors", "Seniors flight — Winner", "C", "Flight C — Winner"],
    ["5.5 CONTROL: ", "Seniors", "Seniors flight — Winner", "Masters", "Masters flight — Winner"],
  ])("%sthe flight is called %s, the line “%s”, and it becomes %s: “%s”, the word flight never twice", async (_, was, typed, next, reads) => {
    expect(await T.renameGroup("C", was)).toMatchObject({ ok: true });
    const id = await line(typed, 40);
    expect(await T.renameGroup("C", next)).toMatchObject({ ok: true });
    expect(words(id)).toBe(reads);
  });

  /** The second of the cup's two teams, so that the alphabet does not put its six at the head of every list. */
  const US = ["B1", "B2", "B3", "B4", "B5", "B6"];
  const cupOfUS = () => {
    setUpCup(fake);
    Object.assign(fake.db.Group.find((g) => g.id === "B")!, { name: "US" });
  };
  const firstSix = async (category: string) => onlyNames((await offered(category)).slice(0, 6));

  it("5.6 “US — Winner” opens on the US six; the team becomes Albion, and “Albion — Winner” opens on the same six", async () => {
    cupOfUS();
    const id = await line("US — Winner", 60);
    expect(await firstSix("US — Winner"), "whom “US — Winner” opens on").toEqual(US);
    expect(await Cup.renameCupTeam("B", "Albion")).toMatchObject({ ok: true });
    expect(words(id)).toBe("Albion — Winner");
    expect(await firstSix("Albion — Winner")).toEqual(US);
  });

  it("5.7 the same, won by one of the US six: it goes, the winner and amount stay, and the press says so", async () => {
    cupOfUS();
    const id = await line("US — Winner", 60, "B1");
    const before = money();
    const pressed: Pressed = await Cup.renameCupTeam("B", "Albion");
    expect(words(id)).toBe("Albion — Winner");
    expect(money()).toEqual(before);
    expect(beside(pressed)).toBe(nowReads("US — Winner", "Albion — Winner"));
  });

  it("5.8 “US best pair” has no dash, so it keeps its words, and the press and the record say so", async () => {
    cupOfUS();
    const id = await line("US best pair", 20);
    const pressed: Pressed = await Cup.renameCupTeam("B", "Albion");
    expect(words(id)).toBe("US best pair");
    expect(beside(pressed)).toBe(leftAsTyped("US best pair"));
    expect(lastRecorded("cup.teams")).toMatch(/prize/);
  });

  it("5.8 “A prize for the youngest”, and Flight A is renamed: never reworded, and named once beside the press", async () => {
    const id = await line("A prize for the youngest", 20);
    const pressed: Pressed = await T.renameGroup("A", "Masters");
    expect(words(id)).toBe("A prize for the youngest");
    expect(beside(pressed)).toBe(leftAsTyped("A prize for the youngest"));
  });

  it("5.9 CONTROL: in flights 1 and 2, “1 — Winner” and “2 — Runner-up” are a numbered list of the whole field's", async () => {
    seed(FIELD.map(([id, f, ...rest]): Entry => [id, f === "A" ? "1" : "2", ...rest]));
    const LIST = ["1 — Winner", "2 — Runner-up"];
    for (const l of LIST) await line(l, 40);
    played();
    for (const l of LIST) await opensOn(l, "1. zz b1 · Flight 2");
    correcting("flights");
    expect(await T.renameGroup("2", "Seniors")).toEqual({ ok: true });
    expect(names()).toEqual(LIST);
    for (const l of LIST) await opensOn(l, "1. zz b1 · Seniors");
  });

  it.each(["A) Winner", "A/B — Winner"])("5.10 “%s” is not one flight's: Flight A renamed leaves its words, and the press and the record name it", async (typed) => {
    const id = await line(typed, 40);
    const before = money();
    const pressed: Pressed = await T.renameGroup("A", "Masters");
    expect(words(id)).toBe(typed);
    expect(beside(pressed)).toBe(leftAsTyped(typed));
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    expect(money()).toEqual(before);
  });

  it("5.10b both at one press: both are named in one sentence, and neither has changed", async () => {
    const LEFT = ["A) Winner", "A/B — Winner"] as const;
    for (const l of LEFT) await line(l, 40);
    const before = money();
    const pressed: Pressed = await T.renameGroup("A", "Masters");
    expect(names()).toEqual(LEFT);
    expect(beside(pressed)).toBe(bothLeftAsTyped(...LEFT));
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    expect(money()).toEqual(before);
  });

  it.each([
    ["B", "A/B — Winner"],
    ["A", "a) winner"],
  ])("5.10c CONTROL: Flight %s renamed with “%s”: nothing to say", async (flight, typed) => {
    const id = await line(typed, 40);
    expect(await T.renameGroup(flight, "Masters")).toEqual({ ok: true });
    expect(words(id)).toBe(typed);
  });

  it("two lines left at a cup team's rename: the same sentence", async () => {
    cupOfUS();
    const LEFT = ["US best pair", "US best card"] as const;
    for (const l of LEFT) await line(l, 20);
    expect(beside(await Cup.renameCupTeam("B", "Albion"))).toBe(bothLeftAsTyped(...LEFT));
    expect(names()).toEqual(LEFT);
  });

  it("two lines left at the rename of a flight of the knockout's draw: the same sentence", async () => {
    await knockout();
    expect(await T.renameFlight(1, "Flight 2")).toMatchObject({ ok: true });
    const LEFT = ["Best net Flight 2", "Best gross Flight 2"] as const;
    for (const l of LEFT) await line(l, 20);
    expect(beside(await T.renameFlight(1, "Seniors"))).toBe(bothLeftAsTyped(...LEFT));
    expect(names()).toEqual(LEFT);
  });

  /** PE's row: the full name in the line wins over the short one. */
  it("CONTROL: “B — Best net (Flight C)” is Flight C's: it opens on c1, stays when B is renamed and goes when C is", async () => {
    const id = await line("B — Best net (Flight C)", 40);
    played();
    await opensOn("B — Best net (Flight C)", "1. zz c1 · Flight C");
    correcting("flights");
    expect(await T.renameGroup("B", "Masters")).toMatchObject({ ok: true });
    expect(words(id)).toBe("B — Best net (Flight C)");
    await opensOn("B — Best net (Flight C)", "1. zz c1 · Flight C");
    correcting("flights");
    expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
    expect(words(id)).toBe("B — Best net (Seniors)");
    await opensOn("B — Best net (Seniors)", "1. zz c1 · Seniors");
  });

  /* QA ruling, 20 Dec 2026 (Sunday): the full name wins, so the app knows whose this line is, and renaming B has nothing to say of it. */
  describe("“B — Best net (Flight C)”, whoever is renamed", () => {
    const LETTERED = "B — Best net (Flight C)";

    it("Flight B is renamed: the answer is that it is done and no more, the line is as it was, and the record does not mention it", async () => {
      const id = await line(LETTERED, 40, "c1");
      const before = money();
      expect(await T.renameGroup("B", "Masters")).toEqual({ ok: true });
      expect(words(id)).toBe(LETTERED);
      expect(money()).toEqual(before);
      expect(lastRecorded("flight.rename")).toBe("Flight B renamed Masters");
    });

    it("Flight C is renamed Seniors: “B — Best net (Seniors)”, its amount and winner as they were", async () => {
      const id = await line(LETTERED, 40, "c1");
      const before = money();
      expect(await T.renameGroup("C", "Seniors")).toMatchObject({ ok: true });
      expect(words(id)).toBe("B — Best net (Seniors)");
      expect(money()).toEqual(before);
    });

    it("there is no Flight C: the list says so and puts nobody first, and never falls back to Flight B", async () => {
      await line(LETTERED, 40);
      expect(await madeAgain(2)).toMatchObject({ ok: true });
      expect(names()).toEqual([LETTERED]);
      played();
      await nobodyFirst(LETTERED, advised(GONE("Flight C")));
    });
  });

  it("5.11 three flights made two: “C — Winner” says there is no Flight C, puts nobody first and offers all twelve", async () => {
    await line("C — Winner", 40);
    expect(await madeAgain(2)).toMatchObject({ ok: true });
    expect(names()).toEqual(["C — Winner"]);
    played();
    await nobodyFirst("C — Winner", advised(GONE("Flight C")));
  });

  it("5.11 CONTROL: two letters do not say it is a flight: “US — Winner” in a medal opens on the field's best", async () => {
    await line("US — Winner", 40);
    played();
    await opensOn("US — Winner", "1. zz b1 · Flight B");
  });

  it("5.12 CONTROL: with no flights at all, “A — Winner” and “B — Runner-up” open on the whole field", async () => {
    seed(FIELD.map(([id, , ...rest]): Entry => [id, "", ...rest]));
    const LIST = ["A — Winner", "B — Runner-up"];
    for (const l of LIST) await line(l, 40);
    played();
    for (const l of LIST) await opensOn(l, "1. zz b1");
  });

  it("5.13 CONTROL: Seniors made again as Flight C, the prize not won: “Flight C — Winner”", async () => {
    await T.renameGroup("C", "Seniors");
    const id = await line("Seniors — Winner", 40);
    expect(beside(await madeAgain(3))).toBe("The prize “Seniors — Winner” is now “Flight C — Winner”.");
    expect(words(id)).toBe("Flight C — Winner");
  });
});

describe("(6) two lines with one name both go, and the press that made them equal says so", () => {
  const MINE = "Seniors — Winner";
  const FLIGHTS = "Flight C — Winner";
  /** The club's own "Seniors — Winner" at $60, then the flight's line at $40, and the flight is called Seniors. */
  const nowEqual = async (club: string | null, flight: string | null, mine = MINE) => {
    const ids = [await line(mine, 60, club), await line(FLIGHTS, 40, flight)];
    const before = money();
    const pressed: Pressed = await T.renameGroup("C", "Seniors");
    expect(pressed.ok).toBe(true);
    return { ids, before, pressed };
  };

  it("6.1 and R2: nothing won, so the press says what to do about it, and $60 and $40 stay in their own places", async () => {
    const { before, pressed } = await nowEqual(null, null);
    expect(names()).toEqual([MINE, MINE]);
    expect(money()).toEqual(before);
    expect(beside(pressed)).toBe(twoOfOneName(MINE));
    expect(lastRecorded("flight.rename")).toContain(`, and 2 prizes now called “${MINE}”`);
  });

  it("6.2 CONTROL: called Masters next, both go together with their amounts, and nothing is said twice", async () => {
    const { before } = await nowEqual(null, null);
    expect(await T.renameGroup("C", "Masters")).toEqual({ ok: true });
    expect(names()).toEqual(["Masters — Winner", "Masters — Winner"]);
    expect(money()).toEqual(before);
    expect(lastRecorded("flight.rename")).toMatch(/with 2 prize lines$/);
  });

  it.each([
    ["6.3 and R2: both won, the club's own by a4 of Flight A", "a4", "c1"],
    ["R2: only the club's own is won", "a4", null],
    ["R2: only the flight's is won", null, "c1"],
  ])("%s: each keeps its amount and winner, and nobody is told to remove a prize", async (_, club, flight) => {
    const { before, pressed } = await nowEqual(club, flight);
    expect(names()).toEqual([MINE, MINE]);
    expect(money()).toEqual(before);
    expect(beside(pressed)).toBe([flight ? nowReads(FLIGHTS, MINE) : "", twoOfOneNameWon(MINE)].filter(Boolean).join(" "));
  });

  it("6.4 called Masters next: a4 of Flight A won the $60 as “Seniors — Winner”, so it keeps that name, and the $40 goes", async () => {
    const { ids, before } = await nowEqual("a4", "c1");
    const pressed: Pressed = await T.renameGroup("C", "Masters");
    expect(ids.map(words)).toEqual([MINE, "Masters — Winner"]);
    expect(money()).toEqual(before);
    expect(beside(pressed)).toBe(`${nowReads(MINE, "Masters — Winner")} ${wonElsewhere(MINE)}`);
    expect(lastRecorded("flight.rename")).toContain(", and 1 prize won in another flight left as typed");
  });

  it("6.5 CONTROL: both won inside the flight, by c1 and c2: both go, each is named, and each keeps its winner and amount", async () => {
    await T.renameGroup("C", "Seniors");
    await line(MINE, 60, "c1");
    await line(MINE, 40, "c2");
    const before = money();
    const both = "“Seniors — Winner” is now “Masters — Winner”, “Seniors — Winner” is now “Masters — Winner”";
    expect(beside(await T.renameGroup("C", "Masters"))).toBe(`2 prizes already won have new names: ${both}. Their winners and amounts have not changed.`);
    expect(names()).toEqual(["Masters — Winner", "Masters — Winner"]);
    expect(money()).toEqual(before);
  });

  it("6.6 CONTROL: two lines of one name from the start, a pair's prize: both go, and there is nothing to say", async () => {
    for (const amount of [40, 40]) await line(FLIGHTS, amount);
    expect(await T.renameGroup("C", "Seniors")).toEqual({ ok: true });
    expect(names()).toEqual([MINE, MINE]);
  });

  it("6.7 the club's own line is “SENIORS — winner”: the same name, so the same is said", async () => {
    const { pressed } = await nowEqual(null, null, "SENIORS — winner");
    expect(names()).toEqual(["SENIORS — winner", MINE]);
    expect(beside(pressed)).toBe(twoOfOneName(MINE));
  });

  it("6.8 CONTROL: won by c1, who has withdrawn and is in no flight now: the prize goes with the flight", async () => {
    const id = await line(FLIGHTS, 40, "c1");
    Object.assign(fake.db.Player.find((p) => p.id === "c1")!, { groupId: null, status: "withdrawn" });
    expect(beside(await T.renameGroup("C", "Seniors"))).toBe(nowReads(FLIGHTS, MINE));
    expect(words(id)).toBe(MINE);
  });

  it("6.9 a cup: “Aces — Winner” was won by a player of Blues, so it keeps its name when Aces become Albion", async () => {
    setUpCup(fake);
    const id = await line("Aces — Winner", 60, "B1");
    const before = money();
    const pressed: Pressed = await Cup.renameCupTeam("A", "Albion");
    expect(words(id)).toBe("Aces — Winner");
    expect(money()).toEqual(before);
    expect(beside(pressed)).toBe(wonElsewhere("Aces — Winner", "the other team"));
    expect(lastRecorded("cup.teams")).toContain(", and 1 prize won by the other team left as typed");
  });

  it("a cup: the club's own “Albion — Winner” and Aces become Albion: “this team”, not “this flight”", async () => {
    setUpCup(fake);
    await line("Albion — Winner", 60);
    await line("Aces — Winner", 40);
    const pressed: Pressed = await Cup.renameCupTeam("A", "Albion");
    expect(names()).toEqual(["Albion — Winner", "Albion — Winner"]);
    expect(beside(pressed)).toBe(twoOfOneName("Albion — Winner", "team"));
  });

  it("6.10 a flight of the knockout's draw, nothing won: the same sentence, and the amounts stay", async () => {
    await knockout();
    await line(MINE, 60);
    await line("Second flight — Winner", 40);
    const before = money();
    const pressed: Pressed = await T.renameFlight(2, "Seniors");
    expect(names()).toEqual([MINE, MINE]);
    expect(money()).toEqual(before);
    expect(beside(pressed)).toBe(twoOfOneName(MINE));
    expect(lastRecorded("knockout.flights")).toContain(`, and 2 prizes now called “${MINE}”`);
  });

  it("6.10 the same draw, the $60 won by a4 of the Championship flight: it keeps its name at the second rename", async () => {
    await knockout();
    const ids = [await line(MINE, 60, "a4"), await line("Second flight — Winner", 40, "c1")];
    expect(await T.renameFlight(2, "Seniors")).toMatchObject({ ok: true });
    const pressed: Pressed = await T.renameFlight(2, "Masters");
    expect(ids.map(words)).toEqual([MINE, "Masters — Winner"]);
    expect(beside(pressed)).toBe(`${nowReads(MINE, "Masters — Winner")} ${wonElsewhere(MINE)}`);
  });

  it("6.11 the flights made again, and two lines become “Flight C — Winner”: said there too", async () => {
    await T.renameGroup("C", "Seniors");
    await line(MINE, 60);
    await line(FLIGHTS, 40);
    const before = money();
    const pressed = await madeAgain(3);
    expect(names()).toEqual([FLIGHTS, FLIGHTS]);
    expect(money()).toEqual(before);
    expect(beside(pressed)).toBe(`The prize “${MINE}” is now “${FLIGHTS}”. ${twoOfOneName(FLIGHTS)}`);
    expect(lastRecorded("regenerate-flights")).toContain(`, and 2 prizes now called “${FLIGHTS}”`);
  });

  it("three lines of one name: the sentence counts them", async () => {
    await line(MINE, 25);
    const { pressed } = await nowEqual(null, null);
    expect(names()).toEqual([MINE, MINE, MINE]);
    expect(beside(pressed)).toBe(twoOfOneName(MINE).replace("Two prizes", "3 prizes"));
  });

  it("two names become equal at one press: the sentence is said once for each", async () => {
    await line("Seniors — Best net", 25);
    await line("Flight C — Best net", 15);
    const { pressed } = await nowEqual(null, null);
    expect(beside(pressed)).toContain(twoOfOneName(MINE));
    expect(beside(pressed)).toContain(twoOfOneName("Seniors — Best net"));
  });

  it("two prizes won in other flights: both keep their names, in one sentence", async () => {
    await T.renameGroup("C", "Seniors");
    await line(MINE, 60, "a4");
    await line("Seniors — Best net", 40, "b1");
    const before = money();
    const pressed: Pressed = await T.renameGroup("C", "Masters");
    expect(names()).toEqual([MINE, "Seniors — Best net"]);
    expect(money()).toEqual(before);
    expect(beside(pressed)).toBe("2 prizes were won by somebody in another flight, so they keep their names: “Seniors — Winner”, “Seniors — Best net”.");
    expect(lastRecorded("flight.rename")).toContain(", and 2 prizes won in another flight left as typed");
  });
});

describe("(Q) the club's own words, a name the app does not know, and gross or net in a division's name", () => {
  const MEDAL = "Flight C Gold medal";

  it("Q1 “Flight C Gold medal” is the club's own words: it keeps them at both renames, and each press and its record name it", async () => {
    const id = await line(MEDAL, 40);
    const before = money();
    const first: Pressed = await T.renameGroup("C", "Seniors");
    expect(words(id)).toBe(MEDAL);
    expect(beside(first)).toContain(leftAsTyped(MEDAL));
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    const second: Pressed = await T.renameGroup("C", "Masters");
    expect(words(id)).toBe(MEDAL);
    expect(beside(second)).toBe(leftAsTyped(MEDAL));
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    expect(money()).toEqual(before);
  });

  it.each([MEDAL, "Flight 7 Gold medal"])("Q1, the second press by itself: “%s” says a flight there is not, so any rename names it", async (typed) => {
    await T.renameGroup("C", "Seniors");
    const id = await line(typed, 40);
    const before = money();
    const pressed: Pressed = await T.renameGroup("C", "Masters");
    expect(words(id)).toBe(typed);
    expect(beside(pressed)).toBe(leftAsTyped(typed));
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
    expect(money()).toEqual(before);
  });

  it.each([
    ["won already", MEDAL, "c1"],
    ["not saying it is a flight", "C — Winner", null],
    ["not saying it is a flight", "Juniors Gold medal", null],
  ] as const)("Q1 CONTROL: a line %s is not named at somebody else's rename: “%s”", async (_, typed, winner) => {
    await T.renameGroup("C", "Seniors");
    const id = await line(typed, 40, winner);
    expect(await T.renameGroup("C", "Masters")).toEqual({ ok: true });
    expect(words(id)).toBe(typed);
  });

  it("Q1b after the rename the list of “Flight C Gold medal” says there is no Flight C, puts nobody first and offers everybody", async () => {
    await T.renameGroup("C", "Seniors");
    await line(MEDAL, 40);
    played();
    await nobodyFirst(MEDAL, advised(GONE("Flight C")));
  });

  it("Q1c CONTROL: A and B changed straight over, nothing won: “Flight A — Winner” is named at neither press", async () => {
    const id = await line("Flight A — Winner", 40);
    expect(await T.renameGroup("A", "B")).toEqual({ ok: true });
    expect(await T.renameGroup("B", "A")).toEqual({ ok: true });
    expect(words(id)).toBe("Flight A — Winner");
  });

  it("Q1 “Seniors Gold medal”, and Seniors become Masters: the same, named and recorded", async () => {
    await T.renameGroup("C", "Seniors");
    const id = await line("Seniors Gold medal", 40);
    const pressed: Pressed = await T.renameGroup("C", "Masters");
    expect(words(id)).toBe("Seniors Gold medal");
    expect(beside(pressed)).toContain(leftAsTyped("Seniors Gold medal"));
    expect(lastRecorded("flight.rename")).toMatch(/prize/);
  });

  const NOBODYS = ["Seniors — Winner", "Best net (Seniors)", "Seniors best net"];

  it.each(NOBODYS)("Q2 “%s” with no Seniors: the list says so, puts nobody first and offers everybody", async (typed) => {
    await line(typed, 40);
    played();
    await nobodyFirst(typed, advised(UNKNOWN("Seniors")));
  });

  it.each([
    ["Seniors — Winner", UNKNOWN("Seniors")],
    ["Flight D — Winner", GONE("Flight D")],
  ])("Q2 “%s” before play is over: the same note, so that a wrong name is found early", async (typed, note) => {
    await line(typed, 40);
    await nobodyFirst(typed, advised(note));
  });

  it.each(["Seniors — Winner", "Flight D — Winner"])("Q2 CONTROL: “%s” is won, so there is no note, and its winner is the one chosen", async (typed) => {
    await line(typed, 40, "c1");
    played();
    const shown = await onTheMoneyPage(typed);
    expect(noteOn(shown)).toMatch(/^NO NOTE/);
    expect(shown.chosen).toContain("zz c1");
  });

  it.each(["Overall — Winner", "Club Champion", "zz medal — Winner"])("Q3 CONTROL: “%s” is the whole field's, so it opens on b1 with no note", async (typed) => {
    await line(typed, 40);
    played();
    await opensOn(typed, "1. zz b1 · Flight B");
  });

  it("Q4 CONTROL: “Round 4 — Best net” with no Round 4: the best net of the whole tournament did not win it, so the list says so and puts nobody first", async () => {
    await line("Round 4 — Best net", 40);
    played();
    await nobodyFirst("Round 4 — Best net", advised(UNKNOWN("Round 4")));
  });

  it("Q4 CONTROL: “Round 1 — Best net” in a tournament of one round is that round's, with no note", async () => {
    await line("Round 1 — Best net", 40);
    played();
    await opensOn("Round 1 — Best net", "1. zz b1 · Flight B");
  });

  it.each(NOBODYS)("Q5 “%s” once the tournament is completed: the note no longer sends anybody to Prizes, which is locked", async (typed) => {
    await line(typed, 40);
    played();
    Object.assign(event(), COMPLETED);
    const { reads } = await nobodyFirst(typed, UNKNOWN("Seniors"));
    expect(reads).not.toContain(PUT_IT_RIGHT);
  });

  it.each([...NOBODYS.map((typed) => [typed, UNKNOWN("Seniors")]), ["Flight D — Winner", GONE("Flight D")]])(
    "Q5b “%s”, won by c1 and taken back when the tournament was reopened: the note never says to remove it, and who had it is still there",
    async (typed, note) => {
      await line(typed, 40);
      fake.add("AuditLog", { eventId: "e", action: PRIZE_CONFIRM_AGAIN, detail: prizeTakenBackDetail(typed, "c1", TOURNAMENT_REOPENED) });
      played();
      expect((await onTheMoneyPage(typed)).reads, "CONTROL: who had it").toContain("Was zz c1 until the tournament was reopened. Confirm the winner again.");
      const { reads } = await nobodyFirst(typed, note);
      expect(reads).not.toContain(PUT_IT_RIGHT);
    },
  );

  it.each(NOBODYS)("Q6 “%s” with one prize per player: nobody is marked next in line", async (typed) => {
    await line(typed, 40);
    played();
    Object.assign(event(), { onePrizePerPlayer: true });
    expect((await offered(typed)).filter((o) => o.includes("next in line"))).toEqual([]);
    await nobodyFirst(typed, advised(UNKNOWN("Seniors")));
  });

  it.each([
    ["Q7", "Gross division", "Best net", "c1", "net"],
    ["Q7", "Gross division", "Winner", "c1", "net"],
    ["Q8 CONTROL:", "Net division", "Best gross", "c2", "net"],
    ["Q9", "Net division", "Winner", "c2", "gross"],
    ["Q10 CONTROL:", "Gross division", "Best gross", "c2", "net"],
  ])("%s Flight C is called “%s”: “— %s” opens on %s in a %s medal", async (_, called, prize, first, scoringBasis) => {
    seed(FIELD, { stage: { scoringBasis } });
    await T.renameGroup("C", called);
    await line(`${called} — ${prize}`, 40);
    played();
    await opensOn(`${called} — ${prize}`, `1. zz ${first} · ${called}`);
  });

  /** One prize per player, and this player holds the first line already. What the server says of giving him the second. */
  const giving = async (called: string, held: string, prize: string, player: string) => {
    await T.renameGroup("C", called);
    await line(held, 40, player);
    const id = await line(prize, 40);
    played();
    Object.assign(event(), { onePrizePerPlayer: true });
    const order = [...new Set([...(await moneyPage()).text.matchAll(/aria-label="Winner of ([^"]+)"/g)].map((m) => m[1]))];
    return { refused: (await T.setPrizeWinner(id, player)).error, order };
  };
  const NEXT_PLAYER = (held: string) => `zz c1 already has ${held}. This tournament gives one prize per player — choose the next player.`;

  it("Q11 “Gross division — Winner” is not a gross prize: it is not awarded first, and the refusal does not say gross first", async () => {
    const { refused, order } = await giving("Gross division", "Best net", "Gross division — Winner", "c1");
    expect(refused).toBe(NEXT_PLAYER("Best net"));
    expect(order, "the committee's own order").toEqual(["Best net", "Gross division — Winner"]);
  });

  it("Q11 “Net division — Best gross” is a gross prize: it is awarded first, and the refusal says how", async () => {
    const { refused, order } = await giving("Net division", "Best net", "Net division — Best gross", "c2");
    expect(refused).toBe(
      "zz c2 already has Best net. This tournament gives one prize per player, gross first — clear Best net to give Net division — Best gross here, or choose the next player.",
    );
    expect(order, "gross first").toEqual(["Net division — Best gross", "Best net"]);
  });

  it("Q11 CONTROL: “Best nett” is not a gross prize", async () => {
    const { refused, order } = await giving("Seniors", "Best net", "Best nett", "c1");
    expect(refused).toBe(NEXT_PLAYER("Best net"));
    expect(order).toEqual(["Best net", "Best nett"]);
  });

  it("Q12 “Seniors best net” won by a4 of Flight A, and Seniors become Masters: it keeps its name, and the press says why", async () => {
    await T.renameGroup("C", "Seniors");
    const id = await line("Seniors best net", 40, "a4");
    const before = money();
    const pressed: Pressed = await T.renameGroup("C", "Masters");
    expect(words(id)).toBe("Seniors best net");
    expect(money()).toEqual(before);
    expect(beside(pressed)).toBe(wonElsewhere("Seniors best net"));
    expect(lastRecorded("flight.rename")).toContain(", and 1 prize won in another flight left as typed");
  });
});

describe("(Q13 to Q16) the whole field by another word, and a flight really called by one", () => {
  const BEST = "1. zz b1 · Flight B";
  /** These lines on one page: whom each opens on, and every note there is. */
  const onOnePage = async (typed: readonly string[]) => {
    for (const l of typed) await line(l, 40);
    played();
    const { text, reads } = await moneyPage();
    const lists = winnerLists(text);
    return { opens: Object.fromEntries(typed.map((l) => [l, lists.get(l)?.offered[0] ?? "NOT ON THE PAGE"])), notes: [...new Set(notesOn(reads))] };
  };
  const allTheFields = async (typed: readonly string[]) =>
    expect(await onOnePage(typed)).toEqual({ opens: Object.fromEntries(typed.map((l) => [l, BEST])), notes: [] });

  it.each(["Stableford — Winner", "Team — Winner", "Individual — Best net", "Pairs — Winner", "Four ball — Winner", "Team Stableford — Best net"])(
    "Q13 CONTROL: “%s” is the whole field's, so it opens on b1 with no note",
    async (typed) => {
      await line(typed, 40);
      played();
      await opensOn(typed, BEST);
    },
  );

  const THE_FIELD = ["Overall", "Field", "Whole field", "Tournament", "Event", "Competition", "Club", "Club Championship", "Cup", "League", "Season", "zz medal"];
  const HOW_ENTERED = ["Team", "Teams", "Individual", "Individuals", "Singles", "Doubles", "Pair", "Pairs", "Side", "Sides"];
  const WHAT_IS_PLAYED = ["Fourball", "Better Ball", "Greensome", "Medal", "Chapman", "Pinehurst"];

  it("Q13 CONTROL: every word for the field and for how it is entered is the whole field's", () => allTheFields([...THE_FIELD, ...HOW_ENTERED].map((w) => `${w} — Winner`)));

  it("Q13 CONTROL: so are the other names of what is played, and two of these words together", () =>
    allTheFields([...WHAT_IS_PLAYED, "Individual Stroke Play", "Overall Individual", "Club Championship Singles", "Pairs Better Ball"].map((w) => `${w} — Best net`)));

  it("Q13 CONTROL: so are they in capitals, with a hyphen or with more than one space, in brackets, last, and with no dash", () =>
    allTheFields(["TEAM STABLEFORD — Winner", "whole-field — Winner", "Stroke-Play — Winner", "Match   Play — Winner", "Best net (Team)", "Best net — Overall", "Team best net", "Stableford winner"]));

  it("Q16 CONTROL: so is every format the app has, but for the three no finishing order decides", async () => {
    const NOT_THE_FIELDS = ["Skins", "Nassau", "Other (scored by hand)"];
    expect(FORMAT_NAMES.filter((f) => NOT_THE_FIELDS.includes(f)), "the three by the app's own names for them").toEqual(NOT_THE_FIELDS);
    const formats = FORMAT_NAMES.filter((f) => !NOT_THE_FIELDS.includes(f));
    expect(formats.length).toBeGreaterThan(9);
    await allTheFields(formats.map((f) => `${f} — Winner`));
  });

  it("Q14 CONTROL: “Ladies — Best net” is for some of the players, so the list says so, puts nobody first and offers everybody", async () => {
    await line("Ladies — Best net", 40);
    played();
    await nobodyFirst("Ladies — Best net", advised(UNKNOWN("Ladies")));
  });

  it("Q14 CONTROL: so are Men and Juniors, each with its own note", async () => {
    const SOME = ["Men", "Juniors"];
    expect(await onOnePage(SOME.map((n) => `${n} — Winner`))).toEqual({
      opens: Object.fromEntries(SOME.map((n) => [`${n} — Winner`, "zz a1 · Flight A"])),
      notes: SOME.map((n) => advised(UNKNOWN(n))),
    });
  });

  it.each(["Skins", "Nassau"])("Q14 “%s — Winner” is a game no finishing order decides: nobody first, and a note that says why, with no advice to remove it", async (game) => {
    await line(`${game} — Winner`, 40);
    played();
    const { reads } = await nobodyFirst(`${game} — Winner`, GAME(game));
    expect(reads).not.toContain(PUT_IT_RIGHT);
  });

  it("Q14 “Skins” or “Nassau” alone is that game too: nobody first on either, each with its own note", async () => {
    const GAMES = ["Skins", "Nassau"];
    expect(await onOnePage(GAMES)).toEqual({ opens: Object.fromEntries(GAMES.map((g) => [g, "zz a1 · Flight A"])), notes: GAMES.map(GAME) });
  });

  it.each(["Front nine", "Saturday"])("Q14 CONTROL: “%s — Winner” is for a part of the play, which the field's order does not decide: nobody first, and the note", async (name) => {
    await line(`${name} — Winner`, 40);
    played();
    await nobodyFirst(`${name} — Winner`, advised(UNKNOWN(name)));
  });

  it("Q14 “Championship — Winner” says nothing of who may win it: the field's order, and a note that says so", async () => {
    await line("Championship — Winner", 40);
    played();
    await theFieldsOwn("Championship — Winner", "Championship", BEST);
  });

  it.each(["Team", "Medal", "Stableford", "Club Championship"])("Q15 CONTROL: Flight C is really called “%s”: its line opens on c1, and goes with it to Masters", async (called) => {
    expect(await T.renameGroup("C", called)).toEqual({ ok: true });
    const id = await line(`${called} — Winner`, 40);
    played();
    await opensOn(`${called} — Winner`, `1. zz c1 · ${called}`);
    correcting("flights");
    expect(await T.renameGroup("C", "Masters")).toEqual({ ok: true });
    expect(words(id)).toBe("Masters — Winner");
    await opensOn("Masters — Winner", "1. zz c1 · Masters");
  });

  it("Q15 CONTROL: “Team winner”, with no dash, opens on that flight too", async () => {
    await T.renameGroup("C", "Team");
    await line("Team winner", 40);
    played();
    await opensOn("Team winner", "1. zz c1 · Team");
  });

  it("Q15 “Team winner”, and Team become Masters: it goes with the flight, and the press names its new words", async () => {
    await T.renameGroup("C", "Team");
    const id = await line("Team winner", 40);
    const pressed: Pressed = await T.renameGroup("C", "Masters");
    expect(became(id, "Team winner", "Masters winner", pressed)).toBe("followed");
    expect(beside(pressed)).toContain("“Masters winner”");
    played();
    await opensOn("Masters winner", "1. zz c1 · Masters");
  });

  it("Q15 CONTROL: the flight called Team is made no more: “Team — Winner” is the whole field's again, with no note", async () => {
    await T.renameGroup("C", "Team");
    await line("Team — Winner", 40);
    expect(await madeAgain(2)).toMatchObject({ ok: true });
    expect(names()).toEqual(["Team — Winner"]);
    played();
    const shown = await onTheMoneyPage("Team — Winner");
    expect(noteOn(shown)).toMatch(/^NO NOTE/);
    expect(shown.offered[0]).toMatch(/^1\. zz b1 · /);
  });

  it("Q15 CONTROL: “Club Championship — Winner” is never the Championship flight's, whatever that is called next", async () => {
    await T.renameGroup("C", "Championship");
    const id = await line("Club Championship — Winner", 40);
    expect(await T.renameGroup("C", "Masters")).toEqual({ ok: true });
    expect(words(id)).toBe("Club Championship — Winner");
    await T.renameGroup("C", "Championship");
    played();
    await opensOn("Club Championship — Winner", BEST);
  });
});

/**
 * A SPONSOR'S NAME ON A PRIZE IS NOT A MISTAKE (the QA Director's ruling 2, corrected 20 Dec 2026). "Quillmere", an invented sponsor,
 * has the shape of "Seniors": a name, then a prize's words. By the cards above: gross a1 70, a2 77, b1 78, a3 80, then b2 and a4 on
 * 83 with b2 ahead on the last nine (40 against 41), b3 88, b4 89, c2 90, c1 91, c3 100, c4 104; best net b1 on 66.
 */
describe("(S1 to S9) a sponsor's prize is the whole field's, and a prize for some of the players is not", () => {
  const SPONSORED = "Quillmere Best gross";
  /** One prize per player, and a1, the best gross, holds the tournament's own prize already. */
  const alreadyHeld = async (typed: string) => {
    await line("Winner", 60, "a1");
    await line(typed, 40);
    played();
    Object.assign(event(), { onePrizePerPlayer: true });
  };
  const marked = (list: readonly string[]) => list.filter((o) => /next in line|the committee decides/.test(o));

  it("S1 “Quillmere Best gross”, and the best gross has won already: the next best gross is first, marked next in line, and the note says whose the prize is", async () => {
    await alreadyHeld(SPONSORED);
    const { offered: list } = await theFieldsOwn(SPONSORED, "Quillmere", "2. zz a2 · Flight A · next in line");
    expect(marked(list), "one player, and no other").toEqual(["2. zz a2 · Flight A · next in line"]);
    expect(onlyNames(list), "by gross, and the one who has won already last").toEqual(["a2", "b1", "a3", "b2", "a4", "b3", "b4", "c2", "c1", "c3", "c4", "a1"].map((id) => `zz ${id}`));
    expect(list.at(-1)).toBe("1. zz a1 · Flight A · has Winner");
  });

  it("S2 the same, and two are level on the next place: the committee decides, and nobody is marked next in line", async () => {
    // b1 has a2's card and a2's handicap, so no countback and no index can part them.
    seed(FIELD.map(([id, flight, handicap, out, back]): Entry => (id === "b1" ? ["b1", "B", 4, 39, 38] : [id, flight, handicap, out, back])));
    await alreadyHeld(SPONSORED);
    const shown = await onTheMoneyPage(SPONSORED);
    expect(shown.offered.slice(0, 2).sort()).toEqual(["T2. zz a2 · Flight A · Tied — the committee decides", "T2. zz b1 · Flight B · Tied — the committee decides"]);
    expect(marked(shown.offered), "only those two, and neither next in line").toHaveLength(2);
    expect(shown.offered[2]).toBe("4. zz a3 · Flight A");
    expect(noteOn(shown)).toBe(FOR_THE_FIELD("Quillmere"));
  });

  it("S3 the same with the rule off: the field by gross with its places, and nobody marked", async () => {
    await line("Winner", 60, "a1");
    await line(SPONSORED, 40);
    played();
    const { offered: list } = await theFieldsOwn(SPONSORED, "Quillmere", "1. zz a1 · Flight A");
    expect(list.slice(0, 4)).toEqual(["1. zz a1 · Flight A", "2. zz a2 · Flight A", "3. zz b1 · Flight B", "4. zz a3 · Flight A"]);
    expect(marked(list)).toEqual([]);
    expect(list.filter((o) => /^T?\d+\. /.test(o)), "a place beside every one of the twelve").toHaveLength(12);
  });

  // The page's own markup writes an apostrophe as &#x27; so the line is looked up, and its note read, as it is written there.
  it("S4 “Captain's — Best net”: the field by net, and the note", async () => {
    await line("Captain's — Best net", 40);
    played();
    const { offered: list } = await theFieldsOwn("Captain&#x27;s — Best net", "Captain&#x27;s", "1. zz b1 · Flight B");
    expect(onlyNames(list).slice(0, 4), "net 66, 68, 69, 71").toEqual(["zz b1", "zz a1", "zz b2", "zz c1"]);
  });

  it("S5 “Quillmere — Winner” in a tournament played in flights: the tournament's order, and the note", async () => {
    await line("Quillmere — Winner", 40);
    played();
    const { offered: list } = await theFieldsOwn("Quillmere — Winner", "Quillmere", "1. zz b1 · Flight B");
    expect(onlyNames(list).slice(0, 4)).toEqual(["zz b1", "zz a1", "zz b2", "zz c1"]);
  });

  it("S6 CONTROL: “Seniors Best gross” with the rule on is for some of the players: nobody is next in line, and its note is as it was", async () => {
    await line("Seniors Best gross", 40);
    played();
    Object.assign(event(), { onePrizePerPlayer: true });
    const { offered: list } = await nobodyFirst("Seniors Best gross", advised(UNKNOWN("Seniors")));
    expect(marked(list)).toEqual([]);
  });

  it("S7 CONTROL: “Under 18s — Winner” is for some of the players: nobody first, and its note is as it was", async () => {
    await line("Under 18s — Winner", 40);
    played();
    await nobodyFirst("Under 18s — Winner", advised(UNKNOWN("Under 18s")));
  });

  it("S8 CONTROL: “Flight D — Winner” with no Flight D and the rule on: nobody first or next in line, and its note is as it was", async () => {
    await line("Flight D — Winner", 40);
    played();
    Object.assign(event(), { onePrizePerPlayer: true });
    await nobodyFirst("Flight D — Winner", advised(GONE("Flight D")));
  });

  it("S9 CONTROL: “Captain's Prize — Best net” is a prize by its own words: the field by net, with no note", async () => {
    await line("Captain's Prize — Best net", 40);
    played();
    await opensOn("Captain&#x27;s Prize — Best net", "1. zz b1 · Flight B");
  });
});

describe("(P3) whatever a list opens on, it loses nobody", () => {
  /** Flight B is "Gross division". There is no Seniors flight, and b1 never played in Flight C. */
  const WON = { "C — Winner": "b1", "Flight  C — Best net": "c1", "Gross division — Winner": "b2", "Seniors — Winner": "c3", "Flight D — Winner": "a4" };
  const NOT_WON = ["Skins — Winner", "Flight C Gold medal", "Flight D Gold medal", "Flight C — Best gross", "Winner"];

  it.each([false, true])("CONTROL: each stored winner is the one chosen and is listed once, and every list offers the same twelve (one prize per player: %s)", async (one) => {
    await T.renameGroup("B", "Gross division");
    for (const [typed, winner] of Object.entries(WON)) await line(typed, 40, winner);
    for (const typed of NOT_WON) await line(typed, 20);
    fake.add("AuditLog", { eventId: "e", action: PRIZE_CONFIRM_AGAIN, detail: prizeTakenBackDetail("Flight C — Best gross", "c2", TOURNAMENT_REOPENED) });
    played();
    Object.assign(event(), { onePrizePerPlayer: one });
    const lists = winnerLists((await moneyPage()).text);
    expect([...lists.keys()].sort()).toEqual([...Object.keys(WON), ...NOT_WON].sort());
    for (const [typed, { offered: list }] of lists) expect(onlyNames(list).sort(), `“${typed}” offers everybody, once`).toEqual(EVERYBODY);
    const chosen = (typed: string) => onlyNames([lists.get(typed)!.chosen])[0];
    expect(Object.fromEntries(Object.keys(WON).map((l) => [l, chosen(l)]))).toEqual(Object.fromEntries(Object.entries(WON).map(([l, w]) => [l, `zz ${w}`])));
    for (const typed of NOT_WON) expect(chosen(typed), `“${typed}” has no winner`).toBe("— Not awarded —");
  });
});

import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** How a press is answered: it arrives; the club stores it and the answer is lost; or it is lost before it reaches the club. */
type Loss = "stored, answer lost" | "never reached the club";
/**
 * Any of those; or the press is held on the way, its answer lost at once, and it lands at the club LATER (`club.late`); or the club
 * refuses it for a lock, in these words.
 */
type How = Loss | "held on the way" | { lock: string };

/** The club behind the Entry terms card: every press of Save entry terms, how the next ones are answered, and how it judges one. */
const club = vi.hoisted(() => ({
  sent: [] as unknown[][],
  next: [] as How[],
  /** Presses still on their way to the club, in the order sent. */
  late: [] as unknown[][],
  decide: (args: unknown[]): { ok: boolean; error?: string; changed?: Record<string, unknown> } => ({ ok: args.length >= 0 }),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/registration",
}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/app/actions/tournament", () =>
  new Proxy(
    {},
    {
      // Every action is there to be called: without this the mock has "no such export" the moment one is.
      has: () => true,
      get: (_t, key) => {
        if (typeof key !== "string" || key === "then") return undefined;
        if (key !== "saveEntryTerms") return async () => ({ ok: true });
        return async (...args: unknown[]) => {
          club.sent.push(args);
          const how = club.next.shift();
          if (how === "never reached the club") throw new TypeError("Failed to fetch");
          if (how === "held on the way") {
            club.late.push(args);
            throw new TypeError("Failed to fetch");
          }
          if (how && typeof how === "object") return { ok: false, error: how.lock };
          const answer = club.decide(args);
          if (how === "stored, answer lost") throw new TypeError("Failed to fetch");
          return answer;
        };
      },
    },
  ),
);

import { EntryTermsCard } from "@/components/EntryTermsCard";
import { useSeenFigures, type SeenFigures } from "@/components/useStoredFacts";
import { choseOverUnseen, typedOverUnseen, type SeenFact } from "@/lib/domain/seen-figure";
import { pressAsSeen } from "@/lib/services/seen-press";
import { act, pressable } from "./pressable";
import { sawIn, seenAll, seenIn } from "./a-press-says-what-it-saw";
import { ALL_WELL, phoneHasNoSignal, theClubAnswers } from "./the-press-check";

/**
 * A SAVE WHOSE ANSWER WAS LOST, TYPED OVER, IS THE PERSON'S OWN FIGURE, NOT ANOTHER SCREEN'S (the CI red of #1895, 23 Dec 2026).
 * Hard cases by the Test Engineer, not the builder, worked from the ruling (`domain/seen-figure.ts` rules 2 and 4; the Golf Product
 * Lead's ruling of 23 Dec 2026 on a different figure typed after a save that may not have reached the club, R1 to R6) and the walk of
 * `e2e/a-lost-answer-is-never-called-saved.spec.ts`, never from `useStoredFacts.ts`.
 *
 * The secretary's Entry terms card opened on 40 places. They type 44 and press Save; the club stores 44 and the answer is lost on
 * the way back. They put 40 back. The club holds 44, so the 40 has to be sent, and it is the secretary's own change over the 44
 * their own save left: nobody else touched the row. On 1000d16dc the press said it saw 40 and was refused as "Changed to 44 places
 * on another screen".
 *
 * R1: after a lost answer the person has seen TWO figures (the one the club was last known to hold, and the one they sent), and the
 * next press says both, the newest first (the Principal Engineer's design for #1895: `saw` a record, or a list of records). R2: the
 * club holding either is "seen", and the press is saved; anything else is refused, naming it.
 *
 *   SEEN-1..14  `useSeenFigures().press` itself: what a press says it saw after a lost answer, a yes, a refusal, a lock, no signal;
 *               SEEN-13 a fact sent with no figure and lost (the review's F2; RED at f9d28e584, by reading), SEEN-14 its CONTROL.
 *   TERMS-1..4  the real card, against a club that judges a press as the door does (`pressAsSeen`, the real judge).
 *   RL-1..12    the ruling's rows on the card's places, the club holding 44 when it opens; and its CONTROL.
 *
 * The rows of `press` and the RL rows do not compile until the build (`press` is not on the hook yet, and `seenOf` does not read a
 * list). The same rows on a box that saves when it is left: `a-lost-prize-amount-typed-over-is-the-persons-own.test.tsx`; on Event
 * setup and Players & scoring: `a-lost-save-typed-over-event-setup-and-play-settings.test.tsx`; the judge itself:
 * `a-press-after-a-lost-answer-has-seen-what-it-sent.test.ts`.
 */

let card: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  card?.close();
  card = null;
  vi.unstubAllGlobals();
});
// A failed press asks the club whether it can be reached (`press-in-words.ts`): it can, and the person is signed in.
beforeEach(() => void theClubAnswers(ALL_WELL));

/** The hook as a form holds it: one screen's, kept across presses. */
function Probe({ keep }: { keep: (seen: SeenFigures) => void }) {
  const seen = useSeenFigures();
  useEffect(() => {
    keep(seen);
  }, [keep, seen]);
  return null;
}
async function seenFigures(): Promise<SeenFigures> {
  const kept: { seen?: SeenFigures } = {};
  card = await pressable(
    <Probe
      keep={(s) => {
        kept.seen = s;
      }}
    />,
  );
  if (!kept.seen) throw new Error("the hook was never drawn, so this proves nothing");
  return kept.seen;
}

type Said = { ok: boolean; error?: string; changed?: Record<string, unknown> };
const YES: Said = { ok: true };
/**
 * One press through the hook, the only way to a door that judges what was seen. The door is handed `saw` and answers as told:
 * "lost" throws as a dropped connection does; "no signal" throws the same with the phone saying it has none BEFORE the press;
 * "signed out" throws as a press does when the club, asked, says the person is signed out (it ran nothing).
 * Hands back what the door was handed.
 */
async function pressing(seen: SeenFigures, what: { sent: Record<string, unknown>; shown: Record<string, unknown> }, answer: Said | "lost" | "no signal" | "signed out") {
  const handed: { saw?: unknown; called: boolean } = { called: false };
  if (answer === "no signal") phoneHasNoSignal();
  if (answer === "signed out") theClubAnswers({ signedIn: false, reaches: true });
  await act(async () => {
    await seen.press(what, async (saw) => {
      handed.called = true;
      handed.saw = saw;
      if (answer === "lost" || answer === "no signal") throw new TypeError("Failed to fetch");
      if (answer === "signed out") throw new Error("blanked");
      return answer;
    });
  });
  if (answer === "no signal") Object.assign(globalThis.navigator, { onLine: true });
  if (answer === "signed out") theClubAnswers(ALL_WELL);
  if (!handed.called) throw new Error("the press never reached the door, so what it saw cannot be read");
  return handed.saw;
}

describe("what a press says it saw, after a press of the same figure whose answer was lost (R1 to R3)", () => {
  const PLACES = "capacity";
  const places = (n: number) => ({ sent: { capacity: n }, shown: { capacity: n } });

  it("SEEN-1 sent again with nothing typed, the press has seen the figure it began over AND the one it sent, the newest first", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    expect(await pressing(seen, places(44), "lost"), "CONTROL: the first press does not say it saw what the box showed").toEqual({ capacity: 40 });
    expect(seen.isTyped(PLACES), "after a lost answer the figure is no longer sent: the club may never have had it").toBe(true);
    expect(seen.unsure(PLACES), "after a lost answer the form does not owe the club this fact (it would say Saved over what nobody knows)").toBe(true);
    expect(await pressing(seen, places(44), YES), "sent again untouched, the press does not say it saw both the 40 and its own lost 44").toEqual([{ capacity: 44 }, { capacity: 40 }]);
  });

  it("SEEN-2 typed again after a lost answer, the change keeps both figures seen: the box's own lost figure is not another screen's", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    await pressing(seen, places(44), "lost");
    seen.typed(PLACES, 44);
    seen.typed(PLACES, 48);
    expect(await pressing(seen, places(48), YES), "typed over the person's own lost figure, the press forgot one of the two it may hold").toEqual([{ capacity: 44 }, { capacity: 40 }]);
  });

  it("SEEN-3 CONTROL: typed twice with no loss between, the press says ONE figure, as the plain record every press sends today", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    seen.typed(PLACES, 44);
    const saw = await pressing(seen, places(48), YES);
    expect(saw, "a second key in the same change moved what the person saw").toEqual({ capacity: 40 });
    expect(Array.isArray(saw), "a press with no lost answer behind it travels as a list: seventy older tests read a record").toBe(false);
  });

  it("SEEN-4 two answers lost in a row: the third press has seen all three figures, the newest first (RL-6, RL-7)", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 44);
    await pressing(seen, places(48), "lost");
    await pressing(seen, places(50), "lost");
    expect(seen.unsure(PLACES)).toBe(true);
    expect(await pressing(seen, places(52), YES), "after two lost answers the press forgot a figure the club may hold").toEqual([{ capacity: 50 }, { capacity: 48 }, { capacity: 44 }]);
  });

  it("SEEN-5 a refusal after a lost answer names what is held: that is the only figure seen now, and the form owes nothing unsure (R3, N6)", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    await pressing(seen, places(44), "lost");
    const refused: Said = { ok: false, error: "Changed to 50 places on another screen. You typed 48: type it again to replace it.", changed: { capacity: 50 } };
    expect(await pressing(seen, places(48), refused), "the press after the loss did not say both figures").toEqual([{ capacity: 44 }, { capacity: 40 }]);
    expect(seen.unsure(PLACES), "the club answered: nothing about this fact is unsure any more").toBe(false);
    seen.typed(PLACES, 50);
    expect(await pressing(seen, places(52), YES), "the figure the club named was not taken as the one seen, alone").toEqual({ capacity: 50 });
  });

  it("SEEN-6 a lost press marks only the facts it SENT; a decision it only showed says what the screen shows at the next press", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    await pressing(seen, { sent: { capacity: 44 }, shown: { capacity: 44, format: "stroke" } }, "lost");
    expect(seen.isTyped("format"), "a fact nobody sent would travel after somebody else's lost save").toBe(false);
    expect(seen.unsure("format"), "a fact nobody sent is called unsure").toBe(false);
    expect(seen.unsure(PLACES)).toBe(true);
    expect(seen.unsure(), "asked of any fact, the loss is not seen").toBe(true);
    expect(await pressing(seen, { sent: { capacity: 44 }, shown: { capacity: 44, format: "match" } }, YES)).toEqual([
      { capacity: 44, format: "match" },
      { capacity: 40, format: "match" },
    ]);
  });

  it("SEEN-7 a lost fact the club then said yes to is the club's: not typed, not unsure, and the next change is over what the box shows", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    await pressing(seen, places(44), "lost");
    await pressing(seen, places(44), YES);
    expect(seen.isTyped(PLACES), "a figure the club said yes to is still sent").toBe(false);
    expect(seen.unsure(PLACES), "a yes did not end the doubt").toBe(false);
    seen.typed(PLACES, 44);
    seen.typed(PLACES, 48);
    expect(await pressing(seen, places(52), YES), "a yes left the lost figures in what the next press saw").toEqual({ capacity: 44 });
  });

  it("SEEN-8 each fact is its own: a loss of the opening day leaves the places' change as it began, in every record", async () => {
    const seen = await seenFigures();
    seen.typed("regOpens", "2099-05-01");
    seen.typed(PLACES, 40);
    await pressing(seen, { sent: { regOpens: "2099-05-08" }, shown: { regOpens: "2099-05-08", capacity: 44 } }, "lost");
    expect(seen.unsure("regOpens")).toBe(true);
    expect(seen.unsure(PLACES), "a loss of the opening day made the places unsure").toBe(false);
    const saw = await pressing(seen, { sent: { regOpens: "2099-05-15", capacity: 48 }, shown: { regOpens: "2099-05-15", capacity: 48 } }, YES);
    expect(saw, "a loss of the opening day began a new change of the places too, or dropped one of the days seen").toEqual([
      { regOpens: "2099-05-08", capacity: 40 },
      { regOpens: "2099-05-01", capacity: 40 },
    ]);
  });

  it("SEEN-9 no signal when Save was pressed: nothing left the phone, so nothing it sent is seen, and nothing is unsure (R3)", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    await pressing(seen, places(44), "no signal");
    expect(seen.unsure(PLACES), "a press that never left the phone is called one the club may hold").toBe(false);
    expect(seen.isTyped(PLACES), "the change was dropped: the 44 would not be sent when the signal is back").toBe(true);
    expect(await pressing(seen, places(44), YES), "a press that never left the phone added its figure to what was seen").toEqual({ capacity: 40 });
  });

  it("SEEN-10 a lock, after a lost answer, moves nothing: the next press has seen the same two figures, and the doubt stays (R3, RL-9)", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 44);
    await pressing(seen, places(48), "lost");
    const locked: Said = { ok: false, error: "Entries are locked while the draw is made. Ask the organizer to unlock them first." };
    expect(await pressing(seen, places(50), locked)).toEqual([{ capacity: 48 }, { capacity: 44 }]);
    expect(seen.unsure(PLACES), "a lock is not an answer about the 48: whether the club holds it is still unknown").toBe(true);
    expect(await pressing(seen, places(50), YES), "the lock moved what was seen").toEqual([{ capacity: 48 }, { capacity: 44 }]);
  });

  it("SEEN-11 signed out in another tab: the club ran nothing, so the 44 sent is not seen and nothing is owed (R1, design section 2)", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    await pressing(seen, places(44), "signed out");
    expect(seen.unsure(PLACES), "a press the club refused unrun is called one it may hold").toBe(false);
    expect(seen.isTyped(PLACES), "the change was dropped: the 44 would not be sent once signed in again").toBe(true);
    expect(await pressing(seen, places(44), YES), "a press the club refused unrun added its figure to what was seen").toEqual({ capacity: 40 });
  });

  it("SEEN-12 a refusal naming a decision this press only SHOWED leaves it untyped: the next press says what the screen shows then", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    const refused: Said = { ok: false, error: "Changed to 50 places on another screen. You typed 44: type it again to replace it.", changed: { capacity: 50, format: "match" } };
    await pressing(seen, { sent: { capacity: 44 }, shown: { capacity: 44, format: "stroke" } }, refused);
    expect(seen.isTyped("format"), "a decision nobody typed or sent would travel after another screen's refusal named it").toBe(false);
    expect(seen.unsure("format")).toBe(false);
    seen.typed(PLACES, 50);
    expect(
      await pressing(seen, { sent: { capacity: 52 }, shown: { capacity: 52, format: "medal" } }, YES),
      "the next press said the refusal's figure for a decision it did not send, not what the screen shows",
    ).toEqual({ capacity: 50, format: "medal" });
  });

  /*
   * F2 (the review of #1895, F2; the merge design, section 7). A fact sent with NO figure (a cup holder taken off, a note emptied:
   * Piece D's forms send optional values) and then lost. Nothing is no part of a record, so if "nothing" were put first in what was
   * seen, the next press's newest record would name no part of the fact, and the door would write over whatever the club holds
   * unjudged. The figure last known stays the one seen, and the fact is still OWED.
   */
  const PLACES_FACT: readonly SeenFact[] = [{ name: PLACES, parts: ["capacity"], decides: true }];

  it("SEEN-13 a fact sent with no figure and lost: still owed, and the next press still says the figure last known, so another screen's 50 is refused", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    await pressing(seen, { sent: { capacity: undefined }, shown: { capacity: 40 } }, "lost");
    expect(seen.unsure(PLACES), "a lost press of no figure is not owed: the form would say Saved over what nobody knows").toBe(true);
    expect(seen.isTyped(PLACES)).toBe(true);
    const saw = await pressing(seen, places(52), YES);
    expect(saw, "the press after a lost press of no figure says nothing of the places: the door would judge nothing").toEqual({ capacity: 40 });
    const landed = pressAsSeen(PLACES_FACT, { capacity: 50 }, { capacity: 52, saw });
    expect(landed.ok, "another screen's 50 was written over by a press that saw only the 40 and nothing").toBe(false);
  });

  it("SEEN-14 CONTROL the same press with a second fact that has a figure: that one is put beside what was seen, as any lost figure is", async () => {
    const seen = await seenFigures();
    seen.typed("regOpens", "2099-05-01");
    seen.typed(PLACES, 40);
    await pressing(seen, { sent: { capacity: undefined, regOpens: "2099-05-08" }, shown: { capacity: 40, regOpens: "2099-05-08" } }, "lost");
    expect(seen.unsure("regOpens")).toBe(true);
    expect(seen.unsure(PLACES)).toBe(true);
    const saw = await pressing(seen, { sent: { regOpens: "2099-05-15" }, shown: { capacity: 40, regOpens: "2099-05-15" } }, YES);
    const records = Array.isArray(saw) ? (saw as Record<string, unknown>[]) : [saw as Record<string, unknown>];
    expect(records.map((r) => r.regOpens), "a fact with no figure in the same press stopped the opening day's lost figure being seen").toEqual(["2099-05-08", "2099-05-01"]);
  });
});

describe("the Entry terms card: a lost save of the places, then the box typed again", () => {
  /** What the club holds of the places. */
  let held = 40;
  /** The places are one fact that decides who plays (rule 2). */
  const PLACES_FACT: readonly SeenFact[] = [{ name: "capacity", parts: ["capacity"], decides: true }];
  const placesWords = (n: number) => (n > 0 ? `${n} places` : "Open");
  /**
   * The door's own judge (`pressAsSeen`, rules 2 and 4, R1 and R2): a figure sent over one the club no longer holds, and did not see,
   * is refused once, naming it, in the ruling's words ("Entry terms: the words"); one it holds already writes nothing.
   */
  const judge = (args: unknown[]) => {
    const press = args[0] as { capacity?: number };
    const judged = pressAsSeen(PLACES_FACT, { capacity: held }, press);
    if (!judged.ok) {
      const sent = Number(press.capacity);
      const error = sent > 0 ? typedOverUnseen(placesWords(held), String(sent)) : choseOverUnseen(placesWords(held), "Open");
      return { ok: false, error, changed: { capacity: held } };
    }
    if (judged.write.includes("capacity")) held = Number(press.capacity);
    return { ok: true };
  };
  const entries = { open: false, linkPublished: false, state: "not-published", label: "Not open", line: "Entries are not open yet.", status: {}, action: { do: "open", label: "Open entries" } } as never;
  const terms = (capacity: number) => (
    <EntryTermsCard entries={entries} regOpens="" regDeadline="" capacity={capacity} planLimit={null} approveMode={false} showApproval={() => {}} locked={false} canAdd />
  );
  const MAY_NOT_HAVE = /may not have saved|cannot tell whether this went through|may already have gone through/;
  const ANOTHER_SCREEN = / on another screen\. /;
  /** The ruling's case 1, the form's own sentence for a lost answer. */
  const FORM_MAY_NOT = "That may not have saved. Press Save to send it again.";
  /** A lock's refusal, as a door says one: no figure named (the club's words differ by lock; these are invented). */
  const LOCKED = "Entries are locked while the draw is made. Ask the organizer to unlock them first.";
  const NBSP = String.fromCharCode(160);
  const plain = (words: string) => words.split(NBSP).join(" ");

  const open = async () => (card = await pressable(terms(held)));
  const on = () => {
    if (!card) throw new Error("the card was never drawn");
    return card;
  };
  const said = () => plain(on().text());
  const places = () => on().find("the places box", (n) => n.nodeName === "INPUT" && n.props.type === "number");
  const saveButton = () => on().find("the terms' save button", (n) => n.nodeName === "BUTTON" && /^(Save entry terms|Saved)$/.test(plain(n.textContent).trim()));
  const saveSays = () => plain(saveButton().textContent).trim();
  const typePlaces = (figure: number) => on().fire(places(), "onChange", { target: { value: String(figure) } });
  const openChoice = () =>
    on().find("the Open choice of the places", (n) => n.nodeName === "INPUT" && n.props.type === "radio" && plain(n.parentNode?.textContent ?? "").trim() === "Open");
  const chooseOpen = () => on().fire(openChoice(), "onChange");
  /** Save entry terms, and every answer that can come has come. */
  const save = async () => {
    on().press(saveButton());
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        await new Promise((done) => setTimeout(done, 0));
      });
    }
  };
  const sentPlaces = () => club.sent.map(([press]) => (press as { capacity?: number }).capacity);
  const sawPlaces = () => club.sent.map((args) => seenIn(args, "capacity"));
  /** Every figure each press says the club may hold, the newest first. */
  const sawAllPlaces = () => club.sent.map((args) => seenAll(args, "capacity"));

  beforeEach(() => {
    held = 40;
    club.sent = [];
    club.next = [];
    club.late = [];
    club.decide = judge;
  });

  it("TERMS-1 44 stored and its answer lost, 40 put back: sent as the secretary's own change over 44, and Saved", async () => {
    await open();
    club.next = ["stored, answer lost"];
    typePlaces(44);
    await save();
    expect(held, "CONTROL: the club did not store 44, so no answer was lost").toBe(44);
    expect(said(), "the lost answer is not said").toMatch(MAY_NOT_HAVE);

    typePlaces(40);
    await save();
    expect(held, "the secretary's own lost save, typed over, was refused as another screen's: the club still holds 44").toBe(40);
    expect(sentPlaces(), "a figure was sent that nobody typed, or one that was typed was not").toEqual([44, 40]);
    expect(sawPlaces(), "the put-back said it saw what the card opened on, not the 44 its own lost save left").toEqual([40, 44]);
    expect(said(), "the put-back is said to be another screen's change").not.toMatch(ANOTHER_SCREEN);
    expect(saveSays(), "the put-back was stored and the card does not say Saved").toBe("Saved");
  });

  it("TERMS-2 44 never reached the club, Save pressed again with nothing typed: its seen figures still hold the 40, and it is kept", async () => {
    await open();
    club.next = ["never reached the club"];
    typePlaces(44);
    await save();
    expect(held, "CONTROL: it reached the club, so this is the other case").toBe(40);
    expect(said(), "the lost answer is not said").toMatch(MAY_NOT_HAVE);

    await save();
    expect(held, "sent again as the words ask, the 44 was not kept").toBe(44);
    expect(sentPlaces()).toEqual([44, 44]);
    expect(sawAllPlaces(), "sent again untouched, the press no longer said it may be over the 40 the club was last known to hold").toEqual([[40], [44, 40]]);
    expect(said()).not.toMatch(ANOTHER_SCREEN);
  });

  it("TERMS-3 44 stored and its answer lost, then 48 typed: it is typed over the secretary's own 44, and kept", async () => {
    await open();
    club.next = ["stored, answer lost"];
    typePlaces(44);
    await save();
    expect(held, "CONTROL: the club did not store 44, so no answer was lost").toBe(44);

    typePlaces(48);
    await save();
    expect(held, "48, typed over the secretary's own lost 44, was refused as another screen's").toBe(48);
    expect(sawPlaces()).toEqual([40, 44]);
    expect(said()).not.toMatch(ANOTHER_SCREEN);
  });

  it("TERMS-4 after a lost answer a figure ANOTHER screen saved meanwhile is still refused once, named, then kept when typed again", async () => {
    await open();
    club.next = ["stored, answer lost"];
    typePlaces(44);
    await save();
    expect(held, "CONTROL: the club did not store 44, so no answer was lost").toBe(44);
    held = 50; // another organizer, on another screen

    typePlaces(40);
    await save();
    expect(held, "a lost answer turned the next press into a force over another screen's 50").toBe(50);
    expect(said(), "the refusal does not name the 50 now held").toContain("Changed to 50 places on another screen.");
    expect(places().props.value, "the box does not show the figure the club named").toBe(50);

    typePlaces(40);
    await save();
    expect(held, "typed again over the 50 now seen, it was still not kept").toBe(40);
    expect(sawPlaces()).toEqual([40, 44, 50]);
  });

  /*
   * THE RULING'S ROWS (Golf, 23 Dec 2026, "a different figure typed after a save that may not have reached the club"). The club
   * holds 44 when the card opens; 48 is typed and its answer lost; then something else happens. Each sentence is the ruling's own.
   */

  /** The card open on 44; 48 typed, Save pressed, its answer lost as `how` says. The card says case 1, and the button stays Save. */
  const aLost48 = async (how: Loss | "held on the way") => {
    held = 44;
    await open();
    club.next = [how];
    typePlaces(48);
    await save();
    expect(held, "CONTROL: the club holds the wrong figure for this case, so it proves nothing").toBe(how === "stored, answer lost" ? 48 : 44);
    expect(said(), "case 1: the lost answer is not said in the form's words").toContain(FORM_MAY_NOT);
    expect(saveSays(), "case 1: a lost answer is called Saved").toBe("Save entry terms");
  };
  /** Saved, in the form's own words, the box showing the figure, and nothing left of case 1 or of another screen (cases 2 and 3). */
  const savedAs = (figure: number, why: string) => {
    expect(held, why).toBe(figure);
    expect(saveSays(), "the answer came and the card does not say Saved").toBe("Saved");
    expect(places().props.value, "the box does not show the figure stored").toBe(figure);
    expect(said(), "the line of case 1 is still there after the club answered").not.toMatch(MAY_NOT_HAVE);
    expect(said(), "the person's own figure is said to be another screen's").not.toMatch(/on another screen/);
  };
  /** Refused, nothing written, the box showing the figure held, in exactly these words, and no line of case 1 left (case 4). */
  const refusedAs = (heldNow: number, words: string) => {
    expect(held, "a figure the person never saw was written over without a word").toBe(heldNow);
    expect(said(), "the refusal is not the ruling's sentence").toContain(words);
    expect(said(), "the club answered, and the line of case 1 is still there").not.toMatch(MAY_NOT_HAVE);
  };

  it("CONTROL no lost answer: seen 44, 50 typed, the club holds 46: refused naming 46, and the press saw ONE figure", async () => {
    held = 44;
    await open();
    held = 46; // another screen, before this press
    typePlaces(50);
    await save();
    refusedAs(46, "Changed to 46 places on another screen. You typed 50: type it again to replace it.");
    expect(places().props.value, "the box does not show the figure the club named").toBe(46);
    expect(Array.isArray(sawIn(club.sent[0])), "with no lost answer the press says a list: what was seen widened").toBe(false);
    expect(sawAllPlaces()).toEqual([[44]]);
  });

  it("RL-1 48 never reached the club; 50 typed and saved: Saved, stored 50, nothing on the page about another screen", async () => {
    await aLost48("never reached the club");
    typePlaces(50);
    await save();
    savedAs(50, "the 50, typed over the secretary's own lost 48, was refused as another screen's");
    expect(sawAllPlaces(), "the 50 did not say both figures the club might hold").toEqual([[44], [48, 44]]);
  });

  it("RL-2 48 stored and its answer lost; 50 typed and saved: the same, word for word", async () => {
    await aLost48("stored, answer lost");
    typePlaces(50);
    await save();
    savedAs(50, "the 50, typed over the secretary's own stored 48, was refused as another screen's");
    expect(sawAllPlaces()).toEqual([[44], [48, 44]]);
  });

  it("RL-3 48 never reached; another screen stores 46 before the 50: refused naming 46, the box 46, the `You typed 50` half", async () => {
    await aLost48("never reached the club");
    held = 46;
    typePlaces(50);
    await save();
    refusedAs(46, "Changed to 46 places on another screen. You typed 50: type it again to replace it.");
    expect(places().props.value, "the box does not show the 46 the club named").toBe(46);
  });

  it("RL-4 48 stored and lost; another screen stores 46 over it: the same as RL-3", async () => {
    await aLost48("stored, answer lost");
    held = 46;
    typePlaces(50);
    await save();
    refusedAs(46, "Changed to 46 places on another screen. You typed 50: type it again to replace it.");
    expect(places().props.value).toBe(46);
  });

  it("case 6 48 never reached; another screen stores 46; Save again with nothing typed: the 48 resent is refused naming 46", async () => {
    await aLost48("never reached the club");
    held = 46;
    await save();
    refusedAs(46, "Changed to 46 places on another screen. You typed 48: type it again to replace it.");
    expect(places().props.value).toBe(46);
  });

  /** RL-3, then the box typed with 50 again. */
  const afterRL3 = async () => {
    await aLost48("never reached the club");
    held = 46;
    typePlaces(50);
    await save();
    refusedAs(46, "Changed to 46 places on another screen. You typed 50: type it again to replace it.");
  };

  it("RL-5 after RL-3, 50 typed again: stored 50", async () => {
    await afterRL3();
    typePlaces(50);
    await save();
    savedAs(50, "typed again over the 46 the club named, the 50 was not kept");
    expect(sawAllPlaces().at(-1), "after the refusal the press did not say it saw the 46 alone").toEqual([46]);
  });

  it("RL-5 after RL-3 a THIRD screen's 47 lands first: refused naming 47 (N6: what was seen is the 46 alone)", async () => {
    await afterRL3();
    held = 47;
    typePlaces(50);
    await save();
    refusedAs(47, "Changed to 47 places on another screen. You typed 50: type it again to replace it.");
    expect(sawAllPlaces().at(-1)).toEqual([46]);
  });

  it("RL-5 after RL-3 a third screen puts the 44 back: refused naming 44, because the refusal left the 46 as the only figure seen (R3)", async () => {
    await afterRL3();
    held = 44;
    typePlaces(50);
    await save();
    refusedAs(44, "Changed to 44 places on another screen. You typed 50: type it again to replace it.");
  });

  for (const [variant, losses, other] of [
    ["the club holds 44: neither reached it", ["never reached the club", "never reached the club"], null],
    ["the club holds 48: the first was stored", ["stored, answer lost", "never reached the club"], null],
    ["the club holds 50: the second was stored", ["never reached the club", "stored, answer lost"], null],
    ["another screen stored 46", ["never reached the club", "never reached the club"], 46],
  ] as const) {
    it(`RL-6 48 lost, 50 lost, then 52 typed and saved; ${variant}`, async () => {
      await aLost48(losses[0]);
      club.next = [losses[1]];
      typePlaces(50);
      await save();
      expect(said(), "case 8: the second lost answer is not said in the form's words").toContain(FORM_MAY_NOT);
      expect(saveSays(), "case 8: a lost answer is called Saved").toBe("Save entry terms");
      if (other !== null) held = other;
      typePlaces(52);
      await save();
      expect(sawAllPlaces().at(-1), "after two lost answers the press forgot a figure the club may hold").toEqual([50, 48, 44]);
      if (other === null) savedAs(52, "the 52, typed over the secretary's own lost figures, was refused as another screen's");
      else refusedAs(46, "Changed to 46 places on another screen. You typed 52: type it again to replace it.");
    });
  }

  it("RL-7 48 lost; 50 typed and ITS answer lost: case 1 again, never Saved, never Not saved; Save untouched then: Saved, stored 50", async () => {
    await aLost48("never reached the club");
    club.next = ["never reached the club"];
    typePlaces(50);
    await save();
    expect(said(), "the second lost answer is not said in the form's words").toContain(FORM_MAY_NOT);
    expect(said(), "a lost answer is called Saved").not.toMatch(/\bSaved\b/);
    expect(said(), "a lost answer is called Not saved").not.toMatch(/\bnot saved\b/i);
    expect(saveSays()).toBe("Save entry terms");

    await save();
    savedAs(50, "sent again as the words ask, the 50 was not kept");
    expect(sawAllPlaces().at(-1), "the 50 sent again forgot a figure the club may hold").toEqual([50, 48, 44]);
  });

  it("RL-8 48 never reached; another screen stores 46 and then 44 again; 50 saved: Saved (N5, the figure seen is the figure stored)", async () => {
    await aLost48("never reached the club");
    held = 46;
    held = 44;
    typePlaces(50);
    await save();
    savedAs(50, "the 50 was refused, though the club holds the very 44 the secretary saw");
  });

  it("RL-9 48 never reached; a lock refuses the 50; the lock lifted, the same 50: the lock's words alone, then Saved", async () => {
    await aLost48("never reached the club");
    club.next = [{ lock: LOCKED }];
    typePlaces(50);
    await save();
    expect(held).toBe(44);
    expect(said(), "the lock's own words are not said").toContain(LOCKED);
    expect(said(), "beside a lock, the card speaks of another screen").not.toMatch(/on another screen|type it again/);
    expect(said(), "the lock's words are not alone: case 1's line is still there").not.toContain(FORM_MAY_NOT);

    await save();
    savedAs(50, "the lock moved what the press had seen, so the same 50 was refused once the lock lifted");
    expect(sawAllPlaces().slice(1), "a lock moved what was seen").toEqual([[48, 44], [48, 44]]);
  });

  it("RL-9 the same, and another screen's 46 landed while it was locked: refused naming 46", async () => {
    await aLost48("never reached the club");
    club.next = [{ lock: LOCKED }];
    typePlaces(50);
    await save();
    expect(said()).toContain(LOCKED);
    held = 46;
    await save();
    refusedAs(46, "Changed to 46 places on another screen. You typed 50: type it again to replace it.");
  });

  it("RL-10 the slow one: the 48 is held on the way, the 50 is stored, then the 48 lands: the door refuses it, the club keeps 50", async () => {
    await aLost48("held on the way");
    typePlaces(50);
    await save();
    savedAs(50, "the 50 typed after a 48 still on its way was refused");
    expect(club.late, "CONTROL: the 48 is not still on its way").toHaveLength(1);
    const landed = club.decide(club.late[0]);
    expect(landed.ok, "the late 48, which saw only the 44, went over the 50 stored after it").toBe(false);
    expect(landed.changed).toEqual({ capacity: 50 });
    expect(held, "the late 48 was written over the 50").toBe(50);
  });

  for (const [variant, how, other] of [
    ["the club holds 44", "never reached the club", null],
    ["the club holds 48", "stored, answer lost", null],
    ["another screen stored 46", "never reached the club", 46],
  ] as const) {
    it(`RL-12 after a lost 48, Open chosen and saved; ${variant}`, async () => {
      await aLost48(how);
      if (other !== null) held = other;
      chooseOpen();
      await save();
      if (other === null) {
        expect(held, "Open, chosen over the secretary's own lost 48, was refused as another screen's").toBe(0);
        expect(saveSays()).toBe("Saved");
        expect(said()).not.toMatch(MAY_NOT_HAVE);
        expect(said()).not.toMatch(/on another screen/);
      } else {
        refusedAs(46, "Changed to 46 places on another screen. You chose Open: choose it again to replace it.");
        expect(places().props.value, "the box does not show the 46 the club named").toBe(46);
      }
    });
  }
});

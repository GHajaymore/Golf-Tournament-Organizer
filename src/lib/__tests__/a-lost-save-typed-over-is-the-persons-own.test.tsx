import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** How a press is answered: it arrives; the club stores it and the answer is lost; or it is lost before it reaches the club. */
type Loss = "stored, answer lost" | "never reached the club";

/** The club behind the Entry terms card: every press of Save entry terms, how the next ones are answered, and how it judges one. */
const club = vi.hoisted(() => ({
  sent: [] as unknown[][],
  next: [] as Loss[],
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
import { act, pressable } from "./pressable";
import { seenIn } from "./a-press-says-what-it-saw";

/**
 * A SAVE WHOSE ANSWER WAS LOST, TYPED OVER, IS THE PERSON'S OWN FIGURE, NOT ANOTHER SCREEN'S (the CI red of #1895, 23 Dec 2026).
 * Hard cases by the Test Engineer, not the builder, worked from the ruling (`domain/seen-figure.ts` rules 2 and 4) and the walk of
 * `e2e/a-lost-answer-is-never-called-saved.spec.ts`, never from `useStoredFacts.ts`.
 *
 * The secretary's Entry terms card opened on 40 places. They type 44 and press Save; the club stores 44 and the answer is lost on
 * the way back. They put 40 back. The club holds 44, so the 40 has to be sent, and it is the secretary's own change over the 44
 * their own save left: nobody else touched the row. On 1000d16dc the press said it saw 40 and was refused as "Changed to 44 places
 * on another screen".
 *
 *   SEEN-1..8   `useSeenFigures` itself: what a press says it saw after a lost answer, sent again untouched and typed again.
 *   TERMS-1..4  the real card, against a club that judges a press as the ruling does.
 *
 * Green on bd0e27384 (the fix for the card). Its siblings for Event setup and Players & scoring, red there:
 * `a-lost-save-typed-over-event-setup-and-play-settings.test.tsx`. Left out, awaiting a ruling: a DIFFERENT figure typed after a
 * save that never reached the club.
 */

let card: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  card?.close();
  card = null;
});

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

describe("what a press says it saw, after a press of the same figure whose answer was lost", () => {
  const PLACES = "capacity";

  it("SEEN-1 sent again with nothing typed, it repeats what that press saw: the never-reached walk is still kept", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    seen.lost([PLACES]);
    expect(seen.isTyped(PLACES), "after a lost answer the figure is no longer sent: the club may never have had it").toBe(true);
    expect(seen.saw(PLACES, 44), "sent again untouched, the press says it saw the figure in the box, not the one the change began over").toBe(40);
  });

  it("SEEN-2 typed again after a lost answer, it is a new change over what the box shows then", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    seen.lost([PLACES]);
    seen.typed(PLACES, 44);
    expect(seen.saw(PLACES, 40), "typed over the person's own lost figure, the press still says it saw the first one: refused as another screen's").toBe(44);
  });

  it("SEEN-3 CONTROL: typed twice with no loss between, the change is one change over the first figure", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    seen.typed(PLACES, 44);
    expect(seen.saw(PLACES, 48), "a second key in the same change moved what the person saw").toBe(40);
  });

  it("SEEN-4 the change begun after a loss is one change: typed again, it keeps the figure it began over", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    seen.lost([PLACES]);
    seen.typed(PLACES, 44);
    seen.typed(PLACES, 48);
    expect(seen.saw(PLACES, 52), "every key after a loss began a new change: the mark of the loss was never taken off").toBe(44);
  });

  it("SEEN-5 a refusal after a lost answer names what is held; the next typing is over that, not over the box", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    seen.lost([PLACES]);
    seen.tookNow(PLACES, 50);
    seen.typed(PLACES, 44);
    expect(seen.saw(PLACES, 44), "the figure the club named was replaced by the box: the mark of the loss outlived the refusal").toBe(50);
  });

  it("SEEN-6 a loss of a fact nobody typed marks nothing as typed", async () => {
    const seen = await seenFigures();
    seen.lost(["regOpens"]);
    expect(seen.isTyped("regOpens"), "a fact nobody typed would travel after somebody else's lost save").toBe(false);
    expect(seen.saw("regOpens", "2099-05-01")).toBe("2099-05-01");
  });

  it("SEEN-7 a lost fact the club then said yes to is the club's: typed again, it is one change over what the box shows", async () => {
    const seen = await seenFigures();
    seen.typed(PLACES, 40);
    seen.lost([PLACES]);
    seen.settle([PLACES]);
    expect(seen.isTyped(PLACES), "a figure the club said yes to is still sent").toBe(false);
    seen.typed(PLACES, 44);
    seen.typed(PLACES, 48);
    expect(seen.saw(PLACES, 52)).toBe(44);
  });

  it("SEEN-8 each fact is its own: a loss of one leaves another's change as it began", async () => {
    const seen = await seenFigures();
    seen.typed("regOpens", "2099-05-01");
    seen.typed(PLACES, 40);
    seen.lost(["regOpens"]);
    seen.typed("regOpens", "2099-05-08");
    seen.typed(PLACES, 44);
    expect(seen.saw("regOpens", "2099-05-15")).toBe("2099-05-08");
    expect(seen.saw(PLACES, 48), "a loss of the opening day began a new change of the places too").toBe(40);
  });
});

describe("the Entry terms card: a lost save of the places, then the box typed again", () => {
  /** What the club holds of the places. */
  let held = 40;
  /** Rule 2 and rule 4, as the ruling words them: a figure sent over one the club no longer holds is refused once, naming it. */
  const judge = (args: unknown[]) => {
    const press = args[0] as { capacity?: number };
    if (press.capacity === undefined || press.capacity === held) return { ok: true };
    const saw = seenIn(args, "capacity");
    if (saw !== undefined && saw !== held) {
      return { ok: false, error: `Changed to ${held} places on another screen. You typed ${press.capacity}: type it again to replace it.`, changed: { capacity: held } };
    }
    held = press.capacity;
    return { ok: true };
  };
  const entries = { open: false, linkPublished: false, state: "not-published", label: "Not open", line: "Entries are not open yet.", status: {}, action: { do: "open", label: "Open entries" } } as never;
  const terms = (capacity: number) => (
    <EntryTermsCard entries={entries} regOpens="" regDeadline="" capacity={capacity} planLimit={null} approveMode={false} showApproval={() => {}} locked={false} canAdd />
  );
  const MAY_NOT_HAVE = /may not have saved|cannot tell whether this went through|may already have gone through/;
  const ANOTHER_SCREEN = / on another screen\. /;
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
  const typePlaces = (figure: number) => on().fire(places(), "onChange", { target: { value: String(figure) } });
  /** Save entry terms, and every answer that can come has come. */
  const save = async () => {
    on().press(saveButton());
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0));
    });
  };
  const sentPlaces = () => club.sent.map(([press]) => (press as { capacity?: number }).capacity);
  const sawPlaces = () => club.sent.map((args) => seenIn(args, "capacity"));

  beforeEach(() => {
    held = 40;
    club.sent = [];
    club.next = [];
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
    expect(plain(saveButton().textContent).trim(), "the put-back was stored and the card does not say Saved").toBe("Saved");
  });

  it("TERMS-2 44 never reached the club, Save pressed again with nothing typed: it repeats what it saw, and is kept", async () => {
    await open();
    club.next = ["never reached the club"];
    typePlaces(44);
    await save();
    expect(held, "CONTROL: it reached the club, so this is the other case").toBe(40);
    expect(said(), "the lost answer is not said").toMatch(MAY_NOT_HAVE);

    await save();
    expect(held, "sent again as the words ask, the 44 was not kept").toBe(44);
    expect(sentPlaces()).toEqual([44, 44]);
    expect(sawPlaces(), "sent again untouched, the press no longer said it saw the 40 the change began over").toEqual([40, 40]);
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
});

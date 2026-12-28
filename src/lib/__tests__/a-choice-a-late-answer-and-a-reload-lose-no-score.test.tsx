import { describe, expect, it, vi } from "vitest";
import {
  aFreshPhoneForEachRow, asking, byRoundCode, club, doing, drawn, DESK_TAPPED, end, enter, EVERY_DOOR, MATCH_CARD, MY_CARD, n, named, nextOut,
  ON_A_PHONE, onTab, open, out, PARTNER, PARTNER_SIGNED_IN, phone, press, pressSave, put, reload,
  ROUND_CODE, screen, secondOut, settle, shut, SIDE_CARD, TAPPED, wait, type Card, type Cell, type Door, type Save,
} from "./lost-score-doors";
import { aClubThatReadsTheOrder, sayingItsOrder } from "./ordered-doors";

/**
 * A CHOICE, A LATE ANSWER AND A RELOAD EACH LOSE NO SCORE (20 Dec 2026). The rows of QA's ruling of that day on Part 1 of the
 * lost-score fix, worked from the ruling by hand. The figures at a stroke card: the club had `mine`, a 4; `other`, a 6, is sent
 * from this phone; `third`, a 7, is another phone's. A tapped match has the three ways a hole can go instead.
 *
 * One rule runs through them. A save that nobody has answered for can still land. So the hole it changed stays in doubt until a
 * later save is taken there, or somebody else is seen to have scored it, and it is never called "Sent" while it is.
 */
aFreshPhoneForEachRow();

const start = (d: Door, one: Cell = d.mine) => open(d, [one, n, n, n]);
/** A hole is given a score, and the save with it goes; the test decides what becomes of it. */
const sends = async (hole: number, v: Cell) => {
  await enter(hole, v);
  return nextOut();
};
const stands = (card: Card) => ({ club: card, screen: card, asked: false });
/** Nothing that is out is ever answered: the page has been left, and its last save with it. */
const loseAll = async () => {
  for (const s of out()) await doing(s.lose);
};
const THEIRS = /^(Use theirs|Discard them)$/;

describe.each([ROUND_CODE, MY_CARD])("a choice on a card found on the phone, $name", (d) => {
  it("N3 (Part 1) NEW: a score unheard, the page opened again and the person asked, and it lands before \"Use theirs\": theirs stands at the club", async () => {
    await start(d);
    const first = await sends(1, d.other);
    await doing(first.lose);
    await reload();
    await settle();
    expect([asking(), screen()[0], club.held[0]], "CONTROL: asked, this phone's score on the screen, theirs at the club").toEqual([true, d.other, d.mine]);
    await doing(first.arrive);
    expect(club.held[0], "CONTROL: it landed while the question was open").toBe(d.other);
    await press(THEIRS);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });
});

describe.each([MATCH_CARD, SIDE_CARD])("a choice on a card found on the phone, $name", (d) => {
  it("N4 (Part 1) NEW: the copy's read is the score in doubt, the question is about the 3rd, and the save lands before \"Use theirs\": the 1st stands as put back", async () => {
    await start(d);
    const first = await sends(1, d.other);
    await doing(first.lose);
    await put(1, d.mine);
    await reload();
    await loseAll();
    club.held = [d.mine, n, d.other, n]; // the other phone's 3rd, after this page was drawn
    await enter(3, d.three);
    await doing((await nextOut()).answer);
    expect([asking(), named(3), named(1)], "CONTROL: asked about the 3rd, and only that").toEqual([true, true, false]);
    await doing(first.arrive);
    expect(club.held, "CONTROL: it landed while the question was open").toEqual([d.other, n, d.other, n]);
    await press(THEIRS);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, d.other, n]));
  });
});

describe.each(ON_A_PHONE)("an answer heard after a newer one, $name", (d) => {
  /** The first save takes over twenty seconds; the hole is put back, and that save is answered. Then the first lands. */
  const overtaken = async (): Promise<Save> => {
    await start(d);
    const first = await sends(1, d.other);
    await wait(21_000);
    await enter(1, d.mine);
    const second = await secondOut(first);
    if (!second) throw new Error("CONTROL: no second save went while the first was out");
    await doing(second.answer);
    expect([club.held[0], asking()], "CONTROL: the hole is put back, and nobody is asked").toEqual([d.mine, false]);
    await doing(first.arrive);
    expect(club.held[0], "CONTROL: the first save landed last").toBe(d.other);
    return first;
  };

  it.each<{ said: string; hears: (s: Save) => void }>([
    { said: "taken", hears: (s) => s.answer() },
    { said: "not saved, though the club may hold it", hears: (s) => s.refuse("Not saved.") },
    { said: "nothing at all", hears: (s) => s.lose() },
  ])("row 290's twin (Part 1) NEW: it says $said: the hole ends as put back, and nobody is asked", async ({ hears }) => {
    const first = await overtaken();
    await doing(() => hears(first));
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });

  it("the same (Part 1) NEW, and another phone has since scored the hole: theirs is not written over, and the person is told", async () => {
    const first = await overtaken();
    club.held = [d.third, n, n, n];
    await doing(first.answer);
    await settle();
    expect({ club: club.held, told: asking() }).toEqual({ club: [d.third, n, n, n], told: true });
  });
});

describe.each(ON_A_PHONE)("a copy that says what the club says, with a save still on its way, $name", (d) => {
  const syncOfHole1 = () => drawn.pages[0].sync?.[0];
  const openedAgainEqual = async () => {
    await start(d);
    const first = await sends(1, d.other);
    await doing(first.lose);
    await put(1, d.mine);
    await reload();
    await loseAll();
    expect([screen()[0], club.held[0]], "CONTROL: the two say the same").toEqual([d.mine, d.mine]);
    return first;
  };

  it("item 3 (Part 1) NEW: it lands before the first send from the page opened again: the hole goes, and is not \"Sent\" before the answer", async () => {
    const first = await openedAgainEqual();
    const said = [syncOfHole1()];
    await doing(first.arrive);
    expect(club.held[0], "CONTROL: it landed").toBe(d.other);
    const next = await nextOut();
    said.push(syncOfHole1());
    expect(said).toEqual(["phone", "phone"]);
    await doing(next.answer);
    await settle();
    expect({ ...end(), hole1: syncOfHole1() }).toEqual({ ...stands([d.mine, n, n, n]), hole1: "sent" });
  });

  it("item 3's twin (Part 1) NEW: it never arrives: the club's card is as it was, and nobody is asked", async () => {
    await openedAgainEqual();
    const next = await nextOut();
    await doing(next.answer);
    expect(asking()).toBe(false);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });
});

/** Score entry's tapped match sends each tap as it is made and keeps nothing to open again. */
describe.each([...EVERY_DOOR.filter((d) => d !== DESK_TAPPED), PARTNER_SIGNED_IN])("scores nobody answered for, and the page opened again, $name", (d) => {
  const partners = d === PARTNER || d === PARTNER_SIGNED_IN;
  it("ruling 4's walk (Part 1) NEW: the page is opened again, the score lands after that, and the hole is put back: put back, and nobody is asked", async () => {
    await start(d);
    const first = await sends(1, d.other);
    await doing(first.lose);
    await reload();
    // On a partner's card the club's 4 is shown, and the 6 is named as not sent (QA's ruling U3, 20 Dec): the 4 is then pressed on a 4.
    const opened = partners ? { screen: d.mine, club: d.mine, named: true } : { screen: d.other, club: d.mine, named: false };
    expect({ screen: screen()[0], club: club.held[0], named: partners && asking() && named(1) }, "CONTROL: what the card shows, and what the club has").toEqual(opened);
    await doing(first.arrive);
    expect(club.held[0], "CONTROL: it landed after the page was drawn").toBe(d.other);
    await enter(1, d.mine);
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });

  it("ruling 4 (Part 1) NEW: the first landed, the second never arrived, and the hole is put back before the page is opened again: put back, and nobody is asked", async () => {
    await start(d);
    const first = await sends(1, d.other);
    await doing(first.arrive);
    await doing(first.lose);
    const second = await sends(1, d.third);
    await doing(second.lose);
    await put(1, d.mine);
    await reload();
    await loseAll();
    expect([screen()[0], club.held[0]], "CONTROL: put back on the screen, the first score at the club").toEqual([d.mine, d.other]);
    await pressSave();
    await settle();
    expect(end()).toEqual(stands([d.mine, n, n, n]));
  });
});

describe.each(EVERY_DOOR)("a hole that landed and another phone then changed, $name", (d) => {
  /** The signal comes back. Only a phone's own card listens for it: Score entry sends when somebody presses. */
  const signalBack = async () => {
    if (ON_A_PHONE.includes(d)) phone.heard("online");
    await settle();
  };
  it.each<{ to: string; now: (d: Door) => Cell }>([{ to: "to another score", now: (x) => x.third }, { to: "to blank", now: () => n }])(
    "every save (Part 1) STAY: changed $to, the signal back twice and the page opened again: nothing is sent, and theirs stays",
    async ({ now }) => {
      await start(d);
      await enter(1, d.other);
      await settle();
      expect(end(), "CONTROL: it landed, and was heard").toEqual(stands([d.other, n, n, n]));
      const went = club.sends.length;
      const theirs: Card = [now(d), n, n, n];
      club.held = [...theirs];
      await signalBack();
      await signalBack();
      expect({ club: club.held, sent: club.sends.length - went }).toEqual({ club: theirs, sent: 0 });
      await reload();
      await settle();
      expect({ ...end(), sent: club.sends.length - went }).toEqual({ ...stands(theirs), sent: 0 });
    },
  );
});

/**
 * A PAGE THAT WAS LEFT WRITES AND REMOVES NOTHING ON THE PHONE UNLESS IT IS ITS OWN (26 Dec 2026). A save goes on when its page is
 * left, and is answered to nobody. By then the card may be open again and scored on: what the phone keeps is that newer card, and
 * where it has not been sent it is the only copy.
 */
describe.each([ROUND_CODE, MY_CARD, PARTNER, MATCH_CARD, TAPPED].flatMap((d) => [{ d, told: false, name: d.name }, { d, told: true, name: `${d.name}, told the club's number` }]))("the answer comes to a page that was left, $name", ({ d, told }) => {
  if (told) aClubThatReadsTheOrder();
  const [x, y, z, w]: Cell[] = d.key === TAPPED.key ? ["A", "B", "H", "B"] : [7, 3, 6, 5];
  /** The card the phone keeps, its holes in order: a match's copy has them under `strokes`, and each stroke may say how it was finished. */
  const kept = (): Card | null => {
    const raw = [...phone.kept.entries()].find(([key]) => key.startsWith("tourneyhq:pending-card:"))?.[1];
    if (raw === undefined) return null;
    const copy = JSON.parse(String(raw)) as (Cell | string)[] | { strokes: Cell[] };
    return (Array.isArray(copy) ? copy : copy.strokes).map((v) => (typeof v === "string" && /\d/.test(v) ? Number(v.replace(/\D/g, "")) : (v as Cell)));
  };
  /** What the phone keeps beside a card, and only with it: the order of its presses, and whose it is. */
  const beside = () => [...phone.kept.entries()].filter(([key]) => /^tourneyhq:(press-order|card-made-by):/.test(key));
  /** The first save is answered, and what is beside the open page's card is as it was. */
  const theFirstIsAnswered = async (first: Save) => {
    const was = beside();
    if (told && Array.isArray(JSON.parse(String([...phone.kept.entries()].find(([key]) => key.startsWith("tourneyhq:pending-card:"))?.[1])))) expect(was.length, "CONTROL: the order is kept beside it").toBeGreaterThan(0);
    await doing(first.answer);
    expect(beside()).toEqual(was);
  };
  /** Every save this page has sent but the first arrives, and is answered. */
  const theRestLands = async (first: Save) => {
    for (let t = 0; t < 20_000; t += 500) {
      for (const s of out().filter((one) => one !== first)) await doing(s.answer);
      await wait(500);
    }
  };
  /** Hole 2 goes and hangs, and `more` is entered on hole 3 behind it. The page is left and opened again: its card is there, and a copy it asks about is said to be right. */
  const leftWithOneOut = async (more?: Cell): Promise<Save> => {
    await open(told ? sayingItsOrder(d) : d, [n, n, n, n]);
    const first = await sends(2, x);
    if (more !== undefined) await enter(3, more);
    await reload();
    if (asking()) await press(/^(Send these holes|Keep mine)$/);
    expect(screen(), "CONTROL: the card is on the page opened again").toEqual([n, x, more ?? n, n]);
    return first;
  };
  /** The page is closed with no signal and opened again. */
  const openedWithNoSignal = async (): Promise<Card> => {
    await shut();
    await loseAll();
    await reload();
    return screen();
  };

  it("the first save is taken, after a newer one: hole 1, entered on the open page and not sent, stays on the phone", async () => {
    const first = await leftWithOneOut();
    await enter(3, z);
    await theRestLands(first);
    expect(club.held, "CONTROL: hole 3 landed from the open page").toEqual([n, x, z, n]);
    await enter(1, w);
    expect(kept(), "CONTROL: hole 1 is on the phone").toEqual([w, x, z, n]);
    await theFirstIsAnswered(first);
    expect(kept()).toEqual([w, x, z, n]);
    expect(await openedWithNoSignal()).toEqual([w, x, z, n]);
  });

  it("the first save is refused, for hole 2 was changed at the club: hole 1, entered on the open page and not sent, stays on the phone", async () => {
    const first = await leftWithOneOut();
    await enter(1, w);
    club.held[1] = y;
    await theFirstIsAnswered(first);
    expect(club.held, "CONTROL: it was refused").toEqual([n, y, n, n]);
    expect(kept()).toEqual([w, x, n, n]);
  });

  it("the page left holds one more hole than it had sent, and somebody else's hole 4 comes with the answer: its older card is not written over the newer", async () => {
    const first = await leftWithOneOut(z);
    await enter(1, w);
    expect(kept(), "CONTROL: hole 1 is on the phone").toEqual([w, x, z, n]);
    club.held[3] = w;
    await theFirstIsAnswered(first);
    expect(kept()).toEqual([w, x, z, n]);
    expect((await openedWithNoSignal()).slice(0, 3)).toEqual([w, x, z]);
  });

  it("the page left holds one more hole than it had sent, and that hole is changed on the open page: its older score is not sent, and nobody is asked", async () => {
    const first = await leftWithOneOut(z);
    await enter(3, y);
    await doing(first.answer);
    await settle();
    expect({ ...end(), kept: kept() }).toEqual({ ...stands([n, x, y, n]), kept: null });
    expect(club.carried.some((s) => s.card[2] === z), "hole 3 as it was on the page that was left went to the club").toBe(false);
  });

  it("hole 2 was changed on the open page and that landed, and hole 3 entered: hole 3 stays on the phone", async () => {
    const first = await leftWithOneOut();
    await enter(2, y);
    await theRestLands(first);
    expect(club.held, "CONTROL: the change landed").toEqual([n, y, n, n]);
    await enter(3, z);
    await doing(first.answer);
    expect(kept()).toEqual([n, y, z, n]);
  });

  /**
   * ROW 69 (QA, 28 Dec 2026), on the three doors of a stroke card. Where the page says its order, the older score goes over nothing. A page
   * that says none (one drawn before the release of 26 Dec 2026) still takes the club's newer figure for its own and sends the older score
   * again: a KNOWN LIMIT, LOW, written as failing, so it is red the day it is cured and its line comes off. Looked at again by Fri 5 Feb 2027.
   */
  const row69 = "hole 2 was changed on the open page and that landed, and only then does the first save reach the club: the change stands";
  if ([ROUND_CODE.key, MY_CARD.key, PARTNER.key].includes(d.key)) {
    (told ? it : it.fails)(told ? `row 69: ${row69}` : `row 69, KNOWN LIMIT (LOW, 28 Dec 2026), a page that says no order: ${row69}`, async () => {
      let first: Awaited<ReturnType<typeof leftWithOneOut>>;
      try {
        first = await leftWithOneOut();
        await enter(2, y);
        await theRestLands(first);
        expect(club.held, "CONTROL: the change landed").toEqual([n, y, n, n]);
      } catch (lost) {
        // An expected failure is green whatever line throws. A control that does not hold ends that row here, and a row that ends is red.
        if (told) throw lost;
        return;
      }
      await doing(first.answer);
      await settle();
      expect(club.held).toEqual([n, y, n, n]);
    });
  }
  // The same, where the page opened again found nothing on the phone (the browser had emptied it), so it goes on under a name of its own and
  // the late save is REFUSED. A page that was left and sent its older score again would be refused again, and the club's card could not tell:
  // so what was sent is counted.
  if (told && [ROUND_CODE.key, MY_CARD.key, PARTNER.key].includes(d.key)) {
    it("row 69, the phone was emptied before the page was opened again: the older score is refused, and the page that was left sends nothing more", async () => {
      await open(sayingItsOrder(d), [n, n, n, n]);
      const first = await sends(2, x);
      await shut();
      for (const key of [...phone.kept.keys()]) phone.kept.delete(key);
      await reload();
      expect({ screen: screen(), asked: asking() }, "CONTROL: the club's card, and nothing to ask").toEqual({ screen: [n, n, n, n], asked: false });
      await enter(2, y);
      await theRestLands(first);
      expect(club.held, "CONTROL: the change landed").toEqual([n, y, n, n]);
      const went = club.sends.length;
      await doing(first.answer);
      await settle();
      expect({ ...end(), sentAgain: club.sends.length - went }).toEqual({ ...stands([n, y, n, n]), sentAgain: 0 });
    });
  }

  it("hole 2 was changed on the open page, that landed, and it was put back and not sent: the card looks like the one that was left, and stays", async () => {
    const first = await leftWithOneOut();
    await enter(2, y);
    await theRestLands(first);
    await enter(2, x);
    expect(kept(), "CONTROL: it is on the phone").toEqual([n, x, n, n]);
    await doing(first.answer);
    expect(kept()).toEqual([n, x, n, n]);
  });

  it("CONTROL: nothing was entered on the open page: it ends at the club and off the phone, and nobody is asked", async () => {
    const first = await leftWithOneOut();
    await doing(first.answer);
    await settle();
    expect({ ...end(), kept: kept() }).toEqual({ ...stands([n, x, n, n]), kept: null });
  });

  it("the card was taken off the phone after the page was left, and somebody else's hole 4 comes with the answer: nothing is written there again, and hole 3 is still sent", async () => {
    await open(told ? sayingItsOrder(d) : d, [n, n, n, n]);
    const first = await sends(2, x);
    await enter(3, z);
    await shut();
    for (const key of [...phone.kept.keys()]) phone.kept.delete(key);
    club.held[3] = w;
    await doing(first.answer);
    expect([...phone.kept.keys()]).toEqual([]);
    await settle();
    expect({ club: club.held, kept: kept() }).toEqual({ club: [n, x, z, w], kept: null });
  });

  it("CONTROL: the phone's store is full, and hole 3 is entered on the open page, which is left at once: hole 3 is still sent", async () => {
    const first = await leftWithOneOut();
    await doing(first.lose);
    await settle();
    vi.stubGlobal("localStorage", { ...localStorage, setItem: () => { throw new Error("QuotaExceededError: zz-full"); } });
    await enter(3, z);
    await shut();
    await settle();
    expect(club.held).toEqual([n, x, z, n]);
  });

  it("hole 2 was put back over a save that took too long, and that landed; the page is left, and the first lands last: hole 2 as put back is on the phone again, and is sent", async () => {
    await open(d, [n, y, n, n]);
    const first = await sends(2, x);
    await wait(21_000);
    await enter(2, y);
    const second = await secondOut(first);
    if (!second) throw new Error("CONTROL: no second save went while the first was out");
    await doing(second.answer);
    expect({ club: club.held, kept: kept() }, "CONTROL: it is put back, and off the phone").toEqual({ club: [n, y, n, n], kept: null });
    await shut();
    await doing(first.arrive);
    expect(club.held, "CONTROL: the first landed last").toEqual([n, x, n, n]);
    await doing(first.answer);
    await wait(0);
    expect(kept()).toEqual([n, y, n, n]);
    await settle();
    expect(club.held).toEqual([n, y, n, n]);
  });

  it("CONTROL: the page is left and not opened again: the copy goes with the answer", async () => {
    await open(told ? sayingItsOrder(d) : d, [n, n, n, n]);
    const first = await sends(2, x);
    await shut();
    expect(kept(), "CONTROL: it is on the phone until then").toEqual([n, x, n, n]);
    await doing(first.answer);
    expect(kept()).toBe(null);
  });

  it("CONTROL: the page is left and not opened again, and somebody else's hole 4 comes with the answer: hole 3 is still kept, and sent", async () => {
    await open(told ? sayingItsOrder(d) : d, [n, n, n, n]);
    const first = await sends(2, x);
    await enter(3, z);
    await shut();
    club.held[3] = w;
    await doing(first.answer);
    expect(kept()?.[2]).toBe(z);
    await settle();
    expect({ club: club.held, kept: kept() }).toEqual({ club: [n, x, z, w], kept: null });
  });

  it("the phone's store takes nothing, and the card is opened again and hole 3 entered otherwise: its older score is not sent from the page that was left", async () => {
    await open(told ? sayingItsOrder(d) : d, [n, n, n, n]);
    vi.stubGlobal("localStorage", { ...localStorage, setItem: () => { throw new Error("QuotaExceededError: zz-full"); } });
    const first = await sends(2, x);
    await enter(3, z);
    await reload();
    expect({ screen: screen(), kept: kept() }, "CONTROL: nothing was kept, so the card is blank").toEqual({ screen: [n, n, n, n], kept: null });
    await enter(3, y);
    await doing(first.answer);
    await settle();
    expect(club.carried.some((s) => s.card[2] === z), "hole 3 as it was on the page that was left went to the club").toBe(false);
    expect(club.held).toEqual([n, x, y, n]);
  });

  it("hole 2 landed and its answer is late; it was changed on the open page, that landed, and it was put back and not sent: the answer leaves the only copy of it", async () => {
    const first = await leftWithOneOut();
    await doing(first.arrive);
    await theRestLands(first);
    await enter(2, y);
    await theRestLands(first);
    expect(club.held, "CONTROL: the change landed, over the first").toEqual([n, y, n, n]);
    await enter(2, x);
    expect(kept(), "CONTROL: it is on the phone").toEqual([n, x, n, n]);
    await doing(first.answer);
    expect({ club: club.held, kept: kept() }).toEqual({ club: [n, y, n, n], kept: [n, x, n, n] });
  });

  // A page that is not told the club's number still sends its older score here: the order of the presses is what refuses it.
  if (told)
    it("hole 2 was changed on the open page and that landed, and only then does the first save reach the club: the change stands", async () => {
      const first = await leftWithOneOut();
      await enter(2, y);
      await theRestLands(first);
      expect(club.held, "CONTROL: the change landed").toEqual([n, y, n, n]);
      await doing(first.answer);
      await settle();
      expect(club.held).toEqual([n, y, n, n]);
    });

  /** The card is open in two tabs, and neither is left. Hole 2 went from the first, and hangs; the second has it from the phone, and hole 3 is entered there. */
  const inTwoTabs = async (): Promise<Save> => {
    await open(told ? sayingItsOrder(d) : d, [n, n, n, n]);
    const first = await sends(2, x);
    await onTab(1);
    if (asking()) await press(/^(Send these holes|Keep mine)$/);
    await enter(3, z);
    expect(kept(), "CONTROL: the second tab's card is on the phone").toEqual([n, x, z, n]);
    return first;
  };

  it("two tabs: the first tab's save is taken, and hole 3, entered in the second and not sent, stays on the phone", async () => {
    const first = await inTwoTabs();
    await doing(first.answer);
    expect(club.held, "CONTROL: the first tab's save landed").toEqual([n, x, n, n]);
    expect(kept()).toEqual([n, x, z, n]);
    expect(await openedWithNoSignal()).toEqual([n, x, z, n]);
  });

  it("two tabs: hole 3 landed from the second, and hole 1 is entered in the first, which had not heard: hole 1 is kept on the phone", async () => {
    const first = await inTwoTabs();
    await wait(700);
    for (const s of out().filter((one) => one !== first)) await doing(s.answer);
    expect(club.held, "CONTROL: the second tab's save landed").toEqual([n, x, z, n]);
    await onTab(0);
    await enter(1, w);
    expect(kept()?.[0]).toBe(w);
    expect((await openedWithNoSignal())[0]).toBe(w);
  });
});

/** A card that says whose it is and who keeps it: that is written beside the copy too, and only with it. */
describe("the answer comes to a page that was left, on a card that says whose it is", () => {
  const whose = () => [...phone.kept.keys()].filter((key) => key.startsWith("tourneyhq:card-made-by:")).length;
  const keptCards = { reader: { door: "code", eventId: "zz-e1", stageId: "s1", playerId: "ann" }, zone: "UTC", locale: "en-GB" } as never;

  it("the card says whose it is, and was taken off the phone after the page was left; somebody else's hole 4 comes with the answer: nothing is written there again", async () => {
    await open({ ...ROUND_CODE, screen: () => byRoundCode({ keptCards }) }, [n, n, n, n]);
    const first = await sends(2, 7);
    await enter(3, 6);
    expect(whose(), "CONTROL: whose it is, is on the phone beside the card").toBe(1);
    await shut();
    for (const key of [...phone.kept.keys()]) phone.kept.delete(key);
    club.held[3] = 5;
    await doing(first.answer);
    expect([...phone.kept.keys()]).toEqual([]);
    await settle();
    expect({ club: club.held, whose: whose() }).toEqual({ club: [n, 7, 6, 5], whose: 0 });
  });
});

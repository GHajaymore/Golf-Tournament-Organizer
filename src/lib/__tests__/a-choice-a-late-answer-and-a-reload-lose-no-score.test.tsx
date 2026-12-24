import { describe, expect, it } from "vitest";
import {
  aFreshPhoneForEachRow, asking, club, doing, drawn, DESK_TAPPED, end, enter, EVERY_DOOR, MATCH_CARD, MY_CARD, n, named, nextOut,
  ON_A_PHONE, open, out, PARTNER, PARTNER_SIGNED_IN, phone, press, pressSave, put, reload,
  ROUND_CODE, screen, secondOut, settle, SIDE_CARD, wait, type Card, type Cell, type Door, type Save,
} from "./lost-score-doors";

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

import { useState, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HoleByHoleCard, type CardPlayer } from "@/components/HoleByHoleCard";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { PlayerCard } from "@/components/PlayerCard";
import type { CardCell } from "@/lib/domain/card-write";
import { cardRevision, pendingKey } from "@/lib/domain/pending-card";
import { holedIn } from "@/lib/domain/phone-card";
import { act, pressable } from "./pressable";

/**
 * SAID FOR ONE HOLE, WHILE THE CARD MOVES UNDER IT (26 Dec 2026). Beside `a-spoken-score-goes-to-its-own-hole`, which walks the
 * microphone that fills a whole card.
 *
 * The microphone beside the hole number is pressed for THAT hole. In the seconds she speaks, somebody else may score it, pick up on
 * it, certify the card, draw the match again, or she may tap another hole herself. What anybody entered meanwhile stands; what she
 * said goes on her hole or nowhere; and the card never says a score went in that did not.
 *
 * The real pad, the real match card and the real player's card. The recogniser and the club are stood in for: a save is answered when
 * the row says so, with the card the row says the club holds.
 */
const heard = vi.hoisted(() => ({ say: null as null | ((words: string) => void), stops: 0 }));
vi.mock("@/lib/dictation", () => ({
  startDictation: (on: { onTranscript: (words: string) => void; onEnd: () => void }) => {
    heard.say = (words) => {
      on.onTranscript(words);
      on.onEnd();
    };
    return { stop: () => void (heard.stops += 1) };
  },
}));

type Card = (number | null)[];
type Marks = (boolean | null)[];
type Asked = { card: Card; answer: (stored: Card, more?: { pickUps?: Marks; status?: string }) => void };
const club = vi.hoisted(() => ({ asked: [] as unknown[], drawn: [] as unknown, certified: 0 }));
const asked = () => club.asked as Asked[];
vi.mock("@/app/actions/tournament", () => ({
  saveScorecard: (_stage: string, _player: string, card: Card) =>
    new Promise((resolve) => {
      const answer: Asked["answer"] = (stored, more = {}) =>
        resolve({ ok: true, revision: cardRevision(stored), status: more.status ?? "entered", stored, storedPickUps: more.pickUps ?? stored.map((v) => (v === null ? null : false)) });
      club.asked.push({ card: [...card], answer });
    }),
  certifyScorecard: async () => {
    club.certified += 1;
    return { ok: true };
  },
  disputeScorecard: vi.fn(),
}));
vi.mock("@/components/ScorecardTable", () => ({ ScorecardTable: (p: { strokes: unknown }) => ((club.drawn = p.strokes), null) }));

const n = null;
let phone: Awaited<ReturnType<typeof pressable>>;
const wait = async (ms: number) => {
  for (let t = 0; t < ms; t += 100) await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
};
const words = () => phone.text().replace(/\s+/g, " ");
const button = (name: string | RegExp) => phone.press(phone.button(name));
/** A key of the pad, and nothing waited for after it. */
const pressKey = (figure: number) => {
  const pad = phone.find("the pad", (x) => x.getAttribute("class") === "sc-pad");
  const key = pad.all().find((x) => x.nodeName === "BUTTON" && x.firstChild?.textContent === String(figure));
  if (key === undefined) throw new Error(`no key ${figure} on the pad`);
  phone.press(key);
};
/** A key of the pad, and the time a person leaves before the next. */
const tap = async (figure: number) => {
  pressKey(figure);
  await wait(500);
};
const listen = (name: string | RegExp) => {
  heard.say = null;
  button(name);
  expect(heard.say, "CONTROL: the microphone is on").not.toBeNull();
};
const say = async (sentence: string) => {
  act(() => heard.say!(sentence));
  await wait(100);
};

beforeEach(async () => {
  vi.useFakeTimers();
  club.asked = [];
  club.drawn = [];
  club.certified = 0;
  heard.say = null;
  heard.stops = 0;
  phone = await pressable(<i />);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
});
afterEach(() => {
  phone.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/* ── A group's hole ─────────────────────────────────────────────────────────────────────────────────────────────────── */

type Cards = Record<string, Card>;
const GROUP: CardPlayer[] = ["Ann", "Ben", "Cy"].map((id) => ({ id, name: `${id} Zz` }));
const nobody = (): Cards => ({ Ann: [n, n, n], Ben: [n, n, n], Cy: [n, n, n] });
/** The screen every group's card is on: it keeps the cards. `arrives` is another phone's answer brought to this one. */
const group = { cards: {} as Cards, wrote: [] as [string, number, number | null][], arrives: (() => {}) as (id: string, hole: number, v: number | null, pickedUp?: boolean) => void };
function Group({ start, players = GROUP }: { start: Cards; players?: CardPlayer[] }) {
  const [cards, setCards] = useState(start);
  const [up, setUp] = useState<Record<string, boolean[]>>({});
  const write = (id: string, hole: number, v: number | null, pickedUp: boolean) => {
    setCards((was) => ({ ...was, [id]: was[id].map((x, i) => (i === hole ? v : x)) }));
    setUp((was) => ({ ...was, [id]: [0, 1, 2].map((i) => (i === hole ? pickedUp : was[id]?.[i] === true)) }));
  };
  group.cards = cards;
  group.arrives = (id, hole, v, pickedUp = false) => act(() => write(id, hole - 1, v, pickedUp));
  return (
    <HoleByHoleCard
      players={players} cards={cards} holes={3} pars={[4, 4, 4]} yards={[]} strokeIndex={[]} voice pickedUp={up}
      onPickUp={(id, hole, on) => write(id, hole, on ? 6 : null, on)}
      onSet={(id, hole, v) => {
        group.wrote.push([id, hole + 1, v]);
        write(id, hole, v, false);
      }}
    />
  );
}
const drawGroup = async (start: Cards, players?: CardPlayer[]) => {
  group.wrote = [];
  phone.show(<Group start={start} players={players} />);
  await wait(100);
};
const onTheFirst = () => Object.fromEntries(Object.entries(group.cards).map(([id, card]) => [id, card[0]]));
const SPEAK = "Say the scores for hole 1";
/** The card opens on the first hole nobody has a score on, so with one on the 1st she goes back to it. */
const toTheFirst = async () => {
  button(/^Hole 1/);
  await wait(500);
};

describe("one hole, said for a group", () => {
  it("CONTROL nothing comes in: all three go in, and nothing more is said", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    await say("four five three");
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: 5, Cy: 3 });
    expect(words()).toContain("Ann 4, Ben 5, Cy 3");
    expect(words()).not.toMatch(/not put in/);
  });

  it("Ben's own 4 comes in while she speaks: it stays, it is said, and the other two go in", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    group.arrives("Ben", 1, 4);
    await say("four five three");
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: 4, Cy: 3 });
    expect(words()).toContain("Ben is now 4 on hole 1. The 5 you said was not put in. If 5 is right, put it in by hand.");
    expect(words(), "nor claimed").not.toContain("Ben 5");
  });

  it("two of them come in: both stay, and both are in one line", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    group.arrives("Ben", 1, 4);
    group.arrives("Cy", 1, 3);
    await say("four five six");
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: 4, Cy: 3 });
    expect(words()).toContain("On hole 1, these were not put in: Ben 5 (now 4), Cy 6 (now 3). If yours are right, put them in by hand.");
  });

  it("Ben's score comes in as the one she says: nothing is said of it", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    group.arrives("Ben", 1, 5);
    await say("four five three");
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: 5, Cy: 3 });
    expect(words()).not.toMatch(/not put in/);
  });

  it("CONTROL a score that was there when she pressed, and still is, is gone over", async () => {
    await drawGroup({ ...nobody(), Ben: [7, n, n] });
    await toTheFirst();
    listen(SPEAK);
    await say("four five three");
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: 5, Cy: 3 });
    expect(words()).not.toMatch(/not put in/);
  });

  it("Ben picks up on it, with 7 recorded, and she says seven: picked up and holed in 7 are two answers, so his stands and is said", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    group.arrives("Ben", 1, 7, true);
    await say("four seven three");
    expect(group.wrote.filter(([id]) => id === "Ben"), "written on Ben's card").toEqual([]);
    expect(words()).toContain("Ben is now picked up on hole 1. The 7 you said was not put in.");
  });

  it("CONTROL Ben has a 7 holed, and she says seven: the same answer, and nothing is said", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    group.arrives("Ben", 1, 7);
    await say("four seven three");
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: 7, Cy: 3 });
    expect(words()).not.toMatch(/not put in/);
  });

  it("she types one of them herself while it listens: what she typed stands and is said, and the others go in", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    button(/^Ben Zz, hole 1/);
    await tap(6);
    await say("four five three");
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: 6, Cy: 3 });
    expect(words()).toContain("Ben is now 6 on hole 1. The 5 you said was not put in. If 5 is right, put it in by hand.");
  });

  it("CONTROL a tap on another hole while it listens changes nothing: the scores go on the hole they were said for", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    button(/^Hole 2/);
    await wait(500);
    button(/^Ben Zz, hole 2/);
    await tap(6);
    await say("four five three");
    expect(group.cards).toEqual({ Ann: [4, n, n], Ben: [5, 6, n], Cy: [3, n, n] });
  });

  it("Ben's card is certified while she speaks: nothing is written on it, it is said, and the others go in", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    phone.show(<Group start={nobody()} players={GROUP.map((p) => (p.id === "Ben" ? { ...p, signed: true } : p))} />);
    await say("four five three");
    expect(group.wrote.filter(([id]) => id === "Ben"), "written on a signed card").toEqual([]);
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: n, Cy: 3 });
    expect(words()).toContain("Ben’s card was certified while you spoke. The 5 you said was not put in.");
  });

  it("Ben's card was certified before she pressed it: the others go in, and she is told his did not", async () => {
    await drawGroup(nobody(), GROUP.map((p) => (p.id === "Ben" ? { ...p, signed: true } : p)));
    listen(SPEAK);
    await say("four five three");
    expect(group.wrote.filter(([id]) => id === "Ben"), "written on a signed card").toEqual([]);
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: n, Cy: 3 });
    expect(words(), "is, and not was while she spoke").toContain("Ben’s card is certified. The 5 you said was not put in.");
  });

  it("the line stays over the microphone and over the next hole, and goes when Ben's score is given", async () => {
    const line = "Ben is now 4 on hole 1. The 5 you said was not put in.";
    await drawGroup(nobody());
    listen(SPEAK);
    group.arrives("Ben", 1, 4);
    await say("four five three");
    expect(words(), "CONTROL: it was said").toContain(line);
    listen(SPEAK);
    expect(words(), "after the microphone").toContain(line);
    button(/^Hole 2/);
    await wait(500);
    await tap(5);
    expect(words(), "after a score on the 2nd").toContain(line);
    button(/^Hole 1/);
    await wait(500);
    button(/^Ben Zz, hole 1/);
    await tap(5);
    expect(words(), "answered").not.toContain(line);
  });

  it("and it goes by itself when Ben's score comes to be the one she said", async () => {
    const line = "The 5 you said was not put in.";
    await drawGroup(nobody());
    listen(SPEAK);
    group.arrives("Ben", 1, 4);
    await say("four five three");
    expect(words(), "CONTROL: it was said").toContain(line);
    group.arrives("Ben", 1, 5);
    await wait(100);
    expect(words()).not.toContain(line);
  });
});

describe("one hole, said for a group: what is no score, whose name it is, and a hole named", () => {
  it.each<[string, Card, string]>([
    ["Tom three", [n, n, n], "Tom"],
    ["Ben one over", [n, n, n], "one over"],
    ["four to three", [4, n, n], "to"],
  ])("\"%s\": nothing from there on goes in, and she is told to put it in by hand, never to say it again", async (sentence, [ann, ben, cy], at) => {
    await drawGroup(nobody());
    listen(SPEAK);
    await say(sentence);
    expect(onTheFirst()).toEqual({ Ann: ann, Ben: ben, Cy: cy });
    expect(words()).toContain(`Stopped at “${at}”. Nothing from there on was put in. Put those scores in by hand.`);
    // Said in order, the next sentence begins with the first player again.
    expect(words()).not.toMatch(/say it again|say the rest/i);
  });

  it("\"four five three picked up\", with everybody scored: the scores stay, and she is told a pick-up is not on the card", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    await say("four five three picked up");
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: 5, Cy: 3 });
    expect(words()).toContain("Stopped at “picked up”. If somebody picked up, put that in by hand.");
    expect(words(), "they did go in").not.toContain("Nothing from there on");
  });

  it("\"Sam five\" with two of that name: it goes to neither, and it is said", async () => {
    await drawGroup(nobody(), [{ id: "Ann", name: "Sam Zz" }, { id: "Ben", name: "Sam Yy" }, { id: "Cy", name: "Cy Zz" }]);
    listen(SPEAK);
    await say("Sam five");
    expect(onTheFirst()).toEqual({ Ann: n, Ben: n, Cy: n });
    expect(words()).toContain("Stopped at “Sam”: two players here have that name. Put those scores in by hand.");
  });

  it("\"four five three on the 8th\", with the 1st open: nothing goes in, and it is said", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    await say("four five three on the 8th");
    expect(group.wrote).toEqual([]);
    expect(words()).toContain("You named a hole, so nothing you said was put in. This microphone is for hole 1 only: say only the scores.");
  });

  it("CONTROL \"four five three on the 1st\": it is the hole that is open", async () => {
    await drawGroup(nobody());
    listen(SPEAK);
    await say("four five three on the 1st");
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: 5, Cy: 3 });
    expect(words()).not.toMatch(/You named a hole|Stopped at/);
  });

  it("two of them are cleared while she speaks: both stay cleared, and the line says so", async () => {
    await drawGroup({ Ann: [n, n, n], Ben: [7, n, n], Cy: [4, n, n] });
    await toTheFirst();
    listen(SPEAK);
    group.arrives("Ben", 1, n);
    group.arrives("Cy", 1, n);
    await say("four five three");
    expect(onTheFirst()).toEqual({ Ann: 4, Ben: n, Cy: n });
    expect(words()).toContain("On hole 1, these were not put in: Ben 5 (now cleared), Cy 3 (now cleared). If yours are right, put them in by hand.");
  });
});

/* ── A player's own card ────────────────────────────────────────────────────────────────────────────────────────────── */

const drawOwn = async (card: Card, more: Partial<ComponentProps<typeof PlayerCard>> = {}) => {
  phone.show(
    <PlayerCard
      stageId="s1" playerId="ann" playerName="Ann Zz" roundLabel="Round 1" holes={4} pars={[4, 4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3, 4]}
      shotsPerHole={[0, 0, 0, 0]} status="entered" initialStrokes={card.map(holedIn)} initialRevision={cardRevision(card)} {...more}
    />,
  );
  await wait(100);
};
const view = async (name: string) => {
  phone.fire(phone.find(name, (x) => x.nodeName === "INPUT" && x.parentNode?.textContent.trim() === name), "onChange");
  await wait(100);
};
/** Everything on the card, as its full card draws it. */
const card = async () => {
  await view("Full card");
  return club.drawn;
};
/** Hole 1 is tapped, and its save has left and waits for its answer. */
const oneOnItsWay = async (rest: Card = [n, n, n]) => {
  await tap(5);
  await wait(1_000);
  expect(asked().map((a) => a.card), "CONTROL: one save is on its way").toEqual([[5, ...rest]]);
};
const answered = async (stored: Card, more?: { pickUps?: Marks; status?: string }) => {
  await act(async () => asked()[0].answer(stored, more));
  await wait(100);
};
const sentSince = () => asked().slice(1).map((a) => a.card);
const SCREEN_CHANGED = "The screen changed, so the microphone stopped. Nothing you said was put in.";
const times = (line: string) => words().split(line).length - 1;

describe("one hole, said on a player's own card", () => {
  it("another phone's 4 comes in on the 2nd while she says five for it: the 4 stays, nothing is sent, and it is said", async () => {
    await drawOwn([n, n, n, n]);
    await oneOnItsWay();
    listen("Say your score for hole 2");
    await answered([5, 4, n, n]);
    await say("five");
    const said = words();
    await wait(3_000);
    expect(sentSince(), "a save over the 4").toEqual([]);
    expect(await card()).toEqual([5, 4, n, n]);
    expect(said).toContain("Hole 2 is now 4. The 5 you said was not put in. If 5 is right, put it in by hand.");
  });

  it("CONTROL nothing comes in: the five goes on the 2nd, and is sent", async () => {
    await drawOwn([n, n, n, n]);
    await oneOnItsWay();
    listen("Say your score for hole 2");
    await answered([5, n, n, n]);
    await say("five");
    expect(words()).not.toMatch(/not put in/);
    await wait(3_000);
    expect(sentSince()).toEqual([[5, 5, n, n]]);
    expect(await card()).toEqual([5, 5, n, n]);
  });

  it("she opens the full card while it listens, and the 4 comes in after that: the pad is gone, and the 4 still stays", async () => {
    await drawOwn([n, n, n, n]);
    await oneOnItsWay();
    listen("Say your score for hole 2");
    await view("Full card");
    await answered([5, 4, n, n]);
    expect(club.drawn, "CONTROL: the 4 is on her screen").toEqual([5, 4, n, n]);
    await say("five");
    expect(words(), "the microphone she left is said to have stopped").toContain(SCREEN_CHANGED);
    expect(words(), "and so is what the club changed").toContain("Hole 2 is now 4.");
    await wait(3_000);
    expect(club.drawn).toEqual([5, 4, n, n]);
    expect(sentSince(), "a save over the 4").toEqual([]);
  });
});

describe("one hole, said on a player's own card, and she goes on to the next hole while it listens", () => {
  it("the 5 goes on the hole it was said for, and the line names that hole and sends her back to it", async () => {
    await drawOwn([5, n, n, n]);
    listen("Say your score for hole 2");
    button(/^Hole 3/);
    await wait(500);
    await say("five");
    expect(words()).toMatch(/Heard “five” for hole 2 — Ann( Zz)? 5\. To change it, go back to hole 2\./);
    expect(words(), "a score tapped now is the 3rd's").not.toMatch(/tap the right score/);
    expect(await card()).toEqual([5, 5, n, n]);
  });

  it("what was no score is said of the hole it was said for", async () => {
    await drawOwn([5, n, n, n]);
    listen("Say your score for hole 2");
    button(/^Hole 3/);
    await wait(500);
    await say("one over");
    expect(words()).toContain("Heard “one over” for hole 2. Stopped at “one over”. Put hole 2 in by hand.");
  });

  it("CONTROL she stays on it: she is told to tap the right score, and no hole is named", async () => {
    await drawOwn([5, n, n, n]);
    listen("Say your score for hole 2");
    await say("five");
    expect(words()).toMatch(/Heard “five” — Ann( Zz)? 5\. Check it, and tap the right score to fix it\./);
    expect(words()).not.toMatch(/go back to hole/);
  });
});

const NAMED_THE_2ND = "You named a hole, so nothing you said was put in. This microphone is for hole 2 only: say only the scores.";

describe("one hole, said on a player's own card: what is no score of it", () => {
  it.each([
    ["hole seven five", NAMED_THE_2ND],
    ["one over", "Stopped at “one over”. Put hole 2 in by hand."],
    ["two putts", "Stopped at “two putts”. Put hole 2 in by hand."],
    ["picked up", "Stopped at “picked up”. Put hole 2 in by hand."],
    // It is how a golfer says it, and picked up and holed in 7 are two answers.
    ["seven picked up", "Stopped at “picked up”. Put hole 2 in by hand."],
    ["picked up seven", "Stopped at “picked up”. Put hole 2 in by hand."],
  ])("\"%s\": nothing goes in, nothing is sent, and it is said", async (sentence, line) => {
    await drawOwn([5, n, n, n]);
    listen("Say your score for hole 2");
    await say(sentence);
    const said = words();
    await wait(3_000);
    expect(await card()).toEqual([5, n, n, n]);
    expect(asked().map((a) => a.card)).toEqual([]);
    expect(said).toContain(line);
  });

  it.each([
    ["five on the 2nd", 1],
    ["five on the 11th", 10],
    ["I had a five", 1],
  ])("CONTROL \"%s\" on a card from hole %i: the 5 goes in", async (sentence, firstHole) => {
    await drawOwn([5, n, n, n], { firstHole });
    listen(/^Say your score for hole/);
    await say(sentence);
    expect(await card()).toEqual([5, 5, n, n]);
  });
});

it("CONTROL \"seven\" by itself is a 7, and nothing more is said", async () => {
  await drawOwn([5, n, n, n]);
  listen("Say your score for hole 2");
  await say("seven");
  expect(words()).not.toMatch(/Stopped at/);
  expect(await card()).toEqual([5, 7, n, n]);
});

describe("said in the group's view, and she looks at another view", () => {
  const withBen = (ben: Card, id = "ben") => ({ partners: [{ id, name: id === "ben" ? "Ben Zz" : "Cy Zz", strokes: ben.map(holedIn), revision: cardRevision(ben) }] });
  const BENS = "Ben is now 6 on hole 1. The 5 you said was not put in.";
  const HERS_IN_THE_GROUP = "Ann is now 6 on hole 1. The 4 you said was not put in.";
  const HERS = "Hole 1 is now 6. The 4 you said was not put in. If 4 is right, put it in by hand.";
  const inTheGroup = async () => {
    await drawOwn([n, n, n, n], withBen([n, n, n, n]));
    await view("Group (2)");
    listen("Say the scores for hole 1");
  };

  it("Ben's hole, that kept what she typed: the line is still there when she comes back from Me, and goes when she puts his score in", async () => {
    await inTheGroup();
    button(/^Ben Zz, hole 1/);
    await tap(6);
    await say("four five");
    expect(times(BENS), "CONTROL: it was said, once").toBe(1);
    await view("Me");
    expect(times(BENS), "it is the group's to read").toBe(0);
    // The page has read his card again since, as it does after a save.
    await drawOwn([4, n, n, n], withBen([6, n, n, n]));
    await view("Group (2)");
    expect(times(BENS), "she thinks the 5 went in").toBe(1);
    button(/^Hole 1/);
    await wait(500);
    button(/^Ben Zz, hole 1/);
    await tap(5);
    expect(times(BENS), "answered").toBe(0);
  });

  it.each(["Me", "Full card"])("her own hole: said once in the group's view, and once on \"%s\", before she certifies it", async (to) => {
    await inTheGroup();
    button(/^Ann Zz, hole 1/);
    await tap(6);
    await say("four five");
    expect(times(HERS_IN_THE_GROUP), "CONTROL: it was said").toBe(1);
    expect(times("The 4 you said was not put in."), "once").toBe(1);
    await view(to);
    expect(times(HERS)).toBe(1);
  });

  it.each(["Me", "Full card"])("while it listens, she goes to \"%s\": it stops, nothing goes in, and it is said there, once", async (to) => {
    await inTheGroup();
    await view(to);
    expect(heard.stops, "the browser goes on listening").toBeGreaterThan(0);
    expect(times(SCREEN_CHANGED)).toBe(1);
    await say("four five");
    await wait(3_000);
    expect(asked().map((a) => a.card)).toEqual([]);
    expect(await card()).toEqual([n, n, n, n]);
  });

  it("the group is made up again while it listens: said once, for the pad is still there", async () => {
    await inTheGroup();
    await drawOwn([n, n, n, n], withBen([n, n, n, n], "cy"));
    expect(times(SCREEN_CHANGED)).toBe(1);
  });
});

describe("the whole of a player's own card, said while it is picked up on, certified or approved", () => {
  const speaks = async (held: Card) => {
    await drawOwn(held, { pointsTable: "standard" });
    await oneOnItsWay(held.slice(1));
    await view("Full card");
    listen(/Say the card/);
  };

  it("a pick-up on the 2nd comes in, with 7 recorded, and she says seven: it stands, nothing is sent, and it is said", async () => {
    await speaks([n, n, n, n]);
    await answered([5, 7, n, n], { pickUps: [false, true, null, null] });
    await say("seven");
    const said = words();
    await wait(3_000);
    expect(club.drawn).toEqual([5, 7, n, n]);
    expect(sentSince()).toEqual([]);
    expect(said).toContain("Hole 2 is now picked up. The 7 you said was not put in.");
  });

  it("a 7 comes in with nothing said of how it was made, and she says seven: it is the 7 she said, and nothing is said", async () => {
    await speaks([n, n, n, n]);
    await answered([5, 7, n, n], { pickUps: [false, null, null, null] });
    await say("seven");
    const said = words();
    await wait(3_000);
    expect(club.drawn, "one 7, on the 2nd").toEqual([5, 7, n, n]);
    expect(sentSince()).toEqual([]);
    expect(said).not.toMatch(/you said was not put in/);
  });

  const FINAL = [
    ["certified", "This card was certified while you spoke. Nothing you said was put in. To change a score, press Change my card."],
    ["approved", "This card was approved while you spoke. Nothing you said was put in."],
  ] as const;
  it.each(FINAL)("%s, and her phone hears of it while she speaks: nothing goes in on any hole, nothing is sent, and it is said", async (status, sentence) => {
    await speaks([n, 4, n, n]);
    await answered([5, 4, n, n], { status });
    await say("five six");
    const said = words();
    await wait(3_000);
    expect(club.drawn).toEqual([5, 4, n, n]);
    expect(sentSince()).toEqual([]);
    expect(said).toContain(sentence);
  });

  it("she presses Certify herself while it listens: what she certified is what is on the card", async () => {
    await drawOwn([5, 4, 4, 3]);
    await view("Full card");
    listen(/Say the card/);
    button(/Certify my card/);
    await wait(100);
    // Certify sends the card before it is signed: what is on the screen, and nothing said.
    expect(asked().map((a) => a.card), "CONTROL: the card goes first").toEqual([[5, 4, 4, 3]]);
    expect(words()).toContain("You pressed Certify, so the microphone stopped. Nothing you said was put in.");
    await say("six seven");
    await answered([5, 4, 4, 3]);
    await wait(3_000);
    expect(club.certified, "CONTROL: it was signed").toBe(1);
    expect(club.drawn).toEqual([5, 4, 4, 3]);
    expect(sentSince(), "nothing is sent over a signature").toEqual([]);
    expect(words()).toContain("This card was certified while you spoke. Nothing you said was put in. To change a score, press Change my card.");
  });

  it("she presses Certify while the hole's own microphone listens: it stops too, and nothing said is put in", async () => {
    await drawOwn([5, 4, 4, 3]);
    listen(/^Say your score for hole/);
    button(/Certify my card/);
    await wait(100);
    expect(words()).toContain("You pressed Certify, so the microphone stopped. Nothing you said was put in.");
    await say("six");
    await answered([5, 4, 4, 3]);
    await wait(3_000);
    expect(club.certified, "CONTROL: it was signed").toBe(1);
    expect(asked().map((a) => a.card), "nothing is sent over a signature").toEqual([[5, 4, 4, 3]]);
  });

  it("she leaves My card while it listens: it stops, and nothing said is saved where nobody can read what was heard", async () => {
    await drawOwn([5, n, n, n]);
    await view("Full card");
    listen(/Say the card/);
    phone.show(<i />);
    expect(heard.stops, "the browser goes on listening").toBeGreaterThan(0);
    await say("six seven");
    await wait(3_000);
    expect(asked().map((a) => a.card)).toEqual([]);
  });

  it("CONTROL she stays, and what she said is saved", async () => {
    await drawOwn([5, n, n, n]);
    await view("Full card");
    listen(/Say the card/);
    await say("six seven");
    await wait(3_000);
    expect(asked().map((a) => a.card).at(-1)).toEqual([5, 6, 7, n]);
  });
});

/* ── A player's own card in a match ─────────────────────────────────────────────────────────────────────────────────── */

type Match = ComponentProps<typeof MatchStrokeKeeper>;
type MatchSave = { cells: CardCell[]; seen: unknown; answer: (stored: CardCell[]) => void };
const match = { sent: [] as MatchSave[] };
const save: Match["save"] = (_id, cells, _read, seen) =>
  new Promise((resolve) => {
    match.sent.push({
      cells: [...cells],
      seen,
      answer: (stored) => resolve({ ok: true, card: stored.map((v) => (typeof v === "number" ? v : null)), cells: stored }),
    });
  });
/** `other`: who Ann plays, by the draw this page was made from. */
const drawMatch = async (strokes: CardCell[], other = "ben") => {
  const name = other === "ben" ? "Ben Zz" : "Cy Zz";
  phone.show(
    <MatchStrokeKeeper
      sides={{ ids: ["ann", other], names: ["Ann Zz", name] }} drawnAgain={other !== "ben"} kept={null}
      match={{ id: "m1", aId: "a", bId: "b", aName: "Ann Zz", bName: name, aPlayers: [], bPlayers: [], aTeam: "Oaks", bTeam: "Pines", holes: [n, n, n, n] } as unknown as Match["match"]}
      card={{ strokes, pickUps: false, shots: [], sideBall: false }}
      holes={4} pars={[4, 4, 4, 4]} yards={[]} strokeIndex={[1, 2, 3, 4]} firstHole={1} stageId="s1" holderId="ann" holderName="Ann Zz" save={save}
    />,
  );
  await wait(100);
};
const lastSent = () => match.sent.at(-1)?.cells;
const CHANGED = "This match was changed while you spoke. Nothing you said was put in.";

describe("one hole, said on a player's own card in a match", () => {
  beforeEach(() => {
    match.sent = [];
  });

  it("she taps the 3rd while the microphone listens for the 2nd: both are on the card, and both are sent", async () => {
    await drawMatch([5, n, n, n]);
    listen("Say your score for hole 2");
    button(/^Hole 3/);
    await tap(4);
    await say("five");
    expect(words(), "on her screen").toContain("3/4 holes");
    await wait(3_000);
    expect(lastSent()).toEqual([5, 5, 4, n]);
  });

  it("she puts the 1st right while it listens: the 1st stays right", async () => {
    await drawMatch([5, n, n, n]);
    listen("Say your score for hole 2");
    button(/^Hole 1/);
    await tap(3);
    await say("five");
    await wait(3_000);
    expect(lastSent(), "her 3, and not the 5 it was").toEqual([3, 5, n, n]);
  });

  it("another phone's 4 on the 3rd comes in while she speaks for the 2nd: it is still on her card after", async () => {
    await drawMatch([n, n, n, n]);
    await tap(5);
    await wait(1_000);
    expect(match.sent.map((s) => s.cells), "CONTROL: one save is on its way").toEqual([[5, n, n, n]]);
    listen("Say your score for hole 2");
    await act(async () => match.sent[0].answer([5, n, 4, n]));
    await wait(100);
    expect(words(), "CONTROL: the 4 came in").toContain("2/4 holes");
    await say("five");
    expect(words()).toContain("3/4 holes");
    await wait(3_000);
    expect(lastSent()).toEqual([5, 5, 4, n]);
  });

  /** On a slow phone a tap can be heard between the words and the screen's next draw. Both `act`s inside the outer one draw nothing until it ends. */
  it("her words for the 2nd are taken, and she taps the 3rd before the screen is drawn again: both are on the card, and both are sent", async () => {
    await drawMatch([5, n, n, n]);
    listen("Say your score for hole 2");
    button(/^Hole 3/);
    await wait(500);
    const atTheTap = { screen: "", kept: "" };
    act(() => {
      heard.say!("five");
      atTheTap.screen = words();
      atTheTap.kept = phone.kept.get(pendingKey("s1", "ann:m1")) ?? "{}";
      pressKey(4);
    });
    expect((JSON.parse(atTheTap.kept) as { strokes?: CardCell[] }).strokes, "CONTROL: her 5 was taken before the tap").toEqual([5, 5, n, n]);
    expect(atTheTap.screen, "CONTROL: and was not on the screen yet").toContain("1/4 holes");
    await wait(100);
    expect(words(), "on her screen").toContain("3/4 holes");
    await wait(3_000);
    expect(lastSent(), "her 5 for the 2nd is not lost").toEqual([5, 5, 4, n]);
  });

  it("another phone's 4 comes in on the very hole: it stays, nothing is sent over it, and it is said", async () => {
    await drawMatch([n, n, n, n]);
    await tap(5);
    await wait(1_000);
    listen("Say your score for hole 2");
    await act(async () => match.sent[0].answer([5, 4, n, n]));
    await wait(100);
    await say("five");
    const said = words();
    await wait(3_000);
    expect(match.sent.map((s) => s.cells)).toEqual([[5, n, n, n]]);
    expect(said).toContain("Hole 2 is now 4. The 5 you said was not put in. If 5 is right, put it in by hand.");
  });

  it("CONTROL nothing moves: the five goes on the 2nd, and is sent", async () => {
    await drawMatch([5, n, n, n]);
    listen("Say your score for hole 2");
    await say("five");
    expect(words()).toContain("2/4 holes");
    await wait(3_000);
    expect(lastSent()).toEqual([5, 5, n, n]);
  });

  it("\"hole seven five\" with the 2nd open: nothing goes in, nothing is sent, and it is said", async () => {
    await drawMatch([5, n, n, n]);
    listen("Say your score for hole 2");
    await say("hole seven five");
    expect(words(), "on her screen").toContain("1/4 holes");
    expect(words()).toContain(NAMED_THE_2ND);
    await wait(3_000);
    expect(match.sent.map((s) => s.cells)).toEqual([]);
  });

  it("the match is drawn again while she speaks: her score is for a match that is not there, so none is sent and none is on the new card", async () => {
    await drawMatch([5, n, n, n]);
    listen("Say your score for hole 2");
    await drawMatch([n, n, n, n], "cy");
    await say("five");
    await wait(3_000);
    expect(match.sent.map((s) => s.cells)).toEqual([]);
    expect(words()).toContain("0/4 holes");
  });

  it("and it is said on the card she is looking at", async () => {
    await drawMatch([5, n, n, n]);
    listen("Say your score for hole 2");
    await drawMatch([n, n, n, n], "cy");
    await say("five");
    expect(words()).toContain(CHANGED);
  });

  it("the card is held while the club hears of scores made for the match before: nothing said goes in, and the card does not claim it", async () => {
    await drawMatch([n, n, n, n]);
    await tap(5);
    await wait(1_000);
    await drawMatch([n, n, n, n], "cy");
    expect(words(), "CONTROL: the card is held").toContain("They are being sent to the club.");
    listen("Say your score for hole 1");
    await say("four");
    expect(words()).toContain("0/4 holes");
    expect(words()).toContain(CHANGED);
    expect(words()).not.toMatch(/— Ann( Zz)? 4/);
  });
});

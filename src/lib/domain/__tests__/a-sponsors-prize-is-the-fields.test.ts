import { describe, expect, it } from "vitest";
import { NO_NAMES, nameNotHereSaid, prizeOrder, type PrizeNames, type PrizeOrders } from "../prize-line";
import { WHOLE_FIELD_WORDS } from "../prize-names";

/**
 * WHICH NAMES SAY "SOME OF THE PLAYERS", AND WHICH ARE ONLY A NAME (the QA Director's ruling 2, as corrected 20 Dec 2026).
 *
 * A prize named for something the tournament does not have is one of two things. "Seniors — Winner" is for some of the players,
 * whom the app cannot pick out: the list puts nobody first. "Quillmere — Winner" is a sponsor's, and a sponsor's prize is the whole
 * field's: the list keeps the field's order, and the page says whose it is. Only the ruling's own words make it the first.
 *
 * Every name here is typed as a club would type it and every answer is written out by hand. A test named CONTROL is right already.
 * The three orders differ in who is first, so a list in the wrong one cannot pass: places Hollis, gross Merrin, names Abbot.
 */
const hollis = { id: "h", name: "zz Hollis" };
const abbot = { id: "a", name: "zz Abbot" };
const merrin = { id: "m", name: "zz Merrin" };
const NAMES: PrizeNames = { ...NO_NAMES, flights: ["Flight A", "Flight B"], rounds: ["Round 1"], whole: WHOLE_FIELD_WORDS, tournament: "zz medal" };
const ORDERS: PrizeOrders = {
  players: [{ ...hollis, place: 1 }, { ...abbot, place: 2 }, { ...merrin, place: 3 }],
  flights: [{ label: "Flight A", players: [{ ...abbot, place: 1 }] }, { label: "Flight B", players: [{ ...hollis, place: 1 }, { ...merrin, place: 2 }] }],
  byScore: {
    gross: [{ ...merrin, place: 1 }, { ...hollis, place: 2 }, { ...abbot, place: 3 }],
    net: [{ ...hollis, place: 1 }, { ...abbot, place: 2 }, { ...merrin, place: 3 }],
  },
  names: NAMES,
};

/** The winner list of a line as it is read down, and the note beside it. */
const read = (line: string) => ({
  list: prizeOrder(line, ORDERS).map((p) => (p.place ? `${p.place}. ${p.name}` : p.name)),
  note: nameNotHereSaid(line, NAMES, true),
});
const BY_PLACE = ["1. zz Hollis", "2. zz Abbot", "3. zz Merrin"];
const BY_GROSS = ["1. zz Merrin", "2. zz Hollis", "3. zz Abbot"];
const NOBODY_FIRST = ["zz Abbot", "zz Hollis", "zz Merrin"];
const someOfThem = (name: string) =>
  `“${name}” is not a flight, team or round in this tournament, so nobody is put first. Choose the winner from everyone. If the name is wrong, remove this prize on Prizes and add it again with the right name.`;
const theField = (name: string) => `“${name}” is not a flight, team or round in this tournament, so this prize is offered to the whole field.`;

/** These names, set apart with a dash and then straight before a prize's words: for some of the players, both times. */
const forSome = (names: readonly string[]) => {
  for (const name of names) {
    expect(read(`${name} — Winner`), `“${name} — Winner”`).toEqual({ list: NOBODY_FIRST, note: someOfThem(name) });
    expect(read(`${name} Best gross`), `“${name} Best gross”`).toEqual({ list: NOBODY_FIRST, note: someOfThem(name) });
  }
};
/** The same two lines, for the whole field: by its places, and by gross where the line says gross. */
const forTheField = (names: readonly string[]) => {
  for (const name of names) {
    expect(read(`${name} — Winner`), `“${name} — Winner”`).toEqual({ list: BY_PLACE, note: theField(name) });
    expect(read(`${name} Best gross`), `“${name} Best gross”`).toEqual({ list: BY_GROSS, note: theField(name) });
  }
};

describe("a name that says some of the players puts nobody first", () => {
  const WORDS: ReadonlyArray<readonly [word: string, ...forms: string[]]> = [
    ["Senior", "Seniors", "Senior's", "Seniors'"],
    ["Super senior", "Super seniors", "Super senior's", "Super seniors'"],
    ["Veteran", "Veterans", "Veteran's", "Veterans'"],
    ["Vet", "Vets", "Vet's", "Vets'"],
    ["Junior", "Juniors", "Junior's", "Juniors'"],
    ["Youth", "Youths", "Youth's", "Youths'"],
    ["Boy", "Boys", "Boy's", "Boys'"],
    ["Girl", "Girls", "Girl's", "Girls'"],
    ["Man", "Men", "Man's", "Men's"],
    ["Gent", "Gents", "Gent's", "Gents'"],
    ["Lady", "Ladies", "Lady's", "Ladies'"],
    ["Woman", "Women", "Woman's", "Women's"],
    ["Mixed"],
    ["Member", "Members", "Member's", "Members'"],
    ["Guest", "Guests", "Guest's", "Guests'"],
    ["Visitor", "Visitors", "Visitor's", "Visitors'"],
    ["Novice", "Novices", "Novice's", "Novices'"],
    ["Beginner", "Beginners", "Beginner's", "Beginners'"],
  ];

  it.each(WORDS.map((forms) => [forms[0], forms] as const))("CONTROL: “%s”, alone, for more than one and with an apostrophe", (_, forms) => forSome(forms));

  it.each(WORDS.map((forms) => [forms[0], forms] as const))("CONTROL: “%s” in capitals and in small letters", (_, forms) =>
    forSome(forms.flatMap((f) => [f.toUpperCase(), f.toLowerCase()])),
  );

  it("CONTROL: with the curly apostrophe a phone types", () =>
    forSome(["Men’s", "Ladies’", "Women’s", "Senior’s", "Seniors’", "Super seniors’", "Vets’", "Juniors’", "Gents’", "Members’", "Visitor’s", "Beginners’"]));

  it("CONTROL: under or over an age, however it is typed", () =>
    forSome(["Under 18s", "Under 18", "Under 18's", "Under-18s", "UNDER 16s", "under 12", "Over 50s", "Over 55", "Over-60s", "OVER 70s", "over 80"]));

  it.each([
    ["division", ["Blue division", "Division 2", "BLUE DIVISION", "Scratch Division"]],
    ["section", ["North section", "Section 3", "Artisan Section"]],
    ["category", ["Category 2", "Open category", "CATEGORY 4"]],
    ["class", ["Class 3", "Novelty class", "Scratch Class"]],
    ["group", ["Group 4", "Morning group", "Early Group"]],
  ])("CONTROL: any name that holds the word “%s”", (_, names) => forSome(names));

  it("CONTROL: two of these together", () => forSome(["Senior Men", "Super Senior Ladies", "Junior Girls", "Boys under 18", "Ladies over 50", "Ladies' Section", "Mixed Guests"]));

  // Asked for with the rows and not in the ruling's own list: the same words as a French, Portuguese or Spanish club writes them.
  it("CONTROL: the same words with their accents, as one letter or as a letter and a mark", () =>
    forSome(["Séniors", "SÉNIORS", "Vétérans", "Júniors", "Séniors".normalize("NFD"), "Vétérans".normalize("NFD")]));
});

describe("any other name is the whole field's: a sponsor, or a name the club has no flight for", () => {
  it("a sponsor: “Quillmere — Winner” opens on the field's winner and “Quillmere Best gross” on its best gross", () => forTheField(["Quillmere"]));

  it("a sponsor in capitals, of two words, with an apostrophe or an accent", () =>
    forTheField(["QUILLMERE", "quillmere", "Quillmere Golf", "Quillmere's", "Quillmere’s", "Quillmère", "Captain's", "CAPTAIN’S"]));

  it.each([
    ["man, men", ["Manning", "Manford", "Menlow", "Norman"]],
    ["lady, ladies", ["Ladybird", "Ladywell"]],
    ["youth", ["Youngs", "Youthful"]],
    ["mixed", ["Mixedwood", "Intermixed"]],
    ["member, guest, visitor", ["Memberly", "Guestling", "Visitorly", "Remember"]],
    ["vet, veteran", ["Vetch", "Velvet"]],
    ["boy, girl, gent", ["Boyd", "Girling", "Gentian", "Argent"]],
    ["senior, junior", ["Seniority", "Juniorsen"]],
    ["novice, beginner", ["Novicett", "Beginnings"]],
    ["the five words for a part of the field", ["Divisional", "Sectional", "Categorical", "Classic", "Classico", "Grouper"]],
  ])("a name that only has the letters of “%s” in it", (_, names) => forTheField(names));

  it("“under” and “over” with no age after them, and an age with neither", () => forTheField(["Overton", "Overbrook", "Undercliff", "Under Canopy", "Over Easy", "Overton 50", "Dover 50", "Quillmere 18"]));

  it("a name that goes on after the word with an accented letter: “Menés” is not men", () => forTheField(["Menés", "Manésca", "Vetènne", "Ladyéra", "Boyès"]));

  it("the name of a flight that is gone looks the same, which is why the page still says so", () => forTheField(["Masters", "Championship", "Eagles"]));

  it("there is no advice to remove the prize, whether or not the line could be removed", () => {
    for (const advise of [true, false]) expect(nameNotHereSaid("Quillmere Best gross", NAMES, advise)).toBe(theField("Quillmere"));
  });

  it("CONTROL: where the name is for some of the players the advice is there, and is left out where it must be", () => {
    expect(nameNotHereSaid("Seniors Best gross", NAMES, true)).toBe(someOfThem("Seniors"));
    expect(nameNotHereSaid("Seniors Best gross", NAMES, false)).toBe("“Seniors” is not a flight, team or round in this tournament, so nobody is put first. Choose the winner from everyone.");
  });

  it("CONTROL: a line with no name in it, or with the word prize, trophy or medal, says nothing and keeps the field's order", () => {
    for (const line of ["Winner", "Captain's Prize — Winner", "Quillmere Trophy — Winner", "Spring Medal — Winner"]) expect(read(line), line).toEqual({ list: BY_PLACE, note: null });
    expect(read("Best gross")).toEqual({ list: BY_GROSS, note: null });
  });

  it("CONTROL: a flight that is missing still puts nobody first", () => {
    const gone = (flight: string) =>
      `There is no ${flight} in this tournament, so nobody is put first. Choose the winner from everyone. If the name is wrong, remove this prize on Prizes and add it again with the right name.`;
    expect(read("Flight D — Winner")).toEqual({ list: NOBODY_FIRST, note: gone("Flight D") });
    expect(read("Second flight — Winner")).toEqual({ list: NOBODY_FIRST, note: gone("Second flight") });
    expect(read("C — Winner")).toEqual({ list: NOBODY_FIRST, note: gone("Flight C") });
  });

  it("CONTROL: a flight really called Seniors, or by a sponsor's name, is that flight's own", () => {
    for (const called of ["Seniors", "Quillmere"]) {
      const names: PrizeNames = { ...NAMES, flights: [called, "Flight B"] };
      const orders: PrizeOrders = { ...ORDERS, names, flights: [{ label: called, players: [{ ...abbot, place: 1 }] }, ORDERS.flights[1]] };
      expect(prizeOrder(`${called} — Winner`, orders)[0], called).toEqual({ ...abbot, place: 1 });
      expect(nameNotHereSaid(`${called} — Winner`, names, true)).toBeNull();
    }
  });
});

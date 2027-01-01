import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * A BOX NEVER DECIDES BY ITSELF THAT NOTHING CHANGED (19 Dec 2026).
 *
 * Four screens left a box with "what is in it is what the screen was drawn with, so send nothing". The screen's figure is the club's only
 * while nothing has been sent since it was drawn: 12 over 10, stored, its answer lost, 10 put back, and the box said 10 while the round
 * was played on 12. `useTypedBoxes` (`domain/typed-box.ts`) is the one place that decides it. This reads every `onBlur` on every
 * screen, and the function it calls in its own file, and refuses any other comparison of two values there.
 */
const DIR = "src";
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" ? [] : walk(p);
    return p.endsWith(".tsx") ? [p.replace(/\\/g, "/")] : [];
  });

/** From the opening bracket at `from` to the one that closes it. */
const bracketed = (src: string, from: number): string => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if ("{(".includes(src[i])) depth++;
    else if ("})".includes(src[i]) && --depth === 0) return src.slice(from, i + 1);
  }
  return src.slice(from);
};

/** The body of a function declared in this file, or "" when it is not one of this file's. */
const declared = (src: string, name: string): string => {
  const at = src.search(new RegExp(`\\b(const ${name} = (async )?\\(|function ${name}\\()`));
  if (at < 0) return "";
  const args = bracketed(src, src.indexOf("(", at));
  const after = src.indexOf(args, at) + args.length;
  const open = src.indexOf("{", after);
  // `const f = (a) => g(a)` has no body in braces: its one line is the body.
  const line = src.slice(after, src.indexOf("\n", after));
  return open >= 0 && open < after + line.length ? bracketed(src, open) : line;
};

/** Each `onBlur={...}` with the functions of its own file that it calls or is. */
const handlers = (src: string): string[] =>
  [...src.matchAll(/onBlur=\{/g)].map((m) => {
    const own = bracketed(src, m.index! + "onBlur=".length);
    const names = new Set([...own.matchAll(/(?<![.\w])([a-z]\w*)(?=\(|\})/g)].map((n) => n[1]));
    return [own, ...[...names].map((n) => declared(src, n))].join("\n");
  });

const LITERAL = /(^|[^\w.])(\d+|null|undefined|true|false)$/;
/** Every comparison of two values: not with a word, a number or nothing written in the code. */
const comparisons = (text: string): string[] =>
  [...text.matchAll(/[!=]==/g)].flatMap((m) => {
    const before = text.slice(0, m.index!).trimEnd();
    const after = text.slice(m.index! + 3).trimStart();
    if (/["'`]$/.test(before) || LITERAL.test(before) || /^["'`\d]/.test(after) || /^(null|undefined|true|false)\b/.test(after)) return [];
    const left = /([\w.?]+(?:\([^()]*\))?)$/.exec(before)?.[1] ?? "(...)";
    const right = /^\(?([\w.?]+)/.exec(after)?.[1] ?? "(...)";
    return [`${left} ${m[0]} ${right}`];
  });

/** Judged one at a time, and why each is not the hole. A new one is answered by `useTypedBoxes`, not by a line here. */
const SHUT = "the box is shut while its save is on its way, the answer brings the new screen with it, and no signal takes the screen away, so the figure compared with is the club's";
const JUDGED: Record<string, Record<string, string>> = {
  "src/components/CasualRoundPanel.tsx": { "now === p.handicap": "chooses the words of a refusal: the box uses useTypedBoxes" },
  "src/components/TeamsClient.tsx": { "next === t.name": SHUT },
  "src/components/RegistrationClient.tsx": {
    "handicapRefused?.at === p.id": "which row's words are on the screen: nothing is decided about sending",
    "invite === savedInvite.current": "compared with what was last sent, not with the screen; no signal takes the screen away",
  },
};

const found = walk(DIR).flatMap((file) => {
  const src = readSource(file);
  return [...new Set(handlers(src).flatMap(comparisons))].map((what) => ({ file, what }));
});

describe("no box decides for itself that nothing changed", () => {
  it("CONTROL: the sweep reads the handler written in place, the function it calls, and the comparisons in either", () => {
    const old = `<input onBlur={(e) => { if (decimalPoint(e.target.value) === p.handicap) return; send(e); }} />`;
    expect(handlers(old).flatMap(comparisons)).toEqual(["decimalPoint(e.target.value) === p.handicap"]);
    const called = `const leave = (v: string) => {\n  if (v !== stored) save(v);\n};\n<input onBlur={(e) => leave(e.target.value)} /><input onBlur={leave} />`;
    expect(handlers(called).map(comparisons)).toEqual([["v !== stored"], ["v !== stored"]]);
    expect(comparisons(`if (read.kind === "blank" || n === 0 || null !== x || x === undefined) return;`), "a word of the code is not a stored value").toEqual([]);
    expect(walk(DIR).filter((f) => handlers(readSource(f)).length > 0).length, "the screens with a box that is left").toBeGreaterThan(10);
  });

  it("every comparison in one is judged: a new one uses useTypedBoxes", () => {
    const loose = found.filter(({ file, what }) => !JUDGED[file]?.[what]).map(({ file, what }) => `${file}: ${what}`);
    expect(loose, "the screen's figure is the club's only while nothing has been sent since it was drawn: hand the box to useTypedBoxes").toEqual([]);
  });

  it("the judged list holds only what is still there", () => {
    const listed = Object.entries(JUDGED).flatMap(([file, whats]) => Object.keys(whats).map((what) => `${file}: ${what}`));
    expect(listed.filter((l) => !found.some(({ file, what }) => l === `${file}: ${what}`))).toEqual([]);
  });

  it("the one shared number box compares too, and only the points form uses it", () => {
    // `figureOnLeave` compares with the figure the box had; the points form keeps that figure itself and says when it was not saved.
    expect(readSource("src/lib/figure-on-leave.ts")).toContain("value === saved");
    expect(walk(DIR).filter((f) => /<SelfSavingNumber\b/.test(readSource(f)))).toEqual(["src/components/ScoringClient.tsx"]);
  });
});

describe("a screen that uses the shared piece uses all of it", () => {
  const users = walk(DIR).filter((f) => /\buseTypedBoxes\(/.test(readSource(f)));

  it("CONTROL: the three screens that had the hole use it", () => {
    for (const name of ["BracketClient", "CasualRoundPanel", "PrizesClient"]) expect(users).toContain(`src/components/${name}.tsx`);
  });

  it("its saves wait in the screen's one queue, and its words are drawn", () => {
    for (const file of users) {
      const src = readSource(file);
      expect(src, `${file}: the queue`).toContain("const queue = useSaveQueue();");
      expect(bracketed(src, src.indexOf("useTypedBoxes(", src.indexOf("} from")) + "useTypedBoxes".length), `${file}: its boxes are not sent in that queue`).toMatch(/[,{]\s*queue\b/);
      expect(src, `${file}: a row that is not saved is said nowhere`).toMatch(/\.notSaved\(/);
    }
  });
});

/*
 * AND A FORM WITH A SAVE BUTTON (the same day). Seven forms asked "has anything changed?" of what they were drawn with, to shut the button
 * or to leave something out of what is sent, so the old answer put back after a save was never sent. `useStoredFacts` is the one place that
 * answers it. This reads what shuts a press (`disabled`), what is called dirty, changed or unsaved, and every function of a screen that
 * presses a server action. It does not see a comparison made in a file that is no screen (`playSettingsDirty`).
 */

/** From `from` to the `;`, the `,` or the bracket that ends the value. */
const valueAt = (src: string, from: number): string => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if ("{([".includes(src[i])) depth++;
    else if ("})]".includes(src[i])) {
      if (depth === 0) return src.slice(from, i);
      depth--;
    } else if (depth === 0 && ";,".includes(src[i])) return src.slice(from, i);
  }
  return src.slice(from);
};
const after = (m: RegExpMatchArray) => m.index! + m[0].length;
const asksIfChanged = (src: string): string[] => [
  ...[...src.matchAll(/\bconst \w*(?:[dD]irty|[cC]hanged|[uU]nsaved)\w*\s*=\s*/g)].map((m) => valueAt(src, after(m))),
  ...[...src.matchAll(/\b(?:dirty|changed|unsaved):\s*/g)].map((m) => valueAt(src, after(m))),
  ...[...src.matchAll(/\bdisabled=\{/g)].map((m) => bracketed(src, after(m) - 1)),
];

/** The actions a screen takes from the server, by the name it calls them. */
const actionsOf = (src: string): string[] =>
  [...src.matchAll(/import \{([^}]*)\} from "@\/app\/actions\/[^"]+"/g)]
    .flatMap((m) => m[1].split(",").map((one) => one.trim()))
    .filter((one) => one !== "" && !one.startsWith("type "))
    .map((one) => one.split(" as ").pop()!);
/** The bodies of a component's own functions that press one of them. */
const senders = (src: string): string[] => {
  const actions = actionsOf(src);
  return [...src.matchAll(/\n {2}(?:const \w+ = (?:async )?\(|(?:async )?function \w+\()/g)].flatMap((m) => {
    const args = bracketed(src, after(m) - 1);
    const rest = src.slice(after(m) - 1 + args.length);
    const open = rest.search(/[{\n]/);
    if (open < 0 || rest[open] !== "{") return [];
    const body = bracketed(rest, open);
    return actions.some((name) => new RegExp(`\\b${name}\\(`).test(body)) ? [body] : [];
  });
};
/** Which row, which player, which game: one id beside another decides nothing about sending. */
const ID = /(^|[.?])(id|key|\w*Id)$/;
const aboutOneRow = (what: string) => what.split(/ [!=]== /).every((side) => ID.test(side));
const inForms = (src: string): string[] => [...new Set([...asksIfChanged(src).flatMap(comparisons), ...senders(src).flatMap(comparisons).filter((what) => !aboutOneRow(what))])];

const WHICH = "which row, place or step it is: nothing is decided about sending";
const SAME_PRESS = "whether a newer press or search has gone since: nothing on the screen is compared";
const LAST_SENT = "score entry: compared with what this phone last sent, which is let go when a send fails, never with the screen";
/** The same fault, named on 19 Dec 2026 and not mended yet. A form leaves this list by using `useStoredFacts`; none is added. */
const STILL_OPEN = "compares with what the screen was drawn with: to be given useStoredFacts";
const FORMS_JUDGED: Record<string, Record<string, string>> = {
  "src/app/styleguide/LookKit.tsx": { "draft.name !== name": "a picture of the kit: it saves nothing", "draft.tees !== tees": "the same", "draft.board !== board": "the same" },
  "src/components/BracketClient.tsx": { "slot.playerId === me": WHICH },
  "src/components/BracketFlights.tsx": { "moverFlight === sendTo": WHICH, "at === f.players.length": WHICH },
  "src/components/BracketModePicker.tsx": { "next === mode": STILL_OPEN },
  "src/components/CoursePicker.tsx": { "mine !== seq.current": SAME_PRESS },
  "src/components/CourseSearch.tsx": { "mine !== seq.current": SAME_PRESS },
  "src/components/create/CreateEvent.tsx": { "JSON.stringify(edit) !== JSON.stringify": "nothing is stored before the event is made: whether closing the line loses a choice" },
  "src/components/event/EventEditors.tsx": { "JSON.stringify(edit) !== JSON.stringify": "whether closing the line loses a choice: Save sends all the same, and what it is compared with is useStoredFacts's" },
  "src/components/EventSetupClient.tsx": {
    "JSON.stringify(f) !== JSON.stringify": STILL_OPEN,
    "f.startOn !== savedDates.startOn": STILL_OPEN,
    "f.endOn !== savedDates.endOn": STILL_OPEN,
    "f.datesTentative !== savedDates.datesTentative": STILL_OPEN,
  },
  "src/components/FirstPlaceSettle.tsx": { "winnerOf(p) === COUNTBACK": "a word of the code", "winner === COUNTBACK": "a word of the code" },
  "src/components/GroupingControls.tsx": {
    "rule !== currentRule": "whether closing the line loses a choice: Generate flights sends the rule, the size and the number all the same, and nothing is left out of what is sent",
    "mode !== currentMode": "the same",
    "value !== stored": "the same",
  },
  "src/components/HoleByHoleCard.tsx": { "hole === holes": WHICH },
  "src/components/HoleResultCard.tsx": { "hole === count": WHICH },
  "src/components/launch/LaunchConfirm.tsx": { "unsaved === drawn?.stageId": "which round the sentence is about: nothing is decided about sending" },
  "src/components/MatchTiebreakControl.tsx": { "i === seq.length": WHICH },
  "src/components/NeedsStrokesBand.tsx": { "saving === key": WHICH, "confirming === key": WHICH },
  "src/components/OrganizationAccess.tsx": { "p.orgRole !== o.v": "the role held now is never shut; another is, where it may not be given" },
  "src/components/OrganizationClient.tsx": {
    "name !== props.name": STILL_OPEN,
    "shortName !== props.shortName": STILL_OPEN,
    "logoUrl !== props.logoUrl": STILL_OPEN,
    "city !== props.city": STILL_OPEN,
    "region !== props.region": STILL_OPEN,
    "country !== props.country": STILL_OPEN,
    "brandDisplay !== props.brandDisplay": STILL_OPEN,
  },

  "src/components/players/FieldList.tsx": { "held !== index.value": "whether Members still holds another figure than the one just saved: it draws the offer, and sends nothing" },
  "src/components/PlaceInGroup.tsx": { "(...) === NEW": "which choice of the list is picked: a group of their own, or one that stands" },
  "src/components/PlayClient.tsx": { "g.key === group": WHICH },
  "src/components/PlaySettings.tsx": { "teeId !== defaultTeeId": STILL_OPEN },
  "src/components/RegistrationClient.tsx": { "v === p.id": WHICH, "rowSaid.at === p.id": WHICH, "linkFor === p.id": WHICH },
  "src/components/ResetPasswordForm.tsx": { "password !== confirm": "the two boxes typed here, not a stored value" },
  "src/components/RoundApproval.tsx": { "asked === e.id": WHICH },
  "src/components/rounds/RoundsCard.tsx": {
    "JSON.stringify(cutDraft) !== JSON.stringify": "whether closing the line loses a choice: Save sends all the same, and what it is compared with is useStoredFacts's",
    "JSON.stringify(carryDraft) !== JSON.stringify": "the same",
    "left.length === unplayed.length": "how many rounds could not be changed",
  },
  "src/components/ScoringClient.tsx": { "i === order.length": WHICH },
  "src/components/SkinsPotClient.tsx": { "res.error === STAKE_IS_SETTLED": "which refusal came back, never whether anything changed" },
  "src/components/StrokePlayEntry.tsx": { "JSON.stringify(snapshot[id] ?? []) !== lastSent.current": LAST_SENT, "c.id === id": WHICH },
  "src/components/ThemePicker.tsx": {
    "draft.accentKey !== theme.accentKey": STILL_OPEN,
    "draft.accentHex !== theme.accentHex": STILL_OPEN,
    "draft.secondaryKey !== theme.secondaryKey": STILL_OPEN,
    "draft.secondaryHex !== theme.secondaryHex": STILL_OPEN,
    "draft.appearance !== theme.appearance": STILL_OPEN,
    "draft.accentKey === DEFAULT_CLUB_THEME.accentKey": "whether it is the app's own colours already",
    "draft.accentHex === DEFAULT_CLUB_THEME.accentHex": "the same",
    "draft.secondaryKey === DEFAULT_CLUB_THEME.secondaryKey": "the same",
    "draft.secondaryHex === DEFAULT_CLUB_THEME.secondaryHex": "the same",
    "draft.appearance === NEW_CLUB_APPEARANCE": "the same",
  },
};

describe("no form with a Save button decides for itself that nothing changed", () => {
  const forms = walk(DIR).flatMap((file) => inForms(readSource(file)).map((what) => ({ file, what })));
  const judged = (file: string, what: string) => FORMS_JUDGED[file]?.[what] ?? JUDGED[file]?.[what];

  it("CONTROL: it finds each of the ways the forms that had the hole asked it", () => {
    const button = `const changed = text.trim() !== saved.trim();\n<button disabled={pending || !newName.trim() || newName.trim() === groupKey} />`;
    expect(inForms(button)).toEqual(["text.trim() !== saved.trim", "newName.trim() === groupKey"]);
    const line = `return {\n    draft: edit ?? stored,\n    dirty: edit !== null && JSON.stringify(edit) !== JSON.stringify(stored),\n  };`;
    expect(inForms(line)).toEqual(["JSON.stringify(edit) !== JSON.stringify"]);
    const taken = `import { settle } from "@/app/actions/first-place";\nfunction Box() {\n  const save = () => {\n    if (winner === (p.playoff?.winner.id ?? "") || x.id === y.id) return;\n    void settle(winner);\n  };\n  const look = () => {\n    if (winner === stored) return;\n  };\n}`;
    expect(inForms(taken), "only the function that presses the action, and no id beside an id").toEqual(["winner === p.playoff?.winner.id"]);
  });

  it("every one is judged: a new one asks useStoredFacts", () => {
    expect(forms.length, "CONTROL: it reads the screens").toBeGreaterThan(30);
    const loose = forms.filter(({ file, what }) => !judged(file, what)).map(({ file, what }) => `${file}: ${what}`);
    expect(loose, "after a save, what the screen was drawn with is not what the club holds: ask useStoredFacts").toEqual([]);
  });

  it("the judged list holds only what is still there", () => {
    const listed = Object.entries(FORMS_JUDGED).flatMap(([file, whats]) => Object.keys(whats).map((what) => `${file}: ${what}`));
    expect(listed.filter((l) => !forms.some(({ file, what }) => l === `${file}: ${what}`))).toEqual([]);
  });

  it("a form that asks it sends through it too, and says what a lost answer leaves unknown", () => {
    const users = walk(DIR).filter((f) => /\buseStoredFacts(<[^(]*>)?\(/.test(readSource(f)));
    expect(users.length, "CONTROL: the forms that use it").toBeGreaterThanOrEqual(8);
    for (const name of ["FirstPlaceSettle", "EntryTermsCard", "SkinsPotClient", "event/EventDetails", "rounds/RoundsCard"]) expect(users).toContain(`src/components/${name}.tsx`);
    for (const file of users) {
      const src = readSource(file);
      expect(src, `${file}: what is sent is not told to it`).toContain("facts.send(");
      expect(src, `${file}: a lost answer is said in words of its own`).toContain("FORM_MAY_NOT_HAVE_SAVED");
    }
  });

  it("the question has one answer: only the two shared pieces ask the rule", () => {
    const askers = walk(DIR).concat("src/components/useStoredFacts.ts", "src/components/useTypedBoxes.ts").filter((f) => /\bboxLeft\(/.test(readSource(f)));
    expect(askers).toEqual(["src/components/useStoredFacts.ts", "src/components/useTypedBoxes.ts"]);
  });
});

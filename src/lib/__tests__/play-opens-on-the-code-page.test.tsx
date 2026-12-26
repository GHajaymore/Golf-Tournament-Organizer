import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PlayClient } from "@/components/PlayClient";
import { allIn, cardOpen, filesToOpen, untilItComes } from "@/lib/play-files";
import { drawn } from "./drawn";
import { readSource } from "./source";

/**
 * `/play` BRINGS DOWN THE CODE PAGE FIRST, THE CARD AFTER, AND THE MATCH KEEPERS ONLY FOR A MATCH
 * (weight slice S5, 11 Dec 2026) — AND NOBODY LOSES A CARD FOR IT.
 *
 * One plain `import` anywhere under `PlayClient` puts a card's script back in front of the code box
 * and nothing on the screen would say so, so the first half follows the imports. The second half is
 * the price of the split: a card on the screen must never need another trip.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }) }));

/** The modules a file imports for their VALUE: what a browser downloads with it. */
function valueImports(src: string): string[] {
  const named = [...src.matchAll(/^\s*(?:import|export)\s+(?!type\s)([^;"']*?)\s*from\s*["']([^"']+)["']/gm)]
    // `import { type A, type B }` is erased too.
    .filter((m) => !/^\{(?:\s*type\s[^,}]*,?)+\s*\}$/.test(m[1]))
    .map((m) => m[2]);
  return [...named, ...[...src.matchAll(/^\s*import\s*["']([^"']+)["']/gm)].map((m) => m[1])];
}

function fileOf(spec: string, from: string): string | null {
  const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? join(dirname(from), spec).split("\\").join("/") : null;
  if (!base) return null;
  return [".tsx", ".ts", "/index.ts", "/index.tsx"].map((x) => base + x).find((f) => existsSync(join(process.cwd(), f))) ?? null;
}

/** Everything that comes down with `entry`. A server action is a name in the browser, so its file is not followed. */
function comesDownWith(entry: string): string[] {
  const seen = new Set<string>();
  const next = [entry];
  while (next.length) {
    const f = next.pop()!;
    if (seen.has(f)) continue;
    const src = readSource(f);
    if (/^\s*["']use server["']/.test(src)) continue;
    seen.add(f);
    for (const s of valueImports(src)) {
      const to = fileOf(s, f);
      if (to) next.push(to);
    }
  }
  return [...seen];
}

const c = (name: string) => `src/components/${name}`;
const MATCH = [c("MatchKeeper.tsx"), c("MatchStrokeKeeper.tsx"), c("HoleResultCard.tsx")];
const GROUP = [c("GroupScoring.tsx"), c("PlayGroupKeeping.tsx"), c("PlayGroupPart.tsx")];
const PAD = [c("HoleByHoleCard.tsx"), c("HoleSync.tsx"), c("usePendingCard.ts"), "src/lib/domain/score-payload.ts", "src/lib/domain/pending-card.ts"];
const STEPS = [c("PlayCardStep.tsx"), c("PlayMatchStep.tsx")];

describe("what /play brings down, and when", () => {
  it("the code page brings down no card: not the pad, not a match keeper, not the group's card", () => {
    const down = comesDownWith(c("PlayClient.tsx"));
    expect(down, "CONTROL: the walk follows imports at all").toContain("src/lib/domain/code-shape.ts");
    expect(down).toContain(c("PlayShell.tsx"));
    expect(down.filter((f) => [...STEPS, ...MATCH, ...GROUP, ...PAD].includes(f))).toEqual([]);
    // Nor the domain's barrel and the scoring arithmetic, which came with them.
    expect(down.filter((f) => ["src/lib/domain/index.ts", "src/lib/domain/stroke.ts", "src/lib/formats.ts"].includes(f))).toEqual([]);
  });

  it("the page itself imports none of them beside PlayClient", () => {
    const page = valueImports(readSource("src/app/play/page.tsx"));
    expect(page).toContain("@/components/PlayClient");
    expect(page.filter((s) => /\/(PlayCardStep|PlayMatchStep|PlayGroupPart|PlayGroupKeeping|GroupScoring|Match\w*Keeper|HoleByHoleCard)$/.test(s))).toEqual([]);
  });

  it("a stroke card brings the whole pad and its queue with it, and no match keeper", () => {
    const down = comesDownWith(c("PlayCardStep.tsx"));
    for (const f of PAD) expect(down, `${f} is not in the card's own file: it would be a later request`).toContain(f);
    expect(down.filter((f) => [...MATCH, ...GROUP].includes(f))).toEqual([]);
  });

  it("a match, and a group's card, each bring every part they can change to in the middle of a round", () => {
    const match = comesDownWith(c("PlayMatchStep.tsx"));
    for (const f of [...MATCH, ...PAD, c("PlayGroupKeeping.tsx")]) expect(match).toContain(f);
    expect(comesDownWith(c("PlayGroupPart.tsx"))).toEqual(expect.arrayContaining([c("GroupScoring.tsx"), c("PlayGroupKeeping.tsx")]));
  });

  it("CONTROL: the matcher sees a plain import come back, over one line or several, and lets a type by", () => {
    expect(valueImports('import { PlayCardStep } from "./PlayCardStep";')).toEqual(["./PlayCardStep"]);
    expect(valueImports('import {\n  A,\n  type B,\n} from "./X";')).toEqual(["./X"]);
    expect(valueImports('import type { A } from "./X";\nimport { type B } from "./Y";\nimport { type C, type D } from "./Z";')).toEqual([]);
  });
});

describe("a card on the screen never needs another trip", () => {
  it("every file is drawn on the server and named inside dynamic(), so it is sent for with the page that shows it", () => {
    const lazies = [c("PlayClient.tsx"), ...STEPS, c("PlayGroupPart.tsx")].flatMap((f) =>
      [...readSource(f).matchAll(/\bdynamic\([\s\S]*?;\r?\n/g)].map((m) => ({ f, call: m[0] })),
    );
    expect(lazies.map((l) => `${l.f} ${/import\(\s*"\.\/(\w+)"\)/.exec(l.call)?.[1]}`)).toEqual([
      `${c("PlayClient.tsx")} PlayCardStep`,
      `${c("PlayClient.tsx")} PlayMatchStep`,
      // What this phone kept that the club did not take: waited for before the claim, as the card is (`filesToOpen`).
      `${c("PlayClient.tsx")} KeptCards`,
      // The group's one file, drawn wherever there is a group — never a part of it on its own.
      `${c("PlayCardStep.tsx")} PlayGroupPart`,
    ]);
    for (const { call } of lazies) {
      // Next finds what to preload by reading the import() written inside the call.
      expect(call).toMatch(/^dynamic\(\(\) =>\s*untilItComes\(\(\) => import\(/);
      expect(call).not.toMatch(/ssr|loading/);
    }
  });

  it("the steps fetch nothing for themselves on a tap", () => {
    for (const f of [...STEPS, c("PlayGroupPart.tsx"), c("HoleByHoleCard.tsx"), c("GroupScoring.tsx"), c("MatchKeeper.tsx"), c("MatchStrokeKeeper.tsx")]) {
      const bare = readSource(f).replace(/\bdynamic\([\s\S]*?;\r?\n/g, "");
      expect(bare, f).not.toMatch(/\bimport\(/);
    }
  });

  it("the card's file starts down when the code page wakes, and the name is claimed only once its files are in", () => {
    const src = readSource(c("PlayClient.tsx"));
    expect(src).toMatch(/useEffect\(\(\) => \{\s*void allIn\(\[FILES\.card\]\);\s*\}, \[\]\);/);
    const claim = src.slice(src.indexOf("const claimName ="), src.indexOf("type At ="));
    const waits = claim.indexOf("await allIn(");
    expect(waits, "the claim waits for nothing").toBeGreaterThan(0);
    expect(claim.indexOf("await claimPlayerSlot(")).toBeGreaterThan(waits);
    // Refused in place, before the claim: the way out is taken when the files did not come.
    expect(claim.slice(waits, claim.indexOf("await claimPlayerSlot("))).toMatch(/setError\("Couldn't start your session\."\);\s*return;/);
    // And it is the only claim the page sends.
    expect(src.match(/\bclaimPlayerSlot\(/g)).toHaveLength(1);
  });

  it("the files waited for are the ones the tap opens", () => {
    const match = { key: "match:zz-match-1" };
    const tee = { key: "tee:2" };
    expect(filesToOpen(match, false)).toEqual(["match", "kept"]);
    expect(filesToOpen(match, true), "a match's file holds the group's line itself").toEqual(["match", "kept"]);
    expect(filesToOpen(tee, false)).toEqual(["card", "kept"]);
    expect(filesToOpen(tee, true)).toEqual(["card", "group", "kept"]);
    // A bare name is a medal or a round robin, and the phone cannot tell which: it holds both.
    expect(filesToOpen(null, false)).toEqual(["card", "match", "kept"]);
    expect(filesToOpen(null, true)).toEqual(["card", "group", "match", "kept"]);
  });

  it("every file a claimed screen draws is one the claim can wait for", () => {
    const src = readSource(c("PlayClient.tsx"));
    const drawn = [...src.matchAll(/\bdynamic\([\s\S]*?;\r?\n/g)].map((m) => /import\(\s*"(\.\/\w+)"\)/.exec(m[0])?.[1]);
    expect(drawn).toHaveLength(3);
    const waited = src.slice(src.indexOf("const FILES:"), src.indexOf("};", src.indexOf("const FILES:")));
    for (const file of drawn) expect(waited, `${file} is drawn after the claim and never waited for before it`).toContain(`import("${file}")`);
  });

  it("the group's file has one name wherever it is asked for: two callers without it are two different files", () => {
    const calls = [c("PlayClient.tsx"), c("PlayCardStep.tsx")].flatMap((f) =>
      [...readFileSync(join(process.cwd(), f), "utf8").matchAll(/import\(([^)]*)"\.\/PlayGroupPart"\)/g)].map((m) => m[1].trim()),
    );
    expect(calls).toEqual(['/* webpackChunkName: "play-group" */', '/* webpackChunkName: "play-group" */']);
  });

  const lost = Object.assign(new Error("Loading chunk 1 failed."), { name: "ChunkLoadError", request: "/_next/static/chunks/1.js" });
  const dead = async () => {
    throw lost;
  };
  const wait = async () => {};

  it("the signal dead: the claim is told late after three tries a file, and a file that comes late is a yes", async () => {
    const waitSpy = vi.fn(async () => {});
    const deadSpy = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
    const here = vi.fn(async () => ({}));
    expect(await allIn([here, deadSpy], { wait: waitSpy, gone: async () => false })).toBe("late");
    expect(deadSpy).toHaveBeenCalledTimes(3);
    expect(here).toHaveBeenCalledTimes(1);
    let n = 0;
    const late = async () => {
      if (++n < 3) throw new Error("blip");
    };
    expect(await allIn([here, late], { wait: waitSpy })).toBe("in");
    expect(await allIn([], { wait: waitSpy })).toBe("in");
  });

  it("late is not gone: only a server that answers 404 makes an old page", async () => {
    expect(await allIn([dead], { wait, gone: async () => false })).toBe("late");
    expect(await allIn([dead, async () => 1], { wait, gone: async () => true })).toBe("gone");
  });

  it("a drawn card's file is asked for until it comes, and never turns the card into an error screen", async () => {
    const waits: number[] = [];
    const record = async (ms: number) => void waits.push(ms);
    let n = 0;
    const card = await untilItComes(
      async () => {
        if (++n <= 8) throw Object.assign(new Error("no signal"), { name: "ChunkLoadError" });
        return "the card";
      },
      { wait: record, gone: async () => false, onServer: false },
    );
    expect(card).toBe("the card");
    expect(waits).toEqual([1000, 2000, 3000, 4000, 5000, 5000, 5000, 5000]);
  });

  it("on the server a broken file is thrown, not waited on for ever", async () => {
    await expect(untilItComes(() => Promise.reject(new Error("broken build")), { wait, onServer: true })).rejects.toThrow("broken build");
  });

  it("a card whose file a deploy took opens the page again, once, and then says so", async () => {
    const reopen = vi.fn(() => true);
    void untilItComes(dead, { wait, gone: async () => true, reopen, onServer: false });
    await vi.waitFor(() => expect(reopen).toHaveBeenCalledTimes(1));
    await expect(untilItComes(dead, { wait, gone: async () => true, reopen: () => false, onServer: false })).rejects.toBe(lost);
  });

  it("a file that came and broke is thrown, never asked for again", async () => {
    const broken = vi.fn(async () => {
      throw new TypeError("broken");
    });
    await expect(untilItComes(broken, { wait, onServer: false })).rejects.toThrow("broken");
    expect(broken).toHaveBeenCalledTimes(1);
  });

  it("the page is never reloaded under a card that is being kept", async () => {
    cardOpen.now = true;
    try {
      let n = 0;
      const reopen = vi.fn(() => true);
      const late = async () => {
        if (++n < 6) throw lost;
        return "part";
      };
      expect(await untilItComes(late, { wait, gone: async () => true, reopen, onServer: false })).toBe("part");
      expect(reopen).not.toHaveBeenCalled();
    } finally {
      cardOpen.now = false;
    }
  });
});

describe("the split draws what was drawn before", () => {
  const card = {
    stage: "card" as const,
    stageId: "zz-stage",
    playerId: "zz-me",
    playerName: "Zz Juno Vale",
    roundLabel: "Round 1",
    eventName: "Zz Medal",
    holes: 18,
    pars: new Array(18).fill(4),
  };
  const group = (keeperId: string | null) => ({
    title: "Group 3",
    me: "zz-me",
    members: [{ id: "zz-me", name: "Zz Juno Vale" }, { id: "zz-mate", name: "Zz Orla Finch" }],
    keeperId,
    keeperName: keeperId === "zz-mate" ? "Zz Orla Finch" : "Zz Juno Vale",
    epoch: keeperId === "zz-me" ? 1 : null,
    cards: { "zz-me": [5], "zz-mate": [4] },
  });
  const partners = [{ id: "zz-mate", name: "Zz Orla Finch", strokes: [4], revision: "", shots: [] }];

  it("a player's own card: the pad, in the server's page, and nothing of a group", async () => {
    const html = await drawn(<PlayClient {...card} />);
    expect(html).toContain("Strokes on hole 1");
    expect(html).not.toContain("data-keeping");
  });

  it("the group's scorer: the line that says so, and a pad for both", async () => {
    const html = await drawn(<PlayClient {...card} group={group("zz-me")} partners={partners} />);
    expect(html).toContain('data-keeping="keeper"');
    expect(html).toContain("Zz Orla Finch");
    expect(html).toContain("Your group&#x27;s cards, hole by hole.");
    expect(html).not.toContain("The group’s card");
  });

  it("a phone that follows: the card to read, no pad, and its own card to confirm", async () => {
    const html = await drawn(
      <PlayClient {...card} group={group("zz-mate")} endCheck={{ kind: "card", drawnFor: { stageId: "s1", playerId: "p1" }, complete: true, status: "entered", disputable: false, revision: "r1" }} />,
    );
    expect(html).toContain('data-keeping="follower"');
    expect(html).toContain("The group’s card");
    expect(html).toContain("Confirm my card");
    expect(html).not.toContain("Strokes on hole 1");
  });

  it("the code page still draws its box with no file to wait for", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    expect(renderToStaticMarkup(<PlayClient stage="code" />)).toContain('id="play-round-code"');
  });
});

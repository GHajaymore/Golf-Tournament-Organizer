import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * GOLFCOURSEAPI IS ASKED ONLY WHEN SOMEBODY SEARCHES (Ajay, 7 Nov 2026: "Switch it off").
 *
 * The provider's terms forbid compiling its dataset, and a cron used to walk it
 * twice a day. Two promises, both pinned here:
 *
 *  1. NOTHING SCHEDULES THE WALK — no cron entry, no route, no importer left to
 *     call. (The control proves the sweep can see a cron at all.)
 *  2. A SEARCH THE STORED CATALOGUE CANNOT ANSWER FALLS BACK TO THE LIVE LOOKUP,
 *     for THAT search only, and the picked course alone is judged and stored.
 *
 * Every HTTP call is a stub: no test here reaches the real API, and no key is a
 * real key.
 */

/** Is this URL one for the GolfCourseAPI host? An exact host compare, not a prefix of the string. */
const isGcaHost = (u: string): boolean => {
  try {
    return new URL(u).host === "api.golfcourseapi.com";
  } catch {
    return false;
  }
};

const store = vi.hoisted(() => ({
  upserts: [] as Array<{ where: { id: string }; create: Record<string, unknown> }>,
  held: null as { pars: string } | null,
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    courseCatalog: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => store.held),
      upsert: vi.fn(async (a: { where: { id: string }; create: Record<string, unknown> }) => {
        store.upserts.push(a);
        return {};
      }),
    },
  },
}));

const { searchDirectory, searchDirectoryWithNotice, fetchDirectoryCourse } = await import("@/lib/services/course-directory");
const { gcaFetch, GCA_TIMEOUT_MS, GCA_UNAVAILABLE_NOTICE } = await import("@/lib/services/golfcourseapi-live");

const ROOT = process.cwd();
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

describe("nothing schedules the catalogue walk", () => {
  const crons = () =>
    (JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")) as { crons: Array<{ path: string }> }).crons.map((c) => c.path);

  it("exactly one cron walks the catalogue, once a day, and it is the OpenGolfAPI route", () => {
    expect(crons().filter((p) => /catalogue|course/i.test(p))).toEqual(["/api/cron/course-catalogue"]);
    expect(existsSync(join(ROOT, "src/app/api/cron/course-catalogue/route.ts"))).toBe(true);
  });

  it("control: the sweep can see a cron when there is one", () => {
    expect(crons()).toContain("/api/cron/expire-rounds");
  });

  it("the GolfCourseAPI walk is gone, with every importer and script that only it used", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(existsSync(join(ROOT, "src/lib/services/catalogue-gca.ts"))).toBe(false);
    expect(existsSync(join(ROOT, "scripts/import-golfcourseapi.ts"))).toBe(false);
    const offenders = walk(join(ROOT, "src"))
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes("__tests__"))
      .filter((f) => /importGcaSlice|GCA_TERMS|catalogue-gca/.test(readSource(f.slice(ROOT.length + 1))));
    expect(offenders).toEqual([]);
  });

  it("only a press reaches the extra lookup: the screens' typing paths never say so, their press handlers do", () => {
    const calls = (file: string) =>
      [...readSource(file).matchAll(/searchCourseDirectory\(([^)]*)\)/g)].map((m) => m[1].replace(/\s+/g, ""));
    for (const file of ["src/components/CoursePicker.tsx", "src/components/CourseSearch.tsx"]) {
      const withMore = calls(file).filter((a) => a.split(",").length >= 3);
      const without = calls(file).filter((a) => a.split(",").length < 3);
      expect(without.length, `${file} still searches while typing`).toBeGreaterThan(0);
      expect(withMore, `${file} has exactly one press that asks for more`).toEqual(["q,false,true"]);
    }
    // The press sits in a function that is not an effect/timeout.
    const picker = readSource("src/components/CoursePicker.tsx");
    const at = picker.indexOf("searchCourseDirectory(q, false, true)");
    expect(picker.slice(picker.lastIndexOf("const searchMore", at), at)).not.toMatch(/setTimeout|useEffect/);
    expect(picker).toMatch(/Search more courses/);
    expect(picker).toMatch(/\bnotice\b/);
  });

  it("nothing outside the live lookup names the GolfCourseAPI host (src, scripts, workflows)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "scripts")), ...walk(join(ROOT, ".github"))]
      .filter((f) => /\.(ts|tsx|mjs|js|cjs|yml|yaml|json)$/.test(f))
      .map((f) => f.slice(ROOT.length + 1).replace(/\\/g, "/"))
      .filter((f) => !f.includes("__tests__"));
    const naming = files.filter((f) => readFileSync(join(ROOT, f), "utf8").match(/api\.golfcourseapi\.com/) !== null);
    expect(naming).toEqual(["src/lib/services/golfcourseapi-live.ts"]);
    // Control: the same scan finds a host we know is named.
    expect(files.some((f) => readFileSync(join(ROOT, f), "utf8").includes("opengolfapi"))).toBe(true);
  });

  /** Every module a file reaches through `@/...` or relative imports (static, re-exports and dynamic). */
  const reach = (entry: string): Set<string> => {
    const seen = new Set<string>();
    const todo = [entry];
    while (todo.length) {
      const file = todo.pop() as string;
      if (seen.has(file)) continue;
      seen.add(file);
      const src = readSource(file);
      for (const m of src.matchAll(/(?:from|import\()\s*["'](@\/|\.{1,2}\/)([^"']+)["']/g)) {
        const base =
          m[1] === "@/"
            ? `src/${m[2]}`
            : posix.normalize(posix.join(posix.dirname(file), m[1] + m[2]));
        const hit = [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((p) => existsSync(join(ROOT, p)));
        if (hit) todo.push(hit);
      }
    }
    return seen;
  };

  it("the cron's code path never reaches golfcourseapi-live.ts", () => {
    const reached = reach("src/app/api/cron/course-catalogue/route.ts");
    expect(reached.has("src/lib/services/catalogue-import.ts")).toBe(true); // it sees the real path
    expect(reached.has("src/lib/services/golfcourseapi-live.ts")).toBe(false);
  });

  it("control: from an organizer's search it does reach it", () => {
    expect(reach("src/app/actions/courses.ts").has("src/lib/services/golfcourseapi-live.ts")).toBe(true);
  });
});

describe("search falls back to the live lookup", () => {
  const KEY_ENV = "GOLFCOURSE_API_KEY";
  const saved = process.env[KEY_ENV];
  const urls: string[] = [];
  let headers: Array<Record<string, string>> = [];
  let gcaAnswer: () => Response | Promise<Response> = () => Response.json({ courses: [] });

  beforeEach(() => {
    process.env[KEY_ENV] = "zz-placeholder-not-a-key";
    store.upserts.length = 0;
    store.held = null;
    urls.length = 0;
    headers = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
        urls.push(url);
        headers.push(init?.headers ?? {});
        // The open directory has nothing; GolfCourseAPI is the scripted one.
        return isGcaHost(url) ? gcaAnswer() : Response.json({ courses: [] });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    if (saved === undefined) delete process.env[KEY_ENV];
    else process.env[KEY_ENV] = saved;
  });

  const summary = { id: 7, club_name: "ZZ Fixture Club", course_name: "", location: { city: "Zzville", country: "England" } };

  it("asks GolfCourseAPI for THIS search when nothing stored or open matches, and ids the hit gca:", async () => {
    gcaAnswer = () => Response.json({ courses: [summary] });
    const hits = await searchDirectory("zz fixture", false, undefined, true);
    expect(hits).toMatchObject([{ id: "gca:7", name: "ZZ Fixture Club", city: "Zzville", country: "GB" }]);
    const gcaCalls = urls.filter((u) => isGcaHost(u));
    expect(gcaCalls).toEqual(["https://api.golfcourseapi.com/v1/search?search_query=zz%20fixture"]);
    expect(headers[urls.indexOf(gcaCalls[0])].Authorization).toMatch(/^Bearer /);
  });

  it("the typing path (live directory, no press) never reaches GolfCourseAPI; the press path does", async () => {
    gcaAnswer = () => Response.json({ courses: [summary] });
    const typing = await searchDirectory("zz fixture", false);
    expect(typing).toEqual([]);
    expect(urls.some((u) => isGcaHost(u))).toBe(false);
    // Control: the same search, pressed, does reach it.
    const pressed = await searchDirectory("zz fixture", false, undefined, true);
    expect(pressed).toHaveLength(1);
    expect(urls.some((u) => isGcaHost(u))).toBe(true);
  });

  it("does not ask at all while typing (catalogue only)", async () => {
    gcaAnswer = () => Response.json({ courses: [summary] });
    expect(await searchDirectory("zz fixture", true)).toEqual([]);
    expect(urls).toEqual([]);
  });

  it("with no key it is silent: no call, no notice", async () => {
    delete process.env[KEY_ENV];
    const r = await searchDirectoryWithNotice("zz fixture", false, undefined, true);
    expect(r.hits).toEqual([]);
    expect(r.notice).toBeUndefined();
    expect(urls.some((u) => isGcaHost(u))).toBe(false);
  });

  it("when the lookup is down it says so in plain words and does not throw", async () => {
    for (const down of [() => new Response("no", { status: 503 }), () => new Response("slow", { status: 429 })]) {
      gcaAnswer = down;
      const r = await searchDirectoryWithNotice("zz fixture", false, undefined, true);
      expect(r.hits).toEqual([]);
      expect(r.notice).toBe(GCA_UNAVAILABLE_NOTICE);
    }
    gcaAnswer = () => {
      throw new TypeError("network");
    };
    expect((await searchDirectoryWithNotice("zz fixture", false, undefined, true)).notice).toBe(GCA_UNAVAILABLE_NOTICE);
    // Nothing in the words blocks the other ways of adding a course.
    expect(GCA_UNAVAILABLE_NOTICE).toMatch(/typing it in or pasting/);
  });

  it("is bounded by a timeout", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: { signal?: AbortSignal }) => {
      signal = init?.signal;
      return Response.json({});
    }));
    await gcaFetch("zz-placeholder-not-a-key")("/v1/search?search_query=x");
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(GCA_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  it("fetches and stores only the picked course, through the card rule", async () => {
    const PARS = [4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
    const SI = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];
    const holes = (si: number[]) => PARS.map((par, i) => ({ par, handicap: si[i], yardage: 0 }));
    gcaAnswer = () =>
      Response.json({ course: { ...summary, tees: { male: [{ tee_name: "White", course_rating: 71.2, slope_rating: 128, holes: holes(SI) }] } } });
    const c = await fetchDirectoryCourse("gca:7", true);
    expect(c?.card).toMatchObject({ usable: true, strokeIndex: SI });
    expect(urls).toEqual(["https://api.golfcourseapi.com/v1/courses/7"]);
    expect(store.upserts).toHaveLength(1);
    expect(store.upserts[0].where.id).toBe("gca:7");
    expect(JSON.parse(store.upserts[0].create.strokeIndex as string)).toEqual(SI);

    // A repeated stroke index is refused by cardRefusal: stored as a reason, not a card.
    store.upserts.length = 0;
    gcaAnswer = () => Response.json({ course: { ...summary, tees: { male: [{ tee_name: "White", holes: holes(SI.map(() => 5)) }] } } });
    const bad = await fetchDirectoryCourse("gca:7", true);
    expect(bad?.card.usable).toBe(false);
    expect(store.upserts[0].create.pars).toBeUndefined();
    expect(store.upserts[0].create.cardProblem).not.toBe("");
  });

  /**
   * ROW 12: WHOSE PAR AND WHOSE STROKE INDEX. The course's one card is the men's sets' when it is
   * complete, otherwise any complete card, and the set it came from is recorded (the Golf Pro, 9 Dec
   * 2026). Before this, every gender's tees went to `gcaCard` as one list and the first complete
   * card won: a directory that listed the women's sets first stored the women's pars and index as
   * the course's, and every man was scored on them.
   *
   * Worked by hand, not by the code's route: the men's card below is par 72 (4+5+4+4+3+5+3+4+4 = 36
   * out, 4+4+3+4+5+4+4+3+5 = 36 in); the women's makes hole 3 a par 5 and hole 12 a par 4, so 74,
   * with its own index (each pair of the men's swapped: 1<->2, 3<->4, ...).
   */
  describe("an imported course's card: the men's sets first, and it says which set", () => {
    const MEN_PARS = [4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
    const MEN_SI = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];
    const WOMEN_PARS = [4, 5, 5, 4, 3, 5, 3, 4, 4, 4, 4, 4, 4, 5, 4, 4, 3, 5];
    const WOMEN_SI = MEN_SI.map((s) => (s % 2 ? s + 1 : s - 1));
    const holes = (pars: number[], si: Array<number | null>, yardage = 0) => pars.map((par, i) => ({ par, handicap: si[i], yardage }));
    const set = (tee_name: string, par_total: number, h: ReturnType<typeof holes>) => ({ tee_name, course_rating: 70.1, slope_rating: 125, par_total, holes: h });
    const pick = async (tees: Record<string, unknown[]>) => {
      store.upserts.length = 0;
      gcaAnswer = () => Response.json({ course: { ...summary, tees } });
      const c = await fetchDirectoryCourse("gca:7", true);
      expect(store.upserts).toHaveLength(1);
      const row = store.upserts[0].create;
      return {
        c,
        pars: JSON.parse(row.pars as string) as number[],
        si: JSON.parse(row.strokeIndex as string) as number[],
        yards: JSON.parse(row.yards as string) as number[],
        par: row.par,
        tees: JSON.parse(row.tees as string) as Array<{ name: string; gender: string; par: number; cardFrom?: true }>,
      };
    };
    const cardSet = (tees: Array<{ name: string; gender: string; cardFrom?: true }>) =>
      tees.filter((t) => t.cardFrom).map((t) => `${t.gender}:${t.name}`);

    it("(a) women's sets listed first with their own pars and index: the course's card is the men's, hole by hole", async () => {
      expect(WOMEN_PARS.reduce((a, b) => a + b, 0)).toBe(74);
      expect(new Set(WOMEN_SI).size).toBe(18);
      const r = await pick({
        female: [set("Red", 74, holes(WOMEN_PARS, WOMEN_SI))],
        male: [set("White", 72, holes(MEN_PARS, MEN_SI))],
      });
      for (let h = 0; h < 18; h++) {
        expect(r.pars[h], `hole ${h + 1} par`).toBe(MEN_PARS[h]);
        expect(r.si[h], `hole ${h + 1} index`).toBe(MEN_SI[h]);
      }
      expect(r.par).toBe(72);
      expect(r.c?.card).toMatchObject({ usable: true, pars: MEN_PARS, strokeIndex: MEN_SI });
      expect(cardSet(r.tees)).toEqual(["men:White"]);
    });

    it("the Golf Pro's caveat: the course's card never overrides a set's own par (a women's par-74 set stays 74)", async () => {
      const r = await pick({
        female: [set("Red", 74, holes(WOMEN_PARS, WOMEN_SI))],
        male: [set("White", 72, holes(MEN_PARS, MEN_SI))],
      });
      expect(r.par).toBe(72); // the course's card is the men's...
      expect(r.tees.find((t) => t.gender === "women")).toMatchObject({ name: "Red", par: 74 }); // ...and the women's set keeps its own par
      expect(r.tees.find((t) => t.gender === "men")).toMatchObject({ name: "White", par: 72 });
    });

    it("(b) control: one gender only, or identical cards, stores exactly what it did before (the first complete card, its yardage too)", async () => {
      // Women's sets only: the women's card, as before.
      const only = await pick({ female: [set("Red", 74, holes(WOMEN_PARS, WOMEN_SI))] });
      expect([only.pars, only.si, only.par]).toEqual([WOMEN_PARS, WOMEN_SI, 74]);
      expect(cardSet(only.tees)).toEqual(["women:Red"]);
      // Identical cards, women's first: the first box is kept, yardage and all, as before.
      const same = await pick({
        female: [set("Red", 72, holes(MEN_PARS, MEN_SI, 300))],
        male: [set("White", 72, holes(MEN_PARS, MEN_SI, 400))],
      });
      expect([same.pars, same.si, same.par]).toEqual([MEN_PARS, MEN_SI, 72]);
      expect(same.yards).toEqual(MEN_PARS.map(() => 300));
      expect(cardSet(same.tees)).toEqual(["women:Red"]);
      // Men's only, two boxes, the first incomplete: the second, as before.
      const men = await pick({ male: [set("Blue", 72, holes(MEN_PARS, MEN_SI.map(() => null))), set("White", 72, holes(MEN_PARS, MEN_SI))] });
      expect([men.pars, men.si]).toEqual([MEN_PARS, MEN_SI]);
      expect(cardSet(men.tees)).toEqual(["men:White"]);
    });

    it("(c) the men's card is incomplete: the next complete card is taken, and the course says which set", async () => {
      for (const tees of [
        { male: [set("White", 72, holes(MEN_PARS, MEN_SI.map(() => null)))], female: [set("Red", 74, holes(WOMEN_PARS, WOMEN_SI))] },
        { female: [set("Red", 74, holes(WOMEN_PARS, WOMEN_SI))], male: [set("White", 72, holes(MEN_PARS.slice(0, 17), MEN_SI.slice(0, 17)))] },
      ]) {
        const r = await pick(tees);
        expect([r.pars, r.si, r.par]).toEqual([WOMEN_PARS, WOMEN_SI, 74]);
        expect(cardSet(r.tees)).toEqual(["women:Red"]);
      }
    });
  });

  it("never calls the live lookup for a catalogue-only read of a stored id", async () => {
    expect(await fetchDirectoryCourse("gca:7", false)).toBeNull();
    expect(urls).toEqual([]);
  });
});

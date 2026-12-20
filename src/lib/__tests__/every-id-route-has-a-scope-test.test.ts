import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { readSource, stripComments } from "./source";

/**
 * EVERY API ROUTE THAT TAKES A CALLER-CHOSEN ID HAS A SCOPE TEST, OR A WRITTEN REASON IT NEEDS NONE.
 *
 * `every-route-says-who-may-call-it` proves a route has a gate. This proves the routes whose answer depends
 * on something the CALLER chooses (a dynamic segment, a query string, a request body, a cookie naming an
 * event or club, or a session whose event is picked by that cookie) are each held to one club by a test that
 * aims one club's caller at another club's id (`api-routes-club-scope.audit.test.ts`, #1413), or are exempt
 * for a reason written here (public by design, bearer- or signature-gated).
 *
 * It fails when a new id-taking route is not in the table, when an entry names a route that is gone (or no
 * longer takes an id), and when the audit test title an entry names cannot be found in the audit file.
 * Read through `readSource` so prose in a comment never counts as a read of an id.
 */

const AUDIT_FILE = "src/lib/__tests__/api-routes-club-scope.audit.test.ts";

type Entry = { audit: { file: string; title: string } } | { exempt: string };

const SCOPE_TABLE: Record<string, Entry> = {
  "src/app/api/console-play-status/route.ts": {
    audit: {
      file: AUDIT_FILE,
      title: "club A's staff, with the active-event cookie aimed at club B's tournament, still get A's answer and none of B's",
    },
  },
  "src/app/api/keep-signed-in/route.ts": {
    exempt:
      "takes no id and answers 204 with no body whoever asks; the person is the caller's own signed cookie, the event it resolves is not read, and nothing a club owns is read out or written (a-player-stays-signed-in.audit.test.ts)",
  },
  "src/app/api/logo/[org]/route.ts": {
    audit: { file: AUDIT_FILE, title: "CONTROL: club B's uploaded logo is served as an image to anyone, including club A's staff" },
  },
  "src/app/api/press-check/route.ts": {
    audit: { file: AUDIT_FILE, title: "club B's event and an id that never existed get club A's staff the same answer" },
  },
  "src/app/api/sms/inbound/route.ts": {
    exempt: "Twilio-signature gated; the phone in the body is the caller's own, and STOP applies to every club by design",
  },
  "src/app/api/email-events/route.ts": {
    exempt: "Svix-signature gated; the email_id in the body names an InterestRequest, which no club owns",
  },
  "src/app/api/cron/course-catalogue/route.ts": {
    exempt:
      "CRON_SECRET bearer-gated, reads no caller input; the helper net matches the .json() in services/catalogue-import.ts, which parses the course API's own response, and it writes a shared catalogue no club owns",
  },
  "src/app/api/stripe/webhook/route.ts": {
    exempt: "Stripe-signature gated; the body is Stripe's, and a session cannot reach it",
  },
};

/** What makes a route's answer depend on something the caller chooses. */
const ID_SHAPES: Array<[string, (path: string, src: string) => boolean]> = [
  ["dynamic segment", (p) => /\[[^\]]+\]/.test(p)],
  ["searchParams", (_p, s) => /\bsearchParams\b/.test(s)],
  ["request body", (_p, s) => /\.(?:json|formData|text|arrayBuffer|blob)\(\)|\b(?:req|request)\.body\b/.test(s)],
  ["nextUrl", (_p, s) => /\.nextUrl\b/.test(s)],
  ["cookie", (_p, s) => /\bcookies\(/.test(s)],
  // The session's event is chosen by the active-event cookie inside getSession.
  ["session event/club", (_p, s) => /\bgetSession\(|\baccessibleEvents\(|\.eventId\b|\.orgId\b/.test(s)],
];

/**
 * What a HELPER's source is searched for, per shape. A service reads `.eventId`/`.orgId` off rows it loaded
 * itself, so those property reads are skipped there; `getSession(` and `accessibleEvents(` are the CALLS that
 * pick the event or club from the caller's cookie, so they are searched in a helper exactly as in the route.
 */
const HELPER_TESTS: Record<string, (s: string) => boolean> = {
  searchParams: (s) => /\bsearchParams\b/.test(s),
  "request body": (s) => /\.(?:json|formData|text|arrayBuffer|blob)\(\)|\b(?:req|request)\.body\b/.test(s),
  nextUrl: (s) => /\.nextUrl\b/.test(s),
  cookie: (s) => /\bcookies\(/.test(s),
  "session event/club": (s) => /\bgetSession\(|\baccessibleEvents\(/.test(s),
};

/**
 * Which shapes of caller-chosen id a route (its path and its comment-free source) takes. A route may take its
 * id through a helper it imports, so `helperSrc` (the source of the route's local imports, one level) is
 * searched with HELPER_TESTS: the input shapes and the session calls, never the `.eventId`/`.orgId` property
 * reads, which a service makes off its own rows.
 */
function idShapesOf(path: string, src: string, helperSrc = ""): string[] {
  return ID_SHAPES.filter(
    ([name, test]) => test(path, src) || (helperSrc !== "" && HELPER_TESTS[name]?.(helperSrc) === true),
  ).map(([name]) => name);
}

/** The files a route imports from inside src/lib or src/app (`@/...`, or relative), one level, comment-free. */
function localImportSources(routeFile: string, src: string): string {
  const out: string[] = [];
  for (const m of src.matchAll(/\bfrom\s+(["'])([^"']+)\1/g)) {
    const spec = m[2];
    let base: string;
    if (spec.startsWith("@/")) base = join("src", spec.slice(2));
    else if (spec.startsWith(".")) base = join(dirname(routeFile), spec);
    else continue;
    const norm = base.split("\\").join("/");
    if (!/^src\/(?:lib|app)\//.test(norm)) continue;
    for (const c of [`${norm}.ts`, `${norm}.tsx`, `${norm}/index.ts`]) {
      if (existsSync(join(process.cwd(), c))) {
        out.push(readSource(...c.split("/")));
        break;
      }
    }
  }
  return out.join("\n");
}

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return /^route\.(ts|tsx|js|jsx)$/.test(name) ? [full] : [];
  });
}

const ROOT = process.cwd();
const FILES = routeFiles(join(ROOT, "src", "app", "api"))
  .map((f) => relative(ROOT, f).split("\\").join("/"))
  .sort();
const SOURCES = new Map(FILES.map((f) => [f, readSource(...f.split("/"))]));
const HELPERS = new Map(FILES.map((f) => [f, localImportSources(f, SOURCES.get(f)!)]));
const ID_ROUTES = FILES.filter((f) => idShapesOf(f, SOURCES.get(f)!, HELPERS.get(f)!).length > 0);

/** The audit file's `it("...")` / `describe("...")` titles, exactly. */
function titlesIn(file: string): string[] {
  const src = readSource(...file.split("/"));
  return [...src.matchAll(/\b(?:it|test|describe)\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2].replace(/\\(["'`])/g, "$1"));
}

describe("every API route that takes a caller-chosen id has a scope test or a written reason", () => {
  it("every id-taking route is in the table", () => {
    expect(
      ID_ROUTES.filter((f) => !(f in SCOPE_TABLE)),
      "add the route to SCOPE_TABLE: its scope audit test (file and title) or why it is exempt",
    ).toEqual([]);
  });

  it("the table names only routes that exist and still take an id", () => {
    expect(Object.keys(SCOPE_TABLE).filter((f) => !FILES.includes(f) || !ID_ROUTES.includes(f))).toEqual([]);
  });

  it("every audit title the table names is in the audit file, and every exemption carries a reason", () => {
    const missing: string[] = [];
    for (const [route, e] of Object.entries(SCOPE_TABLE)) {
      if ("audit" in e) {
        if (!titlesIn(e.audit.file).includes(e.audit.title)) missing.push(`${route}: "${e.audit.title}" is not in ${e.audit.file}`);
      } else if (e.exempt.trim().length < 10) {
        missing.push(`${route}: exemption has no reason`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("CONTROL: the routes are found, and a dynamic segment, a body and a session are each detected on a real one", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(10);
    expect(ID_ROUTES).toContain("src/app/api/logo/[org]/route.ts");
    expect(ID_ROUTES).toContain("src/app/api/console-play-status/route.ts");
    expect(ID_ROUTES).toContain("src/app/api/stripe/webhook/route.ts");
    // a bearer-only route that takes nothing from the caller is not an id route
    expect(ID_ROUTES).not.toContain("src/app/api/health/route.ts");
  });

  it("CONTROL: a fixture source with a dynamic [id] segment, a query id, a body id or a cookie is detected", () => {
    expect(idShapesOf("src/app/api/thing/[id]/route.ts", "export async function GET() {}")).toContain("dynamic segment");
    expect(idShapesOf("src/app/api/x/route.ts", "const u = new URL(r.url); u.searchParams.get('eventId');")).toContain("searchParams");
    expect(idShapesOf("src/app/api/x/route.ts", "const { clubId } = await req.json();")).toContain("request body");
    expect(idShapesOf("src/app/api/x/route.ts", "const c = (await cookies()).get('active-event');")).toContain("cookie");
    expect(idShapesOf("src/app/api/x/route.ts", "const s = await getSession();")).toContain("session event/club");
    // nextUrl, the raw body and a helper the route imports
    const R = "src/app/api/x/route.ts";
    expect(idShapesOf(R, "const q = req.nextUrl.searchParams.get('a');")).toContain("nextUrl");
    expect(idShapesOf(R, "const p = request.nextUrl.pathname;")).toContain("nextUrl");
    expect(idShapesOf(R, "const b = await req.arrayBuffer();")).toContain("request body");
    expect(idShapesOf(R, "const b = await request.blob();")).toContain("request body");
    expect(idShapesOf(R, "const f = await req.formData();")).toContain("request body");
    expect(idShapesOf(R, "const s = req.body;")).toContain("request body");
    expect(idShapesOf(R, "export async function GET() { return readId(); }")).toEqual([]);
    expect(idShapesOf(R, "export async function GET() { return readId(); }", "const i = url.searchParams.get('id');")).toContain("searchParams");
    expect(idShapesOf(R, "export async function GET() { return readId(); }", "const i = await req.json();")).toContain("request body");
    // a service reading its own row's orgId is not a caller-chosen id
    expect(idShapesOf(R, "export async function GET() {}", "const club = row.orgId;")).toEqual([]);
    expect(idShapesOf(R, "export async function GET() {}", "const e = opts.eventId; const o = row.orgId;")).toEqual([]);
    // CONTROL: the session's event or club (chosen by the cookie), reached only through a helper, is detected
    expect(idShapesOf(R, "export async function GET() { return load(); }", "const s = await getSession();")).toContain("session event/club");
    expect(idShapesOf(R, "export async function GET() { return load(); }", "const ids = await accessibleEvents(user);")).toContain("session event/club");
    // the helper reader follows a local import one level, and skips packages
    expect(localImportSources(R, 'import { a } from "@/lib/email"; import { z } from "zod";')).toBe(readSource("src", "lib", "email.ts"));
    expect(localImportSources(R, 'import { z } from "zod";')).toBe("");
    // a comment is not a read (this is why the sweep reads through readSource)
    expect(idShapesOf("src/app/api/x/route.ts", stripComments("// searchParams.get('id')\nexport async function GET() {}"))).toEqual([]);
  });
});

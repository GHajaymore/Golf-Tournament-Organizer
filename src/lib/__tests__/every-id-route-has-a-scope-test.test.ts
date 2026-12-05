import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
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
  "src/app/api/logo/[org]/route.ts": {
    audit: { file: AUDIT_FILE, title: "CONTROL: club B's uploaded logo is served as an image to anyone, including club A's staff" },
  },
  "src/app/api/sms/inbound/route.ts": {
    exempt: "Twilio-signature gated; the phone in the body is the caller's own, and STOP applies to every club by design",
  },
  "src/app/api/email-events/route.ts": {
    exempt: "Svix-signature gated; the email_id in the body names an InterestRequest, which no club owns",
  },
  "src/app/api/stripe/webhook/route.ts": {
    exempt: "Stripe-signature gated; the body is Stripe's, and a session cannot reach it",
  },
};

/** What makes a route's answer depend on something the caller chooses. */
const ID_SHAPES: Array<[string, (path: string, src: string) => boolean]> = [
  ["dynamic segment", (p) => /\[[^\]]+\]/.test(p)],
  ["searchParams", (_p, s) => /\bsearchParams\b/.test(s)],
  ["request body", (_p, s) => /\.(?:json|formData|text)\(\)/.test(s)],
  ["cookie", (_p, s) => /\bcookies\(/.test(s)],
  // The session's event is chosen by the active-event cookie inside getSession.
  ["session event/club", (_p, s) => /\bgetSession\(|\baccessibleEvents\(|\.eventId\b|\.orgId\b/.test(s)],
];

/** Which shapes of caller-chosen id a route (its path and its comment-free source) takes. */
function idShapesOf(path: string, src: string): string[] {
  return ID_SHAPES.filter(([, test]) => test(path, src)).map(([name]) => name);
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
const ID_ROUTES = FILES.filter((f) => idShapesOf(f, SOURCES.get(f)!).length > 0);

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
    // a comment is not a read (this is why the sweep reads through readSource)
    expect(idShapesOf("src/app/api/x/route.ts", stripComments("// searchParams.get('id')\nexport async function GET() {}"))).toEqual([]);
  });
});

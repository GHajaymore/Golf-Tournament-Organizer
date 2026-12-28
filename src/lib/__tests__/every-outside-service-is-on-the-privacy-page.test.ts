import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource, readVerbatim, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * Every outside service the app talks to is named on the privacy page.
 *
 * Found 8 Dec 2026 (Golf Product Lead): the course form's zip lookup sent a zip code to
 * Zippopotam.us and its "use my location" button sent the organizer's latitude and longitude to
 * BigDataCloud, each with the browser's IP address, and `/privacy` named neither. Sweeping for the
 * rest found Twilio (every phone number a text goes to) and, through their packages, Resend (every
 * address an email goes to) and browsers' push services, also unnamed. A processor list written by
 * hand covers what its author remembered, so this reads the code for what it calls. (The location
 * button was then dropped, so BigDataCloud is gone from the code and from this table.)
 *
 * Two doors out of the app are swept:
 *
 *   1. Every `http(s)://host` written in code under `src` (comments removed by `readSource`, test
 *      files skipped). Each host is NAMED (that name must appear in the page's "Who else sees it"
 *      list, not merely anywhere on the page: its change history names services too), our OWN, or
 *      ALLOWED with the reason it receives nobody's data.
 *   2. Every runtime dependency in package.json, because an SDK hides its host (`new Resend(key)`).
 *      Each is NAMED or LOCAL, with a reason.
 *
 * A new host or a new dependency fails here until somebody decides which it is. An entry whose
 * host or package is gone fails too, so the tables cannot rot into a list that matches nothing.
 *
 * And one that has neither a host nor a package: the browser's own speech recognition, which may send
 * the recording to the browser's maker. It is found by its name in `lib/dictation.ts`.
 *
 * Not swept: a host built at run time from configuration (the database URL, a Sentry DSN, a
 * club's own logo address) or written without its scheme. Those are named by their package or
 * their purpose, not their host.
 */

const ROOT = process.cwd();
const PRIVACY = "src/app/privacy/page.tsx";

/** Hosts that receive somebody's data: the name the privacy page's list must carry. */
const NAMED: Record<string, string> = {
  "api.anthropic.com": "Anthropic",
  "api.twilio.com": "Twilio",
  "api.zippopotam.us": "Zippopotam.us",
};

/** Our own domain, and its subdomains. */
const OWN = ["tourneyhq.club"];

/** Hosts that receive nobody's data, each with the reason. Short on purpose: add with care. */
const ALLOWED: Record<string, string> = {
  "api.opengolfapi.org":
    "the course directory: our server sends a course name being searched for, or a course's id; no person's data, and no visitor's IP (the call is the server's)",
  "api.golfcourseapi.com":
    "the international course lookup: our server sends a course name or id, the same as the directory above",
  "api.pwnedpasswords.com":
    "the leaked-password check: our server sends only the first five characters of a SHA-1 hash, which hundreds of passwords share; never the password, the account or the visitor's IP",
  "schema.org": "a vocabulary name inside the page's structured data; never requested",
  "www.w3.org": "the SVG namespace name inside a stylesheet; never requested",
  // Links a person may choose to follow. Nothing is sent by us; following one is the reader's choice.
  "www.usga.org": "links to the Rules of Golf",
  "www.facebook.com": "a link to our own page there",
  "www.instagram.com": "a link to our own page there",
  "wa.me": "a WhatsApp share link the organizer opens themselves, carrying only the invitation they wrote",
  "golfgenius.com": "a source link on the comparison table",
  "tm.bluegolf.com": "a source link on the comparison table",
  "squabbitgolf.com": "a source link on the comparison table",
  "www.golfgamebook.com": "a source link on the comparison table",
  "www.leaguegolfer.com": "a source link on the comparison table",
};

/** Every runtime dependency: the name on the page if it sends data out, or why it does not. */
const PACKAGES: Record<string, { named: string } | { local: string }> = {
  "@prisma/client": { named: "database provider" },
  "@sentry/nextjs": { named: "Sentry" },
  botid: { named: "Vercel" },
  resend: { named: "Resend" },
  stripe: { named: "Stripe" },
  "web-push": { named: "push service" },
  "@fontsource-variable/fraunces": { local: "font files bundled with the app" },
  "@fontsource-variable/geist": { local: "font files bundled with the app" },
  "@fontsource-variable/oswald": { local: "font files bundled with the app" },
  geist: { local: "font files bundled with the app" },
  next: { local: "the framework" },
  react: { local: "the framework" },
  "react-dom": { local: "the framework" },
  "qrcode-generator": { local: "draws a QR code in the browser" },
};

/** Names no outside service can hold (RFC 2606 / 6761), and addresses rather than names. */
function reservedOrLocal(host: string): boolean {
  if (!host.includes(".")) return true;
  if (/^[\d.]+$/.test(host) || /^0x/i.test(host)) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (/\.(example|invalid|test|internal)$/.test(host)) return true;
  return /(^|\.)example\.(com|net|org)$/.test(host);
}

const isOwn = (host: string) => OWN.some((d) => host === d || host.endsWith(`.${d}`));

function codeFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === "__tests__" || e === "node_modules") continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) codeFiles(p, out);
    else if (/\.(tsx?|mjs|js)$/.test(e) && !/\.(test|spec)\.[a-z]+$/.test(e)) out.push(p);
  }
  return out;
}

const rel = (p: string) => p.slice(ROOT.length + 1).replace(/\\/g, "/");

/** host -> the files that write it. */
function hostsInCode(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of codeFiles(join(ROOT, "src"))) {
    const path = rel(file);
    for (const m of readSource(path).matchAll(/\bhttps?:\/\/([A-Za-z0-9.-]+)/g)) {
      const host = m[1].toLowerCase().replace(/\.$/, "");
      if (reservedOrLocal(host) || isOwn(host)) continue;
      found.set(host, [...new Set([...(found.get(host) ?? []), path])]);
    }
  }
  return found;
}

/** The "Who else sees it" section of the privacy page, as written. */
function processorList(): string {
  const src = readSource(PRIVACY);
  const start = src.indexOf('title="Who else sees it"');
  const end = src.indexOf("<Section", start);
  expect(start, `${PRIVACY} has no "Who else sees it" section`).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return src.slice(start, end);
}

describe("every outside service the app talks to is named on the privacy page", () => {
  it("every external host in the code is named, our own, or allowed with a reason", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const found = hostsInCode();
    // A control: the sweep must see the hosts this file was written about, or it is reading nothing.
    for (const host of ["api.zippopotam.us", "api.twilio.com", "api.anthropic.com"]) {
      expect([...found.keys()], `the sweep no longer finds ${host}`).toContain(host);
    }
    const unclassified = [...found]
      .filter(([host]) => !(host in NAMED) && !(host in ALLOWED))
      .map(([host, files]) => `${host} (${files.join(", ")})`);
    expect(
      unclassified,
      "a new outside host: name it on the privacy page and in NAMED, or add it to ALLOWED with the reason it receives nobody's data",
    ).toEqual([]);
  });

  it("every named host and package is in the privacy page's list of who else sees it", () => {
    const list = processorList();
    const names = [
      ...Object.values(NAMED),
      ...Object.values(PACKAGES).flatMap((p) => ("named" in p ? [p.named] : [])),
    ];
    const missing = [...new Set(names)].filter((name) => !list.includes(name));
    expect(missing, `named in this test but not in "Who else sees it" on ${PRIVACY}`).toEqual([]);
  });

  it("the speech service a browser uses is named while the app can listen", () => {
    // CONTROL: the app still listens. If it stops, this row and the page's line both go.
    expect(readSource("src/lib/dictation.ts")).toMatch(/\bSpeechRecognition\b/);
    expect(processorList()).toContain("speech service");
  });

  it("the days a browser is remembered for are the days its cookie is kept", () => {
    const kept = readSource("src/lib/services/known-device.ts").match(/DEVICE_COOKIE_SECONDS = (\d+) \* 24 \* 60 \* 60;/)?.[1];
    expect(kept, "CONTROL: the cookie's life is written in days").toBeTruthy();
    expect(readSource(PRIVACY)).toContain(`Another remembers this browser for up to ${kept} days`);
  });

  it("the day it last changed is written once, and the newest change and the foot of the page both read it", () => {
    const src = readSource(PRIVACY);
    const day = src.match(/const PRIVACY_CHANGED_ON = "(\d{1,2} [A-Z][a-z]+ \d{4})";/)?.[1];
    expect(day, "PRIVACY_CHANGED_ON is not a day written out").toBeTruthy();
    expect(src.split(day!), "the day is typed a second time, and would stay behind when it is changed").toHaveLength(2);
    // "Changes" is newest first, so the first day in it is the one at the foot.
    const changes = src.slice(src.indexOf('title="Changes"'));
    expect(changes.match(/<strong>([^<]+):<\/strong>/)?.[1]).toBe("{PRIVACY_CHANGED_ON}");
    expect(changes).toContain("Last updated {PRIVACY_CHANGED_ON}.");
    // CONTROL: the older changes keep their own days, written out.
    expect([...changes.matchAll(/<strong>(\d{1,2} [A-Z][a-z]+ \d{4}):<\/strong>/g)].length).toBeGreaterThan(2);
  });

  it("every runtime dependency is named on the page or said to be local", () => {
    const deps = Object.keys((JSON.parse(readVerbatim("package.json")) as { dependencies: Record<string, string> }).dependencies);
    expect(deps.filter((d) => !(d in PACKAGES)), "a new dependency: does it send anybody's data out?").toEqual([]);
    expect(Object.keys(PACKAGES).filter((d) => !deps.includes(d)), "a dependency that is gone: remove its line").toEqual([]);
  });

  it("the tables hold only hosts the code still uses", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const found = hostsInCode();
    const stale = [...Object.keys(NAMED), ...Object.keys(ALLOWED)].filter((host) => !found.has(host));
    expect(stale, "no longer in the code: remove the line").toEqual([]);
    for (const [host, reason] of Object.entries(ALLOWED)) expect(reason.length, host).toBeGreaterThan(10);
  });
});

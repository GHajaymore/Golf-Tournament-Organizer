import "server-only";
import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { request, type RequestOptions } from "node:https";
import { BlockList, isIP } from "node:net";
import { isDataUrl, dataUrlProblem } from "@/lib/domain/logo-upload";

/**
 * Check that a logo URL actually serves an image, from the server.
 *
 * This exists to catch the failure mode an organizer can never see: they copy
 * a URL from their own club website while logged into it, the preview renders
 * because their browser has the session cookie and the right referer, they
 * save — and the logo is broken for every player, every printed scorecard and
 * the public leaderboard.
 *
 * Fetching server-side has no cookies and no referer, so it fails in the same
 * way a stranger's browser would. That is the whole point of doing it here
 * rather than in the preview.
 */

/** Give up quickly — an organizer is waiting on a save. */
const TIMEOUT_MS = 5000;
/** Redirects are normal for CDNs, but a chain is a good way to smuggle a
 *  request somewhere it shouldn't go, so allow a couple and re-check each. */
const MAX_REDIRECTS = 2;
const MAX_BYTES = 5 * 1024 * 1024;

export interface LogoCheck {
  /** False only for definite failures — a real answer that wasn't an image. */
  ok: boolean;
  /** Safe to show the organizer. */
  error?: string;
  /** Set when the URL couldn't be checked rather than definitely being wrong.
   *  The save is allowed; the organizer is told it may not load for players. */
  warning?: string;
}

/**
 * Hosts a logo must never point at.
 *
 * This endpoint takes a URL from a user and fetches it from inside our
 * network, which is the textbook shape of an SSRF vector: without this, a
 * "logo URL" of http://169.254.169.254/... turns the branding form into a
 * reader for cloud instance metadata.
 *
 * Blocking IP literals outright is blunt but right for this field — clubs
 * point at a domain, never at a raw address. It is the FIRST of two checks,
 * not the whole defence: a public name can resolve to a private address
 * (CodeQL #50), so every name is also resolved and its addresses judged by
 * `blockedAddress` before anything is fetched — see `vetHost`.
 */
export function blockedHost(hostname: string): boolean {
  // A trailing dot is the same host to DNS ("localhost." is localhost), so it
  // must be the same host here; the URL parser keeps it on a name.
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");

  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".home.arpa")) return true;
  // Cloud metadata services, by name as well as by address.
  if (h === "metadata.google.internal" || h === "metadata") return true;

  // Any IPv4 literal.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  // Any IPv6 literal (contains a colon; a hostname never does).
  if (h.includes(":")) return true;

  return false;
}

/** The one refusal for a host we will not fetch, by name or by address. It
 *  never says which address a name resolved to: that would turn the form into
 *  a way of reading our network's DNS. */
const NOT_ALLOWED = "That address isn't allowed. Use your club's public website address.";

/** Said when the URL could not be checked rather than being definitely wrong. */
const COULD_NOT_LOAD =
  "We couldn't load that image from our server. Save it if you're sure, but check it appears for somebody not signed in to your website.";

export function problemWithUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Enter a full image URL, starting with https://";
  }
  if (url.protocol !== "https:") return "Logo URL must start with https://";
  if (blockedHost(url.hostname)) return NOT_ALLOWED;
  return null;
}

/**
 * Addresses a logo may never be fetched from, once a name has been resolved.
 *
 * IPv4: everything that is not ordinary public unicast — "this network",
 * private (RFC 1918), shared/CGNAT (100.64/10, which also holds Alibaba's
 * metadata address 100.100.100.200), loopback, link-local (169.254/16, the
 * AWS/GCP/Azure metadata address 169.254.169.254), the IETF block (Oracle's
 * metadata 192.0.0.192), documentation, benchmarking, 6to4 relay, multicast
 * and reserved.
 */
const BLOCKED_V4: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

/**
 * IPv6 is judged the other way round: only global unicast (2000::/3) may be
 * fetched at all. That one rule refuses loopback (::1), unspecified (::),
 * IPv4-mapped (::ffff:0:0/96) and IPv4-compatible forms, NAT64 (64:ff9b::/96),
 * unique-local (fc00::/7, which holds AWS's IPv6 metadata fd00:ec2::254),
 * link-local (fe80::/10) and multicast. Inside 2000::/3 the special blocks are
 * refused as well: the IETF block with Teredo (2001::/23), documentation
 * (2001:db8::/32, 3fff::/20) and 6to4 (2002::/16), the last two because they
 * carry an IPv4 address of the sender's choosing.
 */
const GLOBAL_V6: ReadonlyArray<readonly [string, number]> = [["2000::", 3]];
const BLOCKED_V6: ReadonlyArray<readonly [string, number]> = [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
];

function listOf(family: "ipv4" | "ipv6", ranges: ReadonlyArray<readonly [string, number]>): BlockList {
  const list = new BlockList();
  for (const [network, prefix] of ranges) list.addSubnet(network, prefix, family);
  return list;
}
const blockedV4 = listOf("ipv4", BLOCKED_V4);
const globalV6 = listOf("ipv6", GLOBAL_V6);
const blockedV6 = listOf("ipv6", BLOCKED_V6);

/** True when a resolved address is one a logo must never be fetched from.
 *  Anything that is not an address at all is refused too. */
export function blockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blockedV4.check(address, "ipv4");
  if (family === 6) return !globalV6.check(address, "ipv6") || blockedV6.check(address, "ipv6");
  return true;
}

/** How a name is turned into addresses. Every address, both families. */
export type ResolveHost = (hostname: string) => Promise<readonly LookupAddress[]>;

const resolveHost: ResolveHost = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

type Vetted =
  | { kind: "ok"; addresses: readonly LookupAddress[] }
  | { kind: "refused" }
  | { kind: "unreachable" };

/**
 * Resolve a host and judge EVERY address it gives: one private address among
 * public ones is a refusal, because the connection may pick any of them. The
 * addresses returned are the ones the fetch then connects to (`pinnedRequestOptions`),
 * so a name that answers public now and private a moment later (DNS rebinding)
 * cannot swap the address between this check and the connection.
 */
export async function vetHost(hostname: string, resolve: ResolveHost = resolveHost): Promise<Vetted> {
  let addresses: readonly LookupAddress[];
  try {
    addresses = await withTimeout(resolve(hostname.replace(/^\[|\]$/g, "")), TIMEOUT_MS);
  } catch {
    return { kind: "unreachable" };
  }
  if (addresses.length === 0) return { kind: "unreachable" };
  if (addresses.some((a) => blockedAddress(a.address))) return { kind: "refused" };
  return { kind: "ok", addresses };
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** What one hop answers: the status and the headers we read, never the body. */
export interface HopAnswer {
  status: number;
  header(name: string): string | null;
}

/** One GET, connected only to the vetted addresses. */
export type FetchPinned = (url: URL, addresses: readonly LookupAddress[], signal: AbortSignal) => Promise<HopAnswer>;

/**
 * The order the vetted addresses are tried in: IPv4 first, because a server
 * without IPv6 egress would otherwise spend the whole timeout on an address
 * it cannot reach. Within a family, the order DNS gave.
 */
export function connectOrder(addresses: readonly LookupAddress[]): LookupAddress[] {
  return [...addresses.filter((a) => a.family === 4), ...addresses.filter((a) => a.family !== 4)];
}

/**
 * The options for ONE connection to ONE vetted address.
 *
 * The socket is opened to the address itself (`host` is the IP the check
 * judged), so nothing asks DNS again between the check and the connection and
 * a name that rebinds to a private address cannot move it. The URL's NAME
 * travels only where a name belongs: the `Host` header, and `servername`,
 * which is both the TLS SNI and the name the certificate is checked against
 * (Node's TLS verifies `servername` before `host`). So connecting by address
 * changes where we connect, never whom we trust.
 *
 * No URL object is handed to `request`: the destination is this address and
 * port, and the user's URL contributes only the path.
 */
export function pinnedRequestOptions(url: URL, address: LookupAddress, signal: AbortSignal): RequestOptions {
  return {
    protocol: "https:",
    host: address.address,
    family: address.family,
    port: url.port ? Number(url.port) : 443,
    path: `${url.pathname}${url.search}`,
    method: "GET",
    servername: url.hostname,
    // A fresh socket every time: no pooled connection from an earlier request.
    agent: false,
    signal,
    headers: {
      Host: url.host,
      // No cookies are sent (server-side fetch has no jar), which is
      // exactly the condition we're testing for.
      Accept: "image/*,*/*;q=0.8",
      "User-Agent": "Mozilla/5.0 (compatible; TourneyHQ/1.0; +logo-check)",
    },
  };
}

/**
 * `node:https` rather than the global `fetch`, because Node's fetch cannot be
 * told which address to connect to without undici's Agent, which is not a
 * dependency of this app. Each vetted address is tried in `connectOrder` until
 * one answers; the one `signal` bounds them all, so the timeout is for the hop,
 * not per address. No address outside `addresses` is ever connected to.
 */
export const fetchPinned: FetchPinned = async (url, addresses, signal) => {
  if (url.protocol !== "https:") throw new Error("only https is fetched");
  let lastError: unknown = new Error("no vetted address");
  for (const address of connectOrder(addresses)) {
    try {
      return await fetchFromAddress(url, address, signal);
    } catch (err) {
      lastError = err;
      if (signal.aborted) break;
    }
  }
  throw lastError;
};

function fetchFromAddress(url: URL, address: LookupAddress, signal: AbortSignal): Promise<HopAnswer> {
  return new Promise<HopAnswer>((resolve, reject) => {
    const req = request(
      pinnedRequestOptions(url, address, signal),
      (res) => {
        const headers = res.headers;
        const status = res.statusCode ?? 0;
        // Only the status and headers are wanted; the body is never read.
        res.destroy();
        resolve({
          status,
          header: (name) => {
            const value = headers[name.toLowerCase()];
            return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
          },
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** What `checkLogoUrl` reaches the network through; tests hand in their own. */
export interface LogoCheckNetwork {
  resolve: ResolveHost;
  get: FetchPinned;
}

/**
 * Fetch the URL and confirm it's an image.
 *
 * Sends browser-ish headers because some CDNs reject unknown clients, and a
 * false rejection here would block a perfectly good logo.
 */
export async function checkLogoUrl(raw: string, network: Partial<LogoCheckNetwork> = {}): Promise<LogoCheck> {
  const resolve = network.resolve ?? resolveHost;
  const get = network.get ?? fetchPinned;
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true }; // Clearing the logo is always fine.

  /**
   * An UPLOADED logo is bytes we already hold, so there is nothing to fetch.
   *
   * Everything below this line exists to answer "will a stranger's browser
   * load that URL", and a data URI carries its own answer: yes, always, with
   * no host to block us, no cookie to mislead the preview and no hotlink
   * policy to change next month. Fetching one would be meaningless, and
   * running it through `problemWithUrl` would reject every upload for not
   * starting with https://.
   *
   * What it does still need is the size and type rules, which is the half
   * that must not be left to the browser — see logo-upload.ts.
   */
  if (isDataUrl(trimmed)) {
    const problem = dataUrlProblem(trimmed);
    return problem ? { ok: false, error: problem } : { ok: true };
  }

  const urlProblem = problemWithUrl(trimmed);
  if (urlProblem) return { ok: false, error: urlProblem };

  let target = trimmed;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const url = new URL(target);
    // Every hop, the first included: resolve the name, refuse it if ANY of its
    // addresses is private, and connect only to the addresses judged here.
    const vetted = await vetHost(url.hostname, resolve);
    if (vetted.kind === "refused") return { ok: false, error: NOT_ALLOWED };
    // A name that does not resolve is the same answer the fetch gave before.
    if (vetted.kind === "unreachable") return { ok: true, warning: COULD_NOT_LOAD };

    let res: HopAnswer;
    try {
      res = await get(url, vetted.addresses, AbortSignal.timeout(TIMEOUT_MS));
    } catch {
      // TLS problem, timeout, or the host refusing us specifically. We can't
      // tell "broken" from "blocks our server but serves browsers fine", so
      // don't block the save over it.
      return { ok: true, warning: COULD_NOT_LOAD };
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.header("location");
      if (!location) return { ok: false, error: "That URL redirects somewhere we can't follow." };
      // Re-run every check on the new target — a redirect is a fresh URL, not
      // a trusted continuation of the old one.
      let next: string;
      try {
        next = new URL(location, target).toString();
      } catch {
        return { ok: false, error: "That URL redirects somewhere we can't follow." };
      }
      const nextProblem = problemWithUrl(next);
      if (nextProblem) return { ok: false, error: nextProblem };
      target = next;
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        error:
          "That image is private — it loads for you but not for anyone else. Use a URL that works when you're signed out.",
      };
    }
    if (res.status < 200 || res.status > 299) {
      return { ok: false, error: `That URL returned an error (${res.status}). Check the address.` };
    }

    const type = (res.header("content-type") ?? "").toLowerCase();
    if (!type.startsWith("image/")) {
      return {
        ok: false,
        error:
          "That URL points at a page, not an image file. Right-click the logo on your site and copy the image address.",
      };
    }

    const length = Number(res.header("content-length") ?? "0");
    if (length > MAX_BYTES) {
      return { ok: false, error: "That image is very large. Use one under 5 MB so pages stay quick to load." };
    }

    return { ok: true };
  }

  return { ok: false, error: "That URL redirects too many times." };
}

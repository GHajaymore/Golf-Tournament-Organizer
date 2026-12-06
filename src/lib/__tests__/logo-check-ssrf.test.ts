import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * CodeQL #50 (js/request-forgery): the logo check fetches a URL a club's
 * staff typed, from inside our network. The host-NAME check refuses
 * "localhost" and raw addresses, but a public name can RESOLVE to a private
 * address (127.0.0.1.nip.io, or any name somebody points at 169.254.169.254),
 * and "localhost." with a trailing dot passed the name check outright.
 *
 * These tests drive the module's OWN default network path: DNS is mocked at
 * `node:dns/promises` and the connection at `node:https`, so what is proved is
 * what production runs — resolve, judge every address, connect only to those.
 */

const { lookupMock, requestMock } = vi.hoisted(() => ({
  lookupMock: vi.fn(),
  requestMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("node:dns/promises", () => ({ lookup: lookupMock }));
vi.mock("node:https", () => ({ request: requestMock }));

const { checkLogoUrl, blockedAddress, fetchPinned, connectOrder } = await import("../services/logo-check");

type Addr = { address: string; family: number };
const v4 = (address: string): Addr => ({ address, family: 4 });
const v6 = (address: string): Addr => ({ address, family: 6 });

/** What the fake connection answers, per call; an image unless told otherwise.
 *  An `error` answer is a socket that never connected. */
type Answer = { statusCode: number; headers: Record<string, string> } | { error: string };
let answers: Answer[] = [];

/** The options every connection was opened with: where it went, and the name it carried. */
interface Opened {
  host?: string;
  family?: number;
  port?: number;
  path?: string;
  protocol?: string;
  servername?: string;
  agent?: unknown;
  signal?: unknown;
  lookup?: unknown;
  headers?: Record<string, string>;
}
let opened: Opened[] = [];
/** Every argument `request` was called with, to prove no URL object reaches it. */
let calls: unknown[][] = [];

beforeEach(() => {
  lookupMock.mockReset();
  requestMock.mockReset();
  answers = [];
  opened = [];
  calls = [];
  requestMock.mockImplementation((...args: unknown[]) => {
    calls.push(args);
    const options = args[0] as Opened;
    const onResponse = args[args.length - 1] as (res: unknown) => void;
    opened.push(options);
    const next = answers.shift() ?? { statusCode: 200, headers: { "content-type": "image/png" } };
    const handlers: Record<string, (e: unknown) => void> = {};
    return {
      on: (event: string, handler: (e: unknown) => void) => {
        handlers[event] = handler;
      },
      end: () => {
        if ("error" in next) handlers.error?.(Object.assign(new Error(next.error), { code: next.error }));
        else onResponse({ ...next, destroy: () => undefined });
      },
    };
  });
});

const PUBLIC_V4 = v4("93.184.216.34");
const PUBLIC_V6 = v6("2606:4700:4700::1111");

describe("a public NAME that resolves to a private address is refused", () => {
  const inward: Array<[string, Addr[]]> = [
    ["loopback 127.0.0.1", [v4("127.0.0.1")]],
    ["private 10.x", [v4("10.0.0.5")]],
    ["private 172.16/12", [v4("172.20.1.1")]],
    ["private 192.168/16", [v4("192.168.1.1")]],
    ["cloud metadata 169.254.169.254", [v4("169.254.169.254")]],
    ["CGNAT and Alibaba metadata 100.100.100.200", [v4("100.100.100.200")]],
    ["this-network 0.0.0.0", [v4("0.0.0.0")]],
    ["IPv6 loopback ::1", [v6("::1")]],
    ["IPv6 unique-local and AWS metadata fd00:ec2::254", [v6("fd00:ec2::254")]],
    ["IPv6 link-local fe80::1", [v6("fe80::1")]],
    ["IPv4-mapped IPv6 ::ffff:127.0.0.1", [v6("::ffff:127.0.0.1")]],
    ["NAT64 of the metadata address", [v6("64:ff9b::a9fe:a9fe")]],
    ["6to4 of loopback", [v6("2002:7f00:1::1")]],
    ["one private address among public ones", [PUBLIC_V4, v4("10.0.0.5"), PUBLIC_V6]],
  ];

  for (const [label, addresses] of inward) {
    it(`refuses ${label}, and never connects`, async () => {
      lookupMock.mockResolvedValue(addresses);
      const res = await checkLogoUrl("https://logo.zz-club.example/crest.png");
      expect(res.ok, label).toBe(false);
      expect(res.error).toMatch(/isn't allowed/);
      // The words never name the address the host resolved to.
      expect(res.error).not.toMatch(/\d+\.\d+\.\d+\.\d+|::/);
      expect(requestMock, `${label}: no connection is opened`).not.toHaveBeenCalled();
    });
  }

  it("asks DNS for every address, not only the first", async () => {
    lookupMock.mockResolvedValue([PUBLIC_V4]);
    await checkLogoUrl("https://logo.zz-club.example/crest.png");
    expect(lookupMock).toHaveBeenCalledWith("logo.zz-club.example", expect.objectContaining({ all: true }));
  });
});

describe("IP literals, in every spelling, are refused before any lookup", () => {
  const literals = [
    "https://127.0.0.1/logo.png",
    "https://2130706433/logo.png", // decimal
    "https://0x7f000001/logo.png", // hex
    "https://0177.0.0.1/logo.png", // octal
    "https://127.1/logo.png", // short form
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/logo.png",
    "https://[::ffff:127.0.0.1]/logo.png", // IPv4-mapped
    "https://[::ffff:a9fe:a9fe]/logo.png", // mapped metadata, in hex
    "https://[fd00:ec2::254]/logo.png",
    "https://localhost./logo.png", // trailing dot: passed the name check before
    "https://metadata.google.internal./computeMetadata/v1/",
  ];

  for (const url of literals) {
    it(`refuses ${url}`, async () => {
      const res = await checkLogoUrl(url);
      expect(res.ok, url).toBe(false);
      expect(res.error).toMatch(/isn't allowed/);
      expect(lookupMock).not.toHaveBeenCalled();
      expect(requestMock).not.toHaveBeenCalled();
    });
  }
});

describe("control: a public address is allowed", () => {
  it("fetches a name that resolves to a public IPv4 address", async () => {
    lookupMock.mockResolvedValue([PUBLIC_V4]);
    const res = await checkLogoUrl("https://logo.zz-club.example/crest.png");
    expect(res).toEqual({ ok: true });
    expect(requestMock).toHaveBeenCalledTimes(1);
    const options = opened[0];
    // The socket goes to the address that was judged, over https, on the default port.
    expect(options.host).toBe(PUBLIC_V4.address);
    expect(options.family).toBe(4);
    expect(options.protocol).toBe("https:");
    expect(options.port).toBe(443);
    expect(options.path).toBe("/crest.png");
    // TLS and the server are still told the NAME: SNI, the certificate check, and Host.
    expect(options.servername).toBe("logo.zz-club.example");
    expect(options.headers?.Host).toBe("logo.zz-club.example");
    // No pooled socket from an earlier request, and the 5 s timeout reaches the connection.
    expect(options.agent).toBe(false);
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps the path, query and a non-default port, with the port in Host", async () => {
    lookupMock.mockResolvedValue([PUBLIC_V4]);
    const res = await checkLogoUrl("https://logo.zz-club.example:8443/img/crest.png?v=2");
    expect(res).toEqual({ ok: true });
    expect(opened[0].host).toBe(PUBLIC_V4.address);
    expect(opened[0].port).toBe(8443);
    expect(opened[0].path).toBe("/img/crest.png?v=2");
    expect(opened[0].headers?.Host).toBe("logo.zz-club.example:8443");
    expect(opened[0].servername).toBe("logo.zz-club.example");
  });

  it("connects to a public IPv6 address when that is all the name has", async () => {
    lookupMock.mockResolvedValue([PUBLIC_V6]);
    const res = await checkLogoUrl("https://logo.zz-club.example/crest.png");
    expect(res).toEqual({ ok: true });
    expect(opened[0].host).toBe(PUBLIC_V6.address);
    expect(opened[0].family).toBe(6);
  });

  it("fetches a name that resolves to public IPv4 and IPv6 together", async () => {
    lookupMock.mockResolvedValue([PUBLIC_V4, PUBLIC_V6]);
    const res = await checkLogoUrl("https://logo.zz-club.example/crest.png");
    expect(res).toEqual({ ok: true });
  });

  it("warns, as before, when the name does not resolve", async () => {
    lookupMock.mockRejectedValue(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }));
    const res = await checkLogoUrl("https://logo.zz-club.example/crest.png");
    expect(res.ok).toBe(true);
    expect(res.warning).toMatch(/couldn't load/i);
    expect(requestMock).not.toHaveBeenCalled();
  });
});

describe("the connection is pinned to the addresses that were judged", () => {
  it("a rebind after the check cannot change where we connect", async () => {
    // DNS answers public for the check, then private for anybody who asks
    // again — the rebinding attack. The connection must never ask again.
    lookupMock.mockResolvedValueOnce([PUBLIC_V4]).mockResolvedValue([v4("169.254.169.254")]);
    const res = await checkLogoUrl("https://logo.zz-club.example/crest.png");
    expect(res.ok).toBe(true);

    // The connection is opened to the judged ADDRESS, so there is no name left
    // for anything to look up again.
    expect(opened[0].host, "the socket goes to the vetted address").toBe(PUBLIC_V4.address);
    expect(opened[0].lookup, "no lookup is handed to the connection: there is nothing to resolve").toBeUndefined();
    // `request` is handed one options object and the response callback: never
    // the typed URL, whose name a connection would resolve for itself.
    expect(calls[0]).toHaveLength(2);
    expect(calls[0][0]).not.toBeInstanceOf(URL);
    expect(typeof calls[0][0]).toBe("object");
    expect(lookupMock, "DNS was asked once, by the check").toHaveBeenCalledTimes(1);
  });

  it("refuses a redirect to a name that resolves private, and never connects to it", async () => {
    lookupMock.mockResolvedValueOnce([PUBLIC_V4]).mockResolvedValueOnce([v6("::1")]);
    answers = [{ statusCode: 307, headers: { location: "/elsewhere" } }];
    // A relative redirect to the SAME name, whose DNS now answers IPv6 loopback.
    const res = await checkLogoUrl("https://logo.zz-club.example/crest.png");
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/isn't allowed/);
    expect(opened.map((o) => o.host)).toEqual([PUBLIC_V4.address]);
  });

  it("re-resolves and re-judges every redirect hop", async () => {
    lookupMock.mockResolvedValueOnce([PUBLIC_V4]).mockResolvedValueOnce([v4("169.254.169.254")]);
    answers = [{ statusCode: 302, headers: { location: "https://inward.zz-club.example/latest/meta-data/" } }];
    const res = await checkLogoUrl("https://logo.zz-club.example/crest.png");
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/isn't allowed/);
    expect(lookupMock).toHaveBeenLastCalledWith("inward.zz-club.example", expect.anything());
    expect(requestMock, "only the first, public hop was fetched").toHaveBeenCalledTimes(1);
  });

  it("refuses a redirect to an IP literal without resolving it", async () => {
    lookupMock.mockResolvedValue([PUBLIC_V4]);
    answers = [{ statusCode: 301, headers: { location: "https://[::ffff:a9fe:a9fe]/latest/" } }];
    const res = await checkLogoUrl("https://logo.zz-club.example/crest.png");
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/isn't allowed/);
    expect(lookupMock).toHaveBeenCalledTimes(1);
  });

  it("tries IPv4 first, then the next vetted address, and never one it was not given", async () => {
    expect(connectOrder([PUBLIC_V6, PUBLIC_V4])).toEqual([PUBLIC_V4, PUBLIC_V6]);
    const SECOND_V4 = v4("151.101.1.1");
    answers = [{ error: "ECONNREFUSED" }, { error: "ETIMEDOUT" }];
    const res = await fetchPinned(
      new URL("https://logo.zz-club.example/crest.png"),
      [PUBLIC_V6, PUBLIC_V4, SECOND_V4],
      AbortSignal.timeout(5000),
    );
    expect(res.status).toBe(200);
    expect(opened.map((o) => o.host)).toEqual([PUBLIC_V4.address, SECOND_V4.address, PUBLIC_V6.address]);
  });

  it("gives up when every vetted address fails, and the check only warns", async () => {
    lookupMock.mockResolvedValue([PUBLIC_V4, PUBLIC_V6]);
    answers = [{ error: "ECONNREFUSED" }, { error: "ECONNREFUSED" }];
    const res = await checkLogoUrl("https://logo.zz-club.example/crest.png");
    expect(res.ok).toBe(true);
    expect(res.warning).toMatch(/couldn't load/i);
    expect(opened.map((o) => o.host)).toEqual([PUBLIC_V4.address, PUBLIC_V6.address]);
  });

  it("fetches https only, even when called directly", async () => {
    await expect(
      fetchPinned(new URL("http://logo.zz-club.example/crest.png"), [PUBLIC_V4], AbortSignal.timeout(5000)),
    ).rejects.toThrow(/https/);
    expect(requestMock).not.toHaveBeenCalled();
  });
});

describe("blockedAddress", () => {
  it("refuses every private, loopback, link-local, unique-local, CGNAT and metadata class", () => {
    for (const a of [
      "127.0.0.1", "10.1.2.3", "172.31.255.255", "192.168.0.1", "169.254.169.254", "100.64.0.1",
      "100.100.100.200", "192.0.0.192", "0.0.0.0", "198.18.0.1", "240.0.0.1", "255.255.255.255", "224.0.0.1",
      "::", "::1", "::ffff:10.0.0.1", "fc00::1", "fd00:ec2::254", "fe80::1", "ff02::1",
      "64:ff9b::7f00:1", "2001:db8::1", "2002:a9fe:a9fe::1", "2001:0:4136:e378::1",
      "not-an-address",
    ]) {
      expect(blockedAddress(a), `${a} should be refused`).toBe(true);
    }
  });

  it("allows ordinary public addresses (control)", () => {
    for (const a of ["93.184.216.34", "8.8.8.8", "151.101.1.1", "2606:4700:4700::1111", "2a00:1450:4009::1"]) {
      expect(blockedAddress(a), `${a} should be allowed`).toBe(false);
    }
  });
});

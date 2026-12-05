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

const { checkLogoUrl, blockedAddress, pinnedLookup } = await import("../services/logo-check");

type Addr = { address: string; family: number };
const v4 = (address: string): Addr => ({ address, family: 4 });
const v6 = (address: string): Addr => ({ address, family: 6 });

/** What the fake connection answers, per call; an image unless told otherwise. */
let answers: Array<{ statusCode: number; headers: Record<string, string> }> = [];
/** The options every connection was opened with — the `lookup` is the pin. */
let opened: Array<{ url: URL; options: { lookup?: unknown } }> = [];

beforeEach(() => {
  lookupMock.mockReset();
  requestMock.mockReset();
  answers = [];
  opened = [];
  requestMock.mockImplementation((url: URL, options: { lookup?: unknown }, onResponse: (res: unknown) => void) => {
    opened.push({ url, options });
    const next = answers.shift() ?? { statusCode: 200, headers: { "content-type": "image/png" } };
    return {
      on: () => undefined,
      end: () => onResponse({ ...next, destroy: () => undefined }),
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
    // TLS is still told the NAME: the URL handed over is the one typed.
    expect(opened[0].url.hostname).toBe("logo.zz-club.example");
    // No pooled socket from an earlier request, and the 5 s timeout reaches the connection.
    const options = opened[0].options as { agent?: unknown; signal?: unknown };
    expect(options.agent).toBe(false);
    expect(options.signal).toBeInstanceOf(AbortSignal);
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

    const pin = opened[0].options.lookup as (h: string, o: object, cb: (...a: unknown[]) => void) => void;
    expect(typeof pin, "the connection is given its own lookup").toBe("function");

    const all = vi.fn();
    pin("logo.zz-club.example", { all: true }, all);
    expect(all).toHaveBeenCalledWith(null, [PUBLIC_V4]);
    const one = vi.fn();
    pin("logo.zz-club.example", {}, one);
    expect(one).toHaveBeenCalledWith(null, PUBLIC_V4.address, 4);
    expect(lookupMock, "DNS was asked once, by the check").toHaveBeenCalledTimes(1);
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

  it("answers only with a family it was given", () => {
    const pin = pinnedLookup([PUBLIC_V4]);
    const cb = vi.fn();
    pin("x", { family: 6 }, cb);
    expect(cb.mock.calls[0][0]).toMatchObject({ code: "ENOTFOUND" });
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

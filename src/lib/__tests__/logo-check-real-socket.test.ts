import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "node:module";
import { createServer, connect, type Server, type Socket } from "node:net";
import type { LookupAddress } from "node:dns";

/**
 * The logo check against REAL sockets (CodeQL #50; owed by the security gate on #1475).
 *
 * `logo-check-ssrf.test.ts` mocks `node:https`, so it proves what the module ASKS for. This file proves
 * where a connection actually LANDS: a TCP listener on 127.0.0.1 stands in for a service inside our
 * network, and counts every socket it accepts.
 *
 * DNS without the outside network. The name used is `*.zz-club.invalid`, which no resolver answers
 * (RFC 6761). The answer a connection would get is supplied by replacing `lookup` on Node's own `dns`
 * module. Node's `net` reads `dns.lookup` at connect time (`options.lookup || dns.lookup` in
 * lib/net.js, on Node 20, 22 and 24), so an UNPINNED request really does go wherever that answer
 * says, which is the attacker's DNS in the rebinding attack. Nothing in this file leaves the machine.
 */

vi.mock("server-only", () => ({}));

const { checkLogoUrl, fetchPinned } = await import("../services/logo-check");

// The real module object Node's `net` reads, not a copy: vitest leaves builtins alone.
const dns = createRequire(import.meta.url)("node:dns") as { lookup: unknown };
const realLookup = dns.lookup;

/** Point every name at one address, the way a hostile or rebinding DNS server would. */
function systemDnsAnswers(address: string) {
  dns.lookup = (_host: string, options: unknown, callback?: unknown) => {
    const cb = (typeof options === "function" ? options : callback) as (...a: unknown[]) => void;
    const all = typeof options === "object" && options !== null && (options as { all?: boolean }).all;
    if (all) cb(null, [{ address, family: 4 }]);
    else cb(null, address, 4);
  };
}

interface Listener {
  port: number;
  /** Sockets accepted so far. */
  accepted: number;
  /** The first bytes of each connection: a TLS ClientHello, which carries the SNI name in clear. */
  firstBytes: Buffer[];
  close(): Promise<void>;
}

/** A listener that counts what reaches it, reads the first chunk and hangs up. */
function listen(host: string, port = 0): Promise<Listener> {
  return new Promise((resolve, reject) => {
    const sockets = new Set<Socket>();
    const state = { accepted: 0, firstBytes: [] as Buffer[] };
    const server: Server = createServer((socket) => {
      state.accepted += 1;
      sockets.add(socket);
      socket.on("error", () => undefined);
      socket.once("data", (chunk: Buffer) => {
        state.firstBytes.push(chunk);
        socket.destroy();
      });
      // Never hold a client open past a test, whatever it sends.
      socket.setTimeout(2000, () => socket.destroy());
      socket.on("close", () => sockets.delete(socket));
    });
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      const bound = typeof address === "object" && address ? address.port : 0;
      resolve({
        port: bound,
        get accepted() {
          return state.accepted;
        },
        firstBytes: state.firstBytes,
        close: () =>
          new Promise<void>((done) => {
            for (const s of sockets) s.destroy();
            server.close(() => done());
          }),
      });
    });
  });
}

/** Let the listener's accept and data events run after the client has settled. */
const settle = () => new Promise((r) => setTimeout(r, 50));

const opened: Listener[] = [];
afterEach(async () => {
  dns.lookup = realLookup;
  while (opened.length) await opened.pop()!.close();
});

async function internalService(host = "127.0.0.1", port = 0) {
  const l = await listen(host, port);
  opened.push(l);
  return l;
}

describe("control: the stand-in internal service does accept a connection", () => {
  it("counts a socket that is pointed straight at it", async () => {
    const service = await internalService();
    await new Promise<void>((resolve, reject) => {
      const s = connect(service.port, "127.0.0.1", () => {
        s.write("hello");
      });
      s.on("close", () => resolve());
      s.on("error", (e: NodeJS.ErrnoException) => (e.code === "ECONNRESET" ? resolve() : reject(e)));
    });
    await settle();
    expect(service.accepted, "the listener can be reached, so a 0 below means something").toBe(1);
  });

  it("is reached by an UNPINNED https request when DNS says 127.0.0.1", async () => {
    // Shows the DNS stand-in really steers a connection. Without it, a 0 below could mean only that
    // the name never resolved.
    const service = await internalService();
    systemDnsAnswers("127.0.0.1");
    const { request } = await import("node:https");
    await new Promise<void>((resolve) => {
      const req = request(new URL(`https://pin.zz-club.invalid:${service.port}/crest.png`), { agent: false }, () => resolve());
      req.on("error", () => resolve());
      req.end();
    });
    await settle();
    expect(service.accepted).toBe(1);
  });
});

describe("a public-looking name whose lookup says 127.0.0.1 never reaches the service", () => {
  it("is refused through the whole check, and no socket is accepted", async () => {
    const service = await internalService();
    // Both answers say loopback: the name the check resolves, and the DNS a connection would ask.
    systemDnsAnswers("127.0.0.1");
    const res = await checkLogoUrl(`https://pin.zz-club.invalid:${service.port}/crest.png`, {
      resolve: async () => [{ address: "127.0.0.1", family: 4 }],
    });
    await settle();
    // The socket count first: it is the claim, and the refusal words follow from it.
    expect(service.accepted, "a connection reached the internal service").toBe(0);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/isn't allowed/);
  });
});

describe("the connection lands on the vetted address even when DNS rebinds", () => {
  /**
   * The rebinding attack, at the socket. The check has approved an address, and DNS now answers
   * 127.0.0.1 to anybody who asks again. The approved address is played here by a second listener
   * on 127.0.0.2, because a real public address would need the outside network. `fetchPinned` does
   * not judge addresses (`vetHost` does, above); what it must do is connect ONLY to the ones it was
   * handed.
   */
  it("connects to the vetted address, never to the one DNS gives now, and tells TLS the name", async () => {
    const service = await internalService("127.0.0.1");
    const vetted = await internalService("127.0.0.2", service.port);
    systemDnsAnswers("127.0.0.1");

    const addresses: LookupAddress[] = [{ address: "127.0.0.2", family: 4 }];
    await fetchPinned(
      new URL(`https://pin.zz-club.invalid:${service.port}/crest.png`),
      addresses,
      AbortSignal.timeout(3000),
    ).catch(() => undefined); // The stand-in hangs up mid-handshake; only where it landed matters.
    await settle();

    expect(service.accepted, "a connection followed the rebound DNS to the internal service").toBe(0);
    expect(vetted.accepted, "the connection went to the vetted address").toBe(1);
    // The SNI name travels in clear in the ClientHello: pinning changes where, never whom we trust.
    expect(vetted.firstBytes[0]?.includes(Buffer.from("pin.zz-club.invalid"))).toBe(true);
  });
});

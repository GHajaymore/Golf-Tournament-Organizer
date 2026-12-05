import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * With no mail provider the sign-in code is printed ONLY when NODE_ENV is "development".
 * A preview is a shared, public URL: a code in its log lets anybody with log access sign in as that address.
 * Previews still answer ok (the person's experience is unchanged); production still says it could not send.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));

const CODE = "482916";
const TO = "zz-player@example.invalid";

async function run(nodeEnv: string, vercelEnv: string | undefined) {
  vi.resetModules();
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("NODE_ENV", nodeEnv);
  if (vercelEnv === undefined) vi.stubEnv("VERCEL_ENV", "");
  else vi.stubEnv("VERCEL_ENV", vercelEnv);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { sendEmailCodeEmail } = await import("@/lib/email");
  const result = await sendEmailCodeEmail(TO, CODE, "signup");
  const logged = warn.mock.calls.map((c) => c.join(" ")).join("\n");
  return { result, logged };
}

describe("the sign-in code is logged only in development", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  it("development prints the code", async () => {
    const { result, logged } = await run("development", undefined);
    expect(result).toEqual({ ok: true });
    expect(logged).toContain(CODE);
  });

  it("a preview logs the fact and never the code, and still answers ok", async () => {
    const { result, logged } = await run("production", "preview");
    expect(result).toEqual({ ok: true });
    expect(logged).toContain("signup code");
    expect(logged).not.toContain(CODE);
  });

  it("a preview on a non-development NODE_ENV of test also keeps the code out", async () => {
    const { result, logged } = await run("test", "preview");
    expect(result).toEqual({ ok: true });
    expect(logged).not.toContain(CODE);
  });

  it("production says it could not send and never prints the code", async () => {
    const { result, logged } = await run("production", "production");
    expect(result.ok).toBe(false);
    expect(logged).not.toContain(CODE);
  });
});

import { describe, it, expect } from "vitest";
// @ts-expect-error plain .mjs tooling file, no types
import { seedGuard, markRefusal } from "../../../scripts/load/seed-guard.mjs";

// Invented hosts only. The guard decides from the URL and the environment; nothing is connected to.
const url = (host: string, db = "app") => ({ DATABASE_URL: `postgresql://u:p@${host}:5432/${db}` });

describe("the shotgun seed guard refuses anything that could be production", () => {
  it("allows this machine's development database", () => {
    expect(seedGuard(url("localhost", "tourneyhq_dev")).ok).toBe(true);
    expect(seedGuard(url("127.0.0.1", "tourneyhq_dev")).ok).toBe(true);
  });

  it("refuses a remote host that was not typed out", () => {
    expect(seedGuard(url("db.preview.example.invalid")).ok).toBe(false);
  });

  it("refuses a production-looking host or database name even when typed out and confirmed", () => {
    for (const [host, db] of [
      ["db.prod.example.invalid", "app"],
      ["production-db.example.invalid", "app"],
      ["db.example.invalid", "tourneyhq_prod"],
      ["db.example.invalid", "main"],
      ["localhost", "production"],
    ]) {
      const env = { ...url(host, db), LOAD_DATABASE_HOST: host, LOAD_DATABASE_IS_PREVIEW: "yes" };
      expect(seedGuard(env).ok, `${host}/${db}`).toBe(false);
    }
  });

  it("refuses Vercel's production environment and NODE_ENV=production on a remote host", () => {
    expect(seedGuard({ ...url("localhost"), VERCEL_ENV: "production" }).ok).toBe(false);
    const host = "db.preview.example.invalid";
    expect(seedGuard({ ...url(host), LOAD_DATABASE_HOST: host, LOAD_DATABASE_IS_PREVIEW: "yes", NODE_ENV: "production" }).ok).toBe(false);
  });

  it("refuses when the URL is missing or unparseable", () => {
    expect(seedGuard({}).ok).toBe(false);
    expect(seedGuard({ DATABASE_URL: "not a url" }).ok).toBe(false);
  });

  it("CONTROL: a typed-out, confirmed, preview-named remote host is allowed", () => {
    const host = "db.preview.example.invalid";
    expect(seedGuard({ ...url(host, "tourneyhq_preview_copy"), LOAD_DATABASE_HOST: host, LOAD_DATABASE_IS_PREVIEW: "yes" }).ok).toBe(true);
  });

  it("a named host without the preview confirmation is refused", () => {
    const host = "db.preview.example.invalid";
    expect(seedGuard({ ...url(host), LOAD_DATABASE_HOST: host }).ok).toBe(false);
  });

  it("the mark must be zz-", () => {
    expect(markRefusal("zz-load")).toBeNull();
    expect(markRefusal("load")).not.toBeNull();
    expect(markRefusal("")).not.toBeNull();
  });
});

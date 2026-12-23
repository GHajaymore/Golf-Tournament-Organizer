import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

/**
 * THE ADDRESS ONE OF THE APP'S ALERTS CARRIES, asked of the app's own sender (`alert-sender.cjs`), never written here.
 *
 * It refuses to answer unless exactly one notice went to the phone named: an alert that was not sent would otherwise be a
 * test with no address to open, and a red that says nothing about the app.
 */
export type AlertKind = "suspended" | "tee-time" | "taken-back" | "round-moved" | "line-up";

export async function alertAddress(
  alert: AlertKind,
  about: { eventId: string; stageId: string; playerId: string; eventName: string; cookies: Record<string, string> },
  phone: string,
): Promise<string> {
  const { stdout, stderr } = await promisify(execFile)(
    process.execPath,
    [join(process.cwd(), "e2e", "alert-sender.cjs"), JSON.stringify({ alert, ...about })],
    { cwd: process.cwd(), timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
  );
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith("ALERTS-SENT "));
  const sent = line ? (JSON.parse(line.slice("ALERTS-SENT ".length)) as { endpoint: string; url: string }[]) : [];
  if (sent.length !== 1 || sent[0].endpoint !== phone || !sent[0].url) {
    throw new Error(`HARNESS, not the app: "${alert}" sent ${sent.length} notice(s), and not one to this phone.\n${stderr}`);
  }
  return sent[0].url;
}

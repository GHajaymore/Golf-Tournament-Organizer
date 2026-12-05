import Link from "next/link";
import { LOGO_SIZE } from "@/components/Logo";
import { Lockup } from "@/components/Lockup";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { launchState } from "@/lib/services/signins-switch";
import { NOINDEX } from "@/lib/site";
import { signedOutWords } from "@/lib/domain/signed-out-notice";

// Where a sign-out lands when it has something to say. Nothing personal is read here.
export const metadata = { title: "Signed out", robots: NOINDEX };

/**
 * SIGNED OUT, AND TOLD THE TRUTH (B47 finding F1). Reached only when a sign-out could not
 * stop alerts on every phone: they are signed out, and this says what to do about the
 * alerts. A plain page, so it reads on a phone whose script has not arrived.
 */
export default async function SignedOutPage({ searchParams }: { searchParams: Promise<{ alerts?: string; from?: string }> }) {
  const { alerts, from } = await searchParams;
  // A crafted link must never tell a signed-in person they are signed out: they go to their own home.
  if (await getSession()) redirect("/");
  const launch = await launchState();
  const words = signedOutWords(alerts, from, launch);
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "64px 16px",
        background: "var(--color-bg)",
        color: "var(--color-text)",
      }}
    >
      <div style={{ marginBottom: 32 }}>
        <Lockup size={LOGO_SIZE.md} />
      </div>
      <section
        className="card elev-sm"
        role="status"
        style={{ width: "min(560px, 100%)", gap: 10, borderLeft: alerts === "left" ? "4px solid var(--color-warning)" : undefined }}
      >
        <h1 style={{ fontSize: 24, margin: 0 }}>{words.title}</h1>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>{words.body}</p>
        {words.hint && (
          <p className="text-muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
            {words.hint}
          </p>
        )}
        <p style={{ margin: 0 }}>
          <Link href="/" className="btn btn-secondary">
            {launch === "held" ? "Back to the front page" : "Sign in"}
          </Link>
        </p>
      </section>
    </main>
  );
}

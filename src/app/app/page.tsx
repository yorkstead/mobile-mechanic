import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AppFooter, AppHeader } from "@/components/app-shell";
import { parseRuntimeConfig } from "@/config/runtime";
import { requireMechanicSession } from "@/lib/auth/session";
import { loadCustomerThemeFromEnv } from "@/theme";
import { SessionControls } from "./session-controls";

async function ProtectedAppContent() {
  const requestHeaders = await headers();
  let session;
  try {
    session = await requireMechanicSession({ headers: requestHeaders });
  } catch {
    redirect("/login");
  }

  const runtimeConfig = parseRuntimeConfig(process.env);
  const theme = loadCustomerThemeFromEnv(process.env);

  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader
        theme={theme}
        demoMode={runtimeConfig.isDemoMode}
        demoModeLabel={`Mode: ${runtimeConfig.appMode}`}
      />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-8">
        <section className="space-y-4 rounded-lg border border-border bg-card p-6">
          <div className="space-y-1">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-success-foreground">
              Authenticated Owner Session
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-card-foreground">
              {session.businessName}
            </h1>
            <p className="text-sm text-muted-foreground">
              Signed in as {session.userName} ({session.userEmail}) · Role:{" "}
              <code className="font-mono text-foreground">{session.role}</code>
            </p>
          </div>

          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-md border border-border bg-surface/60 p-3">
              <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                Tenant Slug
              </dt>
              <dd className="mt-1 font-mono text-xs font-semibold text-foreground">
                {session.tenantSlug}
              </dd>
            </div>
            <div className="rounded-md border border-border bg-surface/60 p-3">
              <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                Session Expires
              </dt>
              <dd className="mt-1 font-mono text-xs font-semibold text-foreground">
                {session.expiresAt.toISOString()}
              </dd>
            </div>
          </dl>

          <SessionControls isDemoMode={runtimeConfig.isDemoMode} />
        </section>

        <p className="text-xs leading-5 text-muted-foreground">
          Phase B2 authentication and security foundation is active. Scheduling,
          jobs, estimates, invoicing, and payment workflows arrive in PRs 3–5.
        </p>
      </main>
      <AppFooter theme={theme} showContactButton={runtimeConfig.isDemoMode} />
    </div>
  );
}

export default function AppHomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
          Verifying session...
        </div>
      }
    >
      <ProtectedAppContent />
    </Suspense>
  );
}

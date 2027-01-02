import { connection } from "next/server";
import { Suspense } from "react";
import { AppFooter, AppHeader } from "@/components/app-shell";
import { parseRuntimeConfig } from "@/config/runtime";
import { loadCustomerThemeFromEnv } from "@/theme";
import { LoginForm } from "./login-form";

async function LoginContent() {
  await connection();
  let isDemoMode = false;
  let businessName = "Mobile Mechanic";
  let modeLabel: string | undefined;

  try {
    const config = parseRuntimeConfig(process.env);
    isDemoMode = config.isDemoMode;
    businessName = config.branding.businessName;
    modeLabel = `Mode: ${config.appMode}`;
  } catch {
    isDemoMode = false;
  }

  const theme = loadCustomerThemeFromEnv(process.env);

  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader
        theme={theme}
        demoMode={isDemoMode}
        demoModeLabel={modeLabel}
      />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
        <div className="space-y-6 rounded-lg border border-border bg-card p-6">
          <div className="space-y-1.5">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-primary-text">
              Mechanic Access
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-card-foreground">
              {businessName}
            </h1>
            <p className="text-xs leading-5 text-muted-foreground">
              Sign in with your owner credentials. Public registration is disabled.
            </p>
          </div>

          <LoginForm isDemoMode={isDemoMode} />
        </div>
      </main>
      <AppFooter theme={theme} showContactButton={isDemoMode} />
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
          Loading sign-in...
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}

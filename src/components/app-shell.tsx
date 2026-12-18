import type { ReactNode } from "react";
import { YorksteadAppIcon, YorksteadSystemsIcon } from "@/components/yorkstead-icons";
import { ThemeToggle } from "@/components/theme-toggle";
import { ContactYorksteadButton } from "@/components/contact-yorkstead-button";
import type { ResolvedCustomerTheme } from "@/theme/customer-theme";

export function AppHeader({
  theme,
  actions,
  demoMode = false,
  demoModeLabel = "Mode: public-demo",
  demoControls,
  disclaimer,
}: {
  theme: ResolvedCustomerTheme;
  actions?: ReactNode;
  demoMode?: boolean;
  demoModeLabel?: string;
  demoControls?: ReactNode;
  disclaimer?: string;
}) {
  return (
    <header className="sticky top-0 z-40 w-full border-b border-border bg-background/95 backdrop-blur-md text-foreground">
      {demoMode ? (
        <div className="border-b border-border bg-surface px-4 py-1.5 text-xs">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded border border-warning-border bg-warning px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-warning-foreground">
                <span className="size-1.5 rounded-full bg-warning-foreground" />
                {demoModeLabel}
              </span>
              <span className="hidden text-muted-foreground sm:inline">
                Fictional demo data • 0 real PII
              </span>
            </div>
            {demoControls ? <div className="flex items-center gap-2">{demoControls}</div> : null}
          </div>
        </div>
      ) : null}

      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          {theme.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={theme.logoUrl}
              alt={`${theme.businessName} logo`}
              className="size-10 shrink-0 rounded-md border border-border bg-card object-contain p-0.5"
            />
          ) : (
            <div className="flex items-center gap-2">
              <span className="h-8 w-1.5 shrink-0 rounded-sm bg-primary" aria-hidden="true" />
              <YorksteadAppIcon id={theme.appIconId} size={38} className="shrink-0" />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-base font-semibold tracking-tight text-foreground sm:text-lg">
                {theme.businessName}
              </span>
              <span className="hidden rounded border border-border bg-surface px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground sm:inline-block">
                {theme.badgeLabel}
              </span>
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {theme.appName}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <ThemeToggle />
        </div>
      </div>

      {disclaimer ? (
        <div className="border-t border-border bg-surface/80 px-4 py-1.5 text-center text-[11px] text-muted-foreground">
          {disclaimer}
        </div>
      ) : null}
    </header>
  );
}

export function AppFooter({
  theme,
  showContactButton = true,
}: {
  theme: ResolvedCustomerTheme;
  showContactButton?: boolean;
}) {
  return (
    <>
      <footer className="w-full border-t border-border bg-surface/60 py-4 px-4">
        <div
          className={`mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground ${
            showContactButton ? "pb-12 sm:pb-0 sm:pr-44" : ""
          }`}
        >
          <div className="flex items-center gap-2.5">
            <YorksteadSystemsIcon size={24} className="shrink-0" />
            <span>{theme.attribution}</span>
          </div>
          <span>{theme.businessName} · {theme.appName}</span>
        </div>
      </footer>
      {showContactButton ? <ContactYorksteadButton /> : null}
    </>
  );
}

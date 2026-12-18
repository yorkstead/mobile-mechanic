import { AppFooter, AppHeader } from "@/components/app-shell";
import { YorksteadAppIcon } from "@/components/yorkstead-icons";
import {
  APP_ICON_IDS,
  APP_ICON_META,
  YORKSTEAD_PALETTE,
  loadCustomerThemeFromEnv,
} from "@/theme";

const COLOR_SPECS = [
  {
    name: "Deep Slate Charcoal",
    hex: YORKSTEAD_PALETTE.deepSlateCharcoal,
    role: "Icon tile background, structural ink, primary headers",
  },
  {
    name: "Warm Alabaster Paper",
    hex: YORKSTEAD_PALETTE.warmAlabasterPaper,
    role: "Primary light UI canvas, brand board surface, icon linework",
  },
  {
    name: "Signal Electric Blue",
    hex: YORKSTEAD_PALETTE.signalElectricBlue,
    role: "Directional vectors, interactive highlights, primary actions",
  },
  {
    name: "Approval Emerald Green",
    hex: YORKSTEAD_PALETTE.approvalEmeraldGreen,
    role: "Verified sign-offs, completed closeouts, positive badges",
  },
  {
    name: "Sticky-Note Amber",
    hex: YORKSTEAD_PALETTE.stickyNoteAmber,
    role: "Field inspection tags, status indicators, attention flags",
  },
] as const;

export default function Home() {
  const theme = loadCustomerThemeFromEnv();

  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader theme={theme} />

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-10 px-4 py-10 sm:px-6">
        <section className="space-y-3 border-b border-border pb-8">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-primary-text">
            Yorkstead Systems · Visual Brand &amp; Theme Starter
          </div>
          <h1 className="max-w-3xl text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            Utilitarian operational software, ready for layered customer branding.
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Built with Warm Alabaster Paper light surfaces, Deep Slate Charcoal ink and dark mode,
            Geist typography, and zero-dependency WCAG-checked customer theme overrides.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <span className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground">
              Primary Action Beacon
            </span>
            <span className="inline-flex h-9 items-center gap-2 rounded-md border border-success/35 bg-success-soft px-3 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-success-foreground">
              <span className="size-2 rounded-full bg-success" aria-hidden="true" />
              Verified Sign-Off
            </span>
            <span className="inline-flex h-9 items-center rounded-md border border-warning-border bg-warning px-3 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-warning-foreground">
              Field Inspection Tag
            </span>
          </div>
        </section>

        <section className="space-y-4">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            01 · Unified App Icon Roster (1024×1024 Squircle Architecture)
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {APP_ICON_IDS.map((id) => (
              <div
                key={id}
                className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
              >
                <YorksteadAppIcon id={id} size={84} />
                <div>
                  <h2 className="text-sm font-semibold tracking-tight text-card-foreground">
                    {APP_ICON_META[id].name}
                  </h2>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {APP_ICON_META[id].description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4 rounded-lg border border-border bg-card p-5">
            <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              02 · Authoritative Color System
            </div>
            <div className="space-y-2.5">
              {COLOR_SPECS.map((swatch) => (
                <div
                  key={swatch.hex}
                  className="flex items-center gap-3 rounded-md border border-border bg-surface/60 p-2.5"
                >
                  <span
                    className="size-9 shrink-0 rounded border border-border"
                    style={{ backgroundColor: swatch.hex }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {swatch.name}
                      </span>
                      <code className="font-mono text-[11px] font-semibold text-muted-foreground">
                        {swatch.hex}
                      </code>
                    </div>
                    <p className="truncate text-[11px] text-muted-foreground">{swatch.role}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4 rounded-lg border border-border bg-card p-5">
            <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              03 · Active Customer Theme Config
            </div>
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-md border border-border bg-surface/60 p-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  Mode
                </dt>
                <dd className="mt-1 font-semibold text-foreground">{theme.mode}</dd>
              </div>
              <div className="rounded-md border border-border bg-surface/60 p-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  Primary Token
                </dt>
                <dd className="mt-1 font-mono font-semibold text-foreground">
                  {theme.light.primary}
                </dd>
              </div>
              <div className="rounded-md border border-border bg-surface/60 p-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  Business Name
                </dt>
                <dd className="mt-1 font-semibold text-foreground">{theme.businessName}</dd>
              </div>
              <div className="rounded-md border border-border bg-surface/60 p-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  Attribution
                </dt>
                <dd className="mt-1 font-semibold text-foreground">{theme.attribution}</dd>
              </div>
            </dl>
            <p className="text-xs leading-5 text-muted-foreground">
              Set <code className="font-mono text-foreground">NEXT_PUBLIC_BRAND_PRIMARY</code>,{" "}
              <code className="font-mono text-foreground">NEXT_PUBLIC_CLIENT_NAME</code>, or pass a
              tenant record into <code className="font-mono text-foreground">resolveCustomerTheme()</code>{" "}
              for instant customer branding.
            </p>
          </div>
        </section>
      </main>

      <AppFooter theme={theme} />
    </div>
  );
}

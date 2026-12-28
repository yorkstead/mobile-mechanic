# Active Milestone: Phase B1 — PR 2a: Core Runtime, Foundation Schema & CI (YS-MM-001)

- **Branch:** `feat/pr-2a-foundation` (base `main` @ `440bcfdfe22be5e366c8d5c831f6987ddf36a47d`)
- **Spec:** [`spec.md`](spec.md)
- **Current Blocker:** Awaiting owner (Brandon York) review & merge approval of PR 2a and separate explicit authorization before starting **PR 2b**.
- **Next Step:** Owner reviews and merges PR 2a, confirms separate operational actions (repo visibility → `private` before any pilot data/credentials), and separately approves **PR 2b** (Better Auth, tenant scoping, authenticated `POST /api/demo/reset`, tokens, storage/email abstractions, security tests).

---

## Planned Implementation Boundaries (PRs 2b–6 Not Yet Authorized)

Each boundary below is an independent, reviewable PR. **PRs 2b–6 are planning boundaries only — none are authorized for implementation.** Every boundary requires its predecessor merged and explicit owner approval where noted.

| PR | Scope | New Schema Tables | Authorization / Gating Status |
| --- | --- | --- | --- |
| **PR 1** | Canonical specification (`spec.md`) and implementation plan (`STATUS.md`) | None | **Merged** (`main@440bcfdfe22be5e366c8d5c831f6987ddf36a47d`) |
| **PR 2a** | Core runtime config, dual-driver DB, foundation schema, auth-context-gated `reset-demo.ts` core, `/api/health`, CI | `tenants`, `audit_events` (2 tables) | **Implemented in PR 2a** — awaiting owner review & merge |
| **PR 2b** | Better Auth PostgreSQL sessions, `/login` + owner bootstrap CLI, `requireMechanicSession()` & `tenant_id` scoping helpers, authenticated/authorized `POST /api/demo/reset`, customer tokens, rate limiter, private storage & email abstractions, security tests | `users`, `sessions`, `accounts`, `verifications`, `tenant_memberships`, `customer_access_tokens`, `rate_limit_buckets`, `notification_outbox` (8 tables) | **Not authorized** — requires **PR 2a merged** + **separate explicit owner approval** |
| **PR 3** | Business Settings, slot engine + `.ics`, customer booking flow & abuse protection, mechanic scheduling & `Today` agenda, appointment concurrency test suite | `service_offerings`, `availability_rules`, `availability_blocks`, `customers`, `vehicles`, `service_requests`, `appointments` (+ `btree_gist` exclusion constraint), `attachments` (8 tables) | **Not authorized** — requires **PR 2b merged** + owner approval |
| **PR 4** | Jobs workspace, customers & multi-vehicle history, diagnostics, versioned estimates & exact-version approvals | `jobs`, `job_notes`, `estimates`, `estimate_lines`, `approval_events` (5 tables) + additive nullable `job_id` FKs on `appointments`, `attachments` | **Not authorized** — requires **PR 3 merged** + owner approval |
| **PR 5** | Work documentation, private photos proxy, invoicing, Stripe Hosted Checkout + webhooks, manual payment audit, job economics (`Money`) | `time_entries`, `job_expenses`, `invoices`, `invoice_lines`, `payments`, `payment_events` (6 tables) | **Not authorized** — requires **PR 4 merged** + owner approval |
| **PR 6** | Demo workflows & outbox UI, CSV/JSON exports, mobile E2E pilot rehearsal, backup/restore drills, security hardening | None (0 new tables; fixtures across all 29 tables) | **Not authorized** — requires **PR 5 merged** + owner approval |

---

## Separate Owner-Approved Operational Actions (Outside PR 2a)

- [ ] **GitHub Repository Visibility:** Change `yorkstead/mobile-mechanic` from `public` (`isPrivate: false`) to **`private`** before introducing any pilot data, credentials, or production integrations. *(Do NOT change during PR 2a.)*
- [x] **PR 2a Guardrail-Protected Files (`AGENTS.md` §Mandatory Guardrails):** Authorized in Phase B1 (`package.json`, `next.config.ts`, `drizzle.config.ts`, `.env.example`, `.gitignore`, Bun `1.4.5` lockfile alignment).
- [x] **Bun Toolchain Alignment:** Aligned to `bun@1.4.5` matching `package.json` `"packageManager": "bun@1.4.5"`.
- [ ] **Cloud Environment Provisioning (when ready):** Link dedicated Neon Postgres instance(s), private Blob storage, Resend credentials, and mechanic-owned Stripe credentials per deployment. Configure `mobile-mechanic.yorkstead.com` Vercel env vars strictly for `public-demo` only when authorized.

---

## Phased Task Checklist

Execute **one unchecked task at a time** on a short-lived feature branch once the corresponding PR boundary is authorized by the owner. No shared SaaS administration, multi-tenant control plane, or Stripe Connect is built in v1.

### PR 1 — Phase A: Baseline, Canonical Specification & Plan *(Merged)*
- [x] **Task 1.1:** Read-only inspection of repository tree, GitHub metadata, Vercel team/project/domain mapping, and live `https://mobile-mechanic.yorkstead.com` response.
  - *Depends on:* None
  - *Acceptance Criteria:* Exact commit SHA, Vercel project ID, domain verification status, env var count, and missing starter files documented accurately.
- [x] **Task 1.2:** Update canonical `spec.md` with full YS-MM-001 specification (dedicated deployment delivery model + `tenant_id` defense-in-depth with no shared SaaS admin, authenticated/authorized demo reset, hardened appointment exclusion & state-transition invariants, incremental 29-table deferral schedule, workflows, 5-tab navigation, Better Auth & token security, private storage, Stripe abstraction & idempotency, contribution formulas, 4-mode isolation, 10 exception scenarios, backups/exports, governance actions, and acceptance gates including concurrency tests).
  - *Depends on:* Task 1.1 + Owner Phase A authorization
  - *Acceptance Criteria:* Zero parallel spec files created; all required YS-MM-001 sections and refinements reflected with no identifying pilot PII.
- [x] **Task 1.3:** Update canonical `STATUS.md` with separate PR 1, PR 2a, PR 2b, PR 3–6 boundaries, table deferral mapping, dependencies, mode checks, concurrency test gates, acceptance criteria, and corrected handoff notes; update PR #1 against `main`.
  - *Depends on:* Task 1.2
  - *Acceptance Criteria:* Only `spec.md` and `STATUS.md` modified on `spec/ys-mm-001`; documentation consistency checks pass; PR #1 merged at `440bcfdfe22be5e366c8d5c831f6987ddf36a47d`.

### PR 2a — Phase B1: Core Runtime, Foundation Schema & CI *(Authorized — Ready for Review)*
- [x] **Task 2a.1:** Apply owner-approved updates to `package.json`, `next.config.ts` (`output: "standalone"`), `drizzle.config.ts`, `.env.example`, and `.gitignore` (`!.env.example`), align Bun `1.4.5` lockfile, and add `.github/workflows/ci.yml` (`typecheck`, `lint`, `test`, `db:check`, `build`).
  - *Depends on:* PR #1 merged + separate explicit owner approval for guardrail-protected files & `bun add`
  - *Mode Check:* Verify scripts/env template cover all 4 `APP_MODE` values with zero committed secrets.
  - *Acceptance Criteria:* `bun run typecheck`, `bun run lint`, `bun test`, and `bun run build` produce `.next/standalone/server.js`.
- [x] **Task 2a.2:** Implement Zod-validated `src/config/runtime.ts` (requiring explicit valid `APP_MODE` with zero implicit fallback), tenant guard helper `src/db/tenant.ts`, dual-driver `src/db/index.ts` (`@neondatabase/serverless` + `pg`), `src/lib/health.ts`, and `GET /api/health`.
  - *Depends on:* Task 2a.1
  - *Mode Check:* Startup guard rejects missing/invalid `APP_MODE` and rejects `sk_live_...`, `rk_live_...`, and `pk_live_...` keys in `public-demo` and `client-demo` without echoing secret values.
  - *Acceptance Criteria:* Unit tests verify all 4 modes, missing/invalid `APP_MODE` rejection, live-key rejection in demo modes, driver switching, and `/api/health` returning minimal DTO without secrets.
- [x] **Task 2a.3:** Define PR 2a foundation Drizzle schema in `src/db/schema.ts` (**2 tables only:** `tenants`, `audit_events` — all remaining 27 tables deferred to their consuming PR per `spec.md` §4.2.1) and generate initial migration (`drizzle/0000_woozy_la_nuit.sql`).
  - *Depends on:* Task 2a.2
  - *Mode Check:* Standard PostgreSQL 16 types compatible with both Neon and local Docker Postgres; no hosted DB migration executed.
  - *Acceptance Criteria:* Initial migration contains only `tenants` and `audit_events`, partial unique default-tenant index, and append-only audit indexes; zero premature feature tables or unused extensions.
- [x] **Task 2a.4:** Implement `src/db/reset-demo.ts` core library requiring a typed server-side authorization context (`{ isDemoMode: true, actorUserId, tenantId, role: "owner", source }`) and CLI non-production safety guard — **NO HTTP reset endpoint in PR 2a** (deferred to PR 2b once Better Auth exists).
  - *Depends on:* Task 2a.3
  - *Mode Check:* Rejects invocation immediately if `isDemoMode !== true`, `role !== "owner"`, or context fields are missing; `APP_MODE` or any flag alone cannot trigger reset.
  - *Acceptance Criteria:* Tenant-scoped transactional delete & reseed (preserving unrelated tenants; zero global `TRUNCATE`) covers PR 2a tables (`tenants`, `audit_events`) with fictional zero-PII data; unit tests and disposable Postgres check prove an unrelated tenant and its audit rows survive reset.

### PR 2b — Phase B2: Better Auth, Tenant Defense-in-Depth, Secure Reset & Abstractions *(Not Authorized — Requires PR 2a Merged + Separate Owner Approval)*
- [ ] **Task 2b.1:** Add Better Auth tables + `tenant_memberships` migration (**5 tables:** `users`, `sessions`, `accounts`, `verifications`, `tenant_memberships`), integrate Better Auth PostgreSQL-backed sessions, `/login` (one-click demo mechanic sign-in via real session flow in demo modes only), owner bootstrap CLI (public signup disabled), and `requireMechanicSession()` / `tenant_id`-scoped repo helpers. Update `src/db/reset-demo.ts` parity.
  - *Depends on:* PR 2a merged + separate explicit owner approval
  - *Mode Check:* HTTP-only secure cookies; demo sign-in disabled in `production` / `self-hosted`; no shared SaaS admin plane or cross-tenant super-admin routes.
  - *Acceptance Criteria:* Unauthenticated access redirects/returns `401`; cross-tenant resource lookup tests return `404`/denied; `reset-demo.ts` seeds demo owner user + membership cleanly.
- [ ] **Task 2b.2:** Wire authenticated/authorized `POST /api/demo/reset` (and Demo Reset Server Action) enforcing ALL four server-side gates (`isDemoMode === true`, verified Better Auth session via `requireMechanicSession()`, `tenant_memberships.role === "owner"` on target demo tenant, CSRF/origin + rate limit + `audit_events`).
  - *Depends on:* Task 2b.1
  - *Mode Check:* `APP_MODE` or any client-supplied/explicit demo flag, header, query param, or body toggle alone MUST NEVER grant reset permission.
  - *Acceptance Criteria:* Automated tests prove HTTP `401` when unauthenticated (even in `public-demo`), HTTP `403` when non-owner or wrong tenant, HTTP `403` in `production` / `self-hosted`, and denial when only a demo flag/header/body param is supplied.
- [ ] **Task 2b.3:** Add security/infrastructure tables migration (**3 tables:** `customer_access_tokens`, `rate_limit_buckets`, `notification_outbox`), implement SHA-256 purpose-specific token service, append-only `audit_events` helper, bounded Postgres rate limiter, `StorageProvider` (`vercel_blob` private + `local_fs` traversal-safe), and `EmailProvider` (`resend` + `smtp` + `demo_outbox`). Update `src/db/reset-demo.ts` parity.
  - *Depends on:* Task 2b.1
  - *Mode Check:* `demo_outbox` makes zero network calls in demo modes; storage never exposes public object URLs.
  - *Acceptance Criteria:* Unit tests cover token forgery/expiry/revocation/wrong-purpose denial, path-traversal rejection, magic-byte MIME validation, rate-limit window bounds, and zero raw token logging.

### PR 3 — Phase C: Customer Booking & Mechanic Scheduling *(Not Authorized — Requires PR 2b Merged + Owner Approval)*
- [ ] **Task 3.1:** Add booking/scheduling schema migration (**8 tables:** `service_offerings`, `availability_rules`, `availability_blocks`, `customers`, `vehicles`, `service_requests`, `appointments` with `occupied_end_at`, immutable generated `occupied_range`, and `btree_gist` exclusion constraint `WHERE (status IN ('confirmed', 'in_progress'))`, plus `attachments` initially linked to `service_requests`). Update `src/db/reset-demo.ts` parity. Build Business **Settings** (`/app/settings`).
  - *Depends on:* PR 2b merged + owner approval
  - *Mode Check:* Uses `resolveCustomerTheme()` WCAG contrast check; zero hardcoded client names; migration enables `btree_gist`.
  - *Acceptance Criteria:* Migration passes check constraints (`end_at > start_at AND occupied_end_at >= end_at`) and exclusion constraint on both Neon and local Postgres; Settings updates persist per `tenant_id` and update booking theme/availability.
- [ ] **Task 3.2:** Implement deterministic slot availability engine (IANA timezone rules, offerings duration, `buffer_minutes_snapshot`, `availability_blocks`, `occupied_range` of confirmed/in-progress `appointments`) and optional `.ics` generator (`ics_uid`, `ics_sequence`).
  - *Depends on:* Task 3.1
  - *Mode Check:* Pure domain module with DST boundary tests.
  - *Acceptance Criteria:* Zero past/blocked/overlapping slots returned; `.ics` exports cleanly for confirmed and rescheduled appointments.
- [ ] **Task 3.3:** Build standalone public booking pages (`/`, `/book`, `/book/[slug]`) with honeypot, DB rate limiter, optional Turnstile verification, optional intake photos (magic-byte verified private upload), and `booking_status` customer link creation (`/c/[token]`, allowing customer cancel strictly when `status IN ('requested', 'confirmed')` AND `now() < start_at` under `SELECT ... FOR UPDATE`).
  - *Depends on:* Task 3.2
  - *Mode Check:* Fictional branding + demo notice in demo modes; zero outbound emails in demo modes.
  - *Acceptance Criteria:* Customer completes diagnostic or known-repair request without an account on `375px` viewport; honeypot/rate-limit/invalid-photo tests pass; expired/revoked `/c/[token]` denies access; customer cannot cancel `in_progress`, `completed`, or `no_show` appointments.
- [ ] **Task 3.4:** Build **Today** (`/app/today`) and **Schedule** (`/app/schedule`) with pending request queue, competing-request conflict badges, atomic confirm/decline/in-place reschedule (`status` stays `confirmed`, proposal columns preserve original `occupied_range`, `23P01` → `409 Conflict`), mechanic-only `in_progress` start/overrun-extension/abort-cancel, and `no_show` (`status = 'confirmed'` AND `now() >= start_at` only).
  - *Depends on:* Task 3.3
  - *Mode Check:* All writes audited in `audit_events` and scoped to `session.tenantId`.
  - *Acceptance Criteria:* **All 4 automated concurrency tests pass:** (1) double-confirm race (`1` winner, `1` `409 Conflict`), (2) reschedule-vs-confirm race (losing reschedule preserves original confirmed slot intact), (3) customer cancel vs. mechanic `confirmed → in_progress` race serialized via `SELECT ... FOR UPDATE`, (4) `in_progress` overrun extension colliding with adjacent confirmed visit returns `409 Conflict` without disturbing neighbor.

### PR 4 — Phase D: Jobs, Customers, Vehicles, Estimates & Approvals *(Not Authorized — Requires PR 3 Merged + Owner Approval)*
- [ ] **Task 4.1:** Add jobs & estimates schema migration (**5 tables:** `jobs`, `job_notes`, `estimates`, `estimate_lines`, `approval_events`) plus additive nullable `job_id` FK columns on `appointments` and `attachments`. Update `src/db/reset-demo.ts` parity. Build **Customers** (`/app/customers`, `/app/customers/[customerId]`) with multi-vehicle management and chronological service history.
  - *Depends on:* PR 3 merged + owner approval
  - *Mode Check:* Tenant-scoped search and queries; zero cross-tenant ID enumeration.
  - *Acceptance Criteria:* Multiple vehicles attach cleanly to one customer; VIN normalized uppercase; past jobs appear chronologically per vehicle; `reset-demo.ts` populates all PR 4 tables.
- [ ] **Task 4.2:** Build **Jobs** (`/app/jobs`, `/app/jobs/[jobId]`) supporting both `diagnostic_first` and `known_repair` state machines (`spec.md` §5.2), diagnostic fee/waiver/credit toggle, and internal vs. customer-visible notes.
  - *Depends on:* Task 4.1
  - *Mode Check:* Customer-facing DTOs strictly strip internal notes and cost fields.
  - *Acceptance Criteria:* Invalid state transitions rejected server-side; diagnostic terms acceptance logged to `approval_events`.
- [ ] **Task 4.3:** Build versioned Estimates (`draft` → immutable `sent` snapshot + `snapshot_sha256`), `v+1` revision creation superseding prior versions & revoking prior tokens, and `/c/[token]` exact-version customer approval/decline/revision-request flow.
  - *Depends on:* Task 4.2
  - *Mode Check:* `estimated_unit_cost_cents` never sent to customer DTO; `Cache-Control: private, no-store` + `Referrer-Policy: no-referrer` + `X-Robots-Tag: noindex`.
  - *Acceptance Criteria:* Approving stale/superseded/expired/wrong-hash version fails; approving exact current version appends immutable `approval_events` row; sending `v2` invalidates `v1` approval for changed work.

### PR 5 — Phase E: Work Docs, Invoicing, Stripe Payments & Profitability *(Not Authorized — Requires PR 4 Merged + Owner Approval)*
- [ ] **Task 5.1:** Add work-docs/billing/payments schema migration (**6 tables:** `time_entries`, `job_expenses`, `invoices`, `invoice_lines`, `payments`, `payment_events` with unique `(provider, provider_event_id)`). Update `src/db/reset-demo.ts` parity. Build work documentation inside Job Detail: private photo upload/viewer via `/api/files/[attachmentId]`, time entries (snapshotting `hourly_cost_rate_cents_snapshot`), parts/travel/other direct expenses with receipt attachment, and completion summary.
  - *Depends on:* PR 4 merged + owner approval
  - *Mode Check:* Works identically against `vercel_blob` (private) and `local_fs` (`/data/photos`).
  - *Acceptance Criteria:* Unauthenticated or wrong-tenant/wrong-token requests to `/api/files/[attachmentId]` fail; no public blob URLs emitted; zero-duration or negative expenses rejected; `reset-demo.ts` populates all PR 5 tables.
- [ ] **Task 5.2:** Implement `PaymentProvider` (`StripePaymentProvider` mechanic-owned keys + `DemoPaymentProvider` simulator), invoice generation from approved estimate or standalone diagnostic fee (applying diagnostic credit when configured), and `/c/[token]` hosted checkout + receipt views.
  - *Depends on:* Task 5.1
  - *Mode Check:* Zero card data collected in app; zero Stripe API calls in `public-demo` / `client-demo`.
  - *Acceptance Criteria:* Issued invoice snapshot is immutable; return URL query params never mark invoices paid.
- [ ] **Task 5.3:** Implement raw-body verified `POST /api/webhooks/stripe`, `payment_events` unique dedupe, row-locked transactional balance reconciliation (`SELECT ... FOR UPDATE`), partial payment/refund handling, anomaly review logging, and audited manual cash/check entry.
  - *Depends on:* Task 5.2
  - *Mode Check:* Signature verification required in `production`/`self-hosted`; simulated events use identical reconciliation core in demo modes.
  - *Acceptance Criteria:* Duplicate webhook retry returns `200` with zero double-credit; out-of-order events never regress `succeeded` payment; partial payment flips invoice to `partially_paid` and sizes next checkout to `balance_due_cents`.
- [ ] **Task 5.4:** Implement pure `src/domain/economics.ts` (`spec.md` §8 formulas) and **Money** (`/app/money`) + Job Detail economics cards with mandatory `Job Contribution ≠ Accounting Net Profit` disclosure.
  - *Depends on:* Task 5.3
  - *Mode Check:* All math in integer cents; zero-minute guard returns `null` (`—`).
  - *Acceptance Criteria:* Unit tests verify full-paid, partial-paid, refunded, diagnostic-credited, and zero-time jobs; historical rate snapshot preserved when settings rate changes.

### PR 6 — Phase F: Demo Workflows, Exports, Pilot Testing & Hardening *(Not Authorized — Requires PR 5 Merged + Owner Approval)*
- [ ] **Task 6.1:** Finalize realistic fictional seed/reset data (`public-demo` & `client-demo` across all 29 tables), authenticated Demo Outbox viewer in Settings, PWA `manifest.ts`, and `ContactYorksteadButton` visibility rules.
  - *Depends on:* PR 5 merged + owner approval
  - *Mode Check:* `public-demo` & `client-demo` clearly labeled with zero real PII and zero outbound network calls; hidden in `production`/`self-hosted`.
  - *Acceptance Criteria:* Reset restores clean full-story fictional shop covering both workflows, versioned estimate, partial invoice, paid job, and pending request.
- [ ] **Task 6.2:** Implement formula-injection-safe CSV/JSON exports (`/api/exports/[kind]` for `customers`, `jobs`, `invoices`, `economics`).
  - *Depends on:* Task 5.4
  - *Mode Check:* Mechanic session required; `tenant_id`-scoped; economics export includes exclusion disclosure.
  - *Acceptance Criteria:* Tests confirm `=`, `+`, `-`, `@` payloads are neutralized in CSV output.
- [ ] **Task 6.3:** Complete full mobile viewport (`375px–430px`) E2E rehearsal, security audit suite (cross-tenant denial, forged/expired/revoked links, CSP/headers, authenticated+authorized demo reset returning `401`/`403` appropriately, all 4 appointment concurrency tests), and backup/restore drills (Neon + Docker Postgres/`/data/photos`) with dated evidence.
  - *Depends on:* Tasks 6.1, 6.2 + repo visibility flipped to `private` prior to any pilot data/credentials
  - *Mode Check:* Rehearse both `public-demo` and containerized `self-hosted` (`docker compose`).
  - *Acceptance Criteria:* All `spec.md` §12 acceptance gates checked with exact-head CI evidence; ready for owner go/no-go review.

---

## Handoff Notes (For Next Agent)

### PR 2a Implemented Foundation (`feat/pr-2a-foundation`, base `main@440bcfdfe22be5e366c8d5c831f6987ddf36a47d`)
- **Added/Updated Foundation:** `package.json` (`mobile-mechanic-os`, `bun@1.4.5`, scripts incl. `typecheck`/`test`/`db:*`/`validate`), `bun.lock` (aligned with Bun `1.4.5`), `next.config.ts` (`output: "standalone"`, `serverExternalPackages: ["pg"]`), `drizzle.config.ts`, `.env.example` (zero secrets), `.gitignore` (`!.env.example`), `src/app/layout.tsx` (variable Geist fonts fixing Turbopack HTTP 400), `src/config/runtime.ts` (explicit valid `APP_MODE` required; zero implicit fallback), `src/db/tenant.ts`, `src/db/schema.ts` (**2 tables only:** `tenants`, `audit_events`), `drizzle/0000_woozy_la_nuit.sql` (+ `meta/`), `src/db/index.ts`, `src/db/reset-demo.ts` (typed owner auth context, tenant-scoped transactional delete/reseed, NO global `TRUNCATE`, NO HTTP route), `src/lib/health.ts`, `src/app/api/health/route.ts`, `.github/workflows/ci.yml`, and 4 test files.
- **Verified Exact-Head Checks:** `bun 1.4.5`, `bun install --frozen-lockfile`, `next typegen && tsc --noEmit`, `eslint`, `bun test`, `drizzle-kit check` & idempotent `drizzle-kit generate`, `next build` (`.next/standalone/server.js` verified), standalone smoke test (`503` without `APP_MODE` even with DB URL, `200` with explicit `APP_MODE=public-demo` and disposable local `postgres:16-alpine`), and disposable local Postgres multi-tenant survival test proving unrelated tenant + audit event survive `resetDemoDatabase()`. Container destroyed immediately after test.
- **Not Executed:** Full `docker build` image run (only Next standalone server artifact tested directly under Bun `1.4.5`), and live Neon serverless WebSocket connectivity test against a real Neon database (no hosted DB provisioned/authorized in PR 2a).

### Verified Vercel & Domain Baseline (Read-Only, Unchanged in Phase A/B1)
- **Team:** `yorkstead` (`team_XI1IATFyIjpgaeG0p5De46v5`, Pro)
- **Project:** `mobile-mechanic` (`prj_evcSOXpeNe9TlzAFNW6ltb2kuD0O`, Next.js, Node `26.x`, Fluid Compute, `iad1`)
- **Custom Domain:** `mobile-mechanic.yorkstead.com` (`verified: true`, `misconfigured: false`, Cloudflare DNS A records `64.29.17.1` / `64.29.17.65`)
- **Live Deployment:** `GET https://mobile-mechanic.yorkstead.com` → HTTP `200`, serving `dpl_CR5EH4xLvk6yoYVwSD3MeL1Hz3Mi` built from `yorkstead/mobile-mechanic@main` (`864afa20ccd8925f08d14d189ab8136d5307b7d5`).
- **Protection & Env:** SSO protection `all_except_custom_domains`; **0 project env vars** configured; team-level Neon & Supabase integrations exist but are **not** linked to this project.
- **GitHub Visibility:** Currently **`public`** (`isPrivate: false`); target posture is **`private`** (separate owner-approved operational action before pilot data/credentials).

### Technical Gotchas to Remember in PR 2b+
1. **Explicit `APP_MODE` required:** `parseRuntimeConfig()` throws `RuntimeConfigError` if `APP_MODE` is missing, empty, or invalid — every deployment (Vercel, Docker, CI) MUST explicitly set `APP_MODE` (`public-demo`, `client-demo`, `production`, or `self-hosted`).
2. **Next.js 16 `next typegen`:** `src/app/layout.tsx` uses generated `LayoutProps`; `bun run typecheck` runs `next typegen && tsc --noEmit` so clean checkouts and CI pass before `next build`.
3. **Next.js 16 `cacheComponents: true` & `partialPrefetching: true`:** Dynamic routes reading cookies/sessions, headers, tokens, or live DB rows must wrap dynamic reads in `<Suspense>` / avoid `export const dynamic = "force-dynamic"` (incompatible with `cacheComponents`).
4. **Variable Google Fonts:** `Geist` and `Geist_Mono` in `src/app/layout.tsx` omit static `weight` arrays so Google Fonts serves the variable `wght@100..900` stylesheet (explicit static weight lists returned HTTP 400).
5. **PostgreSQL `btree_gist` & `occupied_range`:** Deferred to **PR 3** migration when `appointments` is introduced. Store computed UTC `occupied_end_at` and define `occupied_range` as `tstzrange GENERATED ALWAYS AS (tstzrange(start_at, occupied_end_at, '[)')) STORED` to avoid PostgreSQL `STABLE` interval addition inside generated columns. Verify `btree_gist` on both Neon and local `postgres:16-alpine`.
6. **Tenant-scoped demo reset (`PR 2b+`):** `PR 2a` intentionally ships zero HTTP reset route and zero global `TRUNCATE`. Every future PR adding tenant-scoped tables MUST add `tx.delete(table).where(eq(table.tenantId, targetTenantId))` in child-to-parent order inside `resetDemoDatabase()`. `POST /api/demo/reset` is wired in `PR 2b` once Better Auth sessions + `tenant_memberships` exist and must pass `{ isDemoMode: true, actorUserId, tenantId, role: "owner", source: "authenticated_session" }`.
7. **Neon driver note:** `src/db/index.ts` uses `Pool` from `@neondatabase/serverless` (`drizzle-orm/neon-serverless`) to preserve interactive transaction support (`db.transaction(...)` / `SELECT ... FOR UPDATE`). Test against an isolated Neon dev branch once provisioned/authorized in a later phase.
8. **Dedicated deployment posture:** Keep `tenant_id` defense-in-depth on every business table; do NOT introduce shared SaaS administration, multi-tenant control planes, or Stripe Connect in v1.
9. **Bun version:** Use `bun@1.4.5` (installed in `$HOME/.bun/bin` on this devbox; pinned in `package.json` and `.github/workflows/ci.yml`).

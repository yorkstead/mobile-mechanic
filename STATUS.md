# Active Milestone: Phase A — Canonical Specification & Implementation Plan (YS-MM-001)

- **Branch:** `spec/ys-mm-001` (base `main` @ `864afa20ccd8925f08d14d189ab8136d5307b7d5`)
- **Spec:** [`spec.md`](spec.md)
- **Current Blocker:** Awaiting owner (Brandon York) review & merge approval of PR 1 and explicit authorization before starting Phase B implementation.
- **Next Step:** Owner reviews PR 1, approves separate operational actions (repo visibility → `private`, Phase B guardrail-protected config/package changes), and explicitly authorizes PR 2a/2b (or PR 2) on a new short-lived feature branch.

---

## Proposed PR Boundaries (Planning Only — PRs 2–6 Not Yet Authorized)

| PR | Scope | Authorization Status |
| --- | --- | --- |
| **PR 1** | Canonical specification (`spec.md`) and implementation plan (`STATUS.md`) | **Authorized (Phase A — docs only)** |
| **PR 2** | Application foundation, database schema/migrations, Better Auth, security primitives, abstractions, CI | Planning boundary only — **not authorized** |
| **PR 3** | Customer booking flow, abuse protection, slot engine, mechanic scheduling & `Today` agenda | Planning boundary only — **not authorized** |
| **PR 4** | Jobs workspace, customers, multi-vehicle history, diagnostics, versioned estimates & approvals | Planning boundary only — **not authorized** |
| **PR 5** | Work documentation, private photos, invoicing, Stripe Hosted Checkout + webhooks, job economics (`Money`) | Planning boundary only — **not authorized** |
| **PR 6** | Demo workflows & outbox, exports, mobile E2E pilot rehearsal, backup/restore drill, security hardening | Planning boundary only — **not authorized** |

> **Recommended PR 2 split if diff grows too large for clean review:**
> - **PR 2a (Core Runtime & Database):** Guardrail-approved config (`package.json`, `next.config.ts`, `drizzle.config.ts`, `.env.example`), `src/config/runtime.ts`, `src/db/index.ts`, normalized `src/db/schema.ts` + initial generated migration (including `btree_gist` exclusion constraint), `src/db/reset-demo.ts` + `403`-guarded `/api/demo/reset`, `/api/health`, and `.github/workflows/ci.yml`.
> - **PR 2b (Auth, Security & Provider Abstractions):** Better Auth PostgreSQL session wiring + `/login` + owner bootstrap CLI, `requireMechanicSession()` & `tenant_id` scoping helpers, SHA-256 purpose-specific `customer_access_tokens` service, append-only `audit_events` logger, `rate_limit_buckets` helper, `StorageProvider` (`vercel_blob` + `local_fs`), `EmailProvider` (`resend` + `smtp` + `demo_outbox`), and security unit/integration tests.

---

## Separate Owner-Approved Operational Actions (Outside Phase A)

- [ ] **GitHub Repository Visibility:** Change `yorkstead/mobile-mechanic` from `public` (`isPrivate: false`) to **`private`** before introducing any pilot data, credentials, or production integrations. *(Do NOT change during Phase A.)*
- [ ] **Phase B Guardrail-Protected Files (`AGENTS.md` §Mandatory Guardrails):** Explicitly authorize updates to `package.json` (rename from `yorkstead-starter`, add runtime/dev dependencies & `typecheck`/`db:*` scripts), `next.config.ts` (add `output: "standalone"` for Docker parity), `drizzle.config.ts`, and `.env.example`.
- [ ] **Bun Toolchain Alignment:** Confirm whether to align devbox `bun 1.2.14` or `package.json` `"packageManager": "bun@1.4.5"` before modifying `bun.lock`.
- [ ] **Cloud Environment Provisioning (when ready):** Link dedicated Neon Postgres instance(s), private Blob storage, Resend credentials, and mechanic-owned Stripe credentials per deployment. Configure `mobile-mechanic.yorkstead.com` Vercel env vars strictly for `public-demo` only when authorized.

---

## Phased Task Checklist

Execute **one unchecked task at a time** on a short-lived feature branch once the corresponding PR phase is authorized by the owner.

### PR 1 — Phase A: Baseline, Canonical Specification & Plan *(Authorized)*
- [x] **Task 1.1:** Read-only inspection of repository tree, GitHub metadata, Vercel team/project/domain mapping, and live `https://mobile-mechanic.yorkstead.com` response.
  - *Depends on:* None
  - *Acceptance Criteria:* Exact commit SHA, Vercel project ID, domain verification status, env var count, and missing starter files documented accurately.
- [x] **Task 1.2:** Update canonical `spec.md` with full YS-MM-001 specification (dedicated deployment delivery model + `tenant_id` defense-in-depth, workflows, 5-tab navigation, normalized schema, state machines, Better Auth & token security, private storage, Stripe abstraction & idempotency, contribution formulas, 4-mode isolation, 10 exception scenarios, backups/exports, governance actions, and acceptance gates).
  - *Depends on:* Task 1.1 + Owner Phase A authorization
  - *Acceptance Criteria:* Zero parallel spec files created; all required YS-MM-001 sections and approved decisions reflected with no identifying pilot PII.
- [x] **Task 1.3:** Update canonical `STATUS.md` with PR 1–6 boundaries, optional PR 2a/2b split, dependencies, mode checks, acceptance criteria, and corrected handoff notes; prepare PR 1 against `main`.
  - *Depends on:* Task 1.2
  - *Acceptance Criteria:* Only `spec.md` and `STATUS.md` modified on `spec/ys-mm-001`; documentation consistency checks pass; PR 1 opened and halted awaiting owner approval.

### PR 2 — Phase B: Foundation, Database, Auth, Security & CI *(Not Authorized)*
- [ ] **Task 2.1 (PR 2a):** Apply owner-approved updates to `package.json`, `next.config.ts` (`output: "standalone"`), `drizzle.config.ts`, and `.env.example`, and add `.github/workflows/ci.yml` (`tsc`, `lint`, `test`, `build`).
  - *Depends on:* PR 1 merged + explicit owner guardrail approval for protected files & `bun add`
  - *Mode Check:* Verify scripts/env template cover all 4 `APP_MODE` values with zero committed secrets.
  - *Acceptance Criteria:* `bun run typecheck`, `bun run lint`, `bun test`, and `bun run build` produce `.next/standalone/server.js`.
- [ ] **Task 2.2 (PR 2a):** Implement Zod-validated `src/config/runtime.ts`, dual-driver `src/db/index.ts` (`@neondatabase/serverless` + `pg`), and `GET /api/health`.
  - *Depends on:* Task 2.1
  - *Mode Check:* Startup guard rejects `sk_live_...` keys in `public-demo` and `client-demo`.
  - *Acceptance Criteria:* Unit tests verify all 4 modes, live-key rejection in demo modes, driver switching, and `/api/health` returning minimal DTO without secrets.
- [ ] **Task 2.3 (PR 2a):** Define normalized Drizzle schema in `src/db/schema.ts` (all tables from `spec.md` §4.2, including `tenant_id`, integer cents/bps/milli, `btree_gist` exclusion constraint on `appointments`, append-only event tables, unique `(provider, provider_event_id)` on `payment_events`) and generate initial migration (`bunx drizzle-kit generate`).
  - *Depends on:* Task 2.2
  - *Mode Check:* Standard PostgreSQL 16 types compatible with both Neon and local Docker Postgres; do NOT run `drizzle-kit push/migrate` without explicit confirmation & local DB check.
  - *Acceptance Criteria:* Generated SQL includes `btree_gist`, exclusion constraint `WHERE (status IN ('confirmed', 'in_progress'))`, check constraints, and all required indexes.
- [ ] **Task 2.4 (PR 2a):** Implement `src/db/reset-demo.ts` and `POST /api/demo/reset` with strict server-side `isDemoMode` check.
  - *Depends on:* Task 2.3
  - *Mode Check:* Returns HTTP `403` in `production` and `self-hosted`; works only in `public-demo` / `client-demo`.
  - *Acceptance Criteria:* Truncate/seed covers every schema table with fictional zero-PII data; automated tests prove `403` in non-demo modes.
- [ ] **Task 2.5 (PR 2b):** Integrate Better Auth with PostgreSQL-backed sessions, `/login` (with one-click demo mechanic sign-in in demo modes via real session flow), owner bootstrap script (public signup disabled), and `requireMechanicSession()` / `tenant_id`-scoped repo helpers.
  - *Depends on:* Task 2.3
  - *Mode Check:* HTTP-only secure cookies; demo sign-in disabled in `production` / `self-hosted`.
  - *Acceptance Criteria:* Unauthenticated access redirects/returns `401`; cross-tenant resource lookup tests return `404`/denied.
- [ ] **Task 2.6 (PR 2b):** Implement `customer_access_tokens` service (256-bit CSPRNG, SHA-256 hash only, purpose scopes, TTL, revocation), append-only `audit_events` logger, bounded Postgres `rate_limit_buckets` helper, `StorageProvider` (`vercel_blob` private + `local_fs` traversal-safe), and `EmailProvider` (`resend` + `smtp` + `demo_outbox`).
  - *Depends on:* Task 2.5
  - *Mode Check:* `demo_outbox` makes zero network calls in demo modes; storage never exposes public object URLs.
  - *Acceptance Criteria:* Unit tests cover token forgery/expiry/revocation/wrong-purpose denial, path-traversal rejection, magic-byte MIME validation, rate-limit window bounds, and zero raw token logging.

### PR 3 — Phase C: Customer Booking & Mechanic Scheduling *(Not Authorized)*
- [ ] **Task 3.1:** Build Business **Settings** (`/app/settings`) for identity, `src/theme` layered/full branding, service area, working hours, blocked dates/times, service offerings/durations, rates (labor, diagnostic including `$0` + credit toggle, travel, direct labor cost rate), and tax settings.
  - *Depends on:* PR 2 merged
  - *Mode Check:* Uses `resolveCustomerTheme()` WCAG contrast check; zero hardcoded client names.
  - *Acceptance Criteria:* Changes persist per `tenant_id` and immediately update branded booking page theme and slot availability.
- [ ] **Task 3.2:** Implement deterministic slot availability engine (IANA timezone rules, offerings duration, buffer minutes, `availability_blocks`, confirmed `appointments`) and optional `.ics` generator (`ics_uid`, `ics_sequence`).
  - *Depends on:* Task 3.1
  - *Mode Check:* Pure domain module with DST boundary tests.
  - *Acceptance Criteria:* Zero past/blocked/overlapping slots returned; `.ics` exports cleanly for confirmed and rescheduled appointments.
- [ ] **Task 3.3:** Build standalone public booking pages (`/`, `/book`, `/book/[slug]`) with honeypot, DB rate limiter, optional Turnstile verification, optional intake photos (magic-byte verified private upload), and `booking_status` customer link creation (`/c/[token]`).
  - *Depends on:* Task 3.2
  - *Mode Check:* Fictional branding + demo notice in demo modes; zero outbound emails in demo modes.
  - *Acceptance Criteria:* Customer completes diagnostic or known-repair request without an account on `375px` viewport; spam honeypot/rate-limit/invalid-photo tests pass; expired/revoked `/c/[token]` denies access with neutral state.
- [ ] **Task 3.4:** Build **Today** (`/app/today`) and **Schedule** (`/app/schedule`) with pending request queue, competing-request conflict badges, confirm/decline/reschedule actions wrapped in DB exclusion transaction (`23P01` → `409 Conflict`), cancel, and no-show handling.
  - *Depends on:* Task 3.3
  - *Mode Check:* All writes audited in `audit_events` and scoped to `session.tenantId`.
  - *Acceptance Criteria:* Concurrent double-confirm test confirms exactly one winner and `409 Conflict` for the loser; cancel/no-show frees slot for rebooking.

### PR 4 — Phase D: Jobs, Customers, Vehicles, Estimates & Approvals *(Not Authorized)*
- [ ] **Task 4.1:** Build **Customers** (`/app/customers`, `/app/customers/[customerId]`) with multi-vehicle management (year/make/model/trim/VIN/plate/mileage/engine notes) and chronological service history.
  - *Depends on:* PR 3 merged
  - *Mode Check:* Tenant-scoped search and queries; zero cross-tenant ID enumeration.
  - *Acceptance Criteria:* Multiple vehicles attach cleanly to one customer; VIN normalized uppercase; past jobs appear chronologically per vehicle.
- [ ] **Task 4.2:** Build **Jobs** (`/app/jobs`, `/app/jobs/[jobId]`) supporting both `diagnostic_first` and `known_repair` state machines (`spec.md` §5.2), diagnostic fee/waiver/credit toggle, and internal vs. customer-visible notes.
  - *Depends on:* Task 4.1
  - *Mode Check:* Customer-facing DTOs strictly strip internal notes and cost fields.
  - *Acceptance Criteria:* Invalid state transitions rejected server-side; diagnostic terms acceptance logged to `approval_events`.
- [ ] **Task 4.3:** Build versioned Estimates (`draft` → immutable `sent` snapshot + `snapshot_sha256`), `v+1` revision creation superseding prior versions & revoking prior tokens, and `/c/[token]` exact-version customer approval/decline/revision-request flow.
  - *Depends on:* Task 4.2
  - *Mode Check:* `estimated_unit_cost_cents` never sent to customer DTO; `Cache-Control: private, no-store` + `Referrer-Policy: no-referrer` + `X-Robots-Tag: noindex`.
  - *Acceptance Criteria:* Approving stale/superseded/expired/wrong-hash version fails; approving exact current version appends immutable `approval_events` row; sending `v2` invalidates `v1` approval for changed work.

### PR 5 — Phase E: Work Docs, Invoicing, Stripe Payments & Profitability *(Not Authorized)*
- [ ] **Task 5.1:** Build work documentation inside Job Detail: private photo upload/viewer via `/api/files/[attachmentId]`, time entries (snapshotting `hourly_cost_rate_cents_snapshot`), parts/travel/other direct expenses with receipt attachment, and completion summary.
  - *Depends on:* PR 4 merged
  - *Mode Check:* Works identically against `vercel_blob` (private) and `local_fs` (`/data/photos`).
  - *Acceptance Criteria:* Unauthenticated or wrong-tenant/wrong-token requests to `/api/files/[attachmentId]` fail; no public blob URLs emitted; zero-duration or negative expenses rejected.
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

### PR 6 — Phase F: Demo Workflows, Exports, Pilot Testing & Hardening *(Not Authorized)*
- [ ] **Task 6.1:** Finalize realistic fictional seed/reset data (`public-demo` & `client-demo`), authenticated Demo Outbox viewer in Settings, PWA `manifest.ts`, and `ContactYorksteadButton` visibility rules.
  - *Depends on:* PR 5 merged
  - *Mode Check:* `public-demo` & `client-demo` clearly labeled with zero real PII and zero outbound network calls; hidden in `production`/`self-hosted`.
  - *Acceptance Criteria:* Reset restores clean full-story fictional shop covering both workflows, versioned estimate, partial invoice, paid job, and pending request.
- [ ] **Task 6.2:** Implement formula-injection-safe CSV/JSON exports (`/api/exports/[kind]` for `customers`, `jobs`, `invoices`, `economics`).
  - *Depends on:* Task 5.4
  - *Mode Check:* Mechanic session required; `tenant_id`-scoped; economics export includes exclusion disclosure.
  - *Acceptance Criteria:* Tests confirm `=`, `+`, `-`, `@` payloads are neutralized in CSV output.
- [ ] **Task 6.3:** Complete full mobile viewport (`375px–430px`) E2E rehearsal, security audit suite (cross-tenant denial, forged/expired/revoked links, CSP/headers, `403` demo reset in prod/self-hosted), and backup/restore drills (Neon + Docker Postgres/`/data/photos`) with dated evidence.
  - *Depends on:* Tasks 6.1, 6.2 + repo visibility flipped to `private` prior to any pilot data/credentials
  - *Mode Check:* Rehearse both `public-demo` and containerized `self-hosted` (`docker compose`).
  - *Acceptance Criteria:* All `spec.md` §12 acceptance gates checked with exact-head CI evidence; ready for owner go/no-go review.

---

## Handoff Notes (For Next Agent)

### Corrected Repository Baseline (`main` @ `864afa20ccd8925f08d14d189ab8136d5307b7d5`)
- **Starter-doc correction:** Prior `STATUS.md` incorrectly stated that `src/config/runtime.ts` and `src/db/index.ts` were already initialized. Verified on `main`: `src/config/runtime.ts`, `src/db/index.ts`, `src/db/schema.ts`, `src/db/reset-demo.ts`, `drizzle.config.ts`, `.env.example`, and `/api/health` **do not exist yet** and must be created in PR 2.
- **Actually present on `main`:** Next.js `16.5.1`, React `19.3.1`, Tailwind v4, `src/theme/*`, `src/components/*`, starter `src/app/page.tsx`, `Dockerfile`, `docker-compose.yml`, `tests/theme.test.ts` (8/8 passing). `package.json` is still named `"yorkstead-starter"`.

### Verified Vercel & Domain Baseline (Read-Only, Unchanged in Phase A)
- **Team:** `yorkstead` (`team_XI1IATFyIjpgaeG0p5De46v5`, Pro)
- **Project:** `mobile-mechanic` (`prj_evcSOXpeNe9TlzAFNW6ltb2kuD0O`, Next.js, Node `26.x`, Fluid Compute, `iad1`)
- **Custom Domain:** `mobile-mechanic.yorkstead.com` (`verified: true`, `misconfigured: false`, Cloudflare DNS A records `64.29.17.1` / `64.29.17.65`)
- **Live Deployment:** `GET https://mobile-mechanic.yorkstead.com` → HTTP `200`, serving `dpl_CR5EH4xLvk6yoYVwSD3MeL1Hz3Mi` built from `yorkstead/mobile-mechanic@main` (`864afa20ccd8925f08d14d189ab8136d5307b7d5`).
- **Protection & Env:** SSO protection `all_except_custom_domains`; **0 project env vars** configured; team-level Neon & Supabase integrations exist but are **not** linked to this project.
- **GitHub Visibility:** Currently **`public`** (`isPrivate: false`); target posture is **`private`** (separate owner-approved operational action before pilot data/credentials).

### Technical Gotchas to Remember in Phase B+
1. **`next.config.ts` vs `Dockerfile`:** `next.config.ts` lacks `output: "standalone"`, which `Dockerfile` copies (`.next/standalone`). Update `next.config.ts` in PR 2a with owner approval.
2. **Next.js 16 `cacheComponents: true` & `partialPrefetching: true`:** Dynamic routes reading cookies/sessions, headers, tokens, or live DB rows must wrap dynamic reads in `<Suspense>` / opt out of static caching cleanly to prevent build errors and cross-request leakage.
3. **Bun version mismatch:** `package.json` declares `"packageManager": "bun@1.4.5"`, while this devbox runs `bun 1.2.14`. Verify before regenerating `bun.lock`.
4. **PostgreSQL `btree_gist`:** Initial migration must enable `btree_gist` so the GiST `EXCLUDE` constraint on `appointments(tenant_id, slot_range)` succeeds on both Neon and local `postgres:16-alpine`.
5. **No `node_modules` in baseline devbox:** Phase A left dependencies untouched (`bun test` runs zero-dependency `tests/theme.test.ts`). `tsc`, `eslint`, and `next build` begin executing in PR 2 once dependency install is authorized.

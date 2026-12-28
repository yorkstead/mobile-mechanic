# Project Specification: Mobile Mechanic OS (YS-MM-001)

- **Project:** Mobile Mechanic OS (`YS-MM-001`)
- **Owner:** Brandon York (sole authority for scope, approvals, merges, and production deployments)
- **Engineering Orchestrator:** Antigravity (Gemini Neon)
- **Source Handoff:** `YS-MM-001 | Solo Mobile Mechanic MVP` (2026-12-18) + Phase A Authorization (2026-12-28)
- **Repository:** `yorkstead/mobile-mechanic` (baseline commit `864afa20ccd8925f08d14d189ab8136d5307b7d5` on `main`)
- **Designated Public Demo Domain:** `https://mobile-mechanic.yorkstead.com` (future `public-demo` environment using fictional business and customer data; unchanged during Phase A)
- **Specification Status:** Phase A draft for PR 1 review — documentation only, **not authorization to implement or deploy**

---

## Delivery Model & Architectural Posture

- **Dedicated deployment per paying mechanic.** Yorkstead maintains one common application codebase in this repository, configured per deployment via environment variables and tenant configuration rows.
  - Each paying mechanic receives:
    - An independently deployed application instance.
    - A dedicated PostgreSQL database (Neon in `production`, local/containerized PostgreSQL 16 in `self-hosted`).
    - Independent authentication, user accounts, and customer records.
    - Their own Stripe account credentials (no shared platform merchant account).
    - Independent private storage, transactional email configuration, and backups.
    - Configurable business identity, branding (`src/theme`), rates, working hours, tax settings, and service area.
- **Tenant-scoped defense-in-depth.** Every business-domain table MUST carry a non-null `tenant_id` column and every repository query/mutation MUST enforce tenant scoping using a server-verified `tenantId` (from the authenticated session or resolved customer token / public tenant slug). This protects against accidental scope leakage and preserves future compatibility without introducing multi-tenant SaaS complexity today.
- **Explicit v1 exclusions from delivery model:** No shared SaaS self-serve onboarding, no shared SaaS administration, no multi-tenant admin control plane or cross-tenant super-admin UI, and no Stripe Connect in v1.

---

## 1. Operational Problem, Core Users & v1 Boundaries

### 1.1 Operational Problem
Independent solo mobile mechanics run field service operations from a phone and van—juggling inbound texts/calls, open time slots, vehicle histories, diagnostic visits, estimate revisions, jobsite photos, parts/travel costs, and payment collection. Manual threads lead to double-bookings, undocumented scope changes, forgotten expenses, unverified payment status, and zero visibility into whether a job actually made money per hour worked.

Mobile Mechanic OS replaces ad-hoc texts, spreadsheets, and paper work orders with a single phone-first operating dashboard for the mechanic and account-free, secure-link interactions for customers.

### 1.2 Core Users
| User | Access Model | Primary Needs |
| --- | --- | --- |
| **Solo Mobile Mechanic (Owner/Operator)** | Authenticated (`Better Auth` email/password, PostgreSQL-backed HTTP-only session); mobile-first web/PWA | Review & confirm requests, prevent double-bookings, record diagnostics & vehicle history, send versioned estimates, log work/photos/time/costs, issue invoices & track verified payments, inspect job contribution & export records |
| **Customer** | No account required; standalone branded booking page + expiring, revocable, purpose-specific secure links (`/c/[token]`) | Request an open slot with vehicle/symptom details and optional photos, view appointment status, approve or decline an exact estimate version, pay an invoice via Stripe Hosted Checkout, view/save payment receipt |

### 1.3 Launch Scope (v1)
1. **Business configuration:** Identity, layered/full branding via `src/theme`, service area description/ZIPs, working hours, blocked dates/times, service offerings & durations, labor/diagnostic/travel rates, configurable direct labor cost rate, tax settings, and payment account status.
2. **Public branded booking:** Mobile-first intake page capturing customer contact details, vehicle details (optional VIN/mileage), service type (`diagnostic` or `known_repair`), symptoms, service address, optional photos, and proposed available slot, protected by honeypot, bounded DB-backed rate limiting, and optional Cloudflare Turnstile.
3. **Scheduling & conflict prevention:** Customer self-service slot request against visible availability; mechanic confirms, declines, or reschedules; database-level exclusion constraint prevents overlapping confirmed/in-progress appointments; optional `.ics` calendar file export for confirmed appointments.
4. **Customers & vehicle history:** Multiple vehicles per customer, VIN entry, mileage tracking, service notes, and longitudinal job history per vehicle.
5. **Versioned estimates & explicit approvals:** Itemized parts, labor, diagnostic fee (optional, configurable including `$0`, optional credit/waiver toward approved repair), travel fee, and taxes; immutable version snapshots once sent; secure-link authorization bound to exact version; revised scope creates a new version requiring renewed customer approval.
6. **Work documentation:** Internal and customer-facing notes, private before/during/after photos, time entries, parts/travel/other direct expenses, and completion record.
7. **Invoices, hosted checkout & verified reconciliation:** Issue immutable invoices from approved scope (plus optional diagnostic fee/credit rules), Stripe Hosted Checkout link (mechanic's own Stripe account; zero card data collected in app), verified raw-body webhook handling, idempotent event processing, partial payment/refund balance tracking, and receipts.
8. **Deterministic job economics:** Integer-cent job contribution and contribution-per-hour calculations comparing realized vs. projected values, explicitly distinguished from accounting net profit.
9. **Operational essentials:** Better Auth sessions, `tenant_id` defense-in-depth, expiring/revocable purpose-specific customer tokens, private storage abstraction, Resend/SMTP/Demo Outbox email abstraction, append-only audit events, CSV/JSON exports, `/api/health`, backup & restore runbook evidence, and 4-mode isolation (`public-demo`, `client-demo`, `production`, `self-hosted`).

### 1.4 Explicitly Deferred (Out of Scope for v1)
- Multi-technician scheduling, dispatch, or team roles/permissions.
- Shared multi-tenant SaaS self-serve onboarding, shared SaaS administration, multi-tenant admin control plane, cross-tenant super-admin UI, and Stripe Connect.
- Two-way Google/Apple/Outlook calendar synchronization (internal rules + `.ics` export only in v1).
- Upfront payment holds / card-on-file capture at booking time.
- AI voice notes or automated transcription.
- Automated SMS reminders, two-way SMS inbox, or marketing campaigns.
- VIN camera/barcode scanning.
- Offline mutation queuing or background conflict sync.
- Multi-stop route optimization or live GPS tracking.
- Parts inventory management or live supplier/distributor catalog integrations.
- Advanced double-entry accounting, general ledger, payroll, or tax filing.
- Native iOS/Android apps (responsive mobile-first web/PWA only).
- Full customer login portal or password-based customer accounts.

---

## 2. Mechanic & Customer Workflows

### 2.1 Diagnostic-First Workflow
1. Customer visits the branded booking page, selects the diagnostic service offering, chooses an open slot, submits contact/vehicle/address/symptom details and optional photos (no account required).
2. System creates a `service_request` (`pending_review`), an `appointment` (`requested`), a linked `job` (`diagnostic_requested`, `workflow_type = 'diagnostic_first'`), a `booking_status` secure token, and queues a confirmation/acknowledgment notification.
3. Mechanic reviews the request in **Today** or **Schedule**:
   - **Confirm:** Atomically transitions appointment to `confirmed` (guarded by Postgres exclusion constraint), marks request `confirmed`, transitions job to `scheduled`, and sends a confirmation email (with optional `.ics` attachment) and `booking_status` link. Competing `requested` appointments overlapping the confirmed slot are flagged for mechanic follow-up.
   - **Decline / Reschedule:** Mechanic records a reason or proposes a new available slot; customer receives an updated `booking_status` link.
4. If the business charges a diagnostic fee (`> 0`), the mechanic records or sends the diagnostic terms/acknowledgment before or at arrival (no upfront card hold at booking).
5. Mechanic arrives (`in_progress`), performs diagnosis, records mileage, diagnostic notes, private photos, time entries, and any travel/direct costs (`diagnosing`).
6. Mechanic builds an itemized repair estimate (`v1`) specifying parts, labor, diagnostic fee (with optional credit/waiver toggle toward approved repair), travel fee, and tax, then transitions it to `sent` (freezing an immutable snapshot) and issues an `estimate_approval` secure link.
7. Customer opens `/c/[token]`, reviews the exact itemized snapshot (`v1`), and either **approves** (capturing typed name, consent checkbox, timestamp, IP/user-agent hash, and `snapshot_sha256`), **declines**, or **requests revision**.
8. If scope changes during work (e.g., extra part or labor discovered), the mechanic creates estimate `v2` referencing `parent_estimate_id = v1`. Sending `v2` **supersedes** `v1`, revokes the prior approval link, invalidates prior authorization for the changed scope, and requires renewed explicit approval on `v2` before performing the additional work.
9. Mechanic performs approved work, documents completion notes, photos, actual time entries, and actual parts/travel/other direct expenses (`ready_to_invoice`).
10. Mechanic issues an invoice (`issued`, immutable snapshot) applying any approved diagnostic-fee credit rule, generates a Stripe Hosted Checkout session (or simulated checkout in demo modes), and sends an `invoice_payment` secure link.
11. Customer completes payment on Stripe's hosted page. Invoice balance updates **only** from a verified webhook event (or simulated demo completion / explicitly audited manual cash/check entry). Receipt link (`receipt`) becomes available once payment is verified.
12. Once balance is settled (or explicitly closed with balance/write-off note), mechanic closes the job (`closed`) and deterministic job economics are finalized.

### 2.2 Known-Repair Workflow
1. Customer selects a defined repair service offering (e.g., brake pads, battery replacement, alternator) and an open slot, entering vehicle/contact/address details and optional photos.
2. Mechanic reviews request, verifies vehicle/scope feasibility, and confirms, declines, or proposes a reschedule.
3. Mechanic prepares and sends an itemized estimate (`v1`) via `estimate_approval` link. Customer approves exact version `v1`. (If inspection on arrival reveals different scope, mechanic creates and sends `v2` requiring renewed approval before extra work proceeds.)
4. Mechanic documents work, photos, time entries, and parts/travel expenses.
5. Mechanic issues invoice, customer pays via hosted checkout link, verified webhook updates balance, receipt is issued, and job closes with finalized economics.

### 2.3 Mechanic Daily Operating Loop
1. Open **Today** on phone -> clear overdue confirmations, confirm/reschedule pending requests, view chronological confirmed stops with address tap-to-navigate links, diagnostic vs. known-repair badges, and pending approvals/unpaid balances.
2. Tap into a **Job** -> start/complete visit, log photos/notes/time/expenses, send or revise estimates, issue invoice, verify payment status, inspect contribution.
3. Weekly/monthly review in **Money** -> compare realized vs. projected contribution, contribution per hour, unpaid receivables, and download CSV/JSON exports.

---

## 3. Navigation, Routes & Mobile-First / PWA Requirements

### 3.1 Top-Level Mechanic Navigation (Exact 5 Destinations)
All secondary job artifacts (**estimates, invoices, payments, photos, time entries, expenses, notes, and per-job economics**) live inside **Job Detail** (`/app/jobs/[jobId]`), never as extra top-level navigation tabs.

| Nav Item | Route(s) | Purpose |
| --- | --- | --- |
| **Today** | `/app/today` | Default post-login mobile landing screen: pending booking requests needing action, today's confirmed agenda, awaiting-approval estimates, unpaid/partial invoices, quick action buttons |
| **Jobs** | `/app/jobs`, `/app/jobs/[jobId]` | Searchable/filterable job list by status & workflow type; unified job workspace with tabs/sections for Overview/Vehicle, Notes & Photos, Time & Costs, Estimates (version history + approvals), Invoice & Payments, and Job Economics |
| **Schedule** | `/app/schedule` | Day/week agenda, pending request review queue with conflict indicators, working hours & blocked dates shortcut, `.ics` export for confirmed appointments |
| **Customers** | `/app/customers`, `/app/customers/[customerId]` | Customer directory, contact info, multiple vehicles per customer (year/make/model/trim/VIN/mileage/engine notes), full chronological service history across vehicles |
| **Money** | `/app/money` | Realized vs. projected job contribution summaries, contribution/hour breakdown, unpaid invoice balances, payment event audit summary, accounting-exclusion disclosure, CSV/JSON export controls |
| **Settings** *(secondary header/profile menu)* | `/app/settings` | Business identity, service area, Yorkstead `src/theme` customer branding (`layered` / `full`), working hours, blocked times, service offerings/durations, labor/diagnostic/travel rates, default direct labor cost rate, tax rate, Stripe/email/storage configuration status, Demo Outbox viewer & guarded Demo Reset button (demo modes only) |

### 3.2 Public, Customer & Auth Routes
| Route | Auth | Purpose |
| --- | --- | --- |
| `/` | Public | Default tenant branded landing page with booking entry point (and subtle mechanic sign-in link). In `public-demo` / `client-demo`, clearly shows demo banner and fictional business branding. |
| `/book`, `/book/[slug]` | Public | Standalone branded booking flow (`/` resolves default configured tenant in dedicated deployments; `/book/[slug]` matches tenant slug explicitly for defense-in-depth and future compatibility). |
| `/c/[token]` | Secure Token | Purpose-routed, account-free customer view (`booking_status`, `estimate_approval`, `invoice_payment`, `receipt`). Rejects unknown, malformed, expired, revoked, or wrong-purpose tokens with a neutral non-leaking state. |
| `/login` | Public | Better Auth mechanic sign-in (email + password). In `public-demo` / `client-demo`, offers a one-click demo mechanic sign-in that creates a real server-side PostgreSQL session for the seeded demo mechanic (never bypasses auth middleware). |
| `/api/health` | Public (minimal DTO) | Container/deployment health check matching `Dockerfile` (`GET /api/health`); verifies process liveness and DB connectivity without exposing secrets, env values, or stack traces. |
| `/api/webhooks/stripe` | Provider Signature | Raw-body verified Stripe webhook endpoint for payment reconciliation (`payment_events` dedupe). |
| `/api/files/[attachmentId]` | Mechanic Session or Valid Customer Token | Authorized streaming route for private photos/attachments (never raw public object URLs). |
| `/api/exports/[kind]` | Mechanic Session | Tenant-scoped CSV/JSON export (`jobs`, `economics`, `invoices`, `customers`) with formula-injection protection. |
| `/api/demo/reset` | Authenticated Demo Owner Session + `isDemoMode` *(PR 2b+)* | Truncates and re-seeds fictional demo data. MUST verify server-side `isDemoMode === true`, verified Better Auth session (`401` if unauthenticated), `tenant_memberships.role === 'owner'` on the target demo tenant (`403` otherwise), and CSRF/origin + rate limit + audit log. MUST return HTTP `403` in `production` / `self-hosted`. **`APP_MODE` or any client-supplied/explicit demo flag alone NEVER grants reset permission.** |

### 3.3 Mobile-First, PWA & Visual System Requirements
- **Primary viewport target:** `375px–430px` phone screens (one-hand field use), scaling cleanly to tablet and desktop.
- **Navigation chrome:** Fixed bottom tab bar with the 5 top-level destinations on viewports `< lg`, collapsing to a compact top/side rail on desktop.
- **Touch targets & legibility:** Minimum `44×44px` interactive controls, sticky primary action bars inside booking/estimate/job detail flows, high-contrast status pills, `tabular-nums` on all prices/hours/VINs.
- **PWA baseline:** Web app manifest (`src/app/manifest.ts`) using configured business name/app icon, standalone display metadata, Apple touch icon, and existing `src/app/icon.*` assets. Offline editing/sync is explicitly out of scope for v1.
- **Visual tokens & branding:** Reuse `src/theme` (`YORKSTEAD_PALETTE`, `resolveCustomerTheme()`, `renderCustomerThemeCss()`) and `src/components/app-shell.tsx` patterns. All customer-supplied primary/accent colors must pass WCAG AA `4.5:1` contrast validation. Never hardcode client names, logos, or industry terms into shared components.
- **Next.js 16 compatibility:** Existing `next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`. All dynamic routes reading cookies/sessions, headers, search params, tokens, or live DB records MUST opt into explicit dynamic rendering with `<Suspense>` boundaries to prevent build-time prerender failures and cross-request data caching leaks.

---

## 4. Normalized Data Model & Tenant Ownership (Drizzle ORM / PostgreSQL)

### 4.1 Schema Conventions
- **Compatibility:** Standard PostgreSQL 16 types compatible with both `@neondatabase/serverless` (`DB_DRIVER=neon`) and `pg` (`DB_DRIVER=postgres`).
- **Extension requirement:** `btree_gist` PostgreSQL extension MUST be enabled in the **PR 3** migration when `appointments` is introduced for database-level appointment overlap prevention (no unused extension in PR 2a). Verify Neon and local `postgres:16-alpine` support before migration execution in PR 3.
- **Monetary values:** Integer cents (`integer` / `bigint`), suffix `_cents` (never `float` / `numeric` arithmetic in JS). Tax rates stored in integer basis points (`tax_rate_bps`, e.g., `825` = `8.25%`).
- **Quantities & durations:** Line quantities stored as integer thousandths (`qty_milli`, e.g., `1500` = `1.5`), time entries stored as integer `duration_minutes` (`>= 1`).
- **Timestamps:** `timestamptz` stored in UTC; displayed and evaluated against business working hours in the tenant's IANA `timezone` column (e.g., `America/Denver`).
- **Identifiers:** UUID primary keys (`defaultRandom()`).
- **Tenant ownership:** Every business-domain table below (except global `verifications` if managed strictly by Better Auth, and global `rate_limit_buckets`) MUST have `tenant_id uuid NOT NULL REFERENCES tenants(id)`. Composite foreign keys or application+DB checks ensure child rows cannot link across tenants.
- **Immutability:** `approval_events`, `payment_events`, and `audit_events` are **append-only** (no app-layer `UPDATE`/`DELETE` outside authorized demo reset). Sent/approved `estimates` and issued `invoices` carry frozen snapshot payloads + SHA-256 integrity hashes.

### 4.2 Core Tables (`src/db/schema.ts` — 29 Total Tables Across Incremental Migrations)

| Table | Introduced In | Key Columns & Purpose | Key Constraints / Indexes |
| --- | --- | --- | --- |
| `tenants` | **PR 2a** | `id`, `slug`, `business_name`, `app_name`, `badge_label`, `phone`, `email`, `service_area_text`, `timezone`, `theme_mode` (`layered`/`full`), `brand_primary`, `brand_accent`, `logo_url`, `default_labor_rate_cents`, `default_labor_cost_rate_cents`, `default_diagnostic_fee_cents` (`>= 0`, allows `0`), `credit_diagnostic_toward_repair` (`bool`), `default_travel_fee_cents`, `travel_cost_per_job_cents`, `default_tax_rate_bps`, `tax_parts_enabled`, `tax_labor_enabled`, `slot_interval_minutes`, `buffer_minutes`, `booking_horizon_days`, `min_notice_hours`, `is_default_tenant`, `created_at`, `updated_at` | `UNIQUE(slug)`, partial unique index ensuring at most one `is_default_tenant = true` per deployment |
| `audit_events` | **PR 2a** | `id`, `tenant_id`, `actor_type` (`mechanic`/`customer_token`/`webhook`/`system`), `actor_id`, `action`, `entity_type`, `entity_id`, `metadata_json` (sanitized; zero secrets/tokens/card data), `request_id`, `occurred_at` | **Append-only**; index `(tenant_id, entity_type, entity_id, occurred_at)` |
| `users`, `sessions`, `accounts`, `verifications` *(4 tables)* | **PR 2b** | Standard Better Auth PostgreSQL adapter tables (`users` stores email, name, hashed credentials via `accounts`, timestamps; `sessions` stores DB session tokens, expiry, IP/UA metadata) | Unique `users.email`, unique `sessions.token`, FK cascades from `users` |
| `tenant_memberships` | **PR 2b** | `id`, `tenant_id`, `user_id`, `role` (`owner` in v1; future-compatible), `created_at` | `UNIQUE(tenant_id, user_id)` |
| `customer_access_tokens` | **PR 2b** | `id`, `tenant_id`, `token_hash` (SHA-256 hex only — plaintext token never stored), `purpose` (`booking_status`/`estimate_approval`/`invoice_payment`/`receipt`), `resource_type` (`service_request`/`estimate`/`invoice`), `resource_id`, `expires_at`, `revoked_at`, `revoked_reason`, `last_used_at`, `use_count`, `created_at` | `UNIQUE(token_hash)`, index `(tenant_id, resource_type, resource_id, purpose)` |
| `rate_limit_buckets` | **PR 2b** | `bucket_key` (SHA-256 of `scope + identifier`), `window_start`, `count`, `expires_at` | PK `(bucket_key, window_start)`, periodic bounded cleanup of expired rows (`expires_at < now()`) |
| `notification_outbox` | **PR 2b** | `id`, `tenant_id`, `provider` (`resend`/`smtp`/`demo_outbox`), `template_key`, `recipient_email`, `subject`, `body_preview_text`, `related_entity_type`, `related_entity_id`, `status` (`queued`/`sent`/`captured_demo`/`failed`), `provider_message_id`, `idempotency_key`, `error_message`, `created_at`, `sent_at` | `UNIQUE(tenant_id, idempotency_key)`, index `(tenant_id, status, created_at)` |
| `service_offerings` | **PR 3** | `id`, `tenant_id`, `name`, `workflow_type` (`diagnostic_first`/`known_repair`), `description`, `default_duration_minutes`, `base_price_cents`, `active`, `sort_order` | Index `(tenant_id, active, sort_order)` |
| `availability_rules` | **PR 3** | `id`, `tenant_id`, `day_of_week` (`0–6`), `start_minute` (`0–1439`), `end_minute` (`1–1440`), `active` | Check `end_minute > start_minute`, index `(tenant_id, day_of_week)` |
| `availability_blocks` | **PR 3** | `id`, `tenant_id`, `start_at`, `end_at`, `reason`, `block_type` (`time_off`/`maintenance`/`personal`), `created_at` | Check `end_at > start_at`, GiST/B-tree index `(tenant_id, start_at, end_at)` |
| `customers` | **PR 3** | `id`, `tenant_id`, `full_name`, `email`, `phone`, `preferred_contact` (`email`/`phone`/`sms_manual`), `default_address_line1`, `default_address_line2`, `city`, `state`, `postal_code`, `internal_notes`, `created_at`, `updated_at` | Index `(tenant_id, email)`, `(tenant_id, phone)` |
| `vehicles` | **PR 3** | `id`, `tenant_id`, `customer_id`, `year`, `make`, `model`, `trim`, `vin` (normalized uppercase, optional 17-char check), `license_plate`, `mileage`, `engine_notes`, `created_at`, `updated_at` | FK `(customer_id)`, index `(tenant_id, customer_id)`, index `(tenant_id, vin)` |
| `service_requests` | **PR 3** | `id`, `tenant_id`, `customer_id`, `vehicle_id`, `service_offering_id`, `workflow_type`, `service_address_line1`, `service_address_line2`, `city`, `state`, `postal_code`, `symptom_summary`, `customer_notes`, `preferred_start_at`, `preferred_end_at`, `status` (`pending_review`/`confirmed`/`declined`/`reschedule_proposed`/`canceled`/`expired`), `decision_note`, `decided_at`, `source_ip_hash`, `created_at`, `updated_at` | Index `(tenant_id, status, created_at)` |
| `appointments` | **PR 3** *(additive nullable `job_id` FK in PR 4)* | `id`, `tenant_id`, `service_request_id`, `job_id` *(added nullable in PR 4)*, `start_at`, `end_at`, `buffer_minutes_snapshot` (`>= 0`), `occupied_end_at` (UTC `end_at + buffer_minutes_snapshot`), `occupied_range` (`tstzrange GENERATED ALWAYS AS (tstzrange(start_at, occupied_end_at, '[)')) STORED`), `proposed_start_at`, `proposed_end_at`, `reschedule_proposed_at`, `status` (`requested`/`confirmed`/`in_progress`/`completed`/`canceled`/`no_show`/`declined` — no unguarded `rescheduled` status), `actual_started_at`, `actual_ended_at`, `service_address_snapshot`, `ics_uid`, `ics_sequence`, `confirmed_at`, `canceled_at`, `canceled_by_actor_type` (`mechanic`/`customer_token`), `cancel_reason`, `no_show_recorded_at`, `created_at`, `updated_at` | Check `end_at > start_at AND occupied_end_at >= end_at`; check `buffer_minutes_snapshot >= 0`; **`EXCLUDE USING gist (tenant_id WITH =, occupied_range WITH &&) WHERE (status IN ('confirmed', 'in_progress'))`** — guarantees zero overlapping confirmed/in-progress occupied intervals at the DB layer without `STABLE` interval expressions inside generated columns |
| `attachments` | **PR 3** *(additive nullable `job_id` FK in PR 4)* | `id`, `tenant_id`, `service_request_id`, `job_id` *(added nullable in PR 4)*, `storage_provider` (`vercel_blob`/`local_fs`), `storage_key`, `original_filename`, `mime_type` (verified via magic bytes), `byte_size`, `sha256`, `visibility` (`internal`/`customer`), `category` (`intake_photo`/`diagnostic_photo`/`before`/`after`/`receipt`/`other`), `uploaded_by_role` (`mechanic`/`customer`), `created_at` | `UNIQUE(storage_provider, storage_key)`, index `(tenant_id, service_request_id)` (+ `(tenant_id, job_id)` in PR 4) |
| `jobs` | **PR 4** | `id`, `tenant_id`, `job_number` (sequential human ID e.g. `MM-1001`), `customer_id`, `vehicle_id`, `service_request_id`, `workflow_type` (`diagnostic_first`/`known_repair`), `title`, `complaint_summary`, `status` (see §5.2), `diagnostic_fee_cents`, `diagnostic_fee_waived_or_credited`, `diagnostic_terms_accepted_at`, `mileage_at_intake`, `internal_summary`, `completion_summary`, `completed_at`, `closed_at`, `created_at`, `updated_at` | `UNIQUE(tenant_id, job_number)`, index `(tenant_id, status, created_at)` |
| `job_notes` | **PR 4** | `id`, `tenant_id`, `job_id`, `author_user_id`, `visibility` (`internal`/`customer`), `body`, `created_at` | Index `(tenant_id, job_id, created_at)` |
| `estimates` | **PR 4** | `id`, `tenant_id`, `job_id`, `estimate_number`, `version` (`>= 1`), `parent_estimate_id` (nullable self-FK), `status` (`draft`/`sent`/`approved`/`declined`/`revision_requested`/`superseded`/`expired`/`void`), `valid_until`, `subtotal_cents`, `diagnostic_credit_cents`, `tax_cents`, `total_cents`, `customer_message`, `immutable_snapshot_json`, `snapshot_sha256`, `sent_at`, `approved_at`, `declined_at`, `superseded_at`, `created_at`, `updated_at` | `UNIQUE(tenant_id, job_id, version)`, check `total_cents >= 0` |
| `estimate_lines` | **PR 4** | `id`, `tenant_id`, `estimate_id`, `sort_order`, `line_type` (`part`/`labor`/`diagnostic`/`travel`/`discount`/`credit`), `description`, `qty_milli`, `unit_price_cents`, `taxable` (`bool`), `estimated_unit_cost_cents` (internal only — **never** serialized to customer DTOs), `line_total_cents` | Index `(tenant_id, estimate_id, sort_order)` |
| `approval_events` | **PR 4** | `id`, `tenant_id`, `job_id`, `estimate_id`, `estimate_version`, `event_type` (`diagnostic_terms_accepted`/`estimate_approved`/`estimate_declined`/`revision_requested`), `actor_name`, `actor_email`, `consent_text_version`, `snapshot_sha256`, `comment`, `ip_hash`, `user_agent_hash`, `token_id`, `occurred_at` | **Append-only**; index `(tenant_id, estimate_id, occurred_at)` |
| `time_entries` | **PR 5** | `id`, `tenant_id`, `job_id`, `user_id`, `entry_type` (`diagnostic`/`repair`/`travel`/`admin`), `started_at`, `ended_at`, `duration_minutes`, `hourly_cost_rate_cents_snapshot`, `notes`, `created_at` | Check `duration_minutes > 0`, index `(tenant_id, job_id)` |
| `job_expenses` | **PR 5** | `id`, `tenant_id`, `job_id`, `category` (`parts`/`travel`/`consumables`/`sublet`/`disposal`/`other`), `vendor`, `description`, `amount_cents`, `incurred_at`, `receipt_attachment_id`, `billable_ref_note`, `created_at` | Check `amount_cents >= 0`, index `(tenant_id, job_id, category)` |
| `invoices` | **PR 5** | `id`, `tenant_id`, `job_id`, `estimate_id` (approved source version, nullable for standalone diagnostic invoice), `invoice_number`, `status` (`draft`/`issued`/`partially_paid`/`paid`/`void`/`refunded`), `issued_at`, `due_at`, `subtotal_cents`, `diagnostic_credit_cents`, `tax_cents`, `total_cents`, `paid_cents`, `refunded_cents`, `balance_due_cents`, `immutable_snapshot_json`, `snapshot_sha256`, `void_reason`, `created_at`, `updated_at` | `UNIQUE(tenant_id, invoice_number)`, checks: `paid_cents >= 0`, `refunded_cents >= 0`, `balance_due_cents >= 0` |
| `invoice_lines` | **PR 5** | `id`, `tenant_id`, `invoice_id`, `sort_order`, `line_type`, `description`, `qty_milli`, `unit_price_cents`, `taxable`, `line_total_cents` | Index `(tenant_id, invoice_id, sort_order)` |
| `payments` | **PR 5** | `id`, `tenant_id`, `invoice_id`, `provider` (`stripe`/`demo`/`manual`), `provider_session_id`, `provider_payment_intent_id`, `hosted_checkout_url`, `status` (`pending`/`succeeded`/`failed`/`canceled`/`refunded`/`partially_refunded`), `amount_cents`, `refunded_cents`, `processing_fee_cents` (informational; excluded from contribution unless explicitly noted), `currency` (`usd`), `method_label`, `recorded_by_user_id` (manual only), `manual_reference_note`, `verified_at`, `created_at`, `updated_at` | Unique nullable `(provider, provider_session_id)`, index `(tenant_id, invoice_id, status)` |
| `payment_events` | **PR 5** | `id`, `tenant_id`, `provider`, `provider_event_id`, `event_type`, `payment_id`, `invoice_id`, `payload_sha256`, `verification_status` (`verified`/`rejected`), `processing_status` (`processed`/`ignored_duplicate`/`ignored_irrelevant`/`anomaly_review`), `received_at`, `processed_at`, `error_summary` | **Append-only**; **`UNIQUE(provider, provider_event_id)`** for strict webhook idempotency |

*Security note:* `notification_outbox.body_preview_text` in non-demo modes MUST redact/omit raw secret token URLs after dispatch if persisted long-term; in demo modes (`demo_outbox`), token links remain inspectable in the authenticated Demo Outbox UI so prospects can rehearse the full customer flow without external email.

#### 4.2.1 Incremental Migration & Table Deferral Schedule
To keep each PR reviewable and avoid creating unused tables prematurely, schema migrations follow a strict forward-only foreign-key order (29 tables total):

| PR Boundary | Tables Introduced | Count | Notes / Deferred Dependencies |
| --- | --- | --- | --- |
| **PR 2a** *(Core Runtime & DB Foundation)* | `tenants`, `audit_events` | **2** | All auth, security, booking, job, estimate, billing, and payment tables are **deferred** to their consuming PR. |
| **PR 2b** *(Auth, Security & Abstractions)* | `users`, `sessions`, `accounts`, `verifications`, `tenant_memberships`, `customer_access_tokens`, `rate_limit_buckets`, `notification_outbox` | **8** | `customer_access_tokens` and `notification_outbox` use polymorphic `resource_type`/`resource_id` so zero forward FKs are required. |
| **PR 3** *(Booking & Scheduling)* | `service_offerings`, `availability_rules`, `availability_blocks`, `customers`, `vehicles`, `service_requests`, `appointments`, `attachments` | **8** | Enables `btree_gist` and `occupied_range` exclusion constraint on `appointments`. `attachments` links to `service_requests` initially; nullable `job_id` added in PR 4. |
| **PR 4** *(Jobs, Estimates & Approvals)* | `jobs`, `job_notes`, `estimates`, `estimate_lines`, `approval_events` | **5** | Adds nullable `job_id` FK columns on `appointments` and `attachments`. |
| **PR 5** *(Work Docs, Invoicing & Payments)* | `time_entries`, `job_expenses`, `invoices`, `invoice_lines`, `payments`, `payment_events` | **6** | Connects directly to existing `jobs`, `estimates`, `attachments`, and `users`. |
| **PR 6** *(Demo Workflows, Exports & Hardening)* | *(none)* | **0** | Full-story fictional demo seed fixtures across all 29 tables, exports, E2E/security/backup verification. |

### 4.3 Demo Reset & Seed Parity
`src/db/reset-demo.ts` MUST be updated in the same PR whenever any table or column is added or altered in `src/db/schema.ts`.
- **Mandatory authorization guard:** Programmatic invocations from application code MUST require a typed server-side authorization context (`{ isDemoMode: true, actorUserId, tenantId, role: 'owner' }`) derived exclusively from a verified Better Auth session + `tenant_memberships` lookup. **`APP_MODE` or any explicit/client-supplied demo flag alone MUST NEVER grant reset permission.** Direct CLI execution requires an explicit non-production/demo database target safety check.
- **No unauthenticated HTTP surface:** `POST /api/demo/reset` is deferred to **PR 2b** (once Better Auth & `requireMechanicSession()` exist) so no unauthenticated destructive reset endpoint is ever introduced in PR 2a.
- **Deterministic fictional seed:** Runs inside a transaction (or ordered `TRUNCATE ... CASCADE` across tables introduced through that PR) and seeds realistic fictional data covering both `diagnostic_first` and `known_repair` workflows, versioned estimates (`v1` superseded by `v2`), pending/confirmed appointments, partial/paid invoices, job contribution data, and synthetic demo photos (zero real PII).

---

## 5. State Machines & Transition Invariants

All transitions run server-side inside Zod-validated actions/services with explicit previous-status guards (`WHERE id = $1 AND tenant_id = $2 AND status = $expected`) and emit `audit_events`.

### 5.1 Service Request & Appointment
- **Service Request:** `pending_review` -> `confirmed` | `declined` | `reschedule_proposed` | `canceled` | `expired`. `reschedule_proposed` -> `confirmed` | `declined` | `canceled`.
- **Appointment Allowed Transitions:**
  - `requested` -> `confirmed` | `declined` | `canceled`
  - `confirmed` -> `in_progress` | `canceled` | `no_show` *(rescheduling a `confirmed` appointment happens **in-place while remaining `confirmed`** — there is no unguarded `rescheduled` status that drops out of the exclusion index)*
  - `in_progress` -> `completed` | `canceled` *(aborted on-site visit by authenticated mechanic only)*
  - Terminal states: `completed`, `declined`, `canceled`, `no_show` (no transitions out; no status regression from `in_progress` back to `confirmed`, `requested`, or `no_show`).
- **Exclusion & Buffer Occupancy Invariant:**
  - Availability calculation applies tenant `buffer_minutes` between visits and snapshots it onto `appointments.buffer_minutes_snapshot`. Application code computes UTC `occupied_end_at = end_at + buffer_minutes_snapshot`, and PostgreSQL maintains immutable generated column `occupied_range = tstzrange(start_at, occupied_end_at, '[)')`.
  - The GiST constraint `EXCLUDE USING gist (tenant_id WITH =, occupied_range WITH &&) WHERE (status IN ('confirmed', 'in_progress'))` guarantees zero overlapping confirmed/in-progress occupied intervals. Confirming or rescheduling into an overlapping interval raises PostgreSQL `23P01` (`exclusion_violation`), mapped to HTTP `409 Conflict` with conflicting summary—never overwrite or double-book.
  - Competing `requested` rows overlapping a newly confirmed `occupied_range` remain `requested` and are surfaced with a conflict badge for mechanic reschedule or decline.
- **Reschedule Invariants (Cannot Free Occupied Slot Prematurely):**
  - *Pending proposal on a `confirmed` appointment:* Writes `proposed_start_at`, `proposed_end_at`, and `reschedule_proposed_at` while keeping `status = 'confirmed'` and keeping the existing `occupied_range` locked in the GiST exclusion index until the reschedule is finalized.
  - *Direct or accepted reschedule of a `confirmed` appointment:* Executes inside a single transaction with `SELECT ... FOR UPDATE`, updating `start_at`, `end_at`, `buffer_minutes_snapshot`, and `occupied_end_at`, clearing proposal columns, and incrementing `ics_sequence` **while staying `status = 'confirmed'`**. If PostgreSQL raises `23P01`, the transaction rolls back and the original confirmed slot remains occupied and intact.
- **In-Progress Invariants:**
  - `confirmed` -> `in_progress` keeps `status` continuously inside the exclusion predicate (`confirmed`, `in_progress`), sets `actual_started_at = now()`, and never detaches or shrinks `occupied_range`.
  - Extending an `in_progress` appointment (`end_at` / `occupied_end_at` overrun) executes in a transaction guarded by the GiST exclusion constraint; colliding with a subsequent confirmed appointment returns `409 Conflict` without disturbing the adjacent visit.
  - Aborting an `in_progress` visit (`in_progress` -> `canceled`) is **mechanic-only**, requires `cancel_reason`, sets `actual_ended_at = now()` and `canceled_at = now()`, and NEVER retroactively frees elapsed time or permits customer-triggered cancellation of active work (any release of remaining future slot time is recorded explicitly with an `actual_ended_at` clamp and `audit_events` entry).
- **Cancellation & No-Show Invariants:**
  - Customer cancellation via `booking_status` token is permitted **ONLY** when `status IN ('requested', 'confirmed')` AND `now() < start_at`, serialized via `SELECT ... FOR UPDATE` against concurrent mechanic `confirmed` -> `in_progress` transitions (losing actor receives `409 Conflict`). Customers can NEVER cancel an `in_progress`, `completed`, or `no_show` appointment.
  - `no_show` is permitted **ONLY** by the authenticated mechanic from `status = 'confirmed'` when `now() >= start_at` (cannot mark future unstarted visits `no_show` to improperly free an occupied slot).

### 5.2 Job Lifecycle
- Common statuses: `requested` -> `scheduled` -> `in_progress` -> `ready_to_invoice` -> `invoiced` -> `closed` (with side exits `canceled`, `no_show`, or `declined_unrepaired` for completed diagnosis with declined repair).
- **Diagnostic-first path:** `requested` -> `scheduled` -> `diagnosing` -> `awaiting_approval` -> (`approved` -> `in_progress` -> `ready_to_invoice` -> `invoiced` -> `closed`) OR (`declined_unrepaired` -> optional standalone diagnostic invoice -> `invoiced` -> `closed`).
- **Known-repair path:** `requested` -> `scheduled` -> `awaiting_approval` -> `approved` -> `in_progress` -> `ready_to_invoice` -> `invoiced` -> `closed`.
- **Invariants:**
  - Transitioning to `approved` requires at least one non-superseded, non-expired `estimate` in `approved` status.
  - Revised scope on an `approved` or `in_progress` job pauses additional unapproved work (`awaiting_approval` with `v+1` sent) until the new version is approved.
  - Closing a job (`closed`) requires no draft/unsettled action items unless the mechanic records an explicit close-out note (e.g., partial write-off / diagnostic-only waived).

### 5.3 Estimate & Versioning
- Statuses: `draft` -> `sent` -> `approved` | `declined` | `revision_requested` | `superseded` | `expired` | `void`.
- **Immutability:** Once an estimate transitions from `draft` to `sent`, its lines, totals, `immutable_snapshot_json`, and `snapshot_sha256` are **frozen permanently**. Edits require creating `version + 1` referencing `parent_estimate_id`.
- **Supersede rule:** Sending `v+1` atomically transitions prior `sent`/`approved`/`revision_requested` estimate(s) for that job to `superseded`, sets `superseded_at`, **revokes** their `estimate_approval` tokens, and invalidates prior authorization for changed scope. Prior `approval_events` remain untouched in history.
- **Exact-version approval rule:** Approval mutation verifies `token.resource_id === estimate.id`, `estimate.status === 'sent'`, `now() < estimate.valid_until`, `now() < token.expires_at`, `token.revoked_at IS NULL`, and exact `submittedSnapshotSha256 === estimate.snapshot_sha256`.

### 5.4 Invoice
- Statuses: `draft` -> `issued` -> `partially_paid` | `paid` | `void` | `refunded`.
- **Immutability:** Once `issued`, lines, totals, tax, `immutable_snapshot_json`, and `snapshot_sha256` are frozen. Corrections require voiding (`void_reason` mandatory, only if no unrefunded captured payments remain) and issuing a replacement invoice, or recording an audited refund.
- **Balance invariant:** `balance_due_cents = GREATEST(0, total_cents - (paid_cents - refunded_cents))` computed strictly inside a row-locked transaction (`SELECT ... FOR UPDATE`) from verified `payments` rows only.
  - `paid_cents - refunded_cents === 0` -> `issued` (or `refunded` if `refunded_cents > 0` and full refund).
  - `0 < paid_cents - refunded_cents < total_cents` -> `partially_paid`.
  - `paid_cents - refunded_cents >= total_cents` -> `paid` (flag overpayment anomaly in `audit_events` if strictly greater).

### 5.5 Payment
- Statuses: `pending` -> `succeeded` | `failed` | `canceled`; `succeeded` -> `partially_refunded` | `refunded`.
- **Never trust redirect URLs:** Returning to `/c/[token]?checkout=success` displays a polling/reconciliation status ("Payment submitted — confirming receipt") and NEVER marks a payment `succeeded` or reduces invoice balance. Only verified webhooks (`stripe`), explicit demo simulator events (`demo` in demo modes only), or authenticated audited manual payment entries (`manual` for cash/check/external payment) mutate verified payment totals.

---

## 6. Security, Authorization, Secure Links, Storage & Abuse Protection

### 6.1 Mechanic Authentication (`Better Auth`)
- PostgreSQL-backed sessions via Better Auth + Drizzle adapter (`users`, `sessions`, `accounts`, `verifications`).
- Email + password authentication with strong password hashing (scrypt/argon2 via Better Auth defaults), HTTP-only, `SameSite=Lax`, `Secure` (in HTTPS environments) session cookies, CSRF/origin validation, and bounded login rate limiting.
- Single owner account provisioning via controlled bootstrap CLI/env in `production` / `self-hosted` (public signup disabled by default!).
- In `public-demo` / `client-demo`, `/login` provides a one-click demo mechanic sign-in that authenticates against the seeded fictional demo user via Better Auth (never bypassing session guards).

### 6.2 Tenant Isolation & Authorization
- Every protected Server Component, Server Action, and API Route Handler calls `requireMechanicSession()`, which resolves `{ userId, tenantId, role }` strictly from the server-verified Better Auth session + `tenant_memberships`.
- `tenantId` is **never** accepted as an authoritative client input parameter on authenticated endpoints; DB queries always include `eq(table.tenantId, session.tenantId)`.
- Child resource lookups (e.g., `jobId`, `vehicleId`, `estimateId`, `attachmentId`) always filter by BOTH `id` and `tenantId`, returning `404` on mismatch to avoid ID enumeration leaks.
- All state-changing routes validate inputs with Zod (strict mode, no `any`).
- **Destructive Demo Reset Authorization:** `POST /api/demo/reset` and any Demo Reset Server Action MUST verify ALL four server-side gates on every request: (1) `isDemoMode === true` (`public-demo` or `client-demo`; HTTP `403` in `production`/`self-hosted`), (2) authenticated Better Auth PostgreSQL session via `requireMechanicSession()` (HTTP `401` if unauthenticated), (3) `tenant_memberships.role === 'owner'` on the target demo tenant (HTTP `403` otherwise), and (4) CSRF/origin check + bounded rate limit + `audit_events` entry. `APP_MODE` or any client-supplied/explicit demo flag, header, query parameter, or body toggle alone MUST NEVER grant reset permission.

### 6.3 Customer Access Tokens (Purpose-Specific Secure Links)
- **Entropy & storage:** 32 random bytes (`crypto.getRandomValues`), base64url-encoded plaintext returned once when emailing/generating link; **only SHA-256 hex digest** is persisted in `customer_access_tokens.token_hash`.
- **Constant-time lookup:** Hash incoming token, look up by indexed `token_hash` (no plaintext comparisons, never log raw token strings in app logs, error reports, or analytics).
- **Purpose scoping & TTLs (configurable defaults):**
  - `booking_status`: valid until appointment completion/cancel + 14 days (max 60 days).
  - `estimate_approval`: matches `estimate.valid_until` (default 14 days); **immediately revoked** on approve (post-approval view transitions to read-only receipt/status link), decline, supersede, or void.
  - `invoice_payment`: default 30 days (or invoice due date + 30 days); revoked when paid in full or voided.
  - `receipt`: default 90 days (read-only view of paid/partially paid invoice & verified receipts).
- **Least-privilege DTOs:** `/c/[token]` responses explicitly whitelist customer-safe fields. MUST NEVER expose `internal_notes`, `estimated_unit_cost_cents`, `job_expenses`, `time_entries` cost rates, job economics/contribution, or other jobs/vehicles/customers.
- **HTTP headers on `/c/[token]` and token APIs:** `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, `X-Content-Type-Options: nosniff`.
- **Rotation:** Mechanic can manually revoke and regenerate a fresh link from Job Detail at any time (old `token_hash` marked `revoked_at = now()`, logged in `audit_events`).

### 6.4 Private File Storage (`StorageProvider`)
- Abstract interface: `put(key, bytes, contentType)`, `getStream(key)`, `delete(key)`.
- Implementations:
  - `VercelBlobStorageProvider` (private access / never expose direct public CDN URLs; streamed strictly through `/api/files/[attachmentId]` after auth/token check; verify private blob capability or encrypted envelope during Phase B).
  - `LocalFsStorageProvider` (for `self-hosted` `/data/photos` matching existing `docker-compose.yml`; strict UUID/slug key normalization resolving inside `path.resolve(PHOTO_STORAGE_DIR)` to block path traversal `../` and symlink escapes).
- **Upload validation:** Allowlist `image/jpeg`, `image/png`, `image/webp` (and `application/pdf` for mechanic expense receipts only); verify magic bytes server-side (do not trust client `Content-Type` header); enforce max `10 MB` per file and max `5` photos per public booking request; strip unsafe filenames and store generated UUID `storage_key`; serve downloads with `X-Content-Type-Options: nosniff`, `Content-Disposition: inline` (safe images) or `attachment` (PDF), and `Cache-Control: private, no-store`.

### 6.5 Transactional Email (`EmailProvider`)
- Abstract interface: `send(message)` with idempotency key persisted in `notification_outbox`.
- Implementations:
  - `ResendEmailProvider` for managed cloud `production` deployments.
  - `SmtpEmailProvider` optional for `self-hosted` installations (graceful degrade to logged outbox notice if SMTP not configured).
  - `DemoOutboxEmailProvider` for `public-demo` and `client-demo` — **zero outbound network requests**; writes directly to `notification_outbox` with `status = 'captured_demo'` and renders in the authenticated Demo Outbox viewer in Settings.

### 6.6 Public Booking Abuse Protection
Layered defense on `POST /api/public/bookings` (and `/book` Server Action):
1. **Honeypot field:** Hidden off-screen input (e.g., `website_url`); non-empty submission returns benign synthetic `200`/confirmation or silent drop without creating records or sending emails.
2. **Bounded PostgreSQL-backed rate limiting:** Sliding-window counters in `rate_limit_buckets` keyed by SHA-256 hash of `(scope, IP)` and `(scope, email)` — default e.g. `5` booking requests / `15 min` / IP, `3` / hour / email, `60` slot lookups / min / IP. Automatic bounded purge of expired buckets prevents unbounded DB growth. No Redis dependency required for `self-hosted`.
3. **Optional Cloudflare Turnstile:** When `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY` are configured in env, server verifies Turnstile token before creating a request; omitted/bypassed cleanly in `public-demo` / `client-demo` or unconfigured self-hosted installs.
4. **Payload bounds:** Strict Zod max lengths, server-side file count/size caps, and UTC window bounds (`min_notice_hours` .. `booking_horizon_days`).

---

## 7. Payment Provider Abstraction, Reconciliation & Idempotency

### 7.1 `PaymentProvider` Interface
- `createCheckoutSession({ tenant, invoice, amountCents, customerEmail, returnUrl, cancelUrl, idempotencyKey }) -> { providerSessionId, hostedCheckoutUrl }`
- `verifyAndParseWebhook({ rawBody, signatureHeader }) -> VerifiedPaymentEvent`
- `StripePaymentProvider`: Uses the deployment's mechanic-owned `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (**no Stripe Connect**). Only Hosted Checkout Sessions (`mode: 'payment'`); raw card numbers/CVVs NEVER touch application servers or databases.
- `DemoPaymentProvider`: Active only when `isDemoMode === true`. Creates a simulated hosted-checkout page route inside the app that lets prospects click "Simulate Payment Success", "Simulate Partial Payment", or "Simulate Failure" and pipes through the exact same idempotent reconciliation service with zero Stripe network calls.

### 7.2 Reconciliation & Idempotency Rules
1. **Raw body verification:** `/api/webhooks/stripe` reads raw request bytes (`request.text()`), verifies `Stripe-Signature` header via `stripe.webhooks.constructEvent`, and rejects invalid/missing signatures with HTTP `400` (logging a sanitized `rejected` audit entry).
2. **Event deduplication:** Attempt `INSERT INTO payment_events (provider, provider_event_id, ...) ON CONFLICT (provider, provider_event_id) DO NOTHING`. If already processed (`rowCount === 0`), return HTTP `200` immediately with zero side-effect duplication.
3. **Atomic balance recalculation:** For relevant events (`checkout.session.completed`, `checkout.session.expired`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded`, `charge.dispute.created`):
   - Lock target `invoices` row (`SELECT ... FOR UPDATE`).
   - Verify event currency (`usd`), `metadata.tenant_id`, and `metadata.invoice_id` match the locked invoice.
   - Upsert `payments` row state (monotonic transitions — never regress a `succeeded` payment back to `pending`/`failed` on out-of-order delivery!).
   - Recompute `paid_cents`, `refunded_cents`, `balance_due_cents`, and `invoice.status` solely from verified `payments` records.
   - Emit `audit_events` and (on newly `succeeded` payment) issue/queue receipt notification + `receipt` token.
4. **Partial payments & anomalies:** Allow customer/mechanic-initiated partial payments when configured or recorded manually; if a payment arrives for a `void` invoice, exceeds `balance_due_cents`, or mismatches metadata, record `processing_status = 'anomaly_review'`, write an `audit_events` alert, do NOT silently hide it, and return HTTP `200` so Stripe does not infinitely retry unrecoverable business anomalies.
5. **Manual payments (cash/check/Zelle recorded outside app):** Authenticated mechanic only, requires `method_label` and `manual_reference_note`, inserts a verified `payments` row with `provider = 'manual'` and `recorded_by_user_id`, recalculates invoice balance via the same locked transaction, and writes an audit record.

---

## 8. Deterministic Job Economics & Contribution Definitions

All calculations execute in deterministic integer cents in a shared pure domain module (`src/domain/economics.ts`) tested with unit tests.

### 8.1 Exact Formulas
- **Pre-tax Revenue Basis:**
  - `projected_revenue_cents` = approved estimate `subtotal_cents - diagnostic_credit_cents` (excluding sales tax). If no approved estimate exists yet, fall back to draft/diagnostic fee snapshot and label `Estimated (Unapproved)`.
  - `realized_revenue_cents` = verified net collected **pre-tax** revenue allocated proportionally across invoice `subtotal - diagnostic_credit` vs. `tax_cents`:
    - `net_collected_total_cents = SUM(invoice.paid_cents - invoice.refunded_cents)`
    - When `invoice.total_cents > 0`, `realized_revenue_cents = Math.round(net_collected_total_cents * (invoice.subtotal_cents - invoice.diagnostic_credit_cents) / invoice.total_cents)` (exact `0` if `net_collected_total_cents === 0`; exact `subtotal_cents - diagnostic_credit_cents` when paid in full to avoid rounding drift).
- **Direct Costs (integer cents):**
  - `direct_parts_cost_cents` = `SUM(job_expenses.amount_cents)` where `category IN ('parts', 'consumables', 'sublet', 'disposal')`.
  - `direct_travel_cost_cents` = `SUM(job_expenses.amount_cents)` where `category = 'travel'`.
  - `other_direct_cost_cents` = `SUM(job_expenses.amount_cents)` where `category = 'other'`.
  - `total_tracked_minutes` = `SUM(time_entries.duration_minutes)` (integer minutes).
  - `configured_labor_cost_cents` = `SUM(Math.round((entry.duration_minutes * entry.hourly_cost_rate_cents_snapshot) / 60))` (uses the rate snapshotted when the time entry was logged, preventing retroactive edits to settings from corrupting historical job economics).
  - `total_direct_cost_cents = direct_parts_cost_cents + direct_travel_cost_cents + other_direct_cost_cents + configured_labor_cost_cents`.
- **Contribution Metrics:**
  - `job_contribution_cents = realized_revenue_cents - total_direct_cost_cents` *(and `projected_contribution_cents = projected_revenue_cents - total_direct_cost_cents` labeled separately)*.
  - `contribution_per_hour_cents`: if `total_tracked_minutes === 0`, return `null` (rendered as `—`, never `NaN` or `Infinity`). Otherwise `Math.round((job_contribution_cents * 60) / total_tracked_minutes)`.
- **Informational fee display:** `stripe_processing_fees_cents = SUM(payments.processing_fee_cents)` displayed separately when available from Stripe balance transactions, **not** deducted silently without explicit toggle/label.

### 8.2 Mandatory Accounting-Exclusion Disclosure
Every economics view (Job Detail, **Money** page) and every economics export MUST display this disclosure clearly:
> **Job Contribution ≠ Accounting Net Profit.** Contribution measures pre-tax job revenue minus recorded direct parts, travel, other direct expenses, and configured labor cost. It excludes sales tax pass-through, payment processing fees (shown separately where reported), vehicle/van overhead, tools, insurance, software subscriptions, marketing, depreciation, and income taxes.

---

## 9. Four-Mode Configuration & Strict Isolation (`APP_MODE`)

`src/config/runtime.ts` (Zod-validated at startup) governs all runtime behavior from one codebase:

| Dimension | `public-demo` *(designated for `mobile-mechanic.yorkstead.com`)* | `client-demo` | `production` | `self-hosted` |
| --- | --- | --- | --- | --- |
| **Branding / Config** | Fictional default mobile mechanic shop (`src/theme` house/layered) | Prospect-branded via `NEXT_PUBLIC_CLIENT_NAME`, `NEXT_PUBLIC_TRADE_TYPE`, `NEXT_PUBLIC_BRAND_PRIMARY` | Mechanic-owned deployment config + DB `tenants` row | Mechanic-owned config + DB `tenants` row |
| **Database Driver (`DB_DRIVER`)** | `neon` (or `postgres` locally) | `neon` (or `postgres` locally) | `neon` (dedicated Neon DB per mechanic) | `postgres` (local Docker Postgres 16) |
| **Auth (`Better Auth`)** | Real DB sessions; one-click demo mechanic login on `/login` | Real DB sessions; one-click demo mechanic login on `/login` | Real DB sessions; public signup disabled; owner provisioned securely | Real DB sessions; public signup disabled; owner provisioned securely |
| **Payments (`PaymentProvider`)** | `DemoPaymentProvider` only (zero Stripe calls; simulated checkout) | `DemoPaymentProvider` only | `StripePaymentProvider` (mechanic's own live/test keys) | `StripePaymentProvider` (mechanic's own keys; optional manual-only if unset) |
| **Email (`EmailProvider`)** | `DemoOutboxEmailProvider` (zero outbound email; in-app viewer) | `DemoOutboxEmailProvider` (zero outbound email) | `ResendEmailProvider` | `SmtpEmailProvider` (or safe outbox-only fallback if unset) |
| **Storage (`StorageProvider`)** | `vercel_blob` (private) or `local_fs` — demo assets only | Same, isolated demo prefix | `vercel_blob` (private, authorized proxy) | `local_fs` (`/data/photos`, authorized proxy) |
| **Abuse Protection** | Honeypot + DB rate limit (Turnstile skipped) | Honeypot + DB rate limit (Turnstile skipped) | Honeypot + DB rate limit + optional Turnstile | Honeypot + DB rate limit + optional Turnstile |
| **Demo Banner & Reset UI** | Visible (`Mode: public-demo • Fictional demo data • 0 real PII`) + `ContactYorksteadButton` | Visible (`Mode: client-demo`) + `ContactYorksteadButton` | Hidden | Hidden |
| **`/api/demo/reset` & `reset-demo.ts`** | Allowed **only** with verified owner session + `isDemoMode === true` *(PR 2b+; `401` unauth, `403` non-owner; flag alone never allowed)* | Allowed **only** with verified owner session + `isDemoMode === true` *(PR 2b+; `401` unauth, `403` non-owner; flag alone never allowed)* | **Blocked — HTTP `403`** | **Blocked — HTTP `403`** |

**Environment safety guard:** Startup validation (`src/config/runtime.ts`) MUST refuse to boot if `APP_MODE` is `public-demo` or `client-demo` and live Stripe keys (`sk_live_...`) are present.

**Pilot onboarding posture:** The potential pilot mechanic is not yet confirmed. All seed data, documentation, and examples use strictly fictional names and generic workflows—no identifying customer information enters the repository.

---

## 10. Exception Handling & Recovery Matrix

| # | Scenario | Required System & UI Behavior |
| --- | --- | --- |
| 1 | **No availability** | Public booking shows empty-state explaining no open slots in the current window (`booking_horizon_days`), offers next-available jump or callback contact instructions (`tenant.phone` / `tenant.email`), and blocks invalid slot submission server-side. |
| 2 | **Duplicate / competing slot requests** | Multiple `pending_review` requests may temporarily target the same open slot (rate-limited). Once the mechanic confirms one, the DB exclusion constraint (`occupied_range`) prevents any overlapping confirmation (`409 Conflict` via `23P01` if raced concurrently), and competing `requested` items show a visible conflict badge with one-tap **Propose Reschedule** or **Decline** actions. Duplicate exact double-submit within short idempotency window returns the existing request. |
| 3 | **Declined / rescheduled booking** | Declined request stores `decision_note`, releases nothing blocked (was unconfirmed), notifies customer via `booking_status` link, keeps audit record. Pending reschedule proposals on a `confirmed` appointment store `proposed_start_at`/`proposed_end_at` **without leaving `status = 'confirmed'`** so the original `occupied_range` stays protected; direct/accepted reschedules update `start_at`/`end_at`/`occupied_end_at` in-place inside a transaction (`SELECT ... FOR UPDATE`), rolling back cleanly on `23P01` and incrementing `ics_sequence` on success. |
| 4 | **Estimate rejection / revision request** | Customer can decline with optional comment or click **Request Changes** on `/c/[token]`, appending an `approval_events` row and notifying the mechanic on **Today**. Job remains `awaiting_approval` (or `declined_unrepaired` if diagnostic complete and repair refused; mechanic can still issue standalone diagnostic invoice if configured). |
| 5 | **Expired / revoked link** | `/c/[token]` returns HTTP `410` (or safe `404` for unknown hash) with a clean neutral message ("This link is no longer active") and the business's contact info—no leaked customer/job/vehicle data and no automatic re-minting. Mechanic can manually issue a fresh link from Job Detail (revoking the old hash). |
| 6 | **Revised estimate after prior approval** | Creating/sending `v2` marks `v1` `superseded`, revokes `v1`'s approval token, preserves `v1` + its `approval_events` immutably for audit, flips job to `awaiting_approval` for changed scope, and blocks invoicing the revised lines until `v2` is approved. |
| 7 | **Failed / partial payment** | Failed checkout leaves invoice `issued` (or `partially_paid`), records `payments.status = 'failed'`, surfaces retry button using existing valid `invoice_payment` link. Partial payment updates `paid_cents` / `balance_due_cents`, flips invoice to `partially_paid`, generates receipt for the verified payment, and allows paying the remaining balance via a new checkout session sized strictly to `balance_due_cents`. |
| 8 | **Webhook retries / out-of-order delivery** | Duplicate `provider_event_id` returns HTTP `200` with zero side effects. Out-of-order events respect monotonic payment transitions (never regress `succeeded` to `pending`/`failed`) and recalculate invoice totals from verified `payments` inside `SELECT ... FOR UPDATE`. |
| 9 | **Canceled visit** | Customer cancellation via `booking_status` token is allowed **only** when `status IN ('requested', 'confirmed')` AND `now() < start_at` (serialized via `SELECT ... FOR UPDATE`; loses with `409 Conflict` if mechanic already started `in_progress`). Aborting an `in_progress` visit is **mechanic-only**, requires `cancel_reason`, sets `actual_ended_at = now()`, and never retroactively frees elapsed time. Approved cancellation increments `ics_sequence` for cancellation `.ics`, revokes active approval actions, and writes `audit_events`. |
| 10 | **No-show** | Mechanic-only transition permitted **strictly** from `status = 'confirmed'` when `now() >= start_at` (cannot mark future unstarted visits `no_show` to improperly free an occupied slot, nor transition an `in_progress` appointment to `no_show`). Records `no_show_recorded_at` and note, retains customer/vehicle history, notifies customer if mechanic chooses, and allows scheduling a new appointment or closing the job without losing diagnostic history. |

---

## 11. Operational Essentials, Backups, Exports & Pre-Pilot Governance Actions

### 11.1 Health Endpoint & Exports
- **`GET /api/health`:** Returns `{ status: "ok", db: "ok", mode, timestamp }` (`200`) or `{ status: "degraded", db: "error" }` (`503`) with zero secret/DSN leakage; satisfies existing `Dockerfile` `HEALTHCHECK`.
- **Exports (`/api/exports/[kind]`):** Authenticated mechanic-only downloads for `customers`, `jobs`, `invoices`, and `economics` in CSV and JSON. CSV serializer MUST escape formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).

### 11.2 Backup & Restore Verification Requirements
Before pilot launch (PR 6 / Phase F):
- **Managed (`production` Neon):** Document PITR retention window + automated `pg_dump` snapshot cadence; execute at least one test restore into a scratch branch/database and record row-count + schema checksum verification.
- **Self-hosted (`self-hosted` Docker):** Document combined Postgres (`pg_dump`) + `/data/photos` volume backup and execute a timed restore drill into a clean container, verifying app boot, login, attachment download, and invoice balance parity.

### 11.3 Separate Owner-Approved Operational Actions (NOT Executed in Phase A)
1. **GitHub repository visibility:** Currently `public` (`isPrivate: false`). **Private is the approved target posture.** Brandon must approve/execute switching `yorkstead/mobile-mechanic` to `private` as a separate operational action **before any pilot data or credentials are introduced**.
2. **PR 2a guardrail-protected edits (`AGENTS.md` §Mandatory Guardrails):** Explicit owner approval required (after PR #1 is merged) before modifying `package.json` (rename from `yorkstead-starter`, add `drizzle-orm`, `zod`, `better-auth`, `@neondatabase/serverless`, `pg`, `stripe`, `resend`, etc., add `typecheck`/`db:*` scripts), `next.config.ts` (add `output: "standalone"` required by `Dockerfile`), `drizzle.config.ts`, or `.env.example`.
3. **Runtime toolchain check:** `package.json` pins `"packageManager": "bun@1.4.5"`, whereas the current devbox has `bun 1.2.14`. Confirm lockfile/runtime alignment prior to PR 2a installs.
4. **Cloud provisioning:** Link dedicated Neon database(s), private blob storage, Resend domain keys, and mechanic-owned Stripe keys separately per deployment. Configure `mobile-mechanic.yorkstead.com` Vercel env vars strictly as `public-demo` only when authorized.

---

## 12. Launch & Pilot Acceptance Criteria

### 12.1 Functional & Security Gates (YS-MM-001)
- [ ] Customer submits diagnostic-first and known-repair requests and selects an open slot with zero account creation.
- [ ] Mechanic can confirm, decline, and reschedule requests; competing/overlapping confirmations are rejected at the PostgreSQL layer (`EXCLUDE USING gist (tenant_id WITH =, occupied_range WITH &&) WHERE (status IN ('confirmed', 'in_progress'))` / `23P01` -> `409 Conflict`).
- [ ] **Appointment concurrency test suite passes:**
  - [ ] Concurrent double-confirm race on overlapping `requested` slots yields `1` winner and `1` HTTP `409 Conflict` (`23P01`).
  - [ ] Concurrent reschedule of a `confirmed` appointment vs. confirm of a competing request into the target slot yields `1` winner; if the reschedule loses, the original confirmed slot remains intact and protected in the exclusion index.
  - [ ] Concurrent customer cancel vs. mechanic `confirmed` -> `in_progress` start serializes cleanly via `SELECT ... FOR UPDATE` (`409 Conflict` to the losing actor; customer cancel never cancels an `in_progress` visit).
  - [ ] Extending an `in_progress` appointment (`end_at`/`occupied_end_at` overrun) into an adjacent confirmed visit returns `409 Conflict` without disturbing the neighbor.
- [ ] Diagnostic-first workflow supports configurable flat fee (including `$0`) and crediting/waiving toward approved repair with no upfront card hold.
- [ ] Exact estimate version is approved with auditable snapshot hash + timestamp + actor info; revised scope (`v+1`) supersedes prior version and invalidates prior authorization for changed work.
- [ ] Work notes, private photos (proxied, never public object URLs), time entries, parts, and travel expenses are recorded and strictly permission-scoped.
- [ ] Invoice balance updates **only** from verified webhook evidence (or audited demo/manual path); webhook retries are idempotent and redirect query params never settle an invoice.
- [ ] Job contribution and contribution/hour math are reproducible in integer cents and explicitly labeled as distinct from accounting net profit.
- [ ] Cross-tenant reads/mutations and forged/expired/revoked/wrong-purpose customer tokens are denied with automated test coverage.
- [ ] Public booking abuse protection (honeypot, bounded DB-backed rate limiter, optional Turnstile hook) is verified with tests.
- [ ] Demo modes (`public-demo`, `client-demo`) run end-to-end with zero outbound emails or real Stripe charges; destructive reset (`POST /api/demo/reset` and Server Action) requires **authenticated Better Auth session + `owner` role + `isDemoMode === true`** (tests prove `401` unauthenticated even in demo mode, `403` non-owner/wrong-tenant, `403` in `production`/`self-hosted`, and rejection when only `APP_MODE` or a demo flag is provided).
- [ ] CSV/JSON exports work and neutralize formula-injection payloads.
- [ ] Backup and restore drills have documented, dated evidence for both database and private photo storage.
- [ ] GitHub repository visibility is switched to `private` before introducing pilot data or credentials.

### 12.2 Repository Validation & Owner Gates (`AGENTS.md`)
- [ ] `bunx tsc --noEmit` (or `bun run typecheck`), `bun run lint`, `bun test`, and `bun run build` (`output: "standalone"`) pass with 0 errors at exact PR head.
- [ ] Mobile viewport (`375px–430px`) end-to-end rehearsal passes for both primary workflows.
- [ ] Validated PR reviewed by Antigravity orchestrator and presented to Brandon York; **no merge or production deployment without explicit owner approval**.

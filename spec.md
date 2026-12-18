# Project Specification: [App Name]

- **Owner:** Brandon York
- **Engineering Orchestrator:** Antigravity (Gemini Neon)
- **Source Handoff:** [ChatGPT Markdown handoff ref]

## 1. Operational Problem & Scope
- **Industry / Workflow:** [Describe the manual/paper step being replaced]
- **Core Users:** [e.g., Field Techs, Office Admins, Customers]
- **Out of Scope (v1):** [List features explicitly excluded from initial build]

## 2. 4-Mode Behavior (`APP_MODE`)
- **`public-demo`:** [Describe sample data shown to leads; external notifications/webhooks disabled]
- **`client-demo`:** [Describe prospect-branded demo config via `NEXT_PUBLIC_CLIENT_NAME` & `NEXT_PUBLIC_TERMS`]
- **`production`:** [Cloud Vercel + Neon Postgres persistence + live integrations]
- **`self-hosted`:** [Local Docker + Postgres persistence + local photo/file storage; demo reset returns `403`]

## 3. Data Model (Drizzle ORM)
- **Tables:** [List core tables and relationships in `src/db/schema.ts`]
- **Demo Reset & Seed Parity:** [Define what `src/db/reset-demo.ts` truncates and seeds]

## 4. Acceptance Criteria
- [ ] `bunx tsc --noEmit` (or `bun run typecheck` when configured) and `bun run lint` pass with 0 errors.
- [ ] `bun run build` succeeds (`output: "standalone"`).
- [ ] Demo reset works in `public-demo` / `client-demo` and returns `403` in `production` / `self-hosted`.
- [ ] Validated PR reviewed by Antigravity orchestrator and presented to Brandon (owner) for merge and deployment approval.

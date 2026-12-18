# Active Milestone: Initial MVP Setup
- **Branch:** `main`
- **Spec:** `spec.md`
- **Current Blocker:** None
- **Next Step:** Discuss the ChatGPT Markdown handoff with Antigravity (Gemini Neon orchestrator) to finalize `spec.md`, create an implementation branch, and populate tasks below.

## Task Checklist
- [ ] **Task 1:** Define Drizzle database schema in `src/db/schema.ts` and generate initial migration (`bunx drizzle-kit generate`)
  - *Mode Check:* Standard Postgres types compatible with both Neon and local Postgres.
- [ ] **Task 2:** Wire `src/db/reset-demo.ts` truncate & seed logic for `public-demo` and `client-demo`
  - *Mode Check:* Verify server-side `isDemoMode` guard returns `403` in `production` and `self-hosted`.

## Handoff Notes (For Next Agent)
- Starter template initialized with `src/config/runtime.ts`, `src/db/index.ts`, `Dockerfile`, and `docker-compose.yml`.


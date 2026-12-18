# Yorkstead Systems — Single-Repo Agent Rules

## Operating Model & Role Boundaries
- **Brandon York (Owner):** Sole owner of scope, approvals, merges, and production deployment authorization. Any material deviation from approved direction or specifications requires explanation and Brandon's approval.
- **ChatGPT (Product & Architecture Partner):** Collaborates with Brandon in dedicated project environments on product discovery, architecture, and Markdown handoffs; may provide architecture and acceptance review on request.
- **Antigravity — Gemini Neon Orchestrator (Engineering):** Discusses the ChatGPT Markdown handoff with Brandon, prepares the final specification set in the repository, delegates implementation, owns engineering review of all PRs (delegating independent code review when warranted), and presents validated PRs to Brandon.
- **Claude (Business Operations):** Manages business operations, communications, scheduling, prospecting, and business automations. May collect engineering requests and monitor operational health, but does **not** own specifications, engineering delegation, or PR approval.

## Handoff-to-Spec-to-PR Workflow
1. **Start from a ChatGPT Markdown handoff:** Use this repository's actual conventions (`spec.md` and `STATUS.md`, or existing `specs/<NNN>-<slug>/` Spec Kit files when present); do not invent a second Spec Kit workflow.
2. **Finalize approved specifications:** Antigravity's orchestrator discusses the handoff with Brandon and prepares the final specification set (`spec.md` and `STATUS.md`) before implementation.
3. **Implement on a short-lived feature branch:** Never commit directly to `main`. Execute ONE unchecked task at a time from `STATUS.md`. Delegated or relay coding workers (including Claude Code, Codex, or OpenCode when invoked) follow `AGENTS.md` and `STATUS.md` without taking ownership of specifications, engineering delegation, or PR approval.
4. **Validate at exact head:** Run repository checks (`bunx tsc --noEmit` / `bun run typecheck` when defined, `bun run lint`, `bun test`, `bun run build`) and record exact-head evidence.
5. **Engineering review & owner gate:** Antigravity's orchestrator owns engineering review (delegating independent code review when warranted; ChatGPT may review architecture and acceptance on request) and opens a reviewable PR. Brandon is the sole merge and production deployment gate.

## START Protocol (Every Session)
1. Read `spec.md` and `STATUS.md`.
2. Run `git status` and verify the active branch (use a short-lived feature branch for implementation; never commit directly to `main`).
3. Execute ONE unchecked task at a time from `STATUS.md`.

## Stack & Single-Repo Architecture
- **Runtime & Package Manager:** Always use `bun` and `bunx` (never `npm`, `yarn`, or `pnpm`).
- **Framework:** Next.js latest (App Router with `src/`), strict TypeScript (`no any`), Tailwind CSS. Default to Server Components; validate all mutations with Zod.
- **Target Architecture Files:**
  - `src/config/runtime.ts`: Zod-validated `APP_MODE`, `DB_DRIVER`, and client branding/terminology helpers.
  - `src/db/index.ts`: Dual cloud Neon (`@neondatabase/serverless`) and local Postgres (`pg`) Drizzle driver switch.
  - `src/db/reset-demo.ts`: Guarded demo reset and seeding.
- **Single-Repo Mode Isolation (`APP_MODE`):** Every feature must support `public-demo`, `client-demo`, `production`, and `self-hosted` from this single codebase:
  - **Config-driven branding:** Never hardcode client names, logos, or industry terms into shared components; read them from `src/config/runtime.ts`.
  - **Demo Reset Protection:** Any demo reset UI, Server Action, or `/api/demo/reset` route MUST verify `isDemoMode` on the server and return `403` in `production` or `self-hosted`.
  - **Seed & Reset Parity:** Whenever you add or alter a Drizzle table/column, update `src/db/reset-demo.ts` in the same task so the reset button never breaks.

## Fast Execution (Auto-Approved)
- Read any non-secret file in the repo.
- Create/edit files in `src/`, `drizzle/`, `scripts/`, `tests/`, and `STATUS.md`.
- Run `bun run lint`, `bunx tsc --noEmit` (`bun run typecheck` where defined), `bun test`, `bun run build`, and `bunx drizzle-kit generate`.
- Stage and commit locally (`git add`, `git commit`).

## Mandatory Guardrails (Stop & Ask First)
- Modifying `spec.md`, `AGENTS.md`, `CLAUDE.md`, `next.config.*`, `drizzle.config.ts`, `Dockerfile`, `docker-compose.yml`, or `.env*`.
- Installing/upgrading packages (`bun add`, `bun remove`).
- **Database Execution:** NEVER run `drizzle-kit push`, `drizzle-kit migrate`, `drizzle-kit drop`, or reset/seed scripts without explicit confirmation and verifying `DATABASE_URL` points to local Postgres (not Neon).
- Running `git push`, `git reset --hard`, or external network/webhook calls.
- Merging PRs, deploying to production, making material deviations from approved specifications, or sending external communications — all require explicit owner (Brandon) approval.

## END / Relay Protocol (After Every Task)
1. Run `bunx tsc --noEmit && bun run lint` (or `bun run typecheck && bun run lint` where `typecheck` is defined) and verify zero errors.
2. Check off the completed task in `STATUS.md`, update **Next Step**, and add any gotchas under **Handoff Notes**.
3. Commit locally on your feature branch (`git add -A && git commit -m "..."`) so a delegated or relay coding session can resume cleanly if usage limits hit.


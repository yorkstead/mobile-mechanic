# Yorkstead Systems — 4-Mode Starter Template

Single-repo Next.js (App Router) + Bun + Drizzle ORM starter configured for `public-demo`, `client-demo`, `production` (Neon), and `self-hosted` (Docker + Postgres).

## Quick Start
1. `bun install`
2. `cp .env.example .env`
3. `docker compose up -d db`
4. `bun dev`

## Engineering Operating Model & New-Project Workflow

All new Yorkstead software projects start from `yorkstead/yorkstead-starter.git` and follow this handoff-to-PR loop:

1. **Create repo from starter:**
   ```bash
   gh repo create yorkstead/<new-app> --template yorkstead/yorkstead-starter --private --clone
   cd <new-app> && bun install && cp .env.example .env
   ```
2. **Product & Architecture Handoff (ChatGPT + Brandon):** Produce the structured Markdown handoff brief in the project environment.
3. **Specification & Planning (Antigravity — Gemini Neon Orchestrator):** Discuss the handoff with Brandon, finalize the repository specification set (`spec.md` and `STATUS.md`, preserving existing Spec Kit conventions where used), and confirm scope.
4. **Implementation & Validation (Feature Branch):** Work on a short-lived feature branch, delegating tasks under `AGENTS.md` (secondary coding tools may act as delegated or relay workers via `STATUS.md` without changing governance ownership). Run repository checks (`bunx tsc --noEmit`, `bun run lint`, `bun test`, `bun run build`).
5. **Engineering Review & Owner Gate:** Antigravity's orchestrator reviews the PR (delegating independent code review when warranted; ChatGPT may review architecture and acceptance on request) and presents the validated PR to Brandon, who is the sole authority for merges and production deployments. Claude handles business operations only and does not own specifications, engineering delegation, or PR approval.


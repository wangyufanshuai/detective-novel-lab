# Riverbend M1 Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Provide the M1 control-room backend for observing Riverbend, advancing its resident simulation, and asking residents safe, auditable questions.

**Architecture:** A dedicated control session store owns a private Riverbend world and its observer session in SQLite. The store projects only public resident state and non-authored simulation events. `ask` builds a resident-specific knowledge packet from the resident's own cognitive version and authored statements, calls a mock/offline/provider adapter, then applies a deterministic spoiler referee before returning a redacted record.

**Tech Stack:** Next.js Node route, TypeScript, better-sqlite3, existing Riverbend persistent-town engine, existing CasePack data, Node evaluation scripts.

**Spec:** `docs/cases/m1-codex-brief.md`, `docs/vision/2026-12-06-agent-plan-v2.zh-CN.md`, `docs/cases/dev-plan-claude-codex.md`.

## Global Constraints

- Do not modify `README.md`, `package.json`, localization context, `app/town-play/agent-first/*`, `lib/world/agent-first-store.ts`, `deploy/`, writing paths, or Claude-owned control UI/e2e files.
- M1 `ask` never advances time or mutates the world. LLM output never writes world state.
- Resident secrets, case truth, and internal ledger fields never reach browser responses.
- Missing key and `AI_PROVIDER=mock` must work offline.
- Mutating commands use Origin validation, bounded JSON, actionId receipts, and revision CAS.
- Test hooks exist only in development/test and return 404 in production.

## Review Focus

- A replayed actionId returns the original receipt and a changed payload is rejected.
- A stale world revision is rejected without running the simulator or provider.
- A resident cannot receive another resident's hidden fact or case truth through a model answer.
- A blocked answer returns only `{ blocked: true }` to the browser.
- A production build cannot activate mock answer hooks.

### Task 1: Control session and public observation

Create the control store and route, with start, GET observation, and dossier query. Persist a fresh Riverbend world, a separate control cookie, session revision, and ask budget. Project public map coordinates, resident public activity, recent non-authored events, and resident-version memories only.

Run targeted store tests, then commit `feat(control): add observer session projection`.

### Task 2: Advance command

Add `advance` for 15, 60, or 240 minutes using the existing persistent-town tick engine. Enforce CAS and idempotent receipts, reject the simulation horizon, and record measured duration in the delivery document.

Run advance, replay, CAS, and mock timing tests, then commit `feat(control): advance resident simulation`.

### Task 3: Ask and deterministic referee

Add the ask adapter, knowledge packet, CasePack statement selection, deterministic fingerprint extraction, blocked response redaction, offline fallback, per-day budget, and development/test mock hooks. Keep all raw answer and referee findings server-side.

Run knowledge-isolation, referee, budget, offline, and hook tests, then commit `feat(control): add resident questions and referee`.

### Task 4: Evaluation fixture

Add the 100-question first-case fixture and `scripts/eval/m1-ask-consistency.mjs`, producing JSON and Markdown reports with latency, P95, source, blocked categories, and token totals. Default to mock and require explicit provider selection for paid calls.

Run the evaluation script and commit `test(control): add M1 ask consistency evaluation`.

### Task 5: Regression and production hook checks

Add a focused M1 test runner covering first-case six-resident knowledge fingerprints, referee positive/negative cases, budget, idempotency, CAS, receipt replay, and production hook 404 behavior. Run TypeScript and all requested existing checks.

Commit `test(control): cover M1 backend boundaries`.

### Task 6: Delivery record

Write `docs/cases/m1-backend-delivery.md` with base commit, route and field contract, environment variables, memory visibility, fingerprint method and blind spots, advance timings, mock hook usage, deviations from Claude's draft, checks, and user confirmation items. Run `npm run build` and commit `docs(control): record M1 backend delivery`.

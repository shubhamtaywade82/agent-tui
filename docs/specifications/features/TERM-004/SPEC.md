# TERM-004: Replace TERM-003 Placeholders with Real P3 Observatory Implementation

## Overview

A prior concurrent run closed `TERM-003` with placeholder tests (`assert.equal(true, true)`) and left `StatusBar.tsx`, `WorkersPanel.tsx`, and `App.tsx` unchanged while implementing mismatched signatures in `src/components/observatory/telemetry.ts`. `TERM-004` delivers the real P3 Observatory dashboard, honest VRAM/pool/cost-cap helpers, duplicate `WorkersPanel` removal, `isActive`-gated polling, and genuine assertions/render tests.

## Problem

1. `src/components/observatory/telemetry.ts` currently requires a fabricated VRAM `total` denominator, omits `unavailable`/`no_data` pool states, and ignores `capUsd` in `classifyCostCap`.
2. `src/components/StatusBar.tsx` still renders `<WorkersPanel />` twice, fabricates `maxVramGB = memoryUsage > 4096 ? 8 : 4`, displays `usage unavailable` as plain text, lacks `MetricTile`/`StatusPill`/`Card`/`Sparkline`, and polls even when hidden.
3. `src/components/WorkersPanel.tsx` lacks `isActive` polling gating, and `src/App.tsx` does not pass `isActive={activeTab === 'system'}` to `StatusBar`.
4. `test/observatory-view.test.tsx` and `test/workers-panel.test.tsx` are empty `assert.equal(true, true)` placeholders.

## Scope

### In Scope

- Replace `src/components/observatory/telemetry.ts` with honest `summarizeVram()`, `formatPoolWindow()`, `renderMiniBar()`, `classifyCostCap(capUsd, isLocalZeroCost)`, and `pushHistorySample()` plus full unit tests in `test/observatory-telemetry.test.ts`.
- Rebuild `src/components/StatusBar.tsx` as the honest Observatory view using `MetricTile`, `StatusPill`, `Card`, `appTokens`, and `@nemesis-oss/termina-ui`'s `Divider`/`Sparkline`: render `<WorkersPanel` **once**, remove fabricated `maxVramGB` (`4GB`/`8GB`), display `5h`/`wk`/`mo` pool bars and explicit `unavailable` state, mark estimated tokens with `~`, and gate `ps()`/`usage()` polling on `isActive`. Replace placeholder `test/observatory-view.test.tsx` with real tests.
- Add `isActive?: boolean` (default `true`) gating to `src/components/WorkersPanel.tsx`, pass `isActive={activeTab === 'system'}` from `src/App.tsx`, and replace placeholder `test/workers-panel.test.tsx` with real tests.

### Out of Scope

- Editing `.ai-kit/state` or `.ai-kit/journal` for `TERM-003`.
- P4 (`AgentGraphView`, `MissionsView`, `tasks.ts` dependency persistence, Supervisor split) and P5 (GenUI Gallery, `Explorer`, `PatchReview`, `Sessions`, `Analytics`).
- Touching `src/toolbox/brain.ts`, `src/toolbox/orchestrate.ts`, `src/toolbox/index.ts`, or `package.json`.

## Reuse Decisions

| Capability | Decision | Evidence |
|---|---|---|
| Semantic primitives (`MetricTile`, `StatusPill`, `Card`) | reuse | `src/components/primitives/MetricTile.tsx`, `StatusPill.tsx`, `Card.tsx` |
| Unified design tokens | reuse | `src/design/tokens.ts` (`appTokens` via `src/theme.ts:4`) |
| Upstream `Divider` & `Sparkline` | reuse | `node_modules/@nemesis-oss/termina-ui/build/components/divider/divider.d.ts`, `sparkline/` |
| OpenCode pool status & usage API | reuse | `src/providers.ts` (`rawOpenCode`), `src/components/StatusBar.tsx:31-52` |
| Subagent worker snapshots | reuse | `src/toolbox/subagents.ts:91-95` (`listActiveWorkers`, `cancelWorker`) |
| Observatory telemetry helpers | extend | `src/components/observatory/telemetry.ts` (replacing mismatched stub signatures) |
| Observatory view | extend | `src/components/StatusBar.tsx:1-173` |
| Worker polling gate | extend | `src/components/WorkersPanel.tsx:1-59`, `src/App.tsx` |

## Acceptance Criteria

- **ACC-001:** `summarizeVram()` returns `{ usedMB, state: 'na', label: 'n/a (remote)' }` for remote providers and `{ usedMB, state: 'live' }` for local Ollama with **no** fabricated `4GB`/`8GB` denominator.
- **ACC-002:** `formatPoolWindow()` distinguishes `live` (with `5h`/`wk`/`mo` bars via `renderMiniBar()`), `unavailable` (when fetch errored), and `no_data`; `classifyCostCap(capUsd, isLocalZeroCost)` returns `local_uncapped` for zero-cost local models, `unbounded_warning` for uncapped metered cloud providers, and `capped` when finite.
- **ACC-003:** `StatusBar.tsx` renders `<WorkersPanel` **once**, removes `maxVramGB`, uses `MetricTile`/`StatusPill`/`Card`/`Sparkline`/`Divider`, displays `~` on estimated session tokens, and gates `ps()`/`usage()` polling on `isActive`.
- **ACC-004:** `WorkersPanel.tsx` gates its 1s timer on `isActive` (default `true`) and `App.tsx` passes `isActive={activeTab === 'system'}` to `StatusBar`.
- **ACC-005:** Zero placeholder `assert.equal(true, true)` tests remain in `test/observatory-view.test.tsx` or `test/workers-panel.test.tsx`; `npm run typecheck`, `npm test`, and `npm run build` pass.

## Risks & Rollback

- **Risk:** Updating `telemetry.ts` signatures could break external callers.
  - **Mitigation:** Verified only `test/observatory-telemetry.test.ts` imports `src/components/observatory/telemetry.ts`.
- **Rollback:** Revert `TERM-004` diff via git; no migrations or dependency changes.

# TERM-003: P3 Observatory Dashboard, Honest VRAM/Pool Telemetry & Polling Gating

## Overview

Transform the `System` (`StatusBar.tsx`) view into a clean, honest, token-driven **Observatory** dashboard reusing `TERM-001` primitives (`MetricTile`, `StatusPill`, `Card`) and `@nemesis-oss/termina-ui@0.3.0` (`Divider`, `Sparkline`). Removes the duplicate `WorkersPanel` render, eliminates fabricated `4GB`/`8GB` VRAM capacity, makes `usage unavailable` an explicit telemetry state, visualizes OpenCode API key pool time windows (`5h`/`wk`/`mo`), implements Owner Decision #4 cost-cap classification, and gates hidden-tab polling on `isActive`.

## Problem

1. `src/components/StatusBar.tsx` renders `<WorkersPanel />` twice (`L111-L112` and `L159-L160`).
2. `StatusBar.tsx:L79` fabricates `maxVramGB = memoryUsage > 4096 ? 8 : 4`, causing contradictory `0 MB` / `4GB` output.
3. OpenCode `usage unavailable` is displayed as plain parenthetical text instead of an explicit telemetry state, and `5h`/`wk`/`mo` windows lack visual bar interpretation.
4. Both `StatusBar.tsx` and `WorkersPanel.tsx` keep polling on intervals while hidden behind `display="none"` in `App.tsx`.
5. No cost-cap classification helper exists to distinguish zero-cost local models from metered cloud API `UNBOUNDED` caps (Owner Decision #4).

## Scope

### In Scope

- Add pure telemetry helper module `src/components/observatory/telemetry.ts` (`summarizeVram`, `formatPoolWindow`, `renderMiniBar`, `classifyCostCap`, `pushHistorySample`).
- Rebuild `src/components/StatusBar.tsx` using `MetricTile`, `StatusPill`, `Card`, `appTokens`, and upstream `Divider`/`Sparkline`; remove duplicate `WorkersPanel`; drop fabricated `4GB`/`8GB` VRAM; render visual `5h`/`wk`/`mo` pool bars; mark unavailable/estimated telemetry explicitly; gate polling on `isActive`.
- Add `isActive?: boolean` gating to `src/components/WorkersPanel.tsx` and pass `isActive={activeTab === 'system'}` from `src/App.tsx`.
- Task-scoped tests (`test/observatory-telemetry.test.ts`, `test/observatory-view.test.tsx`, `test/workers-panel.test.tsx`).

### Out of Scope

- P4 `AgentGraphView`, `MissionsView`, `tasks.ts` dependency persistence, `Approvals & Policies` view, Supervisor HTTP split.
- P5 GenUI Artifact Gallery, `Explorer`, `PatchReview`, `Sessions`, `Analytics`.
- Any changes to `package.json`, `src/cli.ts`, `src/index.ts`, `src/toolbox/intent.ts`, `src/toolbox/plan.ts`, or `src/supervisor/`.

## Reuse Decisions

| Capability | Decision | Evidence |
|---|---|---|
| Semantic metric tiles & status pills | reuse | `src/components/primitives/MetricTile.tsx`, `src/components/primitives/StatusPill.tsx`, `src/components/primitives/Card.tsx` |
| Unified design tokens | reuse | `src/design/tokens.ts` (`appTokens` via `src/theme.ts:4`) |
| Upstream divider & sparkline | reuse | `node_modules/@nemesis-oss/termina-ui/build/components/divider/divider.d.ts`, `sparkline/` |
| OpenCode pool status & usage API | reuse | `src/providers.ts` (`rawOpenCode`), `src/components/StatusBar.tsx:31-52` |
| Local subagent worker snapshots | reuse | `src/toolbox/subagents.ts:91-95` (`listActiveWorkers`, `cancelWorker`) |
| Observatory telemetry helpers | new | `src/components/observatory/telemetry.ts` |
| Observatory view (in-place upgrade) | extend | `src/components/StatusBar.tsx:1-173` |
| Worker polling gate | extend | `src/components/WorkersPanel.tsx:1-59`, `src/App.tsx` |

## Acceptance Criteria

- **ACC-001:** `summarizeVram()` never fabricates a `4GB` or `8GB` denominator; remote providers return `state: 'na'`, local Ollama returns measured `usedMB` (`state: 'live'`).
- **ACC-002:** `formatPoolWindow()` returns structured `5h`/`wk`/`mo` percentages with mini bar strings and explicit `state: 'unavailable'` when usage fetch errors; `classifyCostCap()` distinguishes local `$0/tok` from metered cloud `UNBOUNDED` warnings.
- **ACC-003:** `StatusBar.tsx` renders `<WorkersPanel` **once**, removes `maxVramGB` fabrication, uses `MetricTile`/`StatusPill`/`Card`/`Sparkline`, gates `ps()` and `usage()` polling on `isActive`, and shows `~` on estimated session token counts.
- **ACC-004:** `WorkersPanel.tsx` gates its 1s refresh timer on `isActive` and `App.tsx` passes `isActive={activeTab === 'system'}` to `StatusBar`.
- **ACC-005:** `npm run typecheck`, `npm test`, and `npm run build` pass with zero regressions and unrelated staged files remain untouched.

## Risks & Rollback

- **Risk:** `StatusBar` prop change (`isActive`) could break callers passing minimal props.
  - **Mitigation:** Keep `isActive = true` as the default value so existing call sites stay compatible.
- **Rollback:** Revert the `TERM-003` diff via git; no migrations, config changes, or dependency upgrades.

# TERM-005: P4 Task Dependencies Fix, RuntimeTelemetrySource, Missions/AgentGraph & Honest Supervisor

## Overview

Deliver P4 of the owner-approved Termina modernization plan: fix dropped task dependencies in `src/tasks.ts`, introduce a `RuntimeTelemetrySource` abstraction (Owner Decision #5 — preserving ADR-0001 D6), build `MissionsView` (Kanban + dependency arrows) and `AgentGraphView` (main → subagent hierarchy + node status), and upgrade `SupervisorPanel.tsx` with explicit `401` auth surfacing, high-contrast `UNBOUNDED` cost-cap warnings, and sub-view tabs (`Overview | Missions | Graph`).

## Problem

1. `src/tasks.ts:183` mutates a shallow copy returned by `rt.getTask(id)` (`task.dependencies = dependencies`), so task dependencies created via `create_task` are silently lost and never persisted to `tasks.json`.
2. `SupervisorPanel.tsx:120-135` swallows `listRuns`/`listGoals` errors into `[]`, making `401 Unauthorized` indistinguishable from `(none yet)`.
3. `SupervisorPanel.tsx:98-106` renders `cost caps: run ∞ / goal ∞` in `dimColor`, visually normalizing unbounded spend.
4. `getGoal` is imported unused in `SupervisorPanel.tsx:3`, and `/v1/metrics` is never surfaced.
5. No `RuntimeTelemetrySource` interface, Kanban `MissionsView`, or `AgentGraphView` exists yet.

## Scope

### In Scope

- Fix `TaskRuntime.addTask()` and `createTaskTool` in `src/tasks.ts` to accept and persist `dependencies?: string[]`.
- Add `src/runtime/telemetry-source.ts` defining `RuntimeTelemetrySource`, `TelemetrySection<T>` (`ok | auth_error | error`), `RuntimeTelemetrySnapshot`, and `createSupervisorTelemetrySource()` wrapping `src/cli-supervisor.ts` + `classifyCostCap`.
- Add `src/components/operations/MissionsView.tsx` (Kanban columns `PENDING | ACTIVE | BLOCKED | DONE` with dependency IDs & attempt counters), `src/components/operations/AgentGraphView.tsx` (main agent → subagent workers tree with keyboard selection & detail card), and `src/components/operations/index.ts`.
- Upgrade `src/components/SupervisorPanel.tsx` to consume `RuntimeTelemetrySource`, distinguish `401` auth errors from empty lists, flag `UNBOUNDED` cloud caps prominently (never dimmed `∞`), show `/v1/metrics` summary, and switch between `Overview | Missions | Graph` sub-views.
- Task-scoped tests (`test/tasks-dependencies.test.ts`, `test/telemetry-source.test.ts`, `test/operations-views.test.tsx`, `test/supervisor-panel.test.tsx`).

### Out of Scope

- Deleting or modifying `src/supervisor/` backend code (gated by ADR-0001 D6).
- P5 GenUI Artifact Gallery, `Explorer`, `PatchReview`, `Sessions`, `Analytics`.
- Changes to `src/App.tsx`, `package.json`, `src/toolbox/brain.ts`, `src/toolbox/orchestrate.ts`, or `.ai-kit/` history.

## Reuse Decisions

| Capability | Decision | Evidence |
|---|---|---|
| Supervisor HTTP read client | reuse | `src/cli-supervisor.ts:144-174` (`getHealth`, `listRuns`, `listGoals`, `getGoal`, `supervisorGet`) |
| Subagent worker snapshots | reuse | `src/toolbox/subagents.ts:69-95` (`ActiveWorkerSnapshot`, `listActiveWorkers`, `cancelWorker`) |
| Cost-cap classifier (Owner Decision #4) | reuse | `src/components/observatory/telemetry.ts` (`classifyCostCap`) |
| Semantic UI primitives | reuse | `src/components/primitives/Card.tsx`, `MetricTile.tsx`, `StatusPill.tsx` |
| Unified design tokens | reuse | `src/design/tokens.ts` (`appTokens` via `src/theme.ts:4`) |
| Upstream `Divider` | reuse | `node_modules/@nemesis-oss/termina-ui/build/components/divider/divider.d.ts` |
| Task runtime persistence | extend | `src/tasks.ts:62-71,164-188` |
| Supervisor status panel | extend | `src/components/SupervisorPanel.tsx:1-260` |
| `RuntimeTelemetrySource` abstraction | new | `src/runtime/telemetry-source.ts` (Owner Decision #5) |
| Missions & AgentGraph views | new | `src/components/operations/MissionsView.tsx`, `src/components/operations/AgentGraphView.tsx` |

## Acceptance Criteria

- **ACC-001:** `createTaskTool` persists `dependencies` to `.agent/tasks.json` so reloading `TaskRuntime` preserves them and `nextReady()` honors prerequisites.
- **ACC-002:** `createSupervisorTelemetrySource()` never swallows `401`/`403` errors into empty arrays — it returns `TelemetrySection` with `state: 'auth_error'` (or `'error'` for other failures).
- **ACC-003:** `MissionsView` groups tasks into `PENDING | ACTIVE | BLOCKED | DONE` showing dependency IDs and attempts; `AgentGraphView` renders main→subagent hierarchy with keyboard/click inspection and zero invented edges.
- **ACC-004:** `SupervisorPanel` displays high-contrast `UNBOUNDED` warnings via `StatusPill` for uncapped budgets (never dimmed `∞`), surfaces `401` auth hints distinctly from `(none yet)`, shows `/v1/metrics` summary, and toggles `Overview | Missions | Graph`.
- **ACC-005:** `npm run typecheck`, `npm test`, and `npm run build` pass with zero regressions.

## Risks & Rollback

- **Risk:** Adding optional `dependencies` to `addTask()` could affect existing callers.
  - **Mitigation:** Keep `dependencies?: string[]` optional defaulting to `[]`.
- **Rollback:** Revert the `TERM-005` diff via git; no migrations or dependency changes.

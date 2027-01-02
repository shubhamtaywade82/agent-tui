# TERM-002: P2 Honest TurnStream Telemetry, Hooks Fix & Unified Approval Card

## Overview

Deliver P2 core reliability and telemetry honesty improvements for Termina's chat and TurnStream surfaces: eliminate hardcoded token/cost/context constants and epoch-ms Waterfall/Timeline bugs in `TurnStreamPanels.tsx`, fix the React Rules-of-Hooks early return in `TranscriptView.tsx`, introduce a unified fail-closed `ApprovalCard` primitive honoring `canRememberForSession`, and wire `ApprovalCard`, live `ContextMeter`, and `MissionBar` height accounting into `Chat.tsx`.

## Problem

1. `TurnStreamPanels.tsx` fabricates `inputTokens: 4800`, `system: 2100`, Claude Sonnet `$3/$15` pricing regardless of provider/model, and an arbitrary `8×` context multiplier.
2. `TranscriptView.tsx` passes Unix epoch timestamps as `startMs` into `Waterfall` and `Timeline`, which divide by elapsed `totalMs` — clamping every bar to the far right column.
3. `TranscriptView.tsx` calls `useState` after an early `if (events.length === 0) return ...`, violating React's Rules of Hooks when transitioning from empty to non-empty transcripts.
4. `Chat.tsx` omits `MissionBar` row overhead from `chatHeight` (risking 1-row overflow during active missions), lacks a live `ContextMeter` in stream view, and renders a bespoke inline `pendingApproval` block instead of a unified risk-aware `ApprovalCard`.

## Scope

### In Scope

- Fix `calcEconomics()`, `calcContext()`, `ContextPanel`, `Waterfall`, and `Timeline` in `src/components/TurnStreamPanels.tsx` to use real `usage` events, `estimated` flags, nullable `costUsd` (no fabricated pricing), removed `8×` multiplier, and relative-ms offsets.
- Move `useState` above the empty early return in `src/components/TranscriptView.tsx`, compute relative `runStartMs` for `Waterfall`/`Timeline`, derive real `windowSize` from `usage` events, and reuse `ContextMeter` in narrow mode.
- Add unified `ApprovalCard` component in `src/components/primitives/ApprovalCard.tsx` using `StatusPill`, `appTokens`, risk level display, optional countdown (`expiresAt`), and strict `canRememberForSession(toolName)` enforcement (never offering `Allow session` for always-confirm tools).
- Wire `ApprovalCard`, live `ContextMeter` (`estimated={true}` when derived heuristically), and `MissionBar` height overhead into `src/components/Chat.tsx`.
- Task-scoped tests for every slice (`test/turn-stream-panels.test.tsx`, `test/TranscriptView.test.ts`, `test/approval-card.test.tsx`, `test/chat-p2.test.tsx`).

### Out of Scope

- Wholesale deletion of `Chat.tsx`'s legacy `runAgentLoop` or splitting all 1,112 lines of `Chat.tsx` (tracked as a follow-up P2b ticket after this slice proves green).
- P3 `ObservatoryView` / duplicate `WorkersPanel` removal / VRAM / sparklines.
- P4 `AgentGraphView`, `MissionsView`, `tasks.ts` dependency persistence, Supervisor split.
- P5 GenUI Artifact Gallery, `Explorer`, `PatchReview`, `Sessions`, `Analytics`.
- Any changes to `package.json`, `src/cli.ts`, `src/index.ts`, `src/toolbox/intent.ts`, `src/toolbox/plan.ts`, or `src/supervisor/`.

## Reuse Decisions

| Capability | Decision | Evidence |
|---|---|---|
| Status glyph + color pill | reuse | `src/components/primitives/StatusPill.tsx:1-30` (`StatusPill`) |
| Context utilization bar | reuse | `src/components/primitives/ContextMeter.tsx:1-47` (`ContextMeter`) |
| Design tokens & colors | reuse | `src/design/tokens.ts` (`appTokens` via `src/theme.ts:4`) |
| Always-confirm elicitation policy | reuse | `src/transcript/elicitation-policy.ts` (`canRememberForSession`, used in `src/components/TranscriptView.tsx:41,264`) |
| Task runtime presence check for height | reuse | `src/tasks.ts:130` (`getTaskRuntime`, used in `src/components/MissionBar.tsx:14`) |
| Context token budget resolution | reuse | `src/utils/context.ts:10,27` (`estimateTokens`, `resolveMessageTokenBudget`) |
| TurnStream observatory panels | extend | `src/components/TurnStreamPanels.tsx:1-239` |
| Event-driven transcript renderer | extend | `src/components/TranscriptView.tsx:1-393` |
| Unified approval card UI | new | `src/components/primitives/ApprovalCard.tsx` (unifies `Chat.tsx:1045-1057` and `TranscriptView.tsx:251-283`) |

## Acceptance Criteria

- **ACC-001:** `calcEconomics()` and `calcContext()` contain zero hardcoded `4800`, `2100`, `$3/$15`, or `8×` constants; `costUsd` is `null` unless explicitly provided, and `estimated` is `true` when falling back to character estimates.
- **ACC-002:** `Waterfall` and `Timeline` plot events using relative offsets (`event.timestamp - runStartMs`), clamping strictly within `[0, trackWidth]` / `[0, width]` and ordering chronologically without collapsing to the far-right column.
- **ACC-003:** `TranscriptView` calls all React hooks unconditionally before any early return (`events.length === 0` → `events.length > 0` transition throws no hook-order error) and passes real relative offsets and `usage`-derived `windowSize`.
- **ACC-004:** `ApprovalCard` displays tool name, optional server, risk badge via `StatusPill`, preview text, optional fail-closed remaining time, and hides `Allow session` whenever `canRememberForSession(toolName)` is `false`.
- **ACC-005:** `Chat.tsx` subtracts `MissionBar` row overhead from `chatHeight` when tasks exist, renders `ApprovalCard` for inline approvals, and displays a live `ContextMeter` with honest `estimated` labeling.
- **ACC-006:** `npm run typecheck`, `npm test`, and `npm run build` pass with zero regressions and unrelated staged files remain untouched.

## Risks & Rollback

- **Risk:** Changing `TurnStreamPanels` types (`costUsd?: number | null`, `estimated?: boolean`) could affect callers.
  - **Mitigation:** Only `TranscriptView.tsx` consumes `TurnStreamPanels.tsx`; keep new fields optional with safe defaults.
- **Rollback:** Revert the `TERM-002` diff via git; no migrations, config changes, or dependency upgrades.

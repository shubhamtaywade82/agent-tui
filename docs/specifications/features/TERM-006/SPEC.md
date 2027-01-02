# TERM-006: P5 Interactive GenUI Workspace & Explorer (Files | Graph | Diff | Quality)

## Overview

Deliver P5 of the owner-approved Termina modernization plan (Owner Decision #1: `Quality` and `Rails FeatureGraph` live inside `Explorer` sub-tabs `Files | Graph | Diff | Quality`): upgrade `GenUIPanel.tsx` into an interactive GenUI Workspace with host-allowlisted action validation, syntax-highlighted `openui-lang` source via `@nemesis-oss/termina-ui` `CodeBlock`, line-level parse error diagnostics, and an action audit log; add the reusable `ExplorerView` component implementing explicit vs inferred edge styling and honest quality provider statuses.

## Problem

1. `src/components/GenUIPanel.tsx` hardcodes 3 static demo scenarios, renders raw white code without syntax highlighting, collapses parse failures to a single line with no diagnostics, overwrites a single `actionLog` string without host allowlist validation, and accepts no live session artifacts.
2. No `ExplorerView` component exists yet for the owner-approved `Files | Graph | Diff | Quality` taxonomy (with mandatory explicit `───▶` vs inferred `- - ▶` edge distinction and honest `ok | disabled | unavailable | failed` quality provider chips).

## Scope

### In Scope

- Add `src/components/genui/artifacts.ts` (`GenUIArtifact`, `STARTER_ARTIFACTS`, `validateGenUIAction`, `formatGenUIErrors`).
- Upgrade `src/components/GenUIPanel.tsx` with artifact gallery (`sessionArtifacts` + `STARTER_ARTIFACTS`), highlighted `CodeBlock` source view, line-level diagnostics via `formatGenUIErrors()`, and bounded host-validated action audit log.
- Add `src/components/explorer/ExplorerView.tsx` and `src/components/explorer/index.ts` implementing `Files | Graph | Diff | Quality` sub-tabs reusing `Card`, `StatusPill`, `appTokens`, and `@nemesis-oss/termina-ui` `DiffView`.
- Task-scoped tests (`test/genui-workspace.test.ts`, `test/genui-panel.test.tsx`, `test/explorer-view.test.tsx`).

### Out of Scope

- Changing `@nemesis-oss/termina-genui` or unifying Zod v3/v4 in `src/toolbox/genui.ts` (deferred to keep P5 safe and non-breaking).
- Installing or activating any external MCP server (gated by ADR-0001).
- Modifying `src/App.tsx`, `package.json`, `src/agent.ts`, or unrelated files.

## Reuse Decisions

| Capability | Decision | Evidence |
|---|---|---|
| GenUI renderer & language adapter | reuse | `node_modules/@nemesis-oss/termina-genui/build/index.d.ts` (`GenUIRenderer`, `createGenUIRuntime`), `src/toolbox/genui.ts` (`genUiRegistry`, `genUiAdapter`) |
| Upstream `CodeBlock` & `DiffView` | reuse | `node_modules/@nemesis-oss/termina-ui/build/components/code-block/code-block.d.ts`, `diff-view/diff-view.d.ts` |
| Semantic UI primitives | reuse | `src/components/primitives/Card.tsx`, `StatusPill.tsx` |
| Unified design tokens | reuse | `src/design/tokens.ts` (`appTokens` via `src/theme.ts:4`) |
| Explicit vs inferred graph contract | reuse | `docs/architecture/ruby-rails-tui-experience.md:38-46` |
| GenUI artifact/action validation helpers | new | `src/components/genui/artifacts.ts` |
| GenUI Workspace UI | extend | `src/components/GenUIPanel.tsx:1-138` |
| Explorer view (`Files \| Graph \| Diff \| Quality`) | new | `src/components/explorer/ExplorerView.tsx` |

## Acceptance Criteria

- **ACC-001:** `validateGenUIAction()` accepts only actions present in `allowedActions` (rejecting unknown actions with a clear reason); `formatGenUIErrors()` formats parse errors with line/message details.
- **ACC-002:** `GenUIPanel` renders `sessionArtifacts` + `STARTER_ARTIFACTS`, highlights `openui-lang` source via `@nemesis-oss/termina-ui` `CodeBlock`, shows `formatGenUIErrors()` diagnostics on invalid DSL, and logs bounded host-validated action events.
- **ACC-003:** `ExplorerView` implements `Files | Graph | Diff | Quality`, renders explicit (`───▶`) vs inferred (`- - ▶ [inferred]`) edges distinctly, uses `DiffView` for unified patches, and displays `unavailable`/`failed` quality providers distinctly via `StatusPill` (never hiding them behind `PASS`).
- **ACC-004:** `npm run typecheck`, `npm test`, and `npm run build` pass with zero regressions.

## Risks & Rollback

- **Risk:** Adding optional props (`sessionArtifacts`, `allowedActions`) to `GenUIPanel` could break callers.
  - **Mitigation:** Keep both props optional with safe defaults derived from `STARTER_ARTIFACTS`.
- **Rollback:** Revert the `TERM-006` diff via git; no migrations or dependency upgrades.

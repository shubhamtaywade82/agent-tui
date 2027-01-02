# TERM-001: P1 Foundation, Design System, Shell & Command Palette

## Overview

Establish Termina's unified design system foundation (`P1` of the owner-approved modernization plan) without altering agent runtime, orchestration, or security policies. Replaces the dual theme split (`defaultTheme` vs vendored `myTheme`) with a single capability-aware token system, adds live MCP status reporting and minimal semantic UI primitives, introduces a global `Ctrl+K` command palette, removes the redundant `mouseTrackingShim`, deduplicates overlapping `@nemesis-oss/termina-ui@0.3.0` imports, and resolves the `App.tsx` / `GenUIPanel.tsx` `1`/`2`/`3` keybind collision plus hardcoded header status/version bugs.

## Problem

The current TUI splits styling between two incompatible theme systems (`@nemesis-oss/termina-ui`'s `defaultTheme` and vendored `src/components/ui/_core.ts` / neon `src/theme.ts`), scatters 103 hardcoded color props across screens, hardcodes `MCP Active` and `v1.0.0` in the header, suffers a `1`/`2`/`3` keybind collision between `App.tsx` and `GenUIPanel.tsx`, keeps a redundant mouse tracking shim, and lacks a global `Ctrl+K` command palette or shared semantic UI primitives.

## Scope

### In Scope

- Unified slate/violet/cyan design tokens with `detectTerminalCapabilities()` fallback for `truecolor`, `ansi256`, `ansi16`, and `none` (`NO_COLOR`) plus Unicode/ASCII semantic glyph pairs (`src/design/tokens.ts`).
- Theme bridge feeding `@nemesis-oss/termina-ui@0.3.0`'s `<ThemeProvider>` and legacy `InkUITheme` shape from one token source (`src/design/termina-theme.ts`), replacing hardcoded colors in `src/App.tsx` and `src/theme.ts`.
- Honest live MCP connection status reader `getMcpStatus()` in `src/tools.ts` reading `activeClients` and `MCP_SERVERS` (replacing hardcoded `MCP Active` badges).
- Minimal reusable semantic primitives under `src/components/primitives/` (`StatusPill`, `MetricTile`, `Card`, `ContextMeter`).
- Fuzzy filter helper and global `Ctrl+K` `CommandPalette` overlay reusing `useListNavigation` and `ClickableSelect`, registering views, slash commands, models, and modals.
- Grouped responsive navigation shell in `src/App.tsx` (reads real version from `package.json`, adapts cleanly at `<80`, `80-119`, `>=120` columns, eliminates `1`/`2`/`3` collision with `GenUIPanel.tsx`, keeps `Esc` single-layer unwind, removes redundant `useMouseTrackingShim()` call and `src/components/ui/mouse/`).
- Switch overlapping safe component imports (`Badge`, `Divider`, `Gauge`, `ProgressBar`) in `src/App.tsx` and `src/components/StatusBar.tsx` / `src/components/GenUIPanel.tsx` to `@nemesis-oss/termina-ui@0.3.0`.
- Task-scoped unit/render tests covering tokens, primitives, command palette filtering, live MCP status, and shell keybind/version behavior.

### Out of Scope

- Chat dual-loop unification, `TranscriptView` hook-order fix, `TurnStreamPanels` hardcoded telemetry/Waterfall epoch-ms fixes (deferred to P2).
- Full `ObservatoryView` redesign, duplicate `WorkersPanel` removal, VRAM/sparklines/OpenCode pool windows (deferred to P3).
- `AgentGraphView`, `MissionsView`, `tasks.ts` dependency persistence fix, `Approvals & Policies` view, Supervisor auth/cap UI split (deferred to P4).
- Interactive GenUI Artifact Gallery, Zod unification, `Explorer` (`Files | Graph | Diff | Quality`), `PatchReview`, `Sessions`, `Analytics`, `SplitPane` terminal/code viewer (deferred to P5).
- Any changes to `src/cli.ts` (pre-existing staged diff preserved untouched), `src/supervisor/`, `docs/adr/`, MCP permissions, or dependencies in `package.json`.

## Reuse Decisions

| Capability | Decision | Evidence |
|---|---|---|
| Terminal color/capability detection | reuse | `node_modules/@nemesis-oss/termina-core/build/terminal-capabilities.d.ts:1-14` (`detectTerminalCapabilities`) |
| Root UI ThemeProvider & Theme type | reuse | `node_modules/@nemesis-oss/termina-ui/build/theme.d.ts:1-20` (`ThemeProvider`, `defaultTheme`, `Theme`) |
| Keyboard list navigation hook | reuse | `src/components/ui/hooks/useListNavigation.ts:86-173` (`useListNavigation`) |
| Clickable list selection UI | reuse | `src/components/ui/clickable-select/ClickableSelect.tsx` (used in `src/App.tsx:222`) |
| Slash command catalog | reuse | `src/tools.ts:248-264` (`SLASH_COMMANDS`) |
| Task slash command catalog | reuse | `src/tasks.ts:239` (`TASK_SLASH_COMMANDS`) |
| MCP server registry & active clients | extend | `src/tools.ts:22,199-227` (`MCP_SERVERS`, `activeClients`, `closeMcpServers`) |
| Upstream UI components (`Badge`, `Divider`, `Gauge`, `ProgressBar`) | reuse | `node_modules/@nemesis-oss/termina-ui/build/index.d.ts` |
| App theme tokens & ANSI fallback | new | `src/design/tokens.ts` (replaces dual neon `src/theme.ts:1-54` & `_core.ts` split) |
| Semantic UI primitives (`StatusPill`, `MetricTile`, `Card`, `ContextMeter`) | new | `src/components/primitives/` (no equivalent in `termina-ui@0.3.0`) |
| Global command palette (`Ctrl+K`) | new | `src/components/command-palette/` (no palette exists in repo) |
| Redundant mouse tracking shim | remove | `src/components/ui/mouse/mouseTrackingShim.tsx:1-54` (explicitly marked redundant on `termina-core >= 0.2.0`) |

## Acceptance Criteria

- **ACC-001:** `resolveTokens(colorLevel)` returns the approved slate/violet/cyan hex palette for `truecolor`, valid ANSI-256/ANSI-16 color names for lower levels, and `undefined`/neutral tokens for `none` (`NO_COLOR`), with distinct Unicode and ASCII glyphs for every semantic status (`success`, `warning`, `error`, `active`, `queued`, `unavailable`).
- **ACC-002:** `buildTerminaTheme(tokens)` produces a valid `@nemesis-oss/termina-ui` `Theme` object and `getMcpStatus()` returns real configured/enabled/connected counts derived strictly from `MCP_SERVERS` and `activeClients` (never hardcoded `'MCP Active'`).
- **ACC-003:** `StatusPill`, `MetricTile`, `Card`, and `ContextMeter` render cleanly via `renderToString` using semantic tokens, pairing glyph + label + color, and marking estimated/unavailable telemetry states distinctly.
- **ACC-004:** `filterPaletteItems(items, query)` performs case-insensitive fuzzy/substring matching preserving group order and ranking prefix matches first; `CommandPalette` supports keyboard navigation via `useListNavigation` and closes on `Escape`.
- **ACC-005:** `src/App.tsx` renders with a single root `ThemeProvider`, reads its version from `package.json` (`2.0.0`, never `v1.0.0`), derives the header MCP badge from `getMcpStatus()`, opens `CommandPalette` on `Ctrl+K` from any view, does not hijack `1`/`2`/`3` or arrow keys while `GenUIPanel` is active, and no longer imports or calls `useMouseTrackingShim`.
- **ACC-006:** `npm run typecheck`, `npm test`, and `npm run build` pass with zero regressions and `src/cli.ts` remains untouched.

## Risks & Rollback

- **Risk:** Switching imports from local `src/components/ui/*` to `@nemesis-oss/termina-ui@0.3.0` could differ in prop names (e.g., `title` or `variant`).
  - **Mitigation:** Verify prop signatures from `node_modules/@nemesis-oss/termina-ui/build/components/*/index.d.ts` before replacing each import; keep thin wrappers only where incompatible.
- **Rollback:** Revert the `TERM-001` commit/diff cleanly via git; no database migrations, config schema changes, or dependency upgrades are involved.

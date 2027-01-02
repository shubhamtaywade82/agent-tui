# TERM-007: Wire Explorer Tab, Forward Assistant Metadata & Register New Tests in npm test

## Overview

Complete the three high-value follow-ups left after P1–P5: mount `ExplorerView` (`Files | Graph | Diff | Quality`) as a top-level tab in `src/App.tsx` (with live read-only workspace file list and `git diff`), preserve assistant turn metadata (`model`, `durationMs`, `thinkingMs`, `tokens`, `skill`) in `App.tsx:handleSendMessage`, and register all 20 newly added test files in `package.json`'s `scripts.test` so `npm test` runs the entire suite automatically.

## Problem

1. `ExplorerView` exists and passes tests (`TERM-006`), but is not mounted in `src/App.tsx`'s tab navigation or `Ctrl+K` Command Palette.
2. `src/App.tsx:handleSendMessage` drops `model`, `durationMs`, `thinkingMs`, `tokens`, and `skill` when committing assistant messages, causing chat headers to render `✦ · HH:MM:SS` with no model name, duration, or token count.
3. 20 new test files added during `TERM-001`–`TERM-006`, `BUG-001`, and `SEC-001` are missing from `package.json`'s `npm test` script.

## Scope

### In Scope

- Add `explorer` tab (`Alt+5`, `Ctrl+T` cycle, `CommandPalette` item) to `src/App.tsx` mounting `<ExplorerView />` with lazy/memoized read-only workspace entries (`readdirSync` filtered) and `git diff` patch (when the `explorer` tab is active).
- Forward `model`, `durationMs`, `thinkingMs`, `tokens`, and `skill` from `extra` onto committed `ChatMessage` entries in `src/App.tsx:handleSendMessage`.
- Update `test/app-shell.test.tsx` to verify `ExplorerView` mounting and metadata forwarding.
- Add all missing `test/*.test.{ts,tsx}` files to `package.json`'s `scripts.test` and add a guard test `test/test-script-coverage.test.ts` verifying every `test/*.test.{ts,tsx}` file is included in `npm test`.

### Out of Scope

- Adding any dependencies or modifying `package-lock.json`.
- Touching `src/agent.ts`, `src/components/Chat.tsx`, `src/supervisor/`, or `.ai-kit/` history.

## Reuse Decisions

| Capability | Decision | Evidence |
|---|---|---|
| Explorer view (`Files \| Graph \| Diff \| Quality`) | reuse | `src/components/explorer/ExplorerView.tsx` |
| App shell tabs & `Ctrl+K` CommandPalette | extend | `src/App.tsx:31-40,141-162,167-189,370-405` |
| Unified `npm test` runner script | extend | `package.json:21` (`scripts.test`) |
| Shell contract tests | extend | `test/app-shell.test.tsx` |

## Acceptance Criteria

- **ACC-001:** `src/App.tsx` includes `explorer` in `TABS`/`TAB_KEYS`, mounts `<ExplorerView />` with `isActive={activeTab === 'explorer'}`, and loads read-only workspace files + `git diff` only when `explorer` is active.
- **ACC-002:** `App.tsx:handleSendMessage` forwards `model`, `durationMs`, `thinkingMs`, `tokens`, and `skill` from `extra` onto pushed `ChatMessage` objects.
- **ACC-003:** Every `test/*.test.ts` and `test/*.test.tsx` file on disk is listed in `package.json`'s `scripts.test`.
- **ACC-004:** `npm run typecheck`, `npm test`, and `npm run build` pass cleanly.

## Risks & Rollback

- **Risk:** Adding 20 test files to `npm test` could slightly lengthen `npm test` duration.
  - **Mitigation:** Each new test file runs in < 1.5s; full suite stays fast.
- **Rollback:** Revert the `TERM-007` diff via git.

# SEC-001: Hardening — Redacted/Bounded 0600 Artifacts, Fail-Closed Tool Policy & Config Perms

## Overview

Close the verified security hardening gaps surfaced during the agent's own codebase review without changing normal read-only or approved tool workflows: redact & restrict permissions (`0o700`/`0o600`) and bound rotation (`MAX_ARTIFACTS = 64`) for persisted artifacts and approval audit logs in `src/agent.ts`, add an explicit fail-closed `SAFE_READ_ONLY_TOOLS` allowlist for `isDangerousTool()` in `src/transcript/elicitation-policy.ts`, and write user config with restrictive `0o600` permissions in `src/tools.ts`.

## Problem

1. `persistArtifact()` in `src/agent.ts:112-124` writes raw unredacted tool output with default file permissions and no retention cap/rotation.
2. `recordApprovalAudit()` in `src/agent.ts:126-135` creates `.agent/logs/approvals.jsonl` with default world-readable umask permissions.
3. `isDangerousTool()` in `src/transcript/elicitation-policy.ts:47-55` uses a name heuristic and returns `false` for unknown tools, so an unfamiliar mutating tool silently skips approval.
4. `saveUserConfig()` in `src/tools.ts:126` writes config JSON without explicit `0o600` permissions.

## Scope

### In Scope

- Redact persisted artifact content via `redactText()`, enforce `mode: 0o700` dir and `mode: 0o600` file permissions, and prune oldest artifacts past `MAX_ARTIFACTS = 64` in `src/agent.ts`; enforce `mode: 0o700`/`0o600` for `APPROVAL_AUDIT_LOG`.
- Export `SAFE_READ_ONLY_TOOLS` in `src/transcript/elicitation-policy.ts` and make `isDangerousTool()` fail closed (return `true`) for unknown tools not in `SAFE_READ_ONLY_TOOLS`.
- Write `~/.agent-tui/config.json` (via `saveUserConfig`) with `mode: 0o600` in `src/tools.ts`.
- Task-scoped tests (`test/artifact-security.test.ts`, `test/elicitation-policy.test.ts`, `test/config-perms.test.ts`).

### Out of Scope

- Changing `ALWAYS_CONFIRM_TOOLS` or `canRememberForSession` semantics.
- Decomposing `src/agent.ts` or `src/toolbox/index.ts` (refactor belongs in a separate ticket).
- Any changes to `package.json` or unrelated files.

## Reuse Decisions

| Capability | Decision | Evidence |
|---|---|---|
| Secret/token text redaction | reuse | `src/utils/redact.ts` (`redactText`, already imported in `src/agent.ts:17`) |
| Artifact persistence & audit log | extend | `src/agent.ts:112-135` (`persistArtifact`, `recordApprovalAudit`) |
| Tool classification policy | extend | `src/transcript/elicitation-policy.ts:11-55` (`ALWAYS_CONFIRM_TOOLS`, `isDangerousTool`) |
| User config writer | extend | `src/tools.ts:126` (`saveUserConfig`) |

## Acceptance Criteria

- **ACC-001:** `persistArtifact()` redacts secret strings before writing, creates `.agent/artifacts` with `0o700` and artifact files with `0o600`, and bounds stored files to at most `64` (removing oldest first).
- **ACC-002:** `isDangerousTool()` returns `false` only for tools in `SAFE_READ_ONLY_TOOLS` and returns `true` (fail-closed) for unknown tool names, while preserving all existing `ALWAYS_CONFIRM_TOOLS` and `canRememberForSession` tests.
- **ACC-003:** `saveUserConfig()` writes the config file with `0o600` permissions (never group/world readable).
- **ACC-004:** `npm run typecheck`, `npm test`, and `npm run build` pass with zero regressions.

## Risks & Rollback

- **Risk:** Fail-closed `isDangerousTool()` could prompt on a benign MCP read-only tool not listed in `SAFE_READ_ONLY_TOOLS`.
  - **Mitigation:** Include all verified built-in read-only tools (`calculator`, `read_files`, `read_file`, `list_tree`, `grep`, `glob`, `list_skills`, `read_skill`, `list_tasks`, `web_search`, `web_fetch`, `render_ui`, `search_embeddings`, `analyze_image`) and keep prompting safe by design.
- **Rollback:** Revert `SEC-001` diff via git.

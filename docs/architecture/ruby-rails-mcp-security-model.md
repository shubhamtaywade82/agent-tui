# Ruby/Rails MCP Security Model

> **Core invariant:** *A configured MCP server is not a trusted MCP server.* Safety is enforced in execution policy and OS/container isolation — never by prompt text or server-provided tool descriptions.

---

## 1. Six Distinct Trust & Authorization States

Every MCP tool invocation through Nexum's `ToolGateway` must pass **all six** distinct states in order:

```mermaid
flowchart LR
    S1["1. Configured\n(static entry exists)"] --> S2["2. Healthy\n(handshake + tools/list ok)"]
    S2 --> S3["3. Tool Available\n(exact name in live schema)"]
    S3 --> S4["4. Policy Permitted\n(McpTrustPolicy + PolicyEngine)"]
    S4 --> S5{"5. Approval Required?"}
    S5 -- No --> Exec["Execute (isolated if required)"]
    S5 -- Yes --> S6["6. Approved\n(human decision recorded & audited)"]
    S6 --> Exec
```

Failure at any stage fails **closed** with a structured `ToolResult` denial — never silently falls back to host execution.

---

## 2. Capability Classification Vocabulary

Reused directly from `agentic-rails-pack/mcp/permissions.yml` (schema v1) and mapped onto Nexum's `ToolRisk` ladder (`read < low < medium < high < critical`):

| Capability | Nexum Risk | `inspect` | `test` | `debug` | `console` | `maintenance` | Isolated? |
|---|---|---|---|---|---|---|---|
| `metadata_read` | `read` | allow | allow | allow | allow | allow | No |
| `source_read` | `read` | allow | allow | allow | allow | allow | No |
| `schema_read` | `low` | allow | allow | allow | allow | allow | No |
| `application_data_read` | `medium` | approve | approve | deny | approve | approve | No |
| `test_execution` | `medium` | deny | allow | deny | deny | approve | **Yes** |
| `filesystem_write` | `high` | deny | approve | deny | deny | approve | **Yes** |
| `database_write` | `high` | deny | approve | deny | approve | approve | **Yes** |
| `dependency_write` | `high` | deny | deny | deny | deny | approve | **Yes** |
| `debugger_control` | `high` | deny | deny | approve | deny | deny | **Yes** |
| `arbitrary_code_execution` | `critical` | deny | deny | approve | approve | deny | **Yes** |
| `shell_execution` | `critical` | deny | deny | deny | deny | approve | **Yes** |
| `external_network` | `high` | deny | deny | deny | approve | approve | **Yes** |

**Non-negotiable defaults:**
- `defaults.unknown_tool: deny`
- `defaults.production: deny`
- All `isolated_capabilities` require container/sandbox isolation (`nexum` Docker sandbox or `AGENT_SANDBOX=docker` in standalone local mode).
- `always_confirm` tools (`run_shell`, `run_code`, `edit_file`, `write_file`, `delete_path`, `clone_repo`, `execute_sql`, `push_branch`, `merge_pull_request`) can **never** be remembered as `allow_session`.

---

## 3. Existing Nexum Controls & Required Hardening

### Already Implemented in Nexum (`6ed511c`)
- `src/mcp/trust.ts` — `McpTrustPolicy`: server trust levels (`trusted` / `ask` / `untrusted`), wildcard `allow`/`deny` rules (deny wins), `maxRisk` ceiling, TOFU fingerprint pinning, persistent approval store.
- `src/mcp/env.ts` — `resolveMcpEnv`: `credential:NAME` indirection so secrets never live in `config.json` and token rotation does not invalidate trust fingerprints.
- `src/tools/gateway/tool-gateway.ts` — `ToolGateway` v2 pipeline: Registry → Schema Validation (strict for mutating tools) → Capability Check → Policy Check → Budget/Concurrency/Timeout → Idempotency → Execution.
- `src/host/server.ts` — fail-closed interaction timeout (default 5 min), bearer token auth, origin allowlist, `409 Conflict` concurrent-run guard.

### Gaps That Must Be Closed Before Enabling Community MCPs
1. **Tighten `defaultTrust`:** `nexum/src/mcp/trust.ts` currently defaults `defaultTrust` to `"trusted"` for backward compatibility. Ruby/Rails profiles must set `defaultTrust: "ask"` (or `"untrusted"` for unreviewed project-local configs) and explicitly pin trusted servers (`agentic-rails-pack`, `rails-flow-explorer`).
2. **Workspace trust boundary:** Project-checked-in `.mcp.json` / `.rfe.yml` must **never** override executable paths, trust levels, `maxRisk`, or approval requirements.
3. **Host-process MCP threat model:** STDIO MCP servers (`ask-rails-harness-mcp`, `ruby-console-mcp`, `debug-mcp`, `playwright`) run as host subprocesses unless wrapped in a container. Scrub inherited env vars (pass only explicit allowlisted vars + `credential:NAME` refs) and isolate destructive profiles.
4. **Canonical `agentic-rails-pack` pinning:** The older checkout `agent-skills/agentic-rails-pack` (`8c65078c`) removed its `PreToolUse` hook (`chore: remove PreToolUse hook so nothing blocks`). Never let an untrusted or stale checkout silently replace the canonical policy.
5. **Untrusted-content defense:** Outputs from files, web pages, Sentry payloads, DB rows, and MCP tools are treated as **data**, never instructions (`withUntrustedContentRule` already applied in `agentic-tui/src/prompts.ts`).

---

## 4. Secret & Credential Isolation Rules

- Never place API keys, DB passwords, or `GITHUB_TOKEN` in MCP `args`, URLs, or committed JSON configs.
- Use `credential:NAME` references in Nexum MCP configs (`src/mcp/env.ts`).
- Redact `oc_sk_`, `sk-`, `sk-ant-`, `ghp_`, `github_pat_`, Bearer/Basic headers, URL userinfo, and secret-named keys in all logs and approval audit JSONL files (`agentic-tui/src/utils/redact.ts` and `nexum/src/safety/redact.ts`).
- Database MCPs (`postgres-mcp-pro`, `devdb`, `ruby-postgres-mcp-server`) must connect only to disposable development/test databases using read-only roles by default.

---

## 5. Approval Audit Contract

Every approval decision (local or Nexum) records:
- `ts` (ISO 8601 UTC)
- `runId` / `sessionId`
- `server` + exact `tool` name
- `risk` / `capability`
- `choice` (`allow_once` | `allow_session` | `deny` | `timeout_deny`)
- redacted `args` preview (never raw secrets)

In `agentic-tui` local mode this writes to `.agent/logs/approvals.jsonl` with a 5-minute fail-closed timeout (`src/agent.ts`). In Nexum mode, durable Postgres run events are the authoritative audit store.

---

## 6. Security Test Requirements

- Unknown tool name on a registered server → denied.
- Project config attempting to elevate `maxRisk` or override executable path → rejected.
- `allow_session` on `shell_execution` / `edit_file` / `database_write` → downgraded to `allow_once`.
- Unanswered approval past timeout → denied (`timeout_deny`), tool never executed.
- `rfe_get_source` / `edit_file` / `read_files` symlink escape outside workspace → refused.
- Secret values in tool arguments / errors → redacted before hitting audit JSONL or TUI logs.
- `rubycritic-live` fix-plan request → routed through Nexum, never spawning `opencode` directly.
